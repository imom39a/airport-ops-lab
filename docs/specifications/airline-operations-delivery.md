# Airline operations delivery specification

Status: implemented, corrected, and independently revalidated locally and in the container. Date: 2026-10-04.

This is the `to-spec` synthesis and implementation parent. The
[approved baseline](airline-operations-baseline.md) owns the detailed contracts.
The [implementation tracker](../../.scratch/airline-operations-implementation/spec.md)
published this specification with the `ready-for-agent` triage label. All fourteen
implementation tickets are complete after independent review corrected nine
tickets and a follow-up corrected delayed check-in retries and saved-work recovery.
The [review record](../development/ticket-fidelity-review.md)
records new independent acceptance. The
[verification ledger](../development/verification-ledger.md) records acceptance;
actual public hosting remains separate.
The user authorized synthesis, ticket decomposition, and implementation without
routine confirmation. Ask only for a material decision requiring their judgment.

The user confirmed one executable monorepo for local use and simple server
deployment on 2026-10-04. Deliver one Node service and one container with a
persistent local volume. Vercel is not part of this deployment path.

## Problem Statement

The company needs a credible airline employee application for demonstrations
and agent experiments. The real workstation cannot safely host experiments.
The captured workflows and local layout prototype provide context, but they do
not provide a functioning backend, live shared operation, or repeatable recovery.
A visitor must be able to complete a synthetic departure without interfering
with another demonstration. Staff must be able to demonstrate two desks working
on the same flight and explain every outcome from the committed records.

## Solution

Deliver a neutral Lab Air employee workstation backed by one portable service.
Home leads to dated flights and PNR servicing. Lobby supports seats, check-in,
review holds, bags, and virtual output. Gate supports current readiness,
explicit reader binding, boarding, reconciliation, and closeout. A facilitator
controls a durable operational simulator. Visitors get isolated runs; invited
staff workstations share one run. All data is synthetic.

The first working journey is an internal milestone. Delivery continues through
the complete domestic departure and all specified recovery cases. Package the
result for local use and a single persistent host. Actual account selection,
spending, credentials, and public publication remain deployment decisions.

## User Stories

