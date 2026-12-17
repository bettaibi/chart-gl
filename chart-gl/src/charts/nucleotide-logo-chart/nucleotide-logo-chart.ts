// The nucleotide logo chart (FEAT-030): a Cartesian chart-type plugin that draws a sequence logo.
// At each position the letters A, C, G and T are stacked as SVG glyphs whose heights are their
// scores: positives above the baseline, negatives hanging below it, upside down. Extracted from
// time-chart's `plugins/nucleotideChart.ts` (drawing) and `plugins/nucleotideTooltip.ts` (hover and
// guide line), with the changes the architecture asks for:
// - data is one columns store with a shared x column of positions and one value column per letter
//   (AD-002), where legacy had one `{x, y}` series per letter keyed by `series.key`;
// - drawing goes through the svg-glyph renderer and stacking through `transforms/position-stack`;
// - hover goes through `hitTest` and the core's hover pipeline, and the tooltip content is a
//   function for `chartTooltip` (`nucleotide-tooltip.ts`), not a popup of its own (§7);
// - letter colours come from one option, for glyphs, legend and tooltip alike;
// - everything is read through `core/plugin-api` (AD-004).
// It never asks for the GPU and holds no WebGL context (AD-007): letters below the pixel threshold
// are never created, so the DOM is bounded by the level-of-detail cut-off (Architecture §12).
import { select } from 'd3-selection';

