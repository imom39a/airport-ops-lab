# Airline operations baseline specification

Status: approved for implementation under delegated authority. Updated 2026-10-04.

## Purpose and approval

Build a neutral employee workstation and a shared operational emulator for
airline demonstrations and agent experiments. The first release completes a
domestic departure. It supports Home, flight and PNR search, seats, check-in,
simple bag acceptance, virtual document output, Gate, boarding, reconciliation,
and closeout. Two workstations can participate in the same staff run.

The user directly selected faithful workflows with a fresh neutral UI and
isolated visitor demos plus a staff lab. The user also accepted the first
departure journey and its core recovery cases. On 2026-10-04, the user delegated
approval of the remaining recommendations, except decisions requiring their
judgment. The [local decision map](../../.scratch/airline-operations-baseline/map.md)
records that provenance. This document consolidates the resulting contracts.

This specification defines implementation acceptance. The
[verification ledger](../development/verification-ledger.md) records completed
local and container evidence. Public deployment and airline interoperability
require separate verification.

## Evidence boundaries

| Category | Treatment |
| --- | --- |
| Confirmed product requirements | Neutral branding, faithful workflows, isolated visitor runs, staff collaboration, complete domestic departure, six recovery cases |
| Source observations | Lobby PNR servicing, flight context, Gate readiness, audit before boarding, snapshot followed by updates |
| Delegated design decisions | Stack, simplified policies, data fixture, run limits, command contract, simulation clock, delivery contract, UI direction |
| Unverified private terminology | FBS, PITs, and notebook BITS remain unresolved; no invented protocol or compatibility claim |
| Future customer validation | Airline-specific cutoffs, entitlement, boarding, crew, bag, assistance, and closeout policies |

The captured reference documents describe older systems. The capture date is
not evidence that their architecture is current. Use their workflow structure,
then consult the [systems research](../research/airline-systems-ecosystem.md),
[airport workflow research](../research/airport-workflow-baseline.md), and
[hosting research](../research/simulator-hosting-options.md) for verified context.

The workflow references are captured pages 43–46 for retrieval and PNR context,
52–59 for servicing, 69–76 for Gate, and 78–80 for scanning. Local screenshots
081, 129, and 141 were checked again during specification. Keep every original
image local and unchanged. Use fresh layouts and synthetic passenger records.
Captured seat-release wording and door-closure wording do not become lab rules.

## Application and deployment shape

Use React, TypeScript, and Vite for the employee workstation and facilitator
console. Use one TypeScript Node service for commands, queries, the scheduler,
and live delivery. The service can serve the built UI at the same origin.
Domain rules do not depend on React or the transport framework.

Use SQLite on a persistent local volume for one backend process. Store current
records, run clocks, pending scheduled actions, command receipts, and a bounded
change journal. Transient heartbeats remain in memory. This small durable store
allows reload, retry, restart, and multi-workstation collaboration to agree.
It does not require full event sourcing or an external message broker.

Deliver one portable container plus a local development command. The target is
a service with a writable persistent disk, TLS termination, and streaming HTTP.
Use a single writable instance. Back up with the database's supported online
backup mechanism. Verify the chosen SQLite runtime includes the WAL fixes noted
in the hosting research when dependencies are pinned.

On 2026-10-04 the user confirmed one executable monorepo for local use and simple
server deployment. Deliver the UI and backend together. Vercel is outside this
deployment path. Concrete server selection, account, credentials, and billing
approval belong to deployment. They do not block the portable implementation.

| Concern | Baseline contract |
| --- | --- |
| Dependencies | Pin supported runtime and library versions with a lockfile at bootstrap; do not copy the source's Angular version |
| Development | One documented command starts UI and service; load a fixture without cloud credentials |
| Production | One image serves UI and `/api/v1`; persistent database path supplied by configuration |
| Health | `/health/live` reports process health; `/health/ready` checks migrations, database, and scheduler recovery |
| Scale | One writer; no shared SQLite file across containers or network filesystem |
| Growth seam | Move the authority store and run locks to PostgreSQL when multiple backend writers are needed |
| Agent seam | Future tools call the same authorized command API; no kernel dependency in the baseline |

Worldstream's role remains undecided for a later concrete experiment. The
baseline logical boundaries remain useful regardless of that decision.

```mermaid
flowchart LR
    UI[Employee workstation] -->|HTTPS commands and queries| API[Operational authority]
    Console[Facilitator console] -->|Run controls and injections| API
    Clock[Persisted clock and scheduled work] -->|Same validated commands| API
    API --> Store[(Current state, receipts, pending work, journal)]
    Store --> Stream[Per-run SSE delivery]
    Stream --> UI
    Stream --> Console
```

This preserves the reference's logical host, orchestration, events, and read
view boundaries within one service. It emulates business behavior rather than
z/TPF execution, private feeds, or mainframe demand codes.

## Demo runs and access

Every record, query, command, receipt, and subscription belongs to a run. A
flight number, PNR locator, or URL is never sufficient authority to join one.
Use an opaque session cookie and server-held run memberships. Hash invitation
tokens before storage. Require membership on snapshot and SSE requests as well
as on writes. Production cookies use HttpOnly, Secure, and SameSite protections;
mutations require the expected origin and an anti-CSRF token.

Visitors receive a private run from a versioned preset. Staff sign in to the
lab with an operator credential supplied through deployment configuration.
The public deployment disables staff login until that credential is configured.
Use a modern password hash and rate-limit login. Do not embed an admin secret
in the UI or commit credentials. SSO can replace this boundary later.

