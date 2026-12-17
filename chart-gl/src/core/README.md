# core/

The chart core: host and shadow root, layers, render loop, viewport, scales, plugin host, events, theme and errors. `core/plugin-api.ts` is its public surface for charts, plugins and renderers.

- May import: `core/`, `data/`, `gl/`, D3 modules.
- Must not import: `renderers/`, `charts/`, `plugins/`, `react/`, React.

Enforced by lint (`lint/config.js`). See Architecture §7.
