# Customer schema v1 executable contracts

This guide describes the implemented bounded contract surface. The
[requirements](../specifications/customer-schema-requirements.md),
[scope decision](../adr/0005-scope-customer-schema-extensions.md), and
[adapter operating model](../specifications/saas-adapter-operating-model.md)
explain its approved purpose. Generated artifacts describe wire structure.
They do not certify an actual airline integration or a production deployment.

## Source and artifacts

[customer-schema.ts](../../packages/contracts/src/customer-schema.ts) is the
shared runtime codec and TypeScript source. It reuses the established typed
source observations from [integrations.ts](../../packages/contracts/src/integrations.ts).
[The generator](../../scripts/generate-customer-contracts.ts) uses Zod 4's public
JSON Schema exporter. It bundles reusable definitions and parses every example
with the runtime codecs before writing any artifact.

| Artifact | Use |
| --- | --- |
| [schema.json](../specifications/contracts/customer-schema-v1/schema.json) | Draft 2020-12 collection; select the named contract under `$defs` |
| [openapi.json](../specifications/contracts/customer-schema-v1/openapi.json) | OpenAPI 3.1 routes, admin contracts, read selections, edits, receipts and controlled parties |
| [examples.json](../specifications/contracts/customer-schema-v1/examples.json) | Synthetic requests, projections, receipts, field states, admin responses and parsed events |
| [events.sse](../specifications/contracts/customer-schema-v1/events.sse) | Executable examples rendered as SSE frames |

Generate and check reproducibility with Node 24.18.1:

```sh
node --import tsx scripts/generate-customer-contracts.ts
node --import tsx scripts/generate-customer-contracts.ts --check
node --import tsx --test tests/api/customer-contract-generation.test.ts tests/api/customer-schema-codecs.test.ts
pnpm typecheck
```

The focused generator test rejects invalid examples before publishing files,
checks every bundled reference, and verifies deterministic output. Generated
files are reviewed artifacts. Change the codec and regenerate them together.
Do not hand-edit a generated schema to introduce a second contract source.

JSON Schema captures strict properties, discriminators and structural bounds.
It does not fully express Zod cross-field refinements or server-held rules.
Examples passing their codecs prove structural and codec consistency. They do
not prove current permissions, reference existence, publication compatibility,
provider eligibility, or durable recovery. Those require public API acceptance.

## Identity, optional facts and ownership

Canonical records distinguish passenger, reservation membership, passenger leg,
dated flight leg, codeshare, itinerary segment, entitlement, acceptance, seat,
document, output, bag, loading, boarding and closeout. Names, adult status and
ticket coupons are not universal identity defaults. A gate-only flight fact
does not acquire absent operational metadata. References retain tenant,
namespace, target kind and ID; labels never substitute for identity.

Provider observations, local contributions and approved derived fields remain
separate. A local edit cannot mutate a provider record. Provenance records
ingestion separately from available upstream revision/time/checkpoint metadata.
Snapshot-only inventories publish complete replacements without claiming
upstream ordering or replay. `sourceMetadata` marks missing upstream facts;
canonical provenance omits their unavailable values. Coverage and source
freshness remain distinct from optional field availability.

Snapshot-only connection previews return `checkpoint: null` and the actual
opaque `publicationId`, including empty complete inventories. That identity
does not imply ordering or replay. Required legacy record slots retain their
explicit metadata availability flags; canonical conversion omits unavailable
upstream values.

An identity-derived value carries `derivation` with its approved dependency's
field ID and definition revision. It retains derived ownership and carries
neither copied provider provenance nor local contribution attribution. The
server checks current rights recursively against the published or previewed
bundle. Explicit field masks do not expand to dependency metadata; the codec
checks its revision when that metadata is also projected. A declared dependency
does not itself grant access to that dependency's value or label.
Identity derivation preserves an unset local input as unset. That is an absence
observation with lineage, not a write to the derived field. Provider fields
cannot be unset; local edit admission still requires local ownership.

