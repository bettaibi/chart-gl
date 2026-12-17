---
id: FEAT-016
title: Performance page
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-016 — Performance page

## 1. Summary

A page in the docs site that loads 1M or 10M generated points into a chart, measures frame times while the chart is panned, zoomed and streamed, and shows the result live. It is how the Architecture §4 throughput targets are checked before each release (§12 Measurement). It owns the line-chart check: 10M points at 60 fps. Later GPU chart types add their own scenarios to it.

## 2. User story

> As a **maintainer**, I want a repeatable way to measure chart-gl's frame times with millions of points on reference hardware, so that **I can confirm each release still meets the performance targets before publishing**.
>
> As an **application developer** evaluating chart-gl, I want to see it handle 10M points in my own browser, so that **I can trust the performance claim**.

## 3. Context

- **Governing architecture:**
  - §12 Measurement: "a performance page with 1M and 10M point generators and a frame-time readout fed by the `frame` event. This is how the §4 throughput targets are checked before each release";
  - §4 throughput targets;
  - §13 docs rules: examples generate data client-side; shown code is running code;
  - §14: manual rendering and throughput checks before each release.
- **Ownership (set across all feature specs):**
  - This feature owns the page, the harness and the line-chart throughput criterion.
  - FEAT-019 (bar, 1M bars), FEAT-023 (point charts, 10M points) and FEAT-027 (heatmap, 4096 × 4096) each add their own scenario to this page and own that criterion.
  - FEAT-036's release checklist runs the page.
- **Builds on:**
  - `ChartGL` and its handle (FEAT-009);
  - the `frame` event with frame timing (FEAT-004, exposed through the handle);
  - `lineChart` (FEAT-010);
  - `chartZoom` / `chartPan` (FEAT-012);
  - the docs live-example harness and CSP headers (FEAT-001).

## 5. Functional requirements

1. The docs site has a **Performance** page, linked from the site navigation and from the Performance guide (FEAT-015).
2. The page offers point-count presets of **1M** and **10M** points. It generates the data in the browser as random walks in typed arrays, with no data files shipped.
3. While data is being generated and uploaded, the page shows a loading state, and its controls are disabled until the chart has drawn.
4. The page offers a **scenario** selector. At launch it contains the line-chart scenario: `lineChart` with `chartZoom` and `chartPan`. Each scenario declares its generator, its plugins and the §4 target it checks. A later feature adds a scenario without changing existing ones.
5. A live readout shows, from the `frame` event, the most recent frame time and a rolling summary over a recent window (e.g. average and worst). It also shows the rendered frame rate, and whether frames are within the 16.7 ms budget.
6. The readout updates without driving the chart through React state: it reads frame timings through the handle's `on('frame', …)` (Architecture §9 events).
7. The page explains how to interact for a measurement: pan by dragging, zoom with Ctrl/⌘ + wheel or pinch.
8. *Assumption:* the page also offers an automated sweep, a fixed sequence of programmatic pans and zooms through the handle's viewport API run for a fixed duration, so measurements are repeatable across releases and machines. At the end it reports the summary for that run.
9. A **streaming** mode appends *k* points per frame through the handle in `follow` mode (with *k* selectable), while the readout runs. A render counter shows how many times the page's host React component has rendered since mount. It must stay constant while streaming (Architecture §4 React isolation).
10. An optional toggle adds `chartTooltip` to the scenario, so hover cost is included in the measurement.
11. The page documents the **release check procedure**:
    - the reference hardware class (Intel Iris Xe / Apple M1 class integrated-GPU laptop);
    - the browser (current Chrome);
    - which scenarios to run and in which mode;
    - the pass condition for each;
    - how and where to record the results.

    Whether the procedure lives on the page or in a repository document is the implementer's choice; the other must link to it.
12. If WebGL2 is unavailable, or the chosen preset cannot be allocated, the page shows the reported `ChartGLError` code (`WEBGL2_UNAVAILABLE`, `DATA_TOO_LARGE`) or the context-loss state, instead of a blank chart, and stays usable for a smaller preset.
13. The page imports the package by name only, runs under the team CSP, and shows its own source like every other example (Architecture §13).

## 6. Acceptance criteria

