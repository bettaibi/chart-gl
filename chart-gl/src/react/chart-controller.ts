import { ChartCore, ChartGLError } from '../core/chart-core.js';
import type { HoverEvent, SelectEvent } from '../core/plugin-contracts.js';
import type { ChartGLPlugin } from '../core/plugin-api.js';
import type { SeriesDefinition } from '../core/series-registry.js';
import type { ViewportChangeEvent } from '../core/viewport-types.js';
import { createChartGLHandle, type ChartGLHandle } from './chart-gl-handle.js';
import { optionChanges, type OptionProps } from './option-diff.js';
import { applySeriesDiff } from './series-diff.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds take the production branch (Architecture §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The props that configure the chart: everything but callbacks, host and accessibility props. */
export interface ChartProps extends OptionProps {
  readonly plugins?: readonly ChartGLPlugin[];
  readonly series?: readonly SeriesDefinition[];
}

/** Where the chart's events go: `ChartGL`'s latest callbacks. */
export interface ChartCallbacks {
  error(error: ChartGLError): void;
  viewportChange(state: ViewportChangeEvent): void;
  hover(event: HoverEvent): void;
  select(event: SelectEvent): void;
}

const NO_PLUGINS: readonly ChartGLPlugin[] = [];
const NO_SERIES: readonly SeriesDefinition[] = [];

function sameElements(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((element, index) => element === b[index]);
}

/**
 * One chart created for one mounted `ChartGL`, and the props it last applied (AD-003). Each new
 * set of props is compared with those, never with the chart's live state, and only what changed
 * reaches the chart, through its own API:
 * - plugins through `reconcilePlugins`, which leaves unchanged plugins alone;
 * - series through `addSeries`, `removeSeries` and each series' `setStyle` and `replace`;
 * - options through `setOptions`, then one `update()`.
 *
 * Props unchanged by value make no call at all.
 */
export class ChartController {
  readonly core: ChartCore;
  /** What the component's `ref` and `onReady` receive. */
  readonly handle: ChartGLHandle;
  /** The props last applied. */
  #applied: ChartProps;

  /**
   * Creates the chart with the props' plugins and options, wires its events to `callbacks`, then
   * adds the props' series.
   *
   * @throws What creating the chart throws (see `ChartCore`'s constructor) and, in development
   *   builds, what adding a series throws. The chart is disposed first then.
   */
  constructor(host: HTMLElement, props: ChartProps, callbacks: ChartCallbacks) {
    this.core = new ChartCore(host, {
      plugins: props.plugins ?? NO_PLUGINS,
      padding: props.padding,
      background: props.background,
      pixelRatio: props.pixelRatio,
      viewport: props.viewport,
      debugWebGL: props.debugWebGL,
      // Subscribed by the constructor itself, so errors reported while the chart is created arrive.
      onError: (error) => callbacks.error(error),
    });
    this.handle = createChartGLHandle(this.core);
    this.core.on('viewportchange', (state) => callbacks.viewportChange(state));
    this.core.on('hover', (event) => callbacks.hover(event));
    this.core.on('select', (event) => callbacks.select(event));
    try {
      applySeriesDiff(this.core, NO_SERIES, props.series ?? NO_SERIES, this.#attempt);
    } catch (error) {
      this.core.dispose();
      throw error;
    }
    this.#applied = props;
  }

  /**
   * Applies what changed between the props last applied and `props`.
   *
   * @throws In development builds, misconfiguration: what `reconcilePlugins` throws, and an
   *   invalid series or option (`INVALID_DATA`). Production builds report those through the
   *   chart's `error` event and carry on. Errors other than `ChartGLError` are rethrown in every
   *   build.
   */
  apply(props: ChartProps): void {
    const applied = this.#applied;
    if (props === applied) return;
    try {
      const plugins = props.plugins ?? NO_PLUGINS;
      const appliedPlugins = applied.plugins ?? NO_PLUGINS;
      // New definition objects, as an inline array makes on every render, go to the chart, which
      // compares them by content and points function options at the newest callbacks.
      if (!sameElements(plugins, appliedPlugins)) this.core.reconcilePlugins(plugins);
      applySeriesDiff(this.core, applied.series ?? NO_SERIES, props.series ?? NO_SERIES, this.#attempt);
      const changes = optionChanges(applied, props);
      if (changes !== undefined) {
        this.#attempt(() => {
          this.core.setOptions(changes);
          this.core.update();
        });
      }
    } finally {
      this.#applied = props;
    }
  }

  /** Disposes the chart. Idempotent. */
  dispose(): void {
    this.core.dispose();
  }

  /**
   * Runs a change the props asked for. A {@link ChartGLError} from it is a misconfiguration:
   * development builds throw it, so React error boundaries catch it (Architecture §9, Errors);
   * production builds report it through the chart's `error` event and carry on with the rest.
   */
  readonly #attempt = (change: () => void): void => {
    try {
      change();
    } catch (error) {
      if (process.env.NODE_ENV !== 'production' || !(error instanceof ChartGLError)) throw error;
      this.core.reportError(error);
    }
  };
}
