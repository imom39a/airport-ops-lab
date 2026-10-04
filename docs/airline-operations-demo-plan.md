# Airline operations demo research and build proposal

Date: 2026-10-04. Status: historical research proposal, superseded for
implementation by the [approved baseline specification](specifications/airline-operations-baseline.md).
This document preserves the earlier reasoning and alternatives. Its proposed
contracts do not override the specification. It does not select a hosting
account or approve a kernel dependency.

Build a neutral airport employee application backed by a small operational
emulator. The first release should take a synthetic passenger from reservation
retrieval through check-in and boarding, then reconcile the departure. A second
workstation should see the same accepted changes. A simulator console should
control the surrounding flight operation and inject useful exceptions.

The app's credibility depends on coherent transactions, realistic work screens,
and observable consequences. The emulator should own the records that those
screens display. Generating unrelated random messages would make the app's
actions and its live data disagree.

## Requirements and recommendations

The user confirmed the following scope: a standalone, neutral airline demo;
high fidelity; a company showcase; an internal environment for later AI agent
experiments; no actual operational data source; an end-to-end working baseline;
home, flight search, PNRs, lobby operations, and simplified gate boarding;
straightforward infrastructure; and a backend console that generates flight
activity. The current task is research and planning.

The user also confirmed two design choices on 2026-10-04: preserve faithful
workflows with a fresh neutral UI, and support isolated visitor demos plus a
staff lab. Staff can share a run to demonstrate lobby and gate together. The
[run isolation decision](adr/0001-isolated-demo-runs.md) records that boundary.

The user then accepted a complete domestic departure for the first release,
with a live second workstation, simulator controls, and core recovery cases.
Standby accommodation and unboard/reboard follow afterward. The resolution is
recorded in [Select the first operational demo journey](../.scratch/airline-operations-baseline/issues/02-first-demo-journey.md).

At the research stage, React/Vite, a TypeScript service, persistent SQLite,
HTTPS/SSE, bounded change history, and fixture/policy details were recommendations.
The user subsequently delegated approval of the remaining Wayfinder choices.
The approved specification records the selected contracts and exact versioned
fixture, policy, and program. Proposed details below remain historical context.

Use the [domain glossary](CONTEXT.md) for the distinction between airport agents,
AI agents, reservations, ticket coupons, acceptance, and boarding.

## Evidence from the captured application

The knowledge transfer document is a capture of training material whose cover
version is dated January 2024. The notebook contains January 2025 notes. Both
were captured in October 2026. A capture date does not make the underlying
architecture current. See the [capture limitations](../context/source-captures/knowledge-transfer-2026-10-04/manifest.json).

