# Airline boarding SaaS domain model

Date: 2026-10-05. Status: domain design baseline with implementation boundaries.

This model sharpens the existing boarding workstation and SaaS foundation.
It records operational meanings, relationships, ownership, and recovery rules.
The [glossary](../CONTEXT.md) owns the terms. The
[gap register](../development/boarding-domain-gaps.md) records code coverage and
remaining work. This document is not a frozen wire schema or evidence of an
implemented customer DCS connector.

## Product boundary and evidence

Use the established product boundary: a tenant-scoped workstation that observes
operational systems and sends supported requests to the designated authority.
The simulator owns synthetic operations. An airline's DCS owns connected
passenger transactions when its accepted contract delegates those capabilities.
A flight-information feed does not acquire boarding authority.

Model a ground-handler customer serving several airlines. An airline customer
uses the same model with narrower scope. These are working defaults from the
[approved SaaS specification](airline-operations-saas.md) and
[ADR 0004](../adr/0004-tenant-scoped-operational-providers.md), not a new claim
that the user chose a production customer or provider during this session.

| Evidence class | What it establishes | What it does not establish |
| --- | --- | --- |
| Confirmed repository requirements | Synthetic domestic departure; isolated runs; shared staff work; tenant/workspace scope; attributed observations; recoverable external requests | Production passenger writes, standby, unboard, offload, physical devices, or load control |
| Captured reference workflows | Passenger selection, booking segments, gate scans, review alerts, audit, baggage reconciliation, codeshare examples | Universal status codes, carrier policy, transaction atomicity, or SaaS authorization |
| Existing code and tests | Simulator rules; controlled source observations; one connected action, `setGate`; durable request recovery | Complete passenger command schemas or real airline compatibility |
| Domain design in this document | Target entity relationships and invariants for subsequent contracts | Implemented endpoints for every target entity or workflow |

The capture has material contradictions. KT page 72 associates boarding with
seat release. Page 73 equates closeout with door closure. Notebook session 6
says bags cannot load before passenger boarding, while KT page 76 describes
reconciliation of bags already loaded before passengers board. Preserve these
as source claims. The selected simulator policies are explicit and narrower.

Reviewed local evidence includes notebook KM session 1 and session 6; KT pages
45–46, 55, 60–61, and 72–79; notebook screenshot
`km-session-1-scroll/05.jpg`; and KT screenshots 081–083, 131, 133, 136,
138–141. The screenshots remain local and unchanged. See the
[workflow research](../research/airport-workflow-baseline.md) for interpretation.

