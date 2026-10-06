# Station operational emulator

Choose **Station operations** in the private demo or staff preset selector.
Scoped demo workspaces offer the same preset when the actor can start a run.
It starts paused at 13:15 EDT on October 4, 2026. It uses the normal durable
authority and the shared [station read contract](station-board-read-contract.md).

The named `station-movements-v1` fixture has a sixteen-flight bound. Normal,
Core recovery and employee Add Flight retain their original three-flight bounds.
The preset preserves the original LAB102, LAB204 and LAB308 departures and their
dated IDs, passengers, reservations, documents and bags. Each additional flight
reuses the compact fixture's linked synthetic records under a distinct namespace.
Its passengers, journey segments, coupons, boarding documents, bags and seats
belong to the actual run flight. They are available to supported origin servicing;
an arrival row does not establish passenger authority.

The fixture construction and literal UTC schedules live in
[`station-scenario.ts`](../../packages/domain/src/station-scenario.ts).
Its synthetic version is `curated-station-linked-v1`. This is a curated provider
setup, independent of employee Add Flight admission.

| Flight | Exact dated ID | Demonstration |
| --- | --- | --- |
| LAB610 | `leg-610-20261004` | BOS–JFK, aircraft airborne, arrival estimated at 14:10 EDT, explicit landing and gate arrival later |
| LAB611 | `leg-611-20261004` | Completed ATL–JFK arrival with separate gate and runway observations |
| LAB612 | `leg-612-20261004` | JFK departure scheduled at 23:50, estimated at 00:20 the next day |
| LAB613 | `leg-613-20261004` | BOS departure on October 4, scheduled JFK arrival on October 5 |
| LAB614 | `leg-614-20261004` | Scheduled gate time with an unavailable station estimate |
| LAB615 | `leg-615-20261004` | Explicit canceled observation, retained in calendar, unavailable for passenger operations |
| LAB616 | `leg-616-20261004` | Diverted ATL–JFK operation observed arriving at BOS; no actual or gate is invented at JFK |
| LAB617 | `leg-617-20261004` | Past estimate without an actual; movement confirmation remains overdue |
| LAB618 | `leg-618-20261004` | Missing arrival schedule, estimate and gate in the adapter view |
| LAB619 | `leg-619-20261004` | Later JFK movement inside Next 8 hours and outside Next 4 hours |
| LAB621 | `leg-621-20261101` | First New York 01:30, at 05:30 UTC with GMT−4 |
| LAB622 | `leg-622-20261101` | Second New York 01:30, at 06:30 UTC with GMT−5 |
| LAB623 | `leg-623-20260308` | 23:30 on the 23-hour New York spring day, with a March 9 UTC instant |

Completed curated passenger operations declare their closeout independently of
aircraft observations. Accepted passengers have corresponding boarding and bag
loading facts. Unaccepted passengers retain explicit no-show observations.
These synthetic narratives do not claim real physical effects.

## Clock and background observations

Run controls use the persisted simulation clock. Refresh leaves a paused clock
unchanged. **Advance and pause** to LAB204's Boarding open milestone moves the
clock to 14:30 EDT and processes intervening activity in order. The Station
program records LAB610 landing at 14:00 and gate arrival at 14:10 through
`observeFlightMovement`. Normal receipts, revision checks, audit, SQLite
persistence and SSE carry those observations. Restart preserves pending work
and pauses at the last durable checkpoint. A later explicit observation cannot
be overwritten by a pending scenario observation of the same milestone.

LAB610 then leaves Upcoming because its gate arrival was recorded. Passenger
closeout alone does not complete a station movement. Next 2/4/8 hours use elapsed
UTC time. Calendar membership keeps the scheduled station date and the original
origin date. Search November 1 for both repeated hours, or March 8 for the
short-day example.

## Explicit facilitator observations

The emulator exposes `observeFlightMovement` through the existing
`POST /api/v1/runs/:runId/commands` boundary. It is a facilitator control,
independent of Station viewing. Use a fresh operation UUID, the current flight
revision and the registered origin workstation. Supply `flightLegId`,
`milestone` (`gate-departure`, `takeoff`, `landing`, `gate-arrival`) and the
observed UTC instant. Gate arrival also requires its actual `station`; `gate`
is optional. Other milestones do not accept arrival station or gate context.

Observed time cannot exceed simulation time. Available milestones must follow
gate departure, takeoff, landing and gate arrival order. Missing milestones stay
missing. A valid correction uses a new operation ID, retains the dated flight
and source namespace, and records the prior observation. The flight retains the
latest thirty-two observation entries; original command receipts retain their
normal run lifecycle. Retrying the original input recovers its original receipt.
Changing an input under that operation ID rejects reuse.

Aircraft observations remain separate from `closedAt`. They can be recorded
after passenger closeout. Observed movement stops active boarding and fences
further passenger operations. Canceled or diverted source status also fences
passenger work. This preset adds no cancellation or diversion transaction.
An observation at a different arrival station cannot assign that airport's gate
to the scheduled destination.

## Partial observations

`Flight.stationUnavailable` declares the curated emulator adapter's unavailable
schedule, estimate or arrival-gate observations. The adapter omits those fields
before it serves the canonical read surface. The passenger kernel keeps the
required facts for its independent synthetic operation contract. Station reads
do not fill unavailable observations from that kernel.

LAB614 therefore uses an explicitly labeled Scheduled fallback, without an
estimate or variance. LAB618 belongs in Date unavailable or Time unavailable,
outside the dated or timed match count. Its presence qualifies query coverage.
Missing actuals do not imply completion or cancellation. Connected sources
never receive these emulator records as substitutes.

## Public evidence

[`station-emulator.test.ts`](../../tests/api/station-emulator.test.ts) exercises
HTTP creation, station reads and details, passenger records, commands, receipts,
SSE and actual service restart. It uses literal schedules, dates and offsets.
Failed initial probes and subsequent green logs remain in the parent checkout's
`.scratch/station-board/red-02/`. Acceptance uses the
[ticket 02 plan](../agents/acceptance/station-board-02.json) and separate reviews.
