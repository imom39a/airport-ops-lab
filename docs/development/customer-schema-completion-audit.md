# Customer schema completion audit

Date: 2026-10-05. Status: accepted after fresh published-ticket fidelity review.
Initial accepted checkpoint: `ffecc451a41cdd304651e3630787ce5a893b7a25`.
Current code checkpoint: `86ab446`.
Prior verification checkpoint: `8b40514`; prior runtime checkpoint: `96e316d`.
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

## Historical acceptance at 8b40514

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

## Published-ticket fidelity review

The user requested another direct comparison with the published tickets.
This pass pinned the full feature range `1663717...fb1a557` and reviewed all
29 acceptance criteria in the seven original tickets plus 22 criteria in the
four derived repair tickets. Two fresh Sol 6.1 high agents reviewed Standards
and Spec independently. The root checked executable evidence at public seams.
The previous accepted status did not count as proof.

Two additional public counterexamples were confirmed and repaired in `b4add8d`.
Full browser acceptance then exposed a third defect, repaired in `86ab446`:

| Axis | Finding at fb1a557 | Repair and independent proof |
| --- | --- | --- |
| Standards | A snapshot-only connection preview exposed the invented checkpoint epoch snapshot-inventory and cursor zero despite having no upstream ordering/replay. | Preview now returns checkpoint null and the actual opaque publicationId, including empty inventories. Flagged legacy bookkeeping slots remain compatible; canonical conversion omits unavailable upstream metadata. The original HTTP counterexample is independently resolved. |
| Spec | Pending provider completion checked duplicates but bypassed mandatory current traveller, entitlement, itinerary, flight and acceptance facts. Deleted entitlement still allowed check-in; deleted acceptance still allowed boarding. | Delayed completion reuses the current admission validation before effects, inside the original transaction. Existing completed-effect guards retain priority. Both original HTTP probes now reject with PROVIDER_PRECONDITION_FAILED, zero new effects and unchanged records. |
| Root browser acceptance | An access refresh overwrote a dirty permission draft while its preceding save was still in flight. The next submitted grant silently retained schema.preview. | The editor preserves drafts for the same actor and installation, and resets them on context changes. Save completion only clears the matching draft version. The deterministic browser regression checks both the retained checkbox and the actual submitted rights, current revocation, original-save recovery and actor/installation isolation. |

The provider regression matrix contains 55 public HTTP cases. All failed
before repair. It covers both actions, mandatory kinds, scope, links, deletion,
status and revision, mixed outcomes, immutable original identities, repeated
lookup/resolve/submit, and exactly one healthy pending effect. The public preview
regression also failed before repair. It covers nonempty and empty inventories,
real opaque publication identity, canonical metadata absence and no replay I/O.

The first broad browser run passed 30 of 31 stories. Its request trace showed
that the server correctly honored the submitted grant. The UI had restored a
permission the user unchecked during the previous save. The strengthened story
holds that response while the user edits the next draft. It failed at the
overwritten checkbox before repair and passed after repair. The test also
establishes a second synthetic installation through reviewed flight.read
activation; the original passenger source remains active. No live source changed.

### Standards report at b4add8d

No remaining documented violations or fix-worthy heuristic smells found.
The reviewer independently repeated the public preview counterexample. It now
returns checkpoint null and the provider's actual opaque publication identity.
Legacy bookkeeping remains explicitly unavailable, as permitted by the contract.
Canonical conversion omits unavailable metadata. Ordered replay previews retain
their existing checkpoint behavior.

Pending completion reuses current admission checks before effects. Existing
completed-effect guards retain priority. Tests prove rejection after facts change,
unchanged records/effects, immutable requests, repeated recovery, and mixed
outcomes with exactly one healthy completion. All 62 targeted provider-pending
and snapshot-inventory tests passed. No edits, full-suite run or live-service
mutation occurred.

### Spec report at b4add8d

No remaining findings. The pending-completion repair satisfies the requirement
to reject mismatched, deleted or missing mandatory facts. It validates the exact
original passenger journey before effects. Duplicate-effect detection retains
priority. Both independently repeated HTTP counterexamples now reject with zero
new effects and unchanged records.

The snapshot-only repair also satisfies the absent ordering/replay criterion.
The focused preview HTTP regression passed independently. All seven original
tickets have faithful implementations; the root owns final broad acceptance.
No unasked product scope appeared. The reviewer made no edits and did not run
the full suite or touch the running service.

### Standards report at 86ab446

Zero additional findings. The prior b4add8d report remains unchanged. Context and
version guards preserve edits made while a permission save is pending.
Same-target access refreshes retain dirty drafts. Actor, installation and workspace
changes reset the draft. Current authorization still comes from refreshed access
and server checks.

