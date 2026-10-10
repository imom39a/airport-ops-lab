# Full airline UI migration: fixed-baseline feature inventory

Exploration date: 2026-10-06. Baseline: `64035d950743749628b6c2a0212fac87f2d72e1e` in `/Users/vinothshanmugam/code/airline-ops-lab`. This document inventories delivered behavior. It does not report a fresh acceptance run. Exploration used read-only file commands through `scripts/agent-env.sh`. No builds, tests, services, real `.env` files, operational stores or user priority draft were opened. Nothing in the repository was changed.

The migration should retain one-to-one operational behavior, authorization and recovery. It should give those behaviors the owned platform shell, Radix controls, semantic tokens and module boundaries. Copying the legacy global stylesheet or depending on the legacy React application would defeat the architecture. Existing domain rules, service authorities and versioned contracts should remain the operational source of truth.

The parent settled migration policy is `docs/adr/0014-complete-ui-migration-and-credential-realms.md`. Named employees use `/app/*` and explicit canonical grants. Private Visitor demos, configured shared-password Staff lab access and invitation redemption remain developed compatibility features in explicit `/app/demo/*` entry and modules. The demo realm uses a deliberately selected demo transport. Presentation and controllers are shared; protected projections, drafts, subscriptions and pending references are realm scoped. Neither transport falls back to the other. At this historical baseline the legacy root was a comparison and retained-data entry. The later [primary app cutover](../specifications/ui-platform-primary-app.md) archives its source and makes the platform the default. Legacy regression alone still supplies no migrated parity credit.

## Evidence and scope

README, AGENTS, execution workflow and issue tracker were read. Completed boards were read for baseline operations, customer schemas, naming, Station and UI foundation. The baseline has 14 completed implementation tickets; customer schemas have seven completed original tickets and four completed audit tickets; naming and Station each have four completed tickets; UI foundation has five completed tickets. Those historical ticket counts are not a current parity verdict.

The approved baseline/delivery, SaaS, customer schema, paired scanner, naming, Station and first-platform specifications govern scope. The later customer-schema delivery already implements controlled multi-passenger check-in and boarding; older source-lab copy saying connected passenger actions are unavailable describes the earlier gate-only surface. It must not cause those later actions to be omitted.

The source captures were consulted before interpreting workflows. The notebook overview and sessions 5–7 contain source claims, including tentative statements. Knowledge-transfer pages 7–8 distinguish Lobby's reservation scope from Gate's flight scope. Pages 43–44 describe global search. Screenshot `context/source-captures/knowledge-transfer-2026-10-04/screenshots/079.jpg` was inspected because the page's search UI occurs in an image. It includes tabs for baggage, tickets, loyalty, crew and partner handling. Those are source context, not evidence that this lab has implemented those tabs. Original screenshots were left unchanged and local. The user requested a modern look, so migration need not reproduce their old styling.

Every matrix row below describes an implemented feature or an existing technical contract that must survive the migration. The final checklist is finite. Rows group coherent controls or related outcomes; they are not a count of user stories, test cases or every DOM button. A feature marked API-only need not acquire a new UI merely to preserve it.

### Proposed bounded module destinations

| Destination | Ownership |
| --- | --- |
| Platform foundation | Named identity, server module decisions, tenant/workspace selection, shell, logout, theme, error boundary, lazy registry and shared controls; explicit demo entry/context selects its separate credential realm. |
| Operations desk | Home search, dated flight/PNR context, Lobby, Gate, progress, seats, bags, virtual output, reservation history and separate desk selections. |
| Lab management | Authorized run creation/join/reset, simulator controls, invitations, Add Flight, faults, experiment export and training import comparison/apply. A drawer may be shared inside Operations; it remains one authority contract. |
| Workspace administration | Tenant provisioning, memberships, workspace setup, grants and invitations. It does not confer operation permissions. |
| Sources | Source Overview, approved profile administration, comparison/cutover/rollback, Requests, recovery, audit and retention. |
| Customer fields | Field discovery and views, typed local capture, assignments, publication, grants, installation selection and controlled party actions. |
| Client names | Fixed positions, profile setup, NOMAD mobility, browser association, retirement and immutable naming recovery/attribution. A shared context strip can appear in other modules. |
| Reader | Standalone `/app/scanner` selects the exact named or explicit demo realm of its Gate, with Gate's management panel in Operations. Same source/reader authority, separate tab and deliberate lifecycle. |
| Station | Existing read-only platform Station module, expanded exact Gate/Lobby/Home handoffs after those workflows are migrated. |

These are compiled modules inside the existing build and deployment. The inventory provides no reason to introduce remote component servers or microfrontends.

### Proof shorthand

All paths are relative to the baseline repository. These are actual public test/probe sources, inspected for behavior; they have not been rerun during this exploration. `B` means built-browser journey; `A` public HTTP/API; `S` process/system; `C` supported CLI/container. A passing legacy journey is a regression requirement, not proof that the new `/app` entry has parity.

| Key | Public proof and what it checks |
| --- | --- |
| B01 | `tests/browser/workstation.spec.ts:4,38`: actual private search/reload/isolation and two independent desks complete 96 accepted/boarded travellers, 50 accepted/loaded bags, unique seats and unchanged coupon entitlement. |
| B02 | `tests/browser/recovery.spec.ts:19,51,84,140`: concurrent seat loss/retry; failed output and gate delay; unknown reply/reload/rejoin; Empty lab's new ORD departure, operations and export. |
| B03 | `tests/browser/fidelity-revalidation.spec.ts:54,149,206`: retained per-person and scan outcomes, observer readiness/history; replay cannot enable stale Gate; exact preview collections/schedule and original lost commit envelope. |
| B04 | `tests/browser/ux-updates.spec.ts:14,52,150,247,282,388`: responsive critical controls; separate Lobby/Gate targets and retained navigation; independent access/source drafts and adjacent errors; hold/output recovery; keyboard tasks/search scope; drawer rejection/recovery. |
| B05 | `tests/browser/usability.spec.ts:4` and `transport-recovery.spec.ts:6`: keyboard servicing, modal focus, responsive layout; duplicate/missing transactions recover fresh state without losing seat draft. |
| B06 | `tests/browser/saas-workspaces.spec.ts:4,68,295,426,539,839`: authorized workspace setup; independently recorded gate effect/unknown recovery and fenced cutover; pinned training; keyboard/narrow source panels; changed grants replace live views; administrator recovers another departed desk's original request. |
| B07 | `tests/browser/saas-story-audit.spec.ts:38,65,105`: imported/current/synthetic comparisons without provider effects; customer switch hides old forms while retaining original; coexisting capability owners, reviewed mapping change, rollback generation, attributable audit/retention. |
| B08 | `tests/browser/customer-schema.spec.ts:4`: browser publication/preview/mapping, explicit field rights, hidden required field explanation, original lost local save/reload, separate controlled action approval, per-passenger check-in/boarding; independent provider inspection proves three check-ins and three boardings. |
| B09 | `tests/browser/customer-schema-audit.spec.ts:43,113,151,192`: original local save survives revocation/restoration; blank/invalid integer versus explicit zero; field 200 discoverable inside a 20-field mask; latest record kind wins over an older in-flight query. |
| B10 | `tests/browser/workstation-naming.spec.ts`: public mobile and desktop portable/fixed setup; stable names across desks/reload/reset; profile save/recovery and newer draft races; current authority replacement; shared-tab browser reference; original attribution/history/export. Distinct story registrations at lines 4–920. |
| B11 | `tests/browser/boarding-pass-scanner.spec.ts`: actual paired tabs/issuance/scan, returned-load fencing, frozen bytes/live status, lost committed reply/Previous pairing, navigation lifecycle, samples and unresolved SIM gate, acknowledged pause fence. Registrations at lines 6–362. |
| B12 | `tests/browser/boarding-pass-scanner-acceptance.spec.ts`: held reset/flight/authority/roster/history/arm races; exact same-seat and A→B→A issuance rejection; failed print/reprint; external unknown pass; independent desks, signout, responsive keyboard and real service restart. Registrations at lines 50–835. |
| B13 | `tests/browser/station-board.spec.ts`: exact movement details/actions, draft/query/returned-page/context fences, destination-only reads, historical physical-action limits, reset/rejoin, offset/date presentation and keyboard/320px. |
| B14 | `tests/browser/station-connected.spec.ts:92,173,240`: same retained UI with unlike provider replacement, later independent observations, partial current review, stale activation/comparison withdrawal. |
| B15 | `tests/browser/platform-ui.spec.ts`, `ui-controls.spec.ts`, `platform-station.spec.ts`: existing product shell/auth/decision/library and read-only Station behavior. Station stories include explicit run, weaker source, held revocation/logout/rollout, draft restoration, resolved calendar intent and wire-query paging. |
| A01 | `tests/api/departure.test.ts`, `recovery.test.ts`, `revalidation-authority.test.ts`, `revalidation-generation.test.ts`: exact durable records, current revisions, complete two-desk state, receipt identity, output and historical context. |
| A02 | `tests/api/lifecycle.test.ts`, `boundaries.test.ts`, `transport.test.ts`, `delayed-checkin.test.ts`: admission/lifetime/inactivity, Origin/staff throttles, retained receipts/journal, ordered SSE/lost reply, delayed generated work and old saved-work recovery. |
| A03 | `tests/api/saas-tenancy.test.ts`, `saas-tenant-revalidation.test.ts`, `saas-dedicated.test.ts`: explicit current tenant/workspace/role/carrier/station/capability scope, invitations, revoked streams, training, retained migration and dedicated deployment isolation. |
| A04 | `tests/api/saas-integrations.test.ts`, `saas-source-contracts.test.ts`, `saas-boundaries.test.ts`: approved profiles, preview without ingestion, one independent effect, source identities/schema/observation delivery, callbacks, quarantine, redaction, cross-scope denial. |
| A05 | `tests/api/saas-source-{lifecycle,readiness,ownership,retention,upgrade,recovery-evidence}.test.ts`, `saas-audit-boundaries.test.ts`, `saas-result-correlation.test.ts`, `saas-provider-restart.test.ts`: original route/evidence, quota/maintenance/restart/retry and cutover/rollback; scoped audit and pagination; current facts/authority before I/O. |
| A06 | `tests/api/customer-schema*.test.ts`, `customer-contract-generation.test.ts`: runtime/admin/read/query/event codecs; exact types/states/masks/grants/reference/form/recovery/publication contracts, installation separation, retained field interpretation and generated artifacts. |
| A07 | `tests/api/saas-party-operations.test.ts`, `saas-party-recovery.test.ts`, `provider-party-pending.test.ts`, `customer-schema-readiness.test.ts`: each original party item, exact traveller/journey/entitlement/acceptance, current approval/grants/owner/freshness; independent effect counts, mixed unresolved and restart evidence. |
| A08 | `tests/api/workstation-naming.test.ts`, `workstation-naming-attribution.test.ts`: alias/allocation uniqueness, remembered browser bindings, current scope versus original receipt, exact captures and immutable attribution through naming replacement/retirement. |
| A09 | `tests/api/scanner.test.ts`, `scanner-acceptance.test.ts`, `scanner-contracts.test.ts`, `scanner-profile.test.ts`, `scanner-pdf417.test.ts`: actual HTTP/WebSocket admission and one boarded effect, raw bytes/issuance/profile limits and independent PDF417 decoding. |
| A10 | `tests/api/station-board.test.ts`, `station-emulator.test.ts`, `station-connector.test.ts`, `saas-snapshot-inventory.test.ts`, `product-station.test.ts`: authoritative station scope/coverage/time/source/movement, exact workflow availability and separate closeout/movement, weaker capture semantics, approved named read. |
| S01 | `tests/system/restart.test.ts`, `scripts/verify-container.ts`: SIGKILL, pending output/clock target, no downtime catch-up, online backup restore, actual container and one writer. |
| S02 | `tests/system/scanner-{restart,lifecycle,upgrade}.test.ts`: admission/dispatch/commit crash gaps, old Arm/Pause/Replace ordering, one reader slot/independent reader, revoked upgrades and process health. |
| S03 | `tests/system/workstation-naming-restart.test.ts`: actual forced process restart, original naming mutation, associations/reserved names independent of reset. |
| S04 | `tests/system/saas-config.test.ts`, `scripts/verify-saas-production.ts`: ordinary approved-profile process configuration/redaction/restart/fences. |
| S05 | `tests/system/product-identity-lifecycle.test.ts`, `platform-ui-build.test.ts`, `scripts/verify-ui-platform-container.mjs`: canonical identity lifecycle, parallel static entries/assets/404, public explicit provisioning/grants/run assignment, cookie/exact flight across restart, recovery and writer exclusion. |

### Transition shorthand

`I` initial public read/submission and exact target; `D` deferred dispatch/current facts; `P` pending completion/older returned response; `R` original retry/lost reply; `S` reload/restart/recovery; `V` revocation/signout/context/source replacement; `E` concurrent edit or refresh preserving newer draft; `W` weaker feed/empty inventory and unavailable metadata. These shorthand obligations supplement the full execution-workflow transition table. Every migrated entry point needs its own relevant public probe, even when it shares a service with another entry.

## Parity matrix

### Platform foundation carried forward

Destination: Platform foundation. Context: canonical named principal; explicit tenant/workspace grants and server-owned module availability/rollout. These features are already in `/app`. They must regress green after expansion.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| PF-01 | Username/password login; distinct loading, bad credentials, empty access, bootstrap failure; no privileged flash. | `apps/platform-ui` login; `product-identity.ts`; first-slice spec | B15, S05 | I, R, S, V |
| PF-02 | Server-authorized tenant/workspace selection restored on login/reload; explicit empty access. | product bootstrap/context and shell | B15, `product-platform.test.ts` | I, S, V, E |
| PF-03 | Permission, tenant/product availability and rollout gate both navigation and direct routes; flags never grant permission. | `product-platform.ts`; literal module registry; OpenFeature | B15, `product-platform.test.ts` | I, P, V |
| PF-04 | Canonical logout removes protected content/session; grant/account withdrawal invalidates existing views. | product auth facade/session and shell context | B15, S05 | P, S, V |
| PF-05 | Failed compiled chunk is contained; reload retries permitted module; same-context refresh preserves admitted load. | module loader/context | B15 | I, P, S, E |
| PF-06 | Shared owned Radix controls, semantic tokens, light/dark theme, keyboard focus and portals; inaccessible optional storage still works in memory. | `packages/ui`; theme and platform CSS | B15, `ui:boundaries` | I, E, S |
| PF-07 | Component catalog; public package API; AST CSS/import boundaries; private module styles and no legacy CSS dependency. | Storybook, boundary checker, first-slice guide | B15, build/boundary CLI | I, S |
| PF-08 | Parallel `/app` deep links and legacy root/scanner served by one origin; missing assets return actual 404 without SPA HTML. | static UI service/deployment | S05 | I, S |

### Entry and retained run lifecycle

