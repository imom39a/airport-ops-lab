# Customer schema execution and verification

Date: 2026-10-05. Status: all seven scoped tickets reaccepted after fresh fidelity review.
Review baseline: `16637173a6681407e6afc45c7af9b5e520fcf3a6`.
Current code checkpoint: `86ab446`.
Prior verification checkpoint: `8b40514`; prior runtime checkpoint: `96e316d`.

The user authorized seven vertical tickets from the
[schema requirements](../specifications/customer-schema-requirements.md) and
[ADR 0005](../adr/0005-scope-customer-schema-extensions.md). Local ticket files
live in `.scratch/customer-schema-implementation/issues/`. This ledger preserves
their evidence outside the ignored tracker.

The implementation extends approved operational records with typed tenant
fields, provider mappings, local capture and authorized projections. Controlled
check-in and boarding use durable party receipts. Customer fields do not become
operational action gates. The application remains one pnpm monorepo and one
portable Node/SQLite service. Independent providers are optional test systems.

Sol 6.1 high agents implemented the contract codecs, metadata/contribution module,
and provider/party modules. The orchestrator integrated the public service and
workstation, checked the HTTP and browser boundaries, and corrected integration
gaps. Independent reviewers examine Standards and Spec separately.

## Ticket evidence

| Ticket | Executed proof |
| --- | --- |
| 01: Typed operational records | [Codec tests](../../tests/api/customer-schema-codecs.test.ts) reject invalid discriminated data and preserve unnamed passengers, ticketless entitlement and partial flights. [Integration tests](../../tests/api/customer-schema-integration.test.ts) exercise the same canonical projection for connected and synthetic data. The Fields screen reads typed records and relations. Existing gate-change tests remain regression requirements. |
| 02: Governed publication | [Public schema tests](../../tests/api/customer-schema.test.ts) cover separate metadata and preview rights, registered field permissions, immutable meanings, CAS publication, presentation revisions, dependencies and environment promotion. The [browser journey](../../tests/browser/customer-schema.spec.ts) creates a field, previews authorized draft values and publishes its configured layout. |
| 03: Provider mappings | Two tenants use one adapter release with different source attributes in the integration tests. Known, missing and quarantined values remain distinct and attributed; raw attributes stay outside legacy payloads. [Snapshot inventory tests](../../tests/api/saas-snapshot-inventory.test.ts) use a genuinely different independent protocol with complete replacement, explicit partial coverage rejection, no source ordering or replay, and a private local publication fence. |
| 04: Shared local capture | Public schema tests prove shared edits, stale contribution conflicts, original retry identity, atomic capture validation, restricted references and hidden attribution. The browser commits a save, loses its reply, reloads, and recovers the same receipt at contribution revision one. Actual demo reset retains definitions while isolating values. |
| 05: Authorized views | Public schema tests cover masks, exact decimal comparisons, filters, sorting, bounded pages, export/tool rights and stream revocation. [Wire tests](../../tests/api/customer-schema-live-wire.test.ts) validate HTTP masks and reader negotiation for snapshot/export/SSE, plus explicit replacement after a changed publication on reconnect. [Installation tests](../../tests/api/customer-schema-installations.test.ts) retain an authorized empty source installation and reject unknown or withdrawn access. |
| 06: Controlled passenger parties | [Party operations](../../tests/api/saas-party-operations.test.ts) cover separate approval, check-in versus boarding facts, rejection beside accepted incomplete work, omitted items, lost replies, scope revocation, quota deferral, freshness expiry, pause/resume, pending cutover fences and schema changes. [Process recovery](../../tests/api/saas-party-recovery.test.ts) uses SIGKILL and a stale SQLite backup; original evidence cannot be retargeted or cleared by a later negative lookup. Independent provider effects prove one original mutation per item. |
| 07: Executable freeze and acceptance | [Contract generation](../../tests/api/customer-contract-generation.test.ts) validates examples before any artifact write and checks deterministic output. Generated JSON Schema, OpenAPI and SSE examples come from runtime codecs. The browser completes field publication, mapping, capture, query/live refresh, original recovery, controlled check-in and boarding. Final broad checks and both review axes are recorded below. |

