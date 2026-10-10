# Fresh ticket fidelity review

Date: 2026-10-04. Status: corrected and independently revalidated locally and in the container.

A subsequent completion audit reopened and corrected ticket 07. Supported large
delays moved check-in eligibility beyond the original due work. The previously
green build did not retry at the new opening. Seven new regressions, actual
old-image backup restoration, and renewed complete acceptance now pass.
The earlier results remain below; the completion-audit section records the
latest proof and packaged image.

The user requested another review of faithful ticket execution. The parent
assigned independent workflow, authority, and packaging audits. Auditors read
the approved contracts, ticket checkboxes, implementation, existing tests, and
relevant source text/screenshots. They did not edit code during their audit.
The original 60 tests passed again. That result did not cover the failures below.

The prior all-complete assessment was too broad. Nine tickets were reopened,
corrected, and closed after new independent acceptance.
The completed planning map and approved product choices remain unchanged.
Corrections implement existing acceptance contracts. No new product decision
or routine approval is required.

| Finding | Affected tickets | Required corrective proof |
| --- | --- | --- |
| Old reset subscribers receive the replacement snapshot before explicit rejoin | 05, 11, 13 | Actual old-run SSE contains the replacement/fencing fact without replacement records. The owner retains its receipt. Invitees cannot read the replacement until rejoin. |
| Inactivity checkpoints past scheduled work before settling it | 07 | One injected wall-clock jump settles all due check-ins at their due times, then pauses. No late cutoff rejection replaces eligible work. |
| A role downgrade during settlement survives service permission prechecks | 05, 13 | Actual due-work yield plus invitation redemption downgrades the caller. Pause, reset, and transport control reject after the await. |
| Reconnect headers temporarily imply Current using the old stream head | 11 | Withhold a new connection's head/replay after a real external commit. Critical controls stay disabled until validated current state arrives. |
| Uncertain party servicing omits uncertain and unattempted travellers | 03, 11 | Lose a real successful check-in reply. Show every selected traveller's outcome and recover the original receipt once. |
| Recovered lost scan does not populate the persistent Gate result | 06, 11 | Lose a successful boarding reply. Resolve the original operation and show the original scan success once, with one boarded transition. |
| Observer Gate shows fabricated unready desk context | 05, 06 | Observer reads a real operating Gate's current binding/readiness without registration or writes. |
| History is global, shallow, and lacks meaningful operational context | 04, 08 | Scoped retained PNR history shows actor/workstation, traveller, hold reason, output identity, and relevant flight change. Unrelated activity cannot hide retained party receipts. |
| Add Flight omits reviewed layout, exact records, and all versions | 10 | Browser displays the supported layout, exact generated records, versions, counts, local/UTC times, seed, and due work before commit. |
| Concurrent previews reuse displayed bag/ticket/PNR identities | 10 | Concurrent immutable previews commit distinct identities or reject a real collision without regeneration. Invariants detect collisions. |
| Container graceful-stop proof starts from a paused run | 14 | Start a real running clock, observe progress, stop the built container, and restart with a durable paused checkpoint and retained receipts. |

Station/date search filters are an interpretation concern, not a confirmed
failure. Delivery story 6 assigns those filters to flight search. Exact PNR and
surname retrieval remain run-scoped. Clarify that scope in Home's copy.

The fresh audits found no additional ticket failure in 01, 02, 04, 09, or 12.
The parent then executed the complete integration, process-recovery, browser,
packaging, and lab-workload checks against the corrected implementation.

Prior acceptance remains in the [verification ledger](verification-ledger.md).
New local outputs are saved in
`.scratch/airline-operations-implementation/evidence/revalidation-2026-10-04/`.

## Corrective implementation

Reset keeps its replacement snapshot in the owner's canonical receipt. The old
shared journal publishes only the fencing fact and replacement identity.
Service authorization repeats after due-work settlement. Inactivity settles
eligible actions chronologically before pausing.

Each browser connection waits for its own validated head. Party servicing keeps
an explicit unconfirmed row and every unattempted traveller. Original receipt
recovery repairs that row and the persistent Gate scan result. It does not submit
another business action. Observers read a selected operating desk's readiness.

History projects safe public facts from retained receipts. It reconstructs
receipt-era records and credential versions. A later seat move cannot rewrite
earlier output history. Scope guards discard late pages after navigation;
paging still reaches the missing middle after a large catch-up. Actor, desk,
hold reason, pass/tag/output identity, and previous/new flight changes are visible.
Observer history uses the selected departure station's time zone.

