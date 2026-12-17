---
id: FEAT-007
title: GPU layer and context-loss recovery
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-007 — GPU layer and context-loss recovery

## 1. Summary

This feature adds the chart's WebGL2 surface. A WebGL2 canvas and context are created the first time a plugin asks for GPU access, and never otherwise. The feature keeps a record of every GPU resource plugins allocate, and handles the two GPU failure modes:

- **WebGL2 unavailable:** reported as a typed error.
- **Context lost:** the chart enters a `context-lost` state and rebuilds everything from the CPU data stores when the browser restores the context.

GPU renderers (line, area, rect, point, heatmap) all build on it, and SVG-only charts never pay its cost.

## 2. User story

> As an **application developer**, I want GPU charts to recover by themselves when the browser drops their WebGL context, and to tell me clearly when WebGL2 isn't available, so that a dashboard keeps working after a driver reset or with many charts on one page.

## 3. Context

- **Governing architecture:** AD-007 (hybrid rendering, lazy GL), AD-008 (one context per GPU chart, context-loss recovery), Architecture §5 ("GPU failure is a first-class state"), §10 (CPU stores authoritative; lifecycle), §11 (resource exhaustion), §12 (context limit), §15 (`debugWebGL`).
- **Refactors legacy code:**
  - `time-chart/chart/src/core/canvasLayer.ts`. It creates the canvas eagerly in the core constructor and throws a plain `Error` when `getContext('webgl2')` fails. It clears to `backgroundColor`, which defaults to transparent. It sizes the backing store to host size × `pixelRatio`, and insets `gl.viewport` by the `renderPadding*` options. On dispose it removes the canvas, sets it to 0×0 and calls `WEBGL_lose_context.loseContext()`. It does nothing about context loss.
  - `time-chart/chart/src/plugins/webGLUtils.ts` (`LinkedWebGLProgram`, `createShader`) becomes `chart-gl/src/gl/`. It checks shader compile and link status only when `debug` is true. The extraction map marks it "Keep" (Architecture §7).
  - Both legacy React wrappers, `chart.tsx` and `nucleotide-chart.tsx`, set the render padding equal to the chart padding. That keeps GPU marks off the axes; see requirement 5.
- **Builds on:**
  - FEAT-004 for the host, the layer stack, the render loop, chart states and dispose order.
  - FEAT-005 for the plugin context through which plugins ask for GPU access, and for the install-failure path.
- **Consumers:** every GPU renderer (FEAT-010, 017, 019, 023, 027), and FEAT-008, whose LUT textures are GPU resources.

## 5. Functional requirements

**Lazy creation**

1. No canvas and no WebGL context exist until a plugin first asks for GPU access through the plugin context. A chart whose plugins never ask (pie, radar, nucleotide logo, decoration-only charts) never creates either (AD-007).
2. On the first request the GL canvas is added to the shadow root beneath the SVG overlay, the HTML overlay and the event surface (Architecture §5). Every later request on the same chart gets the same context.
3. If WebGL2 can't be obtained, the request fails with `ChartGLError('WEBGL2_UNAVAILABLE')`:
   - the error is reported through the `error` event;
   - the requesting plugin is not installed;
   - the chart stays `active` for its non-GPU plugins;
   - no further context creation is attempted for that chart.
   
   What the React component shows in that case is owned by FEAT-009.

**Drawing surface**

4. The canvas backing store equals the host size × the chart's pixel ratio (FEAT-004). It is resized on every host resize and whenever the pixel-ratio option changes.
5. GPU drawing is confined to the plot area: marks never draw over the padding where axes and labels sit. *Assumption:* this matches what both legacy React wrappers configured, even though the legacy core defaulted to drawing over the padding (`renderPadding* = 0`).
6. In each frame where the chart draws, the GL layer clears once to the chart background before any GPU-drawing plugin draws. Plugins then draw in plugin-array order (FEAT-005). The background comes from FEAT-004's option and FEAT-008's theme; the legacy default is transparent.

**GPU access for plugins**

7. The plugin context gives a plugin:
   - the WebGL2 context;
   - a way to register the GPU resources it allocates (programs, buffers, textures, vertex arrays) so the chart can account for them and release them;
   - a rebuild hook that runs after a context restore.
   
   Built-in and third-party plugins get the same access (AD-004).
