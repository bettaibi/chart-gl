# Architecture diagrams — Cutnote

Last updated 2026-09-02.

## 1. System context

Agency staff and their clients use Cutnote; staff sign in through Google.

```mermaid
C4Context
  title System context — Cutnote
  Person(staff, "Agency staff", "Upload cuts, invite clients, resolve comments")
  Person(client, "Client reviewer", "Watch cuts and leave comments")
  System(cutnote, "Cutnote", "Timestamped video feedback")
  System_Ext(google, "Google Workspace", "Staff sign-in")
  Rel(staff, cutnote, "Reviews and resolves", "HTTPS")
  Rel(client, cutnote, "Comments on cuts", "HTTPS")
  Rel(cutnote, google, "Authenticates staff", "OIDC")
```

## 2. Containers

A single API owns the database; video goes straight between browser and R2.

```mermaid
C4Container
  title Containers — Cutnote
  Person(staff, "Agency staff")
  Person(client, "Client reviewer")
  System_Boundary(cutnote, "Cutnote") {
    Container(web, "Web app", "React, Vite", "Review UI for staff and clients")
    Container(api, "API", "Hono on Workers", "Business rules, authorization, signed upload URLs")
    Container(cache, "Comment cache", "Redis", "Hot comment threads")
    ContainerDb(db, "Database", "Postgres (Neon)", "System of record")
    ContainerDb(videos, "Video store", "R2", "Uploaded cuts")
  }
  System_Ext(google, "Google Workspace", "Staff sign-in")
  Rel(staff, web, "Uses", "HTTPS")
  Rel(client, web, "Uses", "HTTPS")
  Rel(web, api, "Calls", "HTTPS/JSON, sync")
  Rel(web, videos, "Uploads and plays cuts", "HTTPS signed URLs, sync")
  Rel(api, db, "Reads and writes", "SQL via Hyperdrive")
  Rel(api, cache, "Caches comment threads", "RESP")
  Rel(api, google, "Authenticates staff", "OIDC")
```

## 3. Entity-relationship diagram

Organizations are the tenant boundary; comments outlive their authors.

```mermaid
erDiagram
  Organization ||--o{ Membership : grants
  User ||--o{ Membership : holds
  Organization ||--o{ Cut : owns
  Cut ||--o{ Comment : collects
  User ||--o{ Comment : writes

  Organization {
    uuid id PK
  }
  User {
    uuid id PK
  }
  Membership {
    uuid user_id PK, FK
    uuid organization_id PK, FK
    enum role "staff | client"
  }
  Cut {
    uuid id PK
    uuid organization_id FK "tenant boundary"
  }
  Comment {
    uuid id PK
    uuid cut_id FK
    uuid author_id FK
    enum status "open | resolved"
  }
```
