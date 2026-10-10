# SaaS specification story audit

Date: 2026-10-04 (local). Audit baseline: `639b044`. Accepted code: `7f23a63`.
Repair status: complete for the locally executable foundation.

The specification contains **90 stories**. The earlier ten-ticket closure was not
a story-by-story completion claim that the implementation could substantiate.
Three independent Sol 6.1 high auditors inspected all stories. They reproduced
capability leakage, silent approved-endpoint changes, and permanently unknown
never-sent requests against independent HTTP providers and temporary stores.

Initial result: **54 verified locally, 7 needing proof, 24 partially implemented,
3 missing locally, and 2 requiring external delivery gates**.
Final result: **88 verified locally and 2 externally gated**. The repaired
application passes final regression acceptance. Local verification covers the
simulator and controlled provider; it does not establish actual airline
compatibility.

The user authorized the audit and completion of pending local work. Routine
design and execution decisions remain delegated. No existing live store or
service on port 4318 is used for acceptance. Source captures remain unchanged.

## Status definitions

- `verified-local`: evidence establishes the applicable simulator or controlled-provider behavior.
- `needs-proof`: implementation exists; the required acceptance case is absent.
- `partial-local` / `missing-local`: executable foundation work remains.
- `external-gated`: an actual customer/provider or deployment prerequisite is required.

## All 90 stories

Each story retains its initial disposition. The final column names accepted
evidence. All 88 local stories passed the integrated checks below. The original
specification is unchanged; external stages remain open.

