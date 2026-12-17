---
id: FEAT-008
title: Theming
status: ready
implementation:
  frontend: required
  backend: not-required
---

# FEAT-008 — Theming

## 1. Summary

This feature lets a host application style every chart through documented `--chartgl-*` CSS custom properties and named shadow parts. That covers colours, palettes, colormaps and fonts, without reaching into the chart's shadow DOM. It resolves those values into a theme that plugins read, gives uncoloured series a default colour from a categorical palette, and supplies palette and colormap lookup textures to GPU renderers. Changing the theme never re-uploads data.

## 2. User story

> As an **application developer**, I want to restyle charts with CSS variables from my design system, including dark mode, so that charts match my application without per-chart JavaScript styling and without forking plugin code.

## 3. Context

- **Governing architecture:**
  - Architecture §19, assumption "Theming via CSS custom properties (`--chartgl-*`) and shadow parts";
  - §4, functional requirement "Theming through CSS custom properties";
  - §8, the Theme entity: categorical palette, colormap, text and grid colours;
  - §10, cache invalidation: colormap and palette LUT textures; the resolved theme is invalidated by `refreshTheme()` or a theme-related option change;
  - §11, colours through CSSOM properties, never string-built `style` attributes;
  - §21, every built-in plugin's visual defaults come from the theme.
- **This modifies legacy behaviour.** Legacy styling is scattered:
  - `core/index.ts` resolves one chart `color` from the host's computed `color`, and every series without a colour uses it, so all uncoloured series look the same;
  - `plugins/grid-plugin.ts` hard-codes `#e5e7eb`, `plugins/range-handle-plugin.ts` `#999` / `#4285f4`, `plugins/group-labels-plugin.ts` `#00ff00`;
  - `plugins/tooltip-chart-plugin.ts` and `plugins/nearestPoint.ts` read an undocumented `--background-overlay`;
  - `plugins/axis-labels-plugin.ts` reads the host's computed `color`;
  - `plugins/time-chart-legend-plugin.ts` hard-codes its colours, which the extraction map says to replace with theme variables (Architecture §7).
  
  This feature replaces all of that with one documented theme. Each plugin feature consumes it: FEAT-011, 013, 014, 031–035.
- **Builds on:** FEAT-004 (host element and style injection into the shadow root), FEAT-005 (plugin context), FEAT-007 (GPU resources for LUT textures).

## 5. Functional requirements

**Resolution**

1. At mount, the chart resolves its theme from the host element's computed style. CSS custom properties set on the host or inherited from any ancestor (a page-wide `:root` theme, a dark-mode class) apply.
2. The library documents one set of `--chartgl-*` custom properties covering at least:
   - background;
   - text colour;
   - axis and grid colours;
   - tooltip and legend surface, border and text colours;
   - the focus-ring colour, used by keyboard-operable controls under the accessibility baseline;
   - font family and font size;
   - the categorical palette;
   - the default continuous colormap.
   
   The exact names are the implementer's choice. They are documented in TSDoc (§10) and on the theming Concepts page (FEAT-015).
3. Every property has a built-in default used when it isn't set. *Assumption:* the default text colour is the host's computed `color`, which keeps legacy `core/index.ts` behaviour, so charts inherit the surrounding text colour.
4. The categorical palette is an ordered list of colours. The colormap is named by a d3-scale-chromatic interpolator or scheme (Architecture §6). An unknown colormap name falls back to the default and is reported in development.
5. Plugins read the resolved theme through the plugin context and use it for every visual default. Per-plugin options, such as a chart's colormap option or an explicit series colour, override the theme for that plugin or series only.

**Series and category colours**

6. A series without an explicit colour gets a colour from the categorical palette, by its order among the chart's series. If the palette has fewer colours than there are series, colours repeat in order. This replaces the legacy behaviour where every uncoloured series used the single text colour.
7. Chart-type plugins that colour by category (t-SNE, design-space, pie, bars) take category colours from the same palette, unless their options supply colours.

**GPU lookup textures**

8. GPU renderers can ask the plugin context for a palette LUT texture (category index → colour) and a colormap LUT texture (normalised value → colour). LUT textures are created only when a GPU renderer asks for one, and are registered GPU resources (FEAT-007), so they are rebuilt after a context restore.
9. A theme or colormap change rebuilds only the affected LUT textures and uniforms. It never re-uploads series data (Architecture §10, §21).

**Updating the theme**

10. `refreshTheme()` re-resolves the theme from current computed styles and redraws. Every element whose colour came from the theme, DOM or GPU, then reflects the new values. The chart doesn't watch CSS changes by itself (§10 invalidation rule). The handle method is exposed by FEAT-009.
11. A theme-related option change on a plugin, such as a colormap or colour list, re-resolves only that plugin's values.
12. Plugins that draw DOM may style it with CSS `var(--chartgl-…)` references, so DOM colours can follow CSS changes before `refreshTheme()` is called. After `refreshTheme()` they always match.