## Current published-ticket fidelity acceptance

The latest [fidelity review](customer-schema-completion-audit.md#published-ticket-fidelity-review)
compares all 29 original ticket criteria and all 22 derived repair criteria
against executable code and public seam tests. It found and repaired three further
paths: snapshot-only preview metadata and delayed provider mandatory facts in
b4add8d, then a permission-draft refresh race in 86ab446. Separate fresh reviewers
independently repeated their failed public probes and reviewed the deterministic
browser regression. Both axes now report zero remaining findings.

The intermediate b4add8d browser run passed 30 of 31 stories and exposed the UI
race. Final full acceptance at 86ab446 passes all 466 automated tests and all
31 browser stories across 21 isolated cohorts. Typecheck, production build,
four generated artifacts with 43 schemas/examples, ordinary process recovery
and rebuilt Docker acceptance pass. Both independent review axes have zero
remaining findings. All seven original and four derived repair tickets are done.
The original planning parents remain unchanged.

Current image: `airline-ops-lab:customer-schema-faithful`, ID
`sha256:6de66d95750536bfdeedc32cf95cc598f5d535f8d03c78c7ff10227be0e006ef`.
Final logs and packaged evidence live in
`.scratch/customer-schema-ticket-fidelity-review/final-*` and `final-evidence/`.
Runtime, UI and contracts stayed fixed at 86ab446 during final acceptance.
Later documentation edits record proof only.

## Historical completion audit acceptance at 8b40514

The [completion audit](customer-schema-completion-audit.md) rechecks every
requirement against all seven tickets. It preserves both independent review
axes, public counterexamples, repairs and current evidence. All seven tickets
and four derived repair tickets are done. The original planning parent stays
unchanged.

| Check | Current result |
| --- | --- |
| Full automated suite | 410 passed; zero failures, cancellations or skips at 8b40514 |
| Full browser suite | 31 stories across 21 isolated cohorts pass |
| Shared generated contracts | Four artifacts, 43 schemas and 43 validated examples are current |
| Typecheck and production build | Pass |
| Ordinary application/provider process | Pass; confirmed HTTP mutation and fenced original recovery after restart |
| Rebuilt portable container | Pass; non-root startup, tenant provisioning, forced/graceful restart, writer lease and two isolated deployments |
| Standards review | Zero remaining findings; original counterexamples independently resolved |
| Spec review | Zero remaining findings in the agreed scope; original counterexamples independently resolved |

The image is `airline-ops-lab:customer-schema-audited`, ID
`sha256:c1f006280dbc476256e63f7bd941d0ae206826ac52f408694ee8c5d0bc9d3319`.
Runtime, UI and contracts remain identical to the verified `96e316d` build.
Commit `8b40514` only corrects the bounded synchronization of one acceptance
test. The audit records the exact checkpoint for each check and reproducible
commands. Current logs and container evidence live in
`.scratch/customer-schema-completion-audit/`.

The audit repaired exact passenger relationship checks, installation-bound
grants, authorized metadata discovery, original-save recovery, strict numeric
input, retained definition revisions, verified mapping dependencies and
exactly-once passenger facts. Historical broad grant rows stay stored and grant
no authority. Administrators explicitly regrant each installation after upgrade.
Definitions and local values remain stored.

## Integration repairs

The parent and workers caught gaps at public seams and added regression proof:

- Optional invalid mappings retain source attribution without exposing raw input.
- Presentation changes preserve valid local values and immutable historical meanings.
- Other actors' attribution stays hidden until scoped staff lookup authorizes it.
- Staff lookup filters membership, workspace, effective scope and requested IDs
  before the hundred-result bound. More than one hundred unrelated members cannot
  hide an otherwise approved reference.
- Bag output links to its actual logical tag document and correct passenger/flight.
  Reprints reuse the tag document; loading remains an independent fact.
  [Synthetic output proof](../../tests/api/customer-schema-synthetic-output.test.ts).
- Lost local saves retain their original request across a browser reload and source
  selection. Recovery uses the original installation; it cannot retarget an edit.
- Empty authoritative feeds retain their source installation and published schema.
- A reconnecting stream receives replacement after its interpretation changes.
- Required customer capture does not add a check-in or boarding prerequisite.
- Candidate draft dependencies use their candidate bundle's authorization.
- Derived values retain distinct lineage across masked reads, export, tools and
  SSE. They carry neither provider provenance nor local contribution ownership.
- Restricted required forms return a safe unavailable explanation. Hidden
  field identities, labels and counts stay absent.
- Per-passenger readiness checks current action rights and exact operational
  facts. It makes no provider call or SQLite write.
  [Readiness proof](../../tests/api/customer-schema-readiness.test.ts).
- Original receipts retain their original interpretation through retirement and
  removal. Current or latest retained field rights and applicability govern
  recovery. Removing a field cannot restore superseded access. New public
  regressions first reproduced that leak, then proved denial and intentional
  recovery under the latest right.

Both independent review axes and their repairs are preserved in the
[review record](customer-schema-implementation-review.md).

## Historical checks at dcf4690

| Check | Result |
| --- | --- |
| Focused codec, HTTP, SSE, independent provider and restart checks | Pass; includes both newly reproduced historical-policy regressions |
| Customer field browser journey | Pass, including safe restricted forms, sibling readiness, lost reply/reload recovery and 780 px layout |
| Generated artifact consistency | Pass; 4 artifacts, 42 schemas and 42 codec-validated examples |
| Full automated suite | Pass at dcf4690; 331 tests, zero failures or skips |
| Full browser suite | Pass at dcf4690; 27 stories across 17 isolated cohorts |
| Typecheck and production build | Pass; portable image and browser builds use the real workstation |
| Ordinary application/provider process smoke | Pass; approved tenant configuration, controlled HTTP mutation and fenced original-request restart recovery |
| Container acceptance | Pass; non-root service/UI, tenant provisioning, forced and graceful restarts, writer lease and two isolated dedicated deployments |
| Standards review | 0 documented violations or correctness findings; 1 accepted maintainability heuristic |
| Spec review | 0 missing, incorrect or unasked requirements in the agreed bounded scope; 12 focused re-review checks pass |

The accepted image is `airline-ops-lab:customer-schema`, ID
`sha256:ff27920f78f3ac1d992e903f72f42c61a2842d2a5894a03db3f4a345b6fcb814`.
It was built from the final code checkpoint. The local container evidence is
`.scratch/customer-schema-implementation/evidence/container.json`; full test,
browser, production and image logs sit beside the local tracker. All processes
returned success. The final typecheck and whitespace check also passed.

Reproduce acceptance with Node 24.18.1:

```sh
pnpm test
pnpm test:e2e
node --import tsx scripts/generate-customer-contracts.ts --check
pnpm test:saas-production
docker build -t airline-ops-lab:customer-schema .
OPS_CONTAINER_IMAGE=airline-ops-lab:customer-schema OPS_CONTAINER_PORT=4381 \
  OPS_EVIDENCE_DIR=.scratch/customer-schema-implementation/evidence pnpm test:container
```

Acceptance uses temporary databases, ephemeral API ports and isolated browser
services. It does not mutate the running local service or its database. Captures,
screenshots, credentials and `.scratch` remain local.

## Delivery boundary

The [executable contract guide](customer-schema-contracts.md) describes version 1,
budgets, exact value rules, state transitions and compatibility. Tenant fields grow
through governed metadata without customer-specific workstation branches.
New core kinds or meanings remain reviewed platform changes.

The first release supports one declared flat provider attribute selector and an
approved identity derivation. Provider reference conversion, arbitrary formulas,
customer-created objects, standard feature packs, customer action gates and
cross-account passenger write bridges remain explicit unsupported features.

Controlled provider acceptance does not establish real airline/DCS write authority.
Actual providers still need their own authenticated protocol, mapping, concurrency,
idempotency duration, recovery and authorized sandbox acceptance. This delivery
defines the platform-facing passenger contracts locally; it does not certify an
external carrier integration or deploy the application.
