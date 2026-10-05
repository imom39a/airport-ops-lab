# Boarding domain gaps and verification

Date: 2026-10-05. Scope: domain modeling and bounded integrity repairs.

The [domain model](../specifications/airline-boarding-domain-model.md) resolves
vocabulary, entity boundaries, identity, state, ownership and future workflow
meaning. This register distinguishes those design resolutions from code
completion. Existing customer-extension research and proposal files were
already local work and remain unchanged by this pass.

## Disposition rules

- `resolved-model`: the domain meaning and invariant are recorded.
- `verified-code`: the applicable current behavior has executable evidence.
- `contract-work`: schemas, transitions, examples or conformance remain locally definable work.
- `future-workflow`: a workflow extends the approved baseline and needs its own delivery slice.
- `provider-gated`: actual source authorization, semantics or interoperability need a named provider's acceptance.

## Gap register

| ID | Gap and model resolution | Implementation disposition and evidence |
| --- | --- | --- |
| D01 | Customer, tenant, airline, workspace and run were absent from the glossary. Define customer organization separately from served carriers and execution environments. | `resolved-model`; existing code verified by [tenant tests](../../tests/api/saas-tenancy.test.ts) and [revalidation tests](../../tests/api/saas-tenant-revalidation.test.ts). No new account/billing feature. |
| D02 | Booked segment, marketed flight and operating leg could be read as interchangeable. Establish explicit relationships and stable dated identity. | `resolved-model`; bounded controlled semantics in [source contracts](../../tests/api/saas-source-contracts.test.ts). Repeat sections, diversions and identity incarnations remain `contract-work` and `provider-gated`. |
| D03 | Simulator accepted missing or inconsistent reservation/traveller/segment/coupon/passenger-leg references. Define complete referential integrity within a run. | `verified-code`; fix and corruption tests in [domain authority](../../packages/domain/src/index.ts) and [domain tests](../../packages/domain/test/domain.test.ts). Required bag/document/device/output/readiness relationships also reject corruption. |
| D04 | Duplicate traveller participation and duplicate vacant seat labels could pass the simulator checks. Require unique traveller/leg participation and exact leg/layout inventory. | `verified-code`; unique participation, exact inventory/cabin/layout and duplicate-ID tests pass. This does not add standby, overbooking or new passenger types. |
| D05 | Workspace-local action ownership let another desk select a different account for the same operating subject while an original request remained unresolved. Separate shared subject authority from workspace route selection. | `verified-code`; tenant/subject/capability guards for current `flight.setGate` with fifteen [authority regression cases](../../tests/api/saas-subject-authority.test.ts). Rich passenger capabilities remain `contract-work`. |
| D06 | Baseline wording implied successful printer output was required after a seat move, while the virtual scanner accepted the current issued credential. Require current presentation; keep output independent. | `resolved-model`; baseline wording clarified. Existing [seat-move test](../../packages/domain/test/domain.test.ts) already boards an issued revised credential. Physical/mobile reader acceptance remains `provider-gated`. |
| D07 | Public connected `data` and relationship typing remain generic despite strict per-kind adapter normalization. Distinguish source records, canonical entities and authorized screen projections. | `resolved-model`; public discriminated schemas, typed references and reader compatibility remain `contract-work`. See [integration contracts](../../packages/contracts/src/integrations.ts) and [extension proposal](../specifications/customer-extensible-operational-contracts-proposal.md). |
| D08 | Passenger display could imply a tenant-wide person profile or name-based cross-reservation deduplication. Define source-scoped traveller identity and attributed continuity. | `resolved-model`; simulator remains reservation-scoped. Split/rebooking lineage and incarnation-aware pending-target checks remain `contract-work` / `provider-gated`. |
| D09 | A single synthetic hold cannot represent concurrent restrictions, document review and government directives. Define identified holds, affected actions, issuer, status and retained resolution evidence. | `resolved-model`; multiple holds and clearance mappings remain `future-workflow` / `provider-gated`. Existing reasoned synthetic hold behavior stays valid. |
| D10 | Generic receipt/audit evidence is insufficient as a future cross-channel boarding-attempt contract. Distinguish attempt, credential, correlated outcome and boarding occurrence. | `resolved-model`; typed connected passenger requests, attempt evidence and command-specific reasons remain `contract-work`. Simulator duplicate/wrong-flight handling exists. |
| D11 | Boolean acceptance/boarding cannot describe accommodation, offload and reversals. Keep facets separate; do not infer an offload from `false`. | `resolved-model`; standby, unboard/reboard and offload remain `future-workflow`. Actual policy and transaction behavior remain `provider-gated`. |
| D12 | One synthetic bag record conflates physical bag, tag and carriage; loaded implies boarded in the simulator. Separate baggage evidence and reconciliation from passenger reversals. | `resolved-model`; existing narrow policy remains explicit. Bag journey, retag/reroute, unload and exception workflows remain `future-workflow` / `provider-gated`. |
| D13 | Flight control, readiness, closeout, door closure and movement can be conflated. Define independent facets and revisioned reconciliation evidence. | `resolved-model`; baseline closeout checks exist. Rich dispositions, closeout history/reopen and aircraft substitution are `future-workflow`. No load-control claim. |
| D14 | Missing values and partial collections can look false or complete. Separate availability, authorization, support, freshness and coverage. | `resolved-model`; partial snapshots and absent flight facts have current tests. Field-level value states and per-collection coverage in public schemas remain `contract-work`. |
| D15 | Tenant fields could redefine operational semantics or grant authority. Restrict extensions to typed governed attributes and explicit owners. | `resolved-model`; registry, publication, local-edit receipts and compatible projections remain `contract-work`, as specified by the reviewed proposal. |
| D16 | A party action can look atomic even when one passenger fails or several providers participate. Define immutable item outcomes and provider submission groups. | `resolved-model`; synthetic per-person check-in exists. Connected party command/result schemas remain `contract-work`; actual batch atomicity, reason mapping and recovery remain `provider-gated`. |
| D17 | Connection labels can be mistaken for installed account/environment identity or capability acceptance. Distinguish source installation, access route, authoritative namespace and version-scoped acceptance evidence. | `resolved-model`; the [adapter operating model](../specifications/saas-adapter-operating-model.md) defines the target lifecycle. Generalized installation/acceptance schemas remain `contract-work`; current approved profiles/connections are the bounded foundation. |
| D18 | The SaaS specification implied tenant-and-actor uniqueness while the store uses tenant-wide operation IDs. Retain tenant-wide uniqueness with immutable actor/workspace/input; only the original request can retry. | `resolved-model`; approved specification wording now matches [request acceptance](../../apps/service/src/integrations/runtime.ts). A future identity migration must be explicit rather than inferred from the old wording. |
| D19 | Adapter policy version, required numeric source chronology and headline workspace readiness can imply generalized policy or source guarantees. Separate provider evidence and policy version from future customer policy bundles and action dependency readiness. | `resolved-model`; the controlled protocol remains bounded. Generalized absence schemas, customer policy publication and dependent passenger-action readiness remain `contract-work` / `provider-gated`. |

