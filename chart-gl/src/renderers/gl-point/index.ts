// The gl-point renderer's entry point (FEAT-023): what chart types import.
export { createGlPointRenderer, glPointView } from './gl-point.js';
export type {
  GlCategoryMask,
  GlPointColorColumn,
  GlPointOptions,
  GlPointRenderer,
  GlPointRendererOptions,
  GlPoints,
  GlPointStyle,
  GlPointView,
} from './gl-point.js';
// Plugin glue shared by the category-coloured point charts (tsnePlot, pcaVisualization). Internal:
// chart types import it from here, but the package entry doesn't export it.
export {
  createCategoryPointClouds,
  isStringArray,
  resolveCategoryPointOptions,
  sameList,
} from './category-point-clouds.js';
export type {
  CategoryPointCloudInput,
  CategoryPointCloudOptions,
  CategoryPointClouds,
} from './category-point-clouds.js';
