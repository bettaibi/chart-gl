// The tooltip's DOM: a positioning wrapper in the plugin's HTML container, holding the themed panel
// that host CSS reaches through `::part(tooltip)`. Every string goes in through `textContent` and
// every style through CSSOM, one property at a time (Architecture §11). Rows are kept and updated in
// place, and a cell is written only when its text or colour changed (FEAT-013 FR 12).
import type { ChartTheme } from '../../core/plugin-api.js';
import { placeTooltip } from './tooltip-placement.js';

/** The header's content: the x label and the formatted x value. */
export interface TooltipHeaderModel {
  readonly label: string;
  readonly value: string;
}

/** One row's content. */
export interface TooltipRowModel {
  /** The swatch's CSS colour. */
  readonly color: string;
  /** The series' name, or the item's own label. */
  readonly name: string;
  /** The per-point label, `''` for none. */
  readonly label: string;
  /** The formatted value, `''` for none. */
  readonly value: string;
}

/** The cells of one table row, with what was last written to them. */
interface RowCells {
  readonly row: HTMLTableRowElement;
  readonly swatch: HTMLSpanElement;
  readonly name: HTMLTableCellElement;
  readonly label: HTMLTableCellElement;
  readonly value: HTMLTableCellElement;
  color: string;
  nameText: string;
  labelText: string;
  valueText: string;
}

type CssDeclarations = Readonly<Record<string, string>>;

/** `Node.TEXT_NODE`, as a constant so the check needs no `Node` global. */
const TEXT_NODE = 3;

const WRAPPER_STYLES: CssDeclarations = {
  position: 'absolute',
  left: '0',
  top: '0',
  display: 'none',
  'max-width': '100%',
  'box-sizing': 'border-box',
  'pointer-events': 'none',
};

const PANEL_STYLES: CssDeclarations = {
  'box-sizing': 'border-box',
  'border-style': 'solid',
  'border-width': '1px',
  'border-radius': '3px',
  padding: '3px 4px',
  'line-height': '1.4',
  'box-shadow': '0 1px 4px rgba(0, 0, 0, 0.12)',
  'user-select': 'none',
  '-webkit-user-select': 'none',
};

const TABLE_STYLES: CssDeclarations = { 'border-collapse': 'collapse', 'border-spacing': '0' };
const CELL_STYLES: CssDeclarations = { padding: '0 4px', 'vertical-align': 'baseline' };
const NAME_STYLES: CssDeclarations = { 'overflow-wrap': 'anywhere' };
const LABEL_STYLES: CssDeclarations = { 'overflow-wrap': 'anywhere', 'padding-left': '8px' };
const VALUE_STYLES: CssDeclarations = {
  'text-align': 'right',
  'white-space': 'nowrap',
  'font-variant-numeric': 'tabular-nums',
  'padding-left': '12px',
};
const SWATCH_STYLES: CssDeclarations = {
  display: 'inline-block',
  width: '8px',
  height: '8px',
  'border-radius': '2px',
};

function applyStyles(element: HTMLElement, declarations: CssDeclarations): void {
  for (const [property, value] of Object.entries(declarations)) element.style.setProperty(property, value);
}

/** Whether `value` is a DOM node, checked by shape so nodes from another frame qualify too. */
export function isDomNode(value: unknown): value is Node {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { nodeType?: unknown }).nodeType === 'number' &&
    typeof (value as { nodeName?: unknown }).nodeName === 'string'
  );
}

/** The tooltip panel in one chart. Hidden until shown. */
export class TooltipPanel {
  readonly #document: Document;
  readonly #wrapper: HTMLDivElement;
  readonly #panel: HTMLDivElement;
  readonly #table: HTMLTableElement;
  readonly #body: HTMLTableSectionElement;
  readonly #header: RowCells;
  readonly #rows: RowCells[] = [];
  readonly #custom: HTMLDivElement;
  #customNode: Node | undefined;
  #hasLabelColumn = false;
  #visible = false;
  /** The wrapper's last `transform`, so a stationary panel isn't written again. */
  #transform = '';

