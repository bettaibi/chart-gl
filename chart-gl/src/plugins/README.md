# plugins/

One interaction or decoration plugin per folder (`chart-zoom/`, `chart-tooltip/`, …). Each folder's `index.ts` is its only entry point.

- May import: its own folder, `core/plugin-api`, `data/`, D3 modules.
- Must not import: other `plugins/*`, `charts/*`, `renderers/`, `react/`, React, other `core/` modules.

Enforced by lint (`lint/config.js`). See Architecture §7 and AD-004.
