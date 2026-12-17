'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { ChartGL, chartTooltip } from 'chart-gl';

import { BUDGET_MS, FrameRecording, FrameWindow } from './benchmark-frame-stats';
import { SCENARIOS } from './benchmark-scenarios';

import type { BenchmarkData } from './benchmark-scenarios';
import type { FrameSummary } from './benchmark-frame-stats';
import type { ChartGLError, ChartGLHandle, Domain, FeaturePlugin, FrameEvent } from 'chart-gl';
import type { ChangeEvent } from 'react';

/** Frames the live readout summarises: two seconds at 60 fps. */
const WINDOW_FRAMES = 120;
/** How often the readout repaints, in milliseconds. It reads the window; frames only record. */
const PAINT_MS = 250;
/** Points appended per frame in streaming mode. */
const STREAM_RATES = [10, 100, 1_000, 10_000] as const;
/** The width of the view streaming follows, in x units (one per point). */
const STREAM_VIEW = 100_000;
/** How long the automated sweep runs. */
const SWEEP_MS = 12_000;

const BUTTON_CLASS =
  'rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50';
const OPTION_CLASS =
  'rounded-md border border-gray-300 px-3 py-1.5 font-medium hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:border-blue-600 aria-pressed:bg-blue-600 aria-pressed:text-white dark:border-gray-700 dark:hover:bg-gray-800';

/** Where the current chart is: generating its data, drawing its first frame, ready, or failed. */
type Load =
  | { readonly status: 'generating'; readonly progress: number }
  | { readonly status: 'drawing'; readonly run: number; readonly data: BenchmarkData }
  | {
      readonly status: 'ready';
      readonly run: number;
      readonly data: BenchmarkData;
      readonly handle: ChartGLHandle;
      /** The first frame's main-thread time, which includes uploading every point. */
      readonly firstFrameMs: number;
    }
  | {
      readonly status: 'failed';
      readonly code: string;
      readonly message: string;
      /** The chart stays mounted after a chart error, to show its fallback; not after a page error. */
      readonly run?: number;
      readonly data?: BenchmarkData;
    };

interface ContextControlApi {
  lose(): void;
  restore(): void;
}

/**
 * A test tool, not part of any scenario: makes the browser drop the chart's WebGL context through
 * the standard WEBGL_lose_context extension, as a driver reset would.
 */
function contextControl(): FeaturePlugin<'contextControl', ContextControlApi> {
  return {
    name: 'contextControl',
    type: 'contextControl',
    kind: 'interaction',
    supportedCoordinates: ['cartesian', 'polar'],
    install(ctx) {
      const extension = ctx.requestGpu().gl.getExtension('WEBGL_lose_context');
      return { api: { lose: () => extension?.loseContext(), restore: () => extension?.restoreContext() } };
    },
  };
}

const formatMs = (ms: number) => `${ms.toFixed(1)} ms`;

