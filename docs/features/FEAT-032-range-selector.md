---
id: FEAT-032
title: Range selector
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-032 — Range selector

## 1. Summary

`chartRangeSelector` lets the end user Shift-drag a box over the plot. It reports the box's data-space
range (x min/max, y min/max) to the host application and can show a statistics panel of the points
inside: count, min, max, mean and median per visible series.

It is salvaged from time-chart with two defects fixed:
- The statistics panel injects series names as HTML.
- The statistics computation overflows the call stack on large selections.

## 2. User story

> As an **end user**, I want to drag a box over part of a chart and see summary statistics for the
> data inside it, so that I can inspect a region without exporting the data.

> As an **application developer**, I want the selected range reported to my code, so that I can drive
> my own UI from it.

## 3. Context

- **Extraction (Architecture §7):** `time-chart/chart/src/plugins/range-selector-plugin.ts` → `chart-gl/src/plugins/chart-range-selector/`. Fate: **Refactor**.
- **Legacy behaviour kept:**
  - **Gesture.** Shift + primary-button drag starts a selection, and only when it starts inside the plot area (the legacy listener sat on the content-box detector).
  - **Rectangle.** While dragging, a rectangle follows the pointer: legacy fill `#4285f4` at 0.2 opacity, 1 px stroke in the same colour, dash `5,5`.
  - **Cancelling.** The drag is cancelled when:
    - Shift is released;
    - the mouse button is released without Shift;
    - the pointer leaves the plot area.
  - **Click threshold.** If both the drag width and height are under 5 px, the release is treated as a click: it clears any existing selection and the panel, with no callback.
  - **Completing.**
    - Otherwise the rectangle stays visible after release, and `onRangeSelected({ xMin, xMax, yMin, yMax })` is called with ordered data-space values.
    - If statistics are on (legacy default: on), the panel opens in the top-left corner of the chart.
    - The panel shows:
      - a "Range Statistics" title, and the X and Y ranges to 2 decimals;
      - for each visible series with at least one point inside the box: its name in the series colour, then Points, Min, Max, Mean and Median to 4 decimals.
    - The panel shows only when at least one series has points inside. It scrolls when its content overflows.
  - **Restarting.** Starting a new selection clears the previous one. A public `reset()` cleared the selection and the panel.
- **What changes:**
  - **Text only, no HTML injection (Architecture §7, §11).** The panel is rebuilt with text-only DOM construction. Legacy built an HTML string including `series.name` and assigned it to `innerHTML`, an injection sink for end-user-controlled series names.
  - **Large selections (Architecture §7, §11).** Statistics use loops over the store instead of `Math.min(...values)` / `Math.max(...values)`, which overflow the call stack on large selections. For ordered series, the x range is located by binary search, not a full scan, and per-point object arrays are no longer built.
  - **Box matches the pointer.** Legacy measured the pointer relative to the plot area, then drew the rectangle and inverted the scales in host-relative coordinates. The drawn box and the reported range were therefore offset from the pointer by the plot padding. Now the box is drawn under the pointer, and the reported range is exactly the data covered by that box.
  - **Theme and options.** Colours come from options and the theme (FEAT-008), and are applied through CSSOM. The panel uses theme overlay colours instead of the hard-coded inline style string.
  - **Lifecycle.** The legacy `document`-level `keyup` listener is released automatically on dispose via the plugin context (FEAT-005).
- **Governing sections:** Architecture §7, §9, §10, §11 and §12.

## 5. Functional requirements

1. `chartRangeSelector(options?)` returns a plugin definition. Its kind is interaction and it supports only Cartesian coordinates.
2. A selection starts when the end user presses the primary mouse button with Shift held inside the plot area. A rectangle then follows the pointer.
3. The in-progress selection is cancelled, with no callback, when:
   - Shift is released;
   - the button is released without Shift;
   - the pointer leaves the plot area.
