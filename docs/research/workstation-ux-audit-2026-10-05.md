# Workstation UI and UX audit

The authorized implementation is recorded in [Workstation usability updates](../development/workstation-ux-updates.md). This audit preserves the original findings and evidence.


Date: 2026-10-05. Status: audit and design proposals. No UI changes approved by this document.

The workstation has a useful foundation. It names the dated flight, uses
synthetic records, separates acceptance from output, and gives scan attempts
durable outcomes. Its main usability problem is the arrangement of work.
Important actions sit below large summaries, lists, history, or administration
forms. Navigation also changes the user's working context unexpectedly.

The audit identifies fourteen findings: six high priority and eight medium
priority. Prioritize the Gate task layout, local feedback, and navigation
continuity.
Then reorganize passenger servicing and workspace administration. Visual
polish should follow those changes.

## Scope and evidence

I reviewed Entry, Home and search, Lobby Overview, Seats, Bags, History, virtual
boarding output, Gate, readiness, reconciliation, Run controls, Workspaces,
access forms, and connected-source administration. The browser review used a
fresh production build and an isolated temporary service with synthetic test
credentials. It did not use the developer's existing database.

The review combined three independent passes: live browser tasks, application
source inspection, and primary-source research. Browser viewports were
1440 × 900, 1280 × 800, 1024 × 800, and 390 × 844. The Normal departure started
paused at its fixture time. Source administration used a synthetic tenant and
the repository's controlled test provider.

Evidence labels in this document mean:

- **Observed:** reproduced in the running application and recorded locally.
- **Code:** established by the current component or stylesheet. User impact
  remains a usability inference where no live task reproduced it.
- **Proposal:** a design recommendation to validate. It is not a new approved
  business rule or a claim about the reference software.

The unchanged reference screenshots were inspected alongside their capture
text. The research pass inspected 079, 081, 082, 097, 128, 129, 131, 140, and
141. The [reference research](workstation-ux-reference-patterns-2026-10-05.md)
records the source patterns, official design guidance, and limitations.
The capture contains a 2024 knowledge-transfer document. The user's description
of the reference as production grade motivates the comparison; this audit
does not measure that software's employee performance. No source passenger
details or original images were copied into a new asset.

Confirmed project direction remains the [approved baseline](../specifications/airline-operations-baseline.md)
and [SaaS specification](../specifications/airline-operations-saas.md).
The proposals retain a neutral UI, synthetic demos, explicit roles, service
authority, and distinct connected observations. They introduce no integration
or deployment decision.

Local audit evidence is under `.scratch/ux-audit-2026-10-05/`, which remains
excluded from Git. Links below work in this checkout. If those local files are
removed, the measurements and reproduction steps in this report remain.

## Measured scrolling and task placement

These are measurements of specific captured states. They are not performance
benchmarks. Height alone is not a defect; the location of context and actions
determines its effect.

| Surface and state | Viewport | Document height | Relevant observation |
| --- | --- | --- | --- |
| Home, initial Normal run | 1440 × 900 | 980 px | Reservation results reach below the initial view. |
| Lobby Overview, first two-person PNR | 1440 × 900 | 900 px | The small reservation fits. Keep this as a useful baseline. |
| Lobby Seats, same PNR | 1440 × 900 | 1,461 px | Seat work starts at about y=615 after the roster and group action. |
| Gate, two-person selection retained | 1440 × 900 | 1,226 px | Start/Stop boarding sit around y=969. |
| Gate, same state | 1280 × 800 | 1,107 px | Start/Stop boarding sit around y=911. |
| Gate, same state | 390 × 844 | 2,305 px | Scanner sits around y=1,766; Start/Stop around y=2,179. |
| Connected workspace, no connection yet | 1440 × 900 | 3,035 px | Source administration starts around y=1,986. |
| Connected workspace with one source and completed preview | 1440 × 900 | 4,099 px | Request reconciliation starts around y=3,292; audit around y=4,015. |

Source: [layout measurements](../../.scratch/ux-audit-2026-10-05/measurements.json),
[capture runner](../../.scratch/ux-audit-2026-10-05/capture.mjs), and
[source administration capture](../../.scratch/ux-audit-2026-10-05/16-source-preview-full.png).
The source page coordinates were recorded by the runner after each capture.

