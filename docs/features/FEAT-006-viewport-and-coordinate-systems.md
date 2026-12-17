---
id: FEAT-006
title: Viewport, scales and coordinate systems
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-006 — Viewport, scales and coordinate systems

## 1. Summary

This feature gives every chart one **viewport**: the only component allowed to write scale domains. It decides what slice of the data is visible, keeps that slice within the configured constraints, and owns the d3 scales that every renderer and decoration reads. It also works out whether a chart is Cartesian or polar from its chart-type plugins, and it rejects combinations that make no sense. Zoom, pan, select-zoom, the range plugins and the imperative handle all change the view by *asking* the viewport, so constraint logic exists once and every consumer sees one consistent state per frame.

## 2. User story

> As an **application developer**, I want to set a chart's visible range to fit the data, stay fixed, or follow live data, and to bound how far it can move, so that zoom, pan and streaming behave predictably without me reconciling several plugins that each move the axes.

## 3. Context

- **Governing architecture:** AD-005 (single domain writer), AD-006 (affine scales on the GPU, index space for categories), AD-009 (coordinate systems derived from chart-type plugins), Architecture §8 (Viewport and Scale entities), §9 (Coordinates, Events), §14 (viewport unit tests).
- **Refactors legacy code.** It does not port it unchanged:
  - `time-chart/chart/src/core/renderModel.ts` owns `xScale`/`yScale` and computes auto-range in `updateModel()`. Auto x uses the first and last x of each series. Auto y takes the union of incremental min/max over pushed head/tail ranges, then applies `.nice()`. The fixed `xRange`/`yRange` options and `realTime` (follow) live there.
  - `time-chart/chart/src/chartZoom/utils.ts` `applyNewDomain()` holds the constraint logic. It refuses a domain whose direction is reversed. It clamps the extent to `[minDomainExtent, min(maxDomainExtent, maxDomain − minDomain)]`, keeping the centre, and then shifts the domain inside `[minDomain, maxDomain]`. A change counts only if some bound moved by more than `extent × 1e-6`.
  - `time-chart/chart/src/plugins/chartZoom.ts` `applyAutoRange()` bounds zoom and pan to the union of the data extent and the current domain when `autoRange` is true, which is the default. On any user zoom or pan it sets `xRange = null`, `yRange = null` and `realTime = false`, so interaction leaves auto and follow.
  - In time-chart, zoom mutates `chart.options` directly, and range plugins read the scales directly. This feature replaces that with viewport requests (AD-005).
- **Builds on:**
  - FEAT-002 for store head/tail deltas, which drive incremental auto-range.
  - FEAT-004 for plot-area size, the render loop and the event mechanism.
  - FEAT-005 for the plugin context through which plugins read scales and send requests, and for the chart-type plugin kinds used to derive the coordinate system.
- **Exposed to the host** through `ChartGLHandle.viewport` and the `onViewportChange` prop, both owned by FEAT-009.

## 5. Functional requirements

**Ownership and scales**

1. Each chart has exactly one viewport, created with the chart and disposed with it. Nothing else writes a scale domain. Plugins and the handle change domains only by sending a request to the viewport (AD-005).
2. A Cartesian chart's viewport maintains two d3 scales. The x scale is `linear`, `time` or `index`; the y scale is `linear` or `index`. A polar chart's viewport maintains an angle scale and a radius scale (Architecture §8).
3. The scales' pixel ranges follow the plot area from FEAT-004. In Cartesian charts x maps left to right across the plot area and y maps bottom to top. In polar charts the radius range runs from the plot-area centre to the largest circle that fits in the plot area, and the angle range covers a full turn. Resizing updates the ranges on the next frame.
4. Scales are exposed as d3 scale objects so plugins can pass them to any D3 module (Architecture §2). Plugins and the host must not mutate a scale's domain directly. In development builds a direct domain change is detected and reported as an error. Its effect in production is undefined and documented as unsupported.
5. Categorical axes use the `index` type: a linear scale in integer index space. A chart-type plugin supplies the label for each index, and the labels are made available to plugins such as ticks and tooltip (AD-006). Log, pow and symlog scale types are not offered (AD-006).

**Modes**

