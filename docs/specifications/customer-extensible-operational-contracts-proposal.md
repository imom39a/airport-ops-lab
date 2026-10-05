# Customer-extensible operational contracts

Date: 2026-10-05. Status: reviewed design; bounded v1 scope implemented.
Second review: complete; semantic gaps corrected. Executable schemas now live in
the [contract guide](../development/customer-schema-contracts.md).
Multi-provider SaaS review: complete; the proposal and companion operating model
informed the approved schema requirements.

This proposal responds to the request for one explainable airline platform that
serves customers with different backend systems and different UI attributes.
It preserves the design and research reasoning. The subsequent schema requirements
and scope decision govern implementation. The
[execution ledger](../development/customer-schema-verification-ledger.md)
records the engineering proof and retained external gates.

The subsequent [schema requirements interview](customer-schema-requirements.md)
records the user's first-release choices: extend established records and use
custom fields for information/local capture. Customer-created object types and
customer-defined operational action gates require later reviewed use cases.
See [ADR 0005](../adr/0005-scope-customer-schema-extensions.md).

## Recommendation

Freeze the platform's operational meanings, essential interfaces, and extension
rules. Publish customer schemas as versioned configurations that can grow.
Use one operational model, typed tenant fields, adapter mappings, and configurable
views. Keep the workstation's core workflows purpose-built.

There are three separate contracts: the provider's external protocol, our
canonical operational interface, and the authorized screen projection. An
adapter translates the first into the second. A projection module combines
authorized facts and metadata into the third. A provider's payload is not the
frontend contract.

The earlier story 59 disposition grouped local contract preparation with real
provider acceptance. Our own per-passenger request/result schema, reason
envelope, and controlled partial/unknown conformance can be defined locally.
Actual carrier reason mapping, recovery, atomicity, concurrency, and authorized
sandbox acceptance remain external gates. This proposal does not close story 59
or certify a real passenger transaction.

## Evidence and established constraints

At drafting baseline `1663717`, the [contracts](../../packages/contracts/src/integrations.ts) declared
explicit source kinds and strict per-kind data schemas. The adapter applies
those schemas and rejected unknown normalized fields. The outer source `data`
and public `ConnectedRecord.data` remained generic records; public frontend typing
was not yet a fully discriminated canonical schema. The connected command and
receipt covered a single `setGate` action; they did not implement party
passenger outcomes or a tenant
field registry. The [adapter interfaces](../../apps/service/src/integrations/adapters/index.ts)
already separated observation and action responsibilities. The baseline
[synthetic contracts](../../packages/contracts/src/index.ts) intentionally have
synthetic-only passenger, document, and scenario assumptions.

The knowledge-transfer capture separates UI, API/BFF, grids, host services, and
events. Pages 16–17 and unchanged local screenshots 029–030 were inspected.
The narrative has conflicting claims about cache access, so it supports a
separation of responsibilities, not a requirement to reproduce its infrastructure.
[Capture](../../context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt).

