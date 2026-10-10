# Workstation usability updates

The Radix platform is now the main app. Use the [current platform guide](ui-platform.md)
for entry and navigation. This guide retains earlier workflow details and
compatibility API examples. The [archive guide](../../legacy/README.md) owns
explicit comparison commands.

The workstation now keeps the active task ahead of supporting lists. Gate
controls stay above scan history. Lobby services replace the reservation
roster in the main panel. Workspace administration has focused destinations.
Navigation preserves the active traveller, service tab, search, and manifest
filters.

The user authorized these changes on 2026-10-05 after the
[workstation UX audit](../research/workstation-ux-audit-2026-10-05.md).
The existing work was saved locally in checkpoint `fe7d548`. The user confirmed
that a local Git commit was sufficient.

## Applied audit findings

| Finding | Delivered behavior |
| --- | --- |
| UX-01 Gate controls below history | Readiness and Start / Stop precede the scanner. The last result precedes lab samples and history. Recent attempts start collapsed and keep a bounded history. |
| UX-02 Mobile scanner after long lists | Boarding, Manifest, and Closeout are separate task views. Boarding opens the scanner surface on narrow screens. |
| UX-03 Distant rejected actions | Gate, closeout, seats, bags, documents, check-in recovery, and hold resolution show feedback beside the action. Stale desks explain recovery in the task panel. Known task outcomes use their local region. |
| UX-04 Clipped mobile counters | Four counters wrap their labels within available width. The narrow navigation moves to the bottom so the work area uses the screen width. |
| UX-05 Repeated large context | A compact flight/date/route/gate strip stays visible. Role and freshness stay in the header at all screen sizes. Run details, aircraft, capacity, and cutoff details expand explicitly. Ready Gate checks collapse to a count. Home opens directly into retrieval. |
| UX-06 Lobby services after unrelated content | Overview owns group selection and check-in. Seats, Bags, and History own the main panel. A compact traveller selector keeps each service target explicit. The seat map scrolls within a bounded region. Its action stays visible on narrow screens. |
| UX-07 Navigation resets work | Home retains query, filters, and results. Lobby and Gate retain separate active travellers. Lobby retains its group selection and service tab. Manifest filters and both scroll offsets survive navigation. Workspaces returns to the previous desk. Page positions are scoped to the flight or reservation. A new run clears the previous run's context. |
| UX-08 Misleading selection and readiness | Gate has no unused group checkboxes. Accepted travellers show Awaiting boarding. Current binding, time, crew readiness, and acknowledgement prerequisites explain unavailable boarding and closeout actions. |
| UX-09 One long administration page | Overview, Sources, Requests, Access, Audit, and Setup expose relevant tasks. Role permissions determine available destinations. Tenant changes reconcile the selected workspace with its authorized context. |
| UX-10 Inconsistent feedback | Source actions, credential forms, prepared-source forms, and reviewed activation have their own feedback. Access forms keep feedback near their actions. The Run controls heading and outcome share one sticky region, so feedback cannot cover Close. Request submission and original-result recovery show feedback beside their own controls. Reconciliation feedback identifies the request. |
| UX-11 Shared independent drafts | Invitations own their role, airline, station, and capability fields. Each source connection owns its credential reference. Tenant/workspace selectors wait for access and setup writes to finish. |
| UX-12 Incomplete tab semantics | Entry, reservation, Gate, and workspace tabs use labelled panels, one tab stop, arrow navigation, and Home / End keys. Modal recovery controls stay in the dialog's focus boundary. |
| UX-13 Ambiguous retrieval scope | Result type controls the visible result categories. Unsearched departures respect station and date. Editing the query, scope, or result type clears results from the previous search. Search fields wait for a pending response. Reservation lookup shows its authorized scope and omits unrelated flight filters. Flight-to-Lobby navigation asks the employee to choose a reservation. An empty run points staff facilitators to synthetic flight creation in Run controls. |
| UX-14 Raw source facts before summary | Observations show flight identity, scope, route, date, gate, observed time, source identity, and supplied record status first. Full source facts and provenance expand per record. Source previews appear beside the connection that produced them. |

## Completion evidence

The completion pass checked the original acceptance conditions against rendered
behavior and service outcomes. It corrected internal manifest position loss,
overlapping drawer feedback, task-level stale-state guidance, tenant selection,
role-specific destinations, source summary identity, and lower source-form
feedback. The original fourteen findings remain the scope of this work.
The final mobile check also corrected keyboard focus behind navigation. Page
position restoration runs before paint, so it cannot undo newly focused work.

