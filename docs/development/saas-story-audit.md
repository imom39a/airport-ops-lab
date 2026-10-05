# SaaS specification story audit

Date: 2026-10-04. Audit baseline: `639b044`. Repair status: in progress.

The specification contains **90 stories**. The earlier ten-ticket closure was not
a story-by-story completion claim that the implementation could substantiate.
Three independent Sol 6.1 high auditors inspected all stories. They reproduced
capability leakage, silent approved-endpoint changes, and permanently unknown
never-sent requests against independent HTTP providers and temporary stores.

Initial result: **54 verified locally, 7 needing proof, 24 partially implemented,
3 missing locally, and 2 requiring external delivery gates**. Existing successful
tests are historical evidence until the repaired application completes final
regression acceptance. Local repairs do not establish actual airline compatibility.

The user authorized the audit and completion of pending local work. Routine
design and execution decisions remain delegated. No existing live store or
service on port 4318 is used for acceptance. Source captures remain unchanged.

## Status definitions

- `verified-local`: evidence establishes the applicable simulator or controlled-provider behavior.
- `needs-proof`: implementation exists; the required acceptance case is absent.
- `partial-local` / `missing-local`: executable foundation work remains.
- `external-gated`: an actual customer/provider or deployment prerequisite is required.

## All 90 stories

The final column records the gap or original evidence. Final acceptance remains
pending until independent verification finishes. The specification is unchanged.

