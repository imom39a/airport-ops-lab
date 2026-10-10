---
status: ready-for-agent
date: 2026-10-06
review-baseline: 64035d950743749628b6c2a0212fac87f2d72e1e
---

The 2026-10-10 [primary app cutover](../specifications/ui-platform-primary-app.md)
supersedes the parallel root-entry requirement. The earlier contract below
records the migration period. Authentication, authority and module boundaries
still apply.

# Complete the shared UI platform migration

## Problem Statement

The named employee platform currently provides login, workspace admission, a
read-only Station Board and owned Radix controls. The existing workstation holds
the developed passenger, Gate, laboratory, administration, source, field, naming
and scanner workflows. Growing that workstation would retain mixed controllers,
global CSS and competing context lifetimes. A new attractive screen is insufficient
if it loses original recovery, access controls or any existing workflow.

The user requires every developed feature in the migrated platform. They want
reusable controls, bounded modules, server-owned authorization and rollout, easier
changes and verified one-to-one behavior. They authorized specification,
implementation, independent review and continued execution until parity is proved.

## Solution

Finish the parallel platform incrementally. Preserve the operational authority and
contracts. Extract reusable client protocols and controllers before changing their
presentation. Provide bounded Home, Passenger Desk, Gate, Station Board, Workspace
Administration, Sources, Customer Fields, Client Naming and Lab modules. Use one
owned Radix component library, semantic tokens and scoped feature styles.

Named employees use canonical product credentials and explicit grants. Public
private demos, shared staff labs and invitation entry use a clearly identified
demo mode with an explicitly selected credential realm. Both modes render the
migrated modules. The paired scanner remains a separate same-origin document.
Keep the existing workstation as a comparison and retained-data compatibility
entry. Its availability cannot substitute for a migrated feature.

Freeze the developed-feature inventory at the review baseline. Bind every item to
a migrated route, public outcome and acceptance case. Complete public browser,
HTTP, provider, restart, upgrade and container verification, then resolve separate
Standards and Spec reviews before declaring parity.

## User Stories

