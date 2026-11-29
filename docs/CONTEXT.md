# Airline boarding and operations language

These terms describe passenger departure operations, the boarding SaaS, and the
simulated operations used in this lab.

## Customers and operational scope

**Customer organization**:
The organization that uses the product. It can be an airline or a ground handler
that serves several airlines.
_Avoid_: Passenger, airline when the customer is a ground handler.

**Tenant**:
The customer organization's isolated product scope for its users, operational
records, and source connections.
_Avoid_: Airline, workspace, deployment.

**Airline**:
A carrier involved in a passenger's journey or a flight operation. Its operating
and marketing roles can belong to different carriers.
_Avoid_: Tenant, source connection.

**Ground handler**:
An organization that performs airport services for one or more airlines.
_Avoid_: Operating carrier, airport authority.

**Workspace**:
A tenant's operational environment with a declared mode, airline scope, station
scope, and available sources.
_Avoid_: Flight, demo run, independent copy of a connected departure.

**Demo workspace**:
A workspace for repeatable synthetic operational demonstrations.
_Avoid_: Connected operation.

**Training workspace**:
A workspace for synthetic exercises that may refer to imported flight facts.
_Avoid_: Live passenger operation.

**Connected workspace**:
A workspace that presents attributed observations and supported actions from
designated operational systems.
_Avoid_: Simulation, proof that every displayed action is supported.

**Workspace grant**:
A participant's permission to observe or act within a workspace's airline,
station, role, and capability scope.
_Avoid_: Tenant membership as permission to board.

## People and reservations

**Airport agent**:
A human employee who serves passengers or manages a departure at an airport.
_Avoid_: Agent when the reader could confuse the employee with an AI agent.

**Lobby agent**:
An airport agent working a lobby desk on lobby operations. It names the desk in
use. It carries no separate role or grant.
_Avoid_: Passenger Desk user, check-in role.

**Gate agent**:
An airport agent working a gate desk on gate operations. It names the desk in
use. It carries no separate role or grant.
_Avoid_: Gate role, facilitator.

**AI agent**:
A software participant that investigates or performs delegated operational work.
_Avoid_: Airport agent, virtual passenger.

**Passenger**:
A person travelling on an itinerary. A passenger can share a reservation with
other passengers; a name does not establish a unique passenger identity.
_Avoid_: PNR as a name for a person.

**PNR**:
A Passenger Name Record: a reservation record containing its passengers and
itinerary. Its record locator identifies the record within a reservation system.
_Avoid_: Ticket, boarding pass, passenger ID.

**Reservation**:
A booking record containing passenger memberships and journey information.
_Avoid_: A party-wide acceptance or boarding status.

**Reservation membership**:
A passenger's association with a reservation. A split or rebooking can change
this relationship without establishing a new person's identity.
_Avoid_: Permanent passenger identity inferred from a locator.

**Itinerary segment**:
A booked part of a passenger's journey. A segment and an aircraft's operating
flight leg are distinct concepts, even when they correspond one to one.
_Avoid_: Flight leg when referring to the booking.

**Travel entitlement**:
The travel right associated with a passenger's journey segment. It may be
represented by a ticket coupon or a ticketless arrangement.
_Avoid_: Booking confirmation, check-in acceptance.

**Ticket document**:
An issued travel document containing ticket coupons.
_Avoid_: PNR, boarding document.

**Ticket coupon**:
A part of an electronic ticket that represents the entitlement for a journey
segment. Reservation, ticket, and acceptance states are separate.
_Avoid_: PNR segment status, boarding status.

## Flight and airport operations

**Flight leg**:
One dated aircraft operation from a departure airport to an arrival airport.
A flight number alone does not identify a unique flight leg.
_Avoid_: Flight number as the entire identity.

**Operating carrier**:
The airline that operates a flight leg.
_Avoid_: Marketing carrier when referring to operational responsibility.

**Marketed flight**:
A carrier's commercial flight designation for an operating leg. Several marketed
flights can refer to the same operating leg.
_Avoid_: Separate aircraft operation for each codeshare.

**Departure operation**:
The passenger operation for one flight leg at its departure station, including
acceptance, boarding, reconciliation, and closeout.
_Avoid_: Aircraft movement, workspace.