| Participant | Allowed actions |
| --- | --- |
| Visitor airport agent | Search and operate their run; pause, resume, step, reset, and choose a bounded guided recovery preset |
| Shared airport agent | Search and operate the invited staff run; cannot invite, reset, export, or control the clock |
| Observer | Read snapshots and live updates; cannot perform operational or run commands |
| Staff facilitator | Operate the staff run; control time, add flights, inject supported faults, invite participants, reset, and export |

An airport agent registers a server-authorized workstation ID and Lobby or
Gate mode on entry. Each Gate workstation has its own virtual reader record.
The fixture reader supplies initial defaults for the first Gate workstation;
additional readers start unbound and require explicit binding. Registration
does not complete readiness checks. Lobby output devices may be shared, but
each output job identifies its requesting workstation.

A facilitator creates a single-use invitation valid for 15 minutes and one
role. Redeeming it creates a membership in the authenticated session. Revocation
ends its stream and denies subsequent requests. Joining a run must be an
explicit step; knowing its identifier or another passenger's locator gives no
access. AI agents will need their own scoped grants when experiments are added.

Defaults are demo operating limits, not airline rules:

| Limit | Default and behavior |
| --- | --- |
| Visitor creation | One active run per session; 5 creations per hour per admission key, with a server-wide cap of 20 active visitor runs |
| Visitor lifetime | Expire after 60 minutes without participant activity or 24 hours total; simulator events do not renew activity |
| Staff lifetime | Retain for 7 days unless explicitly exported and removed; inactivity pauses the clock |
| Flight and manifest bounds | At most 3 flight legs and 200 passengers per leg per run |
| Receipt lifetime | Retain through the entire writable run and its read-only retention; never delete receipts while commands remain possible |
| Admission failure | Return `RUN_LIMIT_REACHED` with retry information; do not silently reuse another visitor's run |

Reset atomically creates a new run ID from the same fixture and policy version.
It freezes the old run, links its replacement, and creates the requesting
owner's new membership while retaining read access to the old run through its
retention. Staff invitees must explicitly accept the replacement.
Old streams receive `run.replaced` and stop. New commands against the old run receive `RUN_REPLACED`
before their business rules run. Receipt lookup remains available to authorized
old members until retention ends. The new run never shares the old receipts.

Expiration ends membership access and clears the run after its configured
retention. A replacement frozen by reset remains readable for one hour for
visitor owners or for the remainder of the staff retention. Exports contain
fixture and policy versions, initial state, ordered accepted commands, outcomes,
clock controls, and final state. They contain no credentials or invitation
tokens. This is an experiment artifact; the bounded journal alone is not a
complete historical archive.

## Operational authority and commands

One command boundary owns operational changes. Employee actions, scenario
actions, virtual devices, and future AI tools enter through it. A live feed
cannot directly replace a seat, boarding state, or accepted bag. Validate the
current records at commit time rather than trusting a previous UI audit.

| Record | Meaning and invariant |
| --- | --- |
| Reservation | PNR locator, party, and booked itinerary; the locator is not a passenger or ticket |
| Passenger and itinerary segment | Synthetic traveller and booked journey; a segment links to a dated operating leg |
| Ticket coupon | Read-only usable entitlement for a segment in this release; boarding does not mark a ticket flown |
| Passenger leg | Seat, acceptance, blocking hold, and boarding for one passenger on one operating leg |
| Flight leg | Immutable run-scoped identity, origin date, route, schedule, gate, aircraft, and operational mode |
| Seat assignment | Unique `(run, leg, seat)` occupant; a boarded passenger retains the seat |
| Boarding document | Versioned virtual credential bound to run, passenger leg, and current seat; issuance and output are separate |
| Bag | Passenger-leg link, synthetic license plate, weight, acceptance, and separate loading observation |
| Readiness | Gate prepared, assigned aircraft, fixture crew-ready flag, and reader binding to the current leg and gate |
| Operation receipt | Original command envelope, actor, payload hash, outcome, simulation time, and committed cursor |
| Audit attempt | Scan or command attempt and its outcome; a rejected scan can be logged without changing the passenger |
| Scheduled action | Durable due time, stable order, action identity, and next execution outcome |

Counters derive from these authoritative records. Update materialized lists and
counts in the same transaction if they are cached. Do not store independent
boarding totals that can drift from passenger-leg states. Booking, acceptance,
boarding, bag loading, closeout, and aircraft movement remain separate.

Use `POST /api/v1/runs/:runId/commands` with this envelope:

```json
{
  "operationId": "client-generated-uuid",
  "command": "assignSeat",
  "workstationId": "authorized-workstation-id",
  "expected": {"passengerLegRevision": 3, "targetSeatRevision": 1},
  "payload": {"passengerLegId": "pax-001-leg-102", "seat": "20A"}
}
```

The server derives actor and role from the session. It checks membership,
workstation binding, and command permissions. It then looks up the receipt for
`(runId, actorId, operationId)`. An identical envelope returns its recorded
outcome. Reusing the identity with a different canonical payload, command, or
precondition returns `OPERATION_ID_REUSED`. Changing credentials cannot reveal
another actor's receipt. An authorized retry of a previously committed command
can return that receipt after reset; an unseen command cannot mutate a frozen run.

For a new operation, check that the run is writable, validate the command's
relevant revisions and current rules, then atomically commit changes, receipt,
audit, read views, pending work, and journal entry. Store rejected outcomes too.
A lost HTTP reply is resolved by retrying the same envelope or reading
`GET .../operations/:operationId`, never by inventing a new ID. Receipt contents
retain all accepted command inputs for export even when journal delivery history
is trimmed. Clock and simulator commands also produce receipts.

Use dependency revisions that affect the operation. An unrelated passenger's
bag update does not invalidate a boarding scan. A stale passenger or target
seat revision returns `STALE_CONTEXT` with current relevant records. The
transaction still rechecks occupancy, eligibility, flight mode, time, and
reader binding. An earlier audit cannot authorize a later conflicting write.

