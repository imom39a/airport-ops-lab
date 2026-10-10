---
status: proposed
date: 2026-10-07
---

# Centrifugo adoption architecture and code audit

The user selected Centrifugo OSS in
[ADR 0015](../adr/0015-centrifugo-workstation-delivery.md).
This document proposes how to adopt it. It records a source audit and existing
contract checks. It does not report a deployed gateway or production capacity.

## Requirements, assumptions and audit scope

**Confirmed requirements:** self-hosted deployment, control of the server source,
no licensing fees and equivalent snapshot/replay/live-update behavior through
our own client interface. Commands use the application interface. The user
requested an architecture and audit before implementation.

**Design assumptions:** desks remain online for authoritative operations. Start
with a bounded in-memory read view and retain original uncertain operations.
Use one socket per active browser document and credential realm. Cross-tab socket
sharing and a persistent local database are later optimizations. Treat 100,000
simultaneous connections as a planning assumption; installed desks and multiple
tabs need a separately measured workload.

**Audited source:** Git HEAD
`5ea3d86c21b6c124e596ff5c789b9c1b06305034`.
Application source had no working-tree modifications at audit start. Read the
README, execution workflow, authority/delivery/client code, relevant
specifications and ADRs. The detailed source and test fingerprints live in
`.scratch/centrifugo-adoption/audit-evidence.json`.

The captured reference describes initial flight state followed by live
observations. It does not require its middleware products or establish capacity.
The previously inspected local screenshot 055 shows the observation pipeline;
its pixels remain unchanged and local.
[KT page 29](../../context/source-captures/knowledge-transfer-2026-10-04/pages/029.txt),
[KT page 30](../../context/source-captures/knowledge-transfer-2026-10-04/pages/030.txt),
[KT page 31](../../context/source-captures/knowledge-transfer-2026-10-04/pages/031.txt).

## Audit findings

These findings identify reusable behavior and adoption gaps. A limitation of the
bounded lab is not, by itself, a defect against its accepted requirements.

