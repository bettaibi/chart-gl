/**
 * chart-gl renders charts on the GPU through WebGL2 behind a single React component,
 * `ChartGL`. Everything a chart draws or does is contributed by plugins.
 *
 * This module is the package's only entry point: deep imports are not part of the public API.
 *
 * @packageDocumentation
 */
export { ChartGL } from './react/chart-gl.js';
export type { ChartGLProps } from './react/chart-gl.js';
export type { ChartGLHandle } from './react/chart-gl-handle.js';
export type { PaddingOption } from './core/chart-options.js';
export type { SeriesDefinition } from './core/series-registry.js';

export { lineChart } from './charts/line-chart/index.js';
export type { LineChartOptions, LineStyleOptions } from './charts/line-chart/index.js';
export { areaChart } from './charts/area-chart/index.js';
export type { AreaChartOptions } from './charts/area-chart/index.js';
export { stackedAreaChart } from './charts/stacked-area-chart/index.js';
export type { StackedAreaChartOptions } from './charts/stacked-area-chart/index.js';
export { barChart } from './charts/bar-chart/index.js';
export type { BarChartOptions } from './charts/bar-chart/index.js';
export { stackedBarChart } from './charts/stacked-bar-chart/index.js';
export type { StackedBarChartOptions } from './charts/stacked-bar-chart/index.js';
export { histogram } from './charts/histogram/index.js';
export type { HistogramOptions } from './charts/histogram/index.js';
export { accuracyCurve } from './charts/accuracy-curve/index.js';
export type { AccuracyCurveOptions } from './charts/accuracy-curve/index.js';
export { tsnePlot } from './charts/tsne-plot/index.js';
export type { TsnePlotOptions } from './charts/tsne-plot/index.js';
export { designSpaceChart } from './charts/design-space-chart/index.js';
export type {
  DesignSpaceChartOptions,
  DesignSpaceColorBy,
  DesignSpaceDomain,
} from './charts/design-space-chart/index.js';
export { pcaVisualization } from './charts/pca-visualization/index.js';
export type {
  PcaAxis,
  PcaLoading,
  PcaTitleFormatter,
  PcaVisualizationOptions,
} from './charts/pca-visualization/index.js';
export { attentionHeatmap } from './charts/attention-heatmap/index.js';
export type { AttentionHeatmapDomain, AttentionHeatmapOptions } from './charts/attention-heatmap/index.js';
export { pieChart } from './charts/pie-chart/index.js';
export type { PieChartOptions } from './charts/pie-chart/index.js';
export { radarChart } from './charts/radar-chart/index.js';
export type { RadarChartOptions, RadarRingLabelFormatter } from './charts/radar-chart/index.js';
export { nucleotideLogoChart, nucleotideTooltipContent } from './charts/nucleotide-logo-chart/index.js';
export type {
  Nucleotide,
  NucleotideLogoChartOptions,
  NucleotidePositionFormatter,
  NucleotideTooltipContent,
  NucleotideTooltipOptions,
  NucleotideValueFormatter,
} from './charts/nucleotide-logo-chart/index.js';