Destination: the migrated Platform foundation entry and Lab management. Legacy Entry currently acquires a participant session, while product login never creates participant/staff or run authority. Preserve the public Visitor, shared Staff and invitation flows explicitly under `/app/demo/*`. Provide named lab equivalents only through current named permissions. The selected realm is visible and durable only within its own credential context; no named route borrows the legacy session or staff cookie.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| EN-01 | Start an isolated private Normal, Core recovery or Station operations demo; starts paused, no credentials or other visitor records. | `Entry.tsx`; POST `/runs`; run access | B01, B02, B13; A01–A03 | I, S, V |
| EN-02 | Staff lab sign-in, configured/disabled/wrong/throttled outcomes, create Normal/Core/Station/Empty staff run. Preserve shared Staff in explicit `/app/demo/*`; named lab permission remains separately granted. | `Entry.tsx`; legacy staff endpoint; run creation | B01–B03; A02, A03 | I, R, S, V |
| EN-03 | Redeem single-use expiring run invitation for airport-agent or observer; join same durable run with intended read/write role. | Entry join; `/invitations/redeem` | B01, B03; A02, A03 | I, R, S, V |
| EN-04 | Return to current desk, change access/join another run and sign out; signing out removes authority. | App, Entry, `useDesk` | B02, B11, B12, B10; A09 | I, P, V |
| EN-05 | Reload retains current authorized run and committed state; rejected retained run does not confer access. | `api.ts`; remembered run ID and fresh session/snapshot | B01, B02, B10; A01, A03 | S, V |
| EN-06 | Reset fences old run; invited peers explicitly join replacement, rather than silently following it. Admission/inactivity/lifetime/retention remain bounded. | rejoin/run status; lifecycle authority | B02, B12, B13; A02, A03 | I, D, P, R, S, V |

### Operations navigation, search and context

Destination: Operations desk. Context: selected authorized synthetic demo/training run, explicit operational station and registered desk. Observers can read without implicit registration/write. Movement-only destination grants remain distinct from full passenger-run access.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| OP-01 | Home default upcoming departures scoped to station/local departure date; empty lab versus no matches; first added flight adopts its actual station/date. | `HomeScreen.tsx`; run snapshot/search | B01, B02, B04; A01 | I, P, E, W |
| OP-02 | Search flight number, PNR locator or passenger surname with all/flight/reservation mode; reservation mode omits flight scope controls/results. | Home form; `/runs/:id/search` and typed search | B01, B04; A01 | I, P, E, V |
| OP-03 | Query/scope/type edits invalidate obsolete results; clear search; retain query/mode/results across desk navigation. | Home cache and canonical current snapshot mapping | B04 | I, P, E, S |
| OP-04 | Dated flight row shows route, local departure, gate, accepted/boarded counts and exact Lobby/Gate actions. | Home/FlightHeader; distinct operational facts | B01, B02; A01 | I, P, V |
| OP-05 | Open exact PNR; flight-level Lobby opens a reservation picker; recent PNR list and Continue in Lobby. | Home/App reservation selection | B01, B04 | I, E, V |
| OP-06 | Home/Lobby/Gate/Station/Workspaces navigation with actual active page, readable context and role/freshness. | App rail/header/context strip | B04, B05, B13 | I, E, V |
| OP-07 | Separate Lobby and Gate active traveller, task, group selection and roster filters; same flight returns to its own target, deliberate different flight clears unrelated PNR/actions. | App state and caches | B04, workflow pilot | I, P, E, V |
| OP-08 | Desk/task and manifest vertical/horizontal scroll restoration; 320px/mobile keyboard controls remain reachable under sticky context. | App/Roster/FlightHeader | B04, B05, B10, B12 | I, E |
| OP-09 | Distinguish tenant/workspace, demo/training mode, current run/station, simulation clock/speed, aircraft/capacity/cutoffs and virtual-device states. | App/FlightHeader/Home overview | B01, B04, B07 | I, S, V, W |
| OP-10 | Current/reconnecting/catching-up/error/run-replaced feedback; critical writes fenced while stale/busy/unconfirmed/read-only/withdrawn or wrong desk station. | `api.ts`, client-state, local/global ActionFeedback | B02–B05, B13; A01, A02 | D, P, R, S, V |

### Lobby passenger work and seats

Destination: Operations desk. Context: current PNR, passenger leg, dated flight, run, actor and explicit Lobby workstation. Synthetic coupon/cabin assumptions apply to this run, not universally to connected records.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| LO-01 | PNR Overview roster: traveller/PNR, seat, acceptance, cabin, bags, SSR indicator and boarding as separate facts. | `PassengerWorkspace.tsx` Roster | B01, B04; A01 | I, P, E |
| LO-02 | Passenger/PNR/seat filter plus all/accepted/boarded/remaining/hold/not-accepted categories; empty match and visible count. | Roster/current authorized state | B04, B03 | I, E, V |
| LO-03 | Party checkboxes select check-in targets independently of active traveller; accepted successes leave selection. | App party selection/check-in | B01, B03, B04 | I, P, E |
| LO-04 | Selected party check-in records one actual per-person operation/result; partial rejection never claims whole-party success. | App sequential `checkIn`; current passenger revision | B01, B03; A01 | I, D, P, R, S, V |
| LO-05 | Lost party reply preserves original per-person operation and Not attempted siblings; reload/recovery completes exact outcome without repeating effects. | operation-feedback/session-scoped result cache | B03; A01, A02 | D, P, R, S, V |
| LO-06 | Active traveller inspector shows exact PNR/flight, cabin, seat, acceptance, boarding and synthetic hold; choose-seat shortcut. | App inspector | B01, B04 | I, E, V |
| LO-07 | Resolve synthetic review hold with bounded reason; modal containment/escape/return focus; attributed next valid check-in. | `resolveHold` command/dialog | B01, B04, B05; A01 | I, D, P, R, V, E |
| LO-08 | Seat map with Premium/Main cabins, free/occupied/current/selected seats, exact layout/aisle and correct-cabin availability. | Seats; flight layout and seat revisions | B01, B02, B05; A01 | I, E, V |
| LO-09 | Assign chosen seat using current passenger and target-seat revisions; concurrent loser can select another seat; retain occupied/boarded seat rules. | `assignSeat`; domain/store uniqueness | B02, B04; A01 | I, D, P, R, S, V, E |
| LO-10 | Reassign accepted passenger seat produces revised credential; old/same-seat/A→B→A issuance does not revive, boarded passenger cannot move. | seat/document authority and issuance | B02, B12; A01, A09 | I, P, R, S |
| LO-11 | Bags/Seats/History traveller selector retains the intended person; action feedback stays beside correct target; refreshed authority does not overwrite unsaved intent. | TaskTabs, Seats/Bags and App target guards | B04, B05 | P, R, V, E |
| LO-12 | Reservation History shows simulation time, exact actor/workstation/action/result/facts; older pagination and live refresh retain history without response/context crossover. | History/history-state; `/history` runtime codec | B03, B10; A01 | I, P, S, V, E |

### Boarding documents, virtual output and bags

Destination: Operations desk. Context: exact accepted passenger leg/document/bag, registered virtual devices and current revisions. Output, document issuance, bag acceptance and loading remain different facts.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| DO-01 | Current synthetic boarding pass after acceptance: traveller, seat, document revision and selectable virtual token; no-pass explanation. | Documents/current issuance | B01, B02; A01 | I, P, S |
| DO-02 | Output pass and reprint; issued/pending/failed/completed status plus device/job reasons. Failure preserves acceptance and issuance; jobs finish while simulation paused. | `printDocument`, `reprintDocument`; output jobs | B01, B02, B04, B12; A01, S01 | I, D, P, R, S |
| DO-03 | Recover lost output reply at active task; another copy never becomes another acceptance or new issuance. | ActionFeedback/original envelope | B04, B12; A01, A09 | P, R, S, V |
| DO-04 | Accept one bag at explicit 0.1–23kg weight only after acceptance/before cutoff; quantity/weight/current revision refusal visible. | Bags/`acceptBag`; bag policy | B01, B02; A01 | I, D, P, R, V |
| DO-05 | Bag tag/license plate/weight and accepted versus loaded observations; loading not inferred from output or boarding. | Bag records, simulator ramp observation | B01, B02; A01, A06 | I, P, S |
| DO-06 | Reprint bag tag with exact bag/document revision and own virtual-printer jobs/error states; no second bag/tag identity. | Bags/output commands | B02, B04; A01, A06 | I, P, R, S |
| DO-07 | Passenger and output history keeps originally requested seat/document revision through later moves, shared reads and restart. | history attribution/document issuance | B03, B10, B12; A01, A08, S01 | P, R, S, V |

### Gate, virtual-token boarding and closeout

Destination: Operations desk. Context: dated receiving flight, current Gate workstation/reader binding and separate readiness. Observers read an operating desk's readiness; they do not acquire their own mutation context.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| GA-01 | Boarding/Manifest/Closeout task tabs, accepted/booked, boarded, remaining and loaded-bag counts; whole-flight roster with no Lobby checkboxes. | App/Gate/Roster | B01, B04 | I, E |
| GA-02 | Gate creates/recovers its own operating workstation and reader; observer selects permitted operating Gate desk and reads its readiness. | `api.ts` register; Gate observer selection | B03; A01, A03 | I, S, V |
| GA-03 | Explicit Bind reader to current gate/flight; gate change retains prior binding and requires rebind. | `bindReader` and binding revisions | B02, B03; A01 | I, D, P, R, V |
| GA-04 | Gate prepared, aircraft acknowledged and reader acknowledged are explicit context-specific checks; crew readiness is separate and unavailable reasons clear. | `acknowledgeReadiness`; readiness rows | B01–B04; A01 | I, D, P, R, V |
| GA-05 | Start boarding only within current window, current crew/readiness/binding/flight mode; stop/pause explicit, early/late reason visible. | `startBoarding`, `pauseBoarding`; cutoffs | B01, B04; A01, A09 | I, D, P, R, S, V |
| GA-06 | Focus scanner; paste/Enter SIM token submits exact current flight/reader/document/passenger revisions; returns focus and retains an in-progress draft. | Gate scanner/`boardPassenger` | B01, B04, B05; A01 | I, D, P, R, E |
| GA-07 | Load active passenger pass or wrong-flight sample; success, duplicate, wrong-flight, outdated/hold rejection preserve one real boarding transition. | Gate sample controls and command outcomes | B01–B03, B12; A01, A09 | I, D, P, R, S |
| GA-08 | Latest scan result persists, recent attempts bounded to eight and collapsed; original uncertain result blocks new business input until recovered. | Gate session feedback/operation correlation | B03, B04, B11; A01, A09 | P, R, S, V, E |
| GA-09 | Active Gate traveller and own seat/status/loaded bag count are separate from Lobby's retained target. | Gate-selected inspector | B04, workflow pilot | I, E |
| GA-10 | Closeout lists accepted-not-boarded travellers and unobserved bag loads; selecting blocker returns to Boarding and scanner target. | Reconcile | B01, B04; A01 | I, P, E |
| GA-11 | Explicit Close out after stop/window/current reader/readiness/crew/reconciled facts; booked no-show observation does not cancel reservation/coupon. | `closeoutFlight`; domain closeout | B01, B02; A01, A10 | I, D, P, R, S, V |
| GA-12 | Canceled/diverted/actual aircraft movement preserves historical Gate/Lobby data but fences passenger, reader, gate/delay actions; clock/history remain. | `flight-work.ts`; physical observation authority | B13; A10 | I, D, P, V |

### Run controls, faults and export

Destination: Lab management; may render as an owned shared drawer in Operations. Context: facilitator or private visitor control role, with stricter facilitator-only actions. Clock advancement remains separate from automatic boarding/closeout.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| RC-01 | Accessible Run controls drawer: focus trap, Escape/backdrop/close, focus restoration, feedback and close reachable while content scrolls. | Controls | B04, B05 | I, P, R, E |
| RC-02 | Visible paused/running simulation time at operational station, speed and current scenario. | Controls/App/simulation clock | B01, B02, B07 | I, S |
| RC-03 | Resume/pause; 1×/4×/8× visitor speeds plus facilitator 16×; observers/airport-agent do not gain clock control. | clock commands and role checks | B01, B03; A01, A02 | I, D, P, R, S, V |
| RC-04 | Step next scheduled activity in coherent chronological order; generated work respects employee changes and later eligible retry time. | `step`; scheduler/authority | B02; A02, S01 | I, D, P, R, S |
| RC-05 | Advance and pause to boarding-open, check-in-close, boarding-close, closeout; processing does not perform employee boarding/closeout automatically. | `advance` accepted fixed target | B01, B02; A01, S01 | I, D, P, R, S |
| RC-06 | Explicit reset confirmation creates new run; owner rejoin/register, peers explicit replacement join; clears run-specific drafts/selections. | Controls/reset/rejoin | B02, B04, B12, B13; A02 | I, D, P, R, S, V |
| RC-07 | Facilitator changes gate plus bounded 1–180min delay on exact current flight/revision; invalidates binding/readiness; physical movement fence. | `changeGateAndDelay` | B02, B04, B13; A01 | I, D, P, R, V |
| RC-08 | Fail next selected pass/bag virtual printer output; bounded fault preserves operation authority and separate output recovery. | `failNextOutput` | B02, B04, B12; A01 | I, D, P, R, S |
| RC-09 | Create single-use run invitation, role airport-agent/observer and wall-time expiry/token display. | Controls/invitation API | B01, B03; A02, A03 | I, R, S, V |
| RC-10 | Select actual delivery-test workstation; delay delivery five seconds, restore delivery, lose next successful reply, exercise history recovery. | diagnostics commands | B02–B04; A02 | I, D, P, R, S |
| RC-11 | Applied sequence and freshness show recovery; local drawer rejection/unconfirmed state retains same original request and cannot hide close control. | Controls/ActionFeedback | B03, B04 | P, R, S, E |
| RC-12 | Download experiment JSON with initial/final state, commands/outcomes/versions and exact retained attribution; credentials/private association data redacted. | `/runs/:id/export` | B02, B10; A01, A08 | I, S, V |

### Add Flight

Destination: Lab management. Context: current facilitator run, current clock/limits, synthetic fields only. Nothing in a preview authorizes a new provider transaction.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| AF-01 | Expand Add synthetic flight; choose number, origin/destination, local date/time, duration, gate, declared 120-seat layout, small18 or standard96 profile. | AddFlight/input schema | B02, B03; A01 | I, E |
| AF-02 | Preview exact immutable flight, local/UTC departs/arrives, passenger/reservation/seat/bag/accepted/boarded/loaded counts, seed and generator/layout/policy versions. | preview API/runtime codec | B03; A01 | I, P, E |
| AF-03 | Expand each exact synthetic collection and background schedule; visible wall-time validity/mapping errors. | AddFlight full preview | B03 exact JSON equality | I, W |
| AF-04 | Any input edit discards previous preview; invalid, ambiguous DST, stale-clock and expired preview cannot commit or guess. | preview validation and admission; `apps/service/src/service.ts:2217` DST branch | B03 (review); A01, A02; specific ambiguous-local-time browser proof not located | I, D, P, E |
| AF-05 | Add only reviewed preview ID; lost commit reply retains original envelope through reload and recovers identical records without a second flight. | `addFlight`; immutable preview/operation | B03; A01 | I, D, P, R, S, V |
| AF-06 | Multiple outstanding previews retain distinct identities; empty lab's first flight adopts actual source station/date, later flights preserve existing search. | preview generation/first flight handoff | B02; A01 | I, P, E |

### Training imported-flight overlay

