# SaaS adapter operating model

Date: 2026-10-05. Status: reviewed design; bounded v1 scope implemented.

This companion completes the installation and connector lifecycle of the
[customer contract proposal](customer-extensible-operational-contracts-proposal.md).
It describes the intended platform, including later provider onboarding work.
The [executable contract guide](../development/customer-schema-contracts.md)
documents the implemented registry, mappings and controlled protocols. The
[execution ledger](../development/customer-schema-verification-ledger.md)
records their acceptance without claiming a full production onboarding product.

The [schema interview requirements](customer-schema-requirements.md) now settle
first-release customization: fields on established entities, information and
local capture. Installation metadata does not introduce customer-defined
operational gates in this slice. Existing core/provider preconditions still
apply.

The user wants one operational SaaS model, customer attributes and reusable
adapters for unlike backend systems. The existing
[SaaS specification](airline-operations-saas.md) and
[provider decision](../adr/0004-tenant-scoped-operational-providers.md) already
require tenant isolation, durable synchronization, controlled cutover and
recoverable external requests. This document makes their multi-provider
installation consequences explicit.

The [primary-source connector research](../research/saas-connector-lifecycle.md)
supports separate discovery/configuration, committed source progress, bounded
replay and reconciliation. Those are patterns for our design, not adoption of
Rippling, Salesforce or Airbyte dependencies. Their public documentation does
not establish a customer's airline transaction guarantees.

## Catalog, installation and source identity

An adapter release is trusted code shipped with the application. Its manifest
declares supported protocol/authentication, observations, actions, mapping and
checkpoint formats, synchronization guarantees, limits, dependencies and tested
conformance. A mapping template is versioned metadata shipped alongside it;
it contains no customer credentials, grants or passenger records.

An installation binds a tenant, approved adapter release and endpoint profile
to an established authoritative instance/account/environment. It also records
protected credential references, contracted scope, accepted capabilities and
the published mapping/configuration revision. A connection is a transport or
subscription configuration for that installation. A workspace selects an
authorized view and capability bindings; it does not identify the backend.
Multiple connections to one established source namespace share record identity
and applicable account limits. Separate installations do not duplicate that
namespace merely because their connection IDs differ.

Sandbox and production namespaces stay separate even if vendor, account labels
and record IDs coincide. Establish the provider's account/environment identity
through supported discovery or approved contract configuration, then validate
it against connection evidence. A display label cannot prove identity. If the
provider supplies no environment introspection, record that limitation and the
approved identity evidence. Do not guess a shared namespace. Replacing the
authoritative account/environment uses candidate preparation and cutover;
credential rotation for the same established account preserves identity.

Published configuration pins the exact adapter artifact and dependency versions.
An application upgrade cannot silently change their interpretation. Release
conformance proves our implementation against its declared protocol. Installation
acceptance proves authorized scope and behavior for a named account/environment
and capability. A successful connection test proves neither passenger-write
permission nor an entire airline integration.

Acceptance evidence binds its tenant installation, account/environment,
capability and scope to the relevant adapter/provider-contract, authentication,
mapping, policy and dependency versions. Record its authority, evidence,
applicability/expiry and invalidation conditions. A semantic, authorization,
identity or recovery change invalidates affected acceptance until revalidated.
An explicitly reviewed compatibility decision can preserve unaffected acceptance
for a presentation-only change. Current grants, upstream access and readiness
are still checked; historical acceptance cannot override revocation.

Start with a curated catalog inside the executable monorepo. Adding a protocol
requires an engineering release and conformance. Customers configure supported
installations; they do not upload executable adapters or fetch arbitrary runtime
packages. A catalog entry can explain support, versions, limits, deprecation
and replacement without requiring a marketplace or billing system.

## Responsibility and interface

Keep one observation interface and one command/recovery interface. The workstation
uses canonical queries and operations; it never calls a vendor SDK. The adapter
hides protocol details. The platform owns authorization, durable application and
customer-facing delivery. Neither side promises guarantees the provider lacks.

