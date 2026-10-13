# LTM clock, health and restore

LTM Operations owns a durable desired clock state. Initial Operations starts at
1×. It continues without a browser and survives ordinary five-minute inactivity
and seven-day staff retention. Authorized facilitators can pause and resume it.
Operations rejects step, advance and speeds above 1×. Scenarios and public Demo
keep their existing clock controls, isolation, inactivity and bounded retention.

A pause or resume receipt commits with the desired decision in one transaction.
An exact retry returns its original receipt. It cannot undo a later decision.
Ordinary startup completes accepted work once, then anchors previously running
Operations at committed simulation time. Shutdown and downtime do not establish
new employee intent. Explicitly paused Operations stays paused. Wall-time device
work remains separate from simulation progression.

SIGTERM stops unaccepted autonomous catch-up between committed work beats. It
retains unfinished work and pauses at the last committed simulation time without
advancing to an unprocessed target. Already queued scheduler callbacks do not
start another pulse or replenish during shutdown. Accepted command intents keep
their original settlement path and exact target. On startup, those originals
recover first. Due accepted device and ramp dependencies then complete against
their retained original, workstation and work interpretation at committed time.
Future or blocked dependencies retain their fences; recovery does not advance
the clock to force them due. Remaining autonomous work resumes through the
scheduler after clock activation. Shutdown does not change the durable desired
clock state. Retained pending effects do not establish measurement readiness.

An accepted03 upgrade adopts retained native control receipts by their committed
cursor order. It distinguishes initial paused 4× state from an employee pause.
Inactivity and shutdown clock checkpoints do not replace employee intent. A
retained step or advance completes its original fixed target and remains paused.
Unverifiable retained control order fails closed with a durable diagnostic.

## Exact environment health

Named employees use this authenticated read with the exact selected run:

```text
GET /api/v1/app/operations/environments/{environmentId}/health?runId={runId}
```

Current named identity, workspace scope, environment participation and native
whole-run visibility admit the aggregate read. Tenant administration read rights
retain their existing meaning. A narrowed airline or station grant that cannot
read every flight cannot inspect aggregate counts. Retired shared bindings reject;
independent active Scenarios retain their own exact binding generations. The
route checks current authority again after module admission. It does not touch
run activity or settle work.

The response exposes environment/workspace/run identity, binding generation,
committed cursor, simulation reference and time, observed wall time and their
signed millisecond offset. Desired and effective clock state differ during
restore maintenance. Speed and pause reason remain visible. Maintenance includes
the exact restore and verification identities. The scheduler fault flag reports
an observed scheduler failure.

Work counts describe retained work items: pending, blocked and due against each
item's wall or simulation basis. Rejected counts describe retained simulator
operation receipts whose outcome is rejected. This count measures attempts;
it does not claim to count distinct failed work items. Current graph observations
report the latest estimated departure and flights beyond committed simulation
time. They do not establish continuous schedule coverage.

Rolling generation remains unavailable before ticket06. Last success, generator
cursor and continuous horizon are null with `rolling-generation-not-configured`.
A process-ready response does not establish a healthy continuing data feed.

## Supported restore

Create a supported online backup with the existing backup command. It captures
committed WAL data while a service writer runs. Choose a fresh destination.
Never copy only the main SQLite file from a live writer.

A restore uses a fresh target path and this offline command through the pinned
runtime:

```sh
scripts/agent-env.sh node --import tsx scripts/restore-ltm.ts \
  ./backups/ltm.sqlite ./data/restored-ltm.sqlite < ./private/restore-manifest.json
```

Keep the manifest in a private file or protected input. It contains the exact
named `actorId`, `accountRevision`, `operatorVersion`, and every retained binding
from the frozen backup. Each binding contains `environmentId`,
`bindingGeneration` and `runId`, ordered by environment ID and generation. The
array is empty when the provisioned inventory has no executions. Do not invent
an execution to restore unopened environments. The command preserves every
environment and its generation from the frozen backup. The
account must be enabled and retain its explicit deployment operator grant in the
backup. Deployment authority grants no passenger or tenant rights. Do not grant
pilot employees deployment authority merely to run ordinary airline workflows.

