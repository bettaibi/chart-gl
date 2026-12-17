import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetChartTestEnvironment } from './fake-browser.test-helpers.js';
import { ColorResolver, parseColorWithD3, StyleProbe } from './theme-color.js';

afterEach(resetChartTestEnvironment);

function shadowRoot(): ShadowRoot {
  const host = document.createElement('div');
  host.style.setProperty('font-size', '20px');
  document.body.append(host);
  return host.attachShadow({ mode: 'open' });
}

/**
 * A probe standing in for a real browser's: `accepted` maps each value the browser accepts for
 * `color` to the computed value it would report. Anything else is rejected.
 */
function browserProbe(accepted: Record<string, string>) {
  const element = document.createElement('span');
  const probe = {
    use: vi.fn(<T>(use: (probeElement: HTMLElement) => T): T => use(element)),
    compute: vi.fn((_property: string, value: string) => accepted[value]),
  };
  return probe as typeof probe & StyleProbe;
}

/** Replaces the 2D canvas context with one whose pixel reads return `pixel`, recording fill styles. */
function fake2dCanvas(pixel: readonly [number, number, number, number]) {
  const fills: string[] = [];
  const context = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    getImageData: vi.fn(() => ({ data: Uint8ClampedArray.from(pixel) })),
    set fillStyle(value: string) {
      fills.push(value);
    },
  };
  const getContext = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(((type: string) => (type === '2d' ? context : null)) as unknown as HTMLCanvasElement['getContext']);
  return { context, fills, getContext };
}

describe('parseColorWithD3', () => {
  it.each([
    ['#f00', 'rgb(255, 0, 0)', [1, 0, 0, 1]],
    ['#ff000080', `rgba(255, 0, 0, ${128 / 255})`, [1, 0, 0, 128 / 255]],
    ['rgb(1, 2, 3)', 'rgb(1, 2, 3)', [1 / 255, 2 / 255, 3 / 255, 1]],
    ['rgba(0, 0, 255, 0.25)', 'rgba(0, 0, 255, 0.25)', [0, 0, 1, 0.25]],
    ['hsl(120, 100%, 25%)', 'rgb(0, 128, 0)', [0, 128 / 255, 0, 1]],
    ['  RebeccaPurple ', 'rgb(102, 51, 153)', [102 / 255, 51 / 255, 153 / 255, 1]],
    ['transparent', 'rgba(0, 0, 0, 0)', [0, 0, 0, 0]],
    ['rgb(300, -5, 0)', 'rgb(255, 0, 0)', [1, 0, 0, 1]],
  ])('reads %j as %s', (value, css, rgba) => {
    const parsed = parseColorWithD3(value)!;

    expect(parsed.css).toBe(css);
    parsed.rgba.forEach((channel, index) => expect(channel).toBeCloseTo(rgba[index], 3));
  });

  it.each(['', 'oklch(0.5 0.1 200)', 'rgb(1 2 3)', 'hsl(222 47% 11%)', 'currentColor', 'var(--x)', 'nope'])(
    'leaves %j to the browser',
    (value) => {
      expect(parseColorWithD3(value)).toBeUndefined();
    },
  );
});

describe('ColorResolver', () => {
  it('reads the forms d3-color knows without touching the DOM', () => {
    const probe = browserProbe({});

    expect(new ColorResolver(probe).resolve('#0f0')?.css).toBe('rgb(0, 255, 0)');
    expect(probe.compute).not.toHaveBeenCalled();
    expect(probe.use).not.toHaveBeenCalled();
  });

  it("reads modern syntax through the browser's normalised computed value", () => {
    const resolver = new ColorResolver(
      browserProbe({ 'hsl(222 47% 11%)': 'rgb(15, 23, 42)', 'rgb(1 2 3 / 50%)': 'rgba(1, 2, 3, 0.5)' }),
    );

    expect(resolver.resolve('hsl(222 47% 11%)')?.css).toBe('rgb(15, 23, 42)');
    expect(resolver.resolve('rgb(1 2 3 / 50%)')?.css).toBe('rgba(1, 2, 3, 0.5)');
  });

  it('converts colours the browser keeps in another colour space by drawing them on a 1 × 1 canvas', () => {
    const { fills, context, getContext } = fake2dCanvas([200, 100, 50, 255]);
    const resolver = new ColorResolver(browserProbe({ 'oklch(0.7 0.1 50)': 'oklch(0.7 0.1 50)' }));

    const resolved = resolver.resolve('oklch(0.7 0.1 50)')!;

    expect(resolved.css).toBe('rgb(200, 100, 50)');
    expect(resolved.rgba[3]).toBe(1);
    expect(fills.at(-1)).toBe('oklch(0.7 0.1 50)');
    expect(context.getImageData).toHaveBeenCalledWith(0, 0, 1, 1);
    expect(getContext).toHaveBeenCalledWith('2d', { willReadFrequently: true });
  });

  it('keeps the canvas context for later conversions', () => {
    const { getContext } = fake2dCanvas([0, 0, 0, 128]);
    const resolver = new ColorResolver(browserProbe({ 'lab(50 0 0)': 'lab(50 0 0)', 'lab(60 0 0)': 'lab(60 0 0)' }));

    expect(resolver.resolve('lab(50 0 0)')?.css).toMatch(/^rgba\(0, 0, 0, 0\.50/);
    resolver.resolve('lab(60 0 0)');

    expect(getContext).toHaveBeenCalledTimes(1);
  });

  it("returns undefined for what the browser rejects, and for colours it can't convert without a 2D canvas", () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const resolver = new ColorResolver(browserProbe({ 'color(display-p3 1 0 0)': 'color(display-p3 1 0 0)' }));

    expect(resolver.resolve('not-a-colour')).toBeUndefined();
    expect(resolver.resolve('')).toBeUndefined();
    expect(resolver.resolve('color(display-p3 1 0 0)')).toBeUndefined();
  });
});

describe('StyleProbe', () => {
  it('is connected under its parent only while it is used, even when nested', () => {
    const root = shadowRoot();
    const probe = new StyleProbe(root);
    let connected: boolean[] = [];

    probe.use((outer) => {
      connected.push(outer.isConnected);
      probe.use((inner) => connected.push(inner === outer && inner.isConnected));
      connected.push(outer.isConnected);
    });

    expect(connected).toEqual([true, true, true]);
    expect(root.childNodes).toHaveLength(0);
    connected = [];
    probe.compute('color', 'red');
    expect(root.childNodes).toHaveLength(0);
  });

  it('is hidden from layout and assistive technology', () => {
    new StyleProbe(shadowRoot()).use((element) => {
      expect(element.style.display).toBe('none');
      expect(element.getAttribute('aria-hidden')).toBe('true');
    });
  });

  it('returns the computed value of what the browser accepts, and undefined otherwise', () => {
    const probe = new StyleProbe(shadowRoot());

    // happy-dom computes rem against a 16px root but gets em wrong, so rem shows the conversion.
    expect(probe.compute('font-size', '0.75rem')).toBe('12px');
    expect(probe.compute('color', 'red')).toBe('red');
    expect(probe.compute('color', 'nope')).toBeUndefined();
    expect(probe.compute('font-size', 'huge')).toBeUndefined();
  });

  it('removes the property after computing, so values never leak into later computations', () => {
    const probe = new StyleProbe(shadowRoot());
    probe.compute('color', 'red');

    probe.use((element) => expect(element.style.getPropertyValue('color')).toBe(''));
  });
});
