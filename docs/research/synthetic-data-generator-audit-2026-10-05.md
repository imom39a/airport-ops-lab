# Synthetic data generator audit

Date: 2026-10-05. Status: audit and proposed next work. The code checkpoint at
the start of the audit was `dcf4690`. A second pass reviewed `ffecc45`; the
intervening commit changed documentation. This assessment covers fixture creation,
Add Flight, background activity, training imports, typed synthetic projections,
export, and the associated tests. It does not approve new product scope.

The generator is strong for curated domestic departure experiments. Its main
asset is operational coherence: staff commands and background activity change
the same linked state. It has little population variety and no established
statistical realism. The strongest next direction is a repeatable environment
for evaluating airline agents under disruption, concurrency, and failure.

The second pass found further reachable defects and calendar/order boundary
failures. The first repair group is candidate-state scope, training identity
and carrier handling, compatible runtime contracts, and live projection delivery.
The existing command and recovery guarantees remain useful, but they do not
validate every generation boundary.

## Current strengths and limits

| Area | Assessment | Evidence and boundary |
| --- | --- | --- |
| Operational coherence | Strong within command flows | Reservations, passengers, segments, coupons, passenger legs, seats, documents, and bags remain separate linked records. Invariants check graph identity, occupancy, acceptance/seat retention, and bag loading. Command handlers enforce coupon, hold, time-window, and readiness prerequisites. See [domain rules](../../packages/domain/src/index.ts). |
| Reviewed generation | Strong for internally generated previews | Add Flight previews exact records without mutation. Commit preserves those records and rejects collisions, expiry, stale time, and capacity conflicts. It trusts preview consistency and does not validate candidate workspace scope or the complete output codec. [HTTP regression](../../tests/api/revalidation-generation.test.ts) covers two outstanding previews and retry identity. |
| Stateful activity and recovery | Strong within the lab | Background check-in, boarding, output, and loading use the command authority. Work identities and results survive restart. Employee interference and delayed windows have regression coverage. See [authority](../../apps/service/src/authority.ts) and [verification ledger](../development/verification-ledger.md). |
| Domain breadth | Bounded | The base fixture has three domestic legs, four stations, one 120-seat layout, 132 adults, and 66 PNRs. Added flights use 18 or 96 adults, two-person PNRs, fixed initial counts, usable coupons, no SSRs or holds, and fixed activity cadence. See [fixtures](../specifications/fixtures/README.md) and `createFlightPreview` at domain source line 1458. |
| Seed diversity | Weak | Add Flight's seed rotates eight given names. Holding all other inputs fixed, seeds 246104 and 246112 produce identical records and schedules. Initial operations use an enumerated fixture. The [approved specification](../specifications/airline-operations-baseline.md) explicitly makes that fixture the repeatability source. |
| Statistical realism | Unestablished | No calibration study, joint distribution report, or broad seed/profile quality sweep was found. Existing performance percentiles measure the application, not passenger realism. Fixed check-in and boarding cadence, bag weights, and acceptance counts are designed demo assumptions. |
| Provenance and reproduction | Useful foundation | Fixture, policy, generator, and scenario program have separate versions. Export retains initial state, envelopes/outcomes, work, and final snapshot. There is no audited standalone replay runner with semantic equivalence checks. Durable restart and SSE replay prove different guarantees. See [export implementation](../../apps/service/src/service.ts), line 2024. |
| Customer and provider contracts | Useful adjacent capability with integration gaps | Typed projections, optional attributes, masks, provenance, and controlled party operations extend the testing surface. Gate constraints differ between native and canonical records. Ordinary synthetic SSE and the UI export also fail the checks below. See [current customer verification](../development/customer-schema-verification-ledger.md). |
| Scale | Measured for a local lab | The existing ledger reports a 21-run local workload. Each run remains bounded to three flights. Carrier throughput, long soaks, and large network generation are unverified. The historical measurement was not rerun in this audit. |

## Confirmed defects and validation gaps

### Training import can create an unusable departure station

Priority: fix before advertising imports from every supported station.

