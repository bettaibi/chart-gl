// The range selector's statistics panel (FEAT-032 FR 6, 8): a scrollable panel in the top-left
// corner of the chart, in the plugin's HTML container. Replaces time-chart's HTML string assigned
// to `innerHTML`, an injection sink for series names: every string goes in through `textContent`
// and every style, the series colour included, through CSSOM, one property at a time
// (Architecture §11). Colours and font come from the theme's overlay colours (FEAT-008).
import type { ChartTheme } from '../../core/plugin-api.js';
import type { SelectedRange } from './chart-range-selector-options.js';
import type { RangeStatistics } from './range-statistics.js';

/** One series' block in the panel. */
export interface SeriesStatisticsModel {
  /** The series' display name, rendered as text. */
  readonly name: string;
  /** The series' colour, which the name is shown in. */
  readonly color: string;
  readonly statistics: RangeStatistics;
}

type CssDeclarations = Readonly<Record<string, string>>;

/** time-chart's inset from the chart's top-left corner, in CSS pixels. */
const INSET = 10;
/** time-chart's maximum panel height, in CSS pixels, before it scrolls. */
const MAX_HEIGHT = 400;

const PANEL_STYLES: CssDeclarations = {
  position: 'absolute',
  left: `${INSET}px`,
  top: `${INSET}px`,
  display: 'none',
  'box-sizing': 'border-box',
  'max-width': '300px',
  'overflow-x': 'hidden',
  'overflow-y': 'auto',
  'overscroll-behavior': 'contain',
  'border-style': 'solid',
  'border-width': '1px',
  'border-radius': '4px',
  padding: '8px 10px',
  'line-height': '1.4',
  'box-shadow': '0 2px 8px rgba(0, 0, 0, 0.15)',
  // The HTML overlay ignores pointer events; the panel takes them, so it can be scrolled.
  'pointer-events': 'auto',
};

const TITLE_STYLES: CssDeclarations = { 'font-weight': '600', 'margin-bottom': '6px' };
const RANGES_STYLES: CssDeclarations = {
  'padding-bottom': '6px',
  'border-bottom-style': 'solid',
  'border-bottom-width': '1px',
  'font-variant-numeric': 'tabular-nums',
};
const SERIES_STYLES: CssDeclarations = { 'margin-top': '6px' };
const NAME_STYLES: CssDeclarations = { 'font-weight': '600', 'overflow-wrap': 'anywhere' };
const VALUES_STYLES: CssDeclarations = {
  'font-size': '0.92em',
  'margin-top': '2px',
  'font-variant-numeric': 'tabular-nums',
};

function applyStyles(element: HTMLElement, declarations: CssDeclarations): void {
  for (const [property, value] of Object.entries(declarations)) element.style.setProperty(property, value);
}

/** The statistics panel in one chart. Hidden until shown. */
export class StatisticsPanel {
  readonly #document: Document;
  readonly #panel: HTMLDivElement;
  /** The ranges block, whose bottom border takes the theme's border colour. */
  #ranges: HTMLDivElement | undefined;

  constructor(container: HTMLElement) {
    this.#document = container.ownerDocument;
    this.#panel = this.#document.createElement('div');
    this.#panel.className = 'chart-range-statistics';
    this.#panel.setAttribute('part', 'range-statistics');
    applyStyles(this.#panel, PANEL_STYLES);
    container.append(this.#panel);
  }

  /** Applies the theme's overlay colours and font. */
  applyTheme(theme: ChartTheme): void {
    const { style } = this.#panel;
    style.setProperty('background-color', theme.overlay.background);
    style.setProperty('border-color', theme.overlay.borderColor);
    style.setProperty('color', theme.overlay.textColor);
    style.setProperty('font-size', `${theme.fontSize}px`);
    // An empty family means the host's: inherited from the HTML overlay.
    if (theme.fontFamily.trim() === '') style.removeProperty('font-family');
    else style.setProperty('font-family', theme.fontFamily);
    this.#ranges?.style.setProperty('border-bottom-color', theme.overlay.borderColor);
  }

  /** Keeps the panel inside a chart `chartHeight` pixels tall, scrolling what doesn't fit. */
  fitHeight(chartHeight: number): void {
    const height = Math.max(0, Math.min(MAX_HEIGHT, chartHeight - 2 * INSET));
    this.#panel.style.setProperty('max-height', `${height}px`);
  }

  /**
   * Replaces the content and shows the panel: the title, the ranges to 2 decimals and, per series,
   * its name in its colour and its statistics to 4 decimals, as time-chart formatted them (FR 8).
   */
  show(range: SelectedRange, series: readonly SeriesStatisticsModel[], theme: ChartTheme): void {
    const title = this.#div(TITLE_STYLES, 'range-statistics-title');
    title.textContent = 'Range Statistics';

    const ranges = this.#div(RANGES_STYLES, 'range-statistics-ranges');
    ranges.append(
      this.#line(`X Range: ${range.xMin.toFixed(2)} - ${range.xMax.toFixed(2)}`),
      this.#line(`Y Range: ${range.yMin.toFixed(2)} - ${range.yMax.toFixed(2)}`),
    );
    this.#ranges = ranges;

    this.#panel.replaceChildren(title, ranges);
    for (const { name, color, statistics } of series) {
      const block = this.#div(SERIES_STYLES, 'range-statistics-series');
      const nameLine = this.#div(NAME_STYLES, 'range-statistics-name');
      nameLine.textContent = name;
      // CSSOM: a colour the browser doesn't accept is ignored, and the name keeps the text colour.
      nameLine.style.setProperty('color', color);
      const values = this.#div(VALUES_STYLES, 'range-statistics-values');
      values.append(
        this.#line(`Points: ${statistics.count}`),
        this.#line(`Min: ${statistics.min.toFixed(4)}`),
        this.#line(`Max: ${statistics.max.toFixed(4)}`),
        this.#line(`Mean: ${statistics.mean.toFixed(4)}`),
        this.#line(`Median: ${statistics.median.toFixed(4)}`),
      );
      block.append(nameLine, values);
      this.#panel.append(block);
    }

    this.applyTheme(theme);
    this.#panel.scrollTop = 0;
    this.#panel.style.setProperty('display', 'block');
  }

  /** Hides the panel and drops its content. */
  hide(): void {
    this.#panel.style.setProperty('display', 'none');
    this.#panel.replaceChildren();
    this.#ranges = undefined;
  }

  /** Removes the panel from the chart. */
  remove(): void {
    this.#panel.remove();
  }

  #div(declarations: CssDeclarations, part: string): HTMLDivElement {
    const element = this.#document.createElement('div');
    element.setAttribute('part', part);
    applyStyles(element, declarations);
    return element;
  }

  #line(text: string): HTMLDivElement {
    const line = this.#document.createElement('div');
    line.textContent = text;
    return line;
  }
}
