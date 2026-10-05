# Customer schema completion audit

Date: 2026-10-05. Status: accepted; all seven scoped tickets revalidated.
Initial accepted checkpoint: `ffecc451a41cdd304651e3630787ce5a893b7a25`.
Final verification checkpoint: `8b40514`.
Runtime, workstation and contract repair checkpoint: `96e316d`.
Review baseline: `16637173a6681407e6afc45c7af9b5e520fcf3a6`.

The user requested a fresh review and repair of missed implementation gaps.
The audit checks the original seven tickets against the
[schema requirements](../specifications/customer-schema-requirements.md) and
[ADR 0005](../adr/0005-scope-customer-schema-extensions.md).
It does not add customer objects, action gates, a new deployment architecture
or real airline transaction authority. Local repair tickets live in
`.scratch/customer-schema-completion-audit/issues/`.

Earlier green checks missed concrete counterexamples. Sol 6.1 high reviewers
checked Standards and Spec independently. A Sol 6.1 medium agent checked the
real workstation. Separate implementation agents repaired confirmed defects.
The root checked public seams, preserved unrelated local files and ran final
acceptance. Tests use synthetic records, temporary databases and isolated ports.
The running application at port 4318 and its database were not changed.

## Requirement coverage

| Requirement | Executable evidence and audit result |
| --- | --- |
| Typed core meaning, exact identities, unnamed/ticketless/partial observations | [Codec tests](../../tests/api/customer-schema-codecs.test.ts), [integration tests](../../tests/api/customer-schema-integration.test.ts) and [synthetic output tests](../../tests/api/customer-schema-synthetic-output.test.ts). Established observations remain displayable without invented defaults. Missing mandatory journey evidence leaves actions unready. |
| Governed definitions, bounded scope, immutable meanings and publication | [Public schema tests](../../tests/api/customer-schema.test.ts) reject empty global applicability under bounded administration, duplicate presentation IDs, stale CAS, meaning changes and retained revision rollback. Active revisions remain unchanged on rejection. |
| Installation/environment authority and definition reuse | [Authority tests](../../tests/api/customer-schema-authority.test.ts), [installation tests](../../tests/api/customer-schema-installations.test.ts) and public schema tests. Grants and revocation stay installation-specific. Templates can reuse unchanged definitions in a new environment without moving authority or values. |
| Two customers, one adapter, distinct optional mapping shapes | Integration tests and [snapshot inventory tests](../../tests/api/saas-snapshot-inventory.test.ts). Known, absent and invalid mappings retain distinct states. Explicit connection dependencies are now verified before draft, preview and publication. Raw attributes remain private. |
| Shared local capture, exact values, conflicts and original saves | Public schema tests and [browser regression cases](../../tests/browser/customer-schema-audit.spec.ts). Atomic named forms use server-held requirements. Partial saves do not claim completion. Zero, false, empty, null and unset remain distinct. Original saves survive lost replies and access replacement. |
| Staff references, labels and actor attribution | Public schema tests filter current memberships, effective scope and requested identities before the result bound. Missing or restricted targets remain unavailable. Two desks retain shared assignment and conflict proof. |
| Restricted reads, query, export, tools, SSE and forms | Public schema tests, authority tests and [live wire tests](../../tests/api/customer-schema-live-wire.test.ts). Metadata requires a common scope intersection. Revocation closes live access. Hidden field identities, labels and counts remain absent. |
| Complete discovery with bounded values and deterministic paging | Authorized metadata catalog discovers all 200 definitions. HTTP and browser cases reach a late field and a later record kind. Query masks still have a total 20-field budget. Saved pages, reader negotiation and stale/cross-scope cursors retain their existing proof. |
| Action-specific readiness and independent operational authority | [Readiness tests](../../tests/api/customer-schema-readiness.test.ts) and [party tests](../../tests/api/saas-party-operations.test.ts) check the same traveller, itinerary, entitlement, dated flight and scoped acceptance. Readiness remains read-only. Customer capture does not gate boarding/check-in. |
| Party identity, mixed outcomes, exactly-once facts and original recovery | Party tests and [restart tests](../../tests/api/saas-party-recovery.test.ts) preserve original groups/routes/interpretation. New duplicate intents and pending completion cannot repeat established effects. Contradictory absence evidence cannot erase a restart fence. Positive current facts do not block original lookup recovery. |
| Exact action approval authority | [Approval tests](../../tests/api/customer-schema-approval.test.ts) resolve the target connection environment. A sandbox grant cannot approve a production connection, including when the URL names the sandbox. |
| One executable source for codecs, examples and events | [Generator test](../../tests/api/customer-contract-generation.test.ts) validates examples and bundled references before publication. Four generated artifacts contain 43 named schemas and 43 validated examples. Catalog, HTTP, SSE and typed value codecs retain cross-field checks. |
| Baseline journey and portable monorepo | Full automated/browser acceptance, ordinary application/provider process smoke and rebuilt container acceptance below. Home, flights, PNR, lobby, boarding, closeout, gate changes and simulator recovery remain regression requirements. |