import type {
  ChartTypePlugin,
  ChartTypePluginInstance,
  ExtentContribution,
  HitTestResult,
  HoverEvent,
  LegendItem,
  PlotPoint,
  PluginContext,
  SeriesState,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import type { ReadonlyColumnsStore } from '../../data/columns-store.js';
import { indexRangeInDomain, lowerBound } from '../../data/domain-search.js';
import { findOrderedDataProblem, orderedXExtent } from '../../data/ordered-series.js';
import { createSvgGlyphRenderer, type SvgGlyph, type SvgGlyphSymbol } from '../../renderers/svg-glyph/index.js';
import { isStackedValue, positionStackExtent, stackPosition } from '../../transforms/position-stack.js';
import {
  DEFAULT_NUCLEOTIDE_COLORS,
  NUCLEOTIDES,
  resolveNucleotideLogoChartOptions,
  sameLetterColors,
  sameRestriction,
  type Nucleotide,
  type NucleotideLogoChartOptions,
  type ResolvedNucleotideLogoChartOptions,
} from './nucleotide-logo-chart-options.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** A series the logo can draw: a columns store with one value column per letter. */
type LogoSeries = Omit<SeriesState, 'store'> & { readonly store: ReadonlyColumnsStore };

/** One symbol per letter: the glyph shapes the renderer stretches. */
const SYMBOLS: readonly SvgGlyphSymbol[] = NUCLEOTIDES.map((letter) => ({ key: letter, text: letter }));

/** One position spans one x unit (FEAT-030 FR 3): a letter's box is centred on its position. */
const HALF_POSITION = 0.5;

/** Whether a series holds a columns store with one value column per letter: A, C, G, T. */
function isLogoSeries(series: SeriesState): series is LogoSeries {
  const { store } = series;
  return store.kind === 'columns' && store.y.length === NUCLEOTIDES.length;
}

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

/** The value extent last contributed, and what it was computed from. */
interface ExtentCache {
  readonly store: ReadonlyColumnsStore;
  readonly revision: number;
  /** Which letters counted: bit `i` for letter `i`. */
  readonly mask: number;
  readonly extent: ExtentContribution;
}

/** Development builds: the result of checking a store's positions, and what was checked. */
interface DataCheck {
  readonly store: ReadonlyColumnsStore;
  readonly revision: number;
  readonly problem: string | undefined;
}

function installNucleotideLogoChart(
  ctx: PluginContext,
  initialOptions: NucleotideLogoChartOptions,
): ChartTypePluginInstance<undefined, NucleotideLogoChartOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedNucleotideLogoChartOptions = resolveNucleotideLogoChartOptions(initialOptions, subject);

  const renderer = createSvgGlyphRenderer(ctx.svgGroup, { className: 'nucleotide-logo' });
  // Drawn after the glyphs, so it's on top of them. Hidden until a position is hovered.
  const guide = select(ctx.svgGroup)
    .append('line')
    .attr('class', 'nucleotide-guide')
    .attr('stroke-width', 1)
    .attr('stroke-dasharray', '3,3')
    .style('pointer-events', 'none')
    .style('display', 'none');
  /** The letters the end user hid through the legend: the plugin's own state, never the data's. */
  const hidden = new Set<Nucleotide>();
  let colors: Readonly<Record<Nucleotide, string>> = DEFAULT_NUCLEOTIDE_COLORS;
  let extentCache: ExtentCache | undefined;
  let dataCheck: DataCheck | undefined;
  /** The extra series last reported, so the same misconfiguration is reported once. */
  let reportedExtra = '';
  let lastHover: HoverEvent | undefined;

  const isLetterVisible = (column: number): boolean => !hidden.has(NUCLEOTIDES[column]);

  /**
   * The letter colours: the defaults with the option's overrides. An override that isn't a CSS
   * colour keeps the default; development builds report it. Parsed when the option changes only.
   */
  const resolveColors = (): Readonly<Record<Nucleotide, string>> => {
    const resolved = { ...DEFAULT_NUCLEOTIDE_COLORS };
    for (const letter of NUCLEOTIDES) {
      const override = options.letterColors[letter];
      if (override === undefined) continue;
      if (ctx.parseColor(override) !== undefined) {
        resolved[letter] = override;
      } else if (process.env.NODE_ENV !== 'production') {
        ctx.reportError(
          new ChartGLError(
            'INVALID_DATA',
            `${subject}: "letterColors.${letter}" isn't a CSS colour the browser accepts; the default colour is used.`,
          ),
        );
      }
    }
    return Object.freeze(resolved);
  };
  colors = resolveColors();

  /**
   * The series the logo draws: the first it's assigned with one value column per letter. A logo
   * draws one series; the others are reported once as `INVALID_DATA` and left undrawn.
   */
  const logoSeries = (): LogoSeries | undefined => {
    const candidates = ctx.drawnSeries().filter(isLogoSeries);
    const extra = candidates.slice(1).map((series) => JSON.stringify(series.id)).join(', ');
    if (extra !== reportedExtra) {
      reportedExtra = extra;
      if (extra !== '') {
        ctx.reportError(
          new ChartGLError(
            'INVALID_DATA',
            `${subject}: a nucleotide logo chart draws one series. It draws ${describeSeries(candidates[0].id)} and ignores ${extra}. Restrict it with its series option, or remove the other series.`,
          ),
        );
      }
    }
    return candidates[0];
  };

  /**
   * Development builds: why the series' positions can't be drawn, or `undefined`. Positions must be
   * ascending, since the visible range and hover use binary search (FEAT-002's ordered-data rule).
   * An ordered store checks itself; a store from plain columns is checked here, once per revision,
   * and reported once. Letter values aren't checked: NaN means no letter (FR 2).
   */
  const problemOf = (series: LogoSeries): string | undefined => {
    if (process.env.NODE_ENV === 'production') return undefined;
    const { store } = series;
    if (store.ordered) return undefined;
    if (dataCheck !== undefined && dataCheck.store === store && dataCheck.revision === store.revision) {
      return dataCheck.problem;
    }
    const problem = findOrderedDataProblem(store, []);
    if (problem !== undefined) {
      ctx.reportError(
        new ChartGLError('INVALID_DATA', `${subject}: ${describeSeries(series.id)}: ${problem}; the series isn't drawn.`),
      );
    }
    dataCheck = { store, revision: store.revision, problem };
    return problem;
  };

  /** Bit `i` set for each letter `i` shown: none while the series is hidden. */
  const visibleMask = (series: LogoSeries): number => {
    if (!series.visible) return 0;
    let mask = 0;
    for (let column = 0; column < NUCLEOTIDES.length; column++) if (isLetterVisible(column)) mask |= 1 << column;
    return mask;
  };

  // The extent `auto` axes fit (FEAT-030 FR 12, §20 decided): y from the lowest negative stack to
  // the highest positive stack of the visible letters, always including 0, so the baseline and
  // every whole stack are in view. x from half a position before the first to half after the last,
  // the letters' full width. It replaces the series' raw extent, which would hold single values
  // only. Recomputed when the data or the visible letters change: O(positions), never per frame.
  ctx.viewport.contributeExtent((): ExtentContribution | undefined => {
    const series = logoSeries();
    if (series === undefined) return undefined;
    const { store } = series;
    const mask = visibleMask(series);
    if (
      extentCache !== undefined &&
      extentCache.store === store &&
      extentCache.revision === store.revision &&
      extentCache.mask === mask
    ) {
      return extentCache.extent;
    }
    const xExtent = orderedXExtent(store);
    const y = positionStackExtent(store.y, (column) => (mask & (1 << column)) !== 0);
    const extent: ExtentContribution =
      xExtent === undefined ? { y } : { x: [xExtent[0] - HALF_POSITION, xExtent[1] + HALF_POSITION], y };
    extentCache = { store, revision: store.revision, mask, extent };
    return extent;
  });

  ctx.on('frame', () => {
    const series = logoSeries();
    const { plotArea } = ctx.layout;
    const state = ctx.viewport.state;
    if (
      series === undefined ||
      !series.visible ||
      hidden.size === NUCLEOTIDES.length ||
      state.coordinateSystem !== 'cartesian' ||
      problemOf(series) !== undefined
    ) {
      renderer.clear();
      return;
    }
    const { width, height } = plotArea;
    const [left, right] = state.x.domain;
    const [bottom, top] = state.y.domain;
    if (!(width > 0 && height > 0 && right > left && top > bottom)) {
      renderer.clear();
      return;
    }
    const pixelsPerPosition = width / (right - left);
    const letterWidth = pixelsPerPosition * (1 - options.horizontalPadding);
    // Level of detail (FR 9): letters too narrow to read aren't created at all.
    if (letterWidth < options.minLetterWidth) {
      renderer.clear();
      return;
    }

    // The visible positions plus one on each side, so letters at the edges are drawn, and clipped.
    const { x, y: columns } = series.store;
    const { start, end } = indexRangeInDomain(x, left - 1, right + 1);
    const pixelsPerValue = height / (top - bottom);
    const values = new Array<number>(NUCLEOTIDES.length);
    const glyphs: SvgGlyph[] = [];
    for (let index = start; index < end; index++) {
      for (let column = 0; column < NUCLEOTIDES.length; column++) values[column] = columns[column][index];
      const centre = (x[index] - left) * pixelsPerPosition;
      for (const entry of stackPosition(values, isLetterVisible)) {
        const yTop = (top - entry.upper) * pixelsPerValue;
        const letterHeight = (entry.upper - entry.lower) * pixelsPerValue;
        // Too short to read: skipped, and the other letters keep their places (FR 9).
        if (letterHeight < options.minLetterHeight) continue;
        const letter = NUCLEOTIDES[entry.column];
        glyphs.push({
          symbol: letter,
          x: centre - letterWidth / 2,
          y: yTop,
          width: letterWidth,
          height: letterHeight,
          color: colors[letter],
          // Negative letters hang below the baseline, upside down (FR 6).
          flipped: entry.value < 0,
        });
      }
    }
    renderer.draw({ bounds: plotArea, symbols: SYMBOLS, fontFamily: options.fontFamily, glyphs });
  });

  /** Colours the guide line from the option, or the theme's axis colour. */
  const styleGuide = (): void => {
    guide.style('stroke', options.guideLineColor ?? ctx.theme.axisColor);
  };
  styleGuide();

  /** Shows the guide line at the hovered position, or hides it when nothing of this plugin is hit (FR 18). */
  const placeGuide = (): void => {
    const event = lastHover;
    const hit =
      options.guideLine && event !== undefined && event.pointer !== null
        ? event.hits.find((candidate) => candidate.plugin === ctx.name)
        : undefined;
    if (hit === undefined) {
      guide.style('display', 'none');
      return;
    }
    const { left, top, height } = ctx.layout.plotArea;
    const guideX = left + hit.position.x;
    guide
      .attr('x1', guideX)
      .attr('x2', guideX)
      .attr('y1', top)
      .attr('y2', top + height)
      .style('display', null);
  };

  // Sent at most once per frame while the pointer moves, again when the data, the viewport or the
  // layout change under it, and once when it leaves.
  ctx.onChartEvent('hover', (event) => {
    lastHover = event;
    placeGuide();
  });
  // Series added, removed, renamed or hidden: the legend lists the letters again.
  ctx.on('data', () => ctx.notifyLegendItemsChanged());
  ctx.on('theme', () => styleGuide());

  return {
    update(next) {
      const resolved = resolveNucleotideLogoChartOptions(next, subject);
      const previous = options;
      options = resolved;
      const sameSeries = sameRestriction(previous.series, resolved.series);
      const sameColors = sameLetterColors(previous.letterColors, resolved.letterColors);
      if (!sameColors) colors = resolveColors();
      if (!sameSeries || !sameColors) ctx.notifyLegendItemsChanged();
      if (previous.guideLineColor !== resolved.guideLineColor) styleGuide();
      if (previous.guideLine !== resolved.guideLine) placeGuide();
      if (
        !sameSeries ||
        !sameColors ||
        previous.minLetterWidth !== resolved.minLetterWidth ||
        previous.minLetterHeight !== resolved.minLetterHeight ||
        previous.fontFamily !== resolved.fontFamily ||
        previous.horizontalPadding !== resolved.horizontalPadding
      ) {
        ctx.requestUpdate();
      }
    },

    dispose() {
      renderer.dispose();
      guide.remove();
      hidden.clear();
      extentCache = undefined;
      dataCheck = undefined;
      lastHover = undefined;
    },

    hitTest(pointer: PlotPoint): readonly HitTestResult[] {
      const series = logoSeries();
      const state = ctx.viewport.state;
      if (series === undefined || !series.visible || state.coordinateSystem !== 'cartesian') return [];
      const { width } = ctx.layout.plotArea;
      const [left, right] = state.x.domain;
      if (!(width > 0 && right > left) || problemOf(series) !== undefined) return [];
      // The nearest whole position, as legacy `Math.round(xScale.invert(x))` (FR 16).
      const position = Math.round(left + (pointer.x / width) * (right - left));
      if (!(position >= left && position <= right)) return [];

      // Exact match only: a position missing from the data is reported with every letter as none.
      const { x, y: columns, length } = series.store;
      const found = lowerBound(x, position);
      const index = found < length && x[found] === position ? found : -1;
      const positionX = ((position - left) / (right - left)) * width;
      const hits: HitTestResult[] = [];
      for (let column = 0; column < NUCLEOTIDES.length; column++) {
        // Hidden letters have no hit, so the tooltip leaves them out (FEAT-030 §20, decided).
        if (!isLetterVisible(column)) continue;
        const letter = NUCLEOTIDES[column];
        const value = index >= 0 ? columns[column][index] : Number.NaN;
        hits.push({
          seriesId: series.id,
          index,
          // A letter with no value, missing, 0 or not finite, has no `value` key.
          values: isStackedValue(value) ? { x: position, value } : { x: position },
          position: { x: positionX, y: pointer.y },
          distance: Math.abs(pointer.x - positionX),
          // Rendered as text by consumers, never as HTML (Architecture §11).
          label: letter,
          color: colors[letter],
        });
      }
      return hits;
    },

    legendItems(): readonly LegendItem[] {
      const series = logoSeries();
      if (series === undefined) return [];
      // One item per letter, in A, C, G, T order (FR 15).
      return NUCLEOTIDES.map((letter) => ({
        id: `letter:${letter}`,
        label: letter,
        color: colors[letter],
        visible: series.visible && !hidden.has(letter),
        toggle: () => {
          const current = ctx.getSeries(series.id);
          if (current === undefined) return;
          if (current.visible && !hidden.has(letter)) {
            hidden.add(letter);
          } else {
            // Showing a letter of a hidden series shows the series too, so the letter appears.
            hidden.delete(letter);
            if (!current.visible) ctx.series(series.id).setStyle({ visible: true });
          }
          ctx.notifyLegendItemsChanged();
          ctx.requestUpdate();
        },
      }));
    },
  };
}