Destination: Lab management with Operations context display. Context: training workspace's source flight is pinned into a separate synthetic run. This does not make provider observations synthetic mutation authority.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| TR-01 | Overview import snapshot/start training with Normal/Core/Empty scenario and explicit authorized airport-agent/facilitator. | Sources start; `/runs` with sourceRecordId | B06, B07; A03 | I, P, V, W |
| TR-02 | Pinned imported flight revision/generation versus current source versus synthetic operation; six flight facts (gate, aircraft and four timestamps) and five passenger/bag counts remain separate. | TrainingOverlay/RunContext | B07 exact comparisons; A03 | I, P, S, W |
| TR-03 | Wall-time source updates never advance paused simulation or replace passengers/occupied seats; missing source facts remain unavailable. | training authority/source overlay | B06, B07; A03 | P, S, E, W |
| TR-04 | Facilitator explicitly applies supported gate or bounded positive-delay change at current simulation time/current flight revision; aircraft/layout/identity changes require new run. | `/imported-flight/apply` | B06; A03, A08 | I, D, P, V |
| TR-05 | Original imported-flight request survives reply loss; lookup then exact resend only on established absence; immutable naming capture/acknowledged outcome and critical-write fence. | TrainingOverlay pending envelope | B10:829; A03, A08 | D, P, R, S, V, E |

### Tenant, workspace and access administration

Destination: Workspace administration. Context: current named platform operator, tenant-admin, workspace administrator or ordinary member as explicitly authorized; administration is distinct from operational privileges.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| WA-01 | Workspaces entry/return; choose tenant then its authorized workspace; selected name/mode/scopes/role/source generation and actor shown; refresh current context. | WorkspaceAdmin/usePlatform | B06, B07; A03 | I, P, S, V, E |
| WA-02 | Only current authorized tasks appear: Overview, Sources, Requests, Fields, Client names, Access, Audit, Setup; absent selection explanation. | views predicate/server authority | B06, B04; A03 | I, V |
| WA-03 | Platform operator provisions tenant; explicit membership setup, no implicit passenger authority. | POST `/platform/tenants` | B06; A03 | I, P, R, V |
| WA-04 | Tenant admin creates Demo/Training/Connected workspace with explicit name/airline/station scope; current customer stays selected. | workspace create | B06; A03 | I, P, R, V, E |
| WA-05 | Save member/tenant-admin membership for registered actor; current and narrowed authority governs next operation. | tenant membership API | B06, B10; A03 | I, P, V, E |
| WA-06 | Explicit observer/airport-agent/facilitator/administrator workspace grant, carrier/station restriction and role-default versus selected-capability policy; empty list means none. | grants/capability catalogue | B04, B06; A03 | I, P, V, E |
| WA-07 | Workspace single-use invitation with independent role/airline/station/capability draft/preview/token; edits to grant form cannot overwrite invitation draft. | WorkspaceAdmin/invitations | B04, B06; A03 | I, P, R, V, E |
| WA-08 | Redeem workspace invitation binds intended tenant/workspace and current issuer scope; no token replay/expired authority. | `/platform/invitations/redeem` | B06; A03 | I, R, S, V |
| WA-09 | Access revocation/narrowing updates already open UI and streams; customer switching clears foreign drafts/data but retains recoverable original within original authorized context. | context/view IDs and current grants | B06, B07, B10; A03–A05 | P, R, S, V, E |

### Source Overview and administration

Destination: Sources. Context: selected connected/training workspace, approved server profiles, current workspace/tenant administration scope. A profile cannot select arbitrary endpoints or supply client secrets.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| SO-01 | Source ready/unavailable, generation, upstream health/last sync/observed age/freshness/backlog versus workstation stream connectivity. | Sources/snapshot/source.status | B06, B07; A04, A05 | I, P, S, V, W |
| SO-02 | Supported capabilities/unavailable action reasons; separate demo simulator Overview and training import entry. | SourceSummary/mode distinction | B06, B07; A03, A05 | I, V, W |
| SO-03 | Current observations with exact identity/route/local date/gate/supplied status and expandable all authorized fields/provenance; missing metadata stays unavailable. | RecordTable/SourceRecord | B04, B06, B14; A04, A10 | I, P, V, W |
| SO-04 | Refresh observations and automatic SSE/poll updates; resync/view replacement removes unauthorized records and older source generation. | Sources install/load/events | B06, B07; A04, A05 | P, S, V, E, W |
| SO-05 | Create prepared source connection only from approved Provider profile; show namespace/configuration/mapping/checkpoint/usage/health. | Connections catalogue/create | B06, B07; A04, S04 | I, P, R, V |
| SO-06 | Test source authentication/current configuration with localized error/result; no ingestion claim. | connection test | B06, B04; A04, A05 | I, P, V |
| SO-07 | Preview complete/incomplete source, authorized record count, mapping errors and actual checkpoint/opaque publication identity; preview does not ingest. | preview/RecordTable | B06, B14; A04, A10 | I, P, V, W |
| SO-08 | Synchronize source; complete handoff/current authorized snapshot or partial observation state; quarantine/gap/reset failures visible. | connection sync/adapter observation | B06, B14; A04, A10 | I, P, S, V, W |
| SO-09 | Activate source and deliberate capability activation; explicit source generation, no automatic mock fallback. | activation endpoint/source bindings | B06, B07, B14; A05, A10 | I, D, P, V, W |
| SO-10 | Pause/resume ingestion independently from pause/resume dispatch; delayed unknown work remains original. | maintenance controls | B06; A05 | I, D, P, R, S, V |
| SO-11 | Rotate selected connection's approved credential reference; each form owns independent masked draft/error; account identity/checkpoint/original recovery preserved. | rotate endpoint/secretRefs | B04, B06; A04, A05 | I, P, R, V, E |
| SO-12 | Edit prepared source profile/airline/station/capability configuration; no arbitrary endpoint/namespace or silent active reinterpretation. | CandidateReview/update | B04, B07; A05 | I, P, V, E |
| SO-13 | Review current versus candidate namespace, coverage, scope, mapping/policy, added/missing identities, changed source fields, recovery contract and readiness. | comparison runtime codec | B07, B14; A05, A10 | I, P, V, W |
| SO-14 | Select capabilities to activate, explicitly transfer current owners, show all current owners; healthy nonoverlapping owners coexist; unsafe/unresolved transfer fenced. | capability binding/reviewFingerprint | B06, B07; A05, A07 | I, D, P, R, V |
| SO-15 | Rollback selected capabilities creates another reviewed generation; current comparison invalidates across changed/restored facts or leaving workspace; weaker read-only partial feed cannot become operationally ready. | comparison lifetime/cutover | B07, B14; A05, A10 | I, P, S, V, W |

### External requests, reconciliation, source audit and retention

Destination: Sources. Context: exact connected operating record/owner/current authority. Ordinary initiator recovery and current scoped administrator reconciliation are different permission paths.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| RE-01 | Select connected operating flight, show action owner, enter new gate and submit exact stable operation/current generation/revision; unavailable capability/role/readiness/prior-resolution reasons. | SourceEnvelope/commands | B06, B07; A04, A05 | I, D, P, V, E |
| RE-02 | Preserve locally accepted/dispatched/confirmed/rejected/unknown outcomes, not-sent admission, attempts/backoff and transition history; source gate alone never proves this effect. | PendingSource/SourceReceipt | B06, B07; A05 | D, P, R, S, V |
| RE-03 | Saved original request survives reload/customer return; resolve exact original source result and acknowledge terminal outcome without repeated dispatch/retarget. | session pending/lookup | B06, B07; A04, A05 | P, R, S, V |
| RE-04 | Scoped admin discovers all unresolved originals, including another closed/expired actor; pagination beyond first20; recover original evidence before source transfer. | operations cursor/admin recovery | B06:839; A05 | I, P, R, S, V |
| RE-05 | Inspect attributable source audit with actor/subject/time; preserve scoped/redacted diagnostics and exports. | Audit/retention APIs | B07; A05 | I, S, V |
| RE-06 | Save six independent retention classes: audit, diagnostics, authorized view entries, completed details, transitions, callbacks; original identities/unresolved work protected. | SourceAdministrationEvidence | B07; A05 | I, S, V, E |

### Customer operational fields and local capture

Destination: Customer fields. Context: exact workspace, tenant, source installation namespace/environment and optional synthetic run/reset; separate preview/read/write/search/export/AI/staff-reference rights. Administrators do not automatically receive field values or operation authority.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| CF-01 | Fields shows current authority or explicit preview-permission explanation, not operational data by administrative role alone. | CustomerSchemaWorkbench/schema context | B08; A06 | I, V |
| CF-02 | Source installation selector preserves separate sandbox/production grants/values/environment; authorized installations remain selectable after record/source withdrawal. | schema context/namespace | B08, B09; A06 | I, P, V, W |
| CF-03 | Select 16 established record kinds: passengerLeg, flightLeg, passenger, reservation, reservationMembership, itinerarySegment, entitlement, acceptance, boarding, seat, document, bag, loading, closeout, output, codeshare. | workbench selector/CanonicalRecord codecs | B09; A06 | I, P, E, W |
| CF-04 | Discover all authorized definitions up to200 without provider reads; choose permitted layouts and explicit visible-field mask up to20, including filter budget. | field-catalog/query | B09:151; A06 | I, P, V, E |
| CF-05 | Find record on current page; authorized text field starts-with server filter; fields lacking search rights cannot infer values. | toolbar/query filters | B08, B09; A06 | I, P, V, E |
| CF-06 | Core record title/scope/namespace/revision plus authorized columns/details, field states known/null/unset/unavailable/quarantined; no invented name/adult/coupon defaults. | typed CustomerProjection | B08, B09; A06 | I, P, V, W |
| CF-07 | Next records25/page and current coverage/schema revision; cursor binds same query/view and replaced context cannot append old records. | query cursor | B09; A06 | I, P, V, W |
| CF-08 | Refresh fields/live snapshot/replacement/context; latest record kind/filter/mask wins; disconnect explanation/reconnect refresh; current grants hide protected data. | schema EventSource/query lifetime | B09, B08; A06 | P, S, V, E, W |
| CF-09 | Select record and permitted local field; provider fields cannot be edited or used to mutate operational facts. | row/definition/local edit | B08; A06 | I, V |
| CF-10 | Typed local input: text/boolean/integer/exact decimal/measurement/date/instant/enum/staff reference, declared units/ranges; blank integer invalid, explicit0/false/empty remain values. | `toValue`/TypedValue codec | B09:113; A06 | I, E |
| CF-11 | Explicit set value, set none when nullable or unset contribution; omitted changes remain untouched. | LocalEditRequest/FieldValue | B08; A06 | I, R, S |
| CF-12 | Shared assistance owner selects approved scoped tenant staff; hidden/missing staff target/label unavailable, no guessed identity or unrestricted directory. | staff-targets/reference codec | B08; A06 | I, P, V, W |
| CF-13 | Save field uses exact installation/environment/run/reset/entity/schema/definition/contribution revisions; tenant-shared or workspace-local as declared; safe conflict. | edits authority/receipt | B08; A06, A08 | I, D, P, R, S, V, E |
| CF-14 | Complete named local capture form validates authorized required inputs; unavailable form hides restricted metadata; missing capture never blocks core check-in/boarding. | forms/unavailableForms/capture receipt | B08; A06, A07 | I, P, V, W |
| CF-15 | Lost save retains original envelope/naming capture through reload/access removal/restoration; another edit cannot replace unresolved original; exact resend recovers one contribution. | pendingEdit/editKey/recovery | B08, B09:43; A06, A08 | P, R, S, V, E |
| CF-16 | Export authorized fields JSON uses separate export rights/masks/installation context and safe attribution; tool/AI route remains separately authorized API-only. | export/tool codecs/routes | A06; UI export is reachable | I, V, W |
| CF-17 | Original reference receipt survives field retirement/removal only with current retained field policy/applicability/target visibility; hidden field cannot resurrect access. | retained schema/receipt authority | A06, A08; API-only evolution fixtures | R, S, V |

### Field publication, permission administration and controlled passenger parties

Destination: Customer fields. Context: tenant/workspace/installation schema administration; publication and source action approval separate from current operating grant/mandatory facts. Local controls and provider effects remain distinct.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| CA-01 | Add stable field key, label/meaning, one of nine bounded types, local/provider owner, columns/details placement, tenant/workspace sharing or flat provider attribute; enum codes/unit. | prepareFieldBundle/FieldDefinition | B08, B09; A06 | I, E |
| CA-02 | Optional required local capture form; auto-register distinct read/write/search/export/AI rights; customer definition never alters operational authority. | permission registry/forms | B08; A06 | I, V |
| CA-03 | Preview authorized draft without replacing active schema or gaining data permissions; known/missing/invalid provider mappings retained. | preview/drafts/mapping | B08; A06 | I, P, V, W |
| CA-04 | Publish expected-active immutable bundle with advancing revision; duplicate/changed-meaning/conflicting field or layout/form identity cannot overwrite active release. | drafts/publish CAS | B08; A06 | I, P, R, V, E |
| CA-05 | Grant explicit field/preview/reference/action approval permissions to registered actor; save current installation scope; same-context refreshed authority preserves newer permission draft. | grantDraft/editor/schema grants | B08; A06, customer audit | I, P, V, E |
| CA-06 | Approve check-in/boarding for exact controlled connection using its target environment; weaker observer source exposes no write capability. | party-approval/approval codec | B08; A06, A07 | I, P, V, W |
| CA-07 | Select current passenger legs; per-item readiness explains completed/forbidden/missing facts/approval/stale/paused/quota; submit selected check-in or exact operating-leg boarding. | PartyRequest/readiness | B08; A07 | I, D, P, V |
| CA-08 | Show per-item locallyaccepted/dispatched/externallyaccepted/confirmed/rejected/unknown outcomes; mixed/pending not collapsed; recover original party/destinations after loss/restart and preserve healthy siblings with one effect. | PartyReceipt/pending request/provider groups | B08; A07 | D, P, R, S, V, E, W |

### Client names, fixed positions and NOMAD profiles