| Story | Requirement | Initial status | Current status | Evidence or remaining work |
| --- | --- | --- | --- | --- |
| 1 | my organization to have a tenant identity | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 2 | my tenant to serve several airlines with distinct permissions | needs-proof | implemented; acceptance pending | saas-tenant-revalidation.test.ts: two carriers complete separately scoped actions; two independent effects. |
| 3 | operational workspaces for training and connected operations | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 4 | users assigned roles and workspace grants | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 5 | my tenant, workspace, station, and operating mode visible | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 6 | to select an authorized tenant explicitly | needs-proof | implemented; acceptance pending | saas-tenant-revalidation.test.ts; saas-story-audit.spec.ts: colliding customer IDs, explicit context switch, retained original request. |
| 7 | read-only access to an authorized workspace | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 8 | role revocation applied to open streams and pending requests | needs-proof | implemented; acceptance pending | saas-tenant-revalidation.test.ts: membership, workspace grant and capability revocation during held lookup closes SSE and prevents effects. |
| 9 | queries, streams, receipts, invitations, and exports isolated from other tenants | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 10 | connector callbacks and background jobs bound to the authenticated connection's tenant | partial-local | implemented; acceptance pending | saas-source-contracts.test.ts; saas-source-ownership.test.ts: signed callbacks, replay window, connection-bound scope, paused/retired admission and tenant limits. |
| 11 | grants scoped to the required airlines and stations | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 12 | overlapping connected workspaces to show the same authoritative passenger leg | needs-proof | implemented; acceptance pending | saas-tenant-revalidation.test.ts; saas-source-contracts.test.ts: one stable passenger-leg identity in overlapping authorized views and explicit relationships. |
| 13 | tenant administration separate from operational transaction permission | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 14 | invitations to retain tenant and workspace scope | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 15 | an explicit migration for existing demo runs and grants | verified-local | pending final regression | tests/api/saas-tenancy.test.ts (pre-tenancy migration) |
| 16 | a dedicated deployment option using the same product | missing-local | implemented; acceptance pending | saas-dedicated.test.ts; scripts/verify-container.ts: same application/image, separate customer stores and origins, pinned routing and authenticated bootstrap. |
| 17 | a private run inside the demo tenant | verified-local | pending final regression | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 18 | staff to share a synthetic run | verified-local | pending final regression | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 19 | the current Normal, Core recovery, and Empty lab scenarios preserved | verified-local | pending final regression | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 20 | coherent scheduled activity and simulation clock controls preserved | verified-local | pending final regression | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 21 | reset to create a new synthetic run generation | verified-local | pending final regression | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 22 | Home, flight and PNR search, lobby servicing, boarding, and closeout to retain their verified demo behavior | verified-local | pending final regression | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 23 | to seed a synthetic operation from an imported flight snapshot | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 24 | current imported flight facts distinguished from the synthetic operation | partial-local | implemented; acceptance pending | saas-tenant-revalidation.test.ts; saas-story-audit.spec.ts: imported/current/synthetic times, aircraft, gates and derived counts; missing source counts unavailable. |
| 25 | later imported changes applied to the synthetic operation only through an explicit valid action | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 26 | all synthetic passenger actions routed to the simulator | verified-local | pending final regression | tests/api/saas-tenancy.test.ts; tests/browser/saas-workspaces.spec.ts |
| 27 | source connections selected by capability and operational scope | partial-local | implemented; acceptance pending | saas-source-ownership.test.ts; saas-story-audit.spec.ts: separate capability and airline/station owners, authorized union and selected-target dispatch. |
| 28 | a connection to declare its supported reads, synchronization, actions, and result lookup | partial-local | implemented; acceptance pending | saas-source-contracts.test.ts; saas-config.test.ts: adapter manifest, typed schemas, mapping versions, action prerequisites and recovery declarations. |
| 29 | to test authentication and connectivity without changing operational records | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 30 | a sample synchronization preview with mapping and scope errors | partial-local | implemented; acceptance pending | saas-source-contracts.test.ts: malformed fields and conflicting aliases diagnosed in preview; invalid snapshots remain unready. |
| 31 | observation and transaction permissions configured separately | partial-local | implemented; acceptance pending | saas-tenant-revalidation.test.ts; saas-source-contracts.test.ts: explicit empty capability grants, read/action separation and observer/delegation limits. |
| 32 | credentials stored and used only by the server | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 33 | to rotate credentials without changing source identity or losing synchronization progress | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 34 | a connection's configuration and mapping versions recorded | partial-local | implemented; acceptance pending | saas-source-ownership.test.ts; saas-source-upgrade.test.ts: persisted mapping/policy/configuration fingerprint, prepared update and reviewed legacy upgrade. |
| 35 | to pause or resume ingestion and dispatch independently | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 36 | source health, authentication failures, schema errors, and synchronization lag visible | partial-local | implemented; acceptance pending | saas-source-contracts.test.ts; saas-source-ownership.test.ts; saas-audit-boundaries.test.ts: schema failure, upstream age, scoped backlog and isolated health. |
| 37 | per-connection concurrency, retry, and usage bounds | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 38 | connections limited to their authorized airlines, stations, and capabilities | partial-local | implemented; acceptance pending | saas-source-contracts.test.ts; saas-tenant-revalidation.test.ts: undeclared record classes quarantined; current airline/station/capability grants filter snapshots, streams and commands. |
| 39 | unsupported actions explained in the workstation | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 40 | provider-specific protocol and mapping logic contained in an adapter module | partial-local | implemented; acceptance pending | integrations/adapters/controlled-http.ts; saas-source-contracts.test.ts: separate observation/action interfaces, versioned mappings, protocol/authentication/callback rules in adapter boundary. |
| 41 | an initial connected snapshot followed by continuous changes without a registration gap | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 42 | incomplete or failed snapshots marked unready | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 43 | duplicate source messages to preserve one operational fact | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 44 | out-of-order observations handled according to the source contract | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 45 | deleted or withdrawn source records reflected explicitly | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 46 | detectable gaps and source resets to trigger a clear resynchronization state | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 47 | fact provenance and available source timestamps visible | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-boundaries.test.ts |
| 48 | upstream freshness distinguished from my workstation's connection health | verified-local | implemented; acceptance pending | saas-source-ownership.test.ts; saas-integrations.test.ts: elapsed upstream age and empty synchronization updates remain distinct from local SSE activity. |
| 49 | external identifiers mapped to stable tenant-scoped identities | partial-local | implemented; acceptance pending | saas-source-contracts.test.ts; saas-tenant-revalidation.test.ts: stable tenant/account/entity identity, explicit operating subject, collisions and configured namespace relationships. |
| 50 | operating legs distinguished from marketed flights and itinerary segments | missing-local | implemented; acceptance pending | saas-source-contracts.test.ts: dated operating subject, marketed flight and reservation itinerary relationships remain distinct. |
| 51 | reservation, entitlement, acceptance, boarding, document, and bag states kept distinct | partial-local | implemented; acceptance pending | saas-source-contracts.test.ts: separate reservation, entitlement, passenger, acceptance, seat, document, output, bag, loading, boarding and closeout facts; ticketless entitlement rejects coupon fabrication. |
| 52 | conflicting facts attributed and resolved by declared ownership rules | missing-local | implemented; acceptance pending | saas-source-ownership.test.ts: conflicting class owners require deliberate transfer; equal-revision publication records new mapping/owner provenance. No arbitrary field merging is claimed. |
| 53 | invalid or unsupported observations quarantined with scoped diagnostics | partial-local | implemented; acceptance pending | saas-source-contracts.test.ts; saas-audit-boundaries.test.ts: strict typed quarantine and credential redaction across identity metadata, relationships, SSE, diagnostics and export. |
| 54 | reconnect recovery to rebuild an authorized current view | needs-proof | implemented; acceptance pending | saas-source-retention.test.ts; saas-integrations.test.ts: obsolete authorized delivery views are bounded; expired cursors receive a current authorized snapshot. |
| 55 | each operational action checked against my current grants and the active capability owner | verified-local | implemented; acceptance pending | saas-tenant-revalidation.test.ts; saas-source-lifecycle.test.ts; saas-source-ownership.test.ts: current grants rechecked after awaits, queue delay and scoped ownership transfer. |
| 56 | an operation identity that survives retries and restarts | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 57 | locally accepted, dispatched, confirmed, rejected, and unknown outcomes distinguished | partial-local | implemented; acceptance pending | saas-source-lifecycle.test.ts; saas-audit-boundaries.test.ts: durable never-sent admission, quota/busy deferral, separate attempts and provider-correlated outcomes. |
| 58 | a lost external reply reconciled through the original provider | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 59 | authoritative rejection reasons and partial party outcomes preserved | external-gated | external-gated | Actual authorized party transaction and per-passenger partial result contract. |
| 60 | conflicting changes by another airline client handled under the external system's rules | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 61 | pending operations pinned to their original connection and configuration version | partial-local | implemented; acceptance pending | saas-source-lifecycle.test.ts; saas-source-upgrade.test.ts: immutable saved endpoint, credential reference, request key, configuration, mapping and policy. |
| 62 | confirmation correlated using the provider's actual evidence | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 63 | an unresolved request to remain visible and recoverable | partial-local | implemented; acceptance pending | saas-source-retention.test.ts; saas-source-lifecycle.test.ts: more than 100 unresolved originals remain discoverable through authorized pagination and recoverable without replacement commands. |
| 64 | restart to recover accepted requests and provider synchronization progress | partial-local | implemented; acceptance pending | saas-source-lifecycle.test.ts; saas-provider-restart.test.ts: actual kill before command I/O, original lookup and fresh source fence, idempotent safe retry. |
| 65 | transaction capabilities disabled until their authorization and recovery contracts are validated | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 66 | the same authorized query, command, and receipt API used by the workstation | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 67 | document issuance and physical output acknowledged separately | verified-local | pending final regression | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 68 | bag acceptance, loading observations, boarding, and closeout to retain separate authority | verified-local | pending final regression | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 69 | source changes to create a new configuration generation | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 70 | a replacement connection synchronized and compared before activation | partial-local | implemented; acceptance pending | saas-source-ownership.test.ts; saas-story-audit.spec.ts: current review fingerprint covers identity, coverage, authority, mapping, policy and recovery before activation. |
| 71 | new dispatch through the old owner fenced during cutover | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 72 | unresolved old requests reconciled through their original destinations | partial-local | implemented; acceptance pending | saas-source-lifecycle.test.ts; saas-source-upgrade.test.ts: unresolved old work uses original route; known never-sent requests recover without permanent invented uncertainty. |
| 73 | late old-source observations prevented from overwriting the new active view | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 74 | late old-source evidence retained for original-request reconciliation | needs-proof | implemented; acceptance pending | saas-source-ownership.test.ts: late retired-source checkpoint advances independently; current view and original receipt retain their proper authority. |
| 75 | activation to refresh my snapshot and source context | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 76 | an unhealthy replacement to leave the existing source active or visibly unavailable | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 77 | a rollback to be a controlled new cutover | needs-proof | implemented; acceptance pending | saas-source-ownership.test.ts; saas-story-audit.spec.ts: explicit reviewed rollback advances generation and refreshes owner provenance. |
| 78 | audit records for membership, source configuration, synchronization, and requests | partial-local | implemented; acceptance pending | saas-source-retention.test.ts; saas-tenancy.test.ts: responsible actor, subject, source configuration, synchronization and request attempt/evidence audit. |
| 79 | retention configured by record class | partial-local | implemented; acceptance pending | saas-source-retention.test.ts; saas-config.test.ts; saas-story-audit.spec.ts: configurable retention classes and protected unresolved/identity lifetimes. |
| 80 | bounded durable checkpoints, duplicate detection, and request recovery state | partial-local | implemented; acceptance pending | saas-source-retention.test.ts; saas-source-ownership.test.ts: bounded delivery/history, full callback replay protection, terminal detail compaction, canonical receipt and altered-reuse protection. |
| 81 | exports and diagnostics scoped and redacted | verified-local | implemented; acceptance pending | saas-audit-boundaries.test.ts; saas-boundaries.test.ts: scoped/redacted diagnostics and export, including credential-reflection metadata. |
| 82 | provider usage and queued work attributable to each tenant | verified-local | implemented; acceptance pending | saas-audit-boundaries.test.ts; saas-integrations.test.ts: tenant request bounds, scoped pending counts and fair retries despite more than 100 paused originals. |
| 83 | provider timeouts and retry backoff isolated by connection | partial-local | implemented; acceptance pending | saas-source-lifecycle.test.ts; saas-audit-boundaries.test.ts: isolated quota/busy eligibility and backoff with one original remote effect. |
| 84 | backup and restore to preserve configuration generations, cursors, and unresolved requests | verified-local | pending final regression | tests/api/saas-integrations.test.ts; tests/api/saas-provider-restart.test.ts |
| 85 | the complete demo to run locally without airline credentials | verified-local | pending final regression | tests/api/departure.test.ts; tests/api/recovery.test.ts; tests/browser/workstation.spec.ts; tests/browser/recovery.spec.ts |
| 86 | one portable application build and a documented persistent-store profile | verified-local | implemented; acceptance pending | pnpm build; scripts/verify-saas-production.ts; scripts/verify-container.ts: ordinary entrypoints, one image, persistent volume, shared/dedicated isolation, restart and writer ownership. |
| 87 | storage and work ownership to support a later multi-instance deployment | external-gated | external-gated | Concrete multi-instance requirements and PostgreSQL ownership rollout. |
| 88 | conformance cases exercised against an independent provider | partial-local | implemented; acceptance pending | saas-source-contracts.test.ts; saas-source-lifecycle.test.ts; saas-source-ownership.test.ts; saas-source-upgrade.test.ts; saas-audit-boundaries.test.ts: independent HTTP provider/store/effect histories. |
| 89 | actual provider compatibility distinguished from controlled-provider verification | verified-local | implemented; acceptance pending | docs/adr/0004-tenant-scoped-operational-providers.md; tenant-and-source-lab.md: controlled foundation is explicitly distinguished from actual airline compatibility. |
| 90 | delivery stages with explicit external prerequisites | verified-local | implemented; acceptance pending | docs/specifications/airline-operations-saas.md delivery stages; audit external gates: approved access, schema/authority, bounded transaction and multi-instance rollout remain separate. |

## External stage gates

The controlled foundation can finish without private airline access. Four
existing tickets remain explicit gates: named live flight data and data-use rights;
actual reservation/DCS observations with schemas and authority; a bounded customer
sandbox transaction with party outcome and recovery semantics; and PostgreSQL
with concrete multi-instance requirements. Stories 59 and 87 require those
external inputs. Stories verified against synthetic interfaces do not claim that
live training, customer observations, or customer transactions are complete.

## Repair acceptance

Pending. Evidence will record focused regressions, the complete Node suite,
browser journeys, portable production and recovery checks, and separate Standards
and Spec reviews. No audit finding is closed by changing the original requirement.