4. On release with Shift held:
   - if both the width and height of the drag are under 5 px, any existing selection and panel are cleared and no callback fires;
   - otherwise the rectangle stays visible and the selection is complete.
5. A completed selection calls the `onRangeSelected` option with `{ xMin, xMax, yMin, yMax }`:
   - values are in data units, with `xMin ≤ xMax` and `yMin ≤ yMax`;
   - they correspond exactly to the area under the drawn rectangle;
   - they are absolute data values, not origin-relative (FEAT-002).
6. When statistics are enabled (default on), a completed selection opens the statistics panel:
   - **Ranges:** the selected x and y ranges.
   - **Per series:** for each visible series with at least one point whose x and y both fall in the box, the series name, then point count, min, max, mean and median of y.
   - **Empty result:** the panel stays hidden when no series has points in the box.
7. Statistics include only visible series and only points inside the box on both axes.
   - Assumption: statistics use each series' own y values, even on stacked charts, and only series held in a `columns` store with `x` and `y` take part; matrix and records series are skipped. See §20.
8. The panel's number formatting matches legacy by default: ranges to 2 decimals, statistics to 4.
9. Starting a new selection clears the previous rectangle and panel.
10. The runtime API, reached through `plugin(name)`, exposes `reset()`. It clears the rectangle and panel without firing the callback.
11. Changing options at runtime (brush colour or opacity, statistics on or off, callback) applies through `update(options)` without losing a completed selection. Turning statistics off hides the panel.
12. With default options and `chartPan` (FEAT-012) also installed, a Shift + primary-button drag selects but does not pan. A plain drag pans but does not select. See §16 and §20 for the mechanism.
13. Computing statistics on very large selections must not freeze the tab (Architecture §11, resource exhaustion). §20 asks whether the median stays exact at that scale.
14. On dispose, the plugin removes the rectangle, the panel and every listener, including any document-level keyboard listener.

## 6. Acceptance criteria

**Happy path**
- **Given** a line chart with `chartRangeSelector()` **When** the user Shift-drags from one point in the plot to another **Then** a translucent dashed rectangle follows the pointer, anchored at the start point.
- **Given** a completed selection **When** the host's `onRangeSelected` fires **Then** the reported `xMin..xMax` and `yMin..yMax` match the axis values under the rectangle's left/right and bottom/top edges, read against the ticks, within one pixel's worth of data.
- **Given** a chart with left padding 45 px **When** a selection is made starting exactly at the pointer **Then** the rectangle's left edge is under the pointer's start position, not offset by the padding.
- **Given** two visible series with points in the box **When** the selection completes **Then** the panel lists both series, each with Points, Min, Max, Mean and Median values matching the data.
- **Given** a completed selection **When** the user Shift-drags again **Then** the previous rectangle and panel are replaced by the new ones.

**Cancellation and clicks**
- **Given** a selection in progress **When** the user releases Shift before the mouse button **Then** the rectangle disappears and `onRangeSelected` is not called.
- **Given** a selection in progress **When** the pointer leaves the plot area **Then** the selection is cancelled.
- **Given** a completed selection **When** the user Shift-clicks with less than 5 px of movement **Then** the rectangle and panel are cleared and `onRangeSelected` is not called.
- **Given** a completed selection **When** the host calls `plugin('<name>').reset()` **Then** the rectangle and panel are cleared.

**Gesture coexistence**
- **Given** a chart with `chartPan()` and `chartRangeSelector()`, both with default options **When** the user Shift-drags **Then** a selection is made and the viewport does not move.
- **Given** the same chart **When** the user drags without Shift **Then** the chart pans and no selection rectangle appears.

**Validation and security**
- **Given** a series named `<img src=x onerror=alert(1)>` **When** a selection includes its points **Then** the panel shows that exact text, and no element or script is created from it.

**Empty states**
- **Given** a box drawn over an area containing no points **When** the selection completes **Then** `onRangeSelected` fires with the range and the statistics panel stays hidden.
- **Given** a series hidden via the legend **When** a selection covers its points **Then** that series does not appear in the panel.