| Command | Required behavior |
| --- | --- |
| `assignSeat` | Require a usable coupon, compatible cabin, free target seat, and an unboarded passenger; replace an old seat atomically; revise the boarding document if already accepted |
| `resolveHold` | Airport agent clears a synthetic review hold with a reason; record actor and prior hold; no government clearance is represented |
| `checkIn` | Require usable coupon, assigned seat, no blocking hold, and an open check-in window; accept the passenger and issue a virtual boarding document |
| `acceptBag` | Require accepted passenger, open bag window, and policy-compliant weight and quantity; create a tag and virtual print job in the same operation |
| `printDocument` / `reprintDocument` | Request a separate output job for an issued pass or accepted bag; failure changes the job, not acceptance or entitlement; reprint retains document or tag identity |
| `completePrintJob` | Virtual device actor records success or failure once; never claims physical paper delivery |
| `bindReader` | Gate airport agent explicitly binds their authorized virtual reader to the current leg and gate; validate its binding revision, increment it, and invalidate the reader acknowledgement |
| `acknowledgeReadiness` | Record the task and current flight, gate, aircraft, and workstation context; changing a relevant binding invalidates that acknowledgement |
| `startBoarding` | Require the open policy window and current readiness; enter boarding mode |
| `pauseBoarding` | Allow an authorized airport agent to stop boarding in any writable, non-closed flight, including after its window closes or readiness is lost; retain boarded states |
| `boardPassenger` | Validate the virtual token, leg, document revision, current acceptance and hold, time, flight mode, and reader binding; set boarded exactly once |
| `observeBagLoaded` | Virtual ramp actor records loading for an accepted bag whose passenger has boarded; loading remains a separate observation |
| `closeoutFlight` | Require stopped boarding, closed check-in, complete accepted-passenger and accepted-bag reconciliation, and current readiness; record closeout, not physical departure |

Group check-in runs one operation per selected passenger. Return one explicit
outcome per passenger; never present a partially successful party as wholly
accepted. The UI preserves the remaining selections after a partial result.
First-release bag entry is also one bag per command. Payment, ticket exchange,
seat purchase, standby, unboarding, offload, and reopening closeout follow later.

Successful responses contain `outcome`, changed entity revisions, and a
`committedCursor`. Rejections contain a stable code, plain employee message,
and the affected current context. Use 401/403 for authentication or scope, 409
for stale context or identity reuse, and 422 for a business-rule rejection.
The same passenger scanned again with a new operation ID yields
`ALREADY_BOARDED` without another boarded transition. A wrong leg yields
`WRONG_FLIGHT`; an old seat document yields `DOCUMENT_OUTDATED`; a hold yields
`ELIGIBILITY_HOLD`. Attempt history never silently changes boarding eligibility.

Employee-visible receipt lookup distinguishes committed, rejected, and not
found, plus pending clock-control intents. Ordinary operational writes settle
in one transaction; a multi-beat clock control returns HTTP 202 while its
durable intent is pending, then exposes its final receipt. A pending browser
request does not mean the operation failed. A failed
printer does not mean check-in failed. A committed operation with delayed SSE
delivery shows its receipt and a view-catching-up indicator.

## Synthetic data and demo policies

Use the checked-in [starting fixture](fixtures/domestic-departure-v1.json) and
[policy file](fixtures/demo-domestic-v1.json). The fictional carrier is Lab Air.
`LAB` is a display code for this lab, with no assigned airline-code claim.
All names, locators, ticket displays, pass tokens, and bag tags are synthetic.
The aircraft is a fictional 120-seat narrowbody: 20 rows, ABC / DEF, with
Premium rows 1–3 and Main rows 4–20. Do not reuse a real carrier seat map.

The fixture clock starts paused at 2026-10-04 17:15 UTC, or 13:15 at JFK.
It is a simulated date, not a current flight feed. Use explicit airport IANA
time zones for display and date entry. The flight identity includes immutable
origin date, route, and leg ID; changing the departure estimate does not change
identity. Store instants in UTC, and show station-local time with its zone.

For this single-leg baseline, `originDate` is the UTC calendar date of the
original scheduled departure. Store its departure-station local date separately
for search and display. Add Flight converts the entered local date/time to an
instant before deriving that immutable origin date. A delay across midnight
changes neither the original date nor the leg ID.

| Flight | Route | Departure / arrival local | Booked | Seats assigned | Accepted | Bags accepted |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| LAB102 | JFK → BOS | 14:00 New York / 15:15 Boston | 96 | 80 | 56 | 48 |
| LAB204 | JFK → ORD | 15:00 New York / 16:20 Chicago | 18 | 12 | 6 | 6 |
| LAB308 | JFK → ATL | 16:00 New York / 18:25 Atlanta | 18 | 12 | 6 | 6 |

The fixture contains 132 adults in 66 two-person PNRs, 132 usable coupons,
68 issued passes, and 60 accepted bags. Initially nobody is boarded and no bag
is loaded. Readiness acknowledgements remain undone; assigned aircraft and
fixture crew-ready flags are already present. A few read-only wheelchair SSRs
provide operational texture without claiming assistance completion.

| Interactive record | Starting position and purpose |
| --- | --- |
| LAB100, Maya Rios and Noah Rios | Main cabin, no seat and not accepted; assign adjacent 20A/20B, check in, accept bags, output passes, and board |
| LAB101, Lina Patel | Premium seat 1A, not accepted, synthetic `REVIEW_REQUIRED` hold; resolve with a reason, then check in and board |
| LAB101, Owen Patel | Premium seat 1B; eligible background check-in illustrates per-person party results |
| Accepted passenger on LAB204 | Supplies a wrong-flight virtual pass for a LAB102 scan |

