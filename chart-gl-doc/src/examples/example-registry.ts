import { AccuracyCurveRuns } from './accuracy-curve-runs';
import { AccuracyCurveStreaming } from './accuracy-curve-streaming';
import { AreaChartBand } from './area-chart-band';
import { AttentionHeatmapHeads } from './attention-heatmap-heads';
import { AttentionHeatmapLong } from './attention-heatmap-long';
import { AttentionHeatmapTokens } from './attention-heatmap-tokens';
import { AreaChartMinimal } from './area-chart-minimal';
import { BarChartGrouped } from './bar-chart-grouped';
import { BarChartMinimal } from './bar-chart-minimal';
import { BarChartZoom } from './bar-chart-zoom';
import { Benchmark } from './benchmark';
import { ChartCrosshairBasic } from './chart-crosshair-basic';
import { ChartEventsBasic } from './chart-events-basic';
import { ChartGridBasic } from './chart-grid-basic';
import { ChartGroupLabelsBasic } from './chart-group-labels-basic';
import { ChartLabelBasic } from './chart-label-basic';
import { ChartLegendBasic } from './chart-legend-basic';
import { ChartLegendTheming } from './chart-legend-theming';
import { ChartPanBasic } from './chart-pan-basic';
import { ChartRangeHandleBasic } from './chart-range-handle-basic';
import { ChartRangeHandleFixed } from './chart-range-handle-fixed';
import { ChartRangeSelectorBasic } from './chart-range-selector-basic';
import { ChartSelectLasso } from './chart-select-lasso';
import { ChartSelectMillion } from './chart-select-million';
import { ChartSelectProgrammatic } from './chart-select-programmatic';
import { ChartSelectZoomBasic } from './chart-select-zoom-basic';
import { ChartTicksBasic } from './chart-ticks-basic';
import { ChartTicksIndex } from './chart-ticks-index';
import { ChartTicksTime } from './chart-ticks-time';
import { ChartTooltipBasic } from './chart-tooltip-basic';
import { ChartTooltipCustom } from './chart-tooltip-custom';
import { ChartTooltipFormat } from './chart-tooltip-format';
import { ChartTooltipLabels } from './chart-tooltip-labels';
import { ChartZoomBasic } from './chart-zoom-basic';
import { ConceptContextLoss } from './concept-context-loss';
import { ConceptCoordinates } from './concept-coordinates';
import { ConceptErrorsReport } from './concept-errors-report';
import { ConceptPlugins } from './concept-plugins';
import { ConceptReactHandle } from './concept-react-handle';
import { ConceptSeriesData } from './concept-series-data';
import { ConceptTheming } from './concept-theming';
import { ConceptViewport } from './concept-viewport';
import { DesignSpaceChartCategory } from './design-space-chart-category';
import { DesignSpaceChartMetric } from './design-space-chart-metric';
import { DesignSpaceChartSelect } from './design-space-chart-select';
import { GettingStartedFirstChart } from './getting-started-first-chart';
import { GuideCustomChartType } from './guide-custom-chart-type';
import { GuideCustomPlugin } from './guide-custom-plugin';
import { GuideD3 } from './guide-d3';
import { GuideHostControls } from './guide-host-controls';
import { GuideInteractionPlugin } from './guide-interaction-plugin';
import { GuidePerformance } from './guide-performance';
import { GuideStreaming } from './guide-streaming';
import { HistogramBins } from './histogram-bins';
import { HistogramMinimal } from './histogram-minimal';
import { HistogramStreaming } from './histogram-streaming';
import { LineChartMinimal } from './line-chart-minimal';
import { LineChartStreaming } from './line-chart-streaming';
import { LineChartTypes } from './line-chart-types';
import { StackedAreaChartMinimal } from './stacked-area-chart-minimal';
import { StackedAreaChartOffsets } from './stacked-area-chart-offsets';
import { StackedAreaChartStreaming } from './stacked-area-chart-streaming';
import { StackedBarChartMinimal } from './stacked-bar-chart-minimal';
import { StackedBarChartOffsets } from './stacked-bar-chart-offsets';
import { PcaVisualizationBiplot } from './pca-visualization-biplot';
import { NucleotideLogoChartScan } from './nucleotide-logo-chart-scan';
import { PieChartDonut } from './pie-chart-donut';
import { PieChartMinimal } from './pie-chart-minimal';
import { RadarChartLegend } from './radar-chart-legend';
import { RadarChartRuns } from './radar-chart-runs';
import { TsnePlotClusters } from './tsne-plot-clusters';
import { TsnePlotMillion } from './tsne-plot-million';