| Story | Requirement | Initial status | Current status | Evidence or remaining work |
| --- | --- | --- | --- | --- |
| 1 | my organization to have a tenant identity | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 2 | my tenant to serve several airlines with distinct permissions | needs-proof | verified-local | tests/api/saas-tenant-revalidation.test.ts: two carriers complete separately scoped actions; two independent effects. |
| 3 | operational workspaces for training and connected operations | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 4 | users assigned roles and workspace grants | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 5 | my tenant, workspace, station, and operating mode visible | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 6 | to select an authorized tenant explicitly | needs-proof | verified-local | tests/api/saas-tenant-revalidation.test.ts; tests/browser/saas-story-audit.spec.ts: colliding customer IDs, explicit context switch, retained original request. |
| 7 | read-only access to an authorized workspace | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 8 | role revocation applied to open streams and pending requests | needs-proof | verified-local | tests/api/saas-tenant-revalidation.test.ts: membership, workspace grant and capability revocation during held lookup closes SSE and prevents effects. |
| 9 | queries, streams, receipts, invitations, and exports isolated from other tenants | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 10 | connector callbacks and background jobs bound to the authenticated connection's tenant | partial-local | verified-local | tests/api/saas-source-contracts.test.ts; tests/api/saas-source-ownership.test.ts: signed callbacks, replay window, connection-bound scope, paused/retired admission and tenant limits. |
| 11 | grants scoped to the required airlines and stations | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 12 | overlapping connected workspaces to show the same authoritative passenger leg | needs-proof | verified-local | tests/api/saas-tenant-revalidation.test.ts; tests/api/saas-source-contracts.test.ts: one stable passenger-leg identity in overlapping authorized views and explicit relationships. |
| 13 | tenant administration separate from operational transaction permission | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 14 | invitations to retain tenant and workspace scope | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 15 | an explicit migration for existing demo runs and grants | verified-local | verified-local | tests/api/saas-tenancy.test.ts (pre-tenancy migration) |
| 16 | a dedicated deployment option using the same product | missing-local | verified-local | tests/api/saas-dedicated.test.ts; scripts/verify-container.ts: same application/image, separate customer stores and origins, pinned routing and authenticated bootstrap. |
| 17 | a private run inside the demo tenant | verified-local | verified-local | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 18 | staff to share a synthetic run | verified-local | verified-local | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 19 | the current Normal, Core recovery, and Empty lab scenarios preserved | verified-local | verified-local | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 20 | coherent scheduled activity and simulation clock controls preserved | verified-local | verified-local | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 21 | reset to create a new synthetic run generation | verified-local | verified-local | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 22 | Home, flight and PNR search, lobby servicing, boarding, and closeout to retain their verified demo behavior | verified-local | verified-local | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 23 | to seed a synthetic operation from an imported flight snapshot | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 24 | current imported flight facts distinguished from the synthetic operation | partial-local | verified-local | tests/api/saas-tenant-revalidation.test.ts; tests/browser/saas-story-audit.spec.ts: imported/current/synthetic times, aircraft, gates and derived counts; missing source counts unavailable. |
| 25 | later imported changes applied to the synthetic operation only through an explicit valid action | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 26 | all synthetic passenger actions routed to the simulator | verified-local | verified-local | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 27 | source connections selected by capability and operational scope | partial-local | verified-local | tests/api/saas-source-ownership.test.ts; tests/browser/saas-story-audit.spec.ts: separate capability and airline/station owners, authorized union and selected-target dispatch. |
| 28 | a connection to declare its supported reads, synchronization, actions, and result lookup | partial-local | verified-local | tests/api/saas-source-contracts.test.ts; tests/system/saas-config.test.ts: adapter manifest, typed schemas, mapping versions, action prerequisites and recovery declarations. |
| 29 | to test authentication and connectivity without changing operational records | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 30 | a sample synchronization preview with mapping and scope errors | partial-local | verified-local | tests/api/saas-source-contracts.test.ts: malformed fields and conflicting aliases diagnosed in preview; invalid snapshots remain unready. |
| 31 | observation and transaction permissions configured separately | partial-local | verified-local | tests/api/saas-tenant-revalidation.test.ts; tests/api/saas-source-contracts.test.ts: explicit empty capability grants, read/action separation and observer/delegation limits. |
| 32 | credentials stored and used only by the server | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 33 | to rotate credentials without changing source identity or losing synchronization progress | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 34 | a connection's configuration and mapping versions recorded | partial-local | verified-local | tests/api/saas-source-ownership.test.ts; tests/api/saas-source-upgrade.test.ts: persisted mapping/policy/configuration fingerprint, prepared update and reviewed legacy upgrade. |
| 35 | to pause or resume ingestion and dispatch independently | verified-local | verified-local | tests/api/saas-source-readiness.test.ts; tests/api/saas-audit-boundaries.test.ts; tests/api/saas-integrations.test.ts: maintenance pause retains unsent work while independent ingestion continues. |
| 36 | source health, authentication failures, schema errors, and synchronization lag visible | partial-local | verified-local | tests/api/saas-source-contracts.test.ts; tests/api/saas-source-ownership.test.ts; tests/api/saas-audit-boundaries.test.ts: schema failure, upstream age, scoped backlog and isolated health. |
| 37 | per-connection concurrency, retry, and usage bounds | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 38 | connections limited to their authorized airlines, stations, and capabilities | partial-local | verified-local | tests/api/saas-source-contracts.test.ts; tests/api/saas-tenant-revalidation.test.ts: undeclared record classes quarantined; current airline/station/capability grants filter snapshots, streams and commands. |
| 39 | unsupported actions explained in the workstation | verified-local | verified-local | tests/browser/saas-workspaces.spec.ts; tests/browser/saas-story-audit.spec.ts; tests/api/saas-source-readiness.test.ts: unsupported capabilities and action prerequisites remain visible; incapable profiles cannot accept gate work. |
| 40 | provider-specific protocol and mapping logic contained in an adapter module | partial-local | verified-local | apps/service/src/integrations/adapters/controlled-http.ts; tests/api/saas-source-contracts.test.ts: separate observation/action interfaces, versioned mappings, protocol/authentication/callback rules in adapter boundary. |
| 41 | an initial connected snapshot followed by continuous changes without a registration gap | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 42 | incomplete or failed snapshots marked unready | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 43 | duplicate source messages to preserve one operational fact | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 44 | out-of-order observations handled according to the source contract | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 45 | deleted or withdrawn source records reflected explicitly | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 46 | detectable gaps and source resets to trigger a clear resynchronization state | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 47 | fact provenance and available source timestamps visible | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 48 | upstream freshness distinguished from my workstation's connection health | verified-local | verified-local | tests/api/saas-source-readiness.test.ts; tests/api/saas-source-ownership.test.ts; tests/api/saas-integrations.test.ts: elapsed upstream age remains distinct from SSE activity; stale deferred work waits for authoritative refresh. |
| 49 | external identifiers mapped to stable tenant-scoped identities | partial-local | verified-local | tests/api/saas-source-contracts.test.ts; tests/api/saas-tenant-revalidation.test.ts: stable tenant/account/entity identity, explicit operating subject, collisions and configured namespace relationships. |
| 50 | operating legs distinguished from marketed flights and itinerary segments | missing-local | verified-local | tests/api/saas-source-contracts.test.ts: dated operating subject, marketed flight and reservation itinerary relationships remain distinct. |
| 51 | reservation, entitlement, acceptance, boarding, document, and bag states kept distinct | partial-local | verified-local | tests/api/saas-source-contracts.test.ts: separate reservation, entitlement, passenger, acceptance, seat, document, output, bag, loading, boarding and closeout facts; ticketless entitlement rejects coupon fabrication. |
| 52 | conflicting facts attributed and resolved by declared ownership rules | missing-local | verified-local | tests/api/saas-source-ownership.test.ts: conflicting class owners require deliberate transfer; equal-revision publication records new mapping/owner provenance. No arbitrary field merging is claimed. |
| 53 | invalid or unsupported observations quarantined with scoped diagnostics | partial-local | verified-local | tests/api/saas-source-contracts.test.ts; tests/api/saas-audit-boundaries.test.ts: strict typed quarantine and credential redaction across identity metadata, relationships, SSE, diagnostics and export. |
| 54 | reconnect recovery to rebuild an authorized current view | needs-proof | verified-local | tests/api/saas-source-retention.test.ts; tests/api/saas-integrations.test.ts: obsolete authorized delivery views are bounded; expired cursors receive a current authorized snapshot. |
| 55 | each operational action checked against my current grants and the active capability owner | verified-local | verified-local | tests/api/saas-tenant-revalidation.test.ts; tests/api/saas-source-lifecycle.test.ts; tests/api/saas-source-readiness.test.ts; tests/api/saas-source-ownership.test.ts: current grants, owner, readiness and freshness rechecked after awaits and before command I/O. |
| 56 | an operation identity that survives retries and restarts | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 57 | locally accepted, dispatched, confirmed, rejected, and unknown outcomes distinguished | partial-local | verified-local | tests/api/saas-source-lifecycle.test.ts; tests/api/saas-source-readiness.test.ts; tests/api/saas-audit-boundaries.test.ts: durable never-sent admission, quota/busy/maintenance deferral, separate attempts and provider-correlated outcomes. |
| 58 | a lost external reply reconciled through the original provider | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 59 | authoritative rejection reasons and partial party outcomes preserved | external-gated | external-gated | Actual authorized party transaction and per-passenger partial result contract. |
| 60 | conflicting changes by another airline client handled under the external system's rules | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 61 | pending operations pinned to their original connection and configuration version | partial-local | verified-local | tests/api/saas-source-lifecycle.test.ts; tests/api/saas-source-upgrade.test.ts: immutable saved endpoint, credential reference, request key, configuration, mapping and policy. |
| 62 | confirmation correlated using the provider's actual evidence | verified-local | verified-local | tests/api/saas-result-correlation.test.ts; tests/api/saas-source-recovery-evidence.test.ts; tests/api/saas-integrations.test.ts: direct replies and lookup require the original key and operating target; unrelated positive or negative evidence cannot confirm or authorize retry. |
| 63 | an unresolved request to remain visible and recoverable | partial-local | verified-local | tests/api/saas-source-retention.test.ts; tests/api/saas-source-lifecycle.test.ts: more than 100 unresolved originals remain discoverable through authorized pagination and recoverable without replacement commands. |
| 64 | restart to recover accepted requests and provider synchronization progress | partial-local | verified-local | tests/api/saas-source-lifecycle.test.ts; tests/api/saas-source-recovery-evidence.test.ts; tests/api/saas-provider-restart.test.ts: interruption before I/O, durable original lookup, fresh source fence and same-request retry; corrupted negative evidence remains unknown. |
| 65 | transaction capabilities disabled until their authorization and recovery contracts are validated | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 66 | the same authorized query, command, and receipt API used by the workstation | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 67 | document issuance and physical output acknowledged separately | verified-local | verified-local | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 68 | bag acceptance, loading observations, boarding, and closeout to retain separate authority | verified-local | verified-local | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 69 | source changes to create a new configuration generation | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 70 | a replacement connection synchronized and compared before activation | partial-local | verified-local | tests/api/saas-source-ownership.test.ts; tests/browser/saas-story-audit.spec.ts: current review fingerprint covers identity, coverage, authority, mapping, policy and recovery before activation. |
| 71 | new dispatch through the old owner fenced during cutover | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 72 | unresolved old requests reconciled through their original destinations | partial-local | verified-local | tests/api/saas-source-lifecycle.test.ts; tests/api/saas-source-upgrade.test.ts; tests/api/saas-source-recovery-evidence.test.ts: retired work uses its saved route; validated absence recovers unsent originals while unrelated evidence preserves uncertainty. |
| 73 | late old-source observations prevented from overwriting the new active view | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 74 | late old-source evidence retained for original-request reconciliation | needs-proof | verified-local | tests/api/saas-source-ownership.test.ts: late retired-source checkpoint advances independently; current view and original receipt retain their proper authority. |
| 75 | activation to refresh my snapshot and source context | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 76 | an unhealthy replacement to leave the existing source active or visibly unavailable | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 77 | a rollback to be a controlled new cutover | needs-proof | verified-local | tests/api/saas-source-ownership.test.ts; tests/browser/saas-story-audit.spec.ts: explicit reviewed rollback advances generation and refreshes owner provenance. |
| 78 | audit records for membership, source configuration, synchronization, and requests | partial-local | verified-local | tests/api/saas-source-retention.test.ts; tests/api/saas-tenancy.test.ts: responsible actor, subject, source configuration, synchronization and request attempt/evidence audit. |
| 79 | retention configured by record class | partial-local | verified-local | tests/api/saas-source-retention.test.ts; tests/system/saas-config.test.ts; tests/browser/saas-story-audit.spec.ts: configurable retention classes and protected unresolved/identity lifetimes. |
| 80 | bounded durable checkpoints, duplicate detection, and request recovery state | partial-local | verified-local | tests/api/saas-source-retention.test.ts; tests/api/saas-source-ownership.test.ts: bounded delivery/history, full callback replay protection, terminal detail compaction, canonical receipt and altered-reuse protection. |
| 81 | exports and diagnostics scoped and redacted | verified-local | verified-local | tests/api/saas-audit-boundaries.test.ts; tests/api/saas-boundaries.test.ts: scoped/redacted diagnostics and export, including credential-reflection metadata. |
| 82 | provider usage and queued work attributable to each tenant | verified-local | verified-local | tests/api/saas-audit-boundaries.test.ts; tests/api/saas-integrations.test.ts: tenant request bounds, scoped pending counts and fair retries despite more than 100 paused originals. |
| 83 | provider timeouts and retry backoff isolated by connection | partial-local | verified-local | tests/api/saas-source-lifecycle.test.ts; tests/api/saas-source-readiness.test.ts; tests/api/saas-audit-boundaries.test.ts: isolated quota/busy/backoff and paused queues preserve independent ingestion and one original remote effect. |
| 84 | backup and restore to preserve configuration generations, cursors, and unresolved requests | verified-local | verified-local | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts; tests/api/saas-source-recovery-evidence.test.ts: retained generations/cursors/receipts restore with dispatch fenced and original evidence validated. |
| 85 | the complete demo to run locally without airline credentials | verified-local | verified-local | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 86 | one portable application build and a documented persistent-store profile | verified-local | verified-local | pnpm build; scripts/verify-saas-production.ts; scripts/verify-container.ts: ordinary entrypoints, one image, persistent volume, shared/dedicated isolation, restart and writer ownership. |
| 87 | storage and work ownership to support a later multi-instance deployment | external-gated | external-gated | Concrete multi-instance requirements and PostgreSQL ownership rollout. |
| 88 | conformance cases exercised against an independent provider | partial-local | verified-local | tests/api/saas-source-contracts.test.ts; tests/api/saas-source-lifecycle.test.ts; tests/api/saas-source-ownership.test.ts; tests/api/saas-source-upgrade.test.ts; tests/api/saas-result-correlation.test.ts; tests/api/saas-source-recovery-evidence.test.ts; tests/api/saas-audit-boundaries.test.ts: independent HTTP providers, durable stores and effect histories prove both failure and recovery. |
| 89 | actual provider compatibility distinguished from controlled-provider verification | verified-local | verified-local | docs/adr/0004-tenant-scoped-operational-providers.md; tenant-and-source-lab.md: controlled foundation is explicitly distinguished from actual airline compatibility. |
| 90 | delivery stages with explicit external prerequisites | verified-local | verified-local | docs/specifications/airline-operations-saas.md delivery stages; audit external gates: approved access, schema/authority, bounded transaction and multi-instance rollout remain separate. |

