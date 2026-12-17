---
id: FEAT-004
title: Chart host, layers and render loop
status: done
implementation:
  frontend: required
  backend: not-required
---

# FEAT-004 — Chart host, layers and render loop

## 1. Summary

This feature builds the framework-free chart core. It mounts into a host element, sets up the stacked drawing surfaces inside a shadow root, keeps them sized to the host, and runs the frame-coalesced render loop: any number of `update()` calls in a frame cost one draw. It also holds the chart's series and their stores, announces data and style changes, and provides the typed event mechanism and the `error` channel. It disposes everything it created, in a defined order. Every plugin, renderer and the React component sit on top of this. It's the refactor of time-chart's core class, minus the parts that defeated the performance and isolation goals: window-resize listening, module-load `devicePixelRatio`, and implicit default plugins.

## 2. User story

> As an **application developer**, I want a chart that redraws at most once per frame however often I tell it to update, and that cleans up completely when it goes away, so that streaming data and mounting or unmounting charts never cost more than they should or leak.

## 3. Context

- **Refactor** of legacy code (Architecture §7 extraction map):
  - `time-chart/chart/src/core/index.ts` (core class): plugins as an array, `ResizeObserver` on the host instead of `window` resize, `devicePixelRatio` resolved at mount rather than module load (`defaultOptions.pixelRatio` today reads `window` at import), no default plugins.
  - `time-chart/chart/src/core/renderModel.ts`: the `requestAnimationFrame` coalescing in `requestRedraw()` is kept as-is. The auto-range and domain logic moves to the viewport (FEAT-006).
  - `time-chart/chart/src/core/svgLayer.ts` and `core/contentBoxDetector.ts` (Keep): become the SVG overlay and the event surface.
  - `time-chart/chart/src/utils.ts`, `EventDispatcher` (Keep → `core/`): the event mechanism.
  - **Legacy defect not to carry over:** `makeContentBox` in `svgLayer.ts` sets the content box's `y` from `paddingRight` instead of `paddingTop`.
- Governing sections:
  - Architecture §5 — shadow root with stacked surfaces; render loop.
  - Architecture §8 — Chart, Layer, Series entities; lifecycle rules.
  - Architecture §9 — Events and Errors.
  - Architecture §10 — Lifecycle.
  - Architecture §12 — Frame pipeline.
  - Architecture §15 — the `frame` event carries frame timing.
  - AD-003 — no React on the hot path.
- Code lives in `chart-gl/src/core/`. It may import `data/`, `gl/` and D3 modules, and must not import `renderers/`, `charts/`, `plugins/` or `react/` (Architecture §7).
- **Neighbours that plug into this loop:**
  - FEAT-005 — plugin host: frame hooks, contracts, hover;
  - FEAT-006 — viewport recompute;
  - FEAT-007 — GPU layer, store-to-GPU sync, `context-lost` state;
  - FEAT-008 — theme;
  - FEAT-009 — exposes all of this through `ChartGLHandle`.

## 5. Functional requirements

**Host and layers**

1. Creating a chart on a host element attaches an open shadow root. If the host already has one, for example after a dispose and re-create on the same element as React StrictMode does, it reuses it.
2. The chart injects its base styles into the shadow root. Styles never leak into or depend on the host page's stylesheet (Architecture §5).
3. The shadow root holds the drawing surfaces in this stacking order, bottom to top:
   1. the GPU canvas, when FEAT-007 creates it;
   2. the SVG overlay;
   3. the event surface;
   4. the HTML overlay.
   - Pointer events over the plot area reach the event surface even where HTML overlay content sits above it, except on overlay elements a plugin deliberately makes interactive, such as legend items or range-handle grips (Architecture §5).
4. The event surface covers exactly the plot area: the host's box minus the padding on each side. The SVG and HTML overlays cover the whole host.
5. Padding (top, right, bottom, left, in CSS pixels) is an option.
   - *Assumption:* the defaults carry over from time-chart: top 10, right 10, bottom 20, left 45.
   - Changing padding at runtime relayouts the surfaces and schedules one frame.
6. A background colour option fills the chart area whether or not a GPU canvas exists. It defaults to transparent, as in time-chart, and is applied through CSSOM (Architecture §11).
7. The device pixel ratio is resolved when the chart mounts, unless a pixel-ratio option overrides it. Nothing in the core reads `window` or `document` when the module is imported (Architecture §4, React compatibility; §7 extraction map).

**Resizing**