The regression deterministically holds the first grant request, edits the draft,
then releases the response. It checks the retained checkbox and the next submitted
permissions, access revocation, original-save recovery and context resets. The
recorded red failure and green pass exercise the intended race. The reviewer read
both changed files and evidence logs; no fixtures, edits or live operations occurred.

### Spec report at 86ab446

Zero additional findings. The UI repair is faithful to tickets 02, 04 and 05.
It preserves unsaved permission choices during refresh and resets actor,
workspace and installation drafts. Completed saves clear protection only for
their original context and version. The browser regression verifies actual
schema.preview revocation, hidden rows, retained original-save identity, restored
receipt recovery and actor/installation isolation. The second-source fixture
uses reviewed flight.read activation and preserves the passenger source.

Separate administration/preview rights, original-receipt recovery and authorized
live views remain intact. No unasked scope appeared. This incremental report is
separate from the earlier b4add8d review. The reviewer read code and logs only.

### Acceptance criterion coverage

Each row refers to the numbered checkbox in its original published ticket.
All code and targeted seam checks pass. Final browser/package acceptance is
recorded below.

| Ticket / criterion | Executable evidence |
| --- | --- |
| 01.1 Authorized typed workstation and relationships | Discriminated canonical codecs, shared projection, Fields screen and integration tests |
| 01.2 Unnamed, membership, ticketless and partial facts | Codec and integration fixtures preserve absent facts without defaults |
| 01.3 Gate compatibility and strict identity/properties | Existing source gate tests, strict codec negatives and ordinary HTTP mutation smoke |
| 01.4 Codec, HTTP and screen share meaning | Source/synthetic typed projection and complete customer field browser journey |
| 02.1 Workstation create, preview and publish | Workbench prepare/preview/publish and browser field publication |
| 02.2 Governed identity, meaning, type, units, scope and dependencies | Public schema and authority tests, including verified mapping connections |
| 02.3 Immutable CAS and incompatible meaning rejection | Publication, historical definition and stale active revision regressions |
| 02.4 Separate preview rights and definition-only promotion | Authority, installations, approval, environment promotion and scoped permission-draft browser regression |
| 03.1 Two customers reuse one adapter | Integration tests with different optional source attributes and scopes |
| 03.2 Provider field states, attribution and no local write | Known/missing/quarantined mapping and owner-write rejection tests |
| 03.3 Independent weaker protocol | Snapshot inventory replacement, partial coverage, preview, SSE and stale capture tests |
| 03.4 Raw attributes remain private | Legacy payload and mapped projection assertions |
| 04.1 Shared staff reference and revision conflict | Two-desk edits, scoped targets and atomic contribution conflict tests |
| 04.2 Exact set/unset values and immutable retry | Typed values, original receipt and browser input/recovery through real permission changes |
| 04.3 Server-held forms and partial saves | Active named-form validation, hidden required forms and partial edit tests |
| 04.4 Tenant/installation/workspace/run/reset isolation without action gate | Scope/reset tests and independent per-action readiness proof |
| 05.1 Authorized masks, search, sort, export and tools | Public query, authority and live wire tests |
| 05.2 Deterministic bounded pages and stale scopes | Snapshot-bound cursor, cross-scope and grant replacement tests |
| 05.3 Live authorization generation and replacement | HTTP/SSE wire, publication and browser-confirmed current revocation tests |
| 05.4 Compatible readers and retained interpretation | Reader upgrade and historical definition/receipt regression tests |
| 06.1 Workstation party request pins items/groups | Browser party journey, submit/retry and pinned-route tests |
| 06.2 Accurate per-item and parent outcomes | Receipt codecs and mixed confirmed/rejected/accepted/unknown HTTP tests |
| 06.3 Lost reply/restart retains one effect | Original lookup, SIGKILL, stale backup and uncertainty fence tests |
| 06.4 Current authority/readiness and source fences | Dispatch/lookup revocation, exact mandatory facts, pause/cutover and recovery tests |
| 06.5 Independent provider while real airline writes remain gated | Direct provider pending matrix, public effect inspection and declared delivery boundary |
| 07.1 One executable contract source and exact artifacts | Generator/codecs validate four artifacts, 43 schemas and 43 examples |
| 07.2 Complete publish/map/edit/query/live/action browser journey | Dedicated customer schema browser story in the full isolated suite |
| 07.3 Restart, two customers/desks, revocation and baseline | API/process/browser/container acceptance at the repaired checkpoint |
| 07.4 Both review axes, tests/build and scoped commit | Separate independent reports, full acceptance logs and repair commits b4add8d and 86ab446 |

### Derived repair ticket coverage

These rows preserve the numbered criteria from the four local repair tickets.
They repair original scope rather than introduce additional product features.