Seats 20A and 20B are initially free. Use 20A for the two-desk collision case.
Background seating chooses the lowest compatible free seat while excluding
those two presentation seats. It leaves the three interactive passengers for
employee work. Accepted passengers retain seat ownership during boarding.

The following are chosen lab policies. They require airline-specific review
before any customer asks the demo to represent their policies:

| Rule | First-release policy |
| --- | --- |
| Check-in | Open from T−240 minutes through strictly before T−30; usable coupon, matching assigned seat, and no blocking hold required |
| Bags | One bag per accepted passenger, up to 23 kg, strictly before T−30; no fee, payment, embargo, reroute, or override |
| Boarding | Open from T−30 through strictly before T−5; accepted passenger, current virtual pass, readiness, reader binding, and active boarding mode required |
| Seat changes | Compatible cabin and free seat; allowed before boarding; accepted passenger receives a revised pass; the current virtual credential must be presented; re-output is available and printer completion remains separate |
| Holds | Demo review only; airport agent resolves with a recorded reason; no passport or government clearance response |
| Readiness | Gate prepared, aircraft acknowledged, reader acknowledged for current binding, and fixture crew-ready flag; no universal crew-count rule |
| Closeout | At T−5 or later, stop boarding, reconcile all accepted passengers as boarded and all accepted bags as loaded, and require current readiness |
| Remaining bookings | Record a no-show observation for unaccepted bookings at closeout; do not cancel the PNR or alter coupon entitlement |
| Gate and delay changes | Recalculate cutoffs from the departure estimate; preserve origin date; pause boarding when the new time falls outside its window; gate change invalidates acknowledgements |

The baseline intentionally prevents closing out with an accepted passenger or
bag left behind. A presenter must complete that work or reset. Offload and
unboarding recovery are later features. Closeout does not simulate closing a
physical door, dispatch clearance, aircraft pushback, or takeoff.

Passes use a run-scoped virtual `SIM` token with document revision. Bag tags
use a ten-digit synthetic display license plate. Both are printable-looking
lab artifacts. The baseline makes no BCBP, scanner-hardware, baggage-message,
ticket-issuer, or airport-system interoperability claim.

Version the fixture, policy, generator, and scenario program separately. The
stored seed is 246104, but the enumerated fixture is the repeatability source.
Seed alone does not reproduce employee inputs. Export accepted envelopes and
their ordered outcomes for replay; a fresh AI experiment is a new run. The
default fixture retains its explicit date. Altering that fixture is a version
change; staff Add Flight can create another dated operation within a new run.

## Simulation time and facilitator controls

Use the [scenario program](fixtures/departure-program-v1.json). Runs start
paused, so the presenter can explain their starting operation. Operational
commands work while paused if the current simulation time permits them. Resume
defaults to 4×; visitors can choose 1×, 4×, or 8×, and staff can also choose 16×.
All operational windows use simulation time. Invitations, run retention,
preview expiry, participant presence, and virtual print completion use wall
time. Show simulation time and speed plainly in the UI.

The scheduler wakes periodically, calculates due work, and processes a stable
order of `(dueTime, tieOrder, workId)`. Each action has a durable identity and
uses the command boundary. A pulse is only a wake-up. Node timer timing is not
an operational guarantee. Use a roughly 250 ms wake interval and a clock
checkpoint at least once per wall-clock second while running. Checkpoint at
each command, pause, speed change, and scheduled transition too.

Serialize clock advancement, employee commands, and simulator commands through
one authority queue per run. Simulation time never decreases. Settle due work
up to a captured target before evaluating the next employee command at that
settled time. Internal scheduled commands execute inside that queue rather
than making an HTTP call back into the same queue. One SQLite writer is not
by itself a substitute for this multi-transaction ordering contract.

Before Step or Advance begins, persist a clock-control intent with its original
operation identity, canonical envelope, resolved target instant, and work
identity. An identical retry attaches to that intent, not a newly selected
next beat. Recovery completes the already accepted intent before admitting new
commands for that run, then pauses and returns its final receipt. This is
completion of requested work, not catch-up for elapsed server downtime.

At the resolved target, settle the control receipt with executed, skipped,
and blocked beat outcomes. Blocked logical work stays pending for its next valid
context; it never keeps a clock-control intent waiting for employee input.
Recovery can therefore finish the intent and admit the employee command needed
to rebind a reader or start boarding. If a schedule change moves a milestone,
retain the accepted target instant and report the moved boundary. The next
control resolves a new target from current records rather than silently changing
the original request.

Advance to each due action in order, atomically persist its outcome and next
work, then persist the requested clock target. Retrying an uncertain attempt
after a process failure uses its existing operation identity. Already satisfied work is
marked skipped; a conflicting employee change is never overwritten. A blocked
action waits for a relevant valid state change or a future retry time rather
than spinning on the same due timestamp.

Preflight-block ineligible work without issuing a business command. Preserve
its stable logical work ID. If an issued command returns a settled rejection,
persist that outcome and a new attempt identity before retrying after a relevant
context change; the old rejected receipt must never be reused as a new attempt.
Execute resumed work at `max(originalDueTime, currentSimulationTime)`, and
schedule the next boarding cadence from its actual successful execution time.
Never rewind the clock to the original blocked deadline.

`Step next activity` processes the next due operational beat and then pauses.
`Advance to milestone` processes all intervening due work and pauses at the
next check-in/boarding boundary or closeout time. It does not start boarding
or close out a flight for the employee. Confirmation copy names the target
simulation time. The presenter can use this to avoid waiting through dozens
of background boardings while keeping their order and records coherent.

