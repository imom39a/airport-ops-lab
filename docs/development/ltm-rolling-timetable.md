# LTM rolling timetable version 1

This is a designed synthetic operating profile. Its frequencies are assumptions
for repeatable demos, not measured airline demand. Passenger names, reservation
locators, ticket numbers and bag plates are fictional.

An operator enables the profile explicitly in the reviewed provisioning manifest:

```json
"rollingTimetable": {
  "version": 1,
  "policy": "ltm-operations-v1",
  "residentLegLimit": 48,
  "pendingWorkLimit": 12000,
  "snapshotByteLimit": 16777216
}
```

Existing manifests retain their original digest and canonical three departures.
Matching reruns preserve configuration and authority. They cannot silently enable
rolling generation. A later configuration change requires a separate reviewed
plan. The eventual LTM pilot deployment must include the configuration above.
This implementation does not provision that deployment or run its soak.

## Timetable and date meaning

The profile plans twelve departures per origin local date. Eleven depart hourly
from 06:30 through 16:30. Flight numbers 600–610 rotate through JFK, BOS, ORD and
ATL, with the next station as destination. Flight 611 departs ATL at 23:30 for JFK.
Daytime elapsed travel is 75, 105 or 135 minutes. Flight 611 takes 180 elapsed
minutes and arrives on the following local date, including across DST changes.
Slots use the retained station IANA zone. Every slot resolves unambiguously.

The canonical three dated departures retain their exact identity and records.
Each adopted departure counts against its actual origin local date, even when a
new reference time places canonical legs on different dates. The planner omits
that date's earliest corresponding number of repeated slots. A complete following
local date therefore has twelve departures, rather than twelve plus the original
three. On the initial partial date, elapsed slots before the reference time are
not fabricated.

The future target is committed simulation time plus 48 elapsed hours. It is not
two calendar days or an assertion of exactly 24 flights. Different origin zones,
partial days and 23/25-hour DST dates change the number inside that interval.
Dated identity consists of carrier, flight number, origin local date and origin
station. A 15-minute designed delay retains the scheduled key and shifts both
estimated departure and arrival.

Health reports a complete horizon only after every expected key below the target
has been adopted or admitted. A retained next-slot boundary permits the target to
move between admissions without claiming that a missing slot exists.

## Passenger and servicing assumptions

Version `ltm-domestic-adults-v1` draws 18–96 adults per generated leg. Parties have
one to four people. A party draws Premium with a designed 20% frequency if the
remaining cabin inventory accommodates the whole party. Otherwise it uses Main.
Each adult has a separate itinerary segment, coupon, passenger leg and unique
compatible seat. The designed frequencies are 8% unusable coupons, 6% synthetic
holds, 55% baggage intent and 12% flight delay. A bag weighs 12–23 kg.

Population, arrivals, baggage and disruptions use separate versioned seed
streams keyed by dated flight identity. Names do not control operational choices.
Parties arrive in four waves at T−180, T−145, T−110 or T−75, with at most three
seconds between members. Initial generation creates unaccepted passengers and
servicing intents. It creates no accepted bags or issued boarding documents.

Ordinary simulator work rechecks current seat, coupon, hold and check-in window.
It issues the current boarding document, requests separate virtual output, and
accepts designed baggage through the ordinary command policy. Virtual device work
completes output separately. Ramp work can load an accepted bag only after
boarding. Employees own readiness, review decisions, boarding start and closeout.
The generator cannot make those decisions.

The authority reserves a plate for every passenger leg, including adults whose
profile chose no bag. Both employee and simulator bag acceptance consume that
retained plate. Employee weight remains exactly as requested. One accepted bag
per adult and the 23 kg limit retain their existing meaning. Canonical plates and
PNR locators are adopted into execution ledgers. Allocations never depend on a
resident array index after generation starts.

## Atomic admission, recovery and limits

A candidate contains the whole linked graph, servicing intentions and identifiers.
Admission validates native invariants, carrier/station scope, cabin entitlement,
dated identities and native pass encoding. One writer transaction appends graph,
work, frozen choices, cursor, namespace and collision ledgers. It does not rebuild
employee state. Generation is synchronous from current binding/scope validation
through transaction admission; there is no pending generation preparation await.
A currently withdrawn employee read cannot authorize or reveal the service-owned
scheduler's work. The existing public workspace bounds are immutable.

The initial canonical binding and first horizon are an outer transaction. A real
process cut after its commit retains the entire initial result. Subsequent dated
legs commit individually. Restart retains admitted graph, choices and work IDs;
it does not regenerate them from the seed or catch up the offline wall interval.
Work execution records its legitimate operation/workstation evolution atomically.
Rolling settlement yields to I/O after each committed beat. Large native graphs
otherwise delayed approved provider replies beyond their deadlines. No writer
transaction awaits I/O. The next beat rechecks maintenance, binding and current
operational facts. Legacy settlement retains its eight-beat cadence.
Supported backup restore enters maintenance and verifies configuration, canonical
adoption, exact locator and plate ledgers, namespace, frozen choices and immutable
work interpretation, every completed-horizon key and its exact next-slot boundary
before resume. A post-verification change invalidates the
restore fingerprint.

Admission enforces three separate configured limits: resident dated legs, current
noncompleted pending work and prospective native snapshot JSON bytes. It reports
`RESIDENT_LEG_LIMIT`, `PENDING_WORK_LIMIT` or `SNAPSHOT_BYTE_LIMIT` without a partial
candidate or cursor/namespace advance. Operations alone supports the explicit
48-leg policy; LAB/Scenarios remain at three and Station remains at sixteen.

This ticket does not implement archival. Eventually the 48 retained legs prevent
further replenishment. Health then reports degraded backpressure and the last
complete horizon. It does not claim indefinite health or a continuing complete
48-hour horizon at that cap. Ticket 07 must adapt ledger/resident restore checks
and typed original resolution before removing records. Health presents strict
aggregate version and budget facts. The full generation plan requires current
full native read authority and is rechecked after asynchronous module admission.
