# SaaS connector lifecycle for operational airline data

Date: 2026-10-05. Status: primary-source research and design recommendations.
This note changes no application contract, implementation, or deployment.

## Finding and review boundary

**Engineering inference:** Reusable adapters can make the next installation of
an established backend easier. They cannot make an unfamiliar backend's identity,
snapshot, deletion, or transaction guarantees equivalent through field mapping
alone. The useful pattern is a governed installation lifecycle around a tested
adapter, with account-specific authorization and an approved catalog.

The [customer contract proposal](../specifications/customer-extensible-operational-contracts-proposal.md)
separates external protocol, canonical facts, and authorized UI projections. The
new [adapter operating model](../specifications/saas-adapter-operating-model.md)
adds release/installation/connection identity, managed onboarding, synchronization,
readiness, quotas, drift, and retirement. These are proposed platform decisions,
not implementation-completion claims. This note complements the existing
[Rippling](rippling-platform-extensibility.md),
[Salesforce](salesforce-contract-extensibility.md), and
[airline contract](airline-contract-extensibility.md) research.

The [notebook capture](../../context/source-captures/notebook-2026-10-04/airline-ops-lab-purpose.txt)
describes host-owned business rules, middleware calls, and flight/passenger
events in one reference installation. Those statements are source claims, not
verified guarantees for every airline. The [SaaS specification](../specifications/airline-operations-saas.md)
and [ADR 0004](../adr/0004-tenant-scoped-operational-providers.md) remain governing:
observations are attributed, remote effects need separate confirmation, old
requests retain their destination, and upstream checkpoints differ from local
UI delivery cursors. One Node application and SQLite remain the baseline.

## Official source claims

Each link below identifies the documentation supporting its paragraph.
Recommendations and limitations of the comparison follow separately.

### Rippling: account access and reconciliation

