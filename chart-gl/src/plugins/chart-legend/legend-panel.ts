// The legend's DOM: a themed panel in the plugin's HTML container that host CSS reaches through
// `::part(legend)`, holding one native toggle button per legend item and, when collapsible, a
// disclosure button. Every string goes in through `textContent` or an attribute, and every style
// through CSSOM, one property at a time (Architecture §11). Items are kept and updated in place:
// a cell is written only when its label, colour or state changed (FEAT-014 §13).
//
// The one stylesheet, for `:focus-visible` and `:hover`, which inline styles can't express, holds
// only constant text: the focus-ring colour reaches it through a custom property set with CSSOM.
import type { ChartLayout, ChartLegendItem, ChartTheme } from '../../core/plugin-api.js';
import type { LegendPosition, ResolvedChartLegendOptions } from './chart-legend-options.js';

type CssDeclarations = Readonly<Record<string, string>>;

/** The distance between the legend and the chart's edges, in CSS pixels: time-chart's. */
const INSET = 20;

/** Marks the panel, so the stylesheet below reaches only legends. */
const LEGEND_ATTRIBUTE = 'data-chartgl-legend';

/** The custom property holding the theme's focus-ring colour, set on the panel through CSSOM. */
const FOCUS_RING_PROPERTY = '--legend-focus-ring-color';

/**
 * The accessible name of the panel, and the disclosure button's text. Not an option in v1
 * (FEAT-014 §10 lists none); see things-to-flag.
 */
const LEGEND_TEXT = 'Legend';

// Constant text: no theme value or string from data is ever written into it (Architecture §11).
// A page's `::part(legend-item):focus-visible` rule takes precedence over it.
const FOCUS_STYLES = `
[${LEGEND_ATTRIBUTE}]:focus-visible,
[${LEGEND_ATTRIBUTE}] button:focus-visible {
  outline: 2px solid var(${FOCUS_RING_PROPERTY});
  outline-offset: -2px;
}
[${LEGEND_ATTRIBUTE}] button:hover {
  background-color: rgba(127, 127, 127, 0.15);
}
`;

const PANEL_STYLES: CssDeclarations = {
  position: 'absolute',
  display: 'none',
  'flex-direction': 'column',
  'box-sizing': 'border-box',
  overflow: 'hidden',
  'border-style': 'solid',
  'border-width': '1px',
  'border-radius': '3px',
  padding: '3px',
  'line-height': '1.4',
  'box-shadow': '0 1px 4px rgba(0, 0, 0, 0.12)',
  'pointer-events': 'auto',
  'user-select': 'none',
  '-webkit-user-select': 'none',
};

/** Resets a native button to inherit the panel's look, with a touch-sized target (WCAG 2.5.8). */
const BUTTON_STYLES: CssDeclarations = {
  appearance: 'none',
  display: 'flex',
  'align-items': 'center',
  gap: '6px',
  width: '100%',
  'min-height': '24px',
  'box-sizing': 'border-box',
  margin: '0',
  padding: '2px 4px',
  border: '0',
  'border-radius': '2px',
  'background-color': 'transparent',
  color: 'inherit',
  font: 'inherit',
  'line-height': 'inherit',
  'text-align': 'start',
  cursor: 'pointer',
};

const TOGGLE_STYLES: CssDeclarations = { flex: 'none', 'justify-content': 'space-between' };

const LIST_STYLES: CssDeclarations = {
  margin: '0',
  padding: '0',
  'list-style': 'none',
  flex: '1 1 auto',
  'min-height': '0',
  'overflow-x': 'hidden',
  'overflow-y': 'auto',
  'overscroll-behavior': 'contain',
};

const ENTRY_STYLES: CssDeclarations = { margin: '0', padding: '0' };

const SWATCH_STYLES: CssDeclarations = {
  flex: 'none',
  width: '10px',
  height: '10px',
  'border-radius': '2px',
  // Forced-colours modes drop backgrounds, which would blank every swatch.
  'forced-color-adjust': 'none',
};