import type { ComponentType } from 'react';

// Live examples, keyed by their file name in this folder without `.tsx`. The live-example
// harness renders the component and shows that same file as its source, so an entry must
// point at the component exported by the file it is named after.
export const EXAMPLES = {
  'getting-started-first-chart': GettingStartedFirstChart,
  'concept-plugins': ConceptPlugins,
  'concept-viewport': ConceptViewport,
  'concept-series-data': ConceptSeriesData,
  'concept-coordinates': ConceptCoordinates,
  'concept-react-handle': ConceptReactHandle,
  'concept-theming': ConceptTheming,
  'concept-errors-report': ConceptErrorsReport,
  'concept-context-loss': ConceptContextLoss,
  'guide-streaming': GuideStreaming,
  'guide-custom-plugin': GuideCustomPlugin,
  'guide-interaction-plugin': GuideInteractionPlugin,
  'guide-custom-chart-type': GuideCustomChartType,
  'guide-d3': GuideD3,
  'guide-host-controls': GuideHostControls,
  'guide-performance': GuidePerformance,
  'line-chart-minimal': LineChartMinimal,
  'line-chart-types': LineChartTypes,
  'line-chart-streaming': LineChartStreaming,
  'area-chart-minimal': AreaChartMinimal,
  'area-chart-band': AreaChartBand,
  'stacked-area-chart-minimal': StackedAreaChartMinimal,
  'stacked-area-chart-offsets': StackedAreaChartOffsets,
  'stacked-area-chart-streaming': StackedAreaChartStreaming,
  'bar-chart-minimal': BarChartMinimal,
  'bar-chart-grouped': BarChartGrouped,
  'bar-chart-zoom': BarChartZoom,
  'stacked-bar-chart-minimal': StackedBarChartMinimal,
  'stacked-bar-chart-offsets': StackedBarChartOffsets,
  'histogram-minimal': HistogramMinimal,
  'histogram-bins': HistogramBins,
  'histogram-streaming': HistogramStreaming,
  'accuracy-curve-runs': AccuracyCurveRuns,
  'accuracy-curve-streaming': AccuracyCurveStreaming,
  'tsne-plot-clusters': TsnePlotClusters,
  'tsne-plot-million': TsnePlotMillion,
  'design-space-chart-metric': DesignSpaceChartMetric,
  'design-space-chart-category': DesignSpaceChartCategory,
  'design-space-chart-select': DesignSpaceChartSelect,
  'pca-visualization-biplot': PcaVisualizationBiplot,
  'attention-heatmap-tokens': AttentionHeatmapTokens,
  'attention-heatmap-heads': AttentionHeatmapHeads,
  'attention-heatmap-long': AttentionHeatmapLong,
  'pie-chart-minimal': PieChartMinimal,
  'pie-chart-donut': PieChartDonut,
  'radar-chart-runs': RadarChartRuns,
  'radar-chart-legend': RadarChartLegend,
  'nucleotide-logo-chart-scan': NucleotideLogoChartScan,
  'chart-ticks-basic': ChartTicksBasic,
  'chart-ticks-time': ChartTicksTime,
  'chart-ticks-index': ChartTicksIndex,
  'chart-grid-basic': ChartGridBasic,
  'chart-label-basic': ChartLabelBasic,
  'chart-zoom-basic': ChartZoomBasic,
  'chart-pan-basic': ChartPanBasic,
  'chart-select-zoom-basic': ChartSelectZoomBasic,
  'chart-tooltip-basic': ChartTooltipBasic,
  'chart-tooltip-format': ChartTooltipFormat,
  'chart-tooltip-labels': ChartTooltipLabels,
  'chart-tooltip-custom': ChartTooltipCustom,
  'chart-legend-basic': ChartLegendBasic,
  'chart-legend-theming': ChartLegendTheming,
  'chart-select-million': ChartSelectMillion,
  'chart-select-lasso': ChartSelectLasso,
  'chart-select-programmatic': ChartSelectProgrammatic,
  'chart-crosshair-basic': ChartCrosshairBasic,
  'chart-range-selector-basic': ChartRangeSelectorBasic,
  'chart-range-handle-basic': ChartRangeHandleBasic,
  'chart-range-handle-fixed': ChartRangeHandleFixed,
  'chart-events-basic': ChartEventsBasic,
  'chart-group-labels-basic': ChartGroupLabelsBasic,
  'benchmark': Benchmark,
} satisfies Record<string, ComponentType>;

export type ExampleName = keyof typeof EXAMPLES;
