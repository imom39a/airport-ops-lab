# Workstation UX reference patterns

Date: 2026-10-05. Status: research for the UI and UX audit.

The strongest lesson from the captured reference is continuity of operational
context. Passenger servicing and Gate work combine identity, current state,
selection, and the next action in one workspace. Use that structure to reduce
travel between sections. Keep the Lab's visual treatment original.

This note separates observed source patterns, usability inferences, and design
proposals. It does not evaluate the current application. The accompanying audit
must confirm each current issue in the browser or application source.

## Evidence and limits

I read [README](../../README.md), the capture's
[START-HERE](../../context/source-captures/knowledge-transfer-2026-10-04/START-HERE.txt),
[manifest](../../context/source-captures/knowledge-transfer-2026-10-04/manifest.json),
and relevant sections of
[the extracted text](../../context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt).
I inspected unchanged local screenshots 079, 081, 082, 097, 128, 129, 131,
140, and 141. The manifest identifies the source as a 2024 knowledge-transfer
document. Its October 2026 capture date does not establish a current deployed
version. Screenshots contain image content absent from the extracted text.

Still images show arrangement and labels. They do not establish sticky
behavior, scroll persistence, keyboard support, response time, or employee
performance. The document viewer's scrollbars do not prove application scrolling.
The user describes the reference software as production grade. This audit uses
it as inspiration; it has no independent task-performance evidence for that
software. Images remain local and unchanged. No passenger details are transcribed.

The [approved baseline](../specifications/airline-operations-baseline.md)
already requires a neutral UI, synthetic records, persistent operational
context, preserved traveller selection, actionable recovery, and keyboard paths.
Its 36–40 px roster rows and twelve visible passengers are design targets,
not measurements of the captured interface.

## What the captured reference actually shows

| Evidence | Observed source pattern | Usability inference | Proposed adaptation |
| --- | --- | --- | --- |
| [079](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/079.jpg), [page 44](../../context/source-captures/knowledge-transfer-2026-10-04/pages/044.txt) | A search dialog has category tabs and one prominent input. Customer and flight retrieval share a category. The text describes a query pattern. | Central retrieval can shorten navigation. Implicit query grammar may need training. | Make Flight and Reservation modes explicit. Keep the date and station filters close to flight search. Show examples beside the input. |
| [081](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/081.jpg), [page 45](../../context/source-captures/knowledge-transfer-2026-10-04/pages/045.txt) | PNR identity, dated flight, route, timing, and cutoff appear above service tabs. Passenger checkboxes sit inside that record context. | A stable identity region helps employees verify the object and people affected by an action. | Retain a compact reservation header. Keep a visible selection count and target flight beside group actions. |
| [082](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/082.jpg), [page 46](../../context/source-captures/knowledge-transfer-2026-10-04/pages/046.txt) | Alerts attach to individual travellers. Service tabs depend on selection. The source explains why check-in is disabled. | A blocker is easier to resolve when the affected person and service are identifiable. A hidden alert menu still adds discovery work. | Put the blocking reason and its direct recovery link beside the affected row and action. Preserve selections across service tabs. |
| [097](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/097.jpg), [page 54](../../context/source-captures/knowledge-transfer-2026-10-04/pages/054.txt) | Individual bag representations expose weight, tag identity, and small status indicators. A focused dialog requests an operational acknowledgement. | Bag identity and movement need clear per-item state. Small icon codes depend on learned meaning. | Use compact bag rows with plain acceptance, loading, and output labels. Keep reprint distinct from accepting another bag. |
| [128](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/128.jpg), [129](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/129.jpg), [page 71](../../context/source-captures/knowledge-transfer-2026-10-04/pages/071.txt) | Gate combines flight context and a next-task menu. The task list overlays the flight scene. | Task sequencing is useful. An overlay can hide other information during work. | Use a compact readiness summary and an adjacent task panel. Link unresolved tasks directly to the appropriate action. |
| [131](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/131.jpg), [page 73](../../context/source-captures/knowledge-transfer-2026-10-04/pages/073.txt) | A passenger table sits below flight context, category tabs, and compact cabin/count summaries. An adjacent region shows additional context and an unavailable-state message. | A list and detail region can support scan, compare, and act without leaving the flight. Very dense symbols need careful interpretation. | Give the roster most of the width. Keep the active passenger inspector next to it at desktop sizes. Use explicit text for operational states. |
| [140](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/140.jpg), [141](../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/141.jpg), [pages 78](../../context/source-captures/knowledge-transfer-2026-10-04/pages/078.txt) and [79](../../context/source-captures/knowledge-transfer-2026-10-04/pages/079.txt) | The source separates audit from boarding. A device diagnostic dialog reports connection and reader status with technical fields. | A scan attempt needs an outcome distinct from committed boarding. Device problems need a clear operational interpretation. | Keep the last scan result visible beside the scan input. Show reader binding and readiness in employee language. Put connection internals in expandable diagnostics. |

Do not reproduce the captured branding, aircraft background, icon shorthand,
tiny type, or tab layout mechanically. The evidence supports the hierarchy of
the work, not the exact surface treatment.

## Primary-source design guidance

Sources below were checked on 2026-10-05. They inform proposed patterns. They
are not airline operating policy or proof that the Lab currently violates a
standard. W3C Understanding documents explain success criteria; the linked
criteria remain the normative requirements.

### Persistent context and scrolling

