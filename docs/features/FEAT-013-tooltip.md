---
id: FEAT-013
title: Tooltip
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-013 — Tooltip

## 1. Summary

`chartTooltip` shows a small panel next to the pointer listing what is under it. On a line chart that is the nearest point of each series; on a scatter, the nearest point; on a pie, the hovered slice. It works with every chart type, because it reads the chart-type plugins' `hitTest` results through the core's `hover` event, rather than knowing about any chart. Developers can format values, add per-point labels looked up by index, or replace the content entirely with their own DOM node.

## 2. User story

> As an **end user**, I want to see the exact values under my pointer, so that **I can read precise numbers off a dense chart**.
>
> As an **application developer**, I want to format those values and show my own labels (e.g. design IDs) without storing an object per point, so that **the tooltip speaks my domain's language at 10M points**.

## 3. Context

- **Extraction (Architecture §7):** `time-chart/chart/src/plugins/tooltip-chart-plugin.ts` and `plugins/nucleotideTooltip.ts` are refactored into `plugins/chart-tooltip`, which is "driven by `hitTest`". The nucleotide-specific content becomes a formatter owned by the nucleotide chart (FEAT-030).
- **Legacy behaviour** (`tooltip-chart-plugin.ts`):
  - an absolutely positioned panel in the chart's shadow root, holding a table;
  - a header row with an x label (default `"X"`) and the pointer's x value through an x formatter (default `toString`). Legacy rounded x to an integer, a data-specific quirk that is not carried over;
  - one row per visible series: a colour swatch, the series name, and the y value through an optional y formatter (default `toLocaleString`);
  - the y value was linearly interpolated at the pointer's x;
  - series whose range doesn't cover x were hidden;
  - the panel was placed 12 px from the pointer, preferring above-left, and flipped or clamped to stay inside the chart;
  - it was hidden when the pointer left;
  - all rows were rebuilt on every model update.
- **Legacy nucleotide tooltip** (`nucleotideTooltip.ts`) placed its popup 14 px below-right and flipped when overflowing. That placement and content now belong to FEAT-030's formatter.
- **Governing architecture:**
  - §9 (contracts: tooltip stays generic through `hitTest`; events: high-frequency events are never routed into React state);
  - §10 (per-point metadata by index through callbacks such as `getPointLabel(seriesId, index)`; no JS object per point);
  - §11 (custom content as a DOM Node or text, never an HTML string);
  - AD-004 (no imports between plugins), AD-009 (works in both coordinate systems).
- **Builds on:**
  - FEAT-005: the hover pipeline (pointer over the event surface → coalesced per frame → `hitTest` across chart-type plugins → `hover` event with hits; empty hits when the pointer leaves);
  - FEAT-004: the HTML overlay;
  - FEAT-008: theme variables and the `::part` names;
  - FEAT-009: `ChartGL`.

  Verified first on the line chart (FEAT-010).

## 5. Functional requirements

1. `chartTooltip(options?)` is an interaction plugin that supports both Cartesian and polar coordinates.
2. While the pointer is over the plot area and the latest `hover` event has at least one hit, a tooltip panel is shown in the HTML overlay. When the hits become empty (pointer left, or nothing under it), the panel is hidden.
3. The panel is placed at a fixed offset from the pointer (legacy: 12 px, preferring above-left). It flips to the opposite side when it would overflow the chart's bounds, and is clamped so that it is always fully inside them.
4. The panel never intercepts pointer events. Hovering, panning and zooming through it behave as if it were absent.
5. **Default content, Cartesian charts:** a header with an x label (configurable) and the pointer's x value in data space, formatted by an x formatter. Default formatting is number formatting for linear x, date/time formatting for time x, and the category label for index x.
6. **Default content, rows:** one row per hit, in chart-type plugin order and then series order. Each row shows:
   - a swatch in the hit series' (or item's) colour;
   - its name or item label;
   - its value, formatted by a value formatter (default: locale number formatting).
7. **Default content, polar charts:** no x header. One row per hit, as in FR 6.
8. Hidden series and hidden items produce no hits, so they produce no rows (FEAT-005 / chart contracts).
9. The developer can supply a label callback that receives the hit's series id and point index and returns a string. When supplied, each row shows the returned label in addition to the series name. This lets the developer show per-point identifiers, such as design IDs, without per-point objects (Architecture §10).
10. The developer can supply a content function that receives the current hits and the pointer position, and returns either a DOM Node, which is placed in the panel, or a string, which is rendered as text. It replaces the default content. Chart-type features may export such functions; FEAT-030 exports the nucleotide one.
11. All consumer-supplied strings (series names, item labels, label-callback output, formatter output, string content) are rendered as text, never parsed as HTML.
12. The panel's content and position update at most once per frame, driven by the `hover` event. Rows are updated in place when the set of hit series is unchanged, rather than rebuilt.
13. The panel uses the theme's tooltip surface, border, text and font variables (FEAT-008). It exposes the tooltip `::part` name FEAT-008 defines, so host CSS can style it.
14. Supports `update(options)`, so formatter, label or content changes through the `plugins` prop apply without reinstalling.
15. On dispose, the panel and all its listeners and subscriptions are removed.

