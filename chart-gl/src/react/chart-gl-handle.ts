import type { ChartEventListener, ChartEventType } from '../core/chart-events.js';
import type { ChartCore } from '../core/chart-core.js';
import type { ListenOptions } from '../core/event-emitter.js';
import type { ChartGLPlugin, PluginApiOf, PluginName } from '../core/plugin-api.js';
import type { SeriesApi } from '../core/series-registry.js';
import type { ViewportApi } from '../core/viewport-types.js';

/**
 * The native chart API behind one mounted `ChartGL`: what its `ref` receives and what `onReady` is
 * called with. It's the path for everything high-frequency, such as streaming data, which never
 * goes through React: calling it never renders `ChartGL` or its parent (Architecture §9, AD-003).
 *
 * Each member forwards to the chart itself. The handle stays valid while its chart lives: after
 * the component unmounts, the `ref` is `null`, and a handle kept elsewhere throws
 * `ChartGLError('CHART_DISPOSED')` from its methods in development builds and does nothing in
 * production builds.
 *
 * @example
 * ```tsx
 * const chartRef = useRef<ChartGLHandle>(null);
 *
 * // Streaming: no React render involved.
 * chartRef.current?.series('loss').append({ x: newSteps, y: newLoss });
 * chartRef.current?.update();
 * ```
 *
 * @typeParam TPlugins - The chart's plugin list, which types {@link ChartGLHandle.plugin}. Give
 *   it as `ChartGLHandle<typeof plugins>` for typed plugin APIs; the default types them `unknown`.
 */
export interface ChartGLHandle<TPlugins extends readonly ChartGLPlugin[] = readonly ChartGLPlugin[]> {
  /**
   * Requests a redraw on the next animation frame. Any number of calls before that frame cost one
   * frame, so call it freely after a batch of changes.
   */
  update(): void;
  /**
   * The API that changes one series: append, prepend, trim and replace its data, and change its
   * name, colour or visibility. Appending or prepending uploads only the new points on the next
   * frame (Architecture §4, Streaming). See {@link SeriesApi}.
   *
   * Changes made here are kept when `ChartGL` re-renders: the `series` prop is compared with its
   * previous value, never with the chart's live state, so a re-render with an unchanged `series`
   * prop leaves appended points and a hidden series alone.
   *
   * @throws {@link ChartGLError} `INVALID_DATA` if no series has this id.
   */
  series(id: string): SeriesApi;
  /**
   * The chart's viewport: read its state and scales, request a new view, set modes and
   * constraints, and reset it. See {@link ViewportApi}.
   */
  readonly viewport: ViewportApi;
  /**
   * The runtime API of the installed plugin named `name`, or `undefined` if no plugin of that name
   * is installed or it has no API. Typed from {@link ChartGLHandle}'s plugin list.
   */
  plugin<TName extends PluginName<TPlugins>>(name: TName): PluginApiOf<TPlugins, TName> | undefined;
  /**
   * Subscribes to one of the chart's typed events, such as `frame`, `datachange` or
   * `contextlost`, until {@link ChartGLHandle.off} removes it, `options.signal` aborts or the chart
   * is disposed. See {@link ChartEventMap}.
   */
  on<K extends ChartEventType>(type: K, listener: ChartEventListener<K>, options?: ListenOptions): void;
  /** Unsubscribes a listener. Safe to call at any time, also after the chart is disposed. */
  off<K extends ChartEventType>(type: K, listener: ChartEventListener<K>): void;
  /**
   * Measures the host element again, for size changes the chart's `ResizeObserver` doesn't see,
   * and redraws if the size changed.
   */
  resize(): void;
  /**
   * Resolves the theme again from the host's `--chartgl-*` custom properties, then redraws. Call
   * it after changing them, for example when the page switches to dark mode: the chart doesn't
   * watch CSS. See {@link ChartTheme}.
   */
  refreshTheme(): void;
}

/** The handle of one chart: a fixed object whose members forward to `core`. */
export function createChartGLHandle(core: ChartCore): ChartGLHandle {
  return Object.freeze<ChartGLHandle>({
    update: () => core.update(),
    series: (id) => core.series(id),
    get viewport() {
      return core.viewport;
    },
    plugin: (name) => core.plugin(name),
    on: (type, listener, options) => core.on(type, listener, options),
    off: (type, listener) => core.off(type, listener),
    resize: () => core.resize(),
    refreshTheme: () => core.refreshTheme(),
  });
}
