---
id: FEAT-014
title: Legend
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-014 — Legend

## 1. Summary

`chartLegend` lists what a chart shows: one item per series, or per category or slice, each with a colour swatch and its name. Activating an item shows or hides what it stands for. It is generic across chart types because it reads the chart-type plugins' `legendItems()` contract, and it is the first control the library renders, so it meets the v1 accessibility baseline: keyboard-operable, visible focus, and state exposed to assistive technology.

## 2. User story

> As an **end user**, I want to see which colour is which series and switch series on and off, so that **I can focus on the data I care about**.
>
> As an **end user relying on a keyboard or screen reader**, I want to reach and toggle legend items without a mouse, so that **I'm not locked out of the chart's only built-in control**.

## 3. Context

- **Extraction (Architecture §7):** `time-chart/chart/src/plugins/time-chart-legend-plugin.ts` is refactored into `plugins/chart-legend`, "driven by `legendItems`; hard-coded colours replaced by theme variables".
- **Legacy behaviour** (`time-chart-legend-plugin.ts`):
  - an absolutely positioned element 20 px from the chart's top-right corner;
  - a collapsible dropdown, with a clickable "Legend ▼" `div` (not a button, so not keyboard-reachable) that shows or hides an item list;
  - the list is capped at 200 px high and scrolls;
  - each item has a checkbox, a swatch (series colour, height equal to the line width) and the series name as text;
  - changing a checkbox sets the series' `visible` and redraws;
  - items for removed series were never removed (a bug, not carried over);
  - hard-coded fonts and colours.
- **Governing architecture:**
  - §9: `legendItems` keeps the legend generic;
  - §10: visibility is a uniform/LUT change, never a data re-upload;
  - §11: names rendered as text;
  - §20 accessibility, resolved by the user on 2026-12-15 as the **v1 baseline**: library-rendered controls are keyboard-operable, with visible focus and exposed state;
  - AD-004, AD-009 (works for polar charts too).
- **Builds on:** the `legendItems` contract and the item toggle action (FEAT-005); series style and visibility in the series registry (FEAT-004); the HTML overlay (FEAT-004); theme variables, including the focus ring and the `::part` names (FEAT-008); `ChartGL` (FEAT-009). Verified first on the line chart (FEAT-010).

## 5. Functional requirements

1. `chartLegend(options?)` is a decoration plugin that supports both Cartesian and polar coordinates.
2. It shows one item per entry returned by the `legendItems()` of every installed chart-type plugin, in plugin order and then item order. Each item shows a colour swatch and the item's label.
3. An item's state reflects its visibility. Hidden items stay listed but are visually de-emphasized (§20 decides the exact treatment).
4. Clicking an item, or pressing Enter or Space while it has focus, invokes that item's toggle. The series, category or slice is shown or hidden on the next frame.
5. Toggling changes visibility only. GPU-rendered charts update through uniforms or LUTs and re-upload no data (Architecture §10).
6. Every item is a focusable control in the page's tab order, with an accessible name equal to its label and an exposed on/off state (e.g. pressed or checked). Focus is visible, using the theme's focus-ring variable (FEAT-008).
7. After an item is toggled, focus stays on it. If the focused item disappears (its series is removed), focus moves to the next item, or to the legend itself if it was the last.
8. The legend reflects changes by the next frame:
   - series added, removed, renamed or recoloured;
   - visibility changed through the handle;
   - categories or slices added or removed by the chart-type plugin.

   Items for removed series are removed.
9. The legend is placed in a configurable corner of the chart. The default is top-right, as in legacy. When the items don't fit, the list scrolls instead of growing past the chart.
10. The layout follows §20: collapsible (legacy) or always visible. If it is collapsible, the expand/collapse control is itself a keyboard-operable button that exposes its expanded state.
11. Item labels come from series names or item labels and are rendered as text. Swatch colours are set through CSSOM.
12. The legend uses the theme's legend surface, border, text, font and focus variables. It exposes the legend `::part` name FEAT-008 defines.
13. Supports `update(options)`, so position and layout options change without reinstalling.
14. On dispose, the legend element and all its listeners are removed. Disposing never leaves focus on a removed element.

## 6. Acceptance criteria

