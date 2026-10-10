# Next ten feature priorities

Date: 2026-10-06. Status: proposed ranking. Fixed workstation and NOMAD naming
already has confirmed requirements. The other additions need bounded
specifications before implementation.

Build a repeatable agent experiment first, then deepen departure recovery. This
ranking balances useful employee work, measurable agent value, reuse of the
current application, demonstration clarity, and delivery effort. It assumes the
project remains an internal airline operations lab with synthetic passengers.

The 2026-10-10 primary-app cutover makes the Radix platform the target for new
work. This ranking remains the earlier proposal. Fixed workstation and NOMAD
naming is now implemented; item 8 is a historical priority, not outstanding work.

## Ranked features

Effort estimates cover the first useful slice. M means a bounded extension to
existing behavior. L means substantial new persistent state or domain rules.
XL means changes across several operational contracts. These are relative
estimates, not delivery commitments.

| Rank | Feature | Why build it | Effort |
| --- | --- | --- | --- |
| 1 | Reproducible scenario and fault packs with offline replay | Make demonstrations, failures, and agent comparisons repeatable. Reuse the existing simulator and provider faults. | L |
| 2 | Employee-delegated passenger exception agent | Demonstrate useful work: investigate a case, execute permitted remedies, verify the result, or return a specific blocker. | L |
| 3 | Agent evaluation and comparison results | Measure success, operational violations, staff effort, latency, and model cost against scripted and human baselines. | M–L |
| 4 | Unboard and reboard | Complete a missing gate recovery flow and strengthen the paired scanner demonstration. | M |
| 5 | Standby accommodation | Add a valuable gate task with explainable priority and a clear last-seat concurrency case. | L |
| 6 | No-show offload and bag reconciliation | Connect gate and ramp work and make closeout handle consequential passenger exceptions. | L |
| 7 | Configurable synthetic operational profiles | Exercise varied parties, loads, holds, bags, and arrival waves instead of repeating one departure shape. | L |
| 8 | Persistent fixed workstation names and NOMAD profiles | Make shared desks and portable clients recognizable through refresh, reset, and movement. Deliver an already specified feature. | M–L |
| 9 | Connection risk and bounded missed-connection recovery | Extend the lab to linked flights and a second agent case with scarce inventory and party constraints. | XL |
| 10 | Aircraft substitution and constrained reseating | Exercise capacity loss and seating exceptions while preserving occupied-seat history and party constraints. | XL |

## First useful versions

1. **Scenario packs.** Package a desk seat race, a gate change, and a lost
   successful reply. Pin the initial graph, policy and generator versions,
   reference clock, seed, admitted command order, and fault schedule. Offline
   playback must reconstruct equivalent state and original outcomes without
   dispatching historical requests to a provider. Existing presets and test
   fixtures are the foundation; portable experiment artifacts are the addition.
   [Scenario proposal](research/synthetic-data-generator-frontiers-2026-10-05.md).

2. **Delegated exception agent.** Give an employee a durable case with a goal,
   owner, permitted actions, evidence, and completion criteria. Start with
   several possible check-in blockers using existing synthetic hold, seating,
   and request-recovery behavior. Give the agent its own scoped identity.
   Include a competing employee edit, worker restart, and lost reply. Require
   authoritative confirmation or an evidenced handoff. Real ticket correction
   needs a defined provider remedy before it can become an agent tool.
   [Agent case proposal](research/airline-agent-use-cases.md).