Destination: Client names with shared context strip. Context: tenant naming admin for fixed positions, permitted operating agent for portable registration/association; observer read-only. Names identify logical profiles, never authenticate hardware or grant operations.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| CN-01 | Open Client setup from Home/Lobby/Gate/Station strip or Workspaces→Client names; refresh exact permitted registry/current browser association. | ClientNaming setup/hook | B10; A08 | I, P, S, V |
| CN-02 | Show stable code/friendly label, assigned station/fixed position and separate current work location; honest unregistered/unavailable state. | ClientNamingStrip | B10; A08 | I, S, V, W |
| CN-03 | Register portable profile with optional label; server generates one14char NOMAD code, atomic uniqueness/bounded collision retry/reserved retirement. | profiles creation | B10; A08, S03 | I, P, R, S |
| CN-04 | Choose profile and explicitly associate browser to authorized station with current browser/association revisions; fixed station comes from position. | associations/binding | B10; A08 | I, P, R, S, V |
| CN-05 | Portable moves stations/gates without renaming; unauthorized assignment denied; two tabs share a name but not each other's operating context/reader. | association/client references | B10; A08 | I, P, V, E |
| CN-06 | Fixed position setup: actual station, terminal/location labels and explicit aliases, Gate/Lobby kind, P01–P99; suggested X-padding has conflicts rather than truncation. | positions/ClientPosition codecs | B10; A08 | I, P, R, E |
| CN-07 | Canonical existing mappings reused; terminal/leading-zero/long labels retained; Gate/Lobby aliases share scoped collision protection. | terminal/location registry | B10; A08 | I, P, R |
| CN-08 | Register fixed profile at selected service position with optional label, unique active assignment and fixed code. | profiles/fixed code | B10; A08, S03 | I, P, R, S |
| CN-09 | Edit friendly label separately from code; explicit fixed reassignment preserves profile ID/reserved old position/history and current revision. | profile update | B10; A08 | I, P, R, V, E |
| CN-10 | Retain newer unsaved profile draft through held save/current refresh/other tab; stale draft explanation and Discard draft/use saved profile. | profileDraft/revision/lifetime | B10:30,94,132; A08 | P, R, V, E |
| CN-11 | Confirmed save remains confirmed if refresh fails; original mutation recovery after lost reply/reload allocates/saves exactly once, no replacement label. | original naming receipt | B10:63,132,606; A08, S03 | P, R, S, E |
| CN-12 | Forget this browser association without retiring/releasing profile/code; remembered inaccessible hint can be cleared; stale held forget/association reply cannot replace newer binding. | browser-reference/forget | B10; A08 | I, P, R, S, V, E |
| CN-13 | Retire selected profile or fixed position; display active/retired registry; retirement stops fresh named input while retaining original evidence. | retirement/registry tables | B10; A08, S03 | I, D, P, R, S, V |
| CN-14 | Current tenant/station/membership downgrade removes admin/data view even when first refresh fails; held old read/mutation cannot reintroduce unauthorized records. | naming currentAuthorization/readView | B10:320–474; A08 | P, V, E |
| CN-15 | Refresh/reset/restart keeps durable logical name; signout keeps harmless reference only, later login revalidates actual association/access. | persisted profile/browser reference | B10, A08, S03 | S, V |
| CN-16 | Fresh operational submissions capture original association outside v1 body; replaced assignment fences older fresh work across simulator, imported apply, source gate, local edit, party and scanner. | captureNaming/attribution | B10; A08 | I, D, P, V |
| CN-17 | Admitted original work retains immutable code/label/profile/actor/target/route in allowed scan history/operation history/export; unnamed old records stay honestly unnamed. | operational-attribution/history/export | B10:920; A08, S03 | P, R, S, V |

### Paired reader management and standalone emulator

Destination: Reader at `/app/scanner`; Gate management inside Operations. Context: exact authorized run/workstation/reader, receiving dated flight, pairing/arm version/actor; one unresolved reader slot. Both windows select the exact originating Gate's credential realm. Named Gate and reader use canonical product REST/SSE/WebSocket authority. Explicit demo Gate and reader use deliberate demo authority and shared migrated presentation/controllers. The legacy emulator's `/session`, run HTTP and WebSocket authentication cannot silently stand in for product auth.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| SC-01 | Gate enrolls its own reader context; Open emulator creates separate tab/pairing paused; existing pairing rejected unless explicit Replace. | scanner-client/gates/pairings | B11, B12; A09, S02 | I, P, S, V |
| SC-02 | Pairing context shows exact flight/date/route/gate/desk/reader; Gate connected versus emulator online/offline and armed/paused remain distinct. | ScannerState/paired context | B11, B12; A09 | I, P, S, V |
| SC-03 | Explicit Arm only in current ready Boarding view; Pause always available; leaving Boarding/closing Gate/signout waits for or establishes lifecycle fence. | arm/pause/close/armVersion | B11:362, B12:771; S02 | I, D, P, R, V |
| SC-04 | Background Gate remains armed; return to Boarding requires explicit arm; another independent Gate reader remains usable. | presence/view lifecycle | B11:233, B12:278; S02 | P, S, V |
| SC-05 | Replacement/flight change preserves old emulator context until revoked; fresh Gate reload/process restart requires enrollment/pair/arm; valid emulator socket reconnect can reuse valid pairing. | GateContext/pairing lifetime | B11, B12; A09, S02 | P, R, S, V |
| SC-06 | Complete paired-flight roster with live seat/check-in/boarding/hold status; only an existing issued pass has Load action. | roster/pass route | B11, B12 | I, P, V, W |
| SC-07 | Load exact original issuance: passenger/flight/route/issued seat/time/document revision/opaque reference/profile and PDF417; expandable exact decoded bytes. | IssuedPass/boarding-pass codecs | B11, B12; A09 | I, P, V |
| SC-08 | Frozen loaded issuance stays distinct from newer live roster/current seat; Newer pass/Load latest explicitly replaces; old same-seat or A→B→A never revives. | loaded pass/live currentIssuedReference | B11:90, B12:192,597; A09 | I, P, S, E |
| SC-09 | Scan loaded pass is deliberate; UUID scan/arm/pairing and exact raw bytes; service admission separate from boarding; no client hidden passenger authority. | scanner contracts/WebSocket | B11, B12; A09 | I, D, P, R, V |
| SC-10 | Sending/Received/Validating/Boarded/Rejected/Outcome unknown/Not received distinguish transport, durable admission and own correlated receipt; unrelated live boarded flag does not confirm scan. | ScannerResult/recovery schema | B11, B12; A09, S02 | D, P, R, S |
| SC-11 | One unresolved original pauses new Scan/SIM input; inspection/pause/replacement/history/recovery remain available; other readers have independent slots. | unresolvedScanId/original pending | B11:141,297, B12; A09, S02 | D, P, R, S, V |
| SC-12 | Recover original scan with exact pairing/arm/scan/raw payload; repeated recovery same receipt/one effect; proven absence fences later old ingress before new deliberate scan. | recover endpoint | B11, B12; A09, S02 | P, R, S, V |
| SC-13 | Current and Previous pairing durable histories keep original receiving flight versus presented issuance, reader/run/scan/operation/payload/name attribution; malformed/unmatched attempts retained. | ScannerHistory | B11, B12:427,683; A09, S02 | I, P, R, S, V |
| SC-14 | Older held roster/pass/history/recovery/arm replies cannot restore revoked data, erase newer facts or replace newer unknown scan/original envelope. | per-read/request/generation fences | B11, B12 | P, V, E |
| SC-15 | Facilitator Faults panel: wrong-flight, retained outdated pass, malformed payload, hide next committed boarding reply; each loads sample then deliberate scan; rejections do not consume committed-reply fault. | faults route/samples | B11, B12; A09 | I, D, P, R |
| SC-16 | Reset/revocation/signout clears protected pass/roster/history; original recovery references remain only under original current run access; replacement requires explicit join/pair/arm. | clearAccess/pairing reset | B12:50,138,236; A09, S02 | P, R, S, V |
| SC-17 | Failed printer output does not block valid issuance boarding; reprint keeps exact PDF417/issuance/original receipt; independent decoder proves exact bytes within documented lab profile. | issuance/output/profile/PDF417 | B12:635; A09 | I, P, R, S |
| SC-18 | Popup/connection/errors/reconnect/Return to Gate, keyboard management and scan/stop controls usable at1280/1024/390/320; no disconnected offline queue. | standalone emulator and Gate controls | B11, B12:732; A09 | I, P, S, V |

### Station board and migrated workflow handoffs

Destination: Station; Operations receives exact, freshly admitted passenger workflow target. Most read-only behavior already has product parity. New named write migration must add the missing authorized handoffs without weakening movement scope.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| ST-01 | Same Station screen over retained emulator run or no-run connected source, authorized named stations, selected workspace/clock/source; no retained-public-demo fallback. | StationWorkspace/station read context | B13, B14, B15; A10 | I, S, V, W |
| ST-02 | Both/arrivals/departures; calendar/default verified local date or upcoming2/4/8h; scheduled calendar versus estimated rolling membership. | station query/movement codec | B13, B15; A10 | I, P, E, W |
| ST-03 | Get flights applies draft; previous/next/Today deliberate; same-day range validation preserves applied results; unsaved/cleared draft remains distinct after refresh/navigation. | Station draft/applied intent | B13, B15 | I, P, E |
| ST-04 | Calendar applied resolved day remains fixed as clock moves; Today/new submission changes deliberately; rolling windows slide using source clock; undated paging retains first wire query. | existing platform Station repair | B15:279,372 | P, S, E |
| ST-05 | Local clock/date/UTC offset including repeated hour and overnight dates; scheduled/estimated/actual gate, Aircraft ID/gate/status/variance with zero labeled No variance; no inferred equipment. | MovementTable/time helpers | B13, B15; A10 | I, W |
| ST-06 | Unknown zone/calendar placement, missing/overdue/complete/partial/unavailable/canceled/diverted/actual groups; absent facts not filled from synthetic or wall time. | station source/coverage | B13–B15; A10 | I, P, W |
| ST-07 | Manual/automatic fresh read, bounded row paging and completeness only after all rows in same captured query; replaced/expired cursor withdraws and fresh-captures safely. | station-api/module-owned requests | B13, B15; A10 | P, S, V, E, W |
| ST-08 | Source coverage/freshness per owner/direction, namespace/mapping/configuration/observation/ordering/ingestion; transport separate from upstream declaration. | station envelope/source details | B13–B15; A10 | I, P, W |
| ST-09 | Exact flight detail uses namespace/record/context/date; gate movements separate from runway takeoff/landing; original source facts/permissions. | station detail path/read codec | B13–B15; A10 | I, P, V, W |
| ST-10 | Open Gate/Open Lobby only exact supported emulator departure with fresh servicing authority; destination/inbound/schedule-only reads remain read-only; Return to Home rechecks full passenger access. | App onWorkflow/onDesk revalidation | B13:916,1480; A10 | I, P, V |
| ST-11 | Old run/source/workspace/query/revoked detail/page/workflow completion cannot install/register/navigate; reset clears old reference and explicit replacement join. | completion context/query/epoch fences | B13, B15 | P, R, S, V, E |
| ST-12 | Retain applied filters/drafts across authorized remount; side-by-side/stacked tables and named keyboard horizontal scroll at320 without page overflow. | Station cache/styles/scroll region | B13, B15 | I, E |

### Existing service and operator contracts without a required new UI

Destination: retain service/operator support; test as regression under the expanded product build. The migration must not weaken or replace these implemented boundaries. They do not require invented UI screens.

| ID | Current entry/action and retained behavior | Source / contract | Public proof | Transitions |
| --- | --- | --- | --- | --- |
| SV-01 | Single serialized validating authority atomically owns records, state/receipt/audit/journal/pending work; seat uniqueness; same original envelope rejects altered reuse. | authority/store/domain/contracts | A01, A02, A08 | I, D, P, R, S, V |
| SV-02 | Run SSE snapshot/head/complete transaction order, gaps/duplicate/expired replay recovery and current auth; live delivery never overwrites newer local intent. | client-state/delivery authority | B03, B05; A02 | P, R, S, V, E |
| SV-03 | Exact generated scheduling/blocked-work retry/clock target restart, paused independent virtual output and no downtime catch-up. | clock/scheduler/store | A02, S01 | D, P, S |
| SV-04 | Source callbacks approved authentication/timestamp/connection/replay/redaction/quota; complete versus partial/snapshot-only observations with actual unavailable ordering/checkpoints. | adapters/source runtime | A04, A05, A10, S04 | I, P, S, V, W |
| SV-05 | Schema API-only sorting/masks/AI-tool selection, reader version negotiation, derivation lineage, explicit template reuse/retained field identity and runtime-generated schema/OpenAPI/examples/SSE artifacts. | customer codecs/authority/generator | A06 | I, P, R, S, V, W |
| SV-06 | API-only explicit movement observations use facilitator/current revision/origin workstation; physical gate movement cannot establish passenger closeout. | `observeFlightMovement`/station emulator | A10 | I, D, P, R, S, V |
| SV-07 | Supported seed/health/online backup/fresh restore; persistent one local-volume SQLite writer; same build shared/dedicated tenant isolation and source resync/reconciliation fence after restore. | running guide/main/deployment/backup | S01, S04, S05; A03, A05 | I, S, V |
| SV-08 | Named account CLI create/reset/disable/enable/revoke, persistent canonical actor/session, no cookie fallback; old stores/receipts remain retained and only explicit named grants authorize new app work. | product identity/CLI/current SQL schema | S05, product identity API | I, R, S, V |

## Finite checklist and derived counts

The checklist below is generated from the matrix IDs. The implementation spec should preserve IDs or explicitly map them, then bind each to a migrated public proof and ticket criterion. A checked box requires old and migrated semantics to agree; presence of a similarly named component is insufficient.

Derived from the 188 matrix rows: **188 unique feature IDs, 18 bounded categories**. Of those, 180 rows describe UI/platform feature groups and 8 rows explicitly retain service/API-only/operator contracts. Some UI groups also contain API-only evolution or tool subcontracts; this is not a claim of 180 independent screens or complete preexisting browser coverage. The current browser source inventory below covers 18 suite families, 117 test registrations and 119 expanded story cases. No suite was executed here.

| Feature range | Count | Bounded migrated destination and credential realm |
| --- | ---: | --- |
| PF-01–08 | 8 | /app named shell; shared controls/theme/catalog also serve explicit demo modules |
| EN-01–06 | 6 | explicit /app/demo entry; current-grant named lab equivalents |
| OP-01–10 | 10 | named Operations and explicit demo Operations |
| LO-01–12 | 12 | named Operations and explicit demo Operations |
| DO-01–07 | 7 | named Operations and explicit demo Operations |
| GA-01–12 | 12 | named Operations and explicit demo Operations |
| RC-01–12 | 12 | named Lab management and explicit demo Lab management |
| AF-01–06 | 6 | named Lab management and explicit demo Lab management |
| TR-01–05 | 5 | named Lab management; explicit demo transport where that original actor has a workspace grant |
| WA-01–09 | 9 | named Workspace administration; explicit demo administration for retained authorized participants |
| SO-01–15 | 15 | named Sources; explicit demo Sources for retained authorized participants |
| RE-01–06 | 6 | named Sources; explicit demo Sources for retained authorized participants |
| CF-01–17 | 17 | named Customer fields; explicit demo Customer fields for retained authorized participants |
| CA-01–08 | 8 | named Customer fields; explicit demo Customer fields for retained authorized participants |
| CN-01–17 | 17 | named Client names and explicit demo Client names; shared strip under its selected realm |
| SC-01–18 | 18 | /app/scanner selects exact named or explicit demo Gate realm |
| ST-01–12 | 12 | named Station and explicit demo Station; authority-matched handoff into Operations |
| SV-01–08 | 8 | retained service/CLI; named counterparts and explicit demo wrappers where applicable |

The named route has current explicit employee authority. The explicit demo route preserves developed private Visitor/shared Staff/invitation use cases and existing participant-owned grants. A feature present in both realms requires the applicable equivalent proof for each; credentials, subscription state and original pending requests never cross realms automatically. API-only behaviors remain API-only. No new unsupported screen is required.

### Platform foundation

- [ ] **PF-01** — Username/password login; distinct loading, bad credentials, empty access, bootstrap failure; no privileged flash.
- [ ] **PF-02** — Server-authorized tenant/workspace selection restored on login/reload; explicit empty access.
- [ ] **PF-03** — Permission, tenant/product availability and rollout gate both navigation and direct routes; flags never grant permission.
- [ ] **PF-04** — Canonical logout removes protected content/session; grant/account withdrawal invalidates existing views.
- [ ] **PF-05** — Failed compiled chunk is contained; reload retries permitted module; same-context refresh preserves admitted load.
- [ ] **PF-06** — Shared owned Radix controls, semantic tokens, light/dark theme, keyboard focus and portals; inaccessible optional storage still works in memory.
- [ ] **PF-07** — Component catalog; public package API; AST CSS/import boundaries; private module styles and no legacy CSS dependency.
- [ ] **PF-08** — Parallel `/app` deep links and legacy root/scanner served by one origin; missing assets return actual 404 without SPA HTML.

