import { ChartGLError } from '../../data/chart-gl-error.js';

/** A nucleotide letter: the four DNA bases. Other alphabets are out of scope in v1 (FEAT-030 §17). */
export type Nucleotide = 'A' | 'C' | 'G' | 'T';

/**
 * The letters in the order the chart reads them: a series' value columns, legend items and tooltip
 * rows all follow it.
 */
export const NUCLEOTIDES: readonly Nucleotide[] = Object.freeze(['A', 'C', 'G', 'T'] as const);

/** The default letter colours: time-chart's `DEFAULT_NUCLEOTIDE_COLORS`, standard in genomics. */
export const DEFAULT_NUCLEOTIDE_COLORS: Readonly<Record<Nucleotide, string>> = Object.freeze({
  A: '#2ECC71',
  C: '#3498DB',
  G: '#F1C40F',
  T: '#E74C3C',
});

/** The default {@link NucleotideLogoChartOptions.minLetterWidth}, in CSS pixels. */
export const DEFAULT_MIN_LETTER_WIDTH = 2;
/** The default {@link NucleotideLogoChartOptions.minLetterHeight}, in CSS pixels. */
export const DEFAULT_MIN_LETTER_HEIGHT = 1;
/** The default {@link NucleotideLogoChartOptions.fontFamily}. */
export const DEFAULT_FONT_FAMILY = 'Arial, Helvetica, sans-serif';
/** The default {@link NucleotideLogoChartOptions.horizontalPadding}. */
export const DEFAULT_HORIZONTAL_PADDING = 0.05;

/**
 * Options for {@link nucleotideLogoChart}. Every option is optional. Changing any of them redraws
 * the logo on the next frame; nothing is reinstalled.
 *
 * @typeParam TName - The plugin's name, as a literal type, so the chart handle's `plugin(name)`
 *   is typed.
 */
export interface NucleotideLogoChartOptions<TName extends string = string> {
  /**
   * The plugin's name, unique among the chart's plugins. If you change it, pass the same name as
   * `nucleotideTooltipContent`'s `plugin` option.
   *
   * @defaultValue `'nucleotideLogoChart'`.
   */
  readonly name?: TName;
  /**
   * The ids of the series this plugin may draw: series with a columns store of four value columns,
   * among these when set. Compared by content, so an inline array is no change. The logo draws the
   * first of them.
   *
   * @defaultValue `undefined`: every series with a columns store of four value columns.
   */
  readonly series?: readonly string[];
  /**
   * Overrides for any of the letter colours, such as `{ G: '#B8860B' }`; the letters left out keep
   * their default. Any CSS colour. This is the only source of letter colour: the glyphs, the legend
   * swatches and the hover hits that `nucleotideTooltipContent` colours its rows from all use it.
   * The series' own `color` isn't used. A string that isn't a CSS colour keeps the letter's default,
   * and development builds report it as `INVALID_DATA`.
   *
   * @defaultValue A `#2ECC71` (green), C `#3498DB` (blue), G `#F1C40F` (yellow), T `#E74C3C` (red),
   *   as in time-chart.
   */
  readonly letterColors?: Partial<Record<Nucleotide, string>>;
  /**
   * The narrowest a letter may be, in CSS pixels. When a position is narrower than this, after its
   * {@link NucleotideLogoChartOptions.horizontalPadding}, no letters are drawn at all, so a
   * zoomed-out view of a long sequence creates no glyphs (Architecture §12). A finite number of at
   * least 0.
   *
   * @defaultValue `2`, as time-chart's `minLetterWidthPx`.
   */
  readonly minLetterWidth?: number;
  /**
   * The shortest a letter may be, in CSS pixels. A letter whose stacked height is less is skipped,
   * and the others at its position are still drawn where the stack puts them. A finite number of
   * at least 0.
   *
   * @defaultValue `1`, as time-chart's `minLetterHeightPx`.
   */
  readonly minLetterHeight?: number;
  /**
   * The letters' CSS `font-family` list. Letters are drawn bold, stretched to their boxes.
   *
   * @defaultValue `'Arial, Helvetica, sans-serif'`, as in time-chart.
   */
  readonly fontFamily?: string;
  /**
   * The space between neighbouring letters, as a fraction of one position's width: a letter is
   * `1 - horizontalPadding` of a position wide, centred on it. A number from 0 up to, but not
   * including, 1.
   *
   * @defaultValue `0.05`, as in time-chart.
   */
  readonly horizontalPadding?: number;
  /**
   * Whether a dashed vertical guide line marks the hovered position across the plot area. It's
   * shown while the pointer is over a position inside the visible x domain and at least one letter
   * is shown, whether or not `chartTooltip` is installed.
   *
   * @defaultValue `true`.
   */
  readonly guideLine?: boolean;
  /**
   * The guide line's colour: any CSS colour.
   *
   * @defaultValue `undefined`: the theme's `axisColor`, from `--chartgl-axis-color`. time-chart
   *   used `#94A3B8`.
   */
  readonly guideLineColor?: string;
}

