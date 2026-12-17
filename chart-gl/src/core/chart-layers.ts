import type { ChartLayout } from './chart-options.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// The chart's base styles, injected into its shadow root so they neither leak into the host page
// nor depend on its stylesheet (Architecture §5). `:host` rules lose to the page's own rules for
// the host element, so the page keeps control of the host's size and position.
//
// Surfaces stack in DOM order, bottom to top. The HTML overlay ignores pointer events, which its
// children inherit, so pointer events over the plot area reach the event surface beneath it. A
// plugin makes an overlay element interactive by setting `pointer-events: auto` on it.
//
// Theme custom properties (FEAT-008) are read with `var()`, so these follow CSS changes at once.
// They're never set here: a value on `:host` would hide the one the page sets on an ancestor. An
// unset `--chartgl-text-color` or `--chartgl-font-family` leaves the declaration invalid, so the
// overlays inherit the host's, which are the theme's defaults too.
const BASE_STYLES = `
:host {
  position: relative;
  contain: size layout paint style;
}
.background,
.gpu-canvas,
.svg-overlay,
.html-overlay {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
}
.background,
.svg-overlay,
.html-overlay {
  pointer-events: none;
}
.gpu-canvas,
.svg-overlay {
  display: block;
}
.event-surface {
  position: absolute;
}
.background {
  background-color: var(--chartgl-background, transparent);
}
.svg-overlay,
.html-overlay {
  color: var(--chartgl-text-color);
  font-family: var(--chartgl-font-family);
  font-size: var(--chartgl-font-size, 12px);
}
.plugin-container {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
}
`;

/**
 * The shadow parts the chart exposes, which the host page's CSS styles with `::part()` rules on the
 * chart's host element, such as `.my-chart::part(plot-area) { cursor: crosshair; }`. Page rules
 * take precedence over the chart's own styles for the same element.
 *
 * - `background`: fills the whole chart beneath everything it draws, with the chart's `background`
 *   option or else the theme's `--chartgl-background`. The GPU canvas clears to the colour this
 *   element ends up with, read again on `refreshTheme()`, so a `::part(background)` rule reaches
 *   GPU charts then.
 * - `plot-area`: the element over the plot area that receives pointer events. It sits above the
 *   SVG overlay, so a fill on it hides the chart: use it for cursors and outlines.
 * - `svg-overlay`: the SVG element covering the chart, holding axes, grid, labels and SVG-drawn
 *   charts. Its `color`, `font-family` and `font-size` come from the theme and are inherited by
 *   what plugins draw in it.
 * - `html-overlay`: the element covering the chart, above everything else, holding HTML overlays
 *   such as the tooltip and the legend. Its text styles come from the theme, as the SVG overlay's.
 *
 * **Naming convention.** Part names are kebab-case. The chart core's are named after the surface,
 * as above. A plugin names its own parts after its type without the `chart` prefix: the root
 * element is the bare name, and elements inside it add a suffix, so `chartTooltip` exposes
 * `tooltip` and, for example, `tooltip-row`, and `chartLegend` exposes `legend` and `legend-item`.
 * Each plugin documents its parts.
 */
export type ChartPart = 'background' | 'plot-area' | 'svg-overlay' | 'html-overlay';

/** One plugin's own surfaces: a group in the SVG overlay and a container in the HTML overlay. */
export interface PluginSurfaces {
  readonly svgGroup: SVGGElement;
  readonly htmlContainer: HTMLDivElement;
}

/**
 * The chart's drawing surfaces, in its host's shadow root (Architecture §5). Bottom to top:
 * 1. a background, which fills the host with the chart's background colour;
 * 2. the GPU canvas, once {@link ChartLayers.insertGpuCanvas} adds it (FEAT-007);
 * 3. the SVG overlay, covering the host;
 * 4. the event surface, covering the plot area only;
 * 5. the HTML overlay, covering the host.
 *
 * The shadow root is open. A host that already has one, for example after a chart on it was
 * disposed, has it reused.
 */
export class ChartLayers {
  /** The host's shadow root, holding the surfaces. */
  readonly shadowRoot: ShadowRoot;
  /** The SVG overlay: axes, grid, labels, SVG-rendered charts. D3 can select it. */
  readonly svgOverlay: SVGSVGElement;
  /** The event surface: the single source of pointer events over the plot area. */
  readonly eventSurface: HTMLDivElement;
  /** The HTML overlay: tooltip, legend. Its content ignores pointer events unless it opts in. */
  readonly htmlOverlay: HTMLDivElement;
  readonly #style: HTMLStyleElement;
  readonly #background: HTMLDivElement;
  #gpuCanvas: HTMLCanvasElement | undefined;