## External stage gates

The controlled foundation can finish without private airline access. Four
existing tickets remain explicit gates: named live flight data and data-use rights;
actual reservation/DCS observations with schemas and authority; a bounded customer
sandbox transaction with party outcome and recovery semantics; and PostgreSQL
with concrete multi-instance requirements. Stories 59 and 87 require those
external inputs. Stories verified against synthetic interfaces do not claim that
live training, customer observations, or customer transactions are complete.

Follow-up clarification, 2026-10-05: story 59 combines our own passenger-party
request/result contract with actual airline acceptance. The canonical schema
and controlled partial/unknown conformance are locally definable work; actual
provider reason mapping and transaction/recovery guarantees remain external.
The [contract extensibility proposal](../specifications/customer-extensible-operational-contracts-proposal.md)
defines that split. No passenger-party implementation or new acceptance follows
from this documentation. The gate-only foundation results above remain unchanged.

## Repair acceptance

Accepted against code checkpoint `7f23a63147abed869c8cd2e8d1c76ce6cbf03695`.
The three repair commits are `b5657f6`, `ef2e363`, and `7f23a63`. This final
record changes documentation and local ticket status only. No finding is closed
by changing the original requirement. Repair tickets 15–20 are done; external
tickets 11–14 remain `blocked-external`.