6. Each Cartesian axis has its own mode. x is `auto`, `fixed` or `follow`; y is `auto` or `fixed`. This keeps the legacy independence of `xRange` and `yRange` (`renderModel.ts`).
7. `auto` fits the axis to the extent of the data. For x this is the minimum and maximum x across series with data, without rounding. For y it is the minimum and maximum y across series, rounded outward to nice values (legacy `.nice()`).
8. Auto-range is updated incrementally from each store's pending head/tail deltas (FEAT-002). An append or prepend of *k* points costs O(*k*) work. A full rescan happens only when a series is added, replaced or removed.
9. Chart-type plugins whose drawn extent differs from their raw `x`/`y` columns can contribute their own extent through the plugin API, and auto mode fits that extent instead. Examples: stacked totals, binned counts, bar slots in index space, matrix cells, polar records.
10. `fixed` keeps the domain the viewport was last given until a new request arrives.
11. `follow` (x only, legacy `realTime`) keeps the current x extent and moves the domain so its upper bound is the largest x in the data after every data change. y follows its own mode.
12. A request that comes from user interaction (zoom, pan, select-zoom, range plugins acting on the view) switches the affected axes to `fixed`, including from `auto` and `follow`. This matches `plugins/chartZoom.ts`. A request can also set a mode explicitly.
13. `reset` returns every axis to the initial viewport configuration: the initial domains and modes passed as options, or `auto` on both axes when none were given. If the initial x mode was `follow`, reset resumes following.

**Constraints**

14. The viewport applies these constraints to every request before committing it, whoever sent it:
    - minimum and maximum domain bounds per axis;
    - minimum and maximum extent per axis;
    - aspect lock: one data unit on x covers the same pixels as one data unit on y.
15. Domain bounds are either fixed values or *data-tracking*. A data-tracking bound allows the union of the current data extent and the current domain (legacy `autoRange`).
16. Constraint semantics are kept from legacy `applyNewDomain()`:
    - a request that would reverse the domain's direction is rejected and nothing changes;
    - an extent outside the allowed range is clamped around the request's centre;
    - the result is then shifted, not resized, to fit inside the bounds;
    - if no bound moved by more than one millionth of the extent, the request is treated as no change.
17. Under aspect lock, every committed state, including one produced by a resize, has equal data-units-per-pixel on x and y.
18. Constraints can be set by the host (through options and the handle) and by chart-type plugins through the plugin API. Example: the PCA chart locks the aspect ratio.

**Requests and events**

19. Any number of requests within one frame are applied in order. Consumers observe only the final state of that frame.
20. When a frame's committed domains or modes differ from the previous frame, the viewport emits exactly one `viewportchange` event for that frame. It carries the new domains and modes. A frame with no committed change emits nothing.
21. Plugins and the host can read the current domains, modes and constraints at any time. Reads during a frame return that frame's committed state.

**Coordinate systems**

22. The coordinate system is derived from the installed chart-type plugins' declared support (FEAT-005 `supportedCoordinates`):
    - every chart-type plugin is polar-only: polar;
    - every chart-type plugin is Cartesian, or there are no chart-type plugins: Cartesian;
    - a mix: `ChartGLError('COORDINATE_CONFLICT')`.
23. A polar chart accepts exactly one chart-type plugin. A second one is reported as `COORDINATE_CONFLICT`.
24. Installing any plugin whose `supportedCoordinates` excludes the chart's system throws in development. In production the plugin is skipped and the failure is reported through the `error` event. The code is `UNSUPPORTED_COORDINATES`, provisional and added by this feature.
25. When the set of chart-type plugins changes at runtime, for example through React prop diffing in FEAT-009, the system is derived again. If it changes, the viewport recreates its scales for the new system, and installed plugins that don't support the new system are handled as in requirement 24.
26. Polar charts have no zoom or pan in v1 (AD-009). Their domains are set by the chart-type plugin's extent contribution, or by explicit requests.

## 6. Acceptance criteria

