// The contracts that keep tooltip, crosshair, legend and selection generic (Architecture §7, §9;
// AD-014): chart-type plugins answer `hitTest` and `legendItems`, and optionally `hitTestRegion`
// and `setSelection`, and the core aggregates the answers. Their types
// live here rather than in plugin-api.ts so chart-events.ts can type the `hover` event without
// a cycle. plugin-api.ts re-exports all of them.

/**
 * A position in the plot area, in CSS pixels from its top-left corner: `x` grows rightwards and
 * `y` downwards. The plot area is the event surface's box (see `ChartLayout.plotArea`).
 */
export interface PlotPoint {
  /** Distance from the plot area's left edge. */
  readonly x: number;
  /** Distance from the plot area's top edge. */
  readonly y: number;
}

/**
 * One item under the pointer, as a chart-type plugin's `hitTest` returns it.
 *
 * A plugin returns results only for the series it draws (see `PluginContext.drawnSeries`), and
 * never for a hidden series or a hidden item: tooltip, crosshair and the `hover` event show
 * whatever is returned.
 */
export interface HitTestResult {
  /** The series the item belongs to. */
  readonly seriesId: string;
  /**
   * The item within the series' store: a point index for columns stores, a category or slice
   * index for records stores, a row-major cell index for matrix stores. Labels and other
   * per-item metadata are looked up from it (Architecture §10, Per-point metadata).
   */
  readonly index: number;
  /**
   * The item's values in data space, keyed by what they are, such as `{ x, y }` for a point or
   * `{ row, column, value }` for a heatmap cell. Labels are not values: look them up by `index`.
   */
  readonly values: Readonly<Record<string, number>>;
  /**
   * Where the item is drawn, in plot-area pixels. The core drops results whose position falls
   * outside the plot area.
   */
  readonly position: PlotPoint;
  /** The distance in CSS pixels between the item's `position` and the pointer. */
  readonly distance: number;
  /**
   * The item's own label, for an item that is labelled on its own rather than by its series,
   * such as a pie slice or a bar category. Consumers such as the tooltip show it in place of the
   * series' name. Leave it out for points of a series, whose labels are looked up by `index`
   * (Architecture §10). Rendered as text, never as HTML (Architecture §11).
   *
   * @defaultValue `undefined`: the item is named by its series.
   */
  readonly label?: string;
  /**
   * The item's own CSS colour, for an item drawn in a colour other than its series', such as a pie
   * slice coloured from the palette. Consumers such as the tooltip draw their swatch in it.
   *
   * @defaultValue `undefined`: the item is drawn in its series' colour.
   */
  readonly color?: string;
}

/** A {@link HitTestResult} in the chart's aggregate, naming the chart-type plugin that returned it. */
export interface Hit extends HitTestResult {
  /** The name of the chart-type plugin that returned this hit. */
  readonly plugin: string;
}

/**
 * One entry a chart-type plugin's `legendItems` returns: a series, or a category within a
 * series, such as a pie slice. Item ids are unique within one plugin's items. Two plugins may
 * return the same id.
 */
export interface LegendItem {
  /** Identifies the item among this plugin's items. */
  readonly id: string;
  /** The text to show. Render it as text, never as HTML (Architecture §11). */
  readonly label: string;
  /** The item's CSS colour. */
  readonly color: string;
  /** Whether the item is currently shown. */
  readonly visible: boolean;
  /**
   * Shows the item if it's hidden, hides it if it's shown. For a series this changes the series'
   * visibility. The plugin then signals that its items changed.
   */
  toggle(): void;
}

/** A {@link LegendItem} in the chart's aggregate, naming the chart-type plugin that returned it. */
export interface ChartLegendItem extends LegendItem {
  /** The name of the chart-type plugin that returned this item. */
  readonly plugin: string;
}

/**
 * Payload of the `hover` event. The chart emits it at most once per animation frame while the
 * pointer moves over the plot area, again on frames where data, styles, the viewport, the layout
 * or the plugins change under a stationary pointer, and once when the pointer leaves.
 */
export interface HoverEvent {
  /**
   * The pointer's position in plot-area pixels, or `null` when the pointer has left the plot
   * area or was cancelled.
   */
  readonly pointer: PlotPoint | null;
  /**
   * Every chart-type plugin's hits, in plugin order and then in each plugin's own order. Hits
   * outside the plot area are dropped. Empty when nothing is under the pointer, when no
   * chart-type plugin is installed, and when `pointer` is `null`.
   */
  readonly hits: readonly Hit[];
}

/** A position in data space: in the units of the chart's x and y axes. */
export interface DataPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * An axis-aligned rectangle in data space, its bounds included: a box selection (FEAT-024). Every
 * bound is finite, with `xMin <= xMax` and `yMin <= yMax`.
 */
