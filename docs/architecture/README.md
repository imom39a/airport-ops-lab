# Application architecture

Airline Ops Lab is a modular airline operations application for synthetic demos,
training and controlled integration experiments. A React workspace shell connects
to one TypeScript Node service. The service owns authorization, operational
commands, SQLite persistence, simulation, source adapters and live delivery.

This guide describes the implemented application as of 2026-10-10. Start with
the system overview, then follow the relevant boundary or request flow.

| Document | Explains |
| --- | --- |
| [System structure](system-structure.md) | Components, package dependencies, UI modules and API boundaries |
| [Tenancy and authentication](tenancy-and-authentication.md) | Shared and dedicated tenants, named and Demo credentials, roles, grants and revocation |
| [Agent authorization](agent-authorization.md) | Agent identity, exact authority targets, bounded mandates and shared execution |
| [Operations and data](operations-and-data.md) | Domain records, atomic commands, simulation, receipts, live updates and recovery |
| [Integrations and devices](integrations-and-devices.md) | Provider ownership, source cutover, customer fields, client naming and the paired reader |
| [Deployment and evolution](deployment-and-evolution.md) | Development, production, Docker, the writer lease, backup and future architecture |

## System overview

```mermaid
flowchart TB
    Employee["Employee or Demo participant"] --> UI["React platform UI"]
    UI -->|"HTTP queries and commands"| Service["Node application service"]
    Service -->|"SSE live updates"| UI
    UI -->|"Open paired tab"| Reader["Boarding pass reader emulator"]
    Reader <-->|"WebSocket scans and results"| Service
    Service --> Auth["Identity and scoped authorization"]
    Service --> Authority["Operational authority and simulator"]
    Service --> Sources["Integration and schema runtimes"]
    Auth --> DB[("SQLite on a persistent local volume")]
    Authority --> DB
    Sources --> DB
    Sources <-->|"Approved adapter contracts"| Provider["Controlled provider or authorized backend"]
```

The production UI, API, simulator, SSE and reader bridge share one origin and
one application process. The optional controlled provider is an independent
process used to prove external observations and effects. Repository packages
define code boundaries within this deployment. They are not separate services.

## Architecture rules

- A named login identifies an employee. Explicit grants determine what the
  employee can read, administer and operate.
- A tenant owns workspaces. A synthetic run belongs to one workspace and has
  separate participant membership. Connected records retain their tenant and
  authoritative source namespace across overlapping workspace views.
- Employee commands and generated simulator work pass through the same
  operational rules. Synthetic state, receipts and journal changes commit
  together.
- A locally accepted external request is not a confirmed provider effect.
  Recovery uses the original request and destination.
- Module availability, rollout, user authority and source readiness are
  independent checks. A feature flag grants no access.
- SQLite has one application writer. Persistent server history survives browser
  reloads; browser intent records do not supply authority.

## Implemented and planned boundaries

| Area | Current status |
| --- | --- |
| React shell, Radix controls and migrated feature modules | Implemented; `/app/` is the primary entry |
| Named identity and explicit Demo access | Implemented with separate credential realms |
| Tenant/workspace grants, synthetic runs and connected observations | Implemented |
| Controlled HTTP and snapshot inventory adapters | Implemented laboratory contracts; real airline enablement needs provider acceptance |
| SSE operational delivery and WebSocket reader bridge | Implemented |
| Centrifugo delivery gateway | Product selected in ADR 0015; adoption remains proposed |
| Agent authorization foundation | Implemented; explicit grants and current mandates remain required |
| Shared task execution and Gate adapter | Implemented synthetic checkpoint; explicit Gate enablement and checked acceptance apply |
| PostgreSQL and multiple authority writers | Later growth stage; not the current deployment |
| Worldstream | Undecided; no kernel dependency selected |

See [deployment and evolution](deployment-and-evolution.md#planned-evolution)
for the decision links and the boundaries future work must preserve.

## Source context and decisions

The captured airline material describes reference airport workflows and an
earlier enterprise architecture. Its launcher, JVMs, cache grids, SOA and TIBCO
components are source claims, not dependencies of this application. The
[captured architecture text](../../context/source-captures/knowledge-transfer-2026-10-04/pages/016.txt)
and [following explanation](../../context/source-captures/knowledge-transfer-2026-10-04/pages/017.txt)
provide that context. The diagram in local capture `screenshots/029.jpg` was
also inspected. Original screenshots remain unchanged and local.

Accepted application decisions live in [ADRs](../adr/). Current code owns the
implemented behavior; specifications own approved contracts and label proposed
work. These docs explain those boundaries without turning reference-system
claims or future designs into shipped features.

For setup commands, use the [running guide](../development/running-the-lab.md)
and [UI platform guide](../development/ui-platform.md). For changes and acceptance,
use the [agent execution workflow](../agents/execution-workflow.md).