/** Long labels are truncated with an ellipsis; the full text stays the button's accessible name. */
const LABEL_STYLES: CssDeclarations = {
  'min-width': '0',
  'max-width': '15em',
  overflow: 'hidden',
  'text-overflow': 'ellipsis',
  'white-space': 'nowrap',
};

/** How a hidden item's swatch is de-emphasized: still a filled square, faded. */
const HIDDEN_SWATCH_OPACITY = '0.3';

function applyStyles(element: HTMLElement, declarations: CssDeclarations): void {
  for (const [property, value] of Object.entries(declarations)) element.style.setProperty(property, value);
}

/** One item's elements, with what was last written to them. */
interface ItemView {
  readonly key: string;
  readonly entry: HTMLLIElement;
  readonly button: HTMLButtonElement;
  readonly swatch: HTMLSpanElement;
  readonly label: HTMLSpanElement;
  // Each `undefined` until first written, so the first write sets everything.
  color: string | undefined;
  text: string | undefined;
  visible: boolean | undefined;
  /** The newest item's toggle, called on activation. */
  toggle: () => void;
}

/** The legend panel in one chart. Hidden while there are no items. */
export class LegendPanel {
  readonly #document: Document;
  readonly #signal: AbortSignal;
  readonly #style: HTMLStyleElement;
  readonly #panel: HTMLDivElement;
  readonly #disclosure: HTMLButtonElement;
  readonly #indicator: HTMLSpanElement;
  readonly #list: HTMLUListElement;
  readonly #views = new Map<string, ItemView>();
  /** The items' views in display order. */
  #order: ItemView[] = [];
  #collapsible = false;
  #collapsed = false;
  #shown = false;