8. A `ResizeObserver` on the host detects size changes. On a change, the surfaces relayout, plugins are notified through the resize signal, and one frame is scheduled. The chart doesn't listen to `window` resize.
9. A `resize()` method forces a re-measure, for hosts whose size changes in ways the observer misses.

**Render loop**

10. `update()` only marks the chart dirty and schedules a frame. Any number of `update()` calls before that frame runs result in exactly one frame (Architecture §12, Frame pipeline).
11. Each frame runs, in order:
    1. sync stores to their consumers (pending head/tail changes; full re-sync for replaced stores);
    2. recompute the viewport (FEAT-006);
    3. run every plugin's frame hook in plugin order (FEAT-005);
    4. acknowledge the stores' pending changes (FEAT-002), so the next frame sees only new changes.

    Every plugin observes the same viewport and data revision within one frame (Architecture §5).
12. After each frame, the chart emits a `frame` event with at least the frame's timestamp and the time spent producing it (Architecture §9 Events, §15).
13. Calling `update()` or any series API method after the chart is disposed:
    - development builds: throws `ChartGLError` with a provisional new code `CHART_DISPOSED`;
    - production builds: does nothing. time-chart threw in all builds.
14. A frame scheduled before dispose never runs after dispose.

**Series registry**

15. The chart holds series, each identified by a unique string id. A series has:
    - a name;
    - a colour (when absent, the theme's categorical palette assigns one — FEAT-008);
    - a visibility flag, defaulting to visible;
    - exactly one store (Architecture §8, Series vs DataStore).
16. Series keep insertion order. Default colour assignment and legend order follow it.
17. Series can be added and removed at runtime. Removing a series releases its store and tells its consumers to release every resource that cached it, including GPU resources released through FEAT-007 (Architecture §8, Lifecycle rules).
18. A series' data can be replaced with a new store or new arrays. Only that series is fully re-synced (Architecture §9, prop group "Series").
19. A series' data can be appended to, prepended to and trimmed through the series API. The next frame syncs only the pending changes (Architecture §4, Streaming).
20. Changing a series' name, colour or visibility never touches its store, its revision or any data resource. It's announced as a style change, distinct from a data change, so consumers can skip data work (Architecture §8, §10).
21. The chart emits `datachange` when a series is added, removed, replaced, appended to, prepended to or trimmed. The payload identifies the series id and the kind of change. Style changes are announced to plugins as style changes, not as data changes.
22. Each series API call that changes data or style schedules a frame. Streaming callers may also call `update()` explicitly, and the frames still coalesce.

**Events and errors**

23. The chart has a typed event map and `on`/`off` subscription. Listeners receive typed payloads; `off` stops delivery. The public map holds the events of Architecture §9:
    - this feature emits `frame`, `datachange` and `error`;
    - FEAT-006 emits `viewportchange`;
    - FEAT-005 emits `hover`;
    - FEAT-024 emits `select`;
    - FEAT-007 emits `contextlost` and `contextrestored`.
24. Runtime failures are reported as a `ChartGLError` through the `error` event and leave the chart in a defined state (Architecture §9, Errors). Error payloads never include data values (Architecture §15).

**State and disposal**

25. A chart is in one of the states `active` or `disposed`. FEAT-007 adds `context-lost`.
26. Disposal is idempotent and runs in this order (Architecture §8, Lifecycle rules):
    1. stop the render loop;
    2. dispose plugins (FEAT-005), and through them renderers, transforms and GPU resources;
    3. release series stores;
    4. remove every node the chart added to the shadow root, including its styles;
    5. disconnect the `ResizeObserver`;
    6. drop all event listeners.
27. After disposal, a new chart can be created on the same host element and works normally.

## 6. Acceptance criteria

**Happy path**
- **Given** an empty host element sized 600 × 400 **When** a chart is created with default padding **Then** the shadow root holds the SVG overlay, event surface and HTML overlay. The event surface's box is at left 45, top 10, width 545, height 370. No GPU canvas exists yet.
- **Given** a chart **When** `update()` is called 50 times within one task **Then** exactly one frame runs, and exactly one `frame` event is emitted.
- **Given** a chart **When** a frame runs **Then** the `frame` event payload includes the frame's timestamp and its duration.
- **Given** a chart whose host is resized from 600 to 800 pixels wide **When** the browser reports the size change **Then** the event surface widens to match, plugins receive the resize signal, and one frame runs. No `window` resize listener is involved.
- **Given** a chart **When** padding changes to 30 on every side **Then** the event surface moves to the new plot area, and one frame runs.
- **Given** a chart with a pixel-ratio option of 1 on a display whose `devicePixelRatio` is 2 **When** the chart mounts **Then** the chart uses a ratio of 1.

**Series**
- **Given** a chart **When** a series with id `loss` and a columns store is added **Then** a `datachange` event identifies `loss` as added, and the next frame syncs the full store.
- **Given** a synced series **When** 100 points are appended through the series API **Then** the next frame syncs only those 100 points, and a `datachange` event identifies the append.
- **Given** a synced series **When** its colour changes **Then** the store's revision is unchanged, no data change is announced, plugins are told about a style change, and one frame runs.
- **Given** two series **When** the first is removed **Then** a `datachange` event identifies the removal, and every resource that cached that series is released.
- **Given** a series **When** its data is replaced **Then** only that series is fully re-synced on the next frame, and the other series receive no sync work.
- **Given** a frame has run **When** the stores are inspected **Then** their pending changes are acknowledged, reading zero.

**Errors and validation**
- **Given** a development build and a disposed chart **When** `update()` is called **Then** `ChartGLError` with code `CHART_DISPOSED` is thrown.
- **Given** a production build and a disposed chart **When** `update()` is called **Then** nothing happens and nothing is thrown.
- **Given** a series API call with invalid data, such as columns of unequal length **When** it's made **Then** `ChartGLError('INVALID_DATA')` from FEAT-002 propagates, and the chart's existing series are unchanged.
- **Given** a listener on `error` **When** a runtime failure is reported **Then** the listener receives a `ChartGLError` whose message names the series or plugin but contains no data values.

**Disposal**
- **Given** a chart with series and pending frames **When** it's disposed **Then** no frame runs afterwards, the shadow root contains none of the nodes or styles the chart added, and the `ResizeObserver` is disconnected.
- **Given** a disposed chart **When** dispose is called again **Then** nothing happens, and nothing is thrown.
- **Given** a host whose chart was disposed **When** a new chart is created on the same host **Then** it reuses the existing shadow root and renders normally, with no duplicated surfaces or styles.

**Import safety**
- **Given** a server-side (Node) environment with no `window` or `document` **When** the core module is imported **Then** the import succeeds without touching browser globals.

## 7. Developer experience

- `update()` is safe to call as often as convenient: after every append, in a loop, from several sources. The cost is one frame.
- Style changes (colour, name, visibility) are cheap by construction. The docs for this belong to FEAT-015's Concepts pages.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/core/`:
  - host and shadow-root setup, style injection;
  - the SVG overlay, event surface and HTML overlay, plus the ordering slot the GPU canvas (FEAT-007) is inserted into;
  - padding, background and pixel-ratio options;
  - `ResizeObserver`;
  - the render loop and frame sequencing, with hook points for FEAT-005/006/007;
  - the `frame` event with timing;
  - the series registry and series API;
  - the `datachange` event and style-change notification;
  - the typed event map and `on`/`off`;
  - the `error` channel;
  - chart state and disposal.
- `ChartGLError` gains the provisional code `CHART_DISPOSED`. The class itself comes from FEAT-002.
- **Public surface:** the core class is not exported. Only the React entry point is a supported product (Architecture §3). The types this feature defines, such as the series definition, the series API, the event map and payloads, and the core options, are exported through FEAT-005 (plugin context) and FEAT-009 (handle).
- TSDoc on every exported type and option, with defaults. The Concepts pages are FEAT-015's.
- **Unit tests (Vitest, DOM environment), required by AD-011:**
  - render-loop coalescing, with a controllable animation-frame clock;
  - frame step order;
  - `frame` payload;
  - resize via a mocked `ResizeObserver`;
  - padding relayout;
  - series add, remove, replace, append and style, and which notifications each produces;
  - acknowledgement of pending changes after a frame;
  - dispose order and DOM cleanup;
  - re-create on the same host;
  - `update()` after dispose in both build modes;
  - module import with no browser globals.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

The core isn't exported directly. These are the capabilities it gives FEAT-009's `ChartGLHandle` and FEAT-005's `PluginContext`. Identifiers are the implementer's call unless Architecture names them.

| Capability | Behaviour | Defaults |
|---|---|---|
| `update()` | Request one coalesced frame | — |
| `resize()` | Force a re-measure | — |
| Series API | Add, remove, replace data, append, prepend, trim, set style (name, colour, visible) by series id | Visible by default. Colour from the theme palette if absent |
| Events `on`/`off` | Typed subscription to the Architecture §9 event map | — |
| `frame` event | Timestamp and frame duration | — |
| `datachange` event | Series id and change kind | — |
| `error` event | `ChartGLError` with code | — |
| Options | Padding, background colour, pixel ratio | Padding 10/10/20/45 (top/right/bottom/left — assumption, from time-chart). Background transparent. Pixel ratio = `devicePixelRatio` at mount |
| Error code | `CHART_DISPOSED` (provisional) | — |

## 11. Data requirements

- Series hold FEAT-002 stores (Architecture §8). The registry owns each series' store for the series' lifetime.
- Nothing is persisted (Architecture §10).

## 12. Security requirements

- Colours (background, series) are applied through CSSOM properties, never string-built `style` attributes (Architecture §11).
- The core inserts no consumer-supplied strings into the DOM. Series names are only stored here. Plugins that display them render them as text (Architecture §11).
- Error and event payloads identify series and plugins but never carry data values (Architecture §15).
- No unconditional console output. Development diagnostics are guarded by `process.env.NODE_ENV` (Architecture §11).

## 13. Performance requirements

- One frame per animation frame, however many `update()` calls (Architecture §12).
- Streaming an append of k points does O(k) sync work and triggers no full re-sync (Architecture §4, Streaming).
- Style changes do no data work (Architecture §10, Caching).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| `update()` or a series call after dispose | Development: `ChartGLError('CHART_DISPOSED')`. Production: no-op |
| Invalid data through the series API | `ChartGLError('INVALID_DATA')` from FEAT-002. Registry unchanged |
| Adding a series whose id already exists | See open question |
| Host element detached from the document while the chart is alive | No frames are produced while it has no size (see open question on zero size). Disposal still cleans up |

## 15. Edge cases

- **Zero-size host.** For example, a parent with no height: see open question. The chart must not throw.
- **Dispose and re-create on the same host,** as React StrictMode does: no duplicated nodes, styles or observers.
- **Many `update()` calls from a streaming loop inside one frame:** one frame.
- **A series added and removed before any frame runs:** no sync work, and no leaked store references.

## 16. Dependencies

- **FEAT-002** — hard. Series hold FEAT-002 stores, and each frame syncs and acknowledges their pending changes. `ChartGLError` is defined there.
- **FEAT-001** — hard, transitively: workspace, lint boundaries, Vitest.

## 17. Out of scope

- Plugin installation, the plugin context, `hitTest`/`legendItems` contracts and the hover pipeline (FEAT-005).
- Viewport, scales, modes and coordinate systems (FEAT-006).
- The GPU canvas, the WebGL context, context loss and the `context-lost` state (FEAT-007).
- Theme resolution and the categorical palette itself (FEAT-008). This feature only uses the palette for default series colours.
- The React component and the handle (FEAT-009).
- Re-resolving the pixel ratio when the window moves between displays (open question).

## 18. Test scenarios

- Coalescing: many `update()` calls → one frame; calls across frames → one frame each.
- Frame step order observed through stub hooks: sync, then viewport, then plugin frame hooks, then acknowledge.
- `frame` event payload contents.
- Resize via the observer and via `resize()`. No `window` listener is registered.
- Padding change relayouts the event surface. Default padding values.
- Series lifecycle: add, append, prepend, trim, replace, style change, remove, and the notifications each produces.
- Dispose with pending frames, double dispose, and re-create on the same host.
- `update()` after dispose in development and production modes.
- Importing the module with no browser globals.

## 19. Definition of done

- [ ] Functional requirements 1–27 implemented
- [ ] Acceptance criteria all satisfied
- [ ] Unit tests written and passing in CI (AD-011)
- [ ] TSDoc on every exported type and option, with defaults
- [ ] Lint (boundaries §7, raw-HTML sinks §11) and typecheck pass
- [ ] Everything created is released on dispose; re-create on the same host verified
- [ ] No `window`/`document` access at module load
- [ ] Legacy content-box `paddingTop`/`paddingRight` defect not reproduced

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Adding a series whose id already exists: reject with `INVALID_DATA` (proposal), or replace the existing series? | No. The proposal is implemented unless the user decides otherwise | User |
| Zero-size host: skip rendering until the host has a size (proposal), or render at zero size? | No. The proposal is implemented unless decided otherwise. FEAT-009 adds a development warning for zero height | User |
| Should the pixel ratio be re-resolved when `devicePixelRatio` changes at runtime, for example a window dragged to another display? time-chart didn't | No | User decision; without it, the ratio is fixed at mount |
| Is `CHART_DISPOSED` the right new code, or should post-dispose calls use an existing code? | No | Implementer proposes it; Architect confirms in Architecture §9's code list |
