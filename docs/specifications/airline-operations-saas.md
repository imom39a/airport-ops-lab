# Airline operations SaaS tenants and data adapters

Status: ready-for-agent. Date: 2026-10-04.

This specification synthesizes the SaaS and source-adapter discussion under the
user's delegated authority for routine design and to-spec decisions. It defines
future behavior. Publication does not mean that this behavior is implemented.
The verified airline operations baseline remains the working application.

## Problem Statement

The company has a credible airline operations simulator for demonstrations and
AI agent experiments. Its service generates coherent synthetic operations and
delivers committed changes to workstations. It does not have customer tenants,
configurable airline connections, or an external transaction execution contract.

The company wants to offer this application as a SaaS. A demo tenant must retain
complete, repeatable synthetic operations. Customer tenants must be able to use
approved sources for flight information and, eventually, passenger operations.
The same workstation should explain what it knows, where it came from, which
actions are supported, and whether an external action actually completed.

A flight-status connection alone cannot provide reservations, passenger
acceptance, or boarding authority. Switching a source during ongoing work can
also lose requests, mix customer records, or let late observations overwrite the
new view. These risks need explicit product behavior and recoverable contracts.

## Solution

Evolve the existing portable monorepo into a tenant-aware airline operations
product. Add operational workspaces with versioned source connections and
declared capabilities. Make the existing simulator the first operational
provider. Preserve isolated visitor demo runs and shared staff runs within the
demo tenant.

Provide separate interfaces for observations and actions. Observation adapters
normalize snapshots and changes into attributed current views. Command adapters
submit authorized requests to the system that owns the affected operation and
track confirmation, rejection, or uncertainty. The employee workstation and
future AI agents use the same authorized product API.

Support demo, training, and connected workspaces. Training can use imported
flight facts with an isolated synthetic passenger operation. Connected
workspaces expose only supported and authorized capabilities. Customer
administrators manage source connections, synchronization, health, and controlled
cutovers. No outage silently substitutes synthetic operational authority.

Deliver the platform foundation without waiting for private airline access.
Prove external behavior with an independently controlled provider. Add a real
read-only flight connection when its contract and access are available. Add
customer reservation and departure-control integration through separately gated
observation and transaction stages.

## User Stories