  constructor(container: HTMLElement) {
    this.#document = container.ownerDocument;
    this.#wrapper = this.#document.createElement('div');
    this.#wrapper.className = 'chart-tooltip';
    applyStyles(this.#wrapper, WRAPPER_STYLES);
    // `inert` makes hit-testing skip the panel and everything in it, custom content included, so
    // pointer events reach the plot as if it weren't there (FR 4). It also keeps the panel out of
    // the accessibility tree: the tooltip is pointer-only in v1 (§7).
    this.#wrapper.setAttribute('inert', '');

    this.#panel = this.#document.createElement('div');
    this.#panel.setAttribute('part', 'tooltip');
    applyStyles(this.#panel, PANEL_STYLES);

    this.#table = this.#document.createElement('table');
    applyStyles(this.#table, TABLE_STYLES);
    this.#body = this.#document.createElement('tbody');
    this.#table.append(this.#body);
    this.#header = this.#createRow('tooltip-header');
    this.#header.swatch.remove();
    for (const cell of [this.#header.name, this.#header.value]) cell.style.setProperty('font-weight', '600');

    this.#custom = this.#document.createElement('div');
    this.#custom.setAttribute('part', 'tooltip-content');

    this.#wrapper.append(this.#panel);
    container.append(this.#wrapper);
  }

  /** Applies the theme's tooltip colours and font. */
  applyTheme(theme: ChartTheme): void {
    const { style } = this.#panel;
    style.setProperty('background-color', theme.tooltip.background);
    style.setProperty('border-color', theme.tooltip.borderColor);
    style.setProperty('color', theme.tooltip.textColor);
    style.setProperty('font-size', `${theme.fontSize}px`);
    // An empty family means the host's: inherited from the HTML overlay.
    if (theme.fontFamily.trim() === '') style.removeProperty('font-family');
    else style.setProperty('font-family', theme.fontFamily);
  }

  /**
   * Shows the default content: an optional header and one row per model, reusing the rows already
   * there and writing only what changed.
   */
  showDefault(header: TooltipHeaderModel | undefined, rows: readonly TooltipRowModel[], hasLabelColumn: boolean): void {
    this.#customNode = undefined;
    if (this.#panel.firstChild !== this.#table || this.#panel.childNodes.length !== 1) this.#panel.replaceChildren(this.#table);

    if (hasLabelColumn !== this.#hasLabelColumn) {
      this.#hasLabelColumn = hasLabelColumn;
      for (const cells of [this.#header, ...this.#rows]) this.#showLabelCell(cells);
    }

    if (header === undefined) {
      this.#header.row.remove();
    } else {
      if (this.#body.firstChild !== this.#header.row) this.#body.prepend(this.#header.row);
      this.#write(this.#header, { color: '', name: header.label, label: '', value: header.value });
    }

    while (this.#rows.length < rows.length) {
      const cells = this.#createRow('tooltip-row');
      this.#rows.push(cells);
      this.#body.append(cells.row);
    }
    while (this.#rows.length > rows.length) this.#rows.pop()?.row.remove();
    rows.forEach((model, index) => this.#write(this.#rows[index], model));
  }

  /** Shows custom content: a node as it is, or a string as text. */
  showCustom(content: Node | string): void {
    if (this.#panel.firstChild !== this.#custom || this.#panel.childNodes.length !== 1) this.#panel.replaceChildren(this.#custom);
    if (typeof content === 'string') {
      this.#customNode = undefined;
      // Newlines in a string show as line breaks.
      this.#custom.style.setProperty('white-space', 'pre-wrap');
      const text = this.#custom.firstChild;
      const isSameText =
        this.#custom.childNodes.length === 1 && text?.nodeType === TEXT_NODE && text.nodeValue === content;
      if (!isSameText) this.#custom.textContent = content;
      return;
    }
    this.#custom.style.removeProperty('white-space');
    // The same node again is left in place, so a content function may keep one node and update it.
    if (content === this.#customNode) return;
    this.#customNode = content;
    this.#custom.replaceChildren(content);
  }

  /**
   * Makes the panel visible and places it next to the pointer, flipped and clamped to stay inside
   * the chart. Measures the panel, so call it after its content is written.
   */
  showAt(pointerX: number, pointerY: number, boundsWidth: number, boundsHeight: number, offset: number): void {
    if (!this.#visible) {
      this.#visible = true;
      this.#wrapper.style.setProperty('display', 'block');
    }
    const { left, top } = placeTooltip({
      pointerX,
      pointerY,
      panelWidth: this.#wrapper.offsetWidth,
      panelHeight: this.#wrapper.offsetHeight,
      boundsWidth,
      boundsHeight,
      offset,
    });
    const transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    if (transform === this.#transform) return;
    this.#transform = transform;
    this.#wrapper.style.setProperty('transform', transform);
  }

  /** Hides the panel, keeping its content for the next time it's shown. */
  hide(): void {
    if (!this.#visible) return;
    this.#visible = false;
    this.#wrapper.style.setProperty('display', 'none');
  }

  /** Removes the panel from the chart. */
  remove(): void {
    this.#wrapper.remove();
  }

  #createRow(part: string): RowCells {
    const doc = this.#document;
    const row = doc.createElement('tr');
    row.setAttribute('part', part);
    const swatchCell = doc.createElement('td');
    const swatch = doc.createElement('span');
    swatch.setAttribute('part', 'tooltip-swatch');
    applyStyles(swatch, SWATCH_STYLES);
    swatchCell.append(swatch);
    const name = doc.createElement('td');
    name.setAttribute('part', 'tooltip-name');
    applyStyles(name, NAME_STYLES);
    const label = doc.createElement('td');
    label.setAttribute('part', 'tooltip-label');
    applyStyles(label, LABEL_STYLES);
    const value = doc.createElement('td');
    value.setAttribute('part', 'tooltip-value');
    applyStyles(value, VALUE_STYLES);
    for (const cell of [swatchCell, name, label, value]) applyStyles(cell, CELL_STYLES);
    row.append(swatchCell, name, label, value);
    const cells: RowCells = { row, swatch, name, label, value, color: '', nameText: '', labelText: '', valueText: '' };
    this.#showLabelCell(cells);
    return cells;
  }

  #showLabelCell(cells: RowCells): void {
    if (this.#hasLabelColumn) cells.label.style.removeProperty('display');
    else cells.label.style.setProperty('display', 'none');
  }

  #write(cells: RowCells, model: TooltipRowModel): void {
    if (cells.color !== model.color) {
      cells.color = model.color;
      // Cleared first: the browser ignores a colour it doesn't accept, which would otherwise leave
      // the previous series' colour on a reused row.
      cells.swatch.style.removeProperty('background-color');
      if (model.color !== '') cells.swatch.style.setProperty('background-color', model.color);
    }
    if (cells.nameText !== model.name) {
      cells.nameText = model.name;
      cells.name.textContent = model.name;
    }
    if (cells.labelText !== model.label) {
      cells.labelText = model.label;
      cells.label.textContent = model.label;
    }
    if (cells.valueText !== model.value) {
      cells.valueText = model.value;
      cells.value.textContent = model.value;
    }
  }
}