export function Benchmark() {
  // A new object on every choice, so choosing the same preset again after a failure retries it.
  const [selection, setSelection] = useState({ scenarioId: SCENARIOS[0].id, presetId: SCENARIOS[0].presets[0].id });
  const [hasTooltip, setHasTooltip] = useState(false);
  const [load, setLoad] = useState<Load>({ status: 'generating', progress: 0 });
  const runRef = useRef(0);
  const rendersRef = useRef(0);
  const renderCountRef = useRef<HTMLOutputElement>(null);

  const scenario = SCENARIOS.find((candidate) => candidate.id === selection.scenarioId) ?? SCENARIOS[0];
  const preset = scenario.presets.find((candidate) => candidate.id === selection.presetId) ?? scenario.presets[0];

  // The render counter: runs after every render of this component, which hosts the chart.
  useEffect(() => {
    rendersRef.current += 1;
    if (renderCountRef.current !== null) renderCountRef.current.textContent = String(rendersRef.current);
  });

  // Generates the data in the browser, in chunks, so the loading state can paint between them.
  // The previous chart is already unmounted, so its GPU memory and data are released first.
  useEffect(() => {
    const abort = new AbortController();
    const handleProgress = (progress: number) => {
      if (!abort.signal.aborted) setLoad({ status: 'generating', progress });
    };
    scenario.generate(preset.size, handleProgress, abort.signal).then(
      (data) => {
        runRef.current += 1;
        setLoad({ status: 'drawing', run: runRef.current, data });
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        // Typed arrays this large can fail to allocate: the browser throws a RangeError.
        const isMemory = error instanceof RangeError;
        setLoad({
          status: 'failed',
          code: isMemory ? 'Out of memory' : 'Generation failed',
          message: isMemory
            ? `The browser couldn't allocate memory for ${preset.label}. Choose a smaller preset.`
            : String(error),
        });
      },
    );
    return () => abort.abort();
  }, [scenario, preset, selection]);

  const plugins = useMemo(
    () => [...scenario.plugins(), ...(hasTooltip ? [chartTooltip()] : []), contextControl()],
    [scenario, hasTooltip],
  );

  // The chart has drawn once its first frame is done: that frame uploaded every point.
  const handleReady = (handle: ChartGLHandle) => {
    const firstFrame = new AbortController();
    const handleFirstFrame = (frame: FrameEvent) => {
      firstFrame.abort();
      setLoad((current) =>
        current.status === 'drawing' ? { ...current, status: 'ready', handle, firstFrameMs: frame.duration } : current,
      );
    };
    handle.on('frame', handleFirstFrame, { signal: firstFrame.signal });
  };

  // A lost context is shown by the readout, and the chart recovers by itself. Everything else,
  // such as WEBGL2_UNAVAILABLE or DATA_TOO_LARGE, ends this chart's measurement.
  const handleError = (error: ChartGLError) => {
    if (error.code === 'CONTEXT_LOST') return;
    setLoad((current) => ({
      status: 'failed',
      code: error.code,
      message: error.message,
      run: 'run' in current ? current.run : undefined,
      data: 'data' in current ? current.data : undefined,
    }));
  };

  const handleScenarioChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = SCENARIOS.find((candidate) => candidate.id === event.target.value);
    if (next === undefined || next.id === scenario.id) return;
    setSelection({ scenarioId: next.id, presetId: next.presets[0].id });
    setLoad({ status: 'generating', progress: 0 });
  };

  const handlePresetClick = (id: string) => {
    if (id === preset.id && load.status !== 'failed') return;
    setSelection({ scenarioId: scenario.id, presetId: id });
    setLoad({ status: 'generating', progress: 0 });
  };

  const handleTooltipChange = (event: ChangeEvent<HTMLInputElement>) => {
    setHasTooltip(event.target.checked);
  };

  const handleLoseContextClick = () => {
    if (load.status !== 'ready') return;
    (load.handle.plugin('contextControl') as ContextControlApi | undefined)?.lose();
  };

  const handleRestoreContextClick = () => {
    if (load.status !== 'ready') return;
    (load.handle.plugin('contextControl') as ContextControlApi | undefined)?.restore();
  };

  const isBusy = load.status === 'generating' || load.status === 'drawing';
  const handle = load.status === 'ready' ? load.handle : null;

  return (
    <div className="flex w-full flex-col gap-4 text-sm">
      <fieldset disabled={isBusy} aria-label="Scenario and data size" className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <label className="flex items-center gap-2">
          Scenario
          <select
            value={scenario.id}
            onChange={handleScenarioChange}
            className="rounded-md border border-gray-300 bg-transparent px-2 py-1.5 dark:border-gray-700"
          >
            {SCENARIOS.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
          </select>
        </label>
        <div role="group" aria-label="Data size" className="flex gap-2">
          {scenario.presets.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              aria-pressed={candidate.id === preset.id}
              onClick={() => handlePresetClick(candidate.id)}
              className={OPTION_CLASS}
            >
              {candidate.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={hasTooltip} onChange={handleTooltipChange} />
          Include the tooltip
        </label>
      </fieldset>
      <p className="text-gray-600 dark:text-gray-400">
        Target: {scenario.target}. Owned by {scenario.owner}.
      </p>

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="relative h-80">
          {'run' in load && load.data !== undefined ? (
            <ChartGL
              key={load.run}
              className="h-80 w-full"
              accessibleName={`${scenario.name}: ${preset.label}`}
              plugins={plugins}
              series={load.data.series}
              onReady={handleReady}
              onError={handleError}
              fallback={<p className="p-4">This page needs WebGL2, which this browser doesn&apos;t provide.</p>}
            />
          ) : null}
          <LoadStatus load={load} label={preset.label} />
        </div>
        <FrameReadout handle={handle} firstFrameMs={load.status === 'ready' ? load.firstFrameMs : undefined} />
      </div>

      {/* A new chart gets a new panel, so streaming or a sweep never carries over to it. */}
      <MeasurePanel key={'run' in load ? load.run : -1} handle={handle} data={load.status === 'ready' ? load.data : undefined} />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <p>
          Renders of the chart&apos;s host component:{' '}
          <output ref={renderCountRef} className="font-mono">
            1
          </output>
        </p>
        <button type="button" onClick={handleLoseContextClick} disabled={handle === null} className={OPTION_CLASS}>
          Simulate a context loss
        </button>
        <button type="button" onClick={handleRestoreContextClick} disabled={handle === null} className={OPTION_CLASS}>
          Restore the context
        </button>
      </div>
    </div>
  );
}

interface LoadStatusProps {
  load: Load;
  label: string;
}

/** The loading and error states, over the chart's area. */
function LoadStatus({ load, label }: LoadStatusProps) {
  if (load.status === 'ready') return null;
  return (
    <div
      role="status"
      className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-md bg-white/85 p-4 text-center dark:bg-gray-950/85"
    >
      {load.status === 'generating' ? (
        <>
          <p>Generating {label} in the browser…</p>
          <progress value={load.progress} max={1} className="w-48" />
        </>
      ) : null}
      {load.status === 'drawing' ? <p>Uploading {label} to the GPU and drawing the first frame…</p> : null}
      {load.status === 'failed' ? (
        <>
          <p>
            <code className="font-semibold">{load.code}</code>
          </p>
          <p className="max-w-md">{load.message}</p>
          {load.code === 'WEBGL2_UNAVAILABLE' ? null : <p>Choose a smaller preset to continue.</p>}
        </>
      ) : null}
    </div>
  );
}

interface FrameReadoutProps {
  handle: ChartGLHandle | null;
  firstFrameMs: number | undefined;
}

/**
 * The live readout. Frames are recorded into a ring buffer as they arrive; a timer repaints the
 * numbers four times a second, straight into the DOM. Neither renders a React component.
 */
function FrameReadout({ handle, firstFrameMs }: FrameReadoutProps) {
  const rootRef = useRef<HTMLDListElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return undefined;
    const field = (name: string) => root.querySelector<HTMLElement>(`[data-field="${name}"]`);
    const write = (name: string, text: string) => {
      const element = field(name);
      if (element !== null) element.textContent = text;
    };
    const clear = (state: string) => {
      write('state', state);
      for (const name of ['last', 'average', 'worst', 'fps', 'interval']) write(name, '–');
    };
    if (handle === null) {
      clear('Waiting for the chart…');
      return undefined;
    }
    const frames = new FrameWindow(WINDOW_FRAMES);
    const stop = new AbortController();
    let interruption: string | undefined;

    handle.on('frame', (frame) => frames.add(frame.timestamp, frame.duration), { signal: stop.signal });
    handle.on(
      'contextlost',
      () => {
        interruption = 'Context lost: GPU drawing paused. This run is interrupted.';
        frames.reset();
      },
      { signal: stop.signal },
    );
    handle.on(
      'contextrestored',
      () => {
        interruption = undefined;
        frames.reset();
      },
      { signal: stop.signal },
    );
    // Browsers throttle animation frames in hidden tabs, so what was measured before doesn't count.
    const handleVisibilityChange = () => {
      if (document.hidden) frames.reset();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange, { signal: stop.signal });

    const paint = () => {
      const summary = frames.summary();
      const isIdle = frames.isIdle(performance.now());
      const state = field('state');
      if (interruption !== undefined) {
        write('state', interruption);
        if (state !== null) state.dataset.state = 'over';
      } else if (summary === undefined) {
        write('state', 'Idle: the chart draws only when something changes. Pan, zoom, stream or run the sweep.');
        if (state !== null) state.dataset.state = 'idle';
      } else {
        const verdict =
          summary.lateFrames === 0
            ? `Within budget: all ${summary.frames} frames`
            : `Over budget: ${summary.lateFrames} of ${summary.frames} frames late`;
        write('state', isIdle ? `Idle. Last run (${(frames.runMs / 1000).toFixed(1)} s): ${verdict}` : verdict);
        if (state !== null) state.dataset.state = isIdle ? 'idle' : summary.lateFrames === 0 ? 'ok' : 'over';
      }
      write('last', isIdle || summary === undefined ? '–' : formatMs(frames.lastDuration));
      write('average', summary === undefined ? '–' : formatMs(summary.averageMs));
      write('worst', summary === undefined ? '–' : formatMs(summary.worstMs));
      write('fps', summary?.fps === undefined ? '–' : summary.fps.toFixed(0));
      write('interval', summary === undefined || summary.frames < 2 ? '–' : formatMs(summary.worstIntervalMs));
    };
    paint();
    const timer = window.setInterval(paint, PAINT_MS);

    return () => {
      stop.abort();
      window.clearInterval(timer);
      clear('Waiting for the chart…');
    };
  }, [handle]);

  return (
    <dl
      ref={rootRef}
      className="grid h-fit grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-md border border-gray-200 p-3 dark:border-gray-800"
    >
      <dd
        data-field="state"
        data-state="idle"
        className="col-span-2 mb-2 font-medium data-[state=idle]:text-gray-600 data-[state=ok]:text-green-700 data-[state=over]:text-red-700 dark:data-[state=idle]:text-gray-400 dark:data-[state=ok]:text-green-400 dark:data-[state=over]:text-red-400"
      />
      <dt>Last frame</dt>
      <dd data-field="last" className="text-right font-mono">
        –
      </dd>
      <dt>Average, last {WINDOW_FRAMES}</dt>
      <dd data-field="average" className="text-right font-mono">
        –
      </dd>
      <dt>Worst, last {WINDOW_FRAMES}</dt>
      <dd data-field="worst" className="text-right font-mono">
        –
      </dd>
      <dt>Frame rate (fps)</dt>
      <dd data-field="fps" className="text-right font-mono">
        –
      </dd>
      <dt>Longest interval</dt>
      <dd data-field="interval" className="text-right font-mono">
        –
      </dd>
      <dt>First frame (upload)</dt>
      <dd className="text-right font-mono">{firstFrameMs === undefined ? '–' : formatMs(firstFrameMs)}</dd>
      <dt className="col-span-2 mt-2 text-xs text-gray-600 dark:text-gray-400">
        Frame times are the chart&apos;s main-thread work per frame. Budget: {formatMs(BUDGET_MS)}.
      </dt>
    </dl>
  );
}

