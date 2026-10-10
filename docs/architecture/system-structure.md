# System structure

[Architecture home](README.md)

The application separates presentation, transport, application policy, domain
rules and persistence. One Node process composes the backend runtimes. The React
shell loads feature modules from a compiled registry and supplies their scoped
operating context.

## Repository components

| Path | Responsibility | Boundary |
| --- | --- | --- |
| `apps/platform-ui/` | React, React Router and Vite application; shell, modules and reader document | Calls authorized APIs; never opens the database |
| `apps/service/` | HTTP router, identity, application handlers, authority, scheduler, sources, schemas and scanner | Owns effects and durable state |
| `apps/controlled-provider/` | Independent synthetic HTTP backend with its own facts and effect history | Optional integration proof; outside application authority |
| `packages/contracts/` | TypeScript contracts, Zod codecs, scanner and BCBP contracts | Validates request and response meaning |
| `packages/domain/` | Pure transitions, invariants, operational policy and synthetic generation | Has no browser, HTTP or database authority |
| `packages/operational-client/` | Realm-specific transport, context leases, reconciliation and original-operation protocols | Imports contracts; has no React or service dependency |
| `packages/ui/` | Owned Radix controls, semantic tokens, scoped styles and Storybook | Shared presentation conventions |
| `config/` | Secret-free example module configuration | Protected deployment configuration remains operator owned |
| `legacy/workstation/` | Archived workstation for explicit comparison | Outside the default application build and Docker context |

## Package dependencies

```mermaid
flowchart TB
    UI["apps/platform-ui"] --> Controls["packages/ui"]
    UI --> Client["packages/operational-client"]
    UI --> Contracts["packages/contracts"]
    Client --> Contracts
    Service["apps/service"] --> Domain["packages/domain"]
    Service --> Contracts
    Domain --> Contracts
    Provider["apps/controlled-provider"] --> Contracts
    UI -.->|"HTTP, SSE and WebSocket"| Service
    Service -.->|"Adapter HTTP"| Provider
```

Solid arrows show code dependencies. Dashed arrows show runtime communication.
The client and service share contracts rather than importing each other's
implementations. The pure domain returns a proposed transition. The service
decides whether the caller is authorized and commits the transition.

Package contracts are documented in
[domain](../../packages/domain/README.md),
[contracts](../../packages/contracts/README.md) and
[operational client](../../packages/operational-client/README.md).

## Frontend composition

```mermaid
flowchart TB
    Entry["PlatformEntry and document routing"] --> Shell["Shell and PlatformContext"]
    Shell --> Registry["Compiled lazy module registry"]
    Registry --> Modules["Workspace modules and global Administration"]
    Shell --> Host["OperatingHost"]
    Host --> Runtime["OperatingRuntime, naming and original recovery"]
    Modules --> Runtime
    Modules --> Feature["Feature controllers and scoped local state"]
    Feature --> Transport["Operational transport and context leases"]
    Runtime --> Transport
    Transport --> API["Realm-specific service APIs"]
    Modules --> Controls["Owned Radix controls and semantic tokens"]
```

`PlatformContext` owns login state, bootstrap, workspace selection, module
admission and context replacement. `ModuleRoute` checks the server's current
decision before loading a registered component. No URL, tenant setting or API
response can inject executable module code.

`OperatingHost` owns the shared operating runtime for the selected workspace.
Home, Passenger Desk, Gate and Lab use the same run and workstation state.
Feature controllers own drafts and requests within that host. Client names and
original-operation recovery have explicit lifetimes too. Switching authority
disposes private projections and live resources. An unchanged refresh preserves
newer local intent.

`OperationalContext` captures a lease over the actor, credential lifetime,
realm, tenant, workspace, run, installation, source generation, visibility
version and module. The transport checks the lease after response decoding.
An old response cannot install data into a replacement context, even if its
bytes already reached the browser. This client check complements server
authorization; it does not establish whether a submitted effect occurred.

Source: [shell context](../../apps/platform-ui/src/platform/context.ts),
[module routes](../../apps/platform-ui/src/platform/ModuleRoute.tsx),
[operating host](../../apps/platform-ui/src/runtime/host.ts) and
[context leases](../../packages/operational-client/src/context.ts).

## Feature modules

| Module | Main responsibility |
| --- | --- |
| Home | Flight and reservation selection, run entry and operational overview |
| Passenger Desk | Seats, check-in, holds, bags, documents, virtual output and history |
| Gate | Readiness, boarding, reconciliation, closeout and reader enrollment |
| Lab | Synthetic scenario construction, clock controls and controlled faults |
| Station Board | Scoped arrivals and departures with exact source detail |
| Sources | Approved connections, synchronization, comparison, activation and recovery |
| Customer fields | Governed definitions, publication, permissions and local capture |
| Client names | Fixed positions, portable profiles, associations and attribution |
| Administration | Global tenant/workspace setup, access, invitations and audit |