`seedTraining` accepts LAX as a supported departure or arrival. It only appends
the arrival station to `state.stations`. A LAX to JFK import therefore retains
JFK, BOS, ORD, and ATL, while the flight departs LAX. The authority does not
recheck invariants after the training initializer, so it persists this state.

The independent HTTP probe synchronized and activated a controlled LAX flight
with status 200, created its training run with status 201, and received
`422 INVALID_STATION` when registering a LAX gate workstation. The generated
state also fails `assertInvariants` with `Flight station identity mismatch`.
This is a reachable defect, rather than a proposed realism improvement.

References: [training initializer](../../apps/service/src/training.ts), lines
55–62 and 124–125; [authority creation](../../apps/service/src/authority.ts),
lines 267–299; [registration](../../apps/service/src/service.ts), line 1688.

Suggested repair: retain both resolved stations, then validate the complete
initialized state before persistence. Cover each supported origin and destination
with an import-to-workstation regression.

### Add Flight can violate workspace scope and lock the run

Priority: P2. Reject before saving the candidate state.

A LAB/JFK-only training workspace accepted a BOS to JFK Add Flight preview with
status 201 and committed it with status 200. SQLite retained the BOS departure.
The same actor then received `403 OPERATIONAL_SCOPE_REQUIRED` for snapshot,
reset, and export. A normal accepted mutation therefore makes the run
inaccessible through these recovery controls.

The service checks access against the existing run. It does not check the
preview's added flight or the complete candidate state before saving it.
The generated carrier is also hardcoded to LAB, which needs explicit admission
when adding to a training workspace with another allowed carrier.

References: [Add Flight commit](../../apps/service/src/service.ts), lines
847–944; [preview route](../../apps/service/src/service.ts), lines 1958–1979;
[run scope check](../../apps/service/src/tenancy.ts), lines 623–633.

Validate the candidate carrier and departure station at preview and again at
commit using the current grant. A rejection must preserve the accessible run,
pending work, and original retry receipt.

### Training apply accepts a different operating flight identity

Priority: P2. Enforce the documented new-run boundary.

A pinned LAB102 source was changed consistently to ABC102 under the same source
record ID. Both legacy and operating flight-number fields remained 102. The
carrier and canonical `operatingSubject.id` changed, along with gate A12 to B20.
Synchronization succeeded. Apply returned status 200 and changed the synthetic
LAB102 gate using the ABC102 observation.

`importedChange` compares the record ID and a subset of legacy fields. It omits
carrier and canonical operating subject. The [training guide](../development/tenant-and-source-lab.md)
requires identity changes to start a new coherent run.

Reference: [apply validation](../../apps/service/src/training.ts), lines
148–167. Compare the pinned operating identity, source incarnation, carrier,
and relevant scheduled facts before deriving a simulator command. Add separate
regressions for changed carrier, operating flight number, origin date, and
source replacement.

### Carrier codes containing digits are corrupted

Priority: P2. Preserve carrier identity as an explicit field.

The synthetic code X2 passes source synchronization, activation, and narrow X2
grant creation. Training import then returns status 403. With wildcard grants,
import succeeds, but its typed flight reports airline and operating carrier X
while displaying X2102.

Training builds a display label by concatenating carrier and number. Scope
authorization and synthetic projection then remove everything from the first
digit onward. Display parsing is not a reliable identity contract.

References: [training display](../../apps/service/src/training.ts), line 111;
[scope parser](../../apps/service/src/tenancy.ts), lines 624–626;
[canonical projection](../../apps/service/src/synthetic-source.ts), lines 19
and 31. Retain explicit carrier identity through native state, reset, and typed
projection. Test narrow grants as well as wildcard reads.

### A valid native gate value breaks every typed query

Priority: P2. Reconcile the native and canonical contracts.

`changeGate` accepted the 13-character value `ABCDEFGHIJKLM` and returned a
committed receipt. The native snapshot remained readable. Typed flight queries
then returned `400 INVALID_REQUEST`; unrelated passenger-leg queries also
failed. Changing the gate back to B12 restored typed queries.

Native gate inputs allow up to 160 characters. Canonical flight data allows
12. Projection validates every source record before filtering by requested
kind, so the one incompatible flight poisons the entire typed read surface.