| Field state | Meaning |
| --- | --- |
| `known` | Typed value; empty text, false and zero remain values when permitted |
| `null` | Explicit defined null, allowed only by a nullable definition |
| `unset` | No local contribution; distinct from deletion of the entity |
| `unavailable` | Attributed missing, unknown, inapplicable, unsupported or unavailable target |
| `quarantined` | Mapping failed its declared contract; invalid input is not promoted to known |

Omitted edit changes leave fields untouched. `set` accepts known or null;
`unset` explicitly removes a local contribution. Definitions retain stable
tenant-qualified field IDs. Publication rejects changed meaning, type,
nullability, owner or contribution scope under a retained ID, including an ID
removed from an earlier release. Labels and access changes need advancing
definition revisions. Existing values are not silently converted.

Text, boolean, safe integer, exact decimal, measurement, date, UTC instant,
enum and singular typed references are supported. Decimals are canonical exact
strings, not binary floating-point JSON numbers. Measurements name their unit;
implicit conversion and rounding are disabled. Dates are calendar dates.
Instants use UTC with three fractional digits. The source bridge normalizes
valid supported source timestamps without inventing unavailable times.

## Publication, permissions and local capture

An installation binds schema publication to a tenant, account namespace and
environment. Synthetic contributions additionally bind run identity and reset
generation. Context returns the selected installation and may list other
authorized installations. Selecting one does not expand source access.

Schema grants bind tenant, workspace, actor, installation and environment. Grant
and revocation routes affect the selected `namespace`. Synthetic runs share the
stable simulator installation grant; their values retain separate run/reset
identity. Existing broad `customer_schema_grants` rows remain stored for audit
but confer no authority. After upgrading an existing database, an administrator
must explicitly grant rights for each selected installation. No automatic
sandbox-to-production grant migration occurs.

Administration registers customer rights, grants scoped access, saves drafts,
previews and publishes. Administration alone grants no preview or operational
write authority. Field read, write, search, export and AI rights are checked
independently. Built-in `schema.preview`, `staff.reference.read` and
`source.actions.approve` retain separate purposes. A display layout or form
does not establish field security. Staff labels and local actor attribution
remain filtered; an omitted actor does not erase contribution time/revision.

The workstation permission editor retains unsaved choices through same-context
access refreshes. Actor, installation or workspace changes reset that draft.
Current access still controls previews, live views and saves independently.

Publication compares `expectedActiveRevision`, validates the complete bundle
and atomically publishes a new immutable revision/generation/hash. A stale
comparison fails `SCHEMA_PUBLICATION_CONFLICT`. Invalid or conflicting drafts
cannot replace the active release. Draft preview requires current preview and
field rights; publication never expands those rights.
Empty airline or station applicability means unrestricted applicability and
requires wildcard administration authority. Visible metadata requires a common
intersection of field applicability, schema grant and current operational scope.
Form and layout IDs are unique within a bundle. Reintroducing a removed field
cannot lower its retained definition revision in that installation. An unchanged
latest definition may return. A changed label or access policy advances its
definition revision. Explicit mapping connection dependencies must resolve in
the selected verified namespace and environment before draft, preview or publish.

A local edit pins schema revision, definition revisions, entity, installation,
environment and contribution scope. `expectedContributionRevision` is an
optimistic concurrency check. Mixed tenant/workspace fields use their separate
projection revisions and separate edits. The transaction commits values,
attribution, audit and receipt together. An identical operation ID/envelope
retry recovers its saved receipt; altered reuse fails `OPERATION_ID_REUSED`.
Receipt interpretation stays pinned to its original release. Recovery enforces
the active field's access and applicability, or its latest retained published
definition in the same installation after removal. Removing a field cannot
restore an older permission policy. Current grants, entity scope and reference
visibility still apply.
A lost HTTP reply is not evidence of failure. Receipt lookup still requires
the original authorized actor/context and currently visible fields.
The workstation retains an unresolved original envelope through access changes
and reloads. Another save cannot overwrite it. Blank integer input is invalid;
explicit zero, false and permitted empty text retain their meanings.

Only a save naming a configured form can return `capture.status: complete`.
The server validates its authorized required fields against the resulting
contributions. A partial patch omits that completion claim. Restricted required
inputs cannot be bypassed. Customer capture requirements do not become
check-in or boarding preconditions in this release.