8. The plugin context exposes the device limits renderers need to check sizes *before* allocating, at least the maximum texture size. A renderer whose input exceeds a limit reports `ChartGLError('DATA_TOO_LARGE')` and allocates nothing (Architecture §11).
9. When the GPU rejects an allocation, the outcome is `DATA_TOO_LARGE` or the handled context-loss path below. It is never an unhandled exception or a frozen tab (Architecture §11).
10. Shader and program helpers (compile, link, uniform lookup, texture and buffer creation) live in `gl/`, carried over from `webGLUtils.ts`. Whether they are also a public export is open question 3. Until it's answered they are internal, consistent with the export list in Architecture §9.

**Context loss and restore**

11. When the browser fires `webglcontextlost`:
    - the chart's state becomes `context-lost` (§8 Chart.state);
    - the chart emits `contextlost`;
    - it reports `ChartGLError('CONTEXT_LOST')` through the `error` event;
    - GPU drawing stops.
    
    The chart keeps the context restorable.
12. While `context-lost`:
    - data operations (append, prepend, trim, replace, style changes) keep working against the CPU stores, which stay authoritative (Architecture §10);
    - `update()` calls are accepted;
    - non-GPU plugins keep rendering.
13. When the browser fires `webglcontextrestored`:
    - every registered rebuild hook runs, and each GPU consumer recreates its resources from the current CPU stores and options;
    - the state returns to `active`;
    - the chart emits `contextrestored`;
    - one redraw follows.
    
    Data appended during the loss is visible after the restore.
14. If the context is never restored, the chart stays in `context-lost` indefinitely without errors or retries beyond the first report (open question 1).

**Diagnostics**

15. A `debugWebGL` chart option, kept from time-chart and off by default, turns on two checks (Architecture §15):
    - shader compile and link status, with the shader log, on every program;
    - `gl.getError()` after each frame.
    
    Failures are reported through the `error` event as a `ChartGLError` carrying the log text. The code is `WEBGL_ERROR`, provisional and added by this feature. Diagnostics never write to the console unconditionally.

**Dispose**

16. Disposing the chart, after its plugins are disposed (FEAT-004 dispose order):
    - deletes any GPU resources still registered;
    - removes the canvas;
    - sets the canvas to 0×0;
    - releases the context with `WEBGL_lose_context`, as legacy `canvasLayer.ts` did.
    
    Disposing a chart that never created a context does no GL work. Disposing while `context-lost` completes without error.

## 6. Acceptance criteria

**Happy path**
- **Given** a chart whose only plugins are SVG-based **When** it mounts and renders **Then** its shadow root contains no canvas and no WebGL context exists for it.
- **Given** a chart with one GPU-drawing plugin **When** the plugin is installed **Then** one canvas exists in the shadow root, beneath the SVG overlay, the HTML overlay and the event surface.
- **Given** two GPU-drawing plugins on one chart **When** both are installed **Then** they receive the same WebGL2 context, and exactly one canvas exists.
- **Given** a host 400 × 300 CSS px with pixel ratio 2 **When** the GL layer is created **Then** the canvas backing store is 800 × 600.
- **Given** that host **When** it is resized to 500 × 300 **Then** the backing store becomes 1000 × 600 on the next frame.
- **Given** a chart with padding and a GPU plugin that fills its whole clip space **When** it renders **Then** nothing is drawn inside the padding.

**Context loss and restore**
- **Given** a rendered GPU chart **When** `WEBGL_lose_context.loseContext()` is called on its context **Then** the chart state is `context-lost`, a `contextlost` event fires, and an `error` event with code `CONTEXT_LOST` fires.
- **Given** a chart in `context-lost` **When** 1,000 points are appended to a series **Then** no exception is thrown and the store holds the points.
- **Given** a chart in `context-lost` **When** `update()` is called **Then** no exception is thrown.
- **Given** a chart in `context-lost` with points appended during the loss **When** `restoreContext()` is called **Then**:
  - every registered rebuild hook runs;
  - the state is `active`;
  - a `contextrestored` event fires;
  - the next frame shows all data, including the points appended during the loss.
- **Given** a chart in `context-lost` with an SVG decoration installed **When** the viewport changes **Then** the SVG decoration still updates.

**Validation and limits**
- **Given** a renderer asked to allocate a texture larger than the reported maximum texture size **When** it checks the limit **Then** it reports `DATA_TOO_LARGE`, allocates nothing, and the chart keeps rendering its other plugins.

**Errors**
- **Given** a browser where `getContext('webgl2')` returns null **When** a plugin asks for GPU access **Then**:
  - an `error` event with code `WEBGL2_UNAVAILABLE` fires;
  - that plugin is not installed;
  - other plugins still install;
  - the chart state is `active`.