**Station**:
The airport at which an airport agent works or an operational activity occurs.
_Avoid_: Gate when referring to the whole airport.

**Inbound flight**:
A flight leg whose arrival station is the station being viewed.
_Avoid_: A separate flight identity for the same leg at its destination.

**Outbound flight**:
A flight leg whose departure station is the station being viewed.
_Avoid_: A flight number as a complete dated identity.

**Station board**:
A view of inbound and outbound flight information for a selected station and
period. Visibility does not establish permission to operate the flight.
_Avoid_: Station-wide passenger access, departure authority.

**Gate departure**:
The aircraft's departure from its gate or passenger loading position, also
called off-block. It is distinct from takeoff and passenger closeout.
_Avoid_: Wheels off, all passengers boarded.

**Gate arrival**:
The aircraft's arrival at its gate or passenger unloading position, also
called in-block. It is distinct from landing.
_Avoid_: Wheels on, touchdown.

**Takeoff**:
The aircraft's departure from the runway, also called wheels off.
_Avoid_: Gate departure, off-block.

**Landing**:
The aircraft's arrival on the runway, also called wheels on.
_Avoid_: Gate arrival, in-block.

**Station schedule date**:
The local calendar date of a flight's scheduled gate departure or gate arrival
at the station being viewed. A delay does not change that scheduled date.
_Avoid_: Origin date as the date of every station movement, UTC date.

**Estimated gate time**:
A source's current prediction of a gate departure or gate arrival.
_Avoid_: Scheduled time presented as an estimate, completed movement.

**Actual gate time**:
A source's recorded time of an observed gate departure or gate arrival.
_Avoid_: An elapsed estimate, passenger closeout time.

**Passenger list**:
The passengers on one flight as an airport agent sees them, with seat,
check-in acceptance, boarding, and bag facts.
_Avoid_: Roster, manifest, gate travellers.

**Lobby operations**:
Employee assisted passenger servicing at an airport counter, including
reservation retrieval, check-in, seat assignment, and bag acceptance.
_Avoid_: Passenger self-service as an equivalent workflow.

**Gate operations**:
Employee work on a departure and its passenger list, including readiness,
boarding, exceptions, standby handling, and passenger reconciliation.
_Avoid_: Airline operations control as an equivalent scope.

**Check-in acceptance**:
A passenger's acceptance for travel on a specified flight leg. Acceptance does
not establish that the passenger has boarded.
_Avoid_: Booking confirmation, boarding.

**Boarding**:
The recorded acceptance of a passenger onto a specified departure after its
boarding checks. It is separate from check-in and seat assignment.
_Avoid_: Check-in, seat release.

**Boarding attempt**:
A request to board a specific passenger on a specific departure. An attempt can
be rejected or remain unresolved without establishing that boarding occurred.
_Avoid_: Boarding record, completed boarding.

**Boarding record**:
An attributed record of a passenger's boarding on one departure. Later
unboarding does not erase the historical occurrence.
_Avoid_: Scan, boarding document.

**Passenger leg**:
A passenger's operational participation in one dated flight leg, including
seat assignment, check-in acceptance, holds, and boarding.
_Avoid_: PNR, itinerary segment when referring to operational status.

**Boarding document**:
A credential issued for an accepted passenger on a flight leg. Issuance and
successful document output are separate occurrences.
_Avoid_: Proof that the passenger boarded or received physical paper.

**Boarding document issuance**:
A particular issued version of a boarding document for a passenger leg.
Superseded versions remain distinct even when their passenger, flight, and seat
information matches a later version.
_Avoid_: Reprint job, passenger identity, current passenger-leg state.

**Issued pass reference**:
An identifier for one boarding document issuance. The reference does not
establish that its passenger has boarded.
_Avoid_: Passenger ID, PNR locator, boarding record.

**Barcode payload**:
The data encoded in the barcode of a presented boarding document. It represents
that document's issued information, distinct from current passenger-leg facts.
_Avoid_: Passenger identity alone, current boarding status, boarding record.