When a configured form has a visible field but restricted required inputs, the
projection may include `unavailableForms` with only form ID, entity kind, safe
form label and `CAPTURE_UNAVAILABLE`. It omits hidden field identities, labels
and required counts. Fully invisible forms are omitted. The server establishes
that the form has a currently visible configured field; a generic explanation
cannot make the form available or claim successful capture.

| Transition | Required evidence | Result |
| --- | --- | --- |
| Definition input → saved draft | Valid bundle, current metadata administration and draft revision | Saved draft; active revision unchanged |
| Draft/bundle → new active release | Current authority, dependencies and matching expected-active revision | Atomic immutable release and new generation |
| Local edit → committed receipt | Current field/reference rights, original scope, active definitions and expected contribution revision | Atomic values, attribution and one receipt |
| Lost edit reply → original receipt | Identical actor/operation/envelope and currently authorized original context | Same committed receipt; no second revision |
| Invalid/conflicting edit → HTTP error | Failed validation or concurrency check | No partial contribution and no capture completion |

## Reads, queries and events

Reader negotiation supports contract version 1 and the named features
`typed-fields-v1`, `local-capture-v1`, and `references-v1`. Positive future
versions are structurally legal reader declarations; unsupported required
versions/features fail `SCHEMA_UPGRADE_REQUIRED`. Snapshot selections may omit
the reader for legacy v1 compatibility. Query requests declare it explicitly.

Required query fields must exist in the authorized view. Optional masked fields
can be absent. Filtering/sorting also require search rights and cannot reveal
restricted values indirectly. Prefix filters apply only to text; reference,
boolean and enum fields do not support ordered comparisons. Exact decimals
compare without floating-point conversion. Sorting uses known, null, unset,
then other unavailable states for ascending order, reverses for descending
order, and breaks ties by immutable record ID. Text uses deterministic JavaScript
string comparison rather than a customer locale collation.

`GET /customer-schema/field-catalog` returns up to 200 authorized definitions and
their permitted layouts/forms. It returns no operational records or values and
makes no provider call. It requires current preview and field rights. The
workstation uses this catalog to select later fields and record kinds, then reads
values through a mask of at most 20 fields. Filters and sorts share that budget.

Pages bind query, current visibility and schema/source/contribution view
revision. Page cursors expire after 60 seconds; at most 100 saved pages per
tenant remain. A changed view returns `VIEW_REPLACEMENT_REQUIRED`, not a page
from another context. `nextCursor` is distinct from the projection's event view
cursor. This local read revision does not claim a globally atomic upstream
snapshot across unrelated providers.

SSE carries a full authorized `snapshot`, or `replacement` when the view changes.
A reconnect with a different prior view ID receives an explicit replacement.
Its event ID equals the projection cursor. It is not upstream replay or an
event-history cursor. Grant/context invalidation sends
`context: {code: VIEW_REPLACEMENT_REQUIRED}` and closes the stream. Reconnect
fetches a fresh authorized view. Heartbeats carry no authority; backpressure
closes the stream. Export GET accepts the same fields/cursor/reader selection;
export/tool POST accept either a query or snapshot selection and enforce their
separate export/AI rights.

## Controlled party lifecycle

Party requests preserve immutable item IDs, passenger-leg IDs and expected
revisions. `checkIn` item input is empty; `board` input names the operating leg.
Provider groups pin original destination, item membership, external key and
schema/mapping/policy/configuration interpretation before I/O.

| Item state | Interpretation |
| --- | --- |
| `localaccepted` | Durable local admission; no remote success claim |
| `dispatched` | Submission attempted; original result still needed |
| `externallyaccepted` | Provider accepted work; final per-item effect unresolved |
| `confirmed` | Correlated original evidence proves the requested effect |
| `rejected` | Definitive rejection; it does not discard other items' outcomes |
| `unknown` | Effect unresolved; recovery uses original lookup and target |