## Bounded repairs

The simulator audit reproduced six malformed states that passed
`assertInvariants`: a segment using the wrong reservation; a segment and
passenger leg using a missing traveller; duplicated traveller/leg participation;
a bag using a missing passenger leg; a reservation listing a missing traveller;
and duplicated vacant seat labels with the expected seat count.

These are model-integrity defects, not new carrier policy. The repair must
validate the baseline's required references and inverse relationships while
allowing intentionally superseded credential/output revisions and invalidated
readiness acknowledgements to remain as historical evidence.

The source-ownership audit reproduced a separate current defect with two
connected workspaces in one tenant and independent controlled accounts.
An original `setGate` was externally accepted and unresolved. A replacement in
the same desk returned `UNRESOLVED_OPERATIONS`. A replacement account in the
other desk activated and confirmed a new effect for the identical operating
subject. The old request remained unresolved.

The repair must fence conflicting account ownership across workspaces at
activation, request acceptance and before provider I/O. It must retain the
original request's subject/account even after current observations change.
Same-account sharing, read-only overlap, distinct subjects and distinct tenants
must still work. The current product has no tenant-wide multi-workspace authority
transfer interface; an account change cannot silently override another desk's
active binding.

New requests pin namespace and dated subject in their immutable destination.
Legacy requests without those pins retain original-route outcome recovery.
Known-unsent legacy requests cannot resume dispatch without established target
evidence; they return `DISPATCH_FENCED` before a provider effect. A historical
tombstone can still support correlated original-request confirmation without
inventing current flight data.

