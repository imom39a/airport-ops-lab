# LTM Airlines persistent synthetic operations

Status: ready-for-agent. Date: 2026-10-10.

This specification synthesizes the LTM Airlines discussion and current backend
analysis. It defines implementation scope. Publication does not provision LTM
or establish operational acceptance.

## Problem Statement

We need a stable backend that feeds our airline operations application with
fictional customers, realistic PNRs and events that behave like airline work.
The captured Passenger Desk, Gate and Station workflows need shared, coherent
data that responds correctly when employees act.

The current application already has durable tenants, linked operational records
and one authority for employee and generated activity. Its synthetic executions
remain bounded lab runs. They pause after inactivity, expire after a fixed
period and recover paused after restart. Their generator uses LAB carrier
identity, fixed adult populations and a curated timetable. Added-flight PNR
locators can also exceed the paired reader's encoding limit.

Creating a tenant called LTM Airlines therefore does not give employees a
continuing LTM operation. Independent random records would also leave screens
disagreeing about seats, acceptance, boarding and bags. We need durable customer
scope, reliable generation and operational histories that stay consistent across
desks, refreshes, retries and service restarts.

## Solution

Create LTM Airlines as a durable named tenant in the current shared backend.
Give it explicit synthetic operating-carrier identity LTM, a shared LTM
Operations workspace and an isolated LTM Scenarios workspace. Named employees
receive deliberate, bounded participation. Generated and employee activity use
the same validating command authority and committed operational graph.

Introduce a persistent synthetic environment policy for Operations. Its
scheduler continues without an open browser. It maintains a bounded timetable,
retains generation progress and original outcomes, and exposes its clock,
available horizon and health. Scenarios retain isolated execution identities,
facilitator clock controls and deliberate reset/rejoin behavior.

Deliver one complete domestic LTM departure first. Employees find a PNR, assign
seats, resolve a synthetic hold, check passengers in, accept bags, issue virtual
output, establish Gate readiness, board through the paired reader and reconcile
closeout. Two desks see the same committed facts. Extend that foundation with
continuous schedules and reproducible adult party, load, cabin, bag and arrival
profiles.

The generator proposes valid operations and observations. Current rules decide
whether they can commit. Staff continue to own readiness, boarding start,
review decisions and passenger closeout. Aircraft movement, bag loading and
document output remain separate attributed facts. All customers and reservations
are invented, and the application identifies their synthetic context.

## User Stories

