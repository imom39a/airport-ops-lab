# Paired boarding pass reader emulator

Status: ready-for-agent. Date: 2026-10-05.

This specification synthesizes the accepted scanner design. The user accepted
Q1–Q20, invoked to-spec, and accepted the test seams below. It defines future
behavior and is published to the project's local Markdown issue tracker.

## Problem Statement

An airport agent can board synthetic passengers in the lab through virtual
boarding tokens. The demonstration does not yet show a separate reader device
presenting an encoded boarding pass to the Gate workstation. A presenter cannot
load a flight's issued passes, send decoded BCBP data over a device connection,
or demonstrate the captured reader-to-boarding journey.

A convincing scan display alone is insufficient. The employee needs to know
which flight and reader received the presentation, which issued pass was
presented, and whether boarding actually committed. Seat changes, repeated
scans, reader changes, disconnected tabs, lost replies, and run resets must not
silently substitute a newer pass or create another boarding effect.

## Solution

Add a browser-based gate reader emulator to the existing lab. Open it from a
specific Gate workstation as a separate tab in the same browser. Pair it
exclusively with that workstation's reader and explicitly arm the dated flight's
Boarding view. Show the reader context and the paired flight's full synthetic
passenger roster, including live check-in and boarding status.

Load an existing issued boarding document and display its issuance-time details
and PDF417 barcode. Keep the loaded pass frozen until the employee explicitly
loads a replacement. Scan emulates the reader's decoded BCBP output over
WebSocket. The lab service records the presentation and resolves its original
issuance before requesting boarding through the existing command authority.
Gate and the emulator show the captured scan and its confirmed or uncertain
result. Other workstations observe shared boarding changes.

Provide durable scan history, original-result recovery, and a separate
facilitator Faults panel. Support one documented synthetic BCBP profile for one
passenger and one operating leg. Verify the encoded payload and displayed
barcode independently. Claim only that tested profile and decoding compatibility.

## User Stories

