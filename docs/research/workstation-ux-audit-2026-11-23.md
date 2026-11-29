# Agent usability audit of the platform UI

Date: 2026-11-23. Status: audit. No UI change is approved by this document.
The decisions that follow from it are in the
[agent usability and Developer mode specification](../specifications/agent-usability-and-developer-mode.md).

The platform proves the workflows. It does not yet serve the people who would
use them. A lobby agent and a gate agent see run identifiers, simulator state,
recovery tooling and operation IDs on almost every screen. The operational task
is present but sits below or between that material.

This audit covers `apps/platform-ui/` after the migration. The
[October audit](workstation-ux-audit-2026-10-05.md) covered the earlier
workstation. Its Gate layout fixes survived the migration and are visible in
the current Gate screen. This audit does not repeat its findings.

## Scope and evidence

The browser review used an isolated development service with a temporary
database and the example module configuration. It used the Visitor demo, Normal
departure, at 1440 × 900. It did not use the developer's existing database.

Evidence labels:

- **Observed:** reproduced in the running application on 2026-11-23.
- **Code:** read in the current source. User impact is an inference where no
  live task reproduced it.
- **Not measured:** the Visitor demo could not reach it.

Local evidence is under `.scratch/ux-audit-2026-11-23/`, which Git excludes.
The measurements in this report remain if those files are removed.

Limits of this audit:

- Named sign-in, the Staff lab and facilitator views were not run. The Home
  panels that only those roles see are classified from code.
- AI tasks returned "Access denied" in the Visitor demo. Its findings are from
  code.
- Demo reservations hold two passengers. The party task used a party of two.
- An "action" is one click or one field entry. Scrolls are counted separately.
  No timing with real agents was done.

## Summary

| # | Finding | Priority |
| --- | --- | --- |
| A-01 | Developer panels precede the agent's work on Home | High |
| A-02 | Gate and Passenger Desk in the sidebar are dead ends | High |
| A-03 | Check-in is offered before its prerequisite and fails late | High |
| A-04 | Simulated time blocks gate work and sends the agent to Lab | High |
| A-05 | Operation IDs and recovery links follow every action | High |
| A-06 | A gate agent sees a review hold and has no next step | High |
| A-07 | Reservation history is an event log, not a history | Medium |
| A-08 | A reader warning stays while boarding succeeds | Medium |
| A-09 | Old results and old searches stay on screen | Medium |
| A-10 | Key controls sit below the fold | Medium |
| A-11 | One concept has several names | Medium |
| A-12 | Small targets and small text | Medium |
| A-13 | The header search is a link that does not focus search | Low |
| A-14 | Lobby cannot find passengers who need attention | Medium |
| A-15 | The SSR column prints "WCHR" for every SSR | Bug |

## Measured baseline

Counts start from Home with the run already started.

### Lobby

| Task | Actions | Scrolls | Result |
| --- | --- | --- | --- |
| L1. Find a party by surname and check in both passengers | 14 | 3 | Completed after one failed attempt |
| L2. Change one passenger's seat | 7 (3 from an open desk) | 1 | Completed |
| L3. Accept a bag and reprint the tag | 8 (4 from an open desk) | 0 | Completed |
| L4. Resolve a review hold, then check in | 8 | 1 | Hold resolved. Final check-in not run |
| L5. Reprint a boarding pass | 5 (1 from an open desk) | 0 | Completed |

L1 in detail: type the name, Search, Open PNR, scroll, Open Passenger Desk,
Check in. The check-in fails with "Review required · Assign a compatible seat
first" for both passengers. Then Choose seat, scroll, pick a seat, Assign,
change the seat passenger, pick, Assign, return to Overview, Check in. With
seats already assigned, L1 takes five actions.

### Gate

| Task | Actions | Result |
| --- | --- | --- |
| G1. Open a flight, complete readiness, start boarding | 12 (5 without the simulator detour) | Completed |
| G2. Board a passenger by scan | 3 with a sample pass. 0 with a real reader | Completed |
| G3. Handle a rejected scan | 2 with a sample pass | Reason shown. No next step offered |
| G4. Find a passenger and see why they have not boarded | 2 | Completed |
| G5. Close out with passengers or bags outstanding | About 10, traced to the prerequisite | Not completed. Needs simulated time |
| G6. Delegate an exception to AI and approve its plan | — | Not measured |