1. As a visitor airport agent, I want a private demo run, so that other visitors cannot change my operation.
2. As a presenter, I want Normal and Core recovery presets, so that I can repeat a coherent demonstration.
3. As a facilitator, I want an Empty lab preset, so that I can add a flight without exceeding the standard run's capacity.
4. As an airport agent, I want Home to show my station and workstation, so that I know my operating context.
5. As an airport agent, I want dated departures and device summaries, so that I can choose the right work.
6. As an airport agent, I want flight-number search with station and date filters, so that similarly named operations are distinct.
7. As an airport agent, I want exact PNR search, so that I can retrieve a travelling party quickly.
8. As an airport agent, I want surname results with explicit disambiguation, so that I do not service the wrong traveller.
9. As an airport agent, I want useful empty search results, so that I can adjust my filters.
10. As a lobby airport agent, I want a persistent party and dated flight header, so that servicing retains context.
11. As a lobby airport agent, I want to select individual travellers or a party, so that results reflect the exact people I chose.
12. As a lobby airport agent, I want a cabin-labelled synthetic seat map, so that I can assign a compatible seat.
13. As a lobby airport agent, I want a clearly named active traveller, so that a seat action cannot target someone implicitly.
14. As an airport agent, I want a seat collision to show current occupancy, so that I can recover without a double assignment.
15. As an airport agent, I want boarded travellers to retain their seats, so that the manifest remains coherent.
16. As a lobby airport agent, I want check-in to validate current eligibility and cutoffs, so that old screen data cannot authorize invalid travel.
17. As a lobby airport agent, I want per-person party outcomes, so that a partial success is never represented as complete.
18. As a lobby airport agent, I want reasoned resolution of a synthetic review hold, so that the next valid check-in is attributable.
19. As a lobby airport agent, I want a virtual pass after acceptance, so that the gate can validate the current passenger leg and seat.
20. As a lobby airport agent, I want seat changes to revise issued passes, so that old credentials cannot board the traveller.
21. As a lobby airport agent, I want one compliant bag per accepted traveller, so that weight, quantity, and cutoff rules are visible.
22. As a lobby airport agent, I want bag tags and passes to have separate output jobs, so that output failure does not undo acceptance.
23. As a lobby airport agent, I want failed output and reprint actions, so that I can recover without creating another acceptance or tag.
24. As an airport agent, I want virtual output to finish while the simulation is paused, so that a presentation pause does not stall the device.
25. As a gate airport agent, I want my own registered reader, so that readiness belongs to the actual workstation.
26. As a gate airport agent, I want explicit reader binding, so that a gate change never silently moves my device.
27. As a gate airport agent, I want current gate, aircraft, and reader acknowledgements, so that I can explain the departure's readiness.
28. As a gate airport agent, I want boarding to obey the simulated policy window, so that timing has operational consequences.
29. As a gate airport agent, I want Enter to submit a scan and restore input focus, so that repeated boarding is efficient.
30. As a gate airport agent, I want a persistent latest scan result, so that I can explain success or rejection after a notification disappears.
31. As a gate airport agent, I want duplicate scans to retain one boarded transition, so that the manifest cannot double count.
32. As a gate airport agent, I want wrong-flight and outdated-document outcomes, so that invalid passes cannot board a traveller.
33. As an airport agent, I want to stop boarding after a cutoff or readiness loss, so that recovery remains possible.
34. As a gate airport agent, I want accepted and boarded counts kept distinct from booked counts, so that reconciliation reflects the actual departure.
35. As a gate airport agent, I want outstanding accepted travellers and unloaded bags listed, so that closeout blockers are actionable.
36. As a gate airport agent, I want explicit closeout after reconciliation, so that passenger operation closure is distinct from aircraft movement.
37. As a presenter, I want unaccepted bookings recorded as no-show observations, so that closeout does not cancel reservation or coupon entitlement.
38. As a facilitator, I want staff sign-in from configured credentials, so that public visitors cannot control the staff lab.
39. As a facilitator, I want single-use invitations for airport agents and observers, so that sharing a run grants only the intended role.
40. As an observer, I want live read access, so that I can follow a demonstration without changing it.
41. As two airport agents, we want committed changes delivered without reload, so that lobby and gate can collaborate.
42. As an airport agent, I want updates to preserve my selection, drafts, and scan focus, so that another desk does not interrupt my work.
43. As a presenter, I want the run to start paused with visible time and speed, so that I can explain its initial state.
44. As a presenter, I want pause, resume, speed, next activity, and milestone controls, so that I can demonstrate activity without waiting through real deadlines.
45. As a presenter, I want coherent background seating, check-in, boarding, and separate ramp observations, so that the flight feels operational.
46. As an airport agent, I want generated work to respect employee changes, so that the simulator cannot overwrite a seat or boarding decision.
47. As a presenter, I want blocked generated work to resume at the current time, so that recovery cannot rewind the clock or poison future attempts.
48. As a presenter, I want a gate change and delay to invalidate relevant readiness, so that both desks see the recovery work.
49. As a facilitator, I want bounded output and transport faults, so that I can demonstrate realistic failures without corrupting authority.
50. As an airport agent, I want lost replies resolved using the original operation identity, so that retry cannot duplicate business work.
51. As an airport agent, I want reconnecting and catching-up states, so that stale views cannot imply current boarding authority.
52. As an airport agent, I want snapshot recovery after a gap or expired history, so that live counts return to authoritative state.
53. As a facilitator, I want a reset to create a new run and fence the old one, so that old workstations cannot modify the replacement accidentally.
54. As a participant, I want explicit rejoin after reset, so that shared access does not silently cross run generations.
55. As a facilitator, I want Add Flight to preview exact synthetic records and times, so that commit adds the flight I reviewed.
56. As a facilitator, I want invalid, ambiguous, expired, or stale-time previews rejected, so that generation does not silently guess.
57. As a presenter, I want restart to preserve committed work and accepted clock targets, so that recovery finishes requested work without downtime catch-up.
58. As a facilitator, I want an export of initial state, commands, outcomes, versions, and final state, so that an experiment can be inspected without credentials.
59. As an operator, I want a supported database backup and verified restore, so that the portable installation can recover its runs.
60. As an operator, I want admission, inactivity, lifetime, and retention limits, so that unattended visitor runs remain bounded.
61. As an airport agent, I want keyboard paths, visible focus, status text, and readable responsive layouts, so that the workstation is usable at its supported sizes.
62. As an operator, I want one development command, health checks, tests, and a container, so that the same baseline runs without cloud services.
63. As a company presenter, I want neutral branding and clear simulation disclosure, so that customers understand what they are seeing.
64. As a future experiment author, I want the same authorized command boundary used by employee and simulator activity, so that agent tools can later integrate without bypassing the rules.

## Implementation Decisions