Salesforce's UI API supplies authorized data and metadata, while its object
metadata exposes field types, requirements and permissions. Required retrieval
and optional retrieval have different failure behavior. Dynamic Forms visibility
is separate from field security. Those are useful platform patterns.
[Salesforce data/metadata](https://developer.salesforce.com/docs/platform/lwc/guide/data-ui-api.html),
[Object metadata](https://developer.salesforce.com/docs/platform/graphql/guide/query-objectinfo.html),
[Optional retrieval](https://developer.salesforce.com/docs/platform/lwc/guide/reference-wire-adapters-record),
[Research note](../research/salesforce-contract-extensibility.md).

Rippling describes connected business entities, custom objects, configurable
pages and shared platform capabilities. Its scheduling API requires custom
fields to be declared before updating their values. The inference is to share
governed definitions and relationships across features. Public sources do not
establish a graph database or its internal storage architecture.
[Custom Apps](https://www.rippling.com/blog/custom-apps-and-rippling-data-cloud),
[Scheduling custom fields](https://developer.rippling.com/documentation/rest-api/guides/scheduling),
[Research note](../research/rippling-platform-extensibility.md).

Industry vocabulary can guide entity definitions. It cannot establish a
carrier's deployed schema or transaction recovery guarantees.
[Airline research note](../research/airline-contract-extensibility.md).

## Proposed architecture

```mermaid
flowchart LR
  P[Customer backend systems] --> A[Reusable observation adapters]
  S[Simulator and controlled provider] --> A
  A --> C[Canonical facts and relationships]
  C --> V[Authorized screen projections]
  M[Published tenant metadata] --> A
  M --> V
  V --> U[One operational workstation]
  U --> Q[Typed operational commands]
  Q --> G[Grants, policy, capability and recovery checks]
  G --> W[Command adapters]
  W --> P
  W --> S
  W --> R[Correlated operation receipts]
  R --> V
```

These are modules inside the existing executable monorepo. They do not require
separate deployments, a broker, a graph database, Salesforce, Rippling, or a new
hosting platform. Workstation and AI clients use the same authorized interface.

The [SaaS adapter operating model](saas-adapter-operating-model.md) defines the
trusted adapter catalog, tenant installations and verified backend environments,
managed onboarding, unlike feed guarantees, linked-source identity, quotas,
schema drift, upgrades and closing. It is part of this proposal, not a claim
that those capabilities are already implemented. It inherits the accepted SaaS
synchronization/cutover requirements and supplies the configuration journey.

A customer selects an approved release, establishes its account/environment,
configures supported fields and typed mappings, previews authorized data, and
publishes an eligible read-only installation. Individual writes require their
account-specific acceptance. Supported optional fields and layouts need no
customer-specific workstation branch. New protocols, authentication behavior
or business semantics remain adapter engineering with conformance.

## Field categories

| Category | Owned by | Examples | Evolution rule |
| --- | --- | --- | --- |
| Essential operational model | Platform | Stable tenant/source identity, dated operating leg, passenger-leg relationships, acceptance versus boarding, authoritative receipts | Preserve meaning; evolve through compatible versions and reviewed migrations |
| Optional standard attributes | Platform feature packs | Loyalty membership, special-service requests, document-check observations, ancillary detail | Enable only where established source facts and capability contracts exist |
| Customer attributes | Tenant installation | Handling contract reference, assistance case owner, local handoff desk | Register typed, qualified fields; publish a new metadata revision |
| Private provider evidence | Adapter and server | Host status codes, original payload fragments, opaque concurrency tokens | Map explicitly; keep protected diagnostic evidence separate from the UI |

Essential does not mean every provider must supply every value. Every view needs
identity, scope and evidence of availability. Each action requires its own
minimum established facts. A flight-only feed may support flight display and
training without passenger names, acceptance, boarding, or transaction access.
Missing ticket information is not an invalid ticket; ticketless entitlement
does not acquire fabricated coupon fields.

| Capability | Minimum usable evidence | Missing evidence behavior |
| --- | --- | --- |
| Display a flight observation | Source-scoped record identity, authorized scope, provenance and available facts | Keep it displayable as an attributed observation; mark an incomplete dated operating subject unresolved |
| Search or display a passenger collection | Authorized passenger/relationship identities and explicit coverage/completeness evidence | Show available records with a partial/unknown coverage marker; no authoritative whole-party count or select-all claim |
| Execute a passenger action | Established passenger-leg/segment/operating target, designated authorized owner, mandatory action inputs, supported preconditions and recovery behavior | Explain unavailable inputs or unsupported guarantees; do not issue the write |

An unavailable provider timestamp remains unavailable. Local ingestion time
reports when we received data; it does not prove upstream business freshness.
Each action's freshness policy must use the established provider guarantees.
Collection coverage/completeness is separate from field availability. An
incomplete snapshot, paged itinerary or partial party search cannot establish
that an absent passenger does not exist. Counts identify whether they describe
complete authoritative coverage or only the observed subset.

A standard field has one documented semantic meaning. A customer field cannot
reuse its ID, redefine it, change its permission, or become its authority.
Customer labels and translations may vary while immutable field IDs remain.
A ground-handler tenant can serve several airlines; it must not obtain one
carrier's extension values or permissions through another carrier's layout.

## Proposed v1 freeze

The following are sections of one contract bundle, not new processes or
independently deployed products. Their precise runtime schemas are follow-up
work. Existing routes and baseline contracts remain supported during migration.

| Contract | Stable content to define | Deliberate extension point |
| --- | --- | --- |
| Canonical entities and observations | Identity, typed entity relationships, operating subject, explicit fact state, source attribution and timestamps | Optional standard packs and registered extension fields |
| Operational requests and receipts | Operation/item identity, exact targets, current authority, pinned destination/versions, preconditions, lifecycle and evidence | Versioned command-specific input schemas and provider reason mappings |
| Adapter manifest and conformance | Supported reads/fields/actions, auth, mapping, freshness, snapshot/change/deletion semantics, concurrency and recovery limits | Reusable vendor/protocol adapters with per-account configuration |
| Field definitions and values | Immutable field ID, target type, datatype, constraints, ownership, scope, permissions, availability and provenance | Tenant field definitions under approved entity types |
| Screen projections and metadata | Authorized core data, selected extension values, ordered sections/columns, available actions and explanations | Layouts and type-aware widgets from a controlled catalog |
| Publication and delivery | Effective configuration revision/hash, dependencies, compatible versions, draft validation, activation and view invalidation | Additive configurations; explicit migrations for incompatible changes |

Local entity revisions and delivery cursors are ours. Upstream revisions,
ETags, sequence numbers, timestamps and idempotency tokens follow the provider's
actual contract and may be absent. The canonical interface must represent that
absence. An integer local revision cannot pretend to lock a remote host.

## Customer field registry

Separate field definitions from values. A definition includes:

- Immutable field ID and namespace; entity type; installed tenant and optional airline/workspace applicability.
- Declared datatype, bounds, null/unset rules, allowed values, units and precision where relevant.
- Label, help text, translations and permitted display widgets.
- Data owner: provider observation, authorized local contribution, or derived value.
- Explicit read, write, search, export and AI/tool visibility requirements.
- Source mapping or local mutation interface; transformation/rule version; freshness and retention classification.
- Definition version and dependencies; draft, published, deprecated or retired status.

Start with text, boolean, integer, decimal/measurement, date, instant, enum and
approved entity references. Bound string lengths and collections. New independent
objects, arbitrary nested structures and executable formulas need a concrete
follow-up use case. Repeated business records should become governed related
entities rather than unbounded arrays inside a field.

Illustrative field definition; this is not an implemented API:

```json
{
  "fieldId": "customer.northstar.passengerLeg.handlingContract",
  "entityType": "passengerLeg",
  "definitionVersion": 1,
  "type": "string",
  "maxLength": 80,
  "label": "Handling contract",
  "owner": "provider-observation",
  "requiredForDisplay": false,
  "readRequirement": "handling.contract.read",
  "editable": false,
  "sourceMappingId": "northstar-dcs/handling-contract@1"
}
```

This field becomes a column or detail card through a layout that references its
ID. Another tenant can have an assistance case owner with a different field ID
and an entity-reference type. Neither change needs a customer-specific React
screen or a new core entity column.

A requested capability string is not a grant. Installation binds it to actual
server-held permissions and approved mapping ownership. Customer metadata can
narrow access; it cannot create upstream authorization.

Schema administration, permission administration, operational field editing
and preview data access are separate capabilities. Tenant-scoped extension
permission definitions use controlled registration and delegation limits;
all referenced permission IDs must resolve before publication. Registration
does not grant access. A role preview uses synthetic/masked fixtures or data
the previewer is separately authorized to inspect. Administration cannot
impersonate broader passenger-data authority.

Provider-owned facts remain shared across overlapping authorized workspaces.
Workspace applicability filters those facts; it does not create alternate
copies or owners. A local contribution declares tenant-shared or workspace-local
scope explicitly. Synthetic values also include run identity/generation, so
two private demos with identical fixture IDs cannot share customer-field values.
Reset creates a new synthetic value scope. Shared local contributions use the
same conflict and receipt rules at every authorized desk.

## Value, reference and local-edit semantics

Value presence, source support, applicability, authorization and freshness are
separate dimensions. For an authorized field, distinguish a known value, an
explicitly nullable value, a locally unset contribution, an unavailable source
value and an invalid/quarantined mapping. No inaccessible field definition or
value becomes visible through these states. Empty text, zero and false are
known values when the definition permits them.

Local mutation uses explicit `set` or `unset` operations. An omitted change
leaves the field unchanged. `set` with null is accepted only by a nullable
definition and records that defined null value; null is never implicit deletion.
`unset` removes a locally owned contribution, not the upstream entity or a
provider observation. Unauthorized or unknown write fields reject the request.
Local contributions commit all selected changes atomically or reject the local
edit; external passenger-party partial outcomes are a different contract.

Each local edit has an immutable operation ID, exact field/entity/scope inputs,
definition revision and expected contribution revision. Compare the expected
revision at commit. A conflicting edit rejects without replacing another
desk's work. Commit values, revision, audit, canonical receipt and delivery
frame atomically. An identical retry retrieves the original receipt; altered
reuse rejects. Revalidate current grants and active definitions before a new
commit. A lookup of historical receipts still uses current visibility rights.

Wire types are explicit. JSON integers stay within
`[-9007199254740991, 9007199254740991]`; larger integer quantities use a
declared canonical decimal-string type. Identifiers are opaque strings.
Exact decimals use canonical base-10 strings with declared precision/scale;
measurements include their declared unit, conversion and rounding policy.
Reject nonfinite values and out-of-range inputs. Display formatting does not
change stored meaning. JSON interoperability limits are described in
[RFC 8259, section 6](https://www.rfc-editor.org/rfc/rfc8259#section-6).

An instant is an RFC 3339 timestamp normalized to UTC with declared supported
precision. A calendar date uses `YYYY-MM-DD` and is not an instant. Preserve
the flight's business date and source time/zone interpretation separately.
Offsetless local timestamps require an established zone and an unambiguous
offset/interpretation; ambiguous or nonexistent civil times remain invalid or
unavailable. Do not guess from the server timezone or truncate extra precision
silently. The schema specifies supported ranges and exceptional-time behavior.
[RFC 3339](https://www.rfc-editor.org/rfc/rfc3339#section-5.6).

Reference definitions declare allowed entity kinds, identity scope, cardinality
and lifecycle policy. References use immutable typed identities, not display
labels. Collections are bounded and explicitly ordered or unordered. Validate
targets within current authorized scope; a hidden, missing or retired target
has an explicit authorized unavailable state rather than a fallback string
search. Never cascade-delete operational receipts or silently reassign a
reference after identifier reuse.

## Read and UI behavior

A screen requests the core fields it needs plus optional field IDs. The server
resolves installed definitions, source support, record scope and current grants.
It returns the effective schema/view revision, authorized metadata, selected
values, freshness and available actions. Restricted fields and metadata are
omitted consistently; layout hiding is not an access-control decision.

Available values distinguish known, not provided, unknown, and not applicable.
Null must have a defined meaning. False is a known boolean value, not the
default for a missing observation. Freshness is separate: a known value can
be stale. Missing required action inputs disable the action with an explanation;
missing optional fields do not make an otherwise usable screen fail.

Render flight headers, seat maps, scanner interactions, boarding controls,
pending receipts, exception recovery and closeout with purpose-built components.
Use metadata for optional columns, detail sections, filter controls and local
custom-field forms. Keep tenant/workspace identity, source freshness, pending
uncertainty and essential operational warnings visible.

Cache metadata by effective schema revision and authorized visibility scope.
A grant, source generation or relevant metadata change invalidates the previous
view/cursor and requires a fresh authorized snapshot. Never send all tenant
attributes and let the browser filter them. Field restrictions also apply to
SSE, search/sort/filter, exports, related labels, computed values and explanations.

Required and optional field masks have defined validation. Unsupported required
fields return a typed unavailable/incompatible result; optional unsupported fields
are omitted or described only where authorized. Invalid queries reject rather
than silently dropping a filter. The query contract declares its supported
operators, string collation, null/unavailable ordering and indexed-field limits.
Pagination uses a deterministic immutable-ID tie-breaker and one bounded local
read revision. Cursor identity binds tenant, scope, query, sort, authorized
generation and snapshot revision. Expired or invalidated revisions require a
fresh query; they do not continue over changing pages as if complete.
The local read revision does not claim a globally atomic upstream snapshot.

Clients declare supported contract versions and mandatory semantic/renderer
features. Serve a compatible projection or an explicit upgrade-required result.
Optional unsupported presentation may be omitted; unknown mandatory action
semantics fence affected writes. Snapshot data, authorized metadata and the
event-registration cursor refer to the same published revision/generation.
A revision barrier invalidates the old view before new-generation frames are
applied. Fetch/validate the replacement metadata and snapshot, then resume
delivery without a registration gap. Old-client receipt access remains through
its compatible, currently authorized representation.

## Mapping unlike backends

Use one adapter per established vendor/protocol family, with reusable connection
configuration and versioned mappings. A new customer's endpoints, credentials,
authorized account namespace, supported fields and vocabulary are installation
configuration within approved endpoint/authentication profiles and bounded typed
conversion choices. Establish backend environment identity separately from a
workspace label. A fundamentally different protocol or recovery behavior requires
adapter code and conformance, not a frontend branch. Pin the trusted release and
checkpoint format; the controlled provider's integer cursor is not a universal
source checkpoint.

For each mapped field, declare its canonical target or registered extension ID,
source path/type, conversion, units/time interpretation, enum/code mapping,
null rules, ownership and failure behavior. Unknown raw fields do not become
UI-visible automatically. An optional extension mapping failure can quarantine
that field while preserving separately validated core facts; a core identity
or required action-contract failure leaves the affected subject unready.

A projection can show facts from reservation, departure control, airport and
baggage systems together. Preserve authority for each fact and relationship.
Conflicting observations require declared ownership and visible disagreement;
do not merge arbitrary fields by arrival time. Observation and write ownership
can differ only under an explicit contract, with the distinction visible.
Cross-source joins require attributed identity assertions from explicit links
or approved authoritative crosswalks. Ambiguous matches stay unresolved. Each
action declares required source facts, identity bridges, coverage and freshness;
a healthy command connection cannot replace missing dependencies. Normalized
provider updates distinguish patches, scoped replacements, field withdrawal and
entity deletion. Their complete rules live in the companion operating model.

Generic local field editing applies only to locally owned contributions.
Editing a source-owned field requires a separately declared command, permission,
preconditions and correlated receipt. A generic metadata form cannot substitute
for check-in, boarding, ticketing, baggage or physical output.

Freshness cannot close a remote read-to-write race. Each action declares actual
upstream conditional-write tokens or provider conflict behavior. Revalidate
target applicability before dispatch. Unsupported remote concurrency must not
be represented as a lock established by a local view revision.

Rebooking, a split PNR or a replaced operating subject needs explicit attributed
lineage between old and new identities. Never infer continuity from names,
locators or matching current state. Queued old-target work is revalidated;
a changed journey requires a new linked intent. Already dispatched work is
reconciled against its original subject. Incomplete refresh absence does not
withdraw an entity. An authoritative tombstone removes current availability
while preserving original target evidence, receipts and recovery references.
A reused external identifier belongs to a new incarnation only through the
provider's declared identity/reset contract; it cannot inherit old operations.

## Passenger party outcomes

Define a request with a parent operation ID and an immutable item ID for each
passenger-leg/action target. Retain the selected party membership; do not infer
it later from a mutable PNR. Each item pins its subject, input, destination,
schema/mapping/policy/configuration versions and supported preconditions.

Each result carries the item's lifecycle, reason category, protected original
provider reason, confirmation evidence and recovery eligibility. Canonical
reason categories help the UI while an unmapped reason remains explicit.
Preserve provider-specific allowed detail under scoped, registered metadata.
A provider's acceptance or HTTP success does not establish completed boarding.

Example: one passenger confirms, one is rejected for a document requirement,
and one has an unknown result after a timeout. The UI shows all three. Aggregate
progress and aggregate outcome are separate. The request cannot be called fully
confirmed, rejected or safely complete while an item remains unresolved.

Correlation validates the original operation/item key, exact target and
immutable intent. Array position, names and matching current state are
insufficient evidence. Recovery queries unresolved original items or the
original batch when the provider offers only batch lookup. Known completed items
are not silently replayed. Provider manifests declare batch atomicity, item correlation,
idempotency scope/duration and lookup evidence. If a provider exposes only an
opaque batch acknowledgement without authoritative item outcomes, retain that
uncertainty. Do not invent per-passenger confirmation or emulate remote atomicity.
A later retry or split operation requires the provider's established rules and
explicit linkage to the original intent.
Corrected input for a rejected item creates a new explicitly linked intent and
idempotency identity. It cannot alter the old item's input under its original
key. If all items eventually resolve and include both confirmed and rejected
results, the parent outcome is mixed. An externally accepted item keeps the
parent pending until authoritative completion or failure is established.

Persist explicit provider submission groups: destination account/connection,
external batch or item key, immutable member/item mapping and deduplication
window. One logical party may span groups; it has no implied cross-provider
atomicity. Do not change membership under an existing external key or replay
beyond the provider's safe deduplication window without established recovery.

Stopping proven-unsent local dispatch, requesting remote cancellation and
compensating a completed effect are distinct actions. An in-flight cancellation
request or acknowledgement does not prove no original effect. Preserve late
confirmation and unresolved evidence. Supported compensation requires a new
authorized linked intent and its own receipt; unsupported cancellation or
compensation remains unavailable. These rules do not add those features to v1.

Keep historical request outcome separate from current operational state.
A later authoritative offload can change current boarding state without
erasing the earlier confirmed request. Contradictory or retracted confirmation
evidence requires attributable correction/adjudication under the provider's
contract. Retain the original evidence and correction lineage; arrival order
alone never decides which evidence is valid.

This schema and its controlled failure cases are local design/verification
work. Actual DCS reason codes, partial-effect evidence, permitted retry and
sandbox acceptance remain provider-specific prerequisites.

## Publication, compatibility and explainability

A customer installation combines the platform contract, installed standard
packs, tenant fields, adapter mappings, policies and layouts. Resolve them into
one immutable published revision with a deterministic effective-schema hash.
Precedence is explicit: tenant labels/layouts may override permitted presentation
defaults; metadata cannot override core semantic types, authority or permissions.
Reject conflicts and missing dependencies before activation.
Compare-and-swap against the expected active configuration revision. Publish
definitions, mappings, policies, layouts and the new generation atomically;
a stale concurrent publisher rejects and a failed activation preserves the
previous bundle. Configuration audit and delivery invalidation belong to that
same commit. Validation against a draft does not authorize activation after
its inputs or permissions change.

The normal add-field flow is draft, validate, map, preview representative records
and roles, check dependencies, publish, then refresh affected views. An optional
compatible addition needs configuration work. A changed datatype, unit, meaning,
requiredness, permission or removal requires migration/compatibility review.
Retain old definitions for historical receipts and audit. Rollback of metadata
does not reverse an external operation or destructive data conversion.
Stage converted values under their target definition revision without relabeling
unconverted old values. Declare migration activation criteria before running
backfill. Invalid optional values stay explicitly unavailable/quarantined;
required action fields stay unusable until their criteria pass. Progress and
authorized repair/reprocessing are resumable and audited. An interrupted
migration cannot publish a partially converted value as valid.

Published schemas are immutable; the next configuration creates a new version.
API version, field-schema revision, mapping version, source configuration,
policy version and view visibility generation have different jobs. A published
bundle records their dependencies. The server pins the relevant versions with
each intent and revalidates authorization/readiness after waits.
Every activation and rollback issues a fresh monotonic delivery/visibility
generation, including reactivation of identical metadata. A reused schema hash
does not revive an earlier cursor or cache. Pending intents retain their original
interpretation and destination. Incompatible configuration activation fences
affected work until it can be reconciled; it cannot reinterpret or reroute it.
Block affected write-ownership transfer while old effects remain unknown.
Allow unrelated capabilities/subjects to progress under their own valid
configuration. Retain the executable adapter/mapping interpretation, reason
mapping and original provider references needed for old-result recovery.
Unresolved recovery dependencies survive ordinary deprecation and retention.
Pin original destination/account identity and protected credential references,
not secret bytes. Rotation may resolve an approved credential for that same
account; it does not change routing. Recheck current integration authorization
and the recovery actor's grants before I/O. Revoked access remains fenced,
with visible uncertainty; it never retargets the original request or silently
reuses a revoked secret.

JSON Schema can validate closed core content with declared extension schemas.
Composition requires care: `additionalProperties: false` inside a base schema
does not automatically accept fields added by `allOf`; `unevaluatedProperties`
can account for evaluated subschemas. Use a bounded, resolved extension schema
rather than an unconstrained `Record<string, unknown>` escape hatch.
[JSON Schema object composition](https://json-schema.org/understanding-json-schema/reference/object).

Publish an OpenAPI description and runtime-validation schema from one reviewed
contract source in a later implementation slice. JSON Schema 2020-12 and
OpenAPI 3.1+ are candidates; choose a pinned dialect/version based on verified
tool support, not the claim that 3.1 is the latest specification.
[OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html),
[OpenAPI 3.2.0](https://spec.openapis.org/oas/v3.2.0.html).

Do not assume every added field is compatible: our existing closed validators
can reject it. Use compatible response projections/readers or a versioned
migration; never add newly mandatory fields to an existing request contract.
Provider response enums require a supported unknown representation.
[Compatibility guidance](https://google.aip.dev/180).

For an authorized user, explain a value with its source, mapping version,
observation/ingestion time and any derivation. Explain action availability with
capability, scope, grant, policy version, readiness and missing/stale evidence.
A rule trace records the evaluated rule, authorized inputs and matching clause.
Derived fields and explanations cannot reveal hidden dependencies. AI clients
receive the same model and traces; generated narrative does not grant authority.
By default, derived values and traces require access to their input fields and
traversed records. Only a separately approved safe aggregate contract can
relax that rule. Reject cyclic dependencies at publication. Apply the same
constraints to lookup labels, predicates, counts and filter results.

Extension values, schema/mapping artifacts and audit/evidence have explicit
retention classes and dependency rules. Distinguish user data export from a
recoverable backup. Backup manifests include tenant identity, schema dependencies
and interpretation artifact versions; secrets remain protected separately.
Restore validates those artifacts and current authorization, and refreshes
authoritative sources before dispatch. Missing dependencies fence affected
recovery. Tenant offboarding drains or explicitly resolves/transfers authorized
recovery responsibility; it cannot silently discard unknown effects. Retain
only the required historical data/evidence under the chosen retention policy,
rather than keeping every customer value indefinitely.

## Storage and query plan

Keep core identity, relationships, commands and invariants in established typed
storage. Store tenant field definitions separately and extension values as
validated, bounded JSON associated with their entity and schema revision.
The current connected store already uses JSON record values; this proposal
does not require replacing the simulator's store.
Definition, value, relationship, index and cache identity includes the tenant.
Resolve each lookup from authenticated tenant context independently of a
supplied field or entity ID. Airline/workspace applicability constrains values
and relationship traversal as well as presentation.

Index core identifiers and proven hot filters. Add approved typed indexes for
extension fields only when query needs justify them. A field's registry flags
govern whether it may be searched, sorted or aggregated. Compile a small typed
filter language server-side; do not accept SQL, scripts or arbitrary traversal.
Bound metadata, value size, filter work and related-record fan-out.
The executable freeze must specify numerical request, field, collection, query,
page, metadata and retained-view budgets with typed limit/expiry errors.
Changing these defaults is a compatibility decision, not silent truncation.
SQLite supports JSON access and expression indexes, so the local single-writer
baseline can support a bounded first slice. This is not a measured performance
claim or an excuse to implement the separate PostgreSQL stage now.
[SQLite JSON](https://www.sqlite.org/json1.html),
[Expression indexes](https://www.sqlite.org/expridx.html).

## Delivery recommendation

1. Write the exact core, metadata, projection and party receipt schemas, examples and compatibility cases. Mark essential fields per capability, not globally per provider. No actual passenger writes are enabled.
2. Prove the design with two synthetic customers reusing one adapter release and two genuinely different independent provider protocols. Include opaque/absent checkpoints, weaker synchronization guarantees, ticketless entitlement, different optional fields, a local contribution, partial/unknown party outcomes, and a missing source fact. Renaming the same controlled payload is insufficient.
3. Add the registry, publication flow, mapping and extension UI inside the existing monorepo as one bounded vertical slice. Keep the tested operational shell and original demo behavior.
4. Extend governed related objects or derived rules when a concrete workflow needs them. Add real providers through approved account contracts and sandbox conformance.

Acceptance must cover HTTP/SSE/export field permissions, carrier/tenant scope,
old-client compatibility, invalid optional mappings versus invalid core identity,
metadata changes during a pending command, schema/grant cursor invalidation,
partial party recovery, one original effect, dependency/deprecation errors,
query bounds, original receipt interpretation and the packaged application.
Include colliding IDs across two tenants, carrier-restricted fields within a
ground-handler tenant, revocation after caching, restricted relationship labels,
and filters or aggregates that might expose a hidden value.
Include set/null/unset/omission, concurrent local edits and lost replies, exact
numeric/date/time encoding, dangling references, mutation between query pages,
simultaneous publishers, schema/event handoff for an old client, partial migration
repair, shared-workspace facts and isolated synthetic values, rebooking/withdrawal,
mixed provider groups, expired deduplication, cancellation/late evidence, revoked
integration access and missing restore artifacts.
Include the installation lifecycle and unlike-feed acceptance cases in the
[companion operating model](saas-adapter-operating-model.md#delivery-and-acceptance-seam).

## Freeze readiness

The second review closes the identified semantic gaps in this proposal.
The multi-provider review extends that work to the complete customer installation
and connector lifecycle. The
[SaaS design readiness record](../development/customer-contract-saas-readiness.md)
verifies the requirement-by-requirement disposition and worked failure cases.
The reviewed design is ready for an implementation specification. A wire-contract
freeze still requires concrete discriminated schemas, operation/item/group
state and transition tables, typed errors, explicit versions and budgets,
representative request/result/event examples, and compatibility/conformance
cases. Exact endpoint naming, indexes and renderer internals are implementation
choices. Actual provider guarantees remain external acceptance prerequisites.
See the [second review record](../development/customer-contract-proposal-review.md)
for scenarios, corrections and final reviewer dispositions.

The customer-facing proposition is one configurable operational workstation
with reusable backend adapters and visible evidence behind its decisions.
Customer-specific data and presentation become governed configuration.
Actual provider protocol work and new business semantics remain explicit
engineering work. These distinctions make the platform explainable and avoid
promising that every customization or integration is configuration-only.
