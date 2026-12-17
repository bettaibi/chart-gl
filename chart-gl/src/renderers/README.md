# renderers/

Reusable marks: `gl-line`, `gl-area`, `gl-rect`, `gl-point`, `gl-heatmap`, `svg-arc`, `svg-radial`, `svg-glyph`.

`point-segments/` is internal to the renderers: the texture segments of an ordered columns store, synced from its head and tail deltas, that `gl-line`, `gl-area` and `gl-rect` share, and `gl-point` reuses for unordered stores, drawing every point. It isn't exported from the package.

- May import: `core/plugin-api`, `gl/`, `data/`, D3 modules.
- Must not import: `charts/`, `plugins/`, `react/`, React, other `core/` modules.

Enforced by lint (`lint/config.js`). See Architecture §7.
