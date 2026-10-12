# LTM runtime measurement contract

Ticket 09 remains in progress. Functional fixtures earn zero elapsed hours.
The measurement owner must pass readiness and freeze acceptance before starting
an independent production deployment. The actual employee setup has a separate
owner and database.

`apps/service/src/runtime-telemetry-wire.ts` owns the Node v1 decoder and encoder.
The script modules reexport this authority. Browser contracts do not export it.
Rows contain only fixed category values, numeric counters, canonical UTC instants
and qualified hashes or UUIDs. Each canonical UTF-8 row ends in one LF and has
at most 8192 bytes. Raw errors, URLs, headers, credentials and passenger data
are refused before persistence. Structural admission cannot establish health.

Main enables the measurement producer only when `OPS_RUNTIME_TELEMETRY=1`.
The measurement Docker owner requires that exact flag in its private environment.
Default Main retains established readiness, ordinary log fields and diagnostic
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
loss, so a collector must require continuous committed source progress and
actual transport completion. Quiet stderr alone is never successful completion.

Public runtime probes and retained attempts live in
`tests/system/ltm-runtime-telemetry.test.ts` and the private support checkout's
`.scratch/ltm-airlines-synthetic-operations/implementation-09/`.
Attempt 12 exposed a test field-name mistake (`error` rather than public
`reason`). Attempt 13 is the real missing-witness RED; attempt 14 passes.
Attempt 15's filename says red but both failed/zero-row UPDATE probes passed
against the new implementation. It is regression evidence, not a claimed RED.
Attempt 04 proved listener completion can precede actual TCP close. The repaired
probe awaits the real server-side socket close; attempt 05 passes.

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

The passive Darwin helper samples CLOCK_MONOTONIC_RAW before and after
CLOCK_UPTIME_RAW and CLOCK_REALTIME. Continuous time includes suspension; awake
time excludes it. The strict interval decoder refuses a suspension difference,
boot change, excessive sampling bracket, wall discontinuity, or cadence gap.
The boot-session UUID is hashed inside the helper before output. The helper
reads no application authority and changes no system settings. Compilation uses
the existing configured Xcode compiler and SDK explicitly; missing tools make
readiness unavailable. Source, compiler, flags, and binary hashes belong in the
frozen ownership record. Synthetic suspension traces and short actual helper
probes earn zero production hours. The completed measurement still requires
hash-bound raw host witnesses and their declared producer ownership.

Capsule policy separates ordinary artifacts (at most64MiB), the sample census
(at most128MiB), and the single consistent database copy (at most512MiB). Database
integrity hashing reads64KiB chunks; it never materializes the whole database.
The alltime auditor separately enforces SQL cell, row, page, cursor, and execution
bounds before returning retained JSON. At a declared three-second cadence,72h
needs86401 boundary samples; the200000 sample cap has room for that workload.
Current bounded sample rows can reach824 bytes, so the sample artifact needs
more than64MiB. These caps are ceilings. Readiness must freeze measured workload
and retention estimates with headroom; exhausting a cap refuses completion.
Functional platform configuration has its own readiness hash. The measurement
header binds the actual pilot configuration. Both bind the same source, image,
requirements, and whole plan, while preserving their distinct disposable scopes.

The completed verifier requires a distinct runtime-host witness for every
process UUID and joins each sample's VM boot reference to its hashed kernel
boot reference. Every counted process must finish with shutdown-complete and
tracked TCP count zero. It refuses source exhaustion, process UUID reuse,
rows after completion, and transitions from a process without completion.
This producer fact remains separate from actual container exit, attached CLI
exit, both transport EOFs, and independently observed physical host clocks.
Those ownership receipts must join before production readiness.

Qualification evaluates the immutable claim before adding a seal. The claim
excludes future seal and result bytes. Publication requires the independently
retained exact durable ledger anchor and bounded unfinished-file inventory; a
newly discovered durable suffix or unfinished file refuses sealing. A refused
short claim leaves both the final seal and result absent. An exclusive durable
result then binds the claim digest and actual seal. Structural fixtures exercise
this ordering with zero production coverage.

An independent writer supervisor records the actual launched child PID together
with an ownership UUID, command/executable/environment digests and source,
requirements and whole-plan pins. It writes private durable start and terminal
receipts, observes actual child close and both output EOFs, and discards any
unexpected console bytes. A retained reservation refuses a second writer before
spawn. SIGKILL receipts earn zero time. This proves only the directly owned writer
terminal state; an orphan attached CLI, container state, old lock nonce, retained
ledger anchor and unfinished inventory require independent reconciliation. PID
absence never authorizes lock reclamation.

Prequiet setup builds only the pinned product-identity create and LTM provisioning
plan/apply commands against the prepared image and same owned volume. Docker
client flags select the frozen private Unix endpoint and configuration. Each
helper has a separate UUID name, label and cidfile, bounded CPU/memory/input/
output/deadline, disabled logs/healthcheck/network, and fixed positional shell
text that sets umask077 before exec. Secret JSON stays on stdin. Safe DTO
admission precedes persistence; the owned runner's exit does not independently
prove helper-container termination. Main also sets process-local umask077 before
creating authority or identity files. Actual CLI and owned Main fixtures confirm
new DB/WAL/SHM files are600. These fixtures earn zero production coverage.