| Concern | Platform responsibility | Adapter responsibility |
| --- | --- | --- |
| Configuration | Trusted catalog, tenant installation, protected credentials, approved destinations, immutable publication | Validate supported protocol options and verify account/environment evidence |
| Discovery | Authorized bounded administration and draft schema suggestions | Expose contracted source fields/capabilities or an approved static schema; state discovery limitations |
| Mapping | Typed registered targets, approved conversions, dependency/permission validation | Interpret source fields, business codes and provider identity/time semantics |
| Ingestion | Admission, work ownership, durable received/applied state, quarantine, atomic facts/checkpoint/audit/delivery | Snapshot/change handoff, paging, source order, deduplication, patch/delete and reconciliation rules |
| Commands | Current grants, dependency readiness, immutable intent, pinned route, scheduling and receipts | Actual preconditions, dispatch classification, correlation, lookup and safe retry contract |
| Delivery | Authorized canonical snapshot/metadata/SSE and local view sequence | Source checkpoints and available upstream evidence; never invent local delivery as provider chronology |

Provider checkpoints are versioned opaque data owned by the adapter, bounded
and scoped to installation, established source namespace, stream/partition,
source epoch where available, and checkpoint-format version. They may be tokens,
offsets or several positions. They are not required to be integers. Missing
replay positions remain unavailable. The controlled provider's integer
epoch/cursor protocol is one adapter, not the universal provider interface.
Checkpoint state can contain sensitive opaque tokens and is not public UI data.

Shared source-record identity and account quota identity do not imply shared
synchronization-consumer identity. An applied checkpoint also binds the consumer's
covered scope and interpretation generation. Consumers share an applied position
only when all facts required by that coverage were durably processed under
compatible interpretation. A partial upgrade keeps independent positions or
establishes an explicitly complete handoff; one consumer cannot advance another
past unprocessed facts. Received positions do not prove that application.
After external I/O and before publishing, a worker rechecks current installation
ownership, configuration generation and its durable ownership/fencing token.
Obsolete work cannot publish current facts or advance a current checkpoint;
eligible original-request evidence follows its separately authorized route.

## Managed customer onboarding

This is the planned staff-managed administration journey. Public self-service
signup, subscription billing and commercial marketplace distribution are
separate product work. Product entitlements may restrict installed features;
they do not grant user permission or upstream authorization.

1. The platform operator approves a catalog release and endpoint/authentication
   profile. The customer administrator selects an environment and allowed scope.
   Unsupported protocols or inaccessible private networks produce a clear
   engineering/access prerequisite.
2. Provision a protected secret reference or an approved account-consent flow.
   Test read-only access and establish authoritative account/environment identity.
   Show which declared permissions are available; missing permission remains a
   capability limitation. Never request broader grants merely to make a preview
   look complete.
3. Discover an approved source schema or use the release's static contract.
   Samples propose mappings; they do not prove all types, coverage or business
   semantics. Select observations, standard packs, registered customer fields
   and required action dependencies.
4. Map source selectors using named typed conversions, code tables, units,
   time interpretation and null/withdrawal rules. No SQL, scripts, arbitrary
   network calls or customer executable formulas enter this path. An unsupported
   semantic conversion needs a reviewed adapter enhancement.
5. Validate against bounded representative records and role views. Preview is
   staged and read-only toward the provider. It cannot mutate active ownership,
   canonical operational views or their delivery stream. Diagnostics identify
   the authorized source selector, target definition, conversion and repair
   option; restricted data and credentials stay redacted.
6. Bootstrap a candidate under its declared coverage/handoff contract. Compare
   identifiers, dependencies, freshness, mapping errors and effective permissions.
   Customer approval of field meaning does not substitute for operational
   capability acceptance.
7. Publish the accepted bundle and activate eligible observations. A read-ready
   installation may keep every write disabled. An operational approver enables
   each write only after its actual account/environment prerequisites and
   conformance pass. A replacement uses the existing cutover protocol.