G1 in detail: Gate on the flight row, three readiness checks, then the blocker
"Advance simulation time from Lab controls". Then Lab, Run controls, Advance
and pause, close the dialog, Gate in the sidebar (a dead end, A-02), Home, Gate
on the flight row, Start boarding.

## Findings

### A-01 · High · Developer panels precede the agent's work on Home

**Observed.** At 1440 × 900 the "Search your operation" heading starts 533 px
down the 900 px viewport. Above it sit the "Operating run" picker, the "Join an
operating run" form with its token field, "Open retired flight history", and
the "Operating context" panel (Run, Role, Workspace, Clock, Delivery,
Workstation). Only two rows of "Upcoming departures" fit below the search.

**Code.** Facilitators and named staff see more above the search: the
synthetic environment selector, environment health (which polls every five
seconds), ramp dependencies and the training comparison
(`modules/home/index.tsx:143-160`).

None of this is work a lobby or gate agent does. All of it is how a developer
or presenter inspects the run.

### A-02 · High · Gate and Passenger Desk in the sidebar are dead ends

**Observed.** Selecting "Gate" in the sidebar shows "Selected context
unavailable. Open an exact dated flight from Home. This address cannot choose
another flight or run." Passenger Desk shows the equivalent message. The only
working route is Home, then a button on a flight or reservation.

The two modules an agent would open first cannot be opened directly. The
message describes URL rules, not what the agent should do.

### A-03 · High · Check-in is offered before its prerequisite and fails late

**Observed.** With no seat assigned, "Check in 2 selected travellers" is
enabled. Pressing it returns "Review required · Assign a compatible seat first"
once per passenger. The roster already shows the seat as "—". The agent learns
the rule only by failing.

After the seats are assigned and check-in succeeds, the button stays on screen
as "Check in 0 selected travellers".

### A-04 · High · Simulated time blocks gate work and sends the agent to Lab

**Observed.** With readiness complete, Gate shows "Boarding prerequisite ·
Boarding has not opened. Advance simulation time from Lab controls." in a
neutral tone. It does not say when boarding opens. Closeout says "Stop
boarding, wait until closeout time". It does not say what that time is.

Advancing time takes four actions in Lab, and returning to the flight takes
three more because of A-02. On return the reader shows a warning (A-08).

An agent needs the time the step opens. Only a presenter needs the control that
moves the clock.

### A-05 · High · Operation IDs and recovery links follow every action

**Observed.** Every completed action prints a line such as "Original
d175592b-19d0-48ed-b220-76e70cf24de5" and a "Resolve original check-in for
Maya Rios" button. This appeared after check-in, seat assignment, pass output,
bag acceptance, tag reprint, readiness and boarding. Other developer detail in
operational views:

- Passenger Desk context strip: "Public demo · demo", "visitor-agent",
  "636d7cf9", "Paused · 4× simulation", "Current".
- Boarding pass: "Seat 14D · revision 1", a "Virtual boarding pass token"
  field, "Virtual pass output · lobby-pass-1 · document revision 1".
- Bags: "Requested weight 18 kg · traveller revision 3",
  "Virtual bag tag output · lobby-tag-1 · document revision 1".
- Gate footer: Workstation UUID, "gate-reader-1", "Reader binding
  leg-102-20261004 · Gate B12 · Revision 1".
- Shell: "Refresh access", "Refresh client binding", "Original operations",
  "Unnamed client".
- Home: "Virtual devices" lists raw device IDs.

A success message of "Completed · Operation completed." says nothing about what
happened. The useful fact (seat 14C assigned, bag tag 9000000002 issued) is
present but surrounded by identifiers.

**Code.** An unresolved original disables every action in the run and repeats
"Original request unresolved". Recovery is on the separate "Original
operations" page (`PartyCheckIn.tsx:85`, `Boarding.tsx:59`, `Shell.tsx:55`).
This was not reproduced live.

### A-06 · High · A gate agent sees a review hold and has no next step

**Observed.** The Gate header counts "1 Holds". The passenger row and the
detail panel show "Review hold · Demo eligibility review". No control resolves
the hold, opens the passenger in Lobby, or delegates it. The Visitor demo has
no access to AI tasks, so "Delegate exception" did not appear.

**Code.** "Delegate exception" exists for roles with AI task access
(`GateAgentEntry.tsx:38-53`).

