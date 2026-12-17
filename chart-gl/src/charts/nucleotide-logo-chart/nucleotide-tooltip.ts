// The nucleotide tooltip's content (FEAT-030 FR 17): extracted from time-chart's
// `plugins/nucleotideTooltip.ts`. Legacy was a plugin with its own popup; here it's a content
// function for `chartTooltip`, which owns the popup, its placement and its theme (Architecture §7:
// "nucleotide-specific content becomes a formatter of the nucleotide chart"). The developer passes
// it explicitly, as `chartTooltip({ content: nucleotideTooltipContent() })` (FEAT-030 §20, decided).
// Every string goes in through `textContent` and every style through CSSOM (Architecture §11).
import type { Hit } from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import { NUCLEOTIDES, type Nucleotide } from './nucleotide-logo-chart-options.js';

/** The default {@link NucleotideTooltipOptions.positionLabel}. */
export const DEFAULT_POSITION_LABEL = 'Position';
/** The default {@link NucleotideTooltipOptions.referenceLabel}. */
export const DEFAULT_REFERENCE_LABEL = 'ref';
/** The opacity of a reference row's label: de-emphasised against the tooltip's own text colour. */
const REFERENCE_OPACITY = '0.6';

/**
 * Formats the hovered position in the tooltip's header. What it returns is rendered as text only,
 * never parsed as HTML (Architecture §11).
 *
 * @param position - The hovered position: an integer.
 */
export type NucleotidePositionFormatter = (position: number) => string;

/**
 * Formats one letter's value in its tooltip row. What it returns is rendered as text only, never
 * parsed as HTML.
 *
 * @param value - The letter's value at the hovered position: finite and not 0.
 * @param letter - The letter the row is for.
 */
export type NucleotideValueFormatter = (value: number, letter: Nucleotide) => string;

/** Options for {@link nucleotideTooltipContent}. Every option is optional. */
export interface NucleotideTooltipOptions {
  /**
   * The name of the `nucleotideLogoChart` plugin whose hits the tooltip shows: set it when you
   * named the plugin yourself. Hits of other chart-type plugins are left out.
   *
   * @defaultValue `'nucleotideLogoChart'`.
   */
  readonly plugin?: string;
  /**
   * The label before the position in the header. Rendered as text only.
   *
   * @defaultValue `'Position'`, as in time-chart.
   */
  readonly positionLabel?: string;
  /**
   * Formats the position in the header. See {@link NucleotidePositionFormatter}.
   *
   * @defaultValue `(position) => Math.round(position).toLocaleString()`, as in time-chart: digits
   *   grouped in the browser's locale, such as `1,234`.
   */
  readonly positionFormat?: NucleotidePositionFormatter;
  /**
   * Formats each letter's value. See {@link NucleotideValueFormatter}.
   *
   * @defaultValue `(value) => value.toFixed(5)`, as in time-chart, such as `0.01235` or `-0.50000`.
   */
  readonly valueFormat?: NucleotideValueFormatter;
  /**
   * What a letter's row shows instead of a number when the letter has no value at the hovered
   * position: its value is missing, 0, `NaN` or ±Infinity, as for the reference base of a
   * sensitivity scan. It's drawn in italics, de-emphasised. Rendered as text only.
   *
   * @defaultValue `'ref'`, as in time-chart.
   */
  readonly referenceLabel?: string;
}

/**
 * Builds the tooltip content that `chartTooltip` shows: what its `content` option takes. Each call
 * returns a new element, or `''` when no hit is the logo's.
 *
 * @param hits - What is under the pointer, as `chartTooltip` passes it.
 */
export type NucleotideTooltipContent = (hits: readonly Hit[]) => Node | string;

function invalidOption(problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `nucleotideTooltipContent: ${problem}`);
}

function defaultPositionFormat(position: number): string {
  return Math.round(position).toLocaleString();
}

function defaultValueFormat(value: number): string {
  return value.toFixed(5);
}

function checkFunction(value: unknown, key: string): void {
  if (value !== undefined && typeof value !== 'function') throw invalidOption(`"${key}" must be a function.`);
}

function checkString(value: unknown, key: string): void {
  if (value !== undefined && typeof value !== 'string') throw invalidOption(`"${key}" must be a string.`);
}

