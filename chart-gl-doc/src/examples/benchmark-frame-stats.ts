// Frame statistics for the benchmark page: plain arithmetic over the chart's `frame` events, no
// React. Recording a frame is O(1) and allocates nothing, so measuring adds no per-frame work.

/** The 60 fps frame budget, in milliseconds (Architecture §4). */
export const BUDGET_MS = 1000 / 60;
/**
 * A frame interval up to 10% over the budget still counts as on time: rAF timestamps jitter by a
 * millisecond or so. A dropped frame on a 60 Hz display is a 33 ms interval, well past this.
 */
export const LATE_AFTER_MS = BUDGET_MS * 1.1;
/** A gap this long between frames ends a run: the chart went idle, so the interval isn't a frame. */
export const IDLE_AFTER_MS = 250;

/** What one run of frames measured. */
export interface FrameSummary {
  /** Frames in the run. */
  readonly frames: number;
  /** Average main-thread time per frame, from `FrameEvent.duration`. */
  readonly averageMs: number;
  /** The longest main-thread time of any frame. */
  readonly worstMs: number;
  /** Frames per second, from the frame timestamps. `undefined` with fewer than two frames. */
  readonly fps: number | undefined;
  /** The longest interval between two consecutive frames. */
  readonly worstIntervalMs: number;
  /** Intervals longer than {@link LATE_AFTER_MS}, or main-thread times longer than the budget. */
  readonly lateFrames: number;
}

/**
 * The last `capacity` frames of the current run, in a ring buffer. A gap longer than
 * {@link IDLE_AFTER_MS} starts a new run, so an interval across an idle pause is never counted.
 */
export class FrameWindow {
  readonly #durations: Float64Array;
  readonly #intervals: Float64Array;
  #count = 0;
  #next = 0;
  #lastTimestamp: number | undefined;
  #lastDuration = 0;
  #runStart = 0;

  constructor(capacity: number) {
    this.#durations = new Float64Array(capacity);
    this.#intervals = new Float64Array(capacity);
  }

  /** Records one frame. */
  add(timestamp: number, duration: number): void {
    const interval = this.#lastTimestamp === undefined ? Number.NaN : timestamp - this.#lastTimestamp;
    if (!(interval <= IDLE_AFTER_MS)) this.reset();
    if (this.#count === 0) this.#runStart = timestamp;
    this.#durations[this.#next] = duration;
    // The first frame of a run has no interval: NaN marks it, and summaries skip it.
    this.#intervals[this.#next] = this.#count === 0 ? Number.NaN : interval;
    this.#next = (this.#next + 1) % this.#durations.length;
    this.#count = Math.min(this.#count + 1, this.#durations.length);
    this.#lastTimestamp = timestamp;
    this.#lastDuration = duration;
  }

  /** Forgets every frame: after a context loss, a hidden tab or a new chart. */
  reset(): void {
    this.#count = 0;
    this.#next = 0;
    this.#lastTimestamp = undefined;
  }

  /** Whether the last frame is older than {@link IDLE_AFTER_MS}, or there is none. */
  isIdle(now: number): boolean {
    return this.#lastTimestamp === undefined || now - this.#lastTimestamp > IDLE_AFTER_MS;
  }

  /** The last frame's main-thread time. Meaningful only while not idle. */
  get lastDuration(): number {
    return this.#lastDuration;
  }

  /** How long the current run lasted, from its first frame to its last, in milliseconds. */
  get runMs(): number {
    return this.#count === 0 || this.#lastTimestamp === undefined ? 0 : this.#lastTimestamp - this.#runStart;
  }

  /** The summary of the frames in the window, or `undefined` when it holds none. */
  summary(): FrameSummary | undefined {
    if (this.#count === 0) return undefined;
    return summarize(this.#durations.subarray(0, this.#count), this.#intervals.subarray(0, this.#count));
  }
}

/** Every frame of one sweep, kept whole for its end-of-run summary. */
export class FrameRecording {
  #durations: number[] = [];
  #intervals: number[] = [];
  #lastTimestamp: number | undefined;

  add(timestamp: number, duration: number): void {
    this.#durations.push(duration);
    this.#intervals.push(this.#lastTimestamp === undefined ? Number.NaN : timestamp - this.#lastTimestamp);
    this.#lastTimestamp = timestamp;
  }

  summary(): FrameSummary | undefined {
    if (this.#durations.length === 0) return undefined;
    return summarize(this.#durations, this.#intervals);
  }
}

function summarize(durations: ArrayLike<number>, intervals: ArrayLike<number>): FrameSummary {
  let total = 0;
  let worst = 0;
  let intervalTotal = 0;
  let intervalCount = 0;
  let worstInterval = 0;
  let late = 0;
  for (let index = 0; index < durations.length; index++) {
    const duration = durations[index];
    const interval = intervals[index];
    total += duration;
    worst = Math.max(worst, duration);
    const hasInterval = !Number.isNaN(interval);
    if (hasInterval) {
      intervalTotal += interval;
      intervalCount += 1;
      worstInterval = Math.max(worstInterval, interval);
    }
    if (duration > BUDGET_MS || (hasInterval && interval > LATE_AFTER_MS)) late += 1;
  }
  return {
    frames: durations.length,
    averageMs: total / durations.length,
    worstMs: worst,
    fps: intervalCount === 0 || intervalTotal === 0 ? undefined : (1000 * intervalCount) / intervalTotal,
    worstIntervalMs: worstInterval,
    lateFrames: late,
  };
}
