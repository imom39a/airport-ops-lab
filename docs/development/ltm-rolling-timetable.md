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
move between admissions without claiming that a missing slot exists. When the
committed clock makes that first unadmitted slot required, health reports computed
`HORIZON_REPLENISHING` and degraded coverage until replenishment completes.
Older success metadata alone does not degrade a range whose expected slots are
all admitted. Reads preserve stored admission state, errors and last success.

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

Configured rolling Operations retires a dated graph only after actual gate arrival
and settled movement, output, ramp and accepted reader dependencies. A separate
versioned supplemental movement program also covers adopted canonical flights.
The accepted generation admission remains frozen; it does not imply that this
later program existed at admission. Unconfigured Operations, LAB and Scenarios
keep their existing behavior.

Health presents strict aggregate version and budget facts. The generation plan
requires current full native read authority and is rechecked after asynchronous
access validation. Its page contains at most 48 admission summaries. Follow
`nextAfterNamespace` with `afterNamespace` until null. `totalAdmissions` counts
canonical and generated history independently of the resident cap. Public pages,
counts and adopted identities apply current carrier and departure-origin scope
before pagination. The cursor remains the run-wide admission checkpoint. Shared
timetable and station policy metadata remains shared; frozen ledgers stay intact.

## Movement and retirement assumptions

`ltm-movement-v1` is an explicit synthetic timing policy. Gate departure follows
current estimated departure. Takeoff follows ten minutes later. Landing follows
current estimated arrival minus ten minutes, after takeoff. Gate arrival follows
current estimated arrival at the current destination. Current employee delays are
rechecked before dispatch. Scheduled carrier, flight number, origin local date
and origin station retain their admitted identity through delays and midnight.
Employee aircraft observations remain original native facts. A supplemental
movement dependency that is already observed needs no simulator redispatch.

Movement does not accept, board, review or close passengers. It does not fabricate
bag loading, pass issuance or device completion. At observed gate departure,
unused pending or blocked simulator servicing ends with `ORIGIN_SERVICING_ENDED`.
Its exact attempts, operation identities and payloads remain retained. Accepted
print output and accepted boarding's ramp intent must settle independently.
A retained native `MOVEMENT_COMPLETE` rejection of accepted ramp loading remains a
fence. A current scoped facilitator can explicitly resolve that known no-effect
failure with `resolveRampWork`. Current full native reads, `operation.lookup` and
arrival station authority are required. Read `/runs/:runId/ramp-work` for the exact
work, attempt, current operation and rejected original. Submit those identities,
current bag and flight revisions, and a mandatory reason through ordinary native
commands. Pending or unknown effects, stale context and changed interpretation
reject. Resolution retains terminal `RAMP_LOADING_REJECTED`, every attempt and
original operation, and the original boarding receipt. The bag remains unloaded.
Exact retries recover the same resolution. Altered operation-ID reuse rejects.
An accepted reader attempt whose effect is still unknown prevents retirement.
A known committed original can settle lost feedback from its retained receipt.
It needs no new boarding effect.

One writer transaction stores the exact frozen graph and terminal work, removes
live occupancy and records tombstones. Shared stations, layout, printers,
workstations and device identities remain. The live reader binding clears only
its retired flight reference. The archive retains exact PNR, passenger, coupon,
seat, bag, pass and device provenance. Archived records are read-only. Exact
native and typed local originals still resolve under current identity, scope,
participation and binding. New archived writes reject. Altered operation identity
reuse remains rejected.

The archive captures only audit entries whose exact native original targets its
flight graph. The same retirement transaction moves those audit entries out of
the resident graph and emits their tombstones. Run-wide audit stays separate;
shared station, layout, printer, workstation and device metadata remains shared.
Native original receipt ledgers remain intact. A narrowed current grant can read
an allowed archive without receiving another flight's operational audit. Paged
native history applies each original target's current scope and display interval
before selecting a page, including requests without a selected flight. Exact
original lookup remains separate from the history display interval. Retained
scanner state, histories and recovery check the saved receiving flight. Attempt
views also check the registered issued flight, including previous pairings and
wrong-flight presentations. Recovery repeats both checks after its response
await; current access cannot be borrowed from an earlier admission.
Native exact originals and retries check every flight disclosed by the retained
result, including wrong-flight issuing documents. Current snapshot and archive
audit views omit inaccessible cross-flight rows and keep permitted receipts.
This projection never changes stored original bytes or the archive digest.

## Separate retention policies

Archived display history remains available for at least thirty wall days after
retirement. Its floor uses wall time, independently of accelerated simulation.
Archive display pages contain at most 100 current scoped entries. Follow the
`nextBefore` timestamp and flight ID with `before` and `beforeFlight`; timestamp
ties remain discoverable. A smaller `limit` is supported from 1 to 100.
After that interval history reads report expiration. Current authorized original
recovery and reuse protection persist while the execution remains writable.
The immutable allocation namespace, PNR locator and plate ledgers remain; a
display expiration cannot permit identity reuse. This implementation retains
original evidence after final retirement rather than shortening the required
interval.

The live replay journal retains at most 10,000 events and twenty-four wall hours.
An older subscriber receives `resync.required` and repairs from a current native
snapshot. Replay trimming does not remove archived history or originals.
A retained replay batch containing archived targets outside current scope also
requires snapshot repair before sending any transaction. Safe events after the
repaired snapshot cursor still replay normally. Strict restore checks each
archived audit entry against its exact native original and target; recomputing a
graph digest cannot authorize unrelated audit.
Maintenance fences generation and retirement. Supported backup and strict restore
verify resident and archived partitions, exact historical target indexes,
terminal work, supplemental dependency programs and current original
interpretation before resume. Eligible cancellation remains bound to observed
origin servicing end and no committed effect. Accepted terminal completion must
match actual output or loaded facts; a known failure cannot be relabelled as
unused cancellation or invented completion. Reads during maintenance do not mutate that
verified interpretation.

The configured 48 resident cap never grows. An unresolved dependency keeps its
resident graph and produces honest backpressure. Safe retirement permits more
than 48 all-time admissions while continuing the complete future horizon.
Controlled-Date probes use actual child processes and real timers. They verify
these transitions; they do not establish an actual seventy-two-hour deployment
soak.

Native commands retain accepted output and ramp dependencies in the same
synchronous transaction as their state, pending work, exact receipt and journal.
A failed receipt save rolls that whole transition back. Commit notifications run
only after the enclosing transaction succeeds, including generated work's nested
command calls.

A committed delegated Gate action has a separate exact outcome endpoint. That
endpoint may resolve its original dated passenger and flight from the retained
archive under current named, native and Gate read authority. Local assistance
originals also require current governed field preview, read and AI permissions.
Generic task views, scope selection, preparation and new effects still require
resident subjects. Neither a retired mandate nor expired display history grants
new execution authority; current authorized exact action receipts remain
recoverable across restart without another hold or contribution effect.