## Prioritized findings

High means routine work or recovery becomes hard to find, context becomes
unreliable, or meaningful content is hidden. Medium means repeated friction,
ambiguity, or an inconsistent interaction. These are UX priorities, not an
incident severity classification.

### UX-01 · High · Gate controls move below scan history

**Observed.** At desktop sizes, Start/Stop boarding can be below the initial
view even before scanning. After eight attempts in a prepared Gate, readiness
moved from about y=655 to y=1,072 and Stop boarding from y=882 to y=1,299.
The scanner and its result sit above recent attempts, which sit above readiness
and mode controls. Continued use makes those controls harder to reach.

Evidence: [Gate top](../../.scratch/ux-audit-2026-10-05/07-gate-top.png),
[eight-attempt capture](../../.scratch/ux-audit-2026-10-05/20-gate-eight-attempts-full.png),
[growth measurements](../../.scratch/ux-audit-2026-10-05/scan-growth-findings.json),
and [Gate component](../../legacy/workstation/src/GateWorkspace.tsx), lines 327–423.

**Proposal.** Put mode, reader binding, readiness, and Start/Stop before the
scanner. Keep the last result next to the input. Put recent attempts in a
bounded history region or a separate view. Show a compact readiness summary
after acknowledgement. Keep unresolved prerequisites visible.

**Acceptance.** After eight attempts, scanner, last result, mode, and Stop
boarding remain in the same reachable region at 1280 × 800. History growth
must not displace them.

### UX-02 · High · Responsive Gate puts scanning after the entire manifest

**Observed and code.** At widths of 1050 px or less, the desk becomes one
column. The manifest and reconciliation precede the scanner inspector. The
manifest still has its own 510 px vertical scrolling area. At 390 px, the
scanner was at y=1,766. Focus scanner jumped the page by 1,359 px and removed
flight context from view. A 1024 px review also put the scanner below y=1,500
in the state containing an error notice.

Evidence: [mobile top](../../.scratch/ux-audit-2026-10-05/11-gate-mobile-top.png),
[scanner jump](../../.scratch/ux-audit-2026-10-05/12-gate-mobile-scanner.png),
[interaction measurements](../../.scratch/ux-audit-2026-10-05/interaction-findings.json),
[App](../../legacy/workstation/src/App.tsx), lines 476–667, and
[styles](../../legacy/workstation/src/styles.css), lines 1246–1270.

**Proposal.** Use task-specific responsive order. Gate should open to a compact
readiness and scanning surface. Provide Manifest, Scan, and Closeout views on
narrow screens. Retain compact flight identity in each. Avoid stacking all
three tasks into one long page. Keep table scrolling local when the table
needs two dimensions.

**Acceptance.** At 1024 × 800 and 390 × 844, the user can reach the scan input
without first passing the manifest and closeout content. Start/Stop and the
result remain available while scanning.

### UX-03 · High · A rejected action can explain itself outside the viewport

**Observed.** Start boarding was enabled at 13:15 while the boarding window
opened at 13:30. The service correctly rejected the request with
`BOARDING_WINDOW_CLOSED`. Its explanation appeared in the page-level notice
above the scrolled view: its top was approximately −228 px. The user could
see the button but not the reason it failed.

Evidence: [rejected action capture](../../.scratch/ux-audit-2026-10-05/18-gate-rejected-action.png),
[recorded response and notice position](../../.scratch/ux-audit-2026-10-05/interaction-findings.json),
[Gate action conditions](../../legacy/workstation/src/GateWorkspace.tsx), lines 389–423,
and [global notice](../../legacy/workstation/src/App.tsx), lines 377–408.

**Proposal.** Explain known prerequisites beside the action before submission:
for example, “Boarding opens at 13:30 EDT” and a count of missing readiness
checks. Keep authoritative rejection and recovery feedback in the originating
task panel. Use the global notice for run-wide freshness or recovery. Preserve
service validation; the UI explanation must not become command authority.

**Acceptance.** An early Start attempt, missing readiness, stale state, and an
unknown result each show a visible reason and next step beside the relevant
control, without requiring a scroll to the page top.

### UX-04 · High · Mobile counters clip even though the page passes overflow checks