| Evidence | What the source establishes | Consequence for this proposal |
| --- | --- | --- |
| [KT pages 7 and 8](../context/source-captures/knowledge-transfer-2026-10-04/pages/007.txt) | Lobby serves a passenger or reservation; Gate serves a departure and its passenger list. | Provide separate lobby and gate workspaces that share records. |
| [KT pages 16 to 19](../context/source-captures/knowledge-transfer-2026-10-04/pages/016.txt) and [architecture screenshot](../context/source-captures/knowledge-transfer-2026-10-04/screenshots/029.jpg) | UI, BFF, host services, cache grids, eventing, configuration, and peripherals have distinct roles. | Preserve these logical responsibilities in a small service. |
| [KT page 28](../context/source-captures/knowledge-transfer-2026-10-04/pages/028.txt) | The source places business rules in host/SOA services and describes BFF orchestration. | Keep domain rules outside UI and transport handlers. |
| [KT pages 30 to 32](../context/source-captures/knowledge-transfer-2026-10-04/pages/030.txt) and [event flow screenshot](../context/source-captures/knowledge-transfer-2026-10-04/screenshots/055.jpg) | Gate views receive initial state and live updates through event processing, a cache, and workstation delivery. | Provide a snapshot and recoverable live updates. |
| [KT pages 43 to 47](../context/source-captures/knowledge-transfer-2026-10-04/pages/043.txt), [reservation screenshot](../context/source-captures/knowledge-transfer-2026-10-04/screenshots/081.jpg), and [overview screenshot](../context/source-captures/knowledge-transfer-2026-10-04/screenshots/083.jpg) | Search opens a reservation; passenger selection controls tabs; audits can block check-in; itinerary and history are visible. | Build operational screens and explainable blockers. |
| [KT pages 52 to 59](../context/source-captures/knowledge-transfer-2026-10-04/pages/052.txt) and [seat screenshot](../context/source-captures/knowledge-transfer-2026-10-04/screenshots/086.jpg) | Seat selection, bag acceptance, tags, bag history, and SSRs connect to passenger servicing. | Include a working seat map and simplified bags and SSRs. |
| [KT pages 69 to 76](../context/source-captures/knowledge-transfer-2026-10-04/pages/069.txt), [gate task screenshot](../context/source-captures/knowledge-transfer-2026-10-04/screenshots/128.jpg), and [standby screenshot](../context/source-captures/knowledge-transfer-2026-10-04/screenshots/132.jpg) | Flight view includes passenger lists, next tasks, standby, exceptions, and connections. | Organize Gate around the work remaining before departure. |
| [KT pages 77 to 79](../context/source-captures/knowledge-transfer-2026-10-04/pages/077.txt) and [reader screenshot](../context/source-captures/knowledge-transfer-2026-10-04/screenshots/141.jpg) | Boarding involves device, workstation, flight, and passenger checks before the transaction. | A scan is a request to board, with an explicit result. |

The screenshots were inspected locally. They remain unchanged and excluded from
Git. The proposed public application should use newly drawn components,
fictional passenger data, and neutral assets.

