---
status: accepted
date: 2026-11-23
---

# Re-scope the LTM pilot soak to eight hours with loose timing gates

The user re-scoped ticket 09 on 2026-11-23 after six weeks without an accepted
soak. This record replaces the 72-hour soak requirement in the
[LTM specification](../specifications/ltm-airlines-synthetic-operations.md).

## Context

The specification asked for a real 72-hour pilot soak. During implementation,
the harness added two gates that the specification does not contain. Each pair
of consecutive samples had to keep simulation and wall time within 500 ms. The
run also needed a continuous 48-hour quiet interval. Both are design
assumptions, not confirmed requirements. Normal scheduler jitter repeatedly
reset the quiet interval. The harness grew to about 6,600 script lines and 110
acceptance cases. The last real run, on 2026-10-25, stopped at its 24-hour copy
step with zero accepted hours. The service container exited cleanly.

## Decision

- Run one real elapsed **8-hour** soak on the portable container. Kill the
  service process once, at hour 3. Everything after setup is unattended, which
  means only reads and live subscribers.
- Timing is a **loose gate**. Cumulative drift between simulation and wall time
  must stay within 1% of the compared wall time. No gap between samples may
  exceed 2 minutes; a larger gap usually means the host slept. Downtime during
  the interruption is excluded, because the declared clock policy does not
  advance simulation time while the service is stopped.
- Keep the specification's other soak outcomes as gates: a bounded horizon and
  resident graph, healthy recovery within 5 minutes, contiguous live delivery
  for a reconnecting subscriber and a slow subscriber, zero repeated committed
  operations, final-state invariants, and unattended retirement with no open
  archived work.
- Report backlog, latency, memory and effect counts. Report them; don't gate on
  them.
- The saved record must be enough to verify the run. `scripts/soak-ltm.ts
  --verify <dir>` recomputes every gate from `soak.json` without Docker.
- Retire the qualified measurement harness: the native journals, source copies,
  format 5/6/7 readers and owned-process supervision. Git history and `.scratch`
  keep it and its evidence. Product storage and the opt-in runtime telemetry
  stay.

## Consequences

Multi-day behaviour now rests on the controlled-clock tests from tickets 04, 06
and 07: inactivity, day boundaries, DST, replenishment and retirement. The
8-hour run shows real-time stability, recovery and delivery. It does not show
behaviour over several days. Story 87 is reworded to match. A longer soak can
reuse the same runner with a new policy, and that policy would need its own
recorded decision.
