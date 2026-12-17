---
page: <page-id>
title: <Page name>
type: static-ui-spec
status: ready | blocked
source-design: <path to design.md>#<section heading>
references:
  - <path to authoritative Stitch screenshot>
implementation:
  frontend: required
  backend: not-required
---

# <Page name> — Static UI Specification

> **Static UI task.** Reproduce this page's appearance and structure inside the
> existing application. No API calls, data fetching, persistence,
> authentication, or business logic. Every control is presentational unless
> §8 explicitly permits a local-only interaction. This overrides any default
> to implement the complete client-side feature — production behaviour is
> deferred to a separate feature specification.

> **Provenance tags** used below: **[design]** approved in `design.md` ·
> **[mockup]** observed in the Stitch export · **[convention]** taken from the
> existing repository · **[assumption]** inferred here, not approved — see §13.

> Delete any section, or sub-item, that genuinely does not apply to this page.
> Do not write "N/A" headings.

## 1. Purpose and Scope

<Page purpose and intended user outcome, in two or three sentences. Where it
sits in the product and the user journey (which pages lead here, where it
leads).>

**In scope**
- <Exactly what the implementer builds: page route/file, page-specific
  components, static content, the visual states listed in §8.>

**Out of scope**
- <Everything the design depicts but this task does not implement — e.g.
  "Sign in submits nothing; authentication is a separate feature".>
- <Exclusions stated in `design.md`.>

## 2. Reference Materials

| Reference | Path | Role |
|---|---|---|
| Design spec section | `<design.md path>` — §<n> "<heading>" | Approved intent (authoritative) |
| Screenshot | `<actual path>` | Visual reference (authoritative for layout where `design.md` is silent) |
| Exported HTML | `<actual path>` | Token and structure reference only — do not copy its markup |
| <Asset> | `<actual path>` | <logo / illustration / icon> |
| Comparable page | `<repo path>` | Pattern to follow |

<If several exports exist for this page (variants, sizes, iterations), say which
one is authoritative and why, and what the others are for.>

## 3. Existing Project Conventions

- **Target location:** <file path the page should live at, following the
  repo's routing pattern> **[convention]**
- **Route:** <path and where routes are registered>
- **Layout:** <existing shell/layout component and its path — reuse it>
- **Styling:** <Tailwind / CSS modules / theme tokens — with file paths of
  token or theme definitions>
- **UI library:** <dandy-ui (installed version) or the established library>
- **Reusable components:** <path — what to reuse it for>
- **Naming & imports:** <file naming, alias such as `@/`, export style>
- **Conventions source:** <e.g. `.claude/skills/frontend-conventions` — the
  implementer should load it>
- **Tests:** <follow the project's testing convention; this spec does not
  request tests unless stated>

## 4. Page Layout and Component Hierarchy

<Outside-in description: shell, regions, main container, sections in order.
State relative sizing, alignment, and spacing.>

```
<Shell component (existing: path)>
├── <Region>
└── <Main content>
    ├── <Section 1>
    │   ├── <Element>
    │   └── <Element>
    └── <Section 2>
```

<Notes on proportions, max widths, column splits, sticky regions, scroll
containers.>

## 5. Visual Styling Requirements

| Element | Requirement | Source |
|---|---|---|
| Page background | <token / class / hex> | [design] |
| Card surface | <…> | [mockup] |
| Page title | <size step, weight, colour token> | [design] |

<Typography hierarchy, spacing rhythm, borders/radii/shadows, icon sizes,
image dimensions and object-fit. Prefer project tokens and utilities over raw
values. Mark approximate values (e.g. read from a screenshot) as such.>

## 6. Content and Static Data

**Copy** — use exactly as written:

| Location | Text |
|---|---|
| Page title | "<…>" |
| Primary button | "<…>" |

**Assets**

| Use | Source file (export) | Notes |
|---|---|---|
| <Logo> | `<actual path>` | <Copy into the project's asset location per convention; alt text> |

**Representative data** — local, typed, colocated per convention:

```ts
interface <ItemName> {
  <field>: <type>;
}

const <ITEMS>: <ItemName>[] = [
  // values taken from the mockup / design.md
];
```

## 7. Component Specifications

### <ComponentName>

- **Responsibility:** <what it renders>
- **Build with:** <existing component at path | dandy-ui `<Name>` (verified) |
  custom — reason>
- **Data:** <props or the data shape from §6>
- **Structure:** <visual anatomy>
- **Styling & variants:** <…>
- **Reuse:** <page-local or shared; if shared, which spec builds it first>

## 8. Interactions and Static UI States

**Required static presentation**
- <State> — <how it looks; how the implementer can show it, e.g. a static
  example or a local toggle>

**Optional local interaction**
- <Interaction> — <local state only; no side effects>

**Deferred (not implemented)**
- <Production behaviour the design implies but this task excludes>

## 9. Responsive Behavior

| Breakpoint (project) | Layout |
|---|---|
| <desktop ≥ …> | <…> |
| <tablet> | <…> |
| <mobile> | <…> |

<State which layouts are shown in supplied references and which are derived
from `design.md` or project conventions.>

## 10. Accessibility Requirements

- <Landmarks and semantic elements>
- <Heading outline: h1 "<…>", h2 "<…>">
- <Labels and accessible names for icon-only controls>
- <Alt text for meaningful images; empty alt for decorative>
- <Focus visibility, keyboard order, contrast notes>

## 11. Implementation Constraints

- Static UI only — no backend, API calls, data fetching, persistence,
  authentication, or authorization logic.
- No production form submission; no state management for backend workflows.
- No unrelated refactoring; no new dependencies or configuration changes
  without approval.
- Reuse existing components and conventions listed in §3.
- Use dandy-ui where it fits and is verified; do not invent its APIs.
- Do not change approved design requirements; raise discrepancies instead.
- Permitted local-only interactions: <list from §8, or "none">.

## 12. Acceptance Criteria

- [ ] <Page-specific structural check, e.g. "Three summary cards in one row
      at ≥1024px, in the order Revenue, Orders, Refunds">
- [ ] <Visual check against the authoritative screenshot>
- [ ] <Exact copy and assets from §6 are used>
- [ ] <Existing shell / shared components reused, not recreated>
- [ ] <Responsive behaviour per §9>
- [ ] <Each required state in §8 is visible>
- [ ] <Accessibility items from §10>
- [ ] No network requests, data fetching, or backend-dependent behaviour.
- [ ] Type-check, lint, and build pass with the project's own commands.

## 13. Assumptions and Open Questions

| # | Item | Type | Impact |
|---|---|---|---|
| 1 | <…> | assumption / open question / unverified | <what changes if wrong> |

<If `status: blocked`, list the blocking question first and say exactly which
sections it affects.>