1. As an employee, I want named login and logout, so that my durable identity remains independent of a device credential.
2. As an employee with no grants, I want an honest empty shell, so that login cannot create operational authority.
3. As an operator, I want an explicit offline-assigned deployment role, so that tenant bootstrap never depends on shared demo staff access.
4. As a tenant administrator, I want tenant membership and workspace setup, so that customers remain isolated.
5. As a tenant administrator, I want current workspace grants and bounded airline, station and capability scope, so that each employee receives only intended access.
6. As a workspace administrator, I want invitations with explicit limits, so that invitation redemption cannot broaden authority.
7. As an administrator, I want attributable audit records and revocation, so that access changes remain inspectable.
8. As an observer, I want permitted operational views without mutation controls, so that observation stays read-only.
9. As an airport agent, I want servicing and boarding without facilitator powers, so that role separation remains effective.
10. As a facilitator, I want eligible shared-run creation and invitations, so that training desks join the intended scoped run.
11. As an employee, I want explicit run selection and registration, so that an empty or replaced context cannot silently choose a different operation.
12. As an employee, I want separate current device credentials, so that signing out one device does not revoke another or revive the first device's reader.
13. As a visitor, I want an isolated private Normal, Core recovery or Station demo, so that public experimentation preserves current limits and isolation.
14. As a staff lab user, I want deliberate shared-password demo entry, so that the existing laboratory feature survives without elevating a named login.
15. As an invited participant, I want invitation redemption in the intended realm, so that I join only the authorized run or workspace.
16. As a user, I want a visible demo or named context, so that switching modes cannot reuse another realm's data or credential.
17. As an agent, I want Home flight, PNR and passenger retrieval, so that every existing search entry remains available.
18. As an agent, I want station, date, range and retrieval filters with applied-query attribution, so that an unfinished draft cannot relabel results.
19. As an agent, I want recent reservations and exact record selection, so that display labels never substitute for durable identity.
20. As an agent, I want flight entry without a reservation and explicit reservation selection, so that flight and PNR workflows retain their distinct meanings.
21. As an agent, I want persistent flight, party and active-traveller context, so that changing tasks does not lose my place.
22. As an agent, I want party check-in with per-person outcomes and an uncertainty stop, so that healthy, blocked and unattempted travellers remain distinct.
23. As an agent, I want original check-in recovery, so that a lost reply cannot create a second effect or hide an already saved result.
24. As an agent, I want the existing seat map and explicit assignment, so that occupancy, cabin and current revisions govern the selected seat.
25. As an agent, I want seat-collision feedback that preserves my newer draft, so that refresh cannot overwrite unsaved intent.
26. As an agent, I want document and review-hold facts with explicit resolution reasons, so that policy blocks and their audit remain faithful.
27. As an agent, I want issued passes, output status, print failure and reprint, so that acceptance, issuance and physical output remain separate.
28. As an agent, I want bag weight, accepted tags and loading facts, so that baggage operations retain their original authority and receipts.
29. As an agent, I want scoped paged reservation history, so that older pages do not remove newer events or expose another reservation.
30. As an agent, I want local action feedback beside its control, so that another desk's result cannot masquerade as my action.
31. As an agent, I want immutable original request recovery after reload, so that operation identity, body and naming attribution survive uncertainty.
32. As an agent, I want correct freshness and replay, so that a connected stream alone cannot enable stale mutations.
33. As a Gate agent, I want Boarding, Manifest and Closeout tasks, so that every existing Gate operation has a migrated destination.
34. As a Gate agent, I want retained traveller selection and independent text/category filters, so that refresh and task changes preserve deliberate navigation.
35. As a Gate agent, I want explicit reader binding and readiness acknowledgements, so that boarding requires the established operating context.
36. As a Gate agent, I want crew, time and physical movement fences, so that presentation changes cannot weaken boarding policy.
37. As a Gate agent, I want start and stop boarding, so that Gate mode remains explicit and attributable.
38. As a Gate agent, I want SIM decoded-token input and Enter focus restoration, so that the existing manual demonstration path remains usable.
39. As a Gate agent, I want duplicate, wrong-flight, outdated and blocked outcomes, so that all recovery cases preserve their original meaning.
40. As a Gate agent, I want accepted, boarded, remaining and bag reconciliation, so that closeout uses authoritative facts.
41. As a Gate agent, I want explicit closeout blockers and completion, so that the normal departure retains its exact accepted outcome.
42. As a Gate agent, I want reader pause before leaving Boarding, so that navigation cannot leave unintended armed input behind.
43. As a Gate agent, I want a failed pause to retain Boarding with recovery, so that a failed fence cannot be treated as successful navigation.
44. As a reader user, I want launch in a separate tab from the originating click, so that pairing remains a real two-document workflow.
45. As a reader user, I want explicit pairing, replacement, arm and pause, so that reconnect and return never arm a reader automatically.
46. As a reader user, I want issued-pass roster loading and frozen PDF417 bytes beside live status, so that a newer observation cannot rewrite a loaded pass.
47. As a reader user, I want deliberate scan presentation with original pairing, arm, payload and scan identity, so that redelivery is exact and altered reuse rejects.
48. As a reader user, I want one unresolved slot and exact original recovery, so that missing ingress, lost results and unknown outcomes cannot authorize replacement work.
49. As a reader user, I want previous-pair history, so that replacing a pair does not erase admitted attempts.
50. As a facilitator, I want all existing reader fault samples, so that wrong-flight, outdated, malformed and lost-reply behavior remains demonstrable.
51. As a reader user, I want background, navigation, close, disconnect, reset, revocation and restart to keep their distinct fences, so that only deliberate current input can operate.
52. As a reader user, I want original receipt recovery across both scanner crash gaps, so that committed boarding is recovered once without roster inference.
53. As a Station user, I want arrivals and departures over emulator and connected sources, so that both existing source modes remain honest.
54. As a Station user, I want calendar and rolling windows, Today, adjacent dates and explicit time zones, so that date drafts and resolved queries retain their current semantics.
55. As a Station user, I want invalid drafts to retain applied results, so that validation cannot erase useful authorized data.
56. As a Station user, I want completeness, opaque paging and unavailable facts, so that partial or weaker sources cannot invent ordering or coverage.
57. As a Station user, I want exact flight detail with aircraft identity and movement history, so that cancellation, diversion and physical fences stay attributable.
58. As a Station user, I want authorized exact Passenger and Gate handoffs, so that navigation uses source identity and dated operating leg rather than a label match.
59. As a Station user, I want runless and destination-only scopes to remain bounded, so that movement visibility never grants a full passenger desk.
60. As a source administrator, I want approved profile preparation, connectivity test, preview and synchronization, so that the browser cannot invent adapter internals.
61. As a source administrator, I want reviewed partial activation, replacement and rollback, so that unlike providers preserve explicit installation ownership.
62. As a source administrator, I want credentials, health, freshness, provenance and capability controls, so that source readiness stays separate from UI availability.
63. As a source administrator, I want ingestion and dispatch pause with reconciliation, so that restarts and uncertainty cannot silently resume effects.
64. As an authorized employee, I want original connected commands and per-item party outcomes, so that effects retain the original destination, item, group and provider key.
65. As an authorized employee, I want pending, unknown, rejected and confirmed states with original recovery, so that loss of a reply never means safe replacement.
66. As an administrator, I want scoped recovery of another closed desk's original request, so that operational reconciliation survives a device closing.
67. As an administrator, I want request evidence, source events, audit, diagnostics, export and retention, so that all developed source administration remains available.
68. As an employee, I want current authority before deferred dispatch, so that a different live login cannot revive the original revoked credential.
69. As an employee, I want current mandatory facts at pending completion, so that deleted, mismatched or changed targets cannot create invalid effects.
70. As an employee, I want recovery pinned to the original source after replacement, so that old uncertainty is never resent against a new installation.
71. As a field administrator, I want bounded definitions, layouts, draft preview and immutable publishing, so that customer fields retain governed versions.
72. As a field administrator, I want separate installation permissions and explicit staff/action approvals, so that administration cannot imply projection, edits, export or upstream writes.
73. As a field user, I want installation and record-kind selection with authorized columns and a twenty-field budget, so that the existing projection rules remain explicit.
74. As a field user, I want local and provider-backed search with scoped cursors, so that query scope cannot drift across a current record-kind change.
75. As a field user, I want known, null, unset, unavailable and invalid values, so that blank integers never become zero and exact decimal strings survive.
76. As a field user, I want approved reference search and shared local assignments, so that field capture stays attributable and does not create an airline effect.
77. As a field user, I want original local-save recovery and contribution/release conflicts, so that access restore cannot resurrect withdrawn policy or replace my saved request.
78. As a field user, I want informational capture completeness separate from core check-in and boarding, so that missing customer capture does not invent a core policy block.
79. As a field user, I want approved controlled-provider check-in and boarding with all item outcomes, so that already developed contracted operations remain available.
80. As a device user, I want fixed positions, portable profiles, aliases and stable codes, so that physical/logical names remain distinct from credentials.
81. As a device user, I want association, reassignment and forget, so that assigned location and current operating station preserve their separate meanings.
82. As a naming administrator, I want bounded registry changes and retirement, so that workspace administration alone cannot grant tenant-wide naming powers.
83. As a device user, I want cross-tab drafts, concurrent revisions and original naming recovery, so that a held save cannot overwrite newer context.
84. As an agent, I want naming captured at submission and retained in history/export/import, so that later label or association changes cannot rewrite original attribution.
85. As a facilitator, I want Normal, Core recovery, Station operations and Empty Lab presets, so that every developed laboratory entry survives.
86. As a facilitator, I want pause, play, speed, step and milestone controls, so that durable simulator work remains coherent and recoverable.
87. As a facilitator, I want exact Add Flight preview and commit recovery, so that changed input cannot reuse an old preview or operation.
88. As a facilitator, I want reset confirmation and explicit replacement-run rejoin, so that old commands, registrations and reader grants never move silently to a new run.
89. As a facilitator, I want run export, invitation and revocation, so that collaboration and synthetic evidence remain complete.
90. As a facilitator, I want output, live delivery, reply and history diagnostics, so that all existing recovery demonstrations remain controllable.
91. As a training user, I want pinned source comparison and explicit imported-flight apply, so that a synthetic overlay cannot mutate its source or install a held obsolete comparison.
92. As a training user, I want original apply recovery with captured naming, so that import intent cannot drift after workspace, source or authority changes.
93. As a user, I want held replies rejected after actor, workspace, run, installation, grant or module changes, so that old protected data cannot reappear.
94. As a user, I want same-context refresh to preserve newer drafts, filters and selections, so that authority refresh remains usable.
95. As a user, I want independently authorized original recovery when a module rollout is withdrawn, so that rollback cannot erase operational uncertainty.
96. As a user, I want direct links, reload and browser navigation to validate exact context, so that URLs cannot select a replacement run, record or reader implicitly.
97. As a user, I want module failure containment and deliberate reload recovery, so that one failed lazy asset does not break the whole shell.
98. As a keyboard user, I want owned Select, Dialog, Tabs and multi-choice controls with correct focus, so that dense airline tasks remain accessible.
99. As a user on a narrow or short display, I want reachable actions and locally scrolling worklists, so that task controls and dialog close remain available.
100. As a user, I want consistent light/dark themes and quiet modern layouts, so that new features share the intended sleek presentation.
101. As a UI engineer, I want public component exports, semantic tokens and a catalog, so that common behavior and styling have one owner.
102. As a UI engineer, I want enforced import and CSS boundaries, so that feature growth cannot recreate the existing component and styling tangles.
103. As an operator, I want additive upgrade and retained old receipts/actors, so that migration does not silently convert identities or corrupt historical ownership.
104. As an operator, I want current-source nonroot container, kill/restart and backup/restore proof, so that the completed platform retains portable single-writer deployment.
105. As the product owner, I want every developed baseline item mapped to actual migrated public proof, so that completion means verified feature parity.
106. As the product owner, I want independent Standards and Spec reviews with all findings resolved, so that acceptance covers behavior as well as code boundaries.

