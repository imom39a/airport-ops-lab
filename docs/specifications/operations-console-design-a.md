# Implement the light operations console

Status: ready-for-agent.
Labels: ready-for-agent.
Date: 2026-10-10.
Design direction: A, Light operations desk.

## Problem Statement

Airport agents need to identify the current departure, inspect passengers and
complete the next task without losing their place. The current application uses
custom controls around Radix, but large rounded panels, generous padding and
stacked context bars give important work and supporting details similar visual
weight.

The surrounding document can grow beyond the screen even where individual
tables already scroll. Agents must move the whole page to reach context,
controls or feedback. That interrupts a console workflow and makes long records
and scan histories harder to manage.

The user prefers design A from the image exploration. They require the workspace
to fit within the screen. Long content must scroll inside the page frame. They
want to reuse the existing components rather than recreate controls.

## Solution

Use A's navy navigation, light work surfaces, blue active states and compact
alignment as the visual direction. Retain the existing owned UI controls and
their Radix behavior. Give the application a fixed viewport frame with clear
content panes.

Keep application navigation, relevant operational identity and the active task's
essential controls available. Scroll long worklists, record details, histories
and forms within deliberate panes. Place task feedback near its action.

Deliver Gate as the first complete example. Show its manifest beside boarding
controls and the active traveller inspector while Boarding remains active.
Refine that example in Storybook and the real application. Then apply the same
frame and styling rules to Passenger Desk, Station Board and the remaining
existing application destinations.

A selects the visual and organizational direction. The generated image is a
reference for refinement, not a pixel-perfect implementation contract. Existing
operational requirements remain authoritative.

## User Stories