All checks use Node `v24.18.1` and pnpm `11.19.0`. Providers keep independent
durable stores and effect histories. API tests use temporary SQLite stores and
real HTTP/SSE. Browser cohorts use fresh stores and independent providers; the
baseline owns port 4373 and the second SaaS provider owns port 4374.

| Check | Final result | Local evidence |
| --- | --- | --- |
| `pnpm test` | **184 passed**, zero failed, skipped, cancelled, or todo; 60 more than the historical checkpoint | `evidence/audit-node-full.log` |
| `pnpm test:e2e` | **20 passed**: 11 baseline journeys and nine independently isolated SaaS journeys, one worker, zero retries | `evidence/audit-browser-full.log` |
| `pnpm build` | Typecheck and production UI build passed during browser acceptance and the fresh image build | `evidence/audit-browser-full.log`; `evidence/audit-image-build.log` |
| `pnpm test:saas-production` | Ordinary application and provider entrypoints passed; provider test controls disabled; confirmed HTTP effect; restart fence and original-request recovery preserved one effect | `evidence/audit-production/production-smoke.json` |
| Fresh `docker build -t airline-ops-lab:saas-audit .` and `pnpm test:container` | Seven image checks passed: non-root UI/API, tenant provisioning, SIGKILL recovery, post-restart writes, duplicate-writer rejection, graceful clock recovery, and two dedicated customers using the identical image | `evidence/audit-container/container.json` |
| `pnpm measure:legacy` | 21 active runs, 966 command samples, 2,423 event samples; all due check-ins, unique occupied seats, gap-free streams and cross-desk rendering passed | `evidence/audit-performance/performance.json` |
| Independent Standards and Spec reviews | No remaining documented-standard breach or locally executable specification finding; one low-impact test duplication advisory | Reports below |
| `git diff --check` | Passed before final closure | Final documentation commit |

