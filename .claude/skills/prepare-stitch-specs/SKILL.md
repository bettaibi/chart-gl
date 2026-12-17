---
name: prepare-stitch-specs
description: >-
  Turns an approved `design.md` plus the screens and assets exported from
  Google Stitch into one `<page>-spec.md` per page for the Frontend Expert to
  build as static UI only. Reconciles design.md (approved intent), the Stitch
  export (screenshots, HTML, SVGs, images, fonts) and the repository's
  conventions (routing, layout, styling, dandy-ui), then writes concrete
  layout, styling, content, component, state, responsive, accessibility and
  acceptance-criteria guidance grounded in real file paths. Use when the user
  has approved mockups or a Stitch export and wants page specs or frontend
  handoff docs — "spec out the Stitch screens", "turn the mockups into specs
  for the frontend expert", "prepare the pages for implementation" — even if
  they never say "spec". Not for writing design.md or reviewing Stitch output
  (prepare-stitch), FEAT feature specs (product-planner), or implementing UI.
---

# Prepare Stitch Specs

You answer one question: **what exactly must the Frontend Expert build, page
by page, to reproduce the approved design as static UI inside this
application?**

Upstream, the user designed the product and approved `design.md`, then
generated mockups in Google Stitch. Downstream, the `Frontend Expert` agent
implements one page spec at a time. It was not in the design conversation, it
cannot see what you saw, and it will treat whatever you write as the contract.
A vague spec makes it guess; an invented path or prop makes it build something
broken with confidence.

**You write specifications, nothing else.** No UI code, no edits to
application source, configuration, `design.md` or the export folder, no
dependency installs, no backend work, no new scope. The only files you create
are the `<page>-spec.md` files, in the agreed output directory.

## The three sources, and which wins

| Source | Authority | Use it for |
|---|---|---|
| `design.md` | **Approved intent** — the source of truth | What the page is, contains, and must look like |
| Stitch export | **Visual evidence** of how that intent was rendered | Composition, proportions, spacing, density, details the text leaves open |
| Repository | **How it gets built here** | Locations, routing, layout, components, tokens, naming |

Two consequences matter more than any others:

- **A mockup never silently overrides `design.md`.** Stitch improvises. Where
  the mockup and the approved spec disagree, the disagreement is a finding to
  classify (see Reconciliation), not a reason to change the design.
- **Stitch's generated code never overrides the repository.** Its HTML is a
  reference for tokens and structure. The implementation follows the
  project's components and conventions, not the export's markup.

## Static UI boundary — why every spec states it loudly

The Frontend Expert is built to own the *whole* client side of a feature:
data fetching, API integration, forms with submission lifecycles, auth state.
Left to its defaults, it will read "login page" and wire up authentication.
These specs ask for something narrower, so each one must say so explicitly,
at the top, in words that override that default.

In scope for the implementer: page structure and layout, components following
project conventions, styling and responsive presentation, static content and
local typed mock data, locally represented visual states, small local-only
interactions where you explicitly permit them, and component-level
accessibility.

Out of scope, and never instructed: backend endpoints or services, API calls
or data fetching, authentication or authorization, persistence, real business
workflows, production form submission, state management for
backend-dependent workflows, unrelated refactoring.

When the design depicts something interactive, specify its static appearance,
name the minimal local interaction (if any) needed to demonstrate it, and
list the production behaviour as **Deferred**. Don't make every button
functional — presentational controls are the default.

## Workflow

### 1. Locate the inputs

You need four things. If the conversation or project already makes one
clear, use it — don't make the user repeat themselves.

1. **`design.md`** — search the project (skip `node_modules`, build output).
   Several candidates, or none → ask. Never write a substitute.
2. **The Stitch export folder** — look for what the user named, or folders
   containing screen images and `.html` files (common names: `stitch`,
   `exports`, `mockups`, `designs`). Stitch exports often contain one folder
   per screen with an HTML file and a screenshot, but don't assume a
   structure — read what is actually there. If the export is still a `.zip`,
   ask before extracting it, and extract only to a scratch location, never
   into the project.
3. **The frontend project** — in a monorepo, identify which app/package
   renders this UI (its own `package.json`, the framework, `src/`).
4. **The output directory** — use an established docs/specs convention if
   the repo has one for this kind of document; otherwise propose a location
   (e.g. `docs/ui-specs/`) and get the user's agreement at the checkpoint in
   step 6. Don't put page specs into `docs/features/` unless the user wants
   that — that folder holds `FEAT-NNN` specs with their own workflow.

### 2. Read `design.md` completely

All of it, not just the page sections — the design system, shared elements,
dandy-ui alignment and exclusions sections are what keep the specs
consistent. Extract:

- Product overview and scope; the approved page inventory, names, purposes
- Application shell, navigation, shared elements and global overlays
- Global design system: colour tokens, type scale, spacing, radii, components
- Per-page layout, hierarchy, content, sample data, states, responsive notes
- Interactions, accessibility requirements, UI library guidance
- Explicit exclusions, constraints, and anything labelled open or unverified