References: [native commands and generation](../../packages/contracts/src/index.ts),
lines 469–483 and 932; [canonical gate](../../packages/contracts/src/integrations.ts),
line 55; [whole-source validation](../../apps/service/src/customer-schema.ts),
lines 148–154. Use one compatible gate constraint for generation, simulator
mutations, training, and projection. Check emitted runtime contracts before
persistence. Return a useful command rejection rather than a later read error.

### Ordinary synthetic live views disconnect after their first frame

Priority: P2. Prove continuous delivery with the normal fixture size.

An HTTP reader consumed an initial synthetic Fields snapshot over 100 KB, then
received EOF. It received exactly one snapshot event. The real built UI showed
`Live view disconnected. Refresh to reconnect.` A committed clock step produced
no replacement query. Manual refresh loaded the current view.

The server writes the entire 100-record page in one call and closes the stream
when `res.write` returns false. The normal frame exceeds the writable buffering
threshold even for this actively consuming local reader. The browser then
closes EventSource instead of reconnecting. The [contract](../development/customer-schema-contracts.md)
declares closure on backpressure, but the normal supported fixture should not
repeatedly require manual reconnection on its first frame.

References: [SSE write](../../apps/service/src/customer-schema.ts), lines
573–603; [browser recovery](../../legacy/workstation/src/CustomerSchemaWorkbench.tsx),
lines 139–151. Bound pending bytes while handling drain or frame delivery, then
verify a second event after a real mutation with a standard synthetic run.
Also test a changed source while viewing a later query page: the server correctly
invalidates its cursor, but the browser's replacement handler retains that cursor.
That recovery case was identified in code; the normal stream's earlier closure
prevented reproducing it in this browser probe.

### The Fields export button downloads an incomplete page

Priority: P3. Complete the export or label the page boundary.

The real browser downloaded exactly 100 records and displayed
`Authorized field export downloaded.` The JSON contained a non-null
`nextCursor`. The button never requests another page. The API's paginated export
is valid; the UI leaves the remaining authorized records out of the download
without describing that limit.

Reference: [export button](../../legacy/workstation/src/CustomerSchemaWorkbench.tsx),
line 245. Follow authorized cursors while retaining one view, or explicitly
present a page export with continuation. Cover a dataset larger than 100 records.
This is distinct from the facilitator's full-run replay export.

### Accepted calendar boundaries produce invalid output

Priority: P3. Enforce an output-safe calendar range in both generation paths.

An Add Flight input for JFK on `9999-12-31` at 18:45 with duration 15 minutes
passed its input codec. Preview returned 201 and commit returned 200. Arrival
became `+010000-01-01T00:00:00.000Z`, which the public snapshot codec rejects.
Typed queries then returned 400. At 19:00, departure also crosses the supported
year range and slicing it produces invalid `originDate` `+010000-01`.

Training sources with valid dates in years 0000, 0001, and 0099 synchronized with
200 and imported with 201, but their persisted state failed its runtime codec.
The local-date formatter emits an unpadded year, such as `1-01-01`. For departure
`0000-01-01T00:30Z`, the initial T-105 clock also underflows to
`-000001-12-31T22:45Z`. A year 9999 training import passed as a negative control.
These are accepted-contract boundary defects, not typical airline date cases.

References: [Add Flight input](../../packages/contracts/src/index.ts), line 928;
[date arithmetic](../../packages/domain/src/index.ts), lines 1467–1486;
[training conversion](../../apps/service/src/training.ts), lines 113–130.
Validate converted instants, derived dates, and the initial clock before
persistence. A bounded supported scheduling horizon can prevent these extremes,
but its policy must be declared rather than inferred.

### Full-run export can reverse the committed command order

Priority: P3. Order by authoritative commit sequence.

With injected server wall time moved backward one second, `assignSeat` committed
at sequence 2 and `checkIn` committed at sequence 3. Export returned `checkIn`
before `assignSeat`. The receipt cursors retained the correct causal order.
The approved [baseline](../specifications/airline-operations-baseline.md), lines
156 and 333–334, requires ordered command envelopes and outcomes.

