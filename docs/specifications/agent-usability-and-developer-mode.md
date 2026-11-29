# Agent usability and Developer mode

Date: 2026-11-23. Status: authorized implementation. The user authorized all
seven tickets on 2026-11-23. Delivered behavior and its limits are in the
[development guide](../development/agent-view-and-developer-mode.md).
Tickets are in `.scratch/agent-usability-developer-mode/`.

The user asked for a usability audit of the workflow proof of concept. They
asked for better usability for gate agents and lobby agents, and for
developer-oriented UI to move behind a setting called Developer mode. The user
confirmed the design in an interview on 2026-11-23. The baseline was measured
after that interview and added seven proposals. The user confirmed those the
same day. They are listed under
[Confirmed after measurement](#confirmed-after-measurement).

The evidence is in the
[agent usability audit](../research/workstation-ux-audit-2026-11-23.md).
Finding IDs such as A-03 refer to it. Terms follow the
[glossary](../CONTEXT.md).

## Goals

1. A lobby agent or gate agent sees only what serves a passenger or a flight.
2. Developer and presenter tooling stays available behind one switch.
3. The eleven core tasks in the audit take fewer actions, with no dead ends.

## Out of scope

- New workflows. Standby, gate seat change, offload, rebooking, document checks
  and manual boarding remain gaps.
- Tablet and touch layouts. The target is a desktop workstation with keyboard,
  mouse and a handheld scanner.
- Changes to roles, grants, permissions or module rollout.
- Changes to the admin modules, the Demo access page or sign-in.
- Worldstream. This design adds no kernel dependency.

## Audiences

**Lobby agent** and **gate agent** are one role, the airport agent, at
different desks. They have the same permissions. An agent who covers both
changes desk, not account.

| Tier | Contains | Reached by |
| --- | --- | --- |
| Agent view | Lobby, Gate, Station Board, AI tasks | Default for everyone |
| Admin areas | Sources, Client names, Customer fields, Administration | Existing grants. Unchanged |
| Developer mode | Lab, run and environment tooling, emulators, identifiers, recovery tooling | The Developer mode switch |

## Developer mode

### Rules

1. Developer mode changes what is shown. It grants no permission. Existing
   grants still decide every action.
2. It is a per-user switch, off by default, remembered in the browser.
3. Every user can see the switch.
4. Developer detail appears in place, beside what it describes, with a quiet
   visual marker.
5. While it is on, the header shows a "Developer mode" badge. Selecting the
   badge turns it off.
6. A facilitator-only item needs the facilitator role and Developer mode.
7. One shared mechanism gates all developer content. Features do not each
   invent their own check.

### Settings

Settings is a dialog opened from the account area. It holds Theme and
Developer mode. This needs a new Switch control in `packages/ui`, with a
`Controls/Switch` story. The theme button leaves the header.

### What moves behind Developer mode

| Area | Items |
| --- | --- |
| Shell | Overview page, "Refresh access", "Refresh client binding", client code, "Client setup", "Original operations", the realm links, raw role strings |
| Home | Operating run picker, run invitation, operating update notice, synthetic environment selector, environment health, retired flight history, ramp dependencies, training comparison, operating context panel |
| Lobby | Run, role, clock and connection strip. "Original …" lines and "Resolve original …" buttons. Pass token field. Document and passenger revisions. Device IDs. History command names, actor IDs, job IDs and wall-clock stamps |
| Gate | Sample passes, emulator controls, pairing history, the registration footer, scan IDs, "Original boarding details" |
| Station Board | "Emulator run" picker, "Refresh runs", source status and source metadata, "Aircraft ID" on rows |
| AI tasks | Task and authority identities, mandate renewal, action originals |
| Modules | Lab. The reader emulator document |

### What stays visible in every mode

- The "Synthetic demo" label. It prevents anyone mistaking synthetic records
  for real ones.
- The desk name and location, without the client code.
- The Demo access page and sign-in, which precede the session.

### Accepted consequences

- A presenter turns Developer mode on to drive the simulator.
- A gate demo without a physical reader needed Developer mode on, because the
  emulator and sample passes sat behind it. Decision 08 of the
  [white-label operations format](white-label-operations-format.md) changed
  this on 2026-11-28: a Gate desk opens its reader in the agent view. Sample
  passes stay behind Developer mode. No manual boarding path is added.
  Boarding authority stays as
  [ADR 0006](../adr/0006-barcode-presentations-and-boarding-authority.md)
  defines it.

## Agent experience

### Desk choice and landing

1. On first entry the agent chooses Lobby or Gate. The choice is remembered in
   the browser. Later visits land on that desk.
2. The agent can switch desk from the sidebar at any time.
3. The desk choice only decides where the agent lands. Workstation registration
   keeps its current behavior.
4. Home stops being a separate stop. Its search and its departures list become
   the top of each desk.
5. Lobby opens on passenger search, with focus in the search field. It lists
   the station's departures and the agent's recent reservations.
6. Gate opens on the station's departures. Choosing a flight opens its boarding
   view.
7. Lobby and Gate in the sidebar always open a working screen. Neither shows
   "Selected context unavailable" (A-02).
8. Choosing a reservation opens it in Lobby directly, with the party selected.
   The intermediate selection step goes away.

### Navigation

With Developer mode off, the sidebar holds Lobby, Gate, Station Board and AI
tasks. Users with grants also see the Manage group. Modules the user cannot
open are not listed.

The header search is a real text field. It searches from any screen and opens
results in the current desk (A-13).

### Words

Agent-facing labels use one term per concept.

| Use | Replace |
| --- | --- |
| Passenger | Traveller, Gate traveller |
| Lobby | Passenger Desk |
| Passenger list | Roster, Manifest, Gate travellers |
| Closeout | Departure reconciliation, as a tab or action label |
| Boarding pass | Virtual boarding pass, virtual token, synthetic pass |
| AI tasks | Agent work |
| Checked in | Accepted, as the passenger state shown to agents |
| Pause boarding | Stop boarding |
| Airport agent | Raw role strings |

Messages describe the operation, not the simulator or the URL.

| Today | Agent view |
| --- | --- |
| "Boarding has not opened. Advance simulation time from Lab controls." | "Boarding opens at 13:30." |
| "Stop boarding, wait until closeout time…" | "Closeout opens at 13:50. Pause boarding first." |
| "Completed · Operation completed." | "Seat 14C assigned to Maya Rios." |
| "Boarding completed" after one scan | "Boarded · Maya Rios · 14C" |
| "Selected context unavailable…" | Never shown. The desk opens its landing screen |

In Developer mode, a time-gated message adds a shortcut to the Lab clock
controls.

### Prerequisites before failure

An action that cannot succeed says why before the agent tries it (A-03).

- Check-in for a passenger without a seat is not offered. The row says "Needs
  seat" with a link to Seats.
- The check-in button never reads "Check in 0 selected".
- Results from an earlier attempt clear when the passenger's state changes
  (A-09).
- A search by name shows reservation results first and omits an empty flight
  section (A-09).

### Unconfirmed requests

This is the one new agent behavior. When a request does not confirm, the agent
view shows a plain inline notice at the action, for example "Your check-in for
Maya Rios did not confirm", with one "Check again" button. It reuses the
existing original recovery. Operation IDs and the "Original operations" page
appear only in Developer mode (A-05).

The notice blocks only what the unconfirmed request makes unsafe. The exact
scope follows the existing recovery rules and is settled in the ticket.

### Lobby

- The passenger list supports the filters Gate has: review hold,
  not checked in, checked in (A-14).
- The seat map opens scrolled to the passenger's cabin and first free seat
  (A-10).
- The primary action for the current step stays in view at 1280 × 800 (A-10).
- History shows time, the action in plain words, who did it and the outcome.
  One agent action is one row (A-07).

### Gate

- One status band stays at the top: flight, gate, departure time, boarding
  state, reader state and counts. Reader state appears once (A-08).
- Blockers sit directly under the band, in a warning tone, each with its next
  step (A-04).
- A reader warning and a working scan field never appear together. If the
  reader cannot board, the scan field says so (A-08).
- A passenger with a review hold offers a next step: delegate to AI when the
  agent has access, or open the passenger in Lobby (A-06).
- Counts use one population. "Checked in" and "Booked" are labelled when both
  appear (A-08).

### AI tasks

AI-assisted work is the purpose of the lab and stays in the agent view. A task
shows its goal, the plan as plain steps, approve and reject, and the outcome of
each step. Identities, mandates and action originals appear only in Developer
mode.

### Keyboard

Keyboard support means focus management. This pass adds no custom hotkeys, in
line with the [baseline](airline-operations-baseline.md).

- During boarding the scan field holds focus and takes it back after every
  result. This already works and must keep working.
- The search field has focus when a desk opens.
- Enter completes the primary action of the current step.
- Tab order follows the task order.

### Layout

- Review at 1440 × 900 and 1280 × 800.
- Passenger list rows are 36 to 40 px. At least 12 passengers are visible
  beside the passenger details.
- Every clickable control is at least 36 px high. Checkbox hit areas included.
- Operational text is at least 14 px.

## Relocated action

"Request gate change" moves from Sources to Gate, shown where a connected
source supports it. The provider "Check in selected" and "Board selected"
actions stay in Customer fields until the provider integration is decided.

## Acceptance

With Developer mode off, in the Visitor demo at 1280 × 800:

1. No operation ID, run ID, revision number, device ID or raw role string
   appears on Lobby, Gate, Station Board or AI tasks.
2. Lab, Overview and "Original operations" are absent from navigation.
3. Lobby and Gate open a working screen from the sidebar.
4. Each core task meets its target.

| Task | Today | Target |
| --- | --- | --- |
| L1. Check in a party found by surname, seats assigned | 5 actions, 1 scroll | 4 actions, no scroll |
| L1. Same, seats not assigned | 14 actions, one failed attempt | No failed attempt |
| L2. Change a seat, from an open reservation | 3 actions, 1 scroll | 3 actions, no scroll |
| L4. Resolve a hold and check in | 8 actions | 7 actions, hold found by filter |
| G1. Open a flight, complete readiness, start boarding | 5 actions, plus a simulator detour | 5 actions. The blocker states the opening time |
| G3. Rejected scan | Reason shown | Reason and next step shown |
| G4. Find a passenger with a hold | No next step | Next step offered |

With Developer mode on, every item in "What moves behind Developer mode" is
reachable, and no agent-view behavior changes.

Each UI ticket follows the
[Storybook workflow](../development/ui-platform-controls.md#storybook-workflow)
and the [execution workflow](../agents/execution-workflow.md). Stories cover
both modes where a component differs between them.

## Delivery order

| # | Ticket | Covers |
| --- | --- | --- |
| 1 | Switch control, Settings dialog, Developer mode, and gating of developer content | A-01, A-05 |
| 2 | Desk choice and the Lobby and Gate landing screens | A-02, A-10, A-13, A-14 |
| 3 | Vocabulary and message wording | A-04, A-11 |
| 4 | Prerequisites before failure, and inline recovery for unconfirmed requests | A-03, A-05, A-09 |
| 5 | Gate status band, hold next step, focus and layout targets | A-06, A-08, A-12 |
| 6 | Plain history and simplified AI tasks | A-07 |

Ticket 1 comes first. It removes the most clutter for the least risk, and it
changes no agent behavior. The SSR display bug (A-15) is a separate small
ticket. "Request gate change" moves with ticket 5.

## Confirmed after measurement

The interview did not cover these. They come from the measured baseline. The
user confirmed them on 2026-11-23.

1. Rename the passenger state "Accepted" to "Checked in" in agent labels. The
   glossary term "Check-in acceptance" stays as the domain term.
2. Rename the "Stop boarding" button to "Pause boarding".
3. Do not offer check-in before its prerequisite is met (A-03).
4. Give Lobby the passenger filters that Gate has (A-14).
5. Offer a next step for a review hold at the gate (A-06).
6. Make the header search a working text field (A-13).
7. The targets in the acceptance table.

## Decisions made during implementation

These follow from the code as built. Each keeps an agreed rule and narrows how
it is met.

1. **Landing screens reuse Home.** The Home module is the desk landing. Its
   heading is "Find a passenger" at the Lobby desk and "Departures" at the Gate
   desk. Lobby and Gate with nothing open redirect to it.
2. **Home task addresses remain.** The flight and reservation tasks under Home
   still open by address and from a Station Board handoff. The landing buttons
   no longer lead to them.
3. **Lobby already had passenger filters.** The filters existed on the flight
   passenger list. The landing did not lead there. A flight's Lobby button now
   opens that list.
4. **An unconfirmed request still blocks the whole operation.** The existing
   recovery rules allow one unresolved original per actor and run. The agent
   view changes how the agent recovers, not what is blocked.
5. **"Request gate change" is linked, not moved.** Gate shows the link in a
   connected workspace with Sources access. The form stays in Sources because
   it depends on the source request controller and its original recovery.
6. **Some labels differ by mode.** Developer mode keeps the original recovery
   wording, such as "Resolve original check-in". The agent view says "Check
   again". Both call the same recovery.
7. **A desk switch clears the search.** Returning to the same desk keeps it, as
   the earlier navigation work requires.
8. **Station Board keeps an operation picker for agents** when more than one
   operation is assigned. It shows no run identifier.
9. **The hold reason in the Gate list is one line.** It truncates in the row and
   shows in full in the passenger details. Rows stay one height.
10. **Home keeps an "Operation" picker for agents** when no operation is open
    and at least one is assigned. A single active operation opens by itself.
    The picker shows no run identifier.
11. **A replaced or blocked operation still tells the agent.** The notice says
    the operation was replaced and offers to continue in the current one.
12. **Agents may extend an AI delegation.** The renewal form stays in the agent
    view as "Extend this delegation". Hiding it would leave an agent unable to
    finish a task whose time ran out.
13. **"Needs seat" is a button in the passenger row.** It opens Seats for that
    passenger. Selected passengers who are not ready also appear in one list
    with the same action.
14. **Blockers sit at the top of the Boarding and Closeout panels**, in a
    warning tone. The band stays one line so twelve passengers fit.
15. **The paired reader is described in a sentence** beside its Arm and Pause
    buttons. The band holds the only reader status.
16. **The workspace picker hides** when the participant has one workspace.
17. **The agent view shows the station time.** The Gate band and the Lobby
    flight panel show "Now". The clock speed and the word "simulation" stay in
    Developer mode.
18. **A rejected scan names the next step**, by rejection reason.
19. **Hidden areas still open by address.** Lab, "Original operations" and the
    reader emulator leave navigation only. Their own grants still apply, which
    follows from rule 1.
20. **Check-in holds back only a passenger without a seat.** That passenger
    stays selected and shows "Needs seat". A passenger with a review hold is
    still sent, and the service reply names the hold, as before.
    **Reversed on 2026-11-28** by decision 04 of the
    [white-label operations format](white-label-operations-format.md): a review
    hold now blocks check-in before the request is sent, with "Resolve hold"
    beside it.
21. **The next step after a rejected scan shows in the agent view.** Developer
    mode keeps the service message alone.

## Decisions not taken

- No ADR. Developer mode is display-only and easy to reverse. Desk choice
  changes no permission. Record an ADR if Developer mode later becomes a grant.
- No separate "Demo controls" strip. Presenters use Developer mode.
- No full Settings page. A dialog holds two settings.