  /**
   * @param container - The plugin's HTML container.
   * @param signal - Aborts when the plugin is disposed, releasing every listener added here.
   */
  constructor(container: HTMLElement, signal: AbortSignal) {
    this.#document = container.ownerDocument;
    this.#signal = signal;
    const doc = this.#document;

    this.#style = doc.createElement('style');
    this.#style.textContent = FOCUS_STYLES;

    this.#panel = doc.createElement('div');
    this.#panel.setAttribute('part', 'legend');
    this.#panel.setAttribute(LEGEND_ATTRIBUTE, '');
    // A named group, so screen readers announce "Legend" on entering it.
    this.#panel.setAttribute('role', 'group');
    this.#panel.setAttribute('aria-label', LEGEND_TEXT);
    // Focusable by script only: focus lands here when the focused item is removed (FR 7).
    this.#panel.tabIndex = -1;
    applyStyles(this.#panel, PANEL_STYLES);

    this.#disclosure = doc.createElement('button');
    this.#disclosure.type = 'button';
    this.#disclosure.setAttribute('part', 'legend-toggle');
    applyStyles(this.#disclosure, BUTTON_STYLES);
    applyStyles(this.#disclosure, TOGGLE_STYLES);
    const disclosureText = doc.createElement('span');
    disclosureText.textContent = LEGEND_TEXT;
    this.#indicator = doc.createElement('span');
    this.#indicator.setAttribute('aria-hidden', 'true');
    this.#disclosure.append(disclosureText, this.#indicator);
    this.#disclosure.addEventListener('click', () => this.#setCollapsed(!this.#collapsed), { signal });

    this.#list = doc.createElement('ul');
    this.#list.setAttribute('part', 'legend-list');
    // `list-style: none` makes Safari drop the list role; restating it keeps "list, 3 items".
    this.#list.setAttribute('role', 'list');
    applyStyles(this.#list, LIST_STYLES);

    this.#panel.append(this.#list);
    container.append(this.#style, this.#panel);
  }

  /** Applies the theme's legend colours, font and focus-ring colour. */
  applyTheme(theme: ChartTheme): void {
    const { style } = this.#panel;
    style.setProperty('background-color', theme.legend.background);
    style.setProperty('border-color', theme.legend.borderColor);
    style.setProperty('color', theme.legend.textColor);
    style.setProperty('font-size', `${theme.fontSize}px`);
    // An empty family means the host's: inherited from the HTML overlay.
    if (theme.fontFamily.trim() === '') style.removeProperty('font-family');
    else style.setProperty('font-family', theme.fontFamily);
    style.setProperty(FOCUS_RING_PROPERTY, theme.focusRingColor);
  }

  /** Keeps the panel inside the chart: beyond these bounds, the item list scrolls (FR 9). */
  applyLayout(layout: ChartLayout): void {
    const { style } = this.#panel;
    style.setProperty('max-width', `${Math.max(0, layout.width - 2 * INSET)}px`);
    style.setProperty('max-height', `${Math.max(0, layout.height - 2 * INSET)}px`);
  }

  /** Applies the corner and the layout. A legend that becomes collapsible takes `defaultCollapsed`. */
  applyOptions(options: ResolvedChartLegendOptions): void {
    this.#place(options.position);
    if (options.collapsible === this.#collapsible) return;
    const focused = this.#focused();
    this.#collapsible = options.collapsible;
    if (options.collapsible) {
      this.#panel.prepend(this.#disclosure);
      this.#setCollapsed(options.defaultCollapsed);
    } else {
      this.#disclosure.remove();
      this.#setCollapsed(false);
      // The focused disclosure button is gone: focus the first item instead.
      if (focused === this.#disclosure) this.#focusFallback(this.#order[0]?.button);
    }
  }

  /**
   * Shows `items`, in their order, reusing the elements of items already shown and writing only
   * what changed. If the focused item is removed, focus moves to the item after it, or to the
   * panel when it was the last (FR 7).
   */
  sync(items: readonly ChartLegendItem[]): void {
    const next: ItemView[] = [];
    const keys = new Set<string>();
    for (const item of items) {
      // Ids are scoped per chart-type plugin (FEAT-005). A plugin repeating one of its own ids
      // breaks the contract; its items are still shown, each under its own key.
      const base = `${item.plugin}\u0000${item.id}`;
      let key = base;
      for (let copy = 1; keys.has(key); copy++) key = `${base}\u0000${copy}`;
      keys.add(key);
      const view = this.#views.get(key) ?? this.#createView(key);
      this.#write(view, item);
      next.push(view);
    }

    const focused = this.#focused();
    let focusedRemoved = false;
    let successor: HTMLElement | undefined;
    this.#order.forEach((view, index) => {
      if (keys.has(view.key)) return;
      if (view.button === focused) {
        focusedRemoved = true;
        successor = this.#order.slice(index + 1).find((candidate) => keys.has(candidate.key))?.button;
      }
      view.entry.remove();
      this.#views.delete(view.key);
    });

    placeInOrder(this.#list, next.map((view) => view.entry));
    this.#order = next;
    this.#setShown(next.length > 0);
    if (focusedRemoved) this.#focusFallback(successor);
    // Browsers drop focus from an element that's moved, as when items are reordered: give it back.
    else if (focused !== null && focused.isConnected && focused !== this.#focused()) (focused as HTMLElement).focus();
  }

  /**
   * Removes the panel and its stylesheet. Focus inside it is released first, so it never stays on
   * a removed element (FR 14).
   */
  remove(): void {
    (this.#focused() as HTMLElement | null)?.blur();
    this.#panel.remove();
    this.#style.remove();
    this.#views.clear();
    this.#order = [];
  }

  #createView(key: string): ItemView {
    const doc = this.#document;
    const entry = doc.createElement('li');
    applyStyles(entry, ENTRY_STYLES);
    const button = doc.createElement('button');
    button.type = 'button';
    button.setAttribute('part', 'legend-item');
    applyStyles(button, BUTTON_STYLES);
    const swatch = doc.createElement('span');
    swatch.setAttribute('part', 'legend-swatch');
    // Decorative: the name and the pressed state carry the meaning.
    swatch.setAttribute('aria-hidden', 'true');
    applyStyles(swatch, SWATCH_STYLES);
    const label = doc.createElement('span');
    label.setAttribute('part', 'legend-label');
    applyStyles(label, LABEL_STYLES);
    button.append(swatch, label);
    entry.append(button);

    const view: ItemView = {
      key,
      entry,
      button,
      swatch,
      label,
      color: undefined,
      text: undefined,
      visible: undefined,
      toggle: () => {},
    };
    // A native button activates on click, Enter and Space, and keeps focus: the element is reused
    // across updates (FR 4, FR 7). A toggle that throws is reported by the core, naming its plugin,
    // and the item keeps its state (§14).
    button.addEventListener('click', () => view.toggle(), { signal: this.#signal });
    this.#views.set(key, view);
    return view;
  }

  #write(view: ItemView, item: ChartLegendItem): void {
    view.toggle = item.toggle;
    if (view.color !== item.color) {
      view.color = item.color;
      // Cleared first: the browser ignores a colour it doesn't accept, which would otherwise leave
      // the previous colour in place.
      view.swatch.style.removeProperty('background-color');
      if (item.color !== '') view.swatch.style.setProperty('background-color', item.color);
    }
    if (view.text !== item.label) {
      view.text = item.label;
      // Text only, never HTML (Architecture §11). The title shows a truncated label in full.
      view.label.textContent = item.label;
      view.button.setAttribute('title', item.label);
    }
    if (view.visible !== item.visible) {
      view.visible = item.visible;
      // Pressed means shown. The state is also shown without colour: a faded swatch and a
      // struck-through label (WCAG 1.4.1).
      view.button.setAttribute('aria-pressed', String(item.visible));
      if (item.visible) {
        view.swatch.style.removeProperty('opacity');
        view.label.style.removeProperty('text-decoration');
      } else {
        view.swatch.style.setProperty('opacity', HIDDEN_SWATCH_OPACITY);
        view.label.style.setProperty('text-decoration', 'line-through');
      }
    }
  }

  #place(position: LegendPosition): void {
    const { style } = this.#panel;
    const [vertical, horizontal] = position.split('-') as ['top' | 'bottom', 'left' | 'right'];
    for (const edge of ['top', 'bottom', 'left', 'right']) {
      if (edge === vertical || edge === horizontal) style.setProperty(edge, `${INSET}px`);
      else style.removeProperty(edge);
    }
  }

  #setCollapsed(collapsed: boolean): void {
    const focused = this.#focused();
    this.#collapsed = collapsed;
    this.#disclosure.setAttribute('aria-expanded', String(!collapsed));
    this.#indicator.textContent = collapsed ? '▼' : '▲';
    if (collapsed) this.#list.style.setProperty('display', 'none');
    else this.#list.style.removeProperty('display');
    // Closing the list under a focused item gives focus to the button that opens it again.
    if (collapsed && focused !== null && this.#list.contains(focused)) this.#disclosure.focus();
  }

  #setShown(shown: boolean): void {
    if (shown === this.#shown) return;
    this.#shown = shown;
    // No items, no panel: an empty legend takes no space and no keyboard focus.
    this.#panel.style.setProperty('display', shown ? 'flex' : 'none');
  }

  /** Focuses `target`, or the panel itself, when it's on show. */
  #focusFallback(target: HTMLElement | undefined): void {
    if (!this.#shown) return;
    (target ?? this.#panel).focus();
  }

  /** The focused element, if it's inside the panel. */
  #focused(): Element | null {
    const root = this.#panel.getRootNode() as Node & { readonly activeElement?: Element | null };
    const active = root.activeElement ?? null;
    return active !== null && this.#panel.contains(active) ? active : null;
  }
}

/**
 * Moves `nodes` so they are the children of `parent`, in this order, moving only those out of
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
