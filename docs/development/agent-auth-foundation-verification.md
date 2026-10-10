# Agent authorization foundation verification

Status: accepted foundation checkpoint on 2026-10-10.

This checkpoint implements the shared authorization slice. It reuses named
application identity, Origin and CSRF checks. Explicit setup and execution grants
bind exact platform, tenant or workspace targets. Installations have persistent
agent identities. Immutable scopes and bounded mandates retain human ownership.

The [implementation contract](../specifications/ai-mode/auth-foundation.md) owns
the behavior. The [acceptance plan](../agents/acceptance/agent-auth-foundation.json)
maps each criterion and transition case to public API or CLI evidence. The current
[acceptance manifest](../../.scratch/agent-auth-foundation/acceptance/attempt-11/manifest.json)
retains command outcomes, fingerprints and proof digests. Separate
[Standards](../../.scratch/agent-auth-foundation/reviews/standards.md) and
[Spec](../../.scratch/agent-auth-foundation/reviews/spec.md) reports assess the
behavior against that source tree. The
[review records](../../.scratch/agent-auth-foundation/reviews/reviews.json) and
[closure verification](../../.scratch/agent-auth-foundation/acceptance/attempt-11/closure-verification.json)
bind the accepted result. All planned checks passed. Both review axes resolved
their findings and verified every mapped case. The acceptance verifier confirmed
current inputs, intact evidence and ticket closure eligibility. Local execution
records remain in the ignored tracker.

Controlled public probes hold protected reads and effect preparation while
authority changes. They check denied data delivery and independent SQLite marker
readback. Live account reset, revoke and disable share the same authority fence
as offline lifecycle changes. Restoring account, native grant, AI grant or compiled
profile authority cannot revive an old reference. Explicit renewal establishes
a replacement mandate and generation. Ordinary logout preserves an admitted
durable mandate. Restart retains identity and current revocation.

Compiled adapters must preserve strict scope and constraint envelopes and return
synchronous authorization. Public probes cover mutating codecs, false decisions,
rejected native Promises and arbitrary thenables. Declared async commit callbacks
reject before invocation. Callable thenable results roll back synchronous writes
without starting their continuation. The trusted adapter contract also prohibits
scheduled writes and external IO from local commit callbacks.

The acceptance boundary covers the service, contracts, runtime dependencies and
the slice's public API/CLI tests and shared fixtures. Repository checks provide
broader regression evidence. Concurrent live account management was assessed as
an auth dependency.
Other native API suites, that feature's UI and the separate Storybook work receive
regression evidence, rather than fixed-tree certification from this slice.

Earlier attempts remain history. Concurrent source changes made some otherwise
passing attempts stale. An earlier broad run also exposed an idle HTTP socket
timeout in existing scanner tests under CPU load. Controlled transport probes
isolated it before the API test fixture received a longer keepalive timeout.
Production timeout behavior remains unchanged. See the local
[diagnosis](../../.scratch/agent-auth-foundation/probes/scanner-transport-diagnosis.md).

This checkpoint keeps Gate, Administration and System Support as reserved,
nonexecutable profiles. Concurrent Administration work added dormant trusted
service seams. The reviewers assessed their interaction with the shared authority
fences. This acceptance does not certify that feature's model, executor, bootstrap
or product flow. Its production registration follows the foundation handoff.

This slice implements no operational task engine, provider dispatch or Gate
effect. The [delivery plan](../specifications/ai-mode/implementation-plan.md) retains
the remaining work: domain codecs and authority, availability policy, approvals,
effect receipts, durable task recovery, shared UI and model integration.
