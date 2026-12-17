// Colour parsing for the theme (FEAT-008): any colour syntax the browser accepts, converted to
// sRGB. d3-color reads the common forms directly; the browser normalises the rest, and colours it
// keeps in another colour space, such as `oklch()`, are converted by drawing them on a 1 × 1 canvas.
import { color as parseD3Color, rgb } from 'd3-color';

import type { Rgba } from './clear-color.js';

/** A colour the theme resolved: as a CSS string, and as channels for the GPU. */
export interface ResolvedColor {
  /** `rgb(r, g, b)`, or `rgba(r, g, b, a)` when translucent: sRGB, channels rounded to 0–255. */
  readonly css: string;
  /** Red, green, blue and alpha, each from 0 to 1, not premultiplied. */
  readonly rgba: Rgba;
}

function clampByte(value: number): number {
  return Number.isFinite(value) ? Math.min(255, Math.max(0, Math.round(value))) : 0;
}

function clampUnit(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** A colour from channels 0–255 and alpha 0–1, normalised as the theme formats colours. */
function fromChannels(red: number, green: number, blue: number, alpha: number): ResolvedColor {
  const r = clampByte(red);
  const g = clampByte(green);
  const b = clampByte(blue);
  const a = clampUnit(alpha);
  return Object.freeze({
    css: rgb(r, g, b, a).formatRgb(),
    rgba: Object.freeze([r / 255, g / 255, b / 255, a]) as Rgba,
  });
}

/**
 * Parses a colour with d3-color alone: hex, comma-separated `rgb()`, `rgba()`, `hsl()` and
 * `hsla()`, named colours and `transparent`. Pure: no DOM is touched.
 *
 * @returns The colour, or `undefined` for any other syntax.
 */
export function parseColorWithD3(value: string): ResolvedColor | undefined {
  const parsed = parseD3Color(value.trim());
  if (parsed === null) return undefined;
  const { r, g, b, opacity } = parsed.rgb();
  return fromChannels(r, g, b, opacity);
}

/**
 * A hidden element in the chart's shadow root, connected only while it's used, through which the
 * browser parses and computes CSS values. It inherits from the host, so `currentColor`, `em` and
 * `%` resolve as they would for the chart's own elements.
 */
export class StyleProbe {
  readonly #parent: ParentNode & Node;
  #element: HTMLSpanElement | undefined;
  #depth = 0;

  constructor(parent: ParentNode & Node) {
    this.#parent = parent;
  }

  /** Runs `use` with the probe connected, then disconnects it. Nested calls share it. */
  use<T>(use: (element: HTMLElement) => T): T {
    const element = this.#connect();
    this.#depth += 1;
    try {
      return use(element);
    } finally {
      this.#depth -= 1;
      if (this.#depth === 0) element.remove();
    }
  }

  /**
   * Whether the browser accepts `value` for `property`, set alone through CSSOM, and if so, its
   * computed value. `undefined` if it's rejected.
   */
  compute(property: string, value: string): string | undefined {
    return this.use((element) => {
      const { style } = element;
      style.removeProperty(property);
      style.setProperty(property, value);
      if (style.getPropertyValue(property) === '') return undefined;
      const computed = element.ownerDocument.defaultView?.getComputedStyle(element).getPropertyValue(property) ?? '';
      style.removeProperty(property);
      return computed.trim();
    });
  }

  #connect(): HTMLSpanElement {
    if (this.#element === undefined) {
      const element = (this.#parent.ownerDocument ?? (this.#parent as Document)).createElement('span');
      element.setAttribute('aria-hidden', 'true');
      element.style.setProperty('display', 'none');
      this.#element = element;
    }
    if (this.#element.parentNode !== this.#parent) this.#parent.appendChild(this.#element);
    return this.#element;
  }
}

/**
 * Parses CSS colours the way the theme does: any syntax the browser accepts, converted to sRGB.
 *
 * 1. d3-color reads the common forms without touching the DOM.
 * 2. Otherwise the browser parses the value on a {@link StyleProbe}: a value it rejects isn't a
 *    colour. Its computed value is normalised to `rgb()` for sRGB colours, which d3-color reads.
 * 3. Colours the browser keeps in another colour space, such as `oklch()`, `lab()` or `color()`,
 *    are drawn on a 1 × 1 2D canvas and read back as sRGB bytes. Colours outside the sRGB gamut
 *    are mapped into it, and translucent ones lose some precision to 8-bit premultiplied storage.
 */
export class ColorResolver {
  readonly #probe: StyleProbe;
  /** The 2D context used for conversions: `undefined` until first needed, `null` if unavailable. */
  #context: CanvasRenderingContext2D | null | undefined;

  constructor(probe: StyleProbe) {
    this.#probe = probe;
  }

  /**
   * Parses one colour.
   *
   * @returns The colour, or `undefined` if `value` is empty, isn't a colour the browser accepts, or
   *   can't be converted to sRGB here.
   */
  resolve(value: string): ResolvedColor | undefined {
    const text = value.trim();
    if (text === '') return undefined;
    return parseColorWithD3(text) ?? this.#resolveInBrowser(text);
  }

  #resolveInBrowser(text: string): ResolvedColor | undefined {
    const computed = this.#probe.compute('color', text);
    if (computed === undefined) return undefined;
    return parseColorWithD3(computed) ?? this.#rasterize(computed === '' ? text : computed);
  }

  /** Draws the colour on a 1 × 1 canvas and reads its sRGB bytes back. */
  #rasterize(value: string): ResolvedColor | undefined {
    const context = this.#canvasContext();
    if (context === null) return undefined;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = '#000';
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    return fromChannels(red, green, blue, alpha / 255);
  }

  #canvasContext(): CanvasRenderingContext2D | null {
    if (this.#context === undefined) {
      this.#context = this.#probe.use((element) => {
        const canvas = element.ownerDocument.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        try {
          return canvas.getContext('2d', { willReadFrequently: true });
        } catch {
          return null;
        }
      });
    }
    return this.#context;
  }
}