### Participant, lab and invitation entry

- [ ] **EN-01** — Start an isolated private Normal, Core recovery or Station operations demo; starts paused, no credentials or other visitor records.
- [ ] **EN-02** — Staff lab sign-in, configured/disabled/wrong/throttled outcomes, create Normal/Core/Station/Empty staff run. Preserve shared Staff in explicit `/app/demo/*`; named lab permission remains separately granted.
- [ ] **EN-03** — Redeem single-use expiring run invitation for airport-agent or observer; join same durable run with intended read/write role.
- [ ] **EN-04** — Return to current desk, change access/join another run and sign out; signing out removes authority.
- [ ] **EN-05** — Reload retains current authorized run and committed state; rejected retained run does not confer access.
- [ ] **EN-06** — Reset fences old run; invited peers explicitly join replacement, rather than silently following it. Admission/inactivity/lifetime/retention remain bounded.

### Home and operating context

- [ ] **OP-01** — Home default upcoming departures scoped to station/local departure date; empty lab versus no matches; first added flight adopts its actual station/date.
- [ ] **OP-02** — Search flight number, PNR locator or passenger surname with all/flight/reservation mode; reservation mode omits flight scope controls/results.
- [ ] **OP-03** — Query/scope/type edits invalidate obsolete results; clear search; retain query/mode/results across desk navigation.
- [ ] **OP-04** — Dated flight row shows route, local departure, gate, accepted/boarded counts and exact Lobby/Gate actions.
- [ ] **OP-05** — Open exact PNR; flight-level Lobby opens a reservation picker; recent PNR list and Continue in Lobby.
- [ ] **OP-06** — Home/Lobby/Gate/Station/Workspaces navigation with actual active page, readable context and role/freshness.
- [ ] **OP-07** — Separate Lobby and Gate active traveller, task, group selection and roster filters; same flight returns to its own target, deliberate different flight clears unrelated PNR/actions.
- [ ] **OP-08** — Desk/task and manifest vertical/horizontal scroll restoration; 320px/mobile keyboard controls remain reachable under sticky context.
- [ ] **OP-09** — Distinguish tenant/workspace, demo/training mode, current run/station, simulation clock/speed, aircraft/capacity/cutoffs and virtual-device states.
- [ ] **OP-10** — Current/reconnecting/catching-up/error/run-replaced feedback; critical writes fenced while stale/busy/unconfirmed/read-only/withdrawn or wrong desk station.

### Lobby, reservation, check-in and seats

- [ ] **LO-01** — PNR Overview roster: traveller/PNR, seat, acceptance, cabin, bags, SSR indicator and boarding as separate facts.
- [ ] **LO-02** — Passenger/PNR/seat filter plus all/accepted/boarded/remaining/hold/not-accepted categories; empty match and visible count.
- [ ] **LO-03** — Party checkboxes select check-in targets independently of active traveller; accepted successes leave selection.
- [ ] **LO-04** — Selected party check-in records one actual per-person operation/result; partial rejection never claims whole-party success.
- [ ] **LO-05** — Lost party reply preserves original per-person operation and Not attempted siblings; reload/recovery completes exact outcome without repeating effects.
- [ ] **LO-06** — Active traveller inspector shows exact PNR/flight, cabin, seat, acceptance, boarding and synthetic hold; choose-seat shortcut.
- [ ] **LO-07** — Resolve synthetic review hold with bounded reason; modal containment/escape/return focus; attributed next valid check-in.
- [ ] **LO-08** — Seat map with Premium/Main cabins, free/occupied/current/selected seats, exact layout/aisle and correct-cabin availability.
- [ ] **LO-09** — Assign chosen seat using current passenger and target-seat revisions; concurrent loser can select another seat; retain occupied/boarded seat rules.
- [ ] **LO-10** — Reassign accepted passenger seat produces revised credential; old/same-seat/A→B→A issuance does not revive, boarded passenger cannot move.
- [ ] **LO-11** — Bags/Seats/History traveller selector retains the intended person; action feedback stays beside correct target; refreshed authority does not overwrite unsaved intent.
- [ ] **LO-12** — Reservation History shows simulation time, exact actor/workstation/action/result/facts; older pagination and live refresh retain history without response/context crossover.

### Passes, bags and virtual output

- [ ] **DO-01** — Current synthetic boarding pass after acceptance: traveller, seat, document revision and selectable virtual token; no-pass explanation.
- [ ] **DO-02** — Output pass and reprint; issued/pending/failed/completed status plus device/job reasons. Failure preserves acceptance and issuance; jobs finish while simulation paused.
- [ ] **DO-03** — Recover lost output reply at active task; another copy never becomes another acceptance or new issuance.
- [ ] **DO-04** — Accept one bag at explicit 0.1–23kg weight only after acceptance/before cutoff; quantity/weight/current revision refusal visible.
- [ ] **DO-05** — Bag tag/license plate/weight and accepted versus loaded observations; loading not inferred from output or boarding.
- [ ] **DO-06** — Reprint bag tag with exact bag/document revision and own virtual-printer jobs/error states; no second bag/tag identity.
- [ ] **DO-07** — Passenger and output history keeps originally requested seat/document revision through later moves, shared reads and restart.

### Gate, boarding and closeout

- [ ] **GA-01** — Boarding/Manifest/Closeout task tabs, accepted/booked, boarded, remaining and loaded-bag counts; whole-flight roster with no Lobby checkboxes.
- [ ] **GA-02** — Gate creates/recovers its own operating workstation and reader; observer selects permitted operating Gate desk and reads its readiness.
- [ ] **GA-03** — Explicit Bind reader to current gate/flight; gate change retains prior binding and requires rebind.
- [ ] **GA-04** — Gate prepared, aircraft acknowledged and reader acknowledged are explicit context-specific checks; crew readiness is separate and unavailable reasons clear.
- [ ] **GA-05** — Start boarding only within current window, current crew/readiness/binding/flight mode; stop/pause explicit, early/late reason visible.
- [ ] **GA-06** — Focus scanner; paste/Enter SIM token submits exact current flight/reader/document/passenger revisions; returns focus and retains an in-progress draft.
- [ ] **GA-07** — Load active passenger pass or wrong-flight sample; success, duplicate, wrong-flight, outdated/hold rejection preserve one real boarding transition.
- [ ] **GA-08** — Latest scan result persists, recent attempts bounded to eight and collapsed; original uncertain result blocks new business input until recovered.
- [ ] **GA-09** — Active Gate traveller and own seat/status/loaded bag count are separate from Lobby's retained target.
- [ ] **GA-10** — Closeout lists accepted-not-boarded travellers and unobserved bag loads; selecting blocker returns to Boarding and scanner target.
- [ ] **GA-11** — Explicit Close out after stop/window/current reader/readiness/crew/reconciled facts; booked no-show observation does not cancel reservation/coupon.
- [ ] **GA-12** — Canceled/diverted/actual aircraft movement preserves historical Gate/Lobby data but fences passenger, reader, gate/delay actions; clock/history remain.

### Lab clock, controls, faults, history and export

- [ ] **RC-01** — Accessible Run controls drawer: focus trap, Escape/backdrop/close, focus restoration, feedback and close reachable while content scrolls.
- [ ] **RC-02** — Visible paused/running simulation time at operational station, speed and current scenario.
- [ ] **RC-03** — Resume/pause; 1×/4×/8× visitor speeds plus facilitator 16×; observers/airport-agent do not gain clock control.
- [ ] **RC-04** — Step next scheduled activity in coherent chronological order; generated work respects employee changes and later eligible retry time.
- [ ] **RC-05** — Advance and pause to boarding-open, check-in-close, boarding-close, closeout; processing does not perform employee boarding/closeout automatically.
- [ ] **RC-06** — Explicit reset confirmation creates new run; owner rejoin/register, peers explicit replacement join; clears run-specific drafts/selections.
- [ ] **RC-07** — Facilitator changes gate plus bounded 1–180min delay on exact current flight/revision; invalidates binding/readiness; physical movement fence.
- [ ] **RC-08** — Fail next selected pass/bag virtual printer output; bounded fault preserves operation authority and separate output recovery.
- [ ] **RC-09** — Create single-use run invitation, role airport-agent/observer and wall-time expiry/token display.
- [ ] **RC-10** — Select actual delivery-test workstation; delay delivery five seconds, restore delivery, lose next successful reply, exercise history recovery.
- [ ] **RC-11** — Applied sequence and freshness show recovery; local drawer rejection/unconfirmed state retains same original request and cannot hide close control.
- [ ] **RC-12** — Download experiment JSON with initial/final state, commands/outcomes/versions and exact retained attribution; credentials/private association data redacted.

### Add Flight

- [ ] **AF-01** — Expand Add synthetic flight; choose number, origin/destination, local date/time, duration, gate, declared 120-seat layout, small18 or standard96 profile.
- [ ] **AF-02** — Preview exact immutable flight, local/UTC departs/arrives, passenger/reservation/seat/bag/accepted/boarded/loaded counts, seed and generator/layout/policy versions.
- [ ] **AF-03** — Expand each exact synthetic collection and background schedule; visible wall-time validity/mapping errors.
- [ ] **AF-04** — Any input edit discards previous preview; invalid, ambiguous DST, stale-clock and expired preview cannot commit or guess.
- [ ] **AF-05** — Add only reviewed preview ID; lost commit reply retains original envelope through reload and recovers identical records without a second flight.
- [ ] **AF-06** — Multiple outstanding previews retain distinct identities; empty lab's first flight adopts actual source station/date, later flights preserve existing search.

### Training overlay and apply

- [ ] **TR-01** — Overview import snapshot/start training with Normal/Core/Empty scenario and explicit authorized airport-agent/facilitator.
- [ ] **TR-02** — Pinned imported flight revision/generation versus current source versus synthetic operation; six flight facts (gate, aircraft and four timestamps) and five passenger/bag counts remain separate.
- [ ] **TR-03** — Wall-time source updates never advance paused simulation or replace passengers/occupied seats; missing source facts remain unavailable.
- [ ] **TR-04** — Facilitator explicitly applies supported gate or bounded positive-delay change at current simulation time/current flight revision; aircraft/layout/identity changes require new run.
- [ ] **TR-05** — Original imported-flight request survives reply loss; lookup then exact resend only on established absence; immutable naming capture/acknowledged outcome and critical-write fence.

### Tenant, workspace, member and access administration

- [ ] **WA-01** — Workspaces entry/return; choose tenant then its authorized workspace; selected name/mode/scopes/role/source generation and actor shown; refresh current context.
- [ ] **WA-02** — Only current authorized tasks appear: Overview, Sources, Requests, Fields, Client names, Access, Audit, Setup; absent selection explanation.
- [ ] **WA-03** — Platform operator provisions tenant; explicit membership setup, no implicit passenger authority.
- [ ] **WA-04** — Tenant admin creates Demo/Training/Connected workspace with explicit name/airline/station scope; current customer stays selected.
- [ ] **WA-05** — Save member/tenant-admin membership for registered actor; current and narrowed authority governs next operation.
- [ ] **WA-06** — Explicit observer/airport-agent/facilitator/administrator workspace grant, carrier/station restriction and role-default versus selected-capability policy; empty list means none.
- [ ] **WA-07** — Workspace single-use invitation with independent role/airline/station/capability draft/preview/token; edits to grant form cannot overwrite invitation draft.
- [ ] **WA-08** — Redeem workspace invitation binds intended tenant/workspace and current issuer scope; no token replay/expired authority.
- [ ] **WA-09** — Access revocation/narrowing updates already open UI and streams; customer switching clears foreign drafts/data but retains recoverable original within original authorized context.

### Provider source administration and cutover

- [ ] **SO-01** — Source ready/unavailable, generation, upstream health/last sync/observed age/freshness/backlog versus workstation stream connectivity.
- [ ] **SO-02** — Supported capabilities/unavailable action reasons; separate demo simulator Overview and training import entry.
- [ ] **SO-03** — Current observations with exact identity/route/local date/gate/supplied status and expandable all authorized fields/provenance; missing metadata stays unavailable.
- [ ] **SO-04** — Refresh observations and automatic SSE/poll updates; resync/view replacement removes unauthorized records and older source generation.
- [ ] **SO-05** — Create prepared source connection only from approved Provider profile; show namespace/configuration/mapping/checkpoint/usage/health.
- [ ] **SO-06** — Test source authentication/current configuration with localized error/result; no ingestion claim.
- [ ] **SO-07** — Preview complete/incomplete source, authorized record count, mapping errors and actual checkpoint/opaque publication identity; preview does not ingest.
- [ ] **SO-08** — Synchronize source; complete handoff/current authorized snapshot or partial observation state; quarantine/gap/reset failures visible.
- [ ] **SO-09** — Activate source and deliberate capability activation; explicit source generation, no automatic mock fallback.
- [ ] **SO-10** — Pause/resume ingestion independently from pause/resume dispatch; delayed unknown work remains original.
- [ ] **SO-11** — Rotate selected connection's approved credential reference; each form owns independent masked draft/error; account identity/checkpoint/original recovery preserved.
- [ ] **SO-12** — Edit prepared source profile/airline/station/capability configuration; no arbitrary endpoint/namespace or silent active reinterpretation.
- [ ] **SO-13** — Review current versus candidate namespace, coverage, scope, mapping/policy, added/missing identities, changed source fields, recovery contract and readiness.
- [ ] **SO-14** — Select capabilities to activate, explicitly transfer current owners, show all current owners; healthy nonoverlapping owners coexist; unsafe/unresolved transfer fenced.
- [ ] **SO-15** — Rollback selected capabilities creates another reviewed generation; current comparison invalidates across changed/restored facts or leaving workspace; weaker read-only partial feed cannot become operationally ready.

### Provider requests, original recovery, audit and retention

- [ ] **RE-01** — Select connected operating flight, show action owner, enter new gate and submit exact stable operation/current generation/revision; unavailable capability/role/readiness/prior-resolution reasons.
- [ ] **RE-02** — Preserve locally accepted/dispatched/confirmed/rejected/unknown outcomes, not-sent admission, attempts/backoff and transition history; source gate alone never proves this effect.
- [ ] **RE-03** — Saved original request survives reload/customer return; resolve exact original source result and acknowledge terminal outcome without repeated dispatch/retarget.
- [ ] **RE-04** — Scoped admin discovers all unresolved originals, including another closed/expired actor; pagination beyond first20; recover original evidence before source transfer.
- [ ] **RE-05** — Inspect attributable source audit with actor/subject/time; preserve scoped/redacted diagnostics and exports.
- [ ] **RE-06** — Save six independent retention classes: audit, diagnostics, authorized view entries, completed details, transitions, callbacks; original identities/unresolved work protected.

### Customer fields, typed captures and assignments