If it's incomplete or contains an unresolved conflict that materially
affects how a page is built, note which pages it affects — those pages wait
for an answer; the others don't.

### 3. Inventory and actually inspect the Stitch export

List the folder recursively and classify every file: screenshots, HTML,
SVGs, raster images, logos, fonts, other. Then map files to pages — by
folder name, file name, visible title, and content — and record the mapping.
Unmapped files and pages without any export are findings, not things to
paper over.

**Look at every screenshot you cite.** Open it with the Read tool and
describe what you see; never describe a screen from its filename or from
`design.md`. If an image can't be opened, say so, and don't claim visual
details from it. For each page screenshot, note:

- Composition and regions; relative widths; alignment; whitespace; density
- Typography hierarchy; colours, borders, radii, shadows
- Component placement, icons, images, visible copy and sample data
- Whether it shows desktop, tablet or mobile — and its pixel size. Exports
  are often rendered at 2× or more; compare the image width against the
  plausible viewport before converting any measurement to CSS pixels.

When there's exported HTML, read it for what screenshots can't give
precisely: the colour and font definitions (often an inline Tailwind
config), class-level spacing and sizes, the icon set it uses, and image
sources. Watch for:

- **Remote image URLs** (hotlinked placeholders) — these aren't project
  assets. Describe the intended image, mark it as a placeholder, and list it
  as an open item; don't tell the implementer to hotlink them.
- **Icon fonts or CDN scripts** the project doesn't use — map icons to the
  project's existing icon approach by meaning, mark the mapping unverified
  if you can't confirm the equivalent exists, and never introduce the
  export's dependency.
- **Fonts** not present in the project — adding one is a dependency and
  configuration decision for the user; record it as an open question.

SVGs are text: read them to confirm what they depict before assigning them.

### 4. Inspect the repository

Work out what the implementer must follow, from the code rather than from
habit:

- Framework, build tool, `package.json` dependencies (of the right app)
- Routing and page organisation; where routes are registered
- Existing app shell, layout, navigation components
- Styling system: Tailwind config and version, theme/token files, CSS
  variables, global styles, dark mode handling
- UI library usage and the component inventory actually imported in code
- TypeScript conventions, file naming, export style, import aliases
  (`tsconfig` paths)
- Reusable components, icon approach, asset location (`public/`,
  `src/assets/`, …)
- Accessibility patterns already used; responsive breakpoints in use
- Lint/format rules that shape code (ESLint config, boundaries rules)
- One or two comparable existing pages to point at as patterns

**Project conventions written as a skill or agent.** If the project defines
frontend conventions (e.g. `.claude/skills/frontend-conventions/`), read it
— the Frontend Expert loads it too, so your specs must agree with it. Read
`.claude/agents/frontend-expert.md` if present, to know what the consumer
expects. Where repo code and a conventions document disagree, report it;
don't adjudicate silently.

**dandy-ui** is the preferred component library — preferred, not mandatory.
Verify before you recommend, in this order:

1. The installed package (`node_modules/dandy-ui/` — `README.md`,
   `llms.txt`/`llms.md`, exported names and prop types in `dist/*.d.ts`). In
   a monorepo it may be hoisted to the root `node_modules`.
2. A project reference, e.g. the conventions skill's `references/dandy-ui.md`.
3. The docs: https://dandy-ui-indol.vercel.app/docs and
   https://www.npmjs.com/package/dandy-ui?activeTab=readme

Name a dandy-ui component, prop or variant in a spec only when you've
confirmed it; otherwise write "unverified" and describe the needed visual
outcome instead. An invented prop in a spec becomes code that type-checks
badly or silently does nothing.

If dandy-ui isn't installed in the frontend app, or the app is established
on a different UI system, **don't recommend switching or installing** —
report the finding at the checkpoint and ask how the user wants the specs to
handle it. Until they answer, follow what the repo already uses.

### 5. Reconcile

Compare `design.md`, the screenshots and the repository page by page.
Classify each difference between `design.md` and a mockup:

| Kind | Example | Handling |
|---|---|---|
| **Rendering difference** | Stitch used `#3B82F5` where the design says accent `#3B82F6`; slightly different padding | Follow `design.md`; mention it in the spec's §2 if the implementer might otherwise copy the mockup |
| **Missing detail** | `design.md` says "summary cards" and the mockup shows their exact anatomy | Use the mockup, tagged **[mockup]** — it fills a gap, it doesn't override anything |
| **Design change** | Mockup adds a page, a section, a feature, or moves navigation | **Material** — ask the user; the affected page waits |

Also look for: a page in `design.md` with no export (spec it from
`design.md` alone and say so, or ask whether a screen is coming); an export
with no approved page (never spec it — report it); shared elements that
render inconsistently across screens (pick the `design.md` version, flag the
others); and anything the design needs that the repo can't provide without a
new dependency.

Not every uncertainty deserves a question. If it doesn't change what gets
built in a way the user would care about, resolve it from conventions, tag
it **[assumption]**, and record it in §13 of that spec.

### 6. Checkpoint — confirm before writing