## Implementation Decisions

- Keep one React/TypeScript/Vite monorepo, one Node origin, SQLite, a persistent
  volume and one writable service instance. Reuse the existing simulator,
  integration, schema, naming and scanner authorities. Do not duplicate business
  command switches or proxy through fake legacy sessions.
- The nine compiled module identities are `home`, `passenger-desk`, `gate`,
  `station-board`, `workspace-admin`, `sources`, `customer-fields`, `client-naming`
  and `lab`. Requests, audit and retention are bounded children of Sources.
  Global administration is available to explicitly eligible users without first
  requiring a workspace. The scanner and original-recovery host are separate
  bounded surfaces. Registry and bootstrap codecs evolve together; unknown code
  URLs cannot become modules.
- Named workspace routes extend the established
  `/app/workspaces/:workspaceId/:moduleId/*` contract. Demo equivalents
  use `/app/demo/workspaces/:workspaceId/:moduleId/*`. Administration uses
  `/app/administration`; the scanner uses `/app/scanner`. Route documents and
  transports select the realm explicitly. Only safe view/context identifiers
  belong in normal module URLs. Pairing tokens stay in the narrow scanner protocol.
- Add a public operational client seam for pure reducers, delivery/history state,
  exact envelopes, typed transports and scoped runtime. Extract selection, party
  sequencing, navigation and focused feature controllers before presentation.
  A runtime outlives task remounts but ends at actor/workspace/run replacement.
  Original-operation recovery has a separate lifetime from read projections and
  unsaved drafts. Receipt merges never advance the ordered delivery cursor.
