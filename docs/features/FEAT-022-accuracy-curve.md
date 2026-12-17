---
id: FEAT-022
title: Accuracy curve
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-022 — Accuracy curve

## 1. Summary

Adds the `accuracyCurve` chart-type plugin for ML training metrics. It plots a metric
per training step or epoch for one or more runs as lines (`gl-line`, FEAT-010), with
an optional variance band per run as a filled region (`gl-area`, FEAT-017). Runs
stream in as training progresses, and each run's line and band toggle together.

## 2. User story

> As an **application developer** building a model-training dashboard, I want to show
> accuracy or loss per step for several runs with an uncertainty band, so that end
> users can compare runs live while training continues.

## 3. Context

- **Governing architecture:** §8 (`accuracyCurve` → gl-line + gl-area, Cartesian,
  "metric per step/epoch for one or more runs, optional variance band"), §19
  (assumption: metric-per-step line chart with an optional variance band; ROC/PR curves
  would also be line-based), §4/§10 (streaming), AD-006 (log `y` deferred; §20 lists
  log-y for loss curves as an open architectural question).
- **Composes existing renderers.** `gl-line` (FEAT-010) draws each run's metric and
  `gl-area` (FEAT-017) draws its band. A chart may not import another chart (§7), so
  this plugin uses the exported renderers directly, not `lineChart`/`areaChart`.
- **Module:** `chart-gl/src/charts/accuracy-curve/`.

## 5. Functional requirements

1. `accuracyCurve(options?)` is a Cartesian chart-type plugin with a linear `x` axis
   (step or epoch).
2. Each run is a series: a `columns` store with ascending `x` (step), a metric column,
   and optionally lower and upper band columns of equal length. *Assumption (§20):* the
   band is supplied as explicit lower/upper columns.
3. Each run's metric is drawn as a line in the run's colour (palette default, FEAT-008).
4. When a run has band columns, the region between lower and upper is filled in the run's
   colour at a reduced opacity (default from the theme, overridable), drawn beneath that
   run's line.
5. Appending steps to a run through the handle extends both its line and its band,
   uploading only the new range (§4 Streaming). This works in the `follow` viewport mode.
6. `legendItems()` returns one item per run. Toggling it hides or shows the run's line and
   band together.
7. `hitTest(pointer)` returns, for each visible run, the step nearest the pointer `x`
   (binary search), with the metric value and, when present, the lower and upper band
   values.
8. Colour, name, visibility and band-opacity changes update GPU state only and never
   re-upload run data (§10).
9. Context restore rebuilds lines and bands from CPU stores. Dispose releases every
   resource both renderers created for this plugin.
10. Validation: band columns must both be present or both be absent, and match the
    length of `x`. Otherwise `ChartGLError('INVALID_DATA')` names the run.

## 6. Acceptance criteria

**Happy path**
- **Given** three runs of 10,000 steps without bands **When** the chart renders **Then**
  three lines appear in palette colours over the step axis.
- **Given** a run with lower/upper columns **When** the chart renders **Then** a
  translucent band in the run's colour spans lower to upper, and the run's line sits on
  top of it.
- **Given** a live dashboard appending one step per run every second through the handle
  in `follow` mode **When** training continues **Then** each line and its band extend at
  the right edge, with no React render and no re-upload of earlier steps.

**Hover and legend**
- **Given** `chartTooltip` **When** the end user hovers at step 5,000 **Then** the
  tooltip lists each visible run's metric at the nearest step and, where present, its
  band bounds.
- **Given** `chartLegend` **When** the end user hides a run **Then** both its line and its
  band disappear, and it returns no hits.

**Visual-only changes**
- **Given** a run with a band **When** its colour changes **Then** the line and band
  recolour together with no data upload.

**Empty and loading states**
- **Given** no runs yet **When** the chart mounts **Then** an empty plot renders; a run
  added later through the handle appears.
- **Given** a run with zero steps **When** the chart renders **Then** nothing is drawn for
  it and no error is reported.

**Errors**
- **Given** a run with a lower column but no upper column **When** it is set **Then**
  `ChartGLError('INVALID_DATA')` names the run.