1. As a platform operator, I want a durable tenant named LTM Airlines, so that the application has a stable customer scope for its synthetic operation.
2. As a platform operator, I want tenant identity separate from operating-carrier identity, so that customer naming cannot silently change airline scope.
3. As a platform operator, I want an exact provisioning manifest, so that I can review the tenant, environments, profile and intended access before applying them.
4. As a platform operator, I want matching provisioning reruns to retain the same resource identities, so that deployment recovery does not create duplicate tenants or flights.
5. As a platform operator, I want conflicting provisioning inputs rejected before effects, so that setup cannot silently replace an established operation.
6. As a platform operator, I want interrupted provisioning to recover its recorded steps, so that restarting setup does not repeat completed effects.
7. As a tenant administrator, I want reprovisioning to preserve later revocations and access changes, so that bootstrap does not restore withdrawn authority.
8. As a tenant administrator, I want named employees assigned explicit tenant and workspace access, so that operational authority reflects their responsibilities.
9. As a tenant administrator, I want persistent environment participation assigned separately, so that ordinary tenant membership cannot enroll every employee in passenger work.
10. As an observer, I want read-only participation in LTM Operations, so that I can follow activity without changing operational records.
11. As an airport agent, I want my tenant, workspace, airline, station and synthetic environment visible, so that I know which operation I am servicing.
12. As an airport agent, I want to select the shared LTM environment, so that another authorized desk and I operate on the same records.
13. As an airport agent, I want environment selection to resolve an exact execution, so that every command has an unambiguous operational destination.
14. As an airport agent, I want my participation to survive a device-session renewal, so that signing in again does not require recreating the shared operation.
15. As a tenant administrator, I want cross-tenant reads, writes, streams, passes, history and exports denied, so that knowing an identifier cannot reveal LTM data.
16. As a tenant administrator, I want revocation to take effect before pending effects and disclosure, so that an earlier session cannot retain withdrawn authority.
17. As a facilitator, I want isolated LTM Scenarios executions, so that experiments cannot interfere with the shared Operations environment.
18. As a facilitator, I want scenario reset to create a distinct execution, so that earlier commands and readers cannot operate on its replacement accidentally.
19. As a facilitator, I want explicit pause, step and speed controls for Scenarios, so that demonstrations remain repeatable.
20. As an airport agent, I want native records, typed views and reader passes to agree on LTM carrier identity, so that every workflow services the same airline.
21. As an airport agent, I want dated flight identities that include carrier and departure station, so that repeated flight numbers cannot target another departure.
22. As a Passenger Desk airport agent, I want to search a generated PNR by its locator, so that I can retrieve the correct authorized reservation.
23. As a Passenger Desk airport agent, I want passenger and flight searches to resolve the same linked records, so that changing the search method does not change the operation.
24. As a Passenger Desk airport agent, I want invented passenger names and realistic reservation parties, so that demonstrations resemble actual employee work.
25. As a Passenger Desk airport agent, I want each party member to have separate entitlement and passenger-leg facts, so that one traveller's outcome does not imply the whole party's outcome.
26. As a Passenger Desk airport agent, I want usable and unusable coupon scenarios, so that check-in eligibility can be demonstrated accurately.
27. As a Passenger Desk airport agent, I want cabin-compatible seat inventory, so that a generated entitlement and seat assignment agree.
28. As a Passenger Desk airport agent, I want one passenger to occupy a seat at a time, so that concurrent desks cannot overbook a seat.
29. As a Passenger Desk airport agent, I want a losing seat request to explain the current conflict, so that I can choose a valid alternative.
30. As a Passenger Desk airport agent, I want generated activity to respect my accepted seat change, so that background work cannot overwrite my decision.
31. As a Passenger Desk airport agent, I want check-in to enforce current seat, coupon, hold and time-window facts, so that stale screen data cannot authorize acceptance.
32. As a Passenger Desk airport agent, I want per-person party check-in outcomes, so that mixed results remain understandable and recoverable.
33. As a Passenger Desk airport agent, I want a synthetic hold to block the affected traveller, so that the demo has a meaningful review exception.
34. As an authorized reviewer, I want hold resolution attributed to my reasoned action, so that later acceptance has an explainable history.
35. As a Passenger Desk airport agent, I want acceptance to issue a valid LTM boarding document, so that Gate can service the same passenger leg.
36. As a Passenger Desk airport agent, I want a seat change to supersede the earlier document, so that an old credential cannot establish current boarding eligibility.
37. As a Passenger Desk airport agent, I want virtual output failure to retain acceptance and issuance, so that recovery does not repeat check-in.
38. As a Passenger Desk airport agent, I want reprint evidence separate from document issuance, so that another output job does not create another travel credential.
39. As a facilitator, I want virtual output to complete while scenario time is paused, so that presentation controls do not stop wall-time device work.
40. As a Passenger Desk airport agent, I want bag acceptance to enforce the selected quantity, weight and cutoff policy, so that generated baggage remains operationally valid.
41. As a Passenger Desk airport agent, I want bag tags, output and physical loading recorded separately, so that printing a tag does not imply a loaded bag.
42. As a Gate airport agent, I want explicit dated-flight and gate selection, so that my reader serves the intended departure.
43. As a Gate airport agent, I want reader pairing and readiness bound to my workstation, so that another desk's acknowledgement cannot silently substitute for mine.
44. As a Gate airport agent, I want a gate change to invalidate relevant readiness, so that boarding waits for the current gate and reader context.
45. As a Gate airport agent, I want to start boarding deliberately, so that an advancing timetable does not grant boarding authority.
46. As a Gate airport agent, I want a generated LTM pass to encode, decode and board through the paired reader, so that the complete device workflow uses the tenant's actual records.
47. As a Gate airport agent, I want wrong-flight, superseded, malformed and unsupported-profile presentations rejected, so that the reader cannot board the wrong traveller.
48. As a Gate airport agent, I want duplicate presentations and retries to retain one effect, so that boarding counts remain correct.
49. As a Gate airport agent, I want frozen issuance bytes and original scan outcomes retained, so that I can explain what was presented after current passenger facts change.
50. As a Gate airport agent, I want booked, accepted and boarded counts kept distinct, so that reconciliation reflects each operational fact.
51. As a Gate airport agent, I want closeout blockers to identify outstanding passengers and unloaded accepted bags, so that I can resolve them deliberately.
52. As a Gate airport agent, I want explicit passenger closeout after reconciliation, so that passing departure time cannot invent a completed passenger operation.
53. As a Station airport agent, I want inbound and outbound movement facts for my authorized station, so that I can follow the same dated flights seen by other modules.
54. As a Station airport agent, I want inbound visibility separate from origin passenger authority, so that arrival information cannot grant departure servicing access.
55. As a Station airport agent, I want gate movement, takeoff, landing and passenger closeout distinguished, so that one observation cannot imply another.
56. As a Station airport agent, I want scheduled local dates preserved across midnight, delays and DST, so that the board groups each movement correctly.
57. As an airport agent, I want committed updates delivered to both desks without reload, so that Passenger Desk, Gate and Station stay consistent.
58. As an airport agent, I want live updates to preserve my selection, focus, scroll and newer drafts, so that another desk's work does not disrupt my task.
59. As an airport agent, I want native snapshots and typed source records to agree, so that different application modules do not show contradictory passenger states.
60. As an airport agent, I want stream gaps and expired cursors repaired through an authorized snapshot, so that reconnecting restores an authoritative view.
61. As an airport agent, I want delayed old-context replies ignored for the current view, so that changing environment cannot show another execution's records.
62. As an airport agent, I want a lost reply recovered through its original operation, so that recovery cannot create a second seat, bag, acceptance or boarding effect.
63. As an airport agent, I want altered reuse of an original operation identity rejected, so that retry cannot become a different request.
64. As an airport agent, I want original outcomes recoverable after refresh and restart, so that I can distinguish committed, rejected and unresolved work.
65. As a tenant administrator, I want an environment replacement to fence old requests and readers, so that stable environment naming cannot retarget admitted work.
66. As a platform operator, I want Operations scheduling to continue with every browser disconnected, so that data generation is independent of employee activity.
67. As a platform operator, I want Operations to remain available beyond ordinary demo expiry, so that the shared customer environment persists over time.
68. As a platform operator, I want the generator to recheck mandatory facts before each effect, so that scheduled work remains valid after employee intervention.
69. As a platform operator, I want blocked generated work to expose its reason and recover under current policy, so that a held passenger or unavailable reader cannot poison later valid work.
70. As a platform operator, I want schedule replenishment to create each future dated leg and PNR once, so that continuous operation does not duplicate records.
71. As a platform operator, I want generator progress, work identities and random-stream state persisted, so that interruption cannot change already admitted data.
72. As a platform operator, I want invalid generated graphs rejected atomically, so that overcapacity or broken relationships cannot make the existing environment unreadable.
73. As a platform operator, I want controlled pilot bounds on active data and work, so that a continuing generator cannot grow the application without limit.
74. As a platform operator, I want historical operations archived truthfully, so that unfinished passenger work is retained without invented boarding or closeout.
75. As an authorized employee, I want archived history and original outcomes discoverable, so that retiring active data does not erase what happened.
76. As a platform operator, I want safe archival failures to degrade replenishment visibly, so that capacity pressure cannot silently delete active work or evidence.
77. As a facilitator, I want the same seed and versioned profile to reproduce equivalent semantic data, so that demonstrations and failures can be recreated.
78. As a facilitator, I want distinct seeds to vary adult parties, load, cabins, bags and arrival waves, so that variation extends beyond passenger names.
79. As a facilitator, I want party arrivals and cabin/seat choices correlated, so that varied data remains causally coherent.
80. As a facilitator, I want profile frequencies identified as designed assumptions, so that believable demonstrations are not presented as calibrated passenger behavior.
81. As a platform operator, I want restart to complete accepted work once and restore the desired Operations clock state from committed simulation time, so that recovery preserves the established timeline and deliberate pauses.
82. As an airport agent, I want the simulated clock's wall-time offset visible, so that a recovered timetable is not mistaken for current real-world time.
83. As a platform operator, I want backup restore to enter maintenance until verified, so that restored records do not resume effects before inspection.
84. As a platform operator, I want a second authority writer rejected, so that two processes cannot independently own the same operation.
85. As a platform operator, I want environment health separate from process readiness, so that a running service cannot hide a paused, empty or failing feed.
86. As a platform operator, I want backlog, data horizon, generation errors and storage growth observable, so that I can diagnose deterioration before a demonstration fails.
87. As a platform operator, I want a measured eight-hour soak with disconnect and recovery cases, so that stable real-time operation has evidence beyond a short smoke test. Multi-day behaviour relies on controlled-clock tests ([re-scope decision](../adr/0017-rescope-ltm-pilot-soak.md)).
88. As a presenter, I want public Demo and existing staff exercises to retain their current isolation and clock behavior, so that the LTM environment does not change established demonstrations.