The command acquires the destination writer lease, validates the frozen operator
and bindings, copies to a private staging location, commits maintenance markers
for every environment and publishes the marked database atomically. A crash
before publication leaves no runnable target. A matching new attempt can publish
a marked fresh target. An existing target is never overwritten. An interrupted
attempt can leave a private unpublished staging directory for later cleanup.

Configure the new database path and start one service process. Maintenance fences
native commands, generated/ramp/device work, delegated operational work, local
synthetic customer edits, reader recovery, implicit settlement, expiry and
shutdown effects. Current authorized health, state and exact originals remain
inspectable. Maintenance retains Scenario data across its ordinary expiry until
explicit resume; bounded Scenario expiry applies again afterward. Creating a
Scenario or replacing a shared execution is also fenced during maintenance.

The current named deployment operator must also have current tenant administrator
access to the environment workspace. Use the authenticated application boundary
with CSRF protection:

```text
POST /api/v1/app/operations/environments/{environmentId}/restore/verify
{requestId, restoreId, runId, bindingGeneration}

POST /api/v1/app/operations/environments/{environmentId}/restore/resume
{requestId, restoreId, runId, bindingGeneration, verificationId}
```

Use a fresh UUID request identity for each decision. Verification checks retained
snapshot codecs and linked graph relationships, original command envelopes and
receipts, pending clock targets and work records. It binds its receipt to the
exact retained state and current authority versions. Resume requires that exact
latest verification, current operator authority and the current active shared
binding. Changed retained state or authority requires fresh verification. An
old binding cannot resume the current shared environment.

An environment without an active execution uses an explicit `runId: null` and
its exact environment generation. An unopened environment has generation zero;
a Scenario environment containing only expired retained executions keeps its
positive generation. For example:

```json
{"requestId":"<fresh UUID>","restoreId":"<restore UUID>","runId":null,"bindingGeneration":0}
```

This witness verifies the retained environment and all historical bindings.
It cannot substitute for an active execution. Resuming an unopened Scenario
clears its maintenance marker without creating a run. Resuming unopened
Operations creates its first real execution inside the same transaction as the
maintenance decision and resume original. Its receipt retains the null witness
and reports the new `initializedExecution` separately. Failure after creation
rolls back the graph, binding, clock and receipt together; maintenance remains.
Startup preserves that fence and the unchanged action can be retried after the
failure is repaired. Resuming one environment never initializes another.

Resume clears maintenance atomically with its receipt. Accepted original work
completes before autonomous clock activation. Operations follows its retained
desired state at committed simulation time; Scenario clocks remain paused. An
exact retry returns the original restore action and cannot undo a later pause.
An exact runless resume retry also retains its original result after a later
authorized Scenario creation. It cannot alter the newer execution. Ordinary
Scenario expiry and purge apply after maintenance ends; expired executions are
never resurrected by verification or resume.
A second writer fails before recovery or effects. Generation continuity remains
explicitly unverified until rolling generation is implemented and tested.

Controlled Date tests use real timers and real service processes. Separate
ordinary wall-clock probes measure actual SIGKILL/SIGTERM downtime and checkpoint
restart. These checks supplement the future real 72-hour pilot soak; they do not
claim that elapsed soak has occurred.

Verification includes the environment's workspace grants and participation, its
synthetic installation's active and retained schema releases, installation grants,
and contributions and typed originals for its retained run bindings. Releases
interpret committed typed values. Current grants determine whether those originals
remain visible. A relevant grant version or release change requires fresh
verification, including a revoke and regrant that restores the same permissions.
Unrelated tenant audit activity does not invalidate verification. Current original
reads always check current field access, including while maintenance is active.

Supported restore keeps these effects fenced throughout maintenance. After the exact verified resume original commits, its serialized callback completes due accepted dependencies before autonomous clock activation. Future or blocked dependencies keep their retained fences; resume never advances time to manufacture completion.

The scheduler admits at most one unaccepted timer pulse per exact run while it waits or executes. Additional interval ticks still perform timer cleanup but do not queue duplicate pulses. The admitted callback reads the current clock, authority and expiry at dispatch, then releases its slot in `finally` on success, failure or shutdown. This does not coalesce employee commands, durable accepted intents, scanner actions or restore callbacks. Progress retains actual timer observations and pending counters; it is not restamped to hide a delayed tick.
