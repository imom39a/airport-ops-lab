# Linear sync and airline workstation scale

Date: 2026-10-07. Status: research and engineering recommendation.
This note does not approve a transport replacement, offline airline transactions,
or a production capacity commitment. It complements
[Realtime workstation synchronization](realtime-workstation-synchronization.md).

Decision update on 2026-10-07: the user selected Centrifugo OSS.
[ADR 0015](../adr/0015-centrifugo-workstation-delivery.md) records that selection.
The [audited adoption architecture](../specifications/centrifugo-adoption-architecture.md)
owns the proposed next steps. Candidate comparisons below preserve the research.

## Finding

A Linear-style local database is a product choice for immediate local reads,
local edits and recovery across sessions. It is not a prerequisite for serving
100,000 workstations. SSE and Lightstreamer can carry updates to a synchronized
client read model. They do not determine who can assign a seat or accept boarding.

The recommended starting point is a scoped snapshot for navigation, an ordinary
client state store, recoverable live updates and an authoritative command API.
The client applies events and tracks its checkpoint; a full local-first engine
is unnecessary for these online workflows. Centrifugo OSS is now selected.
Sockudo native V2 remains a researched Rust alternative. The requirement for self-hosting
with no licensing fees excludes Lightstreamer for the proposed clustered deployment.
Build the airline delivery contract and publication integration around the chosen
gateway. These are engineering recommendations pending implementation selection.

On 2026-10-07, the user confirmed equivalent snapshot, replay and live-update
behavior with our own client API. Existing Lightstreamer SDK compatibility is
not required. This removes the main reason to implement a TLCP-compatible server.
The user also requires deployment under our control with no licensing fees.
This constrains software selection; infrastructure and operations still cost money.

## What Linear publicly documents

**First-party facts.** Linear's August 18, 2026 article describes:

- A local client database for immediate UI work.
- An immutable ordered action log per workspace.
- Catch-up from the last applied change's ID.
- Filtering by access groups and subscriptions.
- A new catch-up read index in turbopuffer, while action payloads and authority
  remain in Postgres. The server combines historical index results with an
  overlapping authoritative recent slice, deduplicates, and falls back to
  Postgres when needed.