| Finding | Source evidence | Consequence for adoption |
| --- | --- | --- |
| Run commits already have a durable transaction seam. | [Authority.save](../../apps/service/src/authority.ts#L388) commits state, sequence, receipt and journal together. | Enqueue publication intent in that same transaction. Reuse the existing journal envelope. |
| A notification callback is not durable publication. | [Commit notification](../../apps/service/src/service.ts#L636) wakes process-local readers after commit. [Store.afterCommit](../../apps/service/src/store.ts#L70) does not persist a callback. | Add an outbox. Restart must discover unacknowledged publication without a live subscriber or callback. |
| Run fanout performs work for each connection. | [Drain](../../apps/service/src/service.ts#L535) reads access, session, journal metadata and history. [Registration](../../apps/service/src/service.ts#L2386) schedules each client every 250 ms. Main run writes do not check backpressure. | Move connection fanout to Centrifugo. Use a shared publication dispatcher; never reproduce one database poll per socket. |
| The three SSE families have different semantics. | [Source stream](../../apps/service/src/integrations/runtime.ts#L1877) sends snapshots/refreshed views. [Customer stream](../../apps/service/src/customer-schema.ts#L608) sends masked snapshot/replacement pages. Only the run feed tails transactions. | Preserve two delivery contracts: ordered transactions and read-view invalidations/replacement. |
| A source view sequence is computed on reads. | [IntegrationRuntime.snapshot](../../apps/service/src/integrations/runtime.ts#L1805) fingerprints an actor-specific projection and updates source_views. | It is not a source event journal. Add durable local change notifications at persistence seams; do not relabel this cursor as replay of every source fact. |
| Pure reconciliation already exists. | [mergeReceipt/applyTransaction](../../packages/operational-client/src/client-state.ts#L146) separates receipt records from the applied delivery cursor and handles duplicates, gaps and tombstones. | Reuse it for ordered run delivery. Successful socket recovery cannot replace application validation. |
| The shared HTTP client has context fences, but no streaming lifetime. | [OperationalContext](../../packages/operational-client/src/context.ts#L34), [transport](../../packages/operational-client/src/transport.ts#L40), and [legacy useDesk](../../legacy/workstation/src/api.ts#L17). Legacy hooks also own manual run/subscription guards. | Add a shared realtime module and bind each watch to a current context lease and resource lifetime. Do not assume all existing hosts already populate those leases. |
| Named Station access is deliberately narrower than run access. | [Named Station route](../../apps/service/src/service.ts#L1172), [StationRuns](../../apps/service/src/station-runs.ts#L9), [workspaceReadContext](../../apps/service/src/workspace-read-context.ts#L11). | A flight.read subscriber must receive movement projections, never the broad passenger-bearing run journal. |
| Station Board owns valid query, paging, draft and detail behavior. | [useStationBoard](../../apps/platform-ui/src/modules/station-board/use-station-board.ts#L53) validates exact context and preserves drafts. [Refresh](../../apps/platform-ui/src/modules/station-board/use-station-board.ts#L138) is every 30 seconds. | First replace healthy-state polling with notifications that invoke the existing authorized load. Preserve applied queries and unsaved drafts. |
| Current paging and projection reads are bounded lab mechanisms. | [StationBoardReader](../../apps/service/src/station-board.ts#L125) bounds inventory to 10,000 records and stored page snapshots to 100. Source view reads also write SQLite. | Gateway scale does not establish read-service scale. A 100K rollout needs shared authorized projection caching and a paging redesign or measured sizing. |
| The application intentionally has one writer. | [Writer lease](../../apps/service/src/writer-lease.ts#L5), [Dockerfile](../../Dockerfile), [ADR 0002](../adr/0002-portable-persistent-service.md). | Scale gateway replicas independently. Never launch multiple writable Node replicas against the same SQLite volume. |
| The reader WebSocket is an operational protocol. | [Scanner](../../apps/service/src/scanner.ts#L51) owns pairing, arming, heartbeat and current authorization. | Retain that protocol during this adoption. A general pub/sub subscription does not replace device admission or scan recovery. |

The current platform registry contains Station Board and Administration.
[Registry](../../apps/platform-ui/src/platform/modules.ts).
[ADR 0014](../adr/0014-complete-ui-migration-and-credential-realms.md) authorizes
broader UI migration; it is not evidence that all those modules are implemented.
Build the realtime interface once so later migrated modules can use it.

## Target architecture

```mermaid
flowchart LR
  UI[Workstation modules] -->|Snapshots and commands| API[Node application authority]
  API -->|One database transaction| DB[(State, receipts, journal and outbox)]
  DB -->|Pending publications| PUB[Publication dispatcher]
  PUB -->|Private server API| CF[Centrifugo OSS]
  CF <--> VK[(Valkey: shared history and fanout)]
  CF -->|WebSocket delivery| RT[Shared browser realtime module]
  RT --> UI
  CF -->|Private authorization proxies| API
```

The dispatcher starts inside the existing Node process. Its asynchronous network
work happens outside SQLite transactions. Centrifugo and Valkey run as separate
infrastructure processes. The database remains the authority for committed
synthetic state and local connected-operation evidence.

Connected providers retain their existing pending, unknown, confirmed and rejected
outcomes. Publishing a local receipt cannot claim that an upstream airline
completed an operation.
[Provider authority](../adr/0004-tenant-scoped-operational-providers.md),
[Command authority](../adr/0003-single-command-authority.md).

Valkey is the proposed shared broker store. It is BSD-3-Clause licensed.
Centrifugo documents it as compatible but says Centrifugal Labs has not tested it.
Pin and test our selected Valkey build, scripts, persistence and failover.
[Valkey](https://github.com/valkey-io),
[Engine compatibility](https://centrifugal.dev/docs/server/engines#redis-compatible-storages).

## Delivery contracts

### Ordered operational transactions

Initially, this contract serves only the existing authorized whole-run view.
Keep the journal's run ID, sequence, operation identity, schema version, complete
entity updates and tombstones. Publish one complete committed transaction as one
publication. Preserve ascending application sequence within the stream.

Maintain two independent positions:

- Application position: the run or scoped view generation and last applied sequence.
- Transport position: Centrifugo's channel epoch and offset.

An overlap is harmless after application deduplication. An application sequence
gap, invalid frame or context mismatch forces a fresh authorized snapshot.
Receipt merges can update authoritative entities without moving the applied
stream cursor. A broker acknowledgement is not a client-application acknowledgement.

Keep existing run history retention of 10,000 records or 24 hours for the initial
slice. Configure broker history independently. Missing broker history uses the
application journal when that catch-up interface is implemented, or a replacement
snapshot. Current state and original receipts keep their existing retention.
[Existing recovery requirements](airline-operations-baseline.md#live-state-reconnect-and-recovery),
[Centrifugo recovery](https://centrifugal.dev/docs/server/history_and_recovery).

Flight-scoped transactional views are a later contract. They need their own
contiguous projection sequence, selection rules and atomic envelopes. Filtering
the run journal while retaining its sequence would create false gaps. A new
scoped delivery sequence does not invent an upstream provider sequence.

### Read-view invalidations and replacement

Use this contract first for Station Board, then for connected source and
customer-field views. A small notification says the authorized read view must be
refreshed. It carries an opaque scope identity, local revision and reason. It
does not broadcast a passenger projection, customer values or private receipts.
The initial topic is broad enough to cover changes in query membership. A new
flight entering the selected window must notify a desk even if the flight was
absent from its loaded page.

The module reloads its existing HTTP projection and atomically replaces the
visible read view. It retains separate unsaved intent. Duplicate invalidations
can coalesce. Missing invalidation history always causes a reload. This gives
current-state convergence without claiming replay of every intermediate provider
observation.

Subscribe before the first load. Buffer the invalidation revision while that load
is in flight. If the revision advances before the result is installed, perform
one follow-up load. Coalesce bursts into one outstanding load and a dirty flag;
do not cancel and restart indefinitely under a busy flight.

Add commit-time local notification revisions. Existing actor-specific source
cursors and customer content hashes retain their meaning; they are not silently
replaced with broker offsets. Snapshots from weaker providers still declare
unavailable ordering, timestamps and replay.

### Source status and control

Connection health, delivery progress and source freshness remain separate.
Use status/control messages for validated application heads, source freshness
changes and context retirement. They do not advance an operational transaction
cursor. Current means current to a validated application head, with a recorded
validation time. An open socket alone cannot establish that state.

Time-dependent reads need shared scheduled notifications even when no provider
record changes. Cover Station upcoming-window boundaries, local midnight and
source freshness expiry. Schedule by active scope or source, not by workstation.

## Durable publication

Add a publication outbox to the same Store. A row contains immutable event ID,
scope/generation, application sequence or invalidation revision, payload,
creation time, retry state and eventual broker acknowledgement. Store pending
payloads independently of journal pruning.

For runs, enqueue beside the journal insert in Authority.save. For connected
views, enqueue alongside ingestion/checkpoint, source activation, health and
operation transitions. Include party-operation completion, schema publication,
local-field saves, field grants, run replacement and access changes. Some of these
facts currently live outside the run journal; an authority-only hook would miss
them. Identify each persistence path before enabling its delivery family.
Include run expiry and the source-status changes made by successful empty polls.

Store.afterCommit wakes the dispatcher. It is an optimization. Startup scans
unacknowledged rows regardless of notifications. Do not call Centrifugo while
holding a SQLite transaction.

Publish in order per stream with bounded concurrency across streams. Reuse one
idempotency key for the immutable event and destination. Inspect the server API
response body: HTTP success alone is insufficient. Save the returned epoch/offset
only after the API confirms publication. Retry a lost response with the same key.

Centrifugo caches publish idempotency results for five minutes on its Memory/Redis
engines. Application event IDs and sequence checks handle duplicates beyond that
window and after broker resets. Do not use the publish version option to suppress
intermediate operational transactions.
[Publish API](https://centrifugal.dev/docs/server/server_api#publish).

Bound dispatcher batches and tenant work. Alert on oldest unpublished age and
storage pressure. Never silently prune unpublished transaction payloads.
Replacement notifications may coalesce only under their explicit latest-state
contract. Broker failure leaves committed operations recoverable and marks live
views degraded.

## Snapshot and subscription handoff

For an ordered view, use the SDK getState callback behind our realtime module:

1. Admit the exact resource and current credential.
2. Capture the channel's current transport position.
3. Read a consistent snapshot and application cursor from the authoritative store.
4. Recheck the credential, resource and source generation after every await.
5. Install the snapshot; return the transport position to getState.
6. Apply replay and live transactions through the existing synchronous reducer.

Capture the broker position before the snapshot. Publication lag can make the
snapshot contain changes not yet present at the broker. Later delivery of those
changes is an expected overlap. Application cursors reject older duplicates.
Do not create a journal-to-offset mapping by arithmetic.

The snapshot must include every committed change already published before the
captured broker position. The initial primary SQLite reader meets this ownership
shape. A future lagging replica cannot serve this endpoint without an explicit
consistency fence.

In SDK 5.7.4, publication listeners are called before its offset advances, but
returned promises are not awaited. Apply and validate synchronously, as the
current reducer does. On application processing failure, dispose that subscription,
discard its transport recovery state and force a fresh snapshot. A successful
transport recovery must not skip the application repair.
[getState contract](https://centrifugal.dev/docs/transports/client_api#subscription-getstate),
[Pinned SDK implementation](https://github.com/centrifugal/centrifuge-js/blob/5.7.4/src/subscription.ts#L837).

For invalidation views, use the subscribe-before-load/dirty-revision rule instead
of pretending their content hashes are transactional journal positions.

## Authorization and scope lifetime

Reuse CredentialAuthorities, Tenancy, ProductPlatform admission, StationRuns and
customer field projection rules. Client context values never grant authority.
The server maps requested resources to opaque scope handles and channel names.
Unknown or mismatched handles reject.

Proposed public admission paths:

- Named: POST /api/v1/app/operations/realtime/session.
- Demo: POST /api/v1/realtime/session.

Each path uses its own credential and CSRF rules. The browser receives a short-lived,
purpose-limited opaque realtime lease. The server retains its exact internal
credential reference, realm, admitted resources and expiry. Do not expose the
internal CredentialReference as a public authentication mechanism.

Companion POST /realtime/views paths under the same realm prefixes admit typed
resource requests and return opaque view handles. Adding a module watch reuses
the connection lease while rechecking that resource. For ordered views, a
GET /realtime/views/:handle/state handler captures the broker position and invokes
the existing projection builder under current cookie authority. A view handle
does not authenticate an HTTP read. Station's pilot retains its established
board/detail/context paths.

Configure private connect/refresh and subscribe/sub_refresh proxies. Use the
lease to check the original canonical session, current grants, resource scope,
module admission and source generation. Do not issue connection or subscription
JWTs for this proxy-based path: valid JWTs bypass the corresponding proxy checks.
Do not use user-limited channel syntax as an accidental subscribe-proxy bypass.
Disable browser publication, operational RPC and unrestricted history/presence.
[Proxy contract](https://centrifugal.dev/docs/server/proxy).

Refresh is a backstop. Active revocation uses a durable control intent:

1. Commit session/grant/module/source changes in application authority.
2. Deny new admission and invalidate affected leases.
3. Dispatch unsubscribe/disconnect for affected connections.
4. Clear obsolete client projections and require new admitted context.

Before adopting data-bearing shared channels, also implement channel generation
retirement. On a visibility change, stop publishing protected updates to the old
authorized cohort generation. Re-admit permitted subscribers onto the replacement.
Pending publication must check retirement after network awaits. Isolate any
already-dispatched publication in its old generation; the revocation test must
cover that race. Cohort rotation can force reconnect for unaffected subscribers,
so include it in load tests.

A control API call is not an atomic cross-node revocation barrier. Frames already
in flight cannot be recalled. Test current access, delayed publication, gateway
loss and deliberate reconnect. The first invalidation-only pilot keeps protected
values behind the existing HTTP checks while this mechanism is established.
[OSS control API](https://centrifugal.dev/docs/server/server_api#unsubscribe).

Server-authorized scope includes tenant, workspace, mode/run or source installation,
source generation, resource and disclosure policy. A movement-only scope differs
from a passenger-servicing scope. Field masks and operation ownership cannot be
enforced by browser filtering. Shared records across workspaces retain their
existing authoritative namespace; publication does not clone source ownership.

## Module and file placement

The following new paths and changes to existing files are proposed:

| Placement | Responsibility |
| --- | --- |
| packages/contracts/src/realtime.ts | Versioned admission, scope, notification, status and ordered-envelope codecs |
| apps/service/src/realtime/admission.ts | Realm-specific admission using existing authority objects |
| apps/service/src/realtime/proxies.ts | Private Centrifugo protocol handling and current-authority checks |
| apps/service/src/realtime/outbox.ts | Transactional publication intent and acknowledgement persistence |
| apps/service/src/realtime/publisher.ts | Ordered dispatch, retry, idempotency and broker position reads |
| apps/service/src/realtime/scopes.ts | Authorized resources, channel generations and retirement |
| packages/realtime-client/ | React-free SDK ownership, multiplexed watches, recovery and lifecycle handling |
| apps/platform-ui/src/platform/context.ts | Own the named connection for the current credential lifetime |
| apps/platform-ui/src/platform/module-context.ts | Supply the shared runtime and context capture to workspace modules |
| apps/platform-ui/src/modules/station-board/use-station-board.ts | Subscribe to changes; retain domain query, draft, paging and detail behavior |
| apps/platform-ui/src/platform/context.ts and runtime/host.ts | Supply the deliberate named and Demo hosts and migrate their current feed lifetimes |
| apps/platform-ui/vite.config.ts | Exclude the realtime path from document rewrites and add the WebSocket proxy |
| deploy/realtime/ | Pinned gateway/Valkey configuration and reverse-proxy routes |
| docker-compose.realtime.yml | Optional local and portable multi-process deployment |

The browser module exposes a small interface: watch an admitted resource under
a context lease, observe delivery state and dispose the watch. It owns one SDK
connection, reconnect, subscription registration, buffering and stale-callback
rejection. Modules retain their domain stores and reducers. No feature imports
the vendor SDK directly.

Keep operational-client's existing React-free HTTP interface, original-operation
recovery and pure reconciliation. Separate the vendor dependency in realtime-client.
Use the existing SSE and Centrifugo adapters during migration, with one active
adapter per view. A fallback starts from a fresh snapshot; do not race two feeds
into the same store.

Changing module, actor, credential, workspace, run, installation or source generation
disposes affected watches. Retain original uncertain command envelopes separately.
Client disposal does not mean a submitted command failed.

## Deployment and scale

Start with the existing application image, one Centrifugo OSS process, one persistent
Valkey deployment and an edge proxy. Serve the UI/API and public realtime path
through the same origin. Route /realtime/connection/websocket to Centrifugo's
/connection/websocket endpoint. Keep internal proxies, server API, admin and metrics
private and authenticated. Preserve the scanner's existing upgrade route.
Development must also route the realtime path before the current SPA document
rewrites. The present Vite proxies cover /api, not the new realtime endpoint.

Observed evaluation versions on 2026-10-07 are Centrifugo v6.9.7 and JS SDK 5.7.4.
Pin exact versions and image digests during implementation; validate the selected
Valkey version and restore behavior.
[Server release](https://github.com/centrifugal/centrifugo/releases/tag/v6.9.7),
[SDK release](https://github.com/centrifugal/centrifuge-js/releases/tag/5.7.4).

Scale gateway replicas behind the proxy with shared Valkey history/fanout.
Provide storage availability and persistence as a separate deployment concern.
This leaves the existing Node/SQLite write limit intact. More writable application
instances require the recorded PostgreSQL/ownership growth design and its own
acceptance.

Invalidation-triggered HTTP reload is the pilot, not the final 100K fanout design.
A widely shared update must not trigger 100,000 expensive independent projection
builds. Before that rollout:

- Cache or materialize shared movement projections by authorized disclosure
  policy, query and source generation. Keep actor-specific envelopes and private
  operation evidence separate.
- Use complete versioned replacements or scoped deltas where measured HTTP reload
  cost requires them. Define sequence, paging/window membership and deletion rules.
- Share change processing across subscribers and jitter reconnect/refresh bursts.
- Measure proxy admission/refresh capacity as well as socket throughput.
- Size actual TLS traffic, hot-flight fanout, history memory, snapshot recovery,
  command/storage load and broker failover.

Authority health, gateway delivery health and source freshness need separate
signals. An unavailable gateway must not report an uncommitted operation as saved.
An available gateway must not report a stale provider as current.

## Phased adoption and acceptance

| Phase | Deliverable | Required proof before expanding |
| --- | --- | --- |
| 1. Infrastructure and publication foundation | Optional deployment, private proxies, realm leases, outbox, dispatcher and shared client runtime; run journal publication can start in shadow mode | Commit while disconnected, restart before publish, lost publish acknowledgement, duplicate retry and broker outage; no missed committed intent or repeated operation |
| 2. Named Station Board pilot | Scoped invalidations for emulator and connected views; replace normal 30-second data polling while healthy | Commit during initial load, update during paging, upcoming-window expiry, source cutover, drafts, movement-only masking, grant/session revocation and broker loss |
| 3. Ordered desk delivery | Migrate authorized whole-run consumers; retain receipt/reducer behavior and explicit SSE rollback | Two-desk conflict, atomic multi-entity update, tombstone, duplicate/gap, expired history, long retry, reset, delayed delivery and lost command reply |
| 4. Connected and customer views | Remove their per-connection snapshot loops after equivalent invalidation/replacement delivery passes | Weaker snapshot provider, field masks, schema interpretation change, private receipt visibility, party completion, empty polls/source status and pending original recovery |
| 5. Capacity and staged cutover | Shared projections or scoped deltas, gateway replicas and tested store availability | TLS workload ramps, hot scopes, slow consumers, gateway/store failure, lease refresh and mass reconnect; command/read capacity assessed separately |

Phase 1 shadow delivery is internal. It must not grant a named Station user
access to the run stream. Production data-bearing subscriptions remain gated
until their resource authorization and generation-retirement tests pass.

Create a version-2 acceptance plan before executable changes. Bind the cases above
to public HTTP/WebSocket and browser probes, fresh stores, independent providers
and current source fingerprints. Use the repository's separate Standards/Spec
review and acceptance workflow. Scope each phase as a vertical implementation
ticket. Do not mark the vendor decision as implementation acceptance.

Retain existing direct SSE behavior until its equivalent cases pass. Preserve
five-second per-workstation delivery fault, lost-reply and history-expiry exercises
when switching a run consumer. Remove loops only after that family passes its
cutover and rollback cases.

Track outbox depth/oldest age, commit-to-publish latency, sampled commit-to-applied
latency, recovery failures, snapshot reload rate, connections/subscriptions,
slow-client disconnects and authorization-control lag. Record source age and
provider operation uncertainty separately. Logs must not contain cookies,
realtime lease secrets or passenger/field payloads.

## Audit validation

Existing behavior was checked with two targeted runs:

- 31 passing tests across operational transport, run transport/recovery,
  customer live-wire masking, named Station access and source contracts.
- 19 passing tests across client reconciliation and snapshot-only inventory.

All 50 passed with zero failures or skipped tests. Logs are local at
`.scratch/centrifugo-adoption/current-contracts.tap` and
`.scratch/centrifugo-adoption/reconciliation-and-inventory.tap`.
The evidence manifest records commands, results and fingerprints.

These tests establish the existing foundation used by this design. They do not
test a Centrifugo installation, new outbox, new proxy configuration, gateway
failover or 100K capacity. Those remain the phased acceptance work above.