1. As an airport agent, I want to open the emulator from my Gate workstation, so that I can demonstrate scanning without installing a separate application.
2. As an airport agent, I want the emulator in a separate tab in the same browser, so that I can use the reader beside my operational workspace.
3. As an airport agent, I want the emulator paired with my specific workstation and reader, so that another desk's open flight cannot become my scan destination.
4. As an airport agent, I want flight, departure date, route, gate, and reader visible in the emulator, so that I can verify the presentation's operational context.
5. As an airport agent, I want pairing, connection, and arming status visible, so that I know when the reader can accept new input.
6. As an airport agent, I want to explicitly arm a flight's Boarding view, so that new scans use the departure I deliberately selected.
7. As an airport agent, I want Gate to remain armed while its tab is in the background, so that switching to the emulator does not interrupt scanning.
8. As an airport agent, I want leaving Boarding, closing Gate, or signing out to pause new scans at my desk, so that an abandoned context cannot accept presentations.
9. As an airport agent at another desk, I want to continue scanning when one desk pauses, so that reader presence does not become a flight-wide boarding pause.
10. As an airport agent, I want returning to Boarding to require explicit arming, so that navigation cannot silently reactivate reader input.
11. As an airport agent, I want changing flight to use the existing reader binding and readiness controls before explicit arming, so that my reader does not silently follow another departure.
12. As an airport agent, I want each participating desk to have its own paired reader, so that several authorized desks can board the same shared departure independently.
13. As an airport agent, I want Open emulator to reject automatic takeover of an existing pairing, so that another tab cannot silently replace my reader connection.
14. As an airport agent, I want an explicit Replace emulator action in Gate, so that I can replace a connection while preserving original-attempt recovery.
15. As an airport agent, I want Gate refresh or service restart to require fresh pairing and arming, so that new scans do not inherit an expired workstation context.
16. As an airport agent, I want ordinary socket reconnection to reuse a still-valid pairing, so that a brief interruption does not require unnecessary enrollment.
17. As an airport agent, I want the paired flight's entire roster in the emulator, so that I can choose any passenger participating in that departure.
18. As an airport agent, I want live check-in and boarding status beside roster passengers, so that I can see other employees' operational progress.
19. As an airport agent, I want passengers without an issued document marked No pass issued, so that the emulator does not manufacture a boarding credential.
20. As an airport agent, I want pass creation to remain in the check-in workflow, so that reader presentation does not bypass passenger acceptance.
21. As an airport agent, I want to load an existing issued pass and see its passenger, flight, seat, and issuance details, so that I know which document I am presenting.
22. As an airport agent, I want a PDF417 image for the loaded pass, so that the device demonstration displays a barcode corresponding to the transmitted payload.
23. As an airport agent, I want loaded pass details and barcode bytes to stay frozen when live passenger facts change, so that an old document remains an old presentation.
24. As an airport agent, I want Newer pass available and an explicit Load latest action, so that I decide when to present a replacement issuance.
25. As an airport agent, I want stale passes rejected after seat change, same-seat reissue, or a return to the original seat, so that matching printed fields cannot revive a superseded credential.
26. As an airport agent, I want reprint to retain the original issuance, so that producing another copy does not imply a new credential.
27. As an airport agent, I want to scan an existing issued pass even if its print output failed, so that output delivery and boarding eligibility remain separate facts.
28. As an airport agent, I want Scan to send decoded BCBP data over WebSocket, so that I can exercise device delivery without a physical reader.
29. As an airport agent, I want a valid presentation to request boarding automatically through the existing authority, so that scanning completes the established operational task.
30. As an airport agent, I want acceptance, hold, boarding window, flight mode, reader binding, readiness, and current-document checks retained, so that a readable barcode cannot bypass boarding policy.
31. As an airport agent, I want definite rejection reasons visible in Gate and the emulator, so that I can explain why the presentation did not board the passenger.
32. As an airport agent, I want Sending, Received, and Validating distinct from Boarded, Rejected, and Outcome unknown, so that transport progress does not imply boarding success.
33. As an airport agent, I want positive boarding feedback only after the original operation confirms success, so that I can trust the reader result.
34. As an airport agent, I want repeated deliberate scans to remain separate presentations without double-counting boarding, so that duplicates have an explainable operational result.
35. As an airport agent, I want Gate, the emulator, and other desks to observe the same committed boarding change, so that shared-run status stays coherent.
36. As an airport agent, I want at most one unresolved scan on each reader, so that a lost result cannot be obscured by another presentation.
37. As an airport agent, I want pause, inspection, pairing management, and recovery available while a scan is unresolved, so that uncertainty does not prevent managing the reader.
38. As an airport agent, I want the service to save my scan durably before acknowledging receipt, so that Received means the original presentation can be recovered.
39. As an airport agent, I want transport redelivery to retain the original scan identity, payload, and context, so that a retry does not become another deliberate scan.
40. As an airport agent, I want altered reuse of an existing scan identity rejected, so that recovery cannot replace the original presentation with newer facts.
41. As an airport agent, I want a lost boarding reply recovered from the original operation receipt, so that recovery proves the result without submitting another boarding request.
42. As an airport agent, I want live boarded status kept separate from an uncertain scan result, so that another desk's boarding cannot be mistaken for my attempt's receipt.
43. As an airport agent, I want uncertainty about admission resolved before another presentation, so that a missing acknowledgement cannot cause a delayed surprise boarding.
44. As an airport agent, I want an attempt proven never admitted fenced against later ingress, so that it cannot silently execute after its context closes.
45. As an airport agent, I want crashes between admission and boarding completion to recover the original attempt, so that restart does not lose or replace admitted work.
46. As an airport agent, I want crashes after boarding commits but before scanner feedback is saved to recover that exact result, so that the outward result can catch up with the durable effect.
47. As an airport agent, I want new scans paused while disconnected, so that the emulator does not collect an offline boarding queue.
48. As an airport agent, I want reconnection to resolve the original attempt in its original context, so that it cannot replay into the flight now displayed.
49. As a facilitator, I want a separate Faults panel, so that controlled recovery demonstrations do not crowd the normal reader workflow.
50. As a facilitator, I want to present a wrong-flight pass, so that participants can observe the existing departure-ownership rejection.
51. As a facilitator, I want to present an outdated issued pass, so that participants can observe document supersession without changing its historical bytes.
52. As a facilitator, I want to present a malformed payload, so that participants can see a recorded parsing rejection without a boarding effect.
53. As a facilitator, I want to hide a reply after boarding commits, so that participants can demonstrate recovery of a genuinely uncertain outward result.
54. As an airport agent, I want successful, rejected, and unresolved scans in durable history, so that service restart does not erase the reader's operational evidence.
55. As an airport agent, I want malformed and unknown-pass attempts in history even without a passenger match, so that rejected presentations do not disappear.
56. As an airport agent, I want current-reader history and Previous pairing recovery shown separately, so that old results remain attributable to their original reader context.
57. As an authorized participant, I want historical scans to retain their original run, flight, reader, payload, issuance, and outcome, so that today's passenger facts cannot rewrite a past presentation.
58. As a facilitator, I want run reset to revoke pairing and clear the loaded pass, so that the replacement run begins without an old reader credential.
59. As an airport agent, I want explicit join, pair, and arm steps for a replacement run, so that reset cannot silently redirect old input.
60. As an authorized participant, I want original-run results recoverable only under that run's permissions, so that reset or a known reference cannot expose another operation.
61. As an airport agent, I want old attempts prevented from replaying into a replacement run, so that reused synthetic reader names do not cross run boundaries.
62. As a presenter, I want one documented single-passenger, single-leg synthetic BCBP profile, so that I can explain precisely what this experiment supports.
63. As a presenter, I want malformed and unsupported versions, legs, or security blocks reported explicitly, so that the demo does not suggest untested compatibility or authenticity.
64. As a maintainer, I want independent fixtures to verify the declared BCBP profile, so that our parser and encoder cannot validate each other using the same mistake.
65. As a maintainer, I want an independent decoder to recover the exact displayed PDF417 bytes, so that the visual barcode proves the payload presented by the emulator.
66. As a maintainer, I want valid external fixtures without a registered lab issuance to parse without boarding, so that structural compatibility does not become operational authority.
67. As a presenter, I want the reader experiment to run through the existing local and packaged lab service, so that the demo retains the project's portable deployment model.