The [UX regression stories](../../tests/browser/ux-updates.spec.ts) provide these
checks. The recovery and source stories provide independent operational checks.

| Finding | Acceptance evidence |
| --- | --- |
| UX-01 | Nine scans leave readiness, scanner, last result, and Stop above collapsed history. The history retains eight attempts. Scanner, result, and Stop bounds are checked at 1280 × 800 and three other viewport sizes. |
| UX-02 | Boarding opens the scanner at 1024px, 390px, and 320px widths. Scanner, last result, and Stop remain above mobile navigation. Manifest and Closeout have explicit destinations. Unconfirmed scan recovery precedes the locked scanner. |
| UX-03 | Early boarding explains its opening time beside Start. The [held reconnect story](../../tests/browser/fidelity-revalidation.spec.ts) verifies local stale-state guidance and disabled actions until replay completes. Seat collisions, rejected schedule changes, lost hold replies, and lost output replies use the actual service outcomes. |
| UX-04 | Four counter cells are present, fit their children, and remain within the viewport at 390px and 320px widths. Browser screenshots also show readable task actions. |
| UX-05 | At 390 × 844, 320 × 700, and 320 × 560, keyboard focus reaches seat 20B. A hit test proves the focused seat is not covered. The chosen-seat action stays above the bottom navigation. The flight/date/route/gate strip remains sticky. Role and freshness remain visible at desktop, tablet, and mobile widths, including after seat-map focus scrolls the page. |
| UX-06 | Both travellers receive seats and bags through the task's traveller selector. The Bags view stays selected for both bag submissions. The [complete departure story](../../tests/browser/workstation.spec.ts) independently verifies check-in, output, and final authority state. |
| UX-07 | Home query and result mode, the active traveller, service tab, one-person group selection, and manifest filters survive navigation. Gate → Workspaces → Return preserves Manifest with vertical offset 650px and horizontal offset 100px. Selecting Avery at Gate then returning to Lobby restores Noah in LAB100. Assigning 20B changes Noah's service record and leaves Avery's seat unchanged. Gate still restores Avery afterward. A different flight clears the old PNR and action target. Reset clears the old run's search. |
| UX-08 | Gate roster code omits checkboxes and labels accepted travellers Awaiting boarding. Lobby labels active identity separately from the group count. Early boarding and Closeout expose current prerequisites and disable unavailable actions. |
| UX-09 | Source and request stories use their destinations directly. The [connected observer story](../../tests/browser/saas-workspaces.spec.ts) verifies that Sources and Audit are absent and unsupported gate changes remain disabled. The authorized workspace details match the selected tenant. |
| UX-10 | Invalid credential rotation shows an alert in its own form. An out-of-scope prepared-source edit shows its alert beside Save even after expanding a long preview at 390px. Failed original-source lookup shows an alert beside its recovery control. Retry recovers the same operation ID with one total gate-change dispatch. At the bottom of Run controls, a real revision rejection and an unconfirmed request remain visible, with Close reachable. Recovery uses the original operation ID. |
| UX-11 | Grant role/station edits leave invitation role/station drafts unchanged. Editing one connection's credential leaves the other field untouched. The invitation preview and separate capability state remain explicit in the component. |
| UX-12 | Entry, Lobby, Gate, and workspace tabs exercise Home / End keys. Lobby and workspace tabs exercise arrow keys. Every tablist has one tab stop. Reservation tabs point to labelled panels. The [modal focus story](../../tests/browser/usability.spec.ts) verifies focus containment and return. |
| UX-13 | Reservation mode omits flight results, flight empty states, station, and date filters. Changing an unsearched departure date to 2030 removes the fixture departures. Switching from completed flight results to reservation mode shows recent reservations, rather than a false no-match state from the old response. Returning from a result preserves the query and mode. Clear search removes the query. A flight-level Lobby action opens a reservation picker. |
| UX-14 | Collapsed observations show the dated flight, route, gate, observed time, and source namespace. Opening details reveals full provenance. Source health and supported capabilities remain visible in Overview; unsupported actions retain their reasons. |

## Follow-up audit

