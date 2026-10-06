---
status: accepted
date: 2026-10-05
---

# Scope scanner input to an armed Gate workstation

Pair each browser emulator exclusively with one authorized Gate workstation
and reader. Several desks may observe and board the same departure through
their own readers. A flight-wide scanner destination would blur the employee
and reader context required by the existing boarding authority.

New scans require an explicitly armed Gate context and an online connection.
The flight's Boarding view can be in the background while the emulator is in
use. Leaving that view, closing the Gate window, or signing out pauses new
scanner input at that desk. This does not pause the departure for other
workstations. Connectivity loss pauses new input rather than collecting a
delayed offline boarding queue.

An admitted attempt retains its identity and remains recoverable. A sent scan
with uncertain admission must resolve under its original context; it cannot
silently become a later boarding request. A transport acknowledgement cannot
establish boarding success. The user accepted these boundaries in Q5–Q7,
Q9–Q14, Q17, and Q20 of the
[scanner specification](../specifications/boarding-pass-scanner-requirements.md).

Open emulator launches and pairs a tab in the same browser. Gate refresh and
service restart require fresh pairing and explicit arming for new scans;
ordinary socket reconnection can reuse a still-valid pairing. Gate owns an
explicit Replace emulator action. Replacement revokes the previous connection's
new-scan access and preserves original-request recovery. Changing flight requires
explicit reader binding, readiness, and arming. Returning to Boarding requires
explicit arming. Original attempts retain their original contexts.

Run reset revokes pairing and clears the loaded pass. Joining a replacement run
requires fresh pairing and arming. Recovery preserves authorized original-run
outcomes and cannot retarget an old attempt to the replacement.

Admit at most one unresolved scan per reader in the first version. Pause,
inspection, pairing management, and original recovery remain available while
that scan is unresolved. Other workstations can continue independently.
