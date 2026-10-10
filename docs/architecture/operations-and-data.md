# Operations and data

[Architecture home](README.md)

Synthetic operations use one validating command authority. That authority
serializes work per run and commits state, receipts, pending work and journal
facts together. Connected operations retain a separate provider confirmation
boundary because a local database transaction cannot commit an external effect.

## Operational record model

```mermaid
flowchart TB
    Reservation["Reservation"] --> Member["Reservation membership"]
    Member --> Passenger["Passenger"]
    Reservation --> Itinerary["Itinerary segment"]
    Itinerary --> Entitlement["Travel entitlement"]
    Passenger --> Leg["Passenger leg"]
    Flight["Dated operating flight leg"] --> Leg
    Leg --> Acceptance["Acceptance and review holds"]
    Leg --> Seat["Seat assignment"]
    Leg --> Document["Issued boarding document"]
    Leg --> Bag["Accepted bag"]
    Document --> Output["Virtual output job"]
    Bag --> Loading["Loading observation"]
    Leg --> Boarding["Boarding state"]
    Flight --> Closeout["Reconciliation and closeout"]
    Workstation["Workstation and devices"] --> Readiness["Flight readiness acknowledgement"]
    Flight --> Readiness
```

The diagram groups domain relationships; it is not a table-per-entity schema.
Synthetic records live in the operational graph stored in `runs.state`.
`@airline/domain` checks references and invariants before committed transitions.

A passenger leg identifies a passenger's participation in a dated operating
flight. Reservation membership, itinerary, marketed codeshare and entitlement
have different meanings. Connected operating identity includes carrier, flight
number, origin date and departure station. Labels and missing dates cannot
establish an exact flight match.

Acceptance, document issuance, output acknowledgement, bag acceptance, bag
loading, boarding and closeout are separate facts. Printing is not check-in,
and a current boarded flag cannot prove which original reader attempt boarded
the passenger. Readiness belongs to a flight and workstation. A gate change or
other relevant revision can invalidate an earlier readiness acknowledgement.

Source: [boarding domain model](../specifications/airline-boarding-domain-model.md),
[operational contracts](../../packages/contracts/src/index.ts) and
[domain invariants](../../packages/domain/README.md).

## Synthetic command lifecycle

```mermaid
sequenceDiagram
    participant UI as OperatingRuntime
    participant API as Command handler
    participant Authority as Run authority
    participant Domain as Pure domain
    participant DB as SQLite
    UI->>UI: Freeze exact original<br/>and persist before dispatch
    UI->>API: POST with current realm,<br/>Origin and CSRF
    API->>API: Validate scope, role<br/>and workstation
    API->>Authority: Enter run queue
    Authority->>Authority: Original lookup<br/>and earlier-work settlement
    Authority->>API: Recheck before effect
    Authority->>Domain: Transition with server context
    Domain-->>Authority: Outcome, state,<br/>changes and work intents
    Authority->>DB: Atomic state, receipt,<br/>journal and pending work
    DB-->>Authority: Commit
    Authority-->>UI: SSE transaction after commit
    API->>API: Recheck before delivery
    API-->>UI: Matched receipt<br/>or unresolved delivery
    UI->>UI: Merge receipt<br/>and retain ordered SSE cursor
```

The request contains an operation identity, run and workstation identity,
command payload and relevant expected revisions. Runtime codecs reject malformed
or unrelated preconditions. The service supplies actor, role, actor kind and
clock context; employee input cannot choose them.

The queue prevents concurrent employee and generated work from independently
overwriting the same run. `OperatingApplication` checks current credential,
run membership, workspace scope, command capability and workstation ownership.
It rechecks after settling earlier work. `transition` is pure and returns an
outcome, new state, atomic changes and pending work intents.

`Authority.save` commits the operational state, clock, pending work, receipt
and journal transaction synchronously. Seat occupancy constraints are updated
in that same transaction. Reader issuance capture and operational attribution
use the same local commit where applicable. Notifications run after commit.
There is no separate eventually consistent projector for the first-release
synthetic read view.

