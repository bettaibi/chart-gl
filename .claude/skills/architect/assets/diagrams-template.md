# Architecture diagrams — <Project name>

> Drawn from [Architecture.md](Architecture.md), last updated YYYY-MM-DD.
> Architecture.md is the source of truth: if this file disagrees with it, this
> file is wrong. To change a diagram, change Architecture.md and ask the
> Architect to redraw it.

## 1. System context

<One sentence: who uses the system and what it depends on. Drawn from
Architecture.md §5, actors and external systems.>

```mermaid
C4Context
  title System context — <Project name>
  Person(user, "<User type>", "<What they do with the system>")
  System(sys, "<Project name>", "<What the system does>")
  System_Ext(ext, "<External system>", "<What it provides>")
  Rel(user, sys, "<Uses for what>", "<HTTPS>")
  Rel(sys, ext, "<Uses for what>", "<Protocol>")
```

## 2. Containers

<One sentence: the deployable parts and how they talk. Drawn from
Architecture.md §5, containers.>

```mermaid
C4Container
  title Containers — <Project name>
  Person(user, "<User type>")
  System_Boundary(sys, "<Project name>") {
    Container(web, "<Web app>", "<Technology>", "<Responsibility>")
    Container(api, "<API>", "<Technology>", "<Responsibility>")
    ContainerDb(db, "<Database>", "<Technology>", "<What it is authoritative for>")
  }
  System_Ext(ext, "<External system>", "<What it provides>")
  Rel(user, web, "Uses", "HTTPS")
  Rel(web, api, "<Calls>", "<HTTPS/JSON, sync>")
  Rel(api, db, "<Reads and writes>", "<SQL>")
  Rel(api, ext, "<What>", "<Protocol, sync/async>")
```

## 3. Entity-relationship diagram

<One sentence: the core entities and who owns what. Drawn from
Architecture.md §8 — same entity names, same cardinality.>

```mermaid
erDiagram
  EntityA ||--o{ EntityB : "<verb>"

  EntityA {
    uuid id PK
  }
  EntityB {
    uuid id PK
    uuid entity_a_id FK
  }
```
