# Simulator and hosting options

Date: 2026-10-04. Status: research and proposed design. No stack or hosting
provider is approved by this note. No implementation or kernel dependency is
added.

## Finding

Build a small **TypeScript operations simulator with authoritative state**.
Use it behind the employee application and the simulator control panel. Start
with one Node service, one SQLite database on persistent local storage, HTTPS
commands, and a Server-Sent Events (SSE) subscription. The service can serve a
React/Vite build. The same UI can instead be hosted on Vercel and call the
service. A Docker package makes the combined application portable.

This is our engineering recommendation. It fits the requested lobby and gate
baseline without operating a broker or several airline middleware products.
The simulator needs airline rules; a transport or random-data library does not
supply those rules.

Keep a small durable state store. Do not keep every timer pulse or duplicate
source message forever. Current state, accepted command results, pending
scheduled work, and a bounded change journal are enough to support the first
shared demo. They let a refresh preserve boarding, a lost reply be reconciled,
and a second workstation see the same flight. Detailed retention is a design
choice below.

The all-Vercel alternative is viable. It uses managed SQL and request-driven
simulation advancement, with optional Cron reconciliation. Its constraints
favor polling or short resumable streams over an indefinitely running process.
Vercel now supports WebSockets in public beta; the historical claim that Vercel
Functions cannot serve them is obsolete. Duration limits and external state
requirements still apply. [Vercel WebSockets](https://vercel.com/docs/functions/websockets).

## Source basis and limits

The captured application provides two useful patterns:

- A command path goes from the workstation through APIs/BFF and SOA to the
  reservation or departure-control host. The capture identifies TPF on this
  path. [Knowledge transfer, pages 16–19](../../context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt).
- An observation path consumes FPES/PIDS messages through EMS, projects them
  into data grids, and supplies snapshots and live AMS updates to the UI.
  Customer details are split into models so a seat or SSR change need not
  resend the entire customer. [Knowledge transfer, pages 30–32](../../context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt).

The architecture image in local screenshot `029.jpg` and the event-flow image
in `055.jpg` were inspected. The latter shows the source-message, processing,
cache, and workstation-delivery boundaries. Screenshots remain local and
unchanged. [Capture instructions](../../context/source-captures/knowledge-transfer-2026-10-04/START-HERE.txt).

These are source claims about the reference application. They do not establish
one universal airline architecture. They do not supply wire schemas, event
ordering, snapshot handoff rules, or authoritative retry contracts. The demo
should preserve the responsibilities of these boundaries. It need not operate
the same JVMs, data grids, EMS infrastructure, or Lightstreamer server.

The earlier [generator research](flight-operations-data-generators.md) favored
SimPy when commands alter the simulation. This note proposes a smaller
TypeScript engine for the first baseline because the planned workloads fit a
simple event queue and one application service. SimPy remains useful if queue
and resource simulation becomes a substantial part of the lab.

## Smallest coherent topology

```text
Employee UI                         Simulator control panel
    | HTTPS commands / snapshots             |
    | SSE changes                            | control commands
    +-------------------+--------------------+
                        |
                One TypeScript service
                ----------------------
                Command and policy boundary
                Simulated PSS/DCS authority
                Scenario clock and event queue
                Flight/passenger projectors
                Snapshot and stream adapters
                ----------------------
                        |
                 SQLite on a volume
```

Keep these as modules in one process at first. The simulated authority owns
booking, ticket, acceptance, seating, and boarding state. Read models serve
flight search, passenger lists, counts, and live screens. A command handler
checks the authority, applies a valid operation, creates a source change, and
projects it into the workstation model. The clock supplies another source of
commands and changes. It does not bypass the same business rules.

The simplest implementation can commit authoritative changes, read models,
command receipts, and delivered-change records in one database transaction.
That yields an immediate, coherent default. Retain the projector seam so a later
scenario can inject delayed observations using a durable pending-projection
queue. Distinguish command completion from projection delivery in that mode.

This separation is more faithful to the captured architecture than two random
generators independently changing a passenger list and a boarded count. It also
leaves a seam for future adapters without building distributed infrastructure
before it serves a demonstration.

A React/Vite workstation UI does not need server-side rendering for these
flows. Next.js remains a reasonable choice if the team wants its routing,
authentication, or server rendering. Neither choice changes where the
simulated operational authority lives. These are proposed stack choices, not
requirements inherited from the captured Angular application.

## Hosting choices

| Option | Deployment shape | Strength | Main tradeoff | Assessment |
| --- | --- | --- | --- | --- |
| One portable service | Node serves the UI, API, clock, and SSE. SQLite lives on a mounted volume. | One deployable service and one data file. Same origin simplifies session credentials. | One instance is an availability limit. Restarts and deploys interrupt streams. Backups need an application procedure. | Recommended starting topology. |
| Vercel UI plus portable service | Static UI on Vercel. Node/SQLite service on a persistent host. | Keeps the UI deployment familiar while preserving the same backend package. | Two deployment targets, CORS, and a deliberate session-credential strategy. | Good if Vercel is preferred for the public frontend. |
| Vercel Functions plus managed SQL | UI and request handlers on Vercel. SQL owns state and pending work. Requests advance simulation; Cron reconciles. | No continuously operated simulator process. Transactional state can be shared across instances. | More request/clock coordination; scheduled invocations lack seconds-scale precision. Streams need resumability and cross-instance delivery. | Supported alternative when avoiding a persistent service matters more than continuous pulses. |
| Browser-only engine | A fixture and simulator run in each visitor's browser. Optional local persistence. | Lowest infrastructure burden. Useful for an offline preview. | Each browser has its own authority. It cannot demonstrate a shared flight, external agent worker, or server restart recovery. | Secondary preview mode, not the shared operational baseline. |

The first two options use the same domain service and storage contract. A
split frontend does not require a Vercel Function to relay each stream. The
browser can subscribe directly to the backend with approved origins and a
scoped session credential. Plan that boundary explicitly.

### Suitable persistent hosts

**Render:** Paid web services can attach persistent disks. Only files under the
mount path survive restarts and deploys. A disk is attached to one service
instance; the service cannot scale to several instances, and a disk-backed
redeploy causes a short interruption. Those limits fit a deliberately single
instance baseline. [Render persistent disks](https://render.com/docs/disks).

Render's free web services spin down after 15 minutes without inbound traffic.
They cannot attach persistent disks and lose local files on restarts, deploys,
and spin-down. A free instance is therefore unsuitable for the proposed
Node/SQLite showcase. [Render free services](https://render.com/docs/free).

**Railway:** Volumes preserve data under a service mount path. A service can
have one volume. Volume-backed services do not support replicas and have brief
redeploy downtime. Railway also documents manual and automated volume backups.
Use a database-consistent backup procedure for the SQLite file.
[Railway volumes](https://docs.railway.com/volumes/reference).

**Fly.io:** Machines have ephemeral root filesystems. A Fly Volume provides
persistent local storage tied to one machine and physical host. Volumes are
not automatically replicated. Fly recommends redundancy and an independent
backup strategy. A single Machine is acceptable only with an explicit tolerance
for downtime and restore/reset recovery. [Fly Volumes](https://docs.fly.io/volumes/overview).

**Ordinary Docker host:** Use the same service on a company VM or another host
that supplies a persistent mounted directory, TLS, and a supervised restart
policy. The design does not need a host-specific queue or database API. This is
a portability target, not a claim that every container host provides durable
storage or uninterrupted connections.

Choose an always-running service configuration for runs that must advance with
no connected visitors. Autosleep is compatible with an explicitly lazy clock;
it is a different behavior from continuous generation.

No precise cost estimate is supplied. Traffic, connection duration, backup
storage, and the chosen service plan determine cost. For a company showcase on
Vercel, budget for an appropriate company plan: Hobby is restricted to
non-commercial personal use. [Vercel Hobby plan](https://vercel.com/docs/plans/hobby).

## What entirely Vercel changes

As verified on 2026-10-04:

- WebSockets are in public beta on all plans and require Fluid Compute. A
  connection stays with one function instance. Reconnects can reach another
  instance. Durable state and cross-instance coordination must live outside
  function memory. Connections close at maximum duration.
  [Vercel WebSockets](https://vercel.com/docs/functions/websockets).
- With Fluid Compute, Node.js, Bun, and Python functions default to 300 seconds.
  Hobby's maximum is 300 seconds. Pro and Enterprise have an 800-second general
  maximum. An extended 1,800-second maximum is in beta for eligible runtimes and
  configurations. Streamed responses count toward invocation duration.
  [Vercel Function limits](https://vercel.com/docs/functions/limitations).
- Hobby Cron runs at most daily, with scheduling within the selected hour.
  Pro and Enterprise permit once-per-minute Cron. This cannot establish an
  unattended one-second pulse. [Cron usage and precision](https://vercel.com/docs/cron-jobs/usage-and-pricing).
- Cron delivery can be missed or duplicated. Long invocations can overlap.
  Failed invocations are not automatically retried. Use idempotent
  reconciliation rather than treating Cron as a reliable clock tick.
  [Managing Cron jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs).

For an all-Vercel version, store a run's simulation anchor, speed, last
processed time, due work, and authoritative state in managed PostgreSQL. Any
snapshot request or command can call `advanceTo(targetSimulationTime)`. Take a
transactional run-level lock or use an equivalent conditional update before
processing due work. Several browsers must not each perform the same
transition. PostgreSQL provides row-level transaction locks; using them to
serialize one demo run is our proposed application design.
[PostgreSQL explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html).

Start that version with polling. A request can process all due work since the
last successful advancement and return new changes after the caller's cursor.
An optional minute Cron does the same reconciliation when nobody is looking.
At low traffic, a short SSE response can instead tail the durable change table
and close before the function ceiling. Each connection must read the shared
table; an in-memory broadcast only reaches subscribers on that instance. This
SQL-tail design avoids adding Redis at the cost of database polling.

Vercel's own guide lists SSE for one-way streaming and polling for infrequent
updates. It explains why shared realtime state must survive function-instance
changes. Those are platform facts. SQL-tail streaming and request-driven
simulation are our proposed implementation, not a prescribed Vercel simulator
architecture. [Vercel realtime guide](https://vercel.com/kb/guide/publish-and-subscribe-to-realtime-data-on-vercel).

Do not keep a mutable flight in a function's module variable and expect it to
be shared. Do not depend on a function timer to continue forever. A WebSocket
connection gives a transport lifetime, not a durable owner of an airline day.

## Event engine: custom TypeScript, SimPy, or ShadowTraffic

| Candidate | Verified capability | Work the lab must supply | Fit |
| --- | --- | --- | --- |
| Custom TypeScript event queue | Node has timers. Their callbacks have no exact timing or ordering guarantee. | Virtual clock, due-event ordering, domain transitions, commands, persistence, and recovery. | Smallest runtime for a modest workstation demo. A timer only wakes an ordered scheduler. |
| Faker JS | Airline field generators include airports, aircraft, flight numbers, record locators, and seat labels. Seeded output is supported. | Correlated itineraries, unique seats, valid ticket/acceptance/boarding state, and scenario rules. | Use during fixture creation, not as the authority for operational changes. |
| SimPy | Deterministic sequential event processing, ordered equal-time events, and real-time execution with adjustable speed. | Airline entities and rules, web API, storage/recovery, and projectors. | Useful when queueing and shared resources become a core modeling problem. Adds Python beside the UI/API stack if the rest stays TypeScript. |
| ShadowTraffic | Retained state machines that advance over time, including per-state throttle changes. | Airline state model and an authoritative command-feedback integration. | Useful for scripted source-feed or load demonstrations. The reviewed feature does not establish a ready DCS transaction emulator. |

[Node timer guarantees](https://nodejs.org/api/timers.html#scheduling-timers),
[Faker airline fields](https://fakerjs.dev/api/airline.html),
[Faker reproducibility](https://fakerjs.dev/guide/usage.html#reproducible-results),
[SimPy time and scheduling](https://simpy.readthedocs.io/en/stable/topical_guides/time_and_scheduling.html),
[SimPy realtime](https://simpy.readthedocs.io/en/stable/topical_guides/real-time-simulations.html),
[ShadowTraffic state machines](https://docs.shadowtraffic.io/functions/stateMachine/).

For the baseline, a sorted due-event queue and explicit state transitions are
enough. Every due item has a stable identity, simulated timestamp, tie-break
order, and declared action. More pulses do not create greater operational
fidelity. The useful changes are a passenger acceptance, gate reassignment,
boarding scan, rejected duplicate, or revised departure estimate.

Generate a complete synthetic fixture once. Pin its schema, scenario version,
generator version, seed, and reference date. Faker warns that upgrading its
datasets can change output for the same seed. Relative-date methods also need a
fixed reference date. Store the resulting fixture so a later library upgrade
cannot alter a demonstration silently.
[Faker reproducibility](https://fakerjs.dev/guide/usage.html#reproducible-results).

The first control panel can offer:

- Create a flight leg from flight number, operating date, route, aircraft, and
  manifest profile. Flight number alone is not the proposed unique leg key.
- Select a scenario and seed. Preview generated passengers before starting.
- Start, pause, step, advance time, and change simulation speed.
- Inject a gate change, delay, passenger exception, or simulated device fault.
- Inspect accepted commands, rejected commands, domain changes, and delivery lag.
- Reset a sandbox by creating a fresh run. Export a completed experiment.

These are proposed simulator controls. Airline operators should not receive
them as part of the normal boarding workflow.

## Simulation time and accepted state

A timer pulse means "look for due work." It does not itself mean a passenger
has boarded. The scheduler computes virtual time from an explicit run clock
and processes due items in stable order. State changes only after their
conditions pass the command boundary. If a staff member already completed an
operation, a scheduled duplicate records a no-op or rejection under the demo's
declared rule. It must not count the passenger again.

Three modes serve different purposes:

| Mode | Clock behavior | Purpose |
| --- | --- | --- |
| Facilitated run | Explicit start/pause. Steps and speed controls. Restart resumes paused from a committed checkpoint. | Customer presentations and debugging. The presenter controls the moment of interest. |
| Continuous run | Persisted wall-clock and simulation anchors. Restart catches up on all due work in order. | Unattended operations and connected agent experiments. |
| Private visitor sandbox | New isolated run with an idle/expiry policy. UI clearly shows pause and expiry. | Public interactive showcase without changing another visitor's flight. |

Use facilitated mode first. Add continuous mode when an experiment needs work
to progress between visits. This keeps the choice visible rather than letting a
server restart silently decide whether every missed transition should occur.

Store timestamps in UTC and model the flight's operating date and airport time
zones explicitly. Display times in the appropriate airport zone. Choose a fixed
scenario start time for repeatable tests; the displayed demo date can be rebased
when creating a run. This is a proposed time model, not an assertion about the
reference host's timestamp contract.

The same seed alone does not make an interactive run repeatable. Repeatability
requires the same fixture, rules, scheduled order, and accepted external command
timeline. Two simultaneous human commands are ordered when admitted; preserve
that accepted order. For stochastic autonomous behavior, persist generator
state or use a stable random value keyed by scenario/entity/event identity.
Do not let unrelated event interleaving consume a shared random sequence in an
unrecorded order.

Agent experiments add nondeterministic choices. Store their observations,
proposals, tool results, and accepted command order for the selected run.
Replaying the environment uses the recorded inputs. Rerunning the model is a
new experiment. A replay must never redispatch historical operational commands.

## Minimal persistence and retention

| Keep durably | Why |
| --- | --- |
| Scenario fixture/version and run configuration | Recreate the starting conditions. |
| Authoritative flight/passenger/booking state and revisions | Preserve actual operational results. |
| Clock anchors, processed-through cursor, stable pending work IDs | Resume a scheduler without skipping or repeating effects. |
| Command ID, normalized request hash, actor, outcome, resulting revisions | Resolve duplicate requests and a lost response. |
| Ordered accepted changes and current read models | Supply reconnect recovery, activity evidence, and experiment inspection. |
| Run ownership/session scope, active-run pointer, and expiry | Isolate visitors and fence reset work. |

Keep transport heartbeats, duplicate delivery attempts, and UI animation ticks
ephemeral. They are not operational history. Keep detailed external source
payloads only for an explicitly selected adapter or experiment. The baseline
does not need an infinite event store, Kafka retention, or full event sourcing.

Proposed retention: keep command receipts and accepted changes for the lifetime
of each active run. Expire visitor runs after a stated inactivity window and
cap the number of flights, passengers, and concurrent runs. A facilitator can
export a selected run before deleting it. If change rows are pruned during a
long run, publish an oldest available cursor and force older clients to obtain
a new snapshot. Full history replay is unavailable past that retention boundary.

Retain command idempotency rows until that run is deleted or made permanently
read-only. Do not independently expire a receipt while its run still accepts
retries: an old retry could otherwise become a new command. Reset creates a new
run identity, so old requests cannot apply to the new scenario.

### SQLite versus managed PostgreSQL

SQLite WAL permits concurrent readers and a writer, but only one writer at a
time. WAL requires processes on the same host and does not work over a network
filesystem. Keep transactions short and keep the database, WAL, and shared-memory
files together on a real persistent local mount. Use a patched SQLite build:
the official documentation identifies the WAL-reset fix in 3.51.3 and later,
with selected earlier backports. Verify the engine packaged by the chosen Node
driver. [SQLite WAL](https://sqlite.org/wal.html).

One service with one database connection/write queue fits that boundary. Do not
scale several independent SQLite instances and expect them to share a flight.
Use the online backup API or a documented database-consistent backup method.
Do not copy only the main live database file while committed data may still be
in its WAL. Test a restore using a selected synthetic run.
[SQLite online backup](https://sqlite.org/backup.html),
[SQLite WAL file rules](https://sqlite.org/wal.html#the_wal_file).

Managed PostgreSQL becomes the simpler operational choice when the application
needs several backend instances, several workers, or hosting entirely on
Vercel. Use transactions for state, command receipts, and the change journal.
Lock only the transaction's appropriate resources, and keep a consistent lock
order. PostgreSQL documents row locking and deadlock handling; the lab must
still define its own conflict boundaries.
[PostgreSQL explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html).

Managed hosting does not by itself select backup retention, connection limits,
or availability guarantees. Verify those details for the chosen provider and
plan before publishing. Migration from SQLite should preserve command and
snapshot contracts; it need not expose storage differences to the UI.

## Command admission and lost responses

Use a command envelope with `runId`, `commandId`, actor, target, payload, and
expected revisions for the state on which the request depends. Do not require
an exact flight-wide revision for every passenger operation. An unrelated seat
change should not necessarily invalidate a boarding request. Read and validate
all actual dependencies atomically, including shared flight phase or seat
allocation when relevant.

In one transaction:

1. Check scope and that the target run exists.
2. Look up the command ID. If its normalized payload matches, return the stored
   result. If the payload differs, reject the ID reuse.
3. Check that the run remains writable, applicable revisions, and domain
   preconditions.
4. Commit state changes, revisions, the command result, next scheduled work,
   and the ordered change record together.
5. Publish from committed changes. A missed publish is recoverable through the
   retained cursor; publication cannot precede a successful commit.

Store definitive rejected results too. A corrected request uses a new command
ID. A transaction that fails before commit has no recorded effect and may be
retried with its original ID.

A successful response can include the command ID and committed cursor. The UI
can distinguish "operation completed" from "my subscribed projection has
reached that cursor." A client that loses the HTTP response retries the same
command ID or queries its receipt. It must not invent a new ID and board again.

This gives atomic effects inside the proposed simulator. It does not promise
exactly-once effects against an eventual real airline host. A real integration
needs that host's retry and reconciliation contract.

## Snapshot, live delivery, and reconnect

Recommend SSE for initial flight/passenger updates, with ordinary HTTPS for
commands. The traffic is primarily server to workstation. WebSockets remain
available if bidirectional device traffic, collaborative presence, or a measured
need justifies them. Neither transport replaces the command boundary.

SSE specifies an event ID and a `Last-Event-ID` header on reestablished
connections. That supplies a cursor transport. The application must supply
retention, ordering, and gap recovery itself.
[HTML EventSource standard](https://html.spec.whatwg.org/multipage/server-sent-events.html).

Avoid the race in "fetch a snapshot, then listen only to new events." An event
can commit between the two steps. Use this application contract:

1. Produce a consistent snapshot and its cursor from one read boundary. Include
   `runId`, projection version, and entity revisions.
2. Open the stream with that cursor. The server supplies all retained changes
   after it and then continues delivering subsequent commits.
3. Tail the durable ordered change table, or establish a no-gap handoff between
   journal replay and live subscription. A read-then-register implementation
   still has a race unless it buffers and catches up.
4. Apply changes once by cursor and entity revision. Ignore older duplicates.
   Treat a missing required sequence or incompatible projection version as a
   resync condition.
5. Reconnect with the last applied cursor. If it is outside retention, explicitly
   request a fresh snapshot. Do not continue on an incomplete view.

Filtered subscriptions need their own cursor contract. A gap in a global
sequence can simply be another flight's change. Prefer a per-run stream for the
small baseline, or include explicit progress frames so consumers know which
global range was inspected. Do not interpret every gap in a filtered stream as
a lost event.

Heartbeat comments keep a connection active and can support connection-health
display. They must not advance the operational cursor. Show live, reconnecting,
paused, and stale states. Disable or revalidate actions that depend on a stale
view; preserve the server's authority even when the UI appeared current.

Keep the client's last applied cursor separately from the transport's last
received ID if event application is asynchronous. A new `EventSource` object
does not inherit an earlier object's cursor. On reload, fetch a consistent
snapshot or supply a retained application cursor explicitly. The server still
checks retention and run identity.

## Restart, reset, and public isolation

On restart, load committed runs and pending work. Recover each run's clock under
its declared mode. Process stable due-work IDs and commit their completion with
the resulting state. A crash after commit but before broadcast must not cause
another boarding effect; the restarted stream can deliver the retained change.

For the first single service, one scheduler owns the queue. If several workers
are added later, claim work transactionally and fence obsolete workers. Do not
add a coordination service solely to implement the initial single-process clock.

Use separate application capabilities:

- A public read-only showcase can view a curated synthetic run.
- A visitor who wants to operate gets a private sandbox. A scoped credential
  permits only that run's commands and observations.
- An internal facilitator can select scenarios, inject faults, inspect evidence,
  and create new runs. Those controls are absent from the normal workstation UI.
- Several workstations and an agent can intentionally share one run when a
  facilitator invites them. This is the mode used for coordination experiments.

This is a proposed access model for a publicly published lab. All records are
synthetic. Enforce isolation on the server, not only through a `runId` URL field.
Bound run creation and work per run so anonymous interaction cannot create
unbounded simulator workloads.

Reset closes or archives the old run, creates a new run, and advances the
session's active-run pointer. Command admission rechecks that the target run is
writable within its transaction. Every snapshot and stream frame carries the
run identity. A delayed command or frame from the old run cannot affect the new
one. Reconnect obtains the active run's snapshot rather than applying old
changes to newly seeded passengers.

## Verification targets before the baseline is shown

These are proposed acceptance checks for implementation, not tests run during
this research:

- Two workstations see one accepted boarding and consistent counts.
- A duplicate scanner request and a lost command response do not double-board.
- A concurrent seat allocation respects capacity and the shared conflict boundary.
- An event committed during snapshot subscription appears exactly once in the
  resulting view, even if it is delivered more than once.
- A disconnect inside retention resumes; an older cursor produces a clean resync.
- A process crash after commit preserves the result and scheduler progress.
- A reset rejects new effects from delayed old-run commands and ignores old-run
  delivery. Previously completed command receipts remain queryable.
- The same fixed inputs and accepted command timeline reproduce the environment.
- A private visitor cannot mutate or subscribe to another private run.
- An exported run and database backup can be restored with the expected state.

## Proposed decision

Start with React/Vite, a TypeScript Node service, and SQLite on one persistent
volume. Serve the UI from the service for the simplest portable package. Allow
the frontend to move to Vercel without changing the simulator contract. Use SSE
and HTTPS commands. Keep the simulated authority, projectors, and delivery
adapters explicit inside the service.

Choose managed PostgreSQL when deployment or concurrency requires it. Keep the
all-Vercel request-driven clock as a supported alternative. Keep SimPy as a later
resource-simulation option and ShadowTraffic as a separate feed/load tool.

Worldstream remains undecided. This baseline does not need a kernel dependency
to own valid passenger state or deliver live updates. Decide its role only after
an agent experiment exposes a concrete coordination or replay requirement.
