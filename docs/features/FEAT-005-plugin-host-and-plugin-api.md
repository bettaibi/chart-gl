---
id: FEAT-005
title: Plugin host and plugin API
status: done
implementation:
  frontend: required
  backend: not-required
---

# FEAT-005 — Plugin host and plugin API

## 1. Summary

This feature makes "everything is a plugin" real. A chart installs the plugins it's given, in array order, and gives each one the same `PluginContext` that third-party plugin authors get. It releases every subscription a plugin made when that plugin goes away, and reconciles a new plugin array against the installed one without disturbing the plugins that didn't change. It also defines the two contracts that keep tooltip, crosshair and legend generic, `hitTest` and `legendItems`, and runs the hover pipeline that turns pointer movement into `hover` events. Built-in charts and plugins reach the core only through this surface, so the built-ins become the test suite for the extension API (AD-004).

## 2. User story

> As an **application developer**, I want to write my own plugin against the same API the built-in plugins use, and pass it in the same `plugins` array, so that I can add chart behaviour or a new chart type without forking the library or reaching into its internals.

## 3. Context

- **Refactor and rewrite** of legacy code (Architecture §7 extraction map):
  - `time-chart/chart/src/plugins/index.ts` defines a plugin as `{ apply(chart) → state }`, keyed by name in a record. Plugins reach into `chart.options`, `chart.model` and each other (AD-004, Context). This becomes an array of named definitions with an `install(ctx)` contract.
  - `time-chart/chart/src/core/index.ts` installs plugins from `options.plugins` and exposes `chart.plugins[name]`. This becomes `plugin(name)`.
  - `time-chart/chart/src/core/nearestPoint.ts` → `hitTest` contract (Rewrite). Legacy hover is mousemove/mouseleave on the content-box detector. It re-evaluates on every model update, not only on pointer movement, and drops points whose pixel position falls outside the canvas. Both behaviours carry over into the hover pipeline.
- Governing sections:
  - Architecture §7 — `core/plugin-api` is the only core module charts and plugins may import; cross-plugin needs go through core-defined contracts.
  - Architecture §8 — Plugin entity; Chart-type plugin definition.
  - Architecture §9 — Plugin contract; `ChartGL` props, "Plugins" row; Events; Errors.
  - AD-003 — plugin identity is name + type; built-ins should implement a cheap `update(options)`.
  - AD-004.
- Code lives in `chart-gl/src/core/`. `core/plugin-api.ts` is the public authoring surface (Architecture §7).
- **Neighbours:**
  - FEAT-004 provides the host, layers, render loop, series registry and events this feature hooks into;
  - FEAT-006 adds the viewport and scales to the context and checks `supportedCoordinates`;
  - FEAT-007 adds GPU access to the context;
  - FEAT-008 adds the theme;
  - FEAT-009 calls this feature's reconcile operation when the `plugins` prop changes.

## 5. Functional requirements

**Plugin definitions**

1. A plugin definition has:
   - a `name`, unique per chart;
   - a `kind`: `chart-type`, `interaction` or `decoration`;
   - `supportedCoordinates`: the coordinate systems it works in;
   - `install(ctx)`.

   Installing returns an instance with optional `update(options)`, optional `dispose()` and an optional public `api` (Architecture §9, Plugin contract).
2. A plugin factory returns a plain definition and does no work, touches no DOM and allocates no GPU resources until a chart installs it (Architecture §9, Naming).
3. Every built-in factory documents a default name, which an option can override. Two plugins of the same type in one chart need distinct names (AD-003, Consequences). The convention for default names is the implementer's call and is documented.
4. One definition object can be installed into several charts. Each installation is an independent instance, and the definition stays the caller's (Architecture §8, Relationships).

**Installation, order and identity**

5. At chart creation, plugins are installed in array order. Array order is also draw order within each layer: SVG overlay content, HTML overlay content and GPU draws (Architecture §9).
6. Each installed plugin gets its own D3-selectable SVG group and its own HTML overlay container. Both are ordered by the plugin's array position.
7. Two plugins with the same name in one array are a misconfiguration, reported as `ChartGLError('PLUGIN_NAME_CONFLICT')`:
   - development builds: thrown at install;
   - production builds: the later plugin is skipped and the error is reported through the `error` event (Architecture §9, Errors).
