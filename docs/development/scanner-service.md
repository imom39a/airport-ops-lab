# Reader bridge and recovery

The bridge implements [ADR 0009](../adr/0009-durable-scan-admission-and-recovery.md)
with the shared `@airline/contracts/scanner` transport and declared
[lab profile](../specifications/lab-bcbp-profile-v1.md). The
[acceptance plan](../agents/acceptance/boarding-pass-scanner.json) maps its public
API and process probes to the scanner criteria.

## Authority and durability

Issuance facts and the private synthetic credential enter SQLite in the same
transaction as the corresponding authority state. A later seat change records a
new reference. It cannot rewrite the earlier payload or resolve an old reference
to a current credential. A migrated retained run registers its current documents;
the migration does not invent earlier issuances or presentation history.

Admission stores the exact payload, original actor, run, pairing, arm,
workstation, reader binding and dated flight, together with the reader's unresolved
slot. That transaction commits before `Received` or boarding dispatch. Each run
and reader has one unresolved slot. Replacement revokes permission for new input
without releasing that slot.

Validation records one complete `boardPassenger` envelope before dispatch. The
bridge calls the existing command closure. Recovery first inspects that exact
operation. A committed original receipt establishes boarding; a roster flag does
not. A failure after possible dispatch retains uncertainty unless the original
receipt or a definite rejection resolves it. An operation lookup returning 404
does not establish scan non-admission.

Absent-scan recovery writes a tombstone atomically with the arm fence. Delayed
input cannot enter after `Not received`. Attempts, slots, issuances, pairings and
fences follow the original run's retention through foreign-key cascades. Reset
revokes old new-input permissions while retaining authorized original recovery.
It never copies an attempt to the replacement run.

## Lifecycle and access

`POST /api/v1/runs/:runId/scanner/gates` creates a fresh in-memory page grant for
an owned Gate workstation. Re-enrollment revokes that workstation's prior page.
The Gate and emulator use separate tokens on `scanner/socket`, with exact Origin
and current session checks. One socket can hold each role grant.

The Gate presence socket keeps a background page active. Its closure clears the
arm. Native ping/pong checks run every 15 seconds; a missed reply at the next
check removes half-open presence before admission can continue. Ordinary
reconnection retains the pairing and needs explicit arming after Gate presence
loss. Page refresh uses fresh enrollment. Service restart revokes all retained
Gate contexts and pairing permissions, while recovery records remain available.

Current original-run, tenant, workspace, actor and session access applies to
admission and deferred dispatch. Each outgoing data-bearing socket frame and
each awaited scanner HTTP response checks current access again. Revocation can
deny delivery after an effect commits; it cannot erase the original receipt.

The HTTP routes expose pairing, explicit arm/pause/close, state, the entire paired
flight roster, current issued passes with PDF417, and recovery. History separates
the current pairing from the actor's other pairings in the original run, including
older workstation and reader IDs. Revoked pairing history remains readable when
the original actor still has read access. The four facilitator faults use real
wrong-flight or superseded issuance mappings, malformed payloads, and deliberate
loss of the next committed scanner reply.

## Public verification seams

Run the focused public checks with the pinned tools:

```sh
scripts/agent-env.sh node --import tsx --test tests/api/scanner.test.ts tests/system/scanner-restart.test.ts
```

The process suite pauses real durable boundaries. It needs `NODE_ENV=test` and
`OPS_SCANNER_TEST_BARRIERS=1`, plus `OPS_SCANNER_TEST_PHASE` and
`OPS_SCANNER_TEST_BARRIER_FILE`. Supported phases are `admission-persisted`,
`before-command-dispatch`, `after-command-commit`, and `before-http-response`.
The marker records the phase and scan ID. Creating `<marker>.release` resumes
the process. Production ignores these switches without the explicit test mode.
The barriers grant no authority and generate no receipts.

The half-open test suspends a separate public Gate peer process with `SIGSTOP`.
It uses `OPS_SCANNER_TEST_HEARTBEAT_MS=50` under test mode, then proves only that
reader loses admission while another connected Gate remains usable.

The accepted same-seat creation fixture needs `NODE_ENV=test` and
`OPS_SCANNER_TEST_FIXTURE=same-seat-supersession`. A normal synthetic run starts
with Avery Chen (`pax-005-leg-102`, `pass-005`, seat `1C`) at current revision 2.
Revision 1 remains a distinct original issuance with identical printed passenger,
flight and seat facts. The facilitator `outdated-pass` fault returns it publicly.
Its scan rejects `DOCUMENT_OUTDATED`; the current issuance can board through its
own original operation. This fixture acts only during new-run construction.