## Implementation Decisions

- Reuse the shared portable Node application, persistent local SQLite store and
  one authority writer. Additional writers, a storage migration and hosting
  selection are separate work.
- Keep the existing tenant, workspace, credential-realm, capability and exact
  execution boundaries. Add a persistent synthetic environment concept owned
  by a tenant and workspace. Record an additive lifecycle/access decision before
  implementation; existing visitor and ordinary staff policies remain valid.
- Provision LTM Airlines, LTM Operations and LTM Scenarios. Both workspaces use
  the existing `demo` workspace mode. Persistence is an explicit environment
  lifecycle policy, not a new connected-source claim or an invented workspace
  mode. Training import remains an existing separate workflow.
- Represent operating carrier explicitly in native flight identity, generation
  inputs, scope checks and projections. Use the synthetic code LTM consistently.
  Retain display labels as presentation. Migrate retained LAB records without
  changing their original carrier or receipt interpretation.
- Add protected offline provisioning with a reviewable plan and explicit apply.
  Acquire the current writer lease, validate native authority and manifest
  revisions, apply audited services and retain step receipts. Account secrets
  enter through protected input and never appear in arguments or output.
- Bind an immutable provisioning key to resulting UUIDs and the manifest digest.
  Matching reruns return the original result without changing existing data or
  reinstating revoked grants. Conflicts reject before effects. Interrupted
  application resumes only unfinished original steps. A distinct reviewed plan
  governs later configuration changes.
