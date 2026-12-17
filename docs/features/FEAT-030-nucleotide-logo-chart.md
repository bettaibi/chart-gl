---
id: FEAT-030
title: Nucleotide logo chart
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-030 — Nucleotide logo chart

## 1. Summary

`nucleotideLogoChart` draws a sequence logo: at each position, the letters A, C, G and T are stacked as scaled SVG glyphs whose heights encode their scores. Positive scores stack above the baseline and negative ones hang below, flipped. Letters too small to read are skipped. This feature extracts the existing time-chart nucleotide chart and its tooltip into chart-gl's plugin model, and ships the reusable **svg-glyph** renderer.

## 2. User story

> As an **application developer**, I want to render per-position nucleotide scores (for example a sensitivity scan) as a sequence logo with zoom, pan and a per-position readout, so that **end users** can see which bases matter at each position of a long sequence.

## 3. Context

This is an **extraction (refactor)** of existing behaviour, not new behaviour. Sources:

- `time-chart/chart/src/plugins/nucleotideChart.ts`: the renderer (`NucleotideChartRenderer`, `TimeChartNucleotidePlugin`).
- `time-chart/chart/src/plugins/nucleotideTooltip.ts`: the hover popup and guide line (`NucleotideTooltipRenderer`).
- `time-chart/chart/src/nucleotide-chart.tsx`: the React wrapper. It is **dropped** per Architecture §7's extraction map ("`chart.tsx`, `nucleotide-chart.tsx` → Drop"). The data and y-baseline behaviours it adds are noted below.

Architecture governs the move:
- §7 extraction map: `plugins/nucleotideChart.ts` → Refactor → `renderers/svg-glyph` + `charts/nucleotide-logo-chart`, keeping SVG `<use>` glyphs with the level-of-detail cut-off. `plugins/nucleotideTooltip.ts` → Refactor → `plugins/chart-tooltip`, where "nucleotide-specific content becomes a formatter of the nucleotide chart".
- §8: `nucleotideLogoChart` uses **svg-glyph**, a per-position stacking transform, Cartesian coordinates.
- AD-007: glyphs are SVG, so no WebGL context. §12: letters below the pixel threshold are not created, so genome-scale logos are bounded by the cut-off rather than by GPU throughput.
- Data moves from per-letter `{x, y}` series (legacy: one series per letter, identified by `series.key` = `'A' | 'C' | 'G' | 'T'`) to a `columns` store (FEAT-002, AD-002), as decided in planning (2026-12-15): shared positions with one value column per letter.

Hover goes through the core hover pipeline (**FEAT-005**) and `chartTooltip` (**FEAT-013**), axes through `chartTicks`/`chartLabel` (**FEAT-011**), and zoom and pan through **FEAT-012** with viewport constraints (**FEAT-006**).

## 5. Functional requirements

**Data and layout**

1. The package exports a chart-type plugin factory `nucleotideLogoChart(options?)` (Cartesian) and the **svg-glyph** renderer as a building block for custom chart types.
2. Input is one series whose `columns` store has an ascending `x` column of positions and one value column per letter (A, C, G, T). A value of 0 or a non-finite value means "no letter at this position" (legacy: `nucleotideChart.ts` skips points where `!Number.isFinite(p.y) || p.y === 0`. Legacy data omitted the reference base per position, `nucleotide-chart.tsx` lines 20–24).
3. One position spans one x unit. *Assumption* (from legacy rounding and exact-match lookup): positions are integers.
4. **Stacking per position** (legacy `draw()`): letters with positive values stack upward from the baseline (y = 0), ordered by ascending |value| so the smallest sits nearest the baseline. Letters with negative values stack downward from the baseline in the same order.
5. Each letter is drawn as a glyph whose height spans its stacked data range, and whose width is the position width × (1 − horizontal padding). Horizontal padding defaults to **0.05** of a position (legacy `horizontalPadding`).
6. **Negative letters are drawn flipped** (rotated 180°, "hanging" below the baseline) (legacy `renderLetter`).
7. **Glyphs** are vector letters: one SVG symbol per letter, stretched non-uniformly to each letter's box so they stay crisp at any size (legacy `buildDefs`, `preserveAspectRatio="none"`, bold text, `currentColor` fill). The font family is configurable, with legacy default `'Arial, Helvetica, sans-serif'`.
8. **Letter colours** default to A `#2ECC71`, C `#3498DB`, G `#F1C40F`, T `#E74C3C` (legacy `DEFAULT_NUCLEOTIDE_COLORS`). Any subset can be overridden through one letter-colour option. That option is the single source of colour for glyphs, legend and tooltip. Legacy had separate overrides on the chart, the tooltip and `series.color`.
9. **Level of detail** (legacy defaults):
   - If the letter width is below the minimum letter width (default **2 px**), no letters are drawn at all.
   - A letter whose height is below the minimum letter height (default **1 px**) is skipped.
   Letters below these thresholds are never created as DOM nodes (Architecture §12).
