'use client';

import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DependencyList,
  type EffectCallback,
  type ForwardedRef,
  type ReactElement,
  type ReactNode,
  type RefAttributes,
} from 'react';
import { createPortal } from 'react-dom';

import { ChartGLError } from '../core/chart-core.js';
import type { PaddingOption } from '../core/chart-options.js';
import type { HoverEvent, SelectEvent } from '../core/plugin-contracts.js';
import type { ChartGLPlugin } from '../core/plugin-api.js';
import type { SeriesDefinition } from '../core/series-registry.js';
import type { ViewportChangeEvent, ViewportOptions } from '../core/viewport-types.js';
import { ChartController, type ChartCallbacks } from './chart-controller.js';
import type { ChartGLHandle } from './chart-gl-handle.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds take the production branch (Architecture §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/**
 * The props of {@link ChartGL}. They fall into groups, each with its own update rule
 * (Architecture §9):
 * - **plugins** and **series** are compared with their previous values item by item, and only
 *   what changed reaches the chart;
 * - **options** (`padding`, `background`, `pixelRatio`, `viewport`, `debugWebGL`) are compared by
 *   value, each on its own; a changed one is applied, then the chart redraws once;
 * - **callbacks** are kept in refs: changing them never touches the chart, and the latest one is
 *   always the one called.
 *
 * Nothing in the props remounts the chart or recreates its WebGL context. A parent re-render with
 * props unchanged by value does no chart work, so inline arrays, objects and functions are safe.
 * High-frequency work, such as streaming data, goes through the {@link ChartGLHandle}.
 *
 * @typeParam TPlugins - The plugin list, inferred from `plugins`, which types the handle's
 *   `plugin(name)`.
 */