## Implementation Decisions

- Preserve the current employee workstation, shared contracts, pure operational
  domain, and portable Node service boundaries. Add the emulator view to the
  workstation and the device bridge to the same service. Keep SQLite, one
  writable service instance, and the existing snapshot and SSE update path.
- The first runtime input is decoded BCBP payload. Display PDF417 but do not
  perform interactive image or camera recognition. Independent image decoding
  belongs to acceptance verification.
- Pair one emulator exclusively with one authorized Gate workstation and reader.
  Open emulator launches a tab in the same browser. Gate owns explicit Replace
  emulator; connection establishment alone cannot take over a pairing.
- Bind pairing and admission to tenant, workspace, actor, demo run, workstation,
  and reader scope. Validate origin, session, current grants, and the authorized
  pairing at the service boundary. A browser-selected flight is not global
  service state, and knowing a pass reference does not grant access.
- Track an explicitly armed Gate context for the dated flight's Boarding view.
  Background visibility is permitted. Leaving Boarding, closing Gate, or signing
  out stops new admission at that desk. Lifecycle detection must tolerate normal
  background-tab throttling while fencing abandoned or revoked contexts.
- Returning to Boarding requires explicit arming. Changing flight also uses
  existing reader binding and readiness. Gate refresh and service restart
  require fresh pairing and arming for new scans. Ordinary socket reconnect can
  reuse a still-valid pairing.