10. Rendering covers the visible position range plus **one extra position on each side**, so letters at the viewport edge still render (legacy `startIdx`/`endIdx`). Letters are **clipped to the plot area**, so edge letters never spill into the axis gutters.
11. Glyph elements ignore pointer events. Hover comes from the hover pipeline.
12. **Y baseline:** in the viewport's auto mode, the y domain always includes 0, so the baseline and stacks stay visible (legacy `nucleotide-chart.tsx` seeds `yRange = {0, 0}` for this reason). Whether auto-range covers stacked totals or only individual values is an open question (§20).
13. The logo redraws when the viewport, the chart size, the data or letter visibility changes.
14. Two nucleotide charts on one page render independently: glyph symbol identifiers never collide (legacy used a random per-chart prefix).

**Legend and visibility**

15. `legendItems` returns one item per letter, in A, C, G, T order, with the letter's colour. Toggling a letter hides it, and the remaining letters at each position restack without it (legacy skipped series with `visible === false` during stacking).

**Hover and tooltip** (the extracted `nucleotideTooltip.ts`)

16. `hitTest` maps the pointer x to the nearest integer position (legacy `Math.round(xScale.invert(pointer.x))`). Positions outside the visible x domain produce no hit. A hit carries the position and each letter's value at that position, looked up by exact match. A letter without a value is marked as having none.
17. The chart provides a **tooltip formatter** for `chartTooltip` that renders:
    - a header row with a position label (default "Position") and the formatted position (default `Math.round(x).toLocaleString()`);
    - one row per letter, always in A, C, G, T order, showing the letter in its colour and its formatted value (default `value.toFixed(5)`);
    - for letters without a value at that position (value missing or 0), the **reference label** (default "ref") instead of a number, visually de-emphasised (legacy: italic, grey; colours now from the theme, FEAT-008).

    The position label, position formatter, value formatter and reference label are configurable. Popup placement, cursor offset and flipping to stay inside the chart belong to `chartTooltip` (FEAT-013).
18. While hovering a valid position, the chart draws a dashed vertical **guide line** at that position across the plot area (legacy: 1 px, dash `3,3`, colour option defaulting to `#94A3B8`; the default now comes from the theme). The line is hidden when there is no hit. It can be turned off through an option.
19. All text — position, values, labels — reaches the DOM as text only (Architecture §11).

**Lifecycle**

20. The chart never creates a canvas or WebGL context.
21. Disposing the plugin removes its glyph layer, symbol definitions, clip path, guide line and listeners (legacy `dispose()` removed the layer and defs).

## 6. Acceptance criteria

