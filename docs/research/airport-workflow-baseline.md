# Airport workflow baseline for the airline simulator

Date: 2026-10-04. Status: research and design proposal.

This note defines the employee workflows worth building first. It does not
approve an implementation stack or a live airline integration. All passengers,
policies, device results, documents, and operational confirmations in the demo
must be synthetic.

The user later accepted the complete domestic departure and core recovery
cases in [Select the first operational demo journey](../../.scratch/airline-operations-baseline/issues/02-first-demo-journey.md).
Standby accommodation and unboard/reboard follow after the first release. The
broader workflow proposals below remain references for later extensions; the
[current proposal](../airline-operations-demo-plan.md) records the selected scope.

## Recommendation

Build one complete departure journey. An employee starts at a station home
screen, finds a flight or reservation, accepts a passenger in the lobby, checks
a bag, issues a boarding pass, boards the passenger at the gate, resolves an
exception, and closes passenger processing. Every screen should show the same
accepted business state.

Prioritize this continuity over the number of menus. The baseline should work
with employees alone. Agents can later use the same observations and commands.
Useful experiments need real constraints and observable outcomes.

## Evidence from the supplied application

The knowledge-transfer capture describes an employee application for
above-the-wing operations. Lobby work includes reservation retrieval, check-in,
bags, travel documents, seats, and special-service requests. Flight work includes
customer lists, standby lists, unable-to-board cases, connections, preparation
tasks, boarding, and closeout. The supplied architecture also distinguishes an
initial flight view from subsequent live updates.
[Above-the-wing scope, page 6](../../context/source-captures/knowledge-transfer-2026-10-04/pages/006.txt),
[lobby scope, page 7](../../context/source-captures/knowledge-transfer-2026-10-04/pages/007.txt),
[initial state and live events, page 30](../../context/source-captures/knowledge-transfer-2026-10-04/pages/030.txt),
[lobby pages 43–46](../../context/source-captures/knowledge-transfer-2026-10-04/pages/043.txt),
[gate pages 70–79](../../context/source-captures/knowledge-transfer-2026-10-04/pages/070.txt).

The source supports these interface ideas:

- Global search opens either a reservation view or a flight view. A surname
  search can return several records. A record locator opens one reservation.
- The reservation view keeps trip context, traveler selection, segment details,
  alerts, seats, bags, and history together.
- The flight view exposes counts, customers, standby, boarding exceptions,
  connections, and a next-task checklist.
- A boarding attempt runs audits before the boarding transaction. The reader,
  employee, flight, and passenger all supply context.

These are source claims. They are not confirmed requirements for the new demo.
[Search and reservation view, pages 43–47](../../context/source-captures/knowledge-transfer-2026-10-04/pages/045.txt),
[flight view, pages 70–76](../../context/source-captures/knowledge-transfer-2026-10-04/pages/071.txt),
[boarding audits, pages 78–79](../../context/source-captures/knowledge-transfer-2026-10-04/pages/078.txt).

I inspected original screenshots 079, 081, 125, 127, 129, and 140. They show the
search dialog, reservation header and traveler selection, flight result, capacity
table, next-task interface, and boarding flow. Screenshot 127 contains a loading
placeholder for one flight-view image. That image cannot establish a detailed
layout. Screenshots remain unchanged and local.
[Screenshot positions](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/positions.json),
[capture limitations](../../context/source-captures/knowledge-transfer-2026-10-04/manifest.json).

Do not copy questionable source statements into neutral rules:

| Captured statement | Treatment in the simulator proposal |
| --- | --- |
| Boarding appears to release a passenger's seat on page 72. | Boarding retains the seat. Seat release requires a separate accepted action. |
| `CI`, `CV`, and `RS` descriptions differ across sections. | Use explicit neutral state names. Retain source codes only as optional adapter data. |
| Page 73 equates flight closeout with closing the aircraft door. | Closeout records a passenger-processing snapshot. Door closure is a separate simulator confirmation. |
| Page 76 gives one fixed crew composition. | Crew readiness is a configurable fixture. Do not claim the fixture is a universal rule. |
| Page 77 describes infants inconsistently with earlier text. | Defer infant processing and age rules until the policies are specified. |
| Page 60 describes an eight-character bag tag. | Use a ten-digit baggage license plate for standard-shaped fixtures. |