- Strict named API counterparts use a coherent named namespace. Admit one
  canonical product principal, retain its exact reference through awaits, then
  check that same canonical credential and current grants at transaction,
  dispatch, stream, socket and delivery boundaries. No cached-cookie authority,
  secondary session store, request-supplied principal or fallback to demo cookies.
- Add an offline-assigned named deployment-operator role with audit and revocation
  under the writer lease. Shared tenant creation and dedicated initial tenant
  administration require explicit assignment. Operator, tenant administrator,
  workspace role, run membership, field permission, naming and upstream action
  approval remain separate. Product principals retain their established demo
  `staff: 0` meaning. Account enablement grants no scope.
- Named run creation requires current facilitator eligibility in an explicitly
  granted nonpublic demo/training workspace. Intersect run membership with current
  workspace scope and role. Administrators and observers remain read-only operators.
  A movement-only Station grant and an explicitly empty capability set cannot
  expose a complete passenger snapshot. Named selection has no public-demo default.
- Public private-demo creation, staff-password labs and invitation redemption
  remain deliberate demo features in the new presentation. Their legacy/demo
  credential cannot authorize named routes; product cookies cannot authorize demo
  routes. Mixed-cookie requests use only the route's realm. Mode changes withdraw
  protected state and subscriptions rather than borrowing credentials.
