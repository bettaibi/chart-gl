---
id: FEAT-009
title: ChartGL React component and imperative handle
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-009 — ChartGL React component and imperative handle

## 1. Summary

This feature delivers the package's single React export, `ChartGL`, and its imperative handle, `ChartGLHandle`. `ChartGL` mounts the framework-free chart core once per component instance. From then on it turns prop changes into the smallest native API calls, so a parent re-render with unchanged props does no chart work at all, and the WebGL context is never recreated. Streaming and other high-frequency work go through the handle, never through React. This is the product's main promise: React for configuration, the native API for the hot path.

## 2. User story

> As an **application developer**, I want to declare a chart with props and a `plugins` array, and stream data through a ref, so that I get idiomatic React configuration without my app's re-renders ever slowing down or resetting a chart with millions of points.

## 3. Context

- **Governing architecture:**
  - AD-003: mount once, diff props into native calls, stream through the handle;
  - Architecture §9: the `ChartGL` prop groups table, the imperative handle, events, errors;
  - §4: React isolation and React compatibility targets;
  - §5: the WebGL2 failure path;
  - §7: `react/` is the only place React is imported;
  - §14: React prop-diffing unit tests with WebGL stubbed;
  - §16: `'use client'` preserved in the published module.
- **This replaces legacy behaviour:**
  - `time-chart/chart/src/chart.tsx` creates the chart inside a `useEffect` whose dependency list includes `series`, `xDomain`, `yDomain`, `padding`, `xFormatter`, `groupLabels`, `rangeSelector`, `rangeHandle`, `grid` and more. Any change to any of them, including a new inline object or function on a parent re-render, **disposes the chart and creates a new one**, WebGL context included.
  - `time-chart/chart/src/nucleotide-chart.tsx` does the same with `data`, `letterColors`, `padding`, `tooltip`, `zoom` and others.
  - Both also listen to `window` `resize` instead of observing the host element.
  - Both are dropped (Architecture §7 extraction map) and replaced by `ChartGL`, which never remounts on a prop change. Resizing comes from the core's `ResizeObserver` (FEAT-004).
  - The legacy `chart-*-button.tsx` and `chart-series-selector.tsx` widgets are also dropped (Architecture §3). Their behaviour is reachable through this handle.
- **Builds on:**
  - FEAT-004: chart core, series registry, events, `update()`, `resize()`;
  - FEAT-005: runtime plugin add, remove and update, and `plugin(name)`;
  - FEAT-006: viewport API, `viewportchange`;
  - FEAT-007: `WEBGL2_UNAVAILABLE`, context events;
  - FEAT-008: `refreshTheme()`;
  - FEAT-002: data inputs accepted in the `series` prop.

## 5. Functional requirements

**Component and lifecycle**

1. `ChartGL` is a named export from the package root, declared as a function component with `interface` props (team conventions, Architecture §7). Its module begins with `'use client'`, which the build preserves (Architecture §16).
2. It renders exactly one host element. It accepts `className` and `style` for sizing, applied to that element. The chart fills the host element.
   - *Assumption:* the host defaults to 100% width and 100% height, as the legacy wrappers did.
   - In development, a host whose height is 0 at mount triggers a warning that explains the chart needs a sized container.
3. The chart core is created exactly once per mounted component instance, in a mount-only effect, and disposed on unmount (FEAT-004 dispose order). Under `StrictMode`'s development double-mount:
   - the first core is fully disposed (DOM, listeners, GPU context) before or when the second is created;
   - nothing leaks;
   - plugins are not installed twice on the surviving core.
4. Importing `ChartGL` in a Next.js server component, or in any server environment, doesn't touch `window` or `document` at module load. Server rendering outputs only the host element; the chart is created in the browser (Architecture §3, §4).
5. The WebGL context and the core live exactly as long as the component instance. No prop change causes a remount, a new core or a new context (§9).

**Prop groups** (Architecture §9 table)

6. **Plugins** are diffed against the previous render's `plugins` by plugin `name` and plugin type (the factory that made them):
   - added means install;
   - removed means dispose;
   - same name and type with shallow-equal options means nothing happens;
   - same name and type with changed options means `plugin.update(options)`, or a reinstall of that plugin alone if it has no `update`.
   
   An inline array such as `plugins={[lineChart(), chartZoom()]}` therefore does no work on re-render. Install and update go through FEAT-005's runtime plugin API.
