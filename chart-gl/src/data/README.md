# data/

Column, matrix and record stores, sync bookkeeping, domain search, and the spatial grid that point charts hit-test with (`spatial-grid.ts`, followed through a store's changes by `columns-point-index.ts`; FEAT-023), with the box and lasso helpers the point charts share (`polygon.ts`, `selection-region.ts`; FEAT-024, FEAT-025). The grid lives here so chart types and plugins can both import it. Also `ChartGLError`, the library's single error type: it lives here because `data/` must throw it and every other module may import `data/` (FEAT-002).

- May import: `data/`, `transforms/`.
- Must not use or import: DOM APIs, WebGL, React, `core/`.

Enforced by lint (`lint/config.js`). See Architecture §7.