1. As an airport agent, I want a workspace that stays within my screen, so that I can work without scrolling the whole document.
2. As an airport agent, I want long lists to scroll inside their own panes, so that navigation and task context stay available.
3. As an airport agent, I want long record details to scroll independently, so that I can inspect them without moving the worklist.
4. As an airport agent, I want clear boundaries between fixed controls and scrolling content, so that I know where to move through information.
5. As an airport agent, I want a compact navy navigation area and light work surfaces, so that the app reads as a professional operations console.
6. As an airport agent, I want the current destination to have a clear active state, so that I can identify where I am.
7. As an airport agent, I want all destinations available to my role to remain reachable, so that visual simplification does not remove my work.
8. As an airport agent, I want long workspace and navigation labels to remain readable, so that I can distinguish my operating environment.
9. As an airport agent, I want account, workspace and current-client information available without several tall context bars, so that more screen space belongs to my task.
10. As an airport agent, I want navigation and task controls to remain usable in short windows, so that I can reach every function inside the frame.
11. As an airport agent, I want the dated flight leg, route, departure station and gate visible during flight work, so that I can verify the exact operation.
12. As an airport agent, I want a gate change or unavailable context to be conspicuous, so that I do not act on an obsolete departure.
13. As an airport agent, I want source freshness and connection state near the affected work, so that I can judge the displayed information.
14. As an airport agent, I want simulation and connected-source context to stay distinct, so that a synthetic demonstration is not mistaken for a connected operation.
15. As an airport agent, I want aligned columns, tabular numbers and readable row heights, so that I can compare passengers, seats, counts and times quickly.
16. As an airport agent, I want buttons, inputs, tabs and dialogs to look consistent, so that I can recognize equivalent interactions across modules.
17. As an airport agent, I want the active task's primary action to have clear emphasis, so that the next operation is easy to find.
18. As an airport agent, I want navigation and routine secondary actions to use quieter styling, so that they do not compete with operational actions.
19. As an airport agent, I want status words and icons as well as color, so that I can understand completion and exceptions.
20. As an airport agent, I want awaiting boarding to look different from a review hold, so that routine waiting does not compete with actual exceptions.
21. As a Gate airport agent, I want the manifest beside the boarding task, so that I can find a passenger without leaving Boarding.
22. As a Gate airport agent, I want to filter and inspect manifest rows while the reader remains armed, so that inspection does not interrupt scan receiving.
23. As a Gate airport agent, I want my manifest filter and scroll position retained, so that refresh and navigation do not lose my place.
24. As a Gate airport agent, I want the active traveller to be clear, so that I can identify whose details and actions I am viewing.
25. As a Gate airport agent, I want the selected traveller distinguished from the last scanned passenger, so that I do not confuse inspection with the latest boarding outcome.
26. As a Gate airport agent, I want reader binding, arming and readiness visible or directly reachable, so that I can establish the required operating context.
27. As a Gate airport agent, I want scan entry, Stop boarding and the latest result available while lists scroll, so that I can control and observe the boarding task.
28. As a Gate airport agent, I want start, stop, bind, pair and arm actions to preserve their existing meanings, so that the redesign does not change boarding policy.
29. As a Gate airport agent, I want a rejected scan to show its reason and recovery action beside the scan task, so that I can resolve the exception.
30. As a Gate airport agent, I want recording, confirmed success and unknown outcome shown separately, so that a presentation or transport reply is not mistaken for boarding.
31. As a Gate airport agent, I want unresolved scans to retain their exact original context, so that I can recover them without creating a replacement operation.
32. As a Gate airport agent, I want counts and passenger rows to reflect authoritative state, so that I can assess actual departure progress.
33. As a Gate airport agent, I want current-reader history and previous-pairing recovery reachable in bounded content areas, so that a growing history does not push controls off screen.
34. As a Gate airport agent, I want leaving Boarding to retain its existing pause and arming rules, so that navigation does not change reader authority.
35. As a Gate airport agent, I want closeout blockers and reconciliation actions reachable in their task frame, so that I can complete the existing passenger closeout workflow.
36. As an authorized airport agent, I want existing Gate AI-agent work and review actions reachable from the traveller pane, so that the redesign preserves available assistance.
37. As a Passenger Desk airport agent, I want reservation identity and the active service visible, so that I can serve the intended traveller on the intended flight leg.
38. As a Passenger Desk airport agent, I want group check-in selection distinguished from the active traveller, so that the action's target is clear.
39. As a Passenger Desk airport agent, I want Overview, Seats, Bags and History to use the same console frame, so that changing service does not disrupt orientation.
40. As a Passenger Desk airport agent, I want the seat target, chosen seat, assignment action and result reachable together, so that I can complete seating without unrelated page travel.
41. As a Passenger Desk airport agent, I want bag entry, acceptance results and output recovery near their actions, so that I can distinguish accepting a bag from printing or reprinting its tag.
42. As a Passenger Desk airport agent, I want long History and unsaved drafts retained through live refresh, so that presentation changes do not replace my work.
43. As an airport agent using Home, I want retrieval controls and relevant results organized within the frame, so that I can open the correct dated flight or reservation.
44. As an airport agent using Station Board, I want station, date and filters visible while movement rows scroll, so that I can interpret the correct station period.
45. As an airport agent using Station Board, I want exact-flight details reachable without losing the board context, so that I can inspect a movement and return to my place.
46. As a workspace administrator, I want long forms, lists and previews to scroll inside their task frame, so that I can reach controls and feedback without moving the whole page.
47. As a facilitator, I want Lab controls and their outcomes to remain usable in the console frame, so that I can conduct the existing synthetic exercises.
48. As an authorized user, I want Original operations reachable independently of the current module's availability, so that presentation changes do not hide recovery.
49. As an observer, I want read-only and unavailable actions to remain explicit, so that visual polish does not imply operating permission.
50. As an authorized user, I want pending, disabled, invalid, empty and unavailable states to remain legible, so that I can understand what is happening and what I can do.
51. As an authorized user, I want revoked access, module withdrawal and replaced runs handled with their existing rules, so that the frame does not retain unauthorized information.
52. As a keyboard user, I want visible focus and native table scrolling, so that I can reach and act on all content without a pointer.
53. As a keyboard user, I want tabs and dialogs to retain their existing activation and focus behavior, so that the new appearance preserves accessible interaction.
54. As an airport agent using zoom or a smaller window, I want explicit pane switching and reachable internal content, so that density is not achieved by clipping information or shrinking essential text.
55. As a user of the existing dark theme, I want controls, overlays and operational states to remain readable, so that shared styling does not break my supported presentation.
56. As a developer, I want shared styling owned by the existing UI package, so that the console stays consistent without duplicated controls.
57. As a developer, I want Storybook examples to render the actual changed controls and feature compositions, so that reviewers can inspect the implementation before broad rollout.
58. As a reviewer, I want browser evidence of actual scrolling, visible actions and preserved operations, so that an attractive image or hidden overflow cannot stand in for a usable console.
59. As a demo participant, I want synthetic passenger records and original generic branding, so that reference material does not become copied passenger data or airline branding.
60. As a delivery owner, I want the Gate pattern verified before it spreads and every affected destination checked afterward, so that a global styling change is accepted across the real app.