- Preserve production named Administration's plan, approval and explicit
  execution contract. The offline bootstrap is bounded initial provisioning;
  it does not expose an unrestricted configuration-write API or make recurring
  synthetic generation depend on model availability.
- Introduce explicit environment participation with observer, airport-agent
  and facilitator meanings. Admission requires current named identity,
  tenant/workspace scope, capabilities and participation. Tenant administrators
  retain existing administration/read rights. Passenger-operation authority
  remains separate. No default enrollment follows from tenant membership.
- Environment selection resolves an exact execution and generation. Freeze
  that destination in commands, work, original receipts, subscriptions and
  reader context. Later replacement cannot move admitted work. Recheck current
  authority before effects and disclosure.
- Use one validating operational authority for employee, delegated agent,
  simulator, device and ramp activity. Atomically retain accepted state,
  receipts, ordered journal changes, pending work and generator progress. The
  planner never writes an independent screen dataset.
- Keep snapshots and typed records derived from the same committed graph.
  Retain synthetic provenance and exact record relationships. Preserve current
  public snapshot/SSE/reader protocols for this slice and the selected future
  Centrifugo adoption contract. Broker history remains separate from operational
  history and original receipts.
- The Operations scheduler owns its work independently of employee cookies,
  login sessions and open subscribers. It continues past ordinary inactivity
  and staff-run expiry. Pausing the persistent environment requires explicit
  facilitator authority and remains visible in environment health.
- Operations advances at 1× from its declared reference time. Persist its
  desired clock state separately from a shutdown/recovery pause. Ordinary
  restart recovers accepted work first and resumes from committed simulation
  time only if autonomous Operations was previously running. Explicit pauses
  and restore-maintenance state survive restart until authorized resume.
  Elapsed downtime does not advance simulation. Display the simulation basis
  and wall-time offset. Scenarios retain pause/step/speed and paused restart.
- A supported backup restore enters maintenance. An authorized operator verifies
  retained identities, work, receipts, clock and horizon before explicitly
  resuming the restored environment. The restore marker has a recoverable
  workflow; a normal process restart does not require this maintenance step.
- Deliver a canonical three-flight LTM fixture first. Preserve the established
  main departure's deterministic expectations: 96 accepted/boarded travellers
  and 50 accepted/loaded bags after the declared complete workflow. The fixture
  includes synthetic hold and output-recovery cases. Those counts apply to the
  canonical pack, not every generated profile.