The user requested another completion audit after commit `523fa8d` on
2026-10-05. The earlier implementation covered the layout changes, but its
checks missed four remaining states. This pass corrected them.

| Original finding | Remaining gap | Correction |
| --- | --- | --- |
| UX-05 | Desktop and tablet lost role or freshness while task content scrolled. | The compact brand region now retains both at every screen size. |
| UX-07, UX-08 | Selecting a Gate traveller replaced the Lobby target while its previous PNR stayed visible. | Each desk owns its active traveller. Lobby also validates that its target belongs to the visible PNR. Gate omits the unrelated Lobby PNR. |
| UX-13 | Changing departure scope left unrelated default flights visible. Switching result type reused the previous response. | Default departures apply station and date. Query and scope edits invalidate old results. Unsearched reservations are labelled Recent reservations. |
| UX-03, UX-10 | Original-source lookup errors appeared above the Requests forms. | Submission, original lookup, and reconciliation use feedback scoped to their controls. Lookup completion reports the recovered result locally. |

The copy review also completed the supplied source-status summary and clarified
the crew prerequisite. Source summaries use the current adapter's `status` or
`acceptanceStatus` fields when provided. Flight observations do not supply those
fields; the UI does not infer a servicing state. Gate reasons distinguish crew
readiness from the three employee acknowledgements. These are code findings;
the current synthetic flight generator starts with crew readiness confirmed.

Correcting departure filtering exposed a first-flight handoff in Empty lab.
Adding the first flight now adopts its actual departure station and date.
The existing Empty lab story verifies an ORD departure, boarding, closeout,
and export through that handoff. Adding later flights preserves existing
search context.

Browser checks reproduced the navigation and retrieval gaps in
`.scratch/workstation-ux-updates/reaudit-before.log`. A transport failure
reproduced the misplaced lookup error in `reaudit-request-before.log`.
The expanded regression stories check the corrected UI and actual service
records. No additional implementation item remains from the fourteen original
findings after the final acceptance run.

## Operational authority and reference use

The changes use the existing command, revision, original-request recovery, and
live-update interfaces. Passenger operations still use synthetic records.
Connected requests retain their original identity and source destination.
Readiness and closeout remain subject to the baseline's authoritative rules.

The [captured reference patterns](../research/workstation-ux-reference-patterns-2026-10-05.md)
informed retained identity, task grouping, and adjacent list/detail views.
The implementation keeps the Lab's neutral visual design. Reference screenshots
remain unchanged and local. Responsive behavior comes from the application's
own browser verification.

## Verification

The production build and type check pass. All 262 domain, service, client, API,
and system tests pass. All 26 browser acceptance stories pass. They cover the Normal
departure, Core recovery, two independent desks, observers, source ownership,
training, authorized view replacement, original request recovery, and cutover.

Six of these [usability regression stories](../../tests/browser/ux-updates.spec.ts)
check scan history growth, control placement, counter clipping, retained
navigation context and scroll offsets, keyboard panels, independent drafts,
retrieval scope, flight changes, and recovery of lost hold, virtual output, and
run-control replies. Browser checks compare actual authority state
with the completed UI actions. Added staff scenarios use fresh test services,
so sign-in throttles do not carry between stories.

The control-placement story performs nine scan attempts, then checks 1280 × 800,
1024 × 800, 390 × 844, and 320 × 700. The scanner, last result, and Stop boarding
fit above mobile navigation in the initial Boarding viewport. Counter labels fit inside
their cells. The existing responsive story also checks twelve visible manifest
rows at desktop widths. The navigation story verifies access to the first seat
row and the chosen-seat action at 390px and 320px widths, including a 560px
viewport height. It checks keyboard focus occlusion, then confirms that
reset clears the previous run's search context.

Fresh application screenshots and measurements are local in
`.scratch/workstation-ux-updates/evidence/`. Playwright keeps scenario screenshots
and traces in `test-results/` and reports in `playwright-report/`. These folders
remain excluded from Git.

The latest follow-up logs are `.scratch/workstation-ux-updates/reaudit-unit-tests.log`
and `.scratch/workstation-ux-updates/reaudit-browser-final.log`. The earlier
completion logs remain alongside them. The build and type check also run for
the browser cohorts.

This verification covers synthetic browser journeys. Representative employee
sessions remain useful for measuring task time and error rates. Long manifests,
history, and source evidence still scroll within their task regions.
