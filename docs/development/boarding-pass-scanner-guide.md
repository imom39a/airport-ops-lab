# Paired boarding pass reader

The Radix platform is now the main app. Use the [current platform guide](ui-platform.md#enter-demo-deliberately)
for entry and navigation. This guide retains earlier workflow details and
compatibility API examples. The [archive guide](../../legacy/README.md) owns
explicit comparison commands.

The reader emulator presents existing synthetic boarding documents to one Gate
desk through a separate browser tab. The service resolves the original issuance
and submits the established boarding command. Gate and the emulator show the
same scan identity and original operation result.

## Prepare the desk

Start the application with the [running guide](running-the-lab.md). Use a staff
Normal run for the facilitator Faults panel. Invite another airport agent when
demonstrating shared desks. Each participating Gate desk has its own reader.

1. Select the dated departure in Gate. Bind its reader to the current gate.
2. Advance the simulator to Boarding open with Run controls. Acknowledge the
   gate, aircraft and reader, then select Start boarding.
3. Select Open emulator. Allow the separate tab if the browser blocks popups.
4. Check the flight, departure date, route, gate, desk and reader in the emulator.
   Select Arm reader in Gate. Pairing begins paused and requires this action.
5. Load an existing pass from the entire paired-flight roster, then select
   Scan loaded pass. Switching to the emulator keeps a background Gate armed.

The check-in workflow creates passes. A roster row marked No pass issued has no
Load pass action. A failed print does not remove an issuance or block boarding.
Reprint makes another output copy and retains the issuance identity.

Leaving Boarding, closing Gate or signing out pauses new device input. Returning
requires explicit arming. Another desk can keep boarding with its own reader.
Changing flight requires the existing binding and readiness controls, followed
by explicit pairing replacement and arming. The old emulator keeps its original
flight context until replacement revokes it.

Open emulator rejects an existing pairing. Select Replace emulator deliberately
to replace it. Gate refresh and service restart require fresh enrollment,
pairing and arming. An ordinary emulator socket reconnect can reuse a still-valid
pairing. Disconnected readers cannot collect an offline scan queue.

## Keep the loaded document explicit

Loaded boarding pass shows the original passenger, flight, seat, issuance time,
document revision and opaque issued reference. Its PDF417 image encodes the
exact decoded payload shown in the expandable details.

Live check-in, seat and boarding status can change while these issuance facts
remain frozen. Newer pass available means the roster has a different current
issuance. Select Load latest to replace the loaded document. A seat change,
same-seat supersession, or seat A→B→A does not revive an old issuance even when
printed fields match. The original bytes remain visible in its scan history.

## Interpret results and recover

Sending is local transport progress. Received means the service durably saved
the original presentation. Validating means its result is still in progress.
Boarded requires that presentation's own committed operation receipt. Rejected
shows its parsing or operational reason. A live Boarded roster flag cannot
establish the outcome of a different or uncertain presentation.

Outcome unknown retains the original scan identity and blocks another
presentation on that run's reader. Pause, history inspection, pairing management
and recovery remain available. Other readers have independent unresolved slots.
Replacing a pairing retains its reader's unresolved slot.

Select Recover original scan to reconcile the original attempt and operation.
A repeated recovery returns the same receipt without another boarding effect.
Recovering an older history row keeps a newer unresolved scan in the current
feedback, with its own original recovery still available.
A proven absent presentation returns Not received only after the service fences
its original ingress. Arm again and make a new deliberate Scan when the context
is still valid. Use fresh pairing when that context expired. Each deliberate
Scan has a new identity; transport redelivery keeps the original identity,
payload and context. Altering an existing identity's payload rejects.

Current reader history and Previous pairing show saved presentations, including
malformed and unknown-pass rejections without passenger matches. Receiving flight
identifies the original dated Gate context. Presented flight identifies the
issuance, which can belong to another departure. Older roster and history replies
cannot replace newer live facts or saved presentations. Original-run
permissions protect history, payloads and receipts. Revocation and signout clear
protected reader data. Reset revokes the old pairing and clears its loaded pass.
Invited desks explicitly Join replacement run, pair and arm there. An old
emulator cannot redirect its input into that replacement run.

## Demonstrate faults

The separate Faults panel appears for a staff facilitator. Loading a sample
does not scan it; select Scan loaded pass afterward.

| Control | Observable result |
| --- | --- |
| Load wrong-flight pass | A real issuance from another dated flight rejects with WRONG_FLIGHT. |
| Load outdated pass | A retained superseded issuance rejects with DOCUMENT_OUTDATED. First create a newer pass through a seat change. |
| Load malformed payload | Exact malformed input stays in rejection history without a boarding operation. |
| Hide next boarding reply | The next committed effect is real, but its outward result stays unknown until original receipt recovery. |

Rejected presentations leave Hide next boarding reply armed for the next
committed presentation.

The same-seat supersession fixture belongs to controlled test run creation.
It does not add an employee reissue command or reinterpret reprint.

## Profile and measured limits

The [lab-bcbp-v1 profile](../specifications/lab-bcbp-profile-v1.md) defines one
synthetic passenger and operating leg, ASCII fields, explicit padding, version 6,
fixed conditional framing and a run-registered opaque issuance reference.
Issued lab payloads contain 156 bytes. The dated original leg resolves flight
day-of-year; the original issuance date resolves its year digit and day-of-year.
The workstation's current date does not supply missing authority.

The parser preserves exact input and reports unsupported versions, extra legs
and security blocks. Valid external fixtures can parse without a lab issuance
and cannot board. PDF417 decoding proves payload bytes, not travel entitlement,
encryption or signature authenticity. The measured subset does not claim broad
Resolution 792 conformance or physical reader interoperability.

See [scanner verification](boarding-pass-scanner-verification.md) for reproducible
public probes, profile measurements and acceptance evidence. The
[fidelity audit](boarding-pass-scanner-fidelity.md) maps every promised story,
decision and exclusion to the current assertions and records the lifecycle
repairs and added race and restart proofs.
