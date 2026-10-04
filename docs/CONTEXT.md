# Airline Ops Lab language

These terms describe the airline operations domain and the simulated operations
used in this lab.

## People and reservations

**Airport agent**:
A human employee who serves passengers or manages a departure at an airport.
_Avoid_: Agent when the reader could confuse the employee with an AI agent.

**AI agent**:
A software participant that investigates or performs delegated operational work.
_Avoid_: Airport agent, virtual passenger.

**Passenger**:
A person travelling on an itinerary. A passenger can belong to a reservation
with other passengers.
_Avoid_: PNR as a name for a person.

**PNR**:
A Passenger Name Record that contains a reservation, its passengers, and its
itinerary. Its record locator identifies the record within a reservation system.
_Avoid_: Ticket, boarding pass, passenger ID.

**Itinerary segment**:
A booked part of a passenger's journey. A segment and an aircraft's operating
flight leg are distinct concepts, even when they correspond one to one.
_Avoid_: Flight leg when referring to the booking.

**Ticket coupon**:
A part of an electronic ticket that represents the entitlement for a journey
segment. Reservation, ticket, and acceptance states are separate.
_Avoid_: PNR segment status, boarding status.

## Flight and airport operations

**Flight leg**:
One dated aircraft operation from a departure airport to an arrival airport.
A flight number alone does not identify a unique flight leg.
_Avoid_: Flight number as the entire identity.

**Station**:
The airport at which an airport agent works or an operational activity occurs.
_Avoid_: Gate when referring to the whole airport.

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

**Passenger leg**:
A passenger's operational participation in one dated flight leg, including
seat assignment, check-in acceptance, holds, and boarding.
_Avoid_: PNR, itinerary segment when referring to operational status.

**Boarding document**:
A credential issued for an accepted passenger on a flight leg. Issuance and
successful document output are separate occurrences.
_Avoid_: Proof that the passenger boarded or received physical paper.

**Bag acceptance**:
Recording that a bag was accepted for carriage on a passenger's flight leg.
_Avoid_: Bag loading.

**Bag loading observation**:
A record that an accepted bag was placed on an aircraft for a flight leg.
_Avoid_: Acceptance, automatic consequence of passenger boarding.

**Unboard**:
Reversal of the recorded boarded status while retaining check-in acceptance
under the lab's baseline vocabulary.
_Avoid_: Offload, cancellation.

**Offload**:
Removal of a passenger from a departure's accepted travel plan. It is distinct
from unboarding and from physically removing the passenger's bags.
_Avoid_: Unboard, automatic bag unload.

**Closeout**:
Final reconciliation and recording of a departure's passenger operation.
It is distinct from a physical door closure or aircraft departure.
_Avoid_: Door closed, airborne.

**SSR**:
A Special Service Request associated with a passenger's travel, such as
wheelchair assistance. A recorded request does not prove service fulfilment.
_Avoid_: Completed assistance task.

## Simulation and experiments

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

**Operation receipt**:
The recorded input and outcome of an identified operational request.
_Avoid_: Proof of physical device output or a live notification.

**Facilitator**:
A staff participant who controls a demo run and invites other participants.
_Avoid_: Airport agent when referring only to presentation controls.