- Show the complete paired-flight roster with live status. Load only existing
  issued passes; use No pass issued otherwise. Freeze loaded issuance-time
  details and payload bytes. Update live passenger status separately and expose
  Newer pass available with Load latest.
- Embed an opaque issued pass reference inside documented airline-use barcode
  data. Persist an immutable mapping to the original run, document identity,
  document revision, issued information, original synthetic credential, and
  exact encoded payload. Hidden emulator metadata cannot replace this reference.
- Resolving a passenger must not substitute that passenger's newest credential.
  Seat labels, names, reservation locators, and flight numbers are insufficient
  issuance identity. Same-seat reissue and seat A to B to A cannot revive an old
  pass. Reprinting preserves issuance identity.
- Freeze a named Lab BCBP profile before implementing its codec. Document the
  declared version, fields, lengths, padding, date convention, conditional-block
  framing, and issued-reference framing. Preserve the original bytes and strip
  only explicitly declared scanner framing. Never use a general whitespace trim.
- Resolve day-of-year dates against the run's dated operating leg and declared
  origin-date convention. Do not guess from the workstation's current year.
  Ambiguous matches stop. Declare supported forms and reject extra legs,
  unsupported versions, and security blocks outside the selected profile.
- The synthetic carrier does not claim an assigned IATA carrier code. A named,
  independently tested lab profile does not by itself establish current
  Resolution 792 conformance. A stronger claim requires the corresponding
  verified normative layout. Encoding does not establish encryption, verified
  signature authenticity, travel entitlement, or boarding.
- Add shared validated contracts for pairing, arming, scan submission, scan
  result, original recovery, and reader history. Keep original-context metadata
  distinct from the encoded issuance identity. Exact endpoint names and wire
  framing are implementation choices within these behavioral contracts.
- Each deliberate Scan creates a new scan attempt identity. Redelivery retains
  that identity, payload, and original context. Reuse with altered content
  rejects. A boarding request has a separate operation identity and retains its
  exact original command envelope once created.
- Validate the active pairing and armed context before admission. Atomically
  order admission, the unresolved-reader slot, and context revocation. Persist
  the scan identity, raw payload, and original context before acknowledging
  recoverable receipt or producing a boarding effect.
- Admit at most one unresolved attempt per reader within its run. Replacing a
  pairing cannot clear that reader's slot. Pause, inspection, pairing management,
  and recovery remain available. Other readers remain independent; reused reader
  names in a replacement run do not share the old run's slot.
- Parse and resolve the original issuance before invoking the existing boarding
  command. Translate that issuance to its original synthetic credential while
  preserving current authorization, original reader context, revision checks,
  and existing domain policy. Persist the exact operation identity and command
  input before dispatch. Do not create another boarding authority.
- Keep scanner admission and validation states separate from business operation
  receipts. Malformed and unknown-reference payloads can produce durable scanner
  rejections without a passenger or boarding request. Do not fabricate a boarding
  receipt for them.
- Distinguish Sending, Received, Validating, Boarded, Rejected, and Outcome
  unknown. Received means durable scan admission. Boarded requires that scan's
  original confirmed operation result; a current roster flag is insufficient.
  Show definitive rejection reasons without silently refreshing the pass or
  retrying with newer preconditions.
- Recovery first inspects the durable scan record and then reconciles the exact
  original operation. Cover admission before a boarding receipt and boarding
  commit before scanner-result persistence. A missing operation receipt does
  not prove that no scan was admitted. Do not regenerate the operation identity
  or replace its saved inputs.
- An absent scan lookup alone is insufficient while its original ingress could
  still arrive. Fence that original admission context before declaring the
  presentation Not received and releasing its unresolved state. Input proven
  never admitted cannot become a later boarding request. A definite terminal
  failure requires a new deliberate presentation to try again.