**Errors and scale**
- **Given** a line chart with 10M points **When** the user selects a box covering all of them **Then** the panel appears, no stack-overflow error is thrown, and the tab stays responsive.
- **Given** a pie chart **When** `chartRangeSelector()` is installed in a development build **Then** installation throws a `ChartGLError` for the unsupported coordinate system.

**Cleanup**
- **Given** a completed selection **When** the plugin is removed from `plugins` **Then** the rectangle, the panel and all listeners are gone, and Shift-drags no longer do anything.

## 7. User experience

- **Selecting.** Holding Shift and dragging shows a translucent, dash-outlined rectangle that tracks the pointer. Releasing leaves it in place as a marker of the current selection.
- **Statistics panel.**
  - It appears in the top-left corner of the chart. It is scrollable when there are many series.
  - It carries a "Range Statistics" title, the X and Y ranges, and one block per series. The series name is shown in the series colour.
  - It uses theme overlay colours.
- **Clearing.** A tiny Shift-click clears the selection.
- **Accessibility.** This is a pointer gesture. The v1 accessibility baseline requires no keyboard equivalent, and the panel is not announced (§17).

## 8. Frontend scope

All work is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/plugins/chart-range-selector/`: the factory, gesture handling on the event surface, the SVG rectangle in the plugin's SVG group, and the HTML statistics panel in the HTML overlay. Use only `core/plugin-api` (AD-004).
- **Statistics:**
  - Read series and stores through the plugin API.
  - Use binary search (`domainSearch`, FEAT-002) for the x range of ordered series. Use loops for min, max, sum and median, with no spread.
  - Build the panel with text-only DOM APIs.
- Export the factory, its options type and its API type from `chart-gl/src/index.ts`.
- Docs page **Plugins/chartRangeSelector**: purpose, a live example (a line chart with `chartPan` and the range selector, logging `onRangeSelected`), a link to the generated options table, and the runtime API.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests
(Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **Export:** `chartRangeSelector(options?)`, from module `plugins/chart-range-selector`.
- **Options** (all optional):
  - Selection callback, receiving `{ xMin, xMax, yMin, yMax }` in data units. Legacy name: `onRangeSelected`.
  - Show statistics. Default: on.
  - Brush colour. Legacy default `#4285f4`.
  - Brush opacity. Legacy default `0.2`.
  - Legacy `enabled` is not carried over. Assumption: a plugin that isn't wanted is simply not listed (Architecture §3).
- **Runtime API** via `plugin(name)`: `reset()`.
- **Events:** none on the core event bus. It does **not** emit `select`, which is FEAT-024's point-index selection.

## 11. Data requirements

- The plugin reads series `columns` stores (`x`, `y`) and series visibility.
- It creates no derived stores and allocates no per-point objects.

## 12. Security requirements

- Series names, and any other consumer strings in the panel, are rendered as text only: no `innerHTML`, `outerHTML`, `insertAdjacentHTML` or D3 `.html()` (Architecture §11). This fixes the legacy `innerHTML` sink.
- Series colours are applied as CSSOM properties, never as string-built `style` attributes.
- No loop over per-point data uses spread arguments (Architecture §11).
- No unconditional console output.

## 13. Performance requirements

- Scale: the library targets 10M points per chart (Architecture §4).
- Ordered series locate the x range by binary search, O(log n). Work beyond that is proportional to the points inside the box.
- Statistics must not freeze the tab on a selection covering millions of points (Architecture §11). The exact strategy for the median is an open question (§20).
- No React render is involved (AD-003).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Installed on a polar chart | Development: install throws `ChartGLError`. Production: the plugin is skipped and reported via `onError` (FEAT-006) |
| A series in the box has non-finite y values | They are excluded from the statistics. Assumption; see §20 |
| A series is removed while its stats are shown | The panel stays as computed until the next selection or `reset()`. Assumption |

