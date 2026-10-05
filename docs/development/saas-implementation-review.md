# SaaS implementation review

Reviewed on 2026-10-04. The fixed point is
`239f9662354629d0da0daad2c84802f298f7ece9`. Both independent Sol 6.1 high
reviewers used `git diff 239f9662354629d0da0daad2c84802f298f7ece9...HEAD`.
The final checkpoint is `ab54ae9`. Both axes rechecked the source repair,
desktop density, and browser isolation. The scope is the tenant foundation and
controlled-provider stages in the [SaaS specification](../specifications/airline-operations-saas.md).
Real airline integrations and PostgreSQL retain their external gates.

## Standards

Final report: **no remaining actionable findings**.

The initial documented breach allowed invitation redemption after its issuer's
station scope narrowed. Redemption now validates the issuer's current scope
before consuming the token or adding grants. Independent reproduction rejected
the narrowed invitation, retained its token, and allowed later valid redemption.

The initial possible Duplicated Code finding was a heuristic judgment. Grant,
invitation, and redemption policy now share `validateDelegatedScope`. Both
findings remain resolved. The reviewer also checked bounded audit cleanup and
the final asynchronous state helpers against ADR 0004 and the Fowler baseline.
No new documented breaches or actionable heuristics remain.

## Spec

Final report: **no remaining actionable fidelity findings**.

Five findings were repaired:

- A delayed shared snapshot could regress newer records. Namespace checkpoint
  and epoch checks now reject stale commits.
- A broad actor could write beyond the active connection's scope. Acceptance
  and dispatch now require the intersection; rejection produces zero effects.
- Empty successful polling did not refresh open desks. `source.status` updates
  freshness without consuming a record cursor.
- The UI compared sequence numbers across different views. It now compares
  `viewId`, refreshes authorization, and clears inaccessible records and work.
- A late failed synchronization could revive a retired connection. Evidence
  writes now preserve current ownership, configuration, and pause fences.
  Administration also reacquires state after awaits.

The reviewer reran the independent cutover reproduction and seven focused
HTTP/SSE/provider tests. Retired resynchronization preserves the replacement's
generation, gate, and provenance. The four earlier findings remain resolved.
The browser runner retains every story in fresh environments and propagates
failures. Its cancellation-status advisory is resolved. Desktop workspace
context preserves the original twelve-row manifest requirement.

[Verification evidence](saas-verification-ledger.md) maps these repairs to
lasting regression tests. Reviewers made no changes and used isolated stores.

Initial findings: Standards 2, worst P1; Spec 5, worst P1. Final actionable
findings: Standards 0; Spec 0.
