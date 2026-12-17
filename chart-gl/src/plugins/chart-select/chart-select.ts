// Point selection (FEAT-024, AD-014): the end user drags a box or draws a lasso over the plot, and
// the points inside come back to the host app as per-series index sets through the `select` event.
// The plugin owns the gesture, the outline, the event and the runtime API; which points lie in the
// region, and how to dim the rest, is each chart type's, through the optional region-query
// contract (`hitTestRegion`, `setSelection`) the core dispatches. It claims its drags through the
// core's gesture arbiter (FEAT-005 FR 27–30) and never writes the viewport (AD-005). New code:
// time-chart has no point selection.
import type {
  FeaturePlugin,
  GestureHandlers,
  PluginContext,
  PluginInstance,
  PointSelection,
  ReadonlySeriesStore,
  SelectionRegion,
  SelectionShape,
} from '../../core/plugin-api.js';
import { ChartGLError } from '../../data/chart-gl-error.js';
import { observeColumnsChanges, type ColumnsChangeObserver } from '../../data/columns-store.js';
import { clipPolygonToRect } from '../../data/polygon.js';
import {
  resolveChartSelectOptions,
  sameGesture,
  type ChartSelectOptions,
  type ResolvedChartSelectOptions,
} from './chart-select-options.js';
import { ascendingUnique, hasIndexBeyond, itemCount, normalizedCopy, shiftIndices } from './selection-indices.js';
import { SelectionOutline } from './selection-outline.js';

// `process` is not typed in library code (tsconfig `types: []`). Consumer bundlers replace
// `process.env.NODE_ENV`, so production builds drop the development checks (Architecture §9, §11).
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/**
 * The runtime API of {@link chartSelect}, which the chart handle's `plugin(name)` returns. None of
 * its methods redraws by itself more than once per frame, and none re-uploads series data.
 */
export interface ChartSelectApi {
  /**
   * The current selection: per series, the ascending indices of its selected points. The same map,
   * holding the same arrays, as the last `select` event when that event came from the end user.
   * Empty when nothing is selected. Treat it and its arrays as read-only.
   */
  getSelection(): PointSelection;
  /**
   * Selects points programmatically, such as from a list in the host app or another chart:
   * `selection` maps series ids to the indices of their points. The chart highlights them from the
   * next frame and dims the rest. This doesn't emit `select`: the host app already knows what it
   * set. A series left out has no selected point.
   *
   * The arrays are copied, sorted and stripped of repeats, so the caller keeps its own. Indices are
   * points of the series' store as it is now; later appends keep them, and trims and prepends move
   * or drop them as they do for a drawn selection.
   *
   * @throws ChartGLError `INVALID_DATA`, with the selection unchanged, if `selection` isn't a `Map`
   *   of series ids to `Uint32Array`s, if a series id doesn't name a series of the chart, or, in
   *   development builds, if an index is at or beyond its series' length. Production builds skip
   *   that per-index check and drop such indices instead, so they never reach the GPU. Messages
   *   name the series, never indices.
   */
  setSelection(selection: PointSelection): void;
  /**
   * Clears the selection: every point is drawn normally again, and `select` is emitted with an
   * empty array for each series that had an entry.
   */
  clear(): void;
  /** The shape a gesture draws now: `'box'` or `'lasso'`. */
  getShape(): SelectionShape;
  /**
   * Sets the shape the next gesture draws, until this is called again or the `shape` option
   * changes. A gesture under way keeps its shape.
   *
   * @throws ChartGLError `INVALID_DATA` if `shape` isn't `'box'` or `'lasso'`.
   */
  setShape(shape: SelectionShape): void;
}

/** A drag that moves less than this, in CSS pixels, is a click: it clears instead (FR 9). */
const CLICK_DISTANCE = 5;
/** Lasso vertices closer than this to the previous one, in CSS pixels, aren't recorded. */
const MIN_LASSO_SPACING = 2;
/** The most vertices a lasso keeps: beyond, every other one is dropped and the spacing doubled. */
const MAX_LASSO_VERTICES = 4096;

