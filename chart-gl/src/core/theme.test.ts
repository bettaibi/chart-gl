import { schemeTableau10 } from 'd3-scale-chromatic';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DIM_OPACITY,
  DEFAULT_FILL_OPACITY,
  DEFAULT_FONT_SIZE,
  defaultColormap,
  defaultPalette,
  findColormap,
  resolveTheme,
  sameTheme,
  splitColorList,
  THEME_PROPERTIES,
  type ThemeSource,
} from './theme.js';
import { parseColorWithD3 } from './theme-color.js';

/**
 * A theme source over plain values: `properties` are the custom properties set, colours parse with
 * d3-color, plus the extra `colors` given (standing in for what only a browser parses), font
 * families are accepted unless listed in `badFamilies`, and font sizes parse as `<n>px`.
 */
function source(
  properties: Record<string, string> = {},
  extra: { hostColor?: string; hostFontFamily?: string; colors?: Record<string, string>; badFamilies?: string[] } = {},
): ThemeSource {
  return {
    property: (name) => (properties[name] ?? '').trim(),
    hostColor: extra.hostColor ?? 'rgb(10, 20, 30)',
    hostFontFamily: extra.hostFontFamily ?? 'Inter, sans-serif',
    color: (value) => parseColorWithD3(extra.colors?.[value.trim()] ?? value),
    fontFamily: (value) => (extra.badFamilies?.includes(value) === true ? undefined : value),
    fontSize: (value) => {
      const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
      return match === null || Number(match[1]) <= 0 ? undefined : Number(match[1]);
    },
  };
}

function resolve(properties: Record<string, string> = {}, extra: Parameters<typeof source>[1] = {}) {
  const problems: string[] = [];
  const theme = resolveTheme(source(properties, extra), (problem) => problems.push(problem));
  return { theme, problems };
}

const P = THEME_PROPERTIES;

describe('theme resolution: defaults', () => {
  it('gives every value its default when no property is set, and reports nothing', () => {
    const { theme, problems } = resolve();

    expect(theme).toEqual({
      background: 'rgba(0, 0, 0, 0)',
      textColor: 'rgb(10, 20, 30)',
      axisColor: 'rgb(10, 20, 30)',
      gridColor: 'rgb(229, 231, 235)',
      overlay: { background: 'rgb(255, 255, 255)', borderColor: 'rgb(204, 204, 204)', textColor: 'rgb(51, 51, 51)' },
      tooltip: { background: 'rgb(255, 255, 255)', borderColor: 'rgb(204, 204, 204)', textColor: 'rgb(51, 51, 51)' },
      legend: { background: 'rgb(255, 255, 255)', borderColor: 'rgb(204, 204, 204)', textColor: 'rgb(51, 51, 51)' },
      focusRingColor: 'rgb(66, 133, 244)',
      fontFamily: 'Inter, sans-serif',
      fontSize: 12,
      palette: defaultPalette(),
      colormap: defaultColormap(),
      fillOpacity: 0.4,
      dimOpacity: 0.15,
    });
    expect(problems).toEqual([]);
  });

  it("takes the default text colour from the host's computed colour, as legacy core/index.ts did", () => {
    expect(resolve({}, { hostColor: 'rgb(10, 20, 30)' }).theme.textColor).toBe('rgb(10, 20, 30)');
    expect(resolve({}, { hostColor: 'rebeccapurple' }).theme.textColor).toBe('rgb(102, 51, 153)');
  });

  it("falls back to black text and sans-serif when the host's computed style can't be read", () => {
    const { theme } = resolve({}, { hostColor: '', hostFontFamily: '' });

    expect(theme.textColor).toBe('rgb(0, 0, 0)');
    expect(theme.fontFamily).toBe('sans-serif');
  });

  it("defaults the palette to d3's schemeTableau10 and the colormap to viridis", () => {
    expect(defaultPalette()).toEqual(schemeTableau10.map((color) => parseColorWithD3(color)!.css));
    expect(defaultColormap().name).toBe('interpolateViridis');
    expect(DEFAULT_FONT_SIZE).toBe(12);
  });
});