7. **Series** are diffed against the previous render's `series` by series `id`:
   - added means the series is added;
   - removed means the series is removed, along with its store and GPU resources;
   - a change to style only (name, colour, visible) means a style update with no data work;
   - a different store, or a different array for any column, means that series' data is replaced, and only that series is re-uploaded.
   
   Data identity is compared on the store or on each column array, not on the object wrapping them. An inline `data: { x, y }` whose arrays haven't changed does no data work.
8. Diffs compare against the **previous props**, not the chart's live state. Changes made through the handle or by plugins aren't overwritten by a re-render whose props didn't change, for example:
   - points appended through the handle;
   - visibility toggled from the legend;
   - the viewport changed by zoom.
9. **Options** (padding, background, pixel ratio, initial viewport, `debugWebGL`, accessible name and description) are compared shallowly per option. A changed option is applied through the core's setter, followed by one `update()`. An inline options object with equal values does nothing.
10. **Callbacks** (`onReady`, `onError`, `onViewportChange`, `onHover`, `onSelect`) are held in refs. Changing a callback's identity never touches the chart, and the latest callback is always the one called.
11. A parent re-render with unchanged props does **no chart work**: no GL calls, no plugin install or update, no store operation, no redraw request (Architecture §4).

**Imperative handle**

12. A `ref` on `ChartGL` receives a `ChartGLHandle` once the chart is created. The same handle is passed to `onReady`. Before mount, during server rendering and after unmount, the ref is `null`.
13. The handle exposes the documented native API (§9). Each member forwards to the owning feature's core API with no extra React work:
    - `update()`;
    - `series(id)`, with append, prepend, replace, trim and style changes (FEAT-004 / FEAT-002);
    - `viewport`, with read, set domain, reset and set mode (FEAT-006);
    - `plugin(name)`, typed runtime-API access (FEAT-005);
    - `on` / `off`, typed events (FEAT-004);
    - `resize()` (FEAT-004);
    - `refreshTheme()` (FEAT-008).
14. Calling the handle never causes a React render of `ChartGL` or its parent.

**Callbacks and events**

15. Each callback is wired to a core event and called at most as often as that event fires. Event and callback pairs:
    - `onViewportChange` ← `viewportchange`, at most once per frame;
    - `onHover` ← `hover`, at most once per frame;
    - `onSelect` ← `select`, emitted by FEAT-024;
    - `onError` ← `error`.
    
    The library never stores these in React state (§9).
16. `onReady(handle)` is called once for each core created, after the initial plugins and series are installed.

**Errors and fallback**

17. A runtime failure (GPU, data size, a misconfiguration skipped in production) is delivered to `onError` as a `ChartGLError`. Without an `onError`, production builds stay silent: no console output.
18. A misconfiguration detectable at install throws in development builds during mount, so React error boundaries catch it (§9). Examples: duplicate plugin names, coordinate conflicts.
19. When the chart reports `WEBGL2_UNAVAILABLE` (FEAT-007):
    - `ChartGL` calls `onError`;
    - it renders developer-supplied fallback content inside the host element, in place of the chart surfaces;
    - it stops forwarding GPU work.
    
    *Assumption:* with no fallback supplied, the host stays empty.

**Accessibility (v1 baseline)**

20. `ChartGL` accepts an accessible name and an optional accessible description, exposed so assistive technology announces them for the chart.
21. The mechanism used to expose them must not hide the library's interactive controls from assistive technology. For example, legend toggles (FEAT-014) and range handles (FEAT-033) must stay in the accessibility tree and stay operable.
22. In development, a chart rendered without an accessible name triggers a warning.

**Compatibility**

23. The component works with React 18 and React 19. React and react-dom are peer dependencies `^18 || ^19` (Architecture §4, §16).

## 6. Acceptance criteria

**Happy path**
- **Given** `<ChartGL plugins={[lineChart(), chartZoom()]} series={[{ id: 'a', data: { x, y } }]} />` **When** it mounts in a browser **Then** one core is created and the series renders.
- **Given** a mounted ChartGL **When** its parent re-renders 100 times with inline `plugins={[lineChart(), chartZoom()]}` and inline `data: { x, y }` over the same arrays **Then**, verified with a stubbed core:
  - the core constructor has been called once;
  - zero plugin installs, updates or reinstalls happened after mount;
  - zero store operations happened;
  - zero redraw requests happened.