## Implementation Decisions

- Keep the current React platform, owned UI package, Radix primitives, scoped feature styling and operational client. The existing appearance is custom application styling, not an imported Radix default theme.
- Use A's navy application chrome and light operational surfaces. Use restrained blue for active navigation, selected rows and primary actions. Use flat surfaces, one-pixel separators, 4–6 px control and pane corners, and consistent alignment.
- Keep essential data type at a readable 13–14 px starting size. Use the established 36–40 px roster-row target and tabular numerals. Refine exact spacing in the real Gate composition rather than copy raster measurements.
- Create separate semantic tokens for chrome, chrome foreground, selected navigation and selected rows where the existing token set cannot express them. Keep dark-theme counterparts and ensure body-mounted Radix portals inherit the correct control theme.
- Restyle public Button, Input, Select, Tabs, Panel, Table, Disclosure, feedback and related controls centrally. Preserve their supported props, refs, native submission behavior, busy state, focus behavior and accessible names.
- Use existing styling hooks first. Table already supports a separately styled scrolling region. Panel already supports feature styling and actions. Add a small backwards-compatible variant or slot only when a repeated layout requires it.
- Introduce a shared presentational frame or pane helper only when repeated compositions justify it. It owns sizing and overflow, not policy, requests, authentication or workflow state. Shared controls remain owned by the UI package.
- Bound the operational shell to the viewport height. Allocate fixed chrome and a remaining content track. Propagate minimum-size constraints through bounded grid and flex children so they can shrink and their chosen content bodies can scroll.
- The signed-in operational document does not scroll vertically or horizontally. Long navigation, worklists, details, histories, previews and forms use deliberate internal scroll regions. Wide tables may scroll horizontally within their own region.
- Keep table toolbars and column headers available while table rows scroll. Keep the task's essential action region and local feedback separate from long supporting content. An overflow rule must leave every record and control reachable.
- Consolidate workspace and current-client presentation into compact chrome and accessible details. Preserve access refresh, theme controls, identity, realm switching and all authorized destinations. Group navigation without inventing permissions or dropping modules absent from the image.
- Keep dated flight identity, relevant station, gate, mode and freshness available during flight work. Show changed or unavailable context clearly. Optional facts such as departure time appear only when the current data supports them.
- Build Gate first as an actual feature composition. While Boarding is active, display the existing whole-flight manifest beside boarding controls and the active traveller inspector. Retain the explicit Manifest and Closeout task destinations.
- Selecting, filtering or scrolling the embedded manifest is an inspection action within Boarding. It does not navigate away, pause the reader, replace pairing, rearm, create a boarding attempt or change departure mode.
- Reuse the existing Gate state owners, manifest filters, active-traveller selection and operational intents. Keep controllers outside replaceable presentation panes. Preserve both manual virtual-token boarding and paired-reader scanning as distinct existing paths. Each path keeps one state/controller owner across responsive views.
- Keep existing readiness, binding, manual virtual-token input, paired reader management, start/stop controls, histories, closeout, observer scope and authorized Gate AI-agent entry available. Existing advanced details can occupy bounded drawers, disclosures or task panes.
- Distinguish the active traveller from the last scanned passenger. Label each region. Latest feedback remains durably placed near scan input and updates only from the original attempt's established result.
- Display acceptance, boarding, holds, document issuance/output and bag loading as distinct meanings. Calculate counts from current authorized records and existing collection coverage. Image counts and passenger rows are illustrative, not seeded requirements.
- Use a quiet secondary treatment for Stop boarding and a neutral treatment for ordinary Awaiting boarding. Reserve warning and danger styling for actual semantic conditions. These refine generated details while retaining A's direction.
- Preserve exclusive reader pairing, explicit arming, current-context checks, one unresolved scan slot and original-attempt recovery. Real task exit continues to await the established pause outcome. Failed pause or pending arm retains its existing navigation fence.
- Preserve filters, valid active selections, independent Gate and Passenger Desk context, scroll offsets and unsaved intent through live refresh and permitted navigation. A deliberate context replacement follows existing invalidation rules and never retargets an original operation.
- Apply the verified frame to Passenger Desk, including Overview, Seats, Bags, History and existing output/hold workflows. Keep group selection separate from the active traveller and put the service action and result within the active service surface.
- Apply the same frame to Home and Station Board. Preserve retrieval scope, station schedule date, movement meanings, exact-flight details and the distinction between visibility and departure authority.
- Adapt the remaining existing Sources, Lab, Administration, Customer fields, Client naming, Agent work and Original operations destinations to the shared appearance and bounded content model. Preserve their task structure and functionality; broader workflow redesign is separate.
- At 1440 × 900 and 1280 × 800, retain the baseline's twelve-visible-row goal as a density review target for ordinary manifests beside the action/inspector dock. The image's twelve records do not establish a new hard minimum. Navigation, exact flight identity, scan controls, Stop boarding and latest result remain unobscured.
- At 1024 px width, narrow displays, short heights and 200% zoom, use explicit pane switching where simultaneous panes no longer fit. Switching between the embedded manifest, boarding dock and traveller details remains presentation-only within Boarding and preserves pairing and arming. Explicit navigation to Manifest or Closeout remains a task exit with its existing pause fence. Keep context, actions and all internally scrolling content reachable rather than conceal them or reduce essential type.
- Keep the paired reader emulator as its existing separate document and lifetime. Verify it for effects of shared control styling; A does not merge it into the parent frame or redesign its protocol.
- Preserve explicit named and Demo credential realms, module rollout, roles, grants, source capability limits and independent Original operations recovery. Layout, styling and grouping never grant authority.
- Deliver in order: shared styling and shell; complete Gate pattern and review; Passenger Desk and Station Board adoption; remaining affected destinations and final coverage. A successful Gate slice alone does not establish completion of the whole redesign.

