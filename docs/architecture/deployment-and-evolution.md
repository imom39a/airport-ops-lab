# Deployment and evolution

[Architecture home](README.md)

The current deployment is one portable Node application with SQLite on a local
persistent volume. Development uses a Vite frontend and backend process behind
one browser origin. Production serves built frontend assets from the backend.
Multiple authority writers and a delivery gateway are separate future changes.

## Local development topology

```mermaid
flowchart LR
    Browser["Browser at 127.0.0.1:4317"] --> Vite["Vite platform server"]
    Vite --> Assets["React source, assets and HMR"]
    Vite -->|"Proxy API, health and WebSocket"| Node["Node service at 127.0.0.1:4318"]
    Node --> DB[("data/airline-ops.sqlite")]
    Node <-->|"Optional approved HTTP adapter"| Provider["Independent controlled provider"]
```

`scripts/dev.mjs` starts both processes. Vite proxies `/api` and `/health`,
including WebSocket traffic. The browser's configured origin remains the Vite
origin. Default ports are 4317 for the UI and 4318 for the service. `OPS_UI_PORT`
and `OPS_PORT` can change them.

Use the repository's pinned Node and pnpm versions through the wrapper:

```sh
scripts/agent-env.sh --doctor
scripts/agent-env.sh pnpm install --frozen-lockfile
scripts/agent-env.sh cp .env.example .env
scripts/agent-env.sh pnpm dev
```

The example environment selects the full module configuration. Named identity
and staff credentials still require protected explicit setup. The controlled
provider is optional; ordinary synthetic visitor runs need no cloud credential.

Source: [development launcher](../../scripts/dev.mjs),
[Vite proxy](../../apps/platform-ui/vite.config.ts) and
[running guide](../development/running-the-lab.md).

## Production topology

```mermaid
flowchart TB
    Browser["Employee browser and paired reader"] -->|"HTTPS at configured public origin"| Edge["TLS reverse proxy when hosted"]
    Edge -->|"HTTP, unbuffered SSE and WebSocket upgrade"| App["One Node application container or process"]
    App --> Assets["Built platform UI and control catalog"]
    App --> Runtime["API, identity, simulator, sources and reader bridge"]
    Runtime --> DB[("Persistent local SQLite volume")]
    Runtime --> Config["Protected auth, module and provider configuration"]
    Runtime <-->|"Approved outbound HTTP"| Provider["Authorized backend or controlled provider"]
```

The reverse proxy is a hosting component, not a selected repository dependency.
Local production can connect directly over its configured HTTP origin. Hosted
TLS termination must preserve streaming responses and WebSocket upgrades.
SSE buffering prevents timely live delivery.

`pnpm build` checks types, builds the platform and builds the shared UI catalog.
`pnpm start` runs the TypeScript service through `tsx`. The service serves the
platform, APIs, simulator and device bridge. `/` opens `/app/`; the reader lives
at `/app/scanner`. The default Docker image excludes archived workstation source
and assets through the build context rules.

The Docker image uses the pinned Node base, runs as the non-root `node` user,
exposes port 4318 and declares `/data` as its persistent volume. Its default
database path is `/data/airline-ops.sqlite`. The volume must permit the service
user to write the database, WAL and writer-lease files.

Source: [Dockerfile](../../Dockerfile), [.dockerignore](../../.dockerignore),
[static asset server](../../apps/service/src/static-ui.ts) and
[production entry](../../apps/service/src/main.ts).

## Configuration responsibilities

| Setting | Purpose |
| --- | --- |
| `OPS_ORIGIN` | Exact browser origin for cookies, origin checks, CSRF and sockets |
| `OPS_PORT` | Backend listener; defaults to 4318 |
| `OPS_DATABASE_PATH` | Retained application store |
| `OPS_PRODUCT_AUTH_ENABLED` | Explicitly enables named account authentication |
| `OPS_AUTH_SECRET` | Persistent named-auth secret, at least 32 characters |
| `OPS_STAFF_PASSWORD_HASH` | Separate configured Demo staff credential |
| `OPS_PRODUCT_PLATFORM_CONFIG_PATH` | Operator-owned module availability and rollout configuration |
| `OPS_INTEGRATION_PROFILES_FILE` | Approved provider routes, scopes, versions and secret references |
| `OPS_DEPLOYMENT_MODE` | `shared` or `dedicated` |
| `OPS_DEDICATED_TENANT_ID`, `OPS_DEDICATED_TENANT_NAME` | Customer identity pinned to a dedicated store |

Keep protected configuration outside Git and served assets. Account lifecycle
commands use the same origin, database, auth secret and deployment identity as
the service. Module configuration exposes resolved decisions, not credentials.
The configuration-backed OpenFeature provider supports current rollout; an
external provider is a seam rather than a required hosted service.

Source: [identity configuration](../../apps/service/src/product-identity.ts),
[module configuration](../../apps/service/src/product-platform.ts),
[integration loader](../../apps/service/src/integration-config.ts) and
[deployment configuration](../../apps/service/src/deployment-config.ts).

## Startup and writer ownership

```mermaid
flowchart TB
    Start["Start service or offline identity command"] --> Lease["Acquire exclusive local writer lease"]
    Lease --> Store["Open SQLite with WAL and FULL synchronous mode"]
    Store --> Schema["Initialize and validate owned schemas"]
    Schema --> Identity["Validate deployment and canonical auth schema"]
    Identity --> Recover["Recover accepted synthetic work and pause clocks"]
    Recover --> Runtimes["Initialize sources, fields, naming and reader recovery"]
    Runtimes --> Listen["Start HTTP listener and runtime work"]
    Lease -.->|"Another writer owns the store"| Reject["Reject startup before serving"]
```