8. A plugin of kind `chart-type` that doesn't implement both `hitTest` and `legendItems` is a misconfiguration with the same development/production handling. It uses a provisional new code, `INVALID_PLUGIN`.
9. If a plugin's `install` throws:
   - development builds: the error propagates;
   - production builds: the plugin is skipped, anything it registered before throwing is released, the error is reported through the `error` event, and the other plugins work normally.

**Plugin context**

10. `ctx` (the `PluginContext`, from `core/plugin-api`) gives a plugin:
    - subscriptions to the core signals `frame`, `resize`, `viewport`, `data` (including style changes) and `dispose`;
    - its SVG group and HTML container;
    - the event surface;
    - read access to the series list, each series' style and store;
    - a way to request an update and a way to report an error;
    - the chart's coordinate system.

    FEAT-006 adds the viewport and its scales, FEAT-007 adds GPU access and FEAT-008 adds the theme, all through this same context (Architecture §9).
11. `ctx` provides an `AbortSignal` tied to the plugin's lifetime. Every subscription made through `ctx` is released automatically when the plugin is disposed. DOM listeners a plugin registers with that signal are released too, so a plugin can't leak listeners by forgetting to unsubscribe (Architecture §9).
12. When a plugin is disposed:
    1. its `dispose()` runs;
    2. its signal is aborted;
    3. its SVG group and HTML container are removed with everything in them.

    Steps 2 and 3 happen even if its `dispose()` throws.
13. The context is the only route from a plugin to the core. Nothing outside `core/plugin-api` is needed to write any built-in plugin. A capability a built-in needs is added to the plugin API, not reached around (AD-004).

**Runtime reconciliation**

14. Given a new plugin array, the chart reconciles it against the installed plugins by name and type (Architecture §9, "Plugins" row):
    - a name not installed → install it;
    - an installed name no longer present → dispose it;
    - same name and type, options shallow-equal → nothing;
    - same name and type, options changed → `update(options)` if the plugin implements it, otherwise dispose and reinstall that plugin only, at the same position;
    - same name, different type → dispose the old plugin and install the new one at that position.
15. If the reconciled array changes plugin order, draw order follows the new order. Plugins that didn't otherwise change are not reinstalled.
16. Reconciling an array whose plugins are all unchanged does no plugin work at all: no install, dispose, update, DOM change or frame. Inline arrays like `plugins={[lineChart(), chartZoom()]}` are therefore safe (Architecture §9).
17. `plugin(name)` returns the runtime `api` of the installed plugin with that name, or `undefined` if none is installed. Its return type is the api type of the plugin with that name in the chart's plugin list (Architecture §9, Imperative handle).

**Contracts**

18. Chart-type plugins implement `hitTest(pointer) → hits`. Each hit identifies:
    - the chart-type plugin;
    - the series id;
    - the item (point index, or category, slice or cell index);
    - the item's data-space values;
    - its screen position;
    - its distance from the pointer in pixels.

    The contract's TSDoc requires hits to exclude invisible series and items (Architecture §9; §10, Per-point metadata).
19. Chart-type plugins implement `legendItems() → items`. Each item has an id, a label, a colour, its visibility, and an action that toggles it, for series or for categories within a series. A chart-type plugin can signal that its items changed, and legend consumers can subscribe to that signal (Architecture §9).
20. The core aggregates both contracts across all installed chart-type plugins in plugin order. Consumers such as tooltip, crosshair and legend read the aggregate and never import a chart-type plugin (Architecture §7).

**Hover pipeline**

21. Pointer movement over the event surface, of any pointer type, is coalesced to at most one hit-test pass per frame. The core then queries `hitTest` on every chart-type plugin and emits a `hover` event carrying:
    - the pointer position in plot-area pixels;
    - the aggregated hits.
22. The core drops hits whose screen position falls outside the plot area. This was the legacy `nearestPoint` behaviour.
23. While the pointer stays over the plot area, the hit test re-runs on frames where data or the viewport changed. A tooltip therefore stays correct when the chart zooms or streams under a stationary pointer, as legacy `NearestPointModel.adjustPoints` did on `model.updated`.
24. When the pointer leaves the event surface, or the pointer is cancelled, exactly one `hover` event with no hits is emitted.
25. With no chart-type plugin installed, pointer movement produces `hover` events with no hits.
26. Hover and hit-test work never passes through React state (Architecture §9, Events; AD-003).