- [ ] **CF-01** — Fields shows current authority or explicit preview-permission explanation, not operational data by administrative role alone.
- [ ] **CF-02** — Source installation selector preserves separate sandbox/production grants/values/environment; authorized installations remain selectable after record/source withdrawal.
- [ ] **CF-03** — Select 16 established record kinds: passengerLeg, flightLeg, passenger, reservation, reservationMembership, itinerarySegment, entitlement, acceptance, boarding, seat, document, bag, loading, closeout, output, codeshare.
- [ ] **CF-04** — Discover all authorized definitions up to200 without provider reads; choose permitted layouts and explicit visible-field mask up to20, including filter budget.
- [ ] **CF-05** — Find record on current page; authorized text field starts-with server filter; fields lacking search rights cannot infer values.
- [ ] **CF-06** — Core record title/scope/namespace/revision plus authorized columns/details, field states known/null/unset/unavailable/quarantined; no invented name/adult/coupon defaults.
- [ ] **CF-07** — Next records25/page and current coverage/schema revision; cursor binds same query/view and replaced context cannot append old records.
- [ ] **CF-08** — Refresh fields/live snapshot/replacement/context; latest record kind/filter/mask wins; disconnect explanation/reconnect refresh; current grants hide protected data.
- [ ] **CF-09** — Select record and permitted local field; provider fields cannot be edited or used to mutate operational facts.
- [ ] **CF-10** — Typed local input: text/boolean/integer/exact decimal/measurement/date/instant/enum/staff reference, declared units/ranges; blank integer invalid, explicit0/false/empty remain values.
- [ ] **CF-11** — Explicit set value, set none when nullable or unset contribution; omitted changes remain untouched.
- [ ] **CF-12** — Shared assistance owner selects approved scoped tenant staff; hidden/missing staff target/label unavailable, no guessed identity or unrestricted directory.
- [ ] **CF-13** — Save field uses exact installation/environment/run/reset/entity/schema/definition/contribution revisions; tenant-shared or workspace-local as declared; safe conflict.
- [ ] **CF-14** — Complete named local capture form validates authorized required inputs; unavailable form hides restricted metadata; missing capture never blocks core check-in/boarding.
- [ ] **CF-15** — Lost save retains original envelope/naming capture through reload/access removal/restoration; another edit cannot replace unresolved original; exact resend recovers one contribution.
- [ ] **CF-16** — Export authorized fields JSON uses separate export rights/masks/installation context and safe attribution; tool/AI route remains separately authorized API-only.
- [ ] **CF-17** — Original reference receipt survives field retirement/removal only with current retained field policy/applicability/target visibility; hidden field cannot resurrect access.

### Schema publication, grants and controlled party commands

- [ ] **CA-01** — Add stable field key, label/meaning, one of nine bounded types, local/provider owner, columns/details placement, tenant/workspace sharing or flat provider attribute; enum codes/unit.
- [ ] **CA-02** — Optional required local capture form; auto-register distinct read/write/search/export/AI rights; customer definition never alters operational authority.
- [ ] **CA-03** — Preview authorized draft without replacing active schema or gaining data permissions; known/missing/invalid provider mappings retained.
- [ ] **CA-04** — Publish expected-active immutable bundle with advancing revision; duplicate/changed-meaning/conflicting field or layout/form identity cannot overwrite active release.
- [ ] **CA-05** — Grant explicit field/preview/reference/action approval permissions to registered actor; save current installation scope; same-context refreshed authority preserves newer permission draft.
- [ ] **CA-06** — Approve check-in/boarding for exact controlled connection using its target environment; weaker observer source exposes no write capability.
- [ ] **CA-07** — Select current passenger legs; per-item readiness explains completed/forbidden/missing facts/approval/stale/paused/quota; submit selected check-in or exact operating-leg boarding.
- [ ] **CA-08** — Show per-item locallyaccepted/dispatched/externallyaccepted/confirmed/rejected/unknown outcomes; mixed/pending not collapsed; recover original party/destinations after loss/restart and preserve healthy siblings with one effect.

### Fixed and NOMAD client names

- [ ] **CN-01** — Open Client setup from Home/Lobby/Gate/Station strip or Workspaces→Client names; refresh exact permitted registry/current browser association.
- [ ] **CN-02** — Show stable code/friendly label, assigned station/fixed position and separate current work location; honest unregistered/unavailable state.
- [ ] **CN-03** — Register portable profile with optional label; server generates one14char NOMAD code, atomic uniqueness/bounded collision retry/reserved retirement.
- [ ] **CN-04** — Choose profile and explicitly associate browser to authorized station with current browser/association revisions; fixed station comes from position.
- [ ] **CN-05** — Portable moves stations/gates without renaming; unauthorized assignment denied; two tabs share a name but not each other's operating context/reader.
- [ ] **CN-06** — Fixed position setup: actual station, terminal/location labels and explicit aliases, Gate/Lobby kind, P01–P99; suggested X-padding has conflicts rather than truncation.
- [ ] **CN-07** — Canonical existing mappings reused; terminal/leading-zero/long labels retained; Gate/Lobby aliases share scoped collision protection.
- [ ] **CN-08** — Register fixed profile at selected service position with optional label, unique active assignment and fixed code.
- [ ] **CN-09** — Edit friendly label separately from code; explicit fixed reassignment preserves profile ID/reserved old position/history and current revision.
- [ ] **CN-10** — Retain newer unsaved profile draft through held save/current refresh/other tab; stale draft explanation and Discard draft/use saved profile.
- [ ] **CN-11** — Confirmed save remains confirmed if refresh fails; original mutation recovery after lost reply/reload allocates/saves exactly once, no replacement label.
- [ ] **CN-12** — Forget this browser association without retiring/releasing profile/code; remembered inaccessible hint can be cleared; stale held forget/association reply cannot replace newer binding.
- [ ] **CN-13** — Retire selected profile or fixed position; display active/retired registry; retirement stops fresh named input while retaining original evidence.
- [ ] **CN-14** — Current tenant/station/membership downgrade removes admin/data view even when first refresh fails; held old read/mutation cannot reintroduce unauthorized records.
- [ ] **CN-15** — Refresh/reset/restart keeps durable logical name; signout keeps harmless reference only, later login revalidates actual association/access.
- [ ] **CN-16** — Fresh operational submissions capture original association outside v1 body; replaced assignment fences older fresh work across simulator, imported apply, source gate, local edit, party and scanner.
- [ ] **CN-17** — Admitted original work retains immutable code/label/profile/actor/target/route in allowed scan history/operation history/export; unnamed old records stay honestly unnamed.

### Standalone paired scanner and Gate management

- [ ] **SC-01** — Gate enrolls its own reader context; Open emulator creates separate tab/pairing paused; existing pairing rejected unless explicit Replace.
- [ ] **SC-02** — Pairing context shows exact flight/date/route/gate/desk/reader; Gate connected versus emulator online/offline and armed/paused remain distinct.
- [ ] **SC-03** — Explicit Arm only in current ready Boarding view; Pause always available; leaving Boarding/closing Gate/signout waits for or establishes lifecycle fence.
- [ ] **SC-04** — Background Gate remains armed; return to Boarding requires explicit arm; another independent Gate reader remains usable.
- [ ] **SC-05** — Replacement/flight change preserves old emulator context until revoked; fresh Gate reload/process restart requires enrollment/pair/arm; valid emulator socket reconnect can reuse valid pairing.
- [ ] **SC-06** — Complete paired-flight roster with live seat/check-in/boarding/hold status; only an existing issued pass has Load action.
- [ ] **SC-07** — Load exact original issuance: passenger/flight/route/issued seat/time/document revision/opaque reference/profile and PDF417; expandable exact decoded bytes.
- [ ] **SC-08** — Frozen loaded issuance stays distinct from newer live roster/current seat; Newer pass/Load latest explicitly replaces; old same-seat or A→B→A never revives.
- [ ] **SC-09** — Scan loaded pass is deliberate; UUID scan/arm/pairing and exact raw bytes; service admission separate from boarding; no client hidden passenger authority.
- [ ] **SC-10** — Sending/Received/Validating/Boarded/Rejected/Outcome unknown/Not received distinguish transport, durable admission and own correlated receipt; unrelated live boarded flag does not confirm scan.
- [ ] **SC-11** — One unresolved original pauses new Scan/SIM input; inspection/pause/replacement/history/recovery remain available; other readers have independent slots.
- [ ] **SC-12** — Recover original scan with exact pairing/arm/scan/raw payload; repeated recovery same receipt/one effect; proven absence fences later old ingress before new deliberate scan.
- [ ] **SC-13** — Current and Previous pairing durable histories keep original receiving flight versus presented issuance, reader/run/scan/operation/payload/name attribution; malformed/unmatched attempts retained.
- [ ] **SC-14** — Older held roster/pass/history/recovery/arm replies cannot restore revoked data, erase newer facts or replace newer unknown scan/original envelope.
- [ ] **SC-15** — Facilitator Faults panel: wrong-flight, retained outdated pass, malformed payload, hide next committed boarding reply; each loads sample then deliberate scan; rejections do not consume committed-reply fault.
- [ ] **SC-16** — Reset/revocation/signout clears protected pass/roster/history; original recovery references remain only under original current run access; replacement requires explicit join/pair/arm.
- [ ] **SC-17** — Failed printer output does not block valid issuance boarding; reprint keeps exact PDF417/issuance/original receipt; independent decoder proves exact bytes within documented lab profile.
- [ ] **SC-18** — Popup/connection/errors/reconnect/Return to Gate, keyboard management and scan/stop controls usable at1280/1024/390/320; no disconnected offline queue.

### Station movement board and exact workflow handoffs

- [ ] **ST-01** — Same Station screen over retained emulator run or no-run connected source, authorized named stations, selected workspace/clock/source; no retained-public-demo fallback.
- [ ] **ST-02** — Both/arrivals/departures; calendar/default verified local date or upcoming2/4/8h; scheduled calendar versus estimated rolling membership.
- [ ] **ST-03** — Get flights applies draft; previous/next/Today deliberate; same-day range validation preserves applied results; unsaved/cleared draft remains distinct after refresh/navigation.
- [ ] **ST-04** — Calendar applied resolved day remains fixed as clock moves; Today/new submission changes deliberately; rolling windows slide using source clock; undated paging retains first wire query.
- [ ] **ST-05** — Local clock/date/UTC offset including repeated hour and overnight dates; scheduled/estimated/actual gate, Aircraft ID/gate/status/variance with zero labeled No variance; no inferred equipment.
- [ ] **ST-06** — Unknown zone/calendar placement, missing/overdue/complete/partial/unavailable/canceled/diverted/actual groups; absent facts not filled from synthetic or wall time.
- [ ] **ST-07** — Manual/automatic fresh read, bounded row paging and completeness only after all rows in same captured query; replaced/expired cursor withdraws and fresh-captures safely.
- [ ] **ST-08** — Source coverage/freshness per owner/direction, namespace/mapping/configuration/observation/ordering/ingestion; transport separate from upstream declaration.
- [ ] **ST-09** — Exact flight detail uses namespace/record/context/date; gate movements separate from runway takeoff/landing; original source facts/permissions.
- [ ] **ST-10** — Open Gate/Open Lobby only exact supported emulator departure with fresh servicing authority; destination/inbound/schedule-only reads remain read-only; Return to Home rechecks full passenger access.
- [ ] **ST-11** — Old run/source/workspace/query/revoked detail/page/workflow completion cannot install/register/navigate; reset clears old reference and explicit replacement join.
- [ ] **ST-12** — Retain applied filters/drafts across authorized remount; side-by-side/stacked tables and named keyboard horizontal scroll at320 without page overflow.

### Service, API-only and operator regression contracts

- [ ] **SV-01** — Single serialized validating authority atomically owns records, state/receipt/audit/journal/pending work; seat uniqueness; same original envelope rejects altered reuse.
- [ ] **SV-02** — Run SSE snapshot/head/complete transaction order, gaps/duplicate/expired replay recovery and current auth; live delivery never overwrites newer local intent.
- [ ] **SV-03** — Exact generated scheduling/blocked-work retry/clock target restart, paused independent virtual output and no downtime catch-up.
- [ ] **SV-04** — Source callbacks approved authentication/timestamp/connection/replay/redaction/quota; complete versus partial/snapshot-only observations with actual unavailable ordering/checkpoints.
- [ ] **SV-05** — Schema API-only sorting/masks/AI-tool selection, reader version negotiation, derivation lineage, explicit template reuse/retained field identity and runtime-generated schema/OpenAPI/examples/SSE artifacts.
- [ ] **SV-06** — API-only explicit movement observations use facilitator/current revision/origin workstation; physical gate movement cannot establish passenger closeout.
- [ ] **SV-07** — Supported seed/health/online backup/fresh restore; persistent one local-volume SQLite writer; same build shared/dedicated tenant isolation and source resync/reconciliation fence after restore.
- [ ] **SV-08** — Named account CLI create/reset/disable/enable/revoke, persistent canonical actor/session, no cookie fallback; old stores/receipts remain retained and only explicit named grants authorize new app work.


## All 18 baseline browser suite families and story mapping

This table was derived by reading each `.spec.ts` source, not by running Playwright discovery or acceptance. There are 117 source registrations and 119 expanded stories: the board and exact-detail access/source loops in `station-board.spec.ts` each create two actual cases. Hooks, helpers and `describe` blocks are not stories. Stable feature IDs represent the behavior exercised by each story; this mapping does not imply that every assertion or transition in a grouped matrix row already has browser coverage. API/system proofs remain separately listed.

| Suite family | Source registrations | Expanded stories | Feature categories | Current evidence role |
| --- | ---: | ---: | --- | --- |
| `boarding-pass-scanner-acceptance.spec.ts` | 16 | 16 | EN, SC, GA, LO, WA, DO, PF, OP, SV | Legacy browser regression; corresponding migrated realm journeys still required |
| `boarding-pass-scanner.spec.ts` | 7 | 7 | SC, LO, GA | Legacy browser regression; corresponding migrated realm journeys still required |
| `customer-schema-audit.spec.ts` | 4 | 4 | CF, WA | Legacy browser regression; corresponding migrated realm journeys still required |
| `customer-schema.spec.ts` | 1 | 1 | CF, CA | Legacy browser regression; corresponding migrated realm journeys still required |
| `fidelity-revalidation.spec.ts` | 3 | 3 | EN, LO, DO, GA, RC, SV, OP, AF | Legacy browser regression; corresponding migrated realm journeys still required |
| `platform-station.spec.ts` | 8 | 8 | PF, ST | Existing /app or shared catalog proof; regress and expand for full migration |
| `platform-ui.spec.ts` | 10 | 10 | PF | Existing /app or shared catalog proof; regress and expand for full migration |
| `recovery.spec.ts` | 4 | 4 | LO, SV, DO, GA, RC, EN, OP, AF | Legacy browser regression; corresponding migrated realm journeys still required |
| `saas-story-audit.spec.ts` | 3 | 3 | TR, WA, RE, SO | Legacy browser regression; corresponding migrated realm journeys still required |
| `saas-workspaces.spec.ts` | 6 | 6 | EN, WA, SO, RE, TR, PF, OP | Legacy browser regression; corresponding migrated realm journeys still required |
| `station-board.spec.ts` | 18 | 20 | ST, GA, PF, OP, WA, EN | Legacy browser regression; corresponding migrated realm journeys still required |
| `station-connected.spec.ts` | 3 | 3 | SO, ST, WA | Legacy browser regression; corresponding migrated realm journeys still required |
| `transport-recovery.spec.ts` | 1 | 1 | OP, LO, SV | Legacy browser regression; corresponding migrated realm journeys still required |
| `ui-controls.spec.ts` | 2 | 2 | PF | Existing /app or shared catalog proof; regress and expand for full migration |
| `usability.spec.ts` | 1 | 1 | PF, OP, LO, GA, RC | Legacy browser regression; corresponding migrated realm journeys still required |
| `ux-updates.spec.ts` | 6 | 6 | OP, GA, LO, WA, SO, RE, DO, RC | Legacy browser regression; corresponding migrated realm journeys still required |
| `workstation-naming.spec.ts` | 22 | 22 | CN, OP, GA, PF, EN, TR, RC, LO | Legacy browser regression; corresponding migrated realm journeys still required |
| `workstation.spec.ts` | 2 | 2 | EN, OP, LO, DO, GA, RC, SV | Legacy browser regression; corresponding migrated realm journeys still required |