The writer lease uses a separate `<databasePath>.writer.sqlite` file with a
held exclusive SQLite transaction. Both the service and offline identity CLI
use it. The operating system releases the lock after a crash. A second writer
fails rather than attempting concurrent authority over the same store.

The application database enables WAL, `synchronous=FULL`, foreign keys and a
busy timeout. Startup checks the SQLite version for the required WAL fixes.
Better Auth migrations run before listening under the writer lease. The pinned
fresh-schema SQL and required canonical-reader columns are validated at that
boundary.

Use a local persistent filesystem. The current design does not support separate
writers sharing a SQLite file over a network filesystem. Each dedicated
customer origin needs its own process and volume. Tenant isolation inside a
shared process does not replace those dedicated deployment boundaries.

Source: [writer lease](../../apps/service/src/writer-lease.ts),
[store](../../apps/service/src/store.ts),
[startup composition](../../apps/service/src/service.ts) and
[portable service decision](../adr/0002-portable-persistent-service.md).

## Health, restart and backup

| Boundary | Behavior |
| --- | --- |
| `/health/live` | Confirms process liveness |
| `/health/ready` | Queries the store and reports ready, stopping or scheduler-unavailable |
| SIGINT or SIGTERM | Stops runtime work, settles accepted simulator work, persists paused clocks, closes streams and releases the lease |
| Forced restart | Recovers durable originals and pauses simulation without adding downtime to the simulated clock |
| Reader restart | Requires fresh Gate enrollment/pairing and explicit arming for new scans |
| Provider uncertainty | Retains original destination and dispatch evidence; reconciliation determines external completion |

Readiness is not a claim that every upstream provider is healthy or that an
airline effect completed. Source health, freshness, capability readiness and
operation status keep their own meanings. Service logs include committed run,
operation, outcome, cursor and simulation-time facts. Provider and tenant audit
histories have bounded retention. Unresolved originals follow separate recovery
lifetimes.

The backup command uses SQLite's online backup API and preserves an existing
destination:

```sh
scripts/agent-env.sh pnpm backup ./backups/airline-ops-2026-10-10.sqlite
```

Copying only the main file from an active writer can miss committed WAL data.
Restore into a fresh database location with the target writer stopped. Restore
the matching protected auth and provider configuration too. Start one service,
inspect retained receipts and pending source work, and deliberately resume the
paused synthetic runs. A restored local database does not roll back effects
already committed at an external provider.

Source: [backup command](../../scripts/backup.ts),
[shutdown and readiness](../../apps/service/src/service.ts),
[recovery authority](../../apps/service/src/authority.ts) and
[restore runbook](../development/tenant-and-source-lab.md).

## Planned evolution

| Change | Decision status | Boundary to preserve |
| --- | --- | --- |
| Centrifugo OSS delivery | Product selected; adoption architecture proposed | Snapshots, current auth, source generations, receipts and durable operational history remain application authority |
| Agent authorization foundation | Implemented | Named human identity, explicit exact-target AI grants, bounded mandates and revocation epochs |
| Shared AI task runtime | Implemented synthetic checkpoint with explicit Gate enablement | Bounded delegation, distinct agent identity, exact approvals, local receipts, original recovery and usage controls |
| PostgreSQL and multiple writers | Later growth stage in the SaaS specification | Storage concurrency, ordering and ownership require a separate implementation decision |
| Worldstream | Undecided | Record its role before adding any kernel dependency |
| Public hosting and company-profile publication | Future work | Portable one-origin service and independently verified hosted behavior |
| Real airline connectors | Provider-specific acceptance remains external | Authorized contracts, data use, source semantics, transaction capability and recovery proof |

Centrifugo would evolve workstation delivery while initially retaining one
writable Node service and SQLite. Its bounded history would aid delivery
recovery; it would not establish boarding or provider outcomes. The current
operational transport is SSE, with WebSocket reserved for the paired reader.

Agent authorization establishes explicit setup, installation, grant and mandate
policy. Shared tasks add approvals, local effect receipts, bounded usage and
recovery over that boundary. Gate execution requires explicit synthetic runtime
configuration. Administration uses compiled tools on the common journal;
System Support remains reserved. Model delivery and external effects retain
separate milestones. See [agent authorization](agent-authorization.md) and the
[checked synthetic checkpoint](../development/shared-agent-runtime-verification.md).

See [Centrifugo decision](../adr/0015-centrifugo-workstation-delivery.md),
[Centrifugo architecture](../specifications/centrifugo-adoption-architecture.md),
[agent platform specification](../specifications/ai-mode/README.md),
[SaaS growth stage](../specifications/airline-operations-saas.md) and
[Worldstream research](../research/airline-agent-use-cases.md).

## Verification boundaries

Domain tests prove pure rules and invariants. API tests prove real HTTP,
SQLite, authorization and independent provider effects. Browser stories prove
the built UI with fresh scenario fixtures. Process and container checks prove
restart, writer exclusion, packaging and restore behavior. One passing layer
does not establish the whole employee journey.

Architecture changes that affect operations, asynchronous UI, authorization or
providers need the repository's transition probes and checked acceptance
workflow. Documentation-only edits need link, diagram and source-consistency
checks; they do not change the application runtime.

Use [execution workflow](../agents/execution-workflow.md),
[primary-app audit](../development/ui-platform-primary-app.md),
[full migration verification](../development/ui-platform-full-migration-verification.md)
and the relevant domain acceptance plan when assessing a change.
