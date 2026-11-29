# POC usability audit and improvement proposal

Date: 2026-11-28. Status: proposal. No UI change is approved by this document.
The screen format that follows from it is the
[white-label operations format](../specifications/white-label-operations-format.md).
Tickets are in `.scratch/poc-usability-white-label/`.

This is the second usability pass on `apps/platform-ui/`. The first is the
[agent usability audit of 2026-11-23](workstation-ux-audit-2026-11-23.md). Its
decisions are in the
[agent usability and Developer mode specification](../specifications/agent-usability-and-developer-mode.md).
Finding IDs such as A-03 refer to the first audit. Terms follow the
[glossary](../CONTEXT.md).

## Verdict

**The platform is not ready for the POC.**

The agent view is much cleaner than on 2026-11-23. Identifiers, run tooling and
recovery internals are gone from Lobby and Gate. That work should be kept.

Five problems still stop a first-time operator. None of them is cosmetic.

1. **The operator cannot finish the Gate story in the agent view.** The clock
   is paused and nothing says so. Boarding needs a pass token the operator does
   not have. Both controls sit behind Developer mode.
2. **Closeout can dead-end.** One checked-in passenger who did not board blocks
   closeout for good. No action resolves it.
3. **The screens do not say what happens next.** Time gates, readiness and
   closeout are separate notices. No screen shows the sequence.
4. **Other actors change the flight without any trace.** Checked-in and boarded
   counts jump when the clock moves. Nothing says who did the work.
5. **AI work is absent from the default demo.** The Visitor demo has no AI task
   access. The lab exists to show AI and agent workflows.