export interface ChartGLProps<TPlugins extends readonly ChartGLPlugin[] = readonly ChartGLPlugin[]> {
  /**
   * The plugins: chart types, interactions and decorations. Array order is draw order. Nothing is
   * installed implicitly.
   *
   * Compared with the previous array by plugin name and type: an added plugin is installed, a
   * removed one disposed, one whose options changed gets `update(options)`, or is reinstalled
   * alone if it has no `update`. A plugin whose options are equal is left alone; see
   * {@link PluginDefinitionBase.options} for what counts as equal. So
   * `plugins={[lineChart(), chartZoom()]}` written inline does no work on re-render.
   *
   * @defaultValue `[]`.
   */
  readonly plugins?: TPlugins;
  /**
   * The series, each with a unique `id`, a style and its data: a store, columns or `{ x, y }`
   * points (see {@link SeriesData}). Series are added in array order, and later additions go after
   * the existing series, so the array's order matters only for the series it adds.
   *
   * Compared with the previous array by `id`: an added series is added, a removed one removed with
   * its data. For a series in both, a changed `name`, `color` or `visible` is a style change that
   * does no data work. Its data is replaced, and re-uploaded on its own, when the store, the points
   * array or any column array is a different object: data is compared by identity, never by
   * content, so an inline `data: { x, y }` around unchanged arrays does nothing.
   *
   * The comparison is with the previous prop, not with the chart, so points appended through the
   * handle, or a series hidden from the legend, stay as they are until this prop itself changes
   * them. Stream through the handle, not through this prop.
   *
   * @defaultValue `[]`: a chart can be filled entirely through the handle.
   */
  readonly series?: readonly SeriesDefinition[];
  /**
   * Space around the plot area, in CSS pixels: one number for every side, or some of `top`,
   * `right`, `bottom` and `left`, the others keeping their defaults. Axes and labels typically
   * use it. Compared by value.
   *
   * @defaultValue `{ top: 10, right: 10, bottom: 20, left: 45 }`.
   */
  readonly padding?: PaddingOption;
  /**
   * A CSS colour filling the whole chart, beneath everything it draws. It overrides the theme's
   * `--chartgl-background` for this chart.
   *
   * @defaultValue `undefined`: the theme's background, `--chartgl-background`, transparent when unset.
   */
  readonly background?: string;
  /**
   * Device pixels per CSS pixel for the GPU canvas. Lower it to trade sharpness for speed on
   * high-density displays.
   *
   * @defaultValue the display's `devicePixelRatio` when the chart is created.
   */
  readonly pixelRatio?: number;
  /**
   * The viewport's configuration: per axis, the scale type, the initial mode and domain, and the
   * constraints (see {@link ViewportOptions}).
   *
   * Its domains and modes are initial values: they apply when the chart is created and on
   * `handle.viewport.reset()`, never to the current view. A changed value applies its scale types
   * and constraints at once, replacing constraints set through `handle.viewport.setConstraints()`.
   * Compared by value, so an inline object with the same content is no change.
   *
   * @defaultValue `undefined`: every axis in `auto`, data-tracking bounds, no extent limit, no
   * aspect lock.
   */
  readonly viewport?: ViewportOptions;
  /**
   * Turns on WebGL diagnostics: shader compile and link checks, and a `gl.getError()` check after
   * every frame, reported through `onError` as `WEBGL_ERROR`. Each check makes the CPU wait for the
   * GPU, so leave it off otherwise.
   *
   * @defaultValue `false`.
   */
  readonly debugWebGL?: boolean;
  /**
   * The chart's accessible name, which assistive technology announces, such as
   * `"Training loss"`. Rendered as an attribute value, never as HTML. Development builds warn when
   * a chart has none.
   */
  readonly accessibleName?: string;
  /**
   * A longer description of the chart, announced after its name, such as what it shows and its
   * key values. Rendered as text, never as HTML.
   */
  readonly accessibleDescription?: string;
  /**
   * What to show inside the host element when the browser can't provide WebGL2 and a plugin needs
   * it. The chart is then disposed and does no more work, `onError` receives
   * `ChartGLError('WEBGL2_UNAVAILABLE')`, the `ref` becomes `null`, and this content shows in place
   * of the chart, styled by the page's CSS. It stays for the component's lifetime.
   *
   * @defaultValue `undefined`: the host stays empty.
   */
  readonly fallback?: ReactNode;
  /**
   * Called with the handle once the chart is created and its initial plugins and series are
   * installed, after the `ref` is set: once for each chart created, so twice under `StrictMode`'s
   * development double mount. Not called when the chart falls back (see `fallback`).
   */
  readonly onReady?: (handle: ChartGLHandle<TPlugins>) => void;
  /**
   * Receives every runtime failure as a {@link ChartGLError}: a GPU failure, data too large, a lost
   * WebGL context, or a misconfiguration that a production build skips. The chart stays in a
   * defined state. Without it, production builds stay silent and development builds log the error
   * to the console.
   */
  readonly onError?: (error: ChartGLError) => void;
  /**
   * Called when the viewport's state changes: its domains, modes or scale types. At most once per
   * animation frame. Never stored in React state by the library.
   */
  readonly onViewportChange?: (state: ViewportChangeEvent) => void;
  /**
   * Called with what is under the pointer: at most once per animation frame while it moves over the
   * plot area, and once with `pointer: null` when it leaves. See {@link HoverEvent}.
   */
  readonly onHover?: (event: HoverEvent) => void;
  /**
   * Called when the end user selects points with `chartSelect` (FEAT-024), clears the selection, or
   * when a data change moves or drops selected points. Receives a {@link SelectEvent}: per series,
   * the ascending indices of the selected points, and the gesture's region in data space, `null`
   * when no gesture made the change. Not called when the selection is set through the plugin's
   * runtime API.
   */
  readonly onSelect?: (event: SelectEvent) => void;
  /**
   * Class names for the host element. Passing one hands the host's size to your CSS: the default
   * `width: 100%; height: 100%` is then not applied, so the class must give the host a height.
   */
  readonly className?: string;
  /**
   * Inline styles for the host element, merged over the default `width: 100%; height: 100%` (when
   * there is no `className`). The chart fills the host and follows its size.
   */
  readonly style?: CSSProperties;
}

