---
id: FEAT-012
title: Zoom and pan
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-012 — Zoom and pan

## 1. Summary

Two interaction plugins for Cartesian charts:

- `chartZoom` — zooms with Ctrl/⌘ + wheel, trackpad pinch and two-finger touch pinch;
- `chartPan` — pans with a mouse drag or a one-finger touch drag.

They are refactored from time-chart's single `chartZoom`, split along the line Architecture §7 draws. Neither plugin touches a scale directly: both ask the viewport for a new domain, and the viewport applies its constraints (AD-005).

## 2. User story

> As an **end user**, I want to zoom into a region of a dense chart and drag it around, so that **I can inspect detail in millions of points without the page lagging**.
>
> As an **application developer**, I want to add `chartZoom()` and `chartPan()` independently, so that **I can offer only the interactions my product needs**.

## 3. Context

- **Extraction (Architecture §7):**
  - `time-chart/chart/src/chartZoom/` (`index.ts`, `wheel.ts`, `mouse.ts`, `touch.ts`, `utils.ts`, `options.ts`) and `plugins/chartZoom.ts` are refactored into `plugins/chart-zoom` and `plugins/chart-pan`.
  - "Wheel and pinch go to zoom; drag and touch pan go to pan; both write only through the viewport" (AD-005).
  - The domain clamping in legacy `applyNewDomain` (extent limits, bounds, no reversed domain) moves to the viewport's constraints (FEAT-006).
- **Legacy behaviour kept:**
  - `wheel.ts`:
    - the wheel is handled only while Ctrl or Meta is held; otherwise the page scrolls normally;
    - Ctrl/Meta + wheel zooms the x axis by `deltaX + deltaY`;
    - with Alt also held, x zooms by `deltaX` and y by `deltaY`, independently;
    - Shift multiplies the speed ×5;
    - the zoom is anchored at the pointer;
    - line-mode deltas are ×30 and page-mode deltas ×400;
    - the zoom factor is 0.002 per delta unit, clamped to 0.5 per event.
  - `mouse.ts`: a pointer-based mouse drag pans, by default with any button (`panMouseButtons = 1 | 2 | 4`); the pointer is captured during the drag; the cursor shows `grabbing`; text selection is disabled on the event surface.
  - `touch.ts`:
    - touches below `touchMinPoints` (default 1) are ignored;
    - a pinch zooms along its *major direction*: the axis along which the fingers are more spread when the gesture starts;
    - the domain is fitted so the data under each finger stays under that finger;
    - the browser's `touch-action` is set so native page scrolling continues in a direction the chart cannot move.
  - `plugins/chartZoom.ts`: any zoom or pan stops auto-ranging and real-time following (`xRange`/`yRange` set to `null`, `realTime = false`).
  - Legacy option `autoRange` (default true) bounded pan and zoom to the union of the data extent and the current domain (see §20).
  - Only the axes given options (`x`, `y`) were zoomable.
- **Governing architecture:** AD-005 (viewport is the single domain writer), AD-009 (Cartesian only; polar charts have no zoom/pan), §9 (factory naming, `update(options)`, coordinates), §4 (60 fps target).
- **Builds on:** viewport requests, modes and constraints (FEAT-006); event surface (FEAT-004); plugin context with AbortSignal-released listeners (FEAT-005); `ChartGL` and the handle's `viewport.reset()` (FEAT-009). Verified on a line chart (FEAT-010).

## 5. Functional requirements

**chartZoom**

1. `chartZoom(options?)` is an interaction plugin supporting only Cartesian coordinates. Installing it on a polar chart is rejected per FEAT-006.
2. Wheel input over the plot area zooms only while Ctrl or Meta is held. When neither is held, the event is left alone and the page scrolls.
3. A handled wheel event does not scroll or zoom the page.
4. Ctrl/Meta + wheel zooms the x axis about the pointer's x position.
5. Ctrl/Meta + Alt + wheel zooms x by the horizontal delta and y by the vertical delta, each about the pointer position.
6. Holding Shift multiplies the zoom speed ×5.
7. Wheel deltas are normalised by delta mode (line ×30, page ×400), scaled by 0.002 per unit, and clamped to a factor of 0.5 per event (legacy values).
8. Trackpad pinch gestures, which browsers deliver as wheel events with Ctrl set, zoom the same way as FR 4.
9. A two-finger touch pinch zooms along the gesture's major direction and keeps the data under each finger under that finger.
10. Each axis can be enabled or disabled for zooming. Wheel zoom and touch zoom can each be switched off (legacy `enableWheelZoom`, `enableTouchZoom`, both default on).

