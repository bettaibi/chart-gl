# transforms/

Pure data transforms: stack and bin (FEAT-003), the pie layout (FEAT-028), the radar layout (FEAT-029) and per-position stacking (FEAT-030). Stack and bin each own a derived columns store and keep it up to date with their input stores, incrementally where the maths allows. The pie layout is a plain function from values to angles, recomputed by the pie chart each frame. The radar layout is plain functions that match each series' records to the first series' dimensions, and work out the shared radial maximum and the ring values, recomputed by the radar chart each frame. Per-position stacking stacks one position's values from a baseline of 0, positives up and negatives down, for the nucleotide logo chart, which runs it over the visible positions each frame and over every position for its value extent when the data or the visible letters change.

- May import: `transforms/`, `data/`, and the `d3-array` and `d3-shape` packages (Architecture §6, §11).
- Must not use or import: DOM APIs, WebGL, React, `core/`.

Enforced by lint (`lint/config.js`). See Architecture §7.

Transforms learn what changed in their inputs through `observeColumnsChanges` (`data/columns-store.ts`), never through the stores' own `pendingChanges`: those belong to the frame's sync, which may acknowledge them before a transform runs.