**Line-chart throughput (owned by this feature, Architecture §4)**
- **Given** the line-chart scenario with the **10M** preset, on an integrated-GPU laptop of the Intel Iris Xe / Apple M1 class running current Chrome **When** the user continuously pans and zooms (or runs the automated sweep) **Then** the readout shows frames within 16.7 ms (60 fps) for the duration of the interaction.
- **Given** the same scenario with the **1M** preset **When** panned and zoomed **Then** frames are within 16.7 ms.

**Streaming and isolation**
- **Given** streaming mode with the 1M preset **When** points are appended every frame for 30 seconds **Then** the line extends continuously, the viewport follows the newest points, and the host render counter does not increase after mount.
- **Given** streaming mode **When** *k* is increased **Then** the readout reflects the change. Each frame's work scales with *k*, not with the total number of points (Architecture §4 streaming).

**Readout and loading**
- **Given** the page **When** the 10M preset is selected **Then** a loading state appears with the controls disabled, and the chart and readout appear when it has drawn.
- **Given** the chart is interacted with **When** frames are rendered **Then** the readout's latest value, rolling summary and frame rate update live.
- **Given** the chart is idle (no interaction, not streaming) **When** no frames are requested **Then** the readout shows that it is idle, rather than reporting stale or zero frame times as measurements.

**Repeatability**
- **Given** the automated sweep **When** it is run twice on the same machine **Then** both runs perform the same sequence of viewport changes, and report a summary at the end.

**Tooltip toggle**
- **Given** the tooltip toggle is on **When** the user hovers while panning **Then** the tooltip is shown, and the readout includes its cost.

**Errors**
- **Given** a browser without WebGL2 **When** the page loads **Then** it shows the `WEBGL2_UNAVAILABLE` message from `onError` and the docs page remains readable.
- **Given** a machine where the 10M preset cannot be allocated **When** it is selected **Then** the page shows `DATA_TOO_LARGE` (or a handled context loss), and the 1M preset still works afterwards without reloading.

**Docs rules**
- **Given** the docs preview deployment with the team CSP **When** the page runs every preset and mode **Then** there are no CSP violations or console errors.
- **Given** the page **Then** the example source shown is the code that runs it.

## 7. User experience

- The page opens with a short explanation of what is being measured and the reference hardware class.
- Controls let the reader choose a scenario, choose 1M or 10M points, start or stop streaming (with points per frame), toggle the tooltip, and run the automated sweep.
- Generating 10M points takes a moment. A loading state makes that visible, rather than freezing silently.
- A compact readout beside the chart shows the latest frame time, a rolling summary, the frame rate, and a clear within/over-budget indication. A render counter makes React isolation visible while streaming.
- The release-check section reads as a short checklist a maintainer can follow.
- Controls are keyboard-operable (docs site Tailwind/dandy-ui).

## 8. Frontend scope

All of this feature is docs-site work in `chart-gl-doc/`, implemented by the Frontend Expert.

