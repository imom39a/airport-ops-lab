# SaaS foundation verification ledger

This ledger records initial ten-ticket acceptance at `639b044`. Its counts are
historical. The [90-story audit](saas-story-audit.md) supersedes it for current
story coverage and repair acceptance. Original results remain for traceability.

Updated 2026-10-04. Scope: the tenant foundation and controlled-provider stages
of the [SaaS specification](../specifications/airline-operations-saas.md).
All thirty criteria in the ten executable tickets passed parent acceptance.
Those tickets are tracked in
`.scratch/airline-operations-saas/issues/`. Four later tickets retain external
prerequisites. Controlled-provider acceptance does not establish airline access.

The parent verified real HTTP, SSE, SQLite, browser sessions, independent remote
effects, process interruption, and the application image. Sol 6.1 high workers
implemented tenancy and integration; a Sol 6.1 medium worker implemented the UI
and browser harness. Independent high reviewers checked Standards and Spec.

## Executed checks

| Check | Result |
| --- | --- |
| `pnpm test` | **124 pass**, zero failed or skipped: all 86 baseline tests plus 38 SaaS tests |
| `pnpm build` | Typecheck and production UI build pass |
| `pnpm test:e2e` | **17 pass**: eleven baseline stories and six independently isolated SaaS stories, one worker and zero retries |
| Fresh `docker build -t airline-ops-lab:saas .` | Frozen dependency install and production build pass |
| `pnpm test:container` | Non-root UI/API, scoped tenant provisioning, retained workspace and receipts, forced restart, second-writer denial, graceful paused recovery pass |
| `pnpm test:saas-production` | Actual ordinary application/provider entry points, confirmed HTTP mutation, disabled test controls, redaction, startup fencing, and retained original result pass |
| `pnpm measure:legacy` | Local response, rendered cross-desk, and consistency targets pass |
| Independent Standards and Spec review | Zero remaining actionable findings on both axes |

The 38 new tests comprise nine tenancy tests, 22 integration tests, three actual
provider/process recovery tests, two account/tenant boundary tests, and two
ordinary configuration-process tests. The final full run followed the repaired
late-error cutover finding. Earlier successful checks remain historical evidence.

## Ticket acceptance

| Ticket | Independent proof and observed result |
| --- | --- |
| Enter a tenant-aware demo context | [Tenancy HTTP tests](../../tests/api/saas-tenancy.test.ts) verify demo context without implicit tenant administration. A real pre-tenancy seat receipt retains identical bytes and retry behavior through two migrations. Run identity, workstations, old invitation membership, records, and history remain intact. Cross-tenant queries and writes reject. |
| Manage tenant workspaces and grants | Tenancy and [boundary tests](../../tests/api/saas-boundaries.test.ts) verify demo/training/connected creation, explicit operating grants, observer denial, invitation redemption, issuer scope recheck, revocation, and open-stream invalidation. Colliding external IDs remain distinct across tenants and accounts. Authorized shared namespaces retain one canonical identity. |
| Start scoped simulator runs | Tenancy, baseline API, and [browser journeys](../../tests/browser/saas-workspaces.spec.ts) retain Normal, Core recovery, Empty lab, Home/Lobby/Gate, and clock controls. Customer facilitators start and reset scoped runs without the platform credential. Connected operations reject synthetic run/reset controls. |
| Manage approved source connections | [Integration tests](../../tests/api/saas-integrations.test.ts) and [ordinary configuration tests](../../tests/system/saas-config.test.ts) verify protected tenant allowlists, namespaces, credential references, capabilities, preview without ingestion, independent pauses, rotation, health, and redaction. Unknown profiles and invalid startup configuration reject. |
| Synchronize authorized source views | Independent HTTP providers verify complete snapshot/change handoff, duplicates, reordered changes, tombstones, gaps, changed epochs, incomplete snapshots, and recovery. Delayed shared snapshots cannot regress canonical records. Authorized views and SSE cursors exclude hidden facts. Empty polls deliver freshness without consuming record cursors. Browser grant renewal replaces a view even when its new sequence is lower. |
| Recover external operation outcomes | Integration/API/browser tests distinguish local acceptance, dispatch, remote acceptance, confirmation, rejection, and uncertainty. Independent provider effects prove lost-reply recovery causes one mutation. Immutable requests reject altered reuse and preserve original routing. Unsafe capabilities stay unavailable. A current scoped administrator recovers another closed participant's original result through lookup. |
| Cut over source generations | Incomplete/unhealthy candidates and unresolved remote requests block activation. Successful activation and rollback create durable generations. Real response barriers prove late success, gap, malformed, administration-body, and connectivity replies preserve current ownership. Retired resynchronization cannot change the replacement's gate or provenance. |
| Seed isolated training operations | Tenancy and browser tests pin an imported flight and retain a distinct live overlay. Explicit valid facilitator actions apply supported changes through simulator receipts. Aircraft/layout conflicts reject without regenerating occupied seats. Passenger actions and training changes produce zero provider effects. |
| Operate and restore the connected lab | [Actual recovery processes](../../tests/api/saas-provider-restart.test.ts) interrupt the app/provider and restore a stale online backup. Startup fences new dispatch until current source synchronization and original-result reconciliation. Connectivity alone cannot clear the fence. Independent failed and overloaded tenants do not block a healthy tenant. Retention bounds diagnostics and delivery records while retaining current grants and unresolved work. |
| Verify and package the SaaS foundation | Parent acceptance covers the original departure flows, the complete scoped/source journeys, ordinary process smoke, durable image recovery, and local workload. The [two-axis review record](saas-implementation-review.md) preserves findings and repairs. Work is committed to the existing main branch. |