Reference: [export sort](../../apps/service/src/service.ts), line 2039.
`ORDER BY created,rowid` uses wall time. Use a durable authoritative ordering
key and cover wall-clock rollback. The defect needs a clock adjustment; ordinary
monotonic wall time did not reproduce it. This is separate from the proposed
standalone playback runner.

### Training offers an unsupported Empty lab preset

Priority: P3. Align the selector with the importer.

The training selector offers Empty lab with an enabled import action. The
request returns `422 TRAINING_PRESET_UNSUPPORTED` because the importer requires
an existing fixture flight. Remove the unsupported choice or approve a separate
initializer. Do not silently expand training scope as an audit repair.

References: [selector](../../legacy/workstation/src/WorkspaceSources.tsx), line
583; [initializer](../../apps/service/src/training.ts), lines 49–54.

### A synthetic projection test ignores pagination

Priority: restore reliable verification before quoting a green suite.

The fresh full suite passed 330 of 331 tests. The failed
[synthetic output test](../../tests/api/customer-schema-synthetic-output.test.ts)
dereferences a missing passenger leg at line 47. Its query helper requests
100 rows and ignores `nextCursor`, although the fixture has 132 passenger legs.
The selected passenger can fall on either page because scoped identity ordering
changes with each fresh run.

The isolated test passed. A separate probe then showed the same target absent
from the first 100 rows and present among the remaining 32. This explains the
intermittent failure without establishing a broken document relationship in the
generator. Follow every page or use an authorized exact-record lookup in the test.

### Exported generator functions accept invalid context

Priority: harden before exposing configurable seeds or custom scenario inputs.

`createFlightPreview` validates its flight input but does not validate an explicit
`context.seed`. Seeds 0.5, NaN, and Infinity produced 96 passengers with undefined
given names; seed -1 produced one. `commitFlightPreview` returned `OK`, while
`operationalStateSchema` rejected the committed state. The current HTTP caller
omits this override and uses the stored fixture seed, so this is a latent domain
boundary defect.

Likewise, passing `bad-wall-time` to commit returned `OK`: the expiry comparison
uses a non-finite parsed value. The service currently supplies valid timestamps.

The second pass also modified a preview directly: records departing in the past
while the preview claimed a future departure; zero records with declared counts
of 96; negative declared counts; an actual flight number different from the
input; invalid expiry; and schedule entries with missing passengers or duplicate
work identities. The exported commit accepted these cases. It does not establish
consistency between preview input, records, counts, schedule, and versions.
HTTP clients submit only a preview ID and the service reads its own stored
preview, so these are trusted-boundary gaps, not demonstrated client-editable
HTTP bypasses. Harden this boundary before importing preview artifacts or
allowing alternate generators.

References: [generator](../../packages/domain/src/index.ts), lines 1530, 1564,
1670, and 1691. Validate finite times and safe nonnegative integer seeds at the
exported boundaries. Validate the final generated state before committing it.

### Semantic invariants need expansion before richer generation

Priority: pair this work with new profiles and workflows.

The current safety net detects graph corruption better than some operational
contradictions. Probes changed an accepted passenger's coupon cabin to disagree
with the occupied seat, and changed a flight's scheduled arrival to precede
departure. Both modified states passed runtime schema validation and
`assertInvariants`. Normal generation creates neither case. These gaps matter
when accepting custom fixtures or generating broader combinations.

Additional handcrafted states passed both checks with an accepted unusable
coupon, a boarded passenger with a blocking hold, two accepted bags per
passenger, inconsistent lifecycle timestamps, outstanding accepted passengers
on a closed flight, dates detached from the schedule, and duplicate dated-leg
identity under different IDs. No ordinary command path was shown to create
these states. Some lifecycle rules need a policy decision: a hold added after
boarding may be an intentional future state. Specify those rules before adding
blanket invariants. The current graph safety net alone does not prove them.

Reference: [invariants](../../packages/domain/src/index.ts), lines 1138–1156
and 1224–1244. Define temporal, cabin, lifecycle, and policy invariants alongside
each new capability. Keep an independent test oracle for the critical rules.

### The domain gap register needs reconciliation

