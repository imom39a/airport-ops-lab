# White-label operations format

Date: 2026-11-28. Status: decisions confirmed, implementation in progress.
The user authorized implementation of tickets 08 to 19 on 2026-11-28. The user
put ticket 14, the closeout exit, on hold the same day.
The user answered the seven decision tickets in
`.scratch/poc-usability-white-label/` on 2026-11-28. Their answers are under
[Decisions](#decisions). The white-label limit is
[ADR 0018](../adr/0018-white-label-source-format.md).

The user asked on 2026-11-28 to reuse the layout and flow of the source
application as a white-label format, because its usability is good. This
specification turns that request and the
[POC usability proposal](../research/poc-usability-proposal-2026-11-28.md)
into a screen format. Finding IDs such as B-03 and change IDs such as W2 refer
to the proposal. Terms follow the [glossary](../CONTEXT.md).

It builds on the
[agent usability and Developer mode specification](agent-usability-and-developer-mode.md).
That specification's rules for Developer mode, vocabulary and unconfirmed
requests stay in force unless this document says otherwise.

## Status of each statement

- **Confirmed:** the user asked for it in their own words.
- **Source claim:** shown in `context/source-captures/`. It describes a 2024
  application. It is evidence for structure, not an approved requirement.
- **Design assumption:** proposed here. It needs review.

## Goals

1. An operator always sees where they are, what state the record is in, and
   what to do next.
2. Audience members work a departure hands-on in the agent view, from
   check-in to closeout, while a facilitator runs the clock.
3. Work by other actors, simulated or AI, is visible and attributed.

## White-label limits

**Confirmed:** layout and flow come from the source application, as a
white-label.

**Confirmed, decision 01:**

- Reuse the arrangement of regions, the order of steps and the kinds of facts
  each region holds.
- Do not reuse names, logos, colors, icon art, illustrations, typefaces or any
  passenger text from the source.
- Keep the owned controls and semantic tokens in `packages/ui`. Add a shared
  control when two features need the same pattern.
- Keep the screenshots local and unchanged. Do not transcribe their branding.
- Leave out regions for work the platform does not implement. Do not show
  empty tabs.

This replaces "fresh neutral UI" in the
[baseline](airline-operations-baseline.md). "Faithful workflows" stays.

## Out of scope

- Standby, gate seat change, unboard and reboard, travel documents, frequent
  flyer, upgrades, tickets, connections, multiple bags and rebooking.
- Manual boarding without a pass.
  [ADR 0006](../adr/0006-barcode-presentations-and-boarding-authority.md)
  stays as written.
- Tablet and touch layouts.
- Changes to roles and grants, except the AI access in decision 05.
- A Demo controls strip. Decision 02 declined it.
- Worldstream. This format adds no kernel dependency.

## Shell

**Source claim:** a top bar holds the date, a live clock, global search, alerts
and the agent's name. A narrow icon rail holds the work areas.

**Design assumption:**

| Region | Content |
| --- | --- |
| Top bar, left | Global search. It is the only search field on a screen |
| Top bar, right | Station, desk, station time, the "Synthetic demo" label |
| Sidebar, bottom | The agent's name and "Sign out". The name shows once, so it stays where it already is |
| Clock | Shows "Paused" beside the time when the simulation clock is paused |
| Navigation | Lobby, Gate, Station Board, AI tasks. Manage areas and Settings move into one menu |
| Desk return | Lobby and Gate in navigation return to the record the agent last had open at that desk |

The narrow icon rail can follow the POC. Until then the current sidebar keeps
its width and drops the Manage links into the menu.

## Record header band

**Source claim:** one band sits above every PNR screen and every flight screen.
It holds the record locator, flight, route with station names, a cutoff
countdown, date, departure time and gate, duration and status flags.

**Design assumption:** Lobby and Gate share one band component. The current
Gate band is the model.

| Slot | Reservation (Lobby) | Flight (Gate) |
| --- | --- | --- |
| Identity | Record locator and party size | Flight number |
| Route | Origin → destination, with station names | Same |
| When | Date, departure time, gate | Same |
| State | Party check-in state, for example "1 of 2 checked in" | Boarding state |
| Countdown | Time to check-in close | Time to the next timeline task |
| Counts | Bags, holds | Boarded / checked in, to board, holds |
| Alerts | Blocking alerts for the party | Reader state, stated once |

The band replaces the "Lobby" page title, its subtitle and the thin "Flight"
panel. Flight details stay behind a disclosure in the band.

## Lobby: reservation view

**Source claim:** service tabs sit under the band. A tab carries a red count
when it blocks check-in. "Select all" sits above the passenger rows. All
passengers are selected by default. Check-in is disabled while a red alert
remains.

**Design assumption:**

1. Tabs are Overview, Seats, Bags and History. A tab shows a count badge when
   it blocks check-in for a selected passenger.
2. One selection model. The checkbox selects for the party action. The focused
   row drives the details panel. Ticking a checkbox also focuses that row.
3. The check-in action lists every blocker for the selected passengers beside
   the button, each with a direct action: "Choose seat", "Resolve hold".
4. **Confirmed, decision 04:** a review hold blocks check-in before the
   request is sent, the same way a missing seat does.
5. The hold dialog states the hold reason and what to verify. After it closes,
   the row shows "Hold resolved" and any hold filter resets.
6. After check-in the action area becomes "Print boarding passes" for the
   checked-in party, with "Add bags" beside it.
7. Results appear in the row they describe. A result names the outcome, for
   example "Checked in" or "Boarding pass printed". It never reads "Completed".
8. "Choose seat" reads "Change seat" once a seat is assigned. After a seat is
   assigned the result offers the next selected passenger without a seat. The
   move is one press, so the assignment result stays on screen.

## Gate: flight view

**Source claim:** the flight header holds a "Next task" control with a
countdown, a "Boarding begins in" countdown and a live clock. Opening the
control lists the tasks in order, each with a time before departure. Flight
closeout is the last task and is available only when the earlier tasks are
complete. Tabs under the header are Customers, Standby, Unable to board and
Connections.

**Design assumption:** the platform's timeline holds only work it implements.

| Order | Task | Opens | Done when |
| --- | --- | --- | --- |
| 1 | Prepare gate | Flight opened at the gate | Gate, aircraft and reader are acknowledged |
| 2 | Start boarding | Boarding open time | Boarding is started |
| 3 | Board passengers | Boarding started | Boarding close time, or all checked-in passengers boarded |
| 4 | Pause boarding | Any time during boarding | Boarding is paused |
| 5 | Reconcile | Closeout time | No checked-in passenger is unboarded and no checked bag is unloaded, or each is resolved |
| 6 | Close out flight | Reconcile done | Flight is closed |

Rules:

1. The band shows the current task and a countdown to the next time gate.
2. The full timeline opens from the band. Each task shows its state: done,
   current, waiting until a time, or blocked with a reason.
3. The three readiness acknowledgements become the checklist of task 1.
   "Crew ready" is shown as a labelled fact with its source.
4. Tabs are Passengers, Not boarded and Holds. They are three views of one
   list. The scan panel and passenger details stay on the right in every tab.
   The duplicate "Passenger list" tab goes away in the agent view. Developer
   mode keeps the full-width "Passenger list" and a "Closeout" tab as extra
   tools.
5. Closeout is the panel for tasks 5 and 6, opened from the timeline. Its
   notice sits above the lists it refers to.
6. **Confirmed, decision 03:** task 5 offers "Record no-show" for each
   outstanding passenger, with a required reason. It offloads that passenger's
   unloaded bags in the same step. It is available from closeout time only.
   **On hold:** the user put this rule on hold on 2026-11-28. The draft is the
   [closeout no-show specification](closeout-no-show.md). Until it is built, a
   flight with a checked-in passenger who did not board cannot close out.
7. Reader state appears once, in the band. The scan panel says how to scan at
   this desk. It shows reader buttons only when a paired reader exists.

## Clock and facilitation

**Confirmed, decisions 02 and 06:** no Demo controls strip is added. Clock
controls and sample passes stay behind Developer mode and Lab. The POC is
hands-on. A facilitator runs the clock for a shared run. Audience desks stay in
the agent view.

**Confirmed, decision 08:** a Gate desk opens its boarding pass reader in the
agent view. The audience scans passes hands-on. The reader lists the passes
issued for the paired flight, so it also gives an audience desk a pass to
present.

**Design assumption:**

- The agent view shows "Paused" beside the time when the clock is paused.
- When the facilitator moves the clock, an audience desk updates its time,
  current task and counts without a reload.
- A short facilitator guide records how to share a run and move the clock.
- Gate boarding needs a pass. A reader belongs to one Gate desk. The trial on
  2026-11-28 showed that a facilitator's reader cannot present a pass to an
  audience desk. Each Gate desk therefore opens its own reader.

The trial ran one facilitator and two audience desks on a shared staff run. The
[facilitator guide](../development/poc-facilitator-guide.md) records the steps.

## Activity

**Design assumption:** Gate and Lobby each have an "Activity" disclosure tied
to the open flight or reservation. A row holds the time, what happened in plain
words, and the actor: "You", a named desk, "Simulated agent" or "AI". It reuses
the history wording in `history-wording.ts`.

When a count in the band changes because of another actor, the band marks it
until the operator opens Activity.

## AI tasks

**Confirmed, decision 05:** the Visitor demo can start "Delegate exception"
for a passenger with a review hold, using the scripted runner. Model-backed
tasks stay in named workspaces.

**Design assumption:**

1. A task header names the passenger and flight it concerns.
2. A task shows four parts in this order: what was asked, what the AI
   proposes, what it needs from you, what it did.
3. Agent wording replaces internal wording.

| Today | Use |
| --- | --- |
| "Bounded task complete" | "Task complete" |
| "Resolve with your approval" | "Fix it, with my approval" |
| "This delegation ends 11/28/2026, 10:55:43 AM" | "The AI can work on this until 10:55" |
| "prepared" | "Waiting for your approval" |
| "The original execution cannot be proven. Native review is required." | "We could not confirm what the AI did. Check the passenger yourself." |
| "Agent action accounting" | "What the AI did" |

4. AI actions appear in Activity with the actor "AI".

## Synthetic records

**Confirmed, decision 07:** reservations use six-character synthetic locators.
"LAB" stays for flight numbers.

**Design assumption:** a flight holds no two passengers with the same full
name. A record locator cannot be mistaken for a flight number.

## Acceptance

On audience desks in a shared run, Developer mode off, at 1440 × 900 and
1280 × 800, with a facilitator moving the clock:

1. An audience member completes this script without Developer mode and without
   opening Lab. Gate boarding follows the result of the reader test above: find a party by surname, assign seats, check in, print passes,
   accept a bag, open the flight at the gate, prepare the gate, board the party,
   resolve one passenger who did not board, close out the flight.
2. Every Lobby and Gate screen shows station, desk, time and the open record in
   the same positions.
3. At each step the screen names the next action and, when time-gated, the time.
4. No action is offered that the service will refuse for a reason the screen
   already knows.
5. A count that changes without the operator's action has a matching Activity
   row with its actor.
6. Each action's result names what happened, in the place it happened.
7. The acceptance rules of the
   [agent usability specification](agent-usability-and-developer-mode.md#acceptance)
   still pass.

Each UI ticket follows the
[Storybook workflow](../development/ui-platform-controls.md#storybook-workflow)
and the [execution workflow](../agents/execution-workflow.md).

## Decisions

The user answered each from offered options on 2026-11-28.

| # | Decision | Answer |
| --- | --- | --- |
| 01 | White-label limits | Structure and flow only. Unbuilt tabs are left out. Recorded in ADR 0018 |
| 02 | Presenter controls outside Developer mode | No. Developer mode and Lab keep them |
| 03 | Closeout exit rule | "Record no-show" with a required reason. Bags offload in the same step |
| 04 | Review hold blocks check-in up front | Yes. Reverses implementation decision 20 of the earlier specification |
| 05 | AI task access in the Visitor demo | The scripted "Delegate exception" path only |
| 06 | How the POC runs | Hands-on by the audience. A facilitator runs the clock |
| 07 | Record locator format | Six-character synthetic locators |

The user answered three further questions on 2026-11-28, after the facilitator
trial.

| # | Decision | Answer |
| --- | --- | --- |
| 08 | Gate boarding at audience desks | The reader opens in the agent view. This loosens decision 02 for the reader only. Clock controls and sample pass buttons stay behind Developer mode |
| 09 | Synthetic records scope | Full change now: a new fixture version with unique names and new locators, and every dependent test |
| 10 | AI access in the Visitor demo | Real agent authority for one scripted Gate task. Proposed in ADR 0019. It needs a security review before code |

Still open: the POC date, the audience and the scenario. The baseline
specification still reads "fresh neutral UI". ADR 0018 replaces that phrase.
The baseline text itself was not edited.