## 6. Acceptance criteria

**Happy path**
- **Given** a line chart with three series and `chartTooltip()` **When** the pointer rests over the plot **Then** a panel appears near the pointer, with an x header and one row per series showing a swatch in that series' colour, its name and its value at the hit.
- **Given** the panel is visible **When** the pointer moves along the plot **Then** the values update on the next frame, and the panel follows the pointer.
- **Given** the panel is visible **When** the pointer leaves the plot area **Then** the panel is hidden.
- **Given** a time x scale **When** the panel shows **Then** the header shows the hovered time as a date/time, not a raw number.

**Formatting and labels**
- **Given** a value formatter that returns `v.toFixed(2) + ' ms'` **When** hovering **Then** each row's value reads like `12.35 ms`.
- **Given** a label callback returning `"design-" + index` **When** hovering a point at index 42 **Then** that row shows `design-42`.
- **Given** a content function returning a DOM node **When** hovering **Then** that node is shown in the panel in place of the default content.
- **Given** a content function returning the string `<img src=x onerror=alert(1)>` **When** hovering **Then** that literal text appears, and no image element is created.
- **Given** a series named `<b>Loss</b>` **When** hovering **Then** the row shows the literal text `<b>Loss</b>`.

**Visibility and placement**
- **Given** one series is hidden **When** hovering **Then** that series has no row.
- **Given** the pointer near the chart's top-left corner **When** the panel shows **Then** it flips to the pointer's other side and stays fully inside the chart.
- **Given** the panel is between the pointer and a data point **When** the user drags to pan (with `chartPan`) **Then** the pan behaves exactly as if the panel weren't there.

**Polar**
- **Given** a pie chart with `chartTooltip()` **When** hovering a slice **Then** one row shows the slice's swatch, label and value, and no x header is shown.

**Empty states**
- **Given** a chart with no data **When** the pointer moves over the plot **Then** no panel appears and no error is reported.
- **Given** a scatter chart where no point is within the chart's hit radius **When** hovering empty space **Then** no panel appears.

**Errors**
- **Given** a content function or formatter that throws **When** hovering **Then** the error is reported through the `error` event, naming the plugin, the panel is hidden for that frame, and the chart keeps running.

**Lifecycle and isolation**
- **Given** a host component that renders `ChartGL` with `chartTooltip()` **When** the user hovers continuously **Then** the host component does not re-render because of the tooltip.
- **Given** a mounted chart **When** `chartTooltip()` is removed from the `plugins` prop **Then** the panel element is removed from the shadow root, and hovering shows nothing.

**Theming**
- **Given** host CSS targeting the tooltip's `::part` **When** the panel shows **Then** the host styles apply.
- **Given** the theme's tooltip variables are set **Then** the panel uses them.

## 7. User experience