**Shadow parts**

13. Overlay elements that hosts reasonably want to restyle are exposed as named shadow parts (`::part(...)`). The parts' names are listed in the documentation. This feature defines the naming convention and the parts it owns: the chart's plot area and overlays. Each plugin feature names its own parts (for example tooltip in FEAT-013, legend in FEAT-014).

**Safety**

14. Theme values are applied through CSSOM properties or SVG/DOM attributes set one value at a time. They are never concatenated into `style` strings or HTML (Architecture §11). A theme value that isn't a valid colour falls back to the default, and in development it's reported naming the property, not the value's surroundings.

## 6. Acceptance criteria

**Happy path**
- **Given** a page that sets the text-colour and grid-colour `--chartgl-*` properties on `:root` **When** a chart with ticks and grid mounts **Then** tick text and grid lines use those colours.
- **Given** a chart with three series and no explicit colours **When** it renders **Then** the series use the first three palette colours, in series order.
- **Given** a series with an explicit colour **When** it renders **Then** it uses that colour, whatever the palette.
- **Given** a palette of two colours and three uncoloured series **When** the chart renders **Then** the third series uses the first palette colour.
- **Given** no `--chartgl-*` properties anywhere and a host with computed `color: rgb(10, 20, 30)` **When** the chart mounts **Then** the theme's text colour is `rgb(10, 20, 30)`.
- **Given** a page that switches to dark mode by changing `--chartgl-*` values **When** the host calls `refreshTheme()` **Then** every theme-coloured element, SVG, HTML and GPU-drawn, shows the new values on the next frame.
- **Given** a chart-type plugin with its own colormap option **When** the chart renders **Then** that plugin uses its option, while other plugins keep the theme colormap.

**GPU textures**
- **Given** a GPU chart using the palette LUT **When** `refreshTheme()` is called with a changed palette **Then** the LUT texture is rebuilt and no series data is uploaded again. This is checked through the stubbed-GL upload count in unit tests.
- **Given** a GPU chart using a colormap LUT **When** its context is lost and restored **Then** the LUT is rebuilt and the colours are identical to before the loss.
- **Given** a chart with no GPU renderers **When** it renders **Then** no LUT texture is created and no WebGL context exists.

**Validation**
- **Given** a palette property containing an invalid colour, in a development build **When** the theme resolves **Then** that entry falls back to the default and a development error names the property.
- **Given** an unknown colormap name **When** the theme resolves **Then** the default colormap is used and a development error is reported.

**Shadow parts**
- **Given** a host stylesheet rule `chart-host::part(<documented part name>) { … }` **When** the chart renders **Then** the rule applies to that part.

**Empty states**
- **Given** a chart with no series **When** the theme resolves **Then** the resolution succeeds and the background and decorations still use theme values.

## 7. User experience

Developers theme charts the same way they theme the rest of their app: CSS variables, which can be inherited from a page theme. End users see charts that match the surrounding UI, including in dark mode once the host calls `refreshTheme()` after switching. Keyboard focus on library controls is visible in the theme's focus-ring colour (accessibility baseline).

## 8. Frontend scope

All of this is client-side library code, implemented by the Frontend Expert.

- **`chart-gl/src/core/`:**
  - theme resolution from computed style at mount and on `refreshTheme()`;
  - defaults;
  - palette assignment for uncoloured series;
  - colormap lookup via `d3-scale-chromatic`;
  - colour validation through `d3-color`;
  - the `refreshTheme()` core method;
  - theme access in `core/plugin-api`.
- **`chart-gl/src/gl/`:** building palette and colormap LUT textures, as registered GPU resources (FEAT-007).
- **Shadow-root style injection:** the stylesheet that defines defaults and part names. Inline styles in the shadow root rely on the team CSP's `style-src 'unsafe-inline'` (Architecture §11).
- **Unit tests are mandatory for the `core/` parts (AD-011):**
  - resolution with and without properties set;
  - inherited values;
  - the fallback to the host `color`;
  - invalid values;
  - palette assignment and wrap-around;
  - per-plugin overrides;
  - `refreshTheme()` invalidation;
  - LUT rebuild without data re-upload, against a stubbed GL.
- **TSDoc** that lists every `--chartgl-*` property and the parts this feature owns, so the list appears in the generated API reference. FEAT-015 writes the narrative theming page from it.

## 9. Backend scope

No backend implementation is required. chart-gl has no server and makes no network requests (Architecture §3, §5); this feature runs entirely in the browser.

## 10. Public API contract

