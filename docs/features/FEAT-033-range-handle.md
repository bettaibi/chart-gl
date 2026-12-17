---
id: FEAT-033
title: Range handle
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-033 — Range handle

## 1. Summary

`chartRangeHandle` puts two draggable vertical handles on a Cartesian chart. Together they define an
x-range: a sub-region, an analysis window or a crop. The area between them is shaded, and each
handle's value is labelled. The host application is told while the range changes and when it settles.

An optional fixed pair of non-draggable bars can mark a reference interval, and the draggable range
can be clamped inside it.

This is time-chart's largest domain plugin, salvaged with its behaviour intact. It gains keyboard
operation to meet the v1 accessibility baseline.

## 2. User story

> As an **end user**, I want to drag two handles to choose an x-range, so that I can pick the region
> the application should analyse.

> As an **application developer**, I want to read, set and be notified of that range, so that I can
> keep my own controls (for example numeric inputs) in sync with it.

## 3. Context

- **Extraction (Architecture §7):** `time-chart/chart/src/plugins/range-handle-plugin.ts` (630 lines) → `chart-gl/src/plugins/chart-range-handle/`. Fate: **Keep**.
- **Legacy behaviour kept** (option names are legacy hints):
  - **Initial range.** Two handles start at `initialRange`, or at 25% and 75% of the current x domain. A shaded region lies between them (`regionColor`, default: the handle colour at about 15% opacity).
  - **Handle look.** Each handle is a full-plot-height bar (`handleWidth`, default 3 px, rounded) with a dot (radius 5) at its top edge. Default handle colour is `#4285f4`.
  - **Grips.** Each handle has an invisible grip `hitAreaWidth` px (default 8) on each side. Grips sit **above** the event surface and capture the pointer, so dragging a grip never pans, zooms or hovers. The grip shows a `col-resize` cursor. Only the primary button (or a touch) starts a drag.
  - **Dragging.**
    - The value is the x under the pointer, **rounded to a whole data unit** (`Math.round`), then clamped to the data x-extent across all series that have data.
    - The left handle can't pass the right one, nor the right the left.
    - `minWidth` and `maxWidth` (data units) are enforced by moving the dragged handle.
  - **Single-bar mode** (`singleBar`): both handles move together as one.
  - **Fixed range** (`fixedRange`): a second, non-draggable pair of bars at `{ min, max }`.
    - Default colour `#999` and width 2. Optional dash pattern, optional background region drawn behind everything, and a `visible` toggle.
    - The fixed bars have their own dots and labels.
  - **Clamping to the fixed range** (`clampToFixedRange`, default off): the left handle stays ≥ `fixedRange.min` and the right ≤ `fixedRange.max`; in single-bar mode the bar stays within both.
  - **Labels** (`showSelectionLabels`, default on).
    - Labels sit just below the x-axis tick text. Fixed-range labels sit above the plot.
    - The format is an integer as-is, otherwise 2 decimals, on a small bordered box.
    - Labels are clamped so they stay fully within the plot's x span.
  - **Off-view handles.** When a handle's value is outside the visible domain, it is drawn pinned at the plot edge.
  - **Callbacks.** `onRangeChange({min, max})` fires on every drag movement, and `onRangeChangeEnd({min, max})` when the drag ends.
  - **Programmatic access.** `getRange()` and `setRange(min, max)` exist. `setRange` orders its arguments, applies no clamping and fires no callback.
  - **Visibility.** `visible` (default true) hides and disables the handles at runtime without losing the range.
- **What changes:**
  - **Keyboard.** Handles are keyboard-operable, with visible focus and an exposed value (v1 accessibility baseline).
  - **Runtime updates.** Options update through `update(options)` (FEAT-005). Legacy mutated the options object in place.
  - **Theme.** Label surfaces and text use theme overlay colours (FEAT-008), and colours go through CSSOM.
  - **Host page untouched.** Assumption: the plugin no longer changes `document.body`'s cursor during a drag, so host-page styles outside the chart are untouched. See §20.
  - **Plugin API only.** The plugin uses only `core/plugin-api` (AD-004).
- **Governing sections:** Architecture §7, §9, §11 and §21. Grips capture the pointer, so dragging a grip never pans (legacy behaviour, kept); gesture claiming is FEAT-005 FR-27–30.

## 5. Functional requirements

1. `chartRangeHandle(options?)` returns a plugin definition. Its kind is interaction and it supports only Cartesian coordinates.
2. **Initial range.** On install, the handles take the initial range option if given; otherwise 25% and 75% of the x domain current at install time.
3. **Visuals.** The handles and region are drawn as described in §3:
   - bars span the plot height;
   - dots sit at the top;
   - the region is shaded between the handles;
   - the fixed range is drawn behind the draggable visuals.
   Positions follow every viewport change and resize.