**Scan attempt**:
One deliberate presentation of barcode data to a reader. An attempt can be
rejected before identifying a passenger. Redelivery of the same presentation
does not create another attempt.
_Avoid_: Boarding attempt, decoded passenger match, completed boarding.

**Scan admission**:
The lab's acceptance of a scan attempt into its recoverable record, with the
original payload and reader context. Admission does not establish boarding.
_Avoid_: Client send, successful parsing, boarding record.

**Reader pairing**:
An exclusive association between a gate reader emulator and a specified Gate
workstation and reader. It is distinct from the reader's flight and gate binding.
_Avoid_: Flight selection, boarding authority, a shared flight-wide scanner.

**Armed Gate context**:
The airport agent's active selection of a departure and reader for receiving
scan presentations. Arming does not replace the departure's boarding prerequisites.
_Avoid_: Browser focus, global flight mode, proof of passenger eligibility.

**Review hold**:
An unresolved condition that restricts specified passenger actions pending
authorized review.
_Avoid_: Universal government clearance, missing fact treated as a denial.

**Seat assignment**:
An allocation of a seat position to a passenger leg within a departure's seat
inventory.
_Avoid_: Check-in acceptance, boarding, seat label as a global identity.

**Standby entry**:
A passenger's pending request for accommodation on a departure under its
applicable priority policy.
_Avoid_: Confirmed seat, boarded passenger.

**Accommodation**:
Confirmation of a passenger's place on a departure from a waiting or standby
position under the applicable policy.
_Avoid_: Boarding, automatic consequence of a free seat.

**Bag**:
A physical baggage item associated with a passenger's travel.
_Avoid_: Bag tag, loading observation.

**Bag tag**:
A baggage identifier and routing document associated with a bag's carriage.
_Avoid_: Physical bag, proof of acceptance or loading.

**Bag carriage**:
A bag's planned or accepted transport on a particular flight leg.
_Avoid_: Passenger leg, complete baggage journey.

**Bag acceptance**:
Recording that a bag was accepted for declared carriage.
_Avoid_: Bag loading.

**Bag loading observation**:
A record that an accepted bag was placed on an aircraft for a flight leg.
_Avoid_: Acceptance, automatic consequence of passenger boarding.

**Unboard**:
Reversal of the recorded boarded status while retaining check-in acceptance and
seat assignment under the selected neutral model.
_Avoid_: Offload, cancellation.

**Offload**:
Removal of a passenger from a departure's accepted travel plan. It is distinct
from unboarding and from physically removing the passenger's bags.
_Avoid_: Unboard, automatic bag unload.

**Closeout**:
Final reconciliation and recording of a departure's passenger operation.
It is distinct from a physical door closure or aircraft departure.
_Avoid_: Door closed, airborne.

**Reconciliation**:
Assessment of a departure's passenger and baggage facts against its required
completion checks, including unresolved exceptions.
_Avoid_: All passengers boarded, full progress bar.

**No-show observation**:
An observation that an expected passenger did not present within the applicable
departure window. It does not itself establish offload or bag removal.
_Avoid_: Cancellation, automatic offload.

**SSR**:
A Special Service Request associated with a passenger's travel, such as
wheelchair assistance. A recorded request does not prove service fulfilment.
_Avoid_: Completed assistance task.

## Operational sources and requests

**Operational provider**:
A system that supplies specified operational observations or executes specified
operational actions. The simulator is a provider for synthetic operations.
_Avoid_: Provider as proof of authority for every capability.

**Operational adapter**:
The interpretation of one provider's operational records and supported actions
into the product's shared operational meanings.
_Avoid_: Source connection, customer screen, schema field mapping alone.

**Source connection**:
A tenant's configured transport or subscription access to an established
operational provider account and environment.
_Avoid_: Airline, tenant, operational record identity.

**Source installation**:
A tenant's approved arrangement for a provider account and environment,
including its operational scope and accepted capabilities.
_Avoid_: Connection, workspace label as backend identity.

**Authoritative source namespace**:
The identity scope of records belonging to one operational source account or
instance. Separate connections can refer to the same namespace.
_Avoid_: Connection identifier, flight number, PNR locator.

**Capability**:
A declared ability to observe a specified operational fact or request a specified
operational action.
_Avoid_: User permission, proof that an action completed.

