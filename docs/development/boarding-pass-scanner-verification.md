# Boarding pass scanner verification

The [approved requirements](../specifications/boarding-pass-scanner-requirements.md)
define the scanner stories and accepted seams. The checked
[acceptance plan](../agents/acceptance/boarding-pass-scanner.json) binds ticket
criteria to current source, commands and proof paths. Its accepted manifest owns
final counts, fingerprints and command outcomes. Existing green checks provide
regression evidence. Preserved failed probes establish changed behavior before
repair; they do not replace independent review of the finished tree.

The subsequent [fidelity audit](boarding-pass-scanner-fidelity.md) maps all 67
stories, every literal decision, each exclusion and all workflow transitions.
Its [version-2 plan](../agents/acceptance/boarding-pass-scanner-fidelity.json)
retains the original plan and accepted history. It adds service-fenced delayed
Arm intent, precise admission/Pause/Replace races and a kept-open paired-browser
service restart. The fidelity manifest and fresh reviews use their own
[acceptance pointer](../../.scratch/boarding-pass-scanner-fidelity/acceptance/current.md).

The [local acceptance result](../../.scratch/boarding-pass-scanner/acceptance/current.md)
links the checked manifest and independent review reports after ticket closure.
Final acceptance remains pending until that pointer records a current accepted
manifest and resolved independent reviews. The repair probes below establish
focused behavior; they do not close the tickets.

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
The kept-open-tab restart case owns a separate real child service on port 4493.
It holds the existing post-commit test phase, kills only that child, restarts the
same temporary SQLite database and recovers the exact Previous pairing receipt
through both reader views before fresh explicit arming.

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
`tests/system/scanner-restart.test.ts`. The public TCP reset process probe is
`tests/system/scanner-upgrade.test.ts`.

| Stories | Public proof |
| --- | --- |
| 1–6 | Browser launch, visible context, separate popup, real pairing and explicit arm; API role-scoped socket admission. |
| 7 | Browser brings the emulator forward, scans, and confirms the background Gate's exact original result. |
| 8–10 | Browser navigation/return lifecycle; independent browser Gate close/signout and one paused desk with another reader boarding. |
| 11 | Independent browser flight selection preserves original bytes, requires binding/readiness/replacement/arm, and does not retarget the old tab. |
| 12 | Independent browser invites another authorized actor, pairs distinct readers, and observes one shared boarding effect. |
| 13–16 | Browser exclusive Open/Replace, refresh/rearm and valid reconnect; API role/presence grants; process restart rejects old socket grants. A real TCP reset after a revoked upgrade returns HTTP 403 preserves service health, another armed reader and empty scan history. |
| 17–24 | Browser entire roster, no issued pass, check-in live changes, frozen seat/reference/image/payload and explicit Load latest. Independent browser holds an older successful roster through a new issuance and boarding; release preserves newer live facts and the explicit replacement indicator. Independent decoder reads displayed PNG bytes. |
| 25 | Independent paired browser and API A→B→A; paired same-seat rev1/rev2 fixture. Matching printed fields retain distinct references. Both tabs show the original rejection, then one current effect after explicit Load latest. |
| 26–27 | Independent paired browser and API failed output still board the issued pass. Reprint preserves the complete pass response, displayed barcode and original receipt. A deliberate duplicate in both tabs adds no effect. |
| 28–35 | Browser WebSocket-to-authority receipt/count, exact input, duplicate rejection and both-tab reasons; independent browser other desk sees live boarding without a fabricated local scan result. |
| 36–40 | API durable Received, one unresolved slot through replacement, unchanged redelivery and altered identity rejection; process before-ACK and before-dispatch barriers retain original identity. |
| 41–42 | Browser hidden reply remains unknown while public boarding commits. Independent browser holds an older history recovery response until a newer hidden scan is unknown, then checks both tabs retain its identity, exact recovery envelope and original committed receipt. Recovery replay preserves one boarding effect. |
| 43–44 | API Not received fences absent admission; delayed ingress rejects without history or boarding. An operation 404 alone does not establish absence. |
| 45–46 | Process crashes after admission, before command dispatch and after command commit; recovery retains original scan/operation/context and produces one effect. |
| 47–48 | Browser disconnect/reconnect/lifecycle disables new input and recovers the original presentation. Independent browser flight change keeps old input in the original context. |
| 49–53 | Both browser files cover all four facilitator controls and real outcomes; API real wrong-flight/superseded samples, malformed history and lost committed reply. |
| 54–57 | Browser Current/Previous pairing. Independent paired browser separates receiving dated-flight identity from the presented wrong-flight issuance before and after replacement. A controlled external decoded-input fixture retains unknown-pass bytes, both-tab history and original recovery without an operation or effect. Held older history reads cannot erase a newer presentation in either tab. API external/tampered/empty and deferred Gate proofs remain independent; container preserves malformed and uncertain/committed history. |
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
| scanner.acceptance.07 | Final acceptance requires the plan manifest, current fingerprints, complete checks and separate resolved Standards/Spec review reports. This guide and operator guide provide durable reproduction. |
| scanner.review.01 | Shared receipt finalization; existing public API completion/recovery and process crash proofs preserve receipt, slot and effects. |
| scanner.review.02 | Retained baseline Gate viewport assertion plus paired keyboard/SIM feedback checks at all accepted sizes. Reader controls follow the existing SIM input and result. |
| scanner.review.03 | Paired wrong-flight Current/Previous history and original recovery retain receiving and presented flight identities, scan, receipt and count. |
| scanner.review.04 | Controlled older roster and both-tab history responses release after newer authority; frozen bytes and explicit Load latest remain intact. |
| scanner.review.05 | Paired seat-return, failed output/reprint and external unknown-pass cases compare actual WebSocket frames, original context, both-tab feedback, receipts and effects. Existing API proofs remain independent. |
| scanner.review.06 | Controlled public TCP reset first crashes the real service, then logs the transport error while closing only that peer. Health, another authorized armed pairing, empty histories and unchanged boarding effects prove the repair. The original browser crash and controlled red/green remain in the plan. |

The parser and renderer do not act as each other's oracle. See
[profile verification](scanner-profile-verification.md) for pinned tool versions,
golden sources and decoder setup. Real PNG decoding compares bytes with frozen
independent fixtures or the public loaded payload, preserving padding and dates.
The accepted claim remains the measured lab profile. Optical compatibility with
physical readers, wider BCBP variants and current normative conformance need
their own verified evidence.