Public documentation supports separations, not universal policy adoption.
Sabre distinguishes boarding, unboarding, and offload, and documents that a
passenger offload does not itself unload an already-loaded bag.
[Sabre Gate Agent](https://developer.sabre.com/rest-api/dcci-api-gate-agent/26.08.01).
IATA describes distinct baggage acceptance, loading, transfer, and arrival
tracking points. It does not establish this lab's loading prerequisite.
[IATA baggage tracking](https://www.iata.org/en/programs/ops-infra/baggage/baggage-tracking).

## Logical contexts

These are domain boundaries within the existing monorepo and application.

| Context | Owns | References |
| --- | --- | --- |
| Customer access | Tenant membership, workspace grants, authorized airline/station/capability scope | Operational subjects without becoming their transaction owner |
| Journey and entitlement | Reservation, reservation membership, itinerary segment, ticket document/coupon or ticketless entitlement | Established operating-leg mappings |
| Departure servicing | Passenger leg, acceptance, holds, seat assignment, boarding attempts and records, reconciliation, closeout | Journey identity, entitlement, flight facts, bag facts |
| Baggage servicing | Bag identity, tag, carriage leg, acceptance, loading/unloading evidence | Passenger travel relationships and operating legs |
| Source and request management | Source installation, connection, authoritative namespace, capability binding, observation coverage, request destination and outcome evidence | Exact operational subjects and current access grants |
| Simulation and training | Scenario, run, generation, synthetic records, simulation time | Imported flight facts as exercise context |
| Customer extensions | Published field meanings, applicability, local contributions, authorized layouts | Established entity identities and operational permissions |

One concept can be represented by several source observations. An observation
record is evidence about an entity; it is not a new independent passenger,
seat, or departure at each workspace.

## Entities and relationships

```mermaid
flowchart LR
  T[Tenant] --> W[Workspace]
  W --> C[Scoped sources and capabilities]
  W --> R[Synthetic run in demo or training]
  P[Passenger] --> M[Reservation membership]
  N[Reservation] --> M
  M --> S[Itinerary segment]
  S --> E[Travel entitlement]
  S --> L[Established operating-leg mapping]
  F[Flight leg] --> L
  MF[Marketed flight] --> F
  P --> PL[Passenger leg]
  F --> PL
  PL --> A[Acceptance]
  PL --> H[Review holds]
  PL --> SA[Seat assignment]
  PL --> D[Boarding document]
  D --> O[Document output]
  PL --> BA[Boarding attempt]
  BA --> BR[Boarding record when confirmed]
  B[Bag] --> BC[Bag carriage]
  PL --> BC
  F --> BC
  BC --> BT[Bag tag]
  BC --> BO[Acceptance and load observations]
  F --> DO[Departure operation]
  DO --> RE[Reconciliation]
  RE --> CO[Closeout record]
```

Arrows show relationships, not ownership delegation or transaction order.
The model does not promise a separate deployed service or database table for
each box.

| Concept | Relationship and boundary |
| --- | --- |
| Tenant | One customer scope can contain several workspaces and served airlines. Deployment identity is separate. |
| Reservation | Contains passenger memberships and itinerary information. It has no single acceptance or boarding status shared by its party. |
| Passenger | A source-scoped traveller identity. The simulator's `Passenger` belongs to one reservation. A cross-reservation person profile is not implied. |
| Itinerary segment | Belongs to a reservation journey and applies to declared travellers. Source mapping establishes its operating leg or legs. The simulator restricts each segment to one traveller and one leg. |
| Travel entitlement | Refers to a traveller and journey segment. Ticket-coupon and ticketless forms are distinct. Absence of ticket data does not prove invalid entitlement. |
| Flight leg | One dated operating subject. Marketed flights reference it without adding seats or manifest capacity. |
| Passenger leg | Operational participation of an established traveller on one operating leg. Reservation and entitlement links may be unavailable for display; required action links must be established. |
| Seat assignment | Allocates a position in one leg's current seat inventory. It is distinct from booking, acceptance, and boarding. |
| Review hold | An identified restriction with issuer, affected actions, effective status, and resolution evidence. Several holds can coexist in the target model. |
| Boarding document | A credential with passenger-leg applicability and a version or provider validity contract. Superseded credentials and output evidence retain their history. |
| Boarding attempt | Exact passenger-leg target, presentation method, actor/device context, validation, request identity, and result evidence. A rejected attempt creates no boarding fact. |
| Bag carriage | Associates a bag with a transport leg and travel relationship. Retagging, passenger rebooking, and physical loading are separate changes. |
| Reconciliation | A policy evaluation over passenger dispositions, bag facts, coverage, and unresolved effects at an identified revision. |
| Closeout record | Attributed evidence of the completed passenger operation and its reconciliation basis. It does not establish physical door or aircraft movement state. |

No names, locator strings, seat labels, or matching flight times establish a
cross-source identity join. Use explicit source relationships or an approved
crosswalk. Ambiguous joins remain unresolved. A split PNR or rebooking preserves
only the identity continuity supported by attributed lineage; it does not
silently attach old documents or pending requests to a new journey.

## Identity rules

| Identity | Required scope | Stability rule |
| --- | --- | --- |
| Connected source record | Tenant + authoritative namespace + entity kind + external ID, with the provider's incarnation/reset contract | Credential rotation and another connection to the same account preserve identity. Identifier reuse does not inherit old work. |
| Operating subject | Established dated operating leg within the tenant; provider leg key or reviewed crosswalk | Marketing alias, gate change, aircraft substitution, and estimated-time changes do not create a new leg. |
| Passenger participation | Established traveller identity + operating leg within the relevant authoritative operation | One current participation per established traveller/leg; never deduplicate unrelated travellers by name. |
| Seat position | Operating leg + seat-map applicability/version + seat label | The same label on another leg or changed layout is a different allocation context. |
| Operational request | Tenant + operation ID, original actor/workspace, exact target identities, immutable input and destination | IDs are tenant-unique. Only the original actor/workspace can retry; altered or other-actor/workspace reuse rejects. |
| Synthetic entity | Run identity and generation plus its fixture identity | Two private runs remain distinct. Reset invalidates prior credentials and requests for new execution. |

The current controlled provider's operating subject uses carrier, flight number,
origin date, and departure station. That is a bounded provider contract, not a
universal key for repeat sections, diversions, or reinstated operations.
Before extending it, define an explicit leg/section discriminator and lineage.
Do not merge such subjects by guessing from matching display fields.

The simulator defines `originDate` as the UTC date of the original scheduled
departure. Connected adapters must document their source's business-date
meaning. Preserve station-local departure date separately. A delay across
midnight changes neither the established leg identity nor its original date.
Store instants separately from dates and use explicit station time zones.

## State and evidence

Do not replace the following facets with one passenger `status` enum.

| Facet | Examples of separate facts | Cannot imply |
| --- | --- | --- |
| Reservation | Confirmed, withdrawn, changed itinerary | Usable entitlement or acceptance |
| Entitlement | Valid, invalid, unknown; ticketed or ticketless | Boarding permission by itself |
| Acceptance | Accepted, not accepted, unknown; channel and evidence where supplied | Seat, document output, or boarding |
| Accommodation | Waiting, accommodated, rejected under applicable policy | Boarding or automatic seat priority |
| Seat | Assigned, unassigned, blocked, unknown; seat consumption | One seat per traveller for every future passenger type |
| Holds and directives | Active restriction, resolved hold, attributed clearance directive | Universal clearance from a generic `cleared` flag |
| Document | Issued, superseded/void, unavailable; applicability | Delivered paper or completed boarding |
| Output | Queued, submitted, acknowledged, failed, unknown | Physical completion unless the actual device contract proves it |
| Boarding | Boarded, not boarded, unknown; occurrence and later reversal | Aircraft door closed or bag removal |
| Bag | Accepted carriage, custody, loaded/unloaded observation | Passenger boarding or reconciliation authorization |
| Departure operation | Acceptance availability, boarding control, readiness, closeout | Aircraft movement state |

State value, source support, applicability, authorization, freshness, and
collection coverage are separate dimensions. A known value can be stale.
Missing data is not false. An incomplete list is not proof that an absent
passenger was removed. Restricted fields and metadata remain outside the
authorized view. The precise wire representation follows the
[extension contract proposal](customer-extensible-operational-contracts-proposal.md).

Counts state their subject and coverage: observed passenger legs, authoritative
accepted passengers, boarded passengers, occupied seats, accepted bags, and
loaded bags. Future lap-infant support must allow boarded traveller count to
differ from occupied seat count. Do not add unsupported traveller types to the
current adult-only simulator by changing a display label.

The controlled protocol supplies numeric revisions and observation timestamps.
Those are not universal requirements for future provider observations. A source
that lacks either needs explicit unavailable evidence under its accepted
manifest. Workspace headline readiness cannot substitute for the established
identity, coverage, freshness and capability owners required by an action.

## Action rules and reversals

| Action | Required meaning | Result boundary |
| --- | --- | --- |
| Assign or move seat | Revalidate target, applicable map, cabin/eligibility, capacity and actual concurrency contract | Allocation changes; acceptance/boarding do not follow automatically |
| Accept passenger | Validate established journey, entitlement and required inputs under applicable policy | Per-passenger acceptance; party members can have different outcomes |
| Issue or reissue document | Use current applicability and credential version | Issuance is separate from physical or virtual output |
| Board passenger | Validate current target, acceptance, applicable holds, presentation, readiness, window and owner | Confirmed boarding records one participation; duplicate scans cannot increase counts |
| Unboard, future | Reverse current boarding under its accepted provider/policy contract | Retain acceptance and seat for the selected neutral model; do not rewrite loading evidence |
| Offload, future | Change departure participation under an explicit provider/policy contract | Handle seat/acceptance effects explicitly; bag removal needs separate evidence |
| Accommodate standby, future | Apply priority, eligibility and capacity allocation under concurrency control | Confirm the selected participation and required seat/credential changes without claiming cross-provider atomicity |
| Closeout | Reconcile the required dispositions, evidence coverage, readiness and unknown effects | Record passenger-operation completion independently of door closure and movement |

The baseline requires a seat for acceptance. It allows at most one active
synthetic hold per passenger leg and at most one accepted bag per traveller.
It loads bags only after boarding. These are selected
simulation rules. Connected observations preserve contrary valid provider facts.
The richer reversals require new contracts before changing those invariants.

In the virtual scanner, presenting the current credential establishes the
presentation input. Printer success is not a boarding prerequisite. A seat
change supersedes the old credential; re-output is available to obtain the new
document. This makes the baseline wording agree with its implemented virtual
presentation and retains issuance/output separation for future mobile use.

For future closeout, every accepted participation needs a policy-approved
disposition. Every applicable bag needs the required reconciliation evidence.
Unknown request effects and incomplete required collections block claims of
completion. An override, if a provider supports one, requires explicit authority,
reason, and evidence; it is not a local repair of missing facts. Reopening a
closed operation is a distinct authorized action that preserves the prior record.

## Authority and external outcomes

Workspace visibility and route selection do not create separate operational
authority. For a capability on one established operating subject, overlapping
connected workspaces must use the same designated authoritative account.
Several connections to that account may provide access. A different namespace
cannot acquire conflicting write authority through another workspace.
Read-only observations can coexist with attributed differences.

The write-authority key is tenant + established operational subject + capability.
The namespace/account identifies the owner of that key. Including the namespace
in the exclusivity key would permit competing owners for the same departure.
Broader provider scopes must be checked against the subjects they cover.
Unresolved identity makes the affected write unavailable; it does not bypass
ownership checks. Current `setGate` guards implement only that declared action.

| Fact or action | Candidate authority | Required qualification |
| --- | --- | --- |
| Flight timing, gate, aircraft | Approved flight/airport/DCS source by declared fact | Observation ownership and `setGate` ownership can differ visibly |
| Reservation and entitlement | Approved reservation/ticketing source | Established traveller and journey identity links |
| Acceptance and boarding | Designated DCS; simulator in synthetic runs | Actual command authorization, concurrency, and outcome recovery |
| Bag loading/unloading | Approved baggage/ramp source | Attributed carriage/leg observations and reconciliation rules |
| Physical output | Actual device/print authority | Acknowledgement meaning must be documented |
| Local customer contribution | Authorized tenant/workspace contributor | Cannot overwrite provider-owned operational meaning |

Keep request history separate from current operational state. A provider can
confirm boarding, then later unboard the passenger. The original request remains
historically confirmed; current boarding reflects the later attributable change.
A matching current state alone cannot confirm which request caused it.

The current external lifecycle is `localaccepted`, `dispatched`,
`externallyaccepted`, `confirmed`, `rejected`, or `unknown`. Terminal outcome
needs correlated provider evidence. Timeout is uncertainty. Recovery stays
pinned to the original account, target and submission identity. Recheck current
authorization before new dispatch. Never replace an uncertain boarding write
merely because the UI or source connection changed.

Future party commands require immutable item identities and per-passenger
outcomes. Provider submission groups declare batch/item keys and partial or
atomic behavior. No transaction spans several providers merely because the
operator selected a party together. See the existing
[party outcome proposal](customer-extensible-operational-contracts-proposal.md#passenger-party-outcomes).

## Policy and extension boundaries

Apply policy by declared airline, station, operating subject, capability and
effective version. Record the version used for validation and recovery.
Revalidate applicability before dispatch. Published layout metadata cannot
change an operational cutoff, authority owner, or outcome meaning.

Current connected `policyVersion` identifies the controlled adapter's policy
contract. It does not represent a published customer operational-policy bundle.
Customer policy governance and dependent action readiness require explicit
contracts before they become configurable product features.

Customer fields extend established entities through typed, versioned meanings.
Provider observations, local contributions, and derived values have separate
owners. Optional fields can enrich a view. Fields required by an action must be
available, authorized, correctly mapped and sufficiently fresh for that action.
Metadata administration does not grant passenger access or boarding permission.

Reuse the reviewed
[customer extension proposal](customer-extensible-operational-contracts-proposal.md).
Its [adapter operating model](saas-adapter-operating-model.md) owns the proposed
installation lifecycle, published adapter/mapping versions, account/environment
evidence, synchronization contracts and acceptance invalidation rules. An
installation is an approved arrangement; a connection is an access route.
The current foundation represents those responsibilities through connections
and approved profiles. A separate installation API is future contract work.
Executable discriminated schemas, compatibility negotiation, item transitions,
reason codes and numerical budgets remain explicit follow-up deliverables.
Do not freeze the public interface while those artifacts remain undefined.

## Acceptance scenarios

Use synthetic records for every locally executable case.

| Scenario | Required result |
| --- | --- |
| Two travellers share a PNR; one has a hold | Acceptance, boarding and reasons remain per passenger leg. Party counts do not collapse to one status. |
| Two codeshare labels select one departure | One operating leg, seat inventory and boarding count. |
| Midnight delay or aircraft substitution | Stable leg identity; recalculate windows and revalidate seats/documents/readiness independently. |
| Current pass after seat move; printer fails | Old credential rejects; current virtual presentation can board; failed output remains visible. |
| Provider commits boarding and loses the reply | Original receipt recovers correlated outcome without a second effect. |
| Passenger unboards with a loaded bag, future | Retain acceptance and seat; retain loading observation; reconciliation exposes the required exception. |
| Passenger offload with unknown bag removal, future | Passenger and bag outcomes stay distinct; unknown removal cannot become completed reconciliation. |
| Two standby candidates claim one seat, future | One allocation wins under the actual authority's concurrency rules. |
| Split PNR while a request is pending, future | Preserve original-target recovery; a new journey uses a new linked authorized request. |
| Two desks bind different accounts to the same departure | Refuse conflicting write ownership, including while original effects remain unresolved. |
| Two desks bind the same account | Share subject authority and retain independently authorized visibility. |
| Same flight number in another date or tenant | Distinct identity, authority and receipts. |
| Source has a partial passenger list | Show coverage; do not infer whole-party completeness, absence, or closeout readiness. |
| A customer field is hidden or required for an action, future | Enforce server visibility; unavailable required inputs fence the action. |

The gap register separates scenarios proven by the current implementation from
contract work and provider-specific acceptance that remain open.