**Happy path**
- **Given** a position with A = 0.4, C = 0.1 and G, T = 0 **When** the logo renders **Then** at that position C sits on the baseline and A is stacked above it, with heights proportional to 0.1 and 0.4.
- **Given** a position with T = −0.3 **When** the logo renders **Then** T is drawn below the baseline, upside down.
- **Given** a position with A = −0.1 and T = −0.3 **When** the logo renders **Then** A hangs directly below the baseline and T hangs below A.
- **Given** the default colours **When** the logo renders **Then** A is green `#2ECC71`, C blue `#3498DB`, G yellow `#F1C40F` and T red `#E74C3C`.
- **Given** a letter-colour override for G only **When** the logo renders **Then** G glyphs, G's legend swatch and G's tooltip row use the override, and A, C and T keep their defaults.
- **Given** `chartZoom` and `chartPan` **When** the end user zooms into a 20-position window **Then** letters enlarge crisply (vector glyphs), and letters at both viewport edges are drawn and clipped at the plot boundary.
- **Given** a 1,000,000-position sequence **When** the full range is shown in a 1,000 px wide chart **Then** no letter glyphs exist in the DOM (letter width below 2 px) and the chart stays responsive.
- **Given** a letter whose stacked height is under 1 px at the current zoom **When** the logo renders **Then** that letter is not drawn, and the other letters at that position are.
- **Given** auto viewport mode and data with only positive values **When** the logo renders **Then** the y domain includes 0, and the baseline is visible.

