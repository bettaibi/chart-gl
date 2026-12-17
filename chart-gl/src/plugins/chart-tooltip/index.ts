// The tooltip plugin's entry point (FEAT-013): the only module other code imports from this folder.
export { chartTooltip } from './chart-tooltip.js';
export type {
  ChartTooltipOptions,
  TooltipContentFunction,
  TooltipPointLabel,
  TooltipValueFormatContext,
  TooltipValueFormatter,
  TooltipXFormatContext,
  TooltipXFormatter,
} from './chart-tooltip-options.js';
