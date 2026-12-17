import { ChartGLError } from '../data/chart-gl-error.js';
import type { ChartGLPlugin } from './plugin-api.js';
import { describePlugin } from './plugin-definition.js';
import type { CoordinateSystem } from './viewport-types.js';

/** The coordinate system a plugin array gives the chart, and the plugins it can't have. */
export interface CoordinateResolution {
  /** The chart's coordinate system. */
  readonly system: CoordinateSystem;
  /**
   * The plugins to skip, each with the error that says why, in array order:
   * `COORDINATE_CONFLICT` for chart-type plugins, `UNSUPPORTED_COORDINATES` for the others.
   */
  readonly rejected: ReadonlyMap<ChartGLPlugin, ChartGLError>;
}

function supports(definition: ChartGLPlugin, system: CoordinateSystem): boolean {
  return definition.supportedCoordinates.includes(system);
}

function names(definitions: readonly ChartGLPlugin[]): string {
  return definitions.map((definition) => JSON.stringify(definition.name)).join(', ');
}

/**
 * Works out a chart's coordinate system from its chart-type plugins (AD-009; FEAT-006 FR 22–24):
 * - with no chart-type plugin, or when every one supports Cartesian coordinates: Cartesian;
 * - when every one supports polar coordinates: polar, which takes exactly one chart-type plugin;
 * - otherwise the chart types conflict.
 *
 * On a conflict, the first chart-type plugin decides (Cartesian if it supports it), and every
 * chart-type plugin that doesn't fit is rejected with `COORDINATE_CONFLICT`: one that lacks the
 * system, and on a polar chart every one after the first. Then any other plugin whose
 * `supportedCoordinates` lacks the system is rejected with `UNSUPPORTED_COORDINATES`.
 *
 * Development builds throw the first rejection; production builds skip the rejected plugins and
 * report each. Either way, the errors are the same.
 *
 * @param definitions - Well-formed definitions with unique names, in array order.
 */
export function resolveCoordinates(definitions: readonly ChartGLPlugin[]): CoordinateResolution {
  const chartTypes = definitions.filter((definition) => definition.kind === 'chart-type');
  let system: CoordinateSystem;
  if (chartTypes.every((definition) => supports(definition, 'cartesian'))) system = 'cartesian';
  else if (chartTypes.every((definition) => supports(definition, 'polar'))) system = 'polar';
  else system = supports(chartTypes[0], 'cartesian') ? 'cartesian' : 'polar';

  const rejected = new Map<ChartGLPlugin, ChartGLError>();
  const mismatched = chartTypes.filter((definition) => !supports(definition, system));
  for (const definition of mismatched) {
    const fitting = chartTypes.filter((other) => supports(other, system));
    rejected.set(
      definition,
      new ChartGLError(
        'COORDINATE_CONFLICT',
        `${describePlugin(definition.name)}: it supports ${definition.supportedCoordinates.join(' and ')} coordinates, but the chart-type plugin${fitting.length === 1 ? '' : 's'} ${names(fitting)} make${fitting.length === 1 ? 's' : ''} the chart ${system}. A chart's chart-type plugins must share one coordinate system.`,
      ),
    );
  }
  if (system === 'polar') {
    const [first, ...others] = chartTypes.filter((definition) => supports(definition, 'polar'));
    for (const definition of others) {
      rejected.set(
        definition,
        new ChartGLError(
          'COORDINATE_CONFLICT',
          `${describePlugin(definition.name)}: a polar chart takes exactly one chart-type plugin, and ${describePlugin(first.name)} comes first.`,
        ),
      );
    }
  }
  for (const definition of definitions) {
    if (definition.kind === 'chart-type' || supports(definition, system)) continue;
    rejected.set(
      definition,
      new ChartGLError(
        'UNSUPPORTED_COORDINATES',
        `${describePlugin(definition.name)}: it supports ${definition.supportedCoordinates.join(' and ')} coordinates only, and the chart is ${system}.`,
      ),
    );
  }
  // Report in array order, whichever check rejected each plugin.
  const ordered = new Map<ChartGLPlugin, ChartGLError>();
  for (const definition of definitions) {
    const error = rejected.get(definition);
    if (error !== undefined) ordered.set(definition, error);
  }
  return { system, rejected: ordered };
}
