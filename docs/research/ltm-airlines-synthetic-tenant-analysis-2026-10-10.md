# LTM Airlines synthetic tenant analysis

Date: 2026-10-10. Status: analysis and proposed work. Source checkpoint:
`66beb05cb759895adc178549055395a10f422d49`. This note does not provision a tenant
or change backend policy. It distinguishes current code, captured reference
claims, and recommendations.

Set up LTM Airlines as a durable named tenant in the existing backend. Feed its
application views from the native synthetic operational authority. Extend the
current Node service and SQLite deployment first. The backend already generates
linked records, persists commands and scheduled work, and serves snapshots plus
live updates. Its lifecycle policies support bounded exercises. A continuing
LTM environment needs explicit airline identity, schedule replenishment and a
lifecycle separate from short demo runs.

Here, a real tenant means persistent tenant identity, named accounts, bounded
access and retained operational state. A realistic PNR means a fully invented
reservation whose passengers, itinerary and operational history agree. IATA
describes PNR as booking information that can include a name, itinerary and
ticket indicator. Our separate acceptance and boarding records remain necessary.
[IATA passenger data toolkit](https://www.iata.org/en/publications/api-pnr-toolkit).

## Requirements and proposed starting choices

The request establishes LTM Airlines, a stable backend, synthetic customers and
PNRs, and events that mimic airline operations. The following choices are
recommendations rather than confirmed carrier requirements:

| Choice | Proposed starting value |
| --- | --- |
| Deployment | Shared backend with a durable LTM tenant; dedicated deployment remains an available option |
| Airline identity | Internal synthetic carrier `LTM`, displayed as LTM Airlines; this is a lab code |
| Shared workspace | LTM Operations, with an explicit persistent synthetic environment policy |
| Experiment workspace | LTM Scenarios, with isolated, resettable executions |
| Initial coverage | Domestic adult journeys across JFK, BOS, ORD and ATL using the existing 120-seat layout |
| First dataset | Three linked LTM flights, followed by a bounded rolling timetable after lifecycle changes |
| Time | Continuous 1× simulation time for Operations; pause/step/speed controls for Scenarios |

Current workspace modes are `demo`, `training` and `connected`. Native synthetic
runs use demo or training workspaces. A demo workspace can belong to a named
customer. Training pins imported flight facts and uses the native simulator for
synthetic operations. The proposed persistent lifecycle is new backend policy.
It is not an existing workspace mode or configuration switch.
[Workspace contracts](../../packages/contracts/src/platform.ts).

## Confirmed backend foundation

| Area | What exists | What LTM needs |
| --- | --- | --- |
| Tenancy | Durable tenant, membership, workspace, grant and run-scope records; shared tenant IDs are generated UUIDs | A recorded LTM provisioning identity and explicitly assigned employees |
| Authentication | Named accounts, deployment operators and separate tenant/workspace authority | Protected persistent auth configuration and a named LTM administrator |
| Operations | Per-run command serialization, revision checks, original receipts and atomic state/work/journal persistence | Reuse this authority for generated activity and employee activity |
| Deployment | One writable Node service, local SQLite WAL with FULL synchronization, exclusive writer lease and persistent Docker volume | Retained hosting configuration, backups and feed monitoring |
| Client data | Native snapshots/SSE and tenant-scoped typed synthetic source records | A stable environment selection that resolves to exact execution identities |

[Tenancy](../../apps/service/src/tenancy.ts),
[credential authority](../../apps/service/src/credential-authority.ts),
[store](../../apps/service/src/store.ts),
[writer lease](../../apps/service/src/writer-lease.ts),
[deployment guide](../architecture/deployment-and-evolution.md).

Keep one authority writer on a local persistent volume. SQLite documents one
concurrent WAL writer and same-host shared-memory requirements. The current
application adds a lifetime writer lease. This is a suitable bounded pilot
architecture; airline-wide throughput and high availability need measured
evidence before selecting a different storage topology.
[SQLite WAL](https://www.sqlite.org/wal.html).

## Confirmed current generator

| Capability | Current behavior | Evidence |
| --- | --- | --- |
| Starting graph | Three domestic legs, four stations, one 120-seat layout, 132 adults, 66 two-person PNRs, 132 segments/coupons, 68 boarding documents, and 60 bags | [Fixture](../specifications/fixtures/domestic-departure-v1.json), [fixture guide](../specifications/fixtures/README.md) |
| Repeatability | Fixed October 4 reference time, seed `246104`, and versioned fixture, policy, generator and program | [Fixture](../specifications/fixtures/domestic-departure-v1.json), [initialization](../../packages/domain/src/index.ts#L52) |
| Add Flight | Exact preview and commit. Standard produces 96 adults; small produces 18. Fixed initial seat, acceptance and bag counts. Eight given names, `Demo` family names, two-person PNRs, usable coupons, no SSRs or holds | [Generator](../../packages/domain/src/index.ts#L1560) |
| Population seed | Rotates names; it does not choose load, party size, entitlement, arrival pattern or disruption probabilities | [Passenger generation](../../packages/domain/src/index.ts#L1632) |
| Carrier | Added flights display `LAB`. Native flights have no explicit carrier. Typed synthetic projections derive carrier from the display label | [Generator](../../packages/domain/src/index.ts#L1589), [projection](../../apps/service/src/synthetic-source.ts#L19) |
| Station preset | Sixteen curated legs, including overnight, DST, canceled/diverted, missing-time and aircraft-movement examples. Added records clone the compact fixture with distinct identities | [Station construction](../../packages/domain/src/station-scenario.ts), [guide](../development/station-emulator.md) |
| Typed records | Projects flights, passengers, reservations/membership, itinerary, entitlement, passenger legs, seats, acceptance, boarding, documents/output, bags/loading and closeout | [Synthetic source](../../apps/service/src/synthetic-source.ts) |

The base fixture has three passengers with SSRs and one held passenger. Its
locators have six characters. Add Flight uses eight-character display locators.
Those exceed the reader profile's seven-character locator field. The scanner
retains an encoding error and cannot supply an issued reader pass for these
documents. Reconcile generated locator format with the reader contract before
using Add Flight as the tenant's provisioning path.
[Reader profile](../specifications/lab-bcbp-profile-v1.md),
[issuance/error handling](../../apps/service/src/scanner.ts#L138).

The native schema permits only adults and confirmed bookings. SSRs are
`unknown[]`; coupons expose usable/unusable state without a ticket document or
coupon-number entity. The existing model can represent a traveller on distinct
legs, but the generator emits one segment per traveller.
[Native contracts](../../packages/contracts/src/index.ts#L771),
[multi-leg test](../../packages/domain/test/domain.test.ts#L1285).

## Confirmed authority and durability

Generated check-in, boarding, virtual output and ramp activity call the same
command authority as staff. It rechecks current seat, coupon, hold, time and
readiness facts. Boarding waits for staff to open boarding and establish reader
readiness. It does not automatically close the flight.
[Scenario program](../specifications/fixtures/departure-program-v1.json),
[scheduled execution](../../apps/service/src/authority.ts#L882).

Per-run serialization and SQLite transactions retain state, receipts, journal
sequence and work progress. Work uses declared simulation or wall time.
Restart completes accepted clock targets, then pauses at the durable checkpoint.
The journal is pruned on commits to a 24-hour/10,000-sequence replay window.
This is bounded live recovery, not an indefinite event archive.
[Authority](../../apps/service/src/authority.ts#L188),
[atomic persistence](../../apps/service/src/authority.ts#L400),
[journal retention](../../apps/service/src/authority.ts#L488),
[restart](../../apps/service/src/authority.ts#L1366).

These limits matter for an LTM feed:

- Ordinary runs allow three flights. The named Station fixture allows sixteen.
  Add Flight still rejects a fourth flight, including in Station runs.
- Manifests cannot exceed layout capacity or 200 travellers. Current native
  acceptance requires a seat; bag policy allows one accepted bag, up to 23 kg.
- Runs start paused. Running time pauses after five minutes of inactivity.
  Staff runs expire after seven days. There is no rolling timetable generator.
- Restart pauses the clock. An always-running airline environment needs an
  explicit resume, downtime and catch-up policy.

[Graph bounds](../../packages/domain/src/index.ts#L1239),
[Add Flight admission](../../packages/domain/src/index.ts#L1533),
[selected policies](../specifications/airline-boarding-domain-model.md),
[creation](../../apps/service/src/authority.ts#L274),
[scheduler lifecycle](../../apps/service/src/service.ts#L2541).

The independent controlled HTTP provider persists snapshots, revisions, change
sequences and operation outcomes. It can duplicate/reorder/drop delivery and
hold or lose replies. It is a conformance and failure fixture, not a continuing
airline generator. Keep it useful for adapter tests while the native simulator
remains the synthetic operational authority.
[Provider](../../apps/controlled-provider/src/provider.ts).

## Captured reference claims

The notebook illustrates PNRs with several segments, passenger/contact details,
SSR, baggage allowance and ticket references. Its ticket example separates a
ticket from each segment coupon. KT describes PNR history and per-passenger
servicing. These are reference examples, not validated universal carrier rules.
[PNR capture](../../context/source-captures/notebook-2026-10-04/domain-pnr-in-detail.txt),
[ticket capture](../../context/source-captures/notebook-2026-10-04/domain-e-ticket-in-detail.txt),
[KT PNR overview](../../context/source-captures/knowledge-transfer-2026-10-04/pages/046.txt).

KT pages 30–31 describe initial state followed by flight/passenger updates.
The page 31 diagram shows source events, processing, cache and UI delivery.
Reviewed local screenshots: KT `054.jpg`/`055.jpg` and notebook
`km-session-1-scroll/05.jpg`. They remain unchanged and local. The useful
requirement candidate is coherent snapshots plus ordered updates. The captured
TIBCO/cache stack does not select this repository's implementation.
[KT event text](../../context/source-captures/knowledge-transfer-2026-10-04/pages/030.txt),
[KT flow](../../context/source-captures/knowledge-transfer-2026-10-04/pages/031.txt).

## Tenant setup and repeatable provisioning

Today, the supported named setup path is:

1. Enable named authentication with `OPS_PRODUCT_AUTH_ENABLED`, a persistent
   `OPS_AUTH_SECRET`, the correct origin and the module configuration.
2. Stop the writer while using the offline identity CLI. Create the named
   operator and assign deployment authority. Bootstrap the Administration
   installation and its explicit setup/execution grants.
3. Start the service with protected Administration model configuration. Use its
   plan, approval and execution workflow to create LTM Airlines, the workspaces,
   tenant memberships and scoped workspace grants.
4. A facilitator creates a named staff execution in the synthetic workspace.
   Employees join that exact execution with their allowed operating roles.

[Named setup](../development/product-identity.md),
[identity CLI](../../scripts/product-identity.ts),
[agent authorization CLI](../../scripts/agent-authorization.ts),
[named run admission](../../apps/service/src/operating-application.ts).

Production named configuration writes require the Administration workflow;
calling the underlying tenant POST route directly returns
`AGENT_WORKFLOW_REQUIRED`. There is no general tenant provisioning CLI.
`pnpm seed` creates an anonymous visitor execution and cannot populate LTM's
named workspace. Ordinary tenant membership does not grant workspace access.
Tenant administrators can administer/read their tenant's workspaces. Operational
authority and exact execution participation still require separate grants.
[Configuration routing](../../apps/service/src/service.ts#L1972),
[shared tenancy effects](../../apps/service/src/platform-application.ts),
[visitor seed](../../scripts/seed.ts).

A tenant named LTM with airline scope `LTM` cannot admit the current `LAB`
fixture. Implement an LTM fixture/profile and explicit operating-carrier fields
before attaching its operational dataset. Carry carrier identity through native
records, authorization, generation, typed projections and boarding-pass encoding.
The current reader profile declares `LAB`; LTM passes need a declared profile
and encoding/decoding acceptance. Renaming the tenant or display label alone
does not establish these contracts.
[Run scope](../../apps/service/src/tenancy.ts#L707),
[LAB reader profile](../specifications/lab-bcbp-profile-v1.md).

For repeatable backend bootstrap, add a protected declarative provisioning CLI.
It should acquire the existing writer lease and use audited native services.
Give its manifest a stable key such as `ltm-airlines-v1`; retain the resulting
UUIDs. A matching rerun should return the same resources. A conflicting rerun
should fail with a reviewable difference. Record actor, configuration version
and effect receipts. This needs an explicit bootstrap contract that preserves
the application's existing approval requirements.

Dedicated hosting uses the same build with a fresh database, separate origin,
`OPS_DEPLOYMENT_MODE=dedicated` and pinned tenant ID/name. It does not remove
the run lifecycle limits. Use it when deployment isolation is required.
[Dedicated setup](../development/running-the-lab.md#portable-service).

## Proposed backend flow

```mermaid
flowchart LR
    Profile["LTM profile and seed manifest"] --> Generator["Durable schedule and activity planner"]
    Generator --> Authority["Authorized command authority"]
    Employee["Employee or delegated agent commands"] --> Authority
    Authority --> Rules["Pure operational rules"]
    Rules --> Commit["Atomic state, receipt, work and journal commit"]
    Commit --> DB[("Persistent SQLite")]
    Commit --> Views["Snapshot, typed records and live updates"]
    Views --> App["Passenger Desk, Gate, Station and reader"]
```

The planner submits proposed changes. Current rules decide whether each change
can happen. For example, a scheduled check-in must recheck the current coupon,
seat, hold and time window. A gate change can invalidate existing readiness;
scheduled boarding then waits for a valid readiness acknowledgement. Generated
work must preserve an employee's accepted change and record a rejection or
reschedule where policy requires it.

Persist event/work identity, due time, generator progress and any random-stream
position with the accepted effects. Retry the original work identity after a
crash. Derive read views from committed state and journal updates. Creating
random records separately on each API request would break this relationship.
[Existing authority lifecycle](../architecture/operations-and-data.md).

An independent synthetic HTTP installation is a useful later slice for source
adapter and cutover experiments. It requires separate accepted-snapshot,
freshness, ordering, reconciliation and transaction contracts. Reuse the
controlled provider for those tests. The first stable LTM environment can feed
the application through the native source seam without that extra boundary.

## Persistent environment and clock policy

Add a stable environment identity under the tenant and workspace. It owns a
versioned generation profile, timetable, clock policy, active execution mapping
and archive retention. Keep command and receipt identities bound to their exact
execution. A new environment resolver must not reinterpret an old pending
command against a replacement execution.

Operations should continue when browsers disconnect. Configure autonomous
scheduling explicitly for that environment. Recover accepted work first after
restart, then resume from its committed simulated time at 1×. This proposed
default excludes elapsed downtime; show the clock offset clearly. If alignment
with wall time becomes necessary, implement bounded, journaled catch-up through
the same rules and expose catch-up status before serving a healthy feed claim.
Scenarios retain reproducible reference time and facilitator controls.

Start with one bounded execution. Replenishment then needs a declared horizon
and archival design because current state is a whole operational graph stored
in `runs.state`. Remove the three-flight bound only alongside state-size,
snapshot-size and scheduling limits. A possible next pilot is twelve dated legs
per day over a two-day active horizon. Those numbers are sizing assumptions.
Keep multi-leg journeys in one authority partition initially. A later daily
partition design must define cross-day journey ownership and environment reads.

Provision future flights and PNRs once using stable schedule keys: carrier,
operating flight number, origin date and departure station. Preserve historical
receipts and PNR histories when retiring closed data. Declare separate retention
for active records, operational history and the bounded live replay journal.
Use an archive/resnapshot path for older subscribers. Extending the staff-run
deadline alone does not provide replenishment, durable access or archival policy.

Monitor last successful generation, simulated time and its wall-time offset,
due-work backlog, rejected work, committed cursor, data horizon and storage
growth. Existing `/health/ready` checks process/database readiness and known
scheduler failures. Add environment health so a paused or empty LTM feed is
visible. Use the existing online backup command and prove restore behavior in
an isolated instance.
[Readiness](../../apps/service/src/service.ts#L1438),
[backup command](../../scripts/backup.ts),
[SQLite online backup](https://www.sqlite.org/backup.html).

## Proposed generation contract

Use realistic-shaped synthetic PNRs with invented customers. Retain separate
reservation, traveller, segment, ticket/coupon entitlement, passenger-leg,
acceptance, seat, boarding, document/output and bag/load facts. Preserve current
receipts when later facts change. Build explicit LTM carrier identity and a
versioned tenant generation profile. Record seed, reference time, profile,
policy, generator version and generation identity. A name or locator never
grants authority.
[Existing domain model](../specifications/airline-boarding-domain-model.md).

First vary adult party size, domestic itineraries, load, cabin, bags and
arrival/check-in waves within declared policy. Generate valid operational
histories, not independently randomized statuses. Add multi-leg journeys and
SSR/hold cases with explicit causal rules. Treat passenger distributions as
designed assumptions until measured evidence supports calibration. Infants,
standby, unboarding, offload, exchanges and interline transactions need new
contracts before generation.
[Earlier frontier research](synthetic-data-generator-frontiers-2026-10-05.md).

An initial LTM reservation might have locator `K7M4Q2`, two invented adult
travellers and one JFK–BOS operating leg on `LTM102`. Give each traveller an
itinerary segment, usable coupon and passenger-leg record. Assign seats and check them in through
commands. One passenger can carry an accepted bag while the other carries none.
Boarding remains a later fact after flight readiness. This example fits the
existing entity separation once LTM identity is supported.

Generate party size and arrival waves together. Select cabin and usable seats
together. Keep bags within the selected policy. Produce missed windows and
blocking holds as explicit scenarios. Record profile parameters and label their
frequencies as designed assumptions. Use fictional contact values only where a
feature requires them, with domains such as `example.invalid`. Add structured
SSR, child/infant, booking-change, cancellation and ticket-exchange contracts
before generating those records or effects. The current passenger model has one
reservation reference; richer customer history needs a separate identity model.

Keep these invariants explicit: every relationship resolves; a seat has one
occupant; accepted/boarded passengers meet the declared entitlement and hold
policy; bag acceptance, physical loading and output acknowledgement stay
separate; actual times follow supported chronology; retries have one effect;
events and snapshots describe the same committed state. Multi-leg source views
must evaluate each authorized relationship. The current projection uses the
first passenger leg for passenger/reservation visibility, so broader journeys
need a scoped projection redesign.
[Current projection](../../apps/service/src/synthetic-source.ts#L45).

IATA AIDX can later shape flight-operation adapter fixtures. Its documented
scope covers flight identity, times, disruptions, aircraft/resources and
passenger/bag statistics. It does not supply this tenant's individual PNR
transaction rules. Worldstream remains a separate undecided integration;
this proposal adds no kernel dependency.
[IATA AIDX](https://www.iata.org/en/publications/info-data-exchange/),
[existing generator research](flight-operations-data-generators.md).

## Implementation sequence

| Stage | Concrete result | Main changes |
| --- | --- | --- |
| 1. LTM foundation | Durable named tenant and shared domestic LTM dataset | Provisioning contract, named roles/access, LTM carrier/profile, valid locators and reader passes |
| 2. Continuing operation | Feed advances unattended and survives restart/restore | Persistent environment lifecycle, autonomous scheduler, clock policy, stable employee participation, horizon replenishment and archival |
| 3. Data variety | Reproducible PNR and event profiles with coherent outcomes | Independent seeded streams, adult party/load/cabin/bag/arrival profiles, governed holds/SSR and multi-leg projection |
| 4. Adapter and scale proof | Measured limits and optional replaceable external source | Controlled HTTP feed contract, source cutover/recovery tests and workload-driven storage decisions |

Core implementation belongs in `packages/contracts` for explicit identity and
policy contracts, `packages/domain` for generation and transition rules, and
`apps/service` for provisioning, environment lifecycle, durable scheduling and
source projection. Update affected application views only after those backend
contracts are explicit. Follow the catalog workflow for any UI changes.

## Evidence to earn before stable operation

1. Recreate equivalent semantic state from one immutable seed/profile manifest.
   Different seeds must vary operational profiles while preserving invariants.
2. Prove every generated leg, PNR, traveller and event belongs to LTM and the
   selected environment. Reject cross-tenant reads and writes through public APIs.
3. Exercise valid departure histories plus hold, concurrent seat choice,
   duplicate retry, lost reply and stale revisions. Observe independent counts.
4. Kill and restart during generation and pending effects. Retain exact
   identities and receipts; execute each effect once under the declared clock
   policy. Recover a subscriber beyond the retained cursor through a snapshot.
5. Cross station midnight and DST. Replenish the timetable without duplicate
   dated legs or silently changing existing PNR identity. Restore a backup into
   an isolated instance and verify state, work and original outcomes.
6. Run a declared multi-day soak. Measure backlog, event latency, storage growth,
   generation failures and recovery, including a slow/disconnected consumer.

Existing domain, generation, Station and restart tests cover parts of this
foundation. They do not establish a continuing tenant or calibrated realism.
[Domain tests](../../packages/domain/test/domain.test.ts),
[HTTP previews](../../tests/api/revalidation-generation.test.ts),
[Station tests](../../tests/api/station-emulator.test.ts),
[restart tests](../../tests/system/restart.test.ts).

## Verification for this analysis

The pinned runtime doctor passed with Node 24.18.1 and pnpm 11.19.0. A focused
working-tree check passed all 28 tests across lifecycle, named workspace setup,
HTTP flight previews and Station behavior:

```sh
scripts/agent-env.sh node --import tsx --test \
  tests/api/lifecycle.test.ts \
  tests/api/revalidation-generation.test.ts \
  tests/api/station-emulator.test.ts \
  tests/api/product-workspaces.test.ts
```

Local evidence: `.scratch/ltm-airlines-analysis/focused-tests.log`. A separate
reproducible generator/encoder probe produced locator `L57I3001`, six generated
boarding documents and `BCBP_FIELD_INVALID` for the locator's length. It used
no database. Code and output are retained in
`.scratch/ltm-airlines-analysis/pnr-encoding-probe.ts` and
`pnr-encoding-probe.json`. That probe demonstrates the encoder mismatch; a
public API/reader regression should establish the repaired complete flow.

The [October 5 audit](synthetic-data-generator-audit-2026-10-05.md) is historical
evidence. Revalidate each defect before carrying it forward; several boundaries
have since changed. The focused checks establish current bounded behavior.
They do not accept continuing LTM operation. Full acceptance and backend
provisioning remain part of the implementation stages above.