export interface BoxRegion {
  readonly shape: 'box';
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

/**
 * A closed polygon in data space: a lasso selection (FEAT-024). A point is inside when a ray from it
 * crosses the outline an odd number of times (the even-odd rule), so the loops of a lasso that
 * crosses itself alternate between inside and outside. Points exactly on the outline may fall
 * either way.
 */
export interface LassoRegion {
  readonly shape: 'lasso';
  /**
   * The polygon's vertices in drawing order, every coordinate finite. The last vertex connects back
   * to the first. A polygon with fewer than three vertices contains nothing.
   */
  readonly points: readonly DataPoint[];
}

/** A region of the plot in data space that points are selected in: a box or a lasso. */
export type SelectionRegion = BoxRegion | LassoRegion;

/** The shape of a {@link SelectionRegion}: `'box'` or `'lasso'`. */
export type SelectionShape = SelectionRegion['shape'];

/**
 * Selected points, per series: each series id maps to the indices of its selected points in its
 * store, as a `Uint32Array` (Architecture §10: no object per point). Look per-point metadata up by
 * index. Treat the arrays as read-only: the chart keeps using them.
 *
 * A series without an entry has no selected points, as does one whose array is empty.
 */
export type PointSelection = ReadonlyMap<string, Uint32Array>;

/** Payload of the `select` event (FEAT-024): the selection after it changed. */
export interface SelectEvent {
  /**
   * The selected points, per series. In the arrays `chartSelect` emits, indices are ascending and
   * unique. Empty arrays, or an empty map, when the selection was cleared or the region held no
   * visible point.
   */
  readonly selection: PointSelection;
  /**
   * The region the end user drew, in data space, clipped to the plot area, when a gesture made
   * this selection. `null` when the selection was cleared, or changed because data changed.
   */
  readonly region: SelectionRegion | null;
}

/** How a chart type shows a selection, from `ChartTypePluginInstance.setSelection`. */
export interface SelectionStyle {
  /**
   * What the opacity of points that aren't selected is multiplied by, from 0 to 1: lower dims more,
   * and 0 hides them. Selected points keep their normal appearance.
   */
  readonly dimOpacity: number;
}

/** Which chart-type plugins answer region queries, from `PluginContext.regionQuerySupport`. */
export interface RegionQuerySupport {
  /** The names of every installed chart-type plugin, in plugin order. */
  readonly chartTypes: readonly string[];
  /** The names of those that implement `hitTestRegion`, in plugin order. */
  readonly supporting: readonly string[];
}

/** A modifier key a {@link GestureCondition} can require. */
export type ModifierKey = 'shift' | 'alt' | 'ctrl' | 'meta';

/** A kind of pointer, as `PointerEvent.pointerType` reports it. */
export type PointerKind = 'mouse' | 'pen' | 'touch';

/**
 * Which pointer-downs a plugin wants to claim as the start of a gesture: its activation
 * condition. A pointer-down matches when it satisfies all three fields.
 *
 * Plugins sharing the event surface must use conditions that don't overlap, so each gesture
 * goes to the plugin the user meant. Where two do overlap, the plugin drawn on top, the later
 * one in the plugin array, is offered the gesture first.
 */
export interface GestureCondition {
  /**
   * The `PointerEvent.button` values that start the gesture: 0 is the primary button (and every
   * touch or pen contact), 1 the middle button, 2 the secondary button.
   *
   * @defaultValue `[0]`.
   */
  readonly buttons?: readonly number[] | 'any';
  /**
   * The modifier keys that must be held: exactly these, no others. `[]` means none may be held,
   * and `'any'` ignores modifiers.
   *
   * @defaultValue `[]`: a plain drag, with no modifier held.
   */
  readonly modifiers?: readonly ModifierKey[] | 'any';
  /**
   * The pointer types that start the gesture.
   *
   * @defaultValue `'any'`.
   */
  readonly pointerTypes?: readonly PointerKind[] | 'any';
}

/**
 * What a plugin does with the gestures it claims. Once a gesture is claimed, its move, up and
 * cancel events are delivered to these handlers and to no other plugin's, until the gesture ends.
 * The core captures the pointer to the event surface for the gesture's duration, so the gesture
 * keeps its events when the pointer leaves the plot area.
 */
export interface GestureHandlers {
  /** The gesture started with `event`, a pointer-down, and is now this plugin's. */
  start(event: PointerEvent): void;
  /** The gesture's pointer moved. */
  move?(event: PointerEvent): void;
  /** The gesture's pointer was released: the gesture ended normally. */
  end?(event: PointerEvent): void;
  /**
   * The gesture was cancelled: a `pointercancel`, or the pointer capture was lost. Undo anything
   * the gesture did provisionally.
   */
  cancel?(event: PointerEvent): void;
}

/**
 * The browser's own touch gestures a plugin handles itself on the event surface, so the browser
 * must leave them to it: what `PluginContext.setTouchHandling` takes. Each field set to
 * `true` stops the browser performing that gesture when a touch starts on the plot area; fields
 * left out or `false` leave it to the browser.
 *
 * The chart combines every plugin's handling into the event surface's CSS `touch-action`: a
 * gesture any plugin handles is taken from the browser. Touches the browser keeps, such as a
 * vertical drag that scrolls the page, reach plugins until the browser takes them over, which it
 * announces with a `pointercancel`.
 */
export interface TouchHandling {
  /** Horizontal one-finger panning, which otherwise scrolls the page sideways. */
  readonly panX?: boolean;
  /** Vertical one-finger panning, which otherwise scrolls the page. */
  readonly panY?: boolean;
  /** Two-finger pinch zooming, which otherwise zooms the page. */
  readonly pinchZoom?: boolean;
}