- **Given** a chart that already reported `WEBGL2_UNAVAILABLE` **When** a second plugin asks for GPU access **Then** creation is not attempted again, and the request fails with the same code.
- **Given** `debugWebGL` on **When** a plugin compiles a shader with a syntax error **Then** an `error` event fires whose error carries the shader compile log.
- **Given** `debugWebGL` off, in a production build **When** charts render **Then** nothing is written to the console.

**Dispose**
- **Given** a GPU chart **When** it is disposed **Then**:
  - its registered resources are deleted;
  - the canvas is removed from the shadow root;
  - the canvas size is 0×0;
  - the context has been released with `WEBGL_lose_context`.
- **Given** a chart that never created a context **When** it is disposed **Then** no WebGL call is made.
- **Given** a chart in `context-lost` **When** it is disposed **Then** dispose completes without throwing.

## 7. User experience

End users see uninterrupted charts. After a GPU driver reset or a browser context eviction, the chart redraws the same picture once the browser restores the context. Developers get typed errors and events (`contextlost`, `contextrestored`, `error`) to route into their own monitoring (Architecture §15). The narrative on context loss and the per-page context limit belongs to the FEAT-015 Concepts pages.

## 8. Frontend scope

All of this is client-side library code, implemented by the Frontend Expert.

- **`chart-gl/src/core/`:**
  - lazy creation of the GL layer from the first plugin-context request;
  - its position in the layer stack;
  - backing-store sizing and plot-area confinement;
  - the per-frame clear;
  - the chart state machine (`active` ↔ `context-lost`, then `disposed`);
  - context-loss and restore handling;
  - the resource registry and rebuild-hook dispatch;
  - dispose.
  
  Refactor this from `core/canvasLayer.ts`.
- **`chart-gl/src/gl/`:** program, shader, texture and buffer helpers carried over from `plugins/webGLUtils.ts`, plus limit queries.
- **`core/plugin-api`:** GPU access, resource registration, the rebuild hook and the limits, all through the public plugin context (AD-004).
- **Errors:**
  - `WEBGL2_UNAVAILABLE`, `CONTEXT_LOST`, `DATA_TOO_LARGE` (Architecture §9);
  - provisional `WEBGL_ERROR` for `debugWebGL` reports.
- **Events:** `contextlost`, `contextrestored`.
- **Tests:**
  - Unit tests are mandatory for the `core/` parts (AD-011), against a stubbed WebGL2 context: lazy creation, single context per chart, the unavailable path, state transitions, rebuild-hook dispatch, data operations during loss, and dispose order.
  - The `gl/` helpers follow the team default: no automated tests unless asked.
  - GPU behaviour is checked by hand through the docs examples (Architecture §14).
- TSDoc on every public type and method.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **Plugin context additions:**
  - request the WebGL2 context (this creates it lazily);
  - register and release GPU resources;
  - a rebuild hook called after a restore;
  - device-limit queries.
- **Chart option:** `debugWebGL` (boolean, default `false`).
- **Chart state:** `context-lost` is added to `active | disposed` (§8).
- **Events:** `contextlost`, `contextrestored`, plus `error` reports.
- **Error codes:**
  - `WEBGL2_UNAVAILABLE`, `CONTEXT_LOST`, `DATA_TOO_LARGE` (Architecture §9);
  - `WEBGL_ERROR` (provisional, new: `debugWebGL` compile, link and frame errors).

## 11. Data requirements

GPU resources are caches of CPU stores and are never the source of truth (§10). The rebuild after a restore reads each store's *full* current contents, whatever deltas are pending. The renderers own that logic; this feature guarantees the hook runs and the stores are intact.

## 12. Security requirements

- Size checks run before allocation. Oversized input fails with `DATA_TOO_LARGE` instead of exhausting GPU memory or freezing the tab (Architecture §11).
- Shaders are fixed strings compiled by WebGL. No `eval` or `new Function` is used, so the code stays compatible with the team CSP (Architecture §11).
- Error messages carry shader logs and plugin identity, never data values (Architecture §15).

## 13. Performance requirements