**Series assignment**

*Added during the set-level review.* The architecture allows several Cartesian chart-type plugins in one chart (Architecture §9, Coordinates), for example `lineChart` and `areaChart`. Without one shared rule, each chart type would decide on its own which series it draws. This feature owns the rule; every chart-type spec (FEAT-010, FEAT-017 to FEAT-030) defers to it.

- **26a.** *Assumption, pending decision (§20):* by default, a chart-type plugin draws every series whose store it accepts. What it accepts is defined in its own spec: the store kind and required columns. Every built-in chart-type factory also accepts an option restricting it to a list of series ids.
- **26b.** A series that more than one chart-type plugin accepts, with neither restricted, is drawn by each of them. In development builds this is reported with a warning that names the series and the plugins; the host app resolves it with the restricting option.
- **26c.** `legendItems` and `hitTest` cover only the series a plugin draws. A series drawn by two plugins appears once per plugin.

**Pointer gestures**

*Added during the set-level review.* Several built-in drag plugins share the event surface: `chartPan` (FEAT-012), `chartRangeSelector` (FEAT-032), `chartSelectZoom` (FEAT-035) and `chartSelect` (FEAT-024). Plugins can't import each other (Architecture §7), so none of them can keep its gestures apart from the others on its own. Per AD-004, the core supplies the capability.

27. A plugin can claim a pointer gesture through `ctx` when the gesture starts. A gesture is one pointer's sequence on the event surface from pointer-down to pointer-up or pointer-cancel. Once a gesture is claimed:
    - its remaining move, up and cancel events reach only the claiming plugin;
    - any other plugin can tell that the gesture is claimed.
28. A starting gesture is offered to plugins one at a time. The first plugin whose activation condition matches claims it; a plugin whose condition doesn't match never claims. The activation condition is the pointer button, modifier keys and pointer type, and each plugin defines its own.
    - *Assumption:* plugins are offered the gesture in reverse array order, so the plugin drawn on top is asked first, mirroring draw order (FR-5). To be confirmed (§20).
29. A claim is released on pointer-up, on pointer-cancel, or when the claiming plugin is disposed mid-gesture. In the last case no further events of that gesture reach any plugin. The next pointer-down is offered afresh.
30. This feature owns only the claiming mechanism. Each drag plugin's default activation condition is owned by that plugin's feature, and those defaults must not overlap with `chartPan`'s (FEAT-012).

**Coordinates**

31. Each definition declares `supportedCoordinates`. Deriving the chart's coordinate system and checking compatibility at install belong to FEAT-006. This feature carries the declaration and runs that check at install time.

## 6. Acceptance criteria

**Happy path**
- **Given** a factory call such as `chartX()` **When** it returns **Then** no DOM node, listener or GPU resource has been created.
- **Given** plugins [A, B, C] **When** the chart is created **Then** they install in order A, B, C, and their SVG groups appear in that DOM order.
- **Given** an installed plugin with an `api` **When** `plugin(<its name>)` is called **Then** that api is returned. **When** `plugin('missing')` is called **Then** `undefined` is returned.
- **Given** a type test with a plugin list containing a plugin named `'zoom'` whose api type is `ZoomApi` **When** `plugin('zoom')` is typed **Then** its return type is `ZoomApi | undefined`.
- **Given** one definition object **When** it's installed into two charts **Then** each chart gets an independent instance, and disposing one chart doesn't affect the other.

**Automatic release**
- **Given** a plugin that subscribes to `frame` through `ctx` and adds a `pointermove` listener on the event surface with `ctx`'s signal, and never unsubscribes **When** the plugin is removed from the array **Then** neither callback is invoked again.
- **Given** a plugin whose `dispose()` throws **When** it's removed **Then** its subscriptions are still released and its SVG group and HTML container are still removed.

