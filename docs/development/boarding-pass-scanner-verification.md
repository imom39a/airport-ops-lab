# Boarding pass scanner verification

The [approved requirements](../specifications/boarding-pass-scanner-requirements.md)
define the scanner stories and accepted seams. The checked
[acceptance plan](../agents/acceptance/boarding-pass-scanner.json) binds ticket
criteria to current source, commands and proof paths. Its accepted manifest owns
final counts, fingerprints and command outcomes. Existing green checks provide
regression evidence. Preserved failed probes establish changed behavior before
repair; they do not replace independent review of the finished tree.

The [local acceptance result](../../.scratch/boarding-pass-scanner/acceptance/current.md)
links the checked manifest and independent review reports after ticket closure.

## Reproduce

Use the pinned wrapper from the repository root:

```sh
scripts/agent-env.sh --doctor
scripts/agent-env.sh pnpm install --frozen-lockfile
scripts/agent-env.sh pnpm test
scripts/agent-env.sh pnpm typecheck
scripts/agent-env.sh pnpm build
scripts/agent-env.sh pnpm test:e2e
scripts/agent-env.sh node --import tsx scripts/generate-scanner-fixtures.ts --check
scripts/agent-env.sh node --import tsx scripts/verify-scanner-profile.ts --output .scratch/boarding-pass-scanner/profile
scripts/agent-env.sh docker build -t airline-ops-lab:scanner .
OPS_EVIDENCE_DIR=.scratch/boarding-pass-scanner/container-scanner scripts/agent-env.sh node --import tsx scripts/verify-scanner-container.ts
OPS_CONTAINER_IMAGE=airline-ops-lab:scanner scripts/agent-env.sh pnpm test:container
```

Both scanner browser files run as isolated staff cohorts in `test-e2e.mjs`.
The runner builds production assets once and verifies the prepared build receipt
before each cohort. Every cohort uses fresh service and provider fixtures. The
same-seat browser story automatically starts a separate real process on port
4393 with `NODE_ENV=test` and the explicit `same-seat-supersession` fixture. It
does not change normal browser cohorts or skip unless an environment flag exists.

The container probe defaults to image `airline-ops-lab:scanner` and port 4372.
Override `OPS_CONTAINER_IMAGE`, `OPS_CONTAINER_PORT` and `OPS_EVIDENCE_DIR` as
needed. It uses a named volume, forces SIGKILL, restarts the identical container,
and records the image ID, exact original receipt, scan identities, public boarding
counts, independent decoded bytes and PNG hashes. It removes only its own
container and volume afterward. Production test-barrier flags remain inert.

## Story evidence

`browser` below means `tests/browser/boarding-pass-scanner.spec.ts`.
`independent browser` means `tests/browser/boarding-pass-scanner-acceptance.spec.ts`.
`API` means `tests/api/scanner.test.ts`; `independent API` means
`tests/api/scanner-acceptance.test.ts`; `process` means
`tests/system/scanner-restart.test.ts`.

| Stories | Public proof |
| --- | --- |
| 1–6 | Browser launch, visible context, separate popup, real pairing and explicit arm; API role-scoped socket admission. |
| 7 | Browser brings the emulator forward, scans, and confirms the background Gate's exact original result. |
| 8–10 | Browser navigation/return lifecycle; independent browser Gate close/signout and one paused desk with another reader boarding. |
| 11 | Independent browser flight selection preserves original bytes, requires binding/readiness/replacement/arm, and does not retarget the old tab. |
| 12 | Independent browser invites another authorized actor, pairs distinct readers, and observes one shared boarding effect. |
| 13–16 | Browser exclusive Open/Replace, refresh/rearm and valid reconnect; API role/presence grants; process restart rejects old socket grants. |
| 17–24 | Browser entire roster, no issued pass, check-in live changes, frozen seat/reference/image/payload and explicit Load latest. Independent decoder reads displayed PNG bytes. |
| 25 | Independent API A→B→A and independent browser same-seat rev1/rev2 fixture: identical printed fields, distinct references, original rejection and one current effect. |
| 26–27 | Independent API failed output still boards its issuance; public reprint preserves complete pass response and barcode bytes. |
| 28–35 | Browser WebSocket-to-authority receipt/count, exact input, duplicate rejection and both-tab reasons; independent browser other desk sees live boarding without a fabricated local scan result. |
| 36–40 | API durable Received, one unresolved slot through replacement, unchanged redelivery and altered identity rejection; process before-ACK and before-dispatch barriers retain original identity. |
| 41–42 | Browser hidden reply remains unknown while public boarding commits. Independent browser holds an older history recovery response until a newer hidden scan is unknown, then checks both tabs retain its identity, exact recovery envelope and original committed receipt. Recovery replay preserves one boarding effect. |
| 43–44 | API Not received fences absent admission; delayed ingress rejects without history or boarding. An operation 404 alone does not establish absence. |
| 45–46 | Process crashes after admission, before command dispatch and after command commit; recovery retains original scan/operation/context and produces one effect. |
| 47–48 | Browser disconnect/reconnect/lifecycle disables new input and recovers the original presentation. Independent browser flight change keeps old input in the original context. |
| 49–53 | Both browser files cover all four facilitator controls and real outcomes; API real wrong-flight/superseded samples, malformed history and lost committed reply. |
| 54–57 | Browser Current/Previous pairing; API original raw history; independent API external/tampered/empty presentations and deferred Gate change; container preserves malformed and uncertain/committed history. |
| 58–61 | Independent browser held-load reset plus explicit invited join/pair/arm; grant-loss held successful response; API original-run authorization/reset/deferred work; old run input never moves to replacement. |
| 62–66 | Profile/contract/PDF417 API tests, independently generated frozen fixtures, separately maintained parser, independent image decoder, explicit unsupported forms and external fixture rejection without an operation. |
| 67 | `scripts/verify-scanner-container.ts` proves same-origin built UI/API/WebSocket, non-root production process and named-volume original-result recovery after SIGKILL. Existing baseline container probe remains part of the plan. |

## Ticket evidence

| Criterion | Evidence |
| --- | --- |
| scanner.acceptance.01 | Paired browser files plus API effect/receipt checks, live roster and all four faults. |
| scanner.acceptance.02 | Paired lifecycle, independent close/signout/flight/reset/other desk cases, API slots/replacement/reconnect and process restart. |
| scanner.acceptance.03 | Public admission fences and grant loss, held successful pass and older recovery response red/green, lost-reply receipt and crash barriers, exact operation and effect assertions. |
| scanner.acceptance.04 | Controlled fixture descriptor, process setup and same-seat paired browser story. |
| scanner.acceptance.05 | Profile fixtures, fixture generator check, independent parser/decoder and exact displayed-image bytes. |
| scanner.acceptance.06 | Scanner container evidence and existing baseline container recovery, production build and browser results. |
| scanner.acceptance.07 | Plan manifest, current fingerprints, complete checks and separate Standards/Spec review reports; this guide and operator guide provide durable reproduction. |

The parser and renderer do not act as each other's oracle. See
[profile verification](scanner-profile-verification.md) for pinned tool versions,
golden sources and decoder setup. Real PNG decoding compares bytes with frozen
independent fixtures or the public loaded payload, preserving padding and dates.
The accepted claim remains the measured lab profile. Optical compatibility with
physical readers, wider BCBP variants and current normative conformance need
their own verified evidence.