1. As a tenant administrator, I want my organization to have a tenant identity, so that its users, records, and integrations have a clear customer scope.
2. As a ground-handler administrator, I want my tenant to serve several airlines with distinct permissions, so that customer identity does not restrict me to one carrier.
3. As a tenant administrator, I want operational workspaces for training and connected operations, so that each environment has explicit data sources and authority.
4. As a tenant administrator, I want users assigned roles and workspace grants, so that access reflects their responsibilities.
5. As an airport agent, I want my tenant, workspace, station, and operating mode visible, so that I know which operation I am servicing.
6. As a user belonging to several tenants, I want to select an authorized tenant explicitly, so that changing context cannot reuse another tenant's permissions or records.
7. As an observer, I want read-only access to an authorized workspace, so that I can follow operations without performing transactions.
8. As a tenant administrator, I want role revocation applied to open streams and pending requests, so that an earlier session does not retain revoked authority.
9. As a tenant administrator, I want queries, streams, receipts, invitations, and exports isolated from other tenants, so that knowing an identifier cannot expose customer information.
10. As a tenant administrator, I want connector callbacks and background jobs bound to the authenticated connection's tenant, so that an incoming payload cannot choose its own customer destination.
11. As a tenant administrator, I want grants scoped to the required airlines and stations, so that a workspace cannot access every operation in the tenant by default.
12. As an airport agent, I want overlapping connected workspaces to show the same authoritative passenger leg, so that two desks do not operate on independent copies of a real departure.
13. As a platform operator, I want tenant administration separate from operational transaction permission, so that configuring a connection does not automatically grant boarding authority.
14. As a tenant administrator, I want invitations to retain tenant and workspace scope, so that collaboration cannot accidentally cross customer boundaries.
15. As a platform operator, I want an explicit migration for existing demo runs and grants, so that adding tenancy does not orphan established demonstrations.
16. As a customer administrator, I want a dedicated deployment option using the same product, so that stronger isolation does not require a customer-specific code fork.
17. As a public visitor, I want a private run inside the demo tenant, so that other visitors cannot change my seats, passengers, or progress.
18. As a facilitator, I want staff to share a synthetic run, so that lobby and gate can demonstrate coordinated work.
19. As a presenter, I want the current Normal, Core recovery, and Empty lab scenarios preserved, so that the established demonstrations remain repeatable.
20. As a presenter, I want coherent scheduled activity and simulation clock controls preserved, so that generated work respects employee actions and policy windows.
21. As a facilitator, I want reset to create a new synthetic run generation, so that earlier documents and clients cannot modify its replacement.
22. As an airport agent, I want Home, flight and PNR search, lobby servicing, boarding, and closeout to retain their verified demo behavior, so that the SaaS foundation does not reduce operational fidelity.
23. As a training facilitator, I want to seed a synthetic operation from an imported flight snapshot, so that training can refer to recognizable flight activity.
24. As a training participant, I want current imported flight facts distinguished from the synthetic operation, so that I can explain differences in times, aircraft, and counts.
25. As a training facilitator, I want later imported changes applied to the synthetic operation only through an explicit valid action, so that a live delay or aircraft change cannot silently corrupt a paused exercise.
26. As a training participant, I want all synthetic passenger actions routed to the simulator, so that matching a live flight never sends a synthetic passenger to an airline transaction interface.
27. As a tenant administrator, I want source connections selected by capability and operational scope, so that flight information, reservations, and boarding can use their appropriate systems.
28. As a tenant administrator, I want a connection to declare its supported reads, synchronization, actions, and result lookup, so that the product does not promise unavailable operations.
29. As a tenant administrator, I want to test authentication and connectivity without changing operational records, so that I can validate setup before activation.
30. As a tenant administrator, I want a sample synchronization preview with mapping and scope errors, so that I can review the data a connection would expose.
31. As a tenant administrator, I want observation and transaction permissions configured separately, so that a read-only connection cannot enable operational writes.
32. As a tenant administrator, I want credentials stored and used only by the server, so that workstations and exports do not expose integration secrets.
33. As a tenant administrator, I want to rotate credentials without changing source identity or losing synchronization progress, so that routine maintenance preserves continuity.
34. As a tenant administrator, I want a connection's configuration and mapping versions recorded, so that changes can be traced to the views and requests they affected.
35. As a tenant administrator, I want to pause or resume ingestion and dispatch independently, so that maintenance has a clear operational effect.
36. As a tenant administrator, I want source health, authentication failures, schema errors, and synchronization lag visible, so that I can diagnose an unhealthy connection.
37. As a platform operator, I want per-connection concurrency, retry, and usage bounds, so that a failing provider cannot exhaust the application.
38. As a tenant administrator, I want connections limited to their authorized airlines, stations, and capabilities, so that provider credentials do not expand product grants.
39. As an airport agent, I want unsupported actions explained in the workstation, so that a visible flight is not mistaken for permission to service passengers.
40. As an adapter maintainer, I want provider-specific protocol and mapping logic contained in an adapter module, so that changing a provider does not require rewriting workstation workflows.
41. As an airport agent, I want an initial connected snapshot followed by continuous changes without a registration gap, so that my departure view does not miss an update during startup.
42. As an airport agent, I want incomplete or failed snapshots marked unready, so that a partial passenger list cannot appear complete.
43. As an airport agent, I want duplicate source messages to preserve one operational fact, so that counts do not increase because of transport retries.
44. As an airport agent, I want out-of-order observations handled according to the source contract, so that an older message does not silently replace a newer confirmed state.
45. As an airport agent, I want deleted or withdrawn source records reflected explicitly, so that obsolete records do not remain actionable.
46. As an airport agent, I want detectable gaps and source resets to trigger a clear resynchronization state, so that delivery problems cannot imply a complete view.
47. As an airport agent, I want fact provenance and available source timestamps visible, so that I can judge which information supports an action.
48. As an airport agent, I want upstream freshness distinguished from my workstation's connection health, so that an open stream does not imply that the airline feed is current.
49. As a tenant administrator, I want external identifiers mapped to stable tenant-scoped identities, so that flight numbers and PNR locators cannot collide across systems or dates.
50. As an airport agent, I want operating legs distinguished from marketed flights and itinerary segments, so that a codeshare or booking segment does not select the wrong departure.
51. As an airport agent, I want reservation, entitlement, acceptance, boarding, document, and bag states kept distinct, so that one observation cannot imply unrelated completion.
52. As an airport agent, I want conflicting facts attributed and resolved by declared ownership rules, so that competing sources do not produce arbitrary last-message-wins behavior.
53. As a platform operator, I want invalid or unsupported observations quarantined with scoped diagnostics, so that one bad payload does not stop unrelated tenants.
54. As an airport agent, I want reconnect recovery to rebuild an authorized current view, so that an expired local journal does not leave my workstation permanently stale.
55. As an airport agent, I want each operational action checked against my current grants and the active capability owner, so that stale UI state cannot authorize a different destination.
56. As an airport agent, I want an operation identity that survives retries and restarts, so that I can recover the original request instead of issuing a replacement.
57. As an airport agent, I want locally accepted, dispatched, confirmed, rejected, and unknown outcomes distinguished, so that submitting a request never appears as completed boarding.
58. As an airport agent, I want a lost external reply reconciled through the original provider, so that a successful airline transaction is not blindly repeated.
59. As an airport agent, I want authoritative rejection reasons and partial party outcomes preserved, so that I can recover the exact passenger operation that failed.
60. As an airport agent, I want conflicting changes by another airline client handled under the external system's rules, so that a local revision cannot pretend to lock the airline record.
61. As a tenant administrator, I want pending operations pinned to their original connection and configuration version, so that a source change cannot reroute already accepted work.
62. As an airport agent, I want confirmation correlated using the provider's actual evidence, so that a similar state change by another desk is not attributed to my request.
63. As an airport agent, I want an unresolved request to remain visible and recoverable, so that a timeout or ambiguous lookup does not erase operational uncertainty.
64. As a platform operator, I want restart to recover accepted requests and provider synchronization progress, so that a process failure does not lose work or duplicate known effects.
65. As a tenant administrator, I want transaction capabilities disabled until their authorization and recovery contracts are validated, so that observation access cannot accidentally become production write access.
66. As an AI agent integrator, I want the same authorized query, command, and receipt API used by the workstation, so that automation cannot bypass operational controls.
67. As an airport agent, I want document issuance and physical output acknowledged separately, so that a virtual job or network submission cannot claim that paper was printed.
68. As an airport agent, I want bag acceptance, loading observations, boarding, and closeout to retain separate authority, so that an aircraft movement or passenger scan cannot invent baggage completion.
69. As a tenant administrator, I want source changes to create a new configuration generation, so that old and new observations have an explicit cutover context.
70. As a tenant administrator, I want a replacement connection synchronized and compared before activation, so that mapping or coverage gaps are visible before users depend on it.
71. As a tenant administrator, I want new dispatch through the old owner fenced during cutover, so that ownership cannot change while fresh requests continue to enter the old route.
72. As a tenant administrator, I want unresolved old requests reconciled through their original destinations, so that changing a setting cannot hide an already-dispatched remote effect.
73. As an airport agent, I want late old-source observations prevented from overwriting the new active view, so that the cutover remains stable.
74. As an operator, I want late old-source evidence retained for original-request reconciliation, so that fencing current views does not discard useful confirmation.
75. As an airport agent, I want activation to refresh my snapshot and source context, so that a workstation cannot mix records from two configuration generations.
76. As a tenant administrator, I want an unhealthy replacement to leave the existing source active or visibly unavailable, so that failed preparation cannot silently select mock authority.
77. As a tenant administrator, I want a rollback to be a controlled new cutover, so that it cannot revive old dispatch or stale permissions.
78. As a tenant administrator, I want audit records for membership, source configuration, synchronization, and requests, so that operational changes are attributable.
79. As a tenant administrator, I want retention configured by record class, so that disposable delivery history and unresolved operational requests do not share an unsafe expiry rule.
80. As a platform operator, I want bounded durable checkpoints, duplicate detection, and request recovery state, so that reliability does not require an indefinite archive of every heartbeat.
81. As a tenant administrator, I want exports and diagnostics scoped and redacted, so that investigation does not expose credentials or another customer's data.
82. As a platform operator, I want provider usage and queued work attributable to each tenant, so that I can manage capacity and commercial data costs.
83. As a platform operator, I want provider timeouts and retry backoff isolated by connection, so that a slow source does not stall unrelated operational work.
84. As a platform operator, I want backup and restore to preserve configuration generations, cursors, and unresolved requests, so that recovery does not silently resume unsafe dispatch.
85. As a developer, I want the complete demo to run locally without airline credentials, so that development and demonstrations remain self-contained.
86. As an operator, I want one portable application build and a documented persistent-store profile, so that local and server behavior use the same monorepo.
87. As a platform operator, I want storage and work ownership to support a later multi-instance deployment, so that shared SaaS growth does not depend on a shared SQLite file.
88. As an adapter maintainer, I want conformance cases exercised against an independent provider, so that normal paths and failure recovery are proven through the actual integration interface.
89. As a customer administrator, I want actual provider compatibility distinguished from controlled-provider verification, so that laboratory success is not presented as airline certification.
90. As a product owner, I want delivery stages with explicit external prerequisites, so that the platform foundation can progress while live integrations wait for customer access.