3. **Evaluation.** Run identical packs with scripted rules, an agent, and an
   employee baseline. Keep scoring predicates outside agent observations.
   Measure final outcomes and the trace: wrong targets, duplicate effects,
   unauthorized actions, false completion claims, and unresolved uncertainty.
   Separate wall time from simulation time. Outcome grading has a useful
   precedent in [tau2 evaluation](https://github.com/sierra-research/tau2-bench/blob/main/docs/evaluation.md),
   which allows different tool trajectories to reach an equivalent correct
   database state. This lab also needs explicit operational trace checks.

4. **Unboard and reboard.** Add a reasoned reversal, update current boarding
   counts, retain acceptance and seat under the declared lab policy, and permit
   deliberate reboarding. Preserve the first boarding receipt. A passenger
   reversal must retain independent bag loading observations.
   [Reversal model](specifications/airline-boarding-domain-model.md).

5. **Standby accommodation.** Add waiting candidates, a declared synthetic
   priority policy, and one accommodation operation that consumes a seat and
   establishes the required acceptance and credential state. Two desks claiming
   the last seat must produce one winner. KT page 74 describes standby and
   upgrade lists; those source categories do not establish this lab's priority
   policy. [Captured standby workflow](../context/source-captures/knowledge-transfer-2026-10-04/pages/074.txt).

6. **Offload and bag reconciliation.** Offload one no-show, show any loaded bags,
   and assign removal work. Record unloading separately and keep closeout
   unresolved until the required evidence exists. IATA's
   [baggage tracking model](https://www.iata.org/en/programs/ops-infra/baggage/baggage-tracking/)
   distinguishes passenger handover, aircraft loading, transfer, and return.
   The notebook and KT disagree about loading before passenger boarding. This
   slice needs an explicit synthetic loading policy.
   [KT reconciliation](../context/source-captures/knowledge-transfer-2026-10-04/pages/076.txt),
   [notebook baggage notes](../context/source-captures/notebook-2026-10-04/domain-km-session-6.txt).

7. **Operational profiles.** Expose reviewed parameters for party size, cabin,
   load, acceptance, bags, holds, assistance, and arrival waves. A seed must vary
   operational choices while preserving linked identities and capacity. Publish
   coverage across profiles. Rates remain designed assumptions until calibrated
   evidence supports them.
   [Profile proposal](research/synthetic-data-generator-frontiers-2026-10-05.md).

8. **Workstation and NOMAD profiles.** Implement the confirmed tenant naming
   registry, fixed service positions, and persistent portable names. Show current
   location separately. Preserve names through refresh, reset, and restart while
   revalidating employee access and reader context. Naming does not establish
   device authority or offline boarding.
   [Confirmed naming specification](specifications/workstation-and-mobile-naming.md).

9. **Connection recovery.** First show one inbound and outbound connection with
   a threatened transfer. Then add a bounded synthetic recovery plan for a party
   competing for limited seats. Preserve entitlement and bag lineage, partial
   completion, and uncertain request outcomes. KT screenshots 134–135 support
   the connection surface; they do not define a rebooking transaction.
   [Captured connection workflow](../context/source-captures/knowledge-transfer-2026-10-04/pages/075.txt),
   [recovery proposal](research/airline-agent-use-cases.md).

10. **Aircraft substitution.** Support two reviewed seat layouts and one
    substitution that reduces capacity. Identify affected passengers, calculate
    feasible seating under explicit party constraints, and let staff confirm a
    proposal. Retain unresolved cases and prior document history. Deterministic
    allocation rules should establish feasibility; an agent can investigate
    preferences and coordinate the exceptions.
    [Seating exception proposal](research/airline-agent-use-cases.md),
    [domain gap register](development/boarding-domain-gaps.md).

## Delivery prerequisites and sequence

Finish scanner acceptance before extending Gate behavior. The local scanner
repair ticket records a failed viewport check and five open review criteria.
The paired scanner is implemented; it is not a new feature in this ranking.
[Scanner repair ticket](../.scratch/boarding-pass-scanner/issues/05-review-repairs.md),
[scanner requirements](specifications/boarding-pass-scanner-requirements.md).

Repair the remaining generation and projection defects before scenario authoring
or profile expansion. Current code retains scope and training identity gaps,
normal synthetic live-stream closure, single-page field downloads, and export
ordering by wall time. The earlier test pagination defect has been corrected.
[Generator audit](research/synthetic-data-generator-audit-2026-10-05.md).

Deliver a minimal scenario artifact, delegated case, and scorecard as the first
experiment. Establish scripted baseline results before comparing agent trials.
Then build unboard/reboard, standby, and offload in that order. Profiles and
workstation naming can proceed independently after their prerequisites.
Connection recovery and aircraft substitution each need a separate domain
specification and broader acceptance.

Lounge admission is a useful later expansion, but the departure workflows above
reuse more of the current lab. A named airline integration becomes higher
priority when an authorized provider contract and a concrete pilot exist.
Worldstream remains a separate recorded decision; these first slices use the
current portable service and authorized command API.
