# LTM pilot soak runbook

Ticket 09 accepts one real 8-hour soak of the portable container. The
[re-scope decision](../adr/0017-rescope-ltm-pilot-soak.md) of 2026-11-23 sets the
policy below and retires the earlier 72-hour qualified harness. Git history
keeps that harness.

## Run it

Start Docker Desktop. Use a fresh output directory each time; the runner
refuses an existing one.

```sh
# Harness check, about 25 minutes including the image build. It cannot pass acceptance.
scripts/agent-env.sh pnpm soak:ltm --out .scratch/ltm-airlines-synthetic-operations/soak-smoke-01 --smoke

# The accepted run, about 8.5 hours.
scripts/agent-env.sh pnpm soak:ltm --out .scratch/ltm-airlines-synthetic-operations/soak-8h
```

On macOS the runner holds `caffeinate -i` for its own lifetime. Keep the lid
open or use power settings that prevent sleep. A sleeping host shows up as a
sampler gap and fails the run. Progress prints every 10 minutes.

## Verify it

```sh
scripts/agent-env.sh pnpm soak:ltm --verify .scratch/ltm-airlines-synthetic-operations/soak-8h
```

The verifier needs no Docker. It recomputes every gate from `soak.json` and
prints the same table as `report.md`. It exits 0 only when every gate passes.
Add `--smoke` to evaluate a smoke directory against the smoke policy.

## What the run does

1. Builds the image from the current source with the shared container helper
   (`scripts/verify-ui-platform-container.mjs`).
2. Creates five pilot accounts and provisions LTM offline with the protected
   CLIs, then starts the service.
3. The facilitator selects LTM Operations. The run waits until the timetable
   is ready. That selection is the last command.
4. For 8 hours it sends only reads. Every 30 seconds it samples environment
   health and container memory. An observer subscriber reads the run's event
   stream and reconnects every 30 minutes. A desk subscriber pauses 5 seconds
   between reads. At hour 3 the service process receives SIGKILL and restarts.
5. At the end it reads the head sequence, lets both subscribers catch up,
   exports the final state and inspects up to five retired flights.