- Introduce a versioned bounded timetable after the complete departure passes.
  The initial sizing target is twelve dated legs per simulated day and a
  48-hour future horizon across JFK, BOS, ORD and ATL, using the existing
  120-seat layout. These are pilot design defaults, not measured airline rates.
  Persist the exact timetable and IANA time-zone interpretation in its manifest.
- Bound the resident graph to at most 48 flight legs in the pilot: scheduled
  future legs plus active or awaiting-archive historical legs. Bound population
  by layout capacity and generated manifests. Validate the complete candidate
  graph and encoded output before admission. Oversized pending-work or snapshot
  budgets must produce explicit backpressure rather than a partial commit.
- Derive dated schedule identity from explicit carrier, operating flight number,
  origin date and departure station. Replenishment retains existing identities,
  employee changes and source interpretation. Validate supported dates,
  simulation/reference times, station scope, collisions and capacity before
  effects. Never derive carrier identity from display text.
- Retire a historical leg only through an explicit authority-owned archival
  transition. Origin servicing can end at observed gate departure while the
  flight remains active for takeoff, landing and arrival observations. Normal
  completed-leg retirement occurs after observed gate arrival and settlement
  or explicit durable cancellation of all declared movement, device and ramp
  work. Passing scheduled time alone cannot establish any movement.
- At confirmed end of servicing, mark never-dispatched or blocked simulator
  servicing intents terminal with a durable reason and retained attempts.
  Preserve unfinished passenger facts and the exact closeout state. This is
  scheduling cancellation, not invented boarding, acceptance or closeout.
  Accepted unresolved employee/device originals must settle or retain their
  recovery fence; archival cannot cancel them as unused simulator intent.
- Archival makes the retired graph read-only and retains its exact identities,
  documents, outcomes and unfinished-work facts. Preserve active references
  and accepted originals. If safe retirement is blocked or the resident cap is
  reached, stop replenishment and report degraded horizon/backlog. Authorized
  resolution must be available; deletion cannot substitute for it.
- Use a pilot minimum of 30 wall-clock days for read-only operational history
  after retirement. Retain original outcomes and altered-ID-reuse protection
  throughout any writable execution. At final execution retirement, retain
  immutable originals for at least its declared history interval. Keep live
  replay bounded independently; older subscribers recover through a snapshot.
  Publication of this spec does not claim archival is already implemented.
- Generate only adult domestic single-leg journeys in the first variable
  profile. Support parties of one to four, 18–96 booked travellers per leg,
  cabin-compatible seat choices, zero or one compliant bag, correlated party
  arrivals, valid/unusable entitlements and existing synthetic hold scenarios.
  Preserve the selected operational policy, including the 23 kg bag limit.
- Use independent deterministic seeded streams for population, arrival timing,
  baggage and disruptions. Record profile, generator, fixture and policy
  versions, seed, reference time and dataset identity. Same-manifest replay
  reproduces equivalent semantic state; distinct scenario namespaces stay
  isolated. Passenger names and locators are display data, not identity joins.
- Generate six-character unique locators within the declared reservation
  namespace. Declare and independently verify a compatible synthetic LTM BCBP
  profile. Frozen issuance bytes, pass revision and scan identity remain
  recoverable. Old LAB issuances retain their original profile interpretation.
- Add fictional contact fields only through governed existing extension
  contracts when a workflow needs them. Optional customer capture cannot become
  a new boarding/check-in prerequisite. Existing informational SSR examples
  remain supported; new SSR operational behavior needs a separate contract.
- Schedule check-in, output, bag loading and supported aircraft observations
  through existing actor/policy meanings. Recheck current facts before effects.
  Employee readiness/start unblocks generated boarding only within its current
  window. The generator never invents review approval, boarding readiness,
  passenger closeout or physical effects inferred from output acknowledgement.
- Expose environment health through the authenticated application interface.
  Include clock state/basis/offset, last successful generation, horizon,
  committed cursor, due-work backlog, blocked/rejected work and generation
  failures. Process readiness remains separate. Expected blocked boarding does
  not become a scheduler failure; a failed replenishment horizon is degraded.
- Reuse the existing Home, Passenger Desk, Gate, Station, Lab, Administration
  and reader modules. Add only the environment selection, status and authorized
  controls needed for this behavior. Reuse owned UI controls, inspect the
  catalog and update affected stories in the same change.

## Testing Decisions