- Connectivity loss pauses new input and creates no offline queue. Already
  admitted work retains its original context and can be recovered under the
  applicable authorization. Closing a context cannot undo committed boarding;
  recovery cannot restore revoked authority or admit old input into a new context.
- Keep the authority's existing acceptance, document, hold, window, mode,
  binding, readiness, and duplicate checks. Arming permits scanner admission,
  not passenger eligibility. Printer completion remains separate from issuance
  and boarding.
- Persist scanner history and original results alongside durable issuance and
  admission records. Add current-reader history and Previous pairing recovery.
  Historical display uses issuance-time facts and original identifiers. Protect
  payloads and receipts with original-run authorization. Durability covers
  restart within retained history; it does not promise recreation of deleted runs.
- Keep the four accepted fault controls in a separate facilitator panel. The
  lost-reply fault hides the outward result after boarding commits; it must
  demonstrate real uncertainty and original receipt recovery.
- Run reset revokes pairing and clears the loaded pass. Joining the replacement
  requires explicit join, pair, and arm. Preserve authorized original outcomes.
  A previously admitted request lacking an effect must resolve within its old
  run or reject; it cannot board the replacement run.

## Testing Decisions

- The user accepted one primary acceptance seam: paired Gate and emulator
  browser tabs against the real lab service. Exercise the actual launch,
  WebSocket delivery, command authority, persisted results, and shared updates.
  Assert UI feedback and the public snapshot, scanner history, and correlated
  operation receipt. Do not replace the service with a second operational model.
- A good test proves external behavior: the exact presented issuance, admitted
  attempt, confirmed or rejected result, original recovery, and resulting
  passenger count. Avoid asserting component structure, internal function calls,
  incidental database layouts, or implementation-mirroring state transitions.
  A retry proof checks one operational effect and the same original receipt.
- Test the emulator and Gate together. Cover full-roster selection, No pass
  issued, frozen loaded details with live status, Load latest, same-seat reissue,
  seat A to B to A, reprint, failed output, malformed and unknown-pass history,
  each accepted fault, and original result display in both tabs.
- Use a controlled superseded-issuance fixture in synthetic run setup for the
  same-seat reissue case. Assigning the same seat is currently a no-op and
  reprinting preserves issuance. This proof must not invent a reissue command
  or treat either existing action as a new issuance.
- Extend the existing two-workstation browser acceptance patterns. They already
  prove the complete synthetic departure, shared updates, wrong-flight and
  duplicate rejection. Reuse browser recovery prior art for lost boarding
  replies, original-operation correlation, retained history after Gate reload,
  transport loss, and snapshot recovery.
- Test pairing and presence through the same browser seam: explicit launch and
  replacement, background Gate, leaving Boarding, closing Gate, signout,
  explicit return arming, flight change, Gate refresh, service restart, valid
  ordinary reconnect, reset, and Previous pairing. Verify that pausing one desk
  leaves another desk operational and that one unresolved scan blocks only its
  reader's new admissions.
- Reuse the existing real-service API harness for precise protocol races. Add a
  small public WebSocket peer to it. Cover simultaneous admission, admission
  racing pause or replacement, altered scan-identity reuse, authorization loss,
  cross-run access, and reset. Read public results first; inspect persisted state
  only as supporting durability evidence.
- Reuse the existing forced-process-restart runner for both crash gaps. Introduce
  narrow test-only phase barriers at admission persistence, before command
  dispatch, and after boarding commit before scanner-result persistence where
  needed. Kill and restart the service at a known barrier rather than guessing
  timing with sleeps. Verify exact original recovery, one effect, and fresh
  pairing for new scans. These barriers must not become production bypasses.
- Separate lost admission acknowledgement from lost boarding reply. A durable
  original admission must recover without a new scan. If admission is proven
  absent, verify that fencing prevents delayed ingress from executing it. A
  boarded snapshot cannot substitute for the original correlated receipt.