- Use React, TypeScript, and Vite for a newly written Operations desk interface. The prototype supplies layout evidence, not production code.
- Keep the workstation, portable service, pure domain, and versioned shared contracts separate. Use one service process and one backend writer.
- Pin Node 24 and the package manager. Use its built-in SQLite support only after checking the deployed SQLite version includes the required WAL fixes. Support online backup.
- Keep a persistent SQLite authority store with migrations, current records, relevant revisions, receipts, clock intents, pending device and scenario work, and a bounded journal.
- Commit operational records, derived views, receipt, audit, pending work, and journal in one transaction. Enforce seat occupancy in storage as well as at the domain boundary.
- Serialize all operational and clock work in a per-run authority queue. Internal scheduled work enters the same domain commands without recursively entering its HTTP queue.
- Use opaque cookies, server-held run memberships, CSRF and expected-origin validation, hashed invitations, configured staff credentials, and explicit workstation authorization.
- Preserve separate reservation, itinerary segment, coupon, passenger-leg, acceptance, document, bag, loading, boarding, and closeout records. Counters derive from records.
- Implement relevant entity preconditions. Canonical operation envelopes are scoped to run and actor; identical retries return the same durable receipt and altered reuse rejects.
- Keep accepted records after output failure. Revise a pass after an accepted passenger's seat changes. Output jobs identify the requesting workstation and complete in wall time.
- Use the enumerated three-flight synthetic fixture and versioned lab policies. Retain immutable leg identity and explicit station time zones.
- Gate readiness belongs to current flight, gate, aircraft, reader binding, and workstation context. Rebind explicitly after a gate change.
- Preserve separate background check-in, boarding, and bag-loading observations. Do not generate arbitrary counter updates or claim external airline integration.
- Persist a resolved target before multi-beat clock advancement. Recover the same target and uncertain attempts, then pause after restart.
- Deliver consistent snapshots and complete ordered transaction updates through run-scoped SSE. The client advances only its applied cursor and replaces state after a gap, schema mismatch, or history expiry.
- Keep receipt lifetimes longer than journal delivery history. Reset fences old writes while preserving authorized old receipts for retention.
- Generate immutable Add Flight previews with exact records and schedules. Validate local times, run bounds, expiry, and current simulation time again on commit.
- Include staff invitations, roles, transport faults, export, and diagnostics. Public staff access stays disabled until configured.
- Keep ticket dependencies explicit. Close a ticket only after its complete behavior is observable across the applicable UI, API, and stored state.
- Use Sol 6.1 medium effort for bounded workstation tasks and high effort for authority, persistence, and recovery. The parent agent owns orchestration, integration, and independent acceptance.

## Testing Decisions

- The principal seam is the externally observable service API over a real temporary SQLite store. Browser tests exercise the same running service in independent authenticated contexts.
- The approved baseline already defines this seam. The user authorized proceeding without another seam or ticket confirmation. There are no existing application tests to imitate.
- Test invariants and policy boundaries through meaningful pure-domain cases where they make failures easier to isolate. Do not test private methods or mirror implementation.
- Prove the complete Normal departure through Home, both interactive PNRs, seats, partial hold recovery, check-in, passes, bags, readiness, boarding, background work, loading, and closeout. Final LAB102 counts are 96 accepted, 96 boarded, and 50 accepted/loaded bags.
- Prove all six recovery cases independently: duplicate scan, wrong flight, two-desk seat race, resolvable hold, failed output/reprint, and gate change/delay.
- Exercise lost successful replies, snapshot/stream registration races, duplicate/gap/expired delivery, current-seat documents, and retained applied cursors.
- Test restart at commit/reply, pending print, and persisted multi-beat control boundaries. Verify monotonic time, blocked-work recovery, fixed targets, and no downtime catch-up.
- Test unauthorized cross-run queries, streams, writes, receipt reads, observer actions, staff controls, expired/redeemed invitations, admission limits, presence, and reset fencing.
- Verify exact Add Flight preview/commit counts, time zones, invalid local times, bounds, wall expiry, exports without secrets, and supported backup/restore.
- Inspect rendered Home, Lobby, and Gate at 1440 by 900, 1280 by 800, and 1024 wide. Exercise keyboard search, seat actions, required-reason dialog, Enter scanning, focus, errors, and reconnecting states.
- Measure the documented lab workload of 20 visitor runs and one staff run with two workstations. Record machine, workload, command percentiles, live latency, and resource use. Treat targets as lab measurements, not cloud claims.
- Run the actual build and packaged service health/smoke test. Record hosted verification separately when a deployment destination is authorized and available.

## Out of Scope

Live passengers, private host execution, z/TPF emulation, FBS/PITs/BITS protocol
claims, commercial schedules, BCBP or physical-device interoperability,
government clearance, payments, ticket exchange, paid seats, standby,
unboard/reboard, offload, reopening closeout, full load control, and aircraft
movement are outside this baseline. Worldstream integration requires a later
concrete experiment and recorded decision. This implementation does not create
a cloud account, incur hosting charges, or publish to the company's profile.

## Further Notes

Source screenshots remain unchanged and local. The approved baseline separates
source observations, confirmed requirements, delegated decisions, and lab
policies. Its complete acceptance tables remain binding. Neither the first
working slice nor a green narrow test suite proves the final delivery.

The parent agent keeps a requirement-to-evidence ledger. It leaves incomplete
tickets open, corrects integration failures, and only reports verified behavior.
The planning Wayfinder map remains resolved and is not repurposed as an
implementation tracker.
