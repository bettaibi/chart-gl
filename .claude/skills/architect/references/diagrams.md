# Writing diagrams.md

`docs/architecture/diagrams.md` is a picture of `Architecture.md`, drawn for
the people following the project — not a second source of truth, and not
something downstream skills read. The fillable template is
`assets/diagrams-template.md`.

## Contents

- [What it is for](#what-it-is-for)
- [Source of truth](#source-of-truth)
- [The three diagrams](#the-three-diagrams)
- [C4 context and container syntax](#c4-context-and-container-syntax)
- [ERD syntax](#erd-syntax)
- [Existing projects](#existing-projects)
- [Checking before you finish](#checking-before-you-finish)
- [Smells](#smells)

## What it is for

The user reads this file to see, in one page, what the system is made of, how
the parts talk to each other, and what the core data looks like — and to spot
a wrong decision before it reaches a feature spec. A diagram is how they
check your understanding against theirs quickly.

Claude and the other skills don't need it: they read `Architecture.md`, whose
§5 and §8 tables carry the same facts in text. That's why the diagrams live in
their own file — keeping the Mermaid source out of the document every
downstream agent loads.

## Source of truth

- **Derived, never independent.** Every box, arrow, entity and relationship
  comes from `Architecture.md` §5 and §8. If you need something in a diagram
  that isn't in those sections, the section is incomplete — add it there
  first, then draw it.
- **Regenerated together.** Any change to `Architecture.md` that touches
  components, external systems, communication, entities or relationships
  regenerates `diagrams.md` in the same pass, and bumps its date to match.
  Changes elsewhere in the document leave it alone.
- **Architecture.md wins.** The banner at the top of the file says so. If the
  two disagree, the diagram is wrong.
- **Hand edits are a signal, not noise.** If `diagrams.md` contains something
  `Architecture.md` doesn't — the user may have edited it to show what they
  want — don't silently overwrite it. Name the difference and ask whether it's
  an intended change to the architecture.

## The three diagrams

| Diagram | Drawn from | Shows | Leaves out |
|---|---|---|---|
| **System context** (C4 level 1) | §5 actors and external systems | The system as a single box; every kind of user; every external system it depends on; what flows between them | Anything inside the system |
| **Containers** (C4 level 2) | §5 containers | Each separately deployable or separately run part — web app, admin app, API, worker, database, queue, blob store, cache — with its technology and one-line responsibility; every arrow labelled with what and how (protocol, sync/async); external systems at the edge | Components, modules, classes, endpoints |
| **ERD** | §8 entities and relationships | Core entities; every relationship with its cardinality and a verb; keys; the few attributes that carry an architectural rule (tenant id, role on a join entity, a status that drives a state machine) | Column lengths, nullability, indexes, constraints, audit columns, every other field |

No C4 level 3 or 4. Component and code diagrams go stale with the first
refactor and sit below the architecture's altitude.

**Size.** A container diagram past roughly a dozen boxes, or an ERD past
roughly fifteen entities, stops being readable. Split the ERD by the
functional areas in §21 — one `erDiagram` block each, repeating the entity at
each seam so the joins are visible. A container diagram that big usually means
the system really is several systems; draw one context diagram and one
container diagram per system.

## C4 context and container syntax

Use Mermaid's C4 diagrams first:

````markdown
```mermaid
C4Context
  title System context — Acme Review
  Person(agency, "Agency staff", "Uploads cuts, resolves comments")
  Person(client, "Client reviewer", "Watches cuts, leaves timestamped comments")
  System(acme, "Acme Review", "Video review and feedback workflow")
  System_Ext(idp, "Google Workspace", "Staff sign-in (OIDC)")
  System_Ext(email, "Postmark", "Transactional email")
  Rel(agency, acme, "Manages projects", "HTTPS")
  Rel(client, acme, "Reviews cuts", "HTTPS")
  Rel(acme, idp, "Authenticates staff", "OIDC")
  Rel(acme, email, "Sends notifications", "HTTPS API")
```
````

````markdown
```mermaid
C4Container
  title Containers — Acme Review
  Person(agency, "Agency staff")
  System_Boundary(acme, "Acme Review") {
    Container(web, "Web app", "React, Vite", "Review UI for staff and clients")
    Container(api, "API", "Hono on Workers", "Business rules, authorization")
    ContainerQueue(jobs, "Transcode queue", "Cloudflare Queues", "Decouples uploads from transcoding")
    Container(worker, "Transcoder", "Worker", "Produces HLS renditions")
    ContainerDb(db, "Database", "Postgres", "System of record")
    ContainerDb(blobs, "Video store", "R2", "Originals and HLS renditions")
  }
  System_Ext(email, "Postmark", "Transactional email")
  Rel(agency, web, "Uses", "HTTPS")
  Rel(web, api, "Calls", "HTTPS/JSON, sync")
  Rel(api, db, "Reads and writes", "SQL")
  Rel(api, blobs, "Stores uploads", "S3 API")
  Rel(api, jobs, "Enqueues transcodes", "async")
  Rel(jobs, worker, "Delivers jobs", "async")
  Rel(worker, blobs, "Writes renditions", "S3 API")
  Rel(api, email, "Sends notifications", "HTTPS API, async")
```
````

The element kinds: `Person`, `System`, `System_Ext`, `Container`,
`ContainerDb`, `ContainerQueue`, `Container_Ext`, grouped with
`System_Boundary(id, "label") { … }`. Arrows are `Rel(from, to, "what",
"how")`; `Rel_D`, `Rel_U`, `Rel_L`, `Rel_R` nudge direction. If boxes crowd,
add `UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")` as the last
line.

**Fallback.** Mermaid's C4 support is experimental and its automatic layout is
weak: with more than about eight boxes, labels overlap and arrows cross. When
that happens, draw the same diagram as a `flowchart` with C4-style labels — it
renders reliably everywhere:

````markdown
```mermaid
flowchart TB
  agency["Agency staff<br/>[Person]"]
  subgraph acme["Acme Review [System]"]
    web["Web app<br/>[Container: React, Vite]<br/>Review UI for staff and clients"]
    api["API<br/>[Container: Hono on Workers]<br/>Business rules, authorization"]
    db[("Database<br/>[Container: Postgres]<br/>System of record")]
  end
  email["Postmark<br/>[External system]"]
  agency -->|"Uses — HTTPS"| web
  web -->|"Calls — HTTPS/JSON, sync"| api
  api -->|"Reads and writes — SQL"| db
  api -.->|"Sends notifications — async"| email
```
````

Same content either way: every label says what the element is and what it
does, every arrow says what and how. In the fallback, draw async arrows
dashed (`-.->`).

## ERD syntax

Write cardinality in `Architecture.md` §8 with the notation on the left; draw
it with the Mermaid markers on the right. The marker on each side of `--`
describes the entity on that side.

| §8 notation | Meaning | Mermaid, left side | Mermaid, right side |
|---|---|---|---|
| `1` | exactly one | `\|\|` | `\|\|` |
| `0..1` | zero or one | `\|o` | `o\|` |
| `0..N` | zero or more | `}o` | `o{` |
| `1..N` | one or more | `}\|` | `\|{` |

So the §8 row *Organization 1 — 0..N Project, "owns"* becomes
`Organization ||--o{ Project : owns`.

````markdown
```mermaid
erDiagram
  Organization ||--o{ User : employs
  Organization ||--o{ Project : owns
  Project ||--o{ Membership : grants
  User ||--o{ Membership : holds
  Project ||--o{ Comment : collects

  Organization {
    uuid id PK
  }
  User {
    uuid id PK
    uuid organization_id FK
  }
  Project {
    uuid id PK
    uuid organization_id FK "tenant boundary"
  }
  Membership {
    uuid user_id PK, FK
    uuid project_id PK, FK
    enum role "owner | editor | viewer"
  }
  Comment {
    uuid id PK
    uuid project_id FK
    enum status "open | resolved"
  }
```
````

- **Entity names match §8 exactly**, same spelling and case. A diagram that
  says `Member` while the prose says `Membership` creates the naming conflict
  §8 exists to prevent.
- **Attributes: keys plus anything §8 attaches a rule to.** Mermaid requires a
  type before each attribute name; use the conceptual type (`uuid`, `string`,
  `enum`, `timestamp`), never a column type like `varchar(255)`. A short quoted
  comment can say why an attribute is there.
- **Every relationship gets a verb** — `owns`, `holds`, `collects`. An
  unlabelled line tells the reader that two things are related, not how.
- Entities with nothing worth listing can skip the attribute block entirely.

## Existing projects

Draw what `Architecture.md` describes, including its *current*, *intended*
and *needs migration* markings. Put the marker in the label —
`Container(cache, "Cache (planned)", …)`, `"Sessions (to migrate)"` — so the
picture never shows something as built when it isn't. When the target differs
a lot from the current system, draw two container diagrams, current and
target, rather than one that mixes both.

## Checking before you finish

Walk both files side by side:

- Every actor and external system in §5 is on the context diagram, and
  nothing else is.
- Every container in §5 is on the container diagram, with the same name and
  technology, and every "calls / uses" entry is an arrow with the same
  protocol.
- Every entity in §8 is in the ERD and every relationship row is a line with
  the same cardinality, translated with the table above.
- The date at the top of `diagrams.md` matches `Architecture.md`.
- Each block is valid Mermaid: one diagram type per block, matching braces,
  quoted labels wherever they contain punctuation.

## Smells

- A box, arrow or entity that doesn't appear in `Architecture.md`
- Arrows with no label, or a label with no protocol
- Components or classes inside a container (that's C4 level 3)
- An ERD listing every column, with types and lengths
- Entity names that differ from §8
- A diagram date older than the document it was drawn from
- Tables or explanations duplicated from `Architecture.md` under the diagrams —
  one sentence per diagram is enough; the prose lives in the document