Evidence paths in this table are relative to
`.scratch/airline-operations-saas/`. The folder is intentionally excluded from
Git. The executable regression files and this story matrix are committed.
Historical failures and intermediate acceptance logs remain separate from the
final logs.

The final accepted image ID is
`sha256:4a41f9fdfc21820fb9efd2ec16c24d437ab1d7f5aefbe40605bd254b61cb2c17`.
Both dedicated instances run that exact image with separate volumes and origins.
They retain distinct state for colliding synthetic IDs, reject foreign sessions,
require authenticated bootstrap, and disable public demo/customer provisioning.
The container verifier removes its owned containers and volumes after the checks.
The existing application on port 4318 remains untouched.

The local workload measured write p95 **220.44 ms** against a 500 ms target,
SSE apply p95 **36 ms**, and rendered cross-desk p95 **280.93 ms** against a
1,000 ms target. Maximum sampled service RSS was **187.5 MiB**. These results
describe one local service process, not cloud capacity or an airline SLA.

## Repairs and independent failure evidence

The initial 34 local gaps are closed. The repairs add explicit customer context
and revocation proofs, dedicated deployment isolation, typed adapter contracts
and relationships, scoped source ownership and reviewed cutover, recoverable
never-sent work, configurable retention, and imported/current/synthetic flight
comparisons. Existing lobby, gate, boarding, closeout and simulation behavior
passes the complete baseline journeys.