/**
 * The sweep's path through the data, as a function of progress `t` from 0 to 1. It is the same on
 * every run: zoom to 60% of the data and pan across it, zoom in a thousandfold, pan at that zoom,
 * then zoom back out. The view stays inside the data, which the viewport's bounds require.
 */
function sweepDomain([start, end]: Domain, t: number): Domain {
  const width = end - start;
  const wide = 0.6 * width;
  const narrow = width / 1000;
  const progress = (from: number, to: number) => (t - from) / (to - from);
  // Widths change geometrically, so zooming looks steady.
  const zoom = (from: number, to: number, u: number) => from * (to / from) ** u;
  const wave = (u: number) => Math.sin(2 * Math.PI * u);
  let viewWidth: number;
  let offset = 0;
  if (t < 0.1) {
    viewWidth = zoom(width, wide, progress(0, 0.1));
  } else if (t < 0.35) {
    viewWidth = wide;
    offset = 0.2 * width * wave(progress(0.1, 0.35));
  } else if (t < 0.55) {
    viewWidth = zoom(wide, narrow, progress(0.35, 0.55));
  } else if (t < 0.8) {
    viewWidth = narrow;
    offset = 0.3 * width * wave(progress(0.55, 0.8));
  } else {
    viewWidth = zoom(narrow, width, progress(0.8, 1));
  }
  const centre = (start + end) / 2 + offset;
  return [centre - viewWidth / 2, centre + viewWidth / 2];
}