Idempotency uses the original `(runId, actorId, operationId)` and canonical
envelope. Reusing that identity with identical input returns the original
receipt. Altered reuse rejects. A valid domain rejection can have an
authoritative receipt; a malformed or denied request can fail before admission.
An HTTP error after dispatch does not by itself prove that no effect occurred.

Source: [OperatingApplication.command](../../apps/service/src/operating-application.ts),
[Authority](../../apps/service/src/authority.ts),
[Store.transaction](../../apps/service/src/store.ts) and
[single-authority decision](../adr/0003-single-command-authority.md).

## Simulator and clock

The simulator is a durable provider of synthetic activity. It does not write
random screen-local updates. Scheduled work validates through the same domain
rules as employee work and preserves current operational changes.

Each run stores its fixture seed, simulated clock and pending work. The service
scheduler defaults to a 250 ms interval and queues work by run. Simulation time
drives operational windows and ramp activity. Virtual print work uses wall
time. Clock controls can pause, resume, change speed, step or advance under
the effective run role.

Runs start paused. Reset records a replacement, creates a fresh execution and
retains the original run's receipts while its retention allows. Clients must
join the replacement deliberately. Old commands, reader attempts and local
contributions cannot silently move into the new run.

On restart, the authority completes its established durable simulator intents,
restores pending work and records a recovered paused clock. It does not advance
simulation through elapsed downtime. Graceful shutdown settles current accepted
work and persists a paused clock before releasing the writer lease.

Source: [scheduler and shutdown](../../apps/service/src/service.ts),
[clock and recovery authority](../../apps/service/src/authority.ts) and
[fixture program](../specifications/fixtures/README.md).

## Snapshots and live delivery

```mermaid
flowchart TB
    Commit["Committed state and journal"] --> Snapshot["Authorized snapshot at cursor N"]
    Snapshot --> Client["Client read view at applied cursor N"]
    Commit --> Stream["Authorized SSE after N"]
    Stream --> Ordered["Validate generation and next sequence"]
    Ordered -->|"Contiguous transaction"| Client
    Ordered -->|"Gap or invalid context"| Resync["Discard old projection and request snapshot"]
    Resync --> Snapshot
    Receipt["Matched command receipt"] -->|"Merge record revisions only"| Client
```

A synthetic snapshot contains `schemaVersion`, `runId`, `cursor`, `clock`,
`state` and run metadata. The SSE stream emits ordered `transaction` frames.
Each transaction has full record updates and explicit tombstones. The client
applies all changes before advancing its delivery sequence.

A receipt can arrive before or after the corresponding SSE transaction.
Receipt reconciliation can update authoritative record revisions but does not
advance the ordered stream cursor. An older snapshot or event cannot overwrite
newer receipt facts. Delivery status distinguishes a known stream head from
delayed delivery.

Synthetic journal delivery is bounded to the latest 10,000 transactions within
24 hours. A cursor before the retained floor or beyond the head causes
`resync.required`. The client obtains a fresh authorized snapshot rather than
inventing missing events. Operational receipts follow their original run's
retention, independently of this delivery window.

Connected-source SSE uses an authorized workspace view and source/visibility
generation. Upstream checkpoints and local delivery sequence remain separate.
Customer fields also expose their own filtered live protocol. Station Board
currently refreshes by polling every four seconds when visible and eligible,
without overlapping requests. Refreshing Station reads accepted application
observations; it does not itself fetch the upstream provider.

