# Customer schema requirements

Date: 2026-10-05. Status: requirements established; bounded v1 implemented,
independently reviewed and accepted across all seven scoped tickets.

This document records the grill-with-docs interview. It sharpens the reviewed
[contract proposal](customer-extensible-operational-contracts-proposal.md) and
[adapter operating model](saas-adapter-operating-model.md). It adds no code or
real provider acceptance. The [domain glossary](../CONTEXT.md) and
[extension decision](../adr/0005-scope-customer-schema-extensions.md) own the
resolved language and product boundaries. The
[executable contract guide](../development/customer-schema-contracts.md) and
[verification ledger](../development/customer-schema-verification-ledger.md)
record the subsequent engineering delivery. The
[completion audit](../development/customer-schema-completion-audit.md) records
fresh independent review, repaired counterexamples and final reacceptance of
all seven tickets at code checkpoint `86ab446`, including all 29 original and
22 derived repair criteria.

## Evidence and decision provenance

The user answered the independent first-round frontier on 2026-10-05:

| Question | Human answer | Consequence |
| --- | --- | --- |
| Extend established records or allow customer-created related object types now? | Extend established records first | Register fields against approved entity types. Introduce new related entities through reviewed platform features when a concrete use case needs them. |
| Can customer fields block boarding/check-in, or provide information and local capture first? | Informational and local capture first | Local capture validation remains separate from operational action preconditions. No customer-defined action-gate feature in this slice. |

The existing standing delegation resolves routine technical choices. The
defaults below are recommendations adopted under that delegation, not additional
human replies. Future facts or a request for custom objects/action gates can
reopen the relevant branch; they are not silently included now.

The drafting baseline at `1663717` was narrower. It had fourteen normalized
source observation kinds and strict per-kind schemas, while public
`ConnectedRecord.data` remained generic. Passenger references existed without a
standalone passenger observation schema. Connected commands supported `setGate`.
The [synthetic passenger interfaces](../../packages/contracts/src/index.ts)
require adult/name/reservation/coupon assumptions that cannot be universal
connected requirements. These are drafting gaps, not requests to reinterpret
the current implementation as the future contract.
[Source contracts](../../packages/contracts/src/integrations.ts).

## Settled design tree

```text
Shared operational model
├── Core meaning and capability-specific facts: settled by existing design
├── Customer customization
│   ├── Fields on approved entities: selected by user
│   ├── Display and local capture: selected by user
│   └── New objects / action gates: later named use case
├── Definition, value and ownership: delegated rules below
├── Applicability and cross-environment reuse: delegated rules below
├── Publication, permissions and compatibility: inherited reviewed rules
└── Concrete wire schemas / errors / budgets: executable v1 delivery accepted
```

No further product question is open on this frontier. Later action-gate approval,
override behavior or general object creation questions depend on a capability
the user deferred; they are not asked in this round. Exact engineering artifact
choices do not require another routine confirmation.

## Contract surfaces to define

These are sections of one versioned contract bundle, inside one monorepo.

| Surface | Required schema content |
| --- | --- |
| Canonical entity and fact | Typed kind, immutable identity, authorized scope, exact source namespace/subject links, explicit fact state and provenance |
| Passenger identity/detail | Passenger identity distinct from reservation membership and passenger leg; authorized available names/details, no universal adult/coupon/name requirement |
| Observation delivery | Feed-specific coverage, patch/replacement/withdrawal/tombstone semantics, source metadata availability and opaque checkpoint interpretation |
| Field definition | Stable tenant-qualified identity, approved target, type/bounds/units, meaning, applicability, owner, permissions, dependencies and lifecycle |
| Field value/local edit | Authorized value state, attribution, definition/contribution revisions, explicit set/unset and immutable retry identity |
| Optional standard pack | Platform-owned semantic definitions and prerequisites; installed version and supported source facts |
| Authorized screen projection | Core requirements, optional masks, permitted metadata/values/layouts, available actions and explanations, compatible generation/cursor |
| Operational request/receipt | Exact action/target, immutable party items/provider groups, inputs, preconditions, pinned interpretation, per-item outcome and recovery evidence |
| Published installation | Resolved schema/pack/mapping/policy/layout versions, verified account/environment, effective capability acceptance and publication dependencies |

Keep passenger, reservation membership, itinerary segment, entitlement, dated
operating leg and passenger leg separate. Acceptance, seat assignment, document,
output, bag acceptance, loading, boarding and closeout remain independent facts.
The [boarding domain model](airline-boarding-domain-model.md) supplies the target
relationships. It does not imply every source supplies every entity.

Retain `setGate` compatibility. Define controlled passenger acceptance/check-in
and boarding request/result cases for the existing lobby/gate journey, using
the common party/item/group receipt framework. Exact wire action names and
action-specific inputs belong to drafting. Actual airline write enablement
still needs each accepted provider contract. Future seat moves, baggage writes,
physical output and reversals do not become generic field edits.

## Requiredness has four meanings

| Meaning | What is required | Failure behavior |
| --- | --- | --- |
| Identity and interpretation | Enough established identity/scope/type evidence to interpret an observation | Keep an attributed unresolved observation where permitted; no fabricated canonical target or write readiness |
| A known field value | Its declared type, bounds, unit and interpretation | Reject invalid local input; quarantine an invalid optional source mapping under its declared policy |
| Screen or local capture | A declared core screen input, or fields on a named local capture form | Typed unavailable screen state; incomplete/invalid form cannot report successful capture |
| Operational action | The approved capability's actual mandatory facts, inputs and preconditions | Explain unavailable readiness or reject the request; no write with missing required evidence |

