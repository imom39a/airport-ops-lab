# Airline passenger operations: exploration

Date: 2026-10-03. Status: exploration. This note does not approve a roadmap or
change the scope in [ADR 0044](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/docs/adr/0044-preserve-kernel-and-examples.md).

## Goal under consideration

Build an agent-native passenger-operations application that demonstrates
reliable decisions and recovery under changing real-time conditions. Start with
a simulation in which agents observe events, own tasks, and submit application
actions. Use lobby, check-in, gate, and boarding workflows to test the design.
Adapt or replace the kernel based on measured limits.

This is a systems-design experiment. Live airline access and a commercial launch
are not required. The designs below are proposals. They are not descriptions of
deployed agent systems.

## Current focus: work an employee can delegate

The gate-change assistance example does not establish enough autonomous work.
The user asked for real gate and lobby tasks that employees can hand to an agent.
The current proposal is a bounded passenger transaction case. An employee gives
the goal and permitted scope. The agent investigates, runs approved business
operations, verifies the result, or returns a specific unresolved blocker.

The strongest initial candidate is a failed check-in after an itinerary change.
The agent compares authoritative reservation, electronic-ticket, passenger
acceptance, and relevant seat records. It selects an existing approved remedy,
executes it, then checks the authoritative result. It does not edit a projection
to manufacture eligibility. The exact rejection reason and corrective operation
must come from Example Airline's internal procedures and available interfaces.

Example Airline's agency guidance documents reservation and electronic-ticket mismatches
after changes and conditions that automatic revalidation cannot resolve. This
establishes a real problem class. It does not establish airport-employee
authority or a corrective API.
Example Airline ticket revalidation guidance (source link removed).

A second candidate is completing passenger recovery when the automatic result
does not meet an accepted travelling party's constraints. A third is resolving
remaining seating exceptions after an aircraft change. Use deterministic airline
services and solvers for eligibility and feasibility. Test model value in
investigation, incomplete reports, preference interpretation, and adaptation.

Example Airline already offers automatic rebooking and transactional customer assistance
through Concierge. A new experiment needs a specific employee-side exception to
resolve, rather than ordinary flight search or conversational rebooking.
Example Airline disruption guidance (source link removed),
Example Airline Concierge (source link removed).

The first proof should contain one passenger, several possible diagnoses, a
concurrent employee change, and an approved transaction whose reply is lost.
Success means a confirmed permitted resolution, or an evidenced handoff. If the
chosen rejection has one fixed remedy, compare a rules implementation before
adding a model.

## Example Airline environment and proposed integration

The user identified the environment as Example Airline, with TPF as the backend.
Real-time FPES and PIDS updates arrive through Lightstreamer. These are
user-provided facts. The exact feed schemas, acronym meanings, transaction
interfaces, and subscription settings have not been supplied.

The inspected KM deck, `AppSync-to-Lightstreamer-KM-Session-No-Cost-Chart-2026-09-16.pptx`,
documents the existing architecture. Slide 8 shows source events in MSK,
domain processors, derived model events in MSK, and a Lightstreamer data adapter.
The processors also store current models in DynamoDB. A Snapshot API supplies
initial models to the adapter. Slides 10–13 describe COMMAND rows, snapshot end
markers, and recovery. Slide 19 shows selected writeback through SNS, SQS,
Lambda, and destination MSK topics. This does not establish a TPF command API.

Prefer the backend MSK model stream and Snapshot API for agent observations,
if those interfaces are available. Keep Lightstreamer for workstation delivery.
Preserve source IDs, revisions, timestamps, and snapshot boundaries when
available. Verify the snapshot-to-stream handoff. Do not invent source sequences
or assume that delivery order across feeds defines business order.

The application owns cases, assigned work, assessments, proposals, approvals,
and its accepted Action history. TPF remains authoritative for the operational
transactions it owns. A source update is recorded evidence. An agent assessment
is a separate, attributed contribution. Staff reports retain their own source
and confirmation status.