## Implementation Decisions

- **Existing commitments.** Preserve the neutral workstation, complete domestic demo journey, isolated visitor runs, shared staff runs, and the single executable monorepo. The accepted baseline ADRs continue to govern the existing demo. This specification extends their scope for connected operations; it does not retroactively describe the baseline as SaaS-ready.
- **Tenant model.** A tenant represents a customer organization. An airline is a business party and may be one of several served by a tenant. Server-held memberships authorize tenant, workspace, airline, station, role, and capability scope. Tenant selection is resolved from authenticated grants. Identifiers supplied by a client or callback do not confer authority.
- **Workspace and run model.** A workspace is a durable environment with operational scope and versioned source bindings. Demo runs are resettable synthetic children of a demo or training workspace. Connected operations have no demo reset, accelerated clock, visitor lifetime, or scenario expiry. Existing synthetic records migrate into an explicit demo tenant and workspace with their identities and authorized access preserved.
- **Mode-specific contracts.** Shared contracts distinguish demo, training, and connected context. Simulation clocks, fixture seeds, synthetic document identifiers, and scenario metadata apply only to synthetic operation. Connected context carries actual source and synchronization metadata. Do not invent simulation time or seed values to satisfy a live contract. Expand the current synthetic-only passenger contracts deliberately; do not treat removal of a synthetic flag as a complete live-data model.
- **Source bindings.** Store a connection identity separately from its versioned configuration. Bind capability ownership to explicit tenant and operational scope, including airline and station where needed. A credential rotation can create a credential version without changing source identity. Changes to endpoint, authority, mapping, or scope require a reviewed configuration generation. Prevent conflicting active owners for the same operational capability and subject.
- **Capabilities and policy.** A provider declares supported observations, snapshot/change delivery, actions, preconditions, and operation lookup or reconciliation. Grants and workspace policy further restrict those capabilities. Unsupported actions have an explanatory unavailable state. Customer policies remain versioned and distinct from the demo's fixed cutoffs, seating assumptions, and synthetic holds. A public flight feed enables only its established observation capabilities.
- **Adapter modules.** Use separate observation and command interfaces behind the existing service API. A provider may implement one or both. Observation responsibilities include bootstrap, changes, checkpointing, identifier mapping, deletions, freshness, and error recovery. Command responsibilities include supported schemas, preconditions, dispatch, correlation, and reconciliation. Authentication, polling, streams, webhooks, rate limits, and provider-specific payloads remain inside the adapter module. Avoid a universal airline SDK or a provider-dependent workstation.
- **Record identity and operational views.** External records use stable tenant, source-system, and source-entity identity, plus explicit mappings to internal operational subjects. Source-system identity names the provider's authoritative instance or account namespace under its actual contract; vendor name or connection configuration alone is insufficient. Separate connections to the same established namespace share record identity. Distinct namespaces remain distinct when entity identifiers collide. Credential rotation does not change that identity. Operating carrier, dated leg, origin station, provider identity, and codeshare relationships require contract-specific mapping. PNR locators are scoped to their reservation system. Overlapping connected workspaces reference the same tenant/source records through authorized views. Demo runs intentionally retain independent synthetic identities.
- **Separate business facts.** Preserve passenger, PNR, itinerary segment, ticket coupon where applicable, passenger leg, acceptance, seat, document, output, bag acceptance, loading observation, boarding, and closeout. Ticketless providers require explicit entitlement mapping rather than fabricated ticket coupons. Counters derive from attributed records. Physical aircraft movement does not complete passenger closeout. Do not make a provider's feed event synonymous with an employee command.
- **Authority and local transactions.** Preserve the single validating authority and atomic state/receipt/journal commit for simulator and locally owned work. Connected airline records remain owned by their designated upstream systems. Authorized ingestion updates local observations without running an external fact through synthetic employee eligibility rules. For external writes, commit the local request, immutable route, audit, and pending dispatch together. External completion is recorded later from provider evidence. A network request never runs inside the local database transaction.
- **Observation envelopes.** Preserve tenant, connection, configuration generation, mapping version, source entity and event identity when provided, available source revision, occurrence time, and receipt time. Missing provider metadata remains explicitly unavailable. Local commit sequence orders product delivery; it does not establish upstream chronology or cross-source business order. Staff reports and AI assessments remain separately attributed local contributions.
- **Snapshot and changes.** Each observation adapter documents how it establishes a complete initial view and an ongoing synchronization position. Apply a source-supported snapshot/change handoff; use bounded buffering or reconciliation when the provider requires it. Partial snapshots remain unready. Do not infer deletion from an incomplete snapshot. Duplicate, stale, reordered, withdrawn, reset, and gap observations follow provider-specific rules. Providers without replay or ordering guarantees require authoritative reconciliation and cannot advertise stronger guarantees.
- **Freshness and failure.** Track upstream synchronization separately from local workstation delivery. Display last successful synchronization, available source age, backlog, and degraded/unready state. Quarantine malformed payloads with bounded, tenant-scoped diagnostics. A provider failure never silently activates mock authority. Required freshness and authoritative preconditions for a write are capability-specific; local freshness does not remove an upstream read-to-write race.
- **External request lifecycle.** Preserve locally accepted, dispatched, externally accepted when the provider exposes it, confirmed, rejected, and unknown states. Transport acknowledgement is not confirmed completion. Record attempts and the evidence supporting every transition. Preserve per-passenger outcomes for party operations. Unknown results remain visible and require contract-based reconciliation. A conflicting reply or observation must not erase a newer authoritative fact.
- **Request identity and retry.** An operation ID is unique within the authenticated tenant. Retain its original actor, workspace, and exact canonical request immutably. An identical retry by that actor in that workspace recovers the original operation; reuse by another actor or workspace, or with altered input, rejects. Receipt lookup still requires current visibility rights. Pin provider connection, configuration generation, mapping, policy, and target identity before dispatch. Use the provider's documented idempotency and concurrency mechanisms. If the provider cannot establish safe retry or lookup behavior, keep the affected write capability unavailable or unresolved rather than issue a blind replacement. A state readback alone does not prove which request caused the state.
- **Public API and delivery.** Evolve authenticated HTTP queries, commands, operation lookup, and SSE to carry tenant, workspace, operating mode, capabilities, source context, and configuration generation. Preserve the existing demo behavior through explicit compatibility or versioned migration. Snapshot cursors and delivery sequences belong to the same authorized view generation, defined by tenant, workspace, active source configuration, and data-visibility scope. Shared-record changes produce complete atomic frames for affected authorized views. Filtering a broader journal afterward must not create apparent sequence gaps or expose unauthorized records or activity. Source checkpoints remain separate from these local delivery cursors. A change to visibility grants invalidates the previous cursor and requires a newly authorized snapshot. On context or source-generation change, fence stale writes and require the same replacement. The workstation and future AI clients use this API.
- **Cutover protocol.** Prepare and compare a replacement connection without making it the active owner. Validate snapshot completeness, identifiers, policy compatibility, scope, and recovery behavior. Fence new dispatch through the previous owner, retain original-request lookup, and reconcile unresolved writes before activating replacement writes. If an old effect remains unknown, block ownership transfer for affected subjects/capabilities until reconciled or the provider supplies a documented resolution. Activate a durable new generation and refresh client context. Late old-generation events cannot modify the current projection but remain available as evidence for old requests. Rollback follows the same protocol with a new generation.
- **Training behavior.** Import an authorized flight snapshot as the starting input to a separate synthetic operation. Current external flight facts remain a read-only overlay with their own timestamps. The default does not automatically change synthetic aircraft, gates, cutoffs, or simulation time when a live observation changes. A facilitator can explicitly apply a supported imported change at the current simulation time after capacity, identity, and policy validation. Unsupported aircraft or seat-map changes require a new coherent scenario; they do not silently regenerate occupied seats. All training passenger actions and documents remain bound to the simulator.
- **Devices and baggage.** Keep virtual devices and ramp observations as simulator capabilities. Live document output, scan credentials, bag acceptance, and bag loading need their actual device or service contracts. Do not route synthetic documents into real device or passenger adapters. Disable these connected capabilities until their identity, permission, acknowledgement, and recovery behavior are known.
- **Persistence and work ownership.** Persist memberships, workspaces, connection generations, mappings, current views, source checkpoints, bounded ingestion/deduplication state, outbound intents, attempts, confirmations, and audit. Commit a locally applied source change with its checkpoint/deduplication evidence so restart cannot skip an unapplied fact. Use durable leases or equivalent ownership for connector and dispatch work, scoped to the same authoritative connection/operational subject rather than an arbitrary workspace copy. No external broker is required for the first delivery.
- **Connection administration.** Provide create, read, update, test, preview, activate, pause, resume, rotate credential, and inspect operations under tenant administration grants. Connection testing is read-only unless a separately authorized sandbox action is explicit. Use server-held secret references with protected storage; redact secrets from UI, URLs, logs, exports, and audits. Authenticate webhook callbacks under the provider's contract and bind them to registered connections. Allow only approved provider endpoint profiles; reject arbitrary destinations and unsafe network redirects.
- **Limits and retention.** Bound source calls, callback admission, buffering, retries, and diagnostics per connection and tenant. Backoff and failure isolation prevent one source from monopolizing the service. Delivery history, raw diagnostics, current records, receipts, unresolved requests, and audit have distinct retention classes. Demo expiry cannot erase connected requests. Finite cleanup of unresolved work requires an explicit documented resolution/archive procedure. Record provider usage without adding billing automation.
- **Restore behavior.** Backups include connection generations, mappings, checkpoints, deduplication evidence, unresolved requests, and compatible schema metadata; secret recovery is a separate protected procedure. A restored connected environment starts with dispatch fenced until reconciliation establishes its current upstream state and connector ownership. Restoring a stale backup is not permission to resubmit previously completed external actions. The existing simulator restart semantics remain intact.
- **Portable deployment and storage growth.** Retain one monorepo and one application image serving workstation, API, scheduler, connectors, and SSE. Keep the default local demo fully offline-capable with a persistent SQLite volume and one writable service instance. Tenant foundation and bounded training can use that topology. PostgreSQL is the growth choice before multiple writable application instances or stronger availability requirements. Its migration and locking rollout are a separate deployment stage; never share a SQLite file between servers. Shared and dedicated tenant deployments use the same product and explicit routing configuration.
- **Proof and external prerequisites.** Build a controlled external provider for conformance testing with its own independently inspectable records and effect history. It establishes behavior of our interfaces, not compatibility with FPES, PIDS, a TPF application, or a commercial DCS. Select a named real connection only when authorization, data-use rights, endpoint access, sanitized schemas, identity/time mappings, synchronization, and capability-specific retry/confirmation contracts are available. Record those inputs before enabling the corresponding integration.