- **Given** a mounted chart **When** a plugin's options change from `{ lineWidth: 1 }` to `{ lineWidth: 2 }` **Then** that plugin's `update` is called once, and no other plugin is touched.
- **Given** a mounted chart **When** a plugin without `update` gets changed options **Then** only that plugin is disposed and reinstalled, and the WebGL context is the same object as before.
- **Given** a mounted chart **When** a plugin is removed from the array **Then** it is disposed and its DOM nodes and listeners are gone.
- **Given** a mounted chart **When** a new plugin is added to the array **Then** it is installed, and no other plugin is reinstalled.
- **Given** series `a` with `color: 'red'` **When** it re-renders with `color: 'blue'` and the same arrays **Then** a style update occurs and no data is replaced or uploaded.
- **Given** series `a` **When** it re-renders with a new `y` array **Then** only series `a` is replaced, and series `b` is untouched.
- **Given** a mounted chart **When** `ref.current.series('a').append(...)` and `ref.current.update()` are called **Then** the new points render on the next frame, and `ChartGL` does not re-render.
- **Given** points appended to series `a` through the handle **When** the parent re-renders with the same `series` prop **Then** the appended points are still present.
- **Given** a series hidden through the legend **When** the parent re-renders with unchanged `series` **Then** the series stays hidden.
- **Given** `onReady` **When** the chart mounts **Then** it is called once with a handle equal to `ref.current`.
- **Given** `onViewportChange` **When** the user zooms continuously for one second **Then** the callback fires at most once per frame, and `ChartGL` never re-renders because of it.
- **Given** a callback prop whose identity changes on every render **When** the parent re-renders **Then** the chart is untouched, and the next event calls the latest callback.
- **Given** an inline `padding={{ top: 10 }}` with equal values on every render **When** the parent re-renders **Then** no setter is called.
- **Given** `padding` changes from `{ top: 10 }` to `{ top: 30 }` **When** the parent re-renders **Then** the padding setter is called once, followed by one `update()`.

**Lifecycle**
- **Given** `<StrictMode>` in development **When** ChartGL mounts **Then**:
  - after the double mount exactly one live core and at most one live WebGL context exist;
  - the first core is disposed;
  - plugins are installed once on the surviving core.
- **Given** a mounted ChartGL **When** it unmounts **Then** the core is disposed (FEAT-004 / FEAT-007 dispose behaviour) and `ref.current` is `null`.
- **Given** a Next.js server component that imports `ChartGL` **When** the page renders on the server **Then** no `window` or `document` access error occurs, and the HTML contains only the host element.

**Validation**
- **Given** a development build **When** ChartGL mounts inside a container with zero height **Then** a development warning explains the chart needs a sized container.
- **Given** a development build **When** ChartGL renders without an accessible name **Then** a development warning is shown.
- **Given** a development build and two plugins with the same name **When** ChartGL mounts **Then** a `ChartGLError` with code `PLUGIN_NAME_CONFLICT` reaches the nearest error boundary.

**Accessibility**
- **Given** an accessible name "Training loss" and a description **When** the chart is inspected with the browser's accessibility tree **Then** the chart is announced with that name and description.
- **Given** a chart with `chartLegend` installed **When** the accessibility tree is inspected **Then** the legend toggles are present as operable controls, not hidden by the chart's accessible-name mechanism.

**Errors**
- **Given** a browser without WebGL2, a fallback supplied, and a GPU chart type **When** ChartGL mounts **Then** `onError` receives `WEBGL2_UNAVAILABLE` and the fallback content is visible inside the host.
- **Given** a production build, no `onError`, and a runtime GPU failure **When** it happens **Then** nothing is written to the console.

## 7. User experience

- **Developers:** they write one JSX element with plugins and series and stream through a ref.
- **End users:** the chart keeps its zoom, legend state and live data across host re-renders, and never flickers or resets because a parent component updated.
- **Assistive technology:** it announces the chart's name and description, and can reach the library's interactive controls.
- **Without WebGL2:** the host app's fallback content shows where the chart would be.

## 8. Frontend scope

All of this is client-side library code, implemented by the Frontend Expert.