## Confirmed repairs

| Counterexample | Repair and proof |
| --- | --- |
| A valid entitlement belonged to another passenger or journey | Exact traveller/segment/flight links are checked before I/O and independently by the provider. Missing required segments remain unready. |
| A foreign-scope acceptance permitted boarding | Acceptance kind, lifecycle, namespace, passenger link, airline and station must match. |
| A contradictory not-found lookup carried positive item results | Adapter admission and durable recovery both reject it. Recovery fences and effect counts remain intact. |
| Empty applicability widened a bounded administrator to every scope | Empty airlines/stations mean unrestricted scope; wildcard authority is required. |
| Schema grants crossed sandbox and production | Grant storage and every lookup bind installation and environment. Revocation affects only the selected installation. |
| Pairwise scope checks revealed metadata with no common authorized scope | Applicability, schema grant and current scope require one common intersection. All read surfaces have regression proof. |
| Duplicate form IDs let an optional form shadow a required one | Bundle/projection/catalog codecs enforce unique form/layout IDs and unique fields/requirements. Rejection preserves active publication. |
| Fully hidden optional forms leaked labels | Form discovery requires an authorized configured field. Hidden form metadata stays absent. |
| An access refresh hid unresolved local-save recovery | The workstation retains the original envelope and blocks replacement saves until recovery. |
| Blank integer input became zero | Blank/invalid input rejects before a request. Explicit zero, false and permitted empty text remain valid. |
| Later fields and record kinds were undiscoverable | Metadata-only catalog plus field/layout selection reaches late attributes without increasing the value mask. |
| Old refresh closures displayed rows under another record kind | Loads use current context/sequence guards. Kind changes clear prior rows immediately. |
| Valid 200-definition bundles exceeded the generic HTTP limit | Schema draft/preview/publication admit up to 2,097,152 UTF-8 bytes. Oversized bodies drain without retained excess and return typed 413 errors without changing activation. |
| Approval used the first installation's grant | Approval resolves the actual target connection's environment before permission checks. |
| Removing a field allowed an older definition to restore superseded access | Publication compares retained revisions in the selected installation. Unchanged latest reinstatement and intentional advancing changes remain supported. |
| A fresh operation repeated boarding/check-in and rewrote timestamps | Readiness, new admission, deferred dispatch, provider commands and pending completion reject established effects. Original retries and positive-fact recovery remain supported. |
| A published mapping referenced a nonexistent or foreign connection | Explicit connection dependencies resolve inside the selected verified namespace/environment. Invalid drafts, previews and publications reject without replacing working mappings. |
| Restarted proven-unsent work stayed fenced after an independent completed fact | Definitive validated absence restores unsent eligibility. Normal pre-dispatch guards then reject or defer it durably; positive or uncertain evidence retains its fence. |
| The independent provider inferred fact IDs from names | It resolves live acceptance/boarding facts by exact passenger-leg relationship and scope, including alternate IDs and pending completion. |

The new HTTP, provider and browser cases first failed against the old behavior,
then passed after repair. A prior broad run also exposed an installation test
that granted whichever namespace happened to sort first. The test now selects
each installation explicitly and first proves that one grant does not authorize
the other. A combined browser run hit a reload timeout; the existing journey and
four new cases passed in fresh fixtures. The runner isolates all added staff
stories so sign-in limits and shared browser state do not cross scenarios. A
synthetic output test assumed its linked passenger appeared on the first hundred
rows. It now follows bounded pages and restarts after an explicit view replacement.
The query limit remains unchanged.

## Standards

The independent review through `18b2088` reported:

1. **P2 — Retained definition revisions can move backward after removal.**
`apps/service/src/customer-schema.ts` compared each definition only with the
immediately active bundle. Public publication of definition revision 1, revision
2, removal, then exact revision 1 returned 201 each time. This violated the
contract guide: “Labels and access changes need advancing definition revisions.”
Compare against the retained definition in the selected installation/environment.
Preserve unchanged reinstatement, but reject rollback and changed definitions
without an advancing revision.