**Happy path**
- **Given** a line chart with three series and `chartLegend()` **When** it mounts **Then** a legend near the top-right lists three items, in series order, each with a swatch in its series' colour and its name.
- **Given** the legend **When** the user clicks the item "Loss" **Then** the "Loss" line disappears on the next frame, and the item shows its off state.
- **Given** "Loss" is hidden **When** the user clicks the item again **Then** the line reappears.
- **Given** a pie chart with five slices and `chartLegend()` **When** it mounts **Then** five items are listed, one per slice. Toggling one hides that slice.

**Keyboard and assistive technology**
- **Given** a page with a chart and a legend **When** the user presses Tab **Then** focus reaches the legend's items (and its expand control, if collapsible) in order, and a visible focus indicator is shown.
- **Given** a legend item has focus **When** the user presses Space **Then** the item's series toggles and focus stays on the item.
- **Given** the same **When** the user presses Enter **Then** the series toggles.
- **Given** a screen reader **When** focus moves to an item **Then** it announces the item's label and its on/off state, and announces the new state after toggling.
- **Given** a collapsible legend **When** its expand control has focus and the user presses Enter **Then** the list opens and the control's expanded state is exposed.

**Updates**
- **Given** a mounted legend **When** the developer adds a series through the `series` prop **Then** a new item appears on the next frame.
- **Given** a mounted legend **When** a series is removed **Then** its item is removed. If that item had focus, focus moves to the next item.
- **Given** a mounted legend **When** a series is renamed or recoloured **Then** the item's label or swatch updates on the next frame.
- **Given** a series hidden through the handle **When** the next frame renders **Then** its legend item shows the off state.

**Performance and isolation**
- **Given** a line chart with 10M points **When** an item is toggled **Then** the change appears on the next frame without any data re-upload (verifiable with `debugWebGL` call logging or a GPU inspector), and the host React component does not re-render.

**Validation and security**
- **Given** a series named `<img src=x onerror=alert(1)>` **When** the legend renders **Then** that literal text is shown and no image element exists.

**Empty and overflow states**
- **Given** a chart with no series **When** it mounts with `chartLegend()` **Then** the legend shows no items and takes no keyboard focus, and no error is reported.
- **Given** a chart with 40 series **When** the legend renders **Then** the item list scrolls within the chart's bounds and doesn't overflow the chart.

**Lifecycle**
- **Given** a mounted legend **When** `chartLegend()` is removed from the `plugins` prop **Then** the legend element is gone, and all series keep their current visibility.

## 7. User experience

- A compact legend sits in a corner of the chart (top-right by default). Each item shows a coloured swatch and the series name.
- Clicking an item toggles that series on or off immediately; hidden items stay in the list in a muted state, so they can be turned back on.
- Keyboard users Tab into the legend. Each item is a toggle they operate with Space or Enter, with a clearly visible focus ring. Screen readers announce each item's name and whether it is shown.
- If the items don't fit, the list scrolls.
- There are no loading or error states: the legend mirrors the chart's current series.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/plugins/chart-legend/`:
  - reads `legendItems()` through `core/plugin-api` (FEAT-005), and never imports chart plugins (AD-004);
  - renders items in the HTML overlay as native, focusable toggle controls with accessible names and states;
  - handles click, Enter and Space;
  - keeps focus stable across updates;
  - places itself in the configured corner and scrolls on overflow;
  - implements the layout chosen in §20;
  - styles from the theme (CSSOM), including the focus ring, and exposes the `::part`;
  - refreshes when series or items change;
  - cleans up completely on dispose.
- Public export `chartLegend` and its option types, with TSDoc.
- Docs page **Plugins → chartLegend**, with live examples:
  - a multi-series line chart;
  - a pie chart, once FEAT-028 exists;
  - theming the legend through `::part`.

  The page includes a short accessibility note: what is keyboard-operable and what is announced.
- No automated tests are required for `plugins/` (AD-011 team default). Keyboard and screen-reader behaviour is verified manually, at least with a keyboard and one screen reader (e.g. VoiceOver or NVDA).

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`chartLegend(options?)`** — `plugins/chart-legend`. Configurable, all optional:
  - corner position (default top-right);
  - layout, collapsible or always visible (default per §20);
  - initial collapsed state, if collapsible.

  Implements `update(options)`.