## Testing Decisions

- The principal acceptance seam is the existing authenticated public HTTP query/command/operation-lookup API plus SSE over a real temporary durable store. Preserve this seam across tenant and source implementations. Use browser tests for user-visible context, capabilities, freshness, and outcomes. The user's standing delegation covers this routine seam selection; no separate confirmation is pending.
- Test observable behavior and independent effects. Do not assert private method calls, reproduce mapping implementation as expected output, or treat injected application outcomes as external-provider proof. Narrow parser or mapping tests may isolate complex failures, but they do not replace service acceptance.
- Use the existing API harness, independent client sessions, ordered transport recovery cases, cross-run access cases, browser journeys, and actual process-kill recovery as prior art. Keep the complete Normal departure, Core recovery, delayed-check-in, reset, output, backup, and two-workstation acceptance as regression requirements.
- Pair the application with a separate controlled provider over its declared wire protocol. Give the provider independent durable state and effect history. Its test controls can hold requests before and after remote commit, lose real replies, alter source delivery, and inspect actual effects. Those controls are available only in tests or an explicitly isolated lab. They are not a runtime airline-adapter backdoor.
- Prove tenant/workspace isolation using overlapping flight numbers, PNR locators, operation identities, and provider entity identifiers. Exercise queries, SSE including an already-open stream, commands, receipts, invitations, exports, callbacks, background jobs, and connector credentials. Revoked and read-only grants must be enforced again at the relevant commit or dispatch point.
- Prove source namespace and view identity with two connections to the same authoritative instance and another instance using colliding external identifiers. The first two share records without double counting; the third remains distinct. Use overlapping workspaces with different visibility grants to prove complete frames for shared records, no apparent cursor gaps or hidden-record leakage, and snapshot replacement after a grant change. Credential rotation preserves record identity.
- Prove the simulator provider preserves all established employee workflows, synthetic identity, simulation clock, chronological scheduled work, receipts, reset fencing, output timing, and restart behavior. Demonstrate two private runs and a shared staff run inside the same demo tenant.
- Prove complete snapshot/change handoff with an update during snapshot acquisition, duplicate delivery during registration, incomplete pages, failed snapshots, source resets, expired cursors, and unavailable replay. Inspect the resulting public current view and synchronization state, rather than invent a successful cursor inside the application.
- Prove duplicate, reordered, deleted, malformed, and conflicting source observations under the adapter's stated contract. Compare source occurrence/revision metadata with local commit order. Verify that no unspecified global ordering guarantee appears in API or workstation behavior.
- Prove upstream stale status independently from healthy SSE delivery. Test capability-specific write readiness, a stopped provider, expired credentials, bounded backoff, and one unhealthy tenant beside a healthy tenant. Time-dependent cases use explicit controllable clocks or protocol barriers rather than arbitrary waits.
- Prove training isolation with a real-shaped flight observation and synthetic passenger records. Verify that all passenger effects occur only in the simulator, imported and synthetic counts remain distinct, wall-time updates do not advance simulation time, and a later aircraft change cannot overwrite occupied synthetic seats.
- Prove external command outcomes across local acceptance, dispatch, external acceptance, confirmation, rejection, partial success, and ambiguity. Test browser-to-application reply loss and application-to-provider reply loss independently. A remote successful mutation followed by a lost reply must be recoverable as the original operation. Reusing its identity with altered input must reject. Inspect both the product receipt and the provider's independently recorded effects.
- Prove concurrency involving another external client. An unrelated seat or boarding change cannot automatically confirm our request. Test provider-side conflicts, delayed lookup, and a provider without idempotent retry or reliable result lookup. The product must preserve uncertainty and restrict the unsupported write behavior.
- Kill and restart the actual application process after durable intent acceptance, around dispatch, after provider commit before reply, and around source-change/checkpoint commit. Verify retention of the original destination and identity. Where the provider guarantees idempotent retry, verify one external effect. Otherwise verify reconciliation without a blind second dispatch.
- Prove cutover with new work fenced, an unresolved old request, late old observations, a partial replacement snapshot, changed mappings, and an existing client stream. Old request evidence remains accessible under its original route. The replacement view contains only its active generation. An unsafe ownership transfer remains blocked. Repeat the behavior for rollback.
- Prove schema migration and restore using an existing baseline database and a connected backup whose upstream has advanced. Preserve demo grants and identities. After connected restore, require resynchronization and reconciliation before dispatch resumes. Never infer that an old pending intent has no remote effect merely because it was pending in the backup.
- Verify connection administration permissions, secret redaction, callback authentication, endpoint restrictions, credential rotation, diagnostics bounds, and per-tenant usage attribution through public behavior. Ensure an untrusted endpoint cannot turn connection testing into unrestricted server network access.
- Inspect workstation Home, Lobby, Gate, and source administration for clear tenant/workspace context, operating mode, provenance, unsupported operations, stale views, and pending/unknown/confirmed results. Retain baseline keyboard, focus, selection, responsive layout, and two-desk recovery behavior.
- Verify the offline local demo, production application image, persistent volume, health/readiness, backup, and restore. Reuse the documented baseline workload as a regression measurement. Establish separate measured limits before claiming connected SaaS throughput, availability, or a multi-instance deployment.
- Require a provider-specific evidence record before claiming a real integration. Controlled-provider tests cannot close real-provider acceptance. Production writes require the actual sandbox contract tests and approved transaction scope; a public flight-status demonstration cannot satisfy passenger transaction acceptance.