The answer to "do we need workflow updates?" is **yes, a bounded set**. Most
findings are presentation and orientation. Four are workflow changes. They are
listed under [Workflow changes](#workflow-changes).

The user asked on 2026-11-28 to reuse the layout and flow of the source
application as a white-label format. This proposal adopts that as its main
direction. See [Source application format](#source-application-format).

## Scope and evidence

"This tool" is read as the platform UI: Home, Lobby (`passenger-desk`), Gate,
Station Board and AI tasks (`agent-work`). Nothing found suggests another
target.

The review ran the uncommitted working tree on branch
`integration/ltm-airlines-synthetic-operations`. It used an isolated
development service, a temporary database and the example module
configuration. It used the Visitor demo, Normal departure, at 1440 × 900.

Evidence labels:

- **Observed:** reproduced in the running application on 2026-11-28.
- **Catalog:** seen in a Storybook story with local fixtures.
- **Code:** read in the source. User impact is an inference.
- **Source claim:** stated or shown in `context/source-captures/`. Not a
  confirmed requirement.

Screenshots are in `.scratch/ux-audit-2026-11-28/shots/`, which Git excludes.
File names below refer to that folder.

Limits:

- AI tasks were reviewed in the catalog only. The Visitor demo denies them.
- Named sign-in, the Staff lab, Core recovery and Station operations scenarios
  were not run.
- The clock was advanced through Lab by address. That is not an agent path.
- Layout at 1280 × 800, row heights and touch targets were not re-measured.
- No timing with real agents was done.

## State of the earlier work

The seven tickets in `.scratch/agent-usability-developer-mode/` are all marked
in-progress. Their changes are uncommitted. The last recorded acceptance run
(`acceptance-01.log`) reports 4 of 5 checks passed, with the browser check
failed. This audit did not investigate that failure. The POC should not run
from an unaccepted working tree.

| Earlier finding | Status on 2026-11-28 | Note |
| --- | --- | --- |
| A-01 Developer panels on Home | Resolved | Agent landing shows search and departures. `03-lobby-landing.png` |
| A-02 Sidebar dead ends | Resolved, one gap | Gate in the sidebar leaves an open flight and returns to departures. See B-09 |
| A-03 Check-in fails late | Partly resolved | Seat prerequisite is shown first. A review hold still fails late. See B-06 |
| A-04 Simulated time blocks Gate | **Unresolved in effect** | The message states the time. The agent still cannot move time. See B-01 |
| A-05 Operation IDs after actions | Resolved | Feedback wording is still weak. See B-08 |
| A-06 No next step for a hold at Gate | Resolved | "Open in Lobby" appears in passenger details |
| A-07 History as event log | Resolved | Plain rows. `15-history.png` |
| A-08 Reader state contradicts | **Unresolved** | Three reader statements in the agent view. See B-10 |
| A-09 Stale results | Partly resolved | New stale states found. See B-07 |
| A-10 Controls below the fold | Mostly resolved | The seat panel clips its own heading. `06-seats.png` |
| A-11 One concept, several names | Partly resolved | Leftovers listed in B-11 |
| A-12 Small targets and text | Not re-measured | |
| A-13 Header search | Resolved, one gap | Two search fields now sit on the landing. See B-12 |
| A-14 Lobby cannot find holds | Resolved | Filter works. `18-hold-filter.png` |
| A-15 SSR column | Not verifiable | The Normal demo shows no SSR on any passenger |
| Spec review: AI tasks leak identifiers | Not verified live | Catalog only. See B-05 |
| Spec review: rejected scan has no next step | Resolved | The wording still names the simulator. See B-11 |

## Findings

Severity: **Blocker** stops the POC story. **High** makes the operator lose
their place. **Medium** slows or confuses. **Low** is polish.

### B-01 · Blocker · The agent view cannot move time or board without a reader

**Observed.** Gate shows "Boarding is not open yet · Boarding opens at 13:30"
and "Now 13:15". The clock never moves. The simulator starts paused. Nothing in
the agent view says the clock is paused. Nothing in the agent view moves it.
`25-gate-flight.png`

The scan field reads "Waiting for a boarding pass…". The operator has no pass
token. Sample passes and the reader emulator sit behind Developer mode.

To continue, the operator must open Settings, turn on Developer mode, open Lab,
open Run controls, choose a milestone and press "Advance and pause". Developer
mode then changes the Gate wording to "Scan virtual boarding token" and
"Reader Paused", and adds run tooling to every screen.
`31-gate-developer-mode.png`, `33-run-controls.png`, `38-boarded-dev.png`

The specification accepted this consequence. In use it means the POC cannot be
shown in the clean view. The presenter must choose between a view that cannot
progress and a view full of developer detail.

### B-02 · Blocker · Closeout cannot complete with an outstanding passenger or bag

**Observed.** The operator checked in two passengers and accepted one bag in
Lobby. The clock then passed boarding close. Gate showed 94 of 95 boarded.
Closeout showed "1 checked-in passenger not boarded" and "1 accepted bag not
loaded". Boarding said "Boarding closed at 13:55. Go to Closeout." Closeout
said "Review the outstanding passengers and bags below." "Close out flight"
stayed disabled. `44-closeout-blocked.png`

**Code.** `Closeout.tsx` lists the outstanding rows as buttons that only select
the passenger. No command offloads a passenger, records a no-show or removes a
bag. The flight can never be closed.

The operator's own correct Lobby work caused the dead end. The notice also says
"below" while the lists sit above it.

### B-03 · Blocker · The Gate does not show the sequence of work

**Observed.** Gate work is a sequence: prepare, wait for boarding to open,
board, pause, wait for closeout, reconcile, close. The screen shows it as three
unrelated pieces: a readiness checklist of three acknowledgements, a warning
notice with one time, and a separate Closeout tab with another time.
"Crew ready" appears as unlabelled text under the checklist.
`26-gate-readiness-done.png`, `29-gate-closeout-early.png`

The operator cannot answer "what do I do now, and what comes after?" from one
place. The source application answers it with a next-task list. See
[Source application format](#source-application-format).

### B-04 · High · Simulated activity changes the flight with no trace

**Observed.** When the clock moved from 13:15 to 13:30, "Checked in" rose from
58 to 95. One passenger showed "Boarded" before the operator scanned anyone.
When the clock moved to 13:55, "Boarded" rose from 2 to 94. No message, list or
marker said that simulated agents did this work. `35-gate-boarding-open-dev.png`,
`41-closeout-agent.png`

History shows "By: You" for the operator's actions. No view shows actions by
other actors across the flight. This is the core of "hard to understand what is
going on". It also hides the part of the lab that is meant to be visible:
other agents acting on the same operation.

### B-05 · High · AI tasks are unreachable in the demo and hard to read

**Observed.** The Visitor demo sidebar has no "AI tasks" entry. Gate offers no
"Delegate exception". The default demo shows no AI work at all.

**Catalog.** The task workbench uses internal wording: "Bounded task complete",
"Resolve with your approval", "This delegation ends 11/28/2026, 10:55:43 AM",
"prepared", "The original execution cannot be proven. Native review is
required.", "Agent action accounting". The generic story has no passenger or
flight in its header. `sb-ai-exact-approval.png`, `sb-ai-reconciliation.png`

The Gate "Delegate exception" panel is clearer. It names the passenger and says
"AI proposes. Nothing changes until you review and approve it."
`sb-ai-gate-delegate-1.png`

An operator needs four facts: what the AI was asked, what it proposes, what it
needs from me, and what it did. The workbench has them but buries them.

### B-06 · High · Lobby check-in has weak guidance after the first step

**Observed.**

- A passenger with a review hold can be selected and sent for check-in. It
  fails with "Resolve the review hold before travel acceptance." The message
  has no link to the hold. The hold only appears after clicking the passenger's
  name, which is a different action from ticking the checkbox.
  `20-hold-checkin-attempt.png`, `21-hold-detail.png`
- Ticking a checkbox selects a passenger for check-in. The side panel still
  says "Select a passenger to see their details." Two selection models coexist.
- The hold dialog asks for a free-text reason only. It does not say what the
  hold is or what to verify. `22-hold-dialog.png`
- After "Resolve hold" the dialog closes with no confirmation. The list still
  filters on "Review holds", so it shows "No passengers match this category or
  filter." The page still says "1 selected" and offers "Check in 1 passenger"
  for a passenger who is no longer visible. `23-hold-resolved.png`
- After check-in, the boarding pass belongs to the one highlighted passenger.
  A party of two needs two separate row clicks and two prints. Nothing points
  to bags or passes as the next step. `10-checked-in.png`
- "Needs seat" appears three times for one passenger: in the row, in a list
  under the button and as "Choose seat" in the side panel.
  `05-lobby-reservation.png`
- "Choose seat" stays the label after a seat is assigned and after check-in.

### B-07 · Medium · Stale and silent states

**Observed.**

- After "Assign 14C" succeeds, the button still reads "Assign 14C". The seat
  passenger does not advance to the next party member. `08b-seat-assigned-ok.png`
- After one bag is accepted, "Accept one bag" is disabled with no reason. The
  weight field still accepts input. An overweight value shows no message.
  `13-bag-overweight.png`
- A malformed scan shows the same sentence twice, once under "Review required"
  and once under "That did not go through". After a reload, Closeout showed
  "Your last request did not confirm" for that scan. `40-rejected-scan-agent.png`
- All history rows carry the same time because the clock is paused.

### B-08 · Medium · Feedback says "Completed" instead of what happened

**Observed.** After a pass print the side panel shows "Completed · Reprint
pass" and "Completed · Boarding pass print". Bags show the same pair. Before
printing, the pass shows "Output required". Check-in results appear as two
large blocks under the list, far from the rows they describe.
`11-pass-printed.png`, `13-bag-overweight.png`, `10-checked-in.png`

### B-09 · Medium · Orientation is thin outside the Gate band

**Observed.**

- The page title on every Lobby screen is "Lobby". The reservation and the
  party are in small text under it. `05-lobby-reservation.png`
- The landing shows no current time, no station and no desk. "Departs 14:00"
  has no "now" beside it. Departures have no state column.
  `03-lobby-landing.png`
- The header shows only "Synthetic demo". The operator's name sits at the
  bottom of the sidebar.
- Gate in the sidebar returns to departures and drops the open flight.
  `34-gate-via-nav-after-lab.png`
- The Gate "Passenger list" tab repeats the list from the Boarding tab without
  the details panel. Selecting a passenger there shows nothing.
  `28-gate-passenger-list-tab.png`
- The departures table offers "Lobby" as a button and "Gate" as plain text.
  The label "Lobby" on a flight row does not say it opens a passenger list.
- The sidebar shows "Client names", "Customer fields" and "Join workspace" to
  a visitor agent.

### B-10 · Medium · Reader state is still stated three ways

**Observed, agent view.** The band chip says "Reader ready" or "Reader standing
by". The panel says "No paired reader. Scan at this desk." "Arm reader" is
disabled and "Pause reader" is sometimes enabled. `39-boarded-agent-view.png`

**Observed, Developer mode.** "Reader requires review · Reader context ended.
Return to an authorized Gate context and pair explicitly." stays on screen
while boarding succeeds. This is A-08 unchanged. `38-boarded-dev.png`

### B-11 · Medium · Vocabulary leftovers in the agent view

**Observed.**

| Seen | Where | Use |
| --- | --- | --- |
| "travel acceptance" | Check-in failure for a hold | check-in |
| "Traveller · seat Unassigned" | Rejected scan | omit when no passenger matched |
| "Use a current virtual pass from this demo run." | Rejected scan | "This is not a valid boarding pass." |
| "LAB AIR · SYNTHETIC PASS" | Pass card | Boarding pass. The header already says Synthetic demo |
| "Output required" | Pass and tag status | Not printed |
| "accepted bags" | Gate footer and Closeout | checked bags |
| "movements", "Missing facts are shown as Unavailable" | Station Board | flights, "—" |
| "Recent reservations" and "Your recent reservations" | Landing | one list, or clearer names |

### B-12 · Medium · Synthetic records are hard to tell apart

**Observed.**

- LAB102 has 96 passengers and 48 distinct names. Every name appears twice on
  the same flight.
- A search for "Rios" returns three reservations, each "Maya Rios · Noah Rios".
  `04-search-rios.png`
- PNR codes and flight numbers share one pattern. "LAB102" is both a flight
  and a reservation. A result row reads "LAB102 · Avery Chen · LAB102".
- The landing has two search fields with different labels. The header field
  clears after a search. The page field keeps the query.

The data is synthetic by rule. It still needs to look like distinct people and
distinct record types.

### B-13 · Medium · A leftover browser reference blocks every write

**Observed.** The first seat assignment failed with "Review required · This
browser reference is unavailable in your current workspace." The browser held
a client reference cookie from an earlier local database. Cookies are shared
across ports on one host. Check-in was then impossible. The agent view offered
no recovery. Clearing the cookie by hand fixed it. `08-seat-assigned.png`

A presenter who resets or reseeds the database between sessions will hit this.

### B-14 · Low · Entry and smaller items

- **Observed.** With named sign-in off, which is the example configuration,
  `/app/` shows "Application unavailable · Application sign-in is not
  configured." It offers "Try again" and "Sign out". It does not link to
  `/app/demo`. `00-root-entry.png`
- **Observed.** The seat legend lists "Free, Occupied, Current, Selected" as
  plain words with no swatches.
- **Observed.** Station Board leads with six filter controls. It shows no
  boarding or closed state for a flight. `45-station-board.png`

### What works

Keep these.

- The Gate band: flight, route, gate, departure time, state, counts, time.
- "Needs seat" before check-in, with a direct route to Seats.
- The seat map opens at the first free seat in the passenger's cabin.
- History in plain words, one row per action.
- The Lobby hold filter and the Gate "Open in Lobby" step.
- A rejected scan returns focus to the scan field.
- The Gate "Delegate exception" panel's plain promise about approval.

## Source application format

The source application's documents and screenshots are still in the repository.
`context/source-captures/knowledge-transfer-2026-10-04/` holds 85 pages of text
and 153 screenshots. The notebook capture holds 88 images. The lounge capture
holds 39 slides. The text captures use generic names, so a search for the
original product name finds nothing in them. The screenshots keep their
original pixels and stay local.

The [baseline](../specifications/airline-operations-baseline.md) recorded
"faithful workflows with a fresh neutral UI". On 2026-11-28 the user asked to
reference the source layout and flow as a white-label format. That changes the
earlier direction. It needs a recorded decision before design work starts. See
open question 1.

White-label means structure only. Reuse the arrangement of regions, the order
of steps and the kinds of information. Do not reuse names, logos, colors, icon
art, illustrations or passenger text. Keep the owned Radix controls and tokens.

### What the source shows

These are source claims from screenshots 079 to 083 and 128 to 131, and pages
43 to 49 and 70 to 73.

| Region | Source structure |
| --- | --- |
| Top bar | Date and live clock, global search, alerts, agent name and ID |
| Left rail | A narrow icon rail. Work areas take the full width |
| Search | One global search with categories. A PNR opens the PNR view directly |
| Record header | One band above every PNR screen: record locator, flight, route with station names, bag cutoff countdown, date, departure time and gate, duration, status flags |
| Service tabs | One row under the header: Overview, Travel docs, Bags, Seats and others. A tab carries a red count when it blocks check-in |
| Party | "Select all" above passenger rows. All passengers are selected by default. Each row shows its check-in state |
| Check-in | Disabled while any red alert remains. The alert names the tab to fix |
| Flight header | Flight, route, date, a "Next task" control with a countdown, arrival facts, "Boarding begins in" countdown, live clock, on-time state |
| Next task | A timed list: prepare gate, security checklist, opening announcement, release seats, establish gate control, send passenger counts, flight closeout. Each has a time before departure |
| Flight tabs | Customers, Standby, Unable to board, Connections |
| Counts | A compact matrix by cabin: capacity, remaining, reserved, checked in, boarded |
| Passenger table | Dense rows: name, seat, status code, connection, SSR, cabin, bags, destination. A detail panel sits to the right |

### How it maps to the platform

| Platform today | Proposed format |
| --- | --- |
| Header with search and "Synthetic demo" | Add station, desk, live station time with a paused marker, and the agent's name |
| Wide labelled sidebar with Manage links | Narrow rail: Lobby, Gate, Station Board, AI tasks. Manage and Settings in a menu |
| "Lobby" title, small subtitle, thin "Flight" panel | One record header band, same shape as the Gate band: locator, party size, flight, route, departure, gate, check-in cutoff countdown |
| Tabs: Overview, Seats, Bags, History | Same tabs, each with a count badge when it blocks check-in. Add "Holds" as a blocking badge, not a hidden side-panel item |
| Checkbox selection plus separate row highlight | One selection model. All selected by default. Details follow the focused row |
| Three readiness checkboxes and separate notices | One "Next task" timeline in the Gate header with countdowns |
| Tabs: Boarding, Passenger list, Closeout | Passengers, Not boarded, Holds, with the scan panel always on the right. Closeout becomes the last timeline task |
| Counts in the band | Keep. Add the per-cabin matrix only if the demo needs cabins |

Tabs for work the platform does not implement (Travel docs, Frequent flyer,
Upgrades, Tickets, Standby, Connections) should be left out, not shown empty.

## Workflow changes

**Position: four workflow changes are needed. The rest is presentation.**

The operational rules are sound. Check-in, seats, bags, holds, scanning and
closeout prerequisites behave correctly and consistently. The first audit's
clutter is fixed. What fails now is the path through the work, and two places
where the work has no exit.

| # | Change | Why it is workflow, not presentation |
| --- | --- | --- |
| W1 | **Closeout exit.** Add a way to resolve a checked-in passenger who did not board, and their bag: record a no-show and offload. | A flight with any outstanding passenger can never close. No wording fixes that. It is rank 6 in [next feature priorities](../next-feature-priorities.md). Source claim: the source keeps an "Unable to board" list and closes the flight only when tasks are complete |
| W2 | **Gate next-task sequence.** Replace the three acknowledgements and scattered time notices with one ordered, timed task list that ends in closeout. | It changes what the gate agent does and in what order. It also gives the operator a single place for "what now" |
| W3 | **Check-in gating by alerts.** Block check-in up front for a review hold, the same way it is blocked for a missing seat. Show the block as a tab badge. Make passes and bags the visible next steps for the party. | It reverses implementation decision 20 in the specification, which sends a held passenger and lets the service refuse |
| W4 | **Presenter controls outside Developer mode.** A small demo strip: clock state, "advance to next step", play and pause, and "scan a sample pass". | It reverses a decision not taken in the specification ("No separate Demo controls strip"). Without it the clean view cannot run the story |

Not proposed as workflow changes for the POC: standby, gate seat change,
unboard and reboard, travel documents, multiple bags, rebooking. They remain
gaps. Manual boarding without a pass stays out, as
[ADR 0006](../adr/0006-barcode-presentations-and-boarding-authority.md)
requires. W4 uses the existing sample passes instead.

No item here needs Worldstream or a kernel dependency.

## Improvement plan

Sizes are rough. **S** is about a day. **M** is two to four days. **L** is one
to two weeks. Each UI item follows the
[Storybook workflow](../development/ui-platform-controls.md#storybook-workflow).

### Before the POC

| # | Item | Covers | Size |
| --- | --- | --- | --- |
| 1 | Land the seven in-progress usability tickets. Fix the failed browser acceptance. Commit | State of the earlier work | M, unknown until the failure is read |
| 2 | Demo strip: paused marker beside "Now", advance to next milestone, play and pause, sample pass scan. Visible in the Demo realm without Developer mode | B-01, W4 | M |
| 3 | Closeout exit: no-show and bag offload with a reason, from the outstanding list | B-02, W1 | L. Needs a short specification first |
| 4 | Gate next-task timeline with countdowns. Fold readiness, boarding open, boarding close and closeout into it. Remove the duplicate Passenger list tab | B-03, B-09, W2 | M |
| 5 | Shared record header band on Lobby, in the source format. Add station, desk, time and agent to the top bar | B-09 | M |
| 6 | Lobby flow: hold blocks check-in with a "Resolve hold" link, one selection model, confirmation after hold resolution, filter reset, "Print passes" for the party, "Change seat" | B-06, B-07, W3 | M |
| 7 | Activity feed on Gate and Lobby: time, what happened, by whom (You, Simulated agent, AI) | B-04 | M |
| 8 | AI in the default demo: scripted "Delegate exception" for the Visitor demo, plain task wording, passenger and flight in the task header | B-05 | M. Needs an access decision |
| 9 | Synthetic records: unique names per flight, record locators that do not look like flight numbers | B-12 | M. Fixtures and tests change |
| 10 | Wording pass: B-11 table, results that state the outcome, one reader statement | B-08, B-10, B-11 | S |
| 11 | Recover from a stale client reference: explain it and offer "Set up this desk again" | B-13 | S |
| 12 | Route `/app/` to Demo access when named sign-in is off | B-14 | S |

Suggested order: 1, then 2 and 12 so the demo can run, then 4, 5 and 6 as one
design pass in the source format, then 3, 7 and 8, then 9, 10 and 11.

### Can wait

| Item | Covers | Size |
| --- | --- | --- |
| Narrow icon rail and Manage menu | Source format | M |
| Station Board simplification and flight state column | B-14 | M |
| Per-cabin counts matrix on Gate | Source format | S |
| Seat legend swatches, seat panel heading clip | A-10, B-14 | S |
| Re-measure 1280 × 800, row heights, targets, text size | A-12 | S |
| Bag form: explain the one-bag limit and the weight limit inline | B-07 | S |
| Standby, unboard and reboard, travel documents, multiple bags | Workflow gaps | L each |

## Decisions, 2026-11-28

The user answered these questions the same day. The answers are in the
[white-label operations format](../specifications/white-label-operations-format.md#decisions).
Two change this proposal. The user declined the demo strip (W4, plan item 2)
and chose a hands-on audience with a facilitator who runs the clock. Plan
item 2 becomes "show clock state and prove the facilitator-run shared run".
The POC date, audience and scenario remain open.

## Questions as asked

1. **Source format.** Confirm that the white-label source layout replaces
   "fresh neutral UI" from the baseline. Confirm the limit: structure and flow
   only, no names, colors, logos or icon art. This should be recorded as a
   decision before design starts.
2. **Demo strip.** Accept presenter controls outside Developer mode in the Demo
   realm? This reverses "No separate Demo controls strip".
3. **Sample pass in the agent view.** Is "scan a sample pass" acceptable as a
   demo control, given ADR 0006 keeps boarding tied to a pass?
4. **Closeout exit.** What is the smallest acceptable rule: no-show with a
   reason and automatic bag offload, or separate passenger and bag decisions?
5. **Hold gating.** Reverse decision 20 so a review hold blocks check-in before
   the request is sent?
6. **AI in the Visitor demo.** Grant the scripted AI task path to visitors, or
   show AI only in the Staff lab and named workspaces?
7. **POC script.** Who drives, which scenario, which flight, and on what date?
   The plan above assumes one presenter, the Normal departure and one flight
   from check-in to closeout.
8. **Record locators.** Change the synthetic PNR format? It touches fixtures,
   browser tests and the paired reader samples.