**Happy path**
- **Given** a Cartesian chart in auto mode with one series whose x spans 10–90 and y spans −3.2 to 7.9 **When** the first frame renders **Then** the x domain is exactly [10, 90], and the y domain covers [−3.2, 7.9] rounded outward to nice values.
- **Given** an auto-mode chart **When** points with larger x are appended to a series **Then** on the next frame the x domain's upper bound equals the new largest x.
- **Given** x in follow mode with a current extent of 100 **When** points up to x = 1000 are appended **Then** the x domain becomes [900, 1000].
- **Given** an auto-mode chart **When** a plugin requests the x domain [20, 40] as user interaction **Then** x is committed as [20, 40] in `fixed` mode, and later appends do not move it.
- **Given** x in follow mode **When** a plugin sends a user-interaction request **Then** x leaves follow mode and stays where the request put it.
- **Given** a chart whose initial viewport was x `follow` **When** `reset` is called after the user panned **Then** x is back in follow mode and tracks the latest data.
- **Given** a chart with no initial viewport **When** `reset` is called after a zoom **Then** both axes return to auto and fit the data.
- **Given** five requests sent in one frame **When** the frame commits **Then** exactly one `viewportchange` event fires, carrying the state after the fifth request.
- **Given** a frame in which no request changed anything **When** it renders **Then** no `viewportchange` event fires.
- **Given** a chart with x of type `index` and category labels supplied by the chart-type plugin **When** a plugin reads the x scale **Then** it gets a linear d3 scale in index space plus a way to look up the label for an integer index.

**Constraints**
- **Given** x bounds [0, 100] **When** a request asks for [90, 130] **Then** the committed x domain is [60, 100]: the same extent, shifted inside the bounds.
- **Given** a minimum x extent of 10 **When** a request asks for [50, 52] **Then** the committed domain is [46, 56]: the minimum extent, centred on the request.
- **Given** a maximum x extent of 50 and bounds [0, 1000] **When** a request asks for [0, 200] **Then** the committed domain is [75, 125].
- **Given** any current domain **When** a request would reverse its direction (lower bound above upper bound) **Then** the request is rejected and the domain is unchanged.
- **Given** data-tracking bounds and data spanning x 0–500 **When** a pan request asks for [450, 600] **Then** the committed domain stays within [0, 500] while keeping the requested extent.
- **Given** aspect lock on a plot area 800 × 400 px **When** a request asks for x [0, 10] and y [0, 10] **Then** the committed state has equal data-units-per-pixel on x and y.
- **Given** aspect lock **When** the chart is resized to a different aspect ratio **Then** the next committed state still has equal data-units-per-pixel on both axes, and one `viewportchange` fires.

**Coordinate systems**
- **Given** only Cartesian chart-type plugins, or none **When** the chart mounts **Then** it is Cartesian and exposes x and y scales.
- **Given** a single polar chart-type plugin **When** the chart mounts **Then** it is polar and exposes angle and radius scales.
- **Given** one Cartesian and one polar chart-type plugin, in a development build **When** the chart installs them **Then** `ChartGLError` with code `COORDINATE_CONFLICT` is thrown.
- **Given** two polar chart-type plugins **When** the chart installs them **Then** `COORDINATE_CONFLICT` is reported.
- **Given** a polar chart and a Cartesian-only interaction plugin, in a development build **When** the plugin is installed **Then** a `ChartGLError` (`UNSUPPORTED_COORDINATES`) is thrown.
- **Given** the same situation in a production build **When** the plugin is installed **Then** the plugin is skipped, an `error` event with that code fires, and the chart keeps rendering.
- **Given** a Cartesian chart whose chart-type plugin is replaced at runtime by a polar one **When** the plugin set changes **Then** the chart becomes polar, exposes angle and radius scales, and reports each installed Cartesian-only plugin as unsupported.

**Empty states**
- **Given** an auto-mode chart with no series, or only empty series **When** frames render **Then** the domains keep their initial values, no error is reported, and no `viewportchange` fires.
- **Given** an auto-mode chart whose only series has a single point **When** the frame renders **Then** the domain is valid (lower bound different from upper bound) and no error is reported.

**Errors**
- **Given** a development build **When** a plugin sets a scale's domain directly instead of sending a request **Then** a development error identifies the plugin, or says the source is unknown.

## 7. User experience

There is no end-user surface of its own. Developers see this feature through the handle (FEAT-009) and through the behaviour of zoom and pan (FEAT-012). The Concepts page explaining viewport modes and constraints is owned by FEAT-015.

## 8. Frontend scope

All of this is client-side library code, implemented by the Frontend Expert.