**GPU lifecycle**
- **Given** a rendered accuracy curve **When** the context is lost and restored **Then**
  lines and bands reappear as before.
- **Given** a mounted accuracy curve **When** it is disposed **Then** all line and area GPU
  resources it created are released.

## 7. User experience

End users see one coloured line per run, optionally with a soft band around it. Hovering
compares runs at a step. The legend shows and hides runs. Live runs grow at the right edge.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/charts/accuracy-curve/`: the `accuracyCurve` factory, which composes the
  exported `gl-line` and `gl-area` renderers per run, plus `hitTest`, `legendItems` and
  the linked line+band visibility.
- Public export `accuracyCurve` with TSDoc.
- Docs page **Charts / Accuracy curve**: a live example with three generated runs (noisy
  logistic curves) and bands, a live-training streaming example, an options-table link
  and the runtime API.
- Tests: none automated for `charts/` (AD-011).

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network
requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`accuracyCurve(options?)`** — Cartesian chart-type plugin. Configurable: line width
  (as `lineChart`), band opacity (theme default), plugin name.
- **Series data:** per run, a `columns` store with `x` (step, ascending), a metric
  column, and optional lower/upper columns. Column naming is the implementer's call,
  documented.
- **Contracts:** `hitTest` (metric plus band bounds), `legendItems` (one per run).

## 11. Data requirements

`columns` stores (FEAT-002): `x` Float64 ascending, metric and band columns Float32,
equal lengths.

## 12. Security requirements

As FEAT-017 §12. Run names reach the DOM only through the tooltip and legend (text only).

## 13. Performance requirements

This chart composes `gl-line` and `gl-area`, whose §4 targets (10M points, 60 fps) are
verified by FEAT-016 (line) and FEAT-017 (area). Typical training curves are far smaller.
There's no separate criterion. Streaming appends cost O(*k*) (§4).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Band columns incomplete or the wrong length | `ChartGLError('INVALID_DATA')` naming the run |
| Non-ascending steps | `ChartGLError('INVALID_DATA')` |
| Allocation beyond GPU limits | `ChartGLError('DATA_TOO_LARGE')` |

## 15. Edge cases

- Runs with different step ranges (one stopped early): each is drawn over its own range.
  Hover returns only the runs that have a step near the pointer.
- A band where lower > upper at some steps: filled between the two lines (as `gl-area`
  does for crossings).
- Non-finite metric values (diverged run): follows FEAT-010's gap decision.

## 16. Dependencies

- **FEAT-010** — hard: `gl-line` renderer.
- **FEAT-017** — hard: `gl-area` renderer.
- **FEAT-011 to FEAT-014** — hard: the docs examples and hover/legend criteria use the
  slice's plugins.

## 17. Out of scope

- Smoothing (EMA or moving average, as in TensorBoard): the host app supplies smoothed
  columns. Listed in §20 in case it's wanted.
- Log-scale `y` for loss curves (AD-006; Architecture §20 open question).
- ROC/PR curves as dedicated presets.
- Computing variance from raw per-seed runs (the library doesn't compute statistics,
  §3).

## 18. Test scenarios

- Multiple runs with and without bands.
- Live streaming in `follow` mode.
- Linked hide/show of line and band.
- A run stopping early; mixed step ranges in hover.
- Invalid band columns.
- Context loss/restore; dispose.

## 19. Definition of done

- [ ] Functional requirements implemented
- [ ] Acceptance criteria all satisfied
- [ ] TSDoc on `accuracyCurve` and its options
- [ ] Docs page **Charts / Accuracy curve** with live examples
- [ ] Lint and typecheck pass; everything released on dispose; works under the team CSP
      on the docs preview
- [ ] No automated tests required for `charts/` (AD-011); verified manually through the
      docs example

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Is the variance band supplied as explicit lower/upper columns (assumed), or as mean ± a standard-deviation column? | No — explicit lower/upper covers both if the host computes them; changes only the input shape | User |
| Is built-in smoothing (EMA with a slider-controlled weight, as in TensorBoard) wanted? | No — out of v1 unless answered yes | User |
| Should hover snap to the same step across runs (a shared `x`) or the nearest step per run (assumed)? | No | User |