SAP's dynamic-page guidance keeps the title visible when expanded header
content collapses. It treats full-height desktop tables as a special case:
header expansion uses an explicit control rather than page-scroll snapping.
It also limits pinning where a header consumes too much screen space.
[SAP Fiori dynamic page](https://www.sap.com/design-system/fiori-design-web/v1-151/page-types/page-layouts/dynamic-page-layout)

**Proposal:** Use one compact context strip for station, workstation, dated
flight, gate, mode, and freshness. Let the main roster or service panel own the
work area. Keep its header and action region visible. Avoid placing a long
page, a long card, and a long table inside three nested vertical scroll regions.
If two desktop panes scroll independently, give each a visible boundary and
keep the selected person apparent. This is a design choice to test, not a rule
that every screen must fit without scrolling.

### Dense tables and selection

Carbon places search, filters, and table-wide actions in the table toolbar.
It supports 32 px compact and 40 px default rows, consistent sizing, selectable
rows, progressive disclosure, and a batch-action bar after selection. It
advises giving dense tables substantial width.
[Carbon data table](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines)

**Proposal:** Begin at the baseline's 36–40 px roster target. Keep the essential
columns visible: passenger, seat, acceptance, boarding, hold, and bags. Move
secondary detail into the inspector. Separate the active person used for seat
assignment from the checkbox set used for group check-in. Show the exact
target count before a group action. Retain pending selections after partial
success. Add sorting and a local search field where they serve real tasks.
Choose bounded scrolling or pagination by roster size and task; neither alone
fixes a poorly placed action panel.

### Action hierarchy

Carbon differentiates the principal action from lower-emphasis actions and
uses danger treatment for destructive actions. Button labels describe the
result of activation.
[Carbon buttons](https://www.carbondesignsystem.com/building-blocks/core/components/button/guidelines)

**Proposal:** Give each active task one obvious next action. Label actions
with the operation and target, such as `Check in 2 passengers`, `Assign 20A`,
or `Reprint bag tag`. Put reset, export, and facilitator tools in a separate
run-control surface. Distinguish navigating to another workspace from committing
an operation. Explain disabled actions near the control.

### Feedback and accessibility

WCAG requires status messages to be programmatically available without taking
focus. It also requires an additional visual means when color conveys meaning.
[W3C status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html),
[W3C use of color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)

**Proposal:** Keep durable task feedback beside the action: recording,
completed, review required, wrong flight, already boarded, or output failed.
Use words and icons as well as color. Keep acceptance, document issuance,
output delivery, and bag loading separate. Announce meaningful outcomes with
appropriate live-region semantics. Do not announce every background roster
change or move scanner focus during live updates.

W3C recommends native HTML tables for ordinary tabular content. Interactive
controls inside a table each enter the Tab sequence. An ARIA grid offers a
shorter sequence but requires deliberate focus management and directional-key
navigation. WCAG requires functionality to work with a keyboard.
[W3C table pattern](https://www.w3.org/WAI/ARIA/apg/patterns/table/),
[W3C grid pattern](https://www.w3.org/WAI/ARIA/apg/patterns/grid/),
[W3C keyboard](https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html)

**Proposal:** Keep native tables initially. Add an ARIA grid only if measured
keyboard travel justifies its complexity. Provide labeled selection controls,
sort state, visible focus, Enter for search and scanning, and focus restoration
after dialogs. If service navigation uses true tabs, implement the
[W3C tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/), including
arrow-key navigation and associated panels.

WCAG's reflow criterion generally avoids two-dimensional scrolling at 320 CSS
pixels, with exceptions for content such as data tables. Sticky layers must
not entirely hide the focused component. Pointer targets generally need at
least 24 × 24 CSS pixels or applicable spacing/other exceptions.
[W3C reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html),
[W3C focus not obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html),
[W3C target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)

**Proposal:** At narrow widths and high zoom, collapse the inspector into a
dedicated detail view or place it below the roster. Compact the persistent
context strip. Keep table horizontal overflow local to the table. Use scroll
padding and test focused rows beneath sticky headers and footers. Preserve
readable type and usable controls when increasing density.

## Review questions and proposed acceptance checks

These checks are proposals for the next design pass. They do not replace
operational acceptance in the approved specification.

| Question | Observable check |
| --- | --- |
| Can the employee act without repeatedly losing context? | At 1440 × 900 and 1280 × 800, identity, selection count, task feedback, and the current primary action remain available during roster work. Record actual scroll travel for each task. |
| Can the employee find an exception quickly? | A hold, failed output, or unboarded accepted passenger has a direct link to the affected record and recovery action. Count navigation steps and compare the same synthetic task before and after. |
| Is selection predictable? | Change service tabs, filter the roster, receive live updates, and complete a partial group action. Verify the active person and pending selection set stay understandable. |
| Does the same action look and behave consistently? | Compare Lobby, Gate, bags, output, and source administration. Use the same emphasis, target labels, pending state, completion state, and error placement for equivalent actions. |
| Can keyboard users finish the task? | Complete search, selection, seating, check-in, hold resolution, reprint, readiness, and scan submission with a keyboard. Track Tab count and verify focus remains visible and returns to the right control. |
| Does density survive zoom and smaller windows? | Review 1024 px width, 200% zoom, and a 320 CSS pixel reflow view. Verify context, labels, errors, and controls remain reachable. Evaluate true tables under the criterion's exception rather than hiding essential columns. |

Prioritize continuity of context and action placement before visual polish.
Confirm improvements through the same departure and recovery tasks. A more
compact screenshot is useful only if it also reduces search, navigation, and
recovery effort.
