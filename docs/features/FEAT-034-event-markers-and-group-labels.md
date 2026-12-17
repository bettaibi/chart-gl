---
id: FEAT-034
title: Event markers and group labels
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-034 — Event markers and group labels

## 1. Summary

This feature delivers two small annotation plugins salvaged from time-chart:

- `chartEvents` marks points in x, such as deployments, epochs or phase changes, with a dashed vertical line and a name.
- `chartGroupLabels` draws a bracket with a label to the right of the plot, spanning a y-range, to name a group of rows or series.

Both draw only what the application developer gives them, and both can be updated at runtime.

## 2. User story

> As an **application developer**, I want to annotate a chart with named x-positions and labelled
> y-ranges, so that end users can relate the data to events and groupings without me drawing overlays
> myself.

## 3. Context

- **Extraction (Architecture §7).** Both are rated **Keep**:
  - `time-chart/chart/src/plugins_extra/events.ts` → `chart-gl/src/plugins/chart-events/`;
  - `time-chart/chart/src/plugins/group-labels-plugin.ts` → `chart-gl/src/plugins/chart-group-labels/`.
- **Legacy `events` behaviour:**
  - The input is a list of `{ name, x }`.
  - Each event is a vertical line at `xScale(x)`, from the top of the chart to the bottom of the plot area. The line is `currentColor`, width 1, dash `2 1`, opacity 0.7.
  - The name is drawn as text 5 px right of the line, at the top padding.
  - The plugin redraws on every model update and uses D3 data joins with `.text()`.
  - The caller mutated a readonly array in place and then called `update()`.
- **Legacy `groupLabels` behaviour:**
  - The input is a list of `{ label, yStart, yEnd, color? }`.
  - Each group is drawn at `plot right edge + offset` (default 10 px):
    - a vertical bracket line from `y(yStart)` to `y(yEnd)` (stroke default `#808080`, width default 2);
    - horizontal caps of `horizontalCapLength` (default 10 px) at both ends, pointing back toward the plot;
    - the label as bold text (font size default 12) 4 px right of the bracket, vertically centred, filled with the group's colour (default `#00ff00`).
  - It redraws on resize and on update after a 10 ms timeout. `setGroupLabels(list)` replaced the list.
  - It removed its elements by querying classes across the **whole** SVG layer, so two instances deleted each other's output.
- **What changes:**
  - **Theme colours.** Defaults come from the theme (FEAT-008) instead of `currentColor`, `#808080` and `#00ff00`. Per-group colour overrides stay.
  - **Runtime updates.** Data and options update through `update(options)` or the runtime API, not by mutating caller arrays.
  - **Isolated instances.** Each instance owns its own SVG group, so several instances (with distinct names, AD-003) coexist.
  - **No timeout.** Group labels redraw within the frame on viewport change and resize, instead of on a timeout.
  - **Plugin API only.** Both use only `core/plugin-api` (AD-004).
- **Governing sections:** Architecture §7, §9, §11 and §21.

## 5. Functional requirements

**chartEvents**

1. `chartEvents(options?)` returns a decoration plugin that supports only Cartesian coordinates. Its options carry a list of events, each with a name and an x value in data units.
2. For each event whose x lies within the visible x domain:
   - a dashed vertical line is drawn at that x, spanning from the top of the chart to the bottom of the plot area, as in legacy;
   - the event's name is drawn as text beside the top of the line.
3. When the viewport changes or the chart resizes, the markers move with their x values in the same frame.
4. The event list can be replaced at runtime, through `update(options)` or the runtime API. Markers for removed events disappear, and markers for new ones appear.
5. Events outside the visible x domain are not drawn. Assumption: legacy didn't clip, and could draw over the axis padding; see §20.

**chartGroupLabels**

6. `chartGroupLabels(options?)` returns a decoration plugin that supports only Cartesian coordinates. Its options carry a list of groups, each with a label, `yStart`, `yEnd` and an optional colour.
7. Each group is drawn to the right of the plot area at the configured offset:
   - a vertical bracket spanning `yStart` to `yEnd` in data units;
   - caps at both ends pointing toward the plot;
   - the label as bold text vertically centred beside the bracket.
   Defaults are legacy: offset 10, stroke width 2, font size 12, cap length 10. Colours come from the theme, with the group's own colour used for its label when given.
8. Brackets and labels follow viewport changes and resizes in the same frame.
9. The group list and the visual options can be replaced at runtime, through `update(options)` or the runtime API.

**Both**

10. Two instances of the same plugin with distinct names coexist on one chart. Updating or disposing one never affects the other's output.
11. Neither plugin intercepts pointer events.
12. All names and labels are rendered as text only.
13. On dispose, each plugin removes everything it created and releases its subscriptions.

## 6. Acceptance criteria

**Happy path**
- **Given** a line chart with `chartEvents({ events: [{ name: 'deploy', x: 120 }] })` and 120 inside the visible domain **When** the chart renders **Then** a dashed vertical line appears at x = 120 with the text "deploy" beside its top.
- **Given** that chart **When** the user pans so x = 120 moves **Then** the marker moves with it in the same frame.
- **Given** `chartGroupLabels({ groups: [{ label: 'Group A', yStart: 0, yEnd: 10 }] })` **When** the chart renders **Then** a bracket spans y = 0 to y = 10 just right of the plot, with caps at both ends and "Group A" in bold beside it.
- **Given** a group with its own colour **When** it renders **Then** its label uses that colour and the bracket uses the theme's stroke colour.

