'use client';

import { axisRight } from 'd3-axis';
import { select } from 'd3-selection';
import { curveMonotoneX, line, symbol, symbolStar } from 'd3-shape';

import { ChartGL, chartGrid, chartPan, chartTicks, chartZoom, lineChart } from 'chart-gl';

import type { FeaturePlugin, PluginContext, SeriesDefinition } from 'chart-gl';

/**
 * Calls `draw` in the frame whenever the view, the size or the theme changed since it last drew:
 * the redraw pattern both plugins below share.
 */
function redrawOnChange(ctx: PluginContext, draw: () => void) {
  let isDirty = true;
  const markDirty = () => {
    isDirty = true;
  };
  ctx.on('viewport', markDirty);
  ctx.on('resize', markDirty);
  ctx.on('theme', markDirty);
  ctx.on('frame', () => {
    if (!isDirty) return;
    isDirty = false;
    draw();
  });
  ctx.requestUpdate();
}

// --- A second y axis with d3-axis -------------------------------------------------------------

const toFahrenheit = (celsius: number) => (celsius * 9) / 5 + 32;

/** The y axis again, in °F, on the right edge of the plot area. */
function fahrenheitAxis(): FeaturePlugin<'fahrenheitAxis'> {
  return {
    name: 'fahrenheitAxis',
    type: 'fahrenheitAxis',
    kind: 'decoration',
    supportedCoordinates: ['cartesian'],
    install(ctx) {
      const axisGroup = select(ctx.svgGroup).append('g');
      redrawOnChange(ctx, () => {
        const scales = ctx.viewport.scales;
        if (scales.coordinateSystem !== 'cartesian') return;
        // The viewport's scales are read-only: copy one to change its domain.
        const [bottom, top] = scales.y.domain();
        const fahrenheit = scales.y.copy().domain([toFahrenheit(bottom), toFahrenheit(top)]);
        const { left, width } = ctx.layout.plotArea;
        axisGroup
          .attr('transform', `translate(${left + width}, 0)`)
          .style('color', ctx.theme.axisColor)
          .call(axisRight(fahrenheit).ticks(6).tickFormat((value) => `${value}°F`));
      });
      return {};
    },
  };
}

// --- A smoothed trend and an annotation with d3-shape -----------------------------------------

/** A note, as it might come from a user: whatever it holds is shown as text, never as markup. */
const NOTE = '<img src=x onerror=alert(1)> <b>Hottest</b> day';

/** A 30-day moving average drawn as a smooth SVG curve, and a star with a note on the maximum. */
function trendAnnotation(x: Float64Array, y: Float32Array): FeaturePlugin<'trendAnnotation'> {
  const average = Float32Array.from(y, (_, index) => {
    const start = Math.max(0, index - 29);
    let sum = 0;
    for (let at = start; at <= index; at++) sum += y[at];
    return sum / (index - start + 1);
  });
  let peak = 0;
  for (let index = 1; index < y.length; index++) if (y[index] > y[peak]) peak = index;

  return {
    name: 'trendAnnotation',
    type: 'trendAnnotation',
    kind: 'decoration',
    supportedCoordinates: ['cartesian'],
    install(ctx) {
      const group = select(ctx.svgGroup);
      const path = group.append('path').attr('fill', 'none').attr('stroke-width', 2);
      const star = group.append('path').attr('d', symbol(symbolStar, 120)());
      const note = group.append('text').attr('dx', 10).attr('dy', -10);

      redrawOnChange(ctx, () => {
        const scales = ctx.viewport.scales;
        const state = ctx.viewport.state;
        if (scales.coordinateSystem !== 'cartesian' || state.coordinateSystem !== 'cartesian') return;
        const [first, last] = state.x.domain;
        // Only the points in view, so the curve stays inside the plot area.
        const visible: number[] = [];
        for (let index = 0; index < x.length; index++) if (x[index] >= first && x[index] <= last) visible.push(index);
        const curve = line<number>()
          .x((index) => scales.x(x[index]))
          .y((index) => scales.y(average[index]))
          .curve(curveMonotoneX);
        path.attr('d', curve(visible)).attr('stroke', ctx.theme.textColor).attr('stroke-opacity', 0.6);

        const isPeakVisible = x[peak] >= first && x[peak] <= last;
        const peakX = scales.x(x[peak]);
        const peakY = scales.y(y[peak]);
        star
          .attr('display', isPeakVisible ? null : 'none')
          .attr('transform', `translate(${peakX}, ${peakY})`)
          .attr('fill', '#e15759');
        // .text(): the note's markup is shown as characters. Never .html().
        note
          .attr('display', isPeakVisible ? null : 'none')
          .attr('x', peakX)
          .attr('y', peakY)
          .attr('fill', ctx.theme.textColor)
          .text(NOTE);
      });
      return {};
    },
  };
}

// --- Using them -------------------------------------------------------------------------------

const DAYS = 365;

const X = Float64Array.from({ length: DAYS }, (_, index) => index);
const Y = Float32Array.from(X, (day) => 12 - 10 * Math.cos(((day - 15) / DAYS) * 2 * Math.PI) + (Math.random() - 0.5) * 6);
const SERIES: SeriesDefinition[] = [{ id: 'temperature', name: 'Daily mean temperature', data: { x: X, y: Y } }];

// The plugins close over data, so they're made once.
const PLUGINS = [chartGrid(), lineChart(), chartTicks(), fahrenheitAxis(), trendAnnotation(X, Y), chartZoom(), chartPan()];

export function GuideD3() {
  return (
    <ChartGL
      className="h-72 w-full"
      accessibleName="Daily mean temperature over a year in °C and °F, with a 30-day trend and the hottest day marked. Drag to pan; hold Ctrl or Command and scroll, or pinch, to zoom."
      plugins={PLUGINS}
      series={SERIES}
      padding={{ right: 55 }}
    />
  );
}