- Use the built named application and its same-origin public operating boundary
  as the acceptance seam. Browser journeys cover two desks and the paired
  reader. Real authenticated HTTP, snapshots/live delivery, command receipts
  and typed records provide observable evidence underneath those journeys.
- Verify behavior and effects rather than implementation structure. Use actual
  temporary durable storage and real service processes. Provisioning CLI,
  clock fixtures, process interruption and restore are controlled setup/actions;
  inspect their consequences through the application boundary.
- Cover the service's tenant/credential/participation authority, domain
  transitions and generator admission, native source projection, operational
  client recovery and application modules through their public behavior.
  Pure domain checks can supplement acceptance; they do not replace it.
- Reuse prior art for named workspace admission, Passenger Desk seat races and
  party outcomes, Lab exact previews, Gate reconciliation, paired-reader frozen
  issuance, Station chronology, original-request recovery, actual restart and
  writer exclusion. Extend existing fixtures and request barriers.
- The canonical browser journey must start with three linked LTM flights and
  complete the main departure through search, seat conflict, hold review,
  check-in, output failure/reprint, bags, readiness, paired scan, generated
  activity and closeout. Assert exact passenger/document/seat identities,
  96 accepted and boarded travellers, 50 accepted and loaded bags, and no
  duplicate effects. Independently inspect final receipts and graph facts.
- Verify carrier agreement across native state, authorization, Home, Gate,
  Station, typed source records and independently decoded LTM passes. Cover
  retained LAB compatibility and an explicit carrier containing a digit to
  prevent reintroduction of display-label parsing.
- Test successful, repeated, conflicting and interrupted provisioning. Verify
  exact resource counts/identities, step receipts, current revisions and absence
  of secret output. Reprovision after revocation and prove access stays revoked.
- Use named employee and observer sessions, another tenant and anonymous Demo
  to probe queries, commands, streams, issued passes, archives and exports.
  Hold requests while narrowing/revoking access and replacing context. Check
  authority before deferred effects and delivery, and preserve exact originals.
- Race two desks against one seat. Change seat, hold, gate, readiness, time
  window and authority after generation scheduling. Assert one valid winner or
  current rejection and that later valid work remains possible.
- Drop replies after actual commit, reload and recover the original with a
  changed current selection. Exact reuse returns the original; altered reuse
  rejects. Duplicate scans, reconnect delivery and repeated background work
  cannot create a second effect.
- Exercise snapshot/stream handoff, duplicates, delayed old-context frames,
  gaps, a cursor beyond retained replay and slow/disconnected consumers.
  Recovered snapshots, typed records and both desks must agree on current
  identities and counts while newer drafts remain intact.
- Disconnect all browsers and advance controlled wall time beyond five-minute
  inactivity and seven-day demo boundaries. Operations must continue eligible
  activity and replenishment. Public Demo and Scenarios retain their declared
  pause/expiry behavior. Unattended scheduling cannot establish staff readiness
  or closeout.
- Interrupt the actual process during admitted generation, accepted commands
  and pending output. Restart must retain schedule/record/work identities and
  exact original outcomes, finish accepted effects once and apply the declared
  1× checkpoint clock policy. Explicit pauses and maintenance must survive
  ordinary restart. Restored backups must remain in maintenance until
  authorized verification/resume. A second writer must fail without effects.
- Cross midnight, delayed departures, overnight arrivals and both DST
  transitions. Replenish the 48-hour horizon without duplicate dated legs or
  changed station schedule dates. Test normal movement-based retirement,
  truthful incomplete closeout, blocked archival and resident-cap backpressure.
  Archived originals must resolve under current authorization.
- Test variable profiles against independent manifest-derived relationships
  and counts. Same-seed replay preserves semantic results; distinct seeds vary
  the declared operational choices. Invalid scope, identities, dates, locators,
  capacity and incompatible output must reject atomically and preserve the
  previously accessible environment and original receipts.
- Run a real 8-hour bounded pilot soak at the declared timetable and profile
  limits, including subscriber disconnects, slow delivery and one process
  interruption. Everything after setup is unattended: observe actual movements,
  terminate blocked simulator servicing intent, retain incomplete passenger
  closeout and retire completed movement graphs safely. Report backlog,
  horizon, effect counts, event/response latency and memory growth. Require
  zero duplicate effects, zero invariant violations, restored healthy horizon
  after recovery, cumulative clock drift within 1% and no sampler gap over two
  minutes. Controlled-clock tests own multi-day behaviour. The
  [re-scope decision](../adr/0017-rescope-ltm-pilot-soak.md) of 2026-11-23
  replaces the earlier 72-hour requirement.