Story mapping references 178 of 188 feature IDs. The 10 IDs below have no specific story registration attached in this mapping. Their matrix sources/HTTP/system proofs remain valid retained behavior, but migration must add UI wiring proof for every applicable reachable control and retain API/system proof for non-UI contracts. This list is a proof-gap flag, not a feature omission or a claim of no prior lower-level coverage:

- **RC-02** — Visible paused/running simulation time at operational station, speed and current scenario.
- **RC-04** — Step next scheduled activity in coherent chronological order; generated work respects employee changes and later eligible retry time.
- **CF-16** — Export authorized fields JSON uses separate export rights/masks/installation context and safe attribution; tool/AI route remains separately authorized API-only.
- **CF-17** — Original reference receipt survives field retirement/removal only with current retained field policy/applicability/target visibility; hidden field cannot resurrect access.
- **CN-13** — Retire selected profile or fixed position; display active/retired registry; retirement stops fresh named input while retaining original evidence.
- **SV-03** — Exact generated scheduling/blocked-work retry/clock target restart, paused independent virtual output and no downtime catch-up.
- **SV-04** — Source callbacks approved authentication/timestamp/connection/replay/redaction/quota; complete versus partial/snapshot-only observations with actual unavailable ordering/checkpoints.
- **SV-05** — Schema API-only sorting/masks/AI-tool selection, reader version negotiation, derivation lineage, explicit template reuse/retained field identity and runtime-generated schema/OpenAPI/examples/SSE artifacts.
- **SV-06** — API-only explicit movement observations use facilitator/current revision/origin workstation; physical gate movement cannot establish passenger closeout.
- **SV-08** — Named account CLI create/reset/disable/enable/revoke, persistent canonical actor/session, no cookie fallback; old stores/receipts remain retained and only explicit named grants authorize new app work.

### boarding-pass-scanner-acceptance.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:50` | reset discards a held pass load and the old emulator cannot redirect into the replacement run | EN-06, SC-05, SC-14, SC-16 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:94` | flight selection keeps the old pass in its original context until explicit binding, readiness and replacement | GA-03, GA-04, SC-05, SC-08, SC-16 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:138` | closing Gate pauses device input and signout clears both reader tabs after fresh enrollment | EN-04, SC-03, SC-16 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:192` | a same-seat superseded pass remains frozen and rejects until the employee loads the current issuance | LO-10, SC-07, SC-08, SC-10 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:236` | grant loss clears reader data and discards a successful pass response held before revocation | WA-09, SC-14, SC-16 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:278` | pausing one desk preserves another paired reader and shared boarding does not invent a local scan result | SC-04, SC-10, SC-11 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:324` | a delayed older history recovery cannot replace a newer unknown presentation or its original envelope | SC-10, SC-11, SC-12, SC-14 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:427` | wrong-flight feedback and Previous pairing distinguish receiving context from the presented issuance | SC-10, SC-13, SC-15 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:487` | an older held roster cannot erase a newer issuance or boarding status while the loaded barcode stays frozen | SC-06, SC-08, SC-14 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:547` | older held history responses cannot remove a newer original presentation from either paired tab | SC-13, SC-14 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:597` | paired scanning rejects the original seat A to B to A pass and boards only the explicitly loaded latest issuance | LO-10, SC-07, SC-08, SC-09, SC-10 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:635` | paired scanning boards an issuance after failed output and reprint keeps its exact pass and original receipt | DO-02, DO-07, SC-07, SC-17 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:683` | an external decoded-input fixture retains unknown-pass history in both tabs without a boarding request | SC-07, SC-10, SC-13, SC-17 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:732` | paired reader management keeps keyboard access while SIM feedback and Stop boarding fit every accepted viewport | PF-06, OP-08, GA-05, GA-08, SC-03, SC-18 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:771` | an arm request delayed before navigation cannot silently arm after return to Boarding | SC-03, SC-14 |
| `tests/browser/boarding-pass-scanner-acceptance.spec.ts:835` | kept-open Gate and emulator tabs protect old input after process crash and recover the exact Previous pairing receipt once | SC-05, SC-11, SC-12, SC-13, SC-14, SC-16, SV-07 |

### boarding-pass-scanner.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/boarding-pass-scanner.spec.ts:6` | a paired emulator presents an issued pass and both tabs show its original boarding result | SC-01, SC-02, SC-03, SC-06, SC-07, SC-09, SC-10, SC-12, SC-13 |
| `tests/browser/boarding-pass-scanner.spec.ts:67` | a pass load released after replacement cannot restore the previous emulator credential | SC-05, SC-14, SC-16 |
| `tests/browser/boarding-pass-scanner.spec.ts:90` | live roster changes preserve the loaded issuance until Load latest replaces it | LO-10, SC-06, SC-07, SC-08 |
| `tests/browser/boarding-pass-scanner.spec.ts:141` | a hidden committed reply preserves uncertainty and reader management until original recovery from Previous pairing | SC-10, SC-11, SC-12, SC-13, SC-15 |
| `tests/browser/boarding-pass-scanner.spec.ts:233` | background Gate stays armed, leaving Boarding pauses, and reconnect and reload keep their distinct lifecycles | SC-03, SC-04, SC-05, SC-18 |
| `tests/browser/boarding-pass-scanner.spec.ts:297` | an unresolved SIM presentation pauses the paired reader and facilitator rejection samples retain original history | GA-08, SC-10, SC-11, SC-13, SC-15 |
| `tests/browser/boarding-pass-scanner.spec.ts:362` | an undelivered pause keeps the employee in Boarding until the reader confirms the lifecycle fence | SC-03, SC-18 |

### customer-schema-audit.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/customer-schema-audit.spec.ts:43` | original local save survives access replacement and access restoration | CF-15, WA-09 |
| `tests/browser/customer-schema-audit.spec.ts:113` | integer capture rejects absent and invalid input but accepts explicit zero | CF-10, CF-11 |
| `tests/browser/customer-schema-audit.spec.ts:151` | authorized late fields remain selectable within the twenty-field query budget | CF-04, CF-05, CF-06 |
| `tests/browser/customer-schema-audit.spec.ts:192` | refresh uses the latest record kind and discards an older in-flight query | CF-03, CF-07, CF-08 |

### customer-schema.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/customer-schema.spec.ts:4` | one workstation publishes maps and shares customer fields before controlled check-in and boarding | CF-01, CF-02, CF-03, CF-04, CF-06, CF-09, CF-10, CF-12, CF-13, CF-14, CF-15, CA-01, CA-02, CA-03, CA-04, CA-05, CA-06, CA-07, CA-08 |

### fidelity-revalidation.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/fidelity-revalidation.spec.ts:54` | lost party and boarding replies retain every outcome, observer readiness and scoped history | EN-03, LO-03, LO-04, LO-05, LO-12, DO-03, GA-02, GA-06, GA-07, GA-08, RC-10, SV-01 |
| `tests/browser/fidelity-revalidation.spec.ts:149` | reconnect headers cannot enable stale Gate actions before the new head and replay | OP-10, GA-05, SV-02 |
| `tests/browser/fidelity-revalidation.spec.ts:206` | Add Flight review shows exact records and a lost commit reply keeps the original envelope | AF-01, AF-02, AF-03, AF-04, AF-05, RC-12, SV-01 |

### platform-station.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/platform-station.spec.ts:44` | the built platform Station module reads the explicit emulator run and exact inbound movement without passenger work | PF-03, ST-01, ST-05, ST-09, ST-10 |
| `tests/browser/platform-station.spec.ts:70` | Station filters, paging and paused rolling windows preserve newer drafts across navigation and access refresh at narrow widths | PF-06, ST-02, ST-03, ST-04, ST-07, ST-12 |
| `tests/browser/platform-station.spec.ts:160` | the same Station module displays independent client updates and rejects a returned detail after reviewed weaker-source replacement | ST-01, ST-06, ST-08, ST-09, ST-11 |
| `tests/browser/platform-station.spec.ts:214` | returned emulator and cursor pages cannot restore revoked run or workspace facts | PF-04, ST-07, ST-11 |
| `tests/browser/platform-station.spec.ts:242` | workspace replacement and logout discard already returned Station context completions | PF-02, PF-04, ST-01, ST-11 |
| `tests/browser/platform-station.spec.ts:260` | rollout withdrawal during a returned board removes the protected projection and module navigation | PF-03, ST-11 |
| `tests/browser/platform-station.spec.ts:279` | a resolved calendar day survives clock changes during refresh and navigation while Today, submission and rolling windows remain deliberate | ST-02, ST-03, ST-04, ST-12 |
| `tests/browser/platform-station.spec.ts:372` | an undated Today calendar view pages through its original wire query before refreshing the resolved date | ST-04, ST-07 |

### platform-ui.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/platform-ui.spec.ts:30` | named login restores authorized workspace choices and logout removes protected content | PF-01, PF-02, PF-04 |
| `tests/browser/platform-ui.spec.ts:54` | loading, bad login, empty access and bootstrap failures remain distinct without a privileged flash | PF-01, PF-02 |
| `tests/browser/platform-ui.spec.ts:82` | permission, tenant availability and rollout govern direct routes as well as navigation | PF-03 |
| `tests/browser/platform-ui.spec.ts:99` | a returned old-workspace admission cannot install after workspace replacement | PF-02, PF-03, PF-05 |
| `tests/browser/platform-ui.spec.ts:118` | logout discards a previously returned protected bootstrap | PF-04 |
| `tests/browser/platform-ui.spec.ts:133` | withdrawn grants and canonical identity remove protected views and direct access | PF-03, PF-04 |
| `tests/browser/platform-ui.spec.ts:158` | a failed compiled module asset is contained and reload restores the authorized shell | PF-05, PF-08 |
| `tests/browser/platform-ui.spec.ts:172` | a same-context access refresh does not invalidate an admitted module load | PF-02, PF-05 |
| `tests/browser/platform-ui.spec.ts:217` | denied optional theme storage getItem preserves login and in-memory toggling | PF-01, PF-06 |
| `tests/browser/platform-ui.spec.ts:220` | denied optional theme storage setItem preserves login and in-memory toggling | PF-01, PF-06 |

### recovery.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/recovery.spec.ts:19` | two Lobby desks race for one seat and the losing desk can choose another | LO-08, LO-09, SV-01 |
| `tests/browser/recovery.spec.ts:51` | Core recovery keeps acceptance through failed output and recovers a live gate and delay change | DO-02, DO-06, GA-03, GA-04, RC-07, RC-08 |
| `tests/browser/recovery.spec.ts:84` | an uncertain reply survives reload, delayed delivery catches up, and reset requires explicit rejoin | EN-05, EN-06, OP-10, LO-05, RC-06, RC-10, RC-11, SV-02 |
| `tests/browser/recovery.spec.ts:140` | Empty lab previews, operates and exports a new flight at its own departure station | EN-02, OP-01, OP-04, LO-04, DO-04, GA-05, GA-11, AF-01, AF-02, AF-03, AF-05, AF-06, RC-12 |

### saas-story-audit.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/saas-story-audit.spec.ts:38` | training compares pinned current and synthetic times aircraft gates and counts without provider effects | TR-02, TR-03, TR-04 |
| `tests/browser/saas-story-audit.spec.ts:65` | switching customers clears the old form and preserves its original uncertain request | WA-09, RE-03 |
| `tests/browser/saas-story-audit.spec.ts:105` | reviewed scoped owners coexist and rollback creates a fresh generation with attributable retention | SO-12, SO-13, SO-14, SO-15, RE-04, RE-05, RE-06 |

### saas-workspaces.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/saas-workspaces.spec.ts:4` | staff manages an authorized workspace while the private departure remains available | EN-01, WA-01, WA-02, WA-03, WA-04, WA-05, WA-06, WA-07, WA-08, SO-02 |
| `tests/browser/saas-workspaces.spec.ts:68` | connected source retains an uncertain original request and fences cutover until confirmation | SO-01, SO-03, SO-04, SO-05, SO-06, SO-07, SO-08, SO-09, SO-10, SO-11, SO-13, SO-14, SO-15, RE-01, RE-02, RE-03 |
| `tests/browser/saas-workspaces.spec.ts:295` | training pins an imported flight and applies live changes only on an explicit facilitator request | TR-01, TR-02, TR-03, TR-04, TR-05 |
| `tests/browser/saas-workspaces.spec.ts:426` | workspace source panels support keyboard actions and narrow layouts | PF-06, OP-08, SO-01, SO-02, SO-03, SO-04, SO-05, SO-06, SO-07, SO-08, SO-09, SO-10, SO-11, RE-01 |
| `tests/browser/saas-workspaces.spec.ts:539` | an open source desk replaces its authorized view after another administrator narrows its grant | WA-09, SO-04, RE-03 |
| `tests/browser/saas-workspaces.spec.ts:839` | a source administrator recovers another closed workstation original result before cutover | RE-03, RE-04, SO-13, SO-14, SO-15 |

