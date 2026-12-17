// The range handle's grips (FEAT-033 FR 4, FR 5, FR 12): invisible, focusable elements over each
// handle in the plugin's HTML container. The HTML overlay sits above the event surface, so a grip
// takes the pointer before the event surface does: dragging a grip never reaches pan, zoom, point
// selection or hover. Each grip is an ARIA slider, operable with the arrow keys.
//
// The one stylesheet, for `:focus-visible`, which inline styles can't express, holds only constant
// text: the focus-ring colour reaches it through a custom property set with CSSOM (Architecture §11).
import type { ChartTheme } from '../../core/plugin-api.js';
import type { HandleSide } from './range-rules.js';

type CssDeclarations = Readonly<Record<string, string>>;

/** Marks the grips, so the stylesheet below reaches only them. */
const GRIP_ATTRIBUTE = 'data-chartgl-range-handle';

/** The custom property holding the theme's focus-ring colour, set on each grip through CSSOM. */
const FOCUS_RING_PROPERTY = '--range-handle-focus-ring-color';

// Constant text: no theme value or string from data is ever written into it (Architecture §11).
// A page's `::part(range-handle-grip):focus-visible` rule takes precedence over it.
const FOCUS_STYLES = `
[${GRIP_ATTRIBUTE}]:focus-visible {
  outline: 2px solid var(${FOCUS_RING_PROPERTY});
  outline-offset: -2px;
}
`;

const GRIP_STYLES: CssDeclarations = {
  position: 'absolute',
  'box-sizing': 'border-box',
  margin: '0',
  padding: '0',
  'background-color': 'transparent',
  cursor: 'col-resize',
  // The HTML overlay ignores pointer events; a grip takes them.
  'pointer-events': 'auto',
  // A touch drag on a grip moves the handle, not the page.
  'touch-action': 'none',
  'user-select': 'none',
  '-webkit-user-select': 'none',
  '-webkit-tap-highlight-color': 'transparent',
};

/**
 * The grips' accessible names. Not options in v1 (FEAT-033 §10 lists none); see things-to-flag.
 */
const NAMES: Readonly<Record<HandleSide | 'single', string>> = {
  start: 'Range start',
  end: 'Range end',
  single: 'Range position',
};

/** What a grip reports to assistive technology: its value and the values it can take. */
export interface GripValue {
  readonly value: number;
  readonly text: string;
  readonly min: number | undefined;
  readonly max: number | undefined;
}

/** What the grips tell the plugin. */
export interface GripHandlers {
  /** A primary-button press or a touch on a grip: a drag starts, and the pointer is captured. */
  dragStart(side: HandleSide, event: PointerEvent): void;
  /** The captured pointer moved. */
  dragMove(event: PointerEvent): void;
  /** The captured pointer was released or cancelled, or lost its capture. */
  dragEnd(event: PointerEvent): void;
  /** An arrow key on a focused grip: -1 for left, 1 for right. */
  step(side: HandleSide, direction: -1 | 1): void;
}

function applyStyles(element: HTMLElement, declarations: CssDeclarations): void {
  for (const [property, value] of Object.entries(declarations)) element.style.setProperty(property, value);
}

/** The two grips in one chart. Hidden until placed. */
export class RangeHandleGrips {
  readonly #style: HTMLStyleElement;
  readonly #grips: Readonly<Record<HandleSide, HTMLDivElement>>;
  #single = false;