/** The options as the plugin uses them: validated, with defaults applied. */
export interface ResolvedNucleotideLogoChartOptions {
  readonly series: readonly string[] | undefined;
  /** The overrides as given, checked to be strings for known letters. */
  readonly letterColors: Readonly<Partial<Record<Nucleotide, string>>>;
  readonly minLetterWidth: number;
  readonly minLetterHeight: number;
  readonly fontFamily: string;
  readonly horizontalPadding: number;
  readonly guideLine: boolean;
  /** `undefined` takes the theme's axis colour. */
  readonly guideLineColor: string | undefined;
}

function invalidOption(subject: string, problem: string): ChartGLError {
  return new ChartGLError('INVALID_DATA', `${subject}: ${problem}`);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNucleotide(key: string): key is Nucleotide {
  return (NUCLEOTIDES as readonly string[]).includes(key);
}

/**
 * Validates the options and applies the defaults.
 *
 * @param subject - Names the plugin in error messages, such as `plugin "nucleotideLogoChart"`.
 * @throws ChartGLError `INVALID_DATA` naming the first invalid option. Messages name options and
 *   letters, never colours or other values.
 */
export function resolveNucleotideLogoChartOptions(
  options: NucleotideLogoChartOptions,
  subject: string,
): ResolvedNucleotideLogoChartOptions {
  if (typeof options !== 'object' || options === null) throw invalidOption(subject, 'the options must be an object.');
  const {
    series,
    letterColors = {},
    minLetterWidth = DEFAULT_MIN_LETTER_WIDTH,
    minLetterHeight = DEFAULT_MIN_LETTER_HEIGHT,
    fontFamily = DEFAULT_FONT_FAMILY,
    horizontalPadding = DEFAULT_HORIZONTAL_PADDING,
    guideLine = true,
    guideLineColor,
  } = options;
  if (series !== undefined) {
    let valid = Array.isArray(series);
    for (let index = 0; valid && index < series.length; index++) valid = typeof series[index] === 'string';
    if (!valid) throw invalidOption(subject, '"series" must be an array of series ids.');
  }
  if (typeof letterColors !== 'object' || letterColors === null || Array.isArray(letterColors)) {
    throw invalidOption(subject, '"letterColors" must be an object of colours by letter: A, C, G or T.');
  }
  for (const [letter, color] of Object.entries(letterColors)) {
    if (!isNucleotide(letter)) {
      throw invalidOption(subject, '"letterColors" takes the letters A, C, G and T only.');
    }
    if (color !== undefined && typeof color !== 'string') {
      throw invalidOption(subject, `"letterColors.${letter}" must be a CSS colour string.`);
    }
  }
  if (!(isFiniteNumber(minLetterWidth) && minLetterWidth >= 0)) {
    throw invalidOption(subject, '"minLetterWidth" must be a finite number of pixels, at least 0.');
  }
  if (!(isFiniteNumber(minLetterHeight) && minLetterHeight >= 0)) {
    throw invalidOption(subject, '"minLetterHeight" must be a finite number of pixels, at least 0.');
  }
  if (typeof fontFamily !== 'string') throw invalidOption(subject, '"fontFamily" must be a string.');
  if (!(isFiniteNumber(horizontalPadding) && horizontalPadding >= 0 && horizontalPadding < 1)) {
    throw invalidOption(subject, '"horizontalPadding" must be a number from 0 up to, but not including, 1.');
  }
  if (typeof guideLine !== 'boolean') throw invalidOption(subject, '"guideLine" must be a boolean.');
  if (guideLineColor !== undefined && typeof guideLineColor !== 'string') {
    throw invalidOption(subject, '"guideLineColor" must be a CSS colour string.');
  }
  return {
    series,
    letterColors: letterColors as Partial<Record<Nucleotide, string>>,
    minLetterWidth,
    minLetterHeight,
    fontFamily,
    horizontalPadding,
    guideLine,
    guideLineColor,
  };
}

/** Whether two `series` restrictions list the same ids in the same order. */
export function sameRestriction(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/** Whether two letter-colour overrides give every letter the same colour. */
export function sameLetterColors(
  a: Readonly<Partial<Record<Nucleotide, string>>>,
  b: Readonly<Partial<Record<Nucleotide, string>>>,
): boolean {
  for (const letter of NUCLEOTIDES) if (a[letter] !== b[letter]) return false;
  return true;
}