8. Monitor version, synchronization, quota delay and unresolved work. Rotate
   credentials, repair mappings, or prepare an upgrade through the same governed
   lifecycle. No step requires a customer-specific workstation branch.

Supported consent flows bind a server-held, expiring one-use authorization
transaction to the authenticated administrator, tenant, installation, approved
provider and expected callback. Validate redirect/issuer and transaction binding
using the approved flow's security protections; verify returned account identity
before attaching credentials. Customer SSO does not establish upstream consent.
These safeguards follow the applicable
[OAuth security guidance](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1);
this document does not prescribe unverified vendor endpoints or token lifetimes.
Credential refresh/rotation uses scoped serialized ownership and an expected
credential version so competing jobs cannot overwrite a newer token or account
binding. Persist approved rotations securely. Revoked, expired or uncertain
refresh results follow that provider's recovery/re-consent contract, with no
silent use of old credentials.

Provider-supplied pagination links, redirects and reconciliation selectors stay
inside the approved endpoint, credential audience, installation and account
scope. Validate each follow-up before sending credentials. A next URL cannot
expand destinations, carry credentials to another host, select a tenant or
retarget the request. Missing supported pagination makes coverage incomplete.

For a backend on a private airline network, an approved reachable customer
gateway may translate or expose its protocol. That is an explicit integration
deployment/access choice, with identity, authentication and delivery guarantees
documented. It is not assumed present, does not grant unrestricted private
network access, and does not change the default one-service platform deployment.

## Lifecycle and readiness

Keep three distinct state dimensions. One friendly green label is insufficient.

| Dimension | States and meaning |
| --- | --- |
| Installation lifecycle | Draft, candidate, active, closing, inactive, retired; only reviewed activation gives current ownership |
| Synchronization | Uninitialized, bootstrapping, ready, degraded/gapped, reconciling, paused; coverage and freshness remain explicit per stream/subject |
| Dispatch admission | Disabled, fenced, eligible; eligibility still requires per-operation grants, facts and actual provider preconditions |

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Candidate: validate installation
  Candidate --> Candidate: repair or incomplete bootstrap
  Candidate --> Active: publish eligible ownership
  Active --> Active: reviewed compatible publication
  Active --> Closing: stop new intents
  Closing --> Inactive: resolve or transfer recovery
  Inactive --> Candidate: authorized revalidation
  Inactive --> Retired: dependency and retention checks
  Candidate --> Retired: abandon with no unresolved effects