- A **Performance** page, linked from the navigation and from FEAT-015's Performance guide.
- **Client-side generators** for 1M and 10M random-walk points into typed arrays, plus a streaming source. Keep generation from blocking the page longer than necessary, and show the loading state while it runs.
- **A scenario registry**: generator, plugin list and target per scenario. Line chart at launch; FEAT-019, FEAT-023 and FEAT-027 add theirs.
- **The frame-time readout**, subscribed through the handle's `frame` event, with a rolling window and the frame rate. Its display must not re-render the chart's host component on every frame (e.g. a small isolated display updated outside the chart's React tree, or throttled).
- **The automated sweep** (FR 8, assumption) through the handle's viewport API.
- **Streaming mode** and the host render counter.
- **The tooltip toggle.**
- **Error display** from `onError`.
- **The release-check procedure** text.
- Imports `chart-gl` by name only. Shown source equals running source (FEAT-001 harness).
- No library code changes. If the `frame` event's timing turns out to be insufficient for this page, record it as a finding against FEAT-004.
- No automated tests. Verification is the manual run of the page itself (Architecture §14).

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 12. Security requirements

The page generates its data in the browser and makes no network requests. It runs under the team CSP without exceptions (Architecture §11, §13).

## 13. Performance requirements

- **Line chart target (owned here, Architecture §4):** up to 10M points per chart with pan/zoom at 60 fps (≤ 16.7 ms frame), on an integrated-GPU laptop (Intel Iris Xe / Apple M1 class) in current Chrome.
- **Streaming (Architecture §4):** appending *k* points costs O(*k*) CPU work and GPU upload, and never a React render. Demonstrated by streaming mode and the render counter.
- **Measurement overhead:** the readout itself must not add React renders of the chart's host or measurable per-frame work to the chart.
- No other numbers are set by this feature. Other chart types' targets are added and owned by their own features.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| WebGL2 unavailable | `WEBGL2_UNAVAILABLE` shown on the page, which stays readable |
| Preset too large for the device | `DATA_TOO_LARGE` or the context-lost state shown; a smaller preset can be chosen without reloading |
| Context lost mid-measurement (driver reset, too many contexts) | The readout marks the run as interrupted; after the context is restored the chart redraws (FEAT-007) and a new run can start |
| Tab hidden during a sweep | The run is marked as interrupted (browsers throttle rAF in hidden tabs) rather than reported as a result |

## 15. Edge cases

- Switching presets or scenarios repeatedly. The previous chart's GPU memory must be released (unmount disposes it, FEAT-009/007), so memory doesn't grow across switches.
- High-refresh-rate displays (120 Hz and above). The budget check is against 16.7 ms, not the display's own interval. The frame-rate figure may exceed 60.
- Background CPU load on the measuring machine. The procedure says to close other heavy tabs.
- This page plus other GPU examples on one page could exceed the context limit. The page holds one live GPU chart at a time.

## 16. Dependencies

- **FEAT-009** — hard. The page mounts `ChartGL`, reads `frame` through the handle, drives the sweep through the viewport API, and appends through the series API.
- **FEAT-010** — hard. The launch scenario is the line chart, and its §4 criterion is verified here.
- **FEAT-012** — hard. Interactive measurement needs pan and zoom.
- **FEAT-013** — soft. Only the optional tooltip toggle needs it; the page ships without the toggle if FEAT-013 hasn't landed.
- FEAT-001 and FEAT-004 come in transitively: the docs site, harness and CSP; the `frame` event and its timing.
- **Consumers** — FEAT-019, FEAT-023 and FEAT-027 add scenarios. FEAT-036's release checklist runs this page. FEAT-015's Performance guide links here.

## 17. Out of scope

- Scenarios and throughput criteria for bars, point charts and heatmaps (FEAT-019, FEAT-023, FEAT-027).
- Automated performance regression testing in CI (Architecture §14: manual in v1).
- GPU-timer-query instrumentation inside the library.
- Benchmarks against other charting libraries.
- Collecting or sending measurements anywhere (no telemetry, Architecture §15).

## 18. Test scenarios

- 1M and 10M presets on an Iris Xe-class Windows laptop and an M1 Mac in current Chrome: manual pan/zoom and the automated sweep. Record the results.
- Streaming at several values of *k* for 30 seconds; the render counter stays flat.
- Switch presets ten times; check browser memory doesn't keep growing (DevTools memory panel).
- A browser with WebGL disabled; force a context loss mid-run.
- Hide the tab during a sweep.
- Check the docs preview under the CSP.
- Follow the release-check procedure end to end as written.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied, including the 10M-point line-chart throughput criterion measured and recorded on reference-class hardware.
- [ ] The scenario registry lets a later feature add a scenario without editing existing ones.
- [ ] The release-check procedure is written and linked from both the page and the repo (whichever hosts it).
- [ ] The page is linked from the navigation and from FEAT-015's Performance guide (once it exists).
- [ ] Imports by package name only; shown source equals running source; no CSP violations on the preview.
- [ ] No automated tests (docs page; manual check per Architecture §14).

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Who owns or has access to the reference hardware (Intel Iris Xe-class and Apple M1-class laptops), and where are release measurements recorded? | No — blocks only the first recorded release check | Maintainer |
| Should the automated sweep (FR 8, an assumption) be part of v1, or is manual pan/zoom enough for the release check? | No — build it unless told otherwise | User |
| Does the `frame` event's timing (FEAT-004) cover what this page needs: CPU work per frame and the interval between frames? GPU execution time isn't observable without timer queries, so the frame rate and interval are the user-visible measure. | No — a finding for FEAT-004 if not | Implementer / FEAT-004 |
| Should random-walk generation for 10M points move off the main thread (a Web Worker in the docs site) to shorten the loading freeze? | No — implementer's call | Implementer |