/** The host's default size: it fills its container, as the legacy wrappers did. */
const FILL_CONTAINER: CSSProperties = Object.freeze({ width: '100%', height: '100%' });

/**
 * `useLayoutEffect` in the browser. Server rendering runs no effect, and React 18 warns about
 * `useLayoutEffect` there, so the server gets `useEffect`. Read at render time, never at module
 * load, so importing this module touches no browser global (Architecture §4).
 */
function useBrowserLayoutEffect(effect: EffectCallback, deps?: DependencyList): void {
  const useEffectHook = typeof document === 'undefined' ? useEffect : useLayoutEffect;
  useEffectHook(effect, deps);
}

/** Development warnings about how the chart was mounted. */
function warnAboutMount(host: HTMLElement, props: ChartGLProps): void {
  if (process.env.NODE_ENV !== 'production') {
    if (host.clientHeight === 0) {
      console.warn(
        'chart-gl: ChartGL mounted in a host element 0 pixels high, so it draws nothing until the host gets a height. ' +
          'Put it in a container with a height (the host fills its container), or size it through className or style.',
      );
    }
    if (props.accessibleName === undefined || props.accessibleName.trim() === '') {
      console.warn(
        'chart-gl: ChartGL has no accessible name, so assistive technology can only announce it as a figure. ' +
          'Describe what it shows with accessibleName, such as accessibleName="Training loss".',
      );
    }
  }
}

function ChartGLComponent(props: ChartGLProps, ref: ForwardedRef<ChartGLHandle>): ReactElement {
  const { className, style, accessibleName, accessibleDescription, fallback } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const latestProps = useRef(props);
  const controllerRef = useRef<ChartController | null>(null);
  /** Set when WebGL2 turned out to be unavailable: the chart is gone for this instance's lifetime. */
  const fallbackErrorRef = useRef<ChartGLError | null>(null);
  const [fallbackError, setFallbackError] = useState<ChartGLError | null>(null);
  /** The host's shadow root, once the chart has attached it: content projects through a slot in it. */
  const [shadowRoot, setShadowRoot] = useState<ShadowRoot | null>(null);
  const warnedRef = useRef(false);
  const descriptionId = useId();

  // Layout effects run in this order. The latest props go first, so a callback called during the
  // effects below, such as onError, is already the newest one.
  useBrowserLayoutEffect(() => {
    latestProps.current = props;
  });

  // One chart per mounted instance (AD-003). StrictMode's development double mount disposes the
  // first chart here before the second is created.
  useBrowserLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null || fallbackErrorRef.current !== null) return undefined;
    const callbacks: ChartCallbacks = {
      error: (error) => {
        if (error.code === 'WEBGL2_UNAVAILABLE' && fallbackErrorRef.current === null) {
          fallbackErrorRef.current = error;
          setFallbackError(error);
        }
        const { onError } = latestProps.current;
        if (onError !== undefined) {
          onError(error);
        } else if (process.env.NODE_ENV !== 'production') {
          console.error(error);
        }
      },
      viewportChange: (state) => latestProps.current.onViewportChange?.(state),
      hover: (event) => latestProps.current.onHover?.(event),
      select: (event) => latestProps.current.onSelect?.(event),
    };

    let controller: ChartController;
    try {
      controller = new ChartController(host, latestProps.current, callbacks);
    } catch (error) {
      // Misconfiguration throws in development builds, so React error boundaries catch it. A
      // production build reports it and leaves the host empty.
      if (process.env.NODE_ENV !== 'production' || !(error instanceof ChartGLError)) throw error;
      callbacks.error(error);
      return undefined;
    }
    setShadowRoot(host.shadowRoot);
    if (fallbackErrorRef.current !== null) {
      // WebGL2 is unavailable: the fallback replaces the chart, which does no more work.
      controller.dispose();
      return undefined;
    }
    controllerRef.current = controller;
    if (!warnedRef.current) {
      warnedRef.current = true;
      warnAboutMount(host, latestProps.current);
    }
    return () => {
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, []);

  // Every later render: only what changed since the props last applied reaches the chart.
  useBrowserLayoutEffect(() => {
    controllerRef.current?.apply(props);
  });

  // WebGL2 turned out to be unavailable after mount, for a plugin added later.
  useBrowserLayoutEffect(() => {
    if (fallbackError === null) return;
    controllerRef.current?.dispose();
    controllerRef.current = null;
  }, [fallbackError]);

  useImperativeHandle<ChartGLHandle | null, ChartGLHandle | null>(ref, () => controllerRef.current?.handle ?? null, [
    fallbackError,
  ]);

  // After the ref is set, so `onReady`'s handle is already `ref.current`.
  useBrowserLayoutEffect(() => {
    const controller = controllerRef.current;
    if (controller !== null) latestProps.current.onReady?.(controller.handle);
  }, []);

  const showsFallback = fallbackError !== null;
  const describes = shadowRoot !== null && accessibleDescription !== undefined && accessibleDescription !== '';
  return (
    <div
      ref={hostRef}
      className={className}
      style={className === undefined ? { ...FILL_CONTAINER, ...style } : style}
      // `figure`, not `img`: an image's children are presentational, which would hide the chart's
      // own controls, such as legend toggles, from assistive technology.
      role="figure"
      aria-label={accessibleName === '' ? undefined : accessibleName}
      aria-describedby={describes ? descriptionId : undefined}
    >
      {describes ? (
        <div id={descriptionId} hidden>
          {accessibleDescription}
        </div>
      ) : null}
      {showsFallback ? fallback : null}
      {/* The chart's shadow root hides the host's own children unless a slot projects them. */}
      {shadowRoot !== null && (describes || showsFallback) ? createPortal(<slot />, shadowRoot) : null}
    </div>
  );
}

