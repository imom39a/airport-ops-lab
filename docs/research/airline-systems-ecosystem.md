# Airline systems ecosystem for a neutral operations demo

Date: 2026-10-04. Status: research and proposed design boundaries.

This note investigates the systems behind lobby, check-in, gate, and boarding
work. It supports a standalone demo with synthetic data. It does not approve a
stack, add a kernel dependency, or claim compatibility with a carrier's private
interfaces.

## Finding

Build a small passenger-operations platform with a simulated system of record.
Use it to drive a realistic employee application and coherent live updates.
Emulate the business boundaries of reservation, ticketing, departure control,
flight operations, and airport resources. A pulse generator alone cannot explain
why a check-in or boarding transaction should succeed, fail, or affect another
workstation. This is an engineering inference from the system roles below.

The application can be faithful to the reference architecture without recreating
its mainframe, middleware, JVM layout, or cache products. Preserve the important
relationship: employee command, authoritative transaction, source event, read
model, snapshot, and live delivery. The particular deployment technologies remain
choices for the demo.

## Requirements and evidence

**Confirmed user requirements:** Create a neutral application that can be shown
to several airline customers. Start with a home screen, flight search, PNR
retrieval, lobby operations, and simplified gate and boarding operations. Supply
all synthetic data and real-time activity within the project. Provide an operator
dashboard that can select flights and control scenarios. Keep infrastructure
simple. Make the baseline useful for later agent experiments. The user is open
to limited storage when it serves the demo.

**Local source evidence:** The [knowledge-transfer capture](../../context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt)
describes an employee application, host-facing services, event subscriptions,
cached flight/passenger views, and workstation delivery. Pages 16–18 describe
the architecture. Pages 30–32 describe the event path and initial state. Pages
44–46 and 59–61 distinguish PNR and ticket views. These are descriptions of one
reference implementation, rather than general airline requirements.

The architecture diagram in [screenshot 029](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/029.jpg)
and the event diagram in [screenshot 055](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/055.jpg)
were inspected. Their pixels remain unchanged and local. The latter clearly
shows source feeds, EMS, processing, cache, AMS, and the workstation UI. It does
not show an authoritative passenger command contract.

The source text conflicts about which JVMs call the cache directly. It also uses
both FPES and FEPS. Those inconsistencies should not become implementation rules.
The [earlier exploration](airline-agent-use-cases.md) reports a later MSK,
processor, DynamoDB, Snapshot API, and Lightstreamer architecture from a separate
deck. This research did not find that original deck in the local captures. Treat
that description as earlier reported evidence until it can be checked.

**Public source facts:** The following sections use official standards bodies,
platform documentation, and first-party product documentation. Vendor pages
establish advertised capabilities. They do not establish every carrier's
installation, its private schemas, or observed production performance.

**Proposals and inferences:** Model choices, simulator behavior, storage choices,
and the suggested scope below are project proposals. No live airline API access
has been established.

## The ecosystem has several business boundaries

