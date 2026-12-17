/**
 * Coalesces any number of redraw requests into one frame per animation frame: time-chart's
 * `RenderModel.requestRedraw()`, kept as it was (Architecture §12, Frame pipeline).
 *
 * {@link RenderLoop.request} only marks the chart dirty and asks for an animation frame if none
 * is pending. The frame then runs once, however many requests came before it. A request made
 * while a frame runs schedules the next one.
 *
 * While the chart can't render (see the constructor's `canRun`), no animation frame is requested.
 * The next request made once it can, such as the one a resize makes, schedules the frame.
 *
 * {@link RenderLoop.requestPass} asks for a lighter tick: an animation frame that runs only the
 * pass callback, such as the hover pipeline's hit test, without redrawing. When a frame is due in
 * the same animation frame, the frame runs instead and is expected to include the pass.
 */
export class RenderLoop {
  readonly #runFrame: (timestamp: number) => void;
  readonly #runPass: (timestamp: number) => void;
  readonly #canRun: () => boolean;
  #dirty = false;
  #passPending = false;
  #frameId: number | undefined;
  #stopped = false;

  /**
   * @param runFrame - Produces one frame. Receives the animation frame's timestamp.
   * @param canRun - Whether the chart can render now. It's checked when a frame would be
   *   scheduled and again when it would run.
   * @param runPass - Runs a pass requested by {@link RenderLoop.requestPass} in an animation frame
   *   with no frame due. Receives the animation frame's timestamp.
   */
  constructor(
    runFrame: (timestamp: number) => void,
    canRun: () => boolean,
    runPass: (timestamp: number) => void = () => {},
  ) {
    this.#runFrame = runFrame;
    this.#runPass = runPass;
    this.#canRun = canRun;
  }

  /** Marks the chart dirty and schedules a frame. Does nothing once stopped. */
  request(): void {
    if (this.#stopped) return;
    this.#dirty = true;
    this.#schedule();
  }

  /**
   * Schedules a pass without marking the chart dirty. Any number of requests before the next
   * animation frame cost one pass, and none if a frame runs then. Does nothing once stopped.
   */
  requestPass(): void {
    if (this.#stopped) return;
    this.#passPending = true;
    this.#schedule();
  }

  /**
   * Cancels the pending animation frame and ignores every later request. A frame scheduled before
   * this never runs. Idempotent.
   */
  stop(): void {
    this.#stopped = true;
    this.#dirty = false;
    this.#passPending = false;
    if (this.#frameId !== undefined) cancelAnimationFrame(this.#frameId);
    this.#frameId = undefined;
  }

  #schedule(): void {
    if (this.#stopped || this.#frameId !== undefined || !this.#canRun()) return;
    this.#frameId = requestAnimationFrame(this.#onAnimationFrame);
  }

  readonly #onAnimationFrame = (timestamp: number): void => {
    this.#frameId = undefined;
    // Checked again in case cancelAnimationFrame came too late, or the host lost its size.
    if (this.#stopped || !this.#canRun()) return;
    // Cleared first, so a request made during the frame or pass schedules the next one.
    if (this.#dirty) {
      this.#dirty = false;
      this.#passPending = false;
      this.#runFrame(timestamp);
    } else if (this.#passPending) {
      this.#passPending = false;
      this.#runPass(timestamp);
    }
  };
}