Only all-terminal items produce `finished`/`resolved`. A confirmed/rejected mix
returns `mixed`; any unresolved item retains `pending`. A timeout or lost reply
cannot become success or a new destination retry. Recovery verifies original
operation/item/target/action evidence before changing outcomes. Corrected input
requires a new operation identity. This surface adds no generic compensation
or reversal command.

| Transition | Guard |
| --- | --- |
| `localaccepted` → `dispatched` | Durable original route; quota, authority, ownership and mandatory facts checked immediately before command I/O |
| `dispatched` → `externallyaccepted`, `confirmed`, `rejected` or `unknown` | Valid original-key per-item result; absent/ambiguous evidence stays unknown |
| Unresolved item → `confirmed` or `rejected` | Correlated original lookup result; terminal siblings remain unchanged |
| Restarted unresolved item → `unknown` | Durable recovery fence; original destination retained |
| Proven unsent deferred work → `localaccepted` | Definitive original absence plus not-sent admission; positive I/O evidence forbids this reset |
| All items terminal → parent `finished`/`resolved` | Every original item confirmed or rejected; mixed outcomes remain mixed |

Connected controlled check-in/boarding requires explicit action approval,
current operational grants, source capability ownership, current core facts
and adapter readiness. Controlled actions require at least three provider
requests per minute for refresh, lookup and submission. An observation-only
adapter exposes no passenger write capability. Synthetic runs retain simulator
command authority rather than sending an external action.
Mandatory facts identify the same traveller, itinerary, entitlement and dated
operating flight. Acceptance must belong to that passenger leg and scope. New
requests cannot repeat acceptance or boarding already established by authoritative
facts. The independent provider checks these preconditions at admission and
again before delayed pending completion. Changed, missing, deleted or mismatched
mandatory facts reject that original item without an effect. Healthy siblings
and their original receipts retain their own outcomes. Original receipt
recovery remains available after its own effect appears in current observations.
An absence response cannot carry a request hash or item results. Contradictory
lookup evidence cannot clear a durable recovery fence. Action approval uses the
target connection's environment grant.

## Budgets and supported boundaries

| Surface | Bound |
| --- | --- |
| Definitions / mappings per bundle | 200 / 200 |
| Draft / preview / publication JSON body | 2,097,152 UTF-8 bytes |
| Authorized metadata catalog / value mask | 200 definitions / 20 fields |
| Forms / layouts / pack declarations | 20 each |
| Text value / identifier | 4,096 characters / 160 characters |
| Decimal precision / scale | 38 / 18 maximum |
| Enum codes / reference cardinality | 100 / one |
| Changes per local edit | 50 |
| Party items / provider groups | 100 / 20 |
| Query rows / complete mask / filters / sorts | 100 / 20 / 5 / 3 |
| Cursor | 4,096 UTF-8 bytes, plus runtime context/format checks |
| Reader versions / features | 10 / 20 |
| Staff target results / authorized installations | 100 / 50 |
| Grant rights / airline and station scope entries | 200 / 50 each |

These are schema ceilings, not guarantees that every structurally legal
combination is supported. Current publication accepts no optional pack
installation, one flat approved source-attribute selector per mapping, and
only an approved single-dependency identity derivation. The selector codec's
eight-part ceiling does not enable nested paths. No arbitrary scripts,
unregistered objects, provider reference conversion or customer action gates
are enabled. Exact JSON transport limits and aggregate provider budgets remain
the service's additional admission checks.

HTTP errors use the actual envelope `{error:{code,message,context?}}`. Common
session, Origin/CSRF, membership, visibility, validation, conflict, cursor,
quota and provider errors share it. The schema-domain error catalog supplements
that envelope; it is not a promise that every HTTP code is from that enum.
Status alone never establishes a remote effect or retry safety. Clients recover
an immutable request through its original receipt and current readiness.

The independent controlled HTTP provider and weaker snapshot inventory prove
local adapter and lifecycle conformance. Actual airline/DCS schema mapping,
eligibility, passenger transactions, credentials and provider acceptance remain
external gates. PostgreSQL and multi-instance deployment acceptance remain
separate external work. Generated artifacts do not remove either gate.
