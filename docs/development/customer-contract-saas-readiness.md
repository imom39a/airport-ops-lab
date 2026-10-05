# Customer contract SaaS design readiness

Date: 2026-10-05. Status: reviewed design ready for an implementation specification.

## Objective and review scope

The user requested continued proposal review until ready for a SaaS setup with
shared customer data semantics, expandable attributes and reusable adapters for
different backend systems, using Rippling as a product pattern. The existing
request remains analysis before implementation. Readiness here means a complete
design direction that can become an implementation specification. It does not
mean deployed SaaS, a frozen wire schema or certified airline connectivity.

Authoritative design artifacts are the
[contract proposal](../specifications/customer-extensible-operational-contracts-proposal.md)
and its [adapter operating model](../specifications/saas-adapter-operating-model.md).
The earlier [second review](customer-contract-proposal-review.md) preserves its
18 corrected findings. This pass checks the complete installation and connector
journey instead of repeating only field-schema review.

The parent read the current README, accepted SaaS specification, ADR 0004,
contracts and adapter interface. The knowledge-transfer capture's architecture
and initial/live-event text establish separate read and transaction paths, not
a universal protocol. Three Sol 6.1 high reviewers examined operations,
installation governance and primary platform evidence. Local review tickets
and the starting document live in `.scratch/contract-platform-readiness/`.

## Requirement-by-requirement evidence

Every row below is a design requirement derived from the objective and its
existing constraints. Evidence is the actual normative rule and worked failure
case, not a previous implementation test count.

| Requirement | Authoritative evidence | Design disposition |
| --- | --- | --- |
| One tenant-aware model, including an isolated demo tenant | Proposal field registry/scope; operating model customer configurations; accepted ADR 0004 | Defined; synthetic run/reset identity cannot alias connected records |
| Essential airline semantics independent of provider payloads | Proposal field categories, capability minimums and separate provider/canonical/projection contracts | Defined; missing facts and ticketless entitlement remain explicit |
| Expandable typed customer data with permissions | Proposal field registry, local-edit/value semantics and publication | Defined; immutable IDs, bounded types and versions preserve essential meanings |
| Customer fields appear without workstation forks | Proposal read/UI behavior; Northstar field publication and Harbor configuration walkthroughs | Defined for supported columns/details/local forms; new business workflows remain engineering |
| Reusable adapters with a small declared interface | Operating model responsibility/interface and trusted release/template catalog | Defined; provider protocol complexity stays out of clients |
| Per-customer and backend-environment identity | Operating model catalog/installation identity and sandbox/production collision example | Defined; actual namespace evidence, not workspace labels or vendor names |
| Explainable onboarding and source management | Operating model managed onboarding and lifecycle dimensions/diagram | Defined; assigned operator/admin/approver roles, read-only preview and per-capability activation |
| Real-time events with honest unlike-feed guarantees | Operating model feed profiles, opaque checkpoints, admission and poison-event examples | Defined; local SSE health does not prove provider freshness or replay |
| Sources combine without false identity or authority | Proposal mapping; operating model linked sources/action dependencies | Defined; approved crosswalks, scoped fact owners and unresolved matches |
| Recoverable requests including partial party outcomes | Proposal party receipts and publication/recovery; upgrade-with-unknown-work example | Defined; original route/item identity, uncertainty and evidence survive changes |
| Safe adapter, metadata and schema evolution | Both artifacts' compatibility/publication; operating model drift, checkpoints and upgrades | Defined; consumer coverage, interpretation and acceptance dependencies cannot be reused blindly |
| Tenant/user/upstream permissions apply everywhere | Proposal authorization/derived-data rules; operating model credential, preview, callback and diagnostics responsibilities | Defined; registration, entitlement, consent, permission and acceptance remain separate |
| One customer's workload cannot monopolize operation | Operating model fair scheduling/account limits and shared-account example | Defined; tenant/account resource limits and reconciliation progress are explicit |
| Restore, offboarding and retirement preserve required recovery | Proposal retention/restore; operating model closing, inactive and recovery-only repair | Defined; no silent uncertainty loss or callback reactivation |
| Portable deployment and bounded growth | README/ADR 0004; operating model delivery seam | Preserved; one Node/SQLite default, explicit PostgreSQL growth stage |
| Demonstrate reuse across customers and different backends | Four synthetic installation walkthroughs and delivery acceptance seam | Design cases present; implementation must prove two distinct protocols and two customers sharing a release |

## Findings and integrated corrections

The connector reviewer verified the six initial operations findings. The
installation reviewer verified the six initial governance findings. Re-review
then produced three additional failure cases; they were corrected explicitly.

