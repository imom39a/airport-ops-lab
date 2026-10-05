# Canonical airline contracts and customer extensions

Date: 2026-10-05. Status: research and proposed contract boundary.
Code inspected: `e40a9d0`. This note does not change code, the specification, or
the source captures. It does not claim airline compatibility or certification.

## Recommendation

We can freeze our own versioned product contract before connecting a customer.
Freeze the meaning of identities, operational facts, authority, commands,
receipts, uncertainty, and visibility. Keep provider protocols behind adapters.
Allow governed customer fields without allowing those fields to redefine core
meaning or bypass core rules. A stable contract has a compatibility policy; it
does not promise that no future version will ever be needed.

Story 59 contains two different deliveries. **Our per-passenger request/result
schema, rejection presentation, and controlled partial/unknown conformance are
locally definable work.** Actual provider reasons, party atomicity, concurrency,
idempotency, and authoritative recovery mapping require acceptance against the
named provider. An external compatibility gate does not prevent canonical
contract design. The current audit labels the whole story external-gated, while
the current connected command is only `setGate`. The split proposed here is more
precise; it is not an implementation-completion claim.
[Story 59 and lifecycle decisions](../specifications/airline-operations-saas.md),
[current audit](../development/saas-story-audit.md),
[connected command and receipt](../../packages/contracts/src/integrations.ts).

## Evidence and limits

### Current project facts

- The connected model separates operating legs, codeshares, reservations,
  itinerary segments, entitlements, passenger legs, acceptance, seats, documents,
  output, bags, loading, boarding, and closeout. Runtime adapter validation uses
  strict schemas for each kind. The outer source `data` and public
  `ConnectedRecord.data` remain generic records; the public type is not yet a
  fully discriminated, versioned canonical frontend schema. There is no
  registered customer-extension envelope.
  [Source contracts, lines 3–65 and 100–118](../../packages/contracts/src/integrations.ts).
- Missing optional flight facts remain absent. Ticketless entitlement is
  explicit and rejects invented ticket/coupon fields. A reservation, usable
  entitlement, accepted passenger, issued document, printer acknowledgement,
  loaded bag, and boarded passenger are separate facts.
  [Per-kind schemas, lines 34–62](../../packages/contracts/src/integrations.ts),
  [partial-fact and ticketless proofs](../../tests/api/saas-source-contracts.test.ts).
- The sole registered adapter is `controlled-http`. Its manifest declares
  read kinds, field groups, the gate action, synchronization, recovery, versions,
  and rate requirements. Mapping 2 converts provider `gateCode` to canonical
  `gate`. This demonstrates an adapter seam; it does not demonstrate unlike
  commercial backend protocols or arbitrary field ownership within one record.
  [Adapter registry](../../apps/service/src/integrations/adapters/index.ts),
  [controlled mapping](../../apps/service/src/integrations/adapters/controlled-http.ts).
- Connected commands and receipts address one gate target. There is no connected
  passenger-party command or receipt with child outcomes. The simulator has a
  separate, explicitly synthetic contract and per-passenger `checkIn` command;
  removing its synthetic marker would not create a live DCS contract.
  [Connected contracts, lines 84–132](../../packages/contracts/src/integrations.ts),
  [synthetic contracts](../../packages/contracts/src/index.ts).
- The runtime already pins original destinations, checks grants and scoped
  ownership, distinguishes dispatch from completion, fences stale readiness,
  validates positive and negative result correlation, and preserves unresolved
  recovery through cutover and restart. Those invariants should be inherited by
  new commands, rather than separately reimplemented by every customer.
  [Runtime](../../apps/service/src/integrations/runtime.ts),
  [recovery evidence](../../tests/api/saas-source-recovery-evidence.test.ts),
  [result correlation](../../tests/api/saas-result-correlation.test.ts),
  [ADR 0004](../adr/0004-tenant-scoped-operational-providers.md).

The controlled wire requires an integer provider revision and occurrence time.
Those requirements cannot be advertised as universal airline requirements.
The approved specification already says missing provider metadata stays
unavailable and adapters document their own ordering/recovery guarantees.
An eventual canonical envelope should distinguish a required **local view
version and receipt time** from optional **actual provider revision and source
occurrence time**. It must not manufacture a source revision that appears usable
as an upstream concurrency token.
[Controlled envelope](../../packages/contracts/src/integrations.ts),
[observation and synchronization decisions](../specifications/airline-operations-saas.md).

### Source-capture claims