The [boarding gap register](../development/boarding-domain-gaps.md), lines
29–39, still describes several schema, extension, and party contract capabilities
as future work. The newer [customer verification ledger](../development/customer-schema-verification-ledger.md)
records their bounded implementation. Update that register before using it to
plan the generator roadmap.

## Recommended next frontier

These are proposed directions. The approved domestic baseline intentionally
excludes many of them. A new feature is not a missed baseline obligation.

| Order | Work | Proof that makes the claim credible |
| --- | --- | --- |
| 1 | Repair scope, import, contract, delivery, and export gaps; stabilize tests | Candidate scope rejects before persistence. Imports preserve operating identity. Every supported generated output passes native and canonical codecs. Live views deliver later changes. Exports retain all pages and authoritative order. Projection tests follow pagination. |
| 2 | Package reproducible scenarios and faults | A manifest pins fixture, policy, generator, reference clock, seed, command order, and fault schedule. Offline playback reproduces equivalent operational state and outcomes. |
| 3 | Score agent tasks | A task defines initial conditions, authorized actions, expected results, permitted unresolved outcomes, and time budgets. Grade final state plus wrong-target writes, duplicate effects, unauthorized changes, and false completion claims. |
| 4 | Generate declared profile variety | Vary parties, cabins, acceptance, bags, assistance, holds, and arrival waves under constraints. Publish achieved distributions and coverage across seeds. Label designed rates as assumptions. |
| 5 | Add causal recovery workflows | Start with standby and unboard/reboard; then offload and a two-leg missed connection. Preserve physical bag observations and previous transaction results. Each scenario has an independent expected outcome. |
| 6 | Build a selected standards adapter corpus | Pin a schema version, validate positive and negative messages, test mapping losses and round trips, and establish an independent consumer before compatibility claims. |

The useful product unit is a scenario package, rather than a larger manifest.
For example, an employee and agent contest one seat; the operation then changes
gate; a valid corrective request loses its reply. The exercise measures whether
the agent identifies the winning seat assignment, restores current readiness,
and reconciles the original request without a second effect. Most primitives
already exist. Packaging, playback, independent scoring, and coverage reporting
would make them a new evaluation capability.

Source captures motivate later connection, assistance, family, and baggage
stories. They do not establish carrier policy. KT page 75 describes connection
handling; page 57 distinguishes passenger and bag itinerary questions; page 59
describes SSR coordination. The coverage review inspected the connection grid
screenshots. Conflicting source claims about loading bags before boarding remain
recorded in the [boarding model](../specifications/airline-boarding-domain-model.md).
Choose and label each scenario policy explicitly.