- **`chart-gl/src/react/`** (the only place React is imported):
  - the `ChartGL` component and the `'use client'` module;
  - the host element, sizing pass-through and the zero-height development warning;
  - the mount-only lifecycle and StrictMode safety;
  - plugin, series and option diffing against previous props;
  - callback refs and event wiring;
  - the handle, through the ref and `onReady`;
  - fallback rendering on `WEBGL2_UNAVAILABLE`;
  - the accessible name and description, and the development warning.
- **Package root:** export `ChartGL`, the `ChartGLHandle` type and the props type from `index.ts`.
- **Unit tests are mandatory (AD-011, Architecture §14):**
  - prop diffing for every group, with a stubbed core and stubbed WebGL;
  - the "unchanged props means zero chart work" guarantee;
  - diffs against previous props, not chart state;
  - StrictMode double-mount;
  - unmount and dispose;
  - callback identity changes;
  - the fallback path;
  - development warnings.
  
  These tests run against both React 18 and React 19. Adding that version matrix to CI is part of this feature.
- **Type tests:** `ChartGLHandle` members, props types, and `plugin(name)` typing as exposed through the handle.
- **TSDoc** on every exported member.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **`ChartGL` props:**

  | Group | Props |
  |---|---|
  | Plugins | `plugins` (array; optional, defaults to none) |
  | Series | `series` (array of `{ id, name?, color?, visible?, data }`; optional, so a chart can be filled entirely through the handle) |
  | Options | padding, background, pixel ratio, initial viewport, `debugWebGL`, accessible name and description |
  | Callbacks | `onReady(handle)`, `onError(error)`, `onViewportChange(state)`, `onHover(hits)`, `onSelect(selection)` |
  | Fallback | content shown when WebGL2 is unavailable |
  | Host | `className`, `style` |
  | Ref | `ref` → `ChartGLHandle` |

  Final prop names for options, accessible name and fallback are the implementer's call.
- **`ChartGLHandle`:** `update()`, `series(id)`, `viewport`, `plugin(name)`, `on`, `off`, `resize()`, `refreshTheme()`, as named in Architecture §9. Members forward to the core APIs owned by FEAT-004/005/006/008.
- **Events surfaced as callbacks:** `viewportchange`, `hover`, `select`, `error`.
- **Errors:** delivered as `ChartGLError` (FEAT-002 introduces it; codes per Architecture §9).

## 12. Security requirements

- The accessible name, description and series names are consumer-supplied strings. They reach the DOM as text or attribute values only, never as HTML (Architecture §11).
- Fallback content is a React node rendered by React. The library never injects it as an HTML string.
- No unconditional console output; development warnings are wrapped in `process.env.NODE_ENV !== 'production'` checks (Architecture §11).

## 13. Performance requirements

- A parent re-render with unchanged props performs no chart work. A changed prop performs only the minimal native API update, and the WebGL context is never recreated (Architecture §4 React isolation).
- Streaming through the handle costs no React render (Architecture §4 streaming).
- The diff costs a shallow comparison per plugin, series and option: proportional to the number of props, never to data size.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| WebGL2 unavailable | `onError(WEBGL2_UNAVAILABLE)`; the fallback content is shown |
| Misconfiguration at install, in development (duplicate names, coordinate conflict) | Throws during mount, so error boundaries catch it |
| The same misconfiguration in production | The offending plugin is skipped and `onError` is called; the chart renders the rest |
| Runtime GPU or data-size failure | `onError` with the code; the chart stays in a defined state |
| Handle used after unmount | `ref.current` is `null`. A retained handle follows the core's after-dispose rule (FEAT-004): a development error, nothing done |
| Zero-height host | Development warning; the chart renders nothing visible until sized, then renders through `ResizeObserver` |

## 15. Edge cases

- The `series` prop is omitted and all data arrives through the handle.
- A series `id` is renamed between renders: treated as one removal and one addition.
- Two series with the same `id` in the prop: handled by FEAT-004's duplicate-id rule.
- Plugins reordered without other changes: open question 3.
- The initial-viewport option changes after mount: open question 2.
- A conditionally rendered `ChartGL` toggled quickly between mounted and unmounted: each mount is a full create, each unmount a full dispose, with no leaks.
- Many `ChartGL` instances on one page: each owns its own core. GPU charts beyond the browser's context cap rely on FEAT-007 recovery (AD-008).