## Testing Decisions

- Use the existing native browser journeys as the primary behavioral seam. Drive the real platform through visible controls and assert user-visible outcomes. Reuse its fixtures, independent service reads and request controls where they already prove exact effects. Add no new backend or controller-only test interface for this presentation work.
- Use the existing Storybook catalog and catalog browser helpers as the presentation seam. Render actual public controls and feature compositions, not copied sample screens. Catalog discovery and import-boundary checks support ownership; they do not prove operational behavior.
- A good layout test demonstrates both a bounded document and usable overflowing content. Check document dimensions and scroll position within a small rounding tolerance. Scroll an actual long pane with pointer and keyboard input. Reach its last record or control while fixed chrome and task controls remain in their viewport bounds.
- Extend native Gate viewport, manifest keyboard scrolling and retained-context coverage. Prove the manifest toolbar and headers remain available, long names are usable, no-match results show a recovery path, and list scrolling does not move the document.
- Extend paired-reader parity coverage for A's embedded Boarding manifest. While armed, filter, inspect a different traveller, scroll and resize. Retain the exact pairing and arm context and produce no incidental pause, replacement pairing or boarding effect. Then a deliberate scan produces one established result and authoritative row/count updates.
- Retain the existing delayed/failed pause, pending arm, task return, ordinary reconnect, fresh reload and previous-pairing recovery probes. Use controlled request ordering rather than arbitrary sleeps. Assert exact original identities and effect counts where composition touches submission or recovery.
- Extend Passenger Desk coverage for retained party/active traveller, service drafts, seat and bag actions, paged History and local output recovery. Confirm late replies do not overwrite newer intent or attach to a different traveller.
- Check Home, Station Board and every remaining affected catalog destination for reachable context, forms, actions and outcomes in the bounded frame. Keep existing authorized operational journeys as regression evidence. Preserve permission and read-only behavior.
- Cover normal, empty, no-match, loading, invalid, pending, unknown, disabled, unavailable and observer/read-only states. Include long rosters, long navigation and record labels, long traveller details, growing histories, replaced runs, stale connection and access withdrawal.
- Review light and existing dark themes, including body-mounted Select and Dialog content. Check manual tab activation, dialog focus return, visible focus, Enter submission, local keyboard scrolling and focus not obscured by pinned layers.
- Capture viewport screenshots at 1440 × 900 and 1280 × 800, then exercise 1024 px width, existing narrow viewport cases and 200% zoom. Screenshots support visual review; behavioral checks establish reachability, scrolling and operational continuity.
- Prefer stable semantic locators and externally observable geometry over exact CSS-class or DOM-tree assertions. Use targeted screenshots for important visual states rather than snapshot every cosmetic variation.
- Use the repository's pinned runtime wrapper, affected Storybook checks, type checking, UI ownership checks and the existing browser acceptance runner. Bind measurable criteria and cases to a version-2 acceptance plan before implementation. Independent Standards and Spec review and checked evidence remain required for closure.
- Existing prior art includes native Gate viewport and history coverage (P15-05), keyboard manifest scrolling (P15-06), retained Gate context (P15-03), pause/arm transition fences (P15-07/08), paired-reader viewport parity (P16-08), reader lifetime coverage (P16-06), Passenger Desk handoff/history/recovery journeys and catalog control/theme/scroll journeys. Historical legacy usability checks inform the design but do not certify the current platform.
- The test-boundary check offered these existing browser and Storybook seams during specification. The handoff introduces no new test interface. The tracker records the check without claiming a separate user approval.