A customer field's capture requirement applies to its configured form, not every
entity read or every field patch. A partial field edit changes only its selected
fields and does not claim completion of an unrelated capture form. Validate a
form save against the active server-held form/definition requirements and current
contributions, not a browser's assertion that validation passed. Restricted
required input cannot be bypassed or exposed; explain the authorized unavailable
form result. Local edits retain atomicity, conflict detection and original-receipt
recovery from the reviewed proposal.

For this release, no customer capture requirement blocks acceptance, boarding or
another operational command. Those commands still use their existing approved
core and provider-specific requirements. A missing assistance owner may leave
a local form incomplete while boarding remains independently eligible. A DCS
boarding observation stays attributable even if local information is missing.

## Field and value rules

- Start with bounded text, boolean, safe integer, exact decimal/measurement,
  calendar date, UTC instant, enum and approved typed references. Repeated
  business records use a reviewed related-entity feature, not unbounded arrays.
- Field identity and meaning remain stable when labels/translations change.
  Customer definitions cannot replace standard meanings or operational authority.
- Distinguish known, defined null, locally unset, source unavailable and invalid
  mapping. Empty text, zero and false are values when their definition permits
  them. Availability, applicability, freshness and authorization are separate.
- Provider observations, local contributions and approved derived values retain
  distinct ownership and attribution. Local edits cannot mutate source-owned
  acceptance or boarding through an extension form.
- References declare target, cardinality, scope and lifecycle. Names and labels
  are not identity. Hidden or missing targets cannot be resolved by text matching.
- Preserve exact numeric/time rules, set/unset/omission, local expected revisions,
  permission checks, retry identity and collection bounds from the proposal.

## First extension proof

Use two complementary synthetic attributes rather than adding a feature pack
without an operational need:

| Attribute | Owner and scope | Proof |
| --- | --- | --- |
| Handling-contract reference on a passenger leg | Provider-owned observation, mapped within its verified account/environment and airline applicability | One adapter release maps different provider field/code shapes; known/missing/invalid values remain distinct; no generic edit |
| Assistance owner on a passenger leg | Authorized tenant-shared local contribution referencing an approved tenant staff identity | Two authorized desks share one assignment and conflict safely; restricted staff labels stay hidden; changes do not board or accept a passenger |

The staff reference needs a defined authorized target/lookup contract in the
wire specification. The existing platform has actor memberships/grants; it has
no assumption of an unrestricted employee directory. If an allowed reference
cannot be resolved, it remains unavailable rather than displaying a guessed
name. Other fields may deliberately be workspace-local; their definitions must
say so. Synthetic values also carry isolated run/reset identity.

Optional standard packs are additive, platform-reviewed semantics. Loyalty,
special-service detail and document observations remain candidates when a
concrete view/action needs them. Unknown provider fields do not become a pack
or visible customer fields automatically.

## Sharing, publishing and evolution

Reuse tenant field definitions across sandbox/production installations where
their meanings agree. Keep values, credentials, mappings, grants, activation and
acceptance evidence separately bound to actual environments. An imported
template carries definitions, not customer data or authority. Cross-tenant
schema distribution is separate product work.

A ground-handler tenant can apply fields to declared airlines/stations/workspaces.
If two carriers use different meanings or datatypes, define separate fields;
do not change one field's meaning by carrier or use a label as a type switch.
Variation in display is permitted under authorized layouts.

Tenant schema administrators publish valid optional fields/layouts inside their
registered capabilities and scope. Permission administration, local editing,
preview access and operational approval remain separate rights. A mandatory
two-person approval process is not inferred. New core semantics, protocols or
capabilities require reviewed platform work.

Publication remains immutable and atomic with expected-active-revision checks,
dependency validation and view invalidation. Optional additions preserve
compatible clients. Meaning/type/unit/requiredness/permission/removal changes
use reviewed compatibility/migration and acceptance invalidation. Retain
interpretation required by historical receipts and unresolved recovery.

## Acceptance before executable freeze

1. Flight-only, ticketless, partially observed and unnamed passenger cases do
   not acquire synthetic defaults or unavailable action authority.
2. Two customers reuse one adapter release with different optional fields and
   scopes. No customer-specific workstation branch or cross-tenant metadata leaks.
3. Two desks edit the shared assistance owner, including a lost reply and
   conflicting expected revision; one original local edit remains recoverable.
4. A missing capture field blocks that form's success but does not add a boarding
   prerequisite or invalidate a confirmed upstream boarding fact.
5. Actor and field restrictions apply to reads, queries, reference labels, SSE,
   export, AI/tools and writes, including after revocation.
6. A field with differing carrier meaning uses separate definitions. A sandbox
   template promotion does not move values, credentials, grants or acceptance.
7. Invalid optional mappings stay attributed/quarantined; invalid core identity
   or mandatory action facts leave the affected capability unready.
8. A metadata change during a pending party action preserves original item
   identity, input, route, receipt interpretation and safe recovery.
9. Old clients and stale cursors receive compatible projection or explicit
   replacement/upgrade behavior; publication never silently reinterprets a value.

The engineering deliverables are concrete discriminated schemas, request/result/event
examples, state and transition tables, typed errors, numeric budgets, compatibility
fixtures and independent protocol conformance. Generate documentation and runtime
validation from one reviewed contract source. These are engineering deliverables
under delegated judgment. The interview settled their requirements. The linked
guide now describes their executable v1 artifacts; the ledger records acceptance.