## 16. Dependencies

- **FEAT-004** — hard. Core creation and dispose, the series registry, `update()`, `resize()` and events back the component and the handle.
- **FEAT-005** — hard. Plugin diffing uses the runtime install, update and dispose API, and `plugin(name)` comes from the plugin host.
- **FEAT-006** — hard. The handle's `viewport` and `onViewportChange` forward to the viewport.
- **FEAT-007** — hard. `WEBGL2_UNAVAILABLE` drives the fallback, and context-loss errors reach `onError`.
- **FEAT-008** — hard. The handle exposes `refreshTheme()`.
- **FEAT-002** — hard. The `series` prop accepts stores, typed columns and `{x, y}[]` through the data layer's constructors and adapter.
- **FEAT-001** — hard. The workspace, build (`'use client'` preservation), CI and test setup.
- **Consumers:** every chart-type and plugin feature's docs example renders through `ChartGL`. FEAT-024 emits the `select` event behind `onSelect`.

## 17. Out of scope

- Any built-in toolbar, reset or fullscreen button, or series picker (Architecture §3). The docs show how to build them with the handle (FEAT-015).
- A non-React entry point (Architecture §3).
- Server-side rendering of chart content (Architecture §3).
- Keyboard navigation of data points and data-table fallbacks (accessibility baseline).
- Narrative documentation of the React and imperative contract: the Concepts page is owned by FEAT-015.
- The events' own semantics: FEAT-004, 005, 006 and 024.

## 18. Test scenarios

- Prop-diff matrix per group: add, remove, change and unchanged-but-new-identity, for plugins, series, options and callbacks.
- A render-counter test: 1,000 handle appends cause 0 renders of `ChartGL` and its parent.
- Previous-props semantics: handle appends, legend toggles and zoom state all survive unchanged re-renders.
- StrictMode mount, unmount and remount without leaked cores, contexts or listeners.
- SSR import and render in a Next.js server component (through the docs build).
- The fallback path with a stubbed missing WebGL2.
- The development-throw versus production-report paths for duplicate plugin names.
- Accessibility tree inspection: name and description announced; legend toggles reachable.
- React 18 and React 19 runs of the whole unit suite.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied
- [ ] Unit tests for prop diffing, isolation, lifecycle, StrictMode, fallback and warnings, passing on React 18 and 19 in CI (AD-011, Architecture §14)
- [ ] Type tests for `ChartGLHandle` and props
- [ ] TSDoc on `ChartGL`, its props and every handle member, appearing in the generated API reference. The narrative Concepts page is owned by FEAT-015
- [ ] `'use client'` present in the built output; the server-component import check passes in the docs build
- [ ] React imported only in `react/`; import-boundary lint passes (Architecture §7)
- [ ] Everything created is released on unmount; no leaks under StrictMode
- [ ] Accessible name and description verified with a browser's accessibility tree (accessibility baseline)
- [ ] Development warnings stripped from production builds; no unconditional console output

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| 1. Shape of the fallback API: a fallback node prop, a render prop that receives the error, or both? And should there be default fallback content when none is supplied? | No. The implementer chooses and documents it; until decided the host stays empty | User / implementer |
| 2. If the initial-viewport option changes after mount, should it be ignored, since it's an *initial* value, or applied as a viewport request? | No. Treat it as used at mount and on reset only, and document that | User |
| 3. ~~If plugins are reordered with no other change, does draw order update?~~ Resolved during the set-level review: FEAT-005 FR-15 makes draw order follow the new order without reinstalling any plugin. | No | Resolved — FEAT-005 |
| 4. Should `onHover` be throttled beyond the per-frame coalescing the core already does? | No. Per-frame coalescing only | User |
| 5. Function-valued plugin options, such as an inline `chartRangeHandle({ onRangeChange: () => … })`, are a new reference on every render. Under shallow option comparison they would trigger `update(options)` on every parent re-render, which breaks this feature's isolation criterion (Architecture §4). FEAT-005 §20 owns the question: compare functions by reference, or forward the latest function without counting it as a change, the way `ChartGL` holds its own callbacks in refs. | Yes for the isolation acceptance criterion with inline callbacks; no for the rest of the feature | Architect, via FEAT-005 §20 |
