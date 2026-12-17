// Which ticks an axis shows and what they say (FEAT-011 FR 3–8): d3's ticks and formats on linear
// and time axes, and whole categories thinned until no two labels overlap on index axes.
import { tickStep } from 'd3-array';
import type { ScaleLinear, ScaleTime } from 'd3-scale';

import type { CartesianAxis, Domain, ScaleType, XScale } from '../../core/plugin-api.js';
import type { TickFormatter } from './chart-ticks-options.js';

/** The space kept between two neighbouring labels on an index axis, in CSS pixels. */
const LABEL_GAP_PX = 6;

/** The ticks of one axis: their values in data units and their labels, in the same order. */
export interface AxisTicks {
  readonly values: readonly number[];
  readonly labels: readonly string[];
  /**
   * On an index axis, what the chart type's label lookup returned for each value, before
   * formatting, so a change of labels can be noticed without a viewport change.
   */
  readonly categoryLabels: readonly (string | undefined)[] | undefined;
}

/** Everything {@link computeAxisTicks} needs about one axis. */
export interface AxisTickInput {
  readonly axis: CartesianAxis;
  readonly scale: XScale;
  readonly type: ScaleType;
  readonly domain: Domain;
  /** The axis' length in CSS pixels: the plot area's width for x, its height for y. */
  readonly length: number;
  readonly count: number | undefined;
  readonly format: TickFormatter | undefined;
  /** The category label of an index axis' position, as the chart type supplied it. */
  readonly categoryLabel: (index: number) => string | undefined;
  /**
   * How much room a label takes along the axis, in CSS pixels: its width on x, its line height
   * on y.
   */
  readonly labelExtent: (label: string) => number;
  /** The smallest room any label takes along the axis: one glyph on x, one line on y. */
  readonly minLabelExtent: number;
}

/**
 * Computes the ticks of one axis. Calls the formatter, so it throws whatever the formatter
 * throws.
 */
export function computeAxisTicks(input: AxisTickInput): AxisTicks {
  if (input.type === 'index') return indexTicks(input);

  const { scale, type, count, format, axis } = input;
  let values: number[];
  let defaultFormat: (value: number) => string;
  if (type === 'time') {
    const time = scale as ScaleTime<number, number>;
    values = time.ticks(count ?? 10).map(Number);
    const timeFormat = time.tickFormat();
    defaultFormat = (value) => timeFormat(new Date(value));
  } else {
    const linear = scale as ScaleLinear<number, number>;
    values = linear.ticks(count);
    defaultFormat = linear.tickFormat(count);
  }
  const labels = values.map((value, index) => {
    const defaultLabel = defaultFormat(value);
    return format === undefined ? defaultLabel : String(format(value, { axis, scaleType: type, index, defaultLabel }));
  });
  return { values, labels, categoryLabels: undefined };
}

/** The multipliers tried for an index axis' step, in order: 1, 2, 5, 10, 20, 50, … */
function* niceMultipliers(): Generator<number> {
  for (let power = 1; ; power *= 10) {
    yield power;
    yield 2 * power;
    yield 5 * power;
  }
}

/**
 * Ticks at whole categories only (FR 6). They step by the smallest of 1, 2, 5, 10, 20, … times
 * the count hint's step whose labels don't overlap (FR 7), anchored at category 0 so a pan doesn't
 * move which categories are labelled. Only the labels of the candidate step are formatted and
 * measured, so the work and the number of labels are bounded by the axis' length, not by the
 * number of categories (§13).
 */
function indexTicks(input: AxisTickInput): AxisTicks {
  const { axis, domain, length, count, format, categoryLabel, labelExtent, minLabelExtent } = input;
  const [lower, upper] = domain;
  const first = Math.ceil(lower);
  const last = Math.floor(upper);
  if (!(last >= first) || !(length > 0)) return { values: [], labels: [], categoryLabels: [] };

  const pixelsPerCategory = length / (upper - lower);
  const baseStep = count === undefined ? 1 : Math.max(1, Math.round(tickStep(lower, upper, count)));
  const span = last - first;

  for (const multiplier of niceMultipliers()) {
    const step = baseStep * multiplier;
    const spacing = step * pixelsPerCategory;
    // Too dense for even the narrowest labels: skip without formatting anything.
    if (spacing < minLabelExtent + LABEL_GAP_PX && step <= span) continue;

    const values: number[] = [];
    for (let value = Math.ceil(first / step) * step; value <= last; value += step) values.push(value);
    // No multiple of the step is in view: show the first visible category (§15, narrow charts).
    if (values.length === 0) values.push(first);

    const categoryLabels = values.map(categoryLabel);
    const labels = values.map((value, index) => {
      const defaultLabel = categoryLabels[index] ?? String(value);
      return format === undefined
        ? defaultLabel
        : String(format(value, { axis, scaleType: 'index', index, defaultLabel }));
    });
    if (values.length === 1 || fits(labels, spacing, labelExtent)) return { values, labels, categoryLabels };
  }
  // Unreachable: once the step exceeds the span, at most one category is in view.
  return { values: [], labels: [], categoryLabels: [] };
}

/** Whether every two neighbouring labels, centred `spacing` pixels apart, keep the gap between them. */
function fits(labels: readonly string[], spacing: number, labelExtent: (label: string) => number): boolean {
  let previous = labelExtent(labels[0]);
  for (let index = 1; index < labels.length; index++) {
    const current = labelExtent(labels[index]);
    if ((previous + current) / 2 + LABEL_GAP_PX > spacing) return false;
    previous = current;
  }
  return true;
}