- Hovering the plot shows a compact panel beside the pointer: a header with the position on the x axis, then a row per series with a coloured swatch, the series name and the value.
- The panel stays inside the chart and never blocks interaction.
- On scatter-type charts it shows the single nearest point; on pies, the hovered slice.
- It disappears as soon as the pointer leaves or nothing is under it.
- There is no loading state: content appears on the first frame after the pointer moves.
- Per the accessibility baseline, the tooltip is pointer-only in v1. It is not keyboard-reachable and its content is not announced to screen readers.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/plugins/chart-tooltip/`:
  - subscribes to the `hover` event through `core/plugin-api` (FEAT-005), and never calls other plugins (AD-004);
  - places the panel in the HTML overlay, with flip/clamp positioning;
  - builds the default content (header and rows) from hits;
  - updates rows in place, rather than rebuilding them on every frame as legacy did;
  - supports the label callback and the custom content function (Node or text);
  - styles from theme variables via CSSOM and exposes the `::part`;
  - removes everything on dispose.
- Public export `chartTooltip` and its option types, including the hit and content-function types re-exported from the plugin API, with TSDoc.
- Docs page **Plugins → chartTooltip**, with live examples:
  - default content on a multi-series line chart;
  - value formatting;
  - a label callback (per-point IDs by index);
  - custom DOM content.

  The page states the "text, never HTML" rule.
- No automated tests are required for `plugins/` (AD-011 team default). Verification is manual, through the docs examples.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`chartTooltip(options?)`** — `plugins/chart-tooltip`. Configurable, all optional:
  - x label for the header (the legacy default was `"X"`; see §20);
  - x formatter;
  - value formatter;
  - label callback `(seriesId, index) → string` (Architecture §10 names it `getPointLabel`);
  - content function `(hits, pointer) → Node | string`;
  - pointer offset (legacy 12 px).

  Implements `update(options)`.
- **Consumes** the `hover` event and the hit type defined by FEAT-005. Emits no events of its own. The `onHover` callback (FEAT-009) works whether or not this plugin is installed.
- **Exposes** the tooltip `::part` name defined by FEAT-008.

## 12. Security requirements

- Series names, item labels, category labels, label-callback output, formatter output and string content are all potentially end-user-controlled (Architecture §5 trust boundary). They are inserted only through `textContent` or D3 `.text()`.
- Custom content is accepted only as a DOM Node (the developer builds it) or as text. An HTML-string option is not offered (Architecture §11).
- Swatch colours are set through CSSOM properties, never string-built `style` attributes.
- The tooltip never logs hit values (Architecture §15).

## 13. Performance requirements

- Tooltip work is bounded by the number of hits, not by data size. The hits themselves come from O(log n) or grid lookups (Architecture §12).
- At most one DOM update per frame. Hovering must not add measurable frame time at the §4 targets, which FEAT-016 checks with the tooltip installed.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Formatter, label callback or content function throws | Reported via the `error` event, naming the plugin; the panel is hidden for that frame; the next hover retries |
| Content function returns neither a Node nor a string | Development: a descriptive `ChartGLError`. Production: the panel is hidden for that frame |
| Hits from several chart-type plugins (e.g. accuracy curve line + band) | All rows are shown, grouped in plugin order |

## 15. Edge cases

- Many series (dozens) hit at once: the panel could outgrow the chart (§20).
- A very small chart where the panel can't fit on any side: it is clamped to the top-left of the chart.
- Pointer over the padding area (axes): there are no hits, so the panel is hidden.
- The chart resizes or the viewport changes while the panel is visible: the content refreshes on the next `hover` frame.
- Series renamed or recoloured while hovering: the next frame shows the new name and colour.

## 16. Dependencies

- **FEAT-005** — hard. The `hover` event and hit type are the tooltip's only input.
- **FEAT-008** — hard. Surface colours, font and the `::part` name.
- **FEAT-009** — hard. The docs examples mount through `ChartGL`, and the React-isolation criterion is checked there.
- **FEAT-010** — hard. The first chart that produces hits, used for verification and the docs examples.
- FEAT-004 (HTML overlay) comes in transitively, through FEAT-005.
- **Existing** `time-chart/chart/src/plugins/tooltip-chart-plugin.ts` and `nucleotideTooltip.ts`: the extraction source.
- **Consumers** — chart types FEAT-017 to FEAT-030 produce hits this plugin renders. FEAT-030 supplies a content function for nucleotide logos.

## 17. Out of scope

- Crosshair lines and hover markers (FEAT-031).
- The nucleotide-specific tooltip layout, reference-base display and guide line (FEAT-030).
- Hit-testing itself (each chart type, through FEAT-005's contract).
- Keyboard access and screen-reader announcement of tooltip content (accessibility baseline).
- Pinned or click-to-stick tooltips.
- HTML-string content.

## 18. Test scenarios

- A multi-series line chart: rows, swatches, names, values; hide a series; rename a series while hovering.
- Placement at all four corners and at the chart centre.
- Pan with the panel visible.
- Value formatter, x formatter on a time scale, label callback by index.
- Content function returning a Node; returning a malicious string; throwing.
- Pie chart hover (once FEAT-028 exists) and scatter hover (once FEAT-023 exists).
- Remove the plugin at runtime.
- Count host renders while hovering (React DevTools profiler): zero from the tooltip.
- The docs example under the team CSP: no violations.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied.
- [ ] TSDoc on `chartTooltip`, its options and the content/label function types.
- [ ] Docs page **Plugins → chartTooltip** with the four live examples.
- [ ] Lint passes: boundaries and raw-HTML sinks. Typecheck passes.
- [ ] The panel, listeners and subscriptions are removed on dispose.
- [ ] Examples run under the team CSP on the docs preview.
- [ ] No automated tests for `plugins/` (AD-011 team default). Manual verification is recorded in the PR.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| On ordered charts, should rows show the nearest actual point of each series (the `hitTest` result, this spec's default) or a value linearly interpolated at the pointer's x (legacy tooltip behaviour)? Interpolated values have no point index, so the label callback could not apply to them. | No — show nearest points until decided | User |
| What does the header show when hits from different series have different x values (nearest points)? The pointer's x (legacy, this spec's default), or each hit's own x? | No | User |
| Should the x header label default to `"X"` (legacy) or be omitted unless set? | No | User |
| Maximum rows: with many series, cap the rows ("+N more") or let the panel scroll? | No — show all until decided | User |
| Should a chart-type plugin be able to supply a default content function automatically (a contract addition in FEAT-005, AD-004), or must the developer always pass it explicitly (e.g. `chartTooltip({ content: nucleotideTooltipContent })`)? | No — explicit for now | User / Architect |