The knowledge-transfer capture describes cached reads and a separate SOA update
path on pages 16–17. Pages 45–48 describe passenger selection inside a PNR,
travel-document alerts, separate servicing tabs, and restrictions on partner
airline seat servicing. Screenshot `082.jpg` was inspected: it shows separate
passenger rows and document alerts. It does not establish party transaction
atomicity, idempotency, or per-item recovery. The notebook distinguishes operating
and marketing carriers and discusses missing check-in records and ticketless
carriers. These are reference claims, not verified customer API guarantees.
[KT pages 16](../../context/source-captures/knowledge-transfer-2026-10-04/pages/016.txt),
[17](../../context/source-captures/knowledge-transfer-2026-10-04/pages/017.txt),
[45](../../context/source-captures/knowledge-transfer-2026-10-04/pages/045.txt),
[46](../../context/source-captures/knowledge-transfer-2026-10-04/pages/046.txt),
[48](../../context/source-captures/knowledge-transfer-2026-10-04/pages/048.txt),
[notebook capture](../../context/source-captures/notebook-2026-10-04/all-pages.txt).
Screenshots remain unchanged and local.

### Primary airline guidance

| Source | Supported conclusion | Boundary |
| --- | --- | --- |
| [IATA AIDM](https://www.iata.org/aidm) | AIDM supplies industry vocabulary, definitions, relationships, and business requirements for messaging. | Use it to review semantic consistency. Our present schema has not been shown to be an exact AIDM derivation. |
| [Open Air JSON Library Consumption Guide, sections 4.1.1–4.1.3](https://standards.atlassian.net/wiki/spaces/AIDM/pages/1466761217) | The guide permits schema reuse, specified subsets/restrictions, and extensions. Certification-oriented extensions must be marked `x-iata-experimental`; required properties are preserved and the library release is identified. | This supports governed extensions. It does not endorse silently weakening inherited requirements. Our product extension namespace is a separate design proposal. |
| [Open Air certification](https://standards.atlassian.net/wiki/spaces/AIDM/pages/1478197249/IATA%2BOpen%2BAir%2BAPI%2BCertification) | The published framework assesses OpenAPI documentation, specification requirements, and derivation from the JSON library at different levels. | Specification certification does not by itself establish our customer's authorization, effect correlation, or safe retry behavior. That is an engineering inference about a separate acceptance responsibility. |
| [IATA AIRIMP](https://www.iata.org/en/publications/manuals/airline-industry-reservations-interline-message-procedures-airimp/) | AIRIMP covers passenger reservation interline communications, procedures, codes, and exceptional messages. | The public overview is not a full carrier transaction schema or recovery contract. The commercial manual was not obtained. |
| [ICAO API/PNR guidance](https://www.icao.int/facilitation-programmes/api-guidelines-and-pnr-reporting-standards) | PNR originates in booking; advance passenger information originates during check-in. PNR can be sparse, inaccurate, and sensitive. PNRGOV concerns reporting to governments. | Do not assume every PNR contains all DCS facts or treat a reporting standard as permission to check in passengers. |
| [IATA AIDX](https://www.iata.org/en/publications/info-data-exchange/) | AIDX exchanges operational flight data, including identification, codeshares, times, resources, and statistics. | A flight feed's counts do not provide passenger transaction or boarding authority. |
| [Sabre DCCI Check In, documented version 26.08.01](https://developer.sabre.com/rest-api/dcci-api-check-in/26.08.01/_attachments/spec.yml) | The documented check-in service may issue a boarding pass or place a passenger on a priority list; eligible connecting segments may be checked in. Boarding-pass retrieval/reprint and offload are separate operations. | This is concrete provider semantic guidance. The accessible documentation reviewed here does not establish a universal party atomicity or idempotent retry guarantee. |

Public documentation was accessed on 2026-10-05. Some IATA material has access
restrictions. This research did not obtain private carrier schemas, credentials,
commercial standards packages, or sandbox transaction access. No certification
claim follows from adopting similar vocabulary.

## Proposed minimal contract surface

Maintain five product surfaces. Generate runtime validation, OpenAPI/JSON Schema,
and frontend types from the same owned definitions when this proposal is
implemented.

1. **Context and identity.** Authenticated tenant/workspace/mode, dated operating
   subject, canonical entity identity, source namespace, relationships, grant
   visibility, and active generation. PNR locator and flight number are display
   or scoped source identifiers, never global keys. Cross-source identity bridges
   require reviewed mappings. A record cannot select a tenant through its data.
2. **Typed observations.** Small per-kind schemas for the existing separated
   business facts. Provenance records actual source metadata and local ingestion
   metadata separately. Availability distinguishes known, unavailable, and
   unsupported facts; absence never means false, zero, or completed. A complete
   passenger list needs an explicit completeness contract.
3. **Capability and policy description.** Declared reads/actions, supported
   versions, required facts, scope, freshness, source owner, unavailable reason,
   recovery support, and versioned policy. UI controls derive from this surface.
   A customer can add restrictions; only an explicit core-policy change can
   change an inherited rule.
4. **Typed command intent.** Stable operation identity, action discriminator,
   exact targets, local view/generation preconditions, validated parameters, and
   any registered extension inputs. The server pins owner, provider targets,
   adapter/mapping/policy/extension versions, canonical request hash, and actual
   provider preconditions. Local expected versions do not pretend to lock an
   upstream record.
5. **Receipts and authorized delivery.** Item-level evidence, reasons, attempts,
   uncertainty, original-route lookup, aggregate progress/outcome, and current
   visibility-bound snapshots/SSE. Receipts describe supported facts. An HTTP
   acknowledgement or `externallyaccepted` item is not completed check-in.

These are product contracts. An adapter can consume SOAP, XML, JSON, files,
polling, or events if its actual approved contract supports the required
semantics. It may implement reads without writes. It must declare weaker
guarantees or unavailable actions rather than copy the controlled provider's
protocol assumptions into a new backend.

## Four field boundaries

| Layer | Example | Validation and ownership |
| --- | --- | --- |
| Required canonical core | Passenger-leg target and operating-leg relationship; receipt item identity; acceptance distinct from boarding | Product-owned meaning and invariants. A tenant cannot shadow or remove them. Require facts needed to interpret a particular kind/action, not every possible airline field on every record. |
| Optional shared canonical facts | Loyalty facts, SSRs, cabin, travel-document assessment, provider reason references | Add a typed shared field when several customers need the same semantics. Preserve missing/unavailable meaning and privacy scope. Review its standard definition and the supported standard release where applicable. |
| Registered tenant extension | `customer.example/assistance-v1` with a typed escort reference or local service label | Tenant-scoped schema ID/version, applicable kinds/actions, bounds, labels, units, sensitivity, read/write grants, and designated source owner. Server registration controls interpretation. UI uses a safe typed renderer. |
| Private provider payload | Host transaction/session fields, raw status encodings, debug message, vendor structures | Adapter-private, bounded, access-controlled evidence. Do not expose arbitrary payloads to the frontend, exports, or agents. Promote only reviewed facts into canonical fields or registered extensions. |

Use an explicit `extensions` envelope keyed by registered schema identity.
Keep it separate from canonical `data`; do not add unrestricted extra properties
to every core object. An extension cannot overwrite `status`, IDs, provenance,
generation, target routing, or permission fields. Tenant A's extension registry
and values cannot become tenant B's metadata through a shared adapter. Reject
unregistered command fields. For optional read-only extension data, retain a
scoped diagnostic or omit the unsupported extension according to a declared
policy; do not reinterpret it as core truth.

New labels and form fields can be generic UI configuration. A field that changes
eligibility, allowed side effects, or mandatory provider parameters requires
reviewed server behavior and action-schema mapping. Arbitrary tenant JavaScript,
unvalidated JSON, and frontend-only eligibility rules are outside this proposal.
Default-deny extension visibility and bounded value sizes protect snapshots,
SSE, diagnostics, exports, and AI context. Raw provider evidence has a distinct
retention class and is never a convenient customer field store.

## Per-passenger party outcomes

The following is a proposed new receipt model, not the implemented `setGate`
receipt. A party request contains an immutable ordered selection of item IDs,
each bound to a passenger leg, action, and exact segment/operating target. Retain
the full selection even if the provider replies for only some passengers.
Correlation uses saved item/operation identity and target/intent evidence,
not array position, passenger name, or a matching final state. Store the actual
provider reference privately; expose safe canonical evidence references.

Each item retains delivery and resolution separately. Use the existing
`localaccepted`, `dispatched`, `externallyaccepted`, `confirmed`, `rejected`, and
`unknown` meanings. Include a scoped canonical reason category, safe authoritative
provider reason/code where supplied, mapped reason provenance/version, and
declared recovery options. Do not label a platform validation failure as an
airline rejection. An unsupported provider reason remains identifiable and
unmapped; do not fabricate a familiar canonical reason.

The parent summary needs separate **progress**, **resolution**, and **outcome**.
For example:

| Item evidence | Parent resolution | Parent outcome |
| --- | --- | --- |
| A confirmed; B rejected; C unknown | Unresolved | Undetermined; known partial results retained |
| A confirmed; B rejected; C externally accepted | Pending | Undetermined; acceptance is not completion |
| A confirmed; B rejected; C confirmed | Resolved | Mixed |
| Every item confirmed | Resolved | All confirmed |
| Every item authoritatively rejected without effect | Resolved | All rejected |

An individual rejection cannot make the entire party rejected or finished while
another item is pending/unknown. Mixed, fully resolved outcomes are distinct from
success of every requested action. Missing or uncorrelated items stay unknown;
their absence is not proof that they were not attempted. An explicitly proven
not-dispatched item can be represented as such, with its evidence, rather than
being invented from an omitted reply.

A whole-party retry recovers the same original request and selection. It does
not resend confirmed items. Retry unresolved items only when the provider's
documented item/party idempotency or reconciliation permits it. Resubmitting a
rejected item after corrected input is a new explicit intent linked to the
original item; it must not alter the original request under the same identity.
The adapter declares whether the provider applies a party atomically, partially,
or without a known guarantee. Splitting a bulk request into individual calls
must not silently change the promised semantics.

## Stress cases and inherited invariants

| Case | Required contract behavior |
| --- | --- |
| Ticketless carrier; no ticket number | Explicit ticketless entitlement mapping. Missing ticket data alone does not establish ticketless entitlement. Do not invent a coupon. |
| Passenger record visible; acceptance missing | Show acceptance unavailable. Reservation visibility and entitlement validity cannot imply check-in. |
| Codeshare itinerary; another airline's seat owner | Resolve actual operating target and designated action owner. Booking membership alone cannot grant servicing rights. |
| A provider adds an unknown status or compulsory command field | Preserve safe provider evidence; mark unsupported mapping/action unavailable until reviewed. Never map unknown status to confirmed or silently omit a required provider input. |
| Extension claims `boarded=true`, or tenant hides a core required field | No core transition or permission change. Read-only extension values cannot satisfy boarding evidence or weaken inherited core validation. |
| Sensitive extension contains document data or free-text host errors | Apply field-level grants, redaction, bounds, and retention to every public channel. Do not send raw host text to UI/agents by default. |
| Two passengers share a PNR; one result names another leg | Reject that evidence for the original item. Preserve uncertainty and the other independently confirmed items. |
| Provider accepts a party but supplies no final per-item result | Preserve acceptance and unresolved items. Readback of similar state is insufficient request/intent correlation. |
| Provider lacks safe item retry or authoritative lookup | Keep the affected write unavailable, or retain its actual dispatched uncertainty. A local schema cannot manufacture recovery support. |
| Source/schema changes while a party is pending | Pin original item routes and interpretation versions. Reconcile affected items before transfer; late evidence supports the original receipt without changing replacement views. |

## Freezing, evolution, and acceptance

Freeze the v1 semantic contract and explicit invariants now. Keep protocol/API
version, canonical schema version, tenant-extension version, adapter mapping
version, policy version, and source generation separate. A mapping change need
not change the frontend contract if semantics remain equal. Adding optional
fields is compatible only when client validation/rendering and privacy rules
allow it; do not assume strict current clients accept every additive field.
Changing enum meaning, required fields, identity, units, or lifecycle semantics
needs a deliberate version/migration. Commands validate a supported exact schema;
responses identify their version. A registry change must not reinterpret saved
requests retroactively.

The locally executable next step is to specify and implement the five surfaces,
extension registration, and party-item receipt semantics. Prove them against
two independent controlled providers with unlike wire schemas, reordered and
missing item replies, authoritative rejections, accepted-not-completed states,
lost replies, partial effects, conflicting external edits, restart/restore,
original-route lookup, extension isolation/redaction, and schema cutover. Inspect
provider effect histories. This would close the **local foundation portion** of
story 59 without private airline access. It is proposed work, not already done.

Actual provider compatibility still requires named endpoints and authorization,
data-use rights, sample/versioned schemas, entity/time mappings, action ownership,
mandatory input and reason mappings, actual party atomicity/partial behavior,
concurrency rules, provider request identity, lookup/retry guarantees, device
acknowledgements where relevant, and customer policy acceptance. Enable only the
capabilities that pass those tests. A customer whose required operational fact
cannot be mapped safely is an incompatible capability to resolve explicitly;
an extension bag must not hide that incompatibility.

No Worldstream role, deployment change, standards certification, or live passenger
write is selected by this note.