const ChartGLWithRef = forwardRef(ChartGLComponent);
ChartGLWithRef.displayName = 'ChartGL';

/**
 * The chart-gl React component: one GPU-rendered chart, configured by props and a `plugins`
 * array, and driven at high frequency through its {@link ChartGLHandle}.
 *
 * It renders one host element, which the chart fills, and creates the framework-free chart core
 * once, after mounting, in the browser. From then on prop changes become the smallest native
 * calls (see {@link ChartGLProps}): nothing in the props remounts the chart or recreates its
 * WebGL context, and a parent re-render with unchanged props does no chart work. The chart is
 * disposed on unmount. Server rendering outputs the host element only.
 *
 * Its module is a client module (`'use client'`), so Next.js server components can import it.
 *
 * @example
 * ```tsx
 * const chartRef = useRef<ChartGLHandle>(null);
 *
 * <ChartGL
 *   ref={chartRef}
 *   accessibleName="Training loss"
 *   plugins={[lineChart({ lineWidth: 1.5 }), chartZoom(), chartPan()]}
 *   series={[{ id: 'loss', name: 'Loss', data: { x: steps, y: loss } }]}
 *   onViewportChange={handleViewportChange}
 * />;
 *
 * // Streaming: no React render involved.
 * chartRef.current?.series('loss').append({ x: newSteps, y: newLoss });
 * chartRef.current?.update();
 * ```
 *
 * @function
 * @typeParam TPlugins - The plugin list, inferred from `plugins`, which types the handle.
 * @param props - See {@link ChartGLProps}. `ref` receives the {@link ChartGLHandle} once the chart
 *   is created, and `null` before mount, during server rendering, after unmount and when the chart
 *   falls back.
 */
export const ChartGL = ChartGLWithRef as unknown as <const TPlugins extends readonly ChartGLPlugin[] = readonly ChartGLPlugin[]>(
  props: ChartGLProps<TPlugins> & RefAttributes<ChartGLHandle<TPlugins> | null>,
) => ReactElement;