| ID | Gap or failure case | Integrated rule |
| --- | --- | --- |
| S1 | Integer replay protocol treated as universal | Guarantee profiles and bounded opaque provider checkpoint formats |
| S2 | Inbound acknowledgement or poison-event skipping loses required facts | Durable admission, distinct received/applied/reconciled positions, readiness-aware quarantine |
| S3 | Patch erases unrelated fields, replacement preserves absent facts, old history appears fresh | Explicit patch/replacement/withdrawal/tombstone coverage and provider ordering/backfill rules |
| S4 | Healthy command connection hides stale facts from other owners | Per-action fact, crosswalk, coverage and freshness dependency graph |
| S5 | Several connections evade one provider account limit | Approved account/session/resource admission and tenant fair scheduling with recovery progress |
| S6 | New adapter misreads old checkpoint or strands original request | Pinned artifacts/formats, continuity or migration/reconciliation, retained original recovery |
| S7 | Sandbox and production use colliding identifiers | Verified instance/account/environment namespaces independent of workspace labels |
| S8 | Customer lacks an end-to-end installation path | Managed choose/authenticate/discover/map/preview/bootstrap/publish/monitor journey |
| S9 | Configuration allows arbitrary endpoint/code or preview changes active operation | Approved profiles/selectors/conversions and staged read-only previews |
| S10 | Shipped connector release is confused with customer acceptance | Curated code/template catalog, pinned installs, separate release and account/capability acceptance |
| S11 | Many previews/backfills or connections starve operation | Tenant-wide workload budgets, scoped status and fair reconciliation capacity |
| S12 | Closing or inactive callbacks start new work | Deny ordinary admission, authorized original evidence only, inactive callbacks cannot reactivate |
| S13 | Partial consumer upgrade advances another consumer past unprocessed facts | Applied position binds coverage/interpretation; independent positions or complete handoff; post-I/O generation/fencing checks |
| S14 | Security revocation during closing makes required recovery repair impossible | Narrow recovery-only compatible repair while remaining closing; original route/meaning preserved |
| S15 | New mapping inherits stale installation acceptance | Version/scoped acceptance evidence with invalidation; unaffected presentation compatibility is recorded |

Primary-source review also prompted explicit consent transaction binding,
serialized/versioned credential refresh, approved pagination/redirect routing,
and access-loss-versus-deletion rules. Exact provider-specific wire mechanics
remain specification/conformance work. The
[research note](../research/saas-connector-lifecycle.md) qualifies vendor API
versions, program-specific requirements and unverified webhook guarantees.

## What the design makes easy

For an already supported protocol, a customer changes protected account settings,
approved endpoint scope, field/code mappings, optional definitions and layouts.
Another customer can reuse the same release with isolated data and grants. The
workstation does not branch on customer or vendor. A supported new optional
field follows a governed draft/preview/publication flow.

A new protocol, authentication scheme, required business meaning, private-network
access path, device contract or recovery guarantee needs an explicit adapter or
integration enhancement. The platform makes that engineering reusable; it does
not claim every backend can be integrated by entering a URL. Rippling-style
shared entities/configuration are the product pattern. No internal Rippling
storage architecture, complete app-builder clone or automatic airline access
is inferred.

## Final verification and readiness gate

The operations reviewer checked all six findings and the partial-consumer
counterexample against the revised files. It confirmed the responsibility,
onboarding, synchronization, update/deletion, dependency, quota, upgrade and
recovery checklist is present, with no remaining material contradiction.

The installation reviewer checked all six findings, version-bound acceptance
and closing-state repair. It confirmed the complete customer lifecycle and
the distinction between reviewed design and implemented behavior, with no
remaining material contradiction.

The primary-source reviewer checked the revised files against official
Rippling, Salesforce and Airbyte documentation. It found no design-readiness
blocker. Evidence establishes useful platform patterns; account-gated content
and unknown provider guarantees remain explicit limitations.

The parent checked every requirement row against the current artifacts and
worked failure cases. Document checks cover local links/anchors, valid example
JSON, balanced code fences and whitespace. A local baseline diff records this
pass. No application tests ran: this effort adds proposed rules and review
evidence, not implementation. Concurrent unrelated worktree changes are outside
this review and were not altered by it.

**Disposition: design review complete.** All 15 tracked lifecycle findings and
the added authentication/routing/coverage clarifications have a defined rule.
No user product decision is needed to explain or specify this architecture.
The design is ready for its implementation specification; it is not a frozen
wire contract or production integration acceptance.

The implementation specification must next define concrete discriminated
schemas, operation/item/group and installation/synchronization transitions,
typed errors, versions, numeric budgets and examples. The first vertical slice
must demonstrate registry/mapping/preview/publication/UI/recovery through two
independent protocol shapes and two customers sharing a release. This is
required later executable evidence, not claimed by narrative walkthroughs.

Named-provider schemas, data-use rights, credentials, actual identity/time and
synchronization contracts, and capability-specific precondition/idempotency/
confirmation acceptance remain external prerequisites. No real passenger
write is enabled by this review. Hosting, public signup/billing, PostgreSQL
growth and future independent custom objects remain their recorded scopes.