/** A property's inline value and priority, to put back when the gesture ends. */
interface SavedStyle {
  readonly value: string;
  readonly priority: string;
}

function saveStyle(element: HTMLElement, property: string): SavedStyle {
  return { value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property) };
}

function restoreStyle(element: HTMLElement, property: string, saved: SavedStyle): void {
  if (saved.value === '') element.style.removeProperty(property);
  else element.style.setProperty(property, saved.value, saved.priority);
}

/** The gesture's styles: a crosshair cursor and no text selection while it's under way (§7). */
const GESTURE_STYLES = [
  ['cursor', 'crosshair'],
  ['user-select', 'none'],
  ['-webkit-user-select', 'none'],
] as const;

/** A selection gesture under way. */
interface Gesture {
  readonly pointerId: number;
  readonly shape: SelectionShape;
  readonly outline: SelectionOutline;
  /** Where it started, in plot-area pixels. */
  readonly startX: number;
  readonly startY: number;
  /** The box's other corner, in plot-area pixels. */
  endX: number;
  endY: number;
  /** The lasso's vertices, `x0, y0, …` in plot-area pixels, and how many. */
  xy: Float64Array;
  count: number;
  spacing: number;
  /** The farthest any recorded point has been from the start, for the click test. */
  reach: number;
  readonly saved: readonly SavedStyle[];
}

/** One selected series' store and the deltas that move its indices (FR 13). */
interface Tracked {
  readonly store: ReadonlySeriesStore;
  readonly observer: ColumnsChangeObserver | undefined;
  /** The store's length when the indices were last brought up to date. */
  length: number;
}

const EMPTY_SELECTION: PointSelection = new Map<string, Uint32Array>();
const NONE_SELECTED = new Uint32Array(0);

function describeSeries(id: string): string {
  return `series ${JSON.stringify(id)}`;
}

