---
status: proposed
date: 2026-10-07
integration-baseline: 9912f2afaaa073b9911a7c986878102192c218c3
ui-parity-baseline: 64035d950743749628b6c2a0212fac87f2d72e1e
---

# Centrifugo delivery for the migrated UI platform

## Problem and intended end state

The UI migration is moving developed workflows into one authorized shell and
nine compiled modules. Its shared operating runtime currently being built owns
run snapshots, ordered SSE, selections and resource lifetimes. Adding a separate
socket and recovery loop to every new module would recreate competing lifetimes.
Keeping every existing connection's snapshot polling would retain unnecessary
database and projection work.

Use Centrifugo OSS behind one shared realtime module. Keep HTTP snapshots,
commands and original-result recovery in the application. Deliver committed
changes through a durable outbox. Modules consume authorized resources through
their existing controllers. Common controls remain presentation-only.

The end state includes all developed UI workflows, both credential realms,
recoverable ordered run delivery, change-driven read views and current access
control. Centrifugo fanout and history remain subordinate to application authority.
The existing scanner keeps its operational WebSocket protocol. The Radix
platform is now the main app under the [cutover specification](ui-platform-primary-app.md).
Its named and explicit Demo hosts are the integration targets. Archived source
is available only for local comparison and adds no realtime implementation target.

This is a proposed implementation specification. The user selected Centrifugo in
[ADR 0015](../adr/0015-centrifugo-workstation-delivery.md) and requested this spec.
The selection does not establish gateway installation or implementation acceptance.

## Direction of the other thread