## 15. Edge cases

- The drag goes right-to-left or bottom-to-top: the reported range is still ordered min ≤ max.
- The viewport changes (zoom or pan) after a selection completes: the rectangle stays anchored to the same data range. Assumption: legacy left it at fixed pixels, but a data-anchored box is the consistent reading of "selection". See §20.
- A scatter series (unordered x) needs a linear scan of that series. It must still not freeze the tab.
- A time-scale x axis reports epoch-millisecond numbers in the callback, and the panel shows them with the default formatting until a formatter option is decided (§20).

## 16. Dependencies

- **FEAT-006: required.** Converts pixels to data through the viewport's scales, and does the Cartesian-only check.
- **FEAT-010: required.** The docs example's data, and ordered series to select over.
- **FEAT-012: required.** Needed to verify gesture coexistence with `chartPan` (requirement 12). Exclusivity comes from FEAT-005's gesture-claiming mechanism (FEAT-005 FR-27–30) together with `chartPan`'s default, which ignores modified drags (FEAT-012 FR 15). This plugin claims Shift + primary drags.
- **FEAT-002: required.** `domainSearch` and store access.
- **FEAT-008: required.** Panel and default colours come from the theme.

## 17. Out of scope

- **Point-index selection** and the `select` / `onSelect` path: FEAT-024.
- **Zooming to the selected box:** FEAT-035 `chartSelectZoom`.
- **Keyboard-driven selection, and announcing panel content:** excluded by the v1 accessibility baseline.
- **Polar charts.**
- **Exporting the selected data.**

## 18. Test scenarios

- Shift-drag in all four directions: the reported range is ordered and matches the drawn box.
- Release Shift mid-drag, release the button without Shift, and leave the plot area: each cancels with no callback.
- Shift-click under 5 px: clears the selection.
- Box over empty space: the callback fires and the panel stays hidden.
- Statistics against a known dataset: count, min, max, mean and median are correct, including an even-count median.
- Hidden series excluded from the panel.
- A hostile series name is rendered literally.
- Select all of 10M points: no exception, and the panel appears.
- Coexistence: with `chartPan` installed, a plain drag pans and a Shift-drag selects.
- `reset()` through the plugin API.
- Remove the plugin: nothing remains, and document listeners are released.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied
- [ ] The legacy `innerHTML` sink and `Math.min(...)` spread are gone (Architecture §7, §11)
- [ ] TSDoc on the factory, options (with defaults) and runtime API
- [ ] Docs page **Plugins/chartRangeSelector** with a live example, shown as source, linked to the generated options table
- [ ] Lint (§7 boundaries, raw-HTML sinks) and typecheck pass
- [ ] Everything created is released on dispose, including document-level listeners
- [ ] Works under the team CSP on the docs preview
- [ ] No automated tests are required: `plugins/` follows the team default (AD-011, Architecture §14). Verified manually through the docs example.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| ~~How is gesture exclusivity with `chartPan` achieved?~~ Resolved during the set-level review: FEAT-005's gesture claiming (FR-27–30), plus `chartPan` ignoring modified drags by default (FEAT-012 FR 15, an assumption the user confirms there). | No | Resolved |
| Median on multi-million-point selections: exact (copy and select, O(n) memory) or approximate, or computed asynchronously? | No | User / product decision |
| Should the panel's number formatting accept formatter options (time axes, units) instead of fixed decimals? | No | User decision |
| Statistics for stacked series: raw y, or the stacked value? And should matrix/records series be skipped? (assumed raw y, and skipped) | No | User decision |
| After zoom or pan, should a completed selection box stay anchored to its data range (assumed), or be cleared? | No | User decision |
| Should the brush and panel default colours come from a theme variable instead of the legacy `#4285f4`? | No | FEAT-008 variable set / user |
| Panel position: fixed top-left (legacy) or configurable? | No | User decision |