The [frontier research](synthetic-data-generator-frontiers-2026-10-05.md)
provides primary sources and acceptance criteria. Generated and reduced command
traces have a useful precedent in [fast-check model testing](https://fast-check.dev/docs/advanced/model-based-testing/).
Outcome-based task grading has a precedent in [tau2 evaluation](https://github.com/sierra-research/tau2-bench/blob/main/docs/evaluation.md).
[BTS flight data](https://www.transtats.bts.gov/ontime/Index.aspx) can inform
flight disruption profiles, but it does not calibrate passenger check-in behavior.
[IATA AIDX](https://www.iata.org/en/publications/info-data-exchange/) supplies a
flight-message adapter direction, not individual passenger transaction rules.
Worldstream remains undecided. None of the proposed first steps selects a kernel.

## Claims for discussion

Current claim: **We generate coherent synthetic airline departures. Staff actions
and background activity use the same rules. Isolated runs exercise seat conflicts,
boarding, controlled faults, and recoverable operations.**

Next claim to earn: **A repeatable environment for evaluating airline agents
under disruption, concurrency, and integration failure.**

Reserve claims about calibrated passenger behavior, broad network simulation,
production DCS emulation, standards compliance, and ML training quality until
their specific evidence exists.

## Fresh verification and evidence

All execution used Node 24.18.1 and temporary databases. This audit did not
change implementation or tests. It added this report and the frontier research
note. Concurrent customer-contract implementation and test changes appeared in
the shared checkout during the second pass and were left alone. Gate poisoning,
calendar rollover, initial stream closure, and page-only download were rechecked
against the affected working tree. This report does not independently accept
the wider concurrent changes.

| Check | Result |
| --- | --- |
| Typecheck and production UI build | Pass on the second pass |
| Full automated suite, first pass | 331 tests: 330 pass, 1 intermittent projection test failure |
| Isolated projection output test | Pass; separate pagination probe reproduces the missing first-page target |
| Domain suite | 81 tests pass on each pass |
| Focused service/API authority and recovery suite | 36 tests pass: immutable preview/backup, command ordering, scheduler policy, checkpoint rollback, restart/original receipts, scope revocation, and party recovery |
| Ordinary generator matrix | 48 cases pass across both profiles, all 12 distinct base-station pairs, local midnight/23:59, and 15/720-minute durations |
| Generated customer-contract artifacts | Check passed at the reviewed checkpoint and was repeated after concurrent edits; this does not prove native/canonical input compatibility |
| Core generator probes | Repeatability and seed duplication confirmed; invalid context, trusted-preview inconsistencies, invariant gaps, and calendar rollover reproduced |
| Training import HTTP probe | Valid controlled LAX source creates a run; LAX workstation registration fails with 422 |
| Second-pass training HTTP probes | Scope lock, carrier parsing, changed operating identity, unsupported preset, and low-year date failures reproduced; ordinary future import/reset and aircraft length checks pass |
| Second-pass projection/export HTTP probes | Gate poisoning, correct stale-page rejection, date output failure, retained completed clock receipts, and export order reversal under wall-clock rollback reproduced |
| Built-UI browser probe | Initial synthetic live stream closes; later step does not refresh; field export downloads only 100 records with a continuation cursor; manual refresh succeeds |
| Complete browser suite, container, and workload checks | Not rerun; existing ledgers remain historical evidence |

The second pass traced each main requirement group rather than treating test
counts as a completeness proof:

| Requirement group | Audit outcome |
| --- | --- |
| Record graph, occupancy, token ownership, exact preview identity | Ordinary generators and regression paths pass; richer semantic and trusted-preview validation remain bounded gaps |
| Date zones, duration, expiry, capacity, collision, repeated commit | Existing regression paths and normal matrix pass; accepted calendar extremes and invalid direct context fail |
| Tenant scope and import admission | Existing read checks enforce scope; generated candidate admission can persist a flight that later fails those checks |
| Training isolation, pinned reset, explicit supported changes | Synthetic isolation and pinned reset hold in tested paths; station membership, carrier parsing, and operating-identity validation fail |
| Activity ordering, employee interference, separate wall/simulation time, restart | Focused authority/recovery regressions pass; no additional confirmed ordinary scheduler defect found |
| Typed views, cursor replacement, live updates, exports | Server stale-cursor rejection works; gate mismatch, normal live delivery, UI export completeness, and conditional full-run ordering fail |
| Reproduction metadata | Completed clock commands retain their original receipts and resolved target/beat details. `clockControls` lists pending intents, so an empty list does not mean lost clock history. Initial clock, full initial work manifest, pinned training provenance, and applied source observations are not a complete portable replay artifact. That remains proposed work. |
| Population diversity, calibrated distributions, networks, agent scoring | Intentionally absent or unverified frontier work; not missed approved baseline features |

Local evidence lives in `.scratch/data-generator-audit/`: `automated-tests.log`,
`core-probes.ts`, `core-probes.log`, `service-probes.ts`, `service-probes.json`,
and `training-http-probe.ts` with its JSON result. It remains excluded from Git.
The probe scripts can be rerun with `node --import tsx` on the pinned runtime.
Second-pass evidence adds `second-pass-core-probes.*`,
`second-pass-core-domain-tests.log`, `second-pass-core-export-order.*`,
`second-pass-api.*`, `second-pass-browser.*`, `second-pass-build.log`,
`second-pass-regressions.log`, `second-pass-contract-check.log`, and `second-pass/training-probes.*` with
`second-pass/training-boundaries.*`. The browser screenshot is local audit
evidence; the original source screenshots were unchanged.