A visible workstation sends participant presence every 30 seconds. Presence
and participant requests renew activity. Generated work, SSE connections, and
server heartbeats do not. After five minutes without visible participant
presence or requests, pause the simulation. Expiration uses the longer run
lifecycle deadline. Keeping a background browser tab open does not run a
visitor simulation indefinitely.

On restart, finish any pending accepted clock-control intent, then pause every
previously running run at its last durable checkpoint. Emit a recovery fact and
show `Paused after restart`. There is no
automatic catch-up across downtime. A forced termination may lose idle clock
advancement since the last checkpoint, bounded by one wall-clock second of
the selected speed; committed actions and their simulation timestamps remain
durable. Clean shutdown checkpoints and pauses runs before exiting.

Virtual print completion uses wall-clock work, independent of the paused
operational clock. Its default 500 ms completion produces a success or failure
observation through `completePrintJob`. Pending device work also survives
restart. Print completion is simulated output, not proof of paper handover.
Virtual ramp loading uses simulation time and is separately attributed.

| Generated activity | Behavior |
| --- | --- |
| Background check-in | On LAB102, process Owen and passengers 061–096 at 20-second simulation intervals from T−44 through T−32; assign a compatible free seat if needed, then check in |
| Companion check-in | Eligible remaining passengers use 30-second intervals from each leg's T−44; the flight number alone never selects a global record |
| Background boarding | Wait for employee-started boarding and valid readiness; board eligible background passengers at 10-second intervals; leave the three interactive passengers to the employee |
| Virtual ramp | Observe each accepted bag loaded 30 simulation seconds after its passenger boards; do not set loaded merely because check-in or boarding happened |
| Gate change / delay | Core recovery changes LAB102 from B12 to B18 and delays it by 15 minutes once at original T−28; publish the new context, invalidate readiness, and pause boarding if required |
| Printing fault | Core recovery fails the next lobby pass output once; a separate reprint can succeed without a second check-in |

The staff console has three presets: Normal, Core recovery, and Empty lab.
Visitors get the first two. Empty lab retains station and seat-layout templates
but no flights, PNRs, passengers, devices bound to flights, or pending activities.
It provides a clean starting point for Add Flight instead of exceeding the
three-flight limit of the standard fixture.

| Control | Scope and output |
| --- | --- |
| Pause / resume / speed / step | Run control receipt, updated clock anchor, and semantic live fact |
| Reset | New run ID with fencing and explicit participant rejoin |
| Add Flight | Staff-only preview followed by an atomic validated commit |
| Change gate / delay | Staff chooses target leg and change; accepted command updates current records and readiness |
| Fail next output | Staff chooses a virtual printer; arm one failure and report when consumed |
| Delay live delivery / lose next HTTP reply | Staff-only per-workstation transport faults; authority still commits normally |
| Export | Staff-only experiment artifact with initial state, full receipt inputs, clock controls, and final state |

Add Flight collects a lab flight number, origin and destination, origin local
date, departure local time, arrival instant or duration, gate, supported layout,
and a Small (18) or Standard (96) synthetic manifest profile. Interpret times
using the selected stations' zones; reject ambiguous or nonexistent local
times rather than guessing. Require departure at least 45 simulation minutes
ahead, different airports, unique dated leg identity, and a manifest within
layout capacity. The chosen layout caps these profiles at 120 seats, even
though the service's general per-leg passenger bound is 200.

Preview shows local and UTC times, exact passenger/PNR/seat/bag counts, seed,
policy version, background schedule, and validation failures. It returns an
immutable preview ID valid for 15 wall-clock minutes. Add Flight revalidates
capacity and time against the current run, commits the previewed records and
scheduled work together, and begins activity when the run resumes. If time
has moved too far or the preview expired, require a fresh preview. Do not
silently regenerate a different manifest at commit. Actual commercial flight
lookup, schedule ingestion, and uploaded passenger files are later features.

## Live state, reconnect, and recovery

Use HTTPS commands and queries, plus one ordered SSE stream per run. The
service publishes committed facts from the durable journal. Memory notifications
can wake a streamer, but they are never its only source of truth. The complete
run's public operational projection has one sequence. Do not filter it by
flight and then interpret skipped run sequences as lost data.

`GET /api/v1/runs/:runId/snapshot` reads state and its cursor in one consistent
database transaction. It includes run ID, fixture and policy versions, clock,
flight and PNR projections, passenger legs, seats, documents, bags, readiness,
and recent audit outcomes. Membership secrets, password data, invitation tokens,
and other actors' private receipt envelopes are not projection data.

```json
{
  "runId": "run-uuid",
  "cursor": {"runId": "run-uuid", "sequence": 314},
  "clock": {"state": "paused", "simulationTime": "2026-10-04T17:30:00Z", "speed": 4},
  "state": {"flights": [], "passengerLegs": []}
}
```

The example omits full fixture records for space. Open
`GET .../events?after=314` only after that snapshot is installed. First replay
every retained journal record after 314, then tail from the last replayed
sequence. Recheck the database while handing over to live delivery. Registration
or commit timing cannot leave a gap between replay and notification listening.
Include the run ID in SSE `id`, such as `run-uuid:315`.

Each journal record carries a schema version, run ID, sequence, simulation
time, wall-clock commit time, operation correlation, and typed full entity
updates or explicit tombstones. Update one complete transaction in the client
store before advancing its applied cursor. Several entities changed by one
operation are applied together. CloudEvents 1.0-compatible identity, source,
and type fields can wrap the event; the run sequence supplies ordering.
Neither a CloudEvents ID nor SSE arrival order supplies business authority.