**Reconciliation**
- **Given** installed [A, B] **When** the array is reconciled to new definitions of A and B with shallow-equal options **Then** no install, dispose, update, DOM change or frame happens.
- **Given** installed [A, B] **When** reconciled to [A, B, C] **Then** only C is installed.
- **Given** installed [A, B, C] **When** reconciled to [A, C] **Then** only B is disposed.
- **Given** an installed plugin that implements `update` **When** it's reconciled with changed options **Then** `update(newOptions)` is called once and the plugin is not reinstalled.
- **Given** an installed plugin without `update` **When** it's reconciled with changed options **Then** that plugin alone is disposed and reinstalled at the same position, and the others are untouched.
- **Given** installed [A, B] **When** reconciled to [B, A] **Then** draw order becomes B, A, and neither plugin is reinstalled.
- **Given** an installed plugin named `p` of one type **When** reconciled to a plugin named `p` of a different type **Then** the old one is disposed and the new one installed at the same position.

**Contracts and hover**
- **Given** two chart-type plugins that each return one hit **When** the pointer moves over the plot area **Then** one `hover` event is emitted for that frame, carrying both hits in plugin order and the pointer position.
- **Given** 20 pointer moves within one frame **When** the frame runs **Then** `hitTest` is called once per chart-type plugin and one `hover` event is emitted.
- **Given** a hit whose screen position is outside the plot area **When** hover is computed **Then** that hit is not in the `hover` payload.
- **Given** a stationary pointer over the plot area **When** data is appended or the viewport changes and a frame runs **Then** hit-testing re-runs and a new `hover` event is emitted.
- **Given** the pointer over the plot area **When** it leaves the event surface **Then** exactly one `hover` event with no hits is emitted.
- **Given** a chart with no chart-type plugin **When** the pointer moves **Then** `hover` events carry no hits.
- **Given** two chart-type plugins **When** the aggregate legend items are read **Then** the first plugin's items precede the second's.
- **Given** a chart-type plugin signals that its legend items changed **When** a consumer is subscribed to that signal **Then** the consumer is notified.

**Pointer gestures**
- **Given** plugin P1 that activates on a plain left-drag and plugin P2 that activates on a Shift+left-drag **When** the user Shift+left-drags **Then** only P2 receives that gesture's move and up events.
- **Given** two plugins whose activation conditions both match a gesture **When** the gesture starts **Then** exactly one of them claims it: the one offered first under FR-28. The other receives none of its events.
- **Given** a gesture that no plugin's condition matches **When** the pointer moves with the button held **Then** no plugin receives it as a drag. Hover still works.
- **Given** a plugin that has claimed a gesture **When** it's disposed before pointer-up **Then** no plugin receives the rest of that gesture, and the next pointer-down is offered to the remaining plugins.

**Validation and errors**
- **Given** a development build and two plugins named `zoom` **When** the chart is created **Then** `ChartGLError('PLUGIN_NAME_CONFLICT')` is thrown.
- **Given** a production build and two plugins named `zoom` **When** the chart is created **Then** the second is skipped, the first works, and an `error` event carries `PLUGIN_NAME_CONFLICT`.
- **Given** a development build and a `chart-type` plugin without `legendItems` **When** it's installed **Then** `ChartGLError('INVALID_PLUGIN')` is thrown.
- **Given** a production build and a plugin whose `install` throws **When** the chart is created **Then** the other plugins install and work, the failing plugin left nothing registered, and an `error` event is emitted.

## 7. Developer experience

- A plugin author writes against one documented surface. It's the same one the built-in `chartZoom`, `lineChart` and the rest use.
- Forgetting to unsubscribe can't leak: anything registered through `ctx` or with its signal goes away with the plugin.
- The guide "Writing a custom plugin" and the Concepts page on plugins are owned by FEAT-015.

## 8. Frontend scope

All of this feature is client-side library code, implemented by the Frontend Expert.

- `chart-gl/src/core/`:
  - the plugin host: install, order, unique names, kinds, the chart-type contract check, install-failure handling, dispose with automatic release;
  - reconciliation by name and type, with `update` versus reinstall and order changes;
  - `plugin(name)`;
  - per-plugin SVG group and HTML container;
  - aggregation of `hitTest` and `legendItems`;
  - the legend-items-changed signal;
  - the hover pipeline and the `hover` event.