Further independent probes found defects inside previously covered areas. The
repairs quarantine undeclared facts, redact reflected secrets, scope backlog
counts, prevent starvation behind more than 100 paused requests, retain callbacks
for the full replay window, publish same-revision cutover provenance, and fence
legacy configurations until review. Observer invitations no longer restore write
capabilities, and editing a source during activation cannot erase its draft.

The final review repairs are proven through the external boundary:

- [Deferred readiness tests](../../tests/api/saas-source-readiness.test.ts) prove that quota delay or a held lookup cannot dispatch after authoritative facts become stale. A paused queued request still permits independent ingestion.
- [Result correlation tests](../../tests/api/saas-result-correlation.test.ts) independently failed all six cases at `b5657f6`. Correct request keys with a wrong operating ID, airline, or station cannot confirm a direct reply or lookup.
- [Recovery evidence tests](../../tests/api/saas-source-recovery-evidence.test.ts) independently failed all four cases at `ef2e363`. After restart, an unrelated negative lookup keeps the original request unknown and produces zero effects. Correct evidence, refresh, and explicit resume recover that same request exactly once.
- [Boundary tests](../../tests/api/saas-audit-boundaries.test.ts) preserve credential redaction in malformed preview diagnostics and maintenance pause behavior during a held original lookup.
- [Browser audit journeys](../../tests/browser/saas-story-audit.spec.ts) prove training comparisons, explicit multi-tenant context and original receipts, selected-target ownership, reviewed source changes, retention, rollback, and keyboard activation. The final keyboard check waits for the enabled review control after an asynchronous save, then preserves the focus and Enter assertions.

Earlier failed cohorts identified an independent-provider port collision,
observer invitation leakage, a source-edit race, and a keyboard readiness race.
The final suite keeps the original behavioral assertions and runs fresh cohorts.
Intermediate failures are retained as repair evidence; only the final results
above establish closure.

## Standards

Final independent confirmation at `7f23a63`, against `639b044`: no remaining
documented-standard violation. The earlier credential reflection breach was
repaired with centralized redaction, and duplicated source identity construction
now uses the shared identity helper.

The shared [result validator](../../apps/service/src/integrations/runtime.ts)
runs before negative preflight, restored-work recovery, and confirmation
branches. The new recovery tests use the approved public HTTP, durable SQLite,
and independent-effect seam. They preserve the saved request identity, require
zero effects while fenced, and require one original effect after recovery.
The keyboard readiness assertion preserves focus, Enter, and visible results.

One low-impact **Duplicated Code** judgment remains. The HTTP forwarding and
error relay in the recovery evidence test repeats the result correlation test's
relay. A shared test-only helper could reduce maintenance duplication. This
is an advisory refactoring opportunity, not a documented-rule violation or
an unfinished story. It does not affect the accepted runtime.

Standards result: **0 documented breaches; 1 low-impact advisory**.

## Spec

Final independent confirmation at `7f23a63`, against `639b044`: no further
locally executable specification gap or scope creep identified.

The last finding is resolved. Negative lookup evidence is validated before
clearing a restored operation's recovery fence. The shared guard checks the
original request key and every supplied record's kind, external ID, airline,
and station. Normal preflight and confirmation use the same validation.
This satisfies the original pinned-target retry and restore reconciliation
requirements. Four restart regressions failed at `ef2e363` and passed with
this exact repair; corrected evidence recovers the same operation once.

Actual airline/DCS acceptance remains gated by real contracts and authorization.
PostgreSQL migration and multiple writable instances remain a separate deployment
stage. The parent subsequently verified the complete Node/browser suites and
same-image container acceptance recorded above.

Spec result: **0 outstanding local findings; stories 59 and 87 externally gated**.
