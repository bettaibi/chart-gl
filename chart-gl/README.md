# chart-gl

A WebGL2 chart library for React 18 and 19, built to draw millions of points smoothly.

[GitHub](https://github.com/bettaibi/chart-gl) · [npm](https://www.npmjs.com/package/chart-gl) · [Issues](https://github.com/bettaibi/chart-gl/issues) · [License](https://github.com/bettaibi/chart-gl/blob/main/LICENSE)

chart-gl is one React component, `ChartGL`. Everything a chart draws or does is a plugin that you list in its `plugins` array: the chart type, axes, grid, zoom, pan, tooltip and legend. Data goes in as typed arrays, and live updates go through an imperative handle, never through React state.

- **Fast:** lines, areas, bars, points and heatmaps are drawn on the GPU. Millions of points still pan and zoom smoothly.
- **Nothing implicit:** a chart has only the plugins you give it, and the bundle contains only the plugins you import.
- **Streaming:** append, prepend and trim data without re-rendering React.
- **Typed:** written in TypeScript, with declarations for every option.
- **Works with Next.js:** importing `ChartGL` touches no browser API, so it's safe in server components.

## Install

```sh
npm install chart-gl
```

Or `pnpm add chart-gl`, or `yarn add chart-gl`.

`react` and `react-dom` (`^18 || ^19`) are peer dependencies, so your app provides them. The other dependencies are D3 modules, and they're installed with the package.

The package is ESM only. Import everything from the package root. Deep imports such as `chart-gl/dist/...` aren't part of the public API.

chart-gl needs WebGL2, which current versions of Chrome, Edge and Firefox support, as does Safari 15 and later. Use the `fallback` prop to show something else where it isn't available.

## Quick start

```tsx
"use client";

import {
  ChartGL,
  chartGrid,
  chartPan,
  chartTicks,
  chartTooltip,
  chartZoom,
  lineChart,
} from "chart-gl";
import type { SeriesDefinition } from "chart-gl";

const POINTS = 100_000;
const X = Float64Array.from({ length: POINTS }, (_, index) => index); // x: Float64Array, ascending
const Y = Float32Array.from(X, (x) => Math.sin(x / 500)); // y: Float32Array, same length

// Defined outside the component, so the data is uploaded once.
const SERIES: SeriesDefinition[] = [
  { id: "wave", name: "Wave", data: { x: X, y: Y } },
];

export function WaveChart() {
  return (
    <ChartGL
      style={{ height: 320 }} // the chart fills its host element: give it a height
      accessibleName="A sine wave of 100,000 points"
      plugins={[
        chartGrid(),
        lineChart(),
        chartTicks(),
        chartZoom(),
        chartPan(),
        chartTooltip(),
      ]}
      series={SERIES}
    />
  );
}
```

Hover the plot to see the tooltip. Drag to pan. To zoom, hold Ctrl (⌘ on macOS) and scroll, or pinch on a trackpad. On a touch screen, drag with one finger to pan and pinch with two to zoom.

### Things to know

1. **Give the chart a height.** The host element is `width: 100%; height: 100%`, so a chart in a container without a height is 0 pixels high. Use `style={{ height: 320 }}`, a `className` that sets a height, or a sized parent.
2. **Nothing is implicit.** `plugins={[lineChart()]}` draws lines and nothing else: no axes, grid, zoom or tooltip.
3. **Pass typed arrays and don't change them afterwards.** The chart keeps the arrays you pass rather than copying them. Change data through the handle.
4. **Define `series` outside the component, or memoise it.** Data arrays are compared by identity, so a new array replaces the series and uploads all of it again.
5. **In Next.js, build the `plugins` array in a `'use client'` file.** Plugin definitions hold functions, which can't be passed from a server component. The chart renders an empty host on the server and draws after hydration.

## Streaming data

Append data through the handle, then request a redraw. React doesn't re-render.

```tsx
import { useRef } from "react";
import { ChartGL, lineChart } from "chart-gl";
import type { ChartGLHandle } from "chart-gl";

const chartRef = useRef<ChartGLHandle>(null);

// Later, when new points arrive:
chartRef.current?.series("loss").append({ x: newX, y: newY });
chartRef.current?.update();

<ChartGL
  ref={chartRef}
  plugins={[lineChart()]}
  series={SERIES}
  style={{ height: 320 }}
/>;
```

The handle also gives you `prepend`, `trimHead`, `trimTail`, `replace` and `setStyle` for each series, the viewport (`viewport.request(...)`, `viewport.reset()`), each plugin's runtime API (`plugin(name)`), and typed events (`on('viewportchange', ...)`).

## Chart types

| Factory                 | What it draws                                                              |
| ----------------------- | -------------------------------------------------------------------------- |
| `lineChart()`           | Lines, steps or points over ordered x/y data                               |
| `areaChart()`           | The area between each series and a baseline, or a band                     |
| `stackedAreaChart()`    | Series stacked as filled layers                                            |
| `barChart()`            | One bar per category, with series grouped side by side                     |
| `stackedBarChart()`     | One bar per category, with series stacked as segments                      |
| `histogram()`           | The distribution of raw values, binned for you                             |
| `accuracyCurve()`       | A training metric per step for several runs, with variance bands           |
| `tsnePlot()`            | A 2D embedding (t-SNE, UMAP) coloured by category, up to 10 million points |
| `designSpaceChart()`    | A scatter of designs coloured and sized by metrics                         |
| `pcaVisualization()`    | Principal-component scores on equal axes, with an optional biplot          |
| `attentionHeatmap()`    | A transformer attention matrix, up to 4096 × 4096                          |
| `pieChart()`            | Shares of a whole, as a pie or a donut                                     |
| `radarChart()`          | Series compared across the same dimensions                                 |
| `nucleotideLogoChart()` | A DNA sequence logo                                                        |

A chart can combine several Cartesian chart types: restrict each one to its series with `series: ['id', ...]`. Polar charts (`pieChart`, `radarChart`) take exactly one chart type.

## Plugins

| Factory                | What it adds                                                            |
| ---------------------- | ----------------------------------------------------------------------- |
| `chartTicks()`         | x and y axes with tick marks and labels: linear, time and category axes |
| `chartGrid()`          | Grid lines at the tick values, and an optional zero line                |
| `chartLabel()`         | Axis titles                                                             |
| `chartLegend()`        | A legend that shows and hides series, categories or slices              |
| `chartTooltip()`       | A panel listing the values under the pointer                            |
| `chartCrosshair()`     | Dashed lines that cross under the pointer                               |
| `chartZoom()`          | Ctrl/⌘ + wheel, trackpad pinch and touch pinch zoom                     |
| `chartPan()`           | Drag to move the view                                                   |
| `chartSelectZoom()`    | Drag a rectangle to zoom to it                                          |
| `chartSelect()`        | Box and lasso selection of points                                       |
| `chartRangeSelector()` | Shift + drag a box to get its range and statistics                      |
| `chartRangeHandle()`   | Two draggable handles that define an x-range                            |
| `chartEvents()`        | Vertical markers at x positions, such as deployments or epochs          |
| `chartGroupLabels()`   | Brackets that name ranges of y                                          |

To use two plugins of the same type in one chart, give each a unique `name`.

You can write your own chart types and plugins with the same API the built-in ones use. The package also exports its renderers (`createGlLineRenderer`, `createGlPointRenderer` and others), data stores (`createColumnsStore`, `createMatrixStore`, `createRecordsStore`) and transforms (`createStackTransform`, `createBinTransform`).

## Theming

Charts read their colours from `--chartgl-*` CSS variables. After you change them, for example on a dark-mode toggle, call `handle.refreshTheme()`: the chart doesn't watch your CSS.

## Errors

Runtime problems are reported to the `onError` prop as a `ChartGLError`. Branch on its `code`. If WebGL2 isn't available, the chart renders `fallback` instead. If the browser loses the WebGL context and later restores it, the chart rebuilds its GPU state from your data and redraws by itself.

## Documentation

The documentation site has a page for each chart type and plugin with live examples, concept pages, guides (streaming data, custom plugins, custom chart types, performance) and an API reference generated from the types. Its source is in the [`chart-gl-doc`](https://github.com/bettaibi/chart-gl/tree/main/chart-gl-doc) folder of the [GitHub repository](https://github.com/bettaibi/chart-gl).

## Contributing

Bug reports and feature requests go in [GitHub issues](https://github.com/bettaibi/chart-gl/issues). The [repository README](https://github.com/bettaibi/chart-gl#readme) explains how to build, test and lint the package and run the docs site locally.

## License

MIT, see [`LICENSE`](https://github.com/bettaibi/chart-gl/blob/main/LICENSE). Parts of the code derive from [TimeChart](https://github.com/huww98/TimeChart), whose MIT notice is reproduced in [`NOTICE`](https://github.com/bettaibi/chart-gl/blob/main/NOTICE). Both files ship with the package.
