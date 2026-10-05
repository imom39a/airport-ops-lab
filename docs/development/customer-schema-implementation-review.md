# Customer schema implementation review

Date: 2026-10-05. Both axes use the fixed baseline
`16637173a6681407e6afc45c7af9b5e520fcf3a6` and the seven scoped tickets.
The first reviewed checkpoint was `60f4729`. Reviewers worked independently
and used temporary databases and isolated providers for their probes.

The originating requirements are
[customer schema requirements](../specifications/customer-schema-requirements.md)
and [ADR 0005](../adr/0005-scope-customer-schema-extensions.md).
Repository standards come from `AGENTS.md`, `README.md`, `docs/CONTEXT.md`,
and `docs/agents/issue-tracker.md`. Code smell observations are judgments,
not documented standard violations.

## Standards

The first review found no documented standard violations. It identified two
correctness findings and two heuristic observations:

- An identity-derived field copied provider provenance. The projection codec
  permits that attribution only for provider-owned values. A valid publication
  could therefore make the operational view unreadable.
- Draft dependency authorization consulted the active bundle. A new derived
  field could disappear from its own otherwise valid draft preview.
- Possible duplicated code: party recovery and dispatch repeated the same
  group-to-item membership filter.
- Possible divergent change: the workstation component assembles publication,
  access, local capture, recovery and passenger requests in one screen.

The first suspected capture/type compatibility issue was withdrawn after the
reviewer checked immutable type enforcement. It is not a finding.

## Spec

The first review reported these missing or incorrect behaviors:

- **P2:** Requirement line 72 asks for available actions and explanations.
  The projection omitted per-record actions. Aggregate workspace capability
  could enable a selected passenger whose entitlement or acceptance was absent.
- **P2:** Requirements lines 103–104 ask for an authorized unavailable-form
  explanation. Restricted required inputs caused a form to disappear silently.
- **P1:** Requirements lines 123–125 require distinct ownership and attribution
  for approved derived values. An isolated probe published a provider field and
  identity-derived field with status 201, then received status 400 on snapshot.
- **P2:** Requirements lines 174–176 retain interpretation for historical
  receipts and recovery. An isolated probe saved a local value, removed its
  field, and received status 404 for the original receipt and identical retry.

No material unasked scope was found. Established-record extensions and local
capture stayed separate from operational preconditions. Unsupported general
objects, action gates and real airline writes kept their declared boundaries.

Initial totals: Standards had two correctness findings and two heuristic
observations; its worst correctness issue was unreadable derived projections.
Spec had four findings; its worst issue was the same P1 projection failure.

## Repairs and evidence

- Draft authorization evaluates dependencies against the candidate bundle.
- Derived values carry identity lineage. They do not copy provider provenance
  or local contribution attribution. Authorized derived-only masks stay narrow.
- Original local receipts retain their release interpretation. Current rights,
  applicability, source visibility and reference visibility still govern reads.
- Discoverable restricted forms expose only their authorized identity, label
  and unavailable result. Hidden inputs and counts remain absent.
- Passenger readiness checks each exact item against current operational facts
  and permissions. Reading readiness creates no operation, provider call or
  SQLite write. Missing customer capture remains independent.
- Party group membership now uses one helper across dispatch and recovery.
- The workstation remains a bounded screen assembly. Operational authority,
  durable recovery, publication and field permissions remain in service modules.
  A broader UI decomposition was not necessary for these acceptance repairs.

Public schema regressions first reproduced the four core failures, then passed
after repair. Additional tests cover revocation, historical scope changes,
hidden staff references, masked forms and derived read surfaces. The browser
checks an accepted passenger beside unaccepted siblings, shows unavailable
capture safely, recovers one original save and completes the controlled journey.

## Re-review at 859e9ad

### Standards

The independent reviewer found no documented standard breaches and no remaining
correctness finding in that review. Candidate dependencies, derived lineage,
original receipt interpretation and centralized party membership were verified.
The workstation remained a bounded screen assembly.

One heuristic remained: possible duplicated dependency evaluation between
`partyAvailable` and `checkPartyTarget`. Both begin with the manifest's required
reads and evaluate permissions, namespace, health and freshness. The aggregate
boolean result and exact item admission errors serve different purposes. Item
admission remains authoritative; the new workstation consumes per-item readiness.
The parent accepted the present separation as a maintainability tradeoff.

### Spec

The reviewer found one **P1** issue. A public probe saved a local value under v1,
published v2 with a new ungranted read permission, then removed the field in v3.
Receipt lookup changed from 404 to 200, and identical retry returned 201.
Falling back directly to the original receipt definition restored superseded
authorization. Requirements lines 188–189 apply field restrictions after
revocation; lines 174–176 retain original interpretation through evolution.

The ten focused prior-repair regressions passed. No additional missing
requirement or material unasked scope was found. The new fix must retain the
original release for interpretation and enforce the latest retained published
field access and applicability after removal.

Re-review totals: Standards had zero hard or correctness findings and one
heuristic judgment; Spec had one finding, with superseded receipt access as P1.

Final independent re-review and aggregate results will be recorded before
acceptance. The [verification ledger](customer-schema-verification-ledger.md)
owns final check results and the delivery boundary.