type Activity = 'idle' | 'streaming' | 'sweeping';

type SweepResult = { readonly summary: FrameSummary | undefined } | { readonly interrupted: string };

interface MeasurePanelProps {
  handle: ChartGLHandle | null;
  data: BenchmarkData | undefined;
}

/**
 * Streaming and the automated sweep. Their state lives here, not in the chart's host component,
 * so starting or stopping them never renders the host.
 */
function MeasurePanel({ handle, data }: MeasurePanelProps) {
  const [activity, setActivity] = useState<Activity>('idle');
  const [rate, setRate] = useState<number>(STREAM_RATES[1]);
  const [result, setResult] = useState<SweepResult | undefined>(undefined);
  const rateRef = useRef(rate);

  // Streaming: every animation frame appends `rate` points through the handle, and the view
  // follows the newest point.
  useEffect(() => {
    const stream = data?.stream;
    if (activity !== 'streaming' || handle === null || stream === undefined) return undefined;
    const { state } = handle.viewport;
    if (state.coordinateSystem === 'cartesian') {
      const [start] = state.x.domain;
      handle.viewport.request({ x: [start, start + STREAM_VIEW], modes: { x: 'follow' } });
    }
    let frame = 0;
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      stream(handle, rateRef.current);
      handle.update();
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [activity, handle, data]);

  // The sweep: a fixed path of programmatic pans and zooms through the viewport API.
  useEffect(() => {
    if (activity !== 'sweeping' || handle === null) return undefined;
    const stop = new AbortController();
    const recording = new FrameRecording();
    let frame = 0;
    const finish = (next: SweepResult) => {
      stop.abort();
      window.cancelAnimationFrame(frame);
      handle.viewport.reset();
      setResult(next);
      setActivity('idle');
    };
    const begin = (full: Domain) => {
      const startedAt = performance.now();
      handle.on('frame', (event) => recording.add(event.timestamp, event.duration), { signal: stop.signal });
      const tick = (now: number) => {
        const t = (now - startedAt) / SWEEP_MS;
        if (t >= 1) {
          finish({ summary: recording.summary() });
          return;
        }
        handle.viewport.request({ x: sweepDomain(full, Math.max(0, t)) });
        frame = window.requestAnimationFrame(tick);
      };
      frame = window.requestAnimationFrame(tick);
    };
    // Start from the full view: reset, then read the domain the next frame commits.
    const resetDone = new AbortController();
    stop.signal.addEventListener('abort', () => resetDone.abort());
    handle.on(
      'frame',
      () => {
        resetDone.abort();
        const { state } = handle.viewport;
        if (state.coordinateSystem === 'cartesian') begin(state.x.domain);
        else finish({ interrupted: 'The sweep needs a Cartesian chart.' });
      },
      { signal: resetDone.signal },
    );
    handle.viewport.reset();
    handle.update();

    handle.on('contextlost', () => finish({ interrupted: 'The WebGL context was lost during the sweep.' }), {
      signal: stop.signal,
    });
    const handleVisibilityChange = () => {
      if (document.hidden) finish({ interrupted: 'The tab was hidden during the sweep, and browsers throttle hidden tabs.' });
    };
    document.addEventListener('visibilitychange', handleVisibilityChange, { signal: stop.signal });

    return () => {
      stop.abort();
      window.cancelAnimationFrame(frame);
    };
  }, [activity, handle]);

  const handleStreamClick = () => {
    setActivity((current) => (current === 'streaming' ? 'idle' : 'streaming'));
  };

  const handleRateChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = Number(event.target.value);
    rateRef.current = next;
    setRate(next);
  };

  const handleSweepClick = () => {
    if (activity === 'sweeping') {
      setResult({ interrupted: 'Stopped before the end.' });
      setActivity('idle');
      handle?.viewport.reset();
      return;
    }
    setResult(undefined);
    setActivity('sweeping');
  };

  const isDisabled = handle === null;

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section aria-label="Streaming" className="flex flex-col gap-2 rounded-md border border-gray-200 p-3 dark:border-gray-800">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleStreamClick}
            disabled={isDisabled || data?.stream === undefined || activity === 'sweeping'}
            className={BUTTON_CLASS}
          >
            {activity === 'streaming' ? 'Stop streaming' : 'Start streaming'}
          </button>
          <label className="flex items-center gap-2">
            Points per frame
            <select
              value={rate}
              onChange={handleRateChange}
              disabled={isDisabled}
              className="rounded-md border border-gray-300 bg-transparent px-2 py-1.5 dark:border-gray-700"
            >
              {STREAM_RATES.map((option) => (
                <option key={option} value={option}>
                  {option.toLocaleString('en')}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-gray-600 dark:text-gray-400">
          Appends through the handle every frame and trims as many from the start, so the series keeps its size. The
          view follows the newest {STREAM_VIEW.toLocaleString('en')} points.
        </p>
      </section>
      <section aria-label="Automated sweep" className="flex flex-col gap-2 rounded-md border border-gray-200 p-3 dark:border-gray-800">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleSweepClick}
            disabled={isDisabled || activity === 'streaming'}
            className={BUTTON_CLASS}
          >
            {activity === 'sweeping' ? 'Stop the sweep' : `Run the sweep (${SWEEP_MS / 1000} s)`}
          </button>
        </div>
        <SweepReport activity={activity} result={result} />
      </section>
    </div>
  );
}