## Out of Scope

Self-service customer signup, subscription billing, account creation, data
purchases, public hosting selection, and company-profile publication are outside
this delivery scope. Publishing this specification starts none of those actions
and does not start application implementation or execution-ticket decomposition.

The first foundation delivery does not depend on a paid flight provider or
private airline credentials. It excludes production airline writes, physical
device interoperability, government clearance, payments, biometrics, full
ticketing/exchanges, revenue management, aircraft load control, and new standby,
unboard/reboard, or disruption-recovery workflows beyond the existing baseline.
These capabilities require separate scopes and concrete source contracts.

There is no z/TPF emulation, invented FPES/PIDS/FBS/PITs/BITS protocol, universal
airline certification, automatic billing, Kafka installation, microservice
split, or indefinite event archive. PostgreSQL migration and multi-instance
hosting are gated growth work rather than prerequisites for the offline demo.
Worldstream remains an independent recorded decision for a concrete experiment.

## Further Notes

The following separates established evidence from this specification's design:

- **Confirmed user direction:** one executable monorepo, straightforward local and server deployment, a neutral high-fidelity workstation, isolated visitor demos plus a staff lab, local issue tracking, and routine to-spec decisions under delegated judgment. The user asked to examine a SaaS with a mock/demo tenant and then invoked to-spec. This publication authorizes specification work; it does not report new implementation as complete.
- **Implementation facts at specification publication:** the service owned synthetic operational records, scheduled work, local receipts, and a bounded delivery journal. It emitted committed changes through SSE. It had run-based access and synthetic-only contracts, without a tenant/source registry or approved live airline integration. Later implementation and verification are recorded separately in the development documents and local execution tickets.
- **Source evidence:** the local captures describe separate observation and transaction paths. They do not supply complete feed schemas, snapshot/replay guarantees, passenger transaction contracts, or customer authorization. Public FlightAware documentation establishes flight observations and alerts. Amadeus describes departure-control passenger workflows. Neither establishes access to a customer's private operation.
- **Delegated design decisions:** tenant/workspace/run separation, observation and command adapters, per-capability ownership, mode-specific contracts, a snapshot-based training default, recoverable request uncertainty, versioned cutover, and the existing public API/SSE test seam are the synthesized recommendations. They are not new individual human answers or evidence of an airline's rules.