The client ignores an already applied sequence. A higher-than-next sequence,
unknown schema, invalid entity revision, or mismatched run ID triggers resync.
Keep the last applied cursor separate from EventSource's last received ID.
On disconnect, close that EventSource and recreate it with the applied cursor,
so automatic retry cannot skip an event that was received but not applied.
Reconnect uses a short capped backoff. The UI displays reconnecting or catching
up, preserves selected PNR and inputs, and avoids submitting buffered writes.

Retain up to 10,000 journal records per run or 24 wall-clock hours, whichever
bound is reached first. Receipts and current state have their longer run
lifetime. A stream request with an expired cursor receives a
`resync.required` control event with the current floor and then closes. The
client fetches a new snapshot, replaces the complete projection, and resumes
from its cursor. A JSON catch-up endpoint can return HTTP 410 for the same
condition; native EventSource clients do not need to inspect an HTTP error body.

Use a 15-second ephemeral SSE heartbeat. It does not change the journal
sequence, renew participant activity, or represent an airline event. If the
backend pauses after restart, the recovery update carries the changed clock
state. A full page reload starts with a snapshot. If a run was replaced, show
the replacement/join action and discard its old write context; never replay old
requests into the new run.

A command response provides its committed cursor and authoritative changed
records. The UI can display the receipt immediately. It may merge those entity
records by revision without advancing the SSE applied cursor past unseen
transactions. The stream later delivers the same fact once, with duplicate
entity revisions ignored. This prevents a fast response from hiding another
workstation's intervening change.

On an uncertain command reply, retain the original operation envelope. Ask
the receipt endpoint or retry it before offering a new operation. During an
unconfirmed resync, disable critical boarding/closeout controls and refresh
their current context before enabling them. Search and already loaded records
can remain visible with an explicit freshness indicator.

The first transport faults are a 5-second per-workstation live delivery delay
and one lost successful command reply. Delayed delivery never delays the
authority commit; missed in-memory signals recover from the journal. Restore
normal delivery by draining retained facts in order. A bounded-journal expiry
exercise forces snapshot recovery. The baseline does not need an external bus
or a deliberately stale asynchronous projector to demonstrate these cases.

## Employee workstation direction

Use an Operations desk layout: a compact navigation rail, persistent dated
flight and PNR context, a dense central work list, and an adjacent action
inspector. This direction was selected under delegated approval after a local
browser comparison of three layouts. The user has not performed a visual review
in this session. Production work must rewrite the prototype and meet the
acceptance checks below.
The [UI reference research](../research/airline-workstation-ui-references.md)
compares captured workflow screens with official Amadeus, Sabre, SITA, Navitaire,
IBS, and Lufthansa Systems materials. Direct local observations and historical
external descriptions are labeled separately from current vendor claims.

Use fresh neutral branding, light work surfaces, restrained borders, readable
status labels, and one primary action accent. Use words and icons with colors.
Times and counters use tabular numerals; locators, seats, and tags can use
monospace. Keep decorative imagery outside operational work. The product's
employee copy should explain the action, its result, and recovery; technical
transport and database details belong in staff diagnostics.

| Screen | Required work and persistent context |
| --- | --- |
| Home | Station, workstation, upcoming dated departures, device summary, recent PNRs, and Flight/Reservation search |
| Search | Accept flight designator or number with station/date, exact PNR locator, or passenger surname; disambiguate in a results table; resolve only within the authorized run |
| Lobby PNR | Locator, party, route/date, cutoff and per-person acceptance/hold status; retain traveller selections across Overview, Seats, Bags, and History |
| Seats | Fictional 120-seat map, cabin labels, occupied/free/selected legend, active passenger name, current seat, and explicit assignment result |
| Bags and output | Per-passenger bag entry, quantity/weight validation, tag identity, independent output-job status, and reprint action |
| Gate | Dated flight, gate, mode, reader binding, capacity, accepted/boarded/remaining counts, passenger categories, readiness and selected-passenger detail |
| Scanning | Stable input, processing state, latest passenger/seat/result, reason and next action, plus recent attempt history; Enter submits the scanned virtual token |
| Reconciliation | Outstanding accepted passengers and unloaded bags with links to the relevant work; explicit stop-boarding and closeout actions |

Opening a PNR can select its party for servicing, but seating always names one
active passenger. A group command shows the exact target count and per-person
results. Search by surname never chooses a passenger silently. An empty result
explains the active run, station/date filters, and how to change them.

Keep primary actions in the current workspace. Use a dialog for a focused
choice or a required hold-resolution reason, then restore focus. Keep local
validation by the affected row. Flight-wide blockers stay near the flight
header. A rejected operation includes the current state and a direct retry
or recovery path; it does not clear the employee's unrelated edits.

Live updates preserve selected PNR, active traveller, filter, scroll position,
and scanner focus. Update rows by stable identity rather than rebuilding the
whole screen. A gate change must be conspicuous and must not silently bind
the reader to the new gate. The employee acknowledges its new context before
scanning resumes. An outdated pass links back to output/reprint.

After a gate change, `Bind reader to B18` explicitly changes the employee's
reader binding and revision. The airport agent then acknowledges current
readiness and restarts boarding when the policy permits it. A readiness
checkbox alone cannot mutate the reader or bypass a stale binding.

Show `Recording`, `Completed`, `Already boarded`, `Review required`,
`Wrong flight`, `Output failed`, and `Reconnecting` as distinct states. Give
the last scan result a persistent place; a transient toast alone is insufficient.
Successful scanning restores the input focus. Errors keep the input available
while exposing the reason and next step. Avoid hotkeys that intercept text
entry or standard browser behavior.

Review primarily at desktop sizes around 1440 × 900 and 1280 × 800. Aim for
36–40 px roster rows and at least 12 visible passengers beside the inspector.
These are neutral design targets, not source measurements. At 1024 px width,
move the inspector below the table if needed. At narrow widths keep context
and the main action available; no claim of a fully optimized mobile agent
workstation is required for the first desktop baseline. Use semantic tables,
visible focus, labeled controls, adequate contrast, and keyboard paths.