interface SweepReportProps {
  activity: Activity;
  result: SweepResult | undefined;
}

function SweepReport({ activity, result }: SweepReportProps) {
  if (activity === 'sweeping') return <p aria-live="polite">Sweeping… keep this tab visible and the pointer still.</p>;
  if (result === undefined) {
    return (
      <p className="text-gray-600 dark:text-gray-400">
        Zooms to 60% of the data and pans across it, zooms in a thousandfold, pans at that zoom, then zooms back out:
        the same path every run.
      </p>
    );
  }
  if ('interrupted' in result) {
    return (
      <p aria-live="polite" className="text-red-700 dark:text-red-400">
        Interrupted, not a result: {result.interrupted}
      </p>
    );
  }
  const { summary } = result;
  if (summary === undefined) return <p aria-live="polite">The sweep drew no frames.</p>;
  const isWithin = summary.lateFrames === 0;
  return (
    <div aria-live="polite">
      <p className={isWithin ? 'font-medium text-green-700 dark:text-green-400' : 'font-medium text-red-700 dark:text-red-400'}>
        {isWithin
          ? `Within budget: all ${summary.frames} frames`
          : `Over budget: ${summary.lateFrames} of ${summary.frames} frames late`}
      </p>
      <p className="font-mono">
        average {formatMs(summary.averageMs)} · worst {formatMs(summary.worstMs)} · {summary.fps?.toFixed(0) ?? '–'} fps ·
        longest interval {formatMs(summary.worstIntervalMs)}
      </p>
    </div>
  );
}