**Capability owner**:
The designated system responsible for a capability on an operational subject.
_Avoid_: Latest source to send an observation, workspace administrator.

**Source binding**:
A workspace's selection of a source for a capability and operational scope.
_Avoid_: Ownership of an independent copy of the departure.

**Operational observation**:
An attributed assertion from a source about an operational subject at an
available source revision or time.
_Avoid_: Our request receipt, guaranteed current truth.

**Collection coverage**:
The scope and completeness of an observed collection, such as a departure's
passenger list or a reservation party.
_Avoid_: Empty list as proof that no passengers exist.

**Operational request**:
An identified instruction to perform an action on exact operational subjects.
Submission and confirmed effect are separate occurrences.
_Avoid_: Observation, completed transaction.

**Operation receipt**:
The recorded input and outcome of an identified operational request.
_Avoid_: Proof of physical device output or a live notification.

**Unknown request outcome**:
An unresolved operational request whose external effect has not been established.
_Avoid_: Rejection, permission to submit a replacement write.

**Source cutover**:
A controlled transfer to a replacement source for a declared operational scope
after readiness and unresolved-request checks.
_Avoid_: Credential rotation, reset of a connected departure.

**Operational policy**:
The applicable rules for eligibility, action windows, exceptions, and departure
completion within a declared operational scope.
_Avoid_: Display layout, universal rule inferred from one carrier's behavior.

**Customer attribute**:
A tenant-defined fact or contribution that adds customer-specific meaning to an
established operational entity.
_Avoid_: Replacement definition for acceptance, boarding, or authority.

**Field definition**:
The declared meaning and permitted values of an attribute within its applicable
operational scope.
_Avoid_: A particular passenger's value, a display label as the meaning.

**Field value**:
An attributed value of a defined attribute for one operational subject.
_Avoid_: Field definition, default value as proof of a source fact.

**Local contribution**:
Information entered within the customer's operation, distinct from an
observation supplied by an operational provider.
_Avoid_: Confirmed DCS outcome, correction of an upstream fact.

**Customer schema release**:
A published collection of customer field definitions with established meanings
and applicability.
_Avoid_: Provider payload, backend environment, collection of passenger values.

**Screen layout**:
The arrangement of authorized operational information and controls for a viewer.
_Avoid_: Permission grant, operational policy.

**Capture requirement**:
Information needed to complete a defined local information-entry form.
_Avoid_: Boarding prerequisite, a fact every provider must supply.

**Action precondition**:
Evidence or conditions required before requesting a specified operational action.
_Avoid_: Required display field, confirmed action outcome.

## Simulation and experiments

**Operational emulator**:
A synthetic operational provider that represents backend flight and passenger
facts and supported outcomes for demonstrations.
_Avoid_: Gate reader emulator, sample rows embedded in a screen.

**Gate reader emulator**:
A simulated gate reader that presents synthetic boarding-document data and
receives operational results.
_Avoid_: Boarding authority, passenger generator, proof of hardware compatibility.

**Scenario**:
A defined starting operation and a set of developments or exceptions to
exercise. Different runs can use the same scenario.
_Avoid_: Demo run, live flight feed.

**Demo run**:
One instance of simulated airline operations with its own passengers, flights,
progress, and participant actions.
_Avoid_: Scenario when referring to a particular execution.

**Simulation time**:
The operational time within a demo run. It can progress at a different rate
from the time experienced by its participants.
_Avoid_: Real time when the distinction affects the workflow.

**Synthetic operational event**:
A recorded occurrence within the simulated airline operation, such as a gate
change or a passenger completing check-in.
_Avoid_: Heartbeat as evidence of a business change.

**Run membership**:
A participant's permission to observe or act within one demo run.
_Avoid_: Knowing a run identifier or a reservation locator.

**Facilitator**:
A staff participant who controls a demo run and invites other participants.
_Avoid_: Airport agent when referring only to presentation controls.

**Developer mode**:
A participant's choice to see lab and diagnostic detail alongside operational
work. It changes what is shown. It grants no permission.
_Avoid_: Staff lab, facilitator role, a workspace grant.
