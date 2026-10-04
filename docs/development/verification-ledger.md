# Baseline implementation verification ledger

Updated 2026-10-04. Status: corrected and independently revalidated locally and in the container.

A completion audit reopened ticket 07 for delayed check-in retry scheduling.
The correction, seven new regressions and original-image backup restoration
pass. The parent reran full acceptance before closing the ticket. Current
results below supersede the earlier 79-test build; historical outputs remain.

The parent ran independent acceptance against real SQLite, HTTP, browser sessions,
subprocesses, and the container. Module reports supported review; they did not
close tickets on their own. A subsequent independent fidelity audit reopened
nine tickets. The parent corrected those gaps and executed the new regressions
and complete acceptance again. The later completion audit corrected future-window
and saved-work retry recovery. All fourteen tickets are now complete; the
[fresh review](ticket-fidelity-review.md) distinguishes earlier proof from the
new corrections. The
approved baseline and 64 delivery stories remain the acceptance contract.
Public hosting is a separate boundary.

## Executed checks

| Check | Result |
| --- | --- |
| `pnpm test` | 86 pass: 18 domain, 16 service, 12 client state/feedback/history, 36 independent API, 4 process/restart |
| `pnpm build` | TypeScript and production UI build pass |
| `pnpm test:e2e` | Eleven browser stories pass with one worker and no retries |
| Fresh `docker build` | Frozen-lockfile install and production build pass |
| `pnpm test:container` | Non-root UI/API health, volume/receipt recovery, second-writer rejection, running-clock graceful stop and stable paused restart pass |
| `pnpm measure:lab` | Lab workload, state consistency, response and visible cross-desk targets pass |
| Actual dev/start/seed/backup commands | `.env`, custom backend port, default production origin, scoped creation, online backup and preservation of existing backups pass |

Container evidence records image
`sha256:0e2662605404b7dc30fe7ed118759a204463d1f527c3077702e1f76e62446a57`,
SQLite 3.53.1, and schema 1. Its operational code matches the verified service
and UI. The image excludes private captures, local data, `.env`, and `.scratch`.

## Acceptance and story coverage