**Observed.** At 390 px, the metric strip had 310 px of usable width and 337 px
of content. Its hidden overflow clipped the Seats assigned value and label.
The roster was also 530 px wide inside a 310 px table region. The latter is
an intentional horizontal table scroll; clipped summary text is a separate
problem. The fixed rail also leaves little width for task labels.

Evidence: [mobile capture](../../.scratch/ux-audit-2026-10-05/11-gate-mobile-top.png),
[metric widths](../../.scratch/ux-audit-2026-10-05/interaction-findings.json),
and [metric styles](../../legacy/workstation/src/styles.css).

**Proposal.** Show only the counters needed by the current task. Let them wrap
or use a compact text summary. Reconsider the permanent narrow-screen rail.
Keep essential identifiers and actions readable. Contain table overflow in
the table; do not solve summary overflow by hiding values.

**Acceptance.** At 390 px and a 320 CSS pixel reflow view, every displayed
counter and action label remains readable. Check child clipping as well as
document overflow.

### UX-05 · Medium · Repeated context consumes space and disappears when needed

**Observed.** At 1440 × 900, the desk begins at y=316 after the topbar, flight
context, title and explanation, and five metrics. On mobile it begins around
y=578. Only the topbar remains sticky. After scrolling to select seat 20A,
flight context was at y=−505 on desktop and y=−1,194 on mobile.

Evidence: [Seats top](../../.scratch/ux-audit-2026-10-05/04-lobby-seats-top.png),
[selected seat](../../.scratch/ux-audit-2026-10-05/17-selected-seat-bottom.png),
[layout measurements](../../.scratch/ux-audit-2026-10-05/measurements.json), and
[styles](../../legacy/workstation/src/styles.css), lines 159–170 and 267–322.

**Proposal.** Keep one compact context strip containing flight/date, route,
gate, mode, and freshness. Add PNR and active traveller for servicing.
Progressively disclose fuller timing and summary details. Reserve expanded
headings and descriptive help for entry, onboarding, or an explicit help view.
Account for sticky layers when restoring keyboard focus.

**Acceptance.** The user can verify the operation's target while selecting a
seat, scanning, or reviewing a blocker. Compact headers must not obscure the
focused control at smaller heights or high zoom.

### UX-06 · High · Lobby tabs append work below the same roster and group action

**Observed and code.** Seats, Bags, and History sit after the roster, group
check-in action, and any party results. For a two-person PNR, Seats produced
a 1,461 px desktop page. At mobile size, selecting seat 20A left Assign 20A
about 332 px above the viewport. On desktop that action remained visible in
this small-PNR capture, so the evidence does not establish a universal
desktop action-visibility failure. Output and reprint live in the separate
traveller inspector.

Evidence: [Seats layout](../../.scratch/ux-audit-2026-10-05/04-lobby-seats-full.png),
[mobile seat selection](../../.scratch/ux-audit-2026-10-05/21-mobile-selected-seat.png),
[mobile coordinates](../../.scratch/ux-audit-2026-10-05/scan-growth-findings.json),
and [App](../../legacy/workstation/src/App.tsx), lines 509–577 and 654–658.

**Proposal.** Let the selected service own the main work surface. Keep a compact
traveller selector, then show the active task and its action together. Put
group check-in on Overview or in a contextual group-action bar. Keep the seat
assignment target and chosen seat visible. Bring output status and reprint
close to check-in completion without merging those distinct business states.

**Acceptance.** Complete seating and bags for both travellers without returning
through unrelated task content. At mobile size, the chosen seat, target
traveller, and Assign action must be reachable together.

### UX-07 · Medium · Navigation silently resets the working context

**Observed.** After selecting Noah Rios on Bags, navigating Gate → Lobby
returned to Maya Rios on Overview. Workspaces → Return to current desk returned
to Home. Returning to Home also cleared the previous search query. Opening
Lobby from a flight selects its first reservation rather than a reservation
chosen by the user.

Evidence: [interaction findings](../../.scratch/ux-audit-2026-10-05/interaction-findings.json),
[navigation and PNR selection](../../legacy/workstation/src/App.tsx), lines 141–199
and 262–277, and [Home local search state](../../legacy/workstation/src/HomeScreen.tsx),
lines 26–39.