Lightstreamer `COMMAND` uses `ADD`, `UPDATE`, and `DELETE` to maintain a keyed
client table. These are projection operations, not passenger business commands.
Snapshots reconstruct table state. Updates can merge. This does not establish a
complete durable TPF transaction journal. The application can replay retained
case evidence and accepted decisions. Source gaps require an authoritative
resync or an available upstream history.
[Lightstreamer General Concepts](https://lightstreamer.com/docs/ls-server/latest/General%20Concepts.pdf).

An external Runner starts a fresh agent Invocation when an unresolved case needs
attention. The agent receives current authorized facts, its pending work, and
permitted Action schemas. It can investigate missing information and propose a
bounded next step. Deterministic rules check its authority, evidence, case
revision, and required staff approval before accepting an Action.

An execution adapter submits committed operational requests through Example Airline's
existing approved TPF or service-system interface. That interface remains to be
identified. Record the request before dispatch. Distinguish request acceptance,
confirmed completion, rejection, and an unknown outcome. A lost reply requires
reconciliation under the target's actual contract. Local idempotency alone does
not guarantee that an external transaction runs once.

Gate staff could use a companion view first. A supported extension to existing
gate software is a later integration option. Show the case, owner, deadline,
evidence freshness, missing information, and next permitted action. Keep ordinary
boarding in the existing operational workflow. Publish coordination updates
through an approved Lightstreamer adapter or the application's scoped stream,
according to the gate client's integration contract.

The current first-case hypothesis is a blocked check-in transaction. Select one
documented rejection and its permitted corrective operations before implementing
the experiment. Measure confirmed resolution, staff effort, stale requests,
duplicate effects, and unresolved outcomes against a deterministic baseline.

## Is the Room kernel required?

Current assessment: no. Multiple workstations observing the same flight do not
require a Room kernel. The documented platform already has event processing,
current models, snapshots, and live delivery. We have not established which
case coordination features the existing business services lack.

There are two separate concerns. Workstations need current flight and passenger
views. Employees and agents also need valid transactions against changing
records. Fast delivery helps them observe changes. It cannot make an earlier
agent plan valid at the moment of execution.

For example, workstation A delegates a check-in exception. The agent reads the
record and investigates. Workstation B then completes check-in. The agent tries
a correction from its earlier evidence. The existing command service or TPF
transaction must reject an invalid operation or handle the current state under
its business contract. A fresh read alone leaves a read-to-write race.

Kafka orders records within a partition. A consistent key can support ordered
processing. It does not serialize staff requests through another transaction
path. Kafka transactions can cover Kafka output records and consumed offsets.
An external destination must cooperate to provide exactly-once effects.
[Apache Kafka design](https://kafka.apache.org/41/design/design/).

### Smallest extension to the existing platform

Inspect the current services first. Add only missing capabilities, preferably
to an existing business service:

- A stable case ID, goal, permitted operations, and completion criteria.
- A case version, owner, and ownership generation. A takeover advances the
  generation. Conditional updates reject stale case mutations.
- Recorded evidence and run progress. A replacement worker can resume the case.
- A stable business operation ID, exact request, and durable result record.
- A journal of accepted case changes and an outbox for pending dispatch.
- A case view delivered through the existing Lightstreamer path.

DynamoDB conditional writes can implement case-version checks. DynamoDB
transactions can commit a case change, operation intent, journal event, and
outbox item together. Keep those writes in one transaction scope. Publish the
outbox separately with duplicate handling. This transaction does not include
Kafka or TPF. Persist business deduplication records; the transaction API's
request-token window is ten minutes.
[DynamoDB concurrency controls](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/BestPractices_ImplementingVersionControl.html),
[DynamoDB transaction API](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html).

Claim a case rather than locking the whole flight while a model works. Several
passenger cases can proceed concurrently. If an operation affects a shared
reservation or resource, use that operation's actual conflict boundary.

A case lease controls cooperating workers. It cannot prevent a staff transaction
that bypasses the coordinator. Validate current business state and authority at
the existing command boundary. An ownership generation protects external
dispatch only if the command path checks it. The Room kernel has this same
integration constraint.

Record an operation intent before calling TPF. If the reply is lost, record an
unknown outcome. Use an authoritative operation lookup if supported. Otherwise,
inspect authoritative state and retain uncertainty when the result is ambiguous.
Do not create a new operation ID and blindly repeat the transaction.

### What full kernel adoption adds

The kernel supplies atomic Room transitions and receipts, scoped participant
observations, durable activation claims, and Replay with exact retained Pack
identities. These are useful reference contracts.
[ADR 0006](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/docs/adr/0006-backend-neutral-atomic-room-commit.md),
[ADR 0008](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/docs/adr/0008-membership-observation-streams-and-reset-barriers.md),
[ADR 0009](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/docs/adr/0009-activation-intents-context-and-lease-fencing.md).

It also introduces a SQLite or PostgreSQL coordination store beside the existing
platform. Airline case rules, source adapters, TPF execution, and Lightstreamer
case views still need application integration. Avoid duplicating airline rules
already enforced by an authoritative business service.

Current Action admission requires the exact Room sequence. A flight-wide Room
can reject a passenger-case decision after an unrelated passenger update. A
per-case Room reduces this conflict but does not own shared reservation state.
[Current admission](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/crates/worldstream-core/src/trace.rs).

A Runner activation lease is per Membership. It does not automatically establish
one semantic owner per passenger case. Activation handling and participant Action
authority are separate. Case ownership remains an application rule.
[ADR 0003](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/docs/adr/0003-separate-activation-and-action-authority.md).

The external-effect reconciler is an in-memory prototype with snapshot and
restore support. The inspected implementation does not establish an integrated
durable production journal. Full kernel adoption still requires that work.
[External-effect implementation](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/crates/worldstream-server/src/external_effect.rs).

### Decision for the experiment

Start with the existing platform and one agent worker. Extend a business service
only where case state or operation recovery is missing. Use a separate small
case service if several workflows need a common contract. Keep the full kernel
as a comparison implementation.

Agent-native behavior depends on durable delegated work, event-driven resumption,
bounded command authority, verified results, and recovery after interruption.
It does not depend on using WorldStream or invoking a model for every feed update.

Test a competing staff edit, duplicate delivery, worker replacement, and a lost
transaction reply. Adopt the full kernel only if its exact rule-version Replay,
participant visibility, or atomic coordination materially simplifies the
validated application. Kafka retention alone does not define case semantics,
and replay must never redispatch historical TPF operations.

## What existing systems already do

Departure control systems (DCS) already support check-in and boarding. Amadeus
documents document-verification integrations, disruption handling, and real-time
updates between customer management, ramp staff, and load controllers. Its
customer-management product also identifies bags that may need to be offloaded
when passengers do not board. These are existing capabilities, not evidence of
an unmet market need. [Amadeus ground-handler DCS](https://amadeus.com/en/airports/products/altea-dc-for-ground-handlers-customer-management),
[Amadeus customer management](https://amadeus.com/en/airlines/products/altea-departure-control-customer-management).

SITA describes passenger touchpoint observations as inputs to decisions about
departure delays and baggage offload. Its flow tools monitor check-in, security,
and gate use. Its easyJet mobile app lets staff check in and board passengers,
check documents, and use live flight data across the terminal. The cited benefits
are vendor reports, not independent measurements.
[SITA passenger insights](https://www.sita.aero/solutions/sita-at-airports/sita-passenger-processing/sita-passenger-intelligent-journey/sita-passenger-intelligent-insights/),
[SITA easyJet case study](https://www.sita.aero/resources/customer-stories/ground-operations-go-mobile-easyjet-puts-ground-crew-in-control-with-the-ground-crew-app/).

An event stream or WebSocket dashboard alone is therefore a weak agent showcase.
The experiment should test whether an agent helps resolve an incomplete,
changing case while the application enforces clear rules.

## Candidate workflows

### 1. Gate disruption and boarding recovery

**Proposed scenario:** Boarding has started. A gate changes. A scanner fails.
Some passengers have already boarded. A connecting family is still in transit.
A passenger needs an escort. A supervisor must decide how to restore boarding
without losing the accepted passenger record.

**Agent work:** Identify unresolved cases. Read staff notes and passenger
preferences. Request missing facts. Assign an escort or a scanner-recovery task.
Suggest a revised boarding plan. Follow acknowledgements. Replan when the gate
or arrival estimate changes. An agent must not report physical boarding unless
an authorized source confirms it.

**System-design value:** Duplicate scans, stale gate assignments, concurrent
human and agent Actions, task ownership, partial visibility, offline devices,
and recovery after a process restart. A flight is a useful initial boundary.
Passenger cases and shared staff resources can expose its limits later.

**Possible live dependencies:** DCS boarding status, gate allocation, passenger
touchpoint observations, assistance dispatch, and staff assignments. The public
sources confirm these systems exist. They do not establish API access for this
project.

**Evaluation:** Measure time to resolve open cases, unresolved cases at the
deadline, stale proposals rejected, and duplicate accepted boardings. Compare
with a deterministic policy baseline on the same simulated inputs.

**Earlier recommendation:** This case tests recovery and coordination. The
current exploration favors employee-delegated transaction cases because this
scenario alone does not establish sufficient autonomous agent work.

### 2. Missed-connection recovery

**Source-backed context:** Airline recovery already spans reservations,
inventory, ticketing, DCS, and passenger notifications. Amadeus supports scenario
comparison and review of recovery plans. Lufthansa states that it can rebook
passengers automatically, accept a different passenger choice, and arrange
baggage transfer. [Amadeus Passenger Recovery](https://amadeus.com/en/airlines/products/passenger-recovery),
[Lufthansa disruption guidance](https://www.lufthansa.com/ca/en/flight-disruptions).

**Proposed scenario:** An inbound delay threatens a connection. Two families
compete for the last available seats. One family requires assistance and wants
to stay together. A passenger rejects the first recovery plan. A rebooking call
times out after the external system accepts it.

**Agent work:** Gather preferences and constraints. Compare valid recovery
options. Explain tradeoffs. Coordinate an escort or service-desk task. Track the
chosen plan until each part completes. Seat allocation and booking rules remain
deterministic; the agent uses them as constraints.

**System-design value:** Cross-flight coordination, reservation holds, external
side effects, compensation, and uncertain outcomes. Application events must
distinguish a proposed plan from a submitted and confirmed booking.

**Hurdles and evaluation:** A live version requires several commercial
integrations. A simulation needs explicit seat and booking models. Measure
resolution time, preference satisfaction, duplicate bookings, and stranded
partial plans. This is the strongest second experiment if distributed workflows
are the main interest.

### 3. Check-in exception resolution

**Source-backed context:** Check-in already includes travel-document validation
and airline-specific baggage policies. SITA's advance passenger processing
receives boarding directives through government integrations. These decisions
must retain their authoritative source.
[Amadeus ground-handler DCS](https://amadeus.com/en/airports/products/altea-dc-for-ground-handlers-customer-management),
[SITA advance passenger processing](https://www.sita.aero/solutions/sita-at-borders/risk-intelligence/sita-advance-passenger-processing).

**Proposed scenario:** A self-service check-in fails. A staff note conflicts with
the booking. A family has a seating request. A baggage-fee payment times out.
The passenger needs a staffed handoff before the check-in cutoff.

**Agent work:** Assemble the case, interpret the note, ask for missing inputs,
route the case to the correct staff role, and track the handoff. Offer permitted
alternatives. Keep document eligibility and payment confirmation in authoritative
systems.

**System-design value:** Evidence provenance, role permissions, schema validation,
queue prioritization, and interrupted external actions. This is easier to model
than recovery across flights, but can become a form-filling demonstration unless
the cases require real investigation.

**Hurdles and evaluation:** Live integration needs DCS, document-check, payment,
and staffing adapters. The demo can use synthetic responses. Measure time to the
right handoff, incorrect routes, lost cases, and duplicate fee collections.

## Why agents, and where rules remain better

These are design hypotheses to test:

- Agents may help with free-text staff reports, passenger preferences, missing
  facts, and plans that change as other tasks finish.
- Agents need persistent identity, assigned cases, event subscriptions, scoped
  observations, and an Action API. A chat box does not provide these properties.
- Rules should validate boarding, deadlines, capacity, permissions, and physical
  confirmations. An agent can suggest a plan; it cannot make a fact true.
- The demo should include ambiguous cases as well as routine cases. Compare the
  agent with a rules baseline. Extra model calls alone are not a benefit.

## Kernel questions to test

The current Action path checks the expected Room Head before committing. A
boarding scan can therefore invalidate a slow agent proposal about a different
passenger in the same Room. Test this under a realistic scan rate. Measure
rejections and repeated planning before choosing a smaller Room boundary or
different concurrency contract. This is a design question, not an approved
semantic change. [Current architecture](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/docs/architecture.md#action-processing).

The external-effect reference defines an application journal and an in-memory
snapshot/restore seam. Do not assume the server already has a durable outbox for
airline actions. If the demo needs external effects, verify the actual storage
path or build a durable application journal. [ADR 0035](https://github.com/imom39a/worldstream/blob/9a48699572ff3fe95e23bdcebf34cdb07b8d9614/docs/adr/0035-durable-external-effect-reconciliation.md).

## Earlier coordination demonstration

Simulate one departure, two gates, a small set of passengers, and three staff
roles. Use one operations agent with a persistent case list. Give the supervisor
a live view of accepted events, open tasks, and proposals. Use WebSockets to
deliver updates and a cursor to recover after a disconnect. Include delayed
connecting passengers and two assistance tasks competing for one escort.

Inject five faults: a duplicate boarding scan, a late gate-change event, a stale
agent proposal, an agent restart, and a staff-task timeout. Show that the
application rejects invalid Actions, restores the agent's unfinished work, and
reconstructs the accepted state from events.

Use a simulated task-dispatch adapter to lose a reply after accepting work.
Persist the intent before the call and record its confirmed outcome afterward.
Recover by querying the target before retrying. Local Replay cannot establish
what an external system actually did.

Replay accepted events with fixed reducer versions. Preserve agent observations,
proposals, and tool outcomes for inspection. Re-running a model is a separate
experiment and need not produce the same choice.

MCP lets an AI application discover and call tools. An adapter could expose observation and
Action tools for this application. Keep state authority, domain rules,
side-effect recovery, and event delivery in the application design. Select an
adapter after the workflow is clear.
[MCP tool specification](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2025-11-25/server/tools.mdx).

## Integration standards to retain as references

AIDX defines operational flight-data exchange between airlines, airports, and
other consumers. It includes times, status, disruptions, resources, and passenger
statistics. This may guide a future flight-data adapter.
[IATA AIDX](https://www.iata.org/en/publications/info-data-exchange/).

BIX defines structured baggage exchange and event publication/subscription under
the custodian airline. It may guide a baggage adapter if the demo grows into
boarding-to-baggage coordination. Its existence is a reason to examine industry
contracts before inventing a new exchange protocol.
[IATA BIX](https://www.iata.org/en/programs/ops-infra/baggage/baggage-information-exchange-bix/).

A-CDM links inbound and outbound flights through turnaround milestones that
update estimates and trigger alerts. It is relevant to a later gate-to-ramp
extension. Passenger-flow experiments do not require a full A-CDM replacement.
[EUROCONTROL A-CDM specification](https://www.eurocontrol.int/publication/eurocontrol-specification-airport-collaborative-decision-making-cdm).