Add Flight exposes its supported layout, all exact record collections, versions,
seed, times, counts, and schedule. Full preview identity determines separate
display namespaces. Commit rejects a real collision without regenerating records.
New previews record `curated-lab-add-flight-v2`; the original fixture's version
remains unchanged. Uncertain or stale context disables another Add Flight command.
The client also reserves the original pending envelope synchronously.

Scan feedback accepts only local, canonical, already-issued credential revisions
for passenger attribution. Foreign, malformed, zero, future, leading-zero, and
unsafe revisions cannot borrow a local passenger's identity.

The independent reviewer checked these follow-on corrections and found no
remaining substantive defect in the reviewed scope. The parent owns the
runtime evidence below.

## Earlier corrected acceptance

| Check | Result |
| --- | --- |
| `pnpm test` | **79 pass:** 18 domain, 16 service, 12 client, 29 independent API, 4 process/restart. No failure, skip, or todo. |
| Production build | TypeScript and Vite build pass through the browser server and frozen Docker build. |
| `pnpm test:e2e` | **11 pass in 52.7 seconds**, one worker, no retries. Includes the original eight complete/recovery/usability stories and three new fidelity stories. |
| `docker build -t airline-ops-lab:local .` | Fresh frozen install and build pass. Image `sha256:25b912f0ff2cb742b2d5f7c504eb2956c82f0429ffad96105097894683be347f`. |
| `pnpm test:container` | Real non-root UI/API, forced restart, original receipt retention, new post-restart command, second-writer exclusion, and running-clock graceful shutdown pass. SQLite 3.53.1/schema 1. |
| Running-clock shutdown | Clock advances from 17:15:00 to 17:15:06.708 before stop. Restart retains 17:15:07.152, stays paused, and remains stable through another wall-time interval. |
| `pnpm measure:legacy` | Twenty active visitors plus one staff run/two desks at 4×. 1,008 writes over 35.2 seconds; command p95 **187.59 ms** ≤500 ms; visible cross-desk p95 **267.27 ms** ≤1,000 ms. No state/stream/browser errors. |
| Bare local `pnpm start` | Corrected built UI and ready API served at 127.0.0.1:4318 with matching origin and staff disabled by default. Existing local database preserved. |

The new [authority regressions](../../tests/api/revalidation-authority.test.ts)
exercise actual SQLite/HTTP/SSE. They control wall time and one asynchronous
settlement boundary while preserving real generated work. The
[generation regression](../../tests/api/revalidation-generation.test.ts) commits
two outstanding HTTP previews and compares every stored record with the reviews.
The [new browser stories](../../tests/browser/fidelity-revalidation.spec.ts)
lose real successful replies, verify persistent outcomes/observer readiness,
read retained history after audit rollover/reload, inspect every preview record
collection, and hold actual new-head/replay frames during reconnect.
The transport shim changes delivery only. It does not fabricate business results.

## Completion audit follow-up

The parent compared the original planning resolutions, all ticket criteria,
64 delivery stories, detailed baseline contracts, current code, and actual
outputs. Workflow and packaging reviewers found no silent scope reduction.
The authority reviewer found a previously uncovered future-window scheduler gap.

Two supported 180-minute delays move LAB102's check-in opening to 20:00 UTC.
Its original 17:16–17:28 work preflight-blocks. The old scheduler recorded only
future boarding openings. Ordinary pulses and Advance left 56 accepted travellers
instead of 93; Step skipped to 23:30. A single Advance also suppressed a later
retry because it tracked only logical work identity, not the attempted instant.
The parent reproduced the failures against the original verified image.

The correction derives check-in retry time through the passenger's current
flight. One captured target permits a strictly later retry, while unchanged-time
blocked work cannot spin. Startup repairs saved optional retry metadata before
accepted-intent replay. It preserves logical identities, operation identities,
attempts and prior receipts. Eligible recovery uses the saved current time;
future work waits for its opening. Closed windows do not receive a time retry.

[Seven real HTTP/restart regressions](../../tests/api/delayed-checkin.test.ts)
prove direct and already-blocked Advance, Step, ordinary pulses, a further delay,
and restored future/already-open work. Every case completes exactly 37 main-flight
check-ins, reaches 93 accepted travellers, retains work identities, and records
actual eligible execution time without rewinding.

The parent generated two supported online backups with the original image,
then restored fresh copies with the corrected service. The 19:30 backup waits
until 20:00. The 20:30 backup completes at 20:30. Both reach 93 accepted travellers
and retain all 40/42 original receipt envelopes and results byte-for-byte.
Independent final source review found no remaining substantive scheduler defect.

