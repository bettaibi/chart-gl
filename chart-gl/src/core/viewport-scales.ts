import { scaleLinear, scaleTime } from 'd3-scale';

import { ChartGLError } from '../data/chart-gl-error.js';
import type { PlotArea } from './chart-options.js';
import type { CoordinateSystem, Domain, ScaleType, ViewportAxis, ViewportScales, XScale } from './viewport-types.js';

/** The axes of each coordinate system, in the order the viewport handles them. */
export const SYSTEM_AXES: Readonly<Record<CoordinateSystem, readonly [ViewportAxis, ViewportAxis]>> = Object.freeze({
  cartesian: Object.freeze(['x', 'y'] as const),
  polar: Object.freeze(['angle', 'radius'] as const),
});

/** One full turn, in radians: the range of a polar chart's angle scale. */
const FULL_TURN = 2 * Math.PI;

/**
 * A new d3 scale for an axis of type `type`: `scaleTime` for `time`, `scaleLinear` otherwise. An
 * `index` axis is a linear scale in integer index space (AD-006).
 */
export function createScale(type: ScaleType): XScale {
  return type === 'time' ? scaleTime() : scaleLinear();
}

/** The scales of a new viewport state: x's follows its type, every other axis' is linear. */
export function createScales(system: CoordinateSystem, xType: ScaleType): ViewportScales {
  if (system === 'cartesian') return Object.freeze({ coordinateSystem: 'cartesian', x: createScale(xType), y: scaleLinear() });
  return Object.freeze({ coordinateSystem: 'polar', angle: scaleLinear(), radius: scaleLinear() });
}

/**
 * The pixel range of an axis over the plot area (FEAT-006 FR 3), in CSS pixels of the SVG
 * overlay, which covers the host:
 * - x runs left to right across the plot area, y bottom to top;
 * - the angle covers one full turn, `[0, 2π]`;
 * - the radius runs from 0, at the plot area's centre, to the radius of the largest circle that
 *   fits in it.
 */
export function axisRange(axis: ViewportAxis, plotArea: PlotArea): Domain {
  const { left, top, width, height } = plotArea;
  switch (axis) {
    case 'x':
      return [left, left + width];
    case 'y':
      return [top + height, top];
    case 'angle':
      return [0, FULL_TURN];
    case 'radius':
      return [0, Math.min(width, height) / 2];
  }
}

/** A scale's current domain as numbers: a time scale's are `Date`s. */
export function scaleDomain(scale: XScale): Domain {
  const [lower, upper] = scale.domain();
  return [Number(lower), Number(upper)];
}

/** The scale methods that change a domain: `domain` with an argument, and `nice`. */
function mutationError(source: string | undefined, axis: ViewportAxis, method: string): ChartGLError {
  const who = source ?? 'Source unknown (the scale was not read through a plugin context)';
  return new ChartGLError(
    'SCALE_DOMAIN_MUTATED',
    `${who}: called ${method} on the viewport's ${axis} scale. The viewport is the only writer of scale domains: send a viewport request instead, or change a scale.copy() (AD-005).`,
  );
}

/**
 * Wraps a viewport scale so that changing its domain throws, for development builds (FEAT-006
 * FR 4). The wrapper is a `Proxy`, so it's still the d3 scale for every other purpose: callable,
 * with `copy`, `ticks`, `tickFormat`, `invert` and the rest, which d3 implements as closures.
 *
 * @param source - Names who the scale was given to, `plugin "zoom"`, or `undefined` when unknown.
 */
export function guardScale<TScale extends XScale>(scale: TScale, axis: ViewportAxis, source: string | undefined): TScale {
  return new Proxy(scale, {
    get(target, property) {
      if (property === 'domain') {
        return (...domain: unknown[]) => {
          if (domain.length > 0) throw mutationError(source, axis, 'domain(...)');
          return target.domain();
        };
      }
      if (property === 'nice') {
        return () => {
          throw mutationError(source, axis, 'nice()');
        };
      }
      return Reflect.get(target, property, target) as unknown;
    },
  });
}

/** {@link guardScale} applied to every scale of a {@link ViewportScales}. */
export function guardScales(scales: ViewportScales, source: string | undefined): ViewportScales {
  if (scales.coordinateSystem === 'cartesian') {
    return Object.freeze({
      coordinateSystem: 'cartesian',
      x: guardScale(scales.x, 'x', source),
      y: guardScale(scales.y, 'y', source),
    });
  }
  return Object.freeze({
    coordinateSystem: 'polar',
    angle: guardScale(scales.angle, 'angle', source),
    radius: guardScale(scales.radius, 'radius', source),
  });
}