- **`chart-gl/src/core/`:**
  - the viewport: domains, per-axis modes, constraints, the request queue, per-frame commit, `viewportchange`;
  - scale creation and range sync with the plot area;
  - incremental auto-range from store deltas;
  - extent contributions from chart-type plugins;
  - coordinate-system derivation and the install-time `supportedCoordinates` check;
  - re-derivation when plugins change.
  
  Refactor this from `core/renderModel.ts`, `chartZoom/utils.ts` (`applyNewDomain`) and the auto-range logic in `plugins/chartZoom.ts`.
- **`core/plugin-api`:** let plugins read scales, domains, modes and constraints; send requests, flagged as user interaction or not; set constraints; and contribute an extent. Built-ins get nothing third-party plugins can't use (AD-004).
- **Exposure for FEAT-009:** a core-level viewport API (read, request, reset, set mode, set constraints) that the handle forwards unchanged.
- **Errors:** `COORDINATE_CONFLICT` and the provisional `UNSUPPORTED_COORDINATES`, following the development-throw / production-report rule (Architecture §9).
- **Unit tests are mandatory (AD-011):**
  - modes and the transitions between them;
  - each constraint and the order they're applied in;
  - aspect lock, including on resize;
  - the no-change threshold;
  - one `viewportchange` per frame;
  - incremental auto-range under append, prepend and trim;
  - coordinate derivation and runtime re-derivation.
- **Type tests** for the viewport types that are public.
- TSDoc on every public type and method.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

Final names are the implementer's call unless Architecture names them.

- **Viewport state:**
  - per-axis domain;
  - per-axis mode: x `auto | fixed | follow`, y `auto | fixed`;
  - constraints: bounds that are fixed or data-tracking, minimum and maximum extent, aspect lock;
  - for polar charts, angle and radius domains.
- **Initial viewport configuration:** domains and modes per axis, plus constraints. It's supplied through chart options; the ChartGL prop is FEAT-009. When nothing is given, both axes start in `auto`.
- **Operations:** read state, request a domain change (optionally marked as user interaction), set a mode, set constraints, reset.
- **Plugin-API additions:** read scales and index labels, send requests, set constraints, contribute an extent.
- **Events:** `viewportchange`, carrying domains and modes, at most once per frame.
- **Error codes:** `COORDINATE_CONFLICT` (Architecture §9); `UNSUPPORTED_COORDINATES` (provisional, new).
- **Defaults:**
  - modes `auto`;
  - no extent limits;
  - aspect lock off;
  - domain bounds data-tracking. *Assumption:* this carries over legacy `chartZoom` `autoRange: true` now that bounds live on the viewport. See §20.

## 11. Data requirements

The viewport reads stores (FEAT-002) for extents, and their pending head/tail deltas for incremental auto-range. It never modifies a store. Domain values for `time` scales are milliseconds since the epoch, the Float64 `x` values themselves.

## 13. Performance requirements

- Auto-range work per frame is proportional to the delta since the last frame, never to the series length, in line with the streaming target in Architecture §4.
- Any number of requests per frame commit once, which keeps the single-draw-per-frame model in Architecture §12.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Mixed Cartesian and polar chart-type plugins | `COORDINATE_CONFLICT`: thrown in development, reported through `error` in production |
| A second chart-type plugin on a polar chart | `COORDINATE_CONFLICT` |
| A plugin unsupported in the current coordinate system | Development: throw `UNSUPPORTED_COORDINATES`. Production: skip the plugin, report it, keep rendering |
| A request that would reverse the domain direction | Rejected; no change; no event |
| A request that contradicts its constraints | Clamped as described in requirement 16; never an error |
| A direct scale-domain mutation | Development error. Production behaviour is unsupported and documented |
| A request containing non-finite numbers | Rejected; no change. Reported in development as `INVALID_DATA` |

## 15. Edge cases

- **Zero-width data extent** (one point, or all x equal): auto mode must still produce a valid, non-degenerate domain.
- **Trimming in auto mode:** see open question 2. Legacy y auto-range never shrinks after data is removed.
- **Hidden series:** legacy auto-range includes invisible series. See open question 2.
- **Follow mode with no initial extent:** see open question 1.
- **Data-tracking bounds and follow:** the current domain is always inside the allowed bounds, so follow never fights the constraint.
- **Resize under aspect lock** produces a domain change, and therefore a `viewportchange`.
- **Plugin set changes mid-session** (requirement 25): scales are recreated, and plugins reading the old scales after re-derivation get the new ones through the plugin API.