| Latest check | Result |
| --- | --- |
| `pnpm test` | **86 pass:** 18 domain, 16 service, 12 client, 36 independent API, 4 process/restart; no failure, skip or todo. |
| TypeScript and production build | Pass through explicit typecheck, browser-server build and frozen container build. |
| `pnpm test:e2e` | **11 pass**, one worker, zero retries; complete two-session departure and all existing recoveries remain valid. |
| Frozen container | Image `sha256:0e2662605404b7dc30fe7ed118759a204463d1f527c3077702e1f76e62446a57`; SQLite 3.53.1/schema 1. All 76 operational/build files match the current worktree by SHA-256. |
| Container recovery | Non-root UI/API, forced restart, retained receipt, new command and second-writer exclusion pass. Running clock progresses to 17:15:06.836, stops cleanly and restarts paused at 17:15:07.128. |
| Isolated lab workload | Twenty active visitors plus shared staff/two desks at 4×; 1,050 writes, 2,580 live transactions and 50 real rendered changes over 35.56 seconds. Command p95 **162.27 ms**; visible cross-desk p95 **182.06 ms**. Both agreed targets pass; no state/stream/browser errors. |
| Owned local process | Restarted corrected `pnpm start`; real UI and live/ready endpoints pass at 127.0.0.1:4318. |
| Transferred source files | All 654 files match migration byte counts and SHA-256 hashes; 281 original images remain unchanged and local. |

Before/after outputs, old-image backups, restore proof, current-image comparison,
and current acceptance live in
`.scratch/airline-operations-implementation/evidence/closure-audit-2026-10-04/`.
An initial new-test TypeScript inference error blocked browser/container builds;
an explicit projection type fixed it. The successful complete reruns above
follow that repair. Earlier failed build outputs are preserved.

## Final ticket verdicts

Every ticket checklist was reread against the approved contracts. All **57
checklist criteria** are satisfied in the local/container baseline. The
[verification ledger](verification-ledger.md) maps all **64 delivery stories**.

| Ticket | Final verdict | Main execution evidence |
| --- | --- | --- |
| 01 — Private Home/search | PASS, 4/4 | Actual startup, private API/browser scope, date/station flight filters, typed ambiguity, reload. |
| 02 — Seats | PASS, 4/4 | Simultaneous real desk collision, unique stored occupancy, changed credential and relevant revisions. |
| 03 — Party/holds | PASS, 4/4 | Every lost-party outcome visible, original receipt recovery once, reasoned hold resolution. |
| 04 — Bags/output | PASS, 4/4 | Acceptance/output separation, failed/reprinted jobs, preserved identities, retained historical facts. |
| 05 — Staff/workstations | PASS, 4/4 | Configured/disabled login, invitation roles, post-await downgrade denial, shared/observer reads and separate readers. |
| 06 — Gate/scans | PASS, 4/4 | Actual binding/readiness, persistent recovered scan, observer presentation, duplicate/wrong/outdated rejection. |
| 07 — Simulation clock | PASS, 4/4 | Chronological inactivity work, delayed future-window/same-target retries, saved-work recovery, fixed targets and beat identities, focus exclusions and separate ramp work. |
| 08 — Gate/delay recovery | PASS, 4/4 | Two-desk Core recovery and original/current schedule facts in scoped history. |
| 09 — Reconciliation/closeout | PASS, 4/4 | Normal departure: 96 accepted/boarded, 50 accepted/loaded bags, retained seats and coupons. |
| 10 — Add Flight | PASS, 4/4 | Full human preview review, exact concurrent commits, unique displays/collision rejection, ORD departure with 96/48 completion. |
| 11 — Commands/live recovery | PASS, 4/4 | Original envelopes, no duplicate actions, own-connection head confirmation, ordered gap/expiry recovery and preserved drafts. |
| 12 — Restart/export/restore | PASS, 4/4 | Real interruption, accepted targets, fresh backup restore including original-image blocked work, retained receipts, safe export and historical output facts. |
| 13 — Reset/lifecycle | PASS, 4/4 | Safe old-run SSE, explicit rejoin, old write fencing/retained receipts, roles and admission/lifetime/retention bounds. |
| 14 — Package/acceptance | PASS, 5/5 | Fresh build/container, 86 tests/11 browser stories, keyboard/responsive checks, running shutdown and measured workload. |

The local board now records **14 done, 0 remaining**. Public hosting,
company-profile publication, carrier feeds, and physical devices were not part
of this local acceptance. Standby, unboard/reboard, richer operations, and a
Worldstream decision remain the explicitly deferred next scope.