/**
 * The content of the nucleotide logo chart's tooltip (FEAT-030), for `chartTooltip`'s `content`
 * option. It shows, as time-chart's nucleotide tooltip did:
 *
 * - a header with the position label, "Position" by default, and the hovered position, grouped in
 *   the browser's locale, such as "1,234";
 * - one row per letter shown in the logo, always in A, C, G, T order: the letter, in its letter
 *   colour, and its value with five decimals, such as "0.01235" or "-0.50000";
 * - for a letter with no value at that position, missing, 0 or not finite, the reference label,
 *   "ref" by default, in italics and de-emphasised, in place of a number.
 *
 * Letters hidden through the legend have no row (FEAT-030 §20, decided). Letter colours come from
 * the hits, so they're the chart's `letterColors`: there's no colour option here. The panel itself,
 * its placement, background, border and font belong to `chartTooltip` and follow the theme; the
 * header's rule takes `--chartgl-tooltip-border-color`, and reference values are the tooltip's text
 * colour at reduced opacity, so they follow the theme too.
 *
 * Only hits of the logo chart named {@link NucleotideTooltipOptions.plugin} are shown. When none is
 * under the pointer, as when every letter is hidden, `chartTooltip` hides the panel; when only
 * other chart types' hits are, the content is empty.
 *
 * Every string, formatter output included, is rendered as text, never as HTML. A formatter that
 * throws is reported by `chartTooltip` as `PLUGIN_FAILED` for its `content` option, and the panel is
 * hidden for that frame. Each call builds a new element, so one function can serve several charts.
 *
 * @param options - See {@link NucleotideTooltipOptions}.
 * @returns The content function, for `chartTooltip({ content })`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[
 *     nucleotideLogoChart(),
 *     chartTicks(),
 *     chartTooltip({ content: nucleotideTooltipContent({ valueFormat: (value) => value.toFixed(3) }) }),
 *   ]}
 *   series={[{ id: 'scan', name: 'Sensitivity scan', data: scan }]}
 * />
 * ```
 */
export function nucleotideTooltipContent(options: NucleotideTooltipOptions = {}): NucleotideTooltipContent {
  if (typeof options !== 'object' || options === null) throw invalidOption('the options must be an object.');
  checkString(options.plugin, 'plugin');
  checkString(options.positionLabel, 'positionLabel');
  checkString(options.referenceLabel, 'referenceLabel');
  checkFunction(options.positionFormat, 'positionFormat');
  checkFunction(options.valueFormat, 'valueFormat');
  const plugin = options.plugin ?? 'nucleotideLogoChart';
  const positionLabel = options.positionLabel ?? DEFAULT_POSITION_LABEL;
  const referenceLabel = options.referenceLabel ?? DEFAULT_REFERENCE_LABEL;
  const positionFormat = options.positionFormat ?? defaultPositionFormat;
  const valueFormat = options.valueFormat ?? defaultValueFormat;

  return (hits) => {
    const byLetter = new Map<string, Hit>();
    for (const hit of hits) {
      if (hit.plugin !== plugin || hit.label === undefined || byLetter.has(hit.label)) continue;
      byLetter.set(hit.label, hit);
    }
    const first = byLetter.values().next().value;
    if (first === undefined) return '';
    const position = first.values.x;

    const doc = document;
    const root = doc.createElement('div');
    root.className = 'nucleotide-tooltip';
    root.style.setProperty('display', 'grid');
    root.style.setProperty('grid-template-columns', 'auto auto');
    root.style.setProperty('column-gap', '12px');
    root.style.setProperty('min-width', '120px');

    const headerLabel = doc.createElement('span');
    headerLabel.textContent = positionLabel;
    const headerValue = doc.createElement('span');
    headerValue.textContent = String(positionFormat(position));
    for (const cell of [headerLabel, headerValue]) {
      cell.style.setProperty('font-weight', '600');
      cell.style.setProperty('padding-bottom', '4px');
      cell.style.setProperty('margin-bottom', '4px');
      cell.style.setProperty('border-bottom-width', '1px');
      cell.style.setProperty('border-bottom-style', 'solid');
      cell.style.setProperty('border-bottom-color', 'var(--chartgl-tooltip-border-color, currentColor)');
    }
    headerValue.style.setProperty('text-align', 'right');
    root.append(headerLabel, headerValue);

    for (const letter of NUCLEOTIDES) {
      const hit = byLetter.get(letter);
      // A hidden letter has no hit, so no row (FEAT-030 §20, decided).
      if (hit === undefined) continue;
      const name = doc.createElement('span');
      name.textContent = letter;
      name.style.setProperty('font-weight', '700');
      if (hit.color !== undefined) name.style.setProperty('color', hit.color);
      const value = doc.createElement('span');
      value.style.setProperty('text-align', 'right');
      value.style.setProperty('font-variant-numeric', 'tabular-nums');
      const letterValue = hit.values.value;
      if (typeof letterValue === 'number' && Number.isFinite(letterValue) && letterValue !== 0) {
        value.textContent = String(valueFormat(letterValue, letter));
      } else {
        value.textContent = referenceLabel;
        value.style.setProperty('font-style', 'italic');
        value.style.setProperty('opacity', REFERENCE_OPACITY);
      }
      root.append(name, value);
    }
    return root;
  };
}