- Independently decode generated PDF417 images and compare the full raw payload
  byte for byte, including spaces. Use independently sourced BCBP fixtures and a
  separately maintained parser for the declared profile. Avoid an encoder and
  parser merely round-tripping each other's assumptions. Rendering failure must
  fail barcode acceptance; runtime payload parsing failure must cause no boarding.
- Verify profile boundaries: field lengths and padding, leading zeros, malformed
  blocks, unsupported versions and extra legs, security blocks, repeated names,
  leap day, day 366, midnight, and December/January. A valid external fixture
  lacking a registered lab issuance may parse but must not gain boarding authority.
- Reuse existing service and domain boarding tests for inherited rules. Add
  lower-level coverage only for externally observable cases that the browser,
  protocol, restart, or independent fixture proofs cannot reliably express.
  Keep the same test framework and existing temporary-service isolation.
- Verify that the built single-origin service serves both tabs and the device
  connection, and that its persistent-volume restart retains admitted attempts,
  issuance mappings, history, and receipts. Preserve the existing deployment and
  baseline acceptance checks. Record measured compatibility and verification
  evidence before claiming implementation complete.

## Out of Scope

- Interactive camera capture, image uploads, or optical scanning in the runtime
  workflow. Independent image decoding remains required verification.
- Other barcode symbologies, multiple passengers or flight legs in one barcode,
  signature verification, real airline authentication, and broad BCBP conformance
  or compatibility claims beyond the verified profile.
- Physical reader installation or IATA device-protocol compatibility, self-boarding
  gates, a standalone installed emulator, and cross-device pairing codes.
- Offline scan queues, automatic replay after context changes, automatic pairing
  takeover, silent pass replacement, or replacement writes to resolve uncertainty.
- Creating or checking in passengers from the emulator, changing boarding policy,
  making printer completion a prerequisite, or treating a scan as proof of
  physical passenger movement.
- Real passenger records, connected airline transaction enablement, a new
  operational provider, a new hosting platform, Worldstream integration, or a
  separate broker or kernel dependency.

## Further Notes

**Confirmed requirements.** The user accepted Q1–Q3, Q4–Q8, Q9–Q14, and Q15–Q20
in four rounds on 2026-10-05. The later to-spec invocation authorizes synthesis
and publication of those decisions. The user separately accepted the browser,
API/process, and independent-decoding test seams.

**Source claims.** The captured workflow describes reader input and subsequent
boarding audits. Its encryption wording lacks an encryption contract. IATA
research and independently inspected tooling bound the profile claims. Source
claims are evidence, not additional product requirements.

**Implementation facts still to establish.** Freeze the exact tested profile,
codec versions, byte fixtures, WebSocket framing, persistence migration, and
presence fencing during implementation. These choices must satisfy this spec;
they do not broaden its product scope. The public guide alone is insufficient
for a current normative Resolution 792 conformance claim.

Use the existing [domain glossary](../CONTEXT.md),
[boarding baseline](airline-operations-baseline.md), and
[document presentation model](airline-boarding-domain-model.md).
The [research note](../research/boarding-pass-scanner-emulator.md) records primary
sources and tooling evidence. The accepted decisions are
[barcode presentation and authority](../adr/0006-barcode-presentations-and-boarding-authority.md),
[armed reader pairing](../adr/0007-scoped-online-gate-reader-pairing.md),
[original issuance identity](../adr/0008-preserve-barcode-issuance-identity.md), and
[durable admission and recovery](../adr/0009-durable-scan-admission-and-recovery.md).
Retain the established portable-service, single-authority, and tenant/provider
boundaries.

The [published parent issue](../../.scratch/boarding-pass-scanner/spec.md) uses
ready-for-agent. It references this canonical body. Future execution tickets
should retain these user stories and acceptance decisions rather than copying
competing specifications.