**Proposal.** Retain screen, service tab, active traveller, pending group
selection, search state, and list position within the current run and flight.
Return to the exact operational surface after administration or access tasks.
Let a flight-level Lobby action open an explicit reservation list. Reset
invalid context only when the user deliberately changes flight or run.

**Acceptance.** Gate → Workspaces → Return restores Gate. Lobby → Gate → Lobby
restores the same valid PNR, traveller, service, and list position. A deliberate
new flight must never retain an unrelated action target.

### UX-08 · Medium · Active traveller, group selection, and boarding status are ambiguous

**Observed and code.** Gate retained two checkboxes selected from Lobby, but it
has no visible bulk action for that selection. The highlighted active row and
checkbox set represent different targets. Its Boarding column says `READY`
for an accepted passenger without establishing the flight, time, hold, or
reader prerequisites.

Evidence: [Gate capture](../../.scratch/ux-audit-2026-10-05/07-gate-top.png),
[recorded selected count](../../.scratch/ux-audit-2026-10-05/interaction-findings.json),
and [Roster](../../legacy/workstation/src/PassengerWorkspace.tsx), lines 83–140.

**Proposal.** Use row activation for the Gate inspector. Show checkboxes only
where a supported group action exists. In Lobby, label “Active traveller”
separately from “2 selected for check-in.” Use factual boarding labels such
as “Awaiting boarding” for accepted passengers; calculate a stronger readiness
claim only from its actual prerequisites.

**Acceptance.** Every selection has a visible purpose. The action's target is
clear before submission. Acceptance does not imply full boarding readiness.

### UX-09 · High · Workspace administration is one long page of unrelated tasks

**Observed.** Tenant provisioning, workspace creation, grants, invitations,
and joining precede source health and source administration. In a connected
workspace, source administration began at y=1,986. With one connection and
preview, the page reached 4,099 px. Requests and audit were below the preview.

Evidence: [staff workspace top](../../.scratch/ux-audit-2026-10-05/14-workspaces-staff-top.png),
[full source page](../../.scratch/ux-audit-2026-10-05/16-source-preview-full.png),
[WorkspaceAdmin](../../legacy/workstation/src/WorkspaceAdmin.tsx), lines 196–515,
and [Sources](../../legacy/workstation/src/WorkspaceSources.tsx), lines 508–924.

**Proposal.** Keep the selected tenant/workspace in a shared compact shell.
Provide Overview, Sources, Requests, Access, and Audit destinations. Overview
should prioritize health and unresolved work. Reach Create tenant and Create
workspace through focused forms. Give a source its own details and preview
surface. Show only destinations permitted for the current role.

**Acceptance.** For an existing workspace, source health, pending requests, and
the selected source's routine actions are reachable without scrolling through
provisioning or access forms. Keep connected check-in restrictions explicit.

### UX-10 · Medium · Equivalent tasks place feedback in different locations

**Code, with a live Gate example in UX-03.** Workspace messages sit above all
administration forms. Source messages sit above the connection list while
request recovery occurs later. Run controls put the last receipt near the
drawer bottom after staff tools. The operational error notice is outside that
drawer. Lobby, by contrast, already has per-person party results.

Evidence: [WorkspaceAdmin](../../legacy/workstation/src/WorkspaceAdmin.tsx), lines 120–129,
[Sources](../../legacy/workstation/src/WorkspaceSources.tsx), lines 592–595 and 795–820,
[RunControls](../../legacy/workstation/src/RunControls.tsx), lines 425–435,
and [App](../../legacy/workstation/src/App.tsx), lines 377–408 and 539–558.

**Proposal.** Use a common feedback pattern: target, pending state, outcome,
reason, and recovery beside the originating action. Keep durable unknown
outcomes visible until reconciled. Use global feedback for genuinely global
state. Keep the drawer's active task and its outcome together. Use distinct
treatment for completion, warning, and failure.

**Acceptance.** Trigger an error from a lower form and from Run controls.
Its result and recovery must be visible inside that task surface. Do not rely
on a transient toast or automatic scrolling alone.

### UX-11 · Medium · Separate forms share draft state unexpectedly

**Code.** Grant editing and workspace invitations share `grantRole`. The
invitation also inherits grant airline, station, and capability draft fields.
Changing one form can change another form's submitted permissions or values.
Connection cards share one credential-reference draft.