| Requirement / story IDs | Evidence and observed result |
| --- | --- |
| Private run, presets, Home/search — 1–9 | [API departure](../../tests/api/departure.test.ts) and [browser workstation](../../tests/browser/workstation.spec.ts): dated counts, station/date filters, flight/PNR ambiguity, surname disambiguation, empty results, reload and cross-run denial |
| Party, seats, hold and pass — 10–20 | [Domain](../../packages/domain/test/domain.test.ts), [API recovery](../../tests/api/recovery.test.ts), and [browser recovery](../../tests/browser/recovery.spec.ts): per-person results, attributed reasoned hold resolution, cutoff/coupon/cabin guards, and named seat actions. Two simultaneous 20A writes produce one stored occupant and a recoverable loser. Accepted seat move frees the old seat; old token rejects and current token boards |
| Bags and virtual output — 21–24 | Domain/API prove weight, quantity and cutoff boundaries; failed output preserves acceptance and document/tag identity; reprint completes in wall time while paused. [Process restart](../../tests/system/restart.test.ts) interrupts and recovers pending output once |
| Reader, readiness, scanning — 25–33 | Service/API/browser prove separate authorized readers, explicit rebind and current gate/aircraft/reader acknowledgements. Boarding respects the window; stop remains possible after time/readiness loss. Enter restores focus; duplicate scan returns ALREADY_BOARDED and wrong flight returns WRONG_FLIGHT without another boarding transition |
| Reconciliation, closeout, no-show — 34–37 | Full two-session browser/API departure closes LAB102 with **96 accepted, 96 boarded, 50 accepted and 50 loaded bags**, unique retained seats and usable coupons. Domain verifies accepted-person/unloaded-bag blockers and no-show observation without reservation cancellation |
| Staff access, sharing and retained desk work — 38–42 | [Service](../../apps/service/test/service.test.ts), [API lifecycle](../../tests/api/lifecycle.test.ts), and [API boundaries](../../tests/api/boundaries.test.ts) prove disabled default staff login, configured credentials, origin/CSRF, bounded sign-in attempts, hashed single-use invitations, observer denial, revocation and session expiry. Independent invited desks see live changes and retain work |
| Clock and coherent background work — 43–47 | Service checks actual cadence, focus exclusions, employee-started boarding and separate ramp work. Fixed targets/beat outcomes survive interruption. [Delayed check-in](../../tests/api/delayed-checkin.test.ts) proves future/same-target retries, ordinary pulses, Step and a moved opening. Generated work respects employee state and cannot impersonate device/ramp observations |
| Gate/delay and supported faults — 48–49 | Fresh Core run changes B12→B18 once at original T−28 and adds 15 minutes. Both browser desks see the change; the old reader rejects; explicit rebind, current acknowledgements and new window resume boarding. Output and transport faults use durable operations |
| Original operation and freshness — 50–51 | Truncated successful HTTP JSON produces an uncertain UI result. Reload retains its original envelope; lookup/retry returns one canonical receipt and one audit transition. Altered identity reuse rejects. Five-second lag labels Catching up, preserves scan draft/focus and returns to Current; another desk and receipts stay current |
| Snapshot/stream, duplicate/gap/expiry — 52 | [API transport](../../tests/api/transport.test.ts) proves registration-race replay and future ordered full transactions. [Client-state tests](../../apps/workstation/src/client-state.test.ts) prove atomic applied cursors, revision/schema/generation guards and receipt ordering. [Browser transport](../../tests/browser/transport-recovery.spec.ts) repeats a real frame and drops one: fresh snapshot retains active traveller/seat draft. API/browser expired-cursor recovery refetches and continues in order |
| Reset and explicit rejoin — 53–54 | Service/API reject new old-run writes while preserving authorized reads and identical receipts. The invited browser desk explicitly joins the replacement; fresh state and admission accounting agree |
| Add Flight — 55–56 | Empty lab browser previews exact ORD→JFK Standard records, operates an ORD reader and closes **96 accepted/boarded, 48 loaded bags**. Domain/service/API cover seed/versions, UTC/local zones, DST, capacity, stale time and 15-wall-minute preview expiry with retained rejection |
| Restart — 57 | Actual SIGKILL interrupts committed lost reply, pending print and unfinished multi-beat intent. Records, canonical outcomes, jobs and fixed target recover; running clocks pause at persisted time without downtime catch-up. New recovery commands commit |
| Export — 58 | Service and downloaded browser export contain initial/final state, seed/versions, original envelopes/outcomes, generated identities and clock controls; credentials and invitation tokens are absent |
| Backup/restore — 59 | Service/process restore a supported online backup to a fresh database and verify state, receipts, work, history floor and integrity. Startup repairs saved missing retry metadata without clock rewind or duplicate receipts. Two actual original-image backups recover all 37 delayed check-ins at future/current eligibility. Real CLI honors configuration and preserves backups |
| Admission and lifetimes — 60 | API proves one active visitor/session, five creations/hour, twenty active visitors/server, retry information, idle/absolute expiry, seven-day staff retention, presence and inactivity pause. Generated work and SSE do not renew participation. Wall-time invitation/preview expiry works while paused |
| Journal/receipt retention — 60 | API expires actual history after 24 wall hours and exercises a full 10,000-transaction history fixture through real HTTP pruning/resync. Current records and original receipts remain intact. The full-history fixture checks a bound; it does not benchmark ten thousand commands |
| Responsive/keyboard/focus — 61 | Parent inspected rendered Home/Lobby/Gate. [Browser usability](../../tests/browser/usability.spec.ts) checks all three at 1440×900, 1280×800, 1024×800 and 390×844, with no page overflow, twelve desktop manifest rows and reachable narrow scanner. Search Enter, traveller/seat actions, required-reason dialog, Tab containment and Escape focus restoration pass. Worker measured text contrast ≥4.54:1; parent inspected status text and supporting screenshots |
| Portable monorepo — 62 | Bare `pnpm start` serves built UI/API with matching default origin. Configured development proxy and CLI `.env` paths pass. Container proves non-root operation, one writer, persistent-volume recovery and graceful shutdown |
| Neutral disclosure — 63 | Parent visual review confirms neutral copy, synthetic records and visible simulation/virtual-device disclosure. Source screenshots remain unchanged and local |
| Shared authority seam — 64 | Domain/service source audit and actual employee, simulator, device and ramp outcomes use the same validated authority. No kernel or private airline feed dependency was added |
| Transferred references | All 654 capture files match migration byte counts/hashes. All 281 original images are retained unchanged and excluded from Git/container |
| Spec and ticket process | Published delivery synthesis, 64 stories, fourteen vertical tickets and an acyclic local dependency manifest; parent records closure evidence |
| Hosting/publication | **Deferred.** No hosted performance, paid resources, company-profile publication, carrier feed or physical-device compatibility is claimed |