4. **Dragging.** Pressing the primary button, or touching, on a handle's grip and moving changes that handle's value to the x under the pointer, then applies in order:
   1. snapping to the step (Assumption: default 1 data unit, the legacy rounding; see §20);
   2. clamping to the data x-extent across all series with data;
   3. clamping to the fixed range when that option is on;
   4. no crossing of the other handle;
   5. the min/max width rules.
5. While a grip is being dragged, no other interaction plugin responds to that pointer. That covers pan, zoom, range selection, select-zoom, tooltip hover changes caused by the drag, and point selection.
6. **Single-bar mode.** Both handles always share one value, and moving either moves both.
7. **Callbacks.** The change callback fires with `{min, max}` after every change of the range during a drag or a keyboard step. The change-end callback fires once when a drag ends, or after each keyboard step (Assumption; see §20).
8. **Programmatic set.** The runtime API (via `plugin(name)`) offers get-range and set-range.
   - Set-range orders its arguments, redraws, fires no callbacks and applies no clamping (legacy behaviour).
9. **Visibility.** Setting `visible` to false through `update(options)` hides the handles, region and labels and makes them inert; setting it back to true restores them at the same range. The fixed range has its own `visible` toggle.
10. **Labels.**
    - Labels show each handle's value: an integer as-is, otherwise 2 decimals (legacy).
    - Draggable-handle labels sit just below the x-axis tick labels. Fixed-range labels sit above the plot.
    - Every label stays fully within the plot's x span.
11. **Off-view handles.** A handle whose value is outside the visible x domain is drawn pinned at the nearer plot edge. Its value is unchanged.
12. **Keyboard** (accessibility baseline):
    - Each draggable handle is reachable with Tab and shows a visible focus indicator.
    - Left/Right Arrow moves the focused handle by one step, applying the same rules as dragging (requirement 4).
    - Assistive technology can read which handle it is (start or end) and its current value.
    - In single-bar mode there is one focusable handle. Assumption.
13. **Update without reset.** Changing any option at runtime through `update(options)` preserves the current range unless the initial range is all that changed. Changing only the initial range after install does not move the handles. Assumption; see §20.
14. **Cleanup.** On dispose, the plugin removes all SVG and DOM elements, releases pointer capture and document-level listeners, and leaves no styles changed on the host page.

## 6. Acceptance criteria

**Happy path**
- **Given** a line chart with x from 0 to 1000 and `chartRangeHandle()` with no initial range **When** the chart mounts **Then** the handles sit at 250 and 750, with the region between them shaded.
- **Given** the handles at 250/750 **When** the user drags the left grip to x ≈ 400.4 **Then** the left handle settles at 400, its label reads "400", and `onRangeChange` received `{min: 400, max: 750}`.
- **Given** a drag in progress **When** the user releases the pointer **Then** `onRangeChangeEnd` fires once with the final range.
- **Given** `chartPan()` and `chartRangeHandle()` are both installed **When** the user drags a grip **Then** the handle moves and the viewport does not pan.
- **Given** the viewport is zoomed or panned **When** the domain changes **Then** the handles, region and labels move with their data values.

**Constraints**
- **Given** data spanning 0–1000 **When** the user drags the right handle past the last data point **Then** it stops at 1000.
- **Given** handles at 250/750 **When** the user drags the left handle past 750 **Then** it stops at 750.
- **Given** `maxWidth: 200` and handles at 500/600 **When** the user drags the left handle to 300 **Then** it stops at 400.
- **Given** `minWidth: 50` and handles at 500/600 **When** the user drags the left handle to 590 **Then** it settles at 550.
- **Given** `fixedRange: {min: 100, max: 900}` with clamping on **When** the user drags the left handle to 50 **Then** it stops at 100.
- **Given** single-bar mode **When** the user drags the bar **Then** both values move together and the callbacks report `min === max`.

**Keyboard and accessibility**
- **Given** a chart with range handles **When** the user presses Tab into the chart **Then** the start handle receives focus with a visible focus indicator, and the next Tab focuses the end handle.
- **Given** the start handle is focused **When** the user presses Right Arrow **Then** the handle moves one step right, the label updates, and the change callback fires.
- **Given** a handle is focused **When** a screen reader reads it **Then** it announces which handle it is and its current value.
- **Given** the start handle is focused and sits against the end handle **When** the user presses Right Arrow **Then** it does not move past the end handle.

