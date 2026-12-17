import type { ChartGLError } from '../data/chart-gl-error.js';
import type { ColumnsPendingChanges, StorePendingChanges } from '../data/pending-changes.js';
import type { ReadonlyColumnsStore } from '../data/columns-store.js';
import type { ReadonlyMatrixStore } from '../data/matrix-store.js';
import type { ReadonlyRecordsStore } from '../data/records-store.js';
import type { ChartLayout } from './chart-options.js';
import type { HoverEvent, SelectEvent } from './plugin-contracts.js';
import type { SeriesState } from './series-registry.js';
import type { ViewportChangeEvent } from './viewport-types.js';

/**
 * A chart's lifecycle state:
 * - `active`: from creation, and again once a lost WebGL context is restored;
 * - `context-lost`: the browser dropped the chart's WebGL context. GPU drawing is paused, while
 *   data operations, `update()` and plugins that don't draw on the GPU keep working. The chart
 *   returns to `active` when the browser restores the context, which it may never do;
 * - `disposed`: for good, after `dispose()`, whichever state it was in.
 */
export type ChartState = 'active' | 'context-lost' | 'disposed';

/** Payload of the `frame` event, emitted after each frame the chart draws. */
export interface FrameEvent {
  /**
   * When the frame started, in milliseconds on the `performance.now()` clock: the timestamp
   * `requestAnimationFrame` passed to it. Differences between frames give the frame interval.
   */
  readonly timestamp: number;
  /**
   * Milliseconds of main-thread work the frame took: syncing stores, recomputing the viewport
   * and running every plugin's frame hook. Time the GPU spends executing the frame's draw calls
   * afterwards isn't included.
   */
  readonly duration: number;
}

/** What happened to a series' data, in a `datachange` event. */
export type DataChangeKind = 'added' | 'removed' | 'replaced' | 'appended' | 'prepended' | 'trimmed';

/**
 * Payload of the `datachange` event. Changes to a series' name, colour or visibility are style
 * changes, not data changes, and never emit this event.
 */
export interface DataChangeEvent {
  /** The series whose data changed. */
  readonly seriesId: string;
  /** What changed. `trimmed` covers both ends. */
  readonly kind: DataChangeKind;
}

/**
 * The chart's typed events, which `on` and `off` subscribe to (Architecture §9, Events). Each
 * maps an event name to its payload.
 */
export interface ChartEventMap {
  /** After every frame the chart draws, with its timing (Architecture §15). */
  frame: FrameEvent;
  /** When a series is added, removed or replaced, or its data appended to, prepended to or trimmed. */
  datachange: DataChangeEvent;
  /**
   * A runtime failure, such as a GPU error or a misconfiguration skipped in production. The chart
   * stays in a defined state. Messages name the series or plugin involved, never data values.
   */
  error: ChartGLError;
  /**
   * The viewport committed a new state: its domains, modes, scale types or coordinate system
   * changed. Emitted at most once per frame, during the frame, with the state the frame's plugins
   * draw (FEAT-006). See {@link ViewportChangeEvent}.
   */
  viewportchange: ViewportChangeEvent;
  /**
   * What is under the pointer: emitted at most once per animation frame while the pointer moves
   * over the plot area, on frames where what's drawn changes under a stationary pointer, and once
   * when the pointer leaves. See {@link HoverEvent}.
   */
  hover: HoverEvent;
  /**
   * The selection of points changed (FEAT-024): the end user drew a box or a lasso, cleared the
   * selection with Escape or a click, the host app cleared it, or data changes dropped or moved
   * selected points. Setting a selection programmatically doesn't emit it. See {@link SelectEvent}.
   */
  select: SelectEvent;
  /**
   * The browser dropped the chart's WebGL context. The chart's state is now `context-lost`: GPU
   * drawing is paused until the context is restored, while data operations keep working. An
   * `error` event with code `CONTEXT_LOST` follows.
   */
  contextlost: undefined;
  /**
   * The browser restored the chart's WebGL context. Every GPU plugin has rebuilt its resources from
   * the data stores, the chart's state is `active` again, and a redraw is scheduled. Data changed
   * during the loss shows from that frame.
   */
  contextrestored: undefined;
}

/** The name of one of the chart's events. */
export type ChartEventType = keyof ChartEventMap;

