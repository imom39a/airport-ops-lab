# Synthetic data generator frontiers

Date: 2026-10-05. Status: research and recommendations. These directions are
not approved implementation requirements. They do not select Worldstream or
change the portable service architecture.

## Assessment

The valuable asset is a coherent operational environment. Synthetic records
have linked reservations, segments, coupons, passenger legs, seats, documents,
and bags. Employee and generated activity use one validating authority. This
supports tests of operational effects and recovery, beyond generating plausible
rows. See the [domain contract](../../packages/domain/README.md),
[baseline specification](../specifications/airline-operations-baseline.md), and
[fixture program](../specifications/fixtures/README.md).

The current generator has narrow variety. `createFlightPreview` uses 18 or 96
adults, two passengers per reservation, fixed seated/accepted/bag counts, eight
given names, usable coupons, no holds, and a fixed check-in cadence. Its seed
rotates names. It does not vary operational profiles. This is an implementation
observation, not a failure to meet the approved demo specification.
[Generator source](../../packages/domain/src/index.ts).

Repair the [audited implementation gaps](synthetic-data-generator-audit-2026-10-05.md)
before broadening the claim. The second pass reproduced candidate scope lockout,
training identity and carrier errors, incompatible gate constraints, broken
normal live delivery, incomplete field downloads, and calendar/export-order
boundary failures. These are current correctness work. Profile variety,
calibration, and agent scoring remain proposed capabilities.

The scenario program already includes virtual output failure and gate/delay
recovery. The independent controlled provider already supports lost or held
replies, incomplete snapshots, duplicated/reordered/gapped delivery, and source
reset. The next frontier should compose these capabilities into reusable,
scored experiments. It should not relabel existing tests as a new simulator.
[Scenario program](../specifications/fixtures/departure-program-v1.json),
[controlled provider](../../apps/controlled-provider/src/provider.ts),
[source lab](../development/tenant-and-source-lab.md).

## Proposed priorities

### 1. Reproducible scenario packs and adversarial traces

Keep a reviewed starting graph. Add a scenario manifest with selected policy,
fixture and generator versions, reference time, seed, event identities, admitted
command order, and fault schedule. Generate combinations of valid operations,
rejected attempts, duplicate retries, concurrent seat selection, readiness
invalidation, restart, and uncertain provider results. Keep transport faults
outside the authoritative business state.

