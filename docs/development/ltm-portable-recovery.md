# Portable LTM recovery acceptance

The functional harness uses the production Docker image, protected offline CLIs
and authorized named HTTP routes. It creates UUID Docker resources and a private
output directory. It never loads the host `.env` or opens a retained lab database.

Run from the repository through the pinned tools. Choose a new output directory:

```sh
scripts/agent-env.sh node --import tsx scripts/verify-ltm-portable.ts \
  --out .scratch/ltm-portable-recovery/functional-01 \
  --plan docs/agents/acceptance/ltm-airlines.json
```

The default plan is the whole `ltm-airlines.json` acceptance plan. Use `--plan`
to select its exact agreed path. The runner and completed-result verifier bind
the same whole-plan digest. The child ticket plan only organizes its cases.

The shared packaging helper builds the current source once. It records the image
ID, source and requirement fingerprints, plan digest, configuration hash and
actual service configuration. The LTM consumer provisions the five pilot roles.
The manifest retains the original key, actor IDs, native scopes and provisioning
receipts. Partial apply and exact replay use the reviewed digest and JSON stdin.
No pilot employee receives deployment operator authority.

The restore API requires a named deployment operator with workspace administration.
The harness therefore creates a sixth account only in its disposable deployment.
The reviewed offline provisioning manifest declares that disposable account's
exact maintenance scopes before the first service start. The tenant administrator
reads their native memberships, grants and versions through the public API.
Production requires Administration-agent plans for online configuration mutations.
The harness retains that guard and does not submit blind grant replacements.
The offline CLI assigns the disposable account's native operator authority.
This account is not an approved pilot employee or an account in the actual tenant.

The service rejects a second writer and an offline account writer. A committed
pause original survives SIGKILL and restart. Repeating that original returns its
same receipt and leaves the graph and committed clock checkpoint unchanged.
Recovery advances the journal. An authorized bounded SSE replay must explain
each intervening event, including exactly one `run.recovered` event and no
second graph effect.

The portable client uses a bounded 15-second request budget. The generic
packaging client keeps its five-second budget. Startup observes the exact
selected execution through health and facilitator export. Shared codecs validate
the snapshot and at most 12,000 work rows. The harness derives pending work due
from its literal status, retry time and wall or simulation time. It preserves
blocked intents. Initial due work must settle naturally within four minutes.
The actor reads its workstation inventory before creation and recovers an exact
row after a lost reply. It does not submit a blind second creation.

The supported backup runs while the original service is online. The harness stops
that service and creates a new volume with a new deployment UUID. It copies the supported backup bytes from the read-only original volume into
an owned writable staging directory. Source, copied and original-after hashes
must match. SQLite can need WAL sidecars even with a read-only connection.
The original backup stays unchanged. The harness then invokes
`restore-ltm.ts` with the exact current operator and retained binding manifest.
The CLI atomically publishes a marked maintenance database. Only then does the
harness create the restored service. Its Docker state must still be `created`.

Two service starts precede explicit resume. Authorized public reads verify the
same original receipt, scopes, graph and restore identity. The unopened Scenarios
environment retains a null current run, generation zero, no execution and Paused
desired state. Both environments retain maintenance. Current authorized verify
and resume use exact restore witnesses. Resume replay retains the same receipt.
Generation health must report a coherent 48-hour horizon after resume.

The production login limit allows five username sign-ins per 900-second window.
The sixth disposable operator uses normal sign-in. A real `429` must provide a
bounded `Retry-After`. The harness records that response, waits in interruptible
chunks and makes one normal retry. It reuses existing employee cookies across
restarts. It does not alter the rate policy or client address. The whole run
retains its 20-minute bound.

Every proof file and `result.json` uses mode 0600. The output directory uses mode
0700. Proofs include HTTP bodies and private Docker inspection. Treat this folder
as credential-bearing local evidence. The completed read-only verifier checks
successful cleanup, every case file, file permissions, hashes and current source,
requirements and plan fingerprints:

```sh
scripts/agent-env.sh node --import tsx scripts/verify-ltm-portable.ts \
  --verify --result .scratch/ltm-portable-recovery/functional-01/result.json \
  --plan docs/agents/acceptance/ltm-airlines.json
```

The soak capsule owner can call `createLtmPortableReference` to obtain a JSON
reference. It records the canonical original result path, result hash, full proof
inventory and verified bindings. Write that reference privately in the capsule.
`verifyLtmPortableReference` checks those original bytes and calls the same strict
result verifier. It rejects symlinks, different proof parents, changed hashes,
foreign file ownership and nonprivate files or directories. It does not copy or
move the result or proofs. Imports never launch the CLI.

`configurationHash` binds the actual mounted platform configuration. The
`provisioningDigest` and `datasetId` bind this disposable functional fixture. They
remain separate from the actual pilot's dataset and credentials. Final acceptance
must use the frozen whole plan and the accepted production image. Earlier probes
remain functional regression evidence.

A failed or interrupted run preserves its receipt and prior proofs. The shared
owner removes only its tracked containers, volumes, image tag and temporary
credentials. It records each removal. Requests, command output, parsers, proof
size, process memory and CPU, and total runtime have explicit bounds. Cleanup
runs after exceptions, SIGINT and SIGTERM. Host commands use isolated owned
process groups with bounded TERM, KILL and output drain. An interrupted
acceptance CLI returns a failed acceptance exit while its receipt records the
signal and resource cleanup. SIGHUP is outside this functional slice.

This is functional evidence. Its controlled reference time, rolling horizon and
process spans earn zero measured soak time. The separate
[soak runner](ltm-soak-runtime.md) owns elapsed measurement and disconnect coverage. Passing this harness
does not close the package-and-soak ticket.

## Retired qualified mode

The qualified native journal, source-copy components and their bindings were
retired on 2026-11-23 ([decision](../adr/0017-rescope-ltm-pilot-soak.md)).
Git history keeps them. Ticket 09 uses the functional run above:

```sh
scripts/agent-env.sh node --import tsx scripts/verify-ltm-portable.ts --out .scratch/ltm-airlines-synthetic-operations/portable-current
scripts/agent-env.sh node --import tsx scripts/verify-ltm-portable.ts --verify --result .scratch/ltm-airlines-synthetic-operations/portable-current/result.json
```