- Use one prepared production browser build per acceptance invocation and
  fresh scenario databases. Bind story criteria to checked command logs and
  proof artifacts. Complete separate Standards and Spec reviews before any
  implementation ticket is marked done. Update and verify affected catalog
  stories when the UI changes.

## Out of Scope

- Actual customer PNRs, passenger personal data, real flight feeds and production
  airline/DCS transactions.
- Child/infant/UNMR operational policy, international document clearance,
  interline servicing, standby, unboard/reboard, offload and closeout reopening.
- Booking creation/change/cancel transactions, reservation splits, full ticket
  issuance, flown/exchanged/refunded coupon transitions and payment processing.
- Multi-leg passenger generation, cross-day journey partitioning and a general
  persistent customer identity/history model.
- Autonomous employee-like review approval, readiness acknowledgement,
  boarding start or passenger closeout.
- Physical readers/printers, physical ramp effects and airline load control.
- Calibrated passenger distributions, certified DCS emulation, standards-wide
  conformance or machine-learning training quality claims.
- An independent synthetic HTTP provider, connected-source cutover and broad
  provider conformance. Existing controlled-provider tests remain reusable.
- Wall-time downtime catch-up, indefinite event replay, airline-wide scale,
  multi-writer storage, high availability and public hosting/SLA selection.
- Centrifugo installation/migration, a new event broker, Worldstream integration
  or a kernel dependency.

## Further Notes

The user requested a stable LTM Airlines tenant fed by realistic synthetic PNRs
and events, asked whether that data would suffice for the captured application
workflows and invoked to-spec. Shared deployment, the workspace names, LTM lab
code, initial domestic/adult limits, sizing, clock and retention values are
synthesized implementation defaults. They are not claims about an actual
carrier's rules or measured behavior.

The test boundary follows the proposed complete application journey with
existing public API/stream/reader checks. Its optional seam check does not add
a domain interview or a new approval gate. Implementation begins only under a
separate implementation request. This publication creates the parent spec;
execution tickets and their checked acceptance plan follow during planning.

The additive persistent lifecycle decision must explain historical incomplete
operations and safe archival. Continuous scheduling must remain truthful when
employees never open boarding or close a flight. Public Demo isolation and
ordinary run recovery are existing contracts, not defaults to replace globally.

The current analysis passed 28 focused existing tests and reproduced the
generated-locator/reader incompatibility with an in-memory probe. These are
baseline findings, not acceptance of this specification. Historical synthetic
audits must be revalidated before their defects are treated as current.

Relevant context:

- [LTM backend and generator analysis](../research/ltm-airlines-synthetic-tenant-analysis-2026-10-10.md)
- [Domain glossary](../CONTEXT.md)
- [Approved departure baseline](airline-operations-baseline.md)
- [Boarding domain model and policy boundaries](airline-boarding-domain-model.md)
- [Tenant and source contract](airline-operations-saas.md)
- [Isolated execution decision](../adr/0001-isolated-demo-runs.md)
- [Portable service decision](../adr/0002-portable-persistent-service.md)
- [Single command authority decision](../adr/0003-single-command-authority.md)
- [Tenant-scoped providers decision](../adr/0004-tenant-scoped-operational-providers.md)
- [Customer field boundaries](../adr/0005-scope-customer-schema-extensions.md)
- [Reader authority and declared profile](boarding-pass-scanner-requirements.md)
- [Station visibility decision](../adr/0011-station-visibility-and-departure-authority.md)
- [Station movement meanings](../adr/0012-station-gate-movement-semantics.md)
- [Selected future delivery gateway](../adr/0015-centrifugo-workstation-delivery.md)
- [Captured PNR examples](../../context/source-captures/notebook-2026-10-04/domain-pnr-in-detail.txt)
- [Captured flight/passenger event flow](../../context/source-captures/knowledge-transfer-2026-10-04/pages/031.txt)
- [Execution and acceptance workflow](../agents/execution-workflow.md)

Original capture screenshots remain unchanged and local. Their workflow
examples informed the synthetic model; they do not establish carrier-specific
integration compatibility.