function installChartSelect(
  ctx: PluginContext,
  initialOptions: ChartSelectOptions,
): PluginInstance<ChartSelectApi, ChartSelectOptions> {
  const subject = `plugin ${JSON.stringify(ctx.name)}`;
  let options: ResolvedChartSelectOptions = resolveChartSelectOptions(initialOptions, subject);
  let shape: SelectionShape = options.shape;
  const surface = ctx.eventSurface;
  const document = surface.ownerDocument;

  /** The selection, or `null` when there's none. */
  let current: Map<string, Uint32Array> | null = null;
  const tracked = new Map<string, Tracked>();
  let gesture: Gesture | undefined;
  /** A data-driven change waits for the end of the current task, so several emit one event. */
  let emitQueued = false;

  const dimOpacity = (): number => options.dimOpacity ?? ctx.theme.dimOpacity;

  const releaseTracking = (): void => {
    for (const entry of tracked.values()) entry.observer?.release();
    tracked.clear();
  };

  /** Starts following the stores of the selected series, so trims and prepends move the indices. */
  const track = (): void => {
    releaseTracking();
    if (current === null) return;
    for (const [seriesId, indices] of current) {
      if (indices.length === 0) continue;
      const series = ctx.getSeries(seriesId);
      if (series === undefined) continue;
      const { store } = series;
      const observer = store.kind === 'columns' ? observeColumnsChanges(store) : undefined;
      observer?.acknowledge();
      tracked.set(seriesId, { store, observer, length: itemCount(store) });
    }
  };

  /** Whether any point is selected: a selection whose arrays are all empty shows nothing. */
  const hasSelectedPoint = (): boolean => {
    if (current !== null) for (const indices of current.values()) if (indices.length > 0) return true;
    return false;
  };

  /** Shows the selection on every chart type that can: no highlight unless a point is selected. */
  const pushHighlight = (): void => {
    ctx.setSelection(hasSelectedPoint() ? current : null, { dimOpacity: dimOpacity() });
  };

  const emit = (region: SelectionRegion | null): void => {
    ctx.emitSelect({ selection: current ?? EMPTY_SELECTION, region });
  };

  const queueEmit = (): void => {
    if (emitQueued) return;
    emitQueued = true;
    queueMicrotask(() => {
      emitQueued = false;
      if (!ctx.signal.aborted) emit(null);
    });
  };

  /** Replaces the selection, follows its stores and shows it. */
  const commit = (next: Map<string, Uint32Array> | null): void => {
    current = next;
    track();
    pushHighlight();
  };

  /** Clears the selection and emits empty arrays for the series it had. */
  const clearSelection = (): void => {
    const cleared = new Map<string, Uint32Array>();
    if (current !== null) for (const seriesId of current.keys()) cleared.set(seriesId, NONE_SELECTED);
    commit(null);
    ctx.emitSelect({ selection: cleared, region: null });
  };

  // --- Data changes (FR 13): appends keep the selection, trims and prepends move it, a replace
  // or a removal drops the series' entry. Applied synchronously, so the next frame draws the
  // moved indices, and emitted once the current task is done.
  ctx.on('data', (signal) => {
    if (signal.type !== 'data' || current === null || !current.has(signal.seriesId)) return;
    const { seriesId, kind } = signal;
    const indices = current.get(seriesId)!;
    let next: Uint32Array | undefined = indices;
    if (kind === 'removed') {
      next = undefined;
    } else if (indices.length > 0) {
      const entry = tracked.get(seriesId);
      const series = ctx.getSeries(seriesId);
      const changes = entry?.observer?.pendingChanges;
      if (kind === 'appended' && entry !== undefined && entry.observer === undefined) {
        // A store without deltas (records, matrix): an append adds points after the selected ones.
        entry.length = series === undefined ? entry.length : itemCount(series.store);
        return;
      }
      if (
        kind === 'replaced' ||
        entry === undefined ||
        series === undefined ||
        series.store !== entry.store ||
        changes === undefined ||
        changes.replaced
      ) {
        next = NONE_SELECTED;
      } else {
        next = shiftIndices(indices, changes, entry.length);
        entry.observer!.acknowledge();
        entry.length = itemCount(series.store);
      }
    }
    if (next === indices) return;
    const updated = new Map(current);
    if (next === undefined) updated.delete(seriesId);
    else updated.set(seriesId, next);
    current = updated;
    if (next === undefined || next.length === 0) {
      tracked.get(seriesId)?.observer?.release();
      tracked.delete(seriesId);
    }
    pushHighlight();
    queueEmit();
  });

  // A chart type added or reinstalled starts without the highlight: give it the current one.
  ctx.on('legenditems', () => {
    if (current !== null) pushHighlight();
  });
  ctx.on('theme', () => {
    if (current !== null && options.dimOpacity === undefined) pushHighlight();
  });

  // --- The gesture ------------------------------------------------------------------------------

  /** A pointer event's position in plot-area pixels, measured against the event surface's box. */
  const plotPosition = (event: PointerEvent): [number, number] | undefined => {
    const box = surface.getBoundingClientRect();
    const { width, height } = ctx.layout.plotArea;
    if (!(width > 0 && height > 0)) return undefined;
    // Scaled by the box, so a CSS transform on the host still maps to plot pixels; a box with no
    // size, as without layout, is taken as unscaled, as the hover pipeline does.
    const scaleX = box.width > 0 ? width / box.width : 1;
    const scaleY = box.height > 0 ? height / box.height : 1;
    return [(event.clientX - box.left) * scaleX, (event.clientY - box.top) * scaleY];
  };

  const endGesture = (): void => {
    if (gesture === undefined) return;
    gesture.outline.remove();
    GESTURE_STYLES.forEach(([property], index) => restoreStyle(surface, property, gesture!.saved[index]));
    gesture = undefined;
  };

  const addLassoVertex = (active: Gesture, x: number, y: number): void => {
    if (active.count > 0) {
      const dx = x - active.xy[(active.count - 1) * 2];
      const dy = y - active.xy[(active.count - 1) * 2 + 1];
      if (dx * dx + dy * dy < active.spacing * active.spacing) return;
    }
    if (active.count === MAX_LASSO_VERTICES) {
      // Bounded memory: keep every other vertex, and record half as often from now on.
      for (let vertex = 0; vertex < active.count / 2; vertex++) {
        active.xy[vertex * 2] = active.xy[vertex * 4];
        active.xy[vertex * 2 + 1] = active.xy[vertex * 4 + 1];
      }
      active.count /= 2;
      active.spacing *= 2;
    }
    active.xy[active.count * 2] = x;
    active.xy[active.count * 2 + 1] = y;
    active.count++;
  };

  /**
   * The gesture's region in data space, clipped to the plot area, or `undefined` when the view
   * can't map it.
   */
  const regionOf = (active: Gesture): SelectionRegion | undefined => {
    const state = ctx.viewport.state;
    if (state.coordinateSystem !== 'cartesian') return undefined;
    const { width, height } = ctx.layout.plotArea;
    const [left, right] = state.x.domain;
    const [bottom, top] = state.y.domain;
    if (!(width > 0 && height > 0 && right > left && top > bottom)) return undefined;
    const toX = (px: number) => left + (px / width) * (right - left);
    const toY = (py: number) => top - (py / height) * (top - bottom);
    if (active.shape === 'box') {
      const x0 = Math.min(Math.max(Math.min(active.startX, active.endX), 0), width);
      const x1 = Math.min(Math.max(Math.max(active.startX, active.endX), 0), width);
      const y0 = Math.min(Math.max(Math.min(active.startY, active.endY), 0), height);
      const y1 = Math.min(Math.max(Math.max(active.startY, active.endY), 0), height);
      return { shape: 'box', xMin: toX(x0), xMax: toX(x1), yMin: toY(y1), yMax: toY(y0) };
    }
    const clipped = clipPolygonToRect(active.xy.subarray(0, active.count * 2), {
      xMin: 0,
      xMax: width,
      yMin: 0,
      yMax: height,
    });
    const points: { x: number; y: number }[] = [];
    for (let vertex = 0; vertex < clipped.length / 2; vertex++) {
      points.push({ x: toX(clipped[vertex * 2]), y: toY(clipped[vertex * 2 + 1]) });
    }
    return { shape: 'lasso', points };
  };

  /** Selects the points inside the finished gesture's region and emits `select` (FR 4, 5). */
  const select = (active: Gesture): void => {
    const region = regionOf(active);
    if (region === undefined) return;
    const answer = ctx.hitTestRegion(region);
    const next = new Map<string, Uint32Array>();
    for (const [seriesId, indices] of answer) next.set(seriesId, ascendingUnique(indices));
    commit(next);
    emit(region);
  };

  const handlers: GestureHandlers = {
    start(event) {
      endGesture();
      // FR 11: with no chart type answering region queries, the gesture does nothing. The
      // development warning is given once per set of chart types, from the frame listener.
      if (ctx.regionQuerySupport().supporting.length === 0) return;
      const position = plotPosition(event);
      if (position === undefined) return;
      const saved = GESTURE_STYLES.map(([property]) => saveStyle(surface, property));
      for (const [property, value] of GESTURE_STYLES) surface.style.setProperty(property, value);
      const [x, y] = position;
      gesture = {
        pointerId: event.pointerId,
        shape,
        outline: new SelectionOutline(ctx, shape),
        startX: x,
        startY: y,
        endX: x,
        endY: y,
        xy: new Float64Array(shape === 'lasso' ? MAX_LASSO_VERTICES * 2 : 0),
        count: 0,
        spacing: MIN_LASSO_SPACING,
        reach: 0,
        saved,
      };
      if (shape === 'lasso') addLassoVertex(gesture, x, y);
    },
    move(event) {
      const active = gesture;
      if (active === undefined || event.pointerId !== active.pointerId) return;
      const position = plotPosition(event);
      if (position === undefined) return;
      const [x, y] = position;
      active.reach = Math.max(active.reach, Math.hypot(x - active.startX, y - active.startY));
      if (active.shape === 'box') {
        active.endX = x;
        active.endY = y;
        active.outline.box(active.startX, active.startY, x, y);
      } else {
        addLassoVertex(active, x, y);
        active.outline.lasso(active.xy, active.count);
      }
    },
    end(event) {
      const active = gesture;
      if (active === undefined || event.pointerId !== active.pointerId) return;
      const position = plotPosition(event);
      if (position !== undefined) {
        const [x, y] = position;
        active.reach = Math.max(active.reach, Math.hypot(x - active.startX, y - active.startY));
        if (active.shape === 'box') {
          active.endX = x;
          active.endY = y;
        } else {
          addLassoVertex(active, x, y);
        }
      }
      endGesture();
      // FR 9: a gesture that barely moved is a click, which clears.
      if (active.reach <= CLICK_DISTANCE) {
        if (hasSelectedPoint()) clearSelection();
        return;
      }
      if (active.shape === 'lasso' && active.count < 3) return;
      select(active);
    },
    cancel: endGesture,
  };

  let registration: AbortController | undefined;
  const register = (): void => {
    registration?.abort();
    endGesture();
    registration = new AbortController();
    const { buttons, modifiers, pointerTypes } = options.gesture;
    ctx.onGesture({ buttons, modifiers, pointerTypes }, handlers, { signal: registration.signal });
    // A gesture a finger can start, which the default's Alt can't, needs one-finger drags taken
    // from the browser, or they'd scroll the page instead.
    const fromTouch =
      (pointerTypes === 'any' || pointerTypes.includes('touch')) &&
      (modifiers === 'any' || modifiers.length === 0) &&
      (buttons === 'any' || buttons.includes(0));
    ctx.setTouchHandling(fromTouch ? { panX: true, panY: true } : undefined);
  };
  register();

  // --- Plain clicks, Escape and second pointers (FR 7, §15) --------------------------------------
  // Raw listeners, alongside the gesture arbiter: a click another plugin claimed, such as
  // chartPan's drag that didn't move, still clears. They never claim or stop anything.
  const listening = { signal: ctx.signal };
  /** Primary-button presses that may become a click, by pointer, in client pixels. */
  const presses = new Map<number, { readonly x: number; readonly y: number; spoiled: boolean }>();
  let pointerInside = false;

  surface.addEventListener(
    'pointerdown',
    (event) => {
      // A second pointer cancels a selection under way (§15) and spoils pending clicks.
      if (gesture !== undefined && event.pointerId !== gesture.pointerId) endGesture();
      for (const press of presses.values()) press.spoiled = true;
      if (event.button !== 0 || (gesture !== undefined && gesture.pointerId === event.pointerId)) return;
      presses.set(event.pointerId, { x: event.clientX, y: event.clientY, spoiled: presses.size > 0 });
    },
    listening,
  );
  surface.addEventListener(
    'pointerup',
    (event) => {
      const press = presses.get(event.pointerId);
      presses.delete(event.pointerId);
      if (press === undefined || press.spoiled) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_DISTANCE) return;
      if (hasSelectedPoint()) clearSelection();
    },
    listening,
  );
  surface.addEventListener(
    'pointermove',
    (event) => {
      // A drag that wandered off and came back, such as a pan, isn't a click.
      const press = presses.get(event.pointerId);
      if (press !== undefined && Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_DISTANCE) {
        press.spoiled = true;
      }
    },
    listening,
  );
  surface.addEventListener('pointercancel', (event) => presses.delete(event.pointerId), listening);
  surface.addEventListener('pointerenter', () => (pointerInside = true), listening);
  surface.addEventListener('pointerleave', () => (pointerInside = false), listening);

  /** Whether keyboard focus is on the chart's host element or inside it. */
  const chartHasFocus = (): boolean => {
    const root = surface.getRootNode();
    const host = root instanceof ShadowRoot ? root.host : surface;
    const active = document.activeElement;
    return active !== null && (active === host || host.contains(active));
  };
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !(pointerInside || chartHasFocus())) return;
      if (gesture !== undefined) {
        endGesture();
        return;
      }
      if (hasSelectedPoint()) clearSelection();
    },
    listening,
  );

  // FR 11: development builds warn once per set of chart types when none answers region queries.
  let warnedFor: string | undefined;
  ctx.on('frame', () => {
    if (process.env.NODE_ENV !== 'production') {
      const support = ctx.regionQuerySupport();
      const key = support.chartTypes.join('\u0000');
      if (support.supporting.length > 0 || key === warnedFor) return;
      warnedFor = key;
      const names = support.chartTypes.map((name) => JSON.stringify(name)).join(', ');
      console.warn(
        `chart-gl: ${subject}: ${
          names === '' ? 'the chart has no chart-type plugin' : `none of the chart's chart-type plugins (${names})`
        } supports region selection, so selection gestures select nothing. Point charts such as tsnePlot implement hitTestRegion.`,
      );
    }
  });

  // --- Runtime API ------------------------------------------------------------------------------

  const api: ChartSelectApi = {
    getSelection: () => current ?? EMPTY_SELECTION,

    setSelection(selection) {
      if (!(selection instanceof Map)) {
        throw new ChartGLError(
          'INVALID_DATA',
          `${subject}: setSelection(): the selection must be a Map of series ids to Uint32Arrays; the selection is unchanged.`,
        );
      }
      const next = new Map<string, Uint32Array>();
      for (const [seriesId, indices] of selection as Map<unknown, unknown>) {
        if (typeof seriesId !== 'string' || !(indices instanceof Uint32Array)) {
          throw new ChartGLError(
            'INVALID_DATA',
            `${subject}: setSelection(): the selection must be a Map of series ids to Uint32Arrays; the selection is unchanged.`,
          );
        }
        const series = ctx.getSeries(seriesId);
        if (series === undefined) {
          throw new ChartGLError(
            'INVALID_DATA',
            `${subject}: setSelection(): ${describeSeries(seriesId)}: no series has this id; the selection is unchanged.`,
          );
        }
        const length = itemCount(series.store);
        if (process.env.NODE_ENV !== 'production') {
          if (hasIndexBeyond(indices, length)) {
            throw new ChartGLError(
              'INVALID_DATA',
              `${subject}: setSelection(): ${describeSeries(seriesId)}: an index is at or beyond the series' length; the selection is unchanged.`,
            );
          }
        }
        // Copied, sorted and cut to the series' length: production builds drop what's beyond it.
        next.set(seriesId, normalizedCopy(indices, length));
      }
      commit(next);
    },

    clear: clearSelection,

    getShape: () => shape,

    setShape(next) {
      if (next !== 'box' && next !== 'lasso') {
        throw new ChartGLError('INVALID_DATA', `${subject}: setShape(): the shape must be "box" or "lasso".`);
      }
      shape = next;
    },
  };

  return {
    api,

    update(next) {
      const resolved = resolveChartSelectOptions(next, subject);
      const previous = options;
      options = resolved;
      if (resolved.shape !== previous.shape) shape = resolved.shape;
      if (!sameGesture(resolved.gesture, previous.gesture)) register();
      if (current !== null && resolved.dimOpacity !== previous.dimOpacity) pushHighlight();
    },

    dispose() {
      // FR 14: the outline and the gesture's styles go; listeners, the gesture registration and the
      // touch handling go with the context's signal.
      endGesture();
      releaseTracking();
      // The core clears the highlight of a removed plugin: the chart types draw every point normally.
      current = null;
    },
  };
}