## Out of Scope

- Replacing Radix, rebuilding common controls, adding a second UI library or reviving the legacy workstation as an implementation source.
- Pixel-perfect copying of the raster mockup or source airline application, its branding, decorative imagery, passenger records or icon shorthand.
- New global cross-module search, new search grammar or new destinations merely because they appear in the image. Existing retrieval remains available.
- New airline workflows, standby/unboarding functionality, physical door controls or changed check-in, boarding, bag, reader and closeout policy.
- Backend schemas, API contracts, permissions, durable storage, source adapters, live-delivery protocols, deployment changes or a Worldstream dependency.
- Building option B or C as separate products. Preserve the supported dark theme without selecting C as the redesign.
- Full mobile-workstation optimization beyond reachable bounded-frame behavior and preservation of existing supported actions.
- A broad information-architecture rewrite of every administration workflow or new AI-agent capabilities.
- Application implementation or ticket closure as part of this specification publication. Execution decomposition follows separately.

## Further Notes

The user required internal scrolling and preferred A in the current design
conversation. The implementation strategy keeps existing controls and makes
Gate the first complete working example. The detailed layout and styling numbers
are implementation starting points to validate, not measurements from the source
application.

Captured references show grouped identity, service tabs, compact counts, tables
and adjacent detail. Still images do not establish sticky behavior, scroll
persistence or task performance. The fixed-screen requirement comes directly
from the user. All demos continue to use synthetic records, and original source
screenshots remain local and unchanged.

The current operational baseline and accepted UI, command-authority, reader
pairing/recovery and Station decisions continue to govern business meaning.
This specification refines presentation and composition. It does not supersede
those operational contracts.

Design and provenance:

- [A image prototype](../design/operations-console-2026-10-10/a-light-operations-desk.png).
- [Comparison board](../design/operations-console-2026-10-10/index.html).
- [Design evidence and assumptions](../design/operations-console-2026-10-10/design-notes.json).
- [Exact image-generation prompts](../design/operations-console-2026-10-10/prompts.json).
- [Reference pattern observations](../research/workstation-ux-reference-patterns-2026-10-05.md).
- [Domain glossary](../CONTEXT.md).
- [Operational baseline](airline-operations-baseline.md).
- [Shared control and Storybook workflow](../development/ui-platform-controls.md).
- [UI ownership and credential realms](../adr/0014-complete-ui-migration-and-credential-realms.md).
- [Single operational authority](../adr/0003-single-command-authority.md).
- [Scoped reader pairing](../adr/0007-scoped-online-gate-reader-pairing.md).
- [Durable scan admission and recovery](../adr/0009-durable-scan-admission-and-recovery.md).
- [Local issue-tracker conventions](../agents/issue-tracker.md).

The canonical body lives in repository documentation. The local tracker links
to it as one specification parent. Publication does not claim that the app has
changed, the design is fully refined or acceptance checks have passed.