### A-07 · Medium · Reservation history is an event log, not a history

**Observed.** The History tab lists rows such as:

- Action: `completePrintJob`, `reprintDocument`.
- Actor: "device · internal:work-print-a6a395ff-…:0",
  "employee · 2639f48a-…", "Workstation d5c78106-…".
- Outcome: "committed".
- Facts: "Bag bag-pax-002-leg-102", "Output job print-a6a395ff-…",
  "Bag tag revision 1".
- Time: "13:15 Simulation · Recorded 2026-11-23T13:24:36.750Z".

One bag acceptance and one reprint produced four rows. An agent wants "13:15 ·
Bag tag 9000000002 reprinted · by you at Lobby desk 3".

### A-08 · Medium · A reader warning stays while boarding succeeds

**Observed.** After leaving Gate and returning, the panel showed "Reader
requires review · Reader context ended. Return to an authorized Gate context
and pair explicitly." "Arm reader" and "Pause reader" were disabled. Boarding
with a sample pass still succeeded under that warning.

The agent cannot tell whether the gate is able to board. The reader state also
sits in three places: the "Reader Paused" badge, a footer disclosure ("Gate
registration · Reader online"), and a setup disclosure ("Gate connected ·
Emulator offline").

Other observations on the same panel:

- A successful scan reads "Boarding completed". That reads as the whole flight.
- "Crew ready" overlaps the third readiness item.
- The header says "96 travellers" beside "0 / 58 Boarded / Accepted".

### A-09 · Medium · Old results and old searches stay on screen

**Observed.**

- After the seats were fixed, the two "Review required · Assign a compatible
  seat first" results stayed on Overview until the next check-in.
- "Back to Home" kept the earlier search for "Rios". The departures list stayed
  hidden until "Clear search".
- Home then showed "Operating update · Operation completed. · Refresh operating
  context" with no explanation.
- A surname search lists "Flight results · No flight matches this run, station,
  and departure date" above the matching reservations.

### A-10 · Medium · Key controls sit below the fold

**Observed at 1440 × 900.**

- "Open Passenger Desk" sits at 1023 px, below the viewport, on the
  reservation step.
- The first free Main cabin seat sits at 1159 px. Occupied seats fill the first
  screen.
- The flight's reservation list shows about 48 reservations with no filter and
  no status.

### A-11 · Medium · One concept has several names

**Observed.**

| Concept | Names on screen |
| --- | --- |
| The person | Passenger, Traveller, Gate traveller |
| The lobby desk | Lobby, Passenger Desk |
| The list | Passenger roster, Passenger manifest, Gate travellers, Passenger list |
| Ending the flight | Closeout, Departure reconciliation, Close out flight |
| The pass | Virtual boarding pass, Synthetic pass, Virtual boarding token, pass |
| Checked in | Check in (action), Accepted (state) |
| Pausing | Stop boarding (button), Boarding paused (state) |
| The run | Operating run, Emulator run, Demo, Run |
| Role | Visitor airport agent (Home), Visitor agent (Lab), visitor-agent (Desk, Gate, Overview) |

The glossary already fixes most of these terms. The UI does not follow it.

### A-12 · Medium · Small targets and small text

**Observed.** Roster checkboxes are 16 × 16 px. Gate passenger rows are 29 px
with 24 px name buttons. The Gate filter controls are 34 px.

**Code.** Seat labels use 0.75 rem. Some Station Board text uses 0.65 rem. The
base font is 14 px (`styles.css:87`). The baseline specification asks for 36 to
40 px rows.

### A-13 · Low · The header search is a link that does not focus search

**Observed.** "Find flight, passenger or PNR" in the header looks like a text
field. It is a link to Home. After it navigates, focus stays on the link, and
the agent must click the real search field.

### A-14 · Medium · Lobby cannot find passengers who need attention

**Observed.** Gate can filter by "Review holds" and "Not accepted". From Home,
the flight's Lobby button leads to an unfiltered reservation list with names
only. The agent must know the PNR or the name.

**Correction, 2026-11-23.** Passenger Desk already has the same filters on its
flight passenger list. No button led there. The finding is a navigation gap,
not a missing filter.

### A-15 · Bug · The SSR column prints "WCHR" for every SSR

**Code.** `Roster.tsx` renders `ssrs?.length ? "WCHR" : "—"`. Any service
request shows as a wheelchair request.

### What works

**Observed.** These should be kept.

- The Gate header gives the flight, gate, departure time, state and counts at a
  glance.
- A scan returns focus to the scan field after success and after rejection.
- A rejected scan names the reason and the passenger: "Wrong flight · This pass
  belongs to another dated flight. · Maya Rios · seat 4A".
- Check-in reports one result per passenger.
- The seat map marks free, occupied, current and selected seats.
- Party selection carries from the reservation step to Passenger Desk.
- The hold reason appears in the Gate passenger row.
- Loading, empty and error states exist on nearly every screen.

## Classification of the current UI

**Agent** means a lobby or gate agent needs it to serve a passenger or a
flight. **Admin** means a grant-gated management area. **Developer** means it
moves behind Developer mode.

### Shell

| Element | Class |
| --- | --- |
| Flight, passenger or PNR search | Agent |
| "Synthetic demo" label | Agent. Always shown |
| Theme | Agent. Moves into Settings |
| Desk name and location | Agent |
| Workspace picker | Agent when more than one workspace. Otherwise hidden |
| Overview page of module cards | Developer |
| "Refresh access", "Refresh client binding", client code, "Client setup" | Developer |
| "Original operations" | Developer |
| "Explicit demo access" and "Named employee workspace" links | Developer |
| Raw role strings | Developer |

### Home

| Element | Class |
| --- | --- |
| Search, upcoming departures, recent reservations | Agent |
| Flight context and flight details | Agent |
| Printer and reader status | Agent, with friendly names |
| Operating run picker, run invitation, operating update notice | Developer |
| Synthetic environment selector, environment health | Developer |
| Retired flight history, ramp dependencies, training comparison | Developer |
| Operating context panel | Developer, except desk and station |

### Passenger Desk

| Element | Class |
| --- | --- |
| Passenger list, filters, check-in, per-passenger results | Agent |
| Seats, bags, tag reprint, pass output and reprint | Agent |
| Review hold and its resolution dialog | Agent |
| History, in plain words | Agent |
| Run ID, role, clock and connection strip | Developer |
| "Original …" lines and "Resolve original …" buttons | Developer |
| Pass token field, document revisions, device IDs | Developer |
| History command names, actor IDs, job IDs, wall-clock stamps | Developer |

### Gate

| Element | Class |
| --- | --- |
| Flight header, state and counts | Agent |
| Readiness, start and stop boarding | Agent |
| Scan field, last result, recent scans | Agent |
| Reader state, arm and pause | Agent |
| Passenger list, filters, passenger details | Agent |
| Closeout and its outstanding lists | Agent |
| "Delegate exception" | Agent |
| Sample passes, "Load wrong-flight sample" | Developer |
| Emulator controls and pairing history | Developer |
| Gate registration footer: workstation, reader and binding IDs | Developer |
| Scan IDs and "Original boarding details" | Developer |
| The reader emulator document at `/scanner` | Developer |

### Station Board

| Element | Class |
| --- | --- |
| Filters, departures and arrivals, flight details, "Open Lobby", "Open Gate" | Agent |
| "Emulator run" picker, "Refresh runs" | Developer |
| Source status, query interval, namespace, mapping, ingestion facts | Developer |
| "Aircraft ID" on each row | Developer. The aircraft stays in flight details |

### AI tasks

| Element | Class |
| --- | --- |
| Task inbox, goal, plan steps, approve and reject, outcomes | Agent |
| Task and authority identities, mandate renewal, action originals | Developer |

### Whole modules

| Module | Class |
| --- | --- |
| Lab | Developer |
| Sources, Client names, Customer fields, Administration | Admin |
| Demo access page and sign-in | Unchanged. They precede the session |

Two operational actions sit in admin modules. "Request gate change" is in
Sources. "Check in selected" and "Board selected" for the controlled provider
are in Customer fields. The specification proposes moving the first. The second
waits for the provider integration decision.

## Workflow gaps

The source captures describe gate and lobby work that the UI does not
implement. These are gaps for
[next feature priorities](../next-feature-priorities.md). This audit does not
design them.

- Standby and upgrade handling at the gate.
- Seat change at the gate.
- Unboard, reboard, offload and no-show handling.
- Rebooking and irregular operations.
- Travel document checks.
- More than one bag, excess bags, and unaccompanied minors.
- Manual boarding without a pass. Boarding always needs a pass token.