/** A listener for one of the chart's events. */
export type ChartEventListener<K extends ChartEventType> = (payload: ChartEventMap[K]) => void;

/** A series property whose change is a style change: it never touches the series' data. */
export type SeriesStyleField = 'name' | 'color' | 'visible';

/** A change to a series, as the core announces it to plugins. */
export type SeriesSignal =
  | {
      /** The series' data changed, as in the `datachange` event. */
      readonly type: 'data';
      readonly seriesId: string;
      readonly kind: DataChangeKind;
    }
  | {
      /**
       * Only the series' style changed. Its store, revision and any data resource cached from it
       * are unchanged, so consumers skip data work.
       */
      readonly type: 'style';
      readonly seriesId: string;
      /** The properties whose values changed. */
      readonly fields: readonly SeriesStyleField[];
    };

/**
 * What the viewport announces to plugins when it commits a new state: the same payload as the
 * `viewportchange` event (FEAT-006).
 */
export type ViewportSignal = ViewportChangeEvent;

/**
 * The core's internal signals, which the plugin host (FEAT-005), the viewport (FEAT-006) and the
 * GPU layer (FEAT-007) subscribe to. They aren't part of the public event map.
 */
export interface CoreSignalMap {
  /**
   * The layout changed: the host's size, the padding or the pixel ratio. A frame is scheduled
   * with it.
   */
  resize: ChartLayout;
  /**
   * A series changed. Emitted synchronously, before the public `datachange` event. On `removed`,
   * every consumer releases what it cached from that series, GPU resources included.
   */
  data: SeriesSignal;
  /**
   * The viewport committed a new state, during a frame's `viewport` step (FEAT-006 emits it
   * through `ChartCore.notifyViewportChange`).
   */
  viewport: ViewportSignal;
  /**
   * The chart is being disposed. Its render loop has stopped. Listeners run in the order they
   * were added, so the plugin host, added at creation, disposes plugins before the GPU layer,
   * added on first GPU use, releases the context. Series, layers and listeners are released
   * after this signal.
   */
  dispose: undefined;
}

/**
 * A series whose store has changes to sync in this frame. New and replaced series report a full
 * re-sync (`changes.replaced` is `true`) whatever their store says.
 */
export type SeriesSync =
  | {
      readonly series: SeriesState;
      /** The series' store when the frame started. */
      readonly store: ReadonlyColumnsStore;
      /** What to sync: the whole store if `replaced`, otherwise the head and tail deltas. */
      readonly changes: ColumnsPendingChanges;
    }
  | {
      readonly series: SeriesState;
      /** The series' store when the frame started. */
      readonly store: ReadonlyMatrixStore | ReadonlyRecordsStore;
      /** Whether to sync the whole store. These stores only change wholesale. */
      readonly changes: StorePendingChanges;
    };

/** What every step of one frame sees. */
export interface FrameContext {
  /** The animation frame's timestamp. See {@link FrameEvent.timestamp}. */
  readonly timestamp: number;
  /**
   * The series with changes to sync in this frame, in series order. Series without changes are
   * absent, so they get no sync work.
   */
  readonly syncs: readonly SeriesSync[];
}

/**
 * The steps of a frame, in the order they run (Architecture §12, Frame pipeline):
 * 1. `sync`: the GPU layer, if the chart has one, sizes the canvas, clears it to the background
 *    and confines drawing to the plot area (FEAT-007);
 * 2. `viewport`: the viewport recomputes its domains (FEAT-006);
 * 3. `plugins`: every plugin's frame hook, in plugin order, then the hover pipeline's hit test
 *    if the pointer is over the plot area and something it depends on changed (FEAT-005), then,
 *    with `debugWebGL` on, the GPU layer's `gl.getError()` check (FEAT-007).
 *
 * The stores' pending changes are then acknowledged, so the next frame sees only new changes,
 * and the `frame` event is emitted.
 */
export interface FrameStepMap {
  /** Step 1. */
  sync: FrameContext;
  /** Step 2. */
  viewport: FrameContext;
  /** Step 3. */
  plugins: FrameContext;
}

/** One step of a frame. See {@link FrameStepMap}. */
export type FrameStep = keyof FrameStepMap;