/**
 * Point selection for point charts (FEAT-024): the end user drags a box or draws a lasso over the
 * plot, and the points inside come back to the host app as index sets, while the chart keeps them
 * bright and dims everything else.
 *
 * - **Gesture.** By default Alt + primary-button drag (Option on macOS), so it never collides with
 *   `chartPan`'s plain drag or a range selector's Shift + drag; see
 *   {@link ChartSelectOptions.gesture}. While it's under way, the cursor is a crosshair and the
 *   outline follows the pointer on the SVG overlay. The selection is computed once, on release.
 * - **Shapes.** `'box'`, an axis-aligned rectangle, or `'lasso'`, a free-form loop closed from its
 *   last point to its first. Choose with {@link ChartSelectOptions.shape} or the runtime API's
 *   `setShape`. A lasso's inside follows the even-odd rule, so the loops of a lasso that crosses
 *   itself alternate. Both are clipped to the plot area.
 * - **Result.** The `select` event, and `ChartGL`'s `onSelect`, receive `{ selection, region }`:
 *   per series, a `Uint32Array` of the ascending indices of the visible points inside the region,
 *   and the region in data space. Hidden series and hidden categories are left out. Look your own
 *   per-point data up by index; the library holds no object per point.
 * - **Highlight.** While a selection holds points, the other points are dimmed by
 *   {@link ChartSelectOptions.dimOpacity}. A region with no visible point emits empty arrays and
 *   dims nothing. The highlight is a mask texture of 1 byte per point, uploaded when the selection
 *   changes; series data is never uploaded again for it, and it's rebuilt after a WebGL context
 *   restore. Because the selection holds indices, it persists through zoom and pan.
 * - **Clearing.** Escape, while the pointer is over the plot or the chart has focus, a click on the
 *   plot that moves less than 5 px, or the runtime API's `clear()`, clears the selection and emits
 *   `select` with empty arrays. A gesture that moves less than 5 px is such a click. Escape during a
 *   gesture cancels the gesture only, as does a second pointer touching down.
 * - **Data changes.** Appending points keeps the selection. Trimming or prepending moves the
 *   indices so they still name the same points, dropping trimmed ones. Replacing a series' data
 *   clears its part of the selection, and removing the series removes its entry. Each change that
 *   alters the selection emits `select` with `region: null`, once per task.
 * - **Programmatic selection.** The runtime API, `handle.plugin('chartSelect')`, reads, sets and
 *   clears the selection and switches the shape: see {@link ChartSelectApi}. Setting a selection
 *   doesn't emit `select`.
 *
 * **Which charts.** Every chart-type plugin that implements the optional region-query contract,
 * `hitTestRegion` and `setSelection`, such as `tsnePlot`, takes part; the others are ignored. When
 * none of the chart's chart types implements it, development builds warn once, naming them, and the
 * gesture selects nothing.
 *
 * Selection is a pointer gesture: there's no keyboard equivalent in this version. Offer one in the
 * host app through the runtime API. Cartesian charts only: installing it on a polar chart is
 * rejected with `UNSUPPORTED_COORDINATES`, which development builds throw and production builds
 * report while skipping the plugin. On removal, its outline, highlight and listeners go, and the
 * points are drawn normally again.
 *
 * @param options - See {@link ChartSelectOptions}. Invalid options throw
 *   `ChartGLError('INVALID_DATA')` when the plugin is installed or updated: development builds
 *   rethrow it, production builds report it.
 * @returns The plugin definition, named `'chartSelect'` unless {@link ChartSelectOptions.name} says
 *   otherwise. Its options can change on every render: `update` applies them without reinstalling.
 *
 * @example
 * ```tsx
 * <ChartGL
 *   plugins={[tsnePlot(), chartZoom(), chartPan(), chartSelect({ shape: 'lasso' })]}
 *   series={[{ id: 'embedding', data: { x, y, category } }]}
 *   onSelect={({ selection }) => setCount(selection.get('embedding')?.length ?? 0)}
 * />
 * ```
 */
export function chartSelect<const TName extends string = 'chartSelect'>(
  options: ChartSelectOptions<TName> = {},
): FeaturePlugin<TName, ChartSelectApi, ChartSelectOptions<TName>> {
  return {
    name: options.name ?? ('chartSelect' as TName),
    type: 'chartSelect',
    kind: 'interaction',
    supportedCoordinates: ['cartesian'],
    options,
    install: (ctx, installOptions) => installChartSelect(ctx, installOptions),
  };
}