Read the user requests and latest progress from
[Research Rippling UI engineering](codex://threads/01a11300-3917-7df0-8e8d-798e81cd79cb)
on 2026-10-07. That thread remains active.

| Evidence | Observed direction or status |
| --- | --- |
| User instructions and [ADR 0014](../adr/0014-complete-ui-migration-and-credential-realms.md) | Complete one-to-one feature parity on the shared platform. Preserve explicit named/demo credentials, shared controls, module ownership and separate original recovery. |
| [Full migration specification](ui-platform-full-migration.md) | Nine compiled modules: Home, Passenger Desk, Gate, Station Board, Workspace Administration, Sources, Customer Fields, Client Naming and Lab. Global Administration and the separate scanner have their own scopes. |
| [Migration board](../../.scratch/ui-platform-full-migration/board.md) | Tickets 01–04 are marked accepted/done. Ticket 05, Home and the scoped runtime, is in progress. Tickets 06–22 remain open. This is a status observation, not a new review of their evidence. |
| Latest thread updates | Focused probes pass for native commands, ordered events and original lookup. The first Home browser story passes. The reservation picker is still missing. Selection/restoration, a recovery screen usable after Home withdrawal, and stale-response fences after access loss remain in progress. |
| Integration tree at the baseline above | Public operational-client protocols, owned controls, canonical credentials and administration are present. Home's runtime is not yet in this accepted tree. |
| Read-only Home candidate capture | The candidate has OperatingHost, OperatingRuntime, OperatingSelection and OriginalOperations. OperatingRuntime still directly creates EventSource. Its contracts are not yet an accepted interface. |

The candidate was captured from the Home worktree at 2026-10-07T12:53:24Z.
Its individual file hashes and copies live in
`.scratch/centrifugo-platform-spec/candidate-manifest.json` and
`.scratch/centrifugo-platform-spec/candidate/`. These are working-tree observations,
not a coherent accepted build. Re-read accepted ticket 05 before implementing
against its interface. Do not change that thread's tickets, frozen feature IDs
or acceptance requirements through this document.
The retrieved direction and progress messages are recorded locally in
`.scratch/centrifugo-platform-spec/thread-direction.json`.

The [fixed feature inventory](../development/ui-platform-parity-inventory.md)
contains 188 feature groups and eighteen browser families. They define developed
behavior, not fresh passing tests. Centrifugo acceptance adds delivery cases;
it does not substitute for migrated UI parity.

The captured reference describes initial state followed by live flight updates.
[KT page 29](../../context/source-captures/knowledge-transfer-2026-10-04/pages/029.txt),
[page 30](../../context/source-captures/knowledge-transfer-2026-10-04/pages/030.txt)
and [page 31](../../context/source-captures/knowledge-transfer-2026-10-04/pages/031.txt)
were read. Local screenshot 055 was inspected for the observation pipeline.
It establishes a source claim, not a requirement to reuse its middleware.
Its pixels remain unchanged and local.

## Requirements and assumptions

**Confirmed:** self-hosted Centrifugo OSS, control of deployment, no licensing
fees, our own client interface, snapshot/replay/live behavior and compatibility
with the UI platform's developed operational behavior.

**Design choices proposed here:** WebSocket delivery, one connection per active
browser document and credential realm, a separate React-free realtime package,
proxy-based admission, durable publication and phased per-resource cutover.
The earlier [architecture and code audit](centrifugo-adoption-architecture.md)
provides the server/outbox foundation. This spec refines its UI integration and
component migration against the other thread's end state.

**Sizing assumption:** 100K concurrent connections is a planning workload.
The user described workstation usage; concurrent connections, tabs, subscriptions,
publication rates and payload sizes remain to be measured. No capacity is claimed.

## User stories

1. As an employee, I want one live connection shared by permitted modules, so navigation does not create competing copies of operational state.
2. As a Home user, I want current flight and reservation facts without losing my applied search, selected party or recent reservations.
3. As a Passenger Desk user, I want atomic passenger, seat, bag and output updates without overwriting my newer unsaved intent.
4. As a Gate user, I want accurate delivery status and complete ordered updates before acting on the selected dated departure.
5. As a Station user, I want changes to arrivals, departures and query membership to refresh my authorized board promptly.
6. As a Station observer, I want movement visibility without receiving passenger inventory or acquiring operation permissions.
7. As a source user, I want observations and source freshness to retain their real meanings across unlike providers.
8. As a field user, I want current masked values and schema releases without losing exact numeric values or local-save recovery.
9. As a naming user, I want another tab's committed association changes without adopting that tab's unsaved draft or changing original attribution.
10. As an administrator, I want access changes to retire affected views and subscriptions while preserving independently authorized original recovery.
11. As a demo participant, I want the same migrated modules under an explicitly selected demo credential.
12. As a named employee, I want neither demo cookies nor another live device credential to authorize my connection.
13. As an employee, I want reconnect recovery to detect missing history or failed application processing and load a safe replacement snapshot.
14. As an employee, I want a saved command to remain saved when publication fails, with uncertainty represented only where its outcome is unresolved.
15. As a reader user, I want pairing, arming, original scan recovery and deliberate input to retain their established protocol.
16. As a facilitator, I want delivery delay, lost replies, missing history and reset exercises to retain their existing meanings.
17. As an operator, I want gateway maintenance and rollback without duplicated effects, lost publication intent or broadened access.
18. As a UI engineer, I want shared delivery/status controls and no vendor SDK knowledge inside feature views.
19. As the product owner, I want every affected developed feature mapped to migration proof on its actual route.

## Ownership and interface

```mermaid
flowchart LR
  Shell[Identity and platform shell] --> Session[Shared realtime session]
  Session --> Run[OperatingRuntime]
  Session --> Views[Scoped read-view controllers]
  Run --> Features[Home / Passenger / Gate / Lab]
  Views --> Modules[Station / Sources / Fields / Naming / Administration]
  Features --> Controls[Owned presentation controls]
  Modules --> Controls
  API[HTTP application authority] --> Outbox[(Journal and outbox)]
  Outbox --> Publisher[Publication dispatcher]
  Publisher --> CF[Centrifugo + shared broker]
  CF --> Session
  API -->|Authorized snapshots and original results| Run
  API -->|Authorized projections| Views
```

| Module or owner | Responsibility |
| --- | --- |
| Platform identity host | Own the current canonical credential lifetime. Create and dispose the realtime session. Handle access-control notifications through a current authorized bootstrap refresh. |
| Shared realtime module | Own the SDK, multiplexing, resource admission, reconnect, transport positions, bounded buffering and stale-callback rejection. Accept the existing realm-explicit HTTP transport and context capture. |
| OperatingHost / OperatingRuntime | Own the validated run projection, application cursor, registration, delivery status and shared run feed. Apply transactions through existing pure reconciliation. |
| OperatingSelection and feature controllers | Own exact flight/party selection, applied search, filters, task caches and independent drafts. Realtime updates reconcile facts, not newer intent. |
| Source, field, Station and naming controllers | Interpret their own snapshots, query/cursor contracts, source ownership and conflicts. Register watches with the common resource lifetime. |
| OriginalOperations and later typed original owners | Retain immutable original inputs and reconcile matched outcomes under current authority. Outlive feature withdrawal and run/workspace navigation as their established protocol permits. |
| packages/ui | Render status, errors and action outcomes from supplied props. Import no operational client, authentication or vendor SDK. |
| Application authorities | Own commands, grants, projections, receipts, journal and transactional publication intent. Reuse canonical credential checks before effects and outward delivery. |

The realtime interface exposes watch, delivery state and idempotent disposal.
A watch names a typed resource and captures a ContextLease. It must not require
the caller to construct a channel, manage an offset or own a reconnect timer.
Ordered callers supply their existing synchronous reducer and snapshot installer.
Read-view callers receive a refresh notification through their controller.

The session deduplicates equivalent admitted watches. Home, Passenger and Gate
share one run application cursor and applier. They do not each replay the journal.
Retiring a feature removes its watch and protected state. A shared resource may
remain only while another currently admitted consumer has the same disclosure
scope. Logout or credential replacement retires the entire session.

The captured Home candidate currently ties runtime availability to Home's module
status. The final shared host must support other independently admitted consumers.
Do not assume a Home flag authorizes Passenger or Gate, or that Home withdrawal
always retires a still-authorized Gate resource. Settle this against the accepted
runtime and actual module admission before adding shared watches.

## Delivery contracts

| Contract | Payload and ordering | Recovery |
| --- | --- | --- |
| Ordered run | One complete committed journal transaction, including entity changes and tombstones. Initially only consumers with existing whole-run read authority. | Keep application sequence distinct from broker epoch/offset. Deduplicate overlap; gap, invalid frame or failed application processing forces repair. |
| Read-view change | Opaque authorized resource identity, local change revision and reason. Initial version carries no protected field values or private receipts. | Subscribe before loading. Coalesce bursts with one outstanding load and a dirty flag. Missing recovery reloads the authorized projection. |
| Context/control | Session, grant, module or source-context retirement and validated status. No operational write authority. | Revalidate through the existing HTTP authority. Old handles and callbacks cannot revive after leave/return. |
| Scanner protocol | Existing pairing, arm, scan, result and lifecycle frames on its dedicated WebSocket. | Preserve the current original identities, unresolved slot, crash gaps and deliberate re-arming. |

Healthy data updates are change-driven. Normal run commits already wake SSE
delivery immediately; the existing 250 ms interval is an additional check.
Connected/customer streams poll projections every 250 ms. Station's browser
polls every 30 seconds. Replace those change-detection loops when their adapter
passes acceptance. SSE itself does not impose the polling interval.

Retain operational presence, keepalive, retry and source ingestion schedules for
their own purposes. Centrifugo does not discover database changes or improve an
upstream provider's observation latency. Schedule shared notifications for
freshness expiry, midnight and rolling-window boundaries rather than one timer
per client rebuilding a projection.

Centrifugo history is bounded and disabled by default. Configure retention and
recovery explicitly for each selected namespace. A socket reconnect, ping or
successful broker recovery is not proof that the application view is current.
[History and recovery](https://centrifugal.dev/docs/server/history_and_recovery).

## Component migration map

Feature prefixes refer to the unchanged fixed UI inventory. UI ticket numbers
refer to the existing migration board, not new completion claims.

| Migrated component | UI dependency / inventory | Centrifugo integration and retained behavior |
| --- | --- | --- |
| Platform shell and identity | 03–04, 20–21; PF, EN, WA | Identity-scoped control watch and current bootstrap refresh. Clear access/realm replacements. A global operator with no workspace must not need a fabricated operating run. |
| Home | 05; OP, EN | Consume OperatingRuntime's shared ordered view. Reconcile search facts while keeping applied query, recents, exact selection and newer draft. |
| Passenger Desk: parties, holds, seats | 06; LO | Consume the same ordered run view. Retain party uncertainty stops, seat revisions, hold reasons and target-specific feedback. |
| Passenger Desk: bags, output, history | 07; DO, LO | Atomic run changes update live facts. Existing authorized history paging and original receipts remain HTTP; older pages cannot remove newer events. |
| Gate | 15; GA | Share the run applier and freshness contract. Retain readiness, crew/time/movement fences, manifest filters, acknowledged pause and closeout. |
| Station Board | Existing module, then 18; ST | Movement-only change watch triggers existing authorized board/detail loads. Preserve paging context, draft/calendar windows, weak coverage and exact workflow handoffs. |
| Workspace / Global Administration | 04; WA, PF | Scoped access/catalog invalidations and authorized refresh. Mutations and audit paging remain existing HTTP protocols; notifications confer no grants. |
| Sources and its Requests/Audit/Retention children | 09–10; SO, RE | Scoped observation/status invalidations. Refresh current source views and actor-authorized original evidence. Retain reviewed activation, rollback and private request ownership. |
| Customer Fields: publication/grants | 11; CA | Publication or grant change retires affected projection interpretation. Refresh the current release and current permissions under its actual installation. |
| Customer Fields: projections/capture/party actions | 12–13; CF, CA | Change watch reloads masked views. Preserve record kind, twenty-field budget, exact typed states, contribution conflicts and original local/external outcomes. |
| Client Naming and shared naming strip | 14; CN | Scoped committed registry/association notifications. Refresh current binding, preserve independent cross-tab drafts and immutable submission capture. No operational authority comes from a name. |
| Lab controls / Add Flight / diagnostics | 08; RC, AF | Share ordered run updates. HTTP commands preserve clock targets, exact previews, reset/rejoin and originals. Preserve workstation-specific delivery faults without delaying other desks. |
| Training comparison/apply | 19; TR | Workspace/source generation and import notifications retire stale evidence. Keep pinned comparison, exact apply and originals; no provider mutation. |
| Explicit modern demo entry | 20; EN and applicable groups | Reuse controllers with an explicitly admitted demo realtime session. No named/demo fallback, copied cookie or automatic run choice. |
| Separate scanner document | 16–17; SC | Keep its current WebSocket protocol and realm-aware authority. Gate's operational facts can use the shared run adapter; scanner ingress/results remain distinct. |
| Original-recovery host | 05, 10, 12–14, 17; RE, CF, CN, SC | Remain usable under its independently authorized recovery contract when a feature rollout is withdrawn. A private notification may prompt lookup; it cannot stand in for matched original evidence. |
| Existing service interfaces | 21–22; SV | Preserve source callbacks, approved ingestion, API/CLI contracts, generated schemas/examples, quotas, redaction and compatibility streams. Browser transport migration does not replace upstream provider protocols or silently remove external API contracts. |

A whole-run journal is not a universal topic. Flight.read movement grants do not
permit its passenger payload. Future flight/party transactional projections need
their own complete envelopes, selection/deletion rules and contiguous sequence.
Filtering run events while retaining run sequence is invalid.

Source scopes retain the actual capability-owner vector: installation/connection,
namespace, carrier/station/capability and relevant generations. Do not treat one
primary connection or a tenancy base generation as the whole source context.
Snapshot-only providers retain unavailable replay, ordering and timestamps.

## Publication and snapshot handoff

Use the outbox contract in the audited architecture. Enqueue immutable publication
intent in the transaction that accepts the fact. Include run transactions,
ingestion/checkpoints, activation, operation and party completion, schema releases,
local contributions, naming changes and access/control changes. Successful empty
polls can change source status without changing observed records.

Wake dispatch after commit. Startup scans pending rows. Publish outside SQLite
transactions, serialize per stream, bound work across tenants and retain pending
payload independently of journal pruning. Inspect the server API's JSON result
before recording an acknowledgement. Retried publish uses the same idempotency
key. Centrifugo's five-minute publish deduplication is an optimization; application
identities and sequence validation remain necessary after that window.
[Publish API](https://centrifugal.dev/docs/server/server_api#publish).

For an ordered initial/replacement snapshot, capture the broker position before
reading a consistent primary snapshot and application cursor. Recheck current
credential and resource after awaits. Install the snapshot and replay from the
captured position. The snapshot must include every commit published before that
position. Delayed publication of already snapshotted commits is harmless overlap.
A future lagging database replica requires an explicit consistency fence.

Keep the SDK's getState handling inside the adapter. Synchronously validate and
apply publications before accepting their application progress. Returned async
listener work is not an application acknowledgement. On failed processing or lost
buffer state, discard the subscription's transport recovery state and resnapshot.
[State handoff](https://centrifugal.dev/docs/transports/client_api#subscription-getstate),
[SDK implementation](https://github.com/centrifugal/centrifuge-js/blob/5.7.4/src/subscription.ts#L837).

Read views use subscribe-before-load and a dirty revision instead. A notification
must cover additions and removals from query membership, not only loaded rows.
Replace the visible projection atomically and retain separately owned drafts.
Revalidate page tokens against their established snapshot/context contract.

Currency means applied through a validated application head at a recorded time.
Broker offset and publication acknowledgement do not establish that head.
Delivery health, source freshness and operation uncertainty remain separate.
When validation expires or the publisher cannot establish progress, show degraded
delivery and retain applicable operation fences. Freeze the validation age budget
and public probe before implementing this status behavior.

## Authority, retirement and diagnostics

Use realm-specific HTTP admission through the existing OperationalTransport.
Mint a short-lived opaque realtime lease bound server-side to the exact canonical
credential. Admit typed resources and return opaque handles. Client metadata and
channel names grant no authority. HTTP snapshot/recovery still uses current cookie
authority; a view handle is not an HTTP credential.

Use private connect/refresh and subscribe/sub_refresh proxies. Each verifies the
original session, current grants, module/resource admission and relevant source
generation. Valid connection/subscription JWTs and user-limited channel shortcuts
can bypass proxy checks; do not use them in this chosen proxy-based design.
Disable browser publish, operational RPC and unrestricted history/presence.
[Proxy behavior](https://centrifugal.dev/docs/server/proxy).

Revocation commits a durable control intent, denies new admission, invalidates
leases and dispatches active unsubscribe/disconnect. Refresh expiry is a backstop.
For protected data channels, retire the old authorized cohort generation before
publishing further new facts to it. Re-admit permitted consumers onto the new
generation. Check pending publication across awaits and test in-flight old frames.
Record retirement of an outbox destination explicitly; it is not a successful
publication acknowledgement. Newly admitted generations recover from current
authorized state. Do not blindly retarget an old protected payload to a new cohort
or silently delete its underlying committed evidence.
Already dispatched bytes cannot be recalled; a control call is not an atomic
cross-node revocation barrier. Initial invalidation-only views keep protected
values behind current HTTP checks while these tests are established.
[Control API](https://centrifugal.dev/docs/server/server_api#unsubscribe).

Feature rollout chooses an adapter; it grants no permission. Credential, actor,
workspace, run, visibility, source vector and module replacement fence callbacks
and reads. Identical later identifiers never revive a retired lease. Ordinary
task navigation preserves authorized shared state and independent intent.

Preserve five-second workstation delay, paused delivery, lost command replies,
expired history and explicit reset/rejoin. Do not implement a workstation fault
by delaying a shared channel. An adapter-side bounded hold must preserve ordered
application progress and report lag; lost held frames require resnapshot rather
than recovery from an SDK position that skipped their application. Diagnose each
desk independently. Simulator history expiry must invalidate relevant fast broker
recovery too, or force the equivalent authorized repair path.

## Proposed placement and rollout

All placements below are proposed. Reconcile names with the accepted UI runtime
before executable changes.

| Placement | Change |
| --- | --- |
| packages/realtime-client | React-free common interface with Centrifugo and migration adapters. Only this package imports the vendor SDK. |
| packages/contracts | Versioned resource admission, change/control/status envelopes and snapshot-handoff codecs. Keep existing command and journal contracts. |
| apps/platform-ui/src/platform and runtime | Credential-owned realtime session; inject watches into OperatingRuntime and resource controllers. Retain selection/original owners. |
| Migrated feature controllers | Register resource watches. Replace local EventSource/poll loops only after their delivery cases pass. Views use public controllers. |
| packages/ui and boundary tooling | Presentational delivery/source/outcome patterns and catalog states. Enforce vendor, client and private-feature import rules. |
| apps/service/src/realtime | Admission/proxies, transactional outbox, ordered publisher, resource scopes and generation retirement. Reuse existing authorities. |
| Optional deployment and Vite routes | Centrifugo, shared Valkey and same-origin /realtime/connection/websocket routing. Keep private control/API endpoints and scanner upgrades distinct. |

Use Centrifugo OSS and self-hosted Valkey under their open-source licenses.
The selected broker version, persistence and failover need explicit compatibility
proof. Centrifugo documents Valkey compatibility with an untested-by-vendor
qualification. Do not depend on PRO-only filtering or shared poll/map features.
[Broker compatibility](https://centrifugal.dev/docs/server/engines#redis-compatible-storages).

The initial application retains one Node/SQLite writer. Gateway replicas can
scale independently. More writers require a separate authority/storage migration.
Do not mount one SQLite database into multiple writable application replicas.

| Proposed slice | Actual prerequisites | Independently verifiable result |
| --- | --- | --- |
| R1: Durable delivery foundation and Station pilot | Existing Station contracts and accepted canonical authority/administration | Real WebSocket, current admission, restart-safe outbox and movement-only change-driven Station updates. Preserve fallback. |
| R2: Shared ordered operating adapter | R1 plus accepted UI 05 runtime interface | Home and any delivered Passenger/Gate consumers share one validated run applier. Prove replay, head status, originals and context replacement. |
| R3: Sources and Customer Fields adapters | R1 plus accepted UI 09–13 interfaces for the affected consumer | Authorized change-driven observation/status/field views and original evidence. Cover weaker providers and actual owner vectors. |
| R4: Naming, Lab, training and control completion | R2 plus applicable accepted UI 08, 14, 19–20 interfaces | Cross-session binding changes, exact faults, training retirement and explicit demo adapter. Scanner regressions remain green. |
| R5: Component parity, rollback and packaging | R1–R4 plus affected UI integration/scanner work | Current-source per-entry delivery proof, additive upgrade, restart, private routes and clean adapter rollback. |
| R6: Capacity and production rollout | R5 plus measured workload and projection/storage design | Gateway, admission, history, reconnect and read/command capacity meet frozen workload budgets. |

These are proposed slices, not claimed or closed tracker tickets. A missing UI
consumer blocks only its integration slice, not unrelated gateway/Station work.
Do not hold the current UI migration hostage to Centrifugo: its SSE parity and
accepted evidence remain valid under its existing requirements. After interfaces
are accepted, Centrifugo adds independently verified delivery replacements.

Select one active adapter per resource using a server-resolved rollout decision.
Shadow publication can precede client cutover. Rollback retires the old watch,
re-admits current authority and installs a fresh snapshot before resuming another
adapter. Cached older clients retain compatible existing routes until a separately
verified retirement. Do not race SSE and WebSocket into the same application cursor.

## Acceptance criteria and public cases

Create version-2 plans for executable slices using the repository workflow.
Each criterion below must map to finite cases, actual HTTP/WebSocket/browser
checks, proof paths and the relevant fixed UI feature IDs. Both review axes
evaluate one pinned implementation. Existing green tests are regression evidence.

| Criterion | Required observable cases |
| --- | --- |
| RT-PUBLISH | Commit and rollback; gateway unavailable; application restart before dispatch; lost publication acknowledgement; retry after deduplication expiry; ordered publication and bounded backlog. Exactly the committed changes remain recoverable. |
| RT-HANDOFF | Commit while initial snapshot is held; publication before/after capture; older snapshot versus receipt/delivered facts; duplicate overlap; broker history missing/reset; reducer failure and lost buffer. No silent missing transaction or rollback of newer facts. |
| RT-ORDER | Atomic multi-entity transaction, tombstone, two-desk seat race, duplicate/gap and command receipt before stream. Receipt merge does not advance the applied delivery cursor; effect occurs once. |
| RT-AUTHORITY | Named-only, demo-only and mixed cookies; exact original credential expiry/revocation; second device login; movement-only/empty-capability denial; global operator without workspace; forged resource/channel; denied browser publication and history access. |
| RT-RETIRE | Held HTTP bytes, publication and snapshot installation across logout, workspace/run/source/grant/module changes; leave/return; generation retirement; broker/control outage; direct reconnect. Retired private views cannot reappear. |
| RT-LIFETIME | Home→Passenger→Gate task navigation; release one watch while another remains; withdraw Home with a separately admitted consumer; repeated mount/unmount. One connection per active realm/document and one run applier; no leaked listeners/subscriptions. |
| RT-READ-VIEW | Change during initial load/paging; new record enters query; deletion; burst coalescing; midnight/upcoming/freshness expiry; newer unsaved draft. Current authorized replacement converges without relabeling results or discarding intent. |
| RT-SOURCE-FIELDS | Unlike source cutover/rollback, snapshot-only and empty inventory, multiple capability owners, successful empty polls, pending party completion, changed field mask/release/contribution. Preserve unavailable metadata, private outcomes and installation identity. |
| RT-ORIGINALS | Lost successful command/local-save/provider reply; gateway outage after commit; reload; feature withdrawal; current-authorized original lookup. Preserve original body/identity/naming and inspect independent effects; notification is never proof of success or safe replacement. |
| RT-NAMING-TRAINING | Concurrent tab association change with a newer draft; retired remembered binding; immutable submission naming; held comparison/apply across source/run change. No unnamed fallback or application to a replacement source. |
| RT-SCANNER-FAULTS | Real paired documents; exact named/demo scanner socket; both crash gaps and retained rows; acknowledged pause; independent desks; five-second lag, lost reply, history expiry and explicit reset. Preserve original scan/board effects and Gate freshness. |
| RT-ROLLOUT | Per-resource cutover, module withdrawal, degraded gateway and explicit rollback while an original is unresolved; old cached client. No dual applier, realm fallback, implicit effect or erased uncertainty. |
| RT-PACKAGING | Current-source assets/deep links and websocket proxies; actual 404 for missing assets; private server/proxy/admin endpoints; generated-contract consistency and compatibility routes; nonroot images; additive old-store upgrade twice; forced application/gateway restart and broker restore; one writer and backup consistency. |
| RT-PARITY | Every affected finite feature ID has actual migrated-route proof. Named and explicit demo probes cover their own entry points. Complete departure totals, provider effects, field masks, original evidence and scanner outcomes match the developed contracts. |
| RT-CAPACITY | TLS connection ramp, hot scopes, slow consumers, gateway/store failure, lease refresh and mass reconnect. Measure application snapshot/command load separately and demonstrate frozen budgets without hiding missed data or skipped recovery. |

Before a 100K rollout, materialize/cache shared authorized projections or adopt
complete scoped replacements/deltas. A broadcast that causes 100K independent
expensive HTTP projections merely moves the bottleneck. Preserve actor-specific
envelopes and private original evidence outside shared caches.

The capacity plan must freeze concurrent connections, active subscriptions,
hot-scope fanout, publication/payload rates, history retention, TLS/network model,
admission/refresh rates, reconnect burst and snapshot/command budgets. For scale
intuition, 100K clients receiving one 1 KB message each second is approximately
100 MB/s of application payload before protocol/TLS overhead. This is arithmetic,
not a measured capacity result or proposed universal workload.

Track commit-to-publish and sampled commit-to-applied latency, oldest outbox age,
recovery failure, snapshot refresh rate, subscription leaks, slow consumers and
authorization-control lag. Track source age and operation uncertainty separately.
Logs contain no credential/lease secrets or protected payloads.

## Scope and validation of this specification

This spec adds a delivery migration. It does not authorize new airline workflows,
real provider transactions, a persistent browser database, microfrontends,
multiwriter storage or Worldstream integration. The primary-app cutover already
retires the default legacy entry; this realtime effort does not expand the archive.

This drafting turn read the linked thread, accepted migration contracts,
local source captures and current vendor documentation. It captured candidate
source read-only and validated document references. It did not execute application,
browser, container or load tests, install a gateway, change the other thread's
work or accept any implementation criterion. The earlier audit's 50 green checks
remain evidence for its recorded source revision, not this newer integration tree.