Evidence: [WorkspaceAdmin](../../legacy/workstation/src/WorkspaceAdmin.tsx), lines 43,
349–352, 423–454, and [Sources](../../legacy/workstation/src/WorkspaceSources.tsx),
lines 70 and 727–732. This pass did not submit a changed invitation or credential.

**Proposal.** Give each form independent drafts. Show the complete invitation
permission summary beside Create. Scope credential input to the selected
connection. If reusing another form's values is intentional, make it an explicit
Copy action with a visible summary.

**Acceptance.** Editing a grant does not silently alter an invitation.
Editing one source's credential reference does not change another card.

### UX-12 · Medium · Service tabs lack the keyboard behavior they advertise

**Observed and code.** Lobby declares an ARIA tablist. ArrowRight on Overview
did not move focus or selection. All four tabs had `tabIndex=0`, and there was
no associated tabpanel. Entry's visually similar tabs use ordinary buttons.
Existing Enter paths and dialog focus handling are useful and should remain.

Evidence: [keyboard probe](../../.scratch/ux-audit-2026-10-05/interaction-findings.json),
[Lobby tabs](../../legacy/workstation/src/App.tsx), lines 491–507,
and [Entry tabs](../../legacy/workstation/src/Entry.tsx), lines 39–52.

**Proposal.** Use one tab component with associated panels and the expected
keyboard behavior. Keep native tables until a measured need justifies the
additional focus management of an ARIA grid. Validate reflow, focus visibility,
and meaningful live feedback after the layout changes.

Guidance: [W3C tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)
and [keyboard guidance](https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html).
This is a targeted finding, not a complete WCAG conformance audit.

### UX-13 · Medium · Search mixes categories and loses the searcher's place

**Code, with query loss observed in UX-07.** Flight and reservation sections
always render, including irrelevant empty states for a single-category search.
Station/date constrain flights while reservations use a wider scope. Help
explains that distinction, but the controls still invite a common-scope mental
model. There is no explicit Clear search action.

Evidence: [Home search and results](../../legacy/workstation/src/HomeScreen.tsx),
lines 26–39, 97–113, and 185–244.

**Proposal.** Provide explicit Flight and Reservation/Passenger modes with
mode-specific filters and results. Retain an All mode if it serves a real
retrieval task. Show the applied scope next to results. Preserve the query
and filters after opening a record, and provide Clear search.

**Acceptance.** A reservation-only search does not display a misleading flight
empty state. Returning from a result restores the same query and result set.

### UX-14 · Medium · Source records expose raw detail before a usable summary

**Code.** Source observations show raw fields and multiple provenance values
inside a table with a 750 px minimum width. That serves inspection but makes
routine operational comparison harder on small screens.

Evidence: [source records](../../legacy/workstation/src/WorkspaceSources.tsx),
lines 996–1065, and [source table styles](../../legacy/workstation/src/styles.css),
lines 1761–1763.

**Proposal.** Lead with the record's useful summary: dated flight, route, gate,
state, source, and freshness. Open provenance, relationships, and raw fields
in a record detail surface. Preserve explicit observation versus synthetic
authority labels. Keep unsupported actions visibly unavailable with a reason.

**Acceptance.** A user can identify the current flight, source freshness, and
available actions before opening technical details. Provenance remains
accessible for verification and audit.

## Proposed screen structure

These are original adaptations of observed workflow structure. They do not
copy the reference branding, exact tabs, small typography, or decorative
aircraft background.