The reader bridge uses WebSocket rather than SSE. Its admission and result
contract is described in [integrations and devices](integrations-and-devices.md#paired-boarding-pass-reader).

Source: [SSE routing and drain](../../apps/service/src/service.ts),
[client reconciliation](../../packages/operational-client/src/client-state.ts),
[delivery state](../../packages/operational-client/src/delivery-state.ts) and
[Station query lifetime](../../apps/platform-ui/src/modules/station-board/use-station-board.ts).

## Original operations and recovery

The browser saves a bounded immutable original before dispatch. It retains the
operation ID, exact command and naming intent, actor, realm and original
resource pointers. Session storage survives a reload in that browser session.
It does not hold cookies, bearer credentials, full receipt bodies or replacement
snapshots. A storage failure prevents a new synthetic command from dispatching.

Server receipts, simulator intents, external requests and scanner admissions
remain in SQLite. They survive process restart and are the durable recovery
authority. A browser storage record is a pointer and an uncertainty record; it
does not authorize a read or resend.

`/app/originals` and `/app/demo/originals` provide recovery under current
original-resource authority. Lookup preserves actor, realm, run or installation
and exact operation identity. It does not create a new operation ID or retarget
work to the current screen. Synthetic original recovery performs an exact read,
not automatic resubmission. Source protocols separately allow explicit safe
unsent resumption only after proving absence and checking current authority.

Module withdrawal can block new submissions while leaving current-authorized
original observation available. Revocation can hide private observations while
preserving immutable intent and uncertainty. Committed, rejected, pending and
unconfirmed outcomes retain distinct meanings.

| Transition | Required interpretation |
| --- | --- |
| Lost reply | Preserve the original; network status alone cannot establish no effect |
| Actor, realm or credential change | Retire old private projections and replies; keep originals bound to their owner |
| Workspace, run or installation change | Do not copy intent or outcomes to the replacement context |
| Run reset | Old run remains the original recovery target while retained and authorized |
| Source replacement | Keep the original destination and interpretation; uncertainty can fence write ownership transfer |
| Restart after possible provider dispatch | Reconcile the original provider key; do not issue a replacement write |
| Missing scanner attempt | Establish an admission fence before reporting Not received |

Source: [original owner](../../apps/platform-ui/src/runtime/originals.ts),
[operating runtime](../../apps/platform-ui/src/runtime/operating-runtime.ts),
[original protocol](../../packages/contracts/src/index.ts) and
[runtime guide](../development/ui-platform-operating-runtime.md).

## Persistence ownership

| Record group | Main storage | Meaning |
| --- | --- | --- |
| Named identity | `product_auth_*`, `product_actor_directory` | Canonical accounts, sessions and actor mapping |
| Demo identity | `sessions` | Opaque credential hash, actor, CSRF and explicit staff marker |
| Authorization | `tenants`, `tenant_memberships`, `operational_workspaces`, `workspace_grants`, `deployment_operators` | Current security and delegation policy |
| Agent authorization | `agent_setup_grants`, `agent_installations`, `agent_execution_grants`, `agent_authorizations` and authority epoch tables | Explicit AI authority and mandates; separate from operational effect receipts |
| Shared tasks | `agent_tasks`, `agent_requests`, attempts, proposals, plans, reviews, decisions, actions, artifacts, activity and outbox | Immutable local originals, exact approvals, durable wakeups and current authorized projections |
| Synthetic execution | `runs`, `run_scopes`, `memberships`, `workstations` | Operational graph, clock, pending work and participation |
| Synthetic recovery | `receipts`, `intents`, `journal`, `seat_occupancy` | Original results, durable accepted work, bounded delivery and seat constraints |
| Sources | `source_connections`, `source_bindings`, `source_current`, `source_namespaces`, `source_views` | Connections, ownership, shared observations, checkpoints and authorized views |
| External recovery | `external_operations`, source lifecycle tables and `party_operations` | Immutable provider requests, dispatch admission and item-level evidence |
| Customer schema | Schema runtime tables | Immutable releases, installation grants, contributions, edit receipts and audit |
| Reader | `scanner_gates`, `scanner_pairings`, `scanner_attempts`, `scanner_slots`, `scanner_issuances`, `scanner_fences` | Presence, pairing, exact scans, original issuance and admission fences |
| Client naming | Naming runtime tables and operational attribution | Stable positions/profiles, current associations and captured request attribution |

All application groups share the authority database. Each runtime initializes
its owned schema during startup. `Store.transaction` uses `BEGIN IMMEDIATE`,
nested savepoints and synchronous completion. It rejects a Promise returned
from a transaction callback, so asynchronous provider I/O cannot retain a local
transaction across a wait.

Source: [base schema](../../apps/service/src/store.ts),
[source schema](../../apps/service/src/integrations/runtime.ts),
[customer schema](../../apps/service/src/customer-schema.ts),
[reader schema](../../apps/service/src/scanner.ts) and
[naming schema](../../apps/service/src/client-naming.ts).