2. **P2 — A new operation can board an already boarded passenger again.**
The runtime and provider checked acceptance without checking current boarding
state. Approve both actions, check in, synchronize, board, synchronize, then
submit another boarding operation with a new UUID and refreshed passenger
revision. Every request became confirmed. Provider inspection recorded two
boarding effects and overwrote `boardedAt`. This contradicted the baseline's
rule, “set boarded exactly once.” Reject duplicate boarding or return existing
state without another effect or timestamp rewrite.

No additional fix-worthy documented violations or heuristic smells were found.
The reviewer checked changed runtime, contracts, adapters, provider, workstation
and important callers. Generated artifact verification passed. Probes used
isolated databases and ephemeral ports. The two findings are repaired above.

The independent Standards pass at `696a5f6` then reported:

**P2 — The completed-action guard strands proven-unsent recovery after
restart.** Definitive original-key absence for a durable not-sent group reached
the completed-action guard. Its 409 was swallowed. Repeated receipt reads kept
an unresolved process-restart fence despite zero provider operations or effects.
Persist rejection or restore dispatch eligibility after validated absence;
preserve uncertainty for any positive I/O evidence.

The final independent Standards re-review at `96e316d` reported:

No remaining fix-worthy documented violations or heuristic smells found.

The proven-unsent restart counterexample is resolved. The reviewer independently
repeated it for check-in and boarding with newly completed authoritative facts
under alternate provider IDs. Original-key lookup returns
localaccepted/RECOVERED_NOT_SENT. Explicit resume succeeds. The unchanged original
request then terminates as rejected with ALREADY_ACCEPTED or ALREADY_BOARDED.
Groups remain identical. Admission remains not-sent. The recovery fence clears.
Provider operations and effects stay zero, and authoritative records stay unchanged.

Original-key correlation still validates before the fence clears. Positive
evidence and contradictory absence retain uncertainty. Eighteen focused tests
passed across these fences, alternate fact identities, wrong passenger/scope/kind/
deletion, pending completion and bounded synthetic-output paging. The reviewer
inspected the full nonempty feature diff, all six latest repair files and recovery
callers. Four generated artifacts, 43 schemas and 43 examples checked current.
Previous publication rollback and duplicate-effect repairs remain intact.

Verification used isolated databases, ephemeral ports and Node 24.18.1. No edits,
full-suite run or live-port mutation occurred.

## Spec

The independent review through `18b2088` reported:

(a) Missing/partial requirements

1. **Source mapping dependencies are not verified.** Requirement line 138 says
“mapped within its verified account/environment.” Lines 172–173 require
“dependency validation.” Publication validated mapping namespace but never an
explicit `connectionId`. An isolated public probe published `does-not-exist`
with a selected namespace and known provider attribute. Publication returned
201; snapshot projected unavailable/unsupported without attribution. An invalid
connection dependency could replace a working mapping.

(b) Unasked behavior

No confirmed finding.

(c) Implemented wrong

2. **Reintroducing a removed field can restore an older access definition
without advancing its revision.** The contract requires advancing definition
revisions for label/access changes. Requirements 174–176 govern permission/removal
compatibility and retained receipt interpretation. Publish definition revision 1
with open access and save a receipt; publish revision 2 with private access;
remove the field. Receipt lookup correctly returns 404. Publish the original
definition revision 1 again: publication returned 201 and the same actor recovered
the receipt with 200 despite lacking the private right. Removed identities
bypassed the latest retained revision check.

The reviewer checked through `18b2088`; all 34 focused authority, installation,
approval, readiness, live-wire and recovery cases passed. Public counterexamples
used isolated databases and ephemeral ports. The two findings are repaired above.

The independent Spec pass at `696a5f6` then reported:

**Independent provider still infers authoritative fact identity from a naming
convention.** The contract requires the independent provider to reject established
acceptance/boarding. A same-scope boarded fact under an alternate external ID was
ignored. Direct authenticated submission returned confirmed with one new effect.
Pending completion used the same faulty lookup. Both original Spec counterexamples
were independently verified repaired through public APIs.

The final independent Spec re-review at `96e316d` reported:

(a) Missing or partial requirements: none found.

