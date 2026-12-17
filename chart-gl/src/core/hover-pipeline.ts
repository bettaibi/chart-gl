import type { PlotArea } from './chart-options.js';
import type { Hit, HoverEvent, PlotPoint } from './plugin-contracts.js';

/** What the hover pipeline needs from the chart. */
export interface HoverPipelineHost {
  /** The element whose pointer events drive hover: the event surface, covering the plot area. */
  readonly surface: HTMLElement;
  /** The plot area in effect. */
  plotArea(): PlotArea;
  /** Every chart-type plugin's hits at `point`, those outside the plot area dropped. */
  hitTest(point: PlotPoint): readonly Hit[];
  /** Emits the `hover` event. */
  emit(event: HoverEvent): void;
  /** Schedules {@link HoverPipeline.run} for the next animation frame, without a redraw. */
  requestPass(): void;
}

const LEFT: HoverEvent = Object.freeze({ pointer: null, hits: Object.freeze([]) as readonly Hit[] });

/** Whether `point` is inside `area`'s box, edges included, as legacy `nearestPoint` checked. */
export function isInPlotArea(point: PlotPoint, area: PlotArea): boolean {
  return point.x >= 0 && point.x <= area.width && point.y >= 0 && point.y <= area.height;
}

/**
 * Turns pointer movement over the event surface into `hover` events (FEAT-005 FR-21–26), the
 * rewrite of time-chart's `NearestPointModel`:
 * - pointer moves of any pointer type are coalesced into at most one hit test per animation
 *   frame;
 * - while the pointer stays over the plot area, the hit test runs again on frames where what is
 *   drawn changed ({@link HoverPipeline.markStale}), so a tooltip stays right when the chart
 *   zooms or streams under a stationary pointer;
 * - when the pointer leaves, is cancelled, or is dragged out of the plot area, one `hover` event
 *   with no pointer and no hits is emitted.
 *
 * Only the primary pointer hovers. Nothing here touches React.
 */
export class HoverPipeline {
  readonly #host: HoverPipelineHost;
  /** The primary pointer's last position over the surface, in client coordinates. */
  #client: { readonly x: number; readonly y: number } | null = null;
  #moved = false;
  #stale = false;
  /** Whether the last `hover` event had a pointer, so a leave event is owed. */
  #hovering = false;

  /** Listens to the host's surface until `signal` aborts. */
  constructor(host: HoverPipelineHost, signal: AbortSignal) {
    this.#host = host;
    const options = { signal };
    const onPointer = (event: PointerEvent) => this.#onPointer(event);
    const onLeave = (event: PointerEvent) => this.#onLeave(event);
    host.surface.addEventListener('pointerdown', onPointer, options);
    host.surface.addEventListener('pointermove', onPointer, options);
    host.surface.addEventListener('pointerleave', onLeave, options);
    host.surface.addEventListener('pointercancel', onLeave, options);
  }

  /**
   * Something the hits depend on changed: data, a style, the viewport, the layout or the plugins.
   * The next frame's {@link HoverPipeline.run} tests again if the pointer is over the plot area.
   * The change has scheduled that frame itself.
   */
  markStale(): void {
    this.#stale = true;
  }

  /**
   * Runs the hit test if the pointer is over the plot area and moved or something changed since
   * the last run, and emits `hover`. Called once per animation frame at most: after the plugins'
   * frame hooks in a frame, or alone in a pass.
   */
  run(): void {
    const client = this.#client;
    if (client === null || (!this.#moved && !this.#stale)) {
      this.#stale = false;
      return;
    }
    this.#moved = false;
    this.#stale = false;

    // Client coordinates are converted here rather than on each event: one layout read per frame,
    // and it stays right when the page scrolls under a stationary pointer.
    const rect = this.#host.surface.getBoundingClientRect();
    const pointer: PlotPoint = { x: client.x - rect.left, y: client.y - rect.top };
    if (!isInPlotArea(pointer, this.#host.plotArea())) {
      // A captured drag carried the pointer out of the plot area.
      this.#leave();
      return;
    }
    this.#hovering = true;
    this.#host.emit({ pointer, hits: this.#host.hitTest(pointer) });
  }

  #onPointer(event: PointerEvent): void {
    if (!event.isPrimary) return;
    this.#client = { x: event.clientX, y: event.clientY };
    this.#moved = true;
    this.#host.requestPass();
  }

  #onLeave(event: PointerEvent): void {
    if (!event.isPrimary) return;
    this.#client = null;
    this.#moved = false;
    this.#leave();
  }

  /** Emits the leave event, once per stretch of hovering. */
  #leave(): void {
    if (!this.#hovering) return;
    this.#hovering = false;
    this.#host.emit(LEFT);
  }
}