**Programmatic control**
- **Given** an installed handle **When** the host calls `plugin('<name>').setRange(800, 200)` **Then** the handles move to 200/800, `getRange()` returns `{min: 200, max: 800}`, and neither callback fires.
- **Given** an installed handle **When** the host passes `visible: false` through updated plugin options **Then** the handles and region disappear, grips no longer respond, and the range is preserved when `visible` returns to true.

**Fixed range**
- **Given** `fixedRange: {min: 100, max: 900, dashArray: '5,5', regionColor: <colour>}` **When** the chart renders **Then** two dashed non-draggable bars appear at 100 and 900, a background fills between them behind the draggable region, and their labels sit above the plot.
- **Given** the fixed range with `visible: false` **When** the chart renders **Then** the fixed bars, dots and labels are hidden.

**Edge display**
- **Given** the viewport is zoomed so the start handle's value is left of the visible domain **When** the chart renders **Then** the start handle is drawn at the plot's left edge and its label still reads its real value.

**Errors**
- **Given** a pie chart **When** `chartRangeHandle()` is installed in a development build **Then** installation throws a `ChartGLError` for the unsupported coordinate system.

**Cleanup**
- **Given** a drag in progress **When** the plugin is removed from `plugins` **Then** all handle elements are gone, the pointer is released, and the host page's cursor and styles are unchanged.

## 7. User experience

- **Look.**
  - Handles are slim coloured bars with a dot on top. The selected span is lightly shaded.
  - Value labels in small bordered boxes sit just below the axis tick labels.
  - Fixed reference bars are grey, optionally dashed, with their labels above the plot so they don't read as ticks.
- **Pointer.**
  - Hovering near a handle shows a column-resize cursor.
  - Dragging is continuous, with values snapping to the step.
  - The handle can't be dragged beyond the data or across its partner.
- **Keyboard.**
  - Tab reaches each handle. Focus is visibly indicated in the theme's focus colour (FEAT-008).
  - Arrow keys move the focused handle by one step.
  - The value and which handle it is are exposed to assistive technology.
- **Hiding.** When hidden via `visible`, nothing is drawn or focusable.

## 8. Frontend scope

All work is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/plugins/chart-range-handle/`:
  - the factory;
  - SVG visuals in the plugin's SVG group;
  - focusable grip elements layered above the event surface, obtained through the plugin context. If the context gives no way to layer elements above the event surface, that's an addition to `core/plugin-api` per AD-004, coordinated with FEAT-005, not a reach into the core;
  - drag and keyboard handling;
  - label measurement and clamping;
  - the runtime API (`getRange`, `setRange`).
- Use only `core/plugin-api` (AD-004).
- **Cheap `update(options)`:** visibility toggles, colours and the fixed range change without reinstalling or losing the range (AD-003 consequence).
- Export the factory, options type and API type from `chart-gl/src/index.ts`.
- Docs page **Plugins/chartRangeHandle**:
  - purpose and a live example: a line chart with `chartPan`, the range handle, and numeric inputs in the example kept in sync through the callbacks and `setRange`;
  - a fixed-range example;
  - keyboard usage, a link to the generated options table, and the runtime API.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests
(Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **Export:** `chartRangeHandle(options?)`, from module `plugins/chart-range-handle`.
- **Options** (legacy names as hints, all optional):

| Capability | Default |
|---|---|
| Initial range `{min, max}` | 25% / 75% of the x domain at install |
| Change callback (during drag/step), end callback | — |
| Handle colour | `#4285f4` |
| Region colour | handle colour at ~15% opacity |
| Handle width (px) | 3 |
| Grip hit-area half-width (px) | 8 |
| Single-bar mode | off |
| Show selection labels | on |
| Min width, max width (data units) | none |
| Fixed range `{min, max, color, width, dashArray, regionColor, visible}` | none; colour `#999`, width 2, solid, no region, visible |
| Clamp to fixed range | off |
| Visible | true |
| Step, used for drag snapping and keyboard moves | Assumption: 1 data unit (legacy rounding); see §20 |

- Legacy `enabled` is not carried over. Assumption: a plugin that isn't wanted is not listed (Architecture §3).
- **Runtime API** via `plugin(name)`: get range, set range.
- **Events:** none on the core bus. Notification is through the option callbacks.

## 12. Security requirements

- Labels are numbers rendered as text, through text-only DOM APIs.
- Colours from options are applied as SVG/CSSOM values, never as string-built `style` attributes (Architecture §11).
- The plugin doesn't modify elements outside the chart's shadow root.

## 13. Performance requirements