  /** Attaches or reuses `host`'s shadow root and adds the surfaces to it. */
  constructor(host: HTMLElement) {
    const { ownerDocument } = host;
    this.shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: 'open' });

    this.#style = ownerDocument.createElement('style');
    this.#style.textContent = BASE_STYLES;

    this.#background = ownerDocument.createElement('div');
    this.#background.className = 'background';
    setPart(this.#background, 'background');

    this.svgOverlay = ownerDocument.createElementNS(SVG_NS, 'svg');
    this.svgOverlay.classList.add('svg-overlay');
    setPart(this.svgOverlay, 'svg-overlay');

    this.eventSurface = ownerDocument.createElement('div');
    this.eventSurface.className = 'event-surface';
    setPart(this.eventSurface, 'plot-area');

    this.htmlOverlay = ownerDocument.createElement('div');
    this.htmlOverlay.className = 'html-overlay';
    setPart(this.htmlOverlay, 'html-overlay');

    this.shadowRoot.append(this.#style, this.#background, this.svgOverlay, this.eventSurface, this.htmlOverlay);
  }

  /** The GPU canvas, once inserted. */
  get gpuCanvas(): HTMLCanvasElement | undefined {
    return this.#gpuCanvas;
  }

  /** Places the event surface over the layout's plot area. */
  applyLayout(layout: ChartLayout): void {
    const { style } = this.eventSurface;
    const { left, top, width, height } = layout.plotArea;
    style.setProperty('left', `${left}px`);
    style.setProperty('top', `${top}px`);
    style.setProperty('width', `${width}px`);
    style.setProperty('height', `${height}px`);
  }

  /**
   * Fills the chart with `color`, through CSSOM (Architecture §11). `undefined` removes it, leaving
   * the theme's `--chartgl-background`, or a page `::part(background)` rule.
   */
  setBackground(color: string | undefined): void {
    if (color === undefined) this.#background.style.removeProperty('background-color');
    else this.#background.style.setProperty('background-color', color);
  }

  /**
   * The background colour as the browser computed it: custom properties resolved, and, in
   * browsers, normalised to `rgb()` or `rgba()` for sRGB colours. Empty if the host isn't in a
   * document. Reading it makes the browser compute styles, so the GPU layer reads it only when the
   * background changes.
   */
  computedBackground(): string {
    const view = this.#background.ownerDocument.defaultView;
    return view?.getComputedStyle(this.#background).backgroundColor ?? '';
  }

  /**
   * Inserts the GPU canvas in its slot, above the background and beneath the SVG overlay, the
   * event surface and the HTML overlay, sized to cover the host. The GPU layer calls this when a
   * plugin first asks for GPU access. The canvas is removed with the other surfaces.
   */
  insertGpuCanvas(canvas: HTMLCanvasElement): void {
    canvas.classList.add('gpu-canvas');
    this.shadowRoot.insertBefore(canvas, this.svgOverlay);
    this.#gpuCanvas = canvas;
  }

  /**
   * Creates a plugin's SVG group and HTML container and appends them to the overlays, after every
   * other plugin's. Each carries the plugin's name in a `data-plugin` attribute. The container
   * covers the whole chart. {@link ChartLayers.orderPluginSurfaces} moves them into place.
   */
  createPluginSurfaces(pluginName: string): PluginSurfaces {
    const svgGroup = this.svgOverlay.ownerDocument.createElementNS(SVG_NS, 'g');
    svgGroup.setAttribute('data-plugin', pluginName);
    const htmlContainer = this.htmlOverlay.ownerDocument.createElement('div');
    htmlContainer.className = 'plugin-container';
    htmlContainer.setAttribute('data-plugin', pluginName);
    this.svgOverlay.append(svgGroup);
    this.htmlOverlay.append(htmlContainer);
    return { svgGroup, htmlContainer };
  }

  /**
   * Puts the plugins' surfaces in `ordered`'s order at the end of each overlay. Surfaces already
   * in place aren't touched, so an unchanged order makes no DOM change.
   */
  orderPluginSurfaces(ordered: readonly PluginSurfaces[]): void {
    placeInOrder(this.svgOverlay, ordered.map((surfaces) => surfaces.svgGroup));
    placeInOrder(this.htmlOverlay, ordered.map((surfaces) => surfaces.htmlContainer));
  }

  /** Removes every node these layers added to the shadow root, styles included. */
  remove(): void {
    for (const node of [this.#style, this.#background, this.#gpuCanvas, this.svgOverlay, this.eventSurface, this.htmlOverlay]) {
      node?.remove();
    }
    this.#gpuCanvas = undefined;
  }
}

/** Exposes `element` as the shadow part `name`. */
function setPart(element: Element, name: ChartPart): void {
  element.setAttribute('part', name);
}

/**
 * Moves `nodes` so they are the last children of `parent`, in this order, moving only those out of
 * place. Walks from the end, so every node only needs to sit right before the one after it.
 */
function placeInOrder(parent: Element, nodes: readonly Element[]): void {
  let next: Element | null = null;
  for (let index = nodes.length - 1; index >= 0; index--) {
    const node = nodes[index];
    if (node.parentNode !== parent || node.nextSibling !== next) parent.insertBefore(node, next);
    next = node;
  }
}