**Tooltip**
- **Given** `chartTooltip` configured with the nucleotide formatter **When** the end user hovers position 1234 where A = 0.012345 and G = −0.5 **Then** the tooltip shows "Position 1,234" (in the locale's grouping) and four rows A, C, G, T, with A "0.01235" (5 decimals), G "-0.50000", and C and T showing "ref".
- **Given** the hover in the previous criterion **When** the tooltip is visible **Then** a dashed vertical guide line is drawn at position 1234 across the plot area.
- **Given** the pointer moves outside the plot area or beyond the visible x domain **When** the next frame renders **Then** the tooltip and guide line are hidden.
- **Given** custom position label, formatters and reference label **When** the end user hovers **Then** the tooltip uses them.

**Legend**
- **Given** `chartLegend` **When** the end user toggles C off **Then** C glyphs disappear everywhere, and letters that were stacked above C move down to close the gap.

**No GPU**
- **Given** a page whose only chart is a `ChartGL` with `nucleotideLogoChart()`, `chartTicks()`, `chartZoom()`, `chartPan()` and `chartTooltip()` **When** it renders and is interacted with **Then** no `<canvas>` element exists in its shadow root, and no WebGL context is created.

**Isolation**
- **Given** two nucleotide charts on one page with different letter colours **When** both render **Then** each shows its own colours, and neither chart's glyphs change when the other updates.

**Empty and loading states**
- **Given** a series with zero positions, or all values 0 **When** it renders **Then** no letters are drawn, no error is reported, and hover shows the position with every letter as "ref".

**Errors**
- **Given** positions that are not ascending **When** the series is set **Then** `ChartGLError('INVALID_DATA')` is raised (FEAT-002 ordered-data rule).

**Lifecycle**
- **Given** a rendered logo **When** the plugin is removed from `plugins` **Then** its glyph layer, symbol definitions, clip path, guide line and listeners are removed from the shadow root.

## 7. User experience

- The end user sees a sequence logo over a position axis (ticks via `chartTicks`), and can zoom from a whole-sequence overview down to individual letters.
- When zoomed out past the readability threshold, the plot shows no letters (legacy behaviour; §20 asks whether something should be drawn instead).
- Hovering shows a popup with the position and all four letters' values, with "ref" for bases without a score, plus a guide line marking the position.
- The legend (keyboard-operable, FEAT-014) toggles letters.
- No keyboard navigation of positions in v1 (accessibility baseline).

## 8. Frontend scope

All of this feature is client-side library code and docs, implemented by the Frontend Expert.

- `chart-gl/src/renderers/svg-glyph/`: a reusable SVG glyph renderer, extracted from the symbol, `<use>` and clip logic in `nucleotideChart.ts`. It draws into the plugin's D3-selectable SVG group (FEAT-005) and has unique symbol IDs per chart.
- `chart-gl/src/charts/nucleotide-logo-chart/`: the chart-type plugin. It covers per-position stacking (if the stacking is placed in `transforms/`, AD-011 unit tests apply), the level-of-detail cut-off, the visible range plus one position per side, the y-baseline rule, `hitTest`, `legendItems`, the tooltip formatter, the guide line, and dispose.
- Legacy behaviours carried over: everything in FR-2 to FR-18.
- Legacy behaviours dropped: the `enabled` option (plugin presence enables it), the `nucleotideChart` constant and `TimeChartNucleotidePlugin` class (replaced by the factory), per-series colour via `series.color`, and the tooltip's separate colour overrides. Hard-coded tooltip styling (`nucleotideTooltip.ts` inline styles) is replaced by `chartTooltip` and theme variables.
- Replaced reads of `chart.options.series`, `chart.model.xScale` and `chart.nearestPoint` with `core/plugin-api` access (AD-004).
- TSDoc on the factory, the renderer, the formatter and every option, with the legacy defaults.
- Docs page **Charts → Nucleotide logo chart**: a live example with a client-generated sensitivity scan, the tooltip formatter wired to `chartTooltip`, the viewport minimum-extent constraint the legacy wrapper used (`minDomainExtent: 2` in `nucleotide-chart.tsx`) shown as configuration, a note converting the legacy per-letter `[position, score][]` shape into the columns store, and a link to the options table.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

**Exports:** `nucleotideLogoChart(options?)` (chart-type plugin, Cartesian), the svg-glyph renderer building block, and the nucleotide tooltip formatter (wiring mechanism per §20).

**Configurable behaviour** (every option optional; defaults documented in TSDoc; legacy names given as hints, final identifiers are the implementer's call):

| Capability | Default (legacy source) |
|---|---|
| Letter colours (partial override) | A `#2ECC71`, C `#3498DB`, G `#F1C40F`, T `#E74C3C` (`letterColors`) |
| Minimum letter width in px; below it no letters are drawn | 2 (`minLetterWidthPx`) |
| Minimum letter height in px; below it the letter is skipped | 1 (`minLetterHeightPx`) |
| Font family | `'Arial, Helvetica, sans-serif'` (`fontFamily`) |
| Horizontal padding as a fraction of a position | 0.05 (`horizontalPadding`) |
| Guide line shown on hover | `true` |
| Guide line colour | Theme (legacy `#94A3B8`, `guideLineColor`) |
| Tooltip position label | "Position" (`positionLabel`) |
| Tooltip position formatter | `Math.round(x).toLocaleString()` (`positionFormatter`) |
| Tooltip value formatter | `value.toFixed(5)` (`valueFormatter`) |
| Tooltip reference label | "ref" (`referenceLabel`) |

**Contracts implemented:** `hitTest` and `legendItems` (one per letter).

## 11. Data requirements

- One series with a `columns` store (FEAT-002): ascending `x` positions and one value column per letter A, C, G and T. Value 0 or non-finite means no letter.
- Converting from the legacy per-letter sparse `[position, score][]` shape (`nucleotide-chart.tsx`) is done by the caller. The docs show how.

## 12. Security requirements

- Position text, values, labels and formatter output are rendered with `textContent` / D3 `.text()`. Letter colours are set through CSSOM or SVG presentation attributes, never string-built `style` attributes (Architecture §11). The legacy `nucleotideTooltip.ts` already used `textContent`, and that is kept.
- Per-position work over the visible range uses loops, not spread.

## 13. Performance requirements

- The SVG path is bounded by the level-of-detail cut-off, not by data size: when letters would be narrower than the minimum width, no glyphs are created (Architecture §12, AD-007). No §4 GPU throughput target applies.
- Only the visible range plus one position on each side is laid out per redraw, found by binary search on positions (`domainSearch`, FEAT-002).
- No WebGL context consumed.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Positions not ascending | `INVALID_DATA` (FEAT-002) |
| Value columns differ in length from `x` | `INVALID_DATA` (FEAT-002) |
| Installed with a polar chart-type plugin | `COORDINATE_CONFLICT` (FEAT-006) |

## 15. Edge cases

- **All four letters zero at a position:** nothing is drawn there, and the tooltip shows four "ref" rows.
- **A position missing from the `x` column** but inside the visible domain: hover still reports it, with every letter "ref" (legacy shows the popup for any integer position inside the domain).
- **A hidden letter:** legacy tooltip showed hidden letters as "ref". Kept or changed per §20.
- **Non-integer positions:** outside the integer-position assumption (§20).
- **Zoomed in so one position spans most of the plot:** a single letter stack fills the width, still clipped to the plot area.

## 16. Dependencies

- **FEAT-009** — hard. The chart and its docs example run through `ChartGL`.
- **FEAT-011** — hard. The position axis uses `chartTicks`, and the docs example uses `chartTicks`/`chartLabel`.
- **FEAT-013** — hard. The tooltip formatter is consumed by `chartTooltip`, which owns popup placement.
- **FEAT-014** — soft. The legend toggling criterion is verified through `chartLegend`. `legendItems` can be built first.
- **FEAT-012** — soft. The zoom and pan criteria use `chartZoom`/`chartPan`. Rendering can be verified with a fixed viewport.
- **FEAT-002, FEAT-005, FEAT-006, FEAT-008** — hard, through FEAT-009: the columns store, plugin contracts, viewport and theme colours.

Architecture §21 notes this chart "can come early". With the dependencies above, it can start once FEAT-009, FEAT-011 and FEAT-013 land, in parallel with the other chart types.

## 17. Out of scope

- Alphabets other than A/C/G/T: RNA `U`, IUPAC ambiguity codes, amino acids (§20).
- Computing scores, information content or sensitivity scans. The chart renders what it is given.
- The legacy React wrapper's props (`showXAxis`, `showYAxis`, `allowZoom`, padding defaults). These become plugin choices (`chartTicks`, `chartZoom`, `chartPan`) and `ChartGL` options.
- Tooltip popup placement and styling (FEAT-013).
- A general crosshair (FEAT-031). The guide line here is the nucleotide tooltip's position marker only.
- Keyboard navigation of positions (accessibility baseline).

## 18. Test scenarios

- Stacking order and heights for mixed positive and negative positions; flipped negatives.
- Default and overridden letter colours across glyphs, legend and tooltip.
- LOD: zoom out until letters vanish (no glyph nodes in the DOM); per-letter height skip.
- Edge positions rendered and clipped while panning.
- Tooltip rows, formatting, "ref" handling, locale grouping, guide line; hover outside the domain.
- Legend toggling restacks letters.
- No canvas or WebGL context; two charts on one page stay independent.
- Non-ascending positions rejected; empty and all-zero data.
- Plugin removal cleanup in the shadow root.
- Side-by-side visual comparison with the legacy chart on the same sample data.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied
- [ ] Legacy behaviours in FR-2 to FR-18 confirmed against `nucleotideChart.ts` / `nucleotideTooltip.ts` on the same sample data
- [ ] TSDoc on `nucleotideLogoChart`, the svg-glyph renderer, the tooltip formatter and every option, with defaults
- [ ] Docs page Charts → Nucleotide logo chart with a live example and a link to the options table
- [ ] Everything created is released on dispose
- [ ] Lint (boundaries §7, raw-HTML sinks §11) and typecheck pass
- [ ] Works under the team CSP on the docs preview
- [ ] Tests: `renderers/` and `charts/` follow the team default (no automated tests unless asked; AD-011). Manual verification through the docs example. Per-position stacking placed in `transforms/` carries unit tests

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| Is the nucleotide tooltip formatter applied automatically when `chartTooltip` is used with this chart (a contract through which a chart-type plugin supplies default tooltip content, a §9 addition), or passed explicitly by the developer to `chartTooltip`? FEAT-013 §20 owns this question; until it's answered, the developer passes it explicitly (`chartTooltip({ content: … })`). | No | FEAT-013 §20 (User / Architect) |
| In auto mode, should the y domain cover stacked totals per position? Legacy auto-range used individual letter values plus 0, so tall stacks could be clipped. This needs FEAT-006's auto-range to accept extents from the chart-type plugin | No | User, then FEAT-006 |
| Hidden letters in the tooltip: shown as "ref" (legacy), or omitted? | No | User |
| Should alphabets other than A/C/G/T (RNA `U`, IUPAC codes, protein) be supported? | No (out of v1 unless asked) | User |
| When zoomed out below the letter-width threshold, should the chart draw something (for example per-position stacked bars) instead of an empty plot? | No | User |
| Are non-integer positions supported? The spec assumes integers | No | User |