  /**
   * @param container - The plugin's HTML container, covering the whole chart.
   * @param signal - Aborts when the plugin is disposed, releasing every listener added here.
   */
  constructor(container: HTMLElement, handlers: GripHandlers, signal: AbortSignal) {
    const document = container.ownerDocument;
    this.#style = document.createElement('style');
    this.#style.textContent = FOCUS_STYLES;

    const create = (side: HandleSide): HTMLDivElement => {
      const grip = document.createElement('div');
      grip.setAttribute(GRIP_ATTRIBUTE, side);
      grip.setAttribute('part', 'range-handle-grip');
      grip.setAttribute('role', 'slider');
      grip.setAttribute('aria-orientation', 'horizontal');
      grip.setAttribute('aria-label', NAMES[side]);
      grip.tabIndex = 0;
      applyStyles(grip, GRIP_STYLES);
      grip.style.setProperty('display', 'none');

      const options = { signal };
      grip.addEventListener(
        'pointerdown',
        (event) => {
          // The primary button, a touch or a pen contact (FR 4).
          if (event.button !== 0 || !event.isPrimary) return;
          // No text selection or emulated mouse events from the drag.
          event.preventDefault();
          // Focused like a native slider, so the arrow keys continue from here.
          grip.focus({ preventScroll: true });
          try {
            grip.setPointerCapture(event.pointerId);
          } catch {
            // Not an active pointer, as with synthetic events: the drag works while over the grip.
          }
          handlers.dragStart(side, event);
        },
        options,
      );
      grip.addEventListener('pointermove', (event) => handlers.dragMove(event), options);
      grip.addEventListener('pointerup', (event) => handlers.dragEnd(event), options);
      grip.addEventListener('pointercancel', (event) => handlers.dragEnd(event), options);
      grip.addEventListener('lostpointercapture', (event) => handlers.dragEnd(event), options);
      grip.addEventListener(
        'keydown',
        (event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
          if (direction === 0) return;
          // The arrow key moves the handle, not the page.
          event.preventDefault();
          handlers.step(side, direction);
        },
        options,
      );
      return grip;
    };

    // Start before end: the tab order (FR 12).
    this.#grips = { start: create('start'), end: create('end') };
    container.append(this.#style, this.#grips.start, this.#grips.end);
  }

  /** Applies the theme's focus-ring colour. */
  applyTheme(theme: ChartTheme): void {
    for (const grip of Object.values(this.#grips)) grip.style.setProperty(FOCUS_RING_PROPERTY, theme.focusRingColor);
  }

  /** Single-bar mode: the start grip moves the one bar, and is named for it; the end grip is gone. */
  setSingle(single: boolean): void {
    if (single === this.#single) return;
    this.#single = single;
    this.#grips.start.setAttribute('aria-label', single ? NAMES.single : NAMES.start);
    if (single) this.#hideGrip(this.#grips.end);
  }

  /**
   * Shows `side`'s grip over the plot's height, `halfWidth` pixels each side of `x`, in the
   * container's pixels, which are the SVG overlay's.
   */
  place(side: HandleSide, x: number, top: number, height: number, halfWidth: number, value: GripValue): void {
    const grip = this.#grips[side];
    if (side === 'end' && this.#single) return;
    const { style } = grip;
    style.setProperty('left', `${x - halfWidth}px`);
    style.setProperty('top', `${top}px`);
    style.setProperty('width', `${2 * halfWidth}px`);
    style.setProperty('height', `${height}px`);
    style.removeProperty('display');
    grip.setAttribute('aria-valuenow', String(value.value));
    grip.setAttribute('aria-valuetext', value.text);
    setOptionalAttribute(grip, 'aria-valuemin', value.min);
    setOptionalAttribute(grip, 'aria-valuemax', value.max);
  }

  /** Hides both grips: they're out of the tab order and take no pointer. */
  hide(): void {
    this.#hideGrip(this.#grips.start);
    this.#hideGrip(this.#grips.end);
  }

  /** Releases `pointerId`'s capture on either grip, if it holds one. */
  releasePointer(pointerId: number): void {
    for (const grip of Object.values(this.#grips)) {
      try {
        if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId);
      } catch {
        // The pointer is already gone: nothing is captured.
      }
    }
  }

  /** Removes the grips and their stylesheet, releasing focus inside them first. */
  remove(): void {
    for (const grip of Object.values(this.#grips)) {
      this.#blurIfFocused(grip);
      grip.remove();
    }
    this.#style.remove();
  }

  #hideGrip(grip: HTMLDivElement): void {
    // Focus never stays on an element that's hidden.
    this.#blurIfFocused(grip);
    grip.style.setProperty('display', 'none');
  }

  #blurIfFocused(grip: HTMLDivElement): void {
    const root = grip.getRootNode() as Node & { readonly activeElement?: Element | null };
    if (root.activeElement === grip) grip.blur();
  }
}

function setOptionalAttribute(element: Element, name: string, value: number | undefined): void {
  if (value === undefined || !Number.isFinite(value)) element.removeAttribute(name);
  else element.setAttribute(name, String(value));
}