fast-check supports generated command sequences, shrinking failures, seeded
replay, and scheduled asynchronous execution. Its documentation warns against
copying the implementation into the test model. A small independent oracle
should track capacity, acceptance/boarding counts, command effects, and forbidden
changes. This is a suitable testing method, not a selected dependency.
[fast-check model testing](https://fast-check.dev/docs/advanced/model-based-testing/),
[race testing](https://fast-check.dev/docs/advanced/race-conditions/).

Toxiproxy supplies controlled network latency, timeouts, connection resets,
and bandwidth faults. Use it only if a missing wire-level case justifies an
additional test tool. Existing provider controls cover business-level uncertainty.
[Toxiproxy](https://github.com/Shopify/toxiproxy).

**Acceptance evidence:** declare a bounded corpus, for example 1,000 generated
traces of 50 admitted commands. Check invariants after every effect. Reproduce
each failure from an immutable artifact and reduce it to a short trace. Prove
that replay reconstructs equivalent semantic state and original receipts without
issuing historical commands to a live provider. Report uncovered command/fault
combinations as well as passing cases. These numbers are proposed targets.

### 2. An agent evaluation harness

Define tasks around observable outcomes: resolve a synthetic hold and check in
the right traveler; recover a lost reply without a second effect; resolve a seat
conflict; restore readiness after a gate change. Run each agent against a fresh
isolated scenario through the authorized command API. Record observations,
actions, outcomes, wall time, and simulated time separately.

Sierra's published tau2 evaluation documentation distinguishes a reference tool
trajectory from task correctness. Its environment checks compare final database
state; task scoring may include communication. This is useful precedent for
grading operational outcomes instead of requiring one exact script. It does not
validate this lab's domain rules or make the lab a tau2 benchmark implementation.
[tau2 evaluation](https://github.com/sierra-research/tau2-bench/blob/main/docs/evaluation.md).

**Acceptance evidence:** publish task preconditions, deterministic predicates,
permitted outcomes and time budgets. Grade final state plus trace constraints:
unauthorized writes, wrong targets, duplicated effects, false completion claims,
and unresolved uncertainty. Run repeated trials on held-out seeds and profile
combinations. Include scripted and human baselines. Report task success and
violations separately; a correct final count can hide an unsafe intermediate
operation. Keep the grading oracle out of the agent's observations.

### 3. Operational breadth with explicit causal rules

Extend the smallest useful recovery story before adding a large network. Start
with standby accommodation and unboard/reboard. Then consider no-show/offload
and a two-leg missed-connection story. Preserve reservation, entitlement,
acceptance, seat, boarding, bag carriage, and physical loading as separate facts.
These are future slices in the repository, not newly confirmed requirements.
[Baseline scope](../specifications/airline-operations-baseline.md),
[boarding model](../specifications/airline-boarding-domain-model.md).

The notebook describes standby, missing records, offload, connections, and
interline messages. Treat these as source claims. It also says bags cannot load
before boarding, while KT page 76 describes bags already loaded before their
passengers board. The domain model records this contradiction. Scenario policy
must make the selected assumption explicit.
[Notebook session 6](../../context/source-captures/notebook-2026-10-04/domain-km-session-6.txt),
[KT page 76](../../context/source-captures/knowledge-transfer-2026-10-04/pages/076.txt),
[recorded source boundaries](../specifications/airline-boarding-domain-model.md).

IATA identifies baggage handover, aircraft loading, transfer, and return to the
passenger as separate tracking points. That supports richer bag observations;
it does not establish this lab's load prerequisites.
[IATA baggage tracking](https://www.iata.org/en/programs/ops-infra/baggage/baggage-tracking/).

**Acceptance evidence:** one contested standby seat has one winner. Unboarding
changes boarding while retaining the declared acceptance/seat policy. Passenger
offload cannot invent physical bag unloading. A missed connection propagates
only declared consequences and preserves prior receipts. Each story has an
independent expected result and a clear unresolved case.

### 4. Measured distributions and diverse profile packs

Add configurable party size, load factor, cabin mix, initial acceptance, bag
count/weight, arrival waves, check-in channels, hold prevalence, and device
latency. Model declared correlations: parties arrive together; bag counts depend
on the chosen profile; a station disturbance affects several flights. A seed
should control these choices independently of identity and presentation names.

BTS publishes domestic flight schedules, departure/arrival delays, taxi times,
cancellations, and diversions. These can support a dated disruption profile.
They do not provide passenger check-in or boarding event distributions. BTS
reports delay causes in broad categories, so deriving a precise causal model
from them would require additional evidence.
[BTS on-time data](https://www.transtats.bts.gov/ontime/Index.aspx),
[delay definitions](https://www.bts.gov/topics/airlines-and-airports/understanding-reporting-causes-flight-delays-and-cancellations).

**Acceptance evidence:** pin data extract/date, transformations, sample size,
scope and missing-data treatment. Compare generated rates and delay quantiles
with a held-out slice. Declare tolerances before measuring. Publish marginal
and selected joint distributions, plus invariant violations and rare-case
coverage. Mark passenger profiles as designed assumptions until authorized
observations support calibration. A realistic flight-delay profile does not
establish realistic passenger behavior or useful ML training data.

### 5. A standards-shaped adapter conformance corpus

Start with operational flight messages. IATA publishes AIDX flight-leg schemas,
an implementation guide and sample messages. Its public scope includes times,
disruptions, resources, aircraft, and passenger/bag statistics. This supports an
export/import adapter experiment. It does not supply individual passenger
transactions or this lab's command semantics.
[IATA AIDX](https://www.iata.org/en/publications/info-data-exchange/).

**Acceptance evidence:** pin the actual downloaded schema version and checksums;
the current IATA page labels the guide and schema differently. Validate positive
and negative XML fixtures. Round-trip selected supported fields and document
losses, unknown codes, missing timestamps, identity/date mapping, and update
ordering. Cross-check with an independent consumer. Use the claim "validated
against the selected AIDX schema for these message types" only after that proof.
Real provider compatibility requires its contract and conformance evidence.

## Discussion and claims

The strongest near-term sequence is: stabilize reproducible artifacts, compose
scenario/fault packs, then score agent tasks. Add domain breadth and distributions
according to those experiments' needs. AIDX adapters become useful when an
actual integration or adapter experiment needs them. None requires choosing an
event kernel first. Worldstream remains undecided under the
[existing research](flight-operations-data-generators.md) and
[hosting decision research](simulator-hosting-options.md).

Defensible current wording: **"We generate linked synthetic airline operations.
Staff actions and background activity use the same rules. We can exercise
boarding, seat conflicts, device faults, and uncertain external requests in
isolated runs."** Present each tested claim with its specific acceptance
evidence. Do not imply airline-wide coverage or calibrated frequencies.

Next claim to earn: **"A repeatable environment for evaluating airline agents
under disruption, concurrency, and integration failure."** Avoid claims of a certified digital
twin, production DCS emulation, standards compliance, population realism,
synthetic privacy guarantees, or ML training quality without separate evidence.

This research checked local code and specifications and the primary sources
linked above. It did not rerun acceptance tests or establish new runtime
verification. The parent audit owns current test results and defects.
