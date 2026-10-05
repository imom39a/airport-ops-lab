# Customer contract proposal second review

Date: 2026-10-05. Status: complete; identified semantic gaps corrected.

Reviewed [customer-extensible operational contracts](../specifications/customer-extensible-operational-contracts-proposal.md)
against the user's essential/custom-field requirements, the current shared
contracts, the SaaS specification, and ADR 0004. Three independent Sol 6.1 high
reviewers covered operations, client/extension interfaces, and governance.
The parent integrated corrections and checked scope and references.

This is a design review, not implementation acceptance. No application code,
source capture, running service or deployment changed. No application tests ran.
The proposal and existing research notes were already local documentation when
this pass began.

## Fixed review point

The initial proposal had 394 lines and SHA-256
`574f8dfaf034d06bda6d544f5122bdbc89022f91fb8b844b55a3cf8d0cbb0bef`.
Its original contents are retained locally at
`.scratch/contract-proposal-review/before.md`.
The changes reviewed here are the proposal's second-pass semantic corrections.
This is not a review of application changes since a Git revision.

## Operations findings

| ID | Counterexample or gap | Correction | Disposition |
| --- | --- | --- | --- |
| O1 | A queued check-in targets a leg that changes after rebooking or a PNR split | Require attributed identity lineage, revalidate applicability, create new linked intent for a new journey, retain original-target recovery | Resolved |
| O2 | Withdrawal or reused identifiers erase evidence or attach old work to another entity | Distinguish incomplete absence from authoritative tombstone; preserve receipts/references; apply explicit incarnation/reset semantics | Resolved |
| O3 | One party spans provider accounts with different batch/item keys or expired deduplication | Persist immutable submission groups and key-to-item mappings; no implied cross-provider atomicity or unsafe replay | Resolved |
| O4 | Cancellation while in flight conceals a subsequent effect | Separate proven-unsent stopping, remote cancellation and compensation; preserve uncertainty; compensation uses a new authorized intent | Resolved |
| O5 | Later offload or retracted evidence silently overwrites a confirmed receipt | Separate historical outcome from current state; preserve evidence with attributable correction lineage | Resolved |
| O6 | A fresh seat changes upstream between validation and write | Require actual provider concurrency/conflict semantics; local freshness or revision never establishes a remote lock | Resolved |

Final reviewer confirmation: all six operational findings are resolved. No
material contradiction was introduced. Original recovery remains pinned while
current state can evolve. The new lifecycle rules do not enable unsupported
cancellation, compensation or actual DCS features.

## Client and extension findings

| ID | Counterexample or gap | Correction | Disposition |
| --- | --- | --- | --- |
| C1 | Null, omitted field, empty text, false or zero has ambiguous meaning | Define authorized value states and explicit set/unset semantics; omission preserves values; null requires declared nullability | Resolved |
| C2 | Two desks edit a local contribution, then retry after reply loss | Expected contribution revision, immutable intent, altered-reuse rejection, atomic value/receipt/audit/delivery and original-receipt recovery | Resolved |
| C3 | Large numbers/exact decimals lose precision or a local time has two interpretations | Safe integer bounds, canonical decimal strings, units/rounding, UTC instants, separate business dates, explicit zone and ambiguity policy | Resolved |
| C4 | A reference becomes dangling or silently changes cardinality/target | Declare typed target identity, scope, cardinality, lifecycle and bounded collection semantics; no label fallback or receipt cascade deletion | Resolved |
| C5 | Equal sorts or edits between pages duplicate/skip records | Validate masks/operators, stable tie-breakers, bounded read revision and query/visibility-bound cursors; explicit expiry and unsupported-query results | Resolved |
| C6 | An old client receives new metadata or events it cannot interpret | Negotiate reader features, compatible projection or upgrade-required response, mandatory-action fencing, same-revision snapshot/metadata/event handoff | Resolved |

Final reviewer confirmation: all six client/extension findings are resolved.
No new material contradiction was found. Explicit synthetic run identity/reset
generation also prevents extensions crossing isolated demo runs.

## Governance findings

| ID | Counterexample or gap | Correction | Disposition |
| --- | --- | --- | --- |
| G1 | Two administrators publish different drafts against one active revision | Compare-and-swap and atomic bundle/audit/generation activation; stale publication rejects and failed activation preserves the previous bundle | Resolved |
| G2 | Metadata administration grants passenger access or unrestricted role previews | Separate schema, permission, operational-edit and preview capabilities; controlled permission registration and bounded delegation | Resolved |
| G3 | Workspaces create competing copies of a shared provider attribute | Preserve shared facts; applicability filters visibility; local contribution scope is explicit; synthetic scopes include run identity | Resolved |
| G4 | A partly converted migration exposes old values under a new datatype | Version-separated staging, declared activation criteria, unavailable/quarantined states, resumable audited repair, required-field readiness | Resolved |
| G5 | Offboarding or restore removes interpretation artifacts for unresolved effects | Dependency-aware retention; export differs from backup; tenant/artifact/current-authorization checks; affected recovery stays fenced | Resolved |
| G6 | Rotation or revocation reuses a forbidden secret or changes the original destination | Pin account/route and protected references; resolve approved same-account credentials, recheck authorization, preserve uncertainty if revoked | Resolved |

Final reviewer confirmation: all six governance findings are resolved. No
material contradiction was introduced. The rules remain compatible with one
executable monorepo and qualified platform-source claims.

## Scope and freeze readiness

The result is a reviewed semantic proposal ready for executable contract
drafting. It is not a frozen wire schema, approved feature implementation,
tested customer connector, or completed story 59.

Before the wire freeze, define the exact discriminated schemas, item/group
states and transitions, typed errors, version negotiation, numerical budgets,
examples and compatibility/conformance cases. The proposal specifies required
behaviors for those artifacts rather than leaving the reviewed ambiguities
to accidental implementation choices.

Actual airline authorization, concurrency, reason mapping, effect correlation
and recovery need named-provider acceptance. PostgreSQL and multiple writable
instances remain the separate deployment stage. No new infrastructure follows
from this review.

Document checks confirm local links, JSON example parsing, balanced code fences,
no trailing whitespace, and a final diff limited to the proposal and this
review record for this pass. The local baseline comparison remains available.

Final result: **18 identified semantic findings corrected; zero outstanding
findings from the three re-review reports**. This is bounded review evidence,
not a guarantee that future customer contracts introduce no further requirements.