describe('theme resolution: set properties', () => {
  it('reads every property, normalising colours to rgb()', () => {
    const { theme, problems } = resolve({
      [P.background]: '#000',
      [P.textColor]: 'white',
      [P.axisColor]: 'hsl(0, 0%, 50%)',
      [P.gridColor]: 'rgba(255, 255, 255, 0.2)',
      [P.focusRingColor]: '#ff0',
      [P.fontFamily]: '"Fira Code", monospace',
      [P.fontSize]: '14px',
      [P.palette]: 'red, blue',
      [P.colormap]: 'magma',
      [P.fillOpacity]: '0.25',
    });

    expect(theme).toMatchObject({
      background: 'rgb(0, 0, 0)',
      textColor: 'rgb(255, 255, 255)',
      axisColor: 'rgb(128, 128, 128)',
      gridColor: 'rgba(255, 255, 255, 0.2)',
      focusRingColor: 'rgb(255, 255, 0)',
      fontFamily: '"Fira Code", monospace',
      fontSize: 14,
      palette: ['rgb(255, 0, 0)', 'rgb(0, 0, 255)'],
      fillOpacity: 0.25,
    });
    expect(theme.colormap.name).toBe('interpolateMagma');
    expect(problems).toEqual([]);
  });

  it('defaults the axis colour to the text colour, set or not', () => {
    expect(resolve({ [P.textColor]: '#123456' }).theme.axisColor).toBe('rgb(18, 52, 86)');
  });

  it('defaults tooltip and legend colours to the overlay colours, and lets each be overridden', () => {
    const { theme } = resolve({
      [P.overlayBackground]: '#111',
      [P.overlayBorderColor]: '#222',
      [P.overlayTextColor]: '#eee',
      [P.legendTextColor]: '#f00',
    });

    expect(theme.overlay).toEqual({ background: 'rgb(17, 17, 17)', borderColor: 'rgb(34, 34, 34)', textColor: 'rgb(238, 238, 238)' });
    expect(theme.tooltip).toEqual(theme.overlay);
    expect(theme.legend).toEqual({ ...theme.overlay, textColor: 'rgb(255, 0, 0)' });
  });

  it('takes any colour the browser parses, such as oklch()', () => {
    const { theme, problems } = resolve(
      { [P.textColor]: 'oklch(0.9 0 0)' },
      { colors: { 'oklch(0.9 0 0)': 'rgb(222, 222, 222)' } },
    );

    expect(theme.textColor).toBe('rgb(222, 222, 222)');
    expect(problems).toEqual([]);
  });

  it('returns a frozen theme', () => {
    const { theme } = resolve();

    expect(Object.isFrozen(theme)).toBe(true);
    expect(Object.isFrozen(theme.palette)).toBe(true);
    expect(Object.isFrozen(theme.tooltip)).toBe(true);
  });
});

describe('theme resolution: invalid values', () => {
  it('falls back to the default for an invalid colour, naming the property and not the value', () => {
    const { theme, problems } = resolve({ [P.gridColor]: 'not-a-colour', [P.textColor]: 'secret-value' });

    expect(theme.gridColor).toBe('rgb(229, 231, 235)');
    expect(theme.textColor).toBe('rgb(10, 20, 30)');
    expect(problems).toEqual([
      "theme: --chartgl-text-color isn't a CSS colour the browser accepts; the default is used.",
      "theme: --chartgl-grid-color isn't a CSS colour the browser accepts; the default is used.",
    ]);
    expect(problems.join()).not.toMatch(/not-a-colour|secret-value/);
  });

  it('falls back to the default font family and size for values the browser rejects', () => {
    const { theme, problems } = resolve(
      { [P.fontFamily]: 'bad;family', [P.fontSize]: '-3px' },
      { badFamilies: ['bad;family'] },
    );

    expect(theme.fontFamily).toBe('Inter, sans-serif');
    expect(theme.fontSize).toBe(12);
    expect(problems).toEqual([
      "theme: --chartgl-font-family isn't a CSS font-family the browser accepts; the default is used.",
      "theme: --chartgl-font-size isn't a positive CSS length; the default is used.",
    ]);
  });

  it('falls back to the default colormap for an unknown name', () => {
    const { theme, problems } = resolve({ [P.colormap]: 'nope' });

    expect(theme.colormap.name).toBe('interpolateViridis');
    expect(problems).toEqual([
      "theme: --chartgl-colormap isn't the name of a d3-scale-chromatic colormap; the default is used.",
    ]);
  });
});

describe('theme resolution: fill opacity', () => {
  it('reads a number from 0 to 1 or a percentage', () => {
    for (const [value, expected] of [
      ['0', 0],
      ['1', 1],
      ['.5', 0.5],
      ['0.25', 0.25],
      ['60%', 0.6],
      ['100%', 1],
      ['2.5e-1', 0.25],
    ] as const) {
      const { theme, problems } = resolve({ [P.fillOpacity]: value });
      expect(theme.fillOpacity).toBe(expected);
      expect(problems).toEqual([]);
    }
  });

  it('falls back to the default for anything else, naming the property and not the value', () => {
    for (const value of ['1.5', '-0.1', '150%', 'half', '0.5px', 'calc(0.5)']) {
      const { theme, problems } = resolve({ [P.fillOpacity]: value });
      expect(theme.fillOpacity).toBe(DEFAULT_FILL_OPACITY);
      expect(problems).toEqual([
        "theme: --chartgl-fill-opacity isn't a number from 0 to 1 or a percentage from 0% to 100%; the default is used.",
      ]);
    }
  });

  it('counts a changed fill opacity as a different theme', () => {
    expect(sameTheme(resolve().theme, resolve({ [P.fillOpacity]: '0.4' }).theme)).toBe(true);
    expect(sameTheme(resolve().theme, resolve({ [P.fillOpacity]: '0.5' }).theme)).toBe(false);
  });
});