```

An upgrade creates a separate candidate revision while the old active revision
retains its valid responsibilities. Publication/cutover selects the new active
revision under the existing compare-and-swap and unknown-effect fences. Merely
creating a candidate does not deactivate a healthy installation.

Bootstrap enters ready only after the declared coverage and snapshot/change
handoff pass. A gap, lost replay position, reset or required schema failure
degrades affected facts and fences dependent writes until reconciliation.
Read observations with known limitations may remain visible. A healthy HTTP
connection or local SSE stream alone cannot establish readiness.

Pausing ingestion does not cancel in-flight writes. Disabling new dispatch does
not pause refresh or original-result reconciliation. Each control declares its
affected streams and capabilities. Resume validates checkpoints, current grants
and required freshness before restoring eligibility.

Closing rejects new operational intents and ordinary configuration activation. It retains
only explicitly authorized original-request reconciliation and required evidence
collection. A currently authorized callback may supply evidence for an original
request; it cannot reopen ordinary ingestion or activate a new owner. Before
inactive, drain or explicitly resolve/transfer recovery responsibility. Inactive
stops ordinary ingestion and callback-triggered work. Remove upstream
subscriptions where supported; late callbacks cannot reactivate anything.
Retirement retains only the dependencies required by the agreed retention and
recovery policy. Access revocation always overrides earlier recovery permission.

Closing may admit a narrowly authorized recovery-only credential or interpreter
repair. It remains closing and preserves original target, account, destination
and intent meaning. A replacement interpreter must establish compatibility with
the pinned original contract and record its repair/evidence lineage; it cannot
silently remap old requests. This exception grants no new operational work,
ordinary ingestion or ownership. Revoked upstream access still fences I/O.

## Synchronization guarantees by feed

Each manifest declares coverage scope, bootstrap and handoff, ordering and
deduplication evidence, replay horizon, deletion rules, reconciliation method,
source freshness evidence and attainable read/action readiness. Polling cadence
is a latency choice; it is not a real-time guarantee.

| Feed profile | Required interpretation | Limitation to expose |
| --- | --- | --- |
| Replayable snapshot/change stream | Source-supported snapshot boundary plus replay position; declared per-entity/partition ordering and reset handling | Replay horizon and gaps; no invented global order |
| Polling source | Consistent paging/watermark if supported, otherwise declared overlapping fetch/reconciliation and coverage | A changing paged read may be partial; timestamp polling is not automatically lossless or deletion evidence |
| Authenticated push/webhooks | Declared initial state/reconciliation, notice versus fact semantics, authentication, deduplication and delivery acknowledgement | Push alone may have no replay, complete initial view or safe delete inference |
| Published file/batch | Immutable delivery identity, checksum/version, completion evidence, covered scope and replacement/delta semantics | Partial uploads remain incomplete; old batches do not establish current freshness |
| Legacy bridge | Approved gateway's actual snapshot, message, identity, revision and recovery contract | SOAP, host or message translation does not create missing replay or command guarantees |

A feed with no complete bootstrap or reconciliation can still provide attributed
partial observations when permitted. It cannot claim complete passenger coverage
or readiness for an action that needs missing evidence. A nightly file cannot
be advertised as live. A flight feed cannot establish boarding authority.

Acknowledgement follows the actual transport contract. A fact-carrying webhook
is acknowledged only after durable admission or a safe established duplicate
decision. Admission binds the registered installation, authenticated delivery
identity and payload consistency; the callback body cannot select a tenant.
Capacity failure returns the declared retryable admission result. A notification
that only hints at changed data persists/coalesces required work before safe
acknowledgement, or relies on an explicitly sufficient scheduled reconciliation
contract. A hint is never an applied checkpoint or confirmed effect.

Keep received, applied and reconciled positions distinct. Applying canonical
facts commits their source checkpoint/deduplication evidence, audit and local
delivery atomically. A crash before application resumes from durable work or the
provider's valid replay position. Conflicting reuse of a delivery identity is
an error, not an established duplicate.

A poison event cannot disappear through checkpoint advancement. If its identity
or required facts are invalid, hold or reconcile the affected partition/subject
and mark coverage unready. Independently validated optional fields may be
quarantined while other facts progress only under a declared adapter policy
that records the omission and its effect on readiness. Incomplete files and
failed snapshots cannot withdraw absent records or replace the active view.
Bootstrap/backfill staging has explicit covered scope and publication criteria;
last valid observations remain attributed while the candidate is incomplete.

## Observation changes and linked sources

Every normalized observation declares whether it is a scoped replacement,
field patch, explicit field withdrawal or entity tombstone. A patch changes only
listed facts. A replacement declares its complete owned field set and coverage;
omission has that declared unavailable/withdrawal meaning, not an accidental
default. Optional invalid mapping is an attributed unavailable/quarantined field,
not silent retention of a previous value as fresh. Deletion by absence applies
only to complete authoritative coverage of the declared scope.

An access-denied, redacted, non-expanded or newly permission-filtered response
is not entity deletion, even if its returned subset is complete. Record the
access/coverage limitation and invalidate affected authorized views/readiness.
Do not convert access loss into tombstones or prove a zero passenger count.
Deletion-by-absence requires unchanged, established authoritative coverage and
the provider's declared deletion contract; otherwise reconcile. Historical
evidence remains only under the current permission and retention rules.

Historical backfill preserves source occurrence/revision and coverage. Apply
provider ordering rules so an older record cannot overwrite newer current facts.
If no reliable order is established, reconcile rather than use arrival time as
business truth. Recent ingestion of history does not prove present freshness.

Joining sources requires versioned, tenant-scoped identity assertions. Each
assertion records exact source namespaces/entities, operating target, evidence,
mapping revision, provenance and validity/withdrawal rules. Explicit source
links or approved authoritative crosswalks can establish it. Names, PNR text,
flight-number similarity or an AI guess cannot. Ambiguous matches remain
unresolved and cannot enable a write. Link maintenance cannot silently retarget
an existing intent. Authorization is checked at both ends, including airline
and station restrictions; a relation never grants access to its other record.

Fact ownership is defined per fact/capability and operational scope. An action
also declares its dependency graph: required fact owners, identity bridges,
coverage, freshness and preconditions. A healthy write connection does not
compensate for stale DCS facts or an unresolved reservation link. Evaluate the
dependencies again before actual I/O under the provider's concurrency contract.
The joined projection is not an atomic snapshot across upstream systems.
Unsupported guarantees keep the action unavailable.

## Fair scheduling, diagnostics and schema drift

Limit scopes reflect the real provider account/session/resource, not only a
connection. Two installations sharing an established provider account use the
same applicable admission limit. Add tenant-wide bounds for connection counts,
previews, bootstrap/backfill, migrations, queries, callbacks and dispatch.
Scheduling isolates unhealthy providers and reserves bounded fair progress for
authorized original-result reconciliation and eligible operational work.
Reject an advertised capability whose configured budget cannot service its
minimum contract. The executable specification will pin numerical budgets and
typed errors; this document makes no capacity measurement claim.

Classify failures as invalid configuration/schema, revoked/expired access,
quota delay, transient unavailable, lost replay/gap, provider business rejection
or uncertain dispatched effect. Reads can retry under bounded backoff and actual
rate rules. A write failure retry requires its documented effect/idempotency
contract; a generic transport retry loop cannot decide it. Queued-but-proven-
unsent work differs from uncertain I/O. Reconciliation has its own authorized
work and cannot lose progress behind repeated preview jobs.

Unknown source attributes remain private until explicitly registered and mapped.
An added optional attribute can become a draft suggestion. Removed fields, type,
enum, unit, identity or semantic changes raise a scoped compatibility incident.
Preserve valid independent facts and make affected values unavailable; fence
dependent actions. Never silently coerce a new meaning into an old field.
Repair, preview and publish a reviewed mapping/schema revision.

Show installation/account/environment identity, release and mapping versions,
coverage, received/applied/reconciled progress, last valid source evidence,
freshness limitation, quota/backlog delay, mapping errors and uncertain work.
Give authorized repair choices and correlation IDs. Use scoped redacted
diagnostics; raw tokens, secrets, hidden fields and another tenant's records are
not troubleshooting shortcuts. Tenant isolation and current permissions apply
to jobs, caches, callbacks and support views as well as the workstation.

## Upgrade, rollback and retirement

Prepare an upgrade as a candidate with declared release, mapping, contract and
checkpoint compatibility. Reuse a checkpoint only after its format and continuity
are validated. Otherwise perform an explicit checkpoint migration or bootstrap
and reconciliation. Keep last valid attributed observations and fence affected
writes until the candidate's readiness passes. Partial scope upgrades must state
which subjects/capabilities remain on the old configuration.

An upgrade retains original request routing and the executable interpretation
needed for recovery. Removing a release cannot strand unresolved operations.
Security revocation may fence that implementation and require approved repair
or provider reconciliation; retention is not permission to execute unsafe code.
Rollback uses a fresh generation and the same compatibility/cutover checks; it
does not move a provider checkpoint backward blindly or undo completed effects.
No automatic fallback from a failed live installation to simulator authority.

## Worked customer configurations

These are synthetic design walkthroughs, not implemented connector acceptance.
Each customer uses the same canonical queries, receipt model and workstation.

| Installation | Configured inputs | Effective result and explicit limit |
| --- | --- | --- |
| Northstar demo | Simulator, isolated run identity, local assistance-owner field and approved layout | Full synthetic lobby/gate journey; no real credentials or writes |
| Northstar connected sandbox | Approved replayable REST DCS release; verified sandbox namespace; `gateCode` conversion; provider handling-contract field | Current attributed operational facts; write capabilities remain disabled until account-specific acceptance |
| Harbor connected sandbox | Same REST release, different account namespace, code table, field mappings and local assistance-owner reference | Reuses adapter and workstation without Northstar data/grants or a UI fork; different optional columns |
| Meridian connected observation | Legacy gateway message/poll contract plus completed batch files; separate reservation/DCS namespaces and approved crosswalk | Explicit partial/stale coverage until reconciliation; unsupported replay or recovery cannot enable passenger writes |

Northstar publishes a new optional handling field. Preview uses permitted
records; publication validates its type/permission/dependencies and advances the
view generation. Harbor sees no new field or metadata. Northstar's next layout
uses the field without a React branch. Its essential boarding meaning stays the
same. A changed unit or type instead stages a reviewed migration.

Northstar's stream emits an update during bootstrap. Its declared snapshot
boundary plus replay position includes that update before readiness. Meridian's
push source has no replay: the adapter must reconcile under its actual contract;
without a sufficient reconciliation source it remains partial. Meridian's
half-uploaded file has no completion evidence and cannot replace current facts.
Neither customer turns healthy local SSE into a source-freshness claim.

Two Harbor connections share one verified source account. They share identity
and the applicable account quota; a second tenant may share that account limit
only through approved resource identity while retaining separate tenant records,
credentials and visibility. A noisy preview cannot consume all reconciliation
capacity. Sandbox and production records with identical external IDs stay in
separate verified namespaces.

Northstar receives a malformed required event between two ordered changes.
Its applied position does not skip that unresolved gap; affected actions become
unready until declared reconciliation succeeds. An invalid optional customer
field can be quarantined while independent validated facts advance under its
manifest policy. A delta gate update never erases reservation relationships.

Meridian upgrades one airline's interpretation on a shared stream while another
airline stays on the old revision. The candidate's applied position 150 cannot
advance the old consumer from 100 if it never applied that consumer's changes
101–150. Their source identity and quota may be shared; their applied coverage
is not. Independent positions or a verified complete handoff preserve both.
An old worker returning after activation fails the current generation/ownership
check and cannot publish into the replacement view.

Harbor upgrades while an old passenger item has an unknown result. The original
release/route remains available for authorized recovery. Ownership transfer for
that affected capability stays fenced. Unrelated reads continue if valid. A
credential rotation can resolve approved same-account access; revocation cannot
be bypassed with a historical secret. Closing rejects new work; inactive late
callbacks cannot reactivate the installation.

## Delivery and acceptance seam

The first implementation slice proves two genuinely different independent
synthetic provider protocols and two customer installations reusing one release.
Use one replayable protocol and one polling/push or batch protocol with weaker
guarantees. Two renamings of the controlled payload do not prove the generalized
checkpoint/synchronization interface. Include configurable field definition,
mapping, preview, publication, projection and original-receipt recovery in one
vertical slice. File and legacy examples guide conformance; they do not require
building every transport before the initial slice.

Verify through the authenticated product query/command/operation interface,
SSE, independent provider state and durable restart behavior. Check missing
bootstrap, update-during-snapshot, replay expiry, duplicate/conflicting identity,
poison events, patch/withdrawal, partial batch, historical backfill, schema drift,
unresolved crosswalk, shared quota, upgrade with unknown work and inactive callback.
The exact schemas, transitions, numeric limits and reproducible conformance
fixtures are follow-up implementation-specification deliverables.

The default platform remains one portable Node service and durable SQLite store.
No broker, graph database, plugin marketplace or mandatory external SaaS service
follows from this design. Shared hosted growth uses the existing explicit
PostgreSQL/multiple-writer stage and its independent proof, when needed.

The [SaaS design readiness record](../development/customer-contract-saas-readiness.md)
maps the user's requirements to these decisions and preserves reviewer evidence.
This is readiness of the proposal. Executable schemas and independent connector
conformance must precede claims that the extended platform is implemented.