**chartPan**

11. `chartPan(options?)` is an interaction plugin supporting only Cartesian coordinates. Installing it on a polar chart is rejected per FEAT-006.
12. A mouse drag that starts over the plot area, with one of the configured buttons (legacy default: any button), pans the enabled axes so the data under the pointer follows it. The pointer is captured for the duration of the drag, and the cursor shows a grabbing state while dragging.
13. A touch drag with at least the configured minimum number of touches (default 1) pans the same way. Pinches are left to `chartZoom`.
14. Each axis can be enabled or disabled for panning.
15. A drag that another plugin has claimed does not pan. Examples: a range-handle grip that captures the pointer (FEAT-033), or a modifier-key drag used by a selection plugin (FEAT-024, FEAT-032, FEAT-035). `chartPan` claims its drags through FEAT-005's gesture-claiming mechanism (FEAT-005 FR-27–30). Its default activation condition is a drag with any mouse button (legacy), or one touch point. *Assumption:* only when no modifier key (Shift, Alt, Ctrl, Meta) is held, so modified drags stay free for other plugins (§20).

**Both**

16. Neither plugin changes a scale or domain directly. Each submits a viewport request (FEAT-006). The viewport applies min/max domain, min/max extent and aspect-lock constraints, and refuses reversed domains.
17. A request the viewport fully clamps away (e.g. zooming in past the minimum extent) produces no `viewportchange`.
18. The first zoom or pan interaction switches both axes from `auto` or `follow` to `fixed`, so streamed data no longer re-fits or scrolls the view. This is legacy behaviour (`plugins/chartZoom.ts` clears both ranges and sets `realTime = false`), adopted by FEAT-006. The developer restores the initial modes and domain with the handle's `viewport.reset()`.
19. Every frame that changes the domain emits exactly one `viewportchange` (FEAT-006). Many wheel or pointer events within a frame are coalesced into one redraw (FEAT-004).
20. Both plugins support `update(options)`, so toggling an axis or gesture through the `plugins` prop takes effect without reinstalling.
21. On dispose, every listener and every style change on the event surface (cursor, touch-action, user-select) is released or restored.

## 6. Acceptance criteria

**Zoom**
- **Given** a line chart with `chartZoom()` **When** the user scrolls the wheel over the plot without modifiers **Then** the page scrolls and the chart's domain does not change.
- **Given** the same chart **When** the user holds Ctrl (or ⌘ on macOS) and scrolls up over a point **Then** the x domain narrows around that point, the data under the pointer stays under it, and the browser page does not zoom.
- **Given** both axes enabled **When** the user holds Ctrl + Alt and scrolls vertically **Then** only the y domain changes, and scrolling horizontally changes only the x domain.
- **Given** Ctrl + wheel zooming **When** Shift is also held **Then** the same wheel movement zooms five times as much.
- **Given** a trackpad **When** the user pinches over the plot **Then** the chart zooms about the pinch point, and the page does not zoom.
- **Given** a touch device **When** the user pinches horizontally over the plot **Then** the x domain zooms, the data under each finger stays under that finger, and the y domain is unchanged.
- **Given** wheel zoom switched off **When** the user Ctrl + scrolls **Then** the chart does not zoom, and the browser's default handling applies.

**Pan**
- **Given** a line chart with `chartPan()` **When** the user drags left across the plot with the mouse **Then** the data moves left with the pointer, the cursor shows a grabbing state during the drag, and on release the cursor returns to normal.
- **Given** a drag in progress **When** the pointer leaves the chart without being released **Then** panning continues to follow the pointer until release (pointer capture).
- **Given** a touch device **When** the user drags one finger across the plot **Then** the chart pans.
- **Given** panning disabled on the y axis **When** the user drags diagonally **Then** only the x domain changes.

**Constraints and modes**
- **Given** a viewport with a minimum x extent **When** the user keeps zooming in **Then** zooming stops at that extent, and no further `viewportchange` events fire.
- **Given** a viewport with min/max x domain bounds **When** the user pans past a bound **Then** the domain stops at the bound.
- **Given** an auto-ranged chart that is streaming data **When** the user zooms once **Then** both axes are in `fixed` mode, and new data no longer changes the domain.
- **Given** a streaming chart in `follow` mode **When** the user pans back in time **Then** the viewport stays where the user left it while new points keep arriving.
- **Given** either state **When** the developer calls `viewport.reset()` on the handle **Then** the initial view and modes are restored (auto-fit, or following, again).
- **Given** a chart with `onViewportChange` **When** the user drags continuously for one second **Then** at most one `viewportchange` is emitted per frame, and the host component does not re-render because of the library.