- **CSS contract:** the documented `--chartgl-*` properties (requirement 2), each with its default, and the shadow-part names owned by this feature. They count as public API under semver (Architecture §9 versioning).
- **Core / handle:** `refreshTheme()` re-resolves the theme and redraws. FEAT-009 exposes it on `ChartGLHandle`.
- **Plugin context:** read the resolved theme (palette, colormap, colours, font); request a palette or colormap LUT texture (GPU plugins only).
- **Defaults:** the categorical palette and the colormap are open question 1. The text colour defaults to the host's computed `color` (assumption, requirement 3).

## 12. Security requirements

- Theme values come from the host page's CSS and from plugin options, which may hold consumer-supplied strings. They are applied as single CSSOM or attribute values, never concatenated into `style` strings or inserted as HTML (Architecture §11).
- Invalid values fall back to defaults. Development reports name the property, not surrounding data.

## 13. Performance requirements

- Theme changes touch only uniforms and LUT textures, never series data (Architecture §10, §21). On a 10M-point chart a `refreshTheme()` costs a LUT rebuild and one redraw, with no data upload.
- Theme resolution runs at mount and on `refreshTheme()` only, never per frame.

## 14. Error scenarios

| Scenario | Expected behaviour |
|---|---|
| Invalid colour in a property | That value falls back to its default; development report names the property |
| Unknown colormap name | Default colormap used; development report |
| Context lost while a LUT exists | LUT rebuilt on restore (FEAT-007 rebuild hook) |
| `refreshTheme()` after dispose | No-op; development error, consistent with FEAT-004's after-dispose rule |

## 15. Edge cases

- More series than palette colours: colours repeat in order (requirement 6).
- A series is removed and others shift position in the order: whether their colours shift too is open question 3.
- The host changes CSS variables without calling `refreshTheme()`: GPU colours stay stale until it's called. DOM elements styled with `var()` may already have changed (requirement 12). Documented.
- A palette given as an empty list: treated as unset, so the default palette applies.

## 16. Dependencies

- **FEAT-004** — hard. The theme resolves from the host element's computed style, and its stylesheet goes into the chart's shadow root.
- **FEAT-005** — hard. Plugins read the theme and request LUTs through the plugin context.
- **FEAT-007** — hard. LUT textures are GPU resources registered with the GL layer and rebuilt after a context restore.
- **Consumers:** every plugin and chart-type feature reads its visual defaults from the theme. FEAT-009 exposes `refreshTheme()`. FEAT-015 writes the theming Concepts page.

## 17. Out of scope

- A JavaScript theme object prop. Architecture §19 says one could be added later without structural change.
- Automatic re-theming on CSS changes or `prefers-color-scheme` changes without a `refreshTheme()` call (open question 2).
- Shipping named theme presets beyond the defaults.
- Per-plugin part names and styling: owned by each plugin feature.
- The theming documentation page: FEAT-015.

## 18. Test scenarios

- Resolution matrix: properties unset, set on the host, inherited from `:root`, and overridden on the host.
- The text-colour fallback to the host `color`.
- Palette assignment for 1, N and N+1 uncoloured series, plus mixed explicit and implicit colours.
- Invalid palette entries, an empty palette, an unknown colormap.
- `refreshTheme()` after changing variables: DOM and GPU colours update; the data upload count stays at zero.
- LUT creation only for GPU charts, and LUT rebuild after a simulated context restore.
- A `::part` rule from the host page applies.
- Manually, on a docs example: a dark-mode toggle that changes variables and calls `refreshTheme()`.

## 19. Definition of done

- [ ] Functional requirements implemented; acceptance criteria satisfied
- [ ] Unit tests for theme resolution, palette assignment, invalidation and LUT rebuild (AD-011)
- [ ] TSDoc lists every `--chartgl-*` property with its default, and the owned part names; they appear in the generated API reference
- [ ] No plugin-owned hard-coded colours remain in code moved by later features. Those features consume the theme; this feature provides it
- [ ] Colours applied through CSSOM or attributes only; the raw-HTML-sink lint passes (Architecture §11)
- [ ] LUT textures released on dispose and rebuilt on restore
- [ ] Works under the team CSP on the docs preview

## 20. Open questions

| Question | Blocks implementation? | Who or what resolves it |
|---|---|---|
| 1. Which default categorical palette and default continuous colormap ship? For example a d3-scale-chromatic categorical scheme and a perceptually uniform colormap such as viridis, or the team's brand palette. | No. The implementer picks a d3-scale-chromatic scheme provisionally; it can be swapped before 1.0 | User / design |
| 2. Should charts follow `prefers-color-scheme` or watch CSS-variable changes automatically, rather than requiring `refreshTheme()`? | No. v1: the host sets the variables and calls `refreshTheme()` | User |
| 3. When a series is removed, do the remaining uncoloured series keep their colours (colour assigned when added) or shift (colour by current position)? | No. The implementer documents the behaviour chosen | User |