Delivery proceeds through the following gates. A stage is complete only when
its listed external behavior is independently verified.

| Stage | Deliverable | Completion gate |
| --- | --- | --- |
| Tenant foundation | Tenant/workspace authorization, simulator binding, mode and capability context, baseline compatibility | Cross-scope denial and complete existing demo journeys pass through the public API and workstation |
| Adapter conformance | Controlled external provider, normalization, durable synchronization, uncertainty and cutover protocol | Independent provider effects, gaps, lost replies, restart, and generation fencing are proven |
| Live flight training | One named read-only flight connection and isolated synthetic training | Provider authorization and data-use rights, actual mapping/sync tests, and synthetic write isolation are established |
| Customer operational observations | Authorized reservation/DCS data with explicit field ownership and freshness | Actual schemas, identity mapping, snapshot/change boundary, and customer scope are validated |
| Bounded customer transactions | One named sandbox transaction capability before wider operations | Actual preconditions, concurrency, idempotency/reconciliation, lost replies, and confirmation lag are proven; production scope is explicitly authorized |
| Shared hosting growth | PostgreSQL and multi-instance work ownership where deployment requirements demand them | Migration, locking, restore, tenant isolation, measured capacity, and hosted recovery are verified |

The first two stages are ready for agent planning without airline access. A
named real provider, its commercial arrangement, customer credentials, and
production transaction permission remain external gates. No provider has been
selected or purchased by this specification. Ask the user only when a material
product decision, access, spending, or publication requires their intervention.

Public references consulted in the preceding analysis:

- [FlightAware AeroAPI](https://www.flightaware.com/commercial/aeroapi/): flight queries and push-alert capabilities; commercial rights depend on the arrangement.
- [Amadeus Altéa Departure Control](https://amadeus.com/en/airlines/products/altea-departure-control-customer-management): passenger check-in, boarding, and baggage workflow scope.
- [Microsoft tenancy models](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models): customer tenancy, environment separation, and shared/dedicated isolation tradeoffs. This reference does not select Azure hosting.

Keep the original captures and screenshots local and unchanged. Public demo and
training passenger data remain synthetic. A real customer's records do not
become public demo fixtures through a source switch or reset.