Rippling distinguishes building inside an account, using its external REST API,
and publishing an App Shop integration. Its custom-platform documentation
requires account login. The public homepage lists Pipelines and Transformations;
that listing does not establish checkpoint or schema-migration guarantees.
[Developer entry points](https://developer.rippling.com/),
[account-gated custom solutions](https://developer.rippling.com/documentation).

The current REST quickstart requires permission to create API tokens and selected
scopes. It distinguishes unexpanded and permission-restricted values, identifies
`__meta.redacted_fields`, and documents revoked/expired tokens and rate-limit
errors. A V2 guide says returned data depends on both the token creator's
permission profile and token scopes. Successful access can expose only part of
an account's data.
[REST quickstart](https://developer.rippling.com/documentation/rest-api/essentials/quickstart),
[V2 Developer API permissions](https://developer.rippling.com/documentation/rest-api/guides/dev-getting-started).

The App Shop partner requirements call for pagination, an immediate API call
after connection, automatic token refresh, a webhook listener, at least a
24-hour scheduled employee synchronization, and a manual synchronization control
(REQ6 and REQ11–15). The page also imposes partner-program and integration-tool
restrictions. These are program requirements, not universal REST delivery
guarantees or an airport freshness target.
[Partner requirements](https://developer.rippling.com/documentation/developer-portal/getting-started/requirements).

App-listing scopes are fixed across installations of that listing. Each customer
administrator consents to all requested scopes. Private scopes need Rippling
approval and have limited availability. This model differs from a customer's
locally created API token and its selected scopes.
[V2 app-listing scopes](https://developer.rippling.com/documentation/developer-portal/v2-guides/scopes).

The publicly indexed **V1** OAuth guide describes per-company access/refresh
tokens, linking tokens to returned company information, and installation
finalization. It directs V2 partners to another guide. This is evidence for a
historical installation pattern, not permission to copy V1 endpoints or token
lifetimes into a V2 connector.
[V1 installation](https://developer.rippling.com/documentation/developer-portal/v1-guides/installation).

### Salesforce: external schema exposure differs from replication

Salesforce Connect custom adapters use `DataSource.Provider` and
`DataSource.Connection`. Setup binds an adapter to an external data source,
verifies queries, and grants object/field permissions. Source configuration
declares endpoint/authentication capabilities and can use shared or per-user
credentials. Writable external objects are opt-in.
[Custom-adapter setup](https://help.salesforce.com/s/articleView?id=platform.apex_adapter_setup.htm&language=en_US&type=5),
[external source configuration](https://help.salesforce.com/s/articleView?id=platform.apex_add_external_data_source.htm&language=en_US&type=5).

**Validate and Sync** maps external tables to object/field metadata. It does not
copy record data into Salesforce or write records to the source. External schema
changes require resync. The help page warns that resync grants full field-level
access to external objects to users sharing the initiating user's profile.
Custom-adapter sync can overwrite matching definitions; a renamed table can
produce another external object. Discovery therefore has governance effects.
[Validate and Sync](https://help.salesforce.com/s/articleView?id=platform.ext_data_sync_database.htm&language=en_US&type=5),
[custom-adapter sync considerations](https://help.salesforce.com/s/articleView?id=platform.apex_considerations_sync.htm&language=en_US&type=5).

Salesforce-assigned external-object record IDs can change; the help recommends
external IDs for persistent identity. Its compatibility page lists unsupported
external-object features, including record-level security and validation rules.
Native object behavior must not be assumed for every external object or adapter.
[External-object compatibility](https://help.salesforce.com/s/articleView?id=platform.platform_connect_considerations_compatibility.htm&language=en_US&type=5).

Salesforce Pub/Sub is a separate event service. Platform and change-data-capture
events have a guaranteed 72-hour retention window. Replay IDs are opaque,
non-contiguous positions; consumers must not compute successors. They may lose
uniqueness during maintenance, and retained streams can reset. Platform events
have a separate event identity; change events lack that same `id` field. Event
identity, cursor, source epoch, and recovery are distinct contracts.
[Pub/Sub event durability](https://developer.salesforce.com/docs/platform/pub-sub-api/guide/event-message-durability.html).

These sources describe external schema exposure and platform features. They do
not establish automatic harmonization into airline subjects or safe DCS writes.

### Airbyte: observation protocol and upgrade boundaries

Airbyte's replication protocol separates `spec`, `check`, `discover`, and `read`.
Configuration uses a connector specification; discovery reports a catalog;
read consumes a configured catalog and checkpoint state. State contains
connector-owned information. The destination acknowledges a received state
after preceding records have been written. Current state supports stream
boundaries and other state types. The protocol permits ignoring records outside
the configured catalog; that behavior alone cannot diagnose unexpected
operational facts in this application.
[Airbyte Protocol](https://docs.airbyte.com/platform/understanding-airbyte/airbyte-protocol).

Airbyte distinguishes a discovered catalog describing streams from a configured
catalog selecting how and whether each stream is replicated. API stream
discovery can depend on installation configuration rather than one vendor-wide
static list.
[Catalog guide](https://docs.airbyte.com/platform/understanding-airbyte/beginners-guide-to-catalog).

Airbyte explicitly provides at-least-once delivery. Failed attempts can repeat
records after the last committed checkpoint; deduplication depends on the
destination and chosen sync mode. Resumability alone does not establish
exactly-once materialization or a consistent snapshot.
[Resumability](https://docs.airbyte.com/platform/understanding-airbyte/resumability).

Its schema-change controls distinguish automatic propagation, manual approval,
and stopping syncs. Removing a primary key or cursor pauses a connection for
review. New fields may need backfill to populate unchanged rows. Major connector
changes include schema, configuration, primary-key, and state-format changes.
[Schema-change management](https://docs.airbyte.com/platform/using-airbyte/schema-change-management).

A Granola migration changes its cursor from creation to update time. Old state
no longer controls the new cursor; the first upgraded sync rereads records and
append destinations can duplicate them. Clearing destination data cannot recover
records the source no longer returns. This is a connector-specific example.
[Granola migration guide](https://docs.airbyte.com/integrations/sources/granola-migrations).

## Design consequences for this project

These are **engineering recommendations**, not claims about vendor internals.
The companion operating model now addresses the lifecycle omissions originally
left implicit in the main proposal. Keep these decisions in its executable
specification rather than weakening them during implementation.

| Required decision | Failure scenario | Minimal rule and current design coverage |
| --- | --- | --- |
| Definition versus installation | Refreshing one customer's credential changes another account route. | Separate trusted release, installation, connection, namespace, and workspace. Verify returned or approved account/environment evidence. The operating model now defines this separation. |
| Discovery versus approval | Restricted credentials see no passengers, or a new sensitive field is published automatically. | Store discovery with account/access context; select and approve mappings. Missing permissions and incomplete scope cannot become complete empty coverage. The model keeps discovery in draft and denies automatic grants. |
| Snapshot/change handoff | An update between snapshot pages and feed registration disappears. | Declare a provider-supported watermark/replay, subscribe-and-buffer, or bounded overlap/reconciliation method. Readiness requires its coverage to pass. The model defines feed-specific handoff and weaker observation-only support. |
| Durable progress | A cursor commits before its facts; restart skips them. | Separate received, applied, reconciled, and UI positions. Atomically commit facts/checkpoint/evidence. Durable quarantine cannot make required evidence ready. The model explicitly governs crash and poison-event behavior. |
| Webhook contract | A delayed callback overwrites newer evidence; an outage exceeds replay retention. | Declare authentication, installation binding, identity, ordering, durable acknowledgement, gaps, and reconciliation. Default hints to authoritative refresh. The model makes acknowledgement and duplicate consistency explicit. |
| Drift and upgrade | A valid JSON string now denotes another unit, enum meaning, or cursor. | Compare candidate catalog/mapping and state compatibility; quarantine optional failures and fence core dependencies. The model separates upgrade, checkpoint migration, and reviewed cutover. |
| Removal and recovery | Uninstall erases lookup dependencies for an unknown passenger operation. | Reject new work, retain authorized original recovery dependencies, remove subscriptions where supported, and honor revocation. The model defines closing/inactive/retired stages and separate dispatch/ingestion controls. |

Source discovery can expose types and relationships without establishing airline
meaning. A field called `status` is not enough to map accepted, checked-in,
boarded, loaded, or physically printed. That semantic mapping still needs a
reviewed contract and independent provider evidence. The main proposal already
preserves these distinctions.

Do not adopt Salesforce's resync permission behavior or Airbyte's automatic
propagation/ignore behavior as defaults. In this application, discovery cannot
grant access, silently change core meaning, or make unknown fields public.
Webhook arrival and local SSE health also cannot prove source freshness.

## Implementation direction for a follow-up specification

Keep a reviewed registry of trusted adapters in the monorepo. Each adapter can
validate configuration, verify account access, discover a bounded catalog where
supported, read snapshot/change batches, verify callbacks, and provide separate
command/reconciliation methods. Without introspection, use a reviewed static
catalog and validate representative account records. Schema discovery cannot
create an operational transaction.

Pin adapter artifact, provider API contract, catalog selection, semantic mapping,
state-format, and policy versions. Retain old executable interpretations needed
for unresolved work. An application upgrade cannot silently reinterpret a
stored checkpoint or original intent through its newest mapping.

The existing Node scheduler and SQLite writer can hold installations, jobs,
protected callback inbox entries, checkpoints, candidate catalogs, and audit.
Transactions couple local application and progress; they cannot make external
effects atomic. Bound pages, bytes, job time, retries, backfills, quarantine,
and account quotas. Coalesce hint callbacks and preserve fair recovery progress.
The operating model already chooses this direction. Exact numerical budgets,
wire schemas, state tables, and typed errors remain later pre-freeze deliverables.

The next controlled slice should prove two independently shaped synthetic
protocols and multiple installations reusing one release. Include bootstrap/feed
overlap, duplicate/conflicting identity, out-of-order delivery, crash around
checkpoint commit, restricted scope, replay expiry, optional/core drift,
state migration, and old-request recovery after upgrade. Inspect independent
effects and durable restart behavior. Two renamed payloads alone do not prove
the generalized synchronization boundary.

### Precision still needed before implementation

The reviewed design is sufficiently explicit to explain the intended SaaS
model. The operating model now establishes the following semantic safeguards.
Their exact provider-specific wire and state mechanics remain next specification
details, not reasons to delay presenting the design:

- Consent uses a server-held, expiring one-use transaction bound to the actor,
  tenant, installation, approved provider and callback, with account verification.
  Refresh uses serialized ownership and an expected credential version. Customer
  SSO does not establish upstream consent. These are platform engineering rules;
  exact token rotation, uncertain refresh and re-consent behavior still follow
  each provider's supported contract.
- Pagination links, redirects and reconciliation selectors remain inside
  approved destinations, credential audience and account scope. Follow-up
  validation cannot let a provider URL select a tenant or reroute credentials.
  Exact URL, redirect and cursor handling belongs to each adapter's wire contract.
- Access-denied, redacted, non-expanded and permission-filtered responses do not
  establish deletion or zero counts. The model invalidates affected views and
  readiness; deletion-by-absence requires established authoritative coverage.
  Specify each provider's usable access/coverage evidence and ambiguous outcomes.
- Executable contracts must pin catalog/state migrations, quarantine repair and
  retention, deduplication windows, and per-stream completion criteria. The model
  already binds acceptance to installation, scope and relevant versions, and
  separates supported capabilities from those accepted for this account.

Final bounded review checked both design artifacts and the
[SaaS readiness matrix](../development/customer-contract-saas-readiness.md),
including scoped consumer checkpoints, version-bound acceptance, closing
recovery-only repair, consent, follow-up routing, and access-loss rules. No new
material contradiction or design-readiness blocker was found. This establishes
readiness for a follow-up implementation specification, not a frozen wire
contract or completed connector acceptance. Commercial self-service,
billing, arbitrary scripts, and a plugin marketplace remain outside this design.

## Evidence limits and external gates

Some Rippling pages blocked direct fetching; cited claims were checked against
indexed first-party content. Custom-platform documentation requires login. No
authenticated account, partner sandbox, private scope, or vendor API was
exercised. Public material reviewed here does not establish Rippling webhook
signature headers, ordering, retry schedule, replay duration, or V2 token
rotation semantics. App Shop requirements cannot replace those contracts.
Salesforce external schema sync, external-object limits, and Pub/Sub replay are
separate mechanisms. Airbyte is an observation replication reference, not proof
of airline command safety.

Actual airline/DCS compatibility still requires authorized named contracts,
identity/ownership, snapshot/change guarantees, concurrency, mandatory inputs,
reason mapping, idempotency, and authoritative recovery acceptance. Those gates
do not prevent proving the controlled local lifecycle. PostgreSQL and multiple
writable instances remain separate deployment gates. No application work,
Worldstream role, broker, or deployment dependency is selected by this note.