- Add durable realm and original credential references to deferred source authority
  and scanner Gates/attempts. Existing scanner rows retain their saved legacy
  credential. Older source admissions have no exact credential reference: preserve
  their originals and restart fence, permit current original lookup, and require
  explicit audited same-actor resumption only after proving the original unsent.
  Never invent the missing reference from any live actor session. Keep auth-schema
  knowledge inside the product identity facade. Never rewrite immutable envelopes,
  receipt bytes, actors, provider keys, source installation identities or naming
  captures to accommodate the migration.
- Fresh dispatch checks the exact original credential. Another device login cannot
  revive it implicitly. A currently authorized same actor may discover/reconcile
  original outcomes. Explicit resumption of a safely proven unsent request may
  attach that actor's current credential to the unchanged original, with audit.
  Sent/ambiguous work remains fenced. Already admitted durable simulator clock
  targets retain their established completion semantics.
- Scanner admission checks its exact Gate credential, run, pairing and arm.
  Historical recovery uses original actor ownership and current visibility.
  Perform canonical async admission before named upgrade, then recheck current
  context immediately before upgrade/dispatch. Extend definite-no-effect and
  access-expired classifications to named identity errors without classifying
  transport uncertainty as rejection. Preserve both crash gaps and one unresolved
  reader slot. Launch remains synchronous blank-tab creation followed by pairing.
- Server module availability, user permission, source capability/readiness and
  OpenFeature rollout remain distinct. New modules default to disabled until
  explicitly configured. Existing Station configuration remains compatible.
  Flags grant no authority. Withdrawal disposes affected projections and new
  submissions; separately authorized original recovery remains available.
  Flags neither erase uncertainty nor undo effects. Current authority applies
  before dispatch and outward receipt delivery. No async flag work in transactions.
- Epochs and cancellation cover realm, actor, workspace, run, source installation,
  visibility and module lifetime. Revalidate returned bytes before installation.
  Same-context refresh retains newer drafts and mount state. Reset/replacement
  requires explicit rejoin; unavailable exact targets never choose replacements.
- Preserve field codecs, known/null/unset/unavailable meanings, exact numeric
  strings, installation grants, release/contribution revisions and current record
  kinds. Customer capture, airline policy and contracted party actions remain
  separate. Source generation and capability owners remain explicit across unlike
  providers and rollback.
- Preserve fixed/portable naming authority, stable codes, aliases, browser sharing
  and captured submission attribution. Names and remembered references confer no
  session, reader or operating permission.
- Expand the owned Radix library only for controls required by actual workflows:
  textarea, checkbox/multi-choice, tabs and appropriate common panels, tables and
  feedback. Preserve native form/ref/label semantics and explicit async focus
  rules. Features import public owned controls and public client/contracts only.
  The library imports no authentication, domain or operational client code.
- The document owns reset, themes and portal tokens. Bounded feature CSS Modules
  own local layouts. Extend AST import and positive CSS scope checks to all new
  modules, runtime and scanner documents. No old global stylesheet, old App/view
  import, raw feature Radix import, cross-feature private import or iframe.
  Retain compact readable rows, contextual headers, local table overflow and
  reachable actions in light/dark, narrow and short-height layouts.
- Preserve existing opaque demo actors and their records under their original
  compatibility credentials. Named identities are not automatically adopted into
  old actors. Explicit retained-account adoption is a separate later decision.
  The old root stays as reference/compatibility after this goal; removing it is
  not a parity criterion and cannot conceal missing features.