| Surface | Proposed structure | Reference inspiration |
| --- | --- | --- |
| Shared operational shell | Compact station/desk and flight/date/route/gate/mode context. Role and freshness stay visible. Full details expand explicitly. | [081](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/081.jpg) groups record identity and servicing. [131](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/131.jpg) groups flight context and work list. |
| Home | Prominent retrieval mode, relevant filters, one result region, and compact recent work. Navigation actions use neutral emphasis. | [079](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/079.jpg) centralizes retrieval. |
| Lobby | Compact traveller selector. The active service owns the main panel. Active traveller and group selection are distinct. Task action and outcome share a region. | [081](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/081.jpg) and [082](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/082.jpg) preserve record context and attach blockers to people. |
| Gate desktop | Compact readiness/mode region. Manifest beside scanner and last result. Recent attempts have a bounded region. Closeout is a distinct task view. | [129](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/129.jpg) makes next tasks explicit. [131](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/131.jpg) uses an adjacent list/detail structure. |
| Gate narrow screen | Scan view first, with mode/readiness and last outcome. Manifest and Closeout are explicit destinations. Context survives each transition. | Design proposal based on the measured task order; still captures do not prove responsive behavior. |
| Closeout | Blocker counts, filtered actionable lists, and a visible Close out action with current prerequisite reasons. Preserve the service's passenger-processing closeout scope. | The source separates readiness/audit and boarding in [pages 78–79](../../context/source-captures/knowledge-transfer-2026-10-04/pages/078.txt). Exact Lab closeout behavior belongs to the baseline. |
| Workspace administration | Shared tenant/workspace selector. Separate Overview, Sources, Requests, Access, and Audit. Provisioning is a focused task. | Design proposal from the current page's task inventory. The airline captures do not establish tenant/source administration. |

Use a clear action hierarchy. One primary operation belongs to the active
task. Navigation, secondary actions, and destructive reset have different
emphasis. Keep normal roster rows readable at the baseline's 36–40 px target.
Do not recover space through smaller essential text.
[Carbon table guidance](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines)
and [button guidance](https://www.carbondesignsystem.com/building-blocks/core/components/button/guidelines)
support these proposals. [SAP Fiori dynamic-page guidance](https://www.sap.com/design-system/fiori-design-web/v1-151/page-types/page-layouts/dynamic-page-layout)
supports compact retained identity with explicitly expanded details.

Do not try to make every surface fit without scrolling. A manifest, history,
or preview can legitimately be long. Keep context, the active task, and its
outcome available while those datasets scroll. Two bounded desktop panes may
be useful; avoid a page scroll wrapped around tall cards and a second tall
table scroll when the task itself sits below both.

## Delivery proposal

| Order | Package | Findings | Reviewable outcome |
| --- | --- | --- | --- |
| First | Gate task layout and action feedback | UX-01, 02, 03, 04, 08 | Stable readiness/scanner/result region; reachable Stop; narrow-screen Scan view; truthful labels; local rejection reasons. |
| Second | Navigation and shared context | UX-05, 07, 12, 13 | Compact identity strip; return restores work; consistent tabs; retained search. |
| Third | Passenger servicing layout | UX-06, 08 | Service panel replaces unrelated content; explicit action target; selected-seat action reachable; group feedback remains per person. |
| Fourth | Workspace task separation | UX-09, 10, 11, 14 | Sources and requests visible without setup forms; independent drafts; local feedback; summary before provenance. |

Build a small layout study first. Test the same synthetic tasks against current
and proposed layouts. Record scroll travel, navigation steps, mistakes in
identifying the action target, and whether the user sees the outcome. Timing
measurements need representative users and repeated tasks; this audit does
not invent efficiency percentages or person-day estimates.

## Verification and limits

The current production build passed type checking and bundling. Custom browser
probes captured the surfaces and reproduced navigation resets, early boarding
rejection, hidden feedback, eight-attempt growth, mobile clipping, seat-action
distance, and missing tab arrow behavior. No broad regression suite was run
for this documentation-only audit.

The existing [usability test](../../tests/browser/usability.spec.ts) checks
keyboard activation, modal focus, document overflow, twelve visible Gate rows
at desktop widths, and scanner focus. Those checks are valuable. They do not
prove that readiness, Stop boarding, mobile counters, or action feedback stay
visible. Passing document overflow also misses child content clipped by
`overflow: hidden`.

For implementation acceptance, add checks for the high-priority behaviors
above. Review the Normal and Core recovery journeys with real task completion,
partial party results, holds, output/reprint, gate change and reader rebinding,
unknown outcomes, and closeout blockers. Include an observer and a facilitator.
Retain authoritative outcomes, revision guards, and live recovery behavior.

This is an expert UX audit supported by browser evidence. It is not a moderated
employee study, a complete accessibility audit, or verification of every source
integration. High zoom, long reservation groups, multiple connection cards,
and real employee performance need a subsequent validation pass. The interactive
proposal shown with this audit illustrates layout only; it does not implement
the application's command, event, recovery, or permission contracts.
