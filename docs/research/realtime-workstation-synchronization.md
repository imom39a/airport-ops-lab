# Realtime workstation synchronization

Date: 2026-10-07. Status: research and engineering recommendation. This note
does not approve a transport replacement or change the lab's deployment scope.

## Finding

SSE fits server-to-workstation updates when employee commands use HTTP. Several
desks viewing one flight do not, by themselves, require WebSockets. At airline
scale, the choice concerns the complete distribution service: subscriptions,
fanout, recovery, slow clients, authorization and availability. Lightstreamer
supplies much of that layer. The current single-process lab has not demonstrated
airline-scale capacity.

Keep SSE for the lab. Evaluate Lightstreamer or an equivalent distributor against
explicit production workloads and recovery targets before adopting it. Preserve
the authoritative command path in either design.

## Current project evidence

The approved [baseline specification](../specifications/airline-operations-baseline.md)
requires a snapshot with a consistent cursor, one ordered stream per run,
durable replay, gap detection and a replacement snapshot when retention expires.
The client must apply all entities in a transaction together and advance its
applied cursor afterward. A received event ID alone is insufficient.

[Authority.save](../../apps/service/src/authority.ts) commits operational state,
sequence, command receipt and journal in a SQLite transaction.
[SSE delivery](../../apps/service/src/service.ts) rechecks access and reads the
journal. The service also polls each subscriber every 250 ms, performs database
reads and journal cleanup in that path, and ignores the return value of
`response.write()`. There is no explicit slow-client backpressure policy in that
loop. Node documents that `false` means data were queued in user memory; the
`drain` event signals when writing can resume.
[Node HTTP response.write](https://nodejs.org/docs/latest-v24.x/api/http.html#responsewritechunk-encoding-callback).

The [verification ledger](../development/verification-ledger.md) records a
historical local test with 22 SSE readers and two browser desks on the shared
staff run. Visible cross-desk updates measured 182.06 ms at p95. It explicitly
excludes carrier throughput, long-term soak behavior and a cloud SLA. This note
does not rerun that benchmark. The [README](../../README.md) confirms one Node
process and SQLite volume; there is no cross-node fanout layer.

## Captured reference architecture

The source names Light Streamer in KT page 14 and Light streamer WebSocket UI
events in page 29. Pages 30–31 describe initialization and live updates from
FPES/PIDS through EMS, processing, data grids and AMS.
[KT text](../../context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt).
Local screenshot `055.jpg` was inspected. It shows that observation pipeline.
The screenshot remains unchanged and local. These are reference-system claims;
they establish neither our production SLOs nor a requirement to buy that stack.

## Verified transport and product capabilities

SSE defines UTF-8 events over HTTP, automatic reconnect and `Last-Event-ID`.
The server must implement journal retention, replay, subscription scope and
application recovery. The standard also discusses heartbeat comments and
sharing connections across pages.
[WHATWG EventSource](https://html.spec.whatwg.org/dev/server-sent-events.html).
HTTP/1 browser connection limits affect several tabs on one client. HTTP/2
negotiates concurrent streams; neither is a global six-workstation limit.
[Mozilla SSE implementation guidance](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events).

Lightstreamer provides item/field subscriptions, multiplexed delivery, fanout,
bandwidth and frequency control, congestion handling, and Metadata Adapter
authentication and subscription authorization. It runs a JVM server plus custom
adapters. These are documented vendor capabilities, not measured results for
this application.
[General Concepts, sections 1–4](https://lightstreamer.com/ls-server/latest/docs/General%20Concepts.pdf).

| Mode | Documented behavior | Proposed airline use |
| --- | --- | --- |
| MERGE | Maintains latest field state and can conflate updates. | Current gate, counts and complete versioned passenger projections. |
| DISTINCT | Represents separate events; filtering can discard events. | Live activity list with durable history elsewhere. |
| COMMAND | Adds, updates or deletes keyed table rows. | Passenger-list membership and row state. |
| RAW | Sends unchanged events without conflation. | Transaction envelopes needing every event, with application recovery. |

Mode behavior comes from [General Concepts, section 3.2](https://lightstreamer.com/ls-server/latest/docs/General%20Concepts.pdf).
The proposed mappings are design assumptions. COMMAND here means table updates;
it does not execute airline transactions. Snapshots are supported for MERGE,
DISTINCT and COMMAND, while RAW has none. DISTINCT snapshots can provide a
bounded recent history. Buffer and frequency settings also depend on server
limits and licensing.
[Subscription API](https://lightstreamer.com/sdks/ls-web-client/9.2.3/api/Subscription.html).

Lightstreamer attempts session recovery within configured client and server
retention limits. After timeout or failed recovery, it creates a new session.
Its optional slowing heuristic can switch slow clients to polling.
[ConnectionOptions](https://lightstreamer.com/sdks/ls-web-client/9.2.3/api/ConnectionOptions.html).
Unfiltered subscriptions can still lose updates under resource protection;
`onItemLostUpdates` enables application recovery. Filtered delivery intentionally
allows suppression, so DISTINCT alone is insufficient for a durable audit log.
[SubscriptionListener](https://lightstreamer.com/sdks/ls-web-client/9.2.3/api/SubscriptionListener.html).

Clustering uses a load balancer. Control/rebind requests must reach the session's
server. Clients can fall back from WebSockets to HTTP streaming or polling.
This requires routing, proxy and failover configuration.
[Clustering guide](https://lightstreamer.com/ls-server/latest/docs/Clustering.pdf).
Backend data availability and consistent projections remain application design
work; adding distributor replicas does not replicate our SQLite authority.

## Production design questions

Two desks selecting the same seat must submit commands to an authority that
validates current state and commits one valid result. Streaming then distributes
that committed fact. This is our architectural conclusion from the repository's
command authority and the documented adapter boundary. Neither transport nor
field conflation supplies that transaction rule.

Before selecting a distributor, establish:

- Concurrent desks, tabs, flights and subscribers per flight; ordinary and peak
  update rates; payload sizes and reconnect bursts.
- Commit-to-visible p95/p99 targets, stale-screen behavior, replay duration,
  recovery time and availability targets on actual station networks.
- Atomic projection and sequence boundaries. Keep the lab's run-wide ordering;
  flight-scoped production subscriptions need their own valid cursor contract.
- Durable receipts and audit history, snapshot/live handoff, bounded slow-client
  buffers, authorization revocation and cross-node publication after commit.

A comparative proof should exercise concurrent seat/boarding commands, slow
desks, dropped replies, expired replay, mass reconnect and service-node failure.
Lightstreamer becomes attractive when its ready-made distribution features
reduce that operational work enough to justify adapters, JVM services, licensing
and ownership. SSE remains a viable browser-facing transport behind a properly
engineered distribution layer.

## UI platform and a Linear-style sync engine

Linear maintains a local database and replays immutable, ordered application
sync actions. Catch-up starts after the last applied checkpoint and filters by
permissions and subscriptions.
[Linear delta sync](https://linear.app/now/rebuilding-delta-sync-read-path).
Linear also queues offline writes. Its documentation warns that those edits can
overwrite another person's changes.
[Linear offline behavior](https://linear.app/docs/get-the-app).
These are Linear's design and product claims; they do not select an airline stack.

Shared current state and local replication are compatible. Transport carries
updates. A sync engine maintains local read models. Command authority decides
accepted operations. Lightstreamer additionally defines state-delivery semantics,
so it spans more than the transport concern.

Currently, [OperationalTransport](../../packages/operational-client/src/transport.ts)
covers HTTP requests and context lifetimes. Modules
[own domain state](../../apps/platform-ui/src/platform/module-context.ts).
[Station Board](../../apps/platform-ui/src/modules/station-board/use-station-board.ts)
polls every 30 seconds. Legacy
[useDesk](../../legacy/workstation/src/api.ts) owns EventSource recovery.

The proposed next action is to specify a scoped read/view runtime. Expose the
current projection, readiness and freshness, with explicit adapter capabilities:
ordered transactions versus state replacement/invalidation; resume/replay versus
resnapshot. Source freshness must remain independent of connection status.
Preserve module ownership of domain rules and dispose subscriptions when their
authorized context changes. Prove that contract first with the existing SSE and
snapshot providers; add Lightstreamer when a target integration justifies it.

Seat, boarding and closeout completion must remain confirmed by the authority.
Optimistic drafts or notes need deliberately specified semantics. An offline
queued intention must never appear as completed boarding.