## Next contract slices

Order the follow-up work by dependency. None of these rows claims completed
implementation or real airline acceptance.

| Slice | Depends on | Completion evidence |
| --- | --- | --- |
| Canonical read contract | D02, D07, D08, D14 | Discriminated authorized entity/fact schemas; typed relationships; value/coverage states; timestamps/date semantics; tombstone/incarnation examples; compatibility and parser tests |
| Passenger request and result contract | Canonical read contract; D05, D10, D16 | Exact targets, immutable item/group identity, legal transitions, typed reasons, actual concurrency/recovery declarations, partial/unknown controlled-provider cases |
| Boarding reversal slice | Passenger contract; D09, D11, D12 | Late hold, stale pass, duplicate/retry, unboard with loaded bag, offload with unknown unload and seat contention scenarios; evidence-preserving reversals |
| Standby and richer closeout | Reversal slice; D11, D13 | Explicit priority/accommodation policy, unique seat consumption, approved dispositions, reconciliation completeness and closeout/reopen history |
| Governed customer extensions | Canonical read contract; D15 | Field registry, permission registration, versioned publication, value semantics, authorized projections, local-edit conflict/receipt and old-client tests |
| Named DCS/device adapter | Applicable contracts and customer's authorized access | Sanitized provider contract; real reason mapping; scope; idempotency/lookup; concurrency; timestamps; device acknowledgement; actual sandbox effect verification |

The schema freeze is conditional on the first two slices. Synthetic tests and
the controlled provider can close local contract gaps. They cannot close named
provider authorization or prove production boarding compatibility. Keep existing
story 59 and story 89 external acceptance distinct from these local deliverables.

## Verification for this pass

Verification used the repository's Node 24.18.1 runtime.

| Check | Result |
| --- | --- |
| `pnpm typecheck` | Passed |
| `pnpm test` | 262 passed; zero failed, skipped or cancelled |
| Focused domain tests, included in the full run | 81 passed, including 59 corruption subtests, valid participation across different flights, and current-credential boarding without printer completion |
| New subject-authority API tests, included in the full run | 15 passed: conflicting accounts, unknown effects, shared-account routes, read-only overlap, distinct subjects/tenants, terminal cutover, acceptance/dispatch revalidation, withdrawal/identity-change fences and legacy recovery |
| `pnpm test:e2e` | 20 browser journeys passed across the baseline and nine isolated SaaS cohorts; each cohort required a passing production build |
| Document and whitespace checks | Local links, glossary uniqueness, code fences and `git diff --check` passed |

The initial full run found that a stricter result check rejected valid historical
tombstone evidence. The corrected check preserves correlated withdrawn-target
outcome recovery and still validates dated identity on live result records.
The final full run and browser journeys passed after that correction.

The repair adds no new boarding workflow, production provider or deployment.
No real airline account, passenger data, source screenshot, or hosting choice
changed. Customer contract/adapter proposals and unrelated concurrent research
were preserved. This pass clarifies two existing specifications: current
virtual-credential presentation and tenant-wide request identity uniqueness.