Linear reports nearly one million daily actions in some workspaces, an
action-volume figure, not a concurrency benchmark. Reported index replication
lag is about one second at p50 and a few seconds at p95. This is index lag,
not live cross-client latency.
[Linear: Rebuilding the delta sync read path](https://linear.app/now/rebuilding-delta-sync-read-path).

Linear documented WebSocket realtime delivery in its May 23, 2024 multi-region
article. Its current engineering job description also lists a proprietary
WebSocket sync framework, React/MobX and Node/Postgres/Redis. This confirms that
the transport is part of a larger synchronization system.
[Linear: Multi-region support](https://linear.app/now/how-we-built-multi-region-support-for-linear),
[Linear: Engineering stack](https://linear.app/careers/cd5ae036-0223-427a-b038-ba16ef9dcb32).

Linear's product documentation says failed sends are retained locally and retried
after connectivity returns, including after restarting the app. It explicitly
calls offline mode a failsafe and warns that offline edits can overwrite another
person's changes. Do not infer a universal CRDT, automatic conflict safety or
safe concurrent offline airline operations from Linear's responsiveness.
[Linear: Realtime sync and offline](https://linear.app/docs/get-the-app#real-time-sync-and-offline).

Linear's January 30, 2024 incident report adds a useful limitation. Direct database
deletion bypassed application sync packets and left caches stale. A restore also
moved IDs backward and exposed cursor-cache recovery problems. Local replication
requires integrity and disaster-recovery rules as well as fast delivery.
[Linear: January 24 incident postmortem](https://linear.app/now/linear-incident-on-jan-24th-2024).

**Interpretation.** Linear gets two separate benefits: a local interaction can
finish before the network responds, and returning clients can catch up without
downloading everything again. Immediate local feedback is not proof that all
other sessions already see a committed change. A warm session can reuse local
data; a new device with no copy still needs an authorized initial data load.
The latter is a necessary property of replication, not a claim about an
undocumented Linear bootstrap API.

**Evidence limits.** The 2023 official talk remains useful historical context.
Its landing-page description is not a complete implementation specification.
The sources reviewed here do not establish Linear's complete current client
storage implementation, exact wire protocol, cross-tab coordination, all conflict
rules or a 100,000-concurrent-client capacity result. No reverse-engineered
implementation is treated as first-party evidence.
[Linear: Scaling the Sync Engine](https://linear.app/now/scaling-the-linear-sync-engine).

## SSE and Lightstreamer solve different parts of the problem

**First-party facts.** SSE defines a server-to-client HTTP event stream, named
events, event IDs and reconnection. `Last-Event-ID` carries the last event ID when
the same EventSource reconnects. A newly constructed EventSource starts with an
empty last-event ID. The application must preserve and supply its own applied
checkpoint when it needs recovery across reloads or new sessions. The standard
does not provide a durable event store, local database, command validation or
conflict resolution. The per-origin connection discussion concerns clients and
tabs; it is not a global workstation capacity limit.
[WHATWG: Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html).

Lightstreamer is a distribution product with item/field subscriptions, snapshots,
delta field delivery, frequency and bandwidth control, and multiple update modes.
MERGE can conflate current state. COMMAND maintains keyed table changes.
DISTINCT represents separate events, but filtered delivery can suppress some.
RAW has no snapshot. These delivery semantics are useful but are not a durable
offline command-reconciliation policy.
[Lightstreamer: General Concepts, sections 3–4](https://www.lightstreamer.com/distros/ls-server/7.4.7/docs/General%20Concepts.pdf).

The Web Client 9.2.3 API attempts recovery of the current session within a
configured timeout, defaulting to 15 seconds. Server retention can prevent
recovery; then the client creates a new session. Another callback reports dropped
unfiltered updates caused by resource limits and enables application recovery.
These are bounded session features, not indefinite replay across days offline.
[Lightstreamer: Session recovery](https://lightstreamer.com/sdks/ls-web-client/9.2.3/api/ConnectionOptions.html#setSessionRecoveryTimeout),
[Lightstreamer: Lost-update notification](https://lightstreamer.com/sdks/ls-web-client/9.2.3/api/SubscriptionListener.html#onItemLostUpdates).

Lightstreamer clustering uses a load balancer and requires control/rebind
connections to reach the session's server. Its April 2026 Kubernetes guidance
confirms replica-local stateful sessions, affinity and bounded session lifetime
for rebalancing. Adding replicas does not automatically move existing sessions.
The broker can use WebSockets or HTTP fallback; proxy buffering and timeouts
still need explicit configuration.
[Lightstreamer: Clustering guide, sections 1 and 4](https://lightstreamer.com/ls-server/latest/docs/Clustering.pdf),
[Lightstreamer: Kubernetes clustering guidance](https://lightstreamer.com/blog/lightstreamer-helm-chart-deploy-real-time-streaming-on-kubernetes/).

**Design interpretation.** These layers can coexist:

| Concern | Responsibility | Recommendation for this platform |
| --- | --- | --- |
| Airline authority | Validate commands, serialize contested operations, retain receipts | Keep server/provider confirmation for seat, boarding and closeout effects |
| Distribution | Route committed changes to authorized subscribers and handle connection load | SSE gateways or Lightstreamer, backed by durable publication and recovery |
| Client read model | Maintain current visible state, checkpoint, freshness and context lifetime | A shared scoped runtime with atomic application and gap recovery |
| Durable local replica | Persist a wider data subset and reconcile queued local work across sessions | Introduce per module only for an approved need |

Updating a current count can tolerate superseding values if the projection
contract allows it. An audit entry or boarding receipt needs durable history.
Several field updates should not imply an atomic multi-record airline operation
unless the application supplies that boundary. Lightstreamer COMMAND refers to
table updates; it does not execute an airline command.

## What 100,000 workstations would mean

**Sizing assumption.** This note treats 100,000 as simultaneously connected
workstations for a conservative discussion. The user has not confirmed that
concurrency, number of tabs, geographic distribution or target latency. Installed
workstations, daily users and concurrent streaming connections are different
quantities.

Connection count alone does not select a local replication engine. Estimate:

```text
deliveries per second = sum(update rate for scope × subscribers to scope)
payload bytes per second = sum(deliveries per second × delivered payload size)
recovery load = reconnecting clients × missing data per client / recovery window
```

**Illustrative arithmetic, not measurements.** At 100,000 clients, an average
0.5 delivered updates per client per second and 500 bytes per update produce
50,000 deliveries/s and 25 MB/s, about 200 Mbit/s before protocol overhead.
At five such updates per second, payload traffic is ten times larger. A 1 KB
global broadcast to all clients moves about 100 MB for each update. Scope and
subscription design can dominate the transport framing cost.

If 20,000 desks reconnect over 30 seconds and each needs a 1 MB snapshot, that
alone requires about 667 snapshots/s and 667 MB/s before overhead. Durable
checkpoints and bounded deltas can reduce this burst. Persistent local copies
also add storage, migration, cache purge and synchronization responsibilities.

**Vendor evidence, with limits.** Lightstreamer's Kafka product page claims more
than 100,000 concurrent clients on a 4-core, 8 GiB server. Its linked detailed
test uses EC2, Lightstreamer 7.4.2, a single Kafka topic/partition, simulated
clients and no TLS. The published tables reach 90,000 clients. In the keyed
scenario, reported mean latency grows from 67 ms at 80,000 clients to 1,876 ms
at 90,000. These results show workload dependence, not a portable 100,000-desk
capacity or airline latency guarantee.
[Lightstreamer: Kafka product claim](https://lightstreamer.com/products/kafka-connector/),
[Lightstreamer: Published benchmark methodology and results](https://lightstreamer.com/blog/kafka-load-and-stress-testing-tool/).

The separate April 2025 filtering test reports 1.6 million outbound messages/s
at 4,000 clients. That throughput result must not be combined with the product's
100,000-client claim as though both occurred in one test.
[Lightstreamer: Filtering benchmark](https://lightstreamer.com/blog/high-performance-kafka-filtering-the-lightstreamer-kafka-connector-put-to-the-test/).

No reviewed source demonstrates this repository, an SSE deployment or a
Lightstreamer airline integration at the proposed workload. An implementation
must earn that claim through its own workload test.

## Repository and captured airline evidence

**Confirmed lab contract.** The approved baseline already requires a consistent
snapshot and cursor, a durable ordered journal, complete transaction updates,
explicit deletions, duplicate handling and replacement snapshots after gaps or
retention expiry. Clients advance their checkpoint only after applying the
transaction. The current ordering scope is the whole run. A production design
that filters by flight must define how its scoped cursor works; skipped IDs in
a filtered global log do not, by themselves, prove event loss.
[Baseline live-state contract](../specifications/airline-operations-baseline.md#live-state-reconnect-and-recovery).

The service commits synthetic operational state, receipts and journal facts in
one SQLite transaction. The workstation applies transaction events and displays
reconnecting, catching-up and current states. These are useful synchronization
semantics already present in the lab.
[Command persistence](../../apps/service/src/authority.ts),
[Workstation client](../../legacy/workstation/src/api.ts).
The named UI platform's Station Board currently refreshes every 30 seconds. A
shared client state layer would therefore be an addition to that platform.
[Station Board refresh](../../apps/platform-ui/src/modules/station-board/use-station-board.ts).

**Observed capacity limits.** The main run stream has one 250 ms timer per
connection. Each drain checks access, reads journal metadata and entries, and
deletes expired journal data. At 100,000 connections this design would demand
about 400,000 timer-driven drains per second, plus commit-triggered drains.
That arithmetic is an extrapolation, not a throughput measurement. This stream
also ignores the backpressure result from `response.write()`. The separate
customer-schema stream closes a slow connection when that method returns false.
[Run streaming implementation](../../apps/service/src/service.ts),
[Customer-schema streaming](../../apps/service/src/customer-schema.ts).

The existing workload record covers 22 SSE readers and two rendered desks. It
reports 182.06 ms p95 visible cross-desk latency on one local service. It excludes
carrier throughput and long-term soak behavior. The accepted deployment uses
one writable Node process and SQLite volume.
[Lab measurement](../development/verification-ledger.md#measured-lab-workload),
[Portable service decision](../adr/0002-portable-persistent-service.md).

**Captured reference architecture.** Knowledge-transfer pages 29–31 describe
Lightstreamer WebSocket delivery, initial flight state and subsequent live
observations. The local screenshot `screenshots/055.jpg` shows FPES/PIDS → EMS →
processing → cache → AMS → UI. It was inspected without changing or publishing
its pixels. These are source-system claims, not confirmed requirements or
capacity evidence for this project.
[KT capture layout and limitations](../../context/source-captures/knowledge-transfer-2026-10-04/START-HERE.txt),
[KT page 29](../../context/source-captures/knowledge-transfer-2026-10-04/pages/029.txt),
[KT page 30](../../context/source-captures/knowledge-transfer-2026-10-04/pages/030.txt),
[KT page 31](../../context/source-captures/knowledge-transfer-2026-10-04/pages/031.txt).

## Proposed data flow

This production pattern is a design assumption for evaluation. It does not
replace the accepted lab deployment.

```text
Workstation → HTTP command → operational authority or provider
Confirmed result → durable records, receipt and publication log
Publication log → scoped distribution tier → workstation updates
Workstation ← consistent snapshot and catch-up API
Client state layer → coherent visible view and last applied checkpoint
```

Distribute by authorized tenant, source installation, station and dated flight.
Share publication reads across subscribers instead of polling the authority
database for every connected desk. Use durable publication, such as an outbox
committed with local records, so a service crash cannot permanently hide a saved
change. External provider outcomes retain their own pending and uncertain states;
a local outbox does not create an atomic transaction with an upstream airline.

Each client maintains a bounded projection, entity versions, an applied cursor
and freshness. On recovery, fetch missing changes or replace the projection when
history is unavailable. Dispose subscriptions when access or operating context
changes. Persist the projection and checkpoint together only when cross-session
caching is justified. Keep unsaved drafts separate from refreshed records.

Adapters must declare whether they supply ordered transactions, replaceable
snapshots or invalidations. A snapshot-only provider cannot acquire ordering,
replay or current upstream data merely because the client has a sync engine.
Boarding and seat outcomes remain bound to the authoritative command receipt.

## A minimal online delivery contract

The user's snapshot and command model simplifies client state management. A
snapshot covers the loaded working set; navigating beyond it loads another
authorized scope. Writes use the command API. The command response can update
the submitting desk immediately, while the feed updates other desks and
reconciles the submitting desk with intervening work.

The remaining application capabilities are small but precise:

1. Return a consistent scoped snapshot and its checkpoint.
2. Replay retained changes after that checkpoint and join live delivery without
   losing changes at either handoff.
3. Apply complete transaction updates and deletions. Advance the applied cursor
   only afterward; ignore duplicates and older entity versions.
4. Identify stream generations and retention gaps. Replay when continuity holds;
   replace the snapshot when it does not.
5. Bound slow-client queues, expose catch-up status and end subscriptions when
   the authorized operating context changes.

These capabilities can sit beside the app's existing state store. They do not
require a persistent browser database, offline write queue or general-purpose
conflict merging. A command response's newer committed sequence must not skip
unseen stream transactions, as the existing baseline already specifies.

Shared reality means one accepted operational outcome and coherent views that
converge to it. It does not require every screen to render on the same instant.
The durable journal and command authority establish that outcome. The gateway
distributes it. A successful WebSocket send alone proves neither durable storage
nor application of the event at the client.

## Lightstreamer integration and licensing boundary

Lightstreamer can technically serve as the gateway. Its official Node adapter SDK
runs separately through Adapter Remoting Infrastructure, so the existing
TypeScript authority can feed it committed data. The application still supplies
airline snapshots, durable receipts and journal-based recovery. State modes can
serve replaceable projections; transaction publications retain the application's
atomicity and deletion rules.
[Official Node adapter SDK](https://github.com/Lightstreamer/Lightstreamer-lib-node-adapter).

The documented TLCP recovery mechanism resumes notifications from an existing
retained session. Its notification counter is not our airline transaction
cursor. A replacement session can reload state but does not create a durable
domain event history. Retain our own journal and recovery path.
[TLCP 2.5 specification](https://www.lightstreamer.com/sdks/ls-generic-client/2.5.0/TLCP%20Specifications.pdf).

Lightstreamer's deployment guide distinguishes Community, demo and commercial
editions. Community is free with a documented downstream message-rate limit of
one message per second and no native TLS/SSL. The default Enterprise demo allows
20 concurrent sessions and is not licensed for production.
[Official Helm deployment and license guide](https://github.com/Lightstreamer/helm-charts/blob/main/DEPLOYMENT.md#license).

The published Community agreement allows production use with only one server
instance per application. It explicitly prohibits clustering, load balancing,
failover and hot standby. This restriction rules out the proposed deployment
under the user's zero-license-fee requirement. The broker is proprietary;
open-source adapters and client SDKs do not grant control of its implementation.
[Published server agreement, articles 1.2 and 1.11.1(i)](https://lightstreamer.com/distros/ls-server/7.4.7/Lightstreamer%20Software%20License%20Agreement.pdf).

## Open source and Rust candidates

| Candidate | Documented fit | Application work and selection |
| --- | --- | --- |
| Centrifugo OSS, Go | Channel delivery, stream history, recovery positions and SDK-driven state reload | First evaluation candidate; keep airline snapshots and commands in our service |
| Sockudo native V2, Rust | Stream IDs, serials, bounded replay and durable history fallback | Rust comparison candidate; configure durable storage and integrate scoped airline snapshots |
| Custom Axum and Tokio gateway, Rust | WebSocket primitives and control over the delivery API | Build if candidate conformance or measured workload shows a concrete gap; own recovery, backpressure, clustering and client behavior |

### Centrifugo

Centrifugo is Apache-2.0 licensed. The OSS edition includes stream subscriptions
with history and recovery. Its `getState` callback supports the user's pattern:
load application-owned state, return a stream position, replay on reconnect, and
reload state when recovery fails. Its documented minimum for this callback is
v6.8.0. The client still applies domain updates and keeps its state coherent.
[Centrifugo repository](https://github.com/centrifugal/centrifugo),
[OSS and PRO comparison](https://centrifugal.dev/pro),
[Application-owned state integration](https://centrifugal.dev/blog/2026/07/27/app-owned-state-stream-subscriptions).

With a separate broker, capture its position before loading application state.
This gives a lower bound and can replay changes already included in the snapshot;
versioned idempotent updates are required. An exact shared watermark needs a
matching transaction boundary. Broker offsets and airline commit sequences must
not be treated as interchangeable identifiers.
[SDK getState contract](https://centrifugal.dev/docs/transports/client_api#subscription-getstate).

Memory history is lost on process restart. Redis stores shared history outside
gateway processes, subject to Redis persistence and retention settings. Recovery
uses epoch and offset and reports when retained history cannot fill the gap.
[History and recovery](https://centrifugal.dev/docs/server/history_and_recovery),
[Engine and persistence options](https://centrifugal.dev/docs/server/engines).

The PostgreSQL stream broker can commit publication with business writes through
`cf_stream_publish`, but is explicitly experimental and requires PostgreSQL 16+.
It does not require migrating this lab for an initial gateway evaluation. The
Centrifugo NATS broker uses Core NATS and lacks history/recovery; it does not
integrate JetStream. Do not select that broker expecting persistent replay.
[Engine boundaries](https://centrifugal.dev/docs/server/engines).

### Sockudo

Sockudo v5.1.0 was released on 2026-10-01. It is MIT licensed. Its native V2
protocol supports serials, stream IDs, recovery and history. The Pusher-compatible
V1 protocol does not supply those V2 features, and neither protocol implements
Lightstreamer TLCP.
[Pinned release](https://github.com/sockudo/sockudo/releases/tag/v5.1.0),
[MIT license](https://github.com/sockudo/sockudo/blob/v5.1.0/LICENSE),
[Protocol reference](https://sockudo.io/docs/reference/protocol).

V2 recovery first uses a hot buffer, then durable history when stream identity,
serial coverage and retention prove continuity. Both tiers have a configured
replay bound. Unprovable continuity fails explicitly. Attach-bounded backfill can
join retained history to live delivery; clustered backfill must reach the node
owning that live attachment. Presence snapshots are documented. Our application
still supplies its general airline projection snapshot.
[History and recovery contract](https://sockudo.io/docs/server/history-recovery),
[Endpoint capabilities](https://sockudo.io/docs/reference/http-endpoints).

Sockudo's mutable-message history returns the latest visible message projection.
Keep airline transaction publications immutable and retain our original command
journal; that history feature must not substitute for operational audit records.
[Mutable history semantics](https://sockudo.io/docs/server/history-recovery).

The pinned Rust defaults disable history and recovery; the selected history
backend defaults to Postgres. The shipped example instead enables both with
memory history. Durable replay therefore requires explicit configuration and
failure testing. History and recovery are present in the open-source backend
implementations; backend build features and runtime settings remain relevant.
[Runtime defaults](https://github.com/sockudo/sockudo/blob/v5.1.0/crates/sockudo-core/src/options/v2_features.rs),
[Example configuration](https://github.com/sockudo/sockudo/blob/v5.1.0/config/config.toml),
[Backend implementations](https://github.com/sockudo/sockudo/blob/v5.1.0/crates/sockudo-server/src/history/mod.rs).

### Custom Rust gateway

Axum provides WebSocket handling. Tokio Tungstenite implements asynchronous
WebSocket handshakes and message streams. They are building blocks, not a
snapshot and replay service. A thin gateway can tail our durable journal and
serve our own protocol, while our service continues to own snapshots and commands.
[Axum WebSockets](https://docs.rs/axum/latest/axum/extract/ws/index.html),
[Tokio Tungstenite](https://docs.rs/tokio-tungstenite/latest/tokio_tungstenite/index.html).

NATS JetStream is another optional internal persistence and replay building
block. File-backed, appropriately retained streams and consumer acknowledgements
support restart and redelivery; the application still supplies airline snapshots
and command semantics. It is separate from Centrifugo's Core NATS broker. A
custom gateway need not add it when the existing journal meets the workload.
[JetStream persistence and replay](https://docs.nats.io/concepts/jetstream).

## Deployment under our control with no licensing fees

**Confirmed requirements.** We control deployment and use our own client API.
The user requires no licensing fees. This comparison concerns self-hosted
software; it does not assume free infrastructure or commercial support.

**First-party facts.** The relevant differences are:

| Concern | Centrifugo OSS | Sockudo native V2 | Lightstreamer |
| --- | --- | --- | --- |
| Server license | Apache-2.0; no license fee for the OSS server | MIT; no license fee for the reviewed server | Proprietary; restricted free Community edition and commercial Enterprise |
| Source control | Build, modify and fork the OSS implementation | Build, modify and fork the reviewed implementation | Control deployment and adapters; the broker implementation remains vendor-controlled |
| Deployment | Go executable, Docker, Compose or official Helm chart | Rust executable, containers or Helm; shared services for multiple nodes | JVM broker and data/metadata adapters; Docker or Helm with stateful sessions |
| Multiple nodes without a commercial license | Supported through the Redis engine and shared compatible storage | Supported with shared fanout, app configuration and persistent history | Community license explicitly prohibits clustering and failover |
| Snapshot and replay | Application snapshot; SDK state loading and bounded stream recovery | Application snapshot; native V2 serials and configured persistent history | Adapter item snapshots and bounded session recovery; application journal still required |

Licenses and deployment sources:
[Centrifugo Apache license](https://github.com/centrifugal/centrifugo/blob/master/LICENSE),
[Centrifugo installation options](https://centrifugal.dev/docs/getting-started/installation),
[Sockudo MIT license](https://github.com/sockudo/sockudo/blob/v5.1.0/LICENSE),
[Sockudo deployment guidance](https://sockudo.io/docs/deployment/linux),
[Lightstreamer published agreement](https://lightstreamer.com/distros/ls-server/7.4.7/Lightstreamer%20Software%20License%20Agreement.pdf).
Recovery sources appear in the candidate sections above.

Centrifugo OSS includes core clustering, stream history/recovery, JWT/proxy
authentication and Prometheus metrics. PRO adds features such as server-controlled
per-subscriber tag filtering, Redis Cluster sharded PUB/SUB and advanced tracing.
Those additions require a commercial license. The PRO sandbox's 20-connection
limit is not an OSS limit. Ordinary authorized scoped channels can support our
proposed delivery contract in OSS. Client-controlled filtering cannot enforce
authorization; every channel must contain only data its subscribers may receive.
[Current OSS and PRO feature comparison](https://centrifugal.dev/pro).

Valkey is BSD-3-Clause licensed. Centrifugo explicitly lists it as a compatible
Redis engine candidate, while stating that Centrifugal Labs has not tested it.
Compatibility, persistence and failover checks therefore remain part of our
evaluation. Shared channel history can survive a gateway restart. It must not be
the only record of an accepted airline command.
[Valkey project and license](https://github.com/valkey-io),
[Centrifugo compatible storage guidance](https://centrifugal.dev/docs/server/engines#redis-compatible-storages).

Sockudo's reviewed source includes history/recovery and distributed adapters
without a paid feature gate. Persistent PostgreSQL history can avoid any
commercial database service; PostgreSQL permits use without a fee. Sockudo
documentation names Redis adapters, but the reviewed sources do not establish a
Sockudo/Valkey support matrix. Using Valkey with those drivers remains an
integration assumption. Shared app definitions and durable history must agree
across gateway nodes; fallback to isolated local adapters can break that agreement.
[Sockudo deployment boundaries](https://sockudo.io/docs/deployment/linux),
[History implementations](https://github.com/sockudo/sockudo/blob/v5.1.0/crates/sockudo-server/src/history/mod.rs),
[PostgreSQL license](https://www.postgresql.org/about/licence/).

**Engineering recommendation.** Start the evaluation with Centrifugo OSS and
self-hosted Valkey. Keep our existing Node snapshot/command API and authoritative
journal. Commit publication intent with business state, then publish ordered
transaction envelopes to server-authorized channels. Use gateway recovery for
retained live changes and our journal or a replacement snapshot when recovery
cannot prove continuity. Keep the application sequence distinct from broker
epoch/offset positions.

One gateway and one Valkey service can start the isolated evaluation. A production
design can add gateway replicas behind a load balancer and make the storage tier
highly available. Pin versions and test that exact configuration. Sockudo remains
the Rust comparator if it brings a concrete operational advantage. Neither
license establishes capacity for 100,000 simultaneous desks. That capacity remains
a measured workload claim, including hot channels and mass reconnect.

## Why a Lightstreamer protocol clone adds work

TLCP is publicly specified. Beyond WebSocket framing, it describes session
creation, control acknowledgements, rebind, recovery counters, subscription
modes, snapshot boundaries, overflow signals and compact field updates. A tested
subset for pinned SDK versions is feasible. General compatibility creates an
ongoing protocol and client conformance obligation. That is an engineering
inference from the specification.
[TLCP specification](https://www.lightstreamer.com/sdks/ls-generic-client/2.5.0/TLCP%20Specifications.pdf).

The user confirmed our own client API. The smaller design is an application
delivery interface implemented by a selected gateway adapter. It preserves
equivalent behavior without reproducing vendor SDK expectations. Rust remains
a valid implementation choice; language alone does not demonstrate correct
replay or capacity for the proposed airline workload.

## Recommended production evaluation

These are engineering recommendations pending explicit production requirements.

1. Define concurrent clients and tabs, subscriptions per desk, peak event rates,
   payloads, hot flights, reconnect bursts and data retention. Set commit-to-visible
   p95/p99 and catch-up targets separately from local UI response time.
2. Keep commands and committed observations separate. Use idempotent requests
   and original receipts. Local pending intent must not appear as confirmed
   boarding, a seat assignment or closeout.
3. Specify consistent snapshot/live handoff, applied checkpoints, duplicate
   handling, deletions, atomic updates, bounded replay and replacement snapshots.
   Represent provider freshness independently of stream connection health.
4. Adopt Centrifugo OSS through the audited architecture, preserving the airline
   scopes and recovery semantics. Exclude Lightstreamer's commercial deployment
   while no licensing fees remains a requirement. Test TLS, authorization and provider
   costs, slow clients, node loss, access revocation and mass reconnect.
5. Decide durable local replication by module. Fast local navigation, large
   working sets or approved disconnected work can justify it. Read-only station
   views and connected transactional desks can use bounded cache plus streaming.

Production distribution and command/storage capacity require separate designs.
A synchronization engine can reduce repeated reads and reconnect downloads. It
also creates replication work. It does not remove fanout, contention, source
limits or the need to verify the authoritative outcome.

For the first evaluation, retain the synthetic command authority and expose one
shared run through Centrifugo OSS. Prove a commit during snapshot/subscribe,
a two-desk seat collision, a disconnect during updates, a gateway restart, an
expired replay window and access revocation. Compare each recovered view with
the authoritative snapshot and original command receipts. Then measure the
100,000-client workload with representative hot scopes and reconnect bursts.
Build a custom gateway only after the evaluation identifies a concrete gap worth
owning. These are proposed checks, not completed acceptance evidence.