The frozen audit qualification budget is512MiB per database,200 schema objects,
250,000 rows per table,1,000,000 total rows,32MiB per cell/record,512MiB combined
decoded and indexed budget,8 scoped runs, and120seconds enforced per copy. The
shared read-only verifier has a300second total deadline. The production2GiB
container/storage resource limit is separate: a database above512MiB cannot
qualify. These budgets do not describe exact physical RSS. OOM, missing census,
cap refusal or deadline refusal earns no completed claim.

Prequiet helpers remain until actual full CID, name, ownership label, image,
private environment digest, exact command/mounts/configuration/caps, and stopped
exit0/Pid0/non-OOM facts are admitted. Only then is that exact CID removed.
Offline sequence entry sets its own process-local umask077 and reuses the Docker
owner's private-input/CLI assertion before and after each operation. Source
startup and quiet readiness require the completed independent terminal joins.

The composed attach collector stops the owned source container separately from
its attach CLI. Captured shutdown-complete bytes bind the producer witness;
container exit0, attach exit0 and both EOFs must independently finish. Failed
capture also requests exact owned source stop. All controlled composition probes
earn zero hours. Final stopped-copy selected clock/cursor must exactly match the
last committed Native save, including shutdown pause at speed1.

Docker Engine 29.4.0 on the observed LinuxKit cgroup v2 host reports no OOM-kill-disable support. It changes the inspected default `OomKillDisable` from `false` to `null` when starting a container. Both values leave the OOM killer enabled. The shared immutable inspector normalizes only that pair and rejects `true`. It sorts full mount entries by unique destination because actual inspection can reorder them. It retains every other configuration field and every mount field. Moby documents both transitions in [the matching Engine source](https://github.com/moby/moby/blob/docker-v29.4.0/daemon/daemon_unix.go). Owned measurement containers explicitly attach stdout and stderr and set memory plus swap to the same declared byte limit.

Controlled deployment attempts report zero elapsed qualification. The collector owns its fresh telemetry directory, and the resource writer owns its fresh resource directory. Setup helpers use interactive stdin for the fixed identity and provisioning scripts. The approved pilot roster has one tenant administrator with no workspace grant, one facilitator, two desk employees, and one observer. The four participants share the Operations execution. The administrator has no deployment operator authority.

Storage sampling uses only repeated `lstat` observations. It never opens or closes
a descriptor on the authority database, WAL or SHM. SQLite POSIX advisory locks
are scoped to the process and inode; closing an unrelated descriptor can release
the writer’s locks. The public two-process regression holds `BEGIN IMMEDIATE`
while sampling and requires the second writer to remain busy. See
[SQLite lock guidance](https://www.sqlite.org/howtocorrupt.html).

The production entrypoint accepts `--production-input` with a private input and
a frozen approval bound to the whole plan, current source, requirements, and
retained portable image. It measures at least24 covered service hours, exercises
two bounded Native subscribers including delayed consumption and disconnect,
then stops the actual source and captures a consistent copy. It restarts the
same owned volume under a new producer UUID and disables every public client
request before the entirely unattended48hour phase. It continues until the
shared online and read-only predicates establish72 covered hours and a
continuous48hour quiet interval. Gaps, pause, suspension, loss and drift earn no
time. Fixed telemetry capacity is4GiB per source capture in8MiB chunks;
resource and sample files stream within their separately frozen budgets.

SIGTERM or SIGINT during the sampled phase requests actual owned source
shutdown and waits for attach EOF, container exit0 and producer completion. A
graceful pause writes a partial inventory and releases the ledger. Only after
the independent supervisor observes writer exit0 and both EOFs does the outer
coordinator publish the terminal-bound checkpoint and one interrupted ledger
boundary. `--resume-input` verifies that checkpoint, prior physical boot witness,
current compiler and executable pins, released ledger and exact stopped source
before restarting. It preserves provisioned identities and volume and performs
no provisioning, login or grant replay. This operational recovery proof grants
zero carried coverage; samples from a previous host writer cannot be relabelled
as observations of the new writer. An unknown crash or retained writer lock
cannot use this path. A separate owned attempt may start only after independent
writer and source termination proof, with fresh qualification time.

The source writer publishes a completion candidate without a future terminal
hash. After supervisor completion, the outer coordinator adds the actual writer
terminal artifact, packages the explicit admitted inventory and released ledger
into `completed/`, and invokes the existing qualifier before sealing. The
completed result retains its relative artifacts and ledger. The read-only whole
acceptance check points at that exact result path; copying only the result file
would invalidate its evidence. Pre-soak whole acceptance legitimately lacks
this completed result and cannot be reported as accepted.

After the planned interruption and before closing the public client, one
bounded authenticated health readback confirms the same selected run, running
speed1 clock, ready generation, inactive maintenance and healthy scheduler. Its
response latency and exact backlog/horizon DTO bind the resumed producer UUID
and precede the first quiet sample. Read-only completion reports that restored
backlog and horizon, actual response latency, audited effect counts, and sampled
memory/storage growth. It never infers a final backlog from an empty counter.