[Local pages 60](../../context/source-captures/knowledge-transfer-2026-10-04/pages/060.txt),
[72](../../context/source-captures/knowledge-transfer-2026-10-04/pages/072.txt),
[73](../../context/source-captures/knowledge-transfer-2026-10-04/pages/073.txt),
[76](../../context/source-captures/knowledge-transfer-2026-10-04/pages/076.txt),
[77](../../context/source-captures/knowledge-transfer-2026-10-04/pages/077.txt).
The last row follows the IATA tracking guide, section 6.3.1, rather than the
capture's abbreviated identifier.
[IATA Resolution 753 implementation guide, issue 4.0](https://www.iata.org/contentassets/d22bcfe86aa54f22a2919b0e4224f68f/reso753-implementation-guide---2023_issue-4.0.pdf).

## What primary sources establish

### Reservation, ticket, and airport records serve different purposes

Amadeus describes a PNR as a reservation record containing travelers, itinerary,
contact, ticketing arrangements, and other elements. Its detailed DCS retrieval
adds acceptance, baggage, delivered cabin, and seat data. This supports separating
the reservation from airport processing. The public guide is an older interface
reference, not proof of a current integration contract.
[Amadeus PoweredPNR user guide, sections 2 and Retrieve 5.18](https://api.dev.amadeus.net/api/Proxy46/User_Guides/PoweredPNR/UG_PoweredPNR_main.htm).

Electronic tickets have flight coupons and separate control/status operations.
Amadeus documents requests to obtain or transfer airport control of coupons,
with rejection when coupon status is invalid. A confirmed reservation alone
therefore cannot be our ticket-validity test. This is an inference from the
documented separation of records and operations.
[Amadeus PoweredTicket, ProcessETktAirportControl](https://api.dev.amadeus.net/api/Proxy41/User_Guides/PoweredTicket/UG_PoweredTicket_main.htm).

Current Amadeus product documentation places reservations, inventory, ticketing,
and departure control within the passenger-service ecosystem. Its customer
management product supports check-in, boarding, standby, baggage policies,
ancillary payments, and real-time synchronization. A neutral simulator needs
these boundaries; it does not need one deployed service for every boundary.
[Amadeus Altéa passenger service system](https://amadeus.com/en/airlines/products/altea-passenger-service-system),
[Altéa departure control customer management](https://amadeus.com/en/airlines/products/altea-departure-control-customer-management).

### Check-in eligibility and pass issuance are explicit operations

Sabre's public DCCI Check In specification separates eligibility, check-in,
boarding-pass retrieval, and reprinting. Check-in can issue a pass or place a
passenger on a priority list. Through check-in can apply to eligible connecting
segments. Reprinting does not repeat check-in, and the point of sale manages
printer assignment for the stateless reprint operation.
[Sabre DCCI Check In, version 26.08.01](https://developer.sabre.com/rest-api/dcci-api-check-in/26.08.01/_attachments/spec.yml).

Sabre also documents action eligibility with reasons such as a closed check-in
window. A prior eligibility result indicates whether an attempt is allowed;
it is not the accepted transaction result.
[Sabre DCCI 3.1 release notes, section 2.1.2](https://developer.cert.sabre.com/sites/default/files/inline-files/RN_Digital_Connect_Check-In_REST_v3-1_Release_Ready_e1_0.pdf).

Seat availability can depend on the passenger and flight segment. Seat retrieval,
addition, change, and removal are distinct operations. Do not treat an aircraft
drawing as the authority for seat assignment.
[Sabre Stateless Seats API, version 1.4](https://developer.sabre.com/rest-api/stateless-seats-api/1.4).

### Boarding, unboarding, and offload are distinct

Sabre's Gate Agent API boards checked-in passengers on a designated flight.
It supports flight/seat lookup or flight/passenger identity. An unboarded
passenger remains checked in and can board again. Offload forfeits the seat;
already-loaded checked baggage is not automatically offloaded by that passenger
operation. This is a specific documented vendor behavior, not a universal
carrier procedure.
[Sabre DCCI Gate Agent, version 26.08.01](https://developer.sabre.com/rest-api/dcci-api-gate-agent/26.08.01).

Standby is more than a display list. Sabre documents a priority-list accommodation
operation that returns a pass on success or a failure reason. Priority selection
remains configurable.
[Sabre DCCI 3.1.5 release notes, section 2.1.1.2](https://developer.sabre.com/sites/default/files/inline-files/RN_Digital_Connect_Check-In_REST_v3-1-5_Release_Ready_e1_0.pdf).

### A barcode identifies a boarding document; current state decides the outcome

IATA's BCBP guide defines an operational leg and identifies a pass using flight
date, operating carrier, flight number, origin, and check-in sequence. It describes
gate validation and duplicate-seat anomalies. Its security-signature field is
optional; encryption is not a universal BCBP property. It also discusses issuing
a seat-change receipt at the gate. The guide is edition 7; IATA's current common
use page identifies Resolution 792 version 8. Treat the older guide as an
implementation reference and verify the selected standard before interoperability
claims.
[IATA BCBP guide, sections 2.2, 2.5.5, and 2.6](https://www.iata.org/contentassets/1dccc9ed041b4f3bbdcf8ee8682e75c4/2021_03_02-bcbp-implementation-guide-version-7-.pdf),
[IATA common use standards](https://www.iata.org/en/programs/passenger/common-use/).

### Baggage observations require their own record

Resolution 753 describes four core tracking points: acceptance, aircraft loading,
transfer, and arrival. Acceptance represents custody after passenger handover.
Loading observation differs from passenger/bag reconciliation. The implementation
guide requires the ten-digit license plate for tracking records and recommends
time, flight/date, station, location, and device data where available. A printed
tag alone does not establish custody or loading.
[IATA baggage tracking](https://www.iata.org/en/programs/ops-infra/baggage/baggage-tracking/),
[Resolution 753 guide, sections 6.1–6.4](https://www.iata.org/contentassets/d22bcfe86aa54f22a2919b0e4224f68f/reso753-implementation-guide---2023_issue-4.0.pdf).

### Devices and document decisions have separate interfaces

IATA's CUPPS description covers shared check-in and gate positions. SITA Flex
separates application, hardware, and communication layers. Its public Session
API describes device connections and subscriptions. These support a device
adapter boundary in the simulator; they do not establish public access to all
peripheral commands.
[IATA common use standards](https://www.iata.org/en/programs/passenger/common-use/),
[SITA Flex as a Service](https://www.sita.aero/solutions/sita-at-airports/sita-passenger-processing/sita-flex/sita-flex-as-a-service/),
[SITA Flex Session API](https://www.developer.aero/api-catalog/flex/session-api-v2).

Timatic AutoCheck checks document requirements. SITA APP connects airlines and
government systems for interactive boarding directives. These are distinct
decisions. Neither is a generic boolean named `documentsValid`.
[IATA Timatic AutoCheck](https://www.iata.org/en/services/compliance/timatic/autocheck/),
[SITA Advance Passenger Processing](https://www.sita.aero/solutions/sita-at-borders/risk-intelligence/sita-advance-passenger-processing).

## Proposed first slice

The following scope and rules are demo design assumptions. The user has confirmed
the need for neutral branding, synthetic data, a home screen, flight and PNR
search, lobby operations, simplified gate operations, boarding, and an event
emulator. The precise screens, policies, and transitions below need product
agreement.

| Surface | First-slice behavior | Completion evidence |
| --- | --- | --- |
| Station home | Station, role, workstation, local date/time, upcoming departures, recently opened records, exception counts, device health. | An employee can enter lobby or gate work without operator tooling. |
| Flight search | Flight number and operating date; optional origin/destination. Show all matching instances. | Selection resolves to one operational flight leg. |
| Reservation search | Record locator, surname plus flight/date, or simulated pass scan. Show ambiguous results. | Selection resolves to one PNR and selected travelers/segments. |
| PNR overview | Traveler list, itinerary, synthetic ticket/coupon summary, seat, bag count, alerts, history. | Every action has a clear traveler and segment target. |
| Check-in | Recompute eligibility, assign/change seat, accept selected travelers, produce a pass. | Acceptance and pass issuance update gate lists and counts. |
| Bags | Capture synthetic weight and route, apply a simple configured allowance, issue tag, record physical handover separately. | A bag exists with owner, route, license plate, custody, and history. |
| Gate preparation | Bind gate and reader to flight; test devices; acknowledge configured readiness tasks. | Boarding controls show why boarding is allowed or blocked. |
| Flight workspace | Passenger list, seat map, accepted/boarded totals, remaining passengers, standby, blocked attempts. | Counts agree with the passenger-leg records. |
| Boarding | Scan or select a pass; validate current state; show accepted, rejected, already boarded, or pending. | One accepted boarding changes one traveler on one flight. |
| Recovery | Reprint, resolve a synthetic hold, unboard/reboard, accommodate one standby passenger. | History explains the correction without deleting prior evidence. |
| Closeout | Validate configured tasks and reconcile passengers/bags; save a revisioned summary. | Boarding stops, final counts are inspectable, and reopen is explicit. |
| Scenario control | Seed/reset a departure, pause/step/run time, change gate/delay, inject passenger/device events. | A presenter can reproduce both normal and failure flows. |

Keep fees synthetic. The first slice can show a configured charge, waiver, or
prepaid result without real payments. Read-only special-service notes and a
document-check placeholder add useful context without implementing full
assistance dispatch or immigration processing.

## Proposed records and state constraints

Use stable internal IDs. Display locators, flight numbers, ticket numbers, seats,
and bag tags as business references. A flight number alone is not an instance.
Keep operating carrier/date/origin/leg identity; retain marketing aliases as
optional metadata. Keep timestamps in UTC and display station-local time.

| Record | Owns |
| --- | --- |
| Reservation | Travelers, itinerary segments, contact/remarks, reservation status. |
| Ticket and coupon | Synthetic transport entitlement for a traveler/segment, issuance and coupon state. |
| Flight leg | Schedule and estimates, aircraft layout, capacity, gate, readiness, processing controls. |
| Passenger leg | One traveler's booked cabin, acceptance, seat, eligibility/holds, sequence, boarding state. |
| Boarding document | Pass identity, issuance channel/time, traveler/flight reference, issuance revision. |
| Bag | Owner, ten-digit license plate, separate bag itinerary, custody and tracking observations. |
| Workstation/device | Station, location, role, assigned flight, connection state, outstanding jobs. |
| Operation receipt | Command ID, actor, target, result, affected revisions, accepted changes. |

Do not use one status enum for the entire flight or passenger. For the demo:

- `checkInOpen` controls lobby acceptance.
- `gateReady` summarizes configured preparation checks.
- `boardingMode` is `stopped`, `boarding`, or `deplaning`.
- `passengerProcessing` is `open` or `closed` with a closeout revision.
- Departure milestones include independently confirmed door-close and off-block
  times. A timer or closeout action does not prove either physical fact.
- Acceptance is `notAccepted`, `accepted`, or `offloaded`.
- Boarding is `notBoarded` or `boarded`. Unboard returns to `notBoarded` while
  retaining acceptance and the assigned seat.
- Holds are named, sourced, and resolved separately. An unsuccessful scan does
  not permanently change a passenger into an “unable to board” state.

These invariants make the demo credible:

1. Revalidate eligibility and current state when accepting a command. A prior
   read does not reserve permission or capacity.
2. One occupied seat belongs to at most one seat-consuming traveler on a flight.
   Assign seats atomically. Reject a stale seat-map selection.
3. Boarding requires the selected flight, a recognized traveler, acceptance,
   the configured seat policy, no active blocking hold, an authorized employee,
   the correct reader binding, and boarding mode.
4. Boarding retains the seat. A reprint creates an output job, not another
   acceptance or boarding. A duplicate scan adds no passenger to the count.
5. A wrong-flight, wrong-date, malformed, unknown, or blocked scan produces a
   clear result and no boarding mutation. A stale seat on a recognized pass can
   return the current seat and a simulated receipt under a documented demo policy.
6. Standby accommodation acquires an available seat and acceptance/pass state
   together. Changing the list position alone does not board anyone.
7. Unboarding and offloading are separate commands. Passenger changes do not
   invent bag offload confirmation. A pending baggage task remains visible.
8. Tag issuance, print success, physical handover, and bag loading are different
   outcomes. A printer outage must not create a second bag on retry.
9. Closeout records the current passenger and bag summary. Loaded bags with an
   absent passenger trigger a synthetic reconciliation case under demo policy.
   Reopen requires an authorized role and reason and supersedes the summary.
10. No command boards additional passengers after processing closure. No
    supervisor action rewrites a departed flight into a normal boarding flight.

Crew readiness, cutoffs, boarding zones, fee amounts, hold severity, standby
priority, seat-change handling, and closeout prerequisites belong in a small
versioned policy fixture. Label these as demo policies. Do not represent them as
the actual policies of a source airline or vendor.

## Events that make the baseline feel operational

Use scenario time and seeded records to drive causally valid changes. A generic
heartbeat can refresh liveness; it should not fabricate business events.

| Scenario | Input | Expected visible behavior |
| --- | --- | --- |
| Routine lobby work | Accept one traveler and one bag. | PNR, manifest, counts, pass output, and bag history agree. |
| Another desk acts | A second employee accepts the same traveler first. | The pending request returns current state; acceptance is not counted twice. |
| Seat conflict | Two workstations choose the same seat. | One assignment succeeds; the other receives a conflict and refreshed map. |
| Gate change | Operator changes the gate after some passengers board. | Flight context updates; the old reader cannot continue boarding by mistake. |
| Duplicate scan | Reader sends the same scan again. | “Already boarded” appears; counts and bag state remain coherent. |
| Wrong departure | Reader scans a pass for another date or flight. | Clear rejection; no manifest change. |
| Synthetic hold | A fixture adds a review hold, then an authorized employee resolves it. | The attempt appears in the exception queue; a subsequent scan succeeds. |
| Unboard and reboard | Employee records a passenger leaving the aircraft. | Boarded count decreases; the passenger remains accepted; reboard works. |
| Printer failure | Pass job completes in the backend but the reply is lost. | Output status is uncertain; reconciliation/reprint avoids repeating check-in. |
| Missing traveler with loaded bag | Scenario marks a bag loaded and leaves its traveler unboarded. | Closeout shows a reconciliation case; bag offload needs its own confirmation. |
| Late connection | Inbound estimate slips while boarding continues. | Connection view and expected-arrival warning update without auto-boarding anyone. |
| Disconnect/reconnect | A gate view loses its stream during boarding. | It retrieves a current snapshot and resumes without double-counting updates. |

Flight views need an initial snapshot and subsequent changes. Each accepted
operation should name its actor, targets, scenario time, and result. Keep a
small activity history for an inspectable demonstration and deterministic reset.
The history can be bounded; this workflow does not require retaining every
heartbeat or deploying a full event platform.

The emulator and the employee UI must call the same domain commands. For example,
simulated remote check-in should change a passenger-leg record, then publish the
change. It should not independently modify displayed counters.

## A demonstrable end-to-end journey

Proposed fixture: a fictional carrier, one domestic departure from JFK to BOS,
a full synthetic manifest and aircraft seat map, two other searchable flights,
one multi-traveler reservation, one standby traveler, one held traveler, and a
simulated counter and gate reader. Seed enough occupied seats and bags for the
tables to look active. Keep the fixture deterministic.

1. The lobby employee opens station home and searches a surname. Several matches
   appear. The employee selects the family reservation and reviews its segments.
2. The employee selects one traveler, chooses an available seat, records a bag
   weight, accepts the traveler, issues a pass/tag, and confirms bag handover.
3. A second browser at the gate sees the accepted traveler and bag count change.
   The gate employee completes the configured preparation and starts boarding.
4. A pass scan boards the traveler. A second scan returns “already boarded.”
   A pass for the other flight is rejected. Counts stay correct.
5. The held traveler receives a clear synthetic review reason. An authorized
   employee resolves the case and boards them. The history shows both attempts.
6. The employee unboards the first traveler and later reboards them. Their seat
   and acceptance stay intact. Another seat cannot be assigned to someone else.
7. The employee accommodates a standby traveler into a free seat and boards
   them. The resulting pass, manifest, and list update together.
8. The scenario loads bags, exposes a missing-passenger reconciliation case,
   and supplies the required synthetic resolution. The employee closes
   processing and sees the final summary.
9. The operator separately confirms departure milestones. A reset recreates
   the same journey for the next presentation.

A high-fidelity baseline passes this journey with no agent enabled. Later, an
agent can investigate the held traveler, seat conflict, printer uncertainty,
or missing-connection case using the existing command boundary.

## Later slices and unresolved details

Later slices can add multi-flight disruption recovery, ticket exchanges,
interline through check-in, multi-leg bag routing, upgrades, detailed assistance
workflows, infants and unaccompanied minors, crew/jumpseat processing,
biometrics, and load-control integration. Full baggage tracking can then add
transfer and arrival. Those workflows should not be represented by decorative
tabs that imply working transactions.

Public material does not settle these details:

- Source-carrier transaction meanings, rejection codes, precedence, and recovery
  contracts. The capture's host commands are internal evidence only.
- Exact mappings between PNR segment status, ticket coupon state, airport
  acceptance, and boarding state across vendors.
- Carrier and station rules for early/late acceptance, no-shows, standby,
  overbooking, gate reopening, seat release, and baggage reconciliation.
- Actual device protocols, authentication, printer job acknowledgments, offline
  authority, and later synchronization behavior. SITA notes that Flex API and
  documentation access must be requested.
  [SITA APIs for developers](https://www.sita.aero/solutions/apis-for-developers/).
- Travel-document data access, current carrier procedures, and government
  directives. The first slice should use explicitly synthetic review results,
  with source and decision type preserved. A staff demo hold must never pretend
  to be a government no-board directive.
- Licensed current standards text and certification requirements for real
  barcode/common-use interoperability. A realistic-looking artifact is not a
  certification claim.

SITA describes real DCS continuity during host outages, including a separate
offline mode. The baseline should show a lost connection honestly and preserve
pending operations. Full offline passenger processing needs a later conflict
and reconciliation design.
[SITA Maestro](https://www.sita.aero/solutions/sita-at-airports/sita-passenger-processing/sita-maestro/).

The next design decision is the exact first-departure policy fixture and its
acceptance checks. Once those are agreed, screen design and emulator behavior
can share one executable workflow specification.