## Testing Decisions

- Use public HTTP, browser, CLI, real WebSocket/SSE, independent provider inspection
  and process/container transitions. Match each changed behavior's preserved RED
  to the same GREEN. Mechanical prefactors preserve public regression behavior;
  compilation failures or missing tests are not behavioral RED evidence.
- Freeze finite baseline feature IDs and all eighteen existing browser suite
  families. Give each developed item a destination, actual public scenario and
  independent effect where applicable. Existing legacy tests remain regressions;
  they never alone establish a migrated route's parity. No dropped or skipped
  scenario may be counted as migrated acceptance.
- Reuse controlled request/returned-response barriers for body, queue, pending,
  refresh, logout, grant, run, source and rollout transitions. Check the original
  envelope and actual effects as well as visible feedback. Retry/lost reply uses
  the original request identity. Empty and weaker providers retain unavailable
  timestamps, ordering and replay.
- Establish realm isolation for reads, writes, streams and sockets; no implicit
  grants; role/capability separation; two-device named identity; revoked original
  deferred authority; safe actor-owned recovery; source/field/naming boundaries;
  original scanner crash gaps; and retained-data upgrades twice.
- Run differential stories in equivalent fresh stores and independent provider
  processes against frozen baseline and migrated entries. Normalize only generated
  identifiers and deliberate identity/presentation differences with reasons.
  Never normalize wrong actors, installations, targets, original bodies, revisions,
  extra effects or lost uncertainty. Retain exact Normal departure totals and
  reconciliation, core recovery outcomes and independent provider command counts.
- A typed browser driver may adapt navigation and Radix controls while retaining
  scenario/effect assertions. Prove actual new entry, named route and account for
  named stories, and explicit new demo entry for visitor stories. Test the real
  separate scanner popup and named socket path, not a mocked hook.
- Use one verified production build per browser invocation with fresh scenario
  cohorts. Preserve build receipts, source/requirement fingerprints, logs and
  diagnostics. Sequence broad acceptance, Docker and fixed-port browser runs.
- Build the catalog and check actual accessible controls, keyboard focus,
  storage-denied themes, dark portals, 320-pixel and short desktop layouts. Component
  catalog checks supplement public application stories.
- Complete current-source nonroot container proof, forced/graceful restart,
  persistent identity/operational originals, single writer, asset/deep-link routing,
  secret handling and backup/restore. Clean only resources owned by the proof.
- Bind all ticket criteria and finite cases to version-2 acceptance plans. Obtain
  independent Standards and Spec reports against one fixed final diff. Parent
  judgment checks real assertions and current evidence, fixes all findings and
  verifies the exact ticket inventory before closure.

## Out of Scope

New standby or unboard/reboard workflows; real airline transaction enablement;
physical reader protocols/fleet identity; public hosting or deployment; OAuth,
signup, billing or account self-service; automatic adoption of legacy actors;
component federation or independent servers; a generic workflow/rendering engine;
unmeasured virtualization; Worldstream; multiwriter storage; and deletion of the
legacy comparison entry. Existing external integration gates remain explicit.

## Further Notes

This is an authorized migration of developed features, not approval of every
earlier proposal. Existing detailed baseline, SaaS, schema, naming, scanner and
Station specifications retain their operational contracts. Capture screenshots
remain unchanged and local. Historical sources inform context/density; current
requirements and accepted public behavior own the migration.

The accepted first slice remains complete and its evidence stays historical.
Use a new integration branch, task graph and acceptance selection for this goal.
The [fixed feature inventory](../development/ui-platform-parity-inventory.md)
and frozen feature/story records define the finite comparison. Static inventory
has 188 feature groups and eighteen browser families; it is not a fresh passing
test run. Reachable export, retirement, typed-field and ambiguous-local-time
controls need actual migrated browser proof where earlier proof was API-only.
Routine architecture decisions above use the user's delegated execution authority;
they are not represented as individual human answers or approval inferred from
silence. Completion requires every developed inventory item, all applicable
transition cases and both independent review axes to be accepted.