Administration does not require a selected workspace. Invitation redemption
uses its own authenticated recipient purpose. Originals is a shell recovery
surface. The reader is a separate document with its own pairing and socket
lifetime. It is opened by Gate, not embedded as a feature-module iframe.

Source: [compiled registry](../../apps/platform-ui/src/platform/modules.ts)
and [primary entry specification](../specifications/ui-platform-primary-app.md).

## Backend composition

| Component | Owns |
| --- | --- |
| `createService` in `service.ts` | Startup, route adapters, HTTP responses, scheduler, SSE and shutdown |
| `ProductIdentity` | Better Auth integration, canonical sessions and stable employee actor mapping |
| `CredentialAuthorities` | Exact named or Demo credential retained across asynchronous work |
| `ProductPlatform` | Server module availability, OpenFeature rollout and module admission |
| `Tenancy` and `DeploymentOperators` | Deployment, tenant, workspace and operator policy |
| `AgentAuthorization` | Exact-target setup, agent installations, AI grants, mandates and authority epochs |
| `AgentApplication` | Shared task control, exact approvals, worker attempts, local dispatch and original recovery |
| `PlatformApplication` | Shared tenant, workspace and invitation application actions |
| `OperatingApplication` | Current run membership, workspace scope, command admission and original lookup |
| `Authority` | Per-run serialization, domain transitions, atomic receipts, journal and durable simulation |
| `IntegrationRuntime` | Approved adapters, source ingestion, bindings, external requests and reconciliation |
| `CustomerSchemaRuntime` and `SchemaApplication` | Installation-scoped schema policy, projections, local edits and receipts |
| `ClientNamingRuntime` and `NamingApplication` | Position/profile registry, current associations and naming policy |
| `ScannerRuntime` | Reader pairing, arming, durable scan admission, sockets and scan recovery |
| `Store` | Synchronous SQLite transactions, queries, commit callbacks and online backup |

The route adapter selects the credential realm. Shared application handlers
receive that credential and current policy callbacks. Backend code rechecks
authority after body reads, queue waits and provider I/O. It also checks current
access before protected responses and socket frames.

The composition root is [main.ts](../../apps/service/src/main.ts) and
[createService](../../apps/service/src/service.ts). See
[tenancy and authentication](tenancy-and-authentication.md) for admission and
[operations and data](operations-and-data.md) for commit boundaries.

## Browser and API boundaries

| Purpose | Browser entry or API family | Credential |
| --- | --- | --- |
| Named employee shell | `/app/`, `/app/workspaces/:workspaceId/:module` | Product account session |
| Explicit Demo shell | `/app/demo`, `/app/demo/workspaces/:workspaceId/:module` | Demo session |
| Global Administration | `/app/administration`; Demo has the corresponding prefixed entry | Selected realm plus administrative admission |
| Original recovery | `/app/originals` or `/app/demo/originals` | Selected realm plus current original-resource access |
| Paired reader | `/app/scanner` | Original realm, device session and pairing grant |
| Named authentication | `/api/auth/sign-in/username`, `/api/auth/get-session`, `/api/auth/sign-out` | Better Auth cookie |
| Named bootstrap and module admission | `/api/v1/app/bootstrap`, `/api/v1/app/workspaces/:workspaceId/modules/:moduleId` | Product account session |
| Demo bootstrap and module admission | `/api/v1/demo/bootstrap`, `/api/v1/demo/workspaces/:workspaceId/modules/:moduleId` | Demo session |
| Named operating actions | `/api/v1/app/operations/...` | Product account session plus its CSRF for writes |
| Agent authorization foundation | `/api/v1/app/agents`, `/api/v1/app/agent-installations...`, `/api/v1/app/agent-authorizations...` | Named session plus exact native and explicit AI authority |
| Shared tasks | `/api/v1/app/agent-tasks...`, `/api/v1/app/agent-requests...` | Same named identity, scoped AI grants, exact task mandate and registered domain policy |
| Demo operating actions | `/api/v1/demo/operations/...` | Demo session plus its CSRF for writes |
| Station reads | `/api/v1/app/workspaces/:workspaceId/station-board...` or Demo equivalent | Corresponding realm and scoped read admission |
| Compatibility APIs | `/api/v1/session`, `/api/v1/runs/...`, `/api/v1/platform/...` | Retained Demo/legacy credential |
| Provider callbacks | `/api/v1/source-callbacks/:connectionId` | Approved source signature and replay admission |

These families describe the current boundaries, not a complete endpoint catalog.
The explicit Demo adapter reuses application handlers with Demo credentials.
Named routes never fall back to a Demo cookie. The compatibility endpoints
retain older contracts and do not make the archived UI the primary application.

Source: [HTTP routing](../../apps/service/src/service.ts),
[operational transport](../../packages/operational-client/src/transport.ts) and
[static UI routing](../../apps/service/src/static-ui.ts).