export { chartTicks } from './plugins/chart-ticks/index.js';
export type { ChartTicksOptions, TickFormatContext, TickFormatter } from './plugins/chart-ticks/index.js';
export { chartGrid } from './plugins/chart-grid/index.js';
export type { ChartGridOptions, ZeroLineOptions } from './plugins/chart-grid/index.js';
export { chartLabel } from './plugins/chart-label/index.js';
export type { ChartLabelOptions } from './plugins/chart-label/index.js';
export { chartZoom } from './plugins/chart-zoom/index.js';
export type { ChartZoomOptions } from './plugins/chart-zoom/index.js';
export { chartPan } from './plugins/chart-pan/index.js';
export type { ChartPanOptions } from './plugins/chart-pan/index.js';
export { chartSelectZoom } from './plugins/chart-select-zoom/index.js';
export type { ChartSelectZoomOptions } from './plugins/chart-select-zoom/index.js';
export { chartTooltip } from './plugins/chart-tooltip/index.js';
export type {
  ChartTooltipOptions,
  TooltipContentFunction,
  TooltipPointLabel,
  TooltipValueFormatContext,
  TooltipValueFormatter,
  TooltipXFormatContext,
  TooltipXFormatter,
} from './plugins/chart-tooltip/index.js';
export { chartLegend } from './plugins/chart-legend/index.js';
export type { ChartLegendOptions, LegendPosition } from './plugins/chart-legend/index.js';
export { chartSelect } from './plugins/chart-select/index.js';
export type { ChartSelectApi, ChartSelectOptions } from './plugins/chart-select/index.js';
export { chartCrosshair } from './plugins/chart-crosshair/index.js';
export type { ChartCrosshairOptions } from './plugins/chart-crosshair/index.js';
export { chartRangeSelector } from './plugins/chart-range-selector/index.js';
export type {
  ChartRangeSelectorApi,
  ChartRangeSelectorOptions,
  SelectedRange,
} from './plugins/chart-range-selector/index.js';
export { chartRangeHandle } from './plugins/chart-range-handle/index.js';
export type {
  ChartRangeHandleApi,
  ChartRangeHandleOptions,
  RangeHandleFixedRange,
  RangeHandleRange,
} from './plugins/chart-range-handle/index.js';
export { chartEvents } from './plugins/chart-events/index.js';
export type { ChartEventsApi, ChartEventsOptions, EventMarker } from './plugins/chart-events/index.js';
export { chartGroupLabels } from './plugins/chart-group-labels/index.js';
export type { ChartGroupLabelsApi, ChartGroupLabelsOptions, GroupLabel } from './plugins/chart-group-labels/index.js';

export { createGlLineRenderer, glLineView } from './renderers/gl-line/index.js';
export type {
  GlLine,
  GlLineOptions,
  GlLineRenderer,
  GlLineRendererOptions,
  GlLineStyle,
  GlLineView,
  LineType,
} from './renderers/gl-line/index.js';
export { createGlAreaRenderer, glAreaView } from './renderers/gl-area/index.js';
export type {
  GlArea,
  GlAreaColumn,
  GlAreaOptions,
  GlAreaRenderer,
  GlAreaRendererOptions,
  GlAreaStyle,
  GlAreaView,
} from './renderers/gl-area/index.js';
export { createGlRectRenderer, glRectView } from './renderers/gl-rect/index.js';
export type {
  GlRectColumn,
  GlRectOptions,
  GlRectRenderer,
  GlRectRendererOptions,
  GlRects,
  GlRectStyle,
  GlRectView,
} from './renderers/gl-rect/index.js';
export { createGlPointRenderer, glPointView } from './renderers/gl-point/index.js';
export type {
  GlCategoryMask,
  GlPointColorColumn,
  GlPointOptions,
  GlPointRenderer,
  GlPointRendererOptions,
  GlPoints,
  GlPointStyle,
  GlPointView,
} from './renderers/gl-point/index.js';
export { createGlHeatmapRenderer, glHeatmapView } from './renderers/gl-heatmap/index.js';
export { createSvgArcRenderer } from './renderers/svg-arc/index.js';
export type { SvgArc, SvgArcGeometry, SvgArcRenderer, SvgArcRendererOptions } from './renderers/svg-arc/index.js';
export { createSvgRadialRenderer } from './renderers/svg-radial/index.js';
export type {
  SvgRadialBounds,
  SvgRadialLayout,
  SvgRadialPolygon,
  SvgRadialRenderer,
  SvgRadialRendererOptions,
  SvgRadialRingLabel,
  SvgRadialScene,
  SvgRadialStyle,
} from './renderers/svg-radial/index.js';
export { createSvgGlyphRenderer } from './renderers/svg-glyph/index.js';
export type {
  SvgGlyph,
  SvgGlyphBounds,
  SvgGlyphRenderer,
  SvgGlyphRendererOptions,
  SvgGlyphScene,
  SvgGlyphSymbol,
} from './renderers/svg-glyph/index.js';
export type {
  GlHeatmap,
  GlHeatmapOptions,
  GlHeatmapRenderer,
  GlHeatmapRendererOptions,
  GlHeatmapRowOrigin,
  GlHeatmapStyle,
  GlHeatmapView,
} from './renderers/gl-heatmap/index.js';