## 16. Dependencies

- **FEAT-005** — hard. Plugins send requests and read scales through the plugin context. Coordinate derivation reads chart-type plugin declarations, and the support check runs at plugin install.
- **FEAT-004** — hard. The plot-area size, resize, the render-loop frame commit and the event mechanism come from the chart host.
- **FEAT-002** — hard. Incremental auto-range reads store head/tail deltas.
- **Consumers, not dependencies:** FEAT-009 (handle, `onViewportChange`), FEAT-012 (zoom and pan), FEAT-035 (select-zoom), FEAT-032/033 (range plugins), FEAT-026 (PCA aspect lock), the chart-type features (extent contributions).

## 17. Out of scope

- Log, pow and symlog scales, and any non-affine scale on GPU renderers (AD-006).
- Zoom and pan on polar charts (AD-009).
- The gestures that produce requests: FEAT-012 (zoom, pan) and FEAT-035 (select-zoom).
- The handle methods and the `onViewportChange` prop: FEAT-009.
- Axis rendering: FEAT-011.
- Re-origining x for deep zoom precision: Architecture §12, a later step.
- Animated viewport transitions.

## 18. Test scenarios

- Mode matrix: every x mode with every y mode, each across append, prepend, trim and replace.
- Interaction requests from `auto` and from `follow` both leave the axis in `fixed`. Non-interaction requests that set a mode explicitly are honoured.
- Reset with and without an initial viewport, including an initial `follow`.
- Constraint order: extent clamp first, then shift into bounds. Data-tracking bounds that grow as data streams in.
- The no-change threshold: a request moving a bound by less than one millionth of the extent emits no event.
- Aspect lock across requests and resizes, landscape and portrait.
- Many requests in one frame produce one event with the final state.
- Coordinate derivation: none, Cartesian only, polar only, mixed, two polar, an unsupported interaction plugin (development and production builds), and a runtime switch between systems.
- An `index` x scale exposes labels by integer index.
- Extent contribution: a chart-type plugin's contributed extent replaces the raw column extent in auto mode.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied
- [ ] Unit tests (Vitest) for every item listed in §8, passing in CI (AD-011)
- [ ] Type tests for public viewport types
- [ ] TSDoc on every new public type and method, appearing in the generated API reference. The narrative Concepts page is owned by FEAT-015
- [ ] Plugins use only `core/plugin-api` to read and request; import boundaries pass lint (Architecture §7)
- [ ] No per-frame or per-request work routed through React (AD-003)
- [ ] Everything created is released on dispose: listeners and scale references
- [ ] Development diagnostics wrapped in `process.env.NODE_ENV !== 'production'` checks; no unconditional console output

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| 1. When x is set to `follow` with no initial domain, what extent should it keep? Legacy would keep the scale's default extent of 1 unit, which is rarely what anyone wants. Options: require an extent with `follow` (development error if missing), or default to the data extent at the moment follow starts. | No. Implement with an explicit extent and treat a missing one as a development error until this is answered | User |
| 2. In auto mode, should y fit (a) all data, as legacy does — it grows incrementally, never shrinks after trims, and includes hidden series — or (b) only visible series, recomputed after trims, or (c) only data inside the visible x range? Sliding windows (trim) and legend toggles make the legacy behaviour noticeable. Option (c) costs a range min/max per frame. | No. Implement the legacy behaviour (a) until answered | User |
| 3. Should domain bounds track the data by default? Legacy `chartZoom` `autoRange` defaulted to true. Now that bounds live on the viewport, the default also applies to requests from the handle and the range plugins. | No. Default to data-tracking, labelled as an assumption | User |
| 4. When the host and a chart-type plugin both set the same constraint (for example the host turns off aspect lock on a PCA chart), which wins? | No. The implementer documents the rule chosen | User or implementer, recorded in TSDoc |
| 5. Extent contribution and index-label lookup are plugin-API additions that Architecture §9 doesn't list. They are needed for stacked, binned, matrix and polar charts. | No. Add them under AD-004, which allows adding to the public API; flag them to the Architect | Architect to note in §9 |