The [throwaway prototype](../../.scratch/airline-operations-baseline/prototypes/README.md)
contains Operations desk, Flight command board, and Passenger workspace on
one URL. Home and Lobby servicing were exercised in Operations desk, and
all three Gate layouts were compared in the in-app browser at 1280 × 720.
The review checked synthetic seating/check-in/bag counts, output failure and
retry, readiness, first/duplicate/wrong-flight scans, gate/delay change, explicit
reader rebinding, a successful post-recovery scan, input arrow-key behavior,
layout switching, and query-parameter reload. No browser errors appeared.

The full primary artifact is preserved on local branch
`prototype/airline-workstation-layout-20261004`, commit
`837d2164658570f4651d12be18526867b5d47ea7`. Main keeps this direction and contracts.
The prototype has no backend, persistent state, physical device integration,
or proof of shared live operation. Its checks do not satisfy runtime acceptance
for the application. Use its structure as input, not as production code.

## Baseline acceptance

The implementation must prove the complete story through browser, API, and
stored state. A screenshot, local counter, or scripted success message alone
does not satisfy a check. Start each independent recovery test with a fresh
run or explicit reset. Use two separate browser sessions for collaboration.
These checks define required runtime acceptance. The
[verification ledger](../development/verification-ledger.md) records current
results independently of the earlier planning checks.

| Check | Observable pass condition |
| --- | --- |
| Complete departure | From Home, find LAB102 and LAB100, assign 20A/20B, check in Maya/Noah, accept and output their bags/passes, resolve Lina's hold and check in, prepare Gate, board the three interactive passengers, run background work, observe bag loading, stop boarding, and close out at or after T−5 |
| Final normal counts | LAB102 has 96 accepted and boarded passengers, retained unique seats, 50 accepted and loaded bags after the two interactive bags; closeout leaves PNR and coupon entitlement intact |
| Shared operation | Lobby and invited Gate sessions see the same committed records and counters without manual reload; selections and scan focus survive updates |
| Duplicate boarding scan | Same operation envelope returns the same receipt; a new scan identity returns `ALREADY_BOARDED`; stored boarded count increases only on the first accepted transition |
| Wrong-flight scan | Scan a LAB204 document at LAB102; receive `WRONG_FLIGHT` and an explicit attempt result, with neither flight's passenger boarding state changed |
| Seat collision | Two sessions race for free 20A; exactly one assignment commits; the loser sees current occupancy/stale context and can choose another seat; no transient double occupant in storage |
| Eligibility hold | Lina's check-in is blocked, the rest of the selected party reports individual outcomes, reasoned hold resolution is audited, and a subsequent eligible check-in succeeds |
| Failed output and reprint | Fail a pass output after acceptance; retain passenger acceptance and issued document identity; retry/reprint succeeds without a second acceptance; bag output follows the same separation |
| Gate change and delay | Core recovery changes B12→B18 and +15 minutes; both workstations see new times/context; old reader cannot board; explicit rebind, current acknowledgements, and the new window allow boarding to resume |
| Current seat and pass | Move an accepted, unboarded passenger's seat; old document is rejected, presentation of the current virtual credential boards the passenger independently of printer completion, and the original seat becomes available |
| Reconciliation | Unboarded accepted passengers and unloaded accepted bags block closeout with actionable lists; accepted counts and booked counts are not conflated |
| Add Flight | In a staff Empty lab run, preview and add a coherent dated leg; records/counts match preview, activity uses the same commands, invalid dates/overcapacity/expired previews reject, and reset is repeatable |

Recovery and isolation must also pass:

| Check | Observable pass condition |
| --- | --- |
| Lost command reply | Commit a write, drop its successful HTTP reply, then recover its original receipt; altered input under the same identity rejects and no second business transition occurs |
| Live delivery lag | Delay one workstation 5 seconds; authority and receipt stay committed, ordered replay catches up, and the UI preserves work while labeling freshness |
| Snapshot/stream race | Commit between snapshot read and stream registration; the subscriber receives that transaction exactly once in its applied sequence |
| Duplicate/gap/expiry | Inject duplicate delivery, an ordering gap, and an expired cursor; duplicates do not inflate counts, gaps/expiry replace state through a fresh snapshot, and future updates remain ordered |
| Restart | Interrupt during a command, a virtual output job, and a multi-beat clock control; restart retains committed records, reconciles uncertain attempts and the fixed control target, admits recovery commands, and pauses without downtime catch-up |
| Blocked generated work | Employee-started boarding and gate rebinding unblock pending work at current time; settled rejected receipts do not poison future attempts; employee changes are never overwritten |
| Reset fencing | Old clients cannot submit new writes to the replacement; authorized old receipt reads still work; invitees explicitly rejoin the new run |
| Run isolation | Another visitor cannot query, stream, or mutate a run by guessing its URL, locator, document, or record ID; observer writes and unauthorized facilitator actions reject |
| Pause and expiry | Operational time freezes while paused, virtual print completion still happens, wall-time invitations/preview/lifecycle expire, and absent participants cause an inactivity pause |
| Export | Staff export has initial state, versions, accepted and rejected receipt inputs/outcomes, generated attempt identities, clock controls, and final state; credentials and invitations are absent |
| Backup and restore | Restore a supported backup to a new local instance; state, receipts, pending work, and history floor agree; recovery policy pauses the restored runs |

Verify keyboard search, traveller selection, seat assignment, required-reason
dialogs, scan Enter, and focus restoration. Check meaningful status text without
color, contrast, semantic tables, empty states, loading, offline, conflict, and
partial results. Review Home, Lobby, and Gate at 1440 × 900 and 1280 × 800;
check that 1024 px layout keeps context/actions reachable. Narrow screens must
remain usable for reading; the first employee target is desktop.

