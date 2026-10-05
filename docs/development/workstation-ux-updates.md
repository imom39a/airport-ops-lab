# Workstation usability updates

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
| UX-01 Gate controls below history | Readiness and Start / Stop precede the scanner. Recent attempts start collapsed and keep a bounded history. |
| UX-02 Mobile scanner after long lists | Boarding, Manifest, and Closeout are separate task views. Boarding opens the scanner surface on narrow screens. |
| UX-03 Distant rejected actions | Gate, closeout, seats, bags, documents, check-in recovery, and hold resolution show feedback beside the action. Known task outcomes use their local region. |
| UX-04 Clipped mobile counters | Four counters wrap their labels within available width. The narrow navigation moves to the bottom so the work area uses the screen width. |
| UX-05 Repeated large context | A compact flight/date/route/gate strip stays visible. Aircraft, capacity, and cutoff details expand explicitly. Home opens directly into retrieval. |
| UX-06 Lobby services after unrelated content | Overview owns group selection and check-in. Seats, Bags, and History own the main panel. A compact traveller selector keeps each service target explicit. The seat map scrolls within a bounded region. Its action stays visible on narrow screens. |
| UX-07 Navigation resets work | Home retains query, filters, and results. Lobby retains the active traveller and service tab. Manifest filters survive navigation. Workspaces returns to the previous desk. A new run clears the previous run's context. |
| UX-08 Misleading selection and readiness | Gate has no unused group checkboxes. Accepted travellers show Awaiting boarding. Current binding, time, and acknowledgement prerequisites explain unavailable boarding and closeout actions. |
| UX-09 One long administration page | Overview, Sources, Requests, Access, Audit, and Setup expose relevant tasks. Demo workspaces show their applicable destinations. |
| UX-10 Inconsistent feedback | Source cards, access forms, and run controls keep feedback near the task. Request submission, original result, and reconciliation share the Requests destination. |
| UX-11 Shared independent drafts | Invitations own their role, airline, station, and capability fields. Each source connection owns its credential reference. Tenant/workspace selectors wait for access and setup writes to finish. |
| UX-12 Incomplete tab semantics | Entry, reservation, Gate, and workspace tabs use labelled panels, one tab stop, arrow navigation, and Home / End keys. Modal recovery controls stay in the dialog's focus boundary. |
| UX-13 Ambiguous retrieval scope | Result type controls the visible result categories. Reservation lookup shows its authorized scope and omits unrelated flight filters. Flight-to-Lobby navigation asks the employee to choose a reservation. An empty run points staff facilitators to synthetic flight creation in Run controls. |
| UX-14 Raw source facts before summary | Observations show flight identity, scope, route, date, gate, and observed time first. Full source facts and provenance expand per record. Source previews appear beside the connection that produced them. |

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
and system tests pass. All 24 browser acceptance stories pass. They cover the Normal
departure, Core recovery, two independent desks, observers, source ownership,
training, authorized view replacement, original request recovery, and cutover.

Four of these [usability regression stories](../../tests/browser/ux-updates.spec.ts)
check scan history growth, control placement, counter clipping, retained
navigation context, keyboard panels, independent drafts, and recovery of lost
hold and virtual output replies. Browser checks compare actual authority state
with the completed UI actions. Added staff scenarios use fresh test services,
so sign-in throttles do not carry between stories.

The control-placement story performs nine scan attempts, then checks 1280 × 800,
1024 × 800, 390 × 844, and 320 × 700. The scanner and Stop boarding fit above the
mobile navigation in the initial Boarding viewport. Counter labels fit inside
their cells. The existing responsive story also checks twelve visible manifest
rows at desktop widths. The navigation story verifies access to the first seat
row and the chosen-seat action at 390px and 320px widths, then confirms that
reset clears the previous run's search context.

Fresh application screenshots and measurements are local in
`.scratch/workstation-ux-updates/evidence/`. Playwright keeps scenario screenshots
and traces in `test-results/` and reports in `playwright-report/`. These folders
remain excluded from Git.

This verification covers synthetic browser journeys. Representative employee
sessions remain useful for measuring task time and error rates. Long manifests,
history, and source evidence still scroll within their task regions.