| Repair ticket / criterion | Executable evidence |
| --- | --- |
| R01.1 Bounded applicability cannot become global | Public schema wildcard-authority negatives |
| R01.2 Metadata needs one common authorized scope | Public schema, authority, export/tool and live wire tests |
| R01.3 Exact installation/environment grants and safe legacy rows | Authority and installation grant/revocation tests |
| R01.4 Unique form and layout identities | Codec and atomic publication negatives |
| R01.5 All 200 definitions, bounded masks and HTTP admission | Catalog/late-kind public tests, UTF-8 body tests and browser field discovery |
| R01.6 Retained revisions cannot roll access backward | Historical definition publication, latest reinstatement and advancing revision tests |
| R01.7 Verified mapping connection dependencies | Same-installation/environment mapping draft, preview and publication negatives |
| R02.1 Original save survives replacement and reload | Browser lost-reply, permission refresh/revocation and original receipt recovery |
| R02.2 Unresolved original save blocks replacement | Workstation pending-envelope browser assertions |
| R02.3 Blank/invalid integers versus exact valid values | Browser input cases and typed set/unset public tests |
| R02.4 Record-kind refresh cannot display old rows | Current-context load guards and browser kind-switch regression |
| R03.1 Exact mandatory facts before effects | Readiness, party dispatch and direct pending-provider regression matrix |
| R03.2 Optional display facts versus required journey evidence | Canonical partial-observation and action readiness cases |
| R03.3 Contradictory absence cannot erase a fence | Party adapter admission and durable restart/recovery negatives |
| R03.4 Approval uses the target environment | Public customer-schema-approval tests with sandbox/production installations |
| R03.5 New/pending requests cannot repeat established facts | Exact and alternate-ID provider facts, duplicate guards and pending matrix |
| R03.6 Definitive unsent recovery preserves current guards | Restart absence, durable admission and positive/uncertain fence tests |
| R04.1 Original criteria have executable evidence | All 29 uniquely numbered rows above |
| R04.2 Separate independent reviews and repaired findings | Standards and Spec reports at both repair checkpoints |
| R04.3 Current generated/type/API/browser checks | Final acceptance at 86ab446 below |
| R04.4 Repaired production/container recovery | Ordinary-process and rebuilt-image acceptance below |
| R04.5 Scoped branch commits and unrelated work preserved | Repair commits b4add8d/86ab446 and final evidence commit; no unrelated files staged |

### Current acceptance at 86ab446

| Check | Result |
| --- | --- |
| Initial focused review acceptance | 148 passed; the new public probes exposed uncovered paths |
| Provider pending and existing party regressions | 105 passed; all 55 new cases first failed before repair |
| Preview and existing source integration regressions | 29 passed; the new preview case first failed before repair |
| Full automated suite | 466 passed; zero failures, cancellations or skips |
| Full browser suite | 31 stories across 21 isolated cohorts pass |
| Typecheck, production build and contract generation | Pass; four artifacts, 43 schemas and 43 validated examples |
| Ordinary production application/provider process | Pass |
| Rebuilt container and recovery | Pass; non-root startup, retained forced/graceful recovery, writer lease and isolated deployments |
| Standards | Zero remaining findings after independent counterexample recheck |
| Spec | Zero remaining findings after independent counterexample recheck |

The current runtime image is `airline-ops-lab:customer-schema-faithful`, ID
`sha256:6de66d95750536bfdeedc32cf95cc598f5d535f8d03c78c7ff10227be0e006ef`.
Logs and packaged recovery evidence live in
`.scratch/customer-schema-ticket-fidelity-review/`.
Final logs use the `final-` prefix. Packaged evidence lives in `final-evidence/`.
Runtime, UI and contracts remained fixed at 86ab446 during final acceptance.
Subsequent edits record evidence and ticket status only.
Tests use isolated stores/ports. The live service at 4318, source screenshots,
planning parents and unrelated local research files remain unchanged.

All seven original tickets and all four derived repair tickets are reaccepted.
All 51 published acceptance criteria have executable evidence. No criterion
remains pending in this scoped schema delivery. Planning parents are unchanged.

Reproduce the latest acceptance with Node 24.18.1 and pnpm 11.19.0:

```sh
pnpm build
pnpm test
pnpm test:e2e
node --import tsx scripts/generate-customer-contracts.ts --check
OPS_EVIDENCE_DIR=.scratch/customer-schema-ticket-fidelity-review/final-evidence pnpm test:saas-production
docker build -t airline-ops-lab:customer-schema-faithful .
OPS_CONTAINER_IMAGE=airline-ops-lab:customer-schema-faithful OPS_CONTAINER_PORT=4381 \
  OPS_EVIDENCE_DIR=.scratch/customer-schema-ticket-fidelity-review/final-evidence pnpm test:container
```