**Updates**
- **Given** an events plugin showing two events **When** the host passes a list with one different event **Then** exactly that one marker is shown.
- **Given** a group-labels plugin **When** the host replaces the group list through the runtime API **Then** the brackets update without reinstalling the plugin.

**Isolation**
- **Given** two `chartGroupLabels` instances named `left-groups` and `right-groups` **When** one is removed from `plugins` **Then** the other's brackets and labels remain.

**Validation and security**
- **Given** an event named `<b>x</b>` **When** it renders **Then** the literal text `<b>x</b>` is shown and no `<b>` element exists.

**Empty states**
- **Given** an empty event list **When** the chart renders **Then** no markers are drawn and nothing throws.
- **Given** an event whose x is outside the visible domain **When** the chart renders **Then** no marker is drawn for it, and it appears once the user pans it into view.

**Errors**
- **Given** a pie chart **When** either plugin is installed in a development build **Then** installation throws a `ChartGLError` for the unsupported coordinate system.

**Cleanup**
- **Given** both plugins installed **When** they are removed from `plugins` **Then** none of their elements remain in the chart's shadow root.

## 7. User experience

- **Event markers** are subtle dashed vertical lines with short names at the top, in the theme's text colour at reduced opacity. They don't block hovering or panning.
- **Group labels** sit in the right-hand margin, so they need enough right padding (FEAT-004 padding option). With the default right padding, long labels are cut off at the chart edge; the docs example sets the padding.
- **Accessibility.** These are static decorations, and nothing is focusable.

## 8. Frontend scope

All work is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/plugins/chart-events/` and `chart-gl/src/plugins/chart-group-labels/`: one self-contained module each, using D3 data joins on the plugin's own SVG group. Use only `core/plugin-api` (AD-004).
- A cheap `update(options)` and a runtime API for replacing the data list in each.
- Export both factories and their option types from `chart-gl/src/index.ts`.
- Docs pages **Plugins/chartEvents** and **Plugins/chartGroupLabels**: purpose, a live example (a line chart with events or group labels, and a button in the example that replaces the list), a link to the generated options table, and the runtime API.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests
(Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`chartEvents(options?)`** (module `plugins/chart-events`)
  - **Options:** a list of `{ name, x }` (default empty); a line colour override (default: theme).
  - **Runtime API:** replace the event list.
- **`chartGroupLabels(options?)`** (module `plugins/chart-group-labels`)
  - **Options:** a list of `{ label, yStart, yEnd, color? }` (default empty); offset (default 10 px); stroke colour (default: theme); stroke width (default 2); font size (default 12); cap length (default 10 px).
  - **Runtime API:** replace the group list. Legacy name `setGroupLabels`.
- Legacy `enabled` is not carried over. Assumption: a plugin that isn't wanted is not listed (Architecture §3).
- **Events:** none emitted.

## 12. Security requirements

- Event names and group labels are consumer strings, possibly end-user-controlled. They are rendered through text-only APIs: no `innerHTML` or D3 `.html()` (Architecture §11).
- Group and line colours are applied as SVG/CSSOM values, never as string-built `style` attributes. Legacy built a `style` string for the font size; that is replaced.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Installed on a polar chart | Development: install throws `ChartGLError`. Production: the plugin is skipped and reported via `onError` (FEAT-006) |
| An event x, or a group's `yStart`/`yEnd`, that is not finite | That item is not drawn. Development: a warning or `ChartGLError('INVALID_DATA')`. Assumption |
| `yStart > yEnd` | The bracket is drawn between the two values regardless of order. Assumption |

## 15. Edge cases

- Many events close together give overlapping names. They are not thinned (legacy).
- A group whose y-range is partly or wholly outside the visible y domain: see §20, since legacy drew it regardless.
- With no right padding, group labels fall outside the host element and are clipped.

## 16. Dependencies

- **FEAT-006: required.** Positions come from the viewport's scales, and it does the Cartesian-only check.
- **FEAT-010: required.** The docs examples are annotated line charts.
- **FEAT-008: required.** Default colours come from the theme.

## 17. Out of scope

- **Interactive annotations** (clicking or dragging markers): not in legacy.
- **Horizontal reference lines, and annotations at arbitrary x/y points:** not requested.
- **Automatic padding** to fit group labels. The application developer sets the padding (FEAT-004).

## 18. Test scenarios

- Events inside and outside the visible domain; pan and zoom move them; list replacement.
- Group brackets at the correct y positions, following zoom; per-group colour.
- Two group-labels instances, one removed: the other survives.
- Hostile strings in names and labels are rendered literally.
- Remove both plugins: nothing remains.

## 19. Definition of done

- [ ] Functional requirements implemented and acceptance criteria satisfied
- [ ] TSDoc on both factories, their options (with defaults) and runtime APIs
- [ ] Docs pages **Plugins/chartEvents** and **Plugins/chartGroupLabels** with live examples, shown as source, linked to the generated options tables
- [ ] Lint (§7 boundaries, raw-HTML sinks) and typecheck pass
- [ ] Everything created is released on dispose
- [ ] Works under the team CSP on the docs preview
- [ ] No automated tests are required: `plugins/` follows the team default (AD-011, Architecture §14). Verified manually through the docs examples.

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Should events outside the visible x domain be hidden (assumed), or drawn as legacy did, possibly over the axis padding? | No | User decision |
| Should group brackets be clipped to the plot's vertical extent when their y-range is partly out of view, or drawn regardless as legacy did? | No | User decision |