export { ChartGLError } from './data/chart-gl-error.js';
export type { ChartGLErrorCode } from './data/chart-gl-error.js';

export { createColumnsStore } from './data/columns-store.js';
export type {
  ColumnsInput,
  ColumnsStore,
  ColumnsStoreOptions,
  ReadonlyColumnsStore,
} from './data/columns-store.js';
export { createColumnsStoreFromPoints } from './data/points-adapter.js';
export type { XYPoint } from './data/points-adapter.js';
export { createMatrixStore } from './data/matrix-store.js';
export type { MatrixInput, MatrixStore, MatrixStoreOptions, ReadonlyMatrixStore } from './data/matrix-store.js';
export { createRecordsStore } from './data/records-store.js';
export type {
  ReadonlyRecordsStore,
  RecordItem,
  RecordsStore,
  RecordsStoreOptions,
  ValueRecord,
  ValuesRecord,
} from './data/records-store.js';
export type { NumericArray } from './data/numeric-array.js';
export type { ColumnsPendingChanges, StorePendingChanges } from './data/pending-changes.js';

export type {
  AxisConstraintOptions,
  AxisConstraints,
  AxisMode,
  AxisScaleType,
  AxisState,
  BoxRegion,
  CartesianAxis,
  CartesianScales,
  CartesianViewportState,
  ChartEventListener,
  ChartEventMap,
  ChartEventType,
  ChartGLPlugin,
  ChartLayout,
  ChartLegendItem,
  ChartPart,
  ChartState,
  ChartTheme,
  ChartTypePlugin,
  ChartTypePluginInstance,
  ColorLut,
  ColormapLut,
  CoordinateSystem,
  DataPoint,
  DataChangeEvent,
  DataChangeKind,
  Domain,
  DomainBounds,
  ExtentContribution,
  ExtentProvider,
  FeaturePlugin,
  FrameContext,
  FrameEvent,
  GestureCondition,
  GestureHandlers,
  GlViewport,
  GpuDevice,
  GpuLimits,
  GpuResourceKind,
  GpuResourceMap,
  Hit,
  HitTestResult,
  HoverEvent,
  IndexLabels,
  LassoRegion,
  LegendItem,
  ListenOptions,
  ModifierKey,
  Padding,
  PaletteLut,
  PlotArea,
  PlotPoint,
  PluginApiOf,
  PluginContext,
  PluginDefinitionBase,
  PluginGpu,
  PluginInstance,
  PluginKind,
  PluginName,
  PluginSignalMap,
  PluginViewport,
  PointerKind,
  PointSelection,
  PolarAxis,
  PolarAxisOptions,
  PolarScales,
  PolarViewportState,
  ReadonlySeriesStore,
  RegionQuerySupport,
  Rgba,
  ScaleType,
  SelectEvent,
  SelectionRegion,
  SelectionShape,
  SelectionStyle,
  SeriesApi,
  SeriesData,
  SeriesSignal,
  SeriesState,
  SeriesStore,
  SeriesStyle,
  SeriesStyleField,
  SeriesSync,
  ThemeColormap,
  ThemeOverlayColors,
  TouchHandling,
  ViewportApi,
  ViewportAxis,
  ViewportChangeEvent,
  ViewportConstraintOptions,
  ViewportConstraints,
  ViewportMode,
  ViewportModes,
  ViewportOptions,
  ViewportRequest,
  ViewportScales,
  ViewportSignal,
  ViewportState,
  XAxisMode,
  XAxisOptions,
  XScale,
  XScaleType,
  YAxisOptions,
} from './core/plugin-api.js';

export { createStackTransform } from './transforms/stack-transform.js';
export type { StackOffset, StackOptions, StackTransform } from './transforms/stack-transform.js';
export { createBinTransform } from './transforms/bin-transform.js';
export type { BinOptions, BinTransform } from './transforms/bin-transform.js';
export type { ColumnKey, StoreColumn } from './transforms/store-column.js';
export type { DerivedColumnsStore } from './transforms/derived-columns-store.js';
