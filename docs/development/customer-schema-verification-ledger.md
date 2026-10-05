# Customer schema execution and verification

Date: 2026-10-05. Final regression and independent review are in progress.
Review baseline: `16637173a6681407e6afc45c7af9b5e520fcf3a6`.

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

## Final checks

| Check | Result |
| --- | --- |
| Focused codec, HTTP, SSE, independent provider and restart checks | Pass; final aggregate below |
| Customer field browser journey | Pass, including lost reply/reload recovery and 780 px layout |
| Generated artifact consistency | Pending final check |
| Full automated suite | Pending final run |
| Full browser suite | Pending final run |
| Typecheck and production build | Focused runs pass; final run pending |
| Ordinary application/provider process smoke | Pending final run |
| Standards review | Pending |
| Spec review | Pending |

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
