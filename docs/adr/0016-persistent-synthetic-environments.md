---
status: accepted
date: 2026-10-10
---

# Add persistent synthetic environments with explicit participation

The user requested a stable LTM Airlines tenant and authorized implementation
of the [synthetic operations specification](../specifications/ltm-airlines-synthetic-operations.md).
This decision records its lifecycle and access choices before implementation.
Acceptance of this decision does not establish that the implementation passes.

Captured PNR examples describe linked reservations, travellers, segments,
entitlements, seats and bags. The captured event flow describes updates feeding
employee screens. These source claims motivate coherent histories. They do not
require actual passenger data or establish a persistent simulation policy.

Add a tenant/workspace-owned synthetic environment above an exact execution.
LTM Operations and LTM Scenarios remain `demo` workspaces. An environment has
an explicit lifecycle policy, generation and current execution identity.
Operations is autonomous and persistent. Scenarios retain isolated facilitator
executions and their existing pause, step, speed and reset behavior.
Visitor and ordinary staff runs retain their existing lifecycle contracts.

Named environment participation is separate from tenant membership and
workspace scope. Explicit observer, airport-agent and facilitator assignments
bound operating authority. Tenant administrators retain existing read and
administration rights; those rights do not enroll them in passenger work.
Recheck current identity, capabilities, participation and airline/station scope
before an effect or disclosure, including deferred work and live delivery.

Selection resolves the exact execution and environment generation. Commands,
reader contexts, streams and original outcomes retain that destination.
Replacement changes future selection only. It cannot retarget admitted work.
Protected offline bootstrap binds an immutable provisioning key and manifest
digest to original resource IDs and audited step outcomes. Recovery resumes
unfinished steps. Matching reruns do not restore later revoked access.
Production Administration keeps its plan, approval and execution workflow.

Keep one Node authority and one local SQLite writer. The browser does not own
the Operations scheduler. Persist its desired clock state separately from
shutdown pauses. Ordinary restart recovers accepted work first and resumes a
previously running autonomous environment at 1× from committed simulation time.
Explicit pauses survive restart. Downtime does not advance simulation time.
Supported backup restore enters maintenance and requires authorized
verification and explicit resume. Show the clock basis and wall-time offset.

Bound the pilot to 48 resident legs and a 48-hour future timetable horizon.
Admission validates the complete graph, encoded output and work budgets before
effects. Replenishment uses persisted identities and independent versioned
random streams. It cannot replace employee decisions or grant readiness,
boarding start, review approval or passenger closeout.

End of origin servicing and completed aircraft movement are separate facts.
Observed gate departure can terminate unused or blocked simulator servicing
intents with durable reasons and attempts. It does not invent passenger
acceptance, boarding or closeout. Normal retirement requires observed gate
arrival and settlement or explicit durable cancellation of declared movement,
device and ramp work. Unresolved accepted employee/device originals fence
retirement and cannot be cancelled as unused generator intent.

Archival makes the exact graph read-only while retaining unfinished passenger
facts, documents, receipts and recovery identities under current authorization.
Retain retired history for at least 30 wall-clock days. Preserve original
outcomes and altered-reuse protection throughout a writable execution and for
the history interval after final retirement. Live replay remains separately
bounded; an expired cursor repairs through an authorized snapshot.
If safe retirement is blocked, stop replenishment and expose degraded health.
Deletion cannot substitute for settlement or archival.

These bounds and profiles are designed pilot assumptions, not measured airline
rates. Environment health reports the clock, horizon, generation progress,
cursor, backlog and failures separately from process readiness. Acceptance
requires transition probes, two desks and the reader, portable packaging and
an actual 72-hour soak. Controlled time checks supplement elapsed evidence.
[ADR 0017](0017-rescope-ltm-pilot-soak.md) replaces the 72-hour soak with an
8-hour soak and loose timing gates (2026-11-23).

This decision adds to [run isolation](0001-isolated-demo-runs.md),
[portable persistence](0002-portable-persistent-service.md) and
[one command authority](0003-single-command-authority.md).
Station visibility keeps its [separate departure authority](0011-station-visibility-and-departure-authority.md).
It introduces no Worldstream dependency, hosting choice, additional writer or
event broker. The separately selected Centrifugo adoption remains future work.
