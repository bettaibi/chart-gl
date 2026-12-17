# charts/

One chart-type plugin per folder (`line-chart/`, `bar-chart/`, …). Each folder's `index.ts` is its only entry point.

- May import: its own folder, `core/plugin-api`, `renderers/`, `transforms/`, `data/`, D3 modules.
- Must not import: other `charts/*`, `plugins/*`, `react/`, React, other `core/` modules.

Enforced by lint (`lint/config.js`). See Architecture §7 and AD-004.
