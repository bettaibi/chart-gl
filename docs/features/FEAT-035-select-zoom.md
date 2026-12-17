---
id: FEAT-035
title: Select zoom
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-035 — Select zoom

## 1. Summary

`chartSelectZoom` lets the end user drag a rectangle over the plot and zoom straight to it. It
complements wheel and pinch zoom (FEAT-012) with a precise "zoom to this region" gesture. Like
every interaction plugin, it changes the view only by requesting it from the viewport.

## 2. User story

> As an **end user**, I want to draw a rectangle around the region I care about and have the chart
> zoom to it, so that I can get to a detail view in one gesture.

## 3. Context

- **Extraction (Architecture §7):** `time-chart/chart/src/plugins_extra/selectZoom.ts` → `chart-gl/src/plugins/chart-select-zoom/`. Fate: **Keep**, writing through the viewport.
- **Legacy behaviour kept:**
  - **Starting.** A pointer down inside the plot area starts a selection. For a mouse, only if a configured button is pressed (`mouseButtons`, default primary). For touch and pen, any pointer starts one.
  - **Rectangle.** It follows the pointer: legacy stroke `currentColor`, grey fill, opacity 0.5. With x disabled it spans the full width; with y disabled, the full height.
  - **Completing.** On release, for each enabled axis (`enableX`, `enableY`, both default true) where the drag has a non-zero extent, the domain becomes the dragged range (y inverted from screen space). An axis with zero extent is left unchanged.
  - **Cancelling.**
    - Escape cancels while the event surface has keyboard focus. The surface was made focusable with `tabIndex = -1`.
    - `pointercancel` cancels.
    - A second pointer during a selection cancels it when `cancelOnSecondPointer` is set (default false); otherwise it's ignored.
- **What changes:**
  - **Viewport only (AD-005).** Legacy wrote `xScale.domain(...)` directly and nulled `options.xRange`/`yRange`. Now the plugin issues viewport requests (FEAT-006), so the viewport's constraints (min/max domain and extent, aspect lock) apply. The resulting mode follows FEAT-006's rules for interaction requests.
  - **Theme colours** (FEAT-008), applied through CSSOM.
  - **Default gesture.** The legacy default, plain primary-button drag, collides with `chartPan`'s default (any-button drag, FEAT-012). A new default must make the two coexist; it is undecided (§20).
  - **Plugin API only.** The plugin uses only `core/plugin-api` (AD-004).
- **Governing sections:** Architecture §7, §9, AD-005 and §21.

## 5. Functional requirements

1. `chartSelectZoom(options?)` returns an interaction plugin that supports only Cartesian coordinates.
2. A selection starts when the configured gesture begins inside the plot area. A rectangle then follows the pointer:
   - with x zoom disabled, it spans the full plot width;
   - with y zoom disabled, it spans the full plot height.
3. On release, for each enabled axis where the dragged extent is non-zero, the plugin requests that the viewport show exactly the selected data range on that axis. Axes that are disabled, or have zero extent, are untouched.
4. The viewport's constraints apply to the request (FEAT-006). The result may therefore be clamped: it may not exceed the max domain, and it may be no narrower than the minimum extent.
5. **Cancelling.** An in-progress selection is cancelled, with no viewport change, by Escape or by a pointer cancel. A second pointer cancels it when that option is on; otherwise the second pointer is ignored.
6. The pointer is captured during a selection, so dragging past the plot edge continues the selection. The selected range may then extend beyond the currently visible domain (legacy).
7. With default options and `chartPan` (FEAT-012) also installed, one gesture never both pans and select-zooms. The default gesture is an open question (§20). Until it's answered, the gesture is configurable and the docs example configures it explicitly.
8. Options can be changed at runtime through `update(options)`. A change takes effect from the next gesture.
9. On dispose, the plugin removes its rectangle, releases any pointer capture and listeners, and leaves the viewport as it is.

## 6. Acceptance criteria

**Happy path**
- **Given** a line chart with `chartSelectZoom()` **When** the user drags a rectangle from x 100–200 and y 5–10 (data units) and releases **Then** the viewport shows x 100–200 and y 5–10, and `onViewportChange` fires once.
- **Given** x zoom disabled **When** the user drags **Then** the rectangle spans the full plot width and only the y domain changes.
- **Given** y zoom disabled **When** the user drags **Then** the rectangle spans the full plot height and only the x domain changes.
- **Given** a selection was made **When** the host calls the handle's viewport reset (FEAT-009) **Then** the chart returns to its initial view.

**Constraints**
- **Given** a viewport with a minimum x extent of 10 **When** the user select-zooms to an x range of 2 **Then** the resulting x domain has an extent of at least 10.

**Cancellation**
- **Given** a selection in progress **When** the user presses Escape **Then** the rectangle disappears and the viewport is unchanged.
- **Given** a selection in progress on a touch screen with the second-pointer cancel option on **When** a second finger touches **Then** the selection is cancelled.
- **Given** a press and release without moving **When** the gesture ends **Then** the viewport is unchanged.

**Gesture coexistence**
- **Given** `chartPan()` and `chartSelectZoom()`, both with default options **When** the user performs the pan gesture **Then** the chart pans and no selection rectangle appears.
- **Given** the same chart **When** the user performs the select-zoom gesture **Then** the chart zooms to the rectangle and does not pan during the drag.