- `debugWebGL` checks run only when the option is on. `getError()` forces a GPU sync, so it must never run per frame by default.
- Charts that create no context do not count against the browser's live-context cap, which is about 16 in Chromium (Architecture §12).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| WebGL2 unavailable | `WEBGL2_UNAVAILABLE` reported once. The requesting plugin isn't installed; the rest of the chart works. ChartGL shows its fallback (FEAT-009) |
| Context lost: driver reset, or the per-page context cap evicts this chart | State `context-lost`; `contextlost` event; `CONTEXT_LOST` reported; data operations keep working |
| Context restored | Resources rebuilt from the stores; `contextrestored` event; one redraw |
| Context never restored | Stays `context-lost`; no retries, no repeated errors |
| Allocation exceeds a device limit | `DATA_TOO_LARGE` before allocating; the other plugins keep rendering |
| GPU rejects an allocation | `DATA_TOO_LARGE` or the context-loss path; never a hang |
| Shader compile or link failure with `debugWebGL` on | `WEBGL_ERROR` carrying the log |

## 15. Edge cases

- More than about 16 GPU charts live on one page: the oldest contexts are lost and each recovers when the browser allows (AD-008). Whether to warn is open question 2.
- A context loss during the very first frame, before every plugin has drawn.
- A context loss and restore that both happen between two frames.
- The pixel-ratio option changes while `context-lost`: the backing store is resized on restore.
- A plugin that asks for GPU access after the chart reported `WEBGL2_UNAVAILABLE` (requirement 3).
- A plugin removed at runtime: its registered resources are released immediately, not at chart dispose.

## 16. Dependencies

- **FEAT-005** — hard. GPU access, resource registration and the rebuild hook are offered through the plugin context, and a failed GPU request uses the plugin-install failure path.
- **FEAT-004** — hard. The layer stack, host resizing, pixel ratio, the render-loop frame, chart states and dispose order come from the chart host.
- **Existing** `time-chart/chart/src/core/canvasLayer.ts` and `plugins/webGLUtils.ts` — refactored and kept, respectively.

## 17. Out of scope

- A shared WebGL context across charts (AD-008, the next step named in §12).
- A WebGL1 or Canvas2D fallback (Architecture §3).
- Any renderer: FEAT-010, 017, 019, 023, 027.
- LUT textures for palettes and colormaps: FEAT-008.
- The visible fallback content in React: FEAT-009.
- Tracking `devicePixelRatio` changes after mount. Pixel ratio is resolved at mount, with an option override (FEAT-004).

## 18. Test scenarios

- With a stubbed GL: no context for SVG-only plugin sets; exactly one context across several GPU plugins.
- A stubbed `getContext` returning null: the unavailable path, other plugins installing, no second attempt.
- Simulated `webglcontextlost` / `webglcontextrestored` events: state transitions, event order, rebuild hooks called once each, and data operations accepted during the loss.
- Manual, in a browser, through a docs example: `WEBGL_lose_context.loseContext()` then `restoreContext()` on a line chart (once FEAT-010 exists), with data appended between the two calls.
- The `DATA_TOO_LARGE` path, with the limit stubbed small.
- Dispose with and without a context, and dispose while `context-lost`.
- `debugWebGL` with a broken shader reports the log. With it off, no getError calls appear in a frame.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied
- [ ] Unit tests for the `core/` state machine, lazy creation and the rebuild dispatch, against a stubbed GL (AD-011). The `gl/` helpers follow the team default: no automated tests unless asked
- [ ] TSDoc on every new public type and method, appearing in the generated API reference
- [ ] Import boundaries pass lint: `gl/` imports only `data/`; plugins reach the GPU only through `core/plugin-api` (Architecture §7)
- [ ] Everything created is released on dispose and on plugin removal: resources, canvas, context, listeners
- [ ] Diagnostics wrapped in development checks or gated by `debugWebGL`; no unconditional console output
- [ ] Context-loss recovery verified by hand in Chrome, Firefox and Safari ≥ 15 (Architecture §4 browser support)

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| 1. If the browser never restores a lost context, should the chart do anything beyond staying `context-lost`, for example offer an API to recreate the chart? | No. Stay `context-lost` and document it | User |
| 2. Should the library warn in development when a page has more live GPU charts than the browser cap of about 16 in Chromium? A precise count isn't observable across libraries on one page. | No | User |
| 3. Should the `gl/` helpers (program, texture, buffer) be exported for custom-renderer authors, or stay internal while custom plugins use the raw context? Architecture §9's export list doesn't include them. | No. Keep them internal | User or Architect |
| 4. Can `debugWebGL` be enabled in production builds, for diagnosing user reports, or is it stripped with the other development diagnostics? | No. Implement it as a runtime option that works in both builds and document the cost | User |