**Coexistence**
- **Given** `chartPan()` and `chartRangeHandle()` **When** the user drags a range-handle grip **Then** the handle moves and the chart does not pan.

**Errors**
- **Given** a development build **When** `chartZoom()` or `chartPan()` is installed on a pie chart **Then** installation throws, naming the plugin and the unsupported coordinate system.
- **Given** the same configuration in production **Then** the plugin is skipped and the error is reported via `onError`.

**Lifecycle**
- **Given** a mounted chart with both plugins **When** they are removed from the `plugins` prop **Then** wheel, drag and touch no longer affect the chart, the page scrolls normally over it, and the event surface's cursor, touch-action and user-select are restored.

## 7. User experience

- Plain scrolling over a chart scrolls the page, so a page full of charts stays scrollable.
- Ctrl/⌘ + scroll or a trackpad pinch zooms smoothly around the pointer.
- Dragging grabs and moves the chart, with a grabbing cursor.
- On touch screens, one finger pans and two fingers pinch-zoom. When the chart cannot move further in a direction, the page scrolls instead.
- There is no on-screen control. A host app that wants a "reset zoom" button calls `viewport.reset()` on the handle; the docs show how (Architecture §3, no UI-kit widgets).
- Zoom and pan are gestures, not focusable controls, so there is no keyboard equivalent in v1 (accessibility baseline).

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/plugins/chart-zoom/` and `plugins/chart-pan/`. They are self-contained, use `core/plugin-api` only, and do not import each other (Architecture §7).
- **Zoom:**
  - wheel handling with the legacy modifier semantics, speed constants, clamps and delta-mode normalisation, on a non-passive listener so a handled event can cancel page zoom;
  - two-finger pinch with major-direction detection and the per-finger fit from legacy `touch.ts`;
  - per-axis and per-gesture enable options.
- **Pan:**
  - pointer-based mouse drag with a button filter and pointer capture;
  - one-finger touch drag with a minimum-touches option;
  - cursor feedback;
  - claiming drags through FEAT-005's gesture-claiming mechanism, with the default activation condition in FR 15.
- **Touch-action management**, so the page keeps native scrolling in directions the chart cannot move (legacy `syncTouchAction`). Both plugins affect the event surface's `touch-action`, so the result must be consistent whichever plugins are installed.
- **All writes are viewport requests.** No constraint logic is duplicated in the plugins (AD-005).
- **Cleanup:** listeners are registered through the plugin context's AbortSignal; event-surface styles are restored on dispose.
- **Public exports:** `chartZoom`, `chartPan` and their option types, with TSDoc.
- **Docs pages:** **Plugins → chartZoom** and **Plugins → chartPan**, with live examples on a large line chart. They include a host-built "Reset zoom" button that calls `viewport.reset()`, and state the modifier-key behaviour and the WebGL-free nature of the gestures.
- No automated tests are required for `plugins/` (AD-011 team default). Verification is manual, through the docs examples, on mouse, trackpad and touch.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`chartZoom(options?)`** — `plugins/chart-zoom`. Configurable:
  - axes enabled, x and y (default: see §20);
  - wheel zoom (default on);
  - touch pinch zoom (default on).

  Speed constants are internal. Implements `update(options)`.
- **`chartPan(options?)`** — `plugins/chart-pan`. Configurable:
  - axes enabled, x and y (default: see §20);
  - mouse buttons that start a pan (legacy default: any);
  - minimum touch points for a touch pan (default 1).

  Implements `update(options)`.
- Neither exposes a runtime `api` or emits its own events. Domain changes surface as the viewport's `viewportchange` / `onViewportChange` (FEAT-006, FEAT-009).

## 12. Security requirements

No consumer strings are rendered. Listeners are confined to the chart's event surface. Nothing is attached to `window` or `document` except where pointer capture requires it, and every listener is released on dispose.

## 13. Performance requirements

- Pan and zoom must sustain the Architecture §4 frame target: ≤ 16.7 ms with 10M line points on an integrated-GPU laptop. FEAT-016 verifies this with these plugins installed.
- Input handlers only compute a domain request. All drawing waits for the coalesced frame (FEAT-004), so high-frequency wheel and pointer events cost one draw per frame.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Installed on a polar chart | Development: throws. Production: skipped and reported via `onError` (FEAT-006) |
| Viewport constraints make a request a no-op | Nothing changes and no event is emitted |
| A gesture produces a non-finite domain (e.g. a degenerate zero-extent domain) | The request is rejected by the viewport; the previous domain is kept |

## 15. Edge cases

- Ctrl + wheel while the pointer is over the axis padding, not the plot area. Listeners sit on the event surface (the plot area), so the page handles it. The docs should state this.
- A pinch that becomes a one-finger drag mid-gesture, and the reverse.
- The right mouse button pans by legacy default; the browser context menu may also open.
- Zooming in a `follow`-mode streaming chart: the viewport leaves follow (FR 18) and stops scrolling, until `viewport.reset()`.
- An empty chart (no data) with an auto viewport: zooming acts on whatever domain FEAT-006 provides, without error.

## 16. Dependencies

- **FEAT-006** — hard. All domain changes are viewport requests, and constraints, modes and reset live there.
- **FEAT-009** — hard. The docs examples and `viewport.reset()` go through `ChartGL` and its handle.
- **FEAT-010** — hard. Gestures are demonstrated and verified on a line chart with real data.
- FEAT-004 and FEAT-005 come in transitively, through the above: the event surface, frame coalescing and the plugin context.
- **Existing** `time-chart/chart/src/chartZoom/*` and `plugins/chartZoom.ts`: the extraction source.

## 17. Out of scope

- Double-click to reset, and on-screen zoom buttons (§3 non-goal; host apps use `viewport.reset()`).
- Rectangle zoom (FEAT-035).
- Zoom and pan on polar charts (AD-009).
- Keyboard zoom and pan (accessibility baseline).
- Inertial ("kinetic") panning.
- Domain constraint logic itself (FEAT-006).

## 18. Test scenarios

- Wheel without modifiers over a chart inside a scrollable page: the page scrolls.
- Ctrl + wheel, Ctrl + Alt + wheel and Shift + Ctrl + wheel: check the anchoring and speed ratio.
- Trackpad pinch on macOS (Safari ≥ 15 and Chrome) and Windows precision touchpad.
- Touch: one-finger pan, two-finger horizontal and vertical pinch, and scrolling the page when the chart is at a bound.
- Drag with each mouse button. Change the buttons option at runtime through the `plugins` prop.
- Minimum-extent and domain-bound constraints configured on the viewport.
- Auto → fixed on first interaction, then `viewport.reset()`.
- Count `viewportchange` events during a continuous drag: at most one per frame.
- A range-handle grip drag while `chartPan` is installed (once FEAT-033 exists).
- Remove both plugins: no residual listeners, and styles are restored.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied, on mouse, trackpad and touch.
- [ ] TSDoc on `chartZoom`, `chartPan` and their options.
- [ ] Docs pages for both plugins with live examples, including a host-built reset button.
- [ ] Lint passes: boundaries, no cross-plugin imports. Typecheck passes.
- [ ] All listeners and event-surface style changes are released on dispose.
- [ ] Examples run under the team CSP on the docs preview.
- [ ] No automated tests for `plugins/` (AD-011 team default). Manual gesture verification is recorded in the PR.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Which axes do zoom and pan act on by default? Legacy zoomed only the axes explicitly configured (none by default). *Assumption:* both x and y enabled for pan, Ctrl/⌘ + wheel zooming x, and Ctrl/⌘ + Alt + wheel zooming x and y independently, as in legacy when both axes are configured. | No — the assumption stands until decided | User |
| ~~Should FEAT-006 add a data-extent bound?~~ Resolved during the set-level review: FEAT-006 FR-15 defines *data-tracking* bounds (legacy `autoRange`), defaulting on as an assumption the user confirms in FEAT-006 §20 Q3. This feature only submits requests; the viewport applies the bounds. | No | Resolved — FEAT-006 |
| `chartPan`'s default activation condition (FR 15): any mouse button (legacy), or one touch point. *Assumption:* only when no modifier key is held, so Shift + drag stays with the range selector (FEAT-032) and other modified drags stay with FEAT-024 and FEAT-035. Confirm, or name the modifiers pan should ignore. The exclusivity mechanism itself is resolved: FEAT-005 FR-27–30. | No: implement the assumption unless told otherwise | User |
| If only chartZoom is installed (no chartPan), should a two-finger pinch still translate with the fingers (legacy behaviour, since legacy did both in one handler), or zoom only? | No — legacy (translate with the fingers) until decided | User |