(b) Scope creep or unasked behavior: none found. Deferred objects, general
formulas, packs, customer action gates, live airline acceptance and deployment
remain outside this delivery.

(c) Wrong implementations: no remaining confirmed finding.

The alternate authoritative fact ID counterexample now returns
rejected/ALREADY_BOARDED with zero new effects. Independent provider checks resolve
facts by passenger relationship, kind, scope and current status.

Ten direct provider probes passed across check-in/boarding admission, pending
completion, alternate acceptance IDs and rejection of wrong airline, station,
passenger, deleted and wrong-kind acceptance evidence.

Four focused recovery checks passed. Definitive absence plus durable not-sent
admission clears only the uncertainty fence. Resumed dispatch still checks current
authority, readiness and completed effects. Both restarted actions reject newly
completed effects without provider submission. Positive original evidence and
contradictory absence retain their fences. Earlier retained-definition and
mapping-dependency repairs remain intact. No edits or full-suite run occurred.
All probes used isolated databases and ephemeral ports. The root owns broader
browser, baseline and packaging verification.

## Final acceptance

| Check | Result at final code checkpoint |
| --- | --- |
| Focused API/provider/browser regressions | Pass; includes failing-before/passing-after counterexamples |
| Shared artifact consistency | Pass; four artifacts, 43 schemas and 43 validated examples |
| Full automated suite | Pass at 8b40514; 410 tests, zero failures, cancellations or skips |
| Full browser suite | Pass; 31 stories across 21 isolated cohorts, with unchanged runtime/UI at 96e316d |
| Typecheck and production build | Pass; real workstation builds and final shared TypeScript check |
| Ordinary production process and independent provider | Pass at 96e316d |
| Rebuilt portable container and recovery | Pass at 96e316d |
| Independent Standards re-review | No remaining findings at 8b40514; original public counterexample resolved |
| Independent Spec re-review | No remaining findings at 8b40514; original public counterexample resolved |

Logs and container evidence live in `.scratch/customer-schema-completion-audit/`.
Earlier acceptance remains historical in the
[verification ledger](customer-schema-verification-ledger.md). Its current
checkpoint links this reacceptance. All original seven tickets and the four
derived repair tickets are done. No planning parent was changed.

The final broad run initially passed 409 of 410 tests. The administrator recovery
test expected immediate confirmation during source ingestion. An isolated probe
proved the busy source lock conservatively returns unknown, then the same
authorized original receipt confirms with one effect. Commit `8b40514` changes
only that test to bounded polling. It still rejects wrong HTTP responses,
identities, permissions and rejected outcomes immediately. Both independent
reviewers inspected this addendum and retained their no-findings reports.
The subsequent full suite passed 410 of 410 tests.

Runtime, UI and contracts did not change after `96e316d`. The accepted image is
`airline-ops-lab:customer-schema-audited`, ID
`sha256:c1f006280dbc476256e63f7bd941d0ae206826ac52f408694ee8c5d0bc9d3319`.
Container evidence proves non-root UI/API startup, tenant provisioning, forced
and graceful restart, one SQLite writer and two isolated dedicated deployments.
Production smoke uses the ordinary application and independent provider entry
points. It proves authenticated configuration, a confirmed HTTP mutation and
fenced original-request recovery after restart.

Reproduce with Node 24.18.1 and pnpm 11.19.0:

```sh
pnpm build
pnpm test
pnpm test:e2e
node --import tsx scripts/generate-customer-contracts.ts --check
OPS_EVIDENCE_DIR=.scratch/customer-schema-completion-audit/evidence pnpm test:saas-production
docker build -t airline-ops-lab:customer-schema-audited .
OPS_CONTAINER_IMAGE=airline-ops-lab:customer-schema-audited OPS_CONTAINER_PORT=4381 \
  OPS_EVIDENCE_DIR=.scratch/customer-schema-completion-audit/evidence pnpm test:container
```

Final review totals: Standards 0 remaining findings; Spec 0 remaining findings.

## Upgrade and delivery boundary

Legacy broad grant rows cannot prove an installation/environment. They remain
stored for audit and grant no authority. After an existing database upgrades,
its administrator must regrant rights explicitly for each selected installation.
Definitions and local values remain stored; no authority is silently copied to
production. This is a fail-closed correction, not a destructive data migration.

Real airline contracts, credentials and write acceptance remain external gates.
No public deployment occurred. The application remains one monorepo and one
portable Node/SQLite service. Unrelated local research files and original
screenshots remain untouched.