- `chart-gl/src/core/plugin-api.ts`: the public authoring surface. It contains `PluginContext`, the plugin definition and instance types, and the hit and legend-item types. FEAT-006, 007 and 008 extend it.
- Public exports from `chart-gl/src/index.ts`: the plugin-authoring types (`ChartGLPlugin`, `PluginContext`, contract types) (Architecture §9, Surface).
- `ChartGLError` gains the provisional code `INVALID_PLUGIN`.
- TSDoc on every exported type, including the contract rules: hits exclude invisible items; factories do no work before install. The narrative Concepts page and custom-plugin guide are FEAT-015's.
- **Unit tests (Vitest, DOM environment), required by AD-011:**
  - install order and DOM order;
  - name conflicts in both build modes;
  - chart-type contract check;
  - install failure;
  - every reconciliation case including reorder and type change;
  - zero work for unchanged arrays;
  - disposal and listener release, including when `dispose()` throws;
  - `plugin(name)`;
  - hover coalescing, re-run on data/viewport change, leave event, out-of-plot filtering, no chart-type plugins;
  - gesture claiming: offer order, exclusivity, unmatched gestures, release on up, on cancel and on dispose mid-gesture;
  - series assignment: default acceptance, the restricting option, the development warning for doubly drawn series.
- **Type tests (`expectTypeOf`):** `plugin(name)` return types; plugin definition and context types.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

| Export / capability | Behaviour |
|---|---|
| `ChartGLPlugin` (definition type) | `{ name, kind, supportedCoordinates, install(ctx) }` → instance `{ update?, dispose?, api? }` |
| `PluginContext` | Core signals with automatic release, an `AbortSignal`, the plugin's own SVG group and HTML container, the event surface, series read access, update request, error reporting, coordinate system. Extended by FEAT-006 (viewport, scales), FEAT-007 (GPU access) and FEAT-008 (theme) |
| Hit type | Chart-type plugin, series id, item index, data-space values, screen position, pixel distance |
| Legend item type | Id, label, colour, visible, toggle action |
| `plugin(name)` | Typed runtime api access. Exposed on the handle by FEAT-009 |
| `hover` event | Pointer position in plot-area pixels plus aggregated hits; no hits on leave. Surfaced as `onHover` by FEAT-009 |
| Reconcile operation | Applies a new plugin array by name and type. Used by FEAT-009, not intended for host apps directly |
| Gesture claiming (on `ctx`) | A plugin claims a starting pointer gesture whose button, modifiers and pointer type match its activation condition. It then receives the gesture's events exclusively until up, cancel or its own dispose (FR-27–30). Not yet listed in Architecture §9 |
| Error codes | `PLUGIN_NAME_CONFLICT` (Architecture §9), `INVALID_PLUGIN` (provisional) |

Exact identifiers, apart from those Architecture names (`ChartGLPlugin`, `PluginContext`, `hitTest`, `legendItems`, `install`, `update`, `dispose`, `api`, `plugin(name)`), are the implementer's call.

## 12. Security requirements

- The plugin context gives no plugin an HTML-string sink. The SVG group and HTML container are DOM nodes. Plugins that render consumer strings must use `textContent` or D3 `.text()`; this is documented in the plugin-authoring TSDoc (Architecture §11).
- Error payloads identify the plugin by name and never include data values (Architecture §15).
- Listener release through the abort signal prevents leaked handlers from keeping disposed charts, and their data, alive.

## 13. Performance requirements

- Hit-testing runs at most once per frame, however many pointer events arrive (Architecture §12, Hit-testing: hover must stay within the frame budget).
- Reconciling an unchanged plugin array does no chart work (Architecture §4, React isolation).

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Duplicate plugin name | Development: throw `PLUGIN_NAME_CONFLICT`. Production: skip the later plugin, report through `error` |
| Chart-type plugin missing a contract method | Development: throw `INVALID_PLUGIN`. Production: skip it, report |
| `install` throws | Development: propagate. Production: skip the plugin, release what it registered, report |
| `dispose()` throws | Subscriptions and DOM containers are still released. The error is reported |
| A plugin's frame hook throws | Reported through `error`. Whether the plugin is disabled is an open question |
| `plugin(name)` for an unknown name | Returns `undefined`, no error |