/**
 * The nucleotide logo chart: a Cartesian chart-type plugin that draws a sequence logo, such as a
 * sensitivity scan's per-position scores (FEAT-030). At each position the letters A, C, G and T are
 * stacked as bold vector glyphs whose heights are their values. It draws SVG only: it never asks
 * for the GPU, so a chart whose plugins are all SVG or HTML, such as `nucleotideLogoChart`,
 * `chartTicks`, `chartZoom`, `chartPan` and `chartTooltip`, creates no canvas and no WebGL context.
 *
 * **Data.** One series whose data is a columns store: an `x` column of positions and four value
 * columns, in A, C, G, T order, such as
 * `createColumnsStore({ x: positions, y: [a, c, g, t] }, { ordered: true })`. Positions are
 * integers, ascending, one x unit apart or more; gaps are allowed. A value of 0, `NaN` or ±Infinity
 * means "no letter at this position", as for a scan's reference base. Positions that aren't
 * ascending are rejected with `ChartGLError('INVALID_DATA')`: thrown by an ordered store, reported
 * through the `error` event in development builds otherwise, and the series isn't drawn. It draws
 * the first such series, or the first of {@link NucleotideLogoChartOptions.series}; others are
 * reported as `INVALID_DATA` and ignored.
 *
 * **Stacking.** At each position, positive values stack upwards from the baseline, 0, the smallest
 * nearest it. Negative values hang below the baseline in the same order, drawn upside down. Each
 * letter is as tall as its value and as wide as a position less
 * {@link NucleotideLogoChartOptions.horizontalPadding}, stretched to that box so it stays crisp at
 * any zoom.
 *
 * **Level of detail.** When letters would be narrower than
 * {@link NucleotideLogoChartOptions.minLetterWidth}, 2 px by default, nothing is drawn: zoomed out
 * over a long sequence, the plot is empty and no glyph exists in the DOM. A letter shorter than
 * {@link NucleotideLogoChartOptions.minLetterHeight}, 1 px, is skipped. Only the visible positions,
 * plus one on each side, are laid out, found by binary search, and letters are clipped to the plot
 * area.
 *
 * **Axes.** In `auto` mode the y axis covers each position's whole positive and negative stack of
 * the letters shown, and always 0, so the baseline is visible. The x axis covers the first to the
 * last position, plus half a position on each side. Use `chartTicks` for the position axis,
 * `chartZoom` and `chartPan` to move along the sequence, and a viewport constraint such as
 * `viewport={{ x: { minExtent: 2 } }}` to stop zooming in past two positions.
 *
 * **Colour.** {@link NucleotideLogoChartOptions.letterColors} colours the glyphs, the legend
 * swatches and the hover hits; the defaults are A green, C blue, G yellow, T red. The series'
 * own `color` isn't used. Colours are set through CSSOM.
 *
 * **Hover.** `hitTest` takes the whole position nearest the pointer, and nothing outside the
 * visible x domain. It returns one hit per letter shown, in A, C, G, T order, with `label` the
 * letter, `color` its colour, `values.x` the position and `values.value` the letter's value; a
 * letter with no value at that position has no `values.value`. `index` is the position's index in
 * the store, or -1 for a position the data doesn't have. Pass
 * `chartTooltip({ content: nucleotideTooltipContent() })` for the nucleotide tooltip: the position
 * and each letter's value, "ref" for letters without one. While a position is hovered, a dashed
 * vertical guide line marks it ({@link NucleotideLogoChartOptions.guideLine}).
 *
 * **Legend.** `legendItems` lists the four letters, in A, C, G, T order, with their colours.
 * Toggling a letter hides it everywhere: the letters at each position restack without it, the
 * y axis follows, and it has no hit. Your data never changes.
 *
 * **Cartesian only**, so it takes no polar chart-type plugin (`COORDINATE_CONFLICT`). Letters,
 * labels and formatter output are drawn as text, never as HTML. Removing the plugin removes every
 * element it created: glyphs, symbols, the clipping viewport and the guide line. It does nothing
 * until a chart installs it.
 *
 * @param options - See {@link NucleotideLogoChartOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'nucleotideLogoChart'` unless
 *   {@link NucleotideLogoChartOptions.name} says otherwise. Its options can change on every render:
 *   `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * const scan = createColumnsStore({ x: positions, y: [a, c, g, t] }, { ordered: true });
 *
 * <ChartGL
 *   plugins={[
 *     nucleotideLogoChart({ letterColors: { G: '#B8860B' } }),
 *     chartTicks(),
 *     chartZoom({ y: false }),
 *     chartPan({ y: false }),
 *     chartTooltip({ content: nucleotideTooltipContent() }),
 *     chartLegend(),
 *   ]}
 *   series={[{ id: 'scan', name: 'Sensitivity scan', data: scan }]}
 *   viewport={{ x: { minExtent: 2 } }}
 * />
 * ```
 */
export function nucleotideLogoChart<const TName extends string = 'nucleotideLogoChart'>(
  options: NucleotideLogoChartOptions<TName> = {},
): ChartTypePlugin<TName, undefined, NucleotideLogoChartOptions<TName>> {
  return {
    name: options.name ?? ('nucleotideLogoChart' as TName),
    type: 'nucleotideLogoChart',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    options,
    series: options.series,
    accepts: isLogoSeries,
    install: (ctx, installOptions) => installNucleotideLogoChart(ctx, installOptions),
  };
}
