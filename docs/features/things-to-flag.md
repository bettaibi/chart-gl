# Things to flag

Decisions, trade-offs, deviations and unverified claims that remain after a feature is implemented, for the people who act on them. Newest feature first.

---

## FEAT-035 — Select zoom

### 1. The spec's status stays `ready`: nothing has been checked in a real browser or under the CSP

The following are complete:

- `chartSelectZoom` with `ChartSelectZoomOptions` (`plugins/chart-select-zoom/`), exported from `index.ts`, with TSDoc on the factory and every option and its default;
- the docs page **Plugins → chartSelectZoom**, listed in the navigation and on the Plugins overview, with the live example `chart-select-zoom-basic`: 200,000 points with `chartZoom`, `chartPan` and select-zoom with its gesture spelled out, Zoom x / Zoom y toggles, a **Reset view** button using the handle, and the current domains and modes shown from `onViewportChange`.

`pnpm lint`, `pnpm typecheck`, `pnpm test` (1220 tests, none new, AD-011) and `pnpm build:docs` (351 pages) all pass. One full `pnpm test` run failed `chart-gl-server.test.tsx` once; it passed alone and on the next full run, so it looks like a timing flake under load, not this change.

I ran a throwaway happy-dom test through `ChartCore` and did not commit it. All 15 cases passed:

- Ctrl + drag from (80, 200) to (160, 100) on 0–1000 × 0–100 over 800 × 400 → x 100–200, y 50–75, one `viewportchange`; ⌘ + drag the same;
- x off: rectangle spans the full width, only y changes; y off: the full height, only x changes;
- `minExtent: 10` on x: a 6 px (7.5-unit) selection gives an extent of at least 10;
- a 3 px x drag leaves x unchanged while y zooms; a click changes nothing;
- Escape and `pointercancel` hide the rectangle with no view change;
- a touch gesture with `cancelOnSecondPointer` on is cancelled by a second finger, and with it off the second finger is ignored and the zoom completes;
- with `chartPan`, in both plugin orders, a plain drag pans with no rectangle and a Ctrl drag zooms without panning during the drag;
- `viewport.reset()` returns to the initial view;
- removing the plugin mid-gesture removes the rectangle, restores the cursor and leaves the view unchanged;
- an `x: false` update mid-gesture applies only from the next gesture;
- install on a polar chart throws; `fill` overrides the theme, and an invalid `stroke` falls back to the theme's.

Still unchecked: the gesture with a real mouse, pen and touch screen, the team CSP on the docs preview, and the rectangle's look in dark mode.

### 2. Open question 1 (default gesture): Ctrl/⌘ + primary-button drag, decided by the user

The default is two conditions, `{ buttons: [0], modifiers: ['ctrl'], pointerTypes: ['mouse', 'pen'] }` and the same with `'meta'`, so it's Ctrl on Windows and Linux and ⌘ on macOS. This matches `chartZoom`'s Ctrl/⌘ + wheel. It collides with none of `chartPan`'s plain drags, `chartRangeSelector`'s Shift or `chartSelect`'s Alt.

Consequences:

- **Touch.** Touch contacts carry no modifier, so by default a selection can't start from a touch screen. Legacy started one from any touch or pen contact. A touch gesture can be configured. It takes one-finger drags from the browser (`setTouchHandling`), and it competes with `chartPan`'s one-finger pan by plugin order. The docs say so.
- **Pen.** A pen needs Ctrl/⌘ held too, where legacy took any pen contact.
- **macOS.** Ctrl + click opens the context menu on macOS. ⌘ is the gesture there, and Ctrl isn't suppressed.

I've updated the spec's §20 to record the decision.

### 3. Open question 2 (minimum size): 5 px per axis, decided by the user

An axis dragged across by less than 5 CSS pixels is left unchanged. If both are, nothing happens, so no `viewportchange` fires. This is the same click size as the range selector's. Legacy zoomed on any non-zero extent. The threshold is a constant (`MIN_DRAG`), not an option.

### 4. Escape is listened for on the document while a selection is under way, not on a focused event surface

The spec's legacy notes describe Escape working while the event surface has focus, made focusable with `tabIndex = -1`. Instead, the plugin listens for `keydown` on the document only while one of its selections is under way. Pressing Escape anywhere during the drag cancels it.

Why:

- a selection exists only while the user is dragging in this chart, so there's nothing to confuse it with;
- it doesn't need the surface to have focus;
- it doesn't change the shared event surface's `tabindex`, which would add a click-focus target to every chart that has the plugin.

`chartSelect` uses a similar document listener.

On Escape, the plugin releases the pointer capture itself (`surface.releasePointerCapture`). The arbiter then sees `lostpointercapture`, ends the claim and calls the plugin's `cancel`, which does nothing because the gesture has already ended. This relies on the arbiter's documented `lostpointercapture` handling.

### 5. Options renamed and added, against time-chart's

| time-chart | chart-gl | Why |
|---|---|---|
| `enableX`, `enableY` | `x`, `y` | Same names as `chartPan` and `chartZoom` |
| `mouseButtons` (a `buttons` bitmask) | `gesture`: one `GestureCondition` or a list | Same shape as `chartSelect`'s `gesture`. A list is needed for "Ctrl or ⌘" |
| `cancelOnSecondPointer` | unchanged | |
| none | `stroke`, `fill`, `fillOpacity` | The spec's "rectangle colour overrides" |

In a condition, a field left out takes `onGesture`'s own default (primary button, no modifier, any pointer type). It doesn't take this plugin's default, because the default is two conditions and so has no single per-field value. `chartSelect` instead fills omitted fields from its own default. The docs and TSDoc state the rule.

### 6. The rectangle's colours come from `--chartgl-axis-color`; there's no dedicated theme token

Legacy drew a `currentColor` outline and a `gray` fill, with the whole element at opacity 0.5. Now:

- the outline is the theme's `axisColor`, which defaults to the text colour, so roughly `currentColor`, at stroke-opacity 0.5;
- the fill is `axisColor` at fill-opacity 0.25. On a light theme this gives about legacy's light grey, and it adapts to dark mode through `refreshTheme()`.

The colours are SVG presentation attributes, as in `chartCrosshair`. Nothing is injected into a `<style>` element, where legacy injected CSS.

**Action:** if the team wants a selection colour shared by select-zoom, the range selector and `chartSelect`, FEAT-008 would need a new custom property.

### 7. Smaller behaviours worth knowing

- **Rectangle past the edges.** When the drag leaves the plot area, the rectangle isn't clipped to it and may draw over the axes, as in legacy. It always matches the range that will be zoomed to.
- **View changes during a drag.** If the view changes during a drag, for example from streaming in `follow` mode or a Ctrl + wheel, the start pixel is read through the scales as they are on release, as in legacy. The zoomed axes become `fixed` through `userInteraction: true`. No modes are set explicitly, so FEAT-006's rules apply as the spec asks.
- **Reversed axes.** The requested domain runs in the same direction as the axis' current domain, because the viewport rejects a request that reverses it.
- **Cursor and `user-select`.** During a drag only, the plugin sets `cursor: crosshair` and `user-select: none` on the event surface, and restores the previous inline values when the drag ends, as the range selector does. This adds to the "single writer" concern in FEAT-012 item 9. It's harmless in practice because the values are restored at the end of each gesture.

---

## FEAT-034 — Event markers and group labels

### 1. The spec's status stays `ready`: nothing has been checked in a real browser or under the CSP

The following are complete:

- `chartEvents` with `ChartEventsOptions`, `ChartEventsApi` and `EventMarker` (`plugins/chart-events/`);
- `chartGroupLabels` with `ChartGroupLabelsOptions`, `ChartGroupLabelsApi` and `GroupLabel` (`plugins/chart-group-labels/`);
- exports of all of these from `index.ts`, with TSDoc on the factories, every option and its default, and the runtime APIs;
- the docs pages **Plugins → chartEvents** and **Plugins → chartGroupLabels**, listed in the navigation and on the Plugins overview, with these live examples:
  - `chart-events-basic`: a training loss with zoom and pan, and a button that swaps the `events` option;
  - `chart-group-labels-basic`: six stacked channels, and a button that regroups them through `setGroups`.

`pnpm lint`, `pnpm typecheck`, `pnpm test` (1220 tests, none new, AD-011) and `pnpm build:docs` (349 pages) all pass.

I ran a throwaway happy-dom test through `ChartCore` and did not commit it. It checked:

- marker position (x = 120 → 95.2 px on a 460 px plot over 0–1000), line extent 0 → plot bottom, dash `2 1` and opacity 0.7;
- a name 5 px right of its line at the plot's top;
- `<b>x</b>` rendered literally, with no `<b>` element;
- markers following a pan, an event out of view hidden and appearing once panned in;
- list replacement through reconcile and through `setEvents`, and an empty list;
- a NaN `x` skipped and reported with no name in the message, and a malformed `setEvents` throwing in development;
- install on a polar chart throwing;
- bracket geometry (`M500,343H510V380H500` for 0–10), label position, bold 12 px, a per-group label colour with the bracket in the theme colour;
- clipping under a y zoom and a wholly hidden group;
- `left-groups` surviving the removal of `right-groups`, a style update keeping a `setGroups` list, and nothing left after removing both plugins.

Still unchecked: rendering in a real browser, the team CSP on the docs preview, and the look of both examples in dark mode.

### 2. Open question 1 (events out of view): hidden, as the spec assumed

Events outside the visible x domain, ends included, aren't drawn, so markers never cover the axis padding. Legacy drew them regardless.

### 3. Open question 2 (groups partly out of view): cut at the plot edge, a decision taken here

The spec left this to the user and didn't block on it. A bracket whose range is partly outside the visible y domain is cut at the plot's top or bottom edge, with no cap on that end, so the missing cap shows the range continues. Its label centres on the visible part. A group wholly out of view isn't drawn. Legacy drew brackets regardless, over the padding and outside the chart.

This is a few lines in `place()` in `chart-group-labels.ts`, if the user would rather keep legacy's behaviour.

### 4. Renamed options and API, for consistency

The new names, against time-chart's:

- `groupLabels` → `groups`, as the spec's acceptance criteria write it;
- `horizontalCapLength` → `capLength`;
- `setGroupLabels` → `setGroups`, to match the option. The spec mentioned the legacy name without requiring it.

The events API is `setEvents`. The docs page lists the renames for people migrating.

### 5. Options and the runtime API: whichever came last wins

Inline arrays are re-created on every render, so `sameOptions` sees a new `events` or `groups` array each time and calls `update`. `update` compares the new list's content with the previous options list. It replaces the drawn list only when the content changed. So a list set through `setEvents` or `setGroups` survives unrelated re-renders, and a later change to the option replaces it. The rule is documented on both pages and in the TSDoc.

### 6. Invalid items are skipped, not thrown

§14 offered "a warning or `ChartGLError('INVALID_DATA')`". The behaviour is now:

- **Structural problems throw `INVALID_DATA`, as other plugins' invalid options do:** a list that isn't an array, an item that isn't an object, a `name`/`label` that isn't a string, or an `x`/`yStart`/`yEnd` that isn't a number. Development builds rethrow it and production builds report it. Through the API, development throws and production ignores the call.
- **Non-finite numbers are skipped, not thrown:** that item alone isn't drawn, and development builds report it through `onError` as `INVALID_DATA`, once per list applied. Messages give counts and positions, never names, labels or values (Architecture §15).

### 7. Theme defaults

- **Event lines:** `textColor`, as legacy's `currentColor` was.
- **Event names:** `textColor`, at full opacity. Legacy applied 0.7 only to the line, though §7's wording could be read as dimming the names too.
- **Brackets:** `axisColor`, where legacy used `#808080`.
- **Group labels:** the group's own colour, else `textColor`. Legacy's default was `#00ff00`.

Event names use the theme's `fontSize`, since legacy set none. Group labels keep the `fontSize` option, default 12.

### 8. `kind: 'decoration'`

Both plugins declare `kind: 'decoration'`, as FR 1 and FR 6 ask, where `chartCrosshair` declares `'interaction'`.

---

## FEAT-033 — Range handle

### 1. The spec's status stays `ready`: nothing has been checked in a real browser, under the CSP or with a screen reader

The following are complete:

- `chartRangeHandle`, `ChartRangeHandleOptions`, `ChartRangeHandleApi`, `RangeHandleRange` and `RangeHandleFixedRange` (`plugins/chart-range-handle/`), exported from `index.ts`. The factory, every option and its default, and the runtime API all have TSDoc.
- The docs page **Plugins → chartRangeHandle**, with two live examples:
  - `chart-range-handle-basic`: a line chart with `chartZoom`, `chartPan` and the handles, plus Start/End inputs kept in sync through `onRangeChange` and `setRange`, a `visible` toggle, and the last `onRangeChangeEnd` value;
  - `chart-range-handle-fixed`: a dashed fixed range with a fill, and toggles for clamping, the fixed bars' `visible` and single-bar mode.

  The page is listed in the navigation and on the Plugins overview.

`pnpm lint`, `pnpm typecheck`, `pnpm test` (1220 tests, none new, AD-011) and `pnpm build:docs` (338 pages) all pass.

I ran a throwaway happy-dom test through `ChartCore` and did not commit it. With data from 0 to 1000, it checked:

- default placement at 250/750;
- a drag to 400.4 settling at 400, with label "400" and `onRangeChange` `{400, 750}`, and no second callback for a move that snaps to the same value;
- `onRangeChangeEnd` firing once on release;
- stopping at the other handle and at the data's end (1000);
- `maxWidth: 200` (500/600, drag to 300 → 400) and `minWidth: 50` (drag to 590 → 550);
- the fixed-range clamp (drag to 50 → 100), and dashed fixed bars;
- single-bar placement at 500, a single "Range position" grip, and `min === max` in callbacks;
- Left/Right arrows stepping and firing both callbacks, and no callback when the step is blocked;
- `aria-valuenow` following the range;
- `step: 0.1` snapping to 0.4, not 0.30000000000000004;
- handles out of view pinned at the plot edges;
- `setRange(800, 200)` giving 200/800 with no callback, and `setRange(NaN, …)` throwing in development;
- `visible: false`/`true` through reconcile, hiding the grips and visuals and keeping the range;
- removal mid-drag leaving no element, firing no callback and leaving `document.body`'s cursor untouched;
- a grip drag never reaching another plugin's `onGesture` claim or the `hover` event, while a drag on the event surface was still claimed;
- an invalid `regionColor` reported as `INVALID_DATA`.

Not checked:

- a real mouse, pen or touch drag, and the docs example with `chartPan` in a real browser. happy-dom does no layout, so label measurement (`getBBox`) ran only on its estimate fallback;
- the cursor while a captured drag leaves the grip (§20, last question). It should stay `col-resize` because the grip holds pointer capture, but nobody has looked in Chrome, Firefox or Safari;
- focus-ring visibility and the screen reader announcement (role `slider`, name, `aria-valuetext`) with NVDA, VoiceOver or JAWS;
- the team CSP, which no page passes until FEAT-001 item 1 is fixed.

**Action:** After FEAT-001 item 1 is fixed, the maintainer does the following on `/plugins/chart-range-handle/` of the docs preview in Chrome, Firefox and Safari:
- drag the handles, including off the grip and outside the chart;
- drag a handle with touch;
- Tab to each handle and use the arrows;
- check the focus ring;
- listen with one screen reader;
- check that a grip drag doesn't pan.

Then set the status to `done`. FEAT-033's backend is `not-required`, so the frontend finishing makes it `done`.

### 2. No `core/plugin-api` addition: the grips live in the plugin's HTML container, which the core already stacks above the event surface

§8 asked for an addition if the context couldn't layer elements above the event surface. It can. `ChartLayers` stacks the HTML overlay above the event surface, and plugin content opts in with `pointer-events: auto`, as `chartLegend`'s buttons do. Each grip captures the pointer on itself, with listeners released by `ctx.signal`. There are no document-level listeners, and the gesture arbiter never sees grip events, so pan, zoom, `chartSelect` and `chartRangeSelector` can't claim them.

Two consequences, both shared with legacy:

- A wheel turned over a grip, a strip 16 px wide by default, doesn't zoom.
- Moving the pointer onto a grip gives the event surface a `pointerleave`, so the tooltip and crosshair hide until the pointer is back on the plot.

The alternative was a new plugin-api layer or a pass-through. It would have needed a FEAT-005 change and gained nothing the spec asks for.

**Action:** none, unless zooming over a grip turns out to matter in use. The fix then would be forwarding `wheel` to the event surface, which is a plugin-api question.

### 3. §20's open questions are implemented as the spec assumed

- **Step.** The configurable `step` defaults to 1 and is used for drag snapping and arrow keys. Snapping trims float residue, so `step: 0.1` gives 0.4, not 0.30000000000000004, and a step of 1 matches `Math.round`. Arrow keys snap too, so a step from 0.25 with `step: 0.1` lands on 0.4.
- **Change-end on keys.** It fires after every arrow step that moves a handle. A blocked step fires nothing. Shift+Arrow, PageUp/PageDown, Home/End and Up/Down aren't handled. Note that the ARIA slider pattern usually maps Up/Down too.
- **Label format.** Legacy's integer / 2-decimal format, with no formatter option. Time axes show epoch milliseconds.
- **Initial placement.** It uses the x domain at install, so a plugin installed before data lands on the placeholder domain.
- **Width rules.** They run after the extent and fixed-range clamps, so `minWidth` can push a handle past them.
- **Cursor.** `document.body`'s cursor is never changed. The cursor comes from the grip and its pointer capture.

**Action:** The user decides each §20 question. Every answer is contained in `range-rules.ts` or `chart-range-handle-options.ts`.

### 4. Labels keep legacy's geometry, which the default padding clips

Selection labels start 9 px below the plot, which is d3-axis's tick length plus padding, exactly as legacy did. That puts them on the x tick-label row, and their opaque box covers the tick labels beneath. The spec's "just below the x-axis tick labels" reads as a row lower, but legacy, which the spec says is kept, drew them on that row. Fixed-range labels start 20 px above the plot.

With the default padding (top 10, bottom 20) and the theme's 12 px font, both are partly clipped by the shadow host's `contain: paint`. The TSDoc and the docs page tell developers to set about 28 px of bottom padding, and about 30 px of top padding with a fixed range. Both examples do. I rejected moving the labels a row lower: it needs about 45 px of bottom padding and departs from legacy.

**Action:** The product owner decides whether labels stay on the tick row or move below it, and whether the plugin should ask for padding itself. That second option would be a plugin-api capability, which doesn't exist today.

### 5. Single-bar mode has one value from the start: the middle of the range

FR 6 says the handles "always share one value", but legacy only collapsed them on the first drag, so a single-bar chart showed two bars until then. Here, three cases put the bar at the middle of the range they're given:
- `initialRange`, or the 25/75% default, which gives the domain's midpoint;
- `setRange(min, max)`, so `setRange(v, v)` puts it at `v`;
- switching `singleBar` on at runtime. The range changes then without a callback, like `setRange`.

Only the start grip is shown, named "Range position". I rejected using `min` instead of the middle: it would be arbitrary for the default placement.

**Action:** The product owner confirms the middle, or names the value to use.

### 6. Visibility follows legacy: the plugin's `visible` hides the fixed range too, and the fixed range's `visible` keeps its fill

- `visible: false` hides everything the plugin draws, the fixed range included. It also removes the grips from the tab order. FR 9 and the AC only name the handles, region and labels, but legacy hid its whole group.
- `fixedRange.visible: false` hides the fixed bars, dots and labels, matching the AC, but not the `fixedRange.regionColor` fill. Legacy didn't hide the fill either. Both are documented.
- Hiding the plugin mid-drag ends the drag and fires `onRangeChangeEnd` once, so a host that tracks the end callback isn't left with an unsettled range. Removing the plugin mid-drag fires nothing.

**Action:** none, unless the product owner wants the fixed range independent of the plugin's `visible`, or its fill hidden with its bars. Either is a few lines in `range-handle-view.ts`.

### 7. The data-extent clamp reads first and last x for ordered series, and the core's data extent for the rest

FR 4.2 and §13 say to read each series' first and last x. That's what happens for ordered columns stores. Hidden series count, as in legacy.

Unordered columns stores (scatter), matrix and records series have no meaningful first and last x. For those, the clamp unions in `ctx.viewport.dataExtent().x`, which the core keeps up to date incrementally, so nothing is scanned. That extent includes chart-type contributions, for example a bar chart's index slots, so on such charts the clamp follows the drawn extent rather than raw x. I rejected scanning unordered x: §13 forbids it.

**Action:** none, unless the range handle is wanted on non-line charts and the clamp feels wrong there.

### 8. The grips' accessible names are invented, fixed English text

The grips are named "Range start", "Range end" and, in single-bar mode, "Range position". Their `aria-valuetext` is the label's text. The spec gives no wording and §10 lists no option for it. This matches `chartLegend`'s fixed "Legend" (FEAT-014, item on its accessible name).

**Action:** The product owner approves the wording, or asks for a `labels` option, for example for localisation.

### 9. Visual details changed from legacy

- **Paint order.** The fixed range now paints behind the draggable region and handles, as FR 3 requires. Legacy painted its fixed bars on top.
- **Fixed bars.** They're SVG lines stroked `width` wide, so a `dashArray` dashes the bar itself. Legacy dashed the outline of a rect, which looked different at widths above 1.
- **Dot rings.** They take the theme's overlay background instead of legacy's hard-coded white, so they read on dark themes.
- **Labels.** They use the theme's overlay background, text colour, font family and font size, 12 px by default where legacy used 10 px sans-serif. Their border stays the handle or fixed colour, as legacy had it.

**Action:** none. Revisit if a side-by-side with time-chart is wanted.

### 10. Callback timing differs slightly from legacy

- `onRangeChange` fires only when a move changes the range. Legacy fired on every `pointermove`, including moves that snapped to the same value.
- `onRangeChangeEnd` still fires once at the end of every drag, as legacy did, even one that changed nothing, such as a click on a grip. It also fires on `pointercancel`.
- A callback that throws is reported as `PLUGIN_FAILED` once per run of failures, not on every move, so a broken callback doesn't flood `onError` during a drag. `chartRangeSelector` reports each throw, but it calls back once per selection.

**Action:** none.

---

## FEAT-032 — Range selector

### 1. The spec's status stays `ready`: no real browser, CSP or manual docs check yet

The following are complete:

- `chartRangeSelector`, `ChartRangeSelectorOptions`, `ChartRangeSelectorApi` and `SelectedRange` (`plugins/chart-range-selector/`), exported from `index.ts`, with TSDoc on the factory, on every option and its default, and on the runtime API;
- the docs page **Plugins → chartRangeSelector**, with one live example (`chart-range-selector-basic`): two 100k-point line series with grid, ticks, `chartZoom`, `chartPan` and the range selector, logging `onRangeSelected` on the page, with a statistics toggle (`update`) and a button calling `reset()`. The page is listed on the Plugins overview.

`pnpm lint`, `pnpm typecheck`, `pnpm test` (1220 tests, none new, AD-011) and `pnpm build:docs` (333 pages) all pass.

A throwaway happy-dom run through `ChartCore` was not committed. With the default padding (left 45, top 10), it checked:

- the rectangle's corner sits at `plotArea.left + pointer`, so under the pointer, not offset by the padding;
- the reported range equals the data under the box's edges, ordered;
- a series named `<img src=x onerror=alert(1)>` shows as that text, and no `img` element exists;
- Points, Min, Max, Mean and Median against a known dataset, with only the series inside the box listed;
- cancelling by Shift `keyup`, by a release without Shift, and by moving out of the plot area, each with no callback;
- a Shift-click under 5 px clearing the rectangle and the panel;
- an empty box firing the callback with the panel hidden;
- a hidden series left out of the panel;
- `reset()` through `plugin(name)`;
- `update` with `showStatistics: false` hiding the panel while keeping the rectangle, and a new `brushColor` applied;
- a Shift-drag not changing the viewport with `chartPan` installed;
- the rectangle following its data range after a viewport request;
- `dispose` leaving no rectangle and no panel.

Separate checks compared the median with a full sort, odd and even counts, on random, sorted, reversed, organ-pipe and heavily repeated inputs up to 1M values.

Not checked:

- the docs example in a real browser with a real mouse and keyboard, including that a plain drag pans. happy-dom gives the event surface a zero-size box, so `chartPan` never moves the view there. Gesture exclusivity itself is covered by the core's committed `gesture-claims` tests;
- the 10M-point acceptance criterion in a browser tab. Node measured about 150 ms to compute statistics over 10M points (item 2);
- the team CSP, which no page passes until FEAT-001 item 1 is fixed;
- Firefox and Safari.

**Action:** After FEAT-001 item 1 is fixed, the maintainer does three things on the docs preview, then sets the status to `done`:
- Shift-drags, plain-drags, Shift-clicks and releases Shift mid-drag on `/plugins/chart-range-selector/` in Chrome, Firefox and Safari;
- in a scratch copy of the example, sets `POINTS` to 10M and selects everything;
- renames a series to `<img src=x onerror=alert(1)>` there and selects it.

FEAT-032 has no backend.

### 2. §20, the median: exact, by copying and selecting in linear time, synchronously

The median stays exact at every size. Each series in the box makes two passes over its points:

1. count, min, max and sum, with no allocation;
2. a copy of the y values inside into one `Float32Array`, which is the y column's own precision.

The median then comes from a three-way-partition quickselect: O(n) on average, iterative, and linear on runs of equal values. If the quickselect exceeds a bound on rounds, which only adversarial input does, it hands the rest of the range to the typed array's native sort, so it never goes past O(n log n). Even counts average the two middle values.

The cost is 4 bytes per point in the box, for the duration of the computation only: 40 MB for 10M points. The buffer is shared by the series of one selection and dropped afterwards. Everything runs synchronously when the selection completes. Node measured about 150 ms for 10M ordered points, and about 170 ms with a full scan (item 3).

Rejected alternatives:
- **An approximate median (sampling, histogram).** It answers no question exactness doesn't, and the panel shows 4 decimals, which would imply a precision it doesn't have.
- **Computing in a worker or in chunks.** It would need transferring or sharing the columns and racing `reset()` and new selections, for a delay that measured well under a second.
- **A buffer kept between selections.** It would hold 40 MB per chart after one large selection.

**Action:** The user confirms the §20 row "Median on multi-million-point selections". If browser measurement (item 1) shows a visible stall, revisit chunked computation.

### 3. Line series given as plain columns are scanned in full, not binary-searched

§8 and §13 ask for binary search over the x range of ordered series. The plugin uses `domainSearch`'s `indexRangeInDomain` when a store reports `ordered: true`, and a full scan otherwise.

Series created from a `SeriesDefinition`'s columns or points, which is how most charts and the docs example are fed, get `ordered: false` stores: `core/series-registry.ts` creates them with `toStore(definition.data, id, false)`. Line and area charts binary-search them anyway, because they treat their series as ordered (`data/ordered-series.ts`). A plugin can't tell which chart type draws a series, so it can't assume the same. Checking order itself would be its own O(n) pass.

The result is correct either way. Only the cost differs: O(n) per series instead of O(log n) plus the points inside. That is a few tens of milliseconds at 10M points.

**Action:** The Product Planner decides whether series definitions should be able to declare ordered x, such as through an `ordered` flag passed to `toStore`, or accepts the scan. No change is needed in this plugin either way.

### 4. §20 and §14 assumptions, implemented as stated

- **Stacked charts.** Statistics use each series' raw `y[0]`, never the stacked value.
- **Store kinds.** Matrix and records series are skipped.
- **Non-finite values.** Non-finite y are excluded. On unordered stores, so is non-finite x.
- **Changes after completion.** Removing a series, hiding it, or changing its data leaves the panel as computed until the next selection or `reset()`. The spec states this for removal only; hiding is treated the same way.
- **After zoom or pan.** The completed rectangle stays on its data range. It's clipped to the plot area and hidden while entirely out of view.
- **Time axes.** The callback gets epoch milliseconds, and the panel shows them with `toFixed(2)`, as §15 says, until a formatter option is decided.

**Action:** The user confirms or overrules each §20 row. Changing one is local to `chart-range-selector.ts` or `range-statistics.ts`.

### 5. Colours and panel placement: legacy values, not theme variables or options

- **Brush colour.** It defaults to the literal `#4285f4` from §10. No theme variable is used. `--chartgl-focus-ring-color` has the same default value, but it means focus, not selection.
- **Panel position.** The panel sits 10 px from the chart's top-left corner, as in legacy. It is capped at 300 px wide and at 400 px high, or the chart's height less 20 px. Like legacy, it covers the top of the y-axis labels.
- **Panel interaction.** The panel takes pointer events so it can be scrolled. A Shift-drag can't start on top of it, and wheel events over it scroll it rather than zoom the chart.
- **Theming.** Host CSS can restyle or move the panel through the `range-statistics*` shadow parts.

**Action:** The user answers the two §20 rows: should the brush default come from a theme variable, and should the panel position be configurable. Either answer means adding an option or a FEAT-008 variable.

### 6. Behaviours the spec doesn't state, chosen here

- **Pointer types.** The claim is `{ buttons: [0], modifiers: ['shift'], pointerTypes: ['mouse', 'pen'] }`, and modifiers must match exactly. Shift with Ctrl, Alt or ⌘ also held doesn't start a selection.
- **Pointer leaving the plot.** The core captures the pointer, so `pointerleave` doesn't fire. Leaving the plot area is detected from move positions instead. A release outside the plot area also counts as leaving it.
- **Shift released unseen.** A move without `shiftKey` cancels, as in legacy. This catches a Shift release the document's `keyup` missed, such as after a window focus change.
- **Cursor and text selection.** During the drag the cursor is a crosshair and `user-select` is off on the event surface, as `chartSelect` does. Without this, Shift + drag extends the page's text selection.
- **Failed starts.** Starting a selection clears the previous one immediately (FR 9). A cancelled or too-small drag therefore also leaves nothing selected.
- **A throwing callback.** An `onRangeSelected` that throws is reported as `PLUGIN_FAILED`, and the selection and panel are kept.
- **Statistics turned back on.** Turning `showStatistics` back on while a selection is shown recomputes and opens the panel.
- **Panel copy.** The wording is legacy's: "Range Statistics", "X Range: a - b", "Points:", and so on. The hyphen separator reads oddly with negative values, such as `-3.00 - -1.00`.

**Action:** none, unless the product owner wants one of these changed. The panel wording is the most likely candidate.

---

## FEAT-031 — Crosshair

### 1. The spec's status stays `ready`: no real browser, CSP or legacy side-by-side check yet

The following are complete:

- `chartCrosshair` and `ChartCrosshairOptions` (`plugins/chart-crosshair/`), exported from `index.ts`, with TSDoc on the factory and on every option and its default;
- the docs page **Plugins → chartCrosshair**, with one live example (`chart-crosshair-basic`): a line chart with the grid, ticks, crosshair and tooltip, and toggles for markers and for one series' visibility. The page is listed on the Plugins overview.

`pnpm lint`, `pnpm typecheck`, `pnpm test` (1220 tests, none new, AD-011) and `pnpm build:docs` (328 pages) all pass.

A throwaway happy-dom run through `ChartCore`, with a test chart type supplying hits, was not committed. It checked:

- the lines cross exactly at the pointer and span the plot area, dashed `2 1`, 1 px wide, in the theme's `axisColor`;
- one marker per hit at the hit's position, outlined in its series' colour, radius 3, filled with the theme's overlay background;
- markers move when data is appended under a stationary pointer (FR 6);
- no marker for a hit whose series doesn't exist, and an item's own `color` winning over its series';
- no hits giving lines and no markers;
- `pointerleave` hiding everything;
- `markers: false`, a colour override and a radius change applied through `update` without a reinstall;
- removal leaving nothing in the shadow root;
- `UNSUPPORTED_COORDINATES` thrown on a polar chart in development;
- an invalid colour reported as `INVALID_DATA`, with the theme's colour used instead.

Not checked:

- the docs example in a real browser, with a real mouse;
- the t-SNE acceptance criterion (FEAT-023). Markers come from hits alone, so it should hold, but no one has hovered a t-SNE plot with the crosshair;
- the team CSP, which no page passes until FEAT-001 item 1 is fixed;
- Firefox and Safari.

**Action:** After FEAT-001 item 1 is fixed, the maintainer runs three checks on the docs preview, then sets the status to `done`:
- hover `/plugins/chart-crosshair/` in Chrome, Firefox and Safari;
- add `chartCrosshair()` to a t-SNE example and hover a point;
- hold the pointer still over `accuracy-curve-streaming` with the crosshair added.

FEAT-031 has no backend.

### 2. §20 is answered: FEAT-005 re-sends `hover` under a stationary pointer

`HoverEvent`'s contract (`core/plugin-contracts.ts`) says the chart sends `hover` again on frames where data, styles, the viewport, the layout or the plugins change under a stationary pointer. The throwaway run confirmed it for an append. The crosshair relies on this for FR 6 and for resizes (§15), and has no frame listener of its own.

**Action:** The Product Planner closes §20.

### 3. Theme sources: the theme has no crosshair values or stroke widths

FR 9 asks for the line colour, the marker fill and the marker outline weight to come from the theme. `ChartTheme` has no crosshair-specific value and no stroke widths. So:

- **Line colour:** `axisColor` (`--chartgl-axis-color`), which defaults to the text colour, as legacy's `currentColor` did. The nucleotide guide line uses it too (FEAT-030 item 6);
- **Marker fill:** `overlay.background` (`--chartgl-overlay-background`), the successor of legacy's `--background-overlay`;
- **Marker outline width:** a fixed 1 px default, overridable with `markerOutlineWidth`. Legacy used each series' `lineWidth`, but hits don't carry one, and 1 px is time-chart's default.

**Action:** The user confirms these, or FEAT-008 adds crosshair theme properties.

### 4. Option names, and a marker's outline follows the item's own colour

The spec left identifiers open. They are `markers`, `color` (the lines), `markerRadius`, `markerFill` and `markerOutlineWidth`, following `chartGrid`'s `color`. Line width and dash pattern are legacy's and aren't options, since the spec asked for none.

A marker's outline is `hit.color ?? series.color`, as the tooltip's swatch is. A bar category coloured from the palette gets a marker in its bar's colour rather than its series'. FR 4 says "series colour"; this matches it whenever the item has no colour of its own.

**Action:** The user confirms the names before the first release.

### 5. Copy I wrote

No spec gave wording for the docs page, its Plugins overview entry, or the example's `accessibleName`, labels ("Markers", "Show validation loss") and series names.

**Action:** The user reviews the copy.

---

## FEAT-030 — Nucleotide logo chart

### 1. The spec's status stays `ready`: the team CSP, other browsers and the legacy side-by-side are unchecked

The following are complete:

- the `svg-glyph` renderer (`renderers/svg-glyph/`), exported as `createSvgGlyphRenderer` with its types;
- per-position stacking (`transforms/position-stack.ts`), with unit tests in `transforms/position-stack.test.ts` (AD-011);
- the `nucleotideLogoChart` plugin and the `nucleotideTooltipContent` content function (`charts/nucleotide-logo-chart/`), with TSDoc on the factory, the renderer, the content function and every option;
- the docs page **Charts → Nucleotide logo chart**, with one live example: a client-generated 2,000-base mutagenesis scan, the tooltip wired through `chartTooltip({ content })`, `viewport={{ x: { minExtent: 2 } }}`, motif and whole-sequence buttons, the legacy-shape conversion and links to the options tables.

`pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build:docs` (325 pages) all pass. `pnpm test` ran 1220 tests; 19 are new, in `transforms/position-stack.test.ts`.

These checks ran and passed:

- **A throwaway happy-dom run through `ChartGL`, with the fake WebGL stub.** Not committed. It covered:
  - A = 0.4, C = 0.1 drawing C on the baseline and A above it, at heights in a 1 : 4 ratio; T = −0.3 below the baseline with a 180° rotation; A = −0.1 directly below the baseline and T = −0.3 below A;
  - the default colours, and a G override reaching the glyphs and the legend swatch while A, C and T kept theirs;
  - the auto y domain covering the stacked totals and 0, `[-0.5, 0.6]` for totals of 0.5 and −0.4, and `[0, 0.55]` for positive-only data;
  - 1,000,000 positions in a 1,000 px chart creating no `<use>` element; a letter under 1 px skipped while the other letter at its position was drawn;
  - hovering position 1234 with A = 0.012345 and G = −0.5 showing "Position 1,234", A "0.01235", C "ref", G "-0.50000", T "ref", with the guide line at that position across the plot area, and both hidden after `pointerleave`;
  - a legend click hiding C, the letters above it moving down, and C's row leaving the tooltip; custom position label, formatters and reference label;
  - empty and all-zero series drawing nothing, reporting nothing, and showing four "ref" rows on hover;
  - non-ascending positions in plain columns reported as `INVALID_DATA`, and thrown by an ordered store;
  - two charts with distinct symbol ids and their own colours; `COORDINATE_CONFLICT` with `pieChart`;
  - an option update applied without a reinstall;
  - no `NaN` or `Infinity` in any attribute at a 20-position zoom, and plugin removal leaving no glyph, symbol, clipping viewport or guide line in the shadow root.
- **The built docs site in headless Chrome, driven over the DevTools protocol.** It was served locally without the CSP header. Real mouse events showed:
  - 120 glyphs on the first motif, coloured A green, C blue, G yellow, T red;
  - hovering position 415 showing "Position 415", A "ref" in italics at reduced opacity, and C, G, T values, with the dashed guide line; both hidden after the pointer left;
  - a legend click on C dropping the glyph count to 91, and C's row leaving the tooltip;
  - **Whole sequence** leaving 0 glyphs; **Second motif** bringing back 75; Ctrl-wheel zooming in to the two-position limit, and a drag pan, with edge letters cut at the plot area's edge (screenshots);
  - no `<canvas>` in the shadow root, no WebGL request, and no console error.

Not checked:

- the team CSP, which no page can pass until FEAT-001 item 1 is fixed;
- Firefox and Safari. `<use href>` and the nested-`<svg>` clip inside a shadow root are the parts most likely to differ;
- the side-by-side comparison with the legacy chart on the same sample data (§18, §19). The stacking rules were checked against `nucleotideChart.ts` by reading it, not by rendering both;
- a person using the example by hand, with a keyboard or a screen reader.

**Action:** After FEAT-001 item 1 is fixed, the maintainer opens `/charts/nucleotide-logo-chart/` on the docs preview in Chrome, Firefox and Safari, hovers, zooms, pans and toggles letters with the mouse and the keyboard, and renders the same scan in the legacy `NucleotideChart` beside it. Once that passes, set the status to `done`. FEAT-030 has no backend.

### 2. §20: the user's decisions, and what I settled inside them

The user decided §20 before implementation:

- **Y auto-range:** stacked totals plus 0. The y domain covers each position's positive and negative stack total over the visible letters, and 0.
- **Hidden letters in the tooltip:** omitted, not shown as "ref". The remaining rows keep A, C, G, T order.
- **Below the letter-width threshold:** nothing is drawn, as in legacy. No fallback bars.
- **Tooltip wiring:** explicit. The developer passes `chartTooltip({ content: nucleotideTooltipContent() })`. No core contract for default tooltip content.
- **Alphabet:** A, C, G and T only. **Positions:** integers only.

Inside those, I settled:

- **The extent follows the visible letters and the series' visibility.** Hiding a letter rescales y. Hiding the whole series contributes `[0, 0]`.
- **When every letter is hidden, hover returns no hit,** so `chartTooltip` hides the panel and the guide line is hidden. Showing an empty header was the alternative; it was rejected as a panel with nothing to read.
- **The data is one columns store with four `y` columns in A, C, G, T order.** The plugin accepts columns stores with exactly four `y` columns. Columns stores have no column names, so order is the contract.

**Action:** The Product Planner moves these answers into FR 12, FR 17, §7 and §15, and closes §20.

### 3. No core change: the y auto-range uses `contributeExtent`

FEAT-006 already lets a chart type replace its series' raw extent through `ctx.viewport.contributeExtent`, as the stacked area and stacked bar charts do for their totals. The logo contributes `y: [lowest negative total, highest positive total]`, which always includes 0. It's cached by store, revision and visible-letter mask, so it's recomputed in O(positions) when the data or the visible letters change, never per frame. An append recomputes it whole; nothing here is incremental, since a logo is rarely streamed.

The logo also contributes **x from half a position before the first to half after the last**, the letters' drawn width. Legacy fitted x to the first and last position, which cut the end letters in half. `contributeExtent`'s TSDoc asks for what the plugin draws, which is the wider range.

**Action:** none, unless the user wants legacy's x fit. That is a one-line change.

### 4. A hit per visible letter, not one hit per position

`HitTestResult` carries one `label`, one `color` and numeric `values`. FR 16 asks for each letter's value, and the tooltip needs each letter's colour, and the content function has no access to the plugin's options. So `hitTest` returns one hit per visible letter at the position, in A, C, G, T order:

- `label` is the letter, and `color` its colour from `letterColors`. This keeps `letterColors` the single source of colour for the tooltip (FR 8).
- `values` is `{ x: position, value }`. A letter without a value has no `value` key: that's FR 16's "marked as having none".
- `index` is the position's row in the store, or **-1** for a position the data doesn't have (§15). `HitTestResult.index` has no "no row" value, and every consumer in the repository reads `index` only through `getPointLabel`.
- `position` is `{ x: the position's pixel, y: the pointer's y }`, so the core never drops the hit for a stack taller than the plot area.

Without `content`, plain `chartTooltip()` shows one row per letter with its value, and a blank value for a letter without one.

**Action:** The Architect confirms -1 as the "no row" index, or adds a field for it in FEAT-005's contract.

### 5. Clipping uses a nested `<svg>`, and symbol ids use a counter

Legacy clipped with a `<clipPath>` referenced by `url(#id)`. The renderer instead draws the glyphs inside a nested `<svg>` sized to the plot area, which clips its content without an id, as the PCA biplot does. Only the four `<symbol>`s need ids, which `<use href>` requires. Each renderer gets the prefix `chartgl-glyph-<salt>-<n>`, a module counter plus a random salt per copy of the module, so two charts, or two logos in one chart, never collide. Ids are never built from symbol keys.

FR 21's "clip path" is this nested `<svg>`, and dispose removes it.

**Action:** none, unless Firefox or Safari mis-resolve `<use href>` inside a shadow root in item 1's check.

### 6. The guide line belongs to the chart, and takes the theme's axis colour

FR 18 puts the guide line in the chart type, since `chartTooltip` knows no chart type. It's drawn whenever a position of the logo is hovered, whether or not `chartTooltip` is installed, and `guideLine: false` turns it off. Its default colour is the theme's `axisColor`, from `--chartgl-axis-color`, which defaults to the text colour. Legacy used a fixed slate grey, `#94A3B8`. No theme variable is a muted line colour; `gridColor` (`#e5e7eb` by default) was rejected as too faint for a 1 px dashed line on white.

**Action:** The user confirms the axis colour, or picks another theme variable.

### 7. "ref" is italic at 60% opacity, and non-finite values show "ref"

Legacy drew reference values in italic grey `#9CA3AF`. FR 17 asks for theme colours, and the theme has no muted text colour, so a reference value is italic at opacity 0.6 against the tooltip's own text colour, which follows the theme in light and dark. The header's rule uses `var(--chartgl-tooltip-border-color)`.

Legacy formatted `NaN` as "NaN". Here a `NaN` or ±Infinity value shows "ref", since FR 2 defines non-finite as "no letter".

**Action:** none, unless a muted text colour is added to the theme (FEAT-008).

### 8. Hover isn't refreshed by a letter toggle or a colour change under a resting mouse

This is the gap FEAT-028 item 8 describes. Hiding a letter through the keyboard while the mouse rests on the plot, or changing `letterColors`, redraws the glyphs on the next frame. But `hover` isn't sent again, so the tooltip and guide line keep the old rows or colours until the mouse moves. A mouse click on the legend doesn't show it, because the pointer leaves the plot area.

**Action:** The core change FEAT-028 item 8 asks for, making `notifyLegendItemsChanged` mark hover stale, fixes this too.

### 9. The page creates detached 2D canvases, but none from the logo

In headless Chrome, the page called `getContext('2d')` twice, and the happy-dom run once, when `chartTicks` was installed. These are `chartTicks`'s text measurement and the theme's colour resolver (FEAT-029 item 7), on detached canvases. The logo and its renderer create none. No `<canvas>` is in the shadow root, and no WebGL context is requested, so §6's "No GPU" criterion and FR 20 hold for the plugin.

**Action:** The Architect's answer to FEAT-029 item 7 applies here too.

### 10. Data errors, extra series and the empty content follow the pie's rules

- **Non-ascending positions** in an ordered store throw when the store is created. In plain columns, the chart checks them in development builds, reports `INVALID_DATA` through `onError` once per revision, and doesn't draw or hit-test the series. This is the line chart's rule. §6 says "raised", and a series set at runtime can't throw from a frame.
- **A second series** with four value columns is reported as `INVALID_DATA` once and ignored, as FEAT-028 item 9 does.
- **`nucleotideTooltipContent` returns `''`** when the hits under the pointer all come from other chart types, so `chartTooltip` shows an empty panel. A logo shares a chart with another chart type only in a custom setup.

**Action:** none.

### 11. Option names differ from legacy's

The spec left identifiers to the implementer. They follow the repository's conventions:

| Legacy | Now |
|---|---|
| `minLetterWidthPx`, `minLetterHeightPx` | `minLetterWidth`, `minLetterHeight`, in CSS pixels, as `hitRadius` |
| `positionFormatter`, `valueFormatter` | `positionFormat`, `valueFormat`, as `chartTooltip`'s `xFormat` and `valueFormat`. `valueFormat` also receives the letter |
| `minDomainExtent: 2` (wrapper) | `viewport={{ x: { minExtent: 2 } }}` (FEAT-006) |

`letterColors`, `fontFamily`, `horizontalPadding`, `positionLabel` and `referenceLabel` keep their names. The tooltip content function has a `plugin` option, the logo's plugin name, for a renamed logo.

**Action:** The user confirms the names before the first release.

### 12. Copy I wrote

No spec gave wording for these:

- **The docs page:** all of **Charts → Nucleotide logo chart**, and its entry on the Charts overview;
- **The example:** its `accessibleName`, the buttons "First motif", "Second motif" and "Whole sequence", the axis titles "Position" and "Δ score", and the series name "Mutagenesis scan";
- **The example data:** a synthetic mutagenesis scan with two motifs. It's random noise with a fixed seed, not a real sequence;
- **The development error messages:** for a second series, non-ascending positions, an invalid letter colour, and each invalid option.

"Position" and "ref" in the tooltip are legacy's.

**Action:** The user reviews the page and the example copy on the docs preview.

---

## FEAT-029 — Radar chart

### 1. The spec's status stays `ready`: the team CSP and other browsers are unchecked

The following are complete:

- the `svg-radial` renderer (`renderers/svg-radial/`), exported as `createSvgRadialRenderer` with its types;
- the radar layout (`transforms/radar-layout.ts`), with unit tests in `transforms/radar-layout.test.ts` (AD-011);
- the `radarChart` plugin (`charts/radar-chart/`), with TSDoc on the factory, the renderer and every option;
- the docs page **Charts → Radar chart**, with two live examples: three training runs across six metrics, and a legend-toggling example that shows the rescale, a fixed maximum and circle rings.

`pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build:docs` (309 pages) all pass. `pnpm test` ran 1201 tests; 17 are new, in `transforms/radar-layout.test.ts`.

These checks ran and passed:

- **A throwaway happy-dom run through `ChartGL`, with the fake WebGL stub.** Not committed. It covered:
  - five spokes, evenly spaced clockwise from the top, labelled in the first series' order; rings; two polygons in the palette's first two colours at fill opacity 0.4;
  - the vertex equal to the maximum on the outermost ring;
  - hover near series B's "Cost" vertex returning one hit with `seriesId`, record `index`, `values` `{ value: 7, dimension: 1 }` and label "B · Cost", the tooltip showing "B · Cost" and 7, and nothing far from every vertex;
  - a legend click hiding A, and the radius domain going from `[0, 10]` to `[0, 9]`; every series hidden, leaving spokes and labels without polygons;
  - resizing to 600 × 400, 800 × 200, 200 × 600 and 120 × 120: always centred, and labels inside the plot area whenever they can fit (see item 7);
  - development throwing `UNSUPPORTED_COORDINATES` for `chartPan`, and `COORDINATE_CONFLICT` for `pieChart`; production skipping them, reporting through `onError`, and drawing the radar;
  - no series, a first series without records, a missing dimension, negative, `NaN` and `Infinity` values, one and two dimensions, all zeros, a fixed maximum, a throwing ring formatter, `update` without a reinstall, and records replaced through the handle;
  - no `<canvas>`, no `getContext` call, and no `NaN` or `Infinity` in any attribute of the shadow root;
  - plugin removal removing every node.
- **The built docs site in headless Chrome, driven over the DevTools protocol.** It was served locally without the CSP header. Real mouse and keyboard events showed:
  - the tooltip reading "Augmented data · Precision 81%" at that vertex, and hidden away from every vertex;
  - "Radial scale: 0 to 88", then "0 to 71" after a legend click hid Large, then "0 to 52" after Enter on the focused Medium item, then "0 to 100" with the fixed maximum and circle rings;
  - the ring label 80 left out next to 88, as designed;
  - at a 420-pixel-wide window, both radars refitting with every label inside the plot area;
  - no `<canvas>` in either shadow root, no WebGL request, and no console error. Screenshots looked right.

Not checked:

- the team CSP, which no page can pass until FEAT-001 item 1 is fixed;
- Firefox and Safari;
- a person using the examples by hand, with a keyboard or a screen reader.

**Action:** After FEAT-001 item 1 is fixed, the maintainer opens `/charts/radar-chart/` on the docs preview in Chrome, Firefox and Safari. They hover, toggle series with the mouse and the keyboard, and confirm in DevTools that the shadow root has no `<canvas>`. Once that passes, set the status to `done`. FEAT-029 has no backend.

### 2. §20: the user's decisions, and what I settled inside them

The user decided all five of §20's questions before implementation:

- **Scale:** one shared scale, 0 to the maximum over the visible series, with a fixed-maximum option (`max`). No per-dimension scales.
- **Missing, negative and non-finite values:** drawn at 0, at the centre, with no error.
- **Ring values:** shown along the 12 o'clock spoke, with a formatter (`ringLabelFormat`) and an off switch (`ringLabels: false`).
- **Ring shape:** polygons by default, circles with `ringShape: 'circle'`.
- **Fewer than three dimensions:** drawn as a line or a dot, with circle rings, and no error.

Inside those, I settled:

- **A vertex drawn at the centre in place of a missing, negative or non-finite value isn't hoverable.** This is consistent with the pie's zero-width slices. A real 0 is a value, so it is hoverable.
- **Series are matched by label and occurrence.** The second "Speed" record matches the second "Speed" dimension. Labels missing from the first series are ignored.
- **The first series gives the dimensions even while it's hidden,** so hiding it doesn't move the spokes.
- **When no visible value is above 0, the maximum is 1.** This covers all zeros, every series hidden, and no series. The alternative for "every series hidden" was to keep the last domain. It was rejected because the picture would depend on toggle history.
- **Rings sit at d3's ticks of the domain, plus one ring on the maximum,** so the outermost ring is always the maximum and the acceptance criterion holds. A ring label that would overlap the one outside it is left out, and the outermost label always shows. There's no `nice` option. The maximum is the data's exact maximum, as FR 5 says, so its label can read like "87.346".

These are implemented in `transforms/radar-layout.ts` and unit-tested there, except the hover and ring-label rules, which the happy-dom run checked.

**Action:** The Product Planner moves these answers into the spec's requirements and closes §20, and FR 2's and FR 5's "assumption" labels and §14's "undecided" rows.

### 3. The radial scale is the viewport's radius axis

The radar calls `ctx.viewport.contributeExtent(() => ({ radius: [0, maximum] }))` and reads back the committed domain from a copy of `ctx.viewport.scales.radius`, with range `[0, 1]` and clamping. This settles what FEAT-028 item 10 left to this feature.

I chose this because AD-005 makes the viewport the single writer of domains, and `contributeExtent`'s TSDoc names "polar records" as a use. It has three consequences:

- `onViewportChange` and `handle.viewport.state.radius.domain` report the scale. The legend example shows it live.
- A host that fixes the radius domain, through the `viewport` prop or a request, overrides the radar's. Values outside that domain are clamped to the centre or the outermost ring.
- A fixed `max` clamps larger values to the outermost ring too. Their hits keep the true value.

The angle axis isn't contributed and stays at its default `[0, 1]`. Spoke angles are structural, and a host-fixed angle domain would otherwise rotate or squeeze the spokes.

The alternative was a private d3 scale, as the pie uses its range only. It was rejected because the scale would then be invisible to the host.

**Action:** none, unless the Architect wants polar charts to ignore host-set radius domains.

### 4. A hit's `label` is "series · dimension", and its `index` is the record's index in that series

FR 8 asks that a hit carry the series id, the dimension index, the dimension label and the value, and that the tooltip show the series, the dimension and the value. `HitTestResult` has one string field, `label`, and `chartTooltip` shows `hit.label ?? series.name` as the row's name. So:

- `label` is `` `${series.name} · ${dimensionLabel}` ``, which makes plain `chartTooltip()` show "B · Cost" with the value and the series swatch. The attention heatmap composes its label in the same way.
- `index` is the record's position in that series' own store, as `HitTestResult.index` documents for records stores. It differs from the dimension index when a series lists its records in another order.
- `values` is `{ value, dimension }`, so the dimension index is there too.

Setting `label` to the dimension alone was rejected, because the default tooltip would then drop the series name. Adding a field to `HitTestResult` is a core change outside this feature.

**Action:** The user confirms the composed label. If it should be the dimension alone, `chartTooltip` (FEAT-013) needs a way to show both, and this becomes a one-line change here.

### 5. The radar layout lives in `transforms/`, though the chart types table lists no transform for the radar

Architecture §8's table gives `radarChart` the transform "—". The pure parts went into `transforms/radar-layout.ts`, following the pie layout, so that AD-011 covers them with unit tests:

- matching series to dimensions;
- sanitising values;
- the shared maximum;
- ring values;
- spoke angles.

Label fitting is layout against measured text, so it stays in the renderer, and isn't unit-tested.

**Action:** The Architect adds "radar layout" to the table's transform column, or says where it should live.

### 6. Labels are measured from the SVG text, never from a canvas, and long labels can overflow

The renderer measures each dimension label with `getComputedTextLength()` and caches the width by font and text. `chartTicks` uses a detached 2D canvas instead, which FR 11 rules out here. Where the browser can't measure, as in a hidden chart, the width is estimated at 0.6 em per character, and it's measured again on the next frame.

The radius is the largest that keeps every label inside the plot area. It never shrinks below a quarter of half the plot area's smaller side, so a label too long to fit beside a radar that size overflows. Without that floor, one long label shrank the radar to nothing at 200 × 600. Labels aren't truncated. With dozens of dimensions they can overlap, which §15 allows in v1. `chartLegend` is an overlay, so at narrow widths it can cover the top dimension label, as on the pie.

**Action:** none, unless truncating or wrapping long labels is wanted. That would need a product decision on how a shortened label is shown in full.

### 7. The chart host still creates detached 2D canvases for colour parsing

In headless Chrome, the docs page called `getContext('2d')` twice, once per chart, on detached 1 × 1 canvases. The stack points to the core's theme colour resolver (`core/theme-color.ts`, FEAT-008), which rasterises colours that d3-color can't parse. The radar and its renderer create no canvas. No `<canvas>` is ever in the shadow root, and no WebGL context is requested, so the criterion "No GPU" holds. FR 11's wider wording, "no canvas … is ever created by this chart", is true of the plugin but not of the whole chart. The pie page behaves the same.

**Action:** The Architect decides whether FR 11 (here and in FEAT-028) means the plugin or the whole chart. If it means the whole chart, FEAT-008's colour parsing needs a canvas-free path.

### 8. `{ label, values }` records still have no chart type

FEAT-028 item 9 expected radar data in `{ label, values }` stores. This spec (FR 2, §11) gives each series its own `{ label, value }` store, one record per dimension, and that is what's implemented. No chart type draws `{ label, values }` stores. The Series and data page still lists them.

**Action:** The Architect decides whether `{ label, values }` stays in the records store API for a later chart type, or is removed before the first release.

### 9. Earlier sections this answers

- **FEAT-028 item 10:** the radar uses the radius domain, as item 3 here describes.
- **FEAT-015 item 3 and FEAT-028 item 11:** the Coordinates page keeps `polarDots()`. It now links to the radar page next to the pie, and the Series and data page links both charts from the records row. I didn't replace `polarDots()` with `radarChart()`. The example also shows how to write a polar chart type, and a radar would draw the rainfall as one polygon instead of the dots the page describes.
- **FEAT-028 item 8:** a legend toggle here changes the series' visibility, which is a style change, so by the hover pipeline's contract the tooltip refreshes under a resting mouse. This wasn't exercised under a resting mouse.

---

## FEAT-028 — Pie chart

### 1. The spec's status stays `ready`: the team CSP and other browsers are unchecked

The following are complete:

- the `svg-arc` renderer (`renderers/svg-arc/`), exported as `createSvgArcRenderer`;
- the pie layout (`transforms/pie-layout.ts`), with unit tests in `transforms/pie-layout.test.ts` (AD-011);
- the `pieChart` plugin (`charts/pie-chart/`), with TSDoc on the factory, the renderer and every option;
- the docs page **Charts → Pie chart**, with two live examples: a pie with a legend, and a donut.

`pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build:docs` (296 pages) all pass. `pnpm test` ran 1184 tests; 16 are new, in `transforms/pie-layout.test.ts` and `data/records-store.test.ts`.

These checks ran and passed:

- **A throwaway happy-dom run through `ChartCore` and through `ChartGL`, with the fake WebGL stub.** Not committed. It covered:
  - 50/30/20 proportions, record order clockwise from the top, palette colours, and no `NaN` in any path;
  - hover on each slice, at the centre, in the donut hole and outside the pie;
  - resizing to 800 × 200: the pie stays centred, with radius 100;
  - a legend click hiding A, which leaves B at 60% and C at 40%;
  - records replaced through the handle and through the `series` prop;
  - empty records, all slices hidden, zero totals, and negative, `NaN` and `Infinity` values;
  - a single slice with `padAngle`, per-record colours, an invalid colour, and more records than palette colours;
  - a second series;
  - development throws and production `onError` reports for `chartZoom` and `lineChart`;
  - option validation, and `update` without a reinstall;
  - no `<canvas>`, and no `getContext` call;
  - plugin removal and `dispose` removing every node.
- **The built docs site in headless Chrome, driven over the DevTools protocol.** It was served locally without the CSP header. A script hooked `HTMLCanvasElement.prototype.getContext` before the page loaded, and the page made no WebGL request. Real mouse events showed:
  - the tooltip reading "Books 30 (30%)", then "30 (60%)" after Web pages was hidden through a legend click;
  - nothing in the donut's hole, or outside the pie;
  - the "Next month" button re-laying out the donut, with March's zero-valued slice not drawn.

  On the Errors page, the pie kept drawing while `UNSUPPORTED_COORDINATES` and `COORDINATE_CONFLICT` were reported. Screenshots of both pie examples looked right.

Not checked:

- the team CSP, which no page can pass until FEAT-001 item 1 is fixed;
- Firefox and Safari;
- a person using the examples by hand, with a keyboard or a screen reader.

**Action:** After FEAT-001 item 1 is fixed, the maintainer opens `/charts/pie-chart/` on the docs preview in Chrome, Firefox and Safari. They hover, toggle slices with the mouse and the keyboard, and confirm in DevTools that the shadow root has no `<canvas>`. Once that passes, set the status to `done`. FEAT-028 has no backend.

### 2. §20: the user's decisions, for the spec to record

The user decided all four of §20's questions before implementation:

- **Q1, slice labels:** the legend and the tooltip only. Nothing is drawn on the pie in v1.
- **Q2, zero, negative and non-finite values:** each becomes a slice of no width, with no error. It's listed in the legend, never produces `NaN` geometry, and is never hit on hover. Percentages use the sum of the visible values, each counted as 0 unless it's finite and positive. A total of zero draws nothing and reports nothing.
- **Q3, slice order:** fixed. Slices follow record order, starting at 12 o'clock and running clockwise. There's no `startAngle` or sort option.
- **Q4, gaps and corners:** `padAngle` and `cornerRadius` options, both defaulting to 0, passed through to d3-shape.

Q2 is implemented in `pieValue` and `layoutPie`, and unit-tested there. Only drawn slices go through d3's `pie`. A zero-width slice would otherwise still take its share of the padding and leave an empty gap. A pie with one drawn slice gets no padding, so it stays a full circle (§15).

**Action:** The Product Planner moves these four answers into the spec's requirements and closes §20, and FR 3's and §14's "assumption" and "undecided" labels.

### 3. Records stores now keep a per-record `color`, which FEAT-002 said they drop

FR 6 says "a per-record colour overrides the palette". FEAT-002 item 10 says records stores copy only `label` and `value`, and drop "a per-slice colour". So FR 6 couldn't be met without a change in `data/`. I made one: `ValueRecord` gained an optional `color?: string`, and `createRecordsStore` and `replace` now:

- keep it in the frozen copy when it's a string;
- reject anything else with `INVALID_DATA`, naming the index but not the value;
- still drop it from `{ label, values }` items.

Three tests in `data/records-store.test.ts` cover this (AD-011).

The alternative was a pie option, such as a list of colours by position. It was rejected, because a colour list drifts out of step with records that are replaced or reordered, and the spec says "per-record". The cost is a small change in FEAT-002's public data API. It adds to that API and breaks nothing. The pie checks each colour with `ctx.parseColor` once per records revision. A string that isn't a colour falls back to the palette, and development builds report it as `INVALID_DATA`.

**Action:** The Architect confirms the `color` field on `ValueRecord`, and the Product Planner notes it in FEAT-002. Otherwise none.

### 4. The default tooltip shows the label and the value, not the percentage

FR 7 and the hover criterion say that, with `chartTooltip`, the tooltip shows "B", 30 and 30%. `chartTooltip`'s default row shows the label and one value, so plain `chartTooltip()` shows "B" and "30". The percentage is in the hit, as `values.percent` (0 to 100). Showing it takes a `valueFormat` that reads it, as FEAT-013 item 1 planned:

```ts
chartTooltip({ valueFormat: (value, { hit }) => `${value} (${Math.round(hit.values.percent)}%)` })
```

Both docs examples do this, and the TSDoc and the docs page say how. Changing the tooltip's default was rejected: that's FEAT-013's plugin, and it would need pie-specific knowledge or a new hit field.

`percent` is computed as `value × 100 / total`, so 30 of 100 is exactly 30, not 30.000000000000004.

**Action:** The user decides whether `chartTooltip` should show a percentage by default for hits that carry one. If so, it's a FEAT-013 change. If not, the Product Planner rewords FR 7 and the criterion to say "with a `valueFormat`".

### 5. `innerRadius` is a fraction of the radius, not pixels

The spec asks for "a hole of that radius" and leaves the units open. `innerRadius` is a fraction from 0 up to, but not including, 1, so `0.6` gives a hole spanning 60% of the radius. The pie refits on every resize (FR 5), and a hole in pixels would swallow a small pie or vanish in a large one. A hole of 1 or more is rejected, since nothing would be drawn. `cornerRadius` is in pixels, as d3-shape takes it, and `padAngle` is in radians.

**Action:** The user confirms the fraction before release. Pixels would be a one-line change, plus a clamp to the outer radius.

### 6. Hidden slices are remembered by label across replacements

Slice visibility is the plugin's own state, and the caller's records are never changed (§11). The spec doesn't say what happens to a hidden slice when the records are replaced. I chose:

- a slice is keyed by its label and its occurrence among records with that label, so two "Other" slices toggle separately;
- a hidden slice stays hidden after a replacement that still has its key. Hiding "Idle" and moving to the next month keeps "Idle" hidden;
- a key missing from the new records is forgotten, so a later dataset doesn't start with stray slices hidden.

Keying by index was rejected: after a reorder, it would hide whichever record moved into that position.

Hiding the whole series with `setStyle({ visible: false })` shows every slice item as hidden. Toggling an item then shows the series and that slice.

Legend item ids are `slice:<index>`.

**Action:** none, unless the user wants a replacement to reset visibility. That would mean clearing the hidden set when the store changes.

### 7. Hover ignores the gaps and rounded corners

`hitTest` finds a slice by the pointer's angle and its distance from the centre. A slice covers its whole angular range, gap included. So a pointer in a `padAngle` gap, or in a corner that `cornerRadius` rounded off, hits the slice beside it. Matching d3-shape's padded, rounded outline exactly would mean re-deriving its geometry. The gaps are a few pixels wide, and the tooltip changing there is harmless. The docs and the TSDoc say so.

**Action:** none, unless large pad angles become common.

### 8. A keyboard toggle under a resting mouse leaves the tooltip stale

When a slice is hidden through its legend item while the mouse rests on the pie, the next frame redraws the slices. The `hover` event isn't sent again, so the tooltip keeps the old percentage until the mouse moves. A happy-dom probe confirmed this: B still read 30% after A was hidden. The hover pipeline re-tests only after data, style, viewport, layout or plugin changes. A chart type's own visibility state isn't one of those, and `ctx.notifyLegendItemsChanged()` and `ctx.requestUpdate()` don't mark hover stale.

A mouse click on the legend doesn't show the problem, because the pointer leaves the plot area to reach the legend. The t-SNE and design-space category toggles have the same gap. The fix belongs in `core/`, for example making `notifyLegendItemsChanged` mark hover stale. I left it alone, since FEAT-028 is not a core feature.

**Action:** The Architect decides whether `notifyLegendItemsChanged` (or a new `ctx` call) should re-run hover. A core feature then makes the change, with a test in `core/hover-pipeline.test.ts`.

### 9. A second series is reported, not thrown

FR 2 calls a second series "a misconfiguration handled per Architecture §9", and §9 throws only for mistakes made at install. Series arrive at runtime, through the prop or the handle, so throwing from a frame isn't possible. The pie:

- draws the first series it accepts;
- ignores the others;
- reports `INVALID_DATA` through `onError` in every build, naming the ignored series ids, once per distinct set.

The pie accepts only records stores with `{ label, value }` items, so a radar-shaped `{ label, values }` store isn't drawn and isn't reported.

**Action:** none, unless the Architect wants this reported in development only.

### 10. The pie reads the polar radius scale's range, not the viewport's domains

The outer radius is `viewport.scales.radius.range()`, the largest circle that fits in the plot area (FEAT-006 FR 3), so the pie fits, centres and refits on resize. It makes no extent contribution, and it ignores the angle and radius domains. A host's `viewport.request({ radius: … })` doesn't shrink or grow the pie. Polar charts have no zoom (§19), and a pie whose size depended on a domain would be harder to reason about.

`d3-shape` is now a runtime dependency of the package, as Architecture §6 and §8 planned, and `@types/d3-shape` is a dev dependency. No d3-shape type appears in the public `.d.ts` files.

**Action:** none. FEAT-029 (radar) will need the radius domain, and should decide this for itself.

### 11. Earlier sections this answers

- **FEAT-015 item 3:** the Errors page now uses `pieChart()` in place of the `radialBars()` stand-in, and its text is reworded. The Coordinates page keeps `polarDots()`, because it draws the same records in both systems and a pie can't show them that way. Its "polar charts aren't released yet" now links to the pie page. A built-in replacement for it is FEAT-029's (radar).
- **FEAT-014's action:** the legend page has a "Slices of a pie chart" section running `pie-chart-minimal`.
- **FEAT-013 item 1:** slice hits set `label`, `color` and `values.percent`, as that item planned. The tooltip's pie criterion was re-run in headless Chrome (item 1).

**Action:** none.

### 12. One `pnpm test` run had 2 failures that didn't recur

The first full `pnpm test` run reported 2 failed tests out of 1184, and I didn't capture which. Six further runs, including a verbose one, all passed. The new tests are pure, deterministic functions, so the flake is probably a timing-sensitive existing test under load. That's not confirmed.

**Action:** The maintainer watches CI for intermittent failures, and records the test name if one recurs.

### 13. Copy I wrote

No spec gave wording for these:

- **The docs page:** all of **Charts → Pie chart**, the "Slices of a pie chart" section on the legend page, the Charts overview entry, and the reworded sentences on the Errors and Coordinates pages.
- **The examples' `accessibleName` strings.**
- **The donut example's controls:**
  - the radio group "Donut" and "Pie", with the screen-reader legend "Shape";
  - the checkbox "Gaps and rounded corners";
  - the button "Next month";
  - the status "Showing January".
- **The tooltip formats:** "50 (50%)" and "1,200 h (67.4%)".
- **The example data:** "Training data by source", and "GPU hours" per training stage.
- **The development error messages:**
  - for a second series: "a pie chart draws one series…";
  - for an invalid record colour;
  - for the four invalid options.

**Action:** The user reviews the page and the example copy on the docs preview.

---

## FEAT-027 — Attention heatmap

### 1. The spec's status stays `ready`: the 4096 × 4096 result isn't recorded, and nothing was used by hand

The following are complete:

- the `gl-heatmap` renderer (`renderers/gl-heatmap/`), exported as `createGlHeatmapRenderer` and `glHeatmapView`;
- the `attentionHeatmap` plugin (`charts/attention-heatmap/`), with TSDoc on the factory, the renderer and every option;
- the docs page **Charts → Attention heatmap**, with three live examples: tokens, head switching, and 512 tokens;
- the benchmark's attention scenario, with 1024² and 4096² presets, and release checks 24 to 27.

`pnpm lint`, `pnpm typecheck`, `pnpm test` (1168 passing, none new: nothing changed in `data/` or `core/`, AD-011) and `pnpm build:docs` (288 pages) all pass.

These checks ran and passed:

- **A throwaway happy-dom run through `ChartCore` with the fake WebGL stub**, not committed. It covered:
  - the 12 × 12 grid's R32F texture, its extent `[-0.5, 11.5]` × `[-11.5, 0.5]` and its index labels;
  - tick labels `k0…k11` / `q0…q11` drawn by `chartTicks`;
  - hover on cell (3, 7), on edge cells, and on the max cell (high-end colour);
  - fixed-domain clamping;
  - colormap, domain, `rowOrigin` and visibility changes uploading nothing;
  - same-shape replacement writing into the existing texture with no new `texStorage2D`, and 8×8 → 16×16 refitting;
  - a 1 × 20000 matrix reporting `DATA_TOO_LARGE` with no allocation, then recovering;
  - the empty matrix, and masked or NaN cells giving no hits;
  - context loss and restore re-uploading;
  - series and plugin removal deleting the texture, LUT, program and vertex array.

  The stub lacks `uniform*`, `drawArrays` and the float-texture constants, which the run added as no-ops. It checked call order and uploads, not GL validity.
- **The real shaders in headless Chrome (ANGLE/SwiftShader).** They compile and link. A 3 × 4 matrix read back pixel by pixel showed:
  - correct placement for both row origins;
  - linear colormap mapping;
  - `NaN` and `-Infinity` cells transparent;
  - a value above the domain clamped to the high end.
- **The built docs page in headless Chrome.** The tokens example and the 512-token example draw, with thinned, non-overlapping labels on both axes.

Not checked:

- hover and the tooltip, zoom and pan by hand, and the head-switching example's controls, in a real browser on a real GPU;
- the "no texture re-upload" criterion in a WebGL inspector (only the stub's call log covered it);
- release checks 24 to 27 (the 4096 × 4096 load, sweep and context loss), which need the reference hardware;
- the team CSP, which can't pass for any page until FEAT-001 item 1 is fixed.

**Action:** The maintainer opens `/charts/attention-heatmap/` and `/benchmark/` on the docs preview in Chrome, Firefox and Safari, checks the list above, and records checks 24 to 27 in `docs/performance/release-checks.md`. Once that passes, set the status to `done`. FEAT-027 has no backend.

### 2. §20 Q1, Q2 and Q5: the user's decisions

- **Non-finite cells are transparent (Q1).** The shader discards `NaN` and ±Infinity by testing the float's exponent bits (`floatBitsToUint`), not with `isnan()`/`isinf()`, which some compilers fold away. `hitTest` skips these cells, since they aren't drawn, and `'auto'` leaves them out of the domain.
- **Row 0 is at the top by default, with a `rowOrigin: 'top' | 'bottom'` option (Q2).** Row `r` is centred on `y = -r` (top) or `y = r` (bottom). Changing it uploads nothing.
- **An oversized replacement clears the series (Q5).** `DATA_TOO_LARGE` names the series and the shape, and the series draws nothing. The series also drops out of the extent and the axis labels in the very frame it arrives: the plugin checks the store's shape against `limits.maxTextureSize` before the viewport step, so axes never describe a matrix that isn't drawn. The same revision isn't retried, and a matrix that fits brings the series back.

**Action:** none.

### 3. Row `r` sits at a negative y by default

With `rowOrigin: 'top'`, row positions are `0, -1, -2, …`, so that index ticks anchor on row 0 as they do on column 0: rows 0, 5, 10… are labelled, like columns. The alternative was `y = rows - 1 - r`, which keeps positions non-negative. It was rejected because ticks would then label rows from the bottom, and positions would shift whenever the row count changed.

The cost: `viewport.request({ y })`, a `chartTicks` y formatter and `handle.viewport.indexLabel('y', …)` all see negative values. The docs page and the TSDoc say so, and the 512-token example requests `y: [-15.5, 0.5]`.

**Action:** none, unless the Architect would rather y positions stay non-negative.

### 4. Hits carry one combined `label`, not separate row and column labels

FR 8 says a hit carries "row label, column label". `HitTestResult` has one optional `label` (added by FEAT-013 item 1, which left this choice to FEAT-027). The heatmap sets:

- `label: "query token → key token"`, with indices when the matrix has no labels;
- `color`: the cell's colormap colour, so the tooltip swatch matches the cell;
- `values: { row, column, value }` and `index = row × columns + column`.

With `chartTooltip`, the header shows the key token under the pointer, as `defaultXLabel` reads it from the x index labels. The row shows the label and the weight. The key token therefore appears twice, which is redundant. The alternative, `label` = query token only, gave rows like "cat 0.42" that don't say which token is the query.

Separate row and column label fields would need a core contract change, which I didn't make. Custom content reads the tokens from the host's own arrays with `hit.values.row` and `hit.values.column`, as the docs page says.

**Action:** The user confirms the tooltip reads well on the docs preview. If separate fields are wanted, the Architect extends `HitTestResult`.

### 5. §20 Q3, Q4, Q6 and Q7: left as the spec has them, or settled by the implementer

- **No colour bar (Q3).** It's out of scope (§17). The docs page suggests drawing one beside the chart.
- **No diverging centre (Q4).** A symmetric fixed domain, such as `[-0.5, 0.5]` with `colormap: 'RdBu'`, already centres a diverging colormap on 0. Nothing more was built.
- **No frame-rate target for heatmaps (Q6).** Release checks 25 and 26 record the numbers without a pass mark, as the spec's criterion asks ("shown and recorded").
- **Several matrix series per chart are supported (Q7).** They aren't laid out side by side:
  - every series shares the same cells, so a later series draws over an earlier one;
  - transparent masked cells show the series beneath;
  - each series has its own texture and its own `'auto'` domain;
  - the axes take their labels from the first visible series;
  - hover returns one hit per visible series.

  "Several heads side by side" is a host layout: one chart per head.

**Action:** The user confirms Q6 (whether 60 fps applies) and Q7 (whether overlapping series is acceptable or should be rejected). The other two need no action.

### 6. Option names the spec left open

The options are `colormap`, `colorDomain` (`'auto' | [min, max]`, exported as `AttentionHeatmapDomain`), `rowOrigin`, `series` and `name`. The spec calls `colorDomain` the "value domain". I named it after `designSpaceChart`'s `colorDomain`, which is the same concept, with the same validation (finite, `min < max`) and the same "all equal → middle colour" rule.

**Action:** The user confirms the names before release; renaming is mechanical.

### 7. A replaced matrix of another shape refits `auto` axes, but keeps a zoomed view

FR 9 says "the default viewport updates" to a new shape. The heatmap's extent contribution follows the new shape, so:

- `auto` axes refit on the next frame;
- `reset()` returns to the new matrix;
- a view the end user zoomed or panned, now `fixed`, stays where it is.

Forcing a reset on every shape change was rejected, because it would override the host's and the user's view.

**Action:** none, unless the user wants shape changes to reset the view. That would be a plugin-side `viewport.reset()` on a shape change.

### 8. Zoomed out, each pixel shows one cell: thin features can vanish

With more cells than pixels in view, each fragment samples the one cell under its centre (nearest-neighbour). A 4096-column matrix in an 800-pixel plot skips about 4 of every 5 columns. A one-cell-wide spike, such as an attention sink in column 0, can disappear until you zoom in. The docs page says so under **Size limits**.

Aggregating, such as a max-pooled mip chain, would keep spikes visible. It was left out: the spec asks for neither it nor tiling, and it would add upload cost and memory. You can see the effect in the 512-token example at 320 plot pixels.

**Action:** The user decides whether max-pooling belongs to v1. Otherwise none.

### 9. `'auto'` scans the whole matrix on the main thread when it's replaced

The finite min/max is a plain loop over `values` (`finiteColumnExtent`), run in the frame that uploads the matrix: once per replacement, never per frame or on hover. For 4096 × 4096 that's 16.7M cells, likely tens of milliseconds on the reference class. That cost adds to the upload in the replacement frame, and it isn't measured. A fixed `colorDomain` skips it.

**Action:** The maintainer notes the first-frame time in release check 24. If replacements stutter, compute the extent off the frame, or let the host pass the domain.

### 10. Smaller choices a reader could trip on

- **The legend swatch is the colormap's high-end colour.** The series has no colour of its own on screen. Legend items are re-announced on `theme` and colormap changes.
- **Ticks: `chartTicks` needs room for long tokens.** Query tokens sit in the left padding. The 512-token example sets `padding={{ left: 80 }}`, and the docs page says to widen it. Nothing truncates labels.
- **Benchmark sweep: it moves x only.** The sweep requests `x` domains, as for every other scenario. The heatmap's y stays at the full 4096 rows, so the fragment count per frame stays near its maximum throughout the sweep.
- **Same-shape replacement reuses the texture.** It's written with `texSubImage2D` into the existing R32F texture: no reallocation. Another shape releases the old texture before allocating the new one, so the two never hold GPU memory together.
- **Matrix data needs `createMatrixStore`.** `SeriesData` takes a store, columns or points, so `{ values, rows, columns }` alone is treated as columns and rejected. The examples create the store per mount with `useMemo`, because a store belongs to one series of one chart.

**Action:** none.

### 11. Copy I wrote

The spec gives no wording. I wrote:

- the error messages, such as `series "x": the R × C matrix exceeds the GPU's maximum texture size of N rows or columns; it isn't drawn.`;
- the option-validation messages;
- the docs page;
- the three examples' text, accessible names and control labels;
- the benchmark scenario's name and target;
- release checks 24 to 27.

All data is synthetic, generated in example code (AD-013 allows this in examples).

**Action:** The user reviews the wording on the docs preview when checking item 1.

---

## FEAT-026 — PCA visualization

### 1. The spec's status stays `ready`: nothing ran in a browser or on a GPU

The following are complete:

- the plugin (`charts/pca-visualization/`), its TSDoc and its exports;
- the core addition in item 2, with 4 unit tests;
- the shared helper in item 3, and `tsnePlot` rebuilt on it;
- the docs page **Charts / PCA visualization** with one live example, and the `chartLabel` page's update.

`pnpm lint`, `pnpm typecheck`, `pnpm test` (1168 passing, 4 of them new, all in `core/`; AD-011) and `pnpm build:docs` (275 pages) all pass.

A throwaway happy-dom run through `ChartCore` with the fake WebGL stub, not committed, checked these behaviours:

- the aspect lock in an 800 × 300 chart, and after a one-axis request;
- the titles "PC1 (42.3%)" / "PC2 (18.1%)" and "PC2 (18.1%)" / "PC3 (9.4%)" drawn by `chartLabel`, a custom formatter, an explicit `chartLabel` title winning, `''` hiding one, and no titles without ratios;
- three arrows from the origin's pixel position, moving on a pan, with the `NaN` vector skipped and the warning naming `"loadings[1]"` and no label;
- hiding the biplot and changing its scale uploading nothing;
- a category toggle uploading only the 4-byte mask;
- a hover hit carrying scores, category and label, and a box region leaving out a hidden category;
- an empty chart reporting nothing and giving no hits;
- a context loss keeping the arrows, and the restore drawing the points again;
- removal releasing the aspect lock and the titles, removing the SVG and deleting the same GPU objects `tsnePlot` deletes;
- `tsnePlot`'s legend, region query and unchanged aspect lock after its refactor;
- the labels check reporting `INVALID_DATA`.

The committed stub lacks `uniform1i` and other calls `gl-point` makes. The throwaway run wrapped it in a proxy that no-ops any missing method, so it checked call order and uploads, not GL validity. The stub doesn't run shaders.

Nothing has been checked in a browser:

- the round circle in a wide chart, on screen;
- the arrows, their heads, label placement and clipping;
- the titles' placement with `chartLabel`;
- hover and the tooltip, and lasso selection through `chartSelect`;
- the WebGL-inspector criterion ("no point data is re-uploaded");
- the team CSP, which can't pass for any page until FEAT-001 item 1 is fixed.

**Action:** The maintainer opens `/charts/pca-visualization/` and `/charts/tsne-plot/` on the docs preview in Chrome, Firefox and Safari and checks the list above. Once that passes, set the status to `done`. FEAT-026 has no backend.

### 2. §20 Q2: titles reach `chartLabel` through a new core contract, and `chartLabel`'s default changed

This was the user's decision. `core/plugin-api` gained two members:

- `PluginViewport.setAxisTitle(axis, title)`, for `x` or `y`. Among plugins, the last setting wins, and the viewport releases it with the plugin, as it does index labels.
- `ViewportApi.axisTitle(axis)`, on the host's and every plugin's viewport.

`chartLabel` draws its own `xTitle`/`yTitle` when given. Otherwise it draws the chart type's title. An explicit `''` hides the title on that axis.

This changes `chartLabel`'s behaviour: `xTitle: undefined` used to mean no title, and now means "the chart type's title". No other chart type supplies one, so existing charts are unchanged. `chartLabel` now also listens to frames, comparing two strings each frame, to pick up a chart type's title change. `setAxisTitle` requests a frame for that.

The alternative was the PCA chart drawing its own titles. It was rejected because it would overlap `chartLabel` when both are installed, and copy its layout code.

**Action:** The Architect adds `setAxisTitle` / `axisTitle` to Architecture §9 (plugin API) and notes the `chartLabel` precedence rule against FEAT-011.

### 3. The point charts' shared glue moved to `renderers/gl-point/category-point-clouds.ts`

This was the user's decision, and it answers FEAT-025 item 10 for `tsnePlot` and `pcaVisualization`. The following moved out of `tsnePlot` into `createCategoryPointClouds(ctx, options, subject)`:

- frame sync, drawing, hover, region query and selection highlight;
- legend items and the labels check;
- the `pointSize` / `hitRadius` / `categories` validation;
- `sameList` and `isStringArray`.

Both chart types now forward to it, and `charts/tsne-plot/tsne-plot.ts` went from 600 lines to about 130, most of them TSDoc. The helper is exported from `renderers/gl-point/index.ts` for chart types, but not from the package entry, so it isn't public API.

`designSpaceChart` still has its own copy, because its colour modes and metric filters differ. `tsnePlot`'s behaviour is unchanged by reading. It was checked only through item 1's throwaway run, since `charts/` and `renderers/` have no tests (AD-011).

**Action:** The maintainer re-checks `/charts/tsne-plot/` in item 1's browser pass. The Architect decides whether `designSpaceChart` should move onto the helper, which would need a colour-mode hook.

### 4. §20 Q3: `loadingScale: 'auto'` makes the longest arrow reach 80% of the largest absolute score

The spec left the default open for the implementer. `'auto'` divides 0.8 × the largest |score| on either axis by the longest finite loading's length. The scores come from `ctx.viewport.dataExtent()`, so the default:

- follows streamed data, with arrows growing as the extent grows;
- ignores zoom;
- includes any other chart type's series on the same chart.

With no data, `'auto'` draws no arrows. A number scales loadings directly. The biplot doesn't contribute to the data extent, so arrows from a large explicit scale can leave the view, clipped as §15 asks.

The alternative was raw loadings, which on standardized data are usually far shorter than the scores and draw as a dot at the origin.

**Action:** The user confirms the 80% rule. It's `AUTO_LOADING_REACH` in `pca-visualization-options.ts`.

### 5. The aspect lock makes one-axis zoom-in do nothing but pan

This is FEAT-006's rule, as AC 2 asks: the viewport keeps the axis with more data units per pixel. Under `chartZoom({ axis: 'x' })`, a zoom-in therefore keeps the scale and re-centres, so it can only nudge the view towards the pointer. A zoom-out on one axis widens both. Two-axis zoom, the default, behaves normally.

§20 Q4 is kept as the spec says: the lock is always on, with no plugin option. A host `viewport={{ aspectLock: false }}` still overrides it, because host constraints take precedence. The docs page says both.

**Action:** none, unless the user wants an opt-out option or one-axis zoom-in to zoom both axes. The latter is a FEAT-006 change to `lockAspect`.

### 6. Option names, defaults and warnings the spec left open

- `explainedVariance: [x, y]`, `components: [x, y]` (default `[1, 2]`), `formatTitle(component, ratio, axis)`, `loadings: { label, x, y }[]`, `showLoadings` (default `true`) and `loadingScale` (default `'auto'`).
- `pointSize`, `hitRadius` and `categories` are the same as `tsnePlot`'s.
- A ratio that isn't finite, a loading whose `x`/`y` isn't a number, or a component that isn't a positive integer is `INVALID_DATA`, naming the option and position.
- A loading that is a number but `NaN`/±Infinity is skipped with a `console.warn`, per §14.
- A ratio outside 0 to 1 is shown as given, with a `console.warn` (§15).
- A `formatTitle` that throws or returns a non-string is reported, and that axis gets no title.
- Warnings name positions only (`"loadings[1]"`, `"explainedVariance[0]"`), and only when the list changes.

**Action:** The user confirms the names before release; renaming is mechanical.

### 7. Biplot drawing choices

- Arrows are clipped to the plot area by a nested `<svg>`, not a `clipPath`, so no document-unique id is needed.
- Lines and heads use the theme's `axisColor`, and labels use `textColor`, `fontSize` and `fontFamily`, all set through `.style()` (CSSOM).
- The head is a filled triangle of up to 8 px.
- Each label sits 4 px past the tip, anchored away from the arrow.
- Labels can overlap each other or points: there is no collision avoidance.

§20 Q5 is kept out of scope: arrows aren't hit-tested, and they have `pointer-events: none`.

**Action:** none, unless the browser pass in item 1 shows the default colours or label placement read poorly.

### 8. Copy I wrote

Nothing in the spec gives wording beyond "PC1 (42.3%)". I wrote the following:

- every option-validation and warning message;
- the docs page;
- the example, including its accessible name, control labels, cell-type and variable names, and `cell #n` labels;
- the `chartLabel` page's updated row.

The data is synthetic, and the example computes its PCA with a Jacobi eigen-decomposition in the example file (AD-013 allows this in example code).

**Action:** The user reviews the wording on the docs preview when checking item 1.

---

## FEAT-025 — Design-space chart

### 1. The spec's status stays `ready`: nothing ran in a browser or on a GPU

The following are complete:

- the plugin (`charts/design-space-chart/`), its TSDoc and its exports;
- the `gl-point` additions in item 4;
- the helpers moved to `data/` (item 10), with their unit tests;
- the docs page **Charts / Design-space chart** with three live examples;
- the benchmark's design-space scenario and release checks 20 to 23.

`pnpm lint`, `pnpm typecheck`, `pnpm test` (1164 passing, 18 of them new, all in `data/`; AD-011) and `pnpm build:docs` (269 pages) all pass.

A throwaway happy-dom run through `ChartCore` with the fake WebGL stub, not committed, checked these behaviours:

- one instanced draw, with the auto colour domain `[0, 10]` skipping a `NaN` value and the size domain spanning the `size` column;
- a hit carrying `x`, `y`, `color`, `size` and `category`, with the colormap colour of its value;
- the `NaN`-metric point giving no hit in metric mode, and a hit in category mode;
- the `INVALID_DATA` for a `color` column of the wrong length;
- `hitTestRegion` leaving out that point and, later, a hidden category;
- switching `colorBy` from metric to category and changing the colormap uploading only the 1 KiB colormap texture, no point data;
- a category toggle uploading only the 4-byte mask;
- an append uploading one row of each texture and moving the colour domain's uniform to the new maximum;
- a hidden series not drawn;
- a context loss and restore redrawing every point;
- removing the plugin deleting both point textures, both lookup textures, the program and the vertex array;
- `tsnePlot`'s legend, region query with a hidden category, and labels check, after its refactor (item 10).

The stub doesn't run shaders. Nothing has been checked in a browser:

- colours along the colormap, clamping at its ends, and sizes across the range;
- the colour-mode switch and category toggles on screen;
- the tooltip's design ID and metrics;
- box and lasso selection through `chartSelect`;
- the WebGL-inspector criterion ("no point data is re-uploaded");
- benchmark checks 20 to 23, including §4's 60 fps at 10M points;
- the team CSP, which can't pass for any page until FEAT-001 item 1 is fixed.

**Action:** The maintainer opens `/charts/design-space-chart/` and `/benchmark/` (design space, 10M) on the docs preview in Chrome, Firefox and Safari and checks the list above. Once that passes, set the status to `done`. FEAT-025 has no backend.

### 2. §20 Q2: `colorBy: 'auto'` decides per series, and metric wins over category

As the spec assumes, a series with both a `color` and a `category` column is coloured by metric by default. The default is resolved per series, not per chart. In a chart with one series that has a `color` column and one that has only a `category` column, the first is coloured by metric and the second by category. The legend then lists the first as a series and the second's categories. An explicit `'metric'` or `'category'` draws a series without that column in its series colour.

**Action:** The user confirms the default. If category should win, it's one line of `modeOf` in `charts/design-space-chart/design-space-chart.ts`.

### 3. §20 Q3: a non-finite metric hides the point only where the metric is used

A point whose `color` value is `NaN` or ±Infinity isn't drawn, hovered or selected while its series is coloured by metric. Coloured by category or by series, it's drawn normally. A non-finite `size` value hides the point whenever the series has a `size` column, since size is then always mapped. Non-finite values are left out of `auto` domains, and nothing is reported. Hits in category or series mode still carry the stored `NaN` in `values.color`.

Two alternatives were rejected:

- **A "missing" colour.** It would need a new theme property or option, and it says nothing for a missing size.
- **Rejecting the series in development.** One bad value in 10M would then hide every other point. The spec requires that other points keep rendering.

On the GPU, a non-finite colour or size value is uploaded as +Infinity, and the shader tests for it only when that value colours or sizes the point. Hover and selection apply the same rule through a per-point check, installed only for a series that has seen a non-finite value. That flag is set by appends and cleared only by a replace, so after the bad points are trimmed the check stays on: a little slower, still correct.

**Action:** The user confirms. A "missing" colour or a development report can be added later without changing data handling.

### 4. `gl-point` gained a second colour column and `colorBy`, so FR 8's colour-mode switch uploads nothing

FR 8 lists the colour mode among the changes that mustn't re-upload data. Metric and category values both need the texel's third channel, and the fourth holds size. The renderer therefore has two new public, opt-in capabilities:

- **`GlPointOptions.colorColumns`.** A point set can hold both `'color'` and `'category'`. The first is in the existing texel, and the second in a companion R32F texture per segment, laid out like the data segment. That costs 4 bytes more per point, about 2 MiB per segment. `PointSegments` now accepts one-channel formats and exposes `segmentTexture(segment)`.
- **`GlPointStyle.colorBy`.** It picks the column for each draw, or `null` for the uniform colour.

The plugin uploads every colour column a series has, whatever `colorBy` currently is.

Two existing behaviours changed for custom chart types using a `'color'` or size column; `tsnePlot` uses neither:

- **Non-finite values.** A non-finite colour or size value used to hide the point in every draw. Now it hides the point only in draws that use the value (item 3).
- **Zero-width domains.** A zero-width `colorDomain` or `sizeDomain` used to give the low end. Now it gives the middle, as a d3 linear scale does (item 5).

`tsnePlot`'s draws are unchanged: it holds one column, never passes `colorBy`, and its category values are always finite.

**Action:** none, unless memory at 10M points with both columns matters more than a free switch. The plugin would then upload only the active column and re-upload on a switch, against FR 8.

### 5. Zero-width domains give the middle colour and the middle size

§15 asks for "one colour, with no division artefacts" when every `color` value is equal. The implementation uses the colormap's middle colour, and the middle of `sizeRange` for sizes. That follows d3's convention for a zero-width linear domain, which the rest of the library's scales follow. The low end would read as "worst" on most colormaps, which is misleading for data that's all the same.

**Action:** none, unless the user prefers an end colour.

### 6. Option names and defaults the spec left open

| Option | Default | Notes |
|---|---|---|
| `colorBy` | `'auto'` | Also `'metric'`, `'category'` and `'series'`. |
| `colormap` | Theme colormap | A d3-scale-chromatic interpolator name. |
| `colorDomain` | `'auto'` | Or `[min, max]`. |
| `sizeDomain` | `'auto'` | Or `[min, max]`. |
| `sizeRange` | `[2, 10]` px | Small enough for dense clouds, large enough to tell sizes apart. |
| `pointSize` | `3` px | As FEAT-023's. |
| `hitRadius` | `max(6, max(pointSize, sizeRange[1]) / 2)` | `6` with the defaults, so it's FEAT-023's unless the points are larger. |
| `categories` | none | |
| `series` | none | |
| `name` | `'designSpaceChart'` | |

Validation:

- **Fixed domains.** They need two finite numbers with `min < max`. A reversed colormap isn't offered: pick a reversed interpolator, or negate the metric.
- **`sizeRange`.** It needs `0 <= smallest <= largest`, so a size can't shrink as the metric grows.

**Action:** none, unless the user wants other defaults or reversed mappings; they're in `charts/design-space-chart/design-space-chart-options.ts`.

### 7. An `auto` domain only grows while data streams

FR 4 and FR 12 say an `auto` domain is "extended when data is appended". Each series keeps the finite extent of its `color` and `size` columns, widened in O(k) by appended and prepended points. Trimmed points are never taken out. A sliding window therefore keeps the extremes of points that have left it, until the series is replaced. Narrowing on a trim would need an O(n) rescan of the column, or a structure that tracks the minimum and maximum through head trims.

The domain is combined across series at every frame, from the visible series that use the metric. Hiding or showing a series therefore changes it at once, without a data pass.

**Action:** none, unless sliding-window charts need the domain to follow the window. That's a rescan on trim, a `charts/design-space-chart` change.

### 8. Unknown colormap names follow FEAT-008, not §14's wording

§14 says an unknown colormap is handled as "Architecture §9: throws in development, reported in production". FEAT-008, which owns the rule, and the core's `resolveColormap` do something else:

- the theme's colormap is used;
- development builds report `INVALID_DATA` through the `error` event, naming the plugin;
- nothing throws.

The plugin passes the name to the core unchanged. It only rejects a non-string `colormap`, as `INVALID_DATA` when installed or updated.

**Action:** The Product Planner aligns §14 with FEAT-008, or the Architect changes the core's rule for every plugin.

### 9. Category labels, legend items and the category mask follow the colour mode

The colour mode decides three things:

- **Labels check.** With `categories`, development builds check a series' category indices against the labels only while it's coloured by category. That's the only mode in which they're shown. A series coloured by metric with a category beyond the labels is drawn. It's checked again when `colorBy` or `categories` changes.
- **Legend.** It lists categories only while at least one series is coloured by category, and every other series as itself.
- **Category mask.** It's shared by every series and applies only to points coloured by category. A category hidden from the legend stays hidden across a switch to metric and back, though it shows while coloured by metric.

**Action:** none, unless hidden categories should also hide points coloured by metric. That's a per-draw mask flag in `gl-point`.

### 10. Shared code moved to `data/`, and `tsnePlot` now uses it

Architecture §7 forbids `charts/*` importing each other. The parts of `tsnePlot` the new chart needed therefore moved to `data/`, each with unit tests:

- `selection-region.ts`: `prepareRegion`, `visibleGroupMask`, `hiddenCategoryTable` and `ALL_GROUPS`;
- `ColumnsPointIndex.selectInRegion`;
- `column-extent.ts`: `summarizeColumn`, `mergeExtents` and `extendColumnSummary`, the O(k) extent tracking behind auto domains and the highest category.

`charts/tsne-plot/tsne-plot.ts` now calls these instead of its private copies. Its behaviour is unchanged, but that was checked only through the throwaway run in item 1, since `charts/` has no tests (AD-011). The plugin glue itself was written again from `tsnePlot`'s, because it differs in the colour mode and the metric filters: the frame sync, `hitTest`, `hitTestRegion` and `legendItems`. `sameList` and the colour fallback are copied once more, for FEAT-018 item 9's reasons.

This answers FEAT-023 item 2: FEAT-025 imports the grid as a package-internal module, as planned.

**Action:** The maintainer re-checks `/charts/tsne-plot/` with item 1's browser pass. The Architect decides whether the point charts' shared glue, now in two plugins and soon FEAT-026's, becomes a `renderers/gl-point` helper.

### 11. The benchmark's design-space scenario has no category column and doesn't stream

The scenario generates the scatter scenario's clusters with a `color` metric and a `size` metric, and no `category` column. It therefore measures §13's "metric colour and size columns" at 16 bytes per point, not the 20 bytes a series with both colour columns would take (item 4). Like the scatter scenario, it doesn't stream (FEAT-023 item 12). `sizeRange` is `[1, 4]` there, so 10M points keep the clusters' shape. Checks 20 to 23 mirror the scatter scenario's 16 to 19.

**Action:** none, unless the maintainer wants a 10M check with both colour columns; that's one more column in `designPoints` in `chart-gl-doc/src/examples/benchmark-scenarios.ts`.

### 12. Copy I wrote

Nothing in the spec gives wording. I wrote the following:

- every option-validation message;
- the labels-check message, which repeats `tsnePlot`'s;
- the docs page;
- the three examples, including their accessible names, the status lines such as "No designs selected." and "Low efficiency takes the colormap's start, high efficiency its end.", and the design-family names;
- the benchmark scenario's name and checks 20 to 23.

The design IDs (`D-00001`), efficiencies and masses are synthetic.

**Action:** The user reviews the wording on the docs preview when checking item 1.

---

## FEAT-024 — Point selection (box and lasso)

### 1. The spec's status stays `ready`: nothing ran in a browser or on a GPU

The following are complete:

- the region-query contract in `core/` (`hitTestRegion`, `setSelection`, `PluginContext.hitTestRegion`, `regionQuerySupport`, `setSelection` and `emitSelect`, and the `select` payload `SelectEvent`);
- `--chartgl-dim-opacity`;
- the polygon and region queries in `data/`;
- the R8 selection mask in `gl-point`;
- `tsnePlot`'s implementation;
- the `chartSelect` plugin;
- the narrowed `onSelect`;
- the exports and TSDoc;
- the docs page **Plugins / chartSelect** with three live examples.

`pnpm lint`, `pnpm typecheck`, `pnpm test` (1146 passing, all of them in `core/`, `data/` and `react/`; plugin code has none, per AD-011) and `pnpm build:docs` all pass.

A throwaway happy-dom run through `ChartCore`, not committed, checked several behaviours:

- the box's and the clipped lasso's data-space coordinates;
- the crosshair cursor and its restore;
- the outline appearing and going;
- click, Alt-click and Escape clearing;
- no event when nothing is selected;
- `setSelection` validation and the selection staying unchanged when it fails;
- append, head trim, tail trim, replace and removal;
- the highlight going on removal;
- the one development warning on a chart with only a line chart.

The stub doesn't run shaders. Nothing has been checked in a browser:

- the dimming on screen;
- the outline's look;
- Alt + drag in each browser;
- the highlight after a real context restore;
- the WebGL-inspector criterion ("only selection-state updates");
- pan and zoom frame time at 10M points with a selection active;
- the team CSP, which can't pass for any page until FEAT-001 item 1 is fixed.

**Action:** The maintainer opens `/plugins/chart-select/` on the docs preview in Chrome, Firefox and Safari and checks the list above. They then run the benchmark's 10M scatter scenario with a selection set from the console. Once that passes, set the status to `done`. FEAT-024 has no backend.

### 2. Region queries read every point in order once a region covers more than an eighth of the data

FR 12 and §13 say region queries "visit only grid cells that intersect the region". `ColumnsPointIndex.selectInBox` and `selectInPolygon` start by adding up the point counts of the grid cells the region's bounding box overlaps. If that's more than 1/8 of the store, they make one linear pass over the columns instead: bounding box first, then the polygon test. Otherwise they go through the grid as specified.

Reason: the grid reaches a cell's points through a linked list scattered across the columns, about 120 ns per point. Measured in Node on this machine:

| Query (10M points) | Grid only | With the linear pass |
|---|---|---|
| A lasso around all of them | about 2.4 s | about 0.42 s |
| A box around all of them | about 1.4 s | about 0.09 s |
| A box holding 1.47M | — | 0.14 s |

Memory beyond the result stays at one bit per point in both paths. Both paths are unit-tested against a brute-force scan, including NaN points, head trims and the hidden-category filter.

**Action:** The Product Planner rewords FR 12 and §13 to "visits only the grid cells the region overlaps, or makes one linear pass when it covers much of the data". Or the user rejects the pass, and `SCAN_FRACTION` in `data/columns-point-index.ts` is removed, at the cost above.

### 3. A first selection at 10M points is a main-thread pause of about 2 s

`tsnePlot` builds its spatial grid lazily (FEAT-023 item 4). A series that was never hovered therefore builds it at the first `hitTestRegion`. In Node at 10M points that's about 1.7 s, plus about 0.4 s for a full lasso. It happens once, when the button is released. After that, a selection costs only the query. No live preview runs during the drag (§20 default), so the drag itself stays smooth. §13 asks only that the tab not freeze; the pause hasn't been measured in a browser.

**Action:** The maintainer times a first full lasso on the 10M benchmark. If it's too long, the Architect decides between building the grid when data is set (FEAT-023 item 4) and a worker build (FEAT-023 item 3).

### 4. "Clicks on an empty area" means any click on the plot area that moves 5 px or less

FR 7 says a click "on an empty area" clears the selection. The plugin can't tell an empty area from a point without a hit test, and the spec defines no other click behaviour on points. So any primary-button press and release on the plot area that stays within 5 px clears it. That includes a click `chartPan` claimed, and an Alt + drag that barely moved (FR 9). A drag that wanders more than 5 px and comes back isn't a click. A press while another pointer is down isn't one either.

Escape clears only while the pointer is over the plot area or keyboard focus is inside the chart host. It's read from a `keydown` listener on the document, so an Escape meant for something else on the page, such as a host-app dialog, also clears the selection when the pointer happens to be over the plot.

Escape and a click do nothing when nothing is selected, so no event is emitted. The API's `clear()` always emits, as FR 7 says. Its event has an empty array for each series the previous selection held.

**Action:** none. If clicking a point should do something else, such as select that point, the Product Planner specifies it.

### 5. Data changes: when `select` is emitted, and what non-columns stores do

As decided:

- an append keeps the selection;
- a head trim or prepend shifts the indices, dropping trimmed ones;
- a tail trim drops trimmed ones;
- a replace clears that series' part;
- a removal deletes the entry.

The decision left some details open, settled as follows:

- **When it's emitted.** The indices are updated synchronously in the `data` signal, so the next frame never draws stale ones. `select` is emitted in a microtask with `region: null`, so a trim plus an append in one task gives one event.
- **Head trims.** A head trim that moves any index emits, even if no selected point was trimmed, because the indices changed.
- **Replaces.** A replace emits only if the series had selected points.
- **Records and matrix stores.** No built-in point chart uses them, and they have no change deltas. An append to one keeps the selection, and any other change clears that series' part.

**Action:** none, unless the user wants an event on every data change, or none for pure shifts.

### 6. `setSelection` also rejects unknown series ids, and production builds drop out-of-range indices silently

Two checks are always made, and each throws `INVALID_DATA` with the selection unchanged:

- the selection is a `Map` of string ids to `Uint32Array`s;
- each id names a series of the chart.

The spec names only out-of-range indices. An unknown id is the conservative addition, because its indices would otherwise be stored against nothing. As decided, the per-index check runs only in development builds. Production builds copy only the indices below the series' length, so out-of-range values never reach the GPU mask. They are dropped without an error, because reporting them would need the per-index check that production skips. Messages name the plugin and the series id, never an index or a coordinate.

**Action:** none, unless production should report dropped indices; that's an O(n) pass per `setSelection`.

### 7. The core clears a removed plugin's highlight, and the first answer for a series wins

Two core behaviours go beyond the contract as written:

- **Removal clears the highlight.** A plugin's `dispose()` runs after the host has marked it disposed, so `chartSelect` could no longer call `ctx.setSelection(null)` from it. The host now remembers which plugin last passed a non-null selection. When that plugin is removed, it sends `null` to every chart type, whatever the plugin's own `dispose()` does. This satisfies FR 14 and the removal criterion. It's unit-tested in `core/region-query.test.ts`.
- **First answer wins.** When two chart types answer `hitTestRegion` for the same series, the first in plugin order is kept. That can only happen when both draw the series, which development builds already warn about (FEAT-023).

**Action:** The Architect records both in Architecture §9 next to the contract.

### 8. Dimmed points can be drawn over selected ones

`gl-point` draws all of a series' points in one pass, in store order. The mask only lowers the alpha of unselected points; it doesn't reorder them. Where clouds overlap, a dimmed point later in the store can partly cover a selected point drawn before it. Drawing selected points in a second pass would mean a second instanced draw per segment and a mask read in the vertex shader of both passes. The docs page and the t-SNE page say so.

**Action:** The maintainer judges it on the 1M example. If selected points must always be on top, a two-pass draw is a `gl-point` change.

### 9. The outline uses the axis colour; there's no new colour property

The box or lasso is drawn in `--chartgl-axis-color`, with a 0.08 fill opacity and a `4 3` dash. Both are fixed. Only the dim strength got a theme property, `--chartgl-dim-opacity` (default `0.15`). It's added to `ChartTheme` and `THEME_PROPERTIES`, to the theme tests, and to the Theming page's table. It's resolved like `--chartgl-fill-opacity`: a number or a percentage, and an invalid value falls back with a development warning.

**Action:** none, unless the outline should be themable; then a `--chartgl-selection-color` property is a small `core/theme.ts` addition.

### 10. Touch can't start the default gesture; a touch-capable gesture takes one-finger drags from the browser

Touch contacts carry no modifier keys, so the default Alt + drag never starts from a finger, and the TSDoc and docs page say so. When the `gesture` option allows touch without a modifier, `chartSelect` calls `ctx.setTouchHandling({ panX: true, panY: true })` so the page doesn't scroll. The page then can't be scrolled by a finger over the plot area. The docs suggest `chartPan({ minTouches: 2 })` alongside. The plugin later in the `plugins` array is offered a touch first, so `chartSelect` after `chartPan` gets one-finger drags. Not tried on a touch device.

Releasing Alt on Windows can move focus to the browser's menu bar in some browsers. It's untested whether a drag in between prevents that.

**Action:** The maintainer tries both on a touch device and on Windows Firefox. If Alt is a problem there, the user picks another default.

### 11. FEAT-012 item 9: `chartSelect` is a second writer of the cursor and `user-select`

During its own gesture only, `chartSelect` sets `cursor: crosshair` and `user-select: none` on the event surface, and restores the previous inline values when the gesture ends. Gestures are exclusive, so it never overlaps a `chartPan` drag. One case still goes wrong: removing `chartPan` in the middle of a selection drag. `chartPan` restores `user-select`, then the selection's end puts back the `none` it saved from `chartPan`, so text selection stays off. I didn't add the core arbiter that FEAT-012 item 9 proposes, because it is beyond this feature's scope.

**Action:** The Architect decides whether the cursor and `user-select` get a core arbiter like `touch-action`'s, now that a second writer exists.

### 12. FEAT-009 and FEAT-004 answered: `onSelect` and the `select` event are typed

`ChartEventMap['select']` and `ChartGLProps['onSelect']` now take a `SelectEvent`, `{ selection: ReadonlyMap<string, Uint32Array>, region: SelectionRegion | null }`. Both are type-tested. That settles FEAT-009's "FEAT-024 narrows `onSelect`" and FEAT-004's last `unknown` payload. A consumer who typed their handler as `(selection: unknown) => void` still compiles. One who read fields off the old `unknown` already had to cast.

In events after a gesture, `region` is the region that was queried: the box clamped to the plot area, or the lasso clipped to it, in data space. It isn't the raw pointer path. A lasso keeps at most 4096 vertices: at the cap, every other vertex is dropped and the minimum spacing, 2 px at first, doubles.

**Action:** none.

### 13. FEAT-015 item 14: the event map grew, and the select event is documented on the plugin's page

`select` is documented on **Plugins / chartSelect**, under "What `onSelect` receives". There's no separate Events page.

**Action:** The docs owner decides whether `select` also gets a line on *React and the imperative API*.

### 14. Copy I wrote

Nothing in the spec gives wording. I wrote the following:

- the development warning: "chart-gl: plugin "chartSelect": none of the chart's chart-type plugins ("line") supports region selection, so selection gestures select nothing. Point charts such as tsnePlot implement hitTestRegion.";
- the `INVALID_DATA` and `INVALID_PLUGIN` messages;
- the docs page;
- the examples' status lines and accessible names, such as "No points selected. Hold Alt (Option on a Mac) and drag over the plot.".

**Action:** The user reviews the docs page's wording when checking item 1.

---

## FEAT-023 — t-SNE plot

### 1. The spec's status stays `ready`: nothing ran in a browser or on a GPU

The renderer (`renderers/gl-point/`), the spatial grid (`data/spatial-grid.ts`, `data/columns-point-index.ts`), the plugin (`charts/tsne-plot/`), their TSDoc, the public exports, the docs page **Charts / t-SNE plot** with two live examples, and the benchmark's scatter scenario are complete. `pnpm lint`, `pnpm typecheck`, `pnpm test` (1100 passing, 33 of them new: the grid and the index, AD-011) and `pnpm build:docs` all pass. The definition of done also asks for a manual check through the docs examples and for the page to work under the team CSP. Neither has happened: no browser or GPU was available, and the CSP item can't pass for any page until FEAT-001 item 1 is fixed (FEAT-010 item 11). A throwaway happy-dom run through `ChartCore` with the fake WebGL stub, not committed, checked one instanced draw per segment, legend items, hits and their labels, that hiding a category uploads only a 4-byte mask texture, that an append is hoverable before the next frame, the `INVALID_DATA` for category 12 of 10 labels, that a hidden category survives a context loss and restore, and that dispose deletes the data texture, the mask, the palette LUT, the program and the vertex array. The stub doesn't run shaders. Unverified by hand: the discs themselves (antialiasing, minimum size of one device pixel, colour per category), category toggles on screen, zoom and pan, the 1M example's streaming, the 10M benchmark checks 16 to 19, and `DATA_TOO_LARGE` on a real GPU.

**Action:** The maintainer opens `/charts/tsne-plot/` and `/benchmark/` (scatter, 10M) on the docs preview in Chrome, Firefox and Safari and checks the list above. Once that passes, set the status to `done`. FEAT-023 has no backend.

### 2. The spatial grid lives in `data/`, not in `renderers/`

The spec asked for a location all three point charts can share within Architecture §7. `charts/*` may import both `data/` and `renderers/`, but `plugins/*` may import only `core/plugin-api` and `data/`, and FEAT-024's region selection is likely a plugin. The grid has no DOM or WebGL in it, so `data/` was the one location every consumer can reach; it's therefore unit-tested (AD-011: 24 tests for the grid, 9 for `ColumnsPointIndex`, which follows a columns store's own change tracking). Neither is exported from the package: FEAT-025 and FEAT-026 import them as package-internal modules. `forEachInBox` already answers rectangle queries for FEAT-024.

**Action:** none, unless FEAT-024's selection should reach the grid through a chart type's runtime API instead; then the Architect says so before FEAT-024 starts.

### 3. The grid's build is a main-thread long task at 10M points, and recurs on trim-heavy streams

Measured in Node on this machine, not in a browser: building over 10M clustered points takes about 2 s (uniform points 0.7 to 0.8 s, memory-bound), a nearest query averages 0.004 ms and peaks at 0.6 ms, a query over a hidden dense cluster peaks at 0.12 ms (cells of hidden categories are skipped by a per-cell category mask), and 1M identical points answer in under 16 ms. Streaming 10k appends plus 10k head trims per step averaged 2.9 ms, worst 22 ms. The build is O(n) and allocation-light, but it's still seconds of main-thread work at 10M. It happens at the first hover of a series (see item 4), after a replace, a prepend or a tail trim, after appends double the indexed length, and once as many points as the grid holds have been trimmed from the head, so a sliding window rebuilds about every n trimmed points. Building in a Web Worker was rejected for now: it needs a transfer or a copy of the columns and a worker entry the library doesn't have, and §12 asks only for O(n).

**Action:** The maintainer records the first-hover pause on benchmark check 18. If it's unacceptable, the Architect decides on a worker build or an incremental tail-trim path (a `ColumnsPointIndex` change, nothing in the plugins).

### 4. FR 8: the index is built at a series' first hover, not when its data is set

FR 8 says the grid is "built in O(n) when a series' data is set". Building in the frame that first uploads the data would delay that frame's paint by the build time: seconds at 10M points. The plot now paints first, the grid is built at the first `hitTest` that needs it, and from then on every frame keeps it current with O(k) work per append. Hover is never stale: `hitTest` syncs the index with the store's revision before every query. A chart nobody hovers never holds the index's memory (up to about 8 bytes per point, plus about 12 while building).

**Action:** none, unless the Product Planner wants FR 8 literally; then it's moving one `syncIndex` call in `charts/tsne-plot/tsne-plot.ts` into the frame path.

### 5. §20 ticks: option (a), and §10's "whether axis ticks show" isn't an option

As decided: ticks are hidden by not installing `chartTicks`; the TSDoc and the docs page say so, and the examples don't install it. This settles FEAT-011 item 8 from FEAT-023's side. §10's API contract still lists "whether axis ticks show (default hidden; mechanism §20)" among `tsnePlot`'s options. There is no such option: an option that hides another plugin's axes needs the chart-type hint of §20's option (b), a plugin-API change (AD-004).

**Action:** The Product Planner removes that line from §10, or the Architect adds the hint and FEAT-011's owner makes `chartTicks` respect it.

### 6. Defaults: 3 px points, a 6 px hit radius, and colours that repeat beyond the palette

- `pointSize` defaults to 3 CSS px across: large enough to hover, small enough that a million points keep their clusters' shape. Points never draw narrower than one device pixel.
- `hitRadius` defaults to `max(6, pointSize / 2)` CSS px, so the whole of a large marker hovers. It's a radius from the centre, measured on screen whatever the two axes' scales.
- Category `i` takes theme palette colour `i % palette.length` (§20 palette overflow: cycle), as the `PaletteLut` TSDoc already describes. With the default ten colours, categories 0 and 10 look alike; the docs page says to set a longer `--chartgl-palette`.

**Action:** none, unless the user wants other defaults; they're constants in `charts/tsne-plot/tsne-plot-options.ts`.

### 7. Legend shape: per category, plus one item per series without a category column

FR 5 says "when categories are present, one item per category … otherwise one item per series". Categories are "present" when `categories` labels are given or any drawn series has a `category` column. A mixed chart, one series with categories and one without, lists the categories and then the uncategorised series as itself, so every drawn point has a toggle. Without labels, categories are labelled by index (`"0"`, `"1"`, …) and the legend lists 0 to the highest category in the data, capped at 256 items. That highest value only grows while a store is appended to and trimmed; a replace recomputes it. One category mask serves every series, so toggling a category hides it everywhere.

**Action:** none, unless the Product Planner wants unlabelled categories handled differently, such as no category items without labels.

### 8. Hover returns one hit across every series, with the category's label and colour

FR 7's "single nearest visible point" is read across all of the plugin's series, not one per series: each later series searches only as far as the nearest so far, ties go to the earlier series. The hit's values are `{ x, y, category }`, its `label` is the category's label and its `color` the category's palette colour, which `chartTooltip` shows in place of the series name and colour (FEAT-013 item 1). The default tooltip's header still shows the pointer's x and its row the hit's `y`, which mean little for an embedding; the examples set `xLabel: ''`, an `xFormat` returning `Embedding`, and a `valueFormat` showing both coordinates. A series replaced through the handle gives no hits until the next frame has checked it.

**Action:** none, unless the user wants a scatter-specific default tooltip (a FEAT-013 change).

### 9. What the grid guarantees, and where it's approximate

- Category masks per cell give bits 0 to 30 to categories 0 to 30; categories from 31 up share bit 31. Hiding a category of 31 or more stays exact (each candidate is checked) but no longer prunes cells.
- Category indices are drawn exactly up to 2²⁴, the Float32 texel limit; a larger index is rounded to a neighbouring one before its palette and mask lookups.
- Points with a non-finite `x` or `y` are neither drawn nor indexed (§13). The development check for categories beyond the labels covers only new points while a series is valid, and the whole series once it's invalid, so trimming the bad points clears it.
- A RangeError while building the grid is reported as `DATA_TOO_LARGE` naming the series, which then gives no hits until its store changes. That path couldn't be triggered in Node and is untested.

**Action:** none, unless more than 31 categories per chart become common; widening the mask to two words is internal to `data/spatial-grid.ts`.

### 10. Discs are instanced quads; their cost at 10M points is unmeasured

Each point is a 4-vertex triangle strip, instanced from the texture segments the other GPU renderers share, with an antialiased disc in the fragment shader. `gl.POINTS` would be cheaper per point but caps point size per driver and clips sprites at the viewport edge. Overdraw at 10M points, and whether the fragment cost holds 60 fps on the reference integrated GPU, are what benchmark checks 16 and 17 measure; nothing has run.

**Action:** If check 16 or 17 fails, try `gl.POINTS` for sizes under the driver limit first; it's internal to `renderers/gl-point/`.

### 11. `PointSegments` gained `fullRange()`; the plugin copies `sameRestriction` again

- `renderers/point-segments/` was the ordered renderers' internal segment store. gl-point reuses it for unordered stores through a new `fullRange()` that draws every point instead of binary-searching the view. Nothing else in it changed.
- `charts/tsne-plot/tsne-plot-options.ts` has an eighth copy of `sameRestriction`, named `sameList` because it also compares the category labels, and the colour fallback is copied from the accuracy curve, for FEAT-018 item 9's reasons.

**Action:** none beyond FEAT-018 item 9's: move the copies to `core/plugin-api` helpers when the Architect agrees.

### 12. The benchmark's scatter scenario doesn't stream

The benchmark page's streaming mode sets the x axis to `follow` over the newest 100,000 x units, which assumes x is a time axis. A point cloud has no newest end, so the scatter scenario omits `stream` and the page disables its streaming button, as it does for any scenario without one. Streaming into a t-SNE plot is shown in the 1M example (2,000 points appended and trimmed per frame) and covered by the index's unit tests. Release checks 16 to 19 cover the sweep, manual pan and zoom, hovering dense regions with the tooltip, and context loss.

**Action:** none, unless the maintainer wants a streaming check at 10M; it would need a scenario option that streams without following x.

### 13. Copy I wrote

Every user-visible string in the docs page, both examples and the benchmark rows, and the error messages: `a point's category index is beyond the N category labels; the series isn't drawn.`, `there isn't enough memory to index its points for hover; it gives no hits.`, and the gl-point renderer's messages. Messages name the plugin and the series, never coordinates or labels (§15). The example class names are CIFAR-10's; the clusters are synthetic.

**Action:** The user reviews the wording on the docs preview.

---

## FEAT-022 — Accuracy curve

### 1. The spec's status stays `ready`: nothing ran in a browser or on a GPU

The plugin, its TSDoc, the public export and the docs page **Charts / Accuracy curve** with two live examples are complete. `pnpm lint`, `pnpm typecheck`, `pnpm test` (1067 passing, none new: AD-011) and `pnpm build:docs` all pass. The definition of done also asks for a manual check through the docs examples and for the page to work under the team CSP. Neither has happened: no browser or GPU was available, and the CSP item can't pass for any page until FEAT-001 item 1 is fixed (FEAT-010 item 11). Unverified by hand: the drawing itself, line-over-band z-order, the follow-mode stream, hover with a run that stopped early, legend toggling, context loss and restore, and disposal.

**Action:** The maintainer opens `/charts/accuracy-curve/` on the docs preview in Chrome, Firefox and Safari and checks the list above. Once that passes, set the status to `done`. FEAT-022 has no backend.

### 2. §20 Q1 and §10: a run's band is `y: [metric, lower, upper]`

§20 assumed explicit lower and upper columns, and §10 left the column naming to the implementer. A columns store has no named extra columns, only `y[]`, `y0` and the per-point `category`, `size` and `color`, so a run is `y: metric` or `y: [metric, lower, upper]`. I rejected `y0` as the lower bound: the band would then mix a named column with an index, and "lower without upper" would be `y0` without `y[1]`, which reads worse in errors. The plugin ignores `y0`. Any other number of `y` columns (2, or 4 and more) is rejected with `INVALID_DATA` naming the run, in every build: it's O(1) per store change.

**Action:** The user confirms the shape before release; changing it later is breaking. If mean ± standard deviation is wanted instead (§20 Q1's alternative), it could be a second accepted shape, `y: [metric, std]`, without breaking this one.

### 3. §6 says a run "added later through the handle appears", but the handle can't add series

`ChartGLHandle.series(id)` changes an existing series and throws `INVALID_DATA` for an unknown id. Series are added and removed only through the `series` prop (FEAT-009). The streaming example therefore mounts with `series={[]}` (the empty plot), then its *Start training* button adds three empty runs through the prop, and every step after that goes through the handle. The docs page says so in its runtime API section.

**Action:** The Product Planner rewords that §6 criterion to "a run added later through the `series` prop appears". No code change unless the handle should gain `addSeries`, which would be a FEAT-009 change.

### 4. The default tooltip shows the metric only; band bounds need `valueFormat`

`hitTest` returns `lower` and `upper` in each hit's values for a run with a band (FR 7). The default `chartTooltip` row shows `y` alone (FEAT-013), so the §6 criterion "the tooltip lists … its band bounds" holds only with a formatter. The first docs example passes `valueFormat` that reads `hit.values.lower` and `upper` and shows `86.1% (84.9% to 87.3%)`. Making the default tooltip show extra values would change FEAT-013 for every chart, which is out of this feature's scope.

**Action:** The user decides whether the default tooltip should list `lower`/`upper` when a hit carries them. If yes, it's a FEAT-013 change to `tooltip-panel.ts`; nothing in the accuracy curve changes.

### 5. §20 Q3 and §15: hover takes each run's nearest step, and drops runs the pointer is past

Kept the assumed answer to §20 Q3: each run reports its own nearest step by binary search, not a step shared across runs. §15 says hover returns "only the runs that have a step near the pointer" without defining near. The rule I chose: a run gives no hit when the pointer is past its first or last step by more than half its mean step spacing, `(x[last] − x[0]) / (length − 1) / 2`. Inside a run's range its nearest step is always returned, as in the line chart. Beyond an end, the end step stays the hit only while it's at most half a step away. A pixel tolerance was the alternative; I rejected it because the answer would change with zoom.

**Action:** none, unless the user answers §20 Q3 with a shared x, or wants a different tolerance; both live in `hitTest` in `charts/accuracy-curve/accuracy-curve.ts`.

### 6. Every band is drawn before every line, not each run's band just under its own line

FR 4 asks for each band beneath its run's line. Drawing run by run would let run B's band cover run A's line. So the plugin draws all visible bands in series order, then all lines in series order. Each band is still under its own line, and no band hides any line. Overlapping bands blend, the later on top.

**Action:** none, unless the user wants per-run layering.

### 7. Band opacity reuses the theme's `--chartgl-fill-opacity`; non-ascending steps are a development-build check only

- **Opacity.** FR 4 says the band opacity defaults "from the theme" without naming a property. It uses `fillOpacity` (`--chartgl-fill-opacity`, default 0.4), the area chart's, rather than adding a theme property. `bandOpacity` overrides it per plugin.
- **Steps.** §14 lists non-ascending steps as `INVALID_DATA` without a build qualifier. As in the line and area charts, and Architecture §9, the per-point check (steps ascending, metric and bounds finite) runs in development builds only. Production builds draw such data wrongly without throwing. Ordered stores still check each appended batch's joint in every build (FEAT-002).

**Action:** none, unless a dedicated `--chartgl-band-opacity` property is wanted (a FEAT-008 change).

---

## FEAT-021 — Histogram

### 1. The spec's status stays `ready`: nothing ran in a browser or on a GPU

The definition of done asks for the docs examples to be checked by hand, and for them to work under the team CSP. Neither has happened. The CSP item can't pass for any page until FEAT-001 item 1 is fixed (FEAT-010 item 11): the docs export check still notes inline `<script>` blocks on every page. The code, the TSDoc and the docs page are complete. Lint, typecheck, tests and the docs build pass (item 11).

**Action:** The maintainer opens `/charts/histogram/` on the docs preview in Chrome, Firefox and Safari and checks what item 11 lists as unverified. Once that passes, set the status to `done`. FEAT-021 has no backend.

### 2. §20, both questions open: series are overlaid, each binned over its own values

§20 says neither question blocks implementation, so I chose the simplest behaviour that fits the existing charts:
- **Overlaid, not grouped.** Each series is drawn as its own set of bars, in series order, the last on top. Bars are opaque in the series' colour, as FR 4 says. To see overlapping series, give them colours with alpha, such as `'rgba(37, 99, 235, 0.55)'`. The TSDoc, the docs page and the bin-options example all say so. I rejected a built-in transparency for multi-series charts: it would make a single-series histogram's colour depend on how many series there are.
- **Edges aren't shared.** Every series gets the same bin options, but each is binned over its own values. With the automatic defaults, two series therefore get different edges. To share edges, set `thresholds`, or `count` plus `domain`. The docs example shows all three.

Both are easy to change in `charts/histogram/histogram.ts`:
- **Shared edges.** Compute one domain over every series, then pass it to each series' transform as `domain`.
- **Grouped bars.** Draw each visible series with `xStart`/`xEnd` set to its slot within the bin, as `barChart`'s `groupLayout` does. No data upload is needed.

**Action:** The user answers both §20 questions. The Product Planner then records the answers in §20, and the histogram is changed if the answers differ from the above.

### 3. A series' values are its first `y` column; `x` is ignored, but still costs 8 bytes per value

FEAT-003 FR 10 left the choice of column to FEAT-021, and §11 says "one Float32 value column". So the histogram bins `y[0]` and ignores `x`, `y0` and any other `y` columns.
- **The cost.** A columns store always has an `x` column, which is Float64. One million values therefore carry 8 MB of `x` that's never read. The examples put each value's index in it. The streaming example puts a sequence number in it, which at least gives `trimHead` a meaning.
- **The alternative.** Binning `x` instead would make the wasted column the 4-byte `y`. It would also keep Float64 precision for timestamp-like values. That would contradict §11's "Float32".

**Action:** The user confirms the data shape before release. Changing it later is a breaking change. A `column` option is a non-breaking alternative if both are wanted: the bin transform already accepts any column.

### 4. FR 6's "only changed bin data is uploaded" holds from the first changed bin onward, through a tail-rewrite delta

The bin transform reports every change to its bin store as a full replacement (FEAT-003, "bins are few"). A full `GlRects.sync` frees and reallocates the 8 MiB texture segment. Doing that on every streamed batch would contradict FR 6 and §6's streaming criterion.
- **What the histogram does.** It keeps a copy of the bins it last uploaded. When the edges are unchanged and only counts differ, it passes `gl-rect` a synthetic delta: the last k bins removed from the tail and k added back, where k counts from the first changed bin. `PointSegments` then rewrites only those rows, in the existing textures.
- **What that uploads.** With at most 256 bins, that's one `texSubImage2D` of one 256-texel row, which the throwaway run confirmed, with no new texture. With more bins, it uploads from the first changed bin to the end, not only the changed bins.
- **Is the delta legitimate?** Yes. Removing the tail and appending it back is a true description of the store's change, and `GlRects.sync` documents that it uploads only the affected rows. But it's a use of the delta API that no other chart makes.
- **When the edges move.** That happens with an automatic domain, or a change to the bin options. Then everything is uploaded again, with new textures.

**Action:** none, unless FEAT-019's `gl-rect` gains a ranged update. In that case, upload only `[first changed, last changed]`.

### 5. Invalid bin options: production reports them instead of following d3-array, and more than non-numeric thresholds is rejected

§6 and §14 say production follows d3-array for invalid bin options, and that development builds report `INVALID_DATA` "only for genuinely invalid input (non-numeric thresholds)". What I built differs:
- **What's rejected.** Options are checked with the bin transform's own rules (FEAT-003 item 7):
  - both `count` and `thresholds`;
  - a `count` that isn't an integer from 1 to 1,000,000;
  - `thresholds` that aren't finite and strictly ascending, which includes equal thresholds;
  - a `domain` that isn't finite or is inverted.

  The transform throws for all of these in every build. Re-implementing d3-array's behaviour for them in production would mean bypassing it.
- **How it's reported.** As every chart-type plugin does: the error is thrown from install and update, so development builds rethrow it and production builds report it through `onError`.
- **What follows d3-array without error.** Thresholds outside the domain are dropped, which is §6's "contradictory" example.
- **Code change.** To reuse the transform's rules, `transforms/bin-transform.ts` now exports `checkBinOptions(options, subject)`. Its internal `resolveOptions` takes the subject used in messages. The transform's own behaviour and messages are unchanged, and all of FEAT-003's tests pass. `checkBinOptions` isn't exported from the package root.

**Action:** The Product Planner aligns §6 and §14 with FEAT-003 item 7's rules, or asks for the transform to accept these options in production.

### 6. Hits carry `{ x0, x1, y }` and the bin index; the tooltip shows the range only with `getPointLabel`

- **Values.** `x0` and `x1` are the bin's exact edges. `y` is its exact count, from `transform.count()`, not the Float32 copy. I named the count `y` so `chartTooltip`'s default row shows it.
- **Index.** A hit's `index` is the bin's index. `HitTestResult.index` says it's "a point index for columns stores". Here it isn't an index into the series' own store, so a `getPointLabel` keyed on value indices gets bin indices. The TSDoc and the docs page say so.
- **The tooltip.** §6's tooltip criterion ("shows the bin's range and count") holds only with a formatter. By default the tooltip's header shows the pointer's x, not the bin's range. All three docs examples use `getPointLabel` to show "x0 to x1" next to the series name. This is the same situation as FEAT-020 item 4.
- **Hit details the spec didn't state.**
  - Hits are returned for empty bins too.
  - When the pointer is above or beside the bar, the distance is greater than 0. Inside the bar it's 0.
  - The position is the centre of the bar's visible part, so a bin wider than the zoomed view still gives a hit inside the plot.
  - A pointer up to 1 CSS pixel outside the first or last bin still hits it. That's what makes a zero-width bin, from all-equal values, hoverable.

**Action:** FEAT-013's owner decides whether the default tooltip should show a range for items that have one. The FEAT-005 owner decides whether `index` may be an item index for derived items. Either way, none for the histogram itself.

### 7. Non-finite values are silently ignored, unlike the line and bar charts

§15 defers non-finite values to FEAT-003's open question (FEAT-003 item 2, still unconfirmed). The histogram adds no development check: `NaN` and ±Infinity are simply not counted, and nothing is reported. The bar chart and line chart reject non-finite `y` in development builds.

A side effect: when no series has any bins at all (every series is empty, or holds only non-finite values), the histogram contributes no extent. An `auto` x axis then falls back to the series' raw `x` column, which the histogram otherwise ignores.

**Action:** The user confirms FEAT-003 item 2. If non-finite values should be reported, add a check over the appended range in `refresh()`.

### 8. Option names, defaults and scale behaviour the spec left open

- **Option names.** The options are flat: `count`, `thresholds` and `domain`, named as in FR 3 and `BinOptions`, next to `name` and `series`. They aren't nested under a `bins` object.
  - `thresholds` and `domain` are copied, and compared by content, so an inline array is no change.
  - There are no per-series bin options. Use two `histogram` plugins, each with its own `series`, to bin series differently.
- **Extent.** The x extent spans every series' bins, and the y extent runs from 0 to the largest count. Hidden series count, as in `barChart` (FEAT-019 item 6). Hiding a series therefore doesn't rescale anything, which also keeps the legend toggle upload-free.
  - With fixed bins and no data, the y extent is `[0, 0]`. That's what the streaming example shows before its first batch.
- **Scale type.** The plugin doesn't call `setScaleType`, as `lineChart` doesn't. The x axis is `linear` by default. A host may set `time`.
  - Combining with `barChart` would switch the axis to `index` and break the histogram's x positions. Nothing warns about it (FEAT-019 item 7).

**Action:** The user confirms the names. Changing them after release is a breaking change.

### 9. Sixth copy of `sameRestriction` and the colour fallback

`charts/histogram/` copies both helpers again, for FEAT-018 item 9's reasons. Charts can't import each other, and the colour fallback needs `PluginContext`. `sameBinOptions` duplicates the transform's private option comparison, for the same reason: it isn't exported.

**Action:** As FEAT-018 item 9: the Architect decides where shared chart-type helpers live, then the copies are merged.

### 10. Copy I wrote

The library renders no new text apart from its error messages. These are mine:
- the docs page, and the Charts overview line;
- the three examples' data and accessible names:
  - "Samples", one million standard normal values;
  - "Control" and "Treatment";
  - "Requests", with log-normal response times;
- the radio group "Bins", with "Automatic (default)", "40 bins from −4 to 6" and "Explicit thresholds";
- the tooltip's "x0 to x1" range label, and the x labels "Value" and "Response time (ms)";
- the buttons "Pause stream" and "Resume stream", copied from the stacked area streaming example.

**Action:** none, unless the user wants different wording.

### 11. What was verified, and how

These ran and passed on the final code (Windows, Node 24):
- `pnpm lint`: eslint, plus the 37 lint-rule tests;
- `pnpm typecheck`: the package build and both projects;
- `pnpm test`: 55 files, 1,067 tests. That's unchanged: no tests were added for `charts/` (AD-011), and FEAT-003's bin tests pass after the `checkBinOptions` change;
- `pnpm build:docs`: TypeDoc with warnings as errors, the registry check with 45 examples, `next build`, and the export check with 235 pages.

A throwaway Vitest file drove `histogram` through `ChartCore` in happy-dom. It used the fake WebGL2 context, with the methods it lacks patched in as recorded no-ops. Its 8 cases passed, and it was then removed from the repository, so none of this is committed:
- **1M values, defaults.** One million seeded Gaussian values with default options. The bins and counts matched d3-array's `bin()` exactly (20 bins). Hit counts summed to 1,000,000. There was one instanced draw. The `auto` x domain was the bins' extent and `auto` y started at 0 and reached the largest count.
- **Bin options.**
  - `count: 7` matched d3-array.
  - Explicit thresholds partly outside an explicit domain matched d3-array, with no error.
  - Non-numeric thresholds, and `count` with `thresholds`, threw `INVALID_DATA` from `update`.
- **Zoom.** Zooming uploaded nothing and kept the bins' edges and counts. A bin wider than the view gave a hit inside the plot.
- **Fixed bins, streaming.**
  - An append updated the counts incrementally and uploaded one texture row, with no new texture.
  - A `trimHead` subtracted the trimmed values.
  - Values outside the domain uploaded nothing.
- **Automatic bins, streaming.** An append re-binned, and the domain matched d3-array over all the values.
- **Two series.** Two series were overlaid, each with its own draw. The legend toggle hid one series with no upload, and it gave no hit. A recolour uploaded nothing and changed the colour uniform.
- **Empty and degenerate data.** An empty series, all-equal values and all-`NaN` values reported nothing. All-equal values gave d3-array's single bin, hoverable at that value.
- **GPU lifecycle.**
  - A context loss and restore gave the same hits without re-binning, and drew again.
  - Dispose deleted the textures.
  - `replace()` re-binned from the new store.
  - Removing a series released its textures.

Not verified:
- **Rendering in a browser.** Bar contiguity, the bell shape, the overlay transparency, the tooltip range label, the legend, zoom and pan, and the streaming example's frame rate.
- **The shader on a real GPU** with a width column, the first user of `xStart: 0, xEnd: 1` (FEAT-019 item 8).
- **Binning time at 1M values in a browser.** FEAT-003 measured about 0.14 s per 10M by hand, in Node.
- **A Spector.js capture.** The fake-GL upload counts stand in for it.
- **Context loss in a real browser, and unmount and remount memory.**
- **The CSP item** (item 1).
- **The changeset.** None was added, because FEAT-036's Changesets setup doesn't exist yet.

**Action:** As item 1.

---

## FEAT-020 — Stacked bar chart

### 1. The spec's status stays `ready`: nothing ran in a browser or on a GPU

The definition of done asks for the docs example to be checked by hand, and for it to work under the team CSP. Neither has happened. The CSP item can't pass for any page until FEAT-001 item 1 is fixed (FEAT-010 item 11). The docs export check still notes inline `<script>` blocks on every page. The code, the TSDoc and the docs page are complete. Lint, typecheck, tests and the docs build pass (item 9).

**Action:** The maintainer opens `/charts/stacked-bar-chart/` on the docs preview in Chrome, Firefox and Safari and checks what item 9 lists as unverified. Once that passes, set the status to `done`. FEAT-020 has no backend.

### 2. §20: the `'diverging'` default is the user's answer; restack-on-hide follows FEAT-018's answer, which isn't yet confirmed for FEAT-020

- **Offset.** `stackedBarChart` defaults to `'diverging'`. The user said FEAT-018's offset answer covers FEAT-020 too (FEAT-018 item 2). `'zero-based'` is available as `stackedBarChart({ offset: 'zero-based' })`.
- **Hiding a series restacks.** The user answered this for FEAT-018 but not for FEAT-020. §20 says the question doesn't block implementation. I followed FEAT-018's answer, so the two stacked charts behave alike:
  - a hidden series is excluded through the FEAT-003 transform's `excluded` option;
  - the segments above it drop down;
  - it gives no hit;
  - only the derived bounds are recomputed and uploaded, never the series' data.

  Keeping the gap instead would be a one-line change in `refresh()`: stop passing hidden series as `excluded`, and skip them only when drawing and hit-testing.
- **The spec still reads as open.** §6's legend criterion, §10's "default: §20", §15's mixed-sign edge case and both §20 rows are unchanged. I can't edit the spec beyond its `status` line.

**Action:** The user confirms restack-on-hide for FEAT-020. The Product Planner then records both answers in FEAT-020 §20 and updates §6, §10 and §15, as FEAT-018 item 2 asks for FEAT-018.

### 3. Every series must have the same categories; a series rejected by the count check is stacked out, not the whole chart

Each series is one segment of every bar, read from its first `y` column, as in FEAT-018 item 3. This is the data contract:
- **Same categories.** Every series must have the same length and the same `x`. That's stricter than `barChart`, where each series may skip categories independently. The stack transform needs aligned layers, so the series may skip categories only all alike.
- **Different lengths.** Series of different lengths aren't stacked: nothing is drawn, and `INVALID_DATA` names both series, once per run. This follows FEAT-018 item 6, and has the same per-task append rule.
- **Count check (FEAT-019 FR 15).** With an array of `categories`, a series whose count is wrong is reported once, naming it. It's left out of the stack, and the remaining series are stacked and drawn without it. Its legend item stays. This matches `barChart`, where only the bad series isn't drawn.
- **When the count is checked.** As in FEAT-019 item 3: when the series is first seen or its data is set or replaced, when `categories` changes, and again on every refresh while it's rejected. Appends and trims are never checked.
- **How a replacement is detected.** The chart doesn't read `frame.syncs` for this. It reads the store's own `pendingChanges.replaced` whenever the revision moves. That's because the stack is refreshed from the extent provider and the hit test too, not only from the frame listener. The core acknowledges pending changes only after the frame's plugins step, so a replacement is always seen. One side effect: an append made after a `replace()` but before the next frame is count-checked too. That's rare, and the result is still correct.

**Action:** The user confirms the shared-categories rule and the stack-out behaviour before release. Changing either later is a breaking change.

### 4. The tooltip shows each series' value; the category total needs a formatter, and with mixed signs no hit carries the net total

§6 asks that hovering show "each series' value and the category total". Each hit's `values` are `{ x, y, lower, upper }`, the same keys as `stackedAreaChart` (FEAT-018 item 4), with `x` the category index as in `barChart`.
- **The total needs a formatter.** `chartTooltip` shows only `y` per row, so the total appears only with a `valueFormat`. The docs example uses the same "running total" formatter as the stacked area page. With all-positive data, the top visible row's running total is the bar's total.
- **No net total with mixed signs.** Under `'diverging'`, positive and negative segments stack apart. The top positive segment's `upper` is the sum of the positive values only. The net total is the sum of the hits' `y`, which only custom tooltip `content` can show. The docs page says so.
- **Order and position.** Hits come in stacking order, bottom first. A hit's position is the bar's centre on the segment's upper bound. A segment of value 0 still gives a hit, as in `barChart`.

**Action:** FEAT-013's owner decides whether the default tooltip should show a total row for stacked charts, which would settle FEAT-018 item 4 and this item together. Until then, §6's tooltip criterion holds only with a formatter.

### 5. Non-finite values are rejected in development, unlike the stacked area chart, and they stop the whole stack

FR 7 says validation follows FEAT-019 FR 13. So development builds reject:
- a non-finite `y`;
- a fractional or non-ascending `x`;
- an `x` that differs from the first series'.

Any of these stops the whole stack from being drawn, and the problem is reported once, naming the series and the index. Messages never include values or labels.
- **Unlike `stackedAreaChart`,** which accepts `NaN` and leaves a gap (FEAT-018 item 5). The two stacked charts therefore disagree on the same data. Both behaviours follow the specs they were built from.
- **Why the whole stack.** A misaligned `x` can't be stacked at all. I kept one rule for every development data problem, as `stackedAreaChart` does, and didn't try to exclude only the bad series.
- **Production.** These checks don't run. A non-finite value gives that series `NaN` bounds at that category, from the stack transform, and no hit there. Whether its rectangle draws nothing depends on the GPU dropping `NaN` vertices, as for gl-area.

**Action:** The user confirms whether stacked bars should reject non-finite values (as here) or leave a gap (as the stacked area chart does), and the two charts are aligned to the answer.

### 6. FEAT-019 item 2's data check moved to `data/category-series.ts`, shared with `barChart`, and a fifth copy of two helpers

- **What moved.** `charts/bar-chart/bar-chart-data.ts` and the bar chart's private category lookup are now `data/category-series.ts`:
  - `findCategoryDataProblem`, unchanged;
  - `categoryPointIndex`, which was `pointAt`, unchanged.

  This answers FEAT-019 item 2's "the check lives in `charts/bar-chart/`, because only the bar chart needs the integer rule": a second chart now needs it. It follows the precedent of `data/ordered-series.ts`, which moved out of the line chart when the area chart needed it.
- **Tests.** The module is in `data/`, so it has unit tests, as AD-011 requires (`data/category-series.test.ts`, 9 tests).
- **`barChart` is unchanged.** It imports the same functions from their new home. A throwaway run checked its hit test and its fractional-x check after the move (item 9).
- **Not moved.** `sameRestriction`, the colour fallback, and the `categories` and `categoryPadding` option validation are copied into `charts/stacked-bar-chart/`. That's the fifth copy of the first two, for FEAT-018 item 9's reasons: charts can't import each other, and the colour fallback needs `PluginContext`.

**Action:** As FEAT-018 item 9: the Architect decides where shared chart-type helpers live, then the copies are merged.

### 7. Restacking re-uploads every series' bounds in full, and an `auto` y axis shrinks when a series is hidden

These follow FEAT-018 items 7 and 8:
- **Hiding, showing, `offset` or `replace()`.** Each recomputes the stack and re-uploads every series' bounds, hidden series included. A layer's bounds are RGBA32F: 8 MiB per 524,288 categories per series. Appends and trims upload one 256-texel row per series.
- **Hidden series and the y axis.** The y extent covers the stacked bounds and 0, so hiding a series shrinks an `auto` y domain to the new totals. In `barChart`, hidden series still count toward the extent (FEAT-019 item 6), so the two bar charts differ here.
- **No `barPadding`.** It has no meaning with one bar per category, so `stackedBarChart` doesn't accept it. Only `categoryPadding` applies, with `barChart`'s 0.2 default.

**Action:** none, unless the browser check finds the legend toggle slow at large category counts. In that case, follow FEAT-018 item 7's action.

### 8. Copy I wrote

The library renders no new text apart from its error messages. These are mine:
- the docs page;
- the two examples' data, labels and accessible names: quarters "Q1 2025" to "Q4 2026" with "Hardware", "Software" and "Services", and months with "Income", "Costs" and "Adjustments";
- the radio group "Stack offset", with "Diverging (default)" and "Zero-based", copied from the stacked area page;
- the "running total" tooltip format, also copied from the stacked area page.

**Action:** none, unless the user wants different wording.

### 9. What was verified, and how

These ran and passed on the final code (Windows, Node 24):
- `pnpm lint`: eslint, plus the 37 lint-rule tests;
- `pnpm typecheck`: the package build and both projects;
- `pnpm test`: 55 files, 1,067 tests. That's 9 more than before, all in `data/category-series.test.ts`. No tests were added for `charts/` (AD-011);
- `pnpm build:docs`: TypeDoc with warnings as errors, the registry check with 42 examples, `next build`, and the export check with 232 pages.

A throwaway Vitest file drove `stackedBarChart` through `ChartCore` in happy-dom. It used the fake WebGL2 context, with the methods it lacks patched in as recorded no-ops. Its 16 cases passed, and it was then removed from the repository, so none of this is committed:
- **Stacking.** Three positive series over 8 categories: one instanced draw per series at edges ±0.4, an `index` x domain of [−0.5, 7.5], an `auto` y domain covering 0 to the largest total, and contiguous `{ x, y, lower, upper }` hits whose top `upper` is the sum.
- **Hit distances.** The distance is 0 inside a segment and more than 0 for its neighbours. There are no hits in the padding.
- **Hiding.** Hiding the bottom series from the legend restacks the series above onto 0, gives the hidden series no hit, marks it hidden, and shrinks `auto` y. Showing it again restores the stack. Hiding every series draws nothing, without error.
- **Visual-only changes.** A recolour and rename upload nothing.
- **Streaming.** Appending two categories to both series uploads one texture row per series, and the new totals are correct. Streaming past an array of categories reports nothing.
- **Empty and invalid data.**
  - Categories with no series: the axis spans the labels, nothing is drawn, nothing is reported.
  - A series with 7 values for 8 categories: reported once by name, stacked out while the others draw. It recovers on `replace()`, and a later bad `replace()` is reported again.
  - Changing `categories` re-checks the counts.
  - A length mismatch without categories: reported once, nothing drawn, and it recovers on append.
  - In development, fractional `x`, a misaligned `x` and a `NaN` value are each reported, and nothing is drawn.
- **Offsets.** Mixed signs stack correctly under `'diverging'` and, after an `update`, under `'zero-based'`.
- **GPU lifecycle.** A context loss and restore redraws the same bars. Dispose deletes every texture and the program. Removing a series restacks the rest.

A second throwaway case checked `barChart` after the helper move: its hit values and its fractional-x report were unchanged.

Not verified:
- **Rendering in a browser.** Segment colours and contiguity, label thinning, the tooltip formatter, the legend toggle, the offset switch, and zoom and pan.
- **The shader on a real GPU.** This includes what a `NaN` bound draws in production (item 5).
- **A Spector.js capture.** The fake-GL upload counts stand in for it.
- **Context loss in a real browser, and unmount and remount memory.**
- **The CSP item** (item 1).
- **The changeset.** None was added, because FEAT-036's Changesets setup doesn't exist yet.

**Action:** As item 1.

---

## FEAT-019 — Bar chart

### 1. The spec's status stays `ready`: the 1M-bar criterion and the browser checks haven't been done

The definition of done asks for three things that haven't happened:
- the §13 1M-bar criterion, checked on reference hardware;
- the docs examples, checked by hand;
- the examples working under the team CSP.

Nothing in this feature ran in a real browser or on a real GPU. The CSP item can't pass for any page until FEAT-001 item 1 is fixed (FEAT-010 item 11). The code, the TSDoc, the docs page and the benchmark scenario are complete. Lint, typecheck, tests and the docs build pass (item 12).

**Action:** The maintainer runs release checks 12 to 15 (new, Bar chart scenario) on both reference machines. They also open `/charts/bar-chart/` on the docs preview in Chrome, Firefox and Safari and check what item 12 lists as unverified. Once those pass, set the status to `done`. FEAT-019 has no backend.

### 2. A series' `x` is the category index, supplied by the caller

§10 leaves open whether the category index column is implicit or supplied. It's supplied: each series is `{ x, y }`, where `x[i]` is the category index of `y[i]`.
- **Rules.** Indices are whole numbers, strictly ascending. A series may skip categories.
- **Why.** A columns store requires `x` anyway, and so does every handle `append`. With supplied indices, `trimHead` keeps every remaining bar at its category, so labels stay aligned in a sliding window. With implicit positions, a trim would shift every bar one category left.
- **Cost.** One value per category means writing `x` as `0, 1, 2, …`. The docs show `Float64Array.from(labels, (_, i) => i)`, which several series can share by reference.
- **Development checks.** Development builds check, over the changed range only, that `x` is whole and strictly ascending and that `y` is finite. A failing series isn't drawn and is reported once, naming the series and the index. This follows the line and area charts' non-finite rule (FEAT-017 item 2). The check lives in `charts/bar-chart/bar-chart-data.ts`, not in `data/`, because only the bar chart needs the integer rule.

**Action:** The user confirms the data shape before release. Changing it later is a breaking change.

### 3. The count check (FR 15) runs on set, on replace and when `categories` changes, never on appends or trims

With an array of `categories`, a series whose length differs from the category count isn't drawn and is reported as `INVALID_DATA` naming the series. The check runs:
- when the series' data is set or replaced;
- when `categories` changes;
- on every sync while the series is rejected, so it's drawn again as soon as the counts agree.

It runs in every build, since it's O(1). A message repeats only when the counts change.

- **Why not on appends.** Data streams through the handle synchronously, while a new `categories` array arrives with the next React render. A frame between the two would report a false error on every streamed batch. Streamed bars can therefore run ahead of their labels, and ticks show the index of a category that has no label yet.
- **Slots.** A rejected series keeps its slot in the group, empty, so the layout doesn't jump while its data is fixed.

**Action:** The user confirms this reading of FR 15. The §6 error criterion ("When the series is set") holds as written.

### 4. §20 Q3 answered: streamed categories get their labels from a function, with no handle API

`categories` accepts either an array or a function `(index) => string | undefined`, the viewport's existing `IndexLabels` type. For streaming, the docs recommend the function form. No count is checked against a function. It's called only for the categories in view, so it suits sliding windows.

I rejected an `appendCategories` method on `handle.plugin('barChart')`. Labels would then be held in two places, the `categories` prop and the plugin's appended list. The next render that passed the same `categories` would have to either drop the appended labels or ignore the prop.

**Action:** The user confirms the function form as the streaming API, which the spec wanted decided before the docs page. The Product Planner then records it in §20 and §10.

### 5. Hits don't put the category label in the hit's `label` field

FR 11 and §10 say a hit includes the category label. The hit contract's only string field is `label`, and `chartTooltip` shows it *in place of the series name* in each row (FEAT-013 item 1). With grouped bars, every row would then read "Mar" instead of "Revenue", "Costs" and "Profit". So:
- `values` are `{ x, y }`, where `x` is the category index;
- the label comes from `handle.viewport.indexLabel('x', hit.values.x)`, which the TSDoc and the docs page show;
- the tooltip's header already shows the category label, from the pointer's x.

**Action:** The FEAT-005 or FEAT-013 owner decides whether the hit contract needs a separate field for an item's category label. If one is added, the bar chart fills it in one line.

### 6. Option names and defaults the spec left open, and the §20 defaults implemented

- **`categoryPadding`**, default `0.2`: the fraction of each band left empty between groups.
- **`barPadding`**, default `0.1`: the gap between neighbouring bars, as a fraction of one bar's share of the group. One visible series has no gaps. Both options accept values from 0 up to, but not including, 1. These names and values are mine. Recharts' `barCategoryGap` defaults to 10% and its `barGap` to 4 px.
- **§20 Q1, grouped bars.** Bars are grouped side by side, as assumed.
- **§20 Q5, regroup on hide.** Hiding a series regroups the rest, as assumed. The layout is two uniforms per draw, so hiding, showing and padding changes upload nothing. The throwaway run checked this (item 12).
- **With an `auto` y axis,** the domain includes 0 and every value, and hidden series still count, as in the area chart (FEAT-017 item 5).

**Action:** The user confirms the names and defaults, and the §20 Q1 and Q5 assumptions.

### 7. §20 Q4: mixing with other Cartesian chart types is allowed, with no special rule

The bar chart sets the x axis to `index`, and other chart types draw on it in index space unchanged. A `lineChart` over `x = 0, 1, 2, …` runs through the bars' centres, and the docs page shows that combination. A chart type whose x is time or continuous would draw at nonsense positions, and nothing warns about it. This was checked by reading the line chart's code, which has no scale-type check, not by running it.

**Action:** The user or the Architect decides whether a scale-negotiation rule is needed. Until then, none.

### 8. The gl-rect building block's public shape (FR 14)

Exported from the package root:
- **`createGlRectRenderer(gpu, { onError? })`** returns `{ createRects({ label?, upper?, lower?, width? }), dispose() }`.
- **`upper`, `lower` and `width`** are `GlRectColumn` values: a `y` column's index, or `'y0'`.
  - `upper` defaults to `y[0]`.
  - Without `lower`, the baseline is 0.
  - Without `width`, every width is 1.
  - With neither `lower` nor `width`, the textures are RG32F (4 MiB per segment). Otherwise they're RGBA32F (8 MiB per segment).
- **`GlRects.draw(view, { color, xStart, xEnd })`.** Rectangle `i` spans `x[i] + width[i] × xStart` to `x[i] + width[i] × xEnd`. FEAT-020 can pass the stack's `lower` and `upper` columns. FEAT-021 can pass `width: 1`, the bin store's width column, with `xStart: 0` and `xEnd: 1`.
- **Colour is per draw, so per series.** FR 14 says "per-instance or per-series"; per-instance colour isn't built, because nothing in v1 needs it. It would add a column to the texel.
- **Instancing.** It reuses `PointSegments` (incremental upload, visible range, restore), with a new `drawInstances` method: one `drawArraysInstanced` call per 524,288-rectangle segment, each rectangle drawn once.
- **Visible range for wide rectangles.** The visible range assumes widths of at most 1 unit, plus one rectangle either side. That covers non-overlapping bins of any width. Overlapping rectangles wider than 1 unit could be culled at the left edge.
- **Minimum width.** Rectangles are widened to at least one device pixel, so a million bars in 1,000 px still show. When zoomed out, bars are therefore drawn wider than their true width and overlap their neighbours. Heights are never widened, so zero-value bars draw nothing.

**Action:** FEAT-020 and FEAT-021 build on this shape. Changing it after release is a breaking change.

### 9. Float32 x precision: about 1.5 px of edge error at a million categories, deeply zoomed

`x` is uploaded relative to the store's origin, at the midpoint, so bar indices up to ±500,000 are exact. The view's translation is passed as one Float32 uniform, though. Near 500,000 its rounding step is 1/32 of a category, which is up to about 1.5 px at 50 px per category. That's the same ceiling the line and area renderers have (Architecture §12). At 100,000 categories it's about 0.2 px. This is calculated, not seen.

**Action:** Release check 13 looks for bars that aren't centred on their tick when zoomed into the far end of the 1M scenario. If they visibly drift, split the translation into high and low uniforms in `gl-rect-shaders.ts`.

### 10. FEAT-018 item 9: a fourth copy of `sameRestriction` and the colour fallback

`charts/bar-chart` copies both helpers again, for the reasons FEAT-018 item 9 gives. Charts can't import each other, and the colour fallback needs `PluginContext`.

**Action:** As FEAT-018 item 9: the Architect decides where shared chart-type helpers live, then the four copies are merged.

### 11. Copy I wrote

The library renders no new text apart from its error messages. These are mine:
- the docs page;
- the three examples' data, labels and accessible names: "Store 1…16", the months with "Revenue", "Costs" and "Profit", "Run 1…100,000" and "Score";
- the buttons "Zoom to 20 runs" and "Reset";
- the benchmark scenario's name and preset labels;
- release checks 12 to 15 and their pass conditions.

**Action:** none, unless the user wants different wording.

### 12. What was verified, and how

These ran and passed on the final code (Windows, Node 24):
- `pnpm lint`: eslint and the 37 lint-rule tests;
- `pnpm typecheck`: the package build and both projects;
- `pnpm test`: 1,058 tests, unchanged in number, since no tests were added for `renderers/` and `charts/` (AD-011);
- `pnpm build:docs`: TypeDoc with warnings as errors, the registry check with 40 examples, `next build`, and the export check with 229 pages.

A throwaway Vitest file drove `barChart` through `ChartCore` in happy-dom, with the fake WebGL2 context plus uniform and instanced-draw methods patched in. Its 15 cases passed, and it was then removed from the repository, so none of this is committed:
- 12 categories and one series: one instanced draw of 12 bars at edges ±0.4, an `index` x axis over [−0.5, 11.5], labels readable through `indexLabel`, and RG32F textures;
- two series: slot edges (−0.4, −0.02) and (0.02, 0.4), with different palette colours;
- hiding one series regroups it to ±0.4, and a recolour and rename apply; none of these upload anything;
- negative values extend the `auto` y domain below 0;
- 100,000 categories zoomed to 20 draws 20 to 24 bars from the right position;
- 1.1M bars use three segments, with one instanced call each, and the instance counts sum to exactly 1.1M;
- appending three bars uploads one 256-texel row, and a trim at most one;
- the hit test inside a bar gives both series' hits, with `{ x: 4, y: 3 }`, distance 0 for the bar under the pointer and more than 0 for its neighbour. In the padding it gives no hits;
- categories with no series span the axis, draw nothing and report nothing. With no categories and no series, nothing is reported either;
- 9 values for 10 categories reports `INVALID_DATA` naming the series once, draws nothing, and recovers on replace. Changing `categories` re-checks the counts;
- fractional `x`, duplicate `x` and `NaN` values are each reported in development;
- a context loss and restore redraws the bars;
- dispose deletes every texture, the program and the vertex array, and removing a series releases its textures;
- a padding change moves the edges without an upload.

Not verified:
- **Rendering in a browser.** Bar positions against the tick labels, label thinning at 100,000 categories, the tooltip header, the legend toggle, zoom and pan, and the minimum-width bars when zoomed out.
- **The shader on a real GPU.** In particular, that RG32F texels read their missing channels as (0, 1), which the GLSL ES 3.0 spec guarantees.
- **The §13 frame times.** Release checks 12 to 15.
- **A Spector.js capture** showing no upload on a colour change. The fake-GL upload counts stand in for it.
- **Context loss in a real browser, and unmount and remount memory.**
- **The CSP item** (item 1).
- **The changeset.** None was added, because FEAT-036's Changesets setup doesn't exist yet.

**Action:** As item 1.

---

## FEAT-018 — Stacked area chart

### 1. The spec's status stays `ready`: nothing ran in a browser or on a GPU

The definition of done asks for the docs examples to be checked by hand, and for them to work under the team CSP. Neither has happened. The CSP item can't pass for any page until FEAT-001 item 1 is fixed (FEAT-010 item 11). The code, the TSDoc and the docs page are complete. Lint, typecheck, tests and the docs build pass (item 12).

**Action:** The maintainer opens `/charts/stacked-area-chart/` on the docs preview in Chrome, Firefox and Safari and checks what item 12 lists as unverified. Once that passes, set the status to `done`. FEAT-018 has no backend, so `done` is the next value.

### 2. Two §20 questions answered by the user (2026-12-16): hiding restacks, and the default offset is `'diverging'`

- **Hiding a layer restacks.** Layers above a hidden layer drop down to close the gap. The chart excludes the layer through the FEAT-003 transform's `excluded` option, so only the derived bounds are recomputed and uploaded. The series' own data never goes to the GPU at all. There's no option to keep the gap.
- **The default offset is `'diverging'`.** Negative values stack downward from 0. `'zero-based'` stays available as `stackedAreaChart({ offset: 'zero-based' })`.
- **For FEAT-020.** The user said the offset answer covers FEAT-020 (stacked bar chart) too, so `stackedBarChart` should also default to `'diverging'`. The user didn't answer the restack question for FEAT-020. Its §20 still asks it, though "restack" would keep the two stacked charts consistent.

I can't edit the spec beyond its `status` line, so it still reads as open:
- §6's legend criterion says "reflects the agreed restack behaviour (§20)".
- §10 says the offset default is an "open question".
- §15's mixed-sign edge case points to §20.
- §20's two rows are unanswered.

**Action:** The Product Planner updates FEAT-018. §6's criterion becomes something like: "the layer above the hidden one drops onto the layer below it, the hidden layer returns no hits, and its legend item shows it as hidden". §10 states the `'diverging'` default, and §20 records both answers. Do the same for FEAT-020's offset row.

### 3. Each layer is a series with its own store, not a `y` column of one shared store

The spec says two things about the data shape that can't both be true with the current core:
- **One store.** FR 2, §10 "Data", §11 and Architecture §8 call for one columns store, with one shared `x` and one `y` column per layer.
- **Layers are series.** The user story ("pass several series that share an `x` axis"), FR 2's "each layer is a series", FR 8 and §10 "Layer identity (id, name, colour) comes from the series definitions" make layers series.

A store belongs to exactly one series (`SeriesData` TSDoc), so N layers can't be N series over one store. §10 makes the mapping the implementer's call.

**What I built.** Each series the plugin draws is one layer, read from its first `y` column. Layers stack in the chart's series order. The stack transform stacks across the series' stores, which FEAT-003 supports for several stores.

**Why.** Every series mechanism then works on layers unchanged: the legend toggle, tooltip names and colours, `setStyle`, the `series` prop's `visible` and `color`, and palette defaults. It also matches FEAT-020, which stacks series. The x can still be shared: passing one `Float64Array` as every series' `x` adopts it by reference.

**What I rejected.** One series holding `{ x, y: [a, b, c] }` would need:
- a new `layers: [{ name, color }]` option, because layer identity wouldn't come from series definitions;
- layer visibility held inside the plugin, so the host couldn't set it through props;
- legend items that don't map to series.

**What this costs:**
- Streaming takes one `append` per layer, each with its own copy of the batch's `x`.
- After their first growth, the layers' stores each hold their own `x`: about 80 MB per layer at 10M points. A single store would hold one.
- A frame that runs between appends to different layers sees layers of different lengths (item 6).

**Docs I corrected to match**, all one-line changes:
- the concepts page `/concepts/series-and-data/` ("Stacked charts use one shared `x` column with several `y` columns");
- the `createStackTransform` TSDoc ("a stacked area chart's `y` columns");
- the `ColumnsInput.y` TSDoc ("as stacked charts supply them").

**Action:** The user confirms this mapping before release. Switching to the one-store design later is contained in `charts/stacked-area-chart/` and its docs page, but it would be a breaking change to how data is passed. If it's confirmed, the Architect updates Architecture §8's "Stacked charts use one shared x column with several y columns".

### 4. The default tooltip shows each layer's value, but the total needs a formatter

§6 asks that hovering show "each visible layer's own value and the stacked total". Each hit carries `values: { x, y, lower, upper }`:
- `y` is the layer's own value;
- `lower` and `upper` are its stacked bounds;
- `upper` is the running total up to and including that layer, so the top visible layer's `upper` is the total for positive data.

But `chartTooltip` shows only `y` (or `value`) per row (FEAT-013), so the total appears only with a `valueFormat`. The docs example uses one, `"12.3 (running total 45.6)"`, and the page shows the recipe. I didn't change the tooltip, which belongs to FEAT-013.

- **Names.** `lower` and `upper` are my names. They match `StackTransform.lower()`/`upper()` and gl-area's options. I rejected d3's `y0`/`y1`, because `y0` already means the baseline column in this library.
- **Position.** A hit's position is on the layer's upper bound. For a negative layer stacked diverging, that's the edge nearer 0.

**Action:** FEAT-013's owner decides whether the default tooltip should show a total row for stacked charts. FEAT-020 uses the same `lower`/`upper` keys so tooltip formatters work for both stacked charts.

### 5. Non-finite values leave a gap, unlike the area chart, and the gap is undrawn only by GPU convention

The spec defers to FEAT-003's open question. I followed FEAT-003's implemented behaviour (FEAT-003 item 2): a `NaN` or ±Infinity value gives that layer `NaN` bounds at that point, and the layers above stack as if it were 0.
- The chart doesn't reject such values. The area chart does (FEAT-017 item 2), so the two disagree on the same data.
- The hit test returns no hit for that layer at that point. That was checked (item 12).
- **Drawing.** FEAT-003 item 2 asks that gl-area "draw nothing for a point whose bounds are `NaN`". gl-area has no NaN handling of its own: triangles with a `NaN` vertex are dropped by the GPU's clipping, which the WebGL spec leaves undefined. So the gap, the intervals either side of the point, is unverified on real hardware.

**Action:** The user confirms FEAT-003 item 2's "gap" rule, which is still unconfirmed. During the browser check, load a layer with a `NaN` and confirm a clean gap. If a GPU draws spikes, gl-area needs explicit NaN handling in its vertex shader.

### 6. Layers of different lengths: nothing is drawn, and it's reported once per run

Every build checks, in O(layers) per frame, that all layers have the same length before stacking. While they differ:
- the chart draws nothing and returns no hits;
- it reports `INVALID_DATA` once, naming both series and their point counts;
- it reports again only after the layers have agreed in between.

This also happens if a frame runs between `append` calls to different layers, so the docs say to append to every layer in the same task. I rejected keeping the last good picture: it would show stale data with no sign that anything was wrong.

Development builds also check, over the changed range only, that the first layer's x is non-decreasing and that every other layer's x equals it. A layer that shares the first layer's x array skips the comparison. Messages name series and indices, never values.

**Action:** none, unless users find the per-layer append rule error-prone. A batched `appendAll`-style handle method would be a core change (FEAT-009).

### 7. Restacking re-uploads every layer's bounds in full

Hiding or showing a layer, changing `offset`, or replacing a layer's data recomputes the whole stack on the CPU and re-uploads every layer's bounds, hidden layers included. That's O(n × layers), plus RGBA32F textures per layer: about 8 MiB per 524,288 points per layer. At 10M points and three layers, a legend click recomputes in about 0.36 s (FEAT-003 item 11) and uploads about 480 MB. Appends and trims upload one 256-texel row per layer (item 12).

I rejected uploading hidden layers lazily. It saves one layer's upload, but needs separate sync state per layer to stay correct.

**Action:** If the browser check finds the legend toggle too slow at 10M points, move the transform to a worker (Architecture §12 ceiling) before optimising uploads.

### 8. With an `auto` y axis, the domain fits the stacked bounds, and it shrinks when a layer is hidden

The plugin contributes a y extent covering every stacked bound plus 0, which replaces the layers' raw extent (FEAT-006). It's kept up to date in O(k) from the stack output's changes:
- **On append**, it grows, and a trim doesn't shrink it, like the area chart's extent (FEAT-017 item 5).
- **On a restack**, it's recomputed. Hiding a layer then shrinks the domain to the new total, as Recharts does. In the area chart, by contrast, hidden series still count.
- **The x extent** is the stack's first and last x.

**Action:** none, unless the user wants the y domain to stay put when a layer is hidden.

### 9. FEAT-017 items 4 and 10: built on the unconfirmed fill-opacity default, and a third copy of two helpers

- **Item 4.** It asked the user to confirm `--chartgl-fill-opacity` and its 0.4 default before FEAT-018 built on them. That hasn't happened. `stackedAreaChart` uses the same theme property and accepts a `fillOpacity` option, as `areaChart` does. Stacked bands don't overlap, so 0.4 looks paler here than on overlapping areas.
- **Item 10.** It said to move `sameRestriction` and the colour fallback to a shared module "when a third chart type needs them". This is the third copy, and I didn't move them. Charts may import only `core/plugin-api`, `renderers/`, `transforms/` and `data/`:
  - the colour fallback needs `PluginContext`, which `data/` can't import;
  - neither helper is a renderer;
  - a shared `charts/` helper module would break the "charts can't import each other" lint rule.

  Placing them is an Architecture §7 decision, not mine.

**Action:** The user confirms the fill-opacity name and default. The Architect decides where shared chart-type helpers live, and then the three copies are merged.

### 10. FEAT-003 items 3 and 5 followed

- **Item 5.** The chart calls the transform's `update()` before syncing, and `acknowledgeSync()` on the output after every layer has uploaded. `update()` also runs from the extent provider and the hit test, so the extent and hits always match the current data. Each call is cheap when nothing changed.
- **Item 3.** I kept the transform's diverging rule, where a value of exactly 0 sits on top of the positive stack, so a zero-thickness band never cuts across the layers. I don't want d3's exact output.

**Action:** none.

### 11. Copy I wrote

The library renders no new text apart from its error messages. The docs page and its three examples contain copy I wrote:
- the tooltip format `"(running total …)"`;
- the radio group "Stack offset" with "Diverging (default)" and "Zero-based";
- the layer names "Web", "Mobile", "API", "Income", "Costs", "Adjustments", "CPU", "Disk I/O" and "Network";
- the charts' accessible names.

**Action:** none, unless the user wants different wording.

### 12. What was verified, and how

These ran and passed on the final code (Windows, Node 24):
- `pnpm lint`: eslint, plus the 37 lint-rule tests;
- `pnpm typecheck`: the package build and both projects;
- `pnpm test`: 54 files, 1,058 tests, unchanged in number, since no tests were added (AD-011);
- `pnpm build:docs`: TypeDoc with warnings as errors, the registry check with 37 examples, `next build`, and the export check with 217 pages.

A throwaway Vitest file drove `stackedAreaChart` through `ChartCore` in happy-dom, with the fake WebGL2 context plus draw methods patched in. Its 13 cases passed, and it was then removed from the repository, so none of this is committed:
- three positive layers stack contiguously, and `auto` y covers 0 and the total;
- hiding the middle layer from the legend restacks the top layer onto the bottom one, gives the hidden layer no hit and marks its legend item hidden;
- auto y refits after a hide; showing the layer again restores the stack; hiding every layer draws nothing, without error;
- colour, name and `fillOpacity` changes upload nothing;
- appends upload one 256-texel row per layer, at 5,000 points as well as 4, and the totals at the new points are correct;
- trims upload one row per layer. `areaChart` does the same on a trim, from gl-area's head padding rewrite. The area chart page's "No data is uploaded" for trims is therefore slightly off;
- a hide re-uploads the bounds in full;
- a length mismatch is reported once, draws nothing, and recovers;
- misaligned and decreasing x are reported in development;
- diverging and zero-based stacks are correct on mixed-sign data;
- an empty chart and zero-row layers draw nothing, without error;
- a context restore redraws, and dispose deletes every texture;
- removing a layer series restacks the rest;
- a `NaN` gives that layer no hit, and the layer above stacks as if it were 0.

Not verified:
- **Rendering in a browser.** Band colours and contiguity, the gap at a `NaN` (item 5), the tooltip formatter, the legend toggle, `follow` streaming, the offset switch, and pan and zoom.
- **A Spector.js capture.** The fake-GL upload counts stand in for it.
- **Context loss in a real browser, and unmount and remount memory.**
- **Restacking time at 10M points** (item 7).
- **The CSP item** (item 1).
- **The changeset.** None was added, because FEAT-036's Changesets setup doesn't exist yet.

**Action:** As item 1.

---

## FEAT-017 — Area chart

### 1. The spec's status stays `ready`: the throughput criterion and the browser checks haven't been done

The definition of done asks for the §13 10M-point criterion to be checked on reference hardware, and for the docs example to work under the team CSP. Neither has happened. Nothing in this feature ran in a real browser or on a real GPU. The CSP item can't pass for any page until FEAT-001 item 1 is fixed (FEAT-010 item 11).

**Action:** The maintainer runs release checks 8 to 11 on the performance page (Area chart scenario) on both reference machines. They also open `/charts/area-chart/` on the docs preview in Chrome, Firefox and Safari. Item 11 lists what to look at. Once those pass, set the status to `done`.

### 2. Non-finite `y` and `y0` are rejected in development builds, matching the line chart (§20 Q2)

The line chart rejects NaN and ±Infinity rather than drawing a gap (FEAT-010 item 1). The area chart follows the same rule for both of the columns it draws. In a development build, a series with a non-finite `y` or `y0`, or with a decreasing x, is reported as `INVALID_DATA` and isn't drawn. Other series keep drawing. The message names the series, the column and the first bad index, never a value. Production builds skip the check. There, NaN vertices are discarded by the GPU, so what shows is undefined but nothing throws.

This answers FEAT-010 item 1's action. The check moved from `charts/line-chart/line-chart-validation.ts` into `data/ordered-series.ts` (`findOrderedDataProblem`), shared by both charts and unit-tested there. The line chart's messages are unchanged. `orderedXExtent` moved with it.

I rejected treating NaN as the baseline. It would make the area chart disagree with the line chart drawn over the same data.

**Action:** none, unless the user answers §20 Q2 differently. In that case both charts change together in `data/ordered-series.ts`.

### 3. v1 draws the fill only, with no outline stroke (§20 Q1)

A Recharts-style outline is left out, as the spec's default says. The band docs example shows the workaround: a `lineChart` restricted to its own series, drawn over the area.

**Action:** The user answers §20 Q1. A stroke would combine gl-line inside `areaChart`, and needs a stroke-width option.

### 4. New theme property `--chartgl-fill-opacity`, field `fillOpacity`, default `0.4`, both invented

The spec asks for "a fill-opacity custom property" but doesn't name it or give a default.
- **Name.** I named it generically, not `--chartgl-area-opacity`. FEAT-018 (stacked area), FEAT-022 (accuracy band) and FEAT-029 (radar fill) each ask for a theme-default fill opacity and can share it.
- **Default.** I chose 0.4. Recharts uses 0.6, and nothing in time-chart sets a fill opacity. At 0.4, three overlapping Tableau-10 areas stay distinguishable and a single area stays readable.
- **Accepted values.** A number from 0 to 1 or a percentage from 0% to 100%. Anything else falls back to 0.4, with a development report naming the property.
- **Where it's documented.** The `ChartTheme` TSDoc table and the theming page's table.
- **Change detection.** `sameTheme` compares it, so `refreshTheme()` redraws when only the opacity changes.
- **Tests.** The `core/theme.test.ts` default expectation was updated and parsing cases were added.

`areaChart({ fillOpacity })` overrides the theme, and must be a number from 0 to 1 (otherwise `INVALID_DATA`).

**Action:** The user confirms the name and the 0.4 default before FEAT-018 and FEAT-022 build on them. FEAT-022 may want a lower band default: it can keep this property and pass its own option default.

### 5. With an `auto` y axis, the domain includes each area's baseline, which the spec didn't specify

Without this, a series with values from 5 to 10 auto-fits to [5, 10]. Its fill to 0 would then run off the bottom of the plot, and the first happy-path criterion ("filled down to y = 0") couldn't be seen. So the area chart contributes a y extent covering `y[0]` and the baseline: 0, or the `y0` column.

A chart type's y contribution *replaces* the raw y extent for the series it draws (FEAT-006). The plugin therefore tracks each series' y extent itself, incrementally from the store's pending changes in O(k):
- like the core's raw extent, it never shrinks on trims, and hidden series count;
- it ignores extra `y` columns the area doesn't draw, where the raw extent would have included them.

**Action:** The user confirms that areas should always include their baseline in `auto` y. Recharts does the same. A "don't include zero" option would be a new feature.

### 6. gl-line's texture-segment code was extracted into `renderers/point-segments/`, shared with gl-area

The brief asked for shared code rather than a copy. `PointSegments` now holds everything gl-line kept privately:
- segment allocation;
- head and tail delta sync;
- padding and overlap writes;
- the out-of-band upload after a restore;
- the `DATA_TOO_LARGE` failure;
- the visible-range binary search;
- the segment-split draw.

It's parameterised by texel layout: RG32F, or RGBA32F with a third value. `GlLineImpl` is now a thin wrapper, and `glLineView` delegates to the shared `cartesianPlotView`. The public gl-line API and its behaviour are unchanged, and the segment constants moved out of `gl-line-shaders.ts`. `point-segments` isn't exported from the package.

There are no automated tests for `renderers/` (AD-011), so the refactored line path was checked only in the throwaway runs of item 11. Those include a 600k-point, two-segment draw that produced the expected vertex ranges.

**Action:** When FEAT-010's pending browser check runs (FEAT-010 item 11), treat it as covering this refactor too.

### 7. The gl-area building block's public shape (FR 13)

Exported from the package root:
- **`createGlAreaRenderer(gpu, { onError? })`** returns `{ createArea({ label?, upper?, lower? }), dispose() }`.
- **`GlAreaColumn`** is `number | 'y0'`. A number is the index of a `y` column. `upper` defaults to `0`. Leaving `lower` out gives a constant 0 baseline, which uploads RG32F and no lower column.
- **`lower` is fixed per area.** `areaChart` recreates a series' area when a replacement adds or drops `y0`, which costs one full upload, the same as any replacement.
- **A `GlArea`** has `sync(store, changes?)`, `draw(view, { color, opacity })`, `dispose()`, `length` and `failed`. A missing column makes `sync` throw `INVALID_DATA` and marks the area failed.
- **`glAreaView(ctx)`** gives `GlAreaView`: domains and plot size, without a pixel ratio. A `GlLineView` is assignable to it.
- **FEAT-018** maps the stack transform's `y[2i]` and `y[2i + 1]` straight onto `lower` and `upper`. **FEAT-022** can do the same with its band columns.

**Action:** FEAT-018 and FEAT-022 build on this shape. Changing it after release is a breaking change.

### 8. Areas with a `y0` column use 8 MiB texture segments, and the geometry costs four vertices per point

- **Memory.** A zero-baseline area uses RG32F segments, 4 MiB each, the same as a line. With `y0`, the segments are RGBA32F, 8 MiB each: 10M points take about 160 MiB of GPU memory. I rejected RGB32F, which would take 120 MiB, because ANGLE on Windows emulates it as RGBA with a CPU conversion on every upload. FEAT-010 item 5's "every series holds at least one segment" applies, at 8 MiB per series with `y0`.
- **Geometry.** One triangle strip with four vertices per interval: P, B, then two vertices that are either the next upper point and this lower point, or the crossing point twice. Where `y` crosses the baseline, this fills exactly the two triangles either side of the crossing. A two-vertices-per-point strip would draw an overlapping bow-tie that blends twice. Four vertices per point matches the thick line's cost, but nothing has measured it at 10M points (item 1).

**Action:** If check 8 fails, try decimation or LOD for fully zoomed-out views before changing the geometry. Otherwise none.

### 9. Hit-testing details the spec didn't state

- **`values`** are always `{ x, y, y0 }`. `y0` is 0 for a series without a `y0` column, so consumers see one shape.
- **`position`** is on the upper edge, at `y`.
- **The default tooltip** shows `y` only. On the band example, that's the maximum. The docs page points to custom tooltip content for `y0`.
- **A one-point series** gives no hit, because nothing is drawn for it. The line chart behaves the same for its non-point line types.
- **Ties and current data** behave as in FEAT-010 item 8.

**Action:** none, unless the user wants the default tooltip to show both edges of a band. That's FEAT-013's to decide.

### 10. Small duplications the boundary rules force

`sameRestriction` (comparing `series` option arrays) and the palette fallback in `colorOf` are duplicated between `charts/line-chart` and `charts/area-chart`. Charts can't import each other (AD-004), and neither is data logic that belongs in `data/`. In `benchmark-scenarios.ts`, the area scenario's stream function repeats the line scenario's. The page's own rule says existing scenarios stay as they are.

**Action:** When a third chart type needs them, move `sameRestriction` and the colour fallback to a shared non-chart module.

### 11. What was verified, and how

These ran and passed on the final code (Windows, Node 24):
- `pnpm lint`: eslint and the 37 lint-rule tests;
- `pnpm typecheck`: package build and both projects;
- `pnpm test`: 54 files and 1,058 tests, including the new `data/ordered-series.test.ts`, the `finiteColumnExtent` cases and the theme cases;
- `pnpm build:docs`: TypeDoc with warnings as errors, the registry check with 34 examples, `next build`, and the export check with 214 pages.

Two throwaway test files ran and were then deleted, so none of this is committed:
- **A CPU emulation of the gl-area draw path.** It used a fake GL that stores texture contents and a JS port of the vertex shader. It summed the strip's triangle areas and compared them with the exact area between the two polylines. Covered:
  - 1.1M points across three segments, and views straddling both segment boundaries;
  - epoch-millisecond x;
  - 40 rounds of appending and trimming, including 30k-point batches, and a 600k-point prepend;
  - a context loss with a sync during the loss, then a restore;
  - both texel layouts;
  - an exact crossing case;
  - zero and one point;
  - no texture writes on a style change;
  - every texture released on dispose.

  Removing the segment overlap made it fail, so it can catch boundary errors.
- **`areaChart` through `ChartCore`, in happy-dom with the fake WebGL2.** The fake had draw-call methods patched in, only in the scratch test. Covered:
  - an empty mount, then a series added later, drawing;
  - `auto` y including 0, and including the `y0` minimum;
  - hit values with `y0`;
  - a legend toggle removing the series from hits;
  - no uploads on colour, visibility or `fillOpacity` changes;
  - one 256-texel row uploaded per small append;
  - the `INVALID_DATA` messages for descending x and NaN `y0`;
  - a short `y0` column rejected naming the series;
  - every texture, program and vertex array deleted on dispose;
  - redrawing after a restore.

Not verified:
- **Rendering in a browser.** Colour and opacity, the edges reaching the plot boundary under `chartZoom`/`chartPan`, `follow` streaming, the legend and tooltip examples.
- **§13 frame times.** Check 8.
- **A Spector.js capture** showing no upload on a colour or visibility change. The fake-GL check stands in for it.
- **Context loss in a real browser.**
- **Unmount and remount memory.**
- **The CSP item.** See item 1.
- **The changeset.** None was added, because FEAT-036's Changesets setup doesn't exist yet.

**Action:** As item 1.

---

## FEAT-016 — Performance page

### 1. The 10M-point line-chart criterion hasn't been measured, so the definition of done isn't met

The page, the sweep and the release-check procedure exist. Nobody has run them on Intel Iris Xe-class or Apple M1-class hardware, and nothing here ran in a browser at all. The spec's open question about who has the reference machines is still open. `docs/performance/release-checks.md` has an empty results table.

**Action:** The maintainer runs the release check on both reference machines and records the results. If the 10M sweep fails, that's a finding against FEAT-010 (line renderer) or FEAT-004 (frame pipeline), not against this page.

### 2. Nothing was run in a browser

Verified by commands that passed: `pnpm typecheck` (package build, both projects), `pnpm lint` (ESLint and the 37 lint-rule tests), and `pnpm --filter chart-gl-doc build` (TypeDoc, the registry check with 32 examples, `next build`, and the export check with its link check, 202 pages). The exported `/benchmark/` page holds all three source files. The navigation and the Performance guide link to it.

Not verified:
- that the chart loads 1M and 10M points, and how long generating and uploading take;
- the readout: live values, idle state, budget colours, the sweep summary;
- streaming: the view following, and the render counter staying flat;
- the tooltip toggle, and the context-loss buttons;
- `WEBGL2_UNAVAILABLE` with WebGL disabled, and `DATA_TOO_LARGE` on a small device;
- memory across ten preset switches;
- keyboard operation, although every control is a native button, select or checkbox.

**Action:** Run the spec's §18 test scenarios on a preview deployment.

### 3. The CSP criterion can't pass yet

The page adds no inline script and makes no network request, and it writes the readout only through `textContent`. But every exported page still has Next.js inline scripts that `script-src 'self'` blocks (FEAT-001 item 1; the build now reports 4,739 across 202 pages).

**Action:** None beyond FEAT-001 item 1.

### 4. The page is at `/benchmark/`, labelled "Benchmark" in the navigation

The Guides section already has a page called "Performance". Two navigation entries with the same name would be confusing, so the new page is the top-level **Benchmark** entry, after Guides, and its title is "Performance benchmark".

**Action:** The user confirms the name and position.

### 5. `LiveExample` can now show more than one file, and the build doesn't check that the list is complete

The benchmark is three files: `benchmark.tsx` (the page component), `benchmark-scenarios.ts` (the scenario registry) and `benchmark-frame-stats.ts` (the statistics). The scenario registry has to be its own file, so later features can add scenarios without touching the page. `LiveExample` takes a new optional `files` prop and shows those files after the example's own source. It accepts only plain file names in `src/examples/`. Nothing checks that a page lists every local file its example imports. If one is left out, the page shows less code than runs.

**Action:** None now. Extend `scripts/verify-examples.js` if more multi-file examples appear.

### 6. The release procedure is on the page, and results go in a new repository file

FR 11 leaves the choice open. The procedure, checks and pass conditions are under **Release check** on the page. `docs/performance/release-checks.md` holds the results table and points to the page. The README gets a short "Release performance check" section that links both. Where results are recorded was the maintainer's open question; this is a proposal.

**Action:** The maintainer confirms the location. FEAT-036's release checklist should link to the page's Release check section.

### 7. Decisions that set what "within budget" means

- A frame is **late** if its main-thread work (`FrameEvent.duration`) exceeds 16.7 ms, or if it arrives more than 18.3 ms after the previous frame: the budget plus 10% for rAF timestamp jitter. A dropped frame at 60 Hz is a 33 ms interval. Without the allowance, normal jitter would fail every run.
- **Pass** means zero late frames in a sweep. One retry is allowed after closing other work, and the check fails if the retry also has late frames. This is strict: a single GC pause fails a run.
- A gap of more than 250 ms between frames ends a run, because the chart draws only on demand. During manual measurement, a pause in moving the pointer starts a new run. A slow pointer can also leave gaps between frames that aren't the chart's fault. The sweep, which requests a view every animation frame, is the reference measurement.

**Action:** The maintainer confirms the pass rule after the first real runs. If GC pauses make zero late frames unrealistic at 10M, a percentile rule (for example 99% of frames) would replace it, and the Architecture §4 wording would need the same change.

### 8. The sweep (FR 8's assumption) is built, and is driven by time

It runs for 12 seconds. It zooms to 60% of the data and pans across it, zooms in a thousandfold, pans at that zoom, then zooms back out, through `handle.viewport.request`, and resets the view at the end. The view is a fixed function of elapsed time, so every run follows the same path. The exact domains drawn depend on when frames land, so two runs aren't identical frame by frame. I rejected a fixed number of steps, one per frame, because then the duration would vary with the machine, and FR 8 asks for a fixed duration. The first version panned the full view past the data's ends, but the viewport's data-tracking bounds clamp requests to the data, so that phase would have measured a still view. The path stays inside the data.

**Action:** None. The user can drop the sweep if manual measurement is enough (spec §20).

### 9. Streaming keeps the series at its preset size, and its first batch copies the series once

Each frame appends *k* points and trims *k* from the head, as the streaming guide does. Without trimming, 30 seconds at 10,000 points per frame would add 18M points to a 1M series. *k* is 10, 100, 1,000 or 10,000. The first append to adopted arrays makes the store copy the series into owned buffers of twice its size (FEAT-002's growth rule). So the first streaming frame is a spike, and a 10M series briefly needs about 240 MB more memory. After that the sliding window stops reallocating.

**Action:** None. If the line renderer re-uploads more than the new points after a trim, the readout will show frame times growing with the series size, not with *k*. That would be a finding against FEAT-010.

### 10. Open questions answered

- **Generation off the main thread:** no. The random walk is generated in chunks of 1M points, yielding to the browser between them, so the progress bar paints and the page stays responsive. 10M points is about ten such chunks. A Web Worker would need a separate bundle entry and `worker-src`, which the CSP allows, but the example's source would then span a worker file too.
- **Does the `frame` event's timing (FEAT-004) cover this page?** Yes. `timestamp` gives the interval between frames and the frame rate, and `duration` gives main-thread work. GPU execution time isn't observable without timer queries, as the spec expected. No finding against FEAT-004. The one thing the page infers is idleness, from the 250 ms gap, because the chart has no event for "nothing to draw".

**Action:** None.

### 11. The context-loss buttons add a test plugin to every scenario's chart

`contextControl()` is defined in `benchmark.tsx`, as in the context-loss concept example. The page adds it after the scenario's plugins, so scenarios don't declare it. It only calls `getExtension('WEBGL_lose_context')` at install and does no per-frame work.

**Action:** None.

### 12. The render counter counts some renders after mount

The chart's host component renders while data loads, when the chart is ready, and when the scenario, size or tooltip changes. Streaming and sweep state live in a child component, so starting, running and stopping them never renders the host. I read the AC's "does not increase after mount" as "after the chart has drawn, while streaming", and the page says so.

**Action:** None.

### 13. FEAT-015 item 15 is resolved

The Performance guide's Callout now links to `/benchmark/`.

**Action:** None.

---

## FEAT-015 — Docs: getting started, concepts and guides

### 1. The search acceptance criterion and FR 19's "found by the site search" are not met: search is still off

The pages are written to be found once search exists. "Follow mode" is in bold under *Modes: auto, fixed and follow* on the Viewport page. "refreshTheme" is in the heading *Light and dark: when to call refreshTheme()* on the Theming page. "Context loss" is a heading on *Errors, WebGL and context loss*. But `nextra({ search: false })` is unchanged, for the reason in FEAT-001 item 7: Pagefind needs `'wasm-unsafe-eval'`, which the team CSP doesn't allow. I didn't change the CSP, as instructed.

**Action:** The user decides with FEAT-001 items 1 and 7 whether the docs get search. Until then the search criterion stays unmet, and the spec stays `ready`.

### 2. The CSP criterion can't pass, and no page was visited in a browser

The export still has inline Next.js scripts on every page: the build reports about 4,550 across 201 pages (4,548 in the last run), and `script-src 'self'` blocks them (FEAT-001 item 1). The pages from this feature add no inline script of their own. The examples make no network requests, and none of them uses `innerHTML`, `dangerouslySetInnerHTML` or D3's `.html()`. But "no CSP violations and no errors in the console" can't be true while FEAT-001 item 1 stands. Also, nothing was run in a browser here, so I couldn't check whether a page adds violations of its own.

**Action:** Visit every Getting started, Concepts and Guides page on a preview deployment once FEAT-001 item 1 is resolved, and check the console.

### 3. The Errors and Coordinates examples use small polar chart types written in the example, not a pie chart

The pie chart is FEAT-028, which isn't implemented. The Errors page AC asks for "a Cartesian plugin on a pie chart". Instead, `concept-errors-report.tsx` defines `radialBars()`, a polar chart type of about 40 lines. It draws SVG only, so it holds no WebGL context. Its buttons add `chartZoom` (`UNSUPPORTED_COORDINATES`) or `lineChart` (`COORDINATE_CONFLICT`), and `onError` shows the code on the page. The Coordinates page does the same with `polarDots()`. Both use only the public API, and the pages say these are stand-ins. I rejected waiting for FEAT-028, because that would have left two concept pages without the example the spec asks for.

The example shows the *production* behaviour. The deployed site is a production build, where misconfiguration is reported through `onError`. Under `next dev`, the same buttons throw, as FEAT-009 item 6 designed, and Next shows its error overlay instead of the list. The Errors page explains both.

**Action:** When FEAT-028 lands, replace `radialBars()` with `pieChart()` and `polarDots()` with a built-in polar chart, and reword both pages.

### 4. A rejected plugin is reported again on every reconcile, so `onError` → `setState` with an inline plugin array can loop (FEAT-005, FEAT-009)

I found this from the code. I didn't reproduce it in a browser. `PluginHost.#select` runs `resolveCoordinates` and `#misconfigured` over the whole array on every `reconcilePlugins`. `ChartController` reconciles whenever the plugin array's elements differ by identity, and an inline array of factory calls always does. So in a production build, a plugin rejected once is reported again on every parent render. If the `onError` handler sets React state, as the Errors page suggests for showing errors, then each report causes a render, which makes a new array, which causes another report. React stops that with "Maximum update depth exceeded". This contradicts the React page's message that inline plugin arrays are safe, but only once a plugin has been rejected. The Errors example memoises its array and says why. The page tells readers to remove the rejected plugin rather than leave it in place.

**Action:** The FEAT-005 owner decides whether the plugin host should report a rejection once per definition content (name, type, options) instead of once per reconcile. Until then, the Errors page's Callout stands.

### 5. FEAT-002 item 9 answered: the custom chart type guide needed a lower-bound search, and wrote its own

`bandChart`'s `hitTest` must find the point nearest the pointer in O(log n). `lowerBound` is internal, so `guide-custom-chart-type.tsx` writes a 10-line `nearestIndex` binary search inline, and the guide says why. Every third-party chart type will copy it. FEAT-002 item 9 also notes that trimming by `x`, as in "keep the last 10 minutes" in the streaming guide, needs the same search.

**Action:** The Product Planner decides whether `lowerBound`, or a `nearestIndex`, joins the public API. If it does, the guide drops its inline copy.

### 6. FEAT-003 item 1 answered: the custom chart type didn't need `observeColumnsChanges`

The band chart syncs from the frame's `syncs`, passing `changes` to `GlLine.sync`. That gave incremental uploads with no store observer. It has no transform of its own, which is the case item 1 left open.

**Action:** None. Revisit if a guide for a chart type with its own transform is written.

### 7. Reading a frame's sync changes for a columns series needs a cast (FEAT-004)

`SeriesSync` is a union discriminated by `store.kind`, a nested property, which TypeScript doesn't narrow on. So the guide writes `sync.changes as ColumnsPendingChanges` after checking `sync.store === series.store`. A top-level `kind` on each `SeriesSync` member would let chart types narrow without a cast.

**Action:** The FEAT-004 owner decides whether to add one before 1.0. It's an additive change.

### 8. No built-in plugin has a runtime API, so `plugin(name)` is shown only with custom plugins

The Plugins page, the custom plugin guide (`countAbove`) and the context-loss example (`lose`/`restore` through `WEBGL_lose_context`) each define their own plugin with an `api`. The custom plugin guide says the built-ins don't use it yet. Simulating context loss also needs a plugin, because the handle doesn't expose the WebGL context, and I chose not to add a test hook to it.

**Action:** None. When a built-in gains an API, add it to the Plugins page.

### 9. The handle can't read series back, so host controls keep their own copies (FEAT-009, FEAT-014)

The handle changes series but can't read them: it has no length, visibility or style accessor, and no host event for style changes. `datachange` covers data only. So:
- the streaming guide counts its own length for the sliding window;
- the series picker in the host-controls guide keeps visibility in React state. That's correct only while the picker is the only thing that changes visibility. With `chartLegend` in the same chart, its toggles change visibility and the picker can't know. The guide says so and advises using one or the other.

I rejected reading `ctx.getSeries` through a custom plugin's API for the picker. It would work, but it would teach a workaround as the pattern.

**Action:** The Product Planner decides whether the handle gets read access to series state (for example `series(id).state`) or a style-change event. Then the host-controls guide's picker can sync with the legend.

### 10. d3-axis, d3-selection and d3-shape are now in the docs site's `dependencies`, with their `@types` in `devDependencies`

The D3 guide needs all three. The custom plugin, coordinates and errors examples also use d3-selection. `chart-gl` already depends on d3-axis and d3-selection, but pnpm doesn't let the docs import a dependency's dependencies. The brief said a docs *devDependency* was acceptable. I put the runtime modules in `dependencies` because that's where the docs list every package their pages run: `next`, `react`, `nextra`, `chart-gl`. The site is private and statically exported, so where they're listed changes nothing that ships. `pnpm-lock.yaml` changed accordingly. I installed with `--offline`, from versions already in the store.

**Action:** The user confirms where they're listed, or moves them to `devDependencies`. Either works.

### 11. The example controls are plain Tailwind, not dandy-ui

As FEAT-001 item 8 says, dandy-ui isn't installed, and the brief said not to add it. Buttons, checkboxes, sliders and outputs are native elements with Tailwind classes and a visible `focus-visible` outline. Each example declares a `BUTTON_CLASS` constant, as the earlier examples do, so the shown source stays self-contained.

**Action:** None, unless the docs adopt dandy-ui.

### 12. The server-component check stays at `/checks/server-component/`, against FEAT-009 item 9's action

Item 9 asked FEAT-015 to move the check into Getting started and delete `content/checks/`. I didn't. A server component can render `ChartGL` only without plugins, because plugin definitions hold functions, which can't cross from server to client. So the check renders an empty box. On Getting started, that would be the first thing a new reader sees, and it would teach nothing. Getting started instead tells Next.js readers to configure the chart in a `'use client'` component, and its example is a client component like every other.

**Action:** The user confirms the check stays a hidden page. If it should move, it needs its own short section explaining the empty box.

### 13. FEAT-011 item 10 answered: examples don't follow the site's theme switch, except the Theming example

Only `concept-theming.tsx` calls `refreshTheme()`. Every other example reads the theme once, when it mounts. After a reader switches the site between light and dark, their tick labels keep the old text colour until the page reloads. The Theming page says so in a Callout. The alternative was a `MutationObserver` on Nextra's `.dark` class in every example. That would add boilerplate to every shown source that a reader copying the example doesn't need.

**Action:** The user confirms. If examples should follow the site theme, add a small shared hook to every example, accepting that the shown source grows.

### 14. §20 open question answered: no separate Events page

The typed event map is covered on *React and the imperative API*: `on`/`off`, `onReady`, the three event props, and per-frame events written to the DOM. `error`, `contextlost` and `contextrestored` are also covered on the Errors page, and `datachange` on *Series and data*. A separate page would repeat them.

**Action:** None, unless the event map grows (for example `select` from FEAT-024).

### 15. The Performance guide doesn't link to the performance page, which doesn't exist yet (FEAT-016)

FR 14 asks for the link. FEAT-016 isn't implemented, so a Callout says a benchmark page is planned. The ceilings table states the Architecture §12 limits as design limits, not measured results. The guide's own example measures main-thread frame time and build time in the reader's browser, and nothing here was benchmarked.

**Action:** FEAT-016 replaces the Callout with a link.

### 16. Three tables repeat what the TSDoc says, despite FR 18

The Theming page lists the `--chartgl-*` properties and the core `::part()` names, copied from the `ChartTheme` and `ChartPart` TSDoc. The Errors page lists the error codes from `ChartGLErrorCode`, with an extra column for whether each is thrown or reported. Each table links to its API entry. I kept them because a reader choosing a property or handling a code needs them at a glance, and the tooltip and legend pages set the precedent. The cost is drift when the TSDoc changes.

**Action:** Whoever changes `ChartTheme`, `ChartPart` or `ChartGLErrorCode` updates these pages too.

### 17. The docs build now fails on broken internal links and missing heading anchors

`scripts/verify-export.js` checks every `href="/…"` in the 201 exported pages. It resolves each to an exported page (`<path>/index.html`) or file. A link with a `#fragment` must match an `id` on the target page. It ignores Nextra's sidebar folder buttons, which carry `data-href="/api/classes"` and the like without being links. I tested it by hand: an injected bad path and an injected bad anchor both failed the check, and the unmodified export passed.

**Action:** None.

### 18. The FEAT-001 `hello-counter` placeholder example is deleted

Its only use was the Getting started stub, which this feature replaces. The registry now holds 31 examples. Getting started's example is `getting-started-first-chart`.

**Action:** None.

### 19. Install snippets use `chart-gl`

As the spec's open question and FEAT-001 item 10 allow. Getting started shows npm, pnpm and yarn commands with that name, and every example imports it.

**Action:** Update Getting started if the package is published under another name.

### 20. What was verified, and what wasn't

Verified by commands that passed: `pnpm --filter chart-gl build`, `pnpm --filter chart-gl-doc build` (TypeDoc, the example registry check, `next build`, the export check with the new link check), `pnpm --filter chart-gl-doc typecheck`, and `pnpm lint` (ESLint and the 37 lint-rule tests). The build compiles every example against the package's public exports.

Not verified, because nothing ran in a browser:
- that any example renders, or behaves as its page describes;
- the streaming AC: smooth for 10 seconds, with the render counter at 1. Under `next dev`'s StrictMode the counter starts at 2, because effects run twice;
- the CSP console (item 2);
- touch gestures, which the pages describe: pinch to zoom, one-finger drag to pan;
- the WebGL2 fallback, with WebGL disabled;
- keyboard operation of the controls, although all are native buttons, checkboxes and sliders;
- fullscreen, including on Safari for iPhone, where the button should be disabled;
- following Getting started in a fresh Vite or Next.js app (§18).

The spec's Definition of Done is left unticked.

**Action:** Run §18's test scenarios on a preview deployment before setting the spec to `done`.

---

## FEAT-014 — Legend

### 1. §20 settled: always-visible by default, a filled-square swatch, toggle buttons, and a faded, struck-through off state

On 2026-12-16 the user decided Q1 and Q4:
- **Q1, layout.** Both layouts are offered. `collapsible` defaults to `false`, so the legend is always visible. With `collapsible: true`, a real `<button part="legend-toggle">` with `aria-expanded` opens and closes the list.
- **Q4, swatch.** The swatch is always a filled 10 px square in the item's colour. It doesn't reflect the line width or the dash, and the FEAT-005 `LegendItem` contract is unchanged.

I decided Q2 and Q3, which §20 left to the implementer:
- **Q3, control semantics.** Each item is a native `<button type="button" aria-pressed>`, where *pressed* means shown. I chose it over legacy's checkboxes because FR 4 and §6 require Enter as well as Space. A native checkbox toggles only on Space, so it would need a hand-written Enter handler. A button also makes the whole row clickable and takes its accessible name from the label text. The swatch is `aria-hidden`.
- **Q2, hidden items.** The swatch keeps its colour at opacity 0.3, so it's still a filled square, and the label is struck through. The label keeps full text contrast, because a dimmed label would fall below WCAG 1.4.3 on the default theme. The strike-through means the state isn't shown by colour alone (WCAG 1.4.1).

**Action:** The user confirms Q2 and Q3. A different off state changes only `#write` in `plugins/chart-legend/legend-panel.ts`. Switching to checkboxes would mean adding Enter handling.

### 2. Option names and defaults the spec left open

§10 lists the options without naming them. I named them:
- **`position`**: `'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'`, defaulting to `'top-right'`. The type is exported as `LegendPosition`.
- **`collapsible`**: a boolean, `false` by default.
- **`defaultCollapsed`**: a boolean, `true` by default, because legacy's dropdown started closed. Like React's `default*` props, it applies only when the legend becomes collapsible, at install or when `collapsible` changes to `true`. Changing it on its own calls `update` but doesn't move the list.
- **`name`**, as on every plugin.

The inset from the chart's edges is fixed at legacy's 20 px, measured from the chart's edges, not the plot area's. No offset option was added. Invalid options throw `INVALID_DATA` from `install` and `update`, as in the other plugins.

**Action:** The user or the Product Planner confirms the names and `defaultCollapsed: true` before 1.0.

### 3. "Legend" is copy I wrote, in English, with no option to change it

The panel is `role="group"` with `aria-label="Legend"`, so screen readers announce the group when focus enters it. The collapsible button's text is also "Legend", followed by an `aria-hidden` ▼ or ▲. Legacy's button read "Legend ▼". No spec defines this wording, and no option localises it, because §10 lists no such option. It's the `LEGEND_TEXT` constant in `legend-panel.ts`.

**Action:** The user confirms the wording. If the library needs localised UI strings, the Product Planner adds a label option.

### 4. The focus ring comes from a constant `<style>` element, the first stylesheet a plugin injects

Inline CSSOM styles can't express `:focus-visible`, which FR 6's visible focus needs without also drawing a ring on mouse clicks. The plugin therefore appends a `<style>` element to its HTML container. Its rules are:
- `:focus-visible`: a 2 px outline, inset by 2 px so the scrolling list doesn't clip it;
- `:hover`: a translucent grey item background.

The stylesheet text is a constant. The theme's `focusRingColor` reaches it through a private custom property, `--legend-focus-ring-color`, which is set on the panel through CSSOM. No theme value or data string is ever written into CSS text (Architecture §11). The `<style>` element needs `style-src 'unsafe-inline'`, which Architecture §11 already relies on for the core's shadow-root styles. It's removed on dispose.

I rejected toggling the outline from `focus` and `blur` listeners. That approach needs no stylesheet, but it reimplements the browser's focus-visible heuristics.

**Action:** none, unless the Architecture §21 strict-CSP question is answered with `adoptedStyleSheets`. In that case this stylesheet moves with the core's.

### 5. Updates are batched to the next frame, and each batch re-reads the whole aggregate

A `legenditems` signal marks the legend stale and calls `requestUpdate()`. The next `frame` reads `ctx.legendItems()` once and writes only the items whose label, colour or state changed. Forty series added in one render therefore cost one sync. Frames with nothing stale return at once, so hovering and streaming cost nothing (§13).

Each sync allocates the full aggregate, which is O(items). The core has no per-item change notification, and I didn't add one.

Items are keyed by plugin name and id, so equal ids from two chart types are both shown (§14). A chart type that repeats one of its own ids breaks the FEAT-005 contract. Its items are still shown, each under a suffixed key, and nothing is reported.

**Action:** none, unless a chart type lists thousands of categories. A per-item diff in the core would then be worth adding.

### 6. Focus edge cases the spec doesn't cover

- **The focused item was the last one.** Per FR 7, focus moves to the panel, which has `tabindex="-1"`, even when earlier items remain. That follows FR 7 literally. Moving to the previous item may be friendlier.
- **No items remain.** The panel is hidden, because the §6 empty state takes no focus. Focus therefore falls to the document body. This also happens when a collapsible legend's toggle button has focus.
- **Reordered items.** Browsers drop focus from an element that's moved. If series are reordered while an item has focus, the legend focuses it again.
- **Collapsing and layout changes.** Collapsing the list while one of its items has focus moves focus to the toggle button. If `collapsible` turns off while the toggle button has focus, focus moves to the first item.
- **Dispose.** If focus is inside the legend, it's blurred and lands on the document body. The chart host isn't focusable, so there is nowhere closer to send it.

**Action:** The user confirms the last-item rule. A UX review of the two cases where focus falls to the body is worth doing alongside the manual check in item 8.

### 7. Sizing: no 200 px cap, labels cut at 15 em, and a `title` on every item

- **Height.** Legacy capped the list at 200 px. FR 9 only asks that the legend not grow past the chart, so the panel's maximum size is the chart's size less 20 px on each side, and the list scrolls beyond that. On a tall chart with many series, the legend can cover much of the plot's right side. `overscroll-behavior: contain` keeps a scroll at the list's end from scrolling the page.
- **Long labels.** They're truncated with an ellipsis at `max-width: 15em`, about legacy's 180 px minimum width at 12 px. That value is my choice. The full text remains the accessible name.
- **Tooltips.** Each item also has `title` set to its label, so mouse users can read a truncated name. Some screen readers announce a `title` as a description when it differs from the name. Here it equals the name, which NVDA and VoiceOver normally don't repeat. This is unverified (item 8).

Items are at least 24 px tall, for WCAG 2.5.8 touch targets. The swatch has `forced-color-adjust: none`, so it stays coloured in Windows high-contrast mode.

**Action:** The user decides whether to restore a height cap. If so, add `max-height` to `LIST_STYLES` in `legend-panel.ts`.

### 8. What is verified, and what isn't

**Run and passed:** `pnpm typecheck`, `pnpm lint` (boundaries and raw-HTML sinks), `pnpm test` (1042 existing tests), and `pnpm build:docs` (188 pages, examples registry check included).

Per AD-011, there are no committed tests for `plugins/`. I ran a scratch Vitest file once in happy-dom against `ChartCore`, with a test chart type, then deleted it. It covered:
- listing in order;
- the malicious name rendered literally, with no `<img>`;
- click toggling, with `aria-pressed` and focus kept;
- a handle rename, recolour and hide;
- removing the focused item, which moved focus to the next item, then to the panel;
- collapsible mode through `update`, with `aria-expanded` and the corner;
- removing the plugin, which removed the elements, kept visibility and released focus;
- 40 series.

**Not verified:**
- Keyboard use in a real browser: Tab order, Enter and Space activation through the native button, and the visible `:focus-visible` ring.
- Any screen reader. §19 asks for NVDA or VoiceOver, to check that the name and pressed state are announced before and after toggling, and that the toggle button's expanded state is announced.
- The 10M-point criterion: no re-upload on toggle, checked with `debugWebGL` or a GPU inspector, and no host re-render. The line chart's toggle is a `setStyle({ visible })`, which FEAT-010 documents as uploading nothing. The legend itself never touches React.
- 40-series scrolling against real layout.
- The examples under the team CSP on the docs preview. The build passed, and the export check reported its existing note about inline `<script>` blocks.
- Polar charts. The legend declares support for them, but no polar chart type exists yet.
- The pie criterion, which waits for FEAT-028.

This also unblocks FEAT-009's item 7 action, which waited for "a line chart with a legend".

**Action:** The maintainer runs the §18 checks in Chrome, Firefox and Safari: keyboard, NVDA or VoiceOver, 10M points with `debugWebGL`, 40 series, a malicious name, `::part`, and plugin removal. They then tick §19's manual items. FEAT-028 adds the pie example to `content/plugins/chart-legend.mdx`.

### 9. Answers to earlier flags

- **FEAT-008 item 8 (font size).** The legend sets `font-size` from `theme.fontSize` through CSSOM, as the tooltip does, so its text matches the theme's value even when `--chartgl-font-size` is invalid.
- **FEAT-008's part convention.** The legend exposes `legend` and `legend-item`, as anticipated. It adds `legend-toggle`, `legend-list`, `legend-swatch` and `legend-label` under the same convention.
- **FEAT-005 and FEAT-008.** Every API the spec assumed already existed: `legendItems()` with toggle, the `legenditems` signal, `theme.legend`, `theme.focusRingColor` and the HTML overlay. No core file changed.

**Action:** none.

---

## FEAT-013 — Tooltip

### 1. The hit contract gains optional `label` and `color`, which the core passes through

FR 6 and FR 7 ask for "a swatch in the hit series' (or item's) colour; its name or item label", and FEAT-028 FR 7 says a pie hit "carries the label". `HitTestResult` had no way to carry either: it says "Labels are not values: look them up by index", and a slice's palette colour isn't the series' colour. AD-004 says a missing capability is added to the API, not reached around, so I added two optional fields to `HitTestResult` in `core/plugin-contracts.ts`:
- **`label?: string`**, the item's own label, such as a pie slice or a bar category. The tooltip shows it in place of the series' name.
- **`color?: string`**, the item's own colour. The tooltip draws its swatch in it.

`PluginHost.hitTest` copies them into the aggregate only when they're strings, so hits without them have no such keys and every existing hit is unchanged. Points of a series still have their labels looked up by index (Architecture §10). One new core test in `core/hover-pipeline.test.ts` covers this (AD-011).

I rejected two alternatives:
- Reading slice labels from a records store inside the tooltip would make the tooltip know a store layout, and still couldn't give the slice's colour.
- Matching hits to `legendItems()` would rely on legend item ids, which are opaque.

**Action:** The Architect records both fields in Architecture §9's `hitTest` contract. FEAT-028 sets `label` and `color` on slice hits, and puts the percentage in `values` (for example `values.percent`), which a `valueFormat` reads from its context's `hit`. FEAT-019 and FEAT-027 decide whether their hits set `label`.

### 2. §20's open questions, implemented with the spec's defaults

- **Nearest point or interpolated value (Q1).** Rows show the nearest point of each series, as `hitTest` returned it. Nothing is interpolated, so `getPointLabel` always has an index.
- **Header x (Q2).** It's the pointer's x, converted through the committed x domain, not each hit's x. With series sampled at different x, a row's value can belong to a point slightly to one side of the header's x. The docs page says so.
- **x label default (Q3).** It defaults to legacy `"X"`. `xLabel: ''` shows the x value alone. To change the default, edit the single constant `DEFAULT_X_LABEL` in `plugins/chart-tooltip/chart-tooltip-options.ts` and its `@defaultValue` TSDoc.
- **Maximum rows (Q4).** Every row is shown. A panel taller or wider than the chart is clamped to the chart's top-left corner, and the host's `contain: paint` clips the rest. Nothing scrolls, because the panel takes no pointer events.
- **Default content per chart type (Q5).** None. A chart type's content function is passed explicitly as `chartTooltip({ content })`.

**Action:** The user settles Q1 to Q5. Q3 changes one constant. Q4 would add a row cap to `showDefault` in `plugins/chart-tooltip/tooltip-panel.ts`.

### 3. `kind: 'interaction'`, following FR 1, and the `PluginKind` TSDoc changed to match

FR 1 calls `chartTooltip` an interaction plugin. `PluginKind`'s TSDoc in `core/plugin-api.ts` listed the tooltip among decorations. Kind doesn't change behaviour for non-chart-type plugins, so I followed the spec and moved "the tooltip" from the decoration example to the interaction example in that TSDoc. That's a documentation-only edit to the public types.

**Action:** none, unless the Architect prefers `decoration`. That's a one-word change in `chart-tooltip.ts` plus a revert of the TSDoc line.

### 4. Option names, signatures and default formats the spec left open

- **Options:** `name`, `xLabel`, `xFormat`, `valueFormat`, `getPointLabel` (Architecture §10's name), `content` and `offset` (a number ≥ 0, default 12). Everything is top level, so inline functions follow FEAT-009's "latest wins" rule. Invalid options throw `INVALID_DATA` from `install` and `update`, as the other plugins do.
- **`xFormat(value, { scaleType, defaultLabel })`** follows `chartTicks`' formatter shape.
- **`valueFormat(value, { hit, key, defaultLabel })`**: `key` is `'y'`, or `'value'` for hits without a `y`, such as a pie slice or a heatmap cell. A hit with neither shows an empty value cell.
- **`getPointLabel(seriesId, index, hit)`** may return `undefined` or `''` for no label on that row. The spec's signature returned only a string.
- **`content(hits, pointer)`** gets the pointer in plot-area pixels, as the `hover` event does. It's never called with empty hits.
- **Default formats:**
  - Numbers use `toLocaleString()`, which is at most three decimals in the browser's locale.
  - Time x uses `new Date(x).toLocaleString()`, in local time.
  - Index x rounds to the nearest category and shows its label, or the position when there's none.

  These differ from `chartTicks`' d3 formats: the ticks read `250` while the tooltip reads `249.5`, and time ticks show d3's multi-scale format while the tooltip shows a full date and time.
- **`update(options)`** re-renders the latest `hover` event at once, so a changed `xLabel` or `offset` shows without moving the pointer.

**Action:** The user or the Product Planner confirms the names, and whether the tooltip's default formats should match `chartTicks`', before 1.0.

### 5. A throwing callback is reported once per run of failures, not on every frame

The §6 criterion says a throwing formatter or content function is reported through `error`, naming the plugin. When one throws, the panel is hidden for that frame and the next hover tries again, as §14 asks. The plugin reports `ChartGLError('PLUGIN_FAILED')` with the message `plugin "chartTooltip": the "valueFormat" function threw; the tooltip is hidden.`, naming whichever option threw, with the original error as its `cause`.

A function that throws on every hover is reported once, and again only after a frame that succeeds. That follows FEAT-005 item 5 and FEAT-011 item 6: hover runs at up to 60 Hz, and reporting every frame would flood the host's error monitoring.

A `content` function returning neither a node nor a string is reported as `INVALID_DATA` in development builds, under the same once-per-run rule. Production builds hide the panel silently. The `cause` is the consumer's own error, which the library doesn't control (Architecture §15).

**Action:** none.

### 6. How "never intercepts pointer events" is guaranteed, and what host CSS can't change

The panel sits inside a positioning wrapper that has no `part` and carries the `inert` attribute, plus `pointer-events: none`. `inert` makes hit-testing skip the whole subtree, custom content included. So even a host `::part(tooltip) { pointer-events: auto }` rule, or a content node with `pointer-events: auto`, can't make the panel catch the pointer.

The wrapper also owns `display` and `transform`, so host `::part` rules can't break hiding or placement. One side effect: `inert` also keeps the panel out of the accessibility tree, which matches §7's "not announced in v1".

**Action:** When keyboard or screen-reader access to the tooltip is specified, revisit `inert`.

### 7. Known limitations

- **A series colour the browser rejects leaves an empty swatch.** `lineChart` draws such a series in the palette colour (FEAT-010 item 9), but `SeriesState.color` still holds the rejected string. The tooltip clears the swatch rather than keep a reused row's previous colour.
- **One forced layout per hover frame.** The panel is measured with `offsetWidth` and `offsetHeight` after its content is written, as legacy did, so the browser lays out once per hover frame. The DOM involved is a few rows. FEAT-016 measures the cost at 10M points with the tooltip installed.

**Action:** none, unless FEAT-016 shows hover frame time over budget.

### 8. What was verified, and how

These ran and passed locally (Windows, Node 24.14.1):
- `pnpm typecheck` (the library build with its package output check, then both projects' `tsc`);
- `pnpm lint` (eslint, including the boundary and raw-HTML-sink rules, and the 37 lint-rule tests);
- `pnpm test`: 53 files and 1,042 tests, 1 of them new for item 1;
- `pnpm build:docs`: TypeDoc with warnings as errors, the registry check (15 examples) and 184 pages exported.

As AD-011 allows for `plugins/`, I added no plugin tests. I checked the feature two ways, and committed neither:
- **A temporary Vitest file through `ChartCore` in happy-dom, since deleted.** All 11 tests passed. They covered:
  - a header and three named, coloured rows, hidden on leave, with `inert` set;
  - rows reused, with no DOM mutation, when the values don't change;
  - `xLabel`, `xFormat`, `valueFormat` (`12.35 ms`) and `getPointLabel` (`design-42`, with `undefined` giving an empty cell);
  - a series named `<b>Loss</b>` shown literally, with no `<b>` element;
  - a time header as a local date and time, and an index header as a category label;
  - a content node placed as given, `<img src=x onerror=alert(1)>` shown as text with no `<img>`, and a number result reported as `INVALID_DATA`;
  - a throwing `valueFormat` reported once over two frames, then recovering;
  - `update` without reinstalling, and the panel removed with the plugin;
  - theme colours applied;
  - a stand-in polar chart type with item `label` and `color`: no header, the slice's label, colour and a percentage through `valueFormat`'s `hit`;
  - placement at the centre, near each corner and on a chart too small for the panel;
  - no panel and no error with no hits.
- **Headless Chrome (SwiftShader) on the static export, served without a CSP, driven over the DevTools protocol.** Every tooltip check passed:
  - all four examples render;
  - the basic example shows `X 249.5` and three rows with palette swatches;
  - the panel sits above and to the left of the pointer, follows it, and stays inside the chart at all four corners and the centre, flipping right and down at the top-left;
  - `elementFromPoint` under the panel returns the plot area;
  - after a Ctrl + wheel zoom, a drag starting on the panel's position panned the axis;
  - the panel hides on leave and over the axis padding;
  - unticking a series removes its row;
  - the format example shows ` ms` values and a `Time 05/01/2026, 12:59:30` header;
  - the label example shows `design-…` IDs;
  - the custom example shows the card, and its string mode shows `<b>Step …</b>` literally;
  - a page `::part(tooltip)` and `::part(tooltip-value)` rule overrode the panel's background, radius and weight.

  The console showed only 404s, for `favicon.ico` and Next's `__next.$oc$mdxPath…txt` prefetch files. They come from my ad-hoc static server, not from the chart.

Unverified:
- **The CSP definition-of-done item.** It can't pass while the docs framework's inline scripts are blocked (FEAT-001 item 1).
- **"The host component doesn't re-render while hovering."** It holds by construction, since the tooltip never touches React, but it wasn't counted with the React profiler.
- **The pie and scatter criteria.** `pieChart` (FEAT-028) and the scatter charts don't exist. The polar path was checked with a stand-in chart type in happy-dom only.
- **`refreshTheme()` restyling the panel in a real browser.** The theme was applied at install in both runs. The `theme` signal path was checked by reading the code, not run.
- **Other environments.** Firefox, Safari, touch hover and high-DPI screens.
- **Frame cost at 10M points.** FEAT-016 measures it.

**Action:** After FEAT-001 item 1 is fixed, the maintainer opens `/plugins/chart-tooltip/` on the docs preview in Chrome, Firefox and Safari. They count host renders while hovering with the React profiler and record the result in the PR. FEAT-028 and the scatter features re-run the pie and scatter criteria. Until then, this spec's status stays `ready`.

---

## FEAT-012 — Zoom and pan

### 1. Two additions to `core/plugin-api`: `ctx.setTouchHandling()` and `ctx.viewport.dataExtent()`

Both plugins needed something the plugin API didn't offer. AD-004 says a missing capability is added to the API, not reached around, so I added two:
- **`ctx.setTouchHandling({ panX?, panY?, pinchZoom? })`.** A plugin says which of the browser's touch gestures it handles. The core combines every plugin's handling into the event surface's `touch-action` (`core/touch-action.ts`), and removes the property when no plugin handles anything. Without it, `chartZoom` and `chartPan` would each write `touch-action` and overwrite each other, and the one removed first would wipe the other's value. §8 asks for a consistent result whichever plugins are installed. This also answers FEAT-005 item 8 ("FEAT-012 decides `touch-action`").
- **`ctx.viewport.dataExtent()`** on `PluginViewport` only, not on the host's `ViewportApi`. It returns the data extent as of the last frame, frozen. `chartPan` needs it to tell whether an axis with data-tracking bounds can still move (item 5). It's computed at most once per frame and shared with the viewport's own auto-fit, so reading it costs nothing extra.

Both have core tests (AD-011): `core/touch-action.test.ts` (5 tests) and two tests in `core/viewport.test.ts`. `TouchHandling` is exported from the package root.

**Action:** The Architect records both in Architecture §9's plugin contract. They're public and semver-governed.

### 2. Two fingers: chartZoom fits the pinch axis, chartPan moves the other (decided by the user, 2026-12-16)

The spec didn't say what `chartPan` does with two or more fingers. The user chose the legacy split:
- **Major axis.** When the second finger lands, both plugins pick the axis along which the fingers are more spread, by the same rule. `chartZoom` fits that axis so the data under each finger stays under it (least squares, legacy `touch.ts`).
- **Other axis.** `chartPan` moves it by the fingers' centre.
- **One finger** pans every enabled axis. Lifting a finger mid-pinch goes back to one-finger panning from where the finger is, with no jump. A second finger joining a pan turns it into a pinch.
- **`minTouches: 2`** means "one finger is the page's, two move the chart", as legacy `touchMinPoints` did.

Consequences:
- A horizontal pinch moves y by however much the fingers' centre drifts vertically. A truly horizontal pinch leaves y unchanged.
- With `chartPan` but not `chartZoom`, two fingers move only the minor axis.
- With `chartZoom` alone, the pinch also moves the zoomed axis with the fingers (§20 Q4, legacy).

**Action:** none, unless the user changes the decision.

### 3. chartZoom holds the zoom to the extent limits itself, which partly duplicates FEAT-006

The viewport clamps an extent about the **requested domain's centre**. A wheel zoom anchored at the pointer, clamped that way at the minimum extent, would slide the view towards the pointer on every further step, and emit a `viewportchange` each time. That breaks the acceptance criterion "zooming stops at that extent, and no further `viewportchange` events fire".

So `zoomAbout` in `plugins/chart-zoom/zoom-view.ts` reads `minExtent` and `maxExtent` from `ctx.viewport.constraints` and limits the zoom factor, keeping the anchor fixed. The viewport still applies every constraint after that. A domain already outside a limit can still move back towards it.

This reads as a breach of §8's "no constraint logic is duplicated in the plugins". I rejected changing the viewport's clamp, because FEAT-006 specifies clamping about the centre. Touch pinch doesn't pre-limit, so at the minimum extent a pinch is clamped about the fingers' middle.

**Action:** The Architect decides whether the viewport should clamp a zoom about its fixed point, for example through an optional `anchor` on `ViewportRequest`. If it does, `zoomAbout`'s limit goes and select-zoom (FEAT-035) gets the same behaviour.

### 4. Each plugin keeps the domains it asked for until the next frame

The viewport applies a frame's requests in order, and `state` changes only when the frame commits. A trackpad sends several wheel events per frame. If each event started from the committed state, every event but the last in a frame would be lost. Both plugins therefore start each event from the domain they last requested, and forget it on their next `frame` signal (`ZoomView` and `PanView`).

Pans and pinches are incremental, from the previous pointer position, as in legacy. So a pan stopped at a bound moves again as soon as the pointer turns back, with no dead zone.

Limitation: the two plugins don't see each other's requests. Ctrl + wheel during a mouse drag, both landing on x in the same frame, keeps only the later request.

**Action:** none.

### 5. Touch panning is taken from the browser only along axes that can still move, in either direction

`chartPan` handles `panX` and `panY` only for enabled axes whose domain lies strictly inside the axis' bounds. For data-tracking bounds, that means the union of the data extent and the domain. It updates this every frame.
- **An auto-fitted axis** can't move, so the page keeps scrolling natively over a chart that shows all its data.
- **Once zoomed in,** the chart takes the drag.

Deviation: legacy `syncEnabled` required room on **both** sides. A view zoomed in at the start of the data then handed horizontal drags back to the page. Most pages don't scroll sideways, so the chart couldn't be panned forward. I used "room on either side".

Like legacy, `minTouches: 2` doesn't change this: one finger on a movable chart doesn't scroll the page either. `chartZoom` always handles `pinchZoom` while touch zoom is on.

**Action:** The user confirms the either-side rule.

### 6. Option names and shapes the spec left open

- **`chartZoom`:** `x`, `y`, `wheel`, `touch`, all booleans, default `true`. They replace legacy `enableWheelZoom` and `enableTouchZoom`. `wheel` also covers trackpad pinches, which arrive as Ctrl + wheel.
- **`chartPan`:** `x`, `y`, `mouseButtons` and `minTouches`.
  - `mouseButtons` is `'any'` or an array of `PointerEvent.button` values, like `GestureCondition.buttons`. Legacy `panMouseButtons` was a `buttons` bitmask (`1 | 2 | 4`). Default `'any'`.
  - `minTouches` is a whole number of at least 1, default 1.
- **Pen** contacts pan like the mouse, with the same button rule. Legacy ignored pens.
- **Modifiers.** Only drags with no modifier are claimed (§20 Q3 assumption). That's not configurable.
- **Default axes.** Both axes are enabled for both plugins (§20 Q1 assumption). Plain Ctrl + wheel and trackpad pinch zoom x only.

Invalid options throw `INVALID_DATA` from `install` and `update`, as the other plugins' do.

**Action:** The user or the Product Planner confirms the names, and §20 Q1 and Q3, before 1.0.

### 7. Safari trackpad pinch goes through Safari's gesture events, which legacy didn't handle

Safari on macOS delivers trackpad pinches as `gesturestart`, `gesturechange` and `gestureend`, not as Ctrl + wheel. Without handling them, FR 8 fails there and the page zooms. `chartZoom` cancels them over the plot area and zooms x by the change in `scale`, clamped like a wheel step. While a gesture is under way it ignores Ctrl + wheel, in case a Safari version sends both.

Neither is typed in the DOM library, so a minimal `SafariGestureEvent` interface describes the fields used.

**Action:** Verify on Safari ≥ 15 (item 10).

### 8. chartZoom follows every touch pointer, including those claimed by other plugins

A pinch is a second finger joining a one-finger pan that `chartPan` has claimed. So `chartZoom` listens to raw touch pointer events rather than claiming them. The API can't tell `chartPan`'s claims from another plugin's. A finger held on something another plugin claimed, plus a second finger on the plot, would therefore pinch.

**Action:** FEAT-033 (range handle) checks this with a touch on a grip. If it matters, the core could report which plugin claimed a pointer.

### 9. Cursor and `user-select` are written by chartPan directly; the context menu is left alone

- **`user-select`.** `chartPan` sets `user-select` and `-webkit-user-select` to `none` on the event surface while installed, and restores the previous inline values on removal.
- **Cursor.** It shows `grabbing` only during a mouse or pen drag, as legacy did, with no `grab` cursor at rest.
- **Single writer.** Today `chartPan` is the only plugin that writes these. If FEAT-024, FEAT-032 or FEAT-035 also set them, removing one plugin would restore values the other still needs.
- **Context menu.** A right-button pan may also open the context menu (§15). It isn't suppressed.

**Action:** If a second plugin needs `user-select` or the cursor, they move into a core arbiter like `touch-action`'s.

### 10. What was verified, and how

These ran and passed locally (Windows, Node 24):
- `pnpm typecheck`;
- `pnpm lint` (eslint and the 37 lint-rule tests);
- `pnpm test`: 53 files and 1,041 tests, of which 7 are new core tests for item 1;
- `pnpm build:docs`: TypeDoc with warnings as errors, 175 pages exported.

As AD-011 allows for `plugins/`, I added no plugin tests. I checked the feature two ways, and committed neither:
- **A temporary Vitest file through `ChartCore` in happy-dom, since deleted.** All 15 tests passed. happy-dom's `WheelEvent` drops `ctrlKey` and `clientX` from its init, so the test set them on the event. It covered:
  - an unmodified wheel left alone;
  - Ctrl + wheel anchored at the pointer, with both axes made `fixed`;
  - ⌘ + Alt splitting the axes;
  - Shift at five times the speed;
  - line-mode deltas;
  - three events in one frame accumulating;
  - the minimum extent stopping with the anchor kept and no further events;
  - `wheel: false` not cancelling, and `update` without reinstalling;
  - a horizontal pinch keeping each finger's data, with y unchanged;
  - a right-button pan, with the cursor during and after, and `user-select`;
  - a Shift + drag not claimed;
  - `y: false`;
  - data bounds stopping a pan;
  - `touch-action` across both plugins, then restored with `user-select` and the cursor on removal;
  - one-finger and two-finger touch panning;
  - `follow` → `fixed` while streaming, then `reset()`;
  - a `mouseButtons` update;
  - a drag claimed by a plugin above not panning, and a clamped pan emitting nothing;
  - polar charts throwing in development and being skipped in production.
- **Headless Chrome (SwiftShader) on the static export, served without a CSP, driven over the DevTools protocol.** Every check passed, with no console errors:
  - a plain wheel scrolled the page and left the chart alone;
  - Ctrl + wheel zoomed, and the event was cancelled;
  - **Reset zoom** restored the view;
  - an emulated two-finger pinch zoomed;
  - a drag that left the chart kept panning, with `grabbing` during and the cursor restored after;
  - `touch-action` read `pan-x pan-y` with `chartZoom` alone, and `pan-y` once panned with both plugins;
  - Shift + drag didn't pan.

  The tick labels followed the pan on the same frame. That settles FEAT-011 item 11's "panning by the user".

Unverified:
- **The CSP definition-of-done item.** It can't pass while the docs framework's inline scripts are blocked (FEAT-001 item 1).
- **Real devices.** The manual gesture pass the DoD asks for in the PR hasn't been done: macOS trackpad in Safari ≥ 15 and Chrome, a Windows precision touchpad, real touch screens, and Firefox.
- **At most one `viewportchange` per frame during a one-second drag.** Under SwiftShader the protocol managed only 8 pointer moves a second, so frames weren't saturated. The guarantee comes from the viewport committing once per frame (FEAT-006). The happy-dom run checked that requests in one frame coalesce.
- **The 10M-point frame budget.** FEAT-016 measures it.
- **Coexistence with `chartRangeHandle`.** FEAT-033 doesn't exist. It was simulated with a test plugin claiming plain drags above `chartPan`.

**Action:** After FEAT-001 item 1 is fixed, the maintainer does the manual device pass on the docs preview and records it in the PR. Until then, this spec's status stays `ready`.

---

## FEAT-011 — Axis ticks, grid and labels

### 1. The grid isn't drawn behind GPU-drawn marks: FR 10 holds only among SVG content

FR 10 says the grid's lines are drawn behind the chart's data marks. They're drawn in the plugin's group in the SVG overlay, and FEAT-004 and FEAT-007 put the SVG overlay above the GPU canvas. On a `lineChart`, the grid lines therefore cross over the lines. At the default style (`#e5e7eb`, opacity 0.5, dashed) they're faint, and in headless Chrome the data stays readable. Among SVG content, plugins draw in array order, so `chartGrid` placed first sits beneath the axes and any SVG chart type. Legacy time-chart had the same layering.

I rejected two alternatives:
- **A core change.** An SVG layer beneath the GPU canvas, exposed as something like `ctx.svgUnderlay`, would fix it in one line in `chartGrid`. But it changes the layer stack of Architecture §5 and the plugin API (AD-004). That isn't a decision to make quietly inside a decoration feature.
- **Drawing the grid on the GPU.** That contradicts AD-007 ("axes, grid, labels and overlays are SVG/HTML"), needs dashed-line shaders, and would make the grid create a WebGL context on charts that have none.

The TSDoc on `chartGrid` and the docs page say so, and the page tells developers to put `chartGrid` first.

**Action:** The Architect decides whether the core gets an SVG underlay beneath the GPU canvas. If it does, `chartGrid` appends its group there instead of to `ctx.svgGroup`, and FR 10 then holds. If not, the Product Planner rewords FR 10 to "beneath other plugins' SVG". Until then this spec's status stays `ready`.

### 2. §20's three working assumptions are implemented as the spec states

- **Grid placement (Q1).** Lines sit at the scales' tick values, `scale.ticks(count)`, not at legacy's even fractions of the domain. The grid's `xTicks` and `yTicks` hints default to the scale's default, 10, exactly as `chartTicks`' do. With both plugins at their defaults, every grid line therefore lies on a tick on linear and time axes. In headless Chrome, all 10 vertical and 13 horizontal lines matched a tick position to 0.01 px. One visible consequence: the default horizontal count is d3's 10, not legacy's 5.
- **Long labels (Q3).** They're clipped by the padding (legacy). Nothing measures labels to grow the padding. The docs pages tell developers to set `padding`.
- **x title position (Q4).** It's centred on the full chart width (legacy). I also centred the y title on the full chart height. Legacy did that too, and the spec says only "vertically centred".

**Action:** The user confirms or changes each one. Plot-area centring changes two lines in `plugins/chart-label/chart-label.ts`. Legacy grid placement replaces `tickValues` in `plugins/chart-grid/chart-grid.ts`.

### 3. Index-axis ticks: every category that fits by default, thinned by measured label width

The spec doesn't say how thinning picks its subset. Here is what I implemented (`plugins/chart-ticks/tick-values.ts`):
- **Without an `xTicks` / `yTicks` hint,** the step is 1, so every category gets a tick. Otherwise it's d3's `tickStep` for the hint, rounded to a whole number of at least 1.
- **The step grows in multiples of 1, 2, 5, 10, 20, 50, …** until no two neighbouring labels overlap, keeping a 6 px gap. Ticks sit at multiples of the step, anchored at category 0, so panning doesn't shuffle which categories are labelled.
- **Label widths come from a detached canvas's `measureText`,** in the theme's font, cached per label. Measuring this way lays nothing out, and labels that won't be shown are never created as nodes. Where there's no 2D canvas, as in happy-dom, widths are estimated as 0.6 × font size per character. On y, a label takes one line, 1.2 × the font size.
- **Only the candidate step's labels are formatted and measured.** Steps too dense for even one glyph are skipped unmeasured, so the work is bounded by the axis length, not by the category count. In headless Chrome, 4,096 tokens gave 9 label nodes at full zoom-out, with no overlaps at any of 10 zoom levels, and every category labelled once 8 were in view.
- **A narrow axis.** When no multiple of the step is in view, the first visible category is labelled. When no whole category is in view, nothing is.

The grid on an index axis uses d3's integer tick values for its own hint, default 10. So with both plugins at their defaults, its lines don't follow `chartTicks`' measured thinning. With the same hint on both, the labelled ticks are a subset of the grid lines. The docs say so.

**Index labels changing without a viewport change.** `chartTicks` notices this in two ways:
- each frame, it compares the labels of the ticks it drew;
- it redraws on any data change while an axis is `index`.

A label change at a position that isn't currently shown doesn't re-thin the axis until the next redraw.

This answers FEAT-006 items 2, 8 and 10, which name this feature "FEAT-007 (axes)". The labels are read through `ctx.viewport.indexLabel`, which is already on the plugin API, so **`core/plugin-api` is unchanged** and AD-011's core-test requirement doesn't apply.

**Action:** FEAT-019 (bar) and FEAT-027 (heatmap) confirm the thinning on real data when they supply labels. Otherwise none.

### 4. Option names and shapes the spec left open

Every option is a top-level field, so that inline formatters are wrapped as "latest wins" functions (FEAT-009 item 1) instead of counting as a change on every render:
- **`chartTicks`:** `showX`, `showY`, `xTicks`, `yTicks`, `xFormat`, `yFormat`. A formatter is `(value: number, { axis, scaleType, index, defaultLabel }) => string`. On a time axis `value` is epoch milliseconds, and on an index axis it's the category position. `defaultLabel` lets a formatter extend the default label. A new formatter function doesn't trigger a redraw: it shows from the next redraw, as with every function option.
- **`chartGrid`:** `showHorizontal`, `showVertical`, `xTicks`, `yTicks` (the same names as `chartTicks`, so aligning them is obvious), `color`, `lineWidth`, `opacity`, `dashArray`, and `zeroLine: boolean | { color, lineWidth, opacity, dashArray }`. Legacy's `enabled` flags, on the plugin and on the zero line, are dropped: leaving the plugin out, or `zeroLine: false`, does that.
- **`chartLabel`:** `xTitle`, `yTitle`, one `fontSize` for both (legacy had one per axis; the spec lists one), `xOffset` and `yOffset`. Titles are always bold.

Invalid options throw `INVALID_DATA` from `install` and `update`, as `lineChart`'s do.

**Action:** The user or the Product Planner confirms the names before 1.0. Renaming them afterwards is a breaking change.

### 5. Styling the spec didn't pin down

- **Font size.** Tick labels use the theme's `fontSize` (default 12) and `fontFamily`, replacing d3-axis's built-in 10 px sans-serif. The spec names only the text colour for ticks.
- **Colours.** Axis lines and tick marks take the theme's `axisColor`, set as the axis group's CSS `color` through CSSOM, because d3-axis strokes them with `currentColor`. Labels take `textColor` as their `fill` attribute.
- **Grid alignment.** Grid lines use d3-axis's own half-pixel offset at a device pixel ratio of 1, so they land on the same pixels as the ticks.
- **Grid colours.** A grid or zero-line colour the browser doesn't accept is reported as `INVALID_DATA` in development builds, and the theme's colour is used. This follows FEAT-010 item 9. The spec didn't ask for it.

**Action:** none.

### 6. A throwing formatter keeps the whole axis, reported once per run of failures

When a formatter throws, the plugin reports `ChartGLError('PLUGIN_FAILED')` with the message `plugin "chartTicks": the x tick formatter threw; the x axis keeps its previous labels.` and the formatter's error as its `cause`. The axis keeps its previous drawing, tick positions included, so during a pan the stale labels stay in their old places until a redraw succeeds. The error is reported again only after a successful redraw, so a formatter that throws on every frame of a pan reports once.

I rejected redrawing the positions with the old labels, because that would pair labels with the wrong values.

**Action:** none.

### 7. Time labels are in the browser's local time zone

The default time format is d3-scale's `scaleTime().tickFormat()`, which formats in local time. There is no UTC option. A UTC chart needs an `xFormat` built on `d3-time-format`'s `utcFormat`, or a future `utc` option.

**Action:** The user decides whether `chartTicks` needs a UTC option, which would be an AD-006 scale question (`scaleUtc`). Otherwise none.

### 8. t-SNE "hide ticks by default" is documentation only (§20 Q2)

No plugin-API hint was added. As agreed, the chartTicks docs page has a "Hiding ticks" section covering three approaches:
- leave `chartTicks` out;
- set `showX` or `showY` to `false`;
- keep the axes with `xFormat: () => ''`.

**Action:** FEAT-023 presents its axes in its own docs. If the user later wants a chart-type hint, the Architect adds it to the plugin API (AD-004).

### 9. New runtime dependencies: d3-axis and d3-selection

- **Runtime:** `d3-axis` and `d3-selection` (`^3.0.1`) are in `dependencies`.
- **Types:** `@types/d3-axis` and `@types/d3-selection` are in `devDependencies`. The public option types don't expose D3 types, which is why these don't follow FEAT-006 item 9's runtime placement.
- **Not added:** `d3-time-format`. Multi-scale time formatting comes from d3-scale's `scaleTime().tickFormat()`, which already depends on it.
- **Checks:** `verify-package-output.js` passes.

**Action:** none.

### 10. chartLabel's legacy offsets need more padding than the default, and docs examples don't follow the site's dark mode

- **Padding.** With the default padding (bottom 20, left 45) and the legacy offsets (x −25, y 15), the x title's baseline lands 37 px below the axis, outside the chart, so it's clipped. The y title overlaps wide y labels. The docs example uses `padding={{ bottom: 45, left: 60 }}`, and the TSDoc and docs page say so.
- **Dark mode.** The theme's text colour defaults to the host's computed `color`, read at mount. Switching the docs site to dark mode doesn't call `refreshTheme()`, so tick labels and titles in already-mounted examples keep their light-mode colour until the page reloads. This is FEAT-008's "the chart doesn't watch CSS" rule. These are the first docs examples with text, which makes it visible.

**Action:** The user decides whether `chartLabel` should default to offsets that fit the default padding, which changes legacy behaviour. FEAT-015 decides whether the docs examples call `refreshTheme()` when the site's theme changes.

### 11. What was verified, and how

These ran and passed locally (Windows, Node 24):
- `pnpm typecheck` (the library build with its package output check, then both projects' `tsc`);
- `pnpm lint` (eslint and the 37 lint-rule tests);
- `pnpm test` (52 files, 1,034 tests, none new, core unchanged);
- `pnpm build:docs` (TypeDoc with warnings as errors; 168 pages exported).

As AD-011 allows, no automated tests were added. I checked the feature two ways, and committed neither:
- **A temporary Vitest file through `ChartCore` in happy-dom, since deleted.** It covered:
  - linear ticks, with grid lines on tick positions;
  - zero line on at [−5, 5] and off at [1, 10];
  - no DOM mutation over 10 hover and no-op frames (a `MutationObserver` on the shadow root), and mutations after a viewport request;
  - 12 index categories;
  - labels changed without a viewport change;
  - 4,096 tokens with thinning;
  - numbers when no labels are supplied;
  - a `"<b>x</b>"` formatter rendered literally, with no `<b>` element;
  - a throwing formatter reported once;
  - week and two-hour time formats, and a runtime switch to linear;
  - `refreshTheme()` colours;
  - resize repositioning;
  - a dash update without reinstalling;
  - removal leaving no element behind;
  - a polar chart type throwing in development and reported as `UNSUPPORTED_COORDINATES` in production;
  - an empty chart drawing the default `[0, 1]` domain.
- **Headless Chrome (SwiftShader) on the static export served without a CSP.** All five examples render. The basic chart showed no mutations over 20 hover frames. The time labels read `Tue 06` across the week, `03 AM … 09 PM` for one day, and `01:15 … 02:45` for two hours, with no overlapping labels. The grid sat on the ticks and its dash changed without the node being replaced. Titles moved on a host resize. The console showed no errors.

Unverified:
- **The CSP definition-of-done item.** It can't pass while the docs framework's inline scripts are blocked (FEAT-001 item 1, FEAT-010 item 11).
- **Panning by the user.** FEAT-012 doesn't exist, so "axes follow the pan on the same frame" was checked through `viewport.request`, which goes through the same viewport step.
- **The pie chart criteria.** They were checked with a stand-in polar chart type, because `pieChart` (FEAT-028) doesn't exist.
- **`refreshTheme()` in a real browser.** It was checked in happy-dom only.
- **Other environments.** Firefox, Safari, high-DPI screens and screen-reader traversal of tick labels.

**Action:** After FEAT-001 item 1 is fixed, the maintainer opens the three plugin pages on the docs preview in Chrome, Firefox and Safari. FEAT-012 and FEAT-028 re-run the pan and pie criteria when they land. Until then, and until item 1 is settled, this spec's status stays `ready`.

---

## FEAT-010 — Line chart

### 1. Non-finite y and descending x are rejected by `lineChart` itself, in development only (§20 Q4 as the user settled it)

In a development build, a series with a NaN or ±Infinity y value, or with an x value that decreases (or is NaN), is reported as `INVALID_DATA` and isn't drawn. Equal consecutive x values are allowed. Other series still draw. The message names the series id, the column and the first bad index, never a value, for example `series "a": column "y" holds a non-finite value (NaN or ±Infinity) at index 12; the series isn't drawn.` Production builds skip the per-point check, and what NaN does there is undefined.

The check lives in `charts/line-chart/line-chart-validation.ts`, not in `data/validation.ts`:
- **Stores allow NaN y.** Stack and bin produce NaN y on purpose (FEAT-003 item 2), so a store-level rule would reject their output.
- **Stores allow unordered x.** Scatter needs it.
- **The registry's stores are unordered.** It builds every store from props as unordered (`toStore(..., false)`), so FEAT-002's ascending-x check never runs for them.

The check covers the whole store when a series first appears or is replaced. On an append, prepend or trim it covers only the new points and the point where they join the old ones. An error is reported once per episode. While a series is invalid, every change rechecks it in full, and it draws again as soon as it passes.

I rejected drawing a gap at NaN (legacy behaviour was undefined). It would need a second draw path, and the user chose rejection.

**Action:** none, unless another chart type needs the same rule. In that case, move the check into a shared `data/` helper rather than copying it.

### 2. FR 5 says the plugin "declares its data as ordered", but no core mechanism exists for that

The plugin API has no way for a chart type to say its stores are ordered, and the series registry makes all of them unordered (item 1). So:
- `lineChart` checks x order itself (item 1);
- it contributes an x-only extent through `ctx.viewport.contributeExtent`: the first and last finite x of each drawn series. Without it, auto x would scan the raw columns, and a trimmed head would stay in the domain.

The alternative was adding an "ordered stores" flag per chart type to `PluginDefinitionBase` and the registry. That is a FEAT-002/FEAT-005 core change, outside this feature.

**Action:** The Architect decides whether chart types should declare ordered data in the core. If so, FEAT-002's check then replaces the x-order half of item 1.

### 3. Per-series overrides are a `seriesOptions` plugin option keyed by series id (§20 Q2, implementer's call)

```ts
lineChart({ lineWidth: 2, seriesOptions: { threshold: { lineType: 'step', stepLocation: 0.5 } } })
```

Each field falls back to the chart-wide value. Keys that match no series are ignored, without a report.

I rejected extra fields on `SeriesDefinition`, which is where legacy kept them. That would have changed the core series type, the registry's style diff and the React series diff for one chart type's options, and every later chart type would have added its own fields to the same type.

The cost: an inline `seriesOptions` object nests two levels deep. FEAT-009's one-level comparison (FEAT-009 item 1) treats it as changed on every parent render, so `update` runs on every render. `update` compares the resolved values itself and only requests a frame when they differ, so the cost is a small object walk with no upload and no redraw.

**Action:** FEAT-015 documents hoisting `seriesOptions` to a module constant or `useMemo` for very large series counts. Otherwise none.

### 4. The gl-line building block's public shape (FR 15)

Exported from the package root:
- **`createGlLineRenderer(gpu, { onError? })`** returns `{ createLine({ label?, yColumn? }), dispose() }`.
- **A `GlLine`** has `sync(store, changes?)`, `draw(view, style)`, `dispose()`, `length` and `failed`.
- **`glLineView(ctx)`** builds the `GlLineView` (x/y domains, plot size, pixel ratio) from a plugin context. It returns `undefined` when there is no plot area.
- **`GlLineStyle`** is `{ color (straight, not premultiplied), lineWidth, lineType, stepLocation }`.

The custom chart type passes `ColumnsPendingChanges` from its frame's `syncs` to `sync`. The renderer works out which rows to upload. `yColumn` selects one of a store's y columns, so FEAT-022 can draw several y columns from one store. `domainSearch` is still internal.

**Action:** FEAT-015's custom-chart-type guide and FEAT-022 build on this shape. Changing it after release is a breaking change.

### 5. Every series holds at least one 4 MiB GPU texture

The legacy layout is kept: RG32F textures of 256 × 2048 texels (524,288 points, 4 MiB), with neighbouring segments sharing two points. A series with ten points still allocates one full segment. A chart with 100 small series therefore holds about 400 MiB of GPU memory.

I kept it because the spec asks for an extraction of the legacy renderer and FR 10's boundary handling depends on fixed-size segments. The alternative is sizing the first segment to the data and growing it. That re-uploads on growth and needs its own boundary rules.

**Action:** If many-small-series charts become a real use case, open a feature for right-sized first segments. Otherwise none.

### 6. Deliberate deviations from the legacy renderer

These look like deviations until the reason is known:
- **Plain uniforms instead of a uniform buffer.** There are only five values per draw, and it avoids one UBO per series.
- **Blending.** Premultiplied blending (`ONE, ONE_MINUS_SRC_ALPHA`) is enabled for the draw, and the GL state is restored afterwards, so plugins that draw after this one start from defaults.
- **A zero-length segment guard in the vertex shader.** Two equal consecutive points no longer produce NaN vertices.
- **An empty VAO.** The shaders read positions from the texture, not from attributes.
- **Two legacy edge cases fixed:** a negative first index in the step path when the view starts before the data, and native points drawn twice at segment boundaries.

**Action:** none.

### 7. `lineChart` requests the GPU in `install`, so a chart with no series still creates a WebGL context

FEAT-007 recommends that chart-type plugins request the GPU when installed. The spec's acceptance criterion allows either. Requesting it up front means `WEBGL2_UNAVAILABLE` is reported at mount, which is when FEAT-009's fallback can still replace the chart cleanly, rather than later when the first series arrives.

**Action:** none, unless empty charts on context-limited pages (browsers cap live contexts at about 16) become a complaint.

### 8. Hit-testing details the spec didn't state

- **Current data.** `hitTest` reads the store at call time, so between frames it can return a point that has been appended but not yet drawn.
- **Hidden and invalid series.** A hidden series, an invalid series (item 1) and a series that failed to upload (item 10) return no hit.
- **Ties.** When the pointer is exactly halfway between two points in x, the earlier point wins.
- **Distance.** `distance` is the Euclidean CSS-pixel distance between the pointer and the point. The point is chosen by x alone, as FR 11 says.
- **Single points.** A one-point series returns a hit only when its line type is native point, matching what is drawn (§20 Q1 as the user settled it).

**Action:** FEAT-013 confirms these when it builds the tooltip on top (it also owns the "nearest point vs interpolated value" question).

### 9. A series colour the browser doesn't accept falls back to the palette

The series uses the theme palette colour for its position and is still drawn. Development builds report it as `INVALID_DATA`, following FEAT-008 item 7.

The alternative, refusing to draw, would hide data over a typo.

**Action:** none.

### 10. A series too large for GPU memory is marked failed, not retried

If a texture allocation fails, the gl-line renderer reports `DATA_TOO_LARGE`, naming the series' line label. The line stays undrawn until the series is replaced or the context is restored. Deltas are ignored while it is failed.

Only per-texture size can be checked ahead of time. Total GPU memory can't be queried in WebGL, so running out shows up as an allocation failure part-way through a series.

**Action:** none. FEAT-016's 10M-point profiling shows where real devices stop.

### 11. What was verified, and how

The following ran and passed locally (Windows, Node 24.14.1): `pnpm typecheck`, `pnpm lint` (eslint and 37 lint-rule tests), `pnpm test` (52 files, 1034 tests, none new) and `pnpm build:docs` (TypeDoc with warnings as errors; 156 pages exported).

As AD-011 allows, no automated tests were added. I verified the feature in three ways, and none of it is committed:
- **A CPU emulation of the renderer's GPU path.** 7,502 draw checks covering:
  - appends, prepends and trims across three segments;
  - every segment boundary, including the 2M-point continuity case (FR 10);
  - single points;
  - epoch-millisecond x;
  - context loss and restore with unacknowledged changes.

  I broke the overlap, padding and boundary writes one at a time to confirm the checks caught each.
- **`ChartCore` in happy-dom with the fake WebGL2** covered:
  - drawing, hit-testing and the legend toggle;
  - no re-upload on a style change;
  - a one-row upload per streamed append;
  - the `INVALID_DATA` messages and recovery;
  - removing a series or the plugin deleting every texture and program;
  - invalid options throwing;
  - redraw after a restore.
- **Headless Chrome with SwiftShader, on the static export served without a CSP:**
  - all three docs examples render;
  - streaming follows the newest points and pauses;
  - a forced `loseContext()` then `restoreContext()` redraws the minimal example identically;
  - the console shows no errors.

Unverified:
- **The CSP definition-of-done item.** "Examples run under the team CSP on the docs preview" can't pass. The docs framework's inline scripts are blocked by `script-src 'self'`, so the examples never hydrate (FEAT-001 item 1). The chart code itself adds no inline script.
- **Hardware and other browsers.** Real GPUs, Firefox and Safari.
- **Visual checks not yet done.** Line width at a device pixel ratio above 1 (the shader works in CSS pixels, so it should hold) and epoch-millisecond jitter while panning. Panning needs FEAT-012.
- **Performance.** 10M-point frame times belong to FEAT-016.
- **Native-line width.** Most platforms ignore `gl.lineWidth`, so native line is 1 device pixel wide whatever `lineWidth` says. The docs page says so.
- **The changeset.** None was added, because FEAT-036's Changesets setup doesn't exist yet.

**Action:** After FEAT-001 item 1 is fixed, the maintainer opens the three line-chart examples on the docs preview in Chrome, Firefox and Safari, including one high-DPI screen, and records the result in the PR. Until then this spec's status stays `ready`.

### 12. This feature unblocks earlier features' manual checks, but doesn't perform them

FEAT-007 item 13, FEAT-008 item 12 and FEAT-009 item 11 each wait for "a line chart in a docs example". These now exist at `/charts/line-chart/`.

Only FEAT-007's context-loss check was exercised, and only in headless Chrome (item 11). Firefox, Safari, the accessibility tree, the fallback and the dark-mode toggle remain as those items describe.

**Action:** The maintainer runs those items' checks against the line-chart examples.

### 13. Docs: a `charts/_meta.ts` was added

The new `content/charts/_meta.ts` orders the section as Overview, then Line chart. The overview's callout now says more chart types are coming. The Getting started page's placeholder example is untouched; rewriting it around `lineChart` is FEAT-015's job.

**Action:** none.

---

## FEAT-009 — ChartGL React component and imperative handle

### 1. Function-valued plugin options are "latest wins", and `install` now receives the options (a FEAT-005 plugin-API change the user chose)

This settles spec §20 Q5 and answers FEAT-005 item 3 (left intact). The user chose "latest-wins functions, compared one level deeper":
- **Functions are never a change.** A top-level function option is never compared. The plugin gets a stable wrapper, created once per installation, that calls the newest function and passes `this`, the arguments and the return value through. An inline `chartRangeHandle({ onRangeChange: () => … })` therefore costs nothing on a re-render, and the next event calls the current closure.
- **Other values compare one level deep.** Plain objects and arrays are compared one level deep by `Object.is`, so an inline `{ range: [0, 1] }` or `[a, b]` with the same contents is unchanged. Anything deeper is compared by identity (`core/plugin-options.ts`, `sameOptions`).
- **Some changes always count.** Switching an option between a function and a non-function is a change, and so is adding or removing a key.

The cost falls on plugin authors:
- `ChartTypePlugin.install` and `FeaturePlugin.install` now take `(ctx, options)`, and `update(options)` receives the wrapped object too. Both are documented on `PluginDefinitionBase.options` and `install`.
- A plugin that keeps reading the options it closed over in its factory gets the first render's functions forever. It must read them from `install`'s parameter.
- When no option is a function, `install` receives the definition's own object, unchanged.

I rejected comparing functions by reference. Every inline callback would then call `update` on every parent re-render, which fails the isolation criterion.

**Action:** The Architect updates Architecture §9 (the plugin contract and its equality rule) and closes FEAT-005 §20. Every built-in plugin feature (FEAT-010 onward) reads its options from `install`'s `options` parameter, never from the factory's closure.

### 2. Fallback API (§20 Q1): a `fallback` node prop that replaces the whole chart, permanently

`fallback?: ReactNode`. There is no render prop and no default content, so without a `fallback` the host stays empty. On `WEBGL2_UNAVAILABLE`, at mount or later when a newly added plugin first asks for the GPU:
- `onError` receives the error;
- the chart is disposed;
- `ref` becomes `null`;
- `onReady` is not called if the failure happens at mount;
- the fallback renders as a light-DOM child of the host. A `<slot>` that `ChartGL` portals into the core's persisting shadow root projects it, so page CSS styles it normally.

It is permanent for that instance. To try again, remount with a new `key`.

The cost: plugins that never needed the GPU, such as SVG decorations, go away with the chart. I rejected keeping the chart alive behind the fallback. That would show the fallback over a half-working chart, with two owners for the host's content, and it contradicts the spec's "fallback content is shown inside the host" in place of the chart.

**Action:** The user confirms the prop shape and the "replaces everything" rule. FEAT-015 documents it, including the `key` remount.

### 3. `viewport` is an initial value, compared by content (§20 Q2)

`viewport` is compared structurally, so an inline object with the same content does nothing. A changed value goes to `setOptions`:
- its scale types and constraints apply at once, replacing constraints set through `handle.viewport.setConstraints()`;
- its domains and modes apply only at creation and on `handle.viewport.reset()`, never to the current view.

This follows the spec's provisional answer and is documented on `ChartGLProps.viewport`.

**Action:** The user confirms. If changed domains should move the view, that's a request through `handle.viewport`, not a prop change.

### 4. `onHover` gets the core's `HoverEvent`, coalesced per frame only (§20 Q4)

There is no throttling beyond the core's once-per-frame coalescing. The payload is the whole `HoverEvent`, including the `pointer: null` call when the pointer leaves, not bare hits, so a consumer's tooltip can hide itself. `onSelect` is typed `unknown` until FEAT-024 defines its payload.

**Action:** The user confirms Q4. FEAT-024 narrows `onSelect`'s type before 1.0, since narrowing it later is a breaking type change.

### 5. Prop names, host sizing and what the handle leaves out

The spec named few props, so I chose these:
- the options: `plugins`, `series`, `padding`, `background`, `pixelRatio`, `viewport`, `debugWebGL`;
- presentation: `accessibleName`, `accessibleDescription`, `fallback`, `className`, `style`;
- callbacks: `onReady`, `onError`, `onViewportChange`, `onHover`, `onSelect`.

Host sizing works like this:
- The host gets inline `width: 100%; height: 100%` only when there is no `className`. A class hands the size to page CSS.
- `style` merges over the default.
- A 0-pixel-high host draws nothing, and development builds warn once.

The handle has `update`, `series(id)`, `viewport`, `plugin(name)`, `on`, `off`, `resize` and `refreshTheme`, and no `addSeries`, `removeSeries`, `dispose` or `state`. Series belong to the `series` prop and the chart's lifetime to the component. The spec's edge case "the `series` prop is omitted and all data arrives through the handle" therefore works only by declaring series in the prop with empty data and streaming into them, or by passing a store in the prop and writing to it directly. With the prop omitted, the chart has no series and the handle can't add one.

**Action:** The Product Planner rewords that edge case, or decides the handle needs `addSeries` / `removeSeries`. Adding them is safe for the diff, which compares previous props and never touches ids the prop never had. FEAT-015 documents the sizing rule.

### 6. Misconfiguration from props: development throws to error boundaries, production reports

The plugin rules are FEAT-005's. For series and options, `ChartGL` applies the same split:
- **Development builds** throw from the layout effect, so the nearest error boundary catches the `ChartGLError`. When that happens at mount, the chart is disposed first.
- **Production builds** report through `onError` and apply everything else.

Production details:
- A constructor failure, such as `padding={-1}` at mount, leaves the host empty with `ref` `null`, since there is no chart to keep.
- A series whose addition failed is added once a later render changes its definition.
- A repeated series id is reported once, not on every render.

Without `onError`, development builds log the error with `console.error`, and production builds stay silent, as the spec requires. The development log is my choice: otherwise a lost context, for example, would be invisible to the person debugging.

**Action:** The Architect confirms the split for series and options, which the spec states only for plugins, and the development log.

### 7. Accessible name and description: `role="figure"` plus a slotted, hidden description

- The host is `role="figure"` with `aria-label`.
- `accessibleDescription` renders as a `hidden` light-DOM `div`, which `aria-describedby` points at with a `useId` id. A `<slot>` portalled into the shadow root projects it, as it does the fallback. A shadow root without a slot leaves the host's own children out of the rendered tree.
- The role is `figure`, not `img`: an image's children are presentational, which would hide legend toggles.
- Both strings reach the DOM only as an attribute value and as text, never as HTML, and a test checks this.

The shadow root exists only after mount, so the description and slot appear in one extra render after mount, and server HTML has the bare host. An empty `accessibleName` sets no `aria-label`. A missing or blank one warns once in development.

**Action:** QA checks the name, the description and a plugin's buttons in the Chrome, Firefox and Safari accessibility inspectors and with one screen reader. This is a definition-of-done item that happy-dom can't verify (item 11).

### 8. The React 18 / 19 matrix is two Vitest projects, not a CI job matrix

- `dom` runs the React tests on React 19, the package's dev dependency. `react-18` runs the same files on React 18, aliased in `chart-gl/vite.config.ts`.
- React 18 comes from a private workspace package, `chart-gl/test/react-18`, which installs `react` and `react-dom` `^18.3.1`, so react-dom 18 gets React 18 as its peer. A plain alias would have paired react-dom 18 with React 19. The workspace and lockfile list it.
- `react-version.test.ts` fails if a project's React major isn't the one it declares through `EXPECTED_REACT_MAJOR`.
- The CI `test` job runs both projects through `pnpm test`. Its comment now says so.

Two caveats:
- **A setup file for React 18.** `react-18-setup.test-helpers.ts` loads react-dom 18 with `document.createEvent` hidden. Vitest forces happy-dom's `disableErrorCapturing`, and React 18's development build routes caught errors through a fake DOM event, so errors on their way to an error boundary escaped and corrupted React's state. Hiding `createEvent` selects React's try/catch path, which its production build uses. Boundary behaviour is the same; only the "pause on caught exceptions" devtools nicety differs. React 19 has no such path.
- **React 18 types are not checked.** Everything type-checks against `@types/react` 19 only.

**Action:** The Architect decides whether a type check against `@types/react` 18 is wanted, for example a `tsc` run in the nested package. Drop the setup file if Vitest stops forcing `disableErrorCapturing`.

### 9. The server-component check is a hidden docs page

`chart-gl-doc/content/checks/server-component.mdx` imports `ChartGL` from `'chart-gl'` in a server component and renders it. `scripts/verify-export.js` fails the docs build unless the exported HTML holds exactly `<div style="width:100%;height:160px" role="figure" aria-label="Server-rendered chart"></div>`. The page is hidden from the navigation through `_meta.ts`, but it is exported and deploys at `/checks/server-component/`. I didn't put a bare empty chart on Getting started, which FEAT-015 owns and which has no chart type to show yet. A unit test (`chart-gl-server.test.tsx`, node environment) also checks the following on both React versions:
- the package imports without reading a browser global, `typeof` checks included;
- `renderToString` outputs only the host;
- React 18 gives no `useLayoutEffect` server warning.

**Action:** FEAT-015 moves the check into Getting started once a first chart exists, updates `verify-export.js` and deletes `content/checks/`.

### 10. `react/` reaches `ChartGLError` through `core/chart-core.ts`

Architecture §7 lets `react/` import only the core's public API, and `ChartGLError` lives in `data/`. `ChartGL` needs the class at runtime for its `instanceof` checks. Rather than widen the lint boundary, `core/chart-core.ts` re-exports it. Tests import it from the package entry. I also exported `ChartGLProps`, `ChartGLHandle`, `PaddingOption` and `SeriesDefinition` from `index.ts`, because the props reference them and TypeDoc warns otherwise. `PaddingOption`'s TSDoc now states the default values instead of linking the internal `DEFAULT_PADDING`.

**Action:** The Architect confirms the re-export, or adds `react/ → data/` to the §7 table.

### 11. What these tests don't prove

All 152 React tests (76 per React version) run in happy-dom with the fake WebGL and fake animation frames from FEAT-004 and FEAT-007. Unverified:
- **The browser accessibility tree** (item 7). This is a definition-of-done item.
- **A real browser:** shadow-slot projection of the fallback, the zero-height warning against real layout, and StrictMode's single live WebGL context with real contexts. The tests count fake contexts whose `loseContext` wasn't called.
- **`next dev`:** only the static export (`next build`) renders the server component.
- **CI:** it has never run (FEAT-001 item 4), so "passing on React 18 and 19 in CI" is unverified.

**Action:** Once FEAT-010 exists, the maintainer mounts a line chart with a legend in Chrome, Firefox and Safari under StrictMode:
1. Inspect the accessibility tree.
2. Disable WebGL to see the fallback.
3. Confirm one live context.
4. Confirm the `test` job passes on the first pull request.
5. Set this spec's status to `done`.

---

## FEAT-008 — Theming

### 1. The spec's three open questions are settled provisionally

- **Q1, the default palette and colormap:** the palette is d3-scale-chromatic's `schemeTableau10`, and the colormap is `interpolateViridis`. Viridis is perceptually uniform and readable by colour-blind users. FEAT-004's placeholder palette, `schemeCategory10`, is gone.
- **Q2, watching CSS changes:** the chart doesn't watch them. The theme is resolved when the chart is created and on `refreshTheme()`, never per frame, and a test checks that frames don't call `getComputedStyle`. Two exceptions follow CSS changes live, because the shadow stylesheet reads the custom properties through `var()`: the background element's fill, and the text styles of the overlays.
- **Q3, colours when a series is removed:** FEAT-004's behaviour stays. An uncoloured series takes the palette colour at its position among all series, coloured or not, and wraps when there are more series than colours. Removing a series shifts the colours of the series after it. A series with its own `color` keeps it whatever the theme. This answers FEAT-004 item 7: position counts every series, and the registry takes the theme palette when the chart is created and on each `refreshTheme()`. `SeriesStyle.color`'s TSDoc documents it.

**Action:** The user, or design, confirms the palette and the colormap before 1.0. The Product Planner confirms the removal behaviour. FEAT-015 documents both.

### 2. Colours are parsed by the browser, not by `d3-color` alone (a deviation the user approved)

Spec §8 says colours are validated "through `d3-color`". That rejects colours every current browser accepts: space-separated `rgb(1 2 3)`, `hsl()` with `deg`, `oklch()`, `lab()`, `color()` and `currentColor`. A page theme written with modern CSS would then fall back to the defaults. The user chose "any colour the browser accepts is valid". Resolution, in `core/theme-color.ts`, runs in three steps:
1. `d3-color` parses the value. This handles hex, `rgb()`/`rgba()` with commas, `hsl()` and named colours without touching the DOM.
2. Otherwise, the value is set through CSSOM on a hidden probe element inside the shadow root. The browser rejects it, which makes it invalid, or computes it. `d3-color` then reads the computed value.
3. If `d3-color` can't read the computed value either, as for `oklch()`, `lab()` and `color()`, the value is painted on a 1 × 1 2D canvas and read back as sRGB bytes.

Consequences:
- Theme colours come out normalised as `rgb(…)` or `rgba(…)` strings, so plugins compare and parse them cheaply. A series' own `color` is kept as given.
- Wide-gamut colours are mapped into sRGB, and the canvas route quantises them to 8 bits. Its alpha is a multiple of 1/255.
- Without a 2D canvas, only a value that reaches step 3 counts as invalid. It then falls back to its default with a development error.
- `PluginContext.parseColor()` uses the same resolver, so plugins can turn a theme colour into a GPU uniform.

**Action:** The Architect updates Architecture §8, and the spec's technical notes, to "browser-parsed, normalised to sRGB".

### 3. The custom properties, including an overlay set the spec didn't list

`ChartTheme`'s TSDoc lists every property, its field and its default, with a CSS example. The names follow the spec's list, as `--chartgl-<name>`:

| Property | Default |
|---|---|
| `--chartgl-background` | `transparent` |
| `--chartgl-text-color` | the host's computed `color` |
| `--chartgl-axis-color` | the text colour |
| `--chartgl-grid-color` | `#e5e7eb` |
| `--chartgl-overlay-background`, `-overlay-border-color`, `-overlay-text-color` | `#ffffff`, `#cccccc`, `#333333` |
| `--chartgl-tooltip-background`, `-border-color`, `-text-color` | the overlay set |
| `--chartgl-legend-background`, `-border-color`, `-text-color` | the overlay set |
| `--chartgl-focus-ring-color` | `#4285f4` |
| `--chartgl-font-family` | the host's computed `font-family` |
| `--chartgl-font-size` | `12px`, read as a number of pixels |
| `--chartgl-palette` | Tableau 10, as a comma-separated list |
| `--chartgl-colormap` | `viridis` |

I added the `overlay` set because FEAT-031, FEAT-032 and FEAT-033 refer to "theme overlay colours" that no spec defines. Tooltip and legend default to it, so one variable restyles every floating surface. The grid, overlay and focus defaults come from the legacy time-chart.

`--chartgl-colormap` accepts any d3-scale-chromatic interpolator name, with or without the `interpolate` prefix, in any case, quoted or not, with or without hyphens: `viridis`, `"magma"`, `RdBu`, `rd-bu`, `interpolateTurbo`. A `scheme` name with a matching interpolator, such as `schemeBlues`, resolves to that interpolator.

**Action:** FEAT-013 and FEAT-014 style their surfaces from `theme.tooltip` and `theme.legend`. FEAT-031 to FEAT-033 use `theme.overlay`. FEAT-015 copies the table into the theming page.

### 4. Shadow part names and the naming convention

The core's parts are `background`, `plot-area`, `svg-overlay` and `html-overlay`, set as `part` attributes and typed as the exported `ChartPart`. The convention, on `ChartPart`'s TSDoc, is kebab-case. Core parts are named after the surface. A plugin's parts are named after its type without the `chart` prefix, and inner elements add a suffix, so `chartTooltip` exposes `tooltip` and `tooltip-row`, and `chartLegend` exposes `legend` and `legend-item`.

`plot-area` is the event surface, which sits above the SVG overlay. A fill on `::part(plot-area)` therefore hides the chart. The TSDoc says to use it for cursors and outlines.

**Action:** FEAT-013 and FEAT-014 expose `tooltip` and `legend` under this convention and document their inner parts. The Architect confirms the convention.

### 5. The `background` option now overrides the theme, and the GPU clear colour follows it. This answers FEAT-007 item 7

`ChartOptions.background` defaults to `undefined`, meaning the theme's `--chartgl-background`, where FEAT-004 defaulted it to `'transparent'`. When it's unset, no inline style is written, and the shadow stylesheet's `background-color: var(--chartgl-background, transparent)` applies. When it's set, it's written through CSSOM, and setting it back to `undefined` removes it. `ChartCore.background` returns the option or the theme's value.

The GPU canvas clears to the background element's computed colour, read when the context is created, on `setOptions({ background })` and on `refreshTheme()`. A `::part(background)` rule therefore reaches GPU charts at the next `refreshTheme()`. `refreshTheme()` redraws even when the theme is unchanged, for that reason. With the canvas route in item 2, `oklch()` and other modern backgrounds now clear to the right colour.

FEAT-007 item 7's other half stays open: a translucent background is still composited twice, once by the background element and once by the cleared canvas.

**Action:** The Architect decides whether the GPU should clear to transparent and leave the fill to the background element, which would remove the double composite. FEAT-009 documents the option's new default.

### 6. `ChartCoreInit` gains `onError`, so errors found at mount reach the host

The theme is resolved in the `ChartCore` constructor, so an invalid `--chartgl-*` value is reported before anyone can call `chart.on('error', …)`. `ChartCoreInit.onError` is subscribed first thing in the constructor, so those reports, and plugin install failures, reach it.

**Action:** FEAT-009 passes the component's `onError` prop as `ChartCoreInit.onError`, not through `on()` after construction.

### 7. Invalid theme values and plugin colours reuse `INVALID_DATA`

Architecture §9 has no code for invalid styling. I reused `INVALID_DATA`, as FEAT-004 does for bad options (FEAT-004 item 2). These are development-only reports: production falls back silently. The messages name the property, or the plugin and the entry index, never the value. Examples:
- `theme: --chartgl-grid-color isn't a CSS colour the browser accepts; the default is used.`
- `plugin "heatmap": the colormap name isn't a d3-scale-chromatic colormap; the theme's colormap is used.`

Invalid fonts are reported the same way. Mount-time reports arrive through item 6's `onError`.

**Action:** The Architect confirms `INVALID_DATA`, or adds a code such as `INVALID_THEME` before 1.0.

### 8. An invalid `--chartgl-font-size` diverges between `theme.fontSize` and the overlays' CSS

`theme.fontSize` falls back to 12 when the property isn't a positive length. The overlays' CSS, `font-size: var(--chartgl-font-size, 12px)`, follows the CSS rule instead: a value invalid at computed-value time makes the property inherit, so overlay text takes the host's font size. The two differ only when the value is invalid and the host's font size isn't 12px. Colours and the font family don't diverge, because their defaults are already the inherited host values.

**Action:** None, unless FEAT-013 or FEAT-014 need overlay text and `theme.fontSize` to agree exactly. Then they set `font-size` from the theme through CSSOM.

### 9. d3-scale-chromatic ships whole with the core: about 37 KB minified, 13 KB gzip

Looking up a colormap by name needs the module's namespace, so every scheme is bundled. I measured with a Vite production build: the namespace costs 36.8 KB minified and 13.0 KB gzipped, d3-color and d3-interpolate included. Importing only `schemeTableau10` and `interpolateViridis` would still cost 32.8 KB and 11.6 KB, because the module evaluates its colour ramps at load and doesn't tree-shake. Name lookup therefore costs about 1.4 KB gzipped more than the minimum. `d3-color` and `d3-scale-chromatic`, with their `@types`, are new dependencies, both D3 submodules as Architecture §6 allows.

`build:lib` doesn't show the cost yet, because the package root doesn't reach `ChartCore` until FEAT-009.

**Action:** The Architect accepts the cost, or restricts colormap names to a fixed list. FEAT-009 checks the bundle size once the core ships.

### 10. Lookup textures for GPU plugins: per plugin, a live handle, rebuilt only when their colours change

`PluginContext` gains `requestPaletteLut(colors?)` and `requestColormapLut(name?)`, which return `PaletteLut` and `ColormapLut`, both extending `ColorLut`:
- **Created on request only.** A chart whose plugins never ask creates no texture and no WebGL context.
- **Texture format.** A palette LUT is `colors.length` × 1 RGBA8 with `NEAREST` filtering. A colormap LUT is 256 × 1 RGBA8 with `LINEAR` filtering. Both are registered with the plugin's GPU access and deleted with the plugin, on `release()` or at dispose.
- **Owned per plugin, not shared.** Sharing would save a few KB but would need reference counting across plugins' lifetimes and contexts.
- **A live handle.** `texture` is a new object after each rebuild and `null` while the context is lost or after release, so a plugin reads it at each bind. The TSDoc gives the GLSL lookups: `texelFetch` for the palette, and `texture(u_colormap, vec2((clamp(t, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5))` for the colormap.
- **Rebuilt only when its colours change.** A LUT created without its own colours follows the theme. On `refreshTheme()` it's rebuilt only if its resolved colours changed, and a theme change never touches series data. A test checks no sync and no `bufferData` call. A LUT with its own colours or colormap keeps them. `setColors()` and `setColormap()` switch the source, and `undefined` goes back to following the theme.
- **Rebuild order.** A rebuild allocates the new texture before deleting the old one, so a failed rebuild, such as `DATA_TOO_LARGE` for a palette wider than `maxTextureSize`, keeps the old texture. The failure is reported naming the plugin. After a context restore every live LUT is rebuilt from its current colours, including a theme change made while the context was lost.

The `theme` signal reaches plugins after the series style signals and the LUT rebuilds, and only when the theme changed. `ctx.theme` already returns the new theme then.

**Action:** The Architect notes `ctx.theme`, the `theme` signal and the LUT API in Architecture §9. FEAT-010 and the heatmap and scatter renderers use the LUTs instead of building their own.

### 11. Internal removals

- `ChartCore.setPalette()` is gone. The palette comes from the theme.
- `parseCssColor` in `core/clear-color.ts` is gone. The clear colour uses the theme's resolver.

Neither was exported.

**Action:** None.

### 12. Verified locally in happy-dom, never in a browser or CI

The following all pass locally (Windows, Node 24.14.1):
- 863 tests, 99 of them new for this feature, 5 of those type tests. The old `parseCssColor` tests were removed with it;
- `pnpm lint`, including the lint-rule tests;
- `pnpm typecheck`;
- `pnpm build:lib`, including the package output check;
- `pnpm build:docs`. TypeDoc reported no warnings, and `ChartTheme`, `ThemeColormap`, `ThemeOverlayColors`, `ChartPart`, `Rgba`, `ColorLut`, `PaletteLut` and `ColormapLut` appear in the API reference.

I checked the tests by breaking the code on purpose, one change at a time, and confirming that a test failed each time:
- not passing the palette to the series on refresh;
- not updating the clear colour on refresh;
- dropping the `theme` signal;
- sending it when nothing changed;
- dropping the unchanged-theme check;
- not rebuilding LUTs on a theme change;
- not rebuilding them on context restore;
- removing the development guard on reports.

happy-dom's limits shaped the tests:
- it doesn't inherit custom properties from ancestors. `inheritCustomProperties()` in `core/fake-browser.test-helpers.ts` simulates inheritance through a `getComputedStyle` spy;
- it doesn't support `::part`;
- it has no 2D canvas;
- it doesn't normalise colours or reject `oklch()` the way browsers do. The probe and canvas steps are tested against stubs.

Unverified:
- **The spec's `::part` criterion:** a host `::part(...)` rule applying. Only the `part` attributes and the stylesheet are tested.
- **Real inheritance:** a `:root` value inherited across the shadow boundary.
- **Real browser colour handling:** CSSOM normalisation, the `oklch()` canvas conversion and its gamut mapping.
- **"Works under the team CSP on the docs preview":** the docs render no chart yet. The docs build reports inline `<script>` blocks that `script-src 'self'` blocks, but those come from the docs framework, not this feature. The chart itself writes styles only through CSSOM and a shadow `<style>` element, which needs `style-src 'unsafe-inline'` (Architecture §11).
- **The manual dark-mode toggle on a docs example:** it needs FEAT-009's `ChartGLHandle.refreshTheme()` and a chart to draw, from FEAT-010.

**Action:** Once FEAT-009 and FEAT-010 exist, the maintainer builds a docs example with a dark-mode toggle that sets `--chartgl-*` on `:root` and calls `refreshTheme()`. They check it in Chrome, Firefox and Safari with a `::part(plot-area)` rule and an `oklch()` value, then set this spec's status to `done`.

---

## FEAT-007 — GPU layer and context-loss recovery

### 1. The spec's four open questions are implemented as the spec proposed

- **Q1, a context that's never restored:** the chart stays `context-lost` with no retry, and reports nothing after the first `CONTEXT_LOST`. Data operations, `update()` and SVG and HTML plugins keep working. This is documented on `ChartState`. A host that wants a fresh context disposes the chart and creates a new one.
- **Q2, a warning past the browser's context cap:** none. A count of live contexts isn't observable across libraries on one page, so any warning would be wrong in both directions.
- **Q3, exporting the `gl/` helpers:** they stay internal. Renderers import them, and custom plugins use the raw context, `gpu.gl`. The helper types `GpuDevice`, `GpuLimits`, `GpuResourceKind` and `GpuResourceMap` are exported, because `PluginGpu` extends `GpuDevice` and its TSDoc must resolve. Exporting the helpers later is additive.
- **Q4, `debugWebGL` in production:** it's a runtime option, `debugWebGL?: boolean` on the chart options, and it works in both builds. Its cost is documented on the option: compile and link status queries, and one `gl.getError()` per frame, each of which stalls on the GPU.

**Action:** The user confirms or changes each one.

### 2. The plugin API gains `ctx.requestGpu()`, with names the spec left open

`PluginContext.requestGpu()` returns a `PluginGpu`. It creates the canvas and the context on the first call, then returns the same object on every call. A plugin that draws on the GPU should call it in `install`, so it fails there when WebGL2 is unavailable and isn't installed. `PluginGpu` has:
- `gl`, `limits`, `debug` and `label`, the `GpuDevice` the `gl/` helpers take;
- `contextLost` and `plotViewport`, the plot area in device pixels with a bottom-left origin, as `gl.viewport` takes it;
- `register(kind, resource)` and `release(resource)`. Whatever is still registered is deleted when the plugin is removed or the chart is disposed;
- `onRestore(hook, { signal })`, the rebuild hook.

`register` takes the kind (`'buffer'`, `'texture'`, `'program'` and so on) explicitly. Deleting needs it, because each kind has its own `gl.delete…` call. I rejected `instanceof WebGLBuffer` checks: those classes don't exist in happy-dom, and the check fails across realms.

The `contextlost` and `contextrestored` payloads are `undefined`, replacing FEAT-004's `unknown` (FEAT-004 item 6). `ChartState` adds `'context-lost'`.

**Action:** The Architect notes `requestGpu` and `PluginGpu` in Architecture §9, under AD-004. FEAT-010 requests GPU access in `install`, registers what it allocates, and rebuilds in `onRestore`.

### 3. GPU and data-size failures from `install` and `update` are reported in development builds too

FEAT-005 rethrows an error thrown by `install` or `update` in development builds (FEAT-005 item 5). Four codes are now exceptions, in every build: `WEBGL2_UNAVAILABLE`, `CONTEXT_LOST`, `DATA_TOO_LARGE` and `WEBGL_ERROR`. They're reported, as production builds already do: after a failed `install` the plugin is skipped, and after a failed `update` it keeps running with the new options recorded. The other plugins still install.

The spec's unavailable-WebGL criterion says other plugins still install and the chart stays `active`, in any build. Architecture §9 says runtime failures are reported, not thrown. Development rethrows are for programming errors, and these aren't. I rejected keeping the FEAT-005 rule: `new ChartCore(...)` would throw in development on any machine without WebGL2, such as a CI browser, a blocklisted GPU or a remote desktop.

`plugin-host.ts` holds the four codes in `RUNTIME_FAILURES`.

**Action:** The Architect confirms the rule, and that it refines FEAT-005 item 5.

### 4. A new provisional error code, `WEBGL_ERROR`

The spec names it as provisional. It covers:
- a shader that fails to compile, or a program that fails to link, while `debugWebGL` is on. The message carries the driver's log, which is WebGL source diagnostics, not data;
- `gl.getError()` flags after a frame, while `debugWebGL` is on. A run of failing frames is reported once, and the run ends at the first clean frame;
- a `create…` call or a uniform lookup that fails while the context is alive. While it's lost, these return `null` without an error, because loss is reported separately.

`DATA_TOO_LARGE` covers two cases: a texture larger than `limits.maxTextureSize`, checked before allocation (Architecture §11), and a GPU out-of-memory flag raised by the allocation itself.

**Action:** The Architect adds `WEBGL_ERROR` to Architecture §9's code list, with `PLUGIN_FAILED` from FEAT-005.

### 5. `reportError` now drops an error object it has already reported, and anything after dispose

FEAT-004's `ChartCore.reportError` emitted every call. It now emits an error object only once, and nothing once the chart is disposed.

The core reports `WEBGL2_UNAVAILABLE` itself, at the first failed creation, then throws the same object to that plugin and to every later one. The core must report it: a plugin that catches the error and installs without the GPU would otherwise hide it. When a plugin doesn't catch it, the plugin host reports that same object as an install failure, and without the check it would reach the host app twice. Identity is the test, so two distinct errors with the same code and message are both reported.

**Action:** None, unless a later feature relies on reporting one object twice.

### 6. How a frame draws on the GPU

- **The `sync` step**, before any plugin, sizes the backing store, clears the whole canvas to the background, then sets `gl.viewport` and the scissor box to the plot area and turns the scissor test on. This answers FEAT-004 item 5: the canvas is cleared to the chart's background.
- **Plugins draw in their `frame` listeners**, in plugin order. A plugin that changes the viewport, the scissor box or other shared state restores it before returning. This is documented on `PluginGpu`. The next frame resets the viewport and scissor box in any case.
- **With `debugWebGL` on, the `plugins` step** reads `gl.getError()` after the last `frame` listener.

The backing store is resized at the start of the next frame, not when the resize is observed. Setting `canvas.width` clears the canvas, so resizing at the signal would show a blank chart until the next draw. Both the size and the clear happen in the same frame as the redraw.

The canvas covers the whole host, padding included, so the clear covers the padding too.

**Action:** None.

### 7. A translucent background is drawn twice, and some colour syntaxes clear to transparent

- **Translucent backgrounds.** The canvas is cleared to the background colour, premultiplied, and it sits over the background `div`, which has the same colour. A background with alpha below 1 is therefore composited twice wherever the canvas is: `rgba(0, 0, 0, 0.5)` looks like 75 % black. Clearing to transparent would avoid that, but spec FR 6 asks for a clear to the chart background, and FEAT-004 item 5 relies on it. Opaque backgrounds and the transparent default look the same either way.
- **When the colour is read.** The clear colour is read when the GPU layer is created and when the `background` option changes. A background changed only through CSS, such as a `::part()` rule or a theme custom property, isn't picked up until one of those happens.
- **Colour parsing.** The clear colour is parsed from the background `div`'s computed `background-color`, falling back to the option string, then to transparent. `parseCssColor` reads `rgb()`, `rgba()`, hex and `transparent`. Browsers return computed colours as `rgb()` or `rgba()`, except for colour functions such as `oklch()` or `color()`, which are returned unconverted and so clear to transparent. The background `div` still shows the colour through the transparent clear, so only the double-composite and edge-blending behaviour differs.

**Action:** FEAT-008 sets the background through `setOptions({ background })`, or adds a way to read the clear colour again when the theme changes. It also decides whether themes may use translucent backgrounds or `oklch()` colours. If they may, a later change converts colours through a 2D canvas or clears to transparent.

### 8. Allocation helpers read `gl.getError()` once per allocation

`createTexture2D` and `createBuffer` in `gl/resources.ts` read `gl.getError()` once after allocating, in every build. That turns a GPU out-of-memory flag into `DATA_TOO_LARGE`, deletes the object, and lets the chart keep running. Each read stalls on the GPU once per allocation, not per frame. I rejected skipping the read: an out-of-memory texture would draw nothing, silently.

**Action:** None, unless profiling shows allocation stalls. FEAT-010 grows streaming buffers geometrically instead of reallocating them every frame.

### 9. Context-loss rules the spec didn't state

Tests pin each of these:
- **Registrations are forgotten**, at the loss and again at the restore, because the lost context's objects are invalid. Deleting them would do nothing. Objects registered during the loss are forgotten at the restore too.
- **Restore hooks run once each**, in registration order within a plugin. Plugins run in the order in which they first asked for GPU access, which isn't always plugin order. Then the state becomes `active`, `contextrestored` fires, and one frame is requested.
- **A throwing restore hook** is reported as `PLUGIN_FAILED`, naming the plugin. The other hooks still run, and the plugin stays installed.
- **A plugin installed during the loss** gets its GPU access with `contextLost: true`, and its hooks run on restore.
- **A loss and a restore between two frames** are both handled, and the next frame draws normally.
- **The backing store is resized on restore**, so a pixel-ratio change made during the loss applies.
- **Dispose while lost** deletes nothing and doesn't call `WEBGL_lose_context.loseContext()` again.
- **GPU access first asked for while the chart is being disposed** throws `CHART_DISPOSED`.

The core calls `preventDefault()` on `webglcontextlost`. Without it, the browser never restores the context.

**Action:** None.

### 10. GPU access requested after `install`

Asking for GPU access for the first time in a `frame` listener or an event handler works, and the canvas is sized and cleared at once. If WebGL2 is unavailable, the call throws. The error reaches the host app once, because the core has already reported that object (item 5). The plugin stays installed without the GPU.

The spec's FEAT-010 note asks whether an empty plugin should request GPU access. I left that to the plugin, and recommend requesting it in `install` (item 2).

**Action:** FEAT-010 requests GPU access in `install`.

### 11. Context attributes are the browser defaults

`getContext('webgl2')` is called without attributes, as legacy did: `alpha`, `antialias` and `premultipliedAlpha` are on, and `preserveDrawingBuffer` is off. With `preserveDrawingBuffer` off, the canvas can only be read back, for example with `toDataURL`, in the same task as the frame that drew it.

**Action:** A future image-export feature reads the canvas inside a `frame` listener, or turns `preserveDrawingBuffer` on and measures its cost.

### 12. The hook points the next features build on

| Hook point | Use |
|---|---|
| `ctx.requestGpu()` | FEAT-010 and the other renderer features, in `install` |
| `gpu.register(kind, resource)`, `gpu.release(resource)` | Every GPU allocation |
| `gpu.onRestore(hook, { signal })` | Rebuilding resources from the stores after a context loss |
| `gpu.plotViewport`, `gpu.limits` | Offscreen passes, and size checks before allocation |
| `LinkedWebGLProgram`, `createShader`, `createTexture2D`, `createBuffer`, `checkTextureSize` in `gl/` | Renderers, with `gpu` as the device |
| `chart.state`, the `contextlost` and `contextrestored` events, the `debugWebGL` option | FEAT-009's props, events and handle |
| `ChartCore.setOptions({ background })` | Changes the clear colour from the next frame (item 7) |
| `ChartCore.gpu` | `{ canvas, gl }` once the context exists. Internal, for tests and diagnostics |

**Action:** None.

### 13. Verified locally against a stubbed WebGL2 context, never in a browser or CI

The following all pass locally (Windows, Node 24.14.1):
- 780 tests, 68 of them new for this feature, 4 of those type tests;
- `pnpm lint`, including the lint-rule tests;
- `pnpm typecheck`;
- `pnpm build:lib`, including the package output check;
- `pnpm build:docs`. The new public types appear in the generated API reference.

The tests run `ChartCore` in happy-dom, with `getContext` stubbed to return a recording WebGL2 fake (`core/fake-webgl.test-helpers.ts`). The fake simulates loss and restore through `WEBGL_lose_context`, restoring only when the loss event was cancelled. The tests cover every acceptance criterion in spec §6 and every test scenario in §18 except the manual one, plus the development and production builds of the unavailable path.

I checked the tests by breaking the code on purpose, one change at a time, and confirming that a test failed each time:
- dropping `preventDefault()` on loss;
- rethrowing GPU failures in development;
- creating the context eagerly;
- dropping the scissor test;
- calling `getError()` with `debugWebGL` off;
- not forgetting registrations at the loss, or at the restore;
- keeping the listeners at dispose;
- dropping the `reportError` check;
- resizing at the resize signal.

As the team default says, the `gl/` helpers have no direct tests. The GPU tests exercise them through the stub.

Unverified:
- **The definition of done's manual check:** context-loss recovery by hand in Chrome, Firefox and Safari 15 and later. The spec's manual scenario needs a line chart in a docs example, which FEAT-010 provides.
- **Real drivers:** compile and link logs, out-of-memory behaviour and the order of loss and restore events.
- **Real colours:** happy-dom returns `getComputedStyle` colours as written, so parsing a browser's computed `rgb()` output is tested only through `parseCssColor`.
- **The cost of `debugWebGL`** hasn't been measured.

**Action:** Once FEAT-010 exists, the maintainer runs `WEBGL_lose_context.loseContext()`, appends data, then calls `restoreContext()` on a line chart in Chrome, Firefox and Safari, then sets this spec's status to `done`. The maintainer confirms the `test` job passes on the first pull request.

---

## FEAT-006 — Viewport, scales and coordinate systems

### 1. The spec's four open questions for the user are implemented as the spec proposed

- **Q1, `follow` with no domain:** development builds throw `INVALID_DATA` from the `viewport` option, naming `"viewport.x"`. Production builds take the extent from the data the first time there is some, then follow with it. A `reset()` back to a domain-less `follow` does the same.
- **Q2, what auto y fits:** legacy behaviour (a). y is the union of every series' `y` columns, hidden series included. It grows with appended and prepended points and never shrinks after trims. Only a replace or a removal rescans it.
  - x of an ordered store is its first and last `x`, so auto x follows trims. x of an unordered store behaves like y.
- **Q3, bounds default:** data-tracking (`bounds: 'data'`), which carries over legacy `autoRange: true`.
- **Q4, who wins a constraint both the host and a plugin set:** the host. Constraints set through `chart.viewport.setConstraints` or the `viewport` option override every plugin's setting. Among plugins, the latest call wins. Setting a host value to `undefined` hands the constraint back to the plugins, so the host can turn off a PCA chart's aspect lock and later restore it. This is documented on `ViewportApi.setConstraints` and `PluginViewport.setConstraints`.

**Action:** The user confirms or changes each one. Q2 (b) or (c) would change `core/data-extent.ts` only. Q2 (c) adds a range min/max over the visible x range every frame.

### 2. The plugin API gains `ctx.viewport` with three additions Architecture §9 doesn't list (spec Q5)

`PluginContext.viewport` is a `PluginViewport`. It extends the host's `ViewportApi` (`state`, `constraints`, `scales`, `request`, `setMode`, `setConstraints`, `reset`, `indexLabel`) with three additions:
- **`contributeExtent(provider, { signal })`** reports what a plugin draws, per axis. A chart type's contribution **replaces** the raw extent of the series it draws (`ctx.drawnSeries()`) on the axes it contributes. Any other plugin's contribution is **added** to the data extent. Stacked totals, bins, matrix cells and polar records need this.
- **`setScaleType(axis, type)`** sets an axis' scale type, for example `index` for a bar chart's categories. It's overloaded, so `time` is only offered on x. The host's `viewport.x.type` takes precedence.
- **`setIndexLabels(axis, labels)`** sets an index axis' labels: a string array or a lookup function. `indexLabel(axis, index)` reads them on both the chart and the context, returning `undefined` off the list or off an index axis.

Every plugin setting is released when the plugin is disposed or its signal aborts.

**Action:** The Architect notes `ctx.viewport` and the three additions in Architecture §9, under AD-004. FEAT-007 (axes) reads `indexLabel`. The bar, heatmap, stacked and polar chart features use the three additions.

### 3. Three new error codes, one of them beyond the spec

- `COORDINATE_CONFLICT` is the spec's. It covers mixed chart types, and a second chart type on a polar chart.
- `UNSUPPORTED_COORDINATES` is the spec's provisional code. It covers a plugin that isn't a chart type and lacks the chart's system.
- `SCALE_DOMAIN_MUTATED` is new and development-only. The spec asks for "a development error" on a direct domain change but names no code.
  - Development builds hand out the scales wrapped in a `Proxy` that throws on `domain(value)` and `nice()`. The message names the plugin whose context the scale came from. A scale read through `chart.viewport.scales` says "Source unknown".
  - A change made inside a plugin listener is reported through `error`, like any other throw from a listener.
  - Production builds hand out the raw d3 scales, unguarded. As the spec says, changing them is unsupported, and the next viewport commit overwrites it.

Invalid `request()` input (non-finite numbers, an axis the system lacks, `follow` on y) is reported as `INVALID_DATA` in development and dropped silently in production, as the spec's error table asks. Invalid constraints, scale types and labels throw `INVALID_DATA` in every build, because they're programming errors that change nothing.

**Action:** The Architect confirms the three codes in Architecture §9's list, with `PLUGIN_FAILED` and `INVALID_PLUGIN` from FEAT-005.

### 4. Mode-transition rules the spec didn't state

The spec fixes two transitions: user interaction leaves `follow` and `auto`, and `reset()` restores the initial modes. The rest are my choices, and tests pin them:
- **A request with `userInteraction: true`** puts every axis whose domain it changes in `fixed` mode. Axes it doesn't change keep their mode.
- **A request without the flag** puts an `auto` axis it changes in `fixed` mode: otherwise the next frame would refit it and the request would be lost. A `follow` axis keeps following with the requested extent, so a range plugin can resize a streaming window without stopping it.
- **Explicit `modes` in a request win over both.** `setMode({ x: 'follow' })` alone follows with the current extent.
- **A request that changes no domain changes no mode.** This includes a move within the threshold, below.
- **A request that would reverse or collapse any domain is rejected whole**, with no change and no event.
- **The "no change" threshold** (a move of at most 1e-6 of the extent) applies to requests only. Domain changes driven by modes, such as auto refits and follow, are compared exactly, so a stream that moves x by a fraction still emits.

**Action:** None, unless the user disagrees with the non-interaction rules. FEAT-032 and FEAT-033 (range plugins) rely on the `follow` one.

### 5. When constraints apply, and how aspect lock wins

- **Fixed bounds, `minExtent` and `maxExtent`** apply to every frame's result, whatever produced it: requests, auto fits, follow, resizes and constraint changes. The order is the legacy `applyNewDomain` one: clamp the extent, grow or shrink it around its centre, then shift it inside the bounds. Infinite bounds are allowed.
- **Data-tracking bounds constrain requests only**, using the union of the data extent and the current domain. Constraining auto and follow by the data they fit would be circular. The union means a view set before data arrives isn't snapped onto it by the first pan.
- **`reset()` isn't constrained by data-tracking bounds**, so an initial fixed domain outside the data is restored exactly.
- **Aspect lock is applied last and wins over bounds and extents.** It makes the axis with fewer data units per pixel wider, around its centre, so nothing visible is cut off. On a resize, it keeps the previous units per pixel (the zoom level) instead of refitting. It's skipped while the plot area has no size. Polar charts ignore every constraint.

**Action:** None. FEAT-026 (PCA) sets `aspectLock` from its plugin and gets these rules.

### 6. A one-point or flat extent is widened before it's used

A zero-width data extent is widened so auto mode always produces a valid domain:
- an index axis by ±0.5, so one category gets a full slot;
- a time axis by ±1 day;
- a linear axis by ±5% of the value, or ±1 around 0.

A linear y in auto mode is then rounded outward with d3's `nice()`, which turns −3.2..7.9 into −4..8. x, index axes and fixed or follow domains are never rounded.

**Action:** None. The user can change the widening amounts in `widenDegenerate` (`core/viewport-constraints.ts`).

### 7. Coordinate derivation and runtime switches. This answers FEAT-005 item 9

`PluginHost` derives the system in its selection pass, before anything is installed or disposed (`core/coordinate-system.ts`):
- Cartesian when every chart type supports it, or there's none.
- Polar when every chart type supports it, with exactly one chart type.
- Otherwise the first chart type decides, Cartesian if it supports both.

Development builds throw the first rejection before anything changes. That includes a runtime switch to polar that would leave a Cartesian-only plugin in the array. Production builds skip each rejected plugin, report it, and switch.

On a switch:
- the scales are recreated;
- the state resets to the new system's initial domains;
- requests still queued are dropped;
- one `viewportchange` is emitted on the next frame, but not for a switch before the first frame.

Polar axes have no raw data extent. Their auto domains come from contributions only, as polar charts draw records.

**Action:** None. FEAT-028 (polar charts) and FEAT-012 (zoom, Cartesian only) rely on these rules.

### 8. API shapes consumers need to know

- **Scale ranges are in host CSS pixels, the SVG overlay's space, not plot-area pixels.** x spans `[left, left + width]`, y spans `[top + height, top]`, angle `[0, 2π]`, and radius `[0, min(width, height) / 2]`. Ranges update in the `viewport` step after a resize, not at `resize()`.
- **Plugins must read `ctx.viewport.scales` every time they use the scales, and not cache them.** The x scale object is replaced when its type changes, and all scales are replaced on a coordinate-system switch.
- **The state includes each axis' scale `type`**, and a type change emits `viewportchange`. Index labels aren't in the state: setting them schedules a frame without an event.
- **The `viewport` option** sets the initial modes and domains, the scale types and the host constraints:
  - It's applied only when its reference changes. A new object replaces the host constraints set through `setConstraints` too.
  - Its domains take effect at construction and on `reset()`, never on the current view.
  - It's validated before any option of the same `setOptions` call is applied.

  The same object-identity problem as FEAT-005 item 3 applies: an inline `viewport={{ … }}` prop in FEAT-009 counts as a change on every render, which would undo the host's `setConstraints` calls.
- **The state is frozen**, replaced only when it changes. The `viewportchange` payload is the same object as `chart.viewport.state` and as what plugins' `viewport` signal receives.

**Action:** FEAT-009 compares the `viewport` prop by content, or documents that it must be memoised, with FEAT-005 item 3. FEAT-007 (axes) draws in the SVG overlay's pixels.

### 9. d3-scale and its types are runtime dependencies

`d3-scale@^4` is in `dependencies`. `@types/d3-scale` is in `dependencies` too, because the public `ViewportScales` types are d3's: `dist/core/viewport-types.d.ts` imports from `d3-scale`. Without it, consumers' type-checking fails. `scripts/verify-package-output.js` now allows `@types/d3-*` packages next to `d3-*`.

**Action:** The Architect confirms that public types may expose d3's scale types, as Architecture §8 implies by naming d3 scales.

### 10. The hook points the next features build on

| Hook point | Use |
|---|---|
| `ChartCore.viewport` (`ViewportApi`) | FEAT-009's `handle.viewport`. `setOptions({ viewport })` is the `viewport` prop |
| `chart.on('viewportchange', …)` | FEAT-009's `onViewportChange` |
| `ctx.viewport.request({ …, userInteraction: true })` | FEAT-012 (zoom and pan), FEAT-035 (select-zoom). A frame's requests are applied in order |
| `ctx.viewport.request` / `setMode` without the flag | FEAT-032 and FEAT-033 (range plugins) |
| `ctx.viewport.setConstraints({ aspectLock: true })` | FEAT-026 (PCA) |
| `contributeExtent`, `setScaleType`, `setIndexLabels` | The chart-type features |
| `ctx.viewport.scales`, `indexLabel` | FEAT-007 (axes and grid), the renderers |
| `ctx.on('viewport', …)` | Fires in the `viewport` step, before `frame` listeners, with the committed state |

`ViewportSignal` and the `viewportchange` payload are now typed `ViewportChangeEvent`, replacing FEAT-005's `unknown` (FEAT-005 item 11).

**Action:** None.

### 11. Verified locally in happy-dom, never in a browser or CI

The following all pass locally (Windows, Node 24.14.1):
- 712 tests, 154 of them new for this feature, 12 of those type tests;
- `pnpm lint`;
- `tsc` with `tsconfig.json` and `tsconfig.node.json`;
- `pnpm build:lib`, including the package output check;
- `pnpm build:docs`.

The new tests are integration tests through `ChartCore` with the fake animation frames, plus pure tests of the constraint functions, the extent tracker and coordinate derivation. They cover every acceptance criterion in spec §6, a mode matrix (three x modes × two y modes × append, prepend, trim and replace), and development and production behaviour.

The O(k) auto-range claim is checked by counting array reads: appending 5 points to a 10,000-point series reads 10 values. It isn't timed.

I updated two FEAT-005 tests that used a placeholder viewport signal (`'zoomed'`, `{ x: [0, 10] }`) to use the real viewport.

Unverified:
- Resizes go through the fake `ResizeObserver`. Aspect lock and ranges haven't been checked with real layout.
- The development `Proxy` adds a cost to every scale call made through it. That cost hasn't been measured. Production builds don't use it.

**Action:** The maintainer confirms the `test` job passes on the first pull request. FEAT-012's in-browser example checks zoom and pan against real layout.

---

## FEAT-005 — Plugin host and plugin API

### 1. Plugin definitions carry four fields that Architecture §9 doesn't list

Architecture §9 defines a plugin as `{ name, kind, supportedCoordinates, install }`. Definitions also carry:
- **`type`**, a non-empty string. Identity is name + type (AD-003). The install function can't serve as the type, because each factory call makes a new closure.
- **`options`**. Reconciliation compares them, and passes them to `update`. Without them on the definition, the core can't see them.
- **`accepts(series)`**, on chart-type definitions only. It says whether the plugin can draw a series, from its store kind and columns.
- **`series?: string[]`**, on chart-type definitions only. It restricts the plugin to those series ids.

The core needs the last two to work out which series a plugin draws (FR-26a, exposed as `ctx.drawnSeries()`) and to warn when two plugins draw the same one (FR-26b). They sit on the definition rather than the instance, so they work during `install`.

The `series` restriction is compared by content, so an inline `series: ['loss']` isn't a change.

**Action:** The Architect adds the four fields to Architecture §9's plugin contract. FEAT-010 and the later chart types implement `accepts` from their store requirements, and take a `series` option.

### 2. A built-in's default name is its factory name

`chartZoom()` is named `chartZoom`, and its `type` is `chartZoom` too. So `plugin('chartZoom')` matches the identifier the developer imported. I rejected the module name (`chart-zoom`), which reads like neither the import nor a JS identifier. The convention is documented on `PluginDefinitionBase.name`.

**Action:** Every built-in factory, from FEAT-010 on, follows it and documents its default name in TSDoc. The user overrides this if they prefer module names.

### 3. Options are compared exactly shallowly, so inline functions, arrays and objects in options call `update` on every parent render

I followed Architecture §9's rule as written: same keys, each value equal by `Object.is`.

A value that's a new reference on each render counts as a change. Examples:
- `chartRangeHandle({ onRangeChange: () => … })`;
- `chartZoom({ x: { … } })`.

Each parent render of such a chart calls `update(options)`. That breaks FEAT-009's "no chart work on unchanged props" criterion for those plugins. A test pins the behaviour.

This is the open question in spec §20, and Architecture §9 owns it. The fix would be local to `shallowEqual` in `core/plugin-definition.ts`. Either:
- forward function values as "latest" without counting them as a change; or
- compare arrays and plain objects one level deeper.

**Action:** The Architect decides with FEAT-009, before FEAT-009 lands.

### 4. A new provisional error code, `PLUGIN_FAILED`, for errors thrown by plugin code

The `error` event carries a `ChartGLError`, but plugin code can throw anything. So any non-`ChartGLError` thrown by one of these is reported as `PLUGIN_FAILED`:
- `install`, `update` or `dispose`;
- a listener or a gesture handler;
- `hitTest`, `legendItems` or `accepts`;
- a legend item's `toggle`.

The message names the plugin and what threw, such as `plugin "zoom": dispose() threw.`, and the original error is the `cause`. A `ChartGLError` passes through unchanged.

Our messages never contain data values. The `cause` is the plugin's own error, which the library doesn't control.

`INVALID_PLUGIN` covers:
- malformed definitions;
- an `install` that returns no object;
- chart types missing `hitTest` or `legendItems`;
- malformed gesture conditions;
- a `plugins` value that isn't an array.

**Action:** The Architect confirms `PLUGIN_FAILED` and `INVALID_PLUGIN` in Architecture §9's code list, with FEAT-004's `CHART_DISPOSED`.

### 5. The error policies the spec left open

- **A throwing `frame` listener (spec §20 Q1)** keeps being called every frame. The first failure is reported; later ones are reported again only after a frame in which it didn't throw. The same applies to `hitTest`, `legendItems` and `accepts`.
  - I rejected disabling the plugin: one transient failure would turn it off for good.
  - I rejected reporting every frame: that would send 60 errors a second into the host app's error monitoring.
- **A throwing `update`** propagates in development, like `install`. In production it's reported, and the plugin keeps running with the new options recorded, so it isn't retried on every render.
- **An `install` or `update` throwing midway through a development reconcile** leaves the plugins already applied in place, in a consistent order. Nothing is rolled back.
- **A throwing `error` listener** subscribed through `ctx.onChartEvent` is rethrown asynchronously, not reported, which would loop.

**Action:** The user confirms or changes the frame-listener policy.

### 6. Hovering hit-tests without redrawing

A pointer move schedules a light tick: an animation frame that runs only the hit test. It does no store sync, calls no plugin `frame` listener and emits no `frame` event. `RenderLoop.requestPass()` provides it.

When a redraw is also due in that animation frame, the full frame runs instead. It hit-tests once, after the plugins' `frame` listeners, so chart types answer from their updated state.

I rejected a full frame per pointer move. On a GPU chart it would redraw up to 10M points per mouse frame just to move a tooltip, and legacy `nearestPoint` didn't redraw on hover.

Under a stationary pointer, the hit test runs again on frames with any of these:
- a data change;
- a style change;
- a resize;
- a viewport signal;
- a change to the plugins.

**Action:** None. FEAT-016's frame readout counts `frame` events, which hovering doesn't emit.

### 7. The `hover` payload has `pointer: null` on leave

The payload is `{ pointer, hits }`:
- **Leave:** `pointer` is `null`. That covers the pointer leaving, a pointer cancel, and a captured drag carrying the pointer out of the plot area.
- **Over the plot area with nothing under it:** `pointer` is set and `hits` is `[]`. The crosshair needs this distinction.
- **Primary pointer only:** a second finger doesn't hover.
- **`values`:** a hit's `values` is a `Record<string, number>`. Labels are looked up by index (Architecture §10, Per-point metadata).

**Action:** FEAT-013 and FEAT-031 hide on `pointer === null`, not on empty hits.

### 8. Gesture claims: the core captures the pointer, conditions match exactly, and raw listeners still see every event

- **Capture.** On a claim, the core calls `setPointerCapture` on the event surface. Without it, a pointer-up outside the plot area would be lost and the claim never released. A `lostpointercapture` without a pointer-up cancels the gesture.
- **Conditions match exactly.** `modifiers: []`, the default, means no modifier held, and `['shift']` means Shift alone. `'any'` ignores modifiers. Buttons default to `[0]`; pointer types default to any.
- **Exclusivity.** Only handlers registered through `ctx.onGesture` are exclusive. A plugin's own `addEventListener` on the event surface still gets every event, and can check `ctx.isPointerClaimed(pointerId)`. I rejected `stopImmediatePropagation` for claimed gestures, because it would also hide events from the host app's own listeners.
- **Offer order** is reverse array order, the FR-28 assumption.

**Action:**
- FEAT-012, FEAT-024, FEAT-032 and FEAT-035 register their drags with `ctx.onGesture`, not raw `pointerdown` listeners.
- FEAT-012 decides `touch-action` for the event surface. The core doesn't set it, and without `none` browsers cancel touch drags to scroll the page.
- The Architect records gesture claiming and the offer order in Architecture §9 (spec §20 Q6).

### 9. The coordinate system is always Cartesian, and `supportedCoordinates` is only shape-checked

`ChartCore.coordinateSystem` and `ctx.coordinateSystem` return `'cartesian'`. At install, a definition's `supportedCoordinates` must be a non-empty list of `'cartesian'` and `'polar'`. Derivation and the compatibility check are FEAT-006's (spec §17), so a polar-only plugin installs today without complaint.

**Action:** FEAT-006 derives the system behind `ChartCore.coordinateSystem`, and adds its check to `PluginHost` before `install` is called.

### 10. Plugins can change series through `ctx.series(id)`, not only read them

FR 10 asks for read access. FR 19's legend toggle changes a series' visibility, so a chart type must be able to write its style. `ctx.series(id)` returns the same `SeriesApi` as the handle, which includes `append` and `replace`.

**Action:** The Architect confirms that plugins may change series data, or `ctx.series` is narrowed to style changes before 1.0.

### 11. The hook points the next features build on

| Hook point | Use |
|---|---|
| `new ChartCore(host, { plugins })` | Installs plugins at creation. In development, a failure disposes the chart and rethrows |
| `ChartCore.reconcilePlugins(plugins)` | FEAT-009's `plugins` prop |
| `ChartCore.plugin(name)` | The handle's typed `plugin(name)` |
| `ChartCore.notifyViewportChange(change)` | FEAT-006 calls it in the `viewport` step. `ViewportSignal` is `unknown` until then |
| `PluginContext` and `PluginContextImpl` | FEAT-006, FEAT-007 and FEAT-008 add their members in `core/plugin-api.ts` and `core/plugin-context.ts` |

`plugin(name)` is typed from the plugin list's literal types. `ChartCore<const TPlugins>` infers them from `plugins` at creation. A later `reconcilePlugins` doesn't change the type.

On chart disposal, every plugin's `dispose` subscription runs first, in array order. Then each plugin's `dispose()` runs, in reverse array order. `ctx.on('dispose')` fires only when the chart is disposed. A plugin that's removed gets its `dispose()` and the abort of its signal.

**Action:** FEAT-009 makes `ChartGLHandle` generic over the plugin list, so `plugin(name)` stays typed.

### 12. Verified locally in happy-dom, never in a browser or CI

The following all pass locally (Windows, Node 24.14.1):
- 558 tests, 138 of them new for this feature, 11 of those type tests;
- `pnpm lint`;
- `pnpm typecheck`;
- `pnpm build:lib`;
- `pnpm build:docs`.

The docs build's TypeDoc step treats warnings as errors. Exporting the plugin-authoring types made it check three of FEAT-004's TSDoc links to internal symbols, in `ChartLayout.pixelRatio` and `ListenOptions`, which I turned into plain text. It also made me export `SeriesData` and `SeriesStore`, which `SeriesApi` refers to.

I checked by hand that the key tests catch regressions. Six deliberate breakages made the tests fail, and I reverted them:
- no coalescing;
- no hit test again on a data change;
- identity-only reconcile;
- forward gesture-offer order;
- no abort on dispose;
- no out-of-plot filter.

A throwaway plugin in `plugins/` that imports only `core/plugin-api` and `data/` passed lint and typecheck, and one importing `core/plugin-host` was rejected. It isn't committed.

Unverified, because happy-dom does no layout and no real pointer handling:
- pointer capture across the page;
- whether `pointerleave` fires after a captured drag ends outside the plot area;
- touch cancellation.

**Action:** The maintainer confirms the `test` job passes on the first pull request. FEAT-012's in-browser example checks captured drags, and hovering after them.

---

## FEAT-004 — Chart host, layers and render loop

### 1. The four open questions are implemented as the spec proposed

- **Duplicate series id:** `addSeries` rejects it with `INVALID_DATA`, and the existing series is untouched.
- **Zero-size host:** while the host's `clientWidth` or `clientHeight` is 0, no animation frame is requested. Requests are remembered, and the first frame runs once the `ResizeObserver` or `resize()` reports a size. A host smaller than its padding still renders, with a 0 × 0 plot area.
- **Pixel ratio:** resolved once, when the chart is created. Moving the window to another display doesn't change it.
- **`CHART_DISPOSED`:** added to `ChartGLErrorCode` in `data/chart-gl-error.ts`, marked provisional in its TSDoc.

**Action:** The user confirms or changes the first three. The Architect adds `CHART_DISPOSED` to Architecture §9's code list.

### 2. `INVALID_DATA` also covers bad options and unknown series ids

FEAT-004 adds no code besides `CHART_DISPOSED`, so these raise `INVALID_DATA`, as FEAT-002 item 11 did for argument errors:
- an invalid padding, pixel ratio or background;
- `series(id)` for an id no series has;
- a call through the series API of a series removed since;
- a style value of the wrong type.

**Action:** The Architect decides with FEAT-002 item 11 whether argument errors get their own code before 1.0.

### 3. Changing a store directly is synced, but not announced. This answers FEAT-002 item 5

A host app holding a store can still call its own `append` or `trimHead`. The next frame syncs the change correctly, because the frame reads every series store's pending changes. But no `datachange` is emitted and no frame is scheduled, so the app must call `update()`. A test covers this, and the `SeriesData` TSDoc says so.

I rejected two alternatives:
- Wrapping stores would hide FEAT-002's public mutation methods or duplicate them.
- Comparing revisions every frame would emit `datachange` a frame late, without saying what kind of change it was.

**Action:** FEAT-015's "Series and stores" page tells developers to change data through `series(id)`, or to call `update()` after changing a store directly.

### 4. Series removal reaches consumers through a core signal. Stores have no disposed state. This answers FEAT-003 item 9

`removeSeries` drops the registry's reference to the series and its store. It then emits the internal `data` signal `{ type: 'data', kind: 'removed' }` synchronously, before the public `datachange`. Whatever cached the series must release its resources on that signal: GPU resources, transforms, hit-test indexes. FEAT-002 stores still have no disposed state. A store reference that a consumer keeps keeps the store alive, nothing more.

**Action:** FEAT-005 forwards the `data` signal through the plugin context. Chart-type plugins (FEAT-010 onwards) dispose that series' transforms and GPU resources when they receive `removed`.

### 5. A background element sits beneath the GPU canvas slot

The spec lists four surfaces. The shadow root holds six nodes, bottom to top:
1. the style element;
2. a background `div`;
3. the GPU canvas, once FEAT-007 inserts it;
4. the SVG overlay;
5. the event surface;
6. the HTML overlay.

FR 6 needs a fill whether or not a canvas exists, and it must sit beneath the canvas. I rejected the alternatives:
- The host's inline style belongs to the application, and React's `style` prop would overwrite it.
- A `:host` rule loses to any page rule on the host.

The SVG and HTML overlays both have `pointer-events: none`. A plugin makes an element interactive with `pointer-events: auto`, for example legend items in the HTML overlay. SVG content sits beneath the event surface, so it can only be interactive outside the plot area.

**Action:** None for this feature. FEAT-007 clears the GL canvas to `ChartCore.background`, so the two match. FEAT-008 names the shadow parts. FEAT-033 checks that its range-handle grips sit in the HTML overlay if they must be draggable over the plot area.

### 6. Events owned by other features are typed `unknown` for now

`ChartEventMap` in `core/chart-events.ts` lists all eight events of Architecture §9. FEAT-004 emits `frame`, `datachange` and `error`. The payloads of `viewportchange`, `hover`, `select`, `contextlost` and `contextrestored` are `unknown`, because their owners define them. Those features emit their events through `ChartCore.emit`.

**Action:** FEAT-005, FEAT-006, FEAT-007 and FEAT-024 each replace `unknown` with their payload type.

### 7. Default series colours and names

- **Palette:** until FEAT-008 exists, uncoloured series use a placeholder palette, d3's `schemeCategory10`, in `core/series-registry.ts`. `ChartCore.setPalette()` replaces it and announces each colour that changes as a style change.
- **Position:** a series' default colour depends on its position among all series, explicitly coloured ones included.
- **Removal:** removing a series moves every later series up a position, so later uncoloured series can change colour. Each change is announced as a style change. Keeping colours fixed at add time was the alternative, but then a series added after a removal could repeat another series' colour.
- **Name:** a series without a name takes its id as its name, so the legend and tooltip never show an empty label. time-chart defaulted to `''`.
- **`color: null`** in `setStyle` goes back to the palette colour.

**Action:** FEAT-008 calls `setPalette()` with the theme palette, and confirms that position counts every series. The Product Planner confirms the default name.

### 8. The hook points the next features build on

`ChartCore` in `core/chart-core.ts` is internal and not exported from the package root. FEAT-005, FEAT-006, FEAT-007 and FEAT-008 plug into it through these:

| Hook point | Use |
|---|---|
| `addFrameHook(step, hook, { signal })` | Steps run in order: `sync` (FEAT-007), `viewport` (FEAT-006), `plugins` (FEAT-005). Every hook of a frame gets the same `FrameContext`: its timestamp, plus the series with changes to sync. A series whose store has no changes is left out |
| `onSignal('resize' \| 'data' \| 'dispose', listener, { signal })` | `resize` fires on any layout change, including padding and pixel ratio. `data` carries data and style changes |
| `layers` | `svgOverlay`, `eventSurface`, `htmlOverlay`, `insertGpuCanvas()` |
| `emit`, `reportError`, `setPalette` | Other features' events, runtime failures and the theme palette |

**Error handling:**
- A hook or signal listener that throws a `ChartGLError` has it reported through `error`, and the frame continues.
- Any other error is treated as a bug and rethrown asynchronously, as the browser does for a throwing DOM listener. The frame continues then too.
- Without an `error` listener, a reported error is silent.

**Dispose:** `dispose` listeners run in the order they were added.

**Action:**
- FEAT-005 registers its `dispose` listener when the chart is created, so plugins are disposed before FEAT-007, which registers on first GPU use, releases the context.
- FEAT-005 settles its own open question on plugin frame-hook errors by wrapping plugin hooks itself.

### 9. A series changed during a frame is fully re-synced on the next frame

The frame records each store and its revision before the `sync` step. If a hook changes a series' data afterwards, acknowledging the store would hide the change. Not acknowledging it would report changes that were already synced a second time. So the frame leaves that store unacknowledged, and the next frame re-syncs the whole series. The cost is one full re-upload of that series, in a case none of the planned plugins create.

**Action:** None, unless a plugin needs to change series data inside its frame hook routinely.

### 10. The `frame` event's timing, for FEAT-016's open question

The payload is `{ timestamp, duration }`:
- `timestamp` is the `requestAnimationFrame` timestamp. The frame interval is the difference between two consecutive timestamps.
- `duration` is main-thread time: sync, viewport and plugin hooks. GPU execution isn't included.

A chart runs frames only when something requests one, so an idle chart emits no `frame` events.

**Action:** FEAT-016's performance page keeps the chart drawing while it measures, by streaming or panning.

### 11. Verified locally in happy-dom, never in a browser or CI

The following all pass locally (Windows, Node 24.14.1):
- 420 tests, 119 of them new for this feature;
- `pnpm lint`;
- `pnpm typecheck`;
- `pnpm build:lib`, including the package output check;
- `pnpm build:docs`.

I checked by hand that the key tests catch regressions. Six deliberate breakages made the tests fail, and I reverted them:
- a `devicePixelRatio` read at module load;
- no coalescing;
- no acknowledgement;
- no loop stop on dispose;
- a `window` resize listener;
- syncing unchanged series.

Unverified, because happy-dom does no layout and no hit-testing:
- that pointer events over the plot area pass through the HTML overlay to the event surface;
- what `contain: size layout paint style` on the host does in a real browser. It's the same as time-chart's;
- that a `ResizeObserver` reports a detached host as 0 × 0.

The fakes for animation frames, `ResizeObserver` and host size are in `core/fake-browser.test-helpers.ts`. `chart-gl/tsconfig.build.json` now excludes `*.test-helpers.ts`, so they ship no declarations.

**Action:** Maintainer. On the first pull request, confirm the `test` job passes on `ubuntu-latest`. FEAT-009's first in-browser example checks pointer events through the HTML overlay and resizing.

---

## FEAT-003 — Stack and bin transforms

### 1. Stores now support change observers, answering FEAT-002 item 6

FEAT-002 item 6 said a transform that runs apart from the GPU sync "must track revisions instead" of reading pending changes. A revision only says that a store changed, not what changed. FR 6 and FR 14 need the head and tail counts to update incrementally. So `data/` now lets several consumers track changes at once:
- `ChangeTracker` keeps one set of deltas for the frame's sync, as before, plus one set per observer.
- `observeColumnsChanges(store)` in `data/columns-store.ts` gives a transform deltas with their own acknowledgement. The frame acknowledging a store no longer hides anything from a transform, however the two calls interleave.

The store's public API and `pendingChanges` behave exactly as before. All of FEAT-002's tests pass unchanged. `observeColumnsChanges` isn't exported from the package root.

A custom object implementing `ReadonlyColumnsStore` can't be observed. A transform over one recomputes everything whenever its revision changes.

**Action:** None. If custom chart types need incremental updates over their own transforms, FEAT-015 decides whether `observeColumnsChanges` becomes public.

### 2. Non-finite values: the behaviour chosen for the spec's open question

- **Stack:** a `NaN` or `±Infinity` value leaves a gap. That layer's lower and upper bounds are both `NaN` at that point, and the layers above it stack as if the value were 0. This is close to d3-shape, which also skips a `NaN` layer when stacking the next one.
  - I rejected "treat as 0" because it draws missing data as real data.
  - I rejected "propagate `NaN` upward" because one missing value would blank every layer above it.
- **Bin:** non-finite values are never counted. An automatic domain is the extent of the finite values, and Sturges' rule counts finite values only. d3-array ignores `NaN` too, but takes `±Infinity` into the extent, which gives an infinite domain, and into Sturges' count. So parity with d3-array holds for finite data only. The parity tests use finite data.

Both are documented in the TSDoc of `StackTransform` and `BinTransform`.

**Action:** The user confirms or changes both before FEAT-018 and FEAT-021 ship. FEAT-017's `gl-area` and FEAT-019's `gl-rect` must draw nothing for a point whose bounds are `NaN`.

### 3. The default offset is zero-based, and a diverging 0 sits on the positive stack

The spec left the transform's own default offset to the implementer. The default is `'zero-based'`, which matches d3-shape's default, `stackOffsetNone`. Stacked charts set their own default.

In diverging mode, a value of exactly 0 sits on top of the positive stack, as `[top, top]`. d3-shape's `stackOffsetDiverging` puts it at `[0, 0]` instead. With areas, that collapses the band to 0 at that point and draws a sliver across the layers between neighbouring points. An excluded layer in diverging mode also sits on top of the positive stack.

**Action:** None, unless FEAT-018 or FEAT-020 want d3-shape's exact diverging output.

### 4. The output layouts, which FEAT-017, FEAT-019 and the stacked charts build on

- **Stack:**
  - One derived store, with the first layer's `x`.
  - `y[2i]` is layer i's lower bound and `y[2i + 1]` its upper bound, by layer index, whatever the stacking order.
  - `lower(i)` and `upper(i)` read them.
  - I rejected one store per layer with `y` and `y0`. That would have matched `gl-area` directly, but each store would hold its own copy of `x`: 80 MB per layer at 10M points.
- **Bin:**
  - One derived store, one point per bin.
  - `x` is the lower edge (Float64), `y[0]` the count, and `y[1]` the width (upper edge minus lower edge).
  - The width is Float32 and relative to the lower edge. An upper edge stored as an absolute Float32 would lose about 2 minutes of precision on epoch-millisecond data.
  - Exact edges and counts come from `lowerEdge(i)`, `upperEdge(i)` and `count(i)`. A Float32 count is exact only up to 16,777,216.
  - There's no midpoint column.

**Action:** FEAT-017's `gl-area` takes its lower and upper bounds as two `y` columns chosen by index, not only `y` and `y0`. FEAT-019's `gl-rect` can draw a rectangle from `x` and a width column. If either renderer can't, it raises the change before FEAT-018, FEAT-020 or FEAT-021 starts.

### 5. Whoever syncs a transform's output must update it first and acknowledge it after

A transform recomputes only when `update()` is called. Its output is a `DerivedColumnsStore`: a read-only columns store plus `acknowledgeSync()`. FEAT-004's frame acknowledges series stores, and derived stores aren't series stores, so nothing acknowledges them automatically. An output that's never acknowledged keeps reporting its changes, and gets re-uploaded every frame.

**Action:** FEAT-018, FEAT-020 and FEAT-021 call `update()` in the frame before syncing the output, and `acknowledgeSync()` on it after uploading. FEAT-004 needs no change.

### 6. Fixed bins keep one bin code per value so trims stay O(k)

Once trimmed, values can't be read from the store, but FR 14 requires subtracting them at O(k). With fixed bins, the transform therefore keeps the bin of every value in a ring buffer:
- 1 byte per value under 255 bins;
- 2 bytes under 65,535 bins;
- 4 bytes otherwise.

At 10M values, that's 16 MB with the usual bin counts. Automatic bins keep nothing, because every change re-bins everything anyway. The alternative, recounting everything on each trim, would make a sliding-window histogram O(n) per frame.

**Action:** None, unless memory becomes a concern on long-lived histograms.

### 7. Bin option rules the spec didn't state

- **`count` and `thresholds` together** are rejected with `INVALID_DATA`, rather than one silently winning.
- **`count`** must be an integer from 1 to 1,000,000. It sizes the thresholds array d3-array's `ticks` allocates, so it's checked before allocating (FR 19).
- **Thresholds** must be finite and strictly ascending. Equal thresholds are rejected; d3-array would accept them and create empty zero-width bins.
- **A domain** with `min = max` is allowed and gives one bin.
- **An empty column with an explicit domain** gives d3-array's single empty bin. The spec's "no bins" edge case covers automatic options only, and d3-array returns one bin with undefined edges there.
- **The bin store is left untouched when the bins and counts don't change,** for example when every appended value is outside the domain. Its revision then stays the same, even though the input's revision changed.

**Action:** The Product Planner confirms these rules, or adjusts FEAT-003 FR 12 and the error table.

### 8. Stack layers from several stores are checked for equal length, not equal `x`

FR 9 rejects layers "not aligned on the same x length". The transform compares lengths only:
- The output's `x` is a copy of the first layer's store's `x`, and the output is ordered only if that store is.
- Comparing every `x` value would cost O(n) on every update.

Several stores update incrementally only when every one of them went through the same head and tail changes since the last update. Otherwise the transform recomputes everything. A store appended to before the others are throws `INVALID_DATA`, and the next `update()` catches up once the lengths agree again.

**Action:** FEAT-020 makes sure every stacked bar series shares one category index, and updates the transform once per frame, after all series are appended to.

### 9. There is no "input store disposed" state to detect

§14 asks the transform to clear its output, or report the input as gone, when an input store is disposed. FEAT-002 stores have no dispose and no disposed state. A JavaScript store can't be freed while the transform still references it, so the transform can't read freed data. But it keeps the store alive, and keeps observing it, until the transform itself is disposed. `dispose()` releases the observers and references and empties the output.

**Action:** FEAT-004's series removal leads the owning chart-type plugin to dispose the transforms that read that series' store. If FEAT-004 adds a disposed state to stores, the transforms should check it in `update()`.

### 10. d3-array is now a runtime dependency, and the bin layout replicates its `bin()`

`d3-array@^3.2.5` is the package's first runtime dependency. It's a permitted D3 submodule, and the build keeps it external. Calling d3-array's `bin()` directly would have copied the column into a JavaScript array and pushed every value into per-bin arrays: hundreds of MB at 10M values. Instead, `transforms/bin-layout.ts` follows 3.2.5's `bin.js` line by line for thresholds and assignment, using d3-array's own `nice`, `ticks` and `tickIncrement`, and counts into typed arrays.

58 parity tests compare edges and counts with d3-array's `bin()`: 8 data shapes by 7 option combinations, plus Float32 values and an empty column with a domain. They cover the arithmetic, the negative-step and the bisection assignment paths.

**Action:** Whoever bumps d3-array runs the parity tests. If its `bin.js` changes, update `bin-layout.ts` to match.

### 11. Verified locally, not in CI, and timed only by hand

The following all pass locally (Windows, Node 24.14.1):
- 301 tests, 142 of them new for this feature: 127 transform tests, 6 observer tests and 9 type tests;
- `pnpm lint`;
- `pnpm typecheck`;
- `pnpm build:lib`, including the package output check;
- `pnpm build:docs`, with TypeDoc treating warnings as errors.

CI has never run (FEAT-001 item 4).

"Only new indices computed" is proven by tests that write into an input store's adopted array, which the API doesn't support, and check that the old output didn't change. Disabling the incremental paths makes 9 tests fail.

Timings at 10M values, measured by hand against the built package in production mode, not by a committed benchmark:

| Operation | Time |
|---|---|
| Stack, 3 layers, full | 0.36 s |
| Bin, full | 0.14 s |
| Append or trim 1,000, stack or fixed bins | 0.3–1 ms |
| First append after a full stack | 0.13 s |

The first append after a full stack is slow because the store's first growth copies the output, which was allocated at its exact size.

**Action:** Maintainer. On the first pull request, confirm the `test` job passes on `ubuntu-latest`. FEAT-016's performance page measures the stacked and histogram charts at 10M values.

---

## FEAT-002 — Columnar data stores

### 1. `ChartGLError` lives in `data/`, not `core/`

The class is in `chart-gl/src/data/chart-gl-error.ts`, and `src/index.ts` exports it from there. This settles the spec's first open question. `data/` must throw it and may not import `core/`, while every other module, `core/` included, may import `data/`.

I rejected a new top-level `errors/` module. It would add an element to Architecture §7's import table and to the lint boundaries in `lint/config.js`, which is an architecture change, and `boundaries/no-unknown-files` rejects a file outside the known modules. `core/` can re-export the class if its own API wants it there.

**Action:** The Architect updates Architecture §21, which lists `ChartGLError` under Core, and may add it to the `data/` row of §7.

### 2. How the x origin is chosen, and when it can still change

- **Value:** the integer nearest the midpoint of the first and last finite `x`. For ordered data that's the middle of the range, so data reaches only half its span from the origin, which doubles the 2²⁴ exact range compared with using the first value. Rounding to an integer keeps integer-spaced `x` exact (FR 18). The cost is O(1) unless the column starts or ends with `NaN`.
- **Empty at load:** FR 16 chooses the origin "when its data is loaded". A store created or replaced with no finite `x` (typically an empty live chart) instead takes its origin from the first batch that brings one. An origin of 0 would have made epoch-millisecond streams lose about 2¹⁷ ms of precision. That first origin is reported as `replaced: true`, so a consumer never mixes values relative to two origins. An empty store has nothing synced, so this costs nothing.
- **After that:** fixed until the next replacement (FR 17), even after the store is trimmed empty.

**Action:** FEAT-010 and the other GPU renderers read `store.origin` whenever they upload or set uniforms, not once at creation. FEAT-015's "Series and stores" page documents the rule.

### 3. The matrix length check runs in every build, not only in development

FR 7 lists "a matrix's values length equals rows × columns" among the development-only per-point checks. §14's error table lists "Matrix shape or label-count mismatch" with no build qualifier, unlike the non-monotonic `x` row next to it. The check is O(1), and skipping it in production would let a short array be read out of bounds later. So I followed §14.

**Action:** The Product Planner moves that bullet from FR 7 to FR 6.

### 4. Mid-store changes can be attempted through `insert(index, batch)` and `remove(start, end)`

FR 11 and its acceptance criterion need an operation that can try to change the middle of a store. `append`, `prepend`, `trimHead` and `trimTail` can't express one. So the store also has `insert` and `remove`, index-based forms of those four. They throw `INVALID_DATA` unless the change touches the head or the tail.

The rule is stricter than time-chart's. `DataPointsBuffer` allowed mid-array splices inside its unsynced head and tail regions. The store rejects any change in the middle, synced or not, which is what FR 11 says. Supporting the legacy rule would also have meant order checks at both edges of every mid insertion.

**Action:** None, unless FEAT-004's series API needs the legacy behaviour.

### 5. Stores expose their own mutation methods, so the chart may not hear about a change

Section 10 left this to the implementer. Each store has public `append`, `prepend`, `trimHead`, `trimTail`, `insert`, `remove`, `replace` and `acknowledgeSync` methods. A host app holding a store can therefore change it without going through the series API. The data stays consistent, and the pending changes and revision record the mutation. But no `datachange` event fires, and no frame is requested.

The `Readonly*Store` types have no mutation methods. They are what renderers and custom chart types should receive.

**Action:** FEAT-004 decides whether the series registry wraps stores, documents "call `update()` after mutating a store directly", or compares revisions each frame.

### 6. The sync contract later features build on

These decisions shape FEAT-003, FEAT-004, FEAT-007 and FEAT-010:
- **New stores:** a new store reports `replaced: true` until its first `acknowledgeSync()`, because nothing has been synced yet.
- **Zero counts:** while `replaced` is `true`, all four delta counts read 0, so consumers can't apply deltas by mistake.
- **Uniform interface:** every store kind has `pendingChanges` and `acknowledgeSync()`, so the frame can sync and acknowledge all stores alike. Matrix and records stores report only `{ replaced }`.
- **Revisions:** revisions come from one counter shared by all stores. A revision is never reused, even by another store, so a cache keyed on a revision also notices its input store being swapped for a different one (FEAT-003 FR 17).
- **One consumer:** pending changes describe the state since the last acknowledgement, so they serve one sync consumer per frame. A transform that runs at a different time than the GPU sync must track revisions instead.

**Action:** None for this feature. FEAT-003 and FEAT-004 implementers read this item before designing their sync.

### 7. Element types of the extra columns

`y0`, `size` and `color` are `Float32Array`, like `y`. `category` is a `Uint32Array`. I rejected `Uint16Array`, which saves 20 MB at 10M points but caps categories at 65,536. I also rejected `Float32Array`, which would let a shader read categories as a plain float attribute but holds non-integers silently.

Copying other input into `category` truncates fractions and wraps negative numbers, as `Uint32Array` does. No check flags this.

**Action:** FEAT-023's gl-point renderer reads `category` as an integer attribute (`vertexAttribIPointer` with `UNSIGNED_INT`) or converts it on upload. FEAT-023's validation of "category index ≥ number of labels" belongs to the chart.

### 8. Trimming never shrinks a store's buffers

Growth doubles capacity, and trimming only moves the store's window within its buffers. A store grown to 10M points and trimmed to 10 keeps at least 120 MB (x and one y column) until it's replaced or dropped. A steady sliding window (append, then trim the head) shifts points within its buffers and stops reallocating, which a unit test checks. Shrinking would have added a copy and a buffer swap on trims, a path no requirement asked for.

**Action:** None, unless a long-lived chart shows the memory. Then shrink to 2 × length when a trim leaves the store under a quarter full.

### 9. Trimming is by count only, and the search and min/max helpers stay internal

FR 9 left the trimming API open. `trimHead(count)` and `trimTail(count)` take a count, with `Infinity` meaning everything. A count works for unordered stores too. Trimming up to an `x` threshold, as in "keep the last 10 minutes", needs a lower-bound search.

`lowerBound`, `upperBound` and `indexRangeInDomain` (`data/domain-search.ts`) and `columnExtent` (`data/column-extent.ts`) aren't exported from the package root. That's the open question's default for the search. The spec's public API table doesn't list min/max, so it's internal too. Built-in charts import them from `data/`.

**Action:** Decided with FEAT-015's custom-chart-type guide, as the spec's open question says. If the search becomes public, FEAT-004's series API could offer trimming by `x`.

### 10. Records stores support `{ label, values }`, which FEAT-029's radar spec doesn't use

FR 22 and Architecture §8 call for `{ label, values }` items for radar. FEAT-029 instead gives each radar series its own records store of `{ label: dimension, value }` items. Both shapes are implemented, and the overloads type each store by its shape. Items that mix the two are rejected.

Items are stored as frozen copies holding only `label` and `value` or `values`. Other properties, such as a per-slice colour, are dropped.

**Action:** The Product Planner reconciles FR 22 and §8 with FEAT-029, and drops the `values` shape if radar is its only user.

### 11. Invalid arguments also raise `INVALID_DATA`

`INVALID_DATA` is the only code this feature defines. So a negative trim count, an out-of-range `relativeX` range, a cell outside a matrix and a non-integer index raise it too, even though they're argument errors rather than bad data. Every error the stores throw is a `ChartGLError`, as the spec calls it "the library's single error type". Messages name the problem.

**Action:** The Architect decides before 1.0 whether argument errors get their own code, such as `INVALID_ARGUMENT`. Moving them later changes behaviour that consumers can branch on.

### 12. The first `process.env.NODE_ENV` guard, answering FEAT-001 item 11

The development-only order check is in `data/validation.ts`, guarded by `if (process.env.NODE_ENV !== 'production')`, as FR 7 specifies. The package's `tsconfig` sets `types: []`, so that module declares `process` for itself rather than pulling Node's types into library code.

On FEAT-001 item 11's concern about unbundled browsers: the package root also exports `ChartGL`, which imports React. React's own entry point reads `process.env.NODE_ENV`, so no consumer can load chart-gl today without something defining it.

Verified by hand, not by a committed test:
- `dist/data/validation.js` keeps the guard.
- A Vite consumer bundle built with `NODE_ENV=production` contains no trace of the check.
- The development bundle keeps it.

**Action:** None for this feature. FEAT-001 item 11's confirmation by the Architect still stands.

### 13. Verified locally, not in CI

This feature's 148 unit tests and 9 type tests pass locally (Windows, Node 24.14.1). `pnpm typecheck`, `pnpm lint`, `pnpm build:lib` and `pnpm build:docs` (TypeDoc treats warnings as errors) also pass locally. CI has never run (FEAT-001 item 4), so the definition of done's "passing in CI" is unverified.

One test adopts real 10M-point arrays, which allocates about 120 MB in the test worker.

**Action:** Maintainer. On the first pull request, confirm the `test` job passes on `ubuntu-latest`.

---

## FEAT-001 — Workspace scaffold and CI quality gates

### 1. The static docs export does not run under the unchanged team CSP

**Resolved 2026-12-17.** On the first Vercel deployment every chart was blank in Chrome and Firefox, as predicted below. The user chose to allow `'unsafe-inline'` in the docs' `script-src` (`chart-gl-doc/vercel.json`); Architecture §11 and AD-012 record it. `chart-gl-doc/scripts/verify-export.js` now requires `script-src 'self' 'unsafe-inline'` and fails if the policy allows `'unsafe-eval'`, `'wasm-unsafe-eval'` or `*`. Served locally with the new headers, `/charts/area-chart/` renders its chart in headless Chrome with no CSP violations; with the old headers it reports 54 and the chart is blank. Still to check: the deployed site in Chrome, Firefox and Safari. Per-page build-time hashes remain the way to drop `'unsafe-inline'` later.

The original finding:

This answers the spec's open question on Next.js inline scripts. I served `chart-gl-doc/out` locally with the headers from `chart-gl-doc/vercel.json` and loaded every page in headless Chrome. All 8 pages report `script-src-elem` violations (12 to 16 per page), and the live example doesn't respond to a click, because React never hydrates. The same export served without the CSP header has no violations, and the example counts clicks.

The blocked scripts are next-themes' theme script, Turbopack's bootstrap and Next's `self.__next_f.push(…)` RSC payloads. The payloads differ per page and change with every content edit. This was checked locally, not on a Vercel preview, because the Vercel project isn't connected yet.

Moving the docs to Vercel doesn't change this while the site stays a static export. It does open an option that Cloudflare Pages didn't offer. These are the options I found. Choosing one is an architecture decision (Architecture §11, AD-012), so I didn't pick one:
- Drop the static export and run Next.js on Vercel with a per-request nonce, the approach Next.js documents. Next's CSP guide says a nonce requires dynamic rendering and turns off static optimization, so every page would render on request. This reverses AD-012's static export.
- Generate per-page script hashes at build time and write them into per-route `vercel.json` header rules. The Vercel pages I read state no limit on header rules.
- Move the inline scripts into external files in a post-build step. This depends on Next internals that change between releases.
- Allow `'unsafe-inline'` in `script-src` for the docs site only. This changes the team policy.
- Try Next's experimental hash-based CSP (`experimental.sri`). Next's guide doesn't say it covers Next's own inline scripts, and I haven't tested it.
- Use a docs framework that emits no inline scripts. This reverses AD-012.

**Action:** The Architect decides. Until then, the CSP acceptance criteria and the definition-of-done CSP item stay open. Once decided, make `chart-gl-doc/scripts/verify-export.js` fail on inline scripts the policy doesn't allow. Today it only prints their count.

### 2. The docs moved to Vercel, and the specs and architecture were updated by the implementer, not by the Architect or Product Planner

On 2026-12-15 the user changed the docs host from Cloudflare to Vercel. The implementation follows the change:
- `chart-gl-doc/vercel.json` carries the team CSP and security headers, unchanged.
- There is no `public/_headers`.
- CI has no Cloudflare preview job, because Vercel's GitHub integration deploys previews (item 5).

At the user's request, I updated these documents to match:
- `docs/architecture/Architecture.md`: §5, §6, §11, §15, §16, §18, §19 and §21, plus AD-012, which is marked as revised. I also added two §20 rows: the CSP blocker from item 1, and how a release deploys production docs.
- `docs/architecture/diagrams.md`
- FEAT-001: requirements 12 and 29, the preview acceptance criteria, and §8, §12, §14, §16 and §20
- FEAT-015: its CSP criterion
- FEAT-036: requirements 5, 9 and 10, its dependencies, and a new §20 row on the production deploy trigger

Statuses are unchanged.

I replaced Cloudflare with Vercel and wrote only the consequences that follow directly from the new host. I decided nothing new. The team frontend-conventions skill still sets the CSP through Cloudflare `_headers`. It's team-wide, so I left it alone, and this project now deviates from it.

**Action:** The Architect reviews the revised AD-012 and the two new §20 questions. The Product Planner reviews the FEAT-001 and FEAT-036 wording. Whoever owns the frontend-conventions skill decides whether it should cover Vercel.

### 3. The Vercel configuration has never been deployed

`chart-gl-doc/vercel.json` follows Vercel's documented keys: `framework: null` serves the build as plain static files, and it also sets `buildCommand`, `outputDirectory`, `trailingSlash`, `git.deploymentEnabled` (off for `main`) and a `headers` rule on `/(.*)`. Nothing has been deployed. These points aren't stated in the Vercel pages I read, or follow only indirectly from them:
- Turning off deployments for `main` also stops production deployments. Vercel's docs say it stops deployments "upon commits" to the branch, but don't mention production.
- The `headers` rule applies to every file in the static output.
- The build command runs in `chart-gl-doc` and can build the sibling `chart-gl` package. Vercel's docs say commands can reach outside the Root Directory.
- The install covers the whole pnpm workspace.
- Vercel serves `404.html` for unknown paths and `dir/index.html` for `/dir/`.

The project settings that `vercel.json` can't hold are listed in the README:
- Root Directory
- Node.js 24, because Vercel defaults to a newer major
- Corepack, to pin pnpm
- Toolbar off
- Deployment Protection

**Action:** Maintainer, on the first deployment:
- Check that merging to `main` starts no deployment.
- Check the response headers on a page and on a JS file.
- Check that an unknown path returns the 404 page.
- Check that `/getting-started` redirects to `/getting-started/`.
- Check that the build log shows Node 24 and pnpm 10.22.0.

### 4. CI has never run

`.github/workflows/ci.yml` and `.github/actions/setup/action.yml` were checked for valid YAML and SHA-pinned actions only. There is no GitHub run. Each job's command passes locally on Windows with Node 24.14.1, but CI runs on `ubuntu-latest`. The five gates aren't yet required checks on `main`.

**Action:** Maintainer. On the first pull request, confirm all five jobs run. Then add `typecheck`, `lint`, `test`, `build-lib` and `build-docs` as required checks on `main`.

### 5. Preview deployments come from Vercel's GitHub integration, outside CI

According to Vercel's docs, the integration deploys every push to a pull request and comments the preview URL on it, which matches the acceptance criterion. Things to know:
- **Separate build:** Vercel builds the preview itself rather than deploying the output that CI's `build-docs` job checked. Both build the same commit with the same scripts, but a preview can exist for a commit whose CI build failed.
- **Fork pull requests:** these wait until a team member authorizes the deployment. The updated spec (§6, §14) now says so.
- **Public previews:** Standard Protection requires sign-in for previews but not for production. The pages I read don't say what a new project gets by default. The spec's open question on preview access is still open.
- **Vercel Toolbar:** it's on by default for previews and loads scripts from `vercel.live`. The team CSP blocks those scripts, so leaving the toolbar on adds console errors to every preview page.

**Action:** Maintainer applies the README's project settings, including the toolbar setting. Repository owner decides Deployment Protection for previews before the project is connected.

### 6. Framework chunks in the docs export still contain `console.error` and `console.warn` calls

`compiler.removeConsole` strips console calls from the docs' own code. A temporary `console.log` in the example didn't reach the output, and the example's chunk has none.

Six of the twelve JS files in `out/_next` still contain `console.error` or `console.warn` calls from Next.js, React and Headless UI, which Nextra depends on. Removing them would need a post-build pass over every chunk. That pass would also silence React's error reporting and change framework code that Next.js doesn't test that way.

**Action:** QA Review or the maintainer confirms that "no `console.*` calls remain in the emitted application scripts" means the docs' own code. If it means every script, decide on the post-build pass.

### 7. Docs search is off

`nextra({ search: false })` is set in `chart-gl-doc/next.config.ts`. Nextra's search is Pagefind, which loads its index through WebAssembly. The team CSP's `script-src 'self'` blocks WebAssembly unless the policy adds `'wasm-unsafe-eval'`.

**Action:** Decide with item 1 whether the docs need search. Turning it on needs `'wasm-unsafe-eval'` in the docs CSP and a Pagefind post-build step.

### 8. The docs use plain Tailwind, not dandy-ui

`chart-gl-doc` doesn't depend on dandy-ui. The one example styles itself with Tailwind classes. dandy-ui's base stylesheet sets the body font and colours outside any cascade layer and hides scrollbars globally. Nextra's theme CSS sits in cascade layers, so dandy-ui's rules would override the whole docs theme, not just the examples. FR 14 pre-approves this fallback.

**Action:** None for now. When an example needs a dandy-ui component, try importing that component's styles without the base stylesheet, and check that the docs theme is unaffected.

### 9. zod is pinned to `~4.3.6` under Nextra

`pnpm-workspace.yaml` overrides `zod` for `nextra` and `nextra-theme-docs`. With newer zod releases, the theme's `Layout` rejects its own props ("expected nonoptional, received undefined → at children"), and every page fails to prerender. I tested zod 4.3.6, which works, and 4.4.3 and later, which fail. I didn't test 4.4.0 to 4.4.2.

**Action:** On each Nextra upgrade, remove the override and run `pnpm build:docs`. Keep the override while the build still fails.

### 10. The npm name `chart-gl` appeared unclaimed on 2026-12-15

The npm registry returned 404 for `chart-gl`, `chartgl`, `chart.gl` and `chart_gl`. npm reserves a name only when it's published.

**Action:** Maintainer. Re-run `npm view chart-gl` before merge, which the spec's open question requires, and again before FEAT-036's first publish.

### 11. Package console diagnostics must be guarded by `process.env.NODE_ENV`

In `chart-gl/src`, a `console` call passes lint only inside `if (process.env.NODE_ENV !== 'production')` or after `process.env.NODE_ENV !== 'production' &&` (`lint/rules/no-unguarded-console.js`). FR 24 left the mechanism to the implementer.

Consumer bundlers replace that expression, so production builds drop the diagnostics, which is the convention React uses. I rejected a designated diagnostics module because it would still need the same check inside it.

The cost: in a browser without a bundler, `process` is undefined, and evaluating the guard throws.

**Action:** Whoever writes the first diagnostic, or the Architect, confirms the package targets bundled consumers only. Otherwise, guard with `typeof process !== 'undefined'` and extend the rule to accept it.

### 12. Relative imports in the package end in `.js`

`chart-gl/src` imports `./chart-gl.js` from `.ts` files, and the package compiles with `module` and `moduleResolution` set to `NodeNext`. The emitted `.d.ts` files keep these paths. Extensionless paths would break type resolution for consumers who use `NodeNext` or `Node16` resolution. Using `moduleResolution: bundler` with extensionless imports would work inside the repository but ship those broken declarations. This reads as unusual next to typical app code.

**Action:** None. It's documented in the README.

### 13. DOM tests run in happy-dom, not jsdom

The `dom` Vitest project uses happy-dom. jsdom 31 requires Node 24.15 or later, and this machine runs 24.14.1, which `.nvmrc` (`24`) allows. With `engineStrict`, installing jsdom fails there. Pinning an older jsdom was the alternative. FR 26 asks only for a DOM-capable environment.

**Action:** None, unless a later `core/` or `react/` test depends on jsdom-specific behaviour. Neither environment provides WebGL, so GPU tests need mocks either way.

### 14. MDX pages are only partly linted

ESLint sees an MDX page's `import`/`export` blocks and any body line that sets `dangerouslySetInnerHTML`, through the custom processor `lint/processors/mdx-esm.js`. Other JSX in page bodies isn't linted.

The `dangerouslySetInnerHTML` check is a text match. Inline code and fenced samples are exempt, but prose that writes `dangerouslySetInnerHTML=` outside backticks would be reported. eslint-plugin-mdx parses MDX fully, but it failed to install because one of its dependencies requires Node 24.15 or later.

**Action:** When the team's Node version is 24.15 or later, evaluate eslint-plugin-mdx as a replacement for the processor.

### 15. No committed docs page imports `chart-gl` yet

FR 2 and FR 15 were proven with temporary changes, all reverted:
- A page importing `chart-gl/src/index` failed the docs build with "Module not found".
- An example importing a missing export failed it with "Export … doesn't exist".
- Rendering `<ChartGL />` with a probe string under `pnpm dev` showed a package edit live in the docs.

Lint fixtures cover the import rule permanently. Nothing in the docs imports the package until a chart example lands.

**Action:** None. The first chart example (FEAT-010) exercises this path in CI.

### 16. Local Windows builds misplace Next's segment-prefetch files

On Windows, `next build` writes `__next.$oc$mdxPath/__PAGE__.txt` as a folder and a file, but the browser requests `__next.$oc$mdxPath.__PAGE__.txt`. So a locally built export returns 404 on those prefetch requests, and navigation falls back to the full payload.

The cause is in Next 16.5.2: `next/dist/esm/export/index.js` builds the name from `path.relative()`, which returns backslashes on Windows. On Linux, where CI and Vercel build, the name comes out flat. I read this in the code and didn't observe it in a Linux build.

**Action:** None while deployments are built on Vercel's Linux build machines. Recheck after Next upgrades.

### 17. Every docs page requests a missing `favicon.ico`

The site has no icon, so each page logs one 404 in the browser console. Anyone checking the preview console for CSP violations will see it too.

**Action:** Add `chart-gl-doc/app/icon.svg` when the project has a logo.

### 18. Docs pages have no "Edit this page" or feedback links

`app/layout.tsx` passes `editLink={null}` and `feedback={{ content: null }}`. Both links need the repository's public URL, which isn't known yet.

**Action:** Once the repository URL is public, set `docsRepositoryBase` on the `Layout` and remove those two props.