## 15. Edge cases

- Reconciling while a frame is pending: the frame runs once, with the reconciled set.
- Removing the last chart-type plugin: hover keeps emitting events with no hits, and legend aggregation returns no items.
- A plugin added at runtime between existing ones is drawn between them.
- Reconciliation when the same definition object is reused: identity is name + type plus shallow option equality, not object identity.
- Pointer events with touch input reach the hover pipeline the same way as mouse input.

## 16. Dependencies

- **FEAT-004** — hard. The plugin host hooks into its render loop, layers, event surface, series registry and event mechanism.
- **FEAT-002** — hard, transitively. `ChartGLError` and the store types appear in the context.

## 17. Out of scope

- Viewport and scales in the context, the coordinate-system derivation and the `supportedCoordinates` compatibility check (FEAT-006).
- GPU access through the context (FEAT-007). Theme access (FEAT-008).
- Diffing the React `plugins` prop and calling reconcile (FEAT-009).
- Any built-in plugin or chart type. Region-based hit-testing (`hitTestRegion`) for point selection (FEAT-024, pending the Architect).
- Each drag plugin's default activation gesture (FEAT-012, FEAT-024, FEAT-032, FEAT-035). This feature supplies only the claiming mechanism (FR-27–30).

## 18. Test scenarios

- Install order, DOM order and draw-order hooks for three plugins.
- Name conflict and missing-contract misconfiguration in development and production modes.
- Install throwing midway: nothing registered remains.
- Every reconciliation case: add, remove, unchanged, update, reinstall without `update`, reorder, type change at the same name.
- Automatic release of `ctx` subscriptions and signal-bound DOM listeners. `dispose()` throwing.
- `plugin(name)` at runtime and at type level.
- Hover: coalescing, re-run on data/viewport change, leave event, out-of-plot filtering, no chart-type plugins, touch pointers.
- Legend aggregation order and the items-changed signal.

## 19. Definition of done

- [ ] Functional requirements 1–31 implemented
- [ ] Acceptance criteria all satisfied
- [ ] Unit tests and type tests written and passing in CI (AD-011)
- [ ] `core/plugin-api` is the only module charts and plugins need. The lint boundary from FEAT-001 passes
- [ ] TSDoc on every exported type, including the contract rules and the text-only rendering rule
- [ ] Everything a plugin registers is released on its dispose
- [ ] No unconditional console output; no data values in error messages

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| A plugin that throws in a frame hook: disable it after the first error, or keep calling it each frame and report only once? | No. It's reported through `error` either way. The implementer documents the choice | User |
| Function-valued options, such as an inline `onRangeChange` callback in `chartRangeHandle({...})`, are a new reference on every React render. A shallow comparison then calls `update(options)` on every parent re-render, which conflicts with "no chart work on unchanged props" (Architecture §4). Should function-valued options be compared by reference, or always forwarded as "latest" without counting as a change, the way `ChartGL` holds its own callbacks in refs? | No for this feature; it affects FEAT-009's isolation criterion | Architect (Architecture §9 "Plugins" row), with FEAT-009 |
| The convention for built-in default plugin names (for example the module name `chart-zoom` or the factory name `chartZoom`) | No. The implementer chooses and documents it | Implementer |
| Is `INVALID_PLUGIN` the right new code? | No | Implementer proposes it; Architect confirms in Architecture §9 |
| Series assignment (FR-26a–c): by default a chart-type plugin draws every series it accepts, with an option to restrict it to series ids. The alternative is a per-series field naming the chart-type plugin that draws it, which changes the series definition. Which rule? | No. Charts with a single chart type, the common case, behave the same either way. Decide before a second Cartesian chart type (FEAT-017) lands | User, then Architect (Architecture §9 series and plugin contract) |
| Gesture claiming (FR-27–30) is a plugin-API capability that Architecture §9 doesn't list. It follows AD-004's rule that capabilities built-ins need are added to the plugin API. Should §9 record it? Is "reverse array order, top-most first" the right offer order? | No. The mechanism can be built now; the order is an assumption until confirmed | Architect (Architecture §9, Plugin contract) |