The duplicate/gap browser test injects transport behavior using actual durable
frames. Chromium leaves existing SSE open when its offline flag changes; the
test explicitly exercises the EventSource error boundary before replay. Restart
checks interrupt real processes. Boundary tests advance a supplied wall clock;
browser journeys and container checks use ordinary time.

## Fresh fidelity regressions

[Authority regressions](../../tests/api/revalidation-authority.test.ts) verify
safe reset journals, post-await role downgrade denial, chronological inactivity
work, and scoped receipt-era history after audit rollover, shared reads and restart.
[Generation regressions](../../tests/api/revalidation-generation.test.ts) compare
two outstanding immutable HTTP previews with every committed record.
[New browser stories](../../tests/browser/fidelity-revalidation.spec.ts) prove
complete lost-party outcomes, recovered persistent scans, actual observer
readiness, retained attributable PNR history, withheld-head reconnect safety,
full preview review, and original Add Flight envelope survival across reload.
Client tests also cover paging/context lifetimes and invalid-token attribution.
The [fresh review](ticket-fidelity-review.md) records all findings and final
57-criterion/14-ticket verdicts. The later
[delayed-check-in regressions](../../tests/api/delayed-checkin.test.ts) add five
clock/control cases and two saved-state recovery cases. The parent also captured
and restored real online backups from the old image at 19:30 and 20:30. Both
recover 37 check-ins, reach 93 accepted passengers, preserve work identities and
all 40/42 original receipt bytes, and avoid clock rewind or downtime catch-up.

## Measured lab workload

Apple M1 Pro, ten logical CPUs, 16 GiB RAM, Darwin 24.6.0, Node 24.18.1.
Twenty active visitor runs plus one staff run with two independent browser desks
ran at 4× speed. Fifty rounds committed 1,050 ordinary seat writes over
35.56 seconds while generated check-ins ran. Twenty-two SSE readers received
2,580 transactions. Real Gate rendering was measured across fifty changes.

| Metric | Result | Target |
| --- | ---: | ---: |
| Command response p50 | 79.29 ms | — |
| Command response p95 | **162.27 ms** | ≤500 ms |
| Command response maximum | 207.39 ms | — |
| Commit-to-validated-SSE-reader p95 | 44 ms | — |
| Visible cross-desk update p95 | **182.06 ms** | ≤1,000 ms |
| Visible cross-desk update maximum | 207.2 ms | — |
| Sampled maximum service RSS | 260.5 MiB | Recorded |
| Sampled maximum service CPU | 55.6% | Recorded |

All measured runs executed due work, retained unique seats and monotonic gap-free
streams. No browser errors or inconsistent records occurred. The earlier run
missed response target at 652.92 ms p95. Profiling found repeated full-state
reads. Smaller metadata reads and atomic clock checkpoints reduced the cost
without changing cadence, durability or authority. The prior optimized result
was 173.48 ms p95; the first fidelity correction measured 187.59 ms. Those
historical results and the latest 162.27 ms correction result are retained.

This is an ordinary-command and rendered-Gate measurement on one local service.
It does not measure long-term soak behavior, all control operations, carrier
throughput or a cloud SLA. Repeat the workload on the chosen server.

## Evidence and ownership

The user chose `.scratch/airline-operations-implementation/` for local tracking.
Its `evidence/` holds container, performance, configured/default CLI results,
responsive screenshots, downloaded synthetic export and supporting UI reports.
The directory is excluded from Git. Latest before/after outputs, actual old-image
backups, restore proof and source/image comparison are in
`evidence/closure-audit-2026-10-04/`. All 76 operational/build files match the
current image by SHA-256. Lasting tests, specifications and this ledger let a new
checkout repeat acceptance.

Sol 6.1 high workers implemented domain/contracts and service authority. A
Sol 6.1 medium worker implemented the workstation. The parent owned integration,
independent API/browser/SQLite acceptance, process interruption, packaging,
measurement and ticket closure. The older planning Wayfinder map stays resolved.
No routine approval is pending from the user.