- **Consumes** `legendItems()` (id, label, colour, visible, toggle; FEAT-005). Emits no events of its own. Visibility changes surface through the series registry (FEAT-004).
- **Exposes** the legend `::part` name defined by FEAT-008.

## 12. Security requirements

- Series names and item labels (potentially end-user-controlled) are inserted only through `textContent`, never as HTML (Architecture §11).
- Swatch colours come from series or theme values and are applied through CSSOM properties, never string-built `style` attributes.

## 13. Performance requirements

- Toggling visibility never re-uploads data (Architecture §10).
- Legend updates touch only changed items and never rebuild the whole list on every frame. Hover and streaming frames that don't change items cost the legend nothing.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| An item's toggle throws (custom chart-type plugin) | Reported via the `error` event, naming the plugin; the item keeps its previous state; the legend stays operable |
| Two items with the same id from different plugins | Both are shown. Ids are scoped per chart-type plugin (FEAT-005 contract) |

## 15. Edge cases

- Removing the focused item's series.
- A chart with both line and area chart-type plugins: items from both, grouped in plugin order.
- Very long series names: the label is truncated visually but its full text stays available, at least through the accessible name.
- Toggling every series off: the plot is empty, the legend stays, and any item can be turned back on.
- A chart much smaller than the legend: the legend scrolls inside the chart's bounds.

## 16. Dependencies

- **FEAT-005** — hard. `legendItems()` and the toggle action are the legend's only data source.
- **FEAT-008** — hard. Colours, font, focus ring and the `::part` name.
- **FEAT-009** — hard. The docs examples and the React-isolation criterion run through `ChartGL`.
- **FEAT-010** — hard. The first chart that implements `legendItems`, used for verification and the docs.
- FEAT-004 (series registry, HTML overlay) comes in transitively, through FEAT-005.
- **Existing** `time-chart/chart/src/plugins/time-chart-legend-plugin.ts`: the extraction source.
- **Consumers** — every chart-type feature (FEAT-017 to FEAT-030) supplies items. Category-level toggling is used by FEAT-023 and FEAT-025, and slice toggling by FEAT-028.

## 17. Out of scope

- Continuous colour-scale legends (colour bars) for metric colouring (FEAT-025) or heatmaps (FEAT-027). `legendItems` is discrete.
- Custom item renderers.
- Drag-to-reorder.
- Legends placed outside the chart's host element.
- Keyboard navigation of data points (accessibility baseline).

## 18. Test scenarios

- Multi-series line chart: click, Enter and Space toggles; focus stays on the item; the visible focus ring.
- Screen reader (VoiceOver or NVDA): the name and state are announced before and after toggling.
- Add, remove, rename and recolour series while the legend is open, including removing the focused item.
- Toggle with 10M points: no re-upload, and no host re-render.
- 40 series: scrolling, and no overflow outside the chart.
- A malicious series name is rendered literally.
- Host CSS through `::part`, and theme variables.
- Remove the plugin: the element is gone and visibility is preserved.
- Pie chart items (once FEAT-028 exists).

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied.
- [ ] Accessibility baseline met: focusable items with accessible names and states, Enter/Space activation, visible focus, focus kept on updates. Manually verified with a keyboard and one screen reader.
- [ ] TSDoc on `chartLegend` and its options.
- [ ] Docs page **Plugins → chartLegend** with live examples and an accessibility note.
- [ ] Lint passes: boundaries and raw-HTML sinks. Typecheck passes.
- [ ] Element and listeners removed on dispose.
- [ ] Examples run under the team CSP on the docs preview.
- [ ] No automated tests for `plugins/` (AD-011 team default).

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Layout: keep the legacy collapsible "Legend ▼" dropdown, or show an always-visible list? Or offer both through an option, and if so, which is the default? | No — implement an option. *Assumption:* default to always visible, since a collapsed legend hides the series' colours until opened. Confirm | User |
| How are hidden items shown: a dimmed swatch and label, a struck-through label, an empty checkbox (legacy), or a combination? | No — implementer's call within the theme | Implementer, noted in `things-to-flag.md` |
| Which control semantics: toggle buttons (pressed state) or checkboxes (checked state)? Both meet the baseline; legacy used checkboxes. | No — implementer's call | Implementer |
| Should the swatch reflect the mark style (line width or dash for lines, filled square for areas and bars), as legacy showed the line width, or always be a filled square? | No | User |