The output directory holds `samples.jsonl` (written as the run goes),
`soak.json` (the complete record), `report.md` and `container.json` (the
container helper's receipt).

## Gates

| Gate | Passes when |
| --- | --- |
| policy | The record uses the 8-hour policy. A smoke record always fails here. |
| duration | Samples span at least 8 hours. |
| sampler-gaps | No gap between samples exceeds 2 minutes. |
| health | Outside the 5-minute recovery window, every sample is running, unfaulted, not in maintenance and ready (brief `HORIZON_REPLENISHING` is allowed). |
| horizon | Each healthy sample has at least 47 hours of continuous horizon, and replenishment never lasts more than 5 minutes. |
| bounded-graph | Future legs stay at or below 48 and pending work at or below 12,000. |
| clock-drift | Cumulative simulation-versus-wall drift is at most 1% of the compared wall time. Comparisons exclude the interruption, because simulation time does not advance while the service is stopped. |
| interruption | One kill happened, health recovered within 5 minutes, and one `run.recovered` event arrived. |
| subscriber-normal, subscriber-slow | Sequences are contiguous with no repeats, end at the head, have no `resync.required` and include the planned reconnects. |
| effects | No `operation.committed` operation ID repeats, and the final state passes the domain invariants. |
| unattended-retirement | Zero commands after setup, at least one flight retired, and inspected archives hold no pending or blocked work. |

Latency percentiles, memory, backlog peaks, event counts and archived terminal
reasons are reported, not gated.

## When it fails

Read the failed gate's detail in `report.md`. `samples.jsonl` survives a
crashed run. Fix the cause, then start a fresh directory. Partial runs earn no
credit and cannot be resumed.

## Runtime telemetry (opt-in product feature)

The soak does not need this producer. It remains available for diagnosis.

`apps/service/src/runtime-telemetry-wire.ts` owns the Node v1 decoder and encoder.
Rows contain only fixed category values, numeric counters, canonical UTC instants
and qualified hashes or UUIDs. Raw errors, URLs, headers, credentials and
passenger data are refused before persistence.

Main enables the producer only when `OPS_RUNTIME_TELEMETRY=1`. Default Main retains established readiness, ordinary log fields and diagnostic
behavior. Committed scalar clock projection is enabled only for the explicitly
configured measurement observer. Normal local startup does not require Linux
boot metadata.

The producer stamps a fresh UTC wall instant and process monotonic observation
at emission. Native save callbacks run after the real outer SQLite COMMIT.
Their clock state, speed and simulation instant come from a copy of the clock
actually saved. Existing source instants without milliseconds convert to the
same instant in the required wire representation. The producer never changes
clock state or silently substitutes a running clock.

The v1 extension `runtime-progress` has exactly `cycleSequence`,
`pendingRequests`, `pendingUpgrades`, `pendingScheduler`, `pendingScanner`
and `pendingNativeRuns`. Values are safe nonnegative integers. Counters observe
the HTTP handler, scanner upgrade admission, scheduler promise, scanner message
and dispatched scanner processing lifetimes. Native queue size counts runs
with unsettled queue promises. A response ending is separate from accepted work
finishing. Only actual TCP close decrements the connection count. Listener close,
SSE end and WebSocket close cannot establish zero TCP connections.

These counters do not cover every delayed integration or agent domain callback.
Measurement readiness must fail unless independent all-time original/effect
settlement proves those paths quiescent. Native ordinary operation logs also omit
ramp resolution and delegated hold attribution. Customer field assistance and
Administration use separate effect authorities. Missing log rows cannot prove
zero employee-like effects. Final bounded all-time inventory must include every
relevant Native original, ramp receipt, accepted dependency, scanner original,
customer receipt and agent/Administration effect with its retained original scope.

The v1 extension `generation-error-persistence-unavailable` has exactly a
qualified `runRef` and normalized fixed generation error `code`. Failed UPDATE
and zero-row UPDATE emit this unavailable witness. Successful failure UPDATE
emits `generation-error-persisted` after outer COMMIT. A callback/listener failure
after committed persistence has a separate notification diagnostic. Neither
unavailable nor persisted generation failure earns healthy coverage.

The output writer does not throw into domain work. A refused row, failed write
or backpressure permanently fences producer health. Output stops after such
loss. Public probes live in `tests/system/ltm-runtime-telemetry.test.ts`.

The startup category `runtime-host` distinguishes available Linux boot metadata
from `state: unavailable, code: KERNEL_BOOT_UNAVAILABLE`. Available rows contain
only actual process PID, sampled `process.uptime()` seconds converted to an
integer decimal nanosecond representation, and SHA256 of the bounded canonical
Linux kernel boot UUID. The unit conversion claims no nanosecond sampling
accuracy. Linux kernel identity belongs to the Docker VM. It does not establish
physical macOS host wakefulness. Missing Linux metadata keeps normal local
startup working and makes production measurement readiness unavailable.
Independent host suspension/boot evidence and committed progress are still
required. Host category tests are regression evidence; no new RED is claimed.

The `runtime-storage` category reads passive file metadata every three seconds.
Main binds it once to `service.store.db.location()`, the actual native SQLite
main location. It does not recompute a database path from environment variables
or run SQL. Database, WAL and SHM state is explicit: present with actual bytes,
absent with a witnessed zero file size, or unavailable with no byte value.
The database inode identity is compared with the initial binding. A replacement
makes binding changed and its bytes unavailable. Before/after file observations
that race or disagree remain unavailable. This is filesystem evidence, not a
coherent transaction snapshot, awake proof or horizon health. Metadata failure
keeps normal application startup and operation working.