- Clamping to the data extent reads only each series' first and last x, O(1) per series on ordered stores. It never scans data.
- Drag handling causes no React render (AD-003), and redraws are coalesced to one per frame (FEAT-004).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Installed on a polar chart | Development: install throws `ChartGLError`. Production: the plugin is skipped and reported via `onError` (FEAT-006) |
| `initialRange` or `setRange` with min > max | Values are swapped (legacy `setRange`). Assumption: `initialRange` behaves the same |
| Non-finite values passed to `setRange` | Development: `ChartGLError('INVALID_DATA')`. Production: ignored. Assumption |
| `clampToFixedRange` without `fixedRange` | Ignored (legacy) |

## 15. Edge cases

- **Installed before any data.** The x domain at install may be the viewport's placeholder, so the 25%/75% placement lands there. See §20.
- **No series data.** There is no data-extent clamp: handles move freely within the step and width rules (legacy).
- **Width rule versus clamps.** Legacy enforces `minWidth` after the extent and fixed-range clamps, so the min-width rule can push a handle past them. That's kept as legacy behaviour; see §20.
- **Non-integer x.** With the default whole-unit snapping, a dataset spanning 0–1 can't be selected meaningfully. This is why the step must be configurable (§20).
- **Time-scale x (epoch ms).** Labels show raw numbers until a label formatter is decided (§20).
- **Overlapping labels.** Handles very close together produce overlapping labels; legacy does nothing about it.

## 16. Dependencies

- **FEAT-006: required.** Converts data to screen and back through viewport scales, and does the Cartesian-only check.
- **FEAT-010: required.** Supplies the series data the handles clamp to, and the docs example.
- **FEAT-011: required.** Selection labels are positioned relative to the x-axis tick labels.
- **FEAT-005: required.** Supplies the event-surface layering, `update(options)` and the plugin API.
- **FEAT-008: required.** Supplies the focus ring and label surface colours.
- **FEAT-012: soft.** Needed to demonstrate that grip drags don't pan. Not needed to build the plugin.

## 17. Out of scope

- **A y-range (horizontal) handle variant:** not in legacy.
- **Numeric input widgets:** a non-goal (Architecture §3). The docs show how to build them in the host app.
- **Polar charts.**
- **Keyboard navigation of data points:** excluded by the accessibility baseline. Only the handles themselves are keyboard-operable.

## 18. Test scenarios

- Default placement at 25%/75%, and placement from `initialRange`.
- Drags with snapping, extent clamp, no crossing, min/max width, fixed-range clamp, and single-bar mode.
- Callbacks: change fires on every move and keyboard step; end fires once per drag.
- Grip drag with `chartPan` installed: no pan.
- Keyboard: Tab order start then end, visible focus, arrows step and respect the rules, screen reader reads the name and value.
- `setRange` with reversed arguments; `getRange`.
- `visible` toggles for the handles and the fixed range through updated plugin options, with the range preserved.
- Zoom so a handle is out of view: it's pinned at the edge with its real value.
- Remove the plugin mid-drag: clean teardown, and the host cursor is unchanged.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied, including the keyboard and accessibility criteria
- [ ] TSDoc on the factory, every option (with defaults) and the runtime API
- [ ] Docs page **Plugins/chartRangeHandle** with live examples (basic, fixed range, synced inputs), shown as source, linked to the generated options table
- [ ] Lint (§7 boundaries, raw-HTML sinks) and typecheck pass
- [ ] Everything created is released on dispose, including pointer capture and document-level listeners
- [ ] Works under the team CSP on the docs preview
- [ ] No automated tests are required: `plugins/` follows the team default (AD-011, Architecture §14). Verified manually through the docs example, including keyboard use.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Step size. Legacy rounds dragged values to whole data units, which breaks fractional x domains. Keep 1 as default with a configurable step (assumed, also used for keyboard), or default to no snapping? | No; implement with a configurable step | User decision |
| Keyboard: should the change-end callback fire after every arrow key (assumed) or after a debounce? Should Shift+Arrow or PageUp/PageDown move in larger steps? | No | User decision |
| Label formatting: add a formatter option (time axes, units), or keep the legacy integer/2-decimal format? | No | User decision |
| Should initial placement wait until the x domain reflects real data, when the plugin is installed before data arrives? | No | User decision |
| Should the width rule be allowed to push a handle past the data extent or fixed range (legacy), or should the clamps win? | No | User decision |
| Not changing `document.body`'s cursor during a drag (assumed). Is a cursor on the grip alone acceptable when the pointer leaves the grip mid-drag? | No | Implementer verifies across browsers; user accepts |