Some source statements conflict or oversimplify the domain. Page 72 associates
boarding with seat release. Page 73 equates closeout with a physical door
closure. The text gives inconsistent infant descriptions and fixed crew counts.
Do not adopt those statements as cross-airline rules. Public Sabre documentation
also distinguishes unboard from offload, including their effects on acceptance,
seats, and baggage. [Sabre Gate Agent API](https://developer.sabre.com/rest-api/dcci-api-gate-agent/26.08.01).

The older KT documents TIBCO EMS/AMS and Extreme Scale. The
[earlier exploration](research/airline-agent-use-cases.md) describes a later
MSK, processor, DynamoDB, Snapshot API, and Lightstreamer deck. That original
deck is not in the captured source set. Treat the second description as earlier
research evidence until the deck can be inspected. Both suggest the same useful
separation: business commands, source changes, current read models, and live
workstation delivery.

## Findings from the wider ecosystem

The detailed primary-source notes are in
[airline systems](research/airline-systems-ecosystem.md),
[airport workflows](research/airport-workflow-baseline.md), and
[simulation and hosting](research/simulator-hosting-options.md).

IBM z/TPF is a transaction processing operating system used for high-volume
applications. Airline reservation applications running on it maintain inventory
and passenger records. It does not supply a universal airline command model.
For this lab, emulate the observable reservation and departure transactions
through an application service. Reproducing an operating system or mainframe
installation would add little to the proposed first workflow.
[IBM z/TPF application environment](https://www.ibm.com/docs/en/ztpf/1.1.2024?topic=programming-ztpf-application-support-environments).

Keep passenger service/reservation and ticket records distinct from departure
control, flight operations, baggage reconciliation, airport resources, and
device interfaces. These are logical domain boundaries. A single executable
can provide simplified versions of their relevant functions.

Use IATA AIDX as a reference for operational flight data. It covers flight
identification, operational times, resources, disruptions, aircraft, and
statistics. It does not define the lab's passenger command API.
[IATA AIDX](https://www.iata.org/en/publications/info-data-exchange/).

Use stable synthetic leg IDs. Store operating carrier, flight number, origin
and destination, scheduled instants, local station dates, and airport time zones
separately. AIDX's origin date can refer to the first leg of a multi-leg flight
and remains fixed after rescheduling. A future adapter must map that explicitly;
do not casually equate it with the local departure date.
[AIDX guide Appendix E](https://www.iata.org/contentassets/cfe998bcf9214859afda9c8bf4ff75c3/aidx-xml-imp-guide-v22.1.pdf).

AIR4 identifies FPES as Flight Progress Event System, supplying flight-domain
events, and PIDS as Passenger Information Delivery System, supplying filtered
PNR updates to operational applications. These are named product roles rather
than universal industry feed standards.
[AIR4 products and services](https://www.air4.com/content/air4/en_US/products-services.html).
Exact schemas, current installation details, and the user's FBS/PITs terms
remain unverified. Name the lab's feeds by their own domain meaning. Claim
proprietary compatibility only after obtaining a sanitized contract and passing
adapter tests. See the [acronym findings](research/airline-systems-ecosystem.md).

## First operational release

The accepted release completes one domestic departure across five connected
work areas. Every visible transaction should have a working backend effect and
an observable result. Detailed interface elements below remain proposed within
that accepted boundary.

| Work area | Working baseline | Later extensions |
| --- | --- | --- |
| Home and search | Station, role, clock, departures, arrivals, watched flights, recent reservations; search by flight/date/station, record locator, or surname. | Network operations, rich flight shopping, saved operational reports. |
| Lobby and PNR | Party selection, itinerary, coupon summary, audit reasons, seat map, mock document review, check-in, boarding pass preview/reprint, simple bag acceptance/tag, SSRs, remarks, history. | Ticket exchange, paid upgrades, real payment, interline servicing, complex document decisions. |
| Gate and flight | View/manage distinction, capacity and counts, passenger roster, seat map, boarding exceptions, proposed connection context, readiness tasks, start/pause boarding, scan/manual boarding, and departure reconciliation/closeout. | Standby accommodation, unboard/reboard, complex standby priority, involuntary denied boarding, load control, full crew/jumpseat processing. |
| Simulator console | Create a run; add a dated flight; generate linked reservations; choose a scenario; pause, step, and change clock speed; inject a delay, gate change, late passenger, or device outage; reset and inspect changes. | Multi-airport network propagation and calibrated traffic distributions. |
| Device panel | Virtual scanner input, boarding feedback, printer job and failure, boarding pass and bag tag preview. | Actual airport peripherals and biometric vendor adapters. |

For the first scenario, service one station and one main departure. Seed several
other flights so search and connections feel credible. Use a defined aircraft
seat layout, a synthetic manifest, group reservations, a few connecting
passengers, and background activity. These fixture details are proposed, not
measured airport traffic or accepted policy values.

Domestic processing is confirmed. Include a resolvable synthetic eligibility
hold. Its exact reason and resolution policy remain to be defined. International
government and Timatic responses can later be synthetic adapters. Their demo
results must not be represented as actual travel clearance.

The accepted recovery coverage is duplicate and wrong-flight boarding scans,
two desks competing for a seat, a synthetic eligibility hold and resolution,
failed printing followed by reprint, and a live gate change or delay. Standby
accommodation and unboard/reboard are later extensions.

## Workstation design

Confirmed direction: preserve the source's work organisation while drawing a
fresh neutral interface. Use a compact navigation rail, a persistent flight or PNR
header, dense readable tables, contextual tabs, a side seat map, and clear
transaction results. Home should lead directly to the employee's next task.

Gate should keep the scanner input ready for repeated use. Show the passenger,
seat, acceptance result, and any corrective action without moving focus away
from the scan workflow. Include keyboard shortcuts, visible focus, labelled
status indicators, and text explanations alongside colour.

Live updates should preserve the employee's selected passenger and scroll
position. Show reconnecting and stale data states. Distinguish an accepted
transaction from a printer failure or delayed display update. A successful
check-in followed by a failed print must offer a reprint, not another check-in.

Match layouts at normal workstation sizes, then verify Gate on a tablet. Build
empty, loading, error, conflict, paused, and disconnected states as part of each
screen. Display simulation time and the synthetic environment clearly. Keep
scenario debugging and infrastructure details in the staff console.

## Operational emulator

Recommendation: implement one TypeScript domain engine with a scheduler. Use
Faker or curated fixtures for initial names and fields. Generate relationships,
seats, acceptance, and subsequent activity through domain rules. The earlier
[generator research](research/flight-operations-data-generators.md) remains
useful, but the need for feedback from employee actions makes a shared emulator
more suitable than an independent feed generator.

The emulator has four parts:

1. A scenario definition: initial records, policy profile, seed, clock anchor,
   scheduled developments, and expected observations.
2. Current operational state: flights, reservations, ticket coupons, passengers
   per leg, seat assignments, bags, readiness, and device status.
3. A transaction boundary: validation, permissions, atomic changes, and recorded
   command results.
4. A scheduler: due activities expressed through the same domain boundary, with
   simulated source roles where appropriate.

The clock can pulse frequently, but only due activities create domain changes.
Examples include a self-service check-in, an inbound arriving late, a baggage
scan, or another simulated employee boarding a passenger. When the presenter
boards that passenger first, the scheduled activity checks current state and
skips or adapts. It never restores an old fixture over the user's action.

Keep check-in, boarding, and operational flight progression separate. A flight
can be delayed while boarding remains active. For the baseline, model
check-in availability, boarding mode, readiness, and aircraft milestones as
different attributes with explicit dependencies. Closeout records reconciled
counts; a separate simulated milestone records off-block departure.

Recommended invariants include one occupied assignment per seat and leg; no
double increment from a repeated boarding scan; boarding only after the
configured acceptance and eligibility checks; no new boarding after closeout;
counts derived from passenger records; and baggage progress distinct from
passenger progress. Standby ranking, cutoffs, fee amounts, and readiness checks
are versioned demo policy, not universal airline rules.

The first model can map one booked segment to one operating leg. Preserve the
distinction so multi-leg and codeshare examples can be added later. Include a
small read-only ticket/coupon model now; full ticket issuance and exchange do
not need to work in the first release.

## Data and simulation tools

Create the initial operation from versioned synthetic fixtures. An Add Flight
control can collect a flight number, operating date, route, aircraft layout,
and manifest profile. A scenario template fills the linked reservations,
coupons, passenger legs, seats, bags, and scheduled activity. Preview that
operation before starting it. Save the generated fixture and seed so a library
upgrade cannot silently change a rehearsed scenario.
[Faker reproducibility](https://fakerjs.dev/guide/usage.html#reproducible-results).

Use curated airport reference data if it helps search and route generation.
OurAirports publishes public-domain CSV files. Pin the subset used by a scenario
and maintain the needed airport time-zone mapping explicitly.
[OurAirports data](https://ourairports.com/data/).
The operational baseline should run without a live tracking or schedule API.
OpenSky's public API supplies aircraft observations and historical movements;
it does not supply commercial schedules, delays, or passenger data. It cannot
provide the reservation and gate state this app needs.
[OpenSky API scope](https://openskynetwork.github.io/opensky-api/index.html).

| Option | Proposed role in this lab | Decision basis |
| --- | --- | --- |
| Small TypeScript scheduler | Baseline clock and due actions against shared operational state. | Keeps UI contracts, command rules, and simulator work in one runtime. |
| Faker and curated fixtures | Synthetic names and initial fields. | Field generation still needs relationship and state validation. |
| SimPy | Later queue and resource experiments, such as shared counter capacity. | Useful event simulation, but airline rules and command feedback still need to be built. |
| ShadowTraffic | Later external-feed or throughput experiments. | Scripted state machines do not establish a complete passenger transaction emulator. |

These are engineering recommendations. The tools' documented capabilities are
compared in the [simulation research](research/simulator-hosting-options.md).

## Commands and live delivery

Proposed flow:

```mermaid
flowchart LR
    UI[Home Lobby and Gate] -->|Queries and commands| API[Application API]
    CTRL[Staff simulator console] -->|Run controls and injections| API
    API --> DOMAIN[Operational emulator and rules]
    CLOCK[Simulation scheduler] --> DOMAIN
    DOMAIN -->|Atomic state changes and receipts| STORE[(Small operational store)]
    STORE --> VIEWS[Current views and snapshots]
    STORE --> CHANGES[Accepted changes]
    VIEWS -->|Initial state| UI
    CHANGES -->|Live updates| UI
    AGENT[Future AI agent adapter] -.-> API
```

Keep the API thin. A command such as check-in, assign-seat, accept-bag,
start-boarding, board-passenger, unboard, or record-closeout invokes the domain
rules. It does not directly patch a browser row.

Each request should carry a run ID, stable operation ID, actor identity, target,
and the revisions needed for that operation. Resolve actor authority on the
server. Recheck eligibility inside the transaction. A prior audit result alone
cannot authorize boarding after records change.

Scope conflicts to the relevant records. A seat move must check seat occupancy
and the passenger's current assignment. A boarding scan must check that
passenger's acceptance and the current boarding/readiness state. An unrelated
passenger change should not invalidate all work on the flight.

Persist the exact result for an operation ID. A retry with the same request
returns it; reuse with different input fails. A second distinct scan can return
already-boarded without changing counts. Group operations report individual
results explicitly. Querying an operation result supports a lost-response
experiment without blindly repeating a transaction.

Recommendation: use HTTPS for commands and Server-Sent Events for workstation
updates. Start with complete changed entities and revisions rather than fragile
arithmetic counter increments. Supply a snapshot with a cursor, then stream
committed changes after that cursor. Read the snapshot and its cursor from one
consistent transaction. Tail the retained journal to bridge the snapshot and
subscription boundary. If a cursor has expired, request a fresh snapshot.

The event envelope should include event ID, run ID, type, subject, schema
version, stream sequence, affected revisions, simulation occurrence time,
recording time, source, actor, and causation/operation ID. CloudEvents supplies
useful common metadata, including duplicate identity; it does not supply these
airline rules or an ordering guarantee.
[CloudEvents 1.0.2](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md).

UI projections and delivery messages are outputs of accepted changes. Feeding
those same messages back as new operational inputs would create loops. Future
external adapters must identify their source, map to permitted domain inputs,
and handle duplicates. Delivery fault injection belongs after the commit so a
delayed screen does not corrupt authoritative state.

## Minimal persistence

Recommendation: keep a small persistent store. Preserve current records, run
configuration, clock position, due scheduler work, command receipts, and a
bounded change journal. Drop heartbeats and transient UI delivery buffers.
Retain or export a completed experiment only when useful; expire ordinary
visitor runs.

Keep operation receipts for the entire writable life of a run. A short change
journal can expire with an explicit snapshot-resync response. Do not expire
duplicate protection while an old request can still retry against that run.
An archived run becomes read-only; retained reports or exports can then follow
a separate retention policy.

Without current state, a restart or another server instance could lose a seat
change, forget a boarding operation, or process a retry twice. Without a short
change journal, reconnecting clients need a full refresh every time and later
experiments cannot inspect what happened. This is an engineering recommendation
for the intended multi-user baseline, not a requirement to retain every feed
message forever.

SQLite on a persistent volume fits one service instance. WAL permits readers
alongside a writer but does not make SQLite a database shared by independently
scaled hosts. Use managed PostgreSQL if the deployment needs several writers or
stateless function instances. [SQLite WAL](https://www.sqlite.org/wal.html).

Begin with transactional current state and recorded changes. Full event sourcing
is optional. Scenario replay means replaying recorded accepted inputs with the
matching rules, clock, and scheduler state, or inspecting recorded results.
A seed alone cannot reproduce different human decisions or nondeterministic
AI calls. Do not claim exact historical replay after discarding its records.

## Hosting recommendation

Use React and Vite for the workstation UI and a Node service for the API,
emulator, scheduler, and stream. Serve the UI build from that service for a
portable single-container deployment. Alternatively, host the static UI on
Vercel and connect it to the same backend. Vite documents static deployment to
Vercel and other hosts. [Vite deployment guide](https://vite.dev/guide/static-deploy.html).

The first deployed backend should use one persistent instance and volume.
Choose an ordinary container host after comparing the current service terms.
A laptop should run the same application and scenarios without cloud services.
The hosting research compares this with an all-Vercel deployment and records
current streaming and scheduler constraints.

An entirely Vercel deployment is feasible with managed PostgreSQL and
request-driven advancement of the simulation clock. Snapshot requests and
commands process due work under a run lock. Polling or resumable streams expose
the result. Vercel currently offers native WebSockets in public beta, but
connections end at a function's maximum duration and reconnects can reach a
different instance. Durable run state must live outside function memory.
[Vercel WebSockets](https://vercel.com/docs/functions/websockets),
[Vercel Function limits](https://vercel.com/docs/functions/limitations).

The recommended persistent service has a simpler continuously running clock
and live delivery path. Its tradeoff is operating one service and accepting
brief reconnects during restart or deployment. SQLite requires a persistent
mounted directory, one service instance, and a database-consistent backup
procedure. Adding replicas means changing the database and delivery topology.

React is a proposed implementation choice. Angular remains a reasonable choice
if the company needs familiar component or team skills. Fidelity here concerns
workflows, domain boundaries, initial state, live updates, and command effects;
it does not require reproducing the captured deployment's Java version, JVM
count, cache partitions, or repository count.

Use a single repository with clear modules for web screens, domain rules,
simulation, contracts, scenarios, and service adapters. Do not split the first
release into deployable microservices. A standard HTTP boundary and neutral
models provide future integration points without a broker in the initial setup.

## Demo runs and showcase operation

Confirmed direction: give each visitor or presentation its own demo run. Staff
can invite several participants into a run to demonstrate a shared lobby and
gate. Provide a public guided entry and a separate staff simulator area. Enforce
run membership and operator permissions on the server.

Create a fresh run from a scenario rather than resetting everyone's shared
operation. Reset creates a new run generation so old commands and stream
cursors cannot affect it. Bound the number and lifetime of active visitor
runs. Public guided runs should receive a constrained set of safe synthetic
actions. Keep model credentials and operator injections in the staff area.

Persist clock and scheduled progress. The recommended restart behaviour is to
restore the run paused and allow a presenter to resume. Automatically racing
through a flight during a deployment would make rehearsals unreliable. A later
unattended mode can explicitly catch up on elapsed time.

Package each scenario with a short presentation path, expected operational
results, optional exceptions, and a reset point. Allow browsing outside that
path. The app should continue to behave coherently when the presenter chooses
a different passenger or seat.

## First demonstration

This presentation outline demonstrates the accepted release boundary. The exact
fixture and policy details remain decisions for later tickets.

1. Open Home at the selected station and search a dated departure.
2. Search a synthetic family PNR and select the travellers to service.
3. Attempt the same seat from two desks. Show one accepted assignment and a
   clear conflict; choose another available seat for the second passenger.
4. Review a deliberate eligibility hold and resolve it through the configured
   employee action.
5. Check in the passengers, accept a simple bag, and preview the pass and tag.
6. Simulate a failed print. Reprint the pass while preserving accepted check-in.
7. Open Gate in a second browser. Confirm those accepted records appear there.
8. Complete gate readiness and start boarding. Simulated background passengers
   progress through the same domain rules.
9. Scan a boarding pass. Show the passenger move to boarded with accurate counts.
10. Repeat the scan and attempt a wrong-flight scan. Show clear results with no
    double count or unintended boarding.
11. Inject a gate change or delay. Both workstations update while
    their selected work remains visible.
12. Resolve remaining exceptions under the demo policy, record closeout, and
    advance to a separate simulated departure milestone.
13. Restore an equivalent fresh run and repeat the scenario.

These are proposed acceptance criteria for a future implementation. No runtime,
screens, or simulator have yet been built or tested.

## Delivery sequence

The first company showcase completes the accepted journey and recovery cases.
Smaller vertical slices below are internal implementation milestones.

| Milestone | Concrete result | Completion evidence |
| --- | --- | --- |
| Domain and scenario contract | Entity relationships, demo policies, commands, event envelopes, coherent seed, and initial scenario. | Scenario fixtures satisfy occupancy, acceptance, ticket-link, and count invariants. |
| First vertical slice | Home, search, PNR, seat assignment, check-in, Gate roster, one scan, and a live second workstation. | Complete the same passenger journey through UI and API; verify the second browser. |
| Operational baseline | Bags, proposed SSR context, readiness, core recovery cases, closeout, controller, virtual devices. | Demonstrate the complete journey above with every accepted recovery case. |
| Hosted showcase | Responsive neutral UI, isolated runs, staff controls, reconnect, restart, reset, one-command local setup, container deployment. | Rehearse a full demo, restart its backend, and confirm recovery and run isolation. |
| Later operational extensions | Standby accommodation, unboard/reboard, and other separately agreed workflows. | Review their policies and demonstrate their state changes when that scope is selected. |
| Agent experiment extension | Scoped tools, delegated cases, model integration, evidence and evaluation. | Compare an agent with a deterministic baseline on the same scenario. |

Test meaningful domain properties and full workflows. Include two employees
competing for one seat, duplicate commands, a lost reply, a reconnect between
snapshot and update, a scheduler restart, and a reset while an old client is
connected. Add accessible keyboard checks and visual review of populated
screens. Aircraft changes with occupied seats belong to a later extension.
Scale and latency targets should be measured after the baseline scenario works.

## Worldstream and future experiments

Recommendation: keep Worldstream outside the first operational baseline. This
proposal records that position before any dependency is considered. Its role
remains a later decision, consistent with the repository guidance and the
earlier research. The application must work for airport employees without an
AI runtime.

Expose queries and commands through stable contracts. Later, an agent adapter
can investigate an exception and submit the same permitted operations as a
human actor. It must not edit a client projection or bypass the domain rules.
Useful next cases include a check-in blocked after an itinerary change, seat
recovery after an aircraft substitution, and a threatened connection.

Evaluate Worldstream when a concrete experiment needs durable delegated work,
participant visibility, ownership, or rule-version replay. Compare a small case
service with the kernel against that need. Do not add it solely to deliver flight
updates. See the [existing kernel assessment](research/airline-agent-use-cases.md).

## Resolution of design choices

The interview settled fidelity, audience isolation, the complete domestic
departure journey, and first release recovery coverage. On 2026-10-04, the user
authorized the recommended remaining choices unless a real decision needed
their judgment. The [decision map](../.scratch/airline-operations-baseline/map.md)
records framework, portable hosting, run access, authority, fixtures and demo
policies, clock controls, live recovery, UI direction, and implementation handoff.
No product decision blocks the first local build. Future airline policy review,
human visual feedback, and concrete deployment account/billing choices can
refine the baseline afterward.

The public sources do not establish proprietary FPES/PIDS schemas, a TPF command
contract, production standby rules, or the captured installation's current
architecture. Those are gaps for a future compatible adapter. They do not
prevent a standalone synthetic baseline.
