# Pure operational authority

`createInitialState(fixture, {runId, preset})` resolves synthetic tokens and derives
revisioned seat inventory without reading files. It retains the fixture seed in
`OperationalState.seed`. Add Flight uses that stored seed unless its server
context explicitly provides another seed. A service registers authorized
workstations and their virtual devices before employee operations.

`transition(state, command, context)` returns `outcome`, the new `state`, atomic
`changes`, and pending `workIntents`. It never mutates its input. Context supplies
the server actor, role, actor kind, workstation, run, simulation instant, and wall
instant. Employee requests cannot supply this context. Generated actors are
restricted to their command classes and use the same operational rules.

The service must serialize commands per run. It commits state, changes, receipt,
audit, occupancy constraints, and work intents in one transaction. It owns auth,
run fencing, operation identity/retry lookup, clock ordering, and scheduling.
Rejected valid commands append a bounded audit entry. Malformed commands return
`MALFORMED_COMMAND` without projecting untrusted input.

Use `windows`, `chooseBackgroundSeat`, `currentReadiness`, `flightCounts`, and
`reconciliation` to read policy results. The service still validates a scheduled
attempt with `transition` before committing it. Print work uses wall time. Ramp
work uses simulation time. Boarding emits ramp intents separately.

`createFlightPreview` validates station-local times, including DST ambiguity,
and generates exact synthetic records and check-in schedules.
`commitFlightPreview` revalidates expiry, current time, capacity, and identity
before merging those records. Store previews immutably and scope them to the run.

Domain tests prove rules. They do not prove auth, persistence, scheduling,
delivery, browser workflows, or the complete product baseline.

`assertInvariants` validates the synthetic operational graph, including both
reservation-membership directions, journey/entitlement references, unique
passenger participation per flight, exact layout/seat inventory, and operational
document, bag, device, output and readiness references. Historical output
revisions and invalidated readiness acknowledgements can remain valid records.
These checks enforce the selected simulator model. Connected sources retain
their separate evidence, coverage and authority contracts. See the
[boarding domain model](../../docs/specifications/airline-boarding-domain-model.md).
