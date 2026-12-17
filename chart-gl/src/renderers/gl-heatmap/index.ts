// The gl-heatmap renderer's entry point (FEAT-027): what chart types import.
export { createGlHeatmapRenderer, glHeatmapView } from './gl-heatmap.js';
export type {
  GlHeatmap,
  GlHeatmapOptions,
  GlHeatmapRenderer,
  GlHeatmapRendererOptions,
  GlHeatmapRowOrigin,
  GlHeatmapStyle,
  GlHeatmapView,
} from './gl-heatmap.js';
// Cell placement helpers shared with chart types. Internal: the package entry doesn't export them.
export { fitsHeatmapTexture, heatmapBounds, heatmapRowAt } from './gl-heatmap.js';
