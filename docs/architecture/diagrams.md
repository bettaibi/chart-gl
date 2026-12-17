# Architecture diagrams — chart-gl

> Drawn from [Architecture.md](Architecture.md), last updated 2026-12-15.
> Architecture.md is the source of truth: if this file disagrees with it, this
> file is wrong. To change a diagram, change Architecture.md and ask the
> Architect to redraw it.
>
> The two C4 views are drawn as Mermaid flowcharts with C4-style labels,
> because Mermaid's C4 layout overlaps labels at this many elements. Dashed
> arrows are asynchronous.

## 1. System context

Application developers embed chart-gl in their React apps, end users interact with those charts, and maintainers ship it through GitHub, npm and Vercel. Drawn from Architecture.md §5, actors and external systems.

```mermaid
flowchart TB
  dev["Application developer<br/>[Person]<br/>Composes ChartGL with plugins, writes custom plugins, reads the docs"]
  enduser["End user<br/>[Person]<br/>Pans, zooms, hovers and selects on charts"]
  maint["Maintainer<br/>[Person]<br/>Develops and releases chart-gl"]

  sys["chart-gl<br/>[System]<br/>WebGL React chart library, its docs site and release pipeline"]

  host["Host application<br/>[External system: React 18/19 app]<br/>Embeds ChartGL and supplies data"]
  gpu["Browser WebGL2 / GPU<br/>[External system]<br/>Executes shaders, holds textures and buffers"]
  d3["D3.js modules<br/>[External system]<br/>d3-scale, d3-axis, d3-selection, d3-shape, d3-array, d3-color, d3-scale-chromatic"]
  npm["npm registry<br/>[External system]<br/>Distributes the package"]
  gh["GitHub<br/>[External system]<br/>Hosts the repository, runs the release pipeline"]
  vercel["Vercel<br/>[External system]<br/>Builds pull-request previews, hosts the static docs site"]

  enduser -->|"Uses charts — HTTPS"| host
  host -->|"Embeds ChartGL, streams data — in-process ES import, sync"| sys
  dev -->|"Installs package — HTTPS"| npm
  dev -->|"Reads docs — HTTPS"| vercel
  maint -->|"Pushes changes, merges releases — git over HTTPS/SSH"| gh
  gh -->|"Runs release pipeline"| sys
  sys -->|"Draws marks — WebGL2 API, in-process"| gpu
  sys -->|"Scales, axes, shapes — ES imports, in-process"| d3
  sys -.->|"Publishes package — HTTPS (OIDC, provenance), async"| npm
  sys -.->|"Deploys production docs — HTTPS, async"| vercel
  gh -.->|"Triggers preview deployments — Vercel GitHub integration, async"| vercel
```

## 2. Containers

The npm package is the runtime product. The docs site consumes it like any other consumer, and the release pipeline builds both and ships them. Drawn from Architecture.md §5, containers.

```mermaid
flowchart TB
  dev["Application developer<br/>[Person]"]
  enduser["End user<br/>[Person]"]
  maint["Maintainer<br/>[Person]"]
  host["Host application<br/>[External system: React 18/19 app]"]

  subgraph sys["chart-gl [System]"]
    pkg["chart-gl package<br/>[Container: TypeScript, Vite library mode, WebGL2, React peer]<br/>Chart core, data stores, renderers, chart-type and interaction plugins, ChartGL component"]
    docs["chart-gl-doc site<br/>[Container: Next.js App Router, Nextra, static export]<br/>Guides, API reference, live examples for every component and plugin"]
    pipe["Release pipeline<br/>[Container: GitHub Actions, Changesets]<br/>Typecheck, lint, test, build; publish package; deploy docs"]
  end

  gpu["Browser WebGL2 / GPU<br/>[External system]"]
  d3["D3.js modules<br/>[External system]"]
  npm["npm registry<br/>[External system]"]
  gh["GitHub<br/>[External system]"]
  vercel["Vercel<br/>[External system]"]

  enduser -->|"Uses — HTTPS"| host
  host -->|"Imports ChartGL, streams data via handle — in-process ES import, sync"| pkg
  dev -->|"Installs package — HTTPS"| npm
  dev -->|"Reads docs, runs examples — HTTPS, served by Vercel"| docs
  maint -->|"Pushes, merges — git over HTTPS/SSH"| gh
  gh -->|"Triggers on PR and merge"| pipe

  pkg -->|"Draws marks — WebGL2 API, sync, in-process"| gpu
  pkg -->|"Scales, axes, shapes — ES imports, in-process"| d3
  docs -->|"Renders live examples — workspace import, client-side, sync"| pkg

  pipe -->|"Builds and tests"| pkg
  pipe -->|"Builds static export"| docs
  pipe -.->|"Publishes — HTTPS (OIDC, provenance), async"| npm
  pipe -.->|"Deploys production static export on release — HTTPS, async"| vercel
  gh -.->|"Triggers preview builds — Vercel GitHub integration, async"| vercel
```

## 3. Entity-relationship diagram

These are the runtime concepts every plugin, renderer and doc page must name the same way. A chart owns its viewport, layers, plugins and series. Series own their data stores, and chart-type plugins own the renderers and transforms that draw them. Drawn from Architecture.md §8 — same entity names, same cardinality.

```mermaid
erDiagram
  ChartGL ||--o| Chart : mounts
  Chart ||--|| Viewport : has
  Viewport ||--|{ Scale : drives
  Chart ||--|{ Layer : "renders into"
  Chart ||--|| Theme : resolves
  Chart ||--o{ Plugin : installs
  Chart ||--o{ Series : holds
  Series ||--|| DataStore : "stores data in"
  Plugin }o--o{ Series : reads
  Plugin ||--o{ Renderer : owns
  Plugin ||--o{ Transform : applies
  Transform ||--|| DataStore : derives
  Renderer }o--|| Layer : "draws on"
  Renderer ||--o{ GpuResource : allocates

  Chart {
    string id PK
    enum coordinateSystem "cartesian | polar"
    enum state "active | context-lost | disposed"
  }
  Viewport {
    enum mode "auto | fixed | follow"
    object constraints "bounds, extents, aspect lock"
  }
  Scale {
    enum axis "x | y | angle | radius"
    enum type "linear | time | index"
  }
  Layer {
    enum kind "gl (lazy) | svg | html | events"
  }
  Plugin {
    string name PK "unique per chart"
    enum kind "chart-type | interaction | decoration"
    enum supportedCoordinates "cartesian | polar"
  }
  Series {
    string id PK "unique per chart"
    string name
    string color
    boolean visible
  }
  DataStore {
    enum kind "columns | matrix | records"
    int revision
    object pendingDeltas "head and tail ranges to sync"
  }
  Transform {
    enum kind "stack | bin"
    int inputRevision
  }
  Renderer {
    enum kind "line | area | rect | point | heatmap | arc | radial | glyph"
    enum backend "webgl | svg"
  }
  GpuResource {
    enum kind "texture | buffer | program"
    int bytes "cache of a DataStore, never the source of truth"
  }
  Theme {
    object palette "categorical colours"
    object colormap "heatmap LUT"
  }
```