describe('theme resolution: dim opacity (FEAT-024)', () => {
  it('reads a number from 0 to 1 or a percentage, like the fill opacity', () => {
    for (const [value, expected] of [
      ['0', 0],
      ['0.3', 0.3],
      ['25%', 0.25],
      ['1', 1],
    ] as const) {
      const { theme, problems } = resolve({ [P.dimOpacity]: value });
      expect(theme.dimOpacity).toBe(expected);
      expect(problems).toEqual([]);
    }
  });

  it('defaults to 0.15, and falls back to it for anything else, naming the property only', () => {
    expect(resolve().theme.dimOpacity).toBe(DEFAULT_DIM_OPACITY);
    expect(DEFAULT_DIM_OPACITY).toBe(0.15);
    const { theme, problems } = resolve({ [P.dimOpacity]: '2' });
    expect(theme.dimOpacity).toBe(DEFAULT_DIM_OPACITY);
    expect(problems).toEqual([
      "theme: --chartgl-dim-opacity isn't a number from 0 to 1 or a percentage from 0% to 100%; the default is used.",
    ]);
  });

  it('counts a changed dim opacity as a different theme', () => {
    expect(sameTheme(resolve().theme, resolve({ [P.dimOpacity]: '0.15' }).theme)).toBe(true);
    expect(sameTheme(resolve().theme, resolve({ [P.dimOpacity]: '0.5' }).theme)).toBe(false);
  });
});

describe('theme resolution: palette', () => {
  it('splits the list at top-level commas only, so rgb() and hsl() entries stay whole', () => {
    expect(splitColorList('rgb(1, 2, 3), #fff ,hsl(0, 0%, 50%),  rgb(4 5 6 / 50%)')).toEqual([
      'rgb(1, 2, 3)',
      '#fff',
      'hsl(0, 0%, 50%)',
      'rgb(4 5 6 / 50%)',
    ]);
    expect(splitColorList('red,,blue, ')).toEqual(['red', 'blue']);
    expect(splitColorList('')).toEqual([]);
  });

  it('reads a palette of comma-containing colours in order', () => {
    expect(resolve({ [P.palette]: 'rgb(1, 2, 3), hsl(0, 100%, 50%)' }).theme.palette).toEqual([
      'rgb(1, 2, 3)',
      'rgb(255, 0, 0)',
    ]);
  });

  it("replaces an invalid entry with the default palette's colour at its position, reporting its position", () => {
    const { theme, problems } = resolve({ [P.palette]: 'red, wrong, blue' });

    expect(theme.palette).toEqual(['rgb(255, 0, 0)', defaultPalette()[1], 'rgb(0, 0, 255)']);
    expect(problems).toEqual([
      "theme: entry 2 of --chartgl-palette isn't a CSS colour the browser accepts; the default palette's colour is used.",
    ]);
  });

  it('treats an empty list as unset', () => {
    for (const value of ['', ' ', ', ,']) {
      const { theme, problems } = resolve({ [P.palette]: value });
      expect(theme.palette).toBe(defaultPalette());
      expect(problems).toEqual([]);
    }
  });
});

describe('colormaps', () => {
  it.each([
    ['viridis', 'interpolateViridis'],
    ['Magma', 'interpolateMagma'],
    ['interpolateRdBu', 'interpolateRdBu'],
    ['rd-bu', 'interpolateRdBu'],
    ['"turbo"', 'interpolateTurbo'],
    ["'cividis'", 'interpolateCividis'],
    ['  YlGnBu ', 'interpolateYlGnBu'],
    ['schemeBlues', 'interpolateBlues'],
  ])('finds %j as %s', (name, expected) => {
    expect(findColormap(name)?.name).toBe(expected);
  });

  it.each(['', 'nope', 'schemeTableau10', 'interpolate'])('finds nothing for %j', (name) => {
    expect(findColormap(name)).toBeUndefined();
  });

  it("returns d3's colours, clamping t to 0–1 and treating NaN as 0", () => {
    const viridis = findColormap('viridis')!;

    expect(viridis.interpolate(0)).toBe('#440154');
    expect(viridis.interpolate(1)).toBe('#fde725');
    expect(viridis.interpolate(-5)).toBe(viridis.interpolate(0));
    expect(viridis.interpolate(7)).toBe(viridis.interpolate(1));
    expect(viridis.interpolate(Number.NaN)).toBe(viridis.interpolate(0));
  });

  it('returns one object per colormap, so comparing names or identities is cheap', () => {
    expect(findColormap('viridis')).toBe(findColormap('VIRIDIS'));
  });
});

describe('sameTheme', () => {
  it('compares every value, palettes by content and colormaps by name', () => {
    const base = resolve({ [P.palette]: 'red, blue' }).theme;

    expect(sameTheme(base, resolve({ [P.palette]: 'red,blue' }).theme)).toBe(true);
    expect(sameTheme(base, resolve({ [P.palette]: 'red, green' }).theme)).toBe(false);
    expect(sameTheme(base, resolve({ [P.palette]: 'red, blue', [P.colormap]: 'magma' }).theme)).toBe(false);
    expect(sameTheme(base, resolve({ [P.palette]: 'red, blue', [P.tooltipBorderColor]: 'red' }).theme)).toBe(false);
    expect(sameTheme(base, resolve({ [P.palette]: 'red, blue', [P.fontSize]: '13px' }).theme)).toBe(false);
  });
});
