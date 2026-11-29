# Closeout no-show

Date: 2026-11-28. Status: on hold. The user put ticket 14 on hold on 2026-11-28.
Nothing here is built. The user answered the open point on bags: show the wait.

This specification covers ticket 14 in
`.scratch/poc-usability-white-label/`. It implements decision 03 of the
[white-label operations format](white-label-operations-format.md): Closeout
offers "Record no-show" with a required reason, and the passenger's bags
offload in the same step. The evidence is finding B-02 in the
[POC usability proposal](../research/poc-usability-proposal-2026-11-28.md).
Terms follow the [glossary](../CONTEXT.md).

## Problem

`closeoutFlight` rejects with `RECONCILIATION_REQUIRED` while any checked-in
passenger is not boarded or any checked bag is not loaded. No command resolves
such a passenger. A gate agent with one missing passenger cannot close the
flight.

## Status of each statement

- **Confirmed:** the user chose it in decision 03.
- **Design assumption:** proposed here. It needs review.

## Command

**Design assumption.** One new command, `recordNoShow`.

| Part | Value |
| --- | --- |
| Payload | `flightLegId`, `passengerLegId`, `readerId`, `reason` |
| Expected | `passengerLegRevision` |
| Reason | One of `not-at-gate`, `left-gate`, `unable-to-travel` |

The reason is required (**confirmed**). The list is short and fixed so that the
agent chooses and does not type. The labels are "Did not come to the gate",
"Left the gate area" and "Not able to travel".

## Authority

**Design assumption.** The command has the authority of `closeoutFlight`:

- The actor holds the gate operating role for the flight's station.
- The desk is the flight's gate, with the same reader readiness check.
- It adds no role and no grant.

## Preconditions

The command is rejected, with no effect, when any of these holds:

| Code | When | Message |
| --- | --- | --- |
| `CLOSEOUT_TOO_EARLY` | Before closeout time | "A no-show can be recorded from closeout time." |
| `BOARDING_ACTIVE` | Boarding is open | "Pause boarding before recording a no-show." |
| `FLIGHT_CLOSED` | The flight is closed | The existing closed-flight message |
| `PASSENGER_NOT_FOUND` | The passenger is not on this flight | "This passenger is not on this flight." |
| `NOT_CHECKED_IN` | The passenger is not checked in | "Only a checked-in passenger can be a no-show." |
| `ALREADY_BOARDED` | The passenger is boarded | "This passenger is on board." |
| `NO_SHOW_RECORDED` | A no-show is already recorded | "A no-show is already recorded for this passenger." |
| `STALE_REVISION` | The passenger record changed | The existing stale-record message |

Closeout time only is **confirmed**. Requiring a pause first matches
`closeoutFlight`.

## Effect

One committed command makes these changes together:

1. The passenger leg records `noShowObservedAt` and `noShowReason`. Its
   revision increases.
2. Each checked bag of that passenger that is not loaded records `offloadedAt`.
   Its revision increases. (**Confirmed:** bags offload in the same step.)
3. Reconciliation no longer counts that passenger or those bags.

The passenger stays checked in and keeps the seat. The record shows what
happened. The count "to board" excludes a recorded no-show.

A recorded no-show cannot board. `boardPassenger` rejects with
`NO_SHOW_RECORDED`: "A no-show is recorded for this passenger. Send them to
Lobby." Reversing a no-show is out of scope, like unboard and reboard.

`closeoutFlight` is unchanged apart from the reconciliation rule. With every
outstanding passenger resolved, it completes.

## Bags of boarded passengers

A bag of a boarded passenger is loaded by the simulated ramp. The gate agent
does not load bags. If such a bag is still not loaded at closeout time, Closeout
shows "Waiting for the ramp to load this bag". It offers no gate action.

**Confirmed, 2026-11-28:** the user chose to show the wait. No second command
is added. Ticket 14 says each outstanding bag has an action. That line of the
ticket is replaced by this answer.

## Retry and lost reply

The command uses the existing operation envelope and original recovery.

- A retry with the same operation ID returns the original receipt. It makes no
  second effect.
- A lost reply is recovered with "Check again", which reads the original and
  sends nothing.
- A second command for the same passenger with a new operation ID is rejected
  with `NO_SHOW_RECORDED`.
- A concurrent board and no-show for one passenger resolve by revision. One
  commits. The other is rejected as stale.

The transition review in the
[execution workflow](../agents/execution-workflow.md) applies.

## Screen

Closeout lists each checked-in passenger who is not boarded. Each row has
"Record no-show". The action opens a dialog that names the passenger, lists
their checked bags, asks for the reason and confirms with "Record no-show".

- Before closeout time the row action is disabled and states the time.
- While boarding is open the row action states "Pause boarding first".
- After the command the row reads "No-show recorded" with the reason and
  "1 bag offloaded".
- When no passenger and no bag is outstanding, "Close out flight" is the
  primary action.

## History and Activity wording

| Event | Wording |
| --- | --- |
| Passenger history | "No-show recorded for {name} · {reason label}" |
| With bags | "No-show recorded for {name} · {reason label} · 1 bag offloaded" |
| Rejected | "Not done" with the rejection message |

The actor follows the existing rule: "You", a named desk, "Simulated agent" or
"AI".

## Not changed

- Roles, grants and reader pairing.
- Boarding without a pass.
  [ADR 0006](../adr/0006-barcode-presentations-and-boarding-authority.md) stays
  as written.
- The no-show that `closeoutFlight` already records for passengers who never
  checked in.
- Worldstream. This adds no kernel dependency.

## Acceptance

1. With one checked-in passenger not boarded, at closeout time and with
   boarding paused, "Record no-show" with a reason commits. The passenger's
   unloaded checked bags are offloaded. "Close out flight" then completes.
2. The command is rejected before closeout time, while boarding is open, for a
   boarded passenger and for a passenger with a recorded no-show.
3. A retry and a lost reply produce one effect.
4. A scan for a recorded no-show is rejected with a next step.
5. Passenger history and Activity show the wording above.