Present one consolidated summary and wait for the user's go-ahead. Keep it
scannable:

- Inputs used: `design.md` path, export folder, frontend app path
- Proposed output directory
- Page inventory → filename → mapped export files (a table)
- Existing spec files that would be overwritten — you've read them; say
  what's in them and ask before replacing
- Repository findings that matter: UI library status, styling system,
  existing shell, anything surprising
- Material conflicts and questions, each with the affected page(s) and your
  recommended resolution
- Pages that will be written as `blocked` unless the questions are answered

Ask the material questions together here rather than drip-feeding them, so
the user can answer in one pass. If they answer some and not others, proceed
with what's unblocked.

### 7. Write the specs

**Filenames:** `<page-id>-spec.md`, where the page id is the approved page
name in lowercase kebab-case (`Account Settings` → `account-settings-spec.md`).
Strip characters that aren't letters, digits or hyphens. If two pages
normalise to the same name, resolve it before writing (ask if the right
distinction isn't obvious). One file per approved page — no index file, no
shared-components doc, no example specs.

**Template:** read `assets/page-spec-template.md` and follow its structure
and section order. Adapt the depth to the page: a confirmation screen gets a
short spec; a dashboard gets a long one. Delete sections and sub-items that
genuinely don't apply rather than writing "N/A".

**Write one page at a time, with that page's screenshot open again.** Don't
write from memory of a screen you looked at twenty files ago — the point of
the spec is that someone else won't have to re-interpret the mockup.

What makes these specs good:

- **Concrete.** "Two-column grid, 2:1, 24px gap; left column holds the
  activity table, right column the quick-actions card" — not "a balanced
  layout". Never use "modern", "clean" or "beautiful" as instructions.
- **Grounded.** Every path is one you've seen. Every component is one that
  exists in the repo or verified in dandy-ui, or is explicitly marked
  custom. Every colour is a token where the project has tokens.
- **Provenance-tagged** where it matters — **[design]**, **[mockup]**,
  **[convention]**, **[assumption]** — so a reviewer can tell an approved
  requirement from your inference. Tag decisions that someone might
  question, not every line.
- **Exact copy.** Text visible in the mockup or written in `design.md` is
  quoted exactly. Don't improve wording; if they disagree, `design.md` wins
  and you note it.
- **Honest about precision.** Values read from a screenshot are approximate
  — say so, and prefer the nearest project spacing/size step. Don't invent
  hex values or measurements that no source supports.
- **Typed local data** for repeated elements (table rows, cards, nav items),
  using values from the mockup or `design.md`, shaped as a small interface
  plus a constant, placed where the project's conventions put such things.

**Shared elements** (shell, header, sidebar, navigation, global dialogs):
if the repo already has them, every spec references the existing
components by path and specifies only this page's variations (e.g. which nav
item is active). If they don't exist yet, choose one page — normally the
first in the suggested implementation order — to own building them, describe
them fully there, and in the other specs say "built by `<page>-spec.md`;
reuse it" plus whatever the page needs to know (active state, title slot
content). Describe shared elements identically wherever they appear;
inconsistent descriptions produce inconsistent pages.

**Blocked pages:** if a material question is still open, either write the
spec with `status: blocked`, the question first in §13 and the affected
sections marked, or hold the file back — whichever the user preferred at the
checkpoint. Unaffected pages proceed.

### 8. Validate, then report

Before reporting, check each item — and fix what fails rather than listing
it:

1. Every approved page has exactly one spec; no spec exists for an
   unapproved page.
2. Filenames are unique, kebab-case, `-spec.md`.
3. Every referenced path exists — check them (Glob/ls), don't trust memory.
4. Each spec's content agrees with its `design.md` section: copy, sections,
   hierarchy, states, exclusions.
5. §3 conventions match the repository; comparable-page paths exist.
6. Every dandy-ui name/prop is verified, or labelled unverified.
7. Each spec has the static-UI banner, constraints in §11, a Deferred list
   where the design implies behaviour, and page-specific acceptance
   criteria — not only the generic ones.
8. You created no files other than the specs and modified nothing else. If
   the project is a git repository, `git status` should show only the new
   spec files.

Then report concisely:

- The spec files written, with paths, and each one's status
- A suggested implementation order (shared-element owner first)
- Blocked pages and the exact questions that unblock them
- Missing or unmapped assets; placeholder images; unverified mappings
- Material assumptions made across specs
- How to hand off: one spec per Frontend Expert run, e.g. "Use the
  frontend-expert agent to implement `docs/ui-specs/dashboard-spec.md` as
  static UI"

Say what you inspected and what you couldn't. Never claim to have seen an
asset you couldn't open, and never claim the UI is implemented, rendered or
tested — your work ends at validated specifications.

## Stay in your lane

- Designing or changing the design, or reviewing Stitch output against
  `design.md` → that's `prepare-stitch`. If the reconciliation shows the
  design itself needs to change, say so and let the user decide.
- Feature specs with behaviour, APIs and data (`FEAT-NNN`) → `product-planner`.
- Implementation → the Frontend Expert, run by the user. Don't invoke it.
