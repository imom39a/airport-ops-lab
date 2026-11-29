# POC facilitator guide

Date: 2026-11-28. This guide covers a hands-on session. Audience members work
at their own desks in the agent view. One facilitator shares a run and moves the
clock. It follows decisions 02 and 06 of the
[white-label operations format](../specifications/white-label-operations-format.md).

Every step below was run on 2026-11-28 with one facilitator and two audience
desks in separate browser profiles. Evidence is in
`.scratch/poc-usability-white-label/facilitator/`.

All records are synthetic. No live airline system is connected.

## Before the session

1. Set a staff password hash. Follow
   [Staff collaboration](running-the-lab.md#staff-collaboration). Staff sign-in
   stays off without it.
2. Start the application with the [running guide](running-the-lab.md).
3. Give each audience desk the address of Demo access: `/app/demo`. The root
   `/app/` also leads there in one step when staff sign-in for named accounts
   is off.

## Share one run

At the facilitator desk:

1. Open Demo access. Choose **Staff lab**. Enter the staff password.
2. Choose the preset **Normal departure**. Select **Create staff run**. The run
   starts paused at 13:15 station time.
3. Open **Settings** and turn **Developer mode** on. This applies to the
   facilitator's browser only. **Lab** appears in the navigation.
4. Open **Lab**. Under **Share this run**, keep the role **Airport agent**.
   Select **Create single-use invitation** once for each audience desk.
5. Give each desk its own token. A token works once and expires after 15
   minutes.

At each audience desk:

1. Open Demo access. Choose **Join invitation**.
2. Paste the token. Select **Join shared run**.
3. Choose **Lobby** or **Gate**. Leave Developer mode off.

Each desk now works the same flights. A change at one desk appears at the
others without a reload.

## Move the clock

The audience cannot move the clock. The facilitator does it for everyone.

1. Open **Lab**, then **Run controls**.
2. Under **Dated flight**, choose the departure, for example LAB102.
3. Under **Advance to milestone**, choose the milestone. Select
   **Advance and pause**.

| Milestone | Station time for LAB102 | What it unlocks |
| --- | --- | --- |
| Boarding opens | 13:30 | Start boarding at Gate |
| Check-in closes | 13:30 | Lobby check-in and bags end |
| Boarding closes | 13:55 | Reconcile and closeout |
| Closeout time | 13:55 | Close out flight |

Each audience desk shows the station time in the record band. It shows
**Paused** beside the time while the clock is paused. After the facilitator
advances the clock, each desk updates its time, its next task and its counts.

Simulated agents work while the clock moves. Advancing to **Boarding opens**
raised checked-in passengers on LAB102 from 56 to 93 in the trial. Each desk
marks the changed counts in the band. **Activity** in the band lists what
happened and who did it: "You", "Another desk", "Simulated agent" or "AI".

## Run the script

| Step | Who | Where |
| --- | --- | --- |
| Find a party by surname, assign seats, check in, print passes, accept a bag | Audience | Lobby |
| Resolve a review hold, then check in | Audience | Lobby |
| Open the flight, prepare the gate | Audience | Gate |
| Advance to **Boarding opens** | Facilitator | Lab |
| Start boarding | Audience | Gate |
| Open the reader, arm it, board passengers | Audience | Gate |
| Advance to **Boarding closes** | Facilitator | Lab |
| Pause boarding, review Closeout | Audience | Gate |

Do the Lobby steps before **Boarding opens**. Check-in closes at that time.

## Boarding at a Gate desk

Boarding needs a boarding pass. A pass reaches a Gate desk through that desk's
own reader. The first trial showed that a facilitator's reader cannot present a
pass to an audience desk. The user then decided that the reader opens in the
agent view. Each audience Gate desk now scans for itself.

At an audience Gate desk, with Developer mode off:

1. Open **Gate** and the flight. Acknowledge the gate, the aircraft and the
   reader. Each Gate desk prepares for itself.
2. After the facilitator advances to **Boarding opens**, select
   **Start boarding**.
3. Select **Open reader**. Allow the new tab. The reader lists the passes
   issued for this flight.
4. In Gate, select **Arm reader**.
5. In the reader, select **Load pass** for a checked-in passenger. Select
   **Scan loaded pass**.

The Gate desk shows "Boarded" with the passenger and seat. Every other desk on
the run shows the boarding at once. In the trial an audience desk in the agent
view boarded a passenger this way, and a second desk saw the count rise with no
reload.

The reader tab still uses lab wording, for example "Gate reader emulator" and
"Paired flight roster". Tell the audience it stands in for a handheld scanner.

A reload of the Gate screen pauses the reader. Select **Arm reader** again.

## Known limits

- **Closeout can dead-end.** A flight cannot close while a checked-in passenger
  is not boarded. The action that resolves such a passenger is on hold. See the
  [closeout no-show specification](../specifications/closeout-no-show.md). End
  the script at "review Closeout", or board every checked-in passenger first.
- **Two passengers can share a name.** LAB102 holds repeated names in the
  Normal preset. Use the seat to tell them apart until the synthetic records
  change.
- **A reset makes a new run.** Invited desks join the replacement with a new
  invitation.
- **A desk that shows "This desk's setup is out of date"** kept a reference
  from an earlier database. Select **Set up this desk again**.