**Errors**
- **Given** a pie chart **When** `chartSelectZoom()` is installed in a development build **Then** installation throws a `ChartGLError` for the unsupported coordinate system.

**Cleanup**
- **Given** a selection in progress **When** the plugin is removed from `plugins` **Then** the rectangle is gone, the pointer is released, and the viewport is unchanged.

## 7. User experience

- Starting the gesture inside the plot draws a translucent grey rectangle in theme colours. Releasing zooms immediately.
- Escape abandons the selection.
- There is no animation (legacy had none).
- **Accessibility.** This is a pointer gesture, and the v1 accessibility baseline requires no keyboard equivalent. Keyboard users can set the viewport through the handle (FEAT-009) (§17).

## 8. Frontend scope

All work is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/plugins/chart-select-zoom/`: the factory, pointer and keyboard handling on the event surface obtained from the plugin context, the rectangle in the plugin's SVG group, and viewport requests (FEAT-006). Use only `core/plugin-api` (AD-004).
- Export the factory and options type from `chart-gl/src/index.ts`.
- Docs page **Plugins/chartSelectZoom**: purpose, a live example (a line chart with `chartPan` and select-zoom configured with non-colliding gestures, plus a "reset view" button in the example using the handle), a link to the generated options table, and how to combine it with `chartPan`.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests
(Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **Export:** `chartSelectZoom(options?)`, from module `plugins/chart-select-zoom`.
- **Options** (all optional):
  - Activating gesture: mouse button(s), plus a modifier if the open question decides one. The default is undecided (§20); legacy was primary button only.
  - Zoom x. Default true.
  - Zoom y. Default true.
  - Cancel on second pointer. Default false.
  - Rectangle colour overrides. Default: theme.
- **Runtime API:** none required.
- **Events:** none of its own. The viewport emits `viewportchange` (FEAT-006).

## 12. Security requirements

Colours are applied as SVG/CSSOM values, never as string-built `style` attributes (Architecture §11). No consumer strings are rendered.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Installed on a polar chart | Development: install throws `ChartGLError`. Production: the plugin is skipped and reported via `onError` (FEAT-006) |
| Request violates viewport constraints | The viewport clamps it, and no error is raised (FEAT-006) |

## 15. Edge cases

- A drag of 1 px or so on an axis zooms to a very narrow range, limited only by the viewport's minimum extent. Legacy has no click threshold; see §20.
- With the viewport in follow mode, an x select-zoom's effect depends on FEAT-006's open question about interaction in follow mode.
- A drag that leaves the plot area selects a range partly outside the current view (legacy).

## 16. Dependencies

- **FEAT-006: required.** Viewport requests, constraints, and the Cartesian-only check.
- **FEAT-010: required.** The docs example's chart.
- **FEAT-012: required.** Needed to verify coexistence with `chartPan`.
  - Exclusivity comes from FEAT-005's gesture-claiming mechanism (FEAT-005 FR-27–30). This plugin claims gestures matching its configured activation condition. Coexistence with `chartPan` with default options also needs this plugin's default to be a gesture `chartPan` doesn't take (§20).
- **FEAT-008: required.** Rectangle colours come from the theme.

## 17. Out of scope

- **Double-click or other built-in reset gestures.** Reset is through the handle (FEAT-009).
- **Zoom animation.**
- **Reporting the selected region without zooming:** FEAT-032 range selector.
- **Polar charts, and a keyboard equivalent** (excluded by the accessibility baseline).

## 18. Test scenarios

- Drag on both axes, x only and y only: the domains change correctly, and `onViewportChange` fires once.
- Constraint clamping on a too-narrow selection.
- Escape, pointer cancel, second pointer with the option on and off.
- A click without movement: no change.
- Coexistence with `chartPan`: each gesture triggers only its own plugin.
- Removing the plugin mid-gesture.
- Polar install: rejected.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied
- [ ] Writes only through viewport requests: no direct scale mutation (AD-005)
- [ ] TSDoc on the factory and options (with defaults)
- [ ] Docs page **Plugins/chartSelectZoom** with a live example, shown as source, linked to the generated options table
- [ ] Lint (§7 boundaries, raw-HTML sinks) and typecheck pass
- [ ] Everything created is released on dispose
- [ ] Works under the team CSP on the docs preview
- [ ] No automated tests are required: `plugins/` follows the team default (AD-011, Architecture §14). Verified manually through the docs example.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| ~~Default gesture. Legacy plain primary-drag collides with `chartPan`'s any-button drag, and legacy touch/pen selection collides with touch pan. Options: a modifier key (Shift is taken by the range selector, FEAT-032), a non-primary button, or no default (explicit configuration required)~~ Resolved during implementation: Ctrl (⌘ on macOS) + primary-button drag, mouse and pen. Touch has no default gesture. | No | User decision (resolved) |
| ~~Exclusivity mechanism between drag plugins~~ Resolved during the set-level review: FEAT-005's gesture claiming (FR-27–30). Only this plugin's default gesture remains open (row above). | No | Resolved |
| ~~Add a minimum-size threshold, so a tiny accidental drag doesn't zoom to a sliver? (Legacy: any non-zero extent zooms; FEAT-032 uses 5 px for clicks)~~ Resolved during implementation: yes. An axis dragged across by less than 5 CSS px is left unchanged. | No | User decision (resolved) |