For a local performance check, exercise 20 active visitor runs plus one staff
run with two workstations. Record machine, speed, latency, and resource use.
Aim for local command feedback within 500 ms at the 95th percentile and visible
cross-workstation updates within one second under normal delivery. These are
lab acceptance targets, not claims about carrier throughput or a cloud SLA.
No console errors, missed due work, clock regression, or inconsistent counts
are acceptable. Revise limits from measured evidence if the chosen machine
cannot meet them; do not silently claim success from an unloaded screenshot.

## Implementation handoff

Use a small TypeScript workspace with separate employee UI, service, domain,
and shared contract modules. Keep one deployable backend and one static UI
build; an extra orchestrator or microservice platform is unnecessary.

```text
legacy/workstation/    React screens, client state, queries, SSE, and receipt feedback
apps/service/        HTTP/auth, SQLite transactions, run queue, scheduler, and streams
packages/domain/     Flight/passenger rules and coherent operational transitions
packages/contracts/  Versioned runtime-checked command, projection, and event schemas
```

This layout is implemented in the current monorepo.
Use pnpm workspaces and a pinned package-manager version at bootstrap. Document
one `pnpm dev` command, `pnpm test`, `pnpm build`, and a container start command.
Provide a seed/run reset command, migrations, sample configuration without
secrets, persistent volume setup, health checks, and backup/restore instructions.
Select supported dependency versions and SQLite driver at bootstrap against
official documentation. These reversible implementation details do not require
another product interview. Keep the captured architecture as context rather
than copying its obsolete dependencies.

| API surface | Contract |
| --- | --- |
| Session and staff sign-in | Opaque cookie, CSRF, admission/login limits, disabled public staff login until configured |
| Run creation and invitations | Visitor presets, staff Empty lab, scoped roles, bounded lifecycle, single-use invites |
| Workstation registration | Server ID and mode, authorized virtual devices, explicit reader binding |
| `GET /runs/:runId/search` | Typed run-scoped results; station/date filter flights, while exact PNR/surname retrieval spans the authorized run |
| `GET /runs/:runId/history` | Authorized, paged PNR/flight facts from retained receipts; original actors/records/credential revisions; excludes private envelopes and replacement snapshots |
| `POST /runs/:runId/commands` | Versioned envelope, relevant preconditions, authorization, durable outcome and cursor |
| `GET /runs/:runId/operations/:operationId` | Authorized receipt or pending intent lookup; distinguish not found from rejected |
| `GET /runs/:runId/snapshot` and `/events` | Consistent projection/cursor and ordered durable SSE recovery |
| Flight preview and `addFlight` | Immutable exact preview, wall-time expiry, current-time/capacity validation |
| Staff export | Complete retained receipt inputs and run versions, no credentials |

All paths above are under `/api/v1`. Run reset, clock controls, scenario
injections, and Add Flight use the same command identity/outcome discipline.
Auth and invitation storage have their own access boundaries; they do not
appear in public operational projections.

| Milestone | Deliverable and gate |
| --- | --- |
| Foundation | Bootstrap workspace and container, migrations, fixture validation, run scopes, per-run queue, domain rules, receipts, and snapshot/SSE contract tests |
| First working slice | Real Home→PNR→seat→check-in→Gate→board in two sessions, using authoritative backend state and a paused/resumed simulator; internal milestone only |
| Complete operational baseline | Bags, document jobs, holds, current readiness, all six recovery cases, coherent background activity, closeout, Add Flight, restart/reconnect/reset, and export; pass the acceptance tables |
| Company showcase | Neutral branding and interaction polish, actual hosted smoke test, operational configuration, backup/restore, staff access, clear demo disclosure, and measured limits |
| Later experiments | Agent tools, standby/unboard/offload, richer operations, standards adapters, and a separate Worldstream decision against a concrete use case |

Use meaningful domain tests for invariants and policy boundaries, service tests
against a real temporary SQLite database for concurrency/retries/recovery, and
browser tests for the complete story. Control simulation time directly rather
than sleeping through deadlines. Exercise failure after a commit and before a
reply. Keep UI-only rendering checks separate from authority and delivery proof.
Log run, operation, work/attempt identity, outcome, cursor, and simulation time
so a presentation failure can be explained from its actual committed records.

The completed [decision map](../../.scratch/airline-operations-baseline/map.md)
and [handoff index](../../.scratch/airline-operations-baseline/spec.md) point to
this specification. The application is implemented locally. The verification
ledger and fresh fidelity review record runtime acceptance and corrections.
Hosted resources and public publication remain separate.

## Planning verification and remaining boundaries

The planning work checked the linked fixture records, unique identities/seats,
cabins, entitlement links, bag weights, exact initial counts, and scenario
exclusions. A read-only contract review checked the selected recovery cases,
clock ordering and intent recovery, paused printing, blocked work, reader
rebinding, reset access, and SSE recovery. Its material findings were corrected.
The local prototype browser review is recorded above. Planning checks did not
prove runtime behavior. Subsequent local/container acceptance, backup/restore,
and actual multi-session live operation are recorded in the verification ledger.
Cloud performance and public hosting still require their own evidence.

There is no unresolved product decision blocking the first local build.
The exact cloud account/provider, spending, credentials, and public publication
belong to deployment and still need their actual authorized setup. Future human
visual feedback and airline subject matter review can refine versioned UI and
policies. They do not turn synthetic policies into production airline claims.
Private feed schemas, actual host execution, live passengers, real payments,
government clearance, physical devices, full load control, standby, unboarding,
and Worldstream integration remain outside this first planning destination.