### station-board.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/station-board.spec.ts:155` | Station shows both gate movement directions and preserves applied results for invalid drafts | ST-01, ST-02, ST-03, ST-05, ST-09 |
| `tests/browser/station-board.spec.ts:240` | exact Station details preserve unsaved filters and permitted flight identity across navigation | ST-03, ST-09, ST-10, ST-12 |
| `tests/browser/station-board.spec.ts:334` | historical canceled, diverted and actual movements keep exact Gate history with physical action fences | GA-12, ST-06, ST-09, ST-10 |
| `tests/browser/station-board.spec.ts:398` | Station controls and dense tables remain reachable by keyboard at desktop and 320 pixels | PF-06, OP-08, ST-12 |
| `tests/browser/station-board.spec.ts:522` | returned replies retain newer draft intent and cannot overwrite a newer station query | ST-03, ST-07, ST-11 |
| `tests/browser/station-board.spec.ts:570` | no-run connected Station recovers an authorized airport after denial and reads unknown-zone observations | ST-01, ST-02, ST-05, ST-06, ST-08 |
| `tests/browser/station-board.spec.ts:629` | workspace and source replacement withdraw returned demo and old source replies; revoked access clears the board | WA-09, ST-01, ST-07, ST-08, ST-11 |
| `tests/browser/station-board.spec.ts:756` | withdrawing a connected employee workspace requires an explicit choice instead of the retained public-demo board | WA-09, ST-01, ST-11 |
| `tests/browser/station-board.spec.ts:830` | paged Station collections stay incomplete until every page returns and reject an obsolete returned page after source cutover | ST-07, ST-08, ST-11 |
| `tests/browser/station-board.spec.ts:916` | a returned workflow revalidation cannot navigate or register an old flight after workspace replacement | ST-09, ST-10, ST-11 |
| `tests/browser/station-board.spec.ts:964` | run reset immediately withdraws held Station facts and joins the replacement only through an explicit action | EN-06, ST-11 |
| `tests/browser/station-board.spec.ts:1042` | a destination-only emulator member reloads Station without a complete snapshot or an origin-filtered session membership | ST-01, ST-06, ST-08, ST-10 |
| `tests/browser/station-board.spec.ts:1231` | compact movement times preserve repeated-hour offsets, zero variance and adjacent station dates | ST-05 |
| `tests/browser/station-board.spec.ts:1278` | an applied station change keeps old result attribution while withdrawing its old flight actions | ST-03, ST-10, ST-11 |
| `tests/browser/station-board.spec.ts:1364` | returned board completion rejects current access changes without another refresh | WA-09, ST-07, ST-08, ST-11 |
| `tests/browser/station-board.spec.ts:1364` | returned board completion rejects current source changes without another refresh | WA-09, ST-07, ST-08, ST-11 |
| `tests/browser/station-board.spec.ts:1419` | returned exact detail completion rejects current access changes without another refresh | WA-09, ST-09, ST-11 |
| `tests/browser/station-board.spec.ts:1419` | returned exact detail completion rejects current source changes without another refresh | WA-09, ST-09, ST-11 |
| `tests/browser/station-board.spec.ts:1480` | returned workflow completion rechecks movement purpose before navigation or registration without another refresh | ST-09, ST-10, ST-11 |
| `tests/browser/station-board.spec.ts:1632` | returned cursor completion withdraws revoked facts without another refresh or premature completeness | WA-09, ST-07, ST-11 |

### station-connected.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/station-connected.spec.ts:92` | the same retained emulator client replaces sources through reviewed controls and receives later unlike backend observations | SO-04, SO-13, SO-14, SO-15, ST-01, ST-06, ST-08, ST-09, ST-11 |
| `tests/browser/station-connected.spec.ts:173` | a no-run client refreshes partial review admission and rejects delayed activation from an older capture | SO-13, SO-14, SO-15, ST-01, ST-06, ST-08, ST-11 |
| `tests/browser/station-connected.spec.ts:240` | a returned comparison stays withdrawn after admission values restore and after leaving its workspace | SO-13, SO-15, WA-09, ST-11 |

### transport-recovery.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/transport-recovery.spec.ts:6` | a repeated transaction and a missing transaction recover from a fresh snapshot without losing the seat draft | OP-10, LO-09, SV-02 |

### ui-controls.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/ui-controls.spec.ts:6` | the built platform entry applies shared styles to its visible labeled controls | PF-06, PF-07 |
| `tests/browser/ui-controls.spec.ts:32` | shared catalog controls support keyboard selection, trapped dialog focus and documented themes | PF-06, PF-07 |

### usability.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/usability.spec.ts:4` | keyboard servicing, modal focus and responsive workstation layouts remain usable | PF-06, OP-08, LO-07, LO-08, GA-06, RC-01 |

### ux-updates.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/ux-updates.spec.ts:14` | Gate controls and scanner remain reachable above collapsed scan history at each target size | OP-08, GA-01, GA-06, GA-08 |
| `tests/browser/ux-updates.spec.ts:52` | Home search and the active traveller, task, and manifest filters survive desk navigation | OP-02, OP-03, OP-06, OP-07, OP-08, LO-02, LO-11, GA-09 |
| `tests/browser/ux-updates.spec.ts:150` | workspace tasks keep invitation and source drafts independent and put failed actions beside their controls | WA-02, WA-07, WA-08, SO-11, RE-01, RE-03 |
| `tests/browser/ux-updates.spec.ts:247` | lost hold and virtual output replies recover inside the active task without creating another operation | LO-07, DO-03, RC-10 |
| `tests/browser/ux-updates.spec.ts:282` | keyboard tabs, scoped retrieval, and deliberate flight changes keep each operation target explicit | OP-02, OP-03, OP-05, OP-07, OP-08, GA-09 |
| `tests/browser/ux-updates.spec.ts:388` | Run controls keep real rejection and original-request recovery visible without covering the close action | RC-01, RC-03, RC-11, GA-05 |

### workstation-naming.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/workstation-naming.spec.ts:4` | portable client setup confirms a durable name across Home, Lobby, Gate and refresh | CN-01, CN-02, CN-03, CN-04, CN-15 |
| `tests/browser/workstation-naming.spec.ts:30` | two tabs share the profile label without replacing a newer unsaved draft | CN-09, CN-10, CN-14 |
| `tests/browser/workstation-naming.spec.ts:63` | a confirmed profile save remains confirmed when context refresh fails | CN-11 |
| `tests/browser/workstation-naming.spec.ts:94` | a held profile save and concurrent refresh preserve newer draft and original submitted intent | CN-09, CN-10, CN-11 |
| `tests/browser/workstation-naming.spec.ts:132` | a lost profile save reply recovers its original label without overwriting a newer draft | CN-10, CN-11 |
| `tests/browser/workstation-naming.spec.ts:190` | a tenant admin observing the selected run has no naming mutation controls | CN-01, CN-14 |
| `tests/browser/workstation-naming.spec.ts:221` | tenant admin maps fixed positions, reassigns a profile and moves a NOMAD across authorized stations | CN-04, CN-05, CN-06, CN-07, CN-08, CN-09 |
| `tests/browser/workstation-naming.spec.ts:288` | the first forget after fixed reassignment uses the current association revision without re-associating | CN-09, CN-12 |
| `tests/browser/workstation-naming.spec.ts:320` | a held fixed-profile receipt cannot reintroduce records omitted by newer same-workspace access | CN-14 |
| `tests/browser/workstation-naming.spec.ts:362` | a membership-only downgrade refreshes naming administration while a held fixed-profile reply retains readable records and operating grants | CN-10, CN-14 |
| `tests/browser/workstation-naming.spec.ts:419` | a failed first naming refresh after membership downgrade removes old administration controls and preserves held intent and newer draft | CN-10, CN-14 |
| `tests/browser/workstation-naming.spec.ts:474` | station-only narrowing and a failed first naming read hide the former read view despite older read and original replies | CN-10, CN-14 |
| `tests/browser/workstation-naming.spec.ts:553` | named portable and fixed Gate contexts retain critical controls and feedback at every target viewport | OP-08, GA-05, GA-08, CN-02 |
| `tests/browser/workstation-naming.spec.ts:606` | a lost registration reply recovers one durable profile after reload | CN-03, CN-11 |
| `tests/browser/workstation-naming.spec.ts:628` | mobile keyboard setup works and an observer cannot allocate a name | PF-06, CN-03, CN-04, CN-14 |
| `tests/browser/workstation-naming.spec.ts:656` | reset retains the client name and signout retains only a harmless reference | EN-04, CN-15 |
| `tests/browser/workstation-naming.spec.ts:687` | an explicit forget detaches only this browser and leaves the profile reserved | CN-12, CN-15 |
| `tests/browser/workstation-naming.spec.ts:732` | held association and forget replies cannot replace newer setup from another tab | CN-10, CN-12, CN-14 |
| `tests/browser/workstation-naming.spec.ts:791` | a held fresh command retains its submitted capture and is fenced after another tab replaces the profile | CN-16, CN-17 |
| `tests/browser/workstation-naming.spec.ts:829` | an imported-flight request lost before admission resends its original body and capture | TR-05, CN-16, CN-17 |
| `tests/browser/workstation-naming.spec.ts:865` | fixed setup reuses canonical mappings and distinguishes identical Gate and Lobby labels | CN-06, CN-07, CN-08 |
| `tests/browser/workstation-naming.spec.ts:920` | lost simulator reply recovers original attribution after profile replacement and keeps history and export immutable | RC-11, RC-12, LO-12, CN-16, CN-17 |

### workstation.spec.ts

| Baseline public story | Inspected story title | Feature IDs represented |
| --- | --- | --- |
| `tests/browser/workstation.spec.ts:4` | private Home search and reload are real, neutral, and isolated | EN-01, EN-05, OP-01, OP-02, OP-03, OP-04, OP-05 |
| `tests/browser/workstation.spec.ts:38` | two independent workstations perform the complete domestic departure through the UI | EN-01, EN-02, EN-03, OP-04, OP-06, OP-07, OP-09, LO-01, LO-03, LO-04, LO-06, LO-07, LO-08, LO-09, DO-01, DO-02, DO-04, DO-05, DO-06, GA-01, GA-02, GA-03, GA-04, GA-05, GA-06, GA-07, GA-09, GA-10, GA-11, RC-03, RC-05, RC-09, SV-01 |

## Migration risks and remaining proof work

1. **Identity and participant entry are different realms.** The old app creates participant sessions and can elevate one with the shared configured staff credential. The new app has a canonical named account with no implicit demo, staff, tenant, workspace or run access. Every legacy run creation/join/control/admin/scanner operation maps to a migrated named module or explicit migrated `/app/demo/*` module under the settled policy. Making the named product use `useDesk` unchanged would initialize legacy `/session` and quietly restore public-demo context. Preserve Visitor/shared Staff/invitation entry visibly in the selected demo realm, rather than dropping those developed features.
2. **Scanner is an independently reachable app.** Its current standalone page authenticates `/session` and legacy run HTTP/WebSocket paths. Product Gate cannot launch that old page and claim migrated auth parity. Preserve explicit pair/arm/pause/replacement, exact issuance and history in `/app/scanner`, but implement matching named or deliberately selected demo realm for both tabs and upgrades. Every navigation surface that leaves Boarding must establish the same pause fence.
3. **Parallel browser proof is required.** Existing legacy tests explicitly start `/`, call `/api/v1/session`, operate legacy HTTP paths, and inspect legacy CSS selectors. They remain important regressions. Migrated acceptance must drive `/app` and its public API with named accounts, separately inspect exact service records/provider effects, and cover the same recovery/context races. Reusing selectors or helper names alone is not parity.
4. **Thin page wrappers can conceal missed behavior.** Navigation caches, separate Lobby/Gate targets, old applied versus unsaved draft, manifest scroll offsets, original pending envelopes and nearby feedback are delivered features. They are easy to lose when replacing screens. Matrix OP-07/08, LO-05/11/12, RC-11, SO-15, CF-08/15, CN-10/14 and SC-14 explicitly bind them.
5. **Some reachable controls have only API-level targeted proof.** Field export, many of nine type widgets/null/unset, Next records, position/profile retirement and some exact capability combinations are present in current UI, while strongest per-case assertions are lower-level public API tests. The migrated suite should exercise their UI wiring rather than assume the codecs prove the buttons. Do not claim current browser coverage for a type solely because it is an option.
6. **Modern styling must retain dense operational usability.** Supported desktop/tablet390/320 widths, scan/stop control visibility, keyboard task tabs, field/form labels, modal focus and named table scroll are behavior requirements. New composite UI controls should be cataloged where shared. Keep domain seat maps/pass/scan state in feature components, not generic primitives.
7. **Authority must be checked after asynchronous work.** Browser request epochs protect intent; server current actor/grants/source/run facts protect access/effects. A held successful response can become stale before client installation; UI revocation probes and same-context refresh controls must both be retained. A module or rollout flag cannot substitute for tenant/resource permission.
8. **Source capability claims are narrower than a generic flight page.** Connected request gate changes, controlled Fields passenger parties, read-only partial/flat sources and synthetic Operations are different accepted paths. A common navigation module must use actual supported capabilities and current source owners, not assume every connection has complete passenger/boarding facts.
9. **Original naming capture spans all write entry points.** Simulator command, training apply, local field save, source gate, controlled party and paired scanner each have their own capture, original receipt and recovery. Preserving only the name strip loses accepted operational attribution behavior.
10. **Final acceptance must preserve source/requirements and original evidence.** The existing browser runner prepares production assets once per invocation and isolates added staff stories with fresh databases/providers. Migration should extend that grouping. Final independent Standards and Spec reviews should compare every matrix ID and all applicable transitions on a fixed current tree; count/fingerprint/integrity checks do not replace semantic review.

## Explicit non-migration scope

The following are not implemented features to invent under parity: standby accommodation, unboard/reboard, arbitrary airline workflow reversals, full ticket exchanges/payments, immigration/government clearance, biometrics, weight/balance, real airport hardware enrollment or certified peripheral protocols, kiosk/Curb/Bag Drop as new products, airline messaging protocol emulation, unrestricted employee directory, arbitrary customer objects/scripts/nested mapping/feature packs/action gates, real production airline transactions, actual licensed customer feeds without access/data-use acceptance, Worldstream integration, public hosting/publishing, billing/self-signup, OAuth/MFA/email recovery, PostgreSQL/multiple writers and remote microfrontends. The existing synthetic/independent-provider contracts remain supported. SaaS audit externally gated stories for actual per-passenger airline contract and multi-instance rollout remain external, even though the controlled-party implementation now demonstrates local per-item semantics.

## Suggested parity acceptance structure

Use exact source fixtures and shared semantics across two public clients: legacy and migrated. Do not compare random-generated IDs between independent runs; compare the reviewed fixture/preview or semantic identities and actual pinned records where identities are intentionally retained. Compare visible fields, permitted actions, results, original operation IDs/receipts, state/effect counts and unavailable states. Keep the following concrete journeys:

- Normal full departure with named owner plus independent invited agent, exact96/50 reconciliation, separate desk targets and live draft preservation.
- Core recovery, concurrent seat race, hold/output/boarding/add-flight/clock lost replies, refresh/reload and explicit run replacement.
- Empty lab with exact Add Flight review/commit, actual new origin and complete serving/boarding/closeout/export.
- Workspace/operator/member/grant/invitation flows, observer-only views and capability/station/membership changes during returned async completions.
- Controlled sources: approved preview/sync, unlike/partial replacement, healthy coexisting owners, strict current comparison/cutover/rollback, maintenance/rotation, original gate effect and another departed desk's admin reconciliation; independently inspect provider effects.
- Training import comparison/apply with synthetic passenger independence and zero provider writes.
- Customer definitions and one-time local captures/assignments in separate installations, typed/null/unset/late-field query/export, held permission draft and original save recovery, controlled partial party outcomes and pending mandatory-fact changes.
- Fixed/NOMAD setup, moving/reassignment/retirement/forget/recovery, two-tab drafts/authorization, immutable captured naming across every write path.
- Paired reader normal and four fault outcomes, frozen exact issuance/PDF417 bytes, live/older response races, lifecycle pause/arm/replacement, independent desks and real forced-process restart with original receipt recovery.
- Station exact read/handoff parity including destination-only, canceled/actual/partial/unknown-zone, DST/overnight and held board/detail/page/workflow/rollout completions.
- One current-source product image: both retained legacy and migrated entry/deep links/assets/404, actual named login/account/grants, public operations and scanner/source/field representatives, persisted exact records/cookies across forced/graceful restart, supported backup/restore and second-writer exclusion.

The settled policy keeps the legacy root as reference and retained-data compatibility. The migrated `/app/demo/*` entry preserves the old shared Staff, private Visitor and invitation use cases through shared new presentation and controllers. The named app remains explicitly granted and never adopts shared Staff credentials. Every currently demonstrated role and feature needs a migrated public proof in its selected realm; old-root reachability alone is not completion.