## Review corrections

Standards review repaired current issuer-scope validation and consolidated the
shared delegated-scope policy. Spec review repaired connection scope at dispatch,
shared namespace commit races, empty-poll freshness, UI view identity, and late
failed synchronization that could revive a retired connection. Actual barrier
regressions verify the asynchronous repairs. Both review axes have zero
remaining actionable findings at the final checkpoint `ab54ae9`.

The first combined browser run reused one database and exhausted the ordinary
staff sign-in limit across independent stories. The default runner now executes
the baseline in a fresh environment and each SaaS story in its own fresh
environment. It discovers story locations through Playwright. It preserves separate artifacts,
continues acceptance after a cohort failure, and returns a failing overall exit
code when either fails. Product authentication remains unchanged. Both cohorts
use the actual service and provider; no test reset endpoint was added. Browser
acceptance also caught a workspace banner that reduced desktop manifest density.
Context now uses the existing header. The original twelve-row assertion passes
at desktop sizes. Long names fit, and narrow context remains readable.

## Measured local workload

Apple M1 Pro, ten logical CPUs, 16 GiB RAM, Darwin 24.6.0, Node 24.18.1.
Twenty active visitor runs and one staff run with two browser desks ran at 4×
speed. Forty-nine rounds committed **1,029** ordinary seat writes over 35.63
seconds. SSE readers applied 2,541 transactions. Forty-nine real rendered Gate
changes measured cross-desk delivery.

| Metric | Result | Target |
| --- | ---: | ---: |
| Command response p50 | 98.95 ms | — |
| Command response p95 | **186.76 ms** | ≤500 ms |
| Command response maximum | 301.88 ms | — |
| Commit-to-applied-SSE-reader p95 | 50 ms | — |
| Visible cross-desk update p95 | **212.69 ms** | ≤1,000 ms |
| Visible cross-desk update maximum | 238.49 ms | — |
| Sampled maximum service RSS | 253.11 MiB | Recorded |
| Sampled maximum service CPU | 55.1% | Recorded |

All 21 runs executed due generated check-ins, kept unique occupied seats, and
retained monotonic gap-free streams. No browser errors or inconsistent state
occurred. This measures ordinary simulator commands and rendered Gate behavior
on one local service. It does not measure connected-provider throughput,
long-term soak behavior, multiple application writers, or a hosted SLA.

## Packaging and evidence

The default offline application remains one Node process or one non-root Docker
image with a persistent SQLite volume. The controlled provider is an optional
independent external-system emulator. Application and provider stores remain
separate. The ordinary provider disables fault controls and effect inspection.
Private captures, local databases, credentials, and `.scratch` stay outside the
image. The live local application database was not used for acceptance.

The accepted image is
`sha256:7563c46861e0393d59b134f0163ceb374ad9aa99600165d23e407afbc0ec3972`.
It runs Node 24.18.1 and SQLite 3.53.1. Its operational code and UI correspond
to the reviewed functional checkpoint. Health reports API schema 1; tenancy
metadata migrations are separate from that wire version. The parent reran the
ordinary process smoke, image recovery, and workload after the UI correction.

Local logs, process/container JSON, workload JSON, and rendered screenshots live
under `.scratch/airline-operations-saas/evidence/`. Corrected browser artifacts
live under `test-results/baseline/` and `test-results/saas-01/` through
`test-results/saas-06/`; HTML reports live
under matching `playwright-report/` folders. These local folders are ignored.
The lasting tests and commands reproduce acceptance in a new checkout. See the
[tenant and source guide](tenant-and-source-lab.md) for configuration and use.

## External gates

- A live flight source needs a named approved provider, credentials, and data-use
  rights. The included synthetic protocol is not a real airline adapter.
- Reservation and DCS observations need actual identity, field ownership,
  schema, scope, and synchronization contracts.
- Customer transactions need authorization, concurrency, idempotency duration,
  reconciliation, and actual sandbox acceptance before production writes.
- PostgreSQL and multiple writers need a concrete hosting/capacity requirement
  and migration/recovery acceptance. Shared SQLite hosting is unsupported.

Public hosting, company-profile publication, enterprise identity federation,
carrier acceptance, physical devices, and Worldstream remain separate work.