A passenger service system, or PSS, is a business application suite. It is not
the same thing as a mainframe operating system. For example, Amadeus describes
Altéa as a suite covering inventory, reservations, ticketing, and departure
control. [Altéa PSS](https://amadeus.com/en/airlines/products/altea-passenger-service-system).

The table identifies useful boundaries for our simulator. It is not a claim that
each airline runs one service or database for every row.

| Capability | Public evidence | Proposed demo responsibility |
| --- | --- | --- |
| Reservation and inventory | A PSS manages booking and inventory. Inventory supports schedules, availability, codeshares, and seat allocation. [Altéa PSS](https://amadeus.com/en/airlines/products/altea-passenger-service-system). | Own reservations, itineraries, passenger groups, and saleable capacity. |
| Ticketing and ancillary documents | An electronic ticket record has document and coupon information. Booking changes need not automatically change the carrier's ticket record. [Travelport electronic tickets](https://support.travelport.com/webhelp/smartpointcloud/content/Learn/15IssueDocs/Etickets.htm). | Keep travel entitlement and coupon state distinct from the booked itinerary. |
| Departure control: customer management | DCS products cover check-in, boarding, standby, baggage policies, and regulatory checks. [Altéa customer management](https://amadeus.com/en/airlines/products/altea-departure-control-customer-management). | Own passenger acceptance, seat allocation at departure, boarding, and exceptions. |
| Departure control: flight management | Flight management includes load control, passenger weight allocation, aircraft load distribution, and departure monitoring. [Altéa flight management](https://amadeus.com/en/airlines/products/altea-departure-control-flight-management). | Provide explicit flight-readiness inputs. Simulate load-control results until that scope is needed. |
| Airline operations control | Pilots, operations control, ramp, and gate teams exchange real-time flight information. [SITA Mission Control](https://www.sita.aero/mission-control/). | Supply correlated inbound delay, aircraft, and turnaround changes. |
| Airport operational systems | Airport products coordinate movements, stands, gates, check-in counters, baggage belts, and information displays. [SITA airport operations example](https://www.sita.aero/about-us/pressroom/news-releases/smarter-operations-at-geneva-airport-transforms-passenger-journey/). | Supply airport resource assignments with an attributed source. |
| Baggage handling and reconciliation | Airports often operate infrastructure that generates baggage tracking observations, including BHS, BRS, and arrival scans. [IATA baggage tracking](https://www.iata.org/en/programs/ops-infra/baggage/baggage-tracking/). | Distinguish a bag accepted at check-in from a bag loaded onto the aircraft. |
| Document and government checks | Timatic evaluates travel-document requirements. Interactive Advance Passenger Information supports government replies to carriers. [IATA Timatic](https://www.iata.org/en/services/compliance/timatic/), [ICAO API and PNR standards](https://www.icao.int/facilitation-programmes/api-guidelines-and-pnr-reporting-standards). | Use named synthetic responses. Keep document-rule evaluation and government clearance separate. |
| Workstation delivery | Lightstreamer distributes updates from backend data sources. Its adapters also handle authentication and subscription policies. [Lightstreamer concepts](https://lightstreamer.com/docs/ls-server/latest/General%20Concepts.pdf). | Deliver current views and their freshness. Keep command authority in the business service. |

Carrier configurations vary. Navitaire New Skies supports both ticketless and
electronic-ticket models, according to partner needs. Its GoNow application
handles day-of-departure check-in and boarding. Therefore, requiring every
scenario to have an electronic ticket would be a configurable assumption,
rather than a universal airline rule. [New Skies](https://www.navitaire.com/new-skies-reservation-system),
[GoNow](https://www.navitaire.com/gonow-day-departure).

## What z/TPF actually provides

IBM identifies z/TPF as a special-purpose operating system for very high
transaction volumes, including airline reservations. Its history includes the
Airline Control Program. It provides a runtime for applications; it is not a
standard PNR schema or a complete airline product by itself.
[IBM mainframe overview](https://www.ibm.com/docs/en/zos-basic-skills?topic=systems-mainframe-operating-system-ztpf).

IBM's current product documentation describes a highly available transaction
platform with a centralized database architecture. It supports hybrid-cloud
connections through REST, HTTP, IBM MQ, MongoDB, and Kafka. This disproves the
assumption that a TPF-backed application must expose only a terminal protocol.
It does not prove that a particular airline has enabled any one interface.
[IBM z/TPF](https://www.ibm.com/products/z-transaction-processing-facility).

IBM documents two business-event categories. Signal events come from explicit
application calls. Data events come from modifications to configured files.
Event specifications and dispatch adapters determine what gets captured,
formatted, enriched, and transmitted. Supported formats include JSON and XML.
IBM MQ and custom dispatch adapters are supported. A carrier's feed is therefore
an application-specific contract layered on platform capabilities.
[IBM business-event processing](https://www.ibm.com/docs/en/ztpf/2024?topic=processing-ztpf-business-event).

IBM's modernization reference architecture distinguishes consistent application
database updates from data shared with cloud services. Its database examples
include reservation and flight inventory records updated within transaction
scopes. This is useful architectural evidence for preserving command validation
and record consistency in the emulator. It does not identify the reference
application's exact transaction boundaries.
[IBM hybrid-cloud modernization](https://www.redbooks.ibm.com/redpapers/pdfs/redp5714.pdf).

**Proposed consequence:** Emulate a host business service with explicit request,
success, rejection, and result lookup behavior. Do not emulate z/Architecture,
mainframe installation, assembler programs, or terminal command syntax for the
baseline. A neutral HTTP interface can represent that boundary. The demo should
say that it simulates host behavior, rather than claiming to be a TPF emulator.

## FPES, PIDS, and unresolved acronyms

The local capture establishes that FPES and PIDS supply initial state and later
updates used in the gate view. It does not expand their names or provide their
schemas. The following public definitions are substantially better evidence
than guessing from the acronyms.

| Term | Verified public meaning or local status | Limit |
| --- | --- | --- |
| FPES | AIR4 calls it **Flight Progress Event System**. It receives flight-domain business events from reservations and flight-operations systems. It persists events and makes them available to services and other consumers. | Confirms the named product's public role. Does not establish current deployment, retention, payloads, or ordering. |
| PIDS | AIR4 calls it **Passenger Information Delivery System**. It receives booking-domain events from reservations, filters PNR updates, and publishes to registered operational applications. | Does not establish a passenger transaction API or a universal industry standard. |
| FEPS | Appears in local narrative beside FPES. | Treat as an unresolved spelling inconsistency. Do not introduce a second system. |
| FBS | Mentioned in the user's request. No applicable definition was found in the inspected captures or primary sources. | It could be a different term or a transcription issue. Do not silently rename it FPES. |
| PITs | Mentioned in the user's request. No applicable definition was found in the inspected captures or primary sources. | Do not silently rename it PIDS. |
| BITS | Appears in the notebook's application-purpose text as a feed example. | Its name, contract, and relevance remain unverified. It is not evidence for PITs. |

FPES and PIDS definitions above come from [AIR4 products and services](https://www.air4.com/content/air4/en_US/products-services.html).
That page also distinguishes operational data/event services from shared SOA
services for business-data changes. It supplies no public feed schema.

PIDS is an overloaded acronym. SITA uses it for a **Passenger Information Display
System** in a different product. That meaning should not be substituted into
the reference architecture. [SITA Transit](https://www.sita.aero/globalassets/docs/use-cases/sita-transit-use-case.pdf).

**Proposed consequence:** Name our interfaces by role: flight events, passenger
events, host commands, and current-state snapshots. Record optional mappings to
named external systems in adapter documentation. Compatibility requires actual
sanitized contracts; an expansion of an acronym is insufficient.

## The reservation, passenger, and travel entitlement differ

A PNR is a reservation record, not merely its locator string and not necessarily
one passenger. ICAO lists locator codes, numbers of passengers, divided records,
itinerary-related dates, and ticketing information as possible PNR elements.
Use a separate synthetic identifier for each passenger and each passenger's
relationship to a flight leg. [ICAO PNR guidelines, Appendix 1](https://www.icao.int/sites/default/files/FAL/9944_cons_en.pdf).

Electronic ticket documents have individual coupons and coupon states.
Travelport distinguishes airport control, checked in, boarded/lifted, flown,
exchanged, refunded, and other states. The codes exposed by a particular
interface can differ. Keep our internal states explicit and document any
mapping, rather than copying one provider's display codes as universal enums.
[Travelport ticket and coupon information](https://support.travelport.com/webhelp/uapi/Content/Air/Air_Ticketing/Displaying_Ticket_Information.htm).

**Proposed model:** Keep Reservation, Passenger, ItinerarySegment, FlightLeg,
TicketDocument, TicketCoupon, PassengerAcceptance, SeatAssignment, BoardingRecord,
Bag, and AssistanceRequest as distinct concepts. They can share one small
database. Separate concepts do not require separate deployed services.

Some useful consequences follow:

- A group reservation can contain passengers at different acceptance states.
- A reserved itinerary can exist without a usable ticket coupon in a ticketed
  carrier scenario.
- A passenger can be checked in without having boarded.
- A seat assignment belongs to a passenger and a leg. Seat labels alone are not
  globally unique.
- A boarding pass can become stale after an operational change. Its printed
  existence does not replace a current boarding decision.
- A checked bag can have a different routing or progress from its passenger.

These are proposed simulator relationships. The first three follow directly
from the record and state distinctions above. Their exact eligibility policies
must be defined for each scenario.

## Boarding is a transaction with several reversals

Sabre's current DCCI Gate Agent documentation separates boarding, unboarding,
and offloading. Boarding requires prior check-in. Unboarding leaves a passenger
checked in and permits boarding again. Offloading forfeits the seat. Its
documented offload operation does not automatically unload baggage that is
already onboard. These are concrete product semantics, rather than a complete
rulebook for all carriers. [Sabre DCCI Gate Agent 26.08.01](https://developer.sabre.com/rest-api/dcci-api-gate-agent/26.08.01).

**Selected release boundary:** Boarding belongs in the first release.
Standby accommodation and unboard/reboard follow afterward, as recorded in
[Select the first operational demo journey](../../.scratch/airline-operations-baseline/issues/02-first-demo-journey.md).

**Proposed consequence:** Keep offload a distinct operation when introduced.
A duplicate scan should return
the existing boarding result or a clear already-boarded result. It should not
increment a counter twice. Reject scans for the wrong leg or invalid current
acceptance. Apply an explicit policy when a recognized pass shows an old seat:
reject with a reason or show the current seat and issue a simulated receipt.
Treat a scan as a request to the DCS model. Derive manifest counts from accepted
passenger records.

Amadeus describes integration among customer management, reservations,
inventory, and flight management. It also identifies baggage offload needs when
passengers do not board. This supports displaying open exceptions when closing
boarding, rather than equating a full progress bar with an operationally ready
flight. [Altéa customer management](https://amadeus.com/en/airlines/products/altea-departure-control-customer-management).

The reference capture's particular boarding demand codes, scanner protocols,
automatic closeout timer, and device providers are installation evidence.
They should remain configurable source references. They are not neutral airline
defaults.

## Flight movement and gate work need separate status facets

EUROCONTROL's 2025 A-CDM specification links inbound and outbound legs. It uses
milestones to update downstream estimates and generate alerts. It explicitly
distinguishes boarding started, aircraft ready, off-block, and takeoff. The
specification centers on the European context, though it can inform other
implementations. Local partners agree their procedures and parameters.
[A-CDM specification, Sections 4–5](https://www.eurocontrol.int/sites/default/files/2025-01/eurocontrol-specification-for-acdm.pdf).

**Proposed consequence:** Avoid one overloaded `flightStatus` that tries to
describe everything. Maintain these facets:

| Facet | Example synthetic values or data | Why the distinction matters |
| --- | --- | --- |
| Schedule and estimates | Scheduled and estimated departure/arrival | A delayed estimate does not undo passenger acceptance. |
| Aircraft movement | Inbound, on stand, off-block, airborne, arrived | Boarding completion does not mean takeoff. |
| DCS controls | Check-in open/closed; departure record open/closed | Controls transaction eligibility. |
| Boarding progress | Not started, active, paused, complete | The gate can pause while a delay or device problem is resolved. |
| Airport resources | Terminal, gate, stand, counter, belt | A resource reassignment can change the UI while passengers remain checked in. |
| Employee session | Which flight the workstation is managing | Opening a screen is not an aircraft movement or DCS acceptance event. |

The example values are our design, not published standard enum definitions.
Use UTC for internal instants and airport time zones for display. Let a scenario
link an inbound aircraft delay to the outbound boarding window. Keep local
flight-date search distinct from a universal flight number.

## Standards worth borrowing

### AIDX: operational flight-leg exchange

The correct expansion is **Aviation Information Data Exchange**. IATA describes
AIDX as the XML standard for operational flight data shared among airlines,
airports, and third parties. Its scope includes flight identification, codeshare,
operational times, disruptions, resources, aircraft details, and aggregate
passenger and baggage statistics. IATA supplies a guide, schemas, and example
messages. It does not describe AIDX as an individual passenger check-in or
boarding command API. [IATA AIDX](https://www.iata.org/en/publications/info-data-exchange/).

The implementation guide adds several important details. A flight leg represents
one movement between airports. Its commercial identity includes airline,
flight number, origin date, departure airport, and arrival airport, with optional
suffix and repeat number. Codeshares attach to the operating leg. Timestamps
use UTC. The guide does not mandate a transport. Parties agree local use through
a bilateral agreement. The published guide is version 22.1, effective March
2022; the landing page's schema label and latest-download wording should not be
assumed to prove one version matches another. Inspect and pin actual downloaded
artifacts before a compatibility claim.
[AIDX guide, Sections 1.2, 3.1, and Appendix E](https://www.iata.org/contentassets/cfe998bcf9214859afda9c8bf4ff75c3/aidx-xml-imp-guide-v22.1.pdf).

**Proposed use:** Borrow flight-leg identity and time concepts. Add a validated
AIDX import/export adapter later if a customer demo needs it. Use a neutral
internal model first. AIDX compliance would require validating messages and
defining an agreed profile; renaming JSON fields is insufficient.

### BCBP and common-use equipment

IATA's BCBP guide shows reservation data feeding a carrier or ground-handler
check-in process through PNL/ADL. The DCS enables boarding-pass issuance and
receives gate-read results. Resolution 792 defines encoded data; the guide
states that it does not prescribe one visual boarding-pass layout.
[BCBP implementation guide, Section 2.3](https://www.iata.org/contentassets/1dccc9ed041b4f3bbdcf8ee8682e75c4/2021_03_02-bcbp-implementation-guide-version-7-.pdf).

CUPPS concerns shared staffed check-in or gate positions. CUSS concerns shared
self-service kiosks. CUWS includes standardized exchanges for self-service bag
drop and evolving passenger conformance services. These are interoperability
boundaries, not the business authority behind every passenger action.
[IATA common-use standards](https://www.iata.org/en/programs/passenger/common-use/).

SITA explicitly says that its boarding-pass API is not a check-in engine and
does not check a passenger into a DCS. Producing a polished boarding-pass image
alone therefore cannot demonstrate a completed check-in operation.
[SITA boarding-pass API](https://www.developer.aero/api-catalog/boarding-pass-api-overview).

**Proposed use:** Provide virtual scanner and printer adapters. Start with a
synthetic scan token. Add valid BCBP encoding and round-trip parsing when a
realistic boarding-pass artifact is required. Keep original source images local.
Design the employee UI and printable artifacts with neutral visual language.

### Baggage and travel-document observations

IATA's baggage tracking program distinguishes acceptance, aircraft loading,
transfer, and arrival. Tracking supports custody evidence and interline data
sharing. A passenger acceptance event and a baggage loading observation have
different meanings and sources.
[IATA baggage tracking](https://www.iata.org/en/programs/ops-infra/baggage/baggage-tracking/).

ICAO distinguishes PNR data collected during booking from Advance Passenger
Information collected during check-in. Interactive API can carry government
responses. Here API means Advance Passenger Information, rather than a software
interface. [ICAO passenger-data standards](https://www.icao.int/facilitation-programmes/api-guidelines-and-pnr-reporting-standards).
Use the correct product name **Timatic** for travel-document rule checks.
[IATA Timatic](https://www.iata.org/en/services/compliance/timatic/).

**Proposed use:** Model document review and government response as separate
synthetic evidence. Avoid a single editable “cleared” field that hides their
source. Keep baggage loading separate from bag-tag printing. Do not encode real
country entry rules or real identity documents into fixtures.

## ONE Order is a transition, not a universal completed migration

IATA's ONE Order standard aims to consolidate PNR, electronic-ticket, and EMD
records into one customer order. Its scope covers fulfilment, delivery, and
accounting. IATA describes gradual phasing out of the older records. That goal
does not establish that every airline's DCS already uses only orders.
[IATA ONE Order](https://www.iata.org/en/programs/airline-distribution/retailing/one-order/).

IATA's June 2026 fact sheet describes carriers beginning transitions from PSS
environments and notes large changes to processes and participants. Each airline
chooses its own implementation timeline. This supports planning for coexistence
without inventing a universal replacement date.
[June 2026 ONE Order fact sheet](https://www.iata.org/en/iata-repository/pressroom/fact-sheets/fact-sheet-one-order/).

**Proposed consequence:** Start with PNR, tickets, and DCS acceptance because
that matches the captured employee workflows. Use stable internal passenger,
journey, and service identifiers. Permit an optional order reference and a later
order-backed adapter. Do not label an invented unified record ONE Order compliant
or force a retailing transformation into the first lobby/gate demo.

## Events distribute evidence; commands change the operation

The reference capture uses cached initial state followed by live events. Public
AIR4 documentation likewise describes event consumers separately from SOA data
operations. This supports the following role diagram. The boxes are proposed
demo roles, not a selected technology stack.

```mermaid
flowchart LR
    UI[Employee UI] -->|Command| API[Business command API]
    SC[Scenario controller] -->|Simulated external change| AUTH[Simulated system of record]
    API -->|Validate and commit| AUTH
    AUTH -->|Accepted facts| EVENTS[Domain event stream]
    EVENTS --> VIEW[Current read models]
    VIEW -->|Snapshot with position| UI
    EVENTS -->|Live view updates| UI
    AUTH -->|Operation result| API
```

Lightstreamer COMMAND represents keyed table changes through ADD, UPDATE, and
DELETE. It can merge successive changes for a key. MERGE can similarly conflate
intermediate updates. Its current-state snapshots support display recovery.
Those transport operations do not carry an airline business transaction's
meaning just because the mode is named COMMAND.
[Lightstreamer concepts, Sections 3.2–3.4](https://lightstreamer.com/docs/ls-server/latest/General%20Concepts.pdf).

**Proposed consequences for the baseline:**

1. Let scenarios and employee commands affect the same simulated records.
   A simulated self-service check-in should call the acceptance model. It should
   not independently publish an incompatible status.
2. Validate eligibility at command execution. A fresh UI read does not eliminate
   a race with another employee or a later agent.
3. Publish business events only for accepted changes. Preserve operation identity,
   cause, actor, simulation run, entity version, and occurrence time in our own
   contract. These fields are proposed; they are not an FPES/PIDS schema.
4. Return an authoritative command result. Distinguish accepted, completed,
   rejected, and uncertain outcomes where the scenario requires them.
5. Keep a read snapshot with a stream position. On reconnect, resume from a
   retained position or replace the view with a fresh snapshot. Do not silently
   skip a gap.
6. Derive flight totals from passenger acceptance and boarding records. Do not
   generate aggregate counts independently of the manifest.
7. Keep commands separate from displayed updates. Replay display history without
   re-executing passenger operations.
8. Simulate delay, duplicated delivery, disconnected workstations, and lost replies
   through controlled faults. Keep the underlying business state coherent.

## How much storage is justified

**Proposed design:** Use a small durable store for current simulation state,
scenario configuration, accepted operation results, and a bounded history of
meaningful changes. One database is sufficient at baseline scale. A full Kafka
installation and indefinite event archive are not prerequisites.

An in-memory run can work for a disposable walkthrough if reset on restart is
explicit. It becomes limiting when an employee has checked in a party, another
workstation reconnects, or an agent needs to prove which operation completed.
The requirement comes from shared state and recoverable actions, rather than
from the volume of pulses.

Keep transport heartbeats ephemeral. Keep meaningful operation receipts long
enough for retry and diagnosis within the run. Define scenario reset as an
explicit creation of a new run. Do not accidentally revive old scan tokens or
agent actions against the replacement state. These are engineering proposals,
not airline retention requirements.

## Access gaps and decisions still needed

- **Reference contracts:** No sanitized FPES/PIDS payloads, source revisions,
  transaction interfaces, retry guarantees, or snapshot-to-stream contract were
  supplied. Do not claim feed or host compatibility.
- **Architecture recency:** The captured middleware layout and the later layout
  described in earlier research are different generations. Verify the separate
  architecture deck before describing one as current deployment.
- **Acronyms:** FBS, PITs, and BITS remain unresolved. Exact expansion and actual
  interface scope require source-owner evidence. Public search non-results are
  not proof that a private system does not exist.
- **Industry manuals:** Public guides expose valuable boundaries. This work did
  not inspect all current AIRIMP, PSCRM, AHM, ticketing-resolution, or licensed
  baggage-message specifications. Do not reconstruct proprietary payloads or
  claim those standards are implemented.
- **Rule authority:** No carrier-neutral policy exists in the evidence for
  every cutoff, standby priority, upgrade, group treatment, document exception,
  or flight-close condition. Define explicit demo policies. Mark customer-specific
  variants as configuration.
- **Physical reality:** A UI cannot independently prove a passenger walked onto
  an aircraft or a bag reached a hold. The simulation needs attributed device
  or operator observations for those facts.
- **Security and identity:** Government vetting, payments, biometrics, and real
  travel-document checks should be synthetic service boundaries at baseline.
  No live credentials, personal records, or legal entry decisions are needed.
- **Kernel:** This research does not select Worldstream. A future experiment can
  assess case ownership, agent progress, evidence retention, and action admission
  separately from ordinary flight and passenger operations.

The strongest next artifact is a neutral domain model and a short policy sheet
for one complete departure. It should define each authority, permitted command,
visible state, event consequence, and rejection reason. That will make the UI,
simulation, and later agent experiments agree about what actually happened.
