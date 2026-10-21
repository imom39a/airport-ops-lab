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
process spans earn zero measured 72-hour or 48-hour soak time. The separate soak
collector owns quiet measurement and disconnect coverage. Passing this harness
does not close the package-and-soak ticket.

## Qualified native journal

Qualified portable ownership uses schema version 2. It adds a version-1 native
journal. Ordinary functional packaging keeps its existing normalized runner and
uncertified ownership defaults. A short portable run earns zero soak hours.

The qualified producer observes the existing pinned Docker process once. It
records the actual invocation, source/requirements/plan context, native exit and
close status, each pipe EOF, monotonic event order, and original admitted output
bytes. A normalized `code: -1` never replaces the native signal or exit status.
Stdin, environment values, Docker configuration contents and credentials never
enter this journal. Build and service logs are explicitly digest/count-only.
They cannot prove exact output bytes.

Identity creation admits only userId, actorId and the requested username.
Operator assignment admits action, actorId and operator. Provisioning admits
only its existing secret-free plan/result/step/receipt fields and matching
manifest facts. Restore admits restoreId, databasePath, maintenance and exact
bindings. Backup copy admits its byte count and equal original/copy hashes.
Unexpected fields, values, invalid UTF-8 or native failures preserve bounded
byte counts and digests, fail qualification, and do not publish unsafe bytes.
No CLI output route, stdin protocol or `--rm` behavior changes.

Inspect commands use real native Go-template projections. Container projections
retain identity, the owned label, User/WorkingDir, required State and HostConfig
facts, mounts and published ports. Volume projections retain Name, Driver,
Scope and the owned label. Image projections retain Id. Full Env, arbitrary
labels and configuration are not captured. These projections remain actual
native output; discarded fields are not presented as an original full inspect.

The sink owns its fresh private directory and exclusive files. Limits are 512
commands (384 ordinary and 128 cleanup), 8 MiB per command, 40 MiB ordinary raw
output, 16 MiB cleanup raw output and 8 MiB metadata, within 64 MiB total and
1538 files. Each command record is at most 8192 bytes. Limit and I/O failures
latch refusal. Positive CID discovery and registration precede recorder failure
propagation. Ordinary effects then stop. Exact identity-based cleanup continues
with its reserved recording allowance; failed partials remain evidence.

The read-only gate checks the full command/file inventory, source context,
original bytes/status/EOF, all creation attempts and all registered CIDs. Both
expected nonzero writer refusals retain their actual CID and source argv: the
offline identity disable and the second service writer. All ten functional
proofs remain mandatory. The producer UUID is distinct from the external
ownership UUID. Capsule, journal, independent observer terminal and external
binding join them; neither UUID substitutes for the other.

Portable CLI-profile and CID-cleanup route witnesses now use version 2 with a
nativeJournal reference, exact qualified binding and its actual observer
terminal. Version-1 caller-assembled command specimens no longer prove those
routes. Other route schemas and the version-2 twelve-case index stay unchanged.
Controlled file specimens prove gate behavior only. The real portable
missing-journal counterfactual has not run. Any packaging-helper edit invalidates
an earlier full-file Sourcecopy proof. Fresh matching Sourcecopy RED/GREEN and
real portable journal evidence require separately reviewed execution releases.


Formatted inspect absence preserves its native output: either zero bytes or the
pinned CLI's single LF, only alongside native exit/close 1, no signal, and the
exact selected resource/owned target diagnostic. The source-backed volume form
`Error response from daemon: get <owned-name>: no such volume` is explicit.
Unrelated targets, tails, arbitrary whitespace, successful status and unknown
failures cannot take the absence path. This is a compatibility rule, not proof
of the current daemon version.

Both version-2 portable route witnesses also carry `nativeRelease`,
`nativeProfile` and `minimalConfig` original private references. The release hash
must equal the independently observed ownership releaseDigest. Its profile
path/digest selects this host's native executable/digest and Unix endpoint/config
path; the capsule and all journal argv must match. There is no universal Docker
pathname. The original config is exactly three safe bytes (`{}\n`); it remains
outside the raw journal. Current producer source pins and context must also
match. Synthetic releases exercise the file gate only and cannot certify a real
native CLI, guardian or portable run.


The two expected writer refusals use distinct capture grammars. The offline
identity CLI admits only its exact bare lease message. The unchanged telemetry-
off service rethrows the lease Error with its SQLite cause. Its pinned Node
fatal envelope admits the known writer-lease/service/main and module-loader
frames, native nested indentation, one bounded shared-cause elision, exact
locked-database cause fields and Node24.18.1 footer. Unknown frames/properties,
reasons, whitespace, warnings and tails refuse. Nothing strips or corrects the
native output. The matching CID verifier selects the grammar from the actual
offline/service producer argv.

The formatter regression runs an actual finite pinned Node child. SourceURL
labels and the constructed secret-free SQLite error fields are explicit test
inputs. The resulting native fatal bytes are preserved and compared unchanged;
this is neither an actual service startup nor a Docker/database witness. Real
portable writer stderr and matching Sourcecopy proofs remain pending separate
execution releases against the frozen current journal dependency.

### Selected current Sourcecopy component evidence

The case gate adopts the exact Root-selected current producer complete Sourcecopy pair.
The earlier mechanism39 selection remains historical and is ineligible.
Its original source and requirement context remains immutable. Later whole-plan
source and requirement context must match the new case index separately. All60
bound authority files, including the old14 and the expected6 independent reader's
transitive closure, must remain byte-identical at the current checkout. Historical
absolute paths retain provenance; current relative paths support another checkout.
The selected descriptor is authorized true. Its separate original three-key grant,
exclusive consumed marker, argv, case and descriptor hash remain mandatory.
Original result, transport, status, leader transport, reader admission/contract and
output manifest are bound to the selected role and Root reconciliation. Initial
and final tool objects remain separate originals with actual session/chunks and
case/controller/output links. Both selected roles have one initial start row and
one final guardian row. Historical59 and14 selections remain ineligible.

The actual sealed6 prelude completed409 examined rows with zero contradiction
counters before the exported helper call. The read-only gate joins its raw Node
stdout ordering, fixture/source/role bindings and original reader record. Expected5
on6, wrong-tag, read-only/extension and independent projection controls remain
mandatory. Seven parent reader roots have actual loads and repeated sameURL
identity. The43 observed workspace loads differ from20 nominated roots,57 textual
potential files,60 bound components and965 static installed runtime files. No
claim all60 or965 loaded is made. Exact dictionary reconstruction retains URL,
realpath and parent relationships under independent64KiB summed-event and full
publication caps,512events and10s inside the unchanged65s case. Installed-runtime
and child-worker loader/cache/ignored-stderrEOF provenance remains unattested.
The JSON helper and bootstrap belong to the complete disk authority even though
neither was observed loading in the parent hook. The selected descriptor and
component contract bind the same60 files. Current relative-byte tamper and missing
controls cover each file for both roles. The public12-case inventory still refuses
an unrelated missing role after the two Sourcecopy witnesses admit. This narrow
progression does not establish a complete positive inventory.

The production-used frame codec requires the receipt's exact declared layout and
locations. Only zero initial/two final rows or one initial/one final row are
supported. Empty initial output contributes no row; its original session and
chunk remain mandatory. Start and guardian records keep their original ordered
positions. The codec permits one terminating newline as transport formatting;
extra JSON, blank or whitespace frames and whitespace outside records refuse.
It never concatenates, sorts, drops rows or invents an initial start record.
Self-contained grammar specimens establish parsing only. They do not admit
native evidence or replace selected original refs, role and context joins.


The baseline proves detached survivors. The reserved counterpart proves this
public helper's containment only. The observed status-pipe EOF remains false.
The orphan CLI exit and final canary wait/EOF remain unattested. Canary survival
before its own cleanup is recorded. Neither record proves real Docker,
Source, CLI/config, all four source-copy routes, physical grace, native drift,
whole-entry qualification or measured hours. The selected adoption is a direct
external input in the owner bindings; older19 mappings do not substitute for it.

Artifact-backed Sourcecopy adoption runs explicitly, after its retained private
inputs are available:

```sh
scripts/agent-env.sh node --import tsx --test scripts/verify-ltm-sourcecopy-adoption.acceptance.ts
```

This command reads the exact retained original positive, tamper and context
evidence. It is outside default `**/*.test.ts` discovery. Default case-gate
regressions use bounded repository-owned file specimens and do not require those
private artifacts. Equivalent checkout regression proof does not become native
containment or whole-entry qualification.

Creation attempts retain an immutable nine-field identity: name, cidFile, autoRemove, commandDigest, attempted, captureSequence, identityOutcome, cid and cidFileReference. The final registry may add removedExplicit:true after successful explicit removal. The reader compares creation identity separately from that lifecycle flag. Unknown fields, attempt-side lifecycle fields and false or malformed removal flags refuse. A non-auto-removed container that is later absent needs the latest preceding exact-CID inspection matching its CID, name, image and qualification label, a supported successful exact-CID removal with native wait/close and both EOFs, then a recognized exact-CID absence. An older matching inspection cannot override a later changed or failed one. The flag and absence alone do not prove removal. Public producer-to-reader fixtures and retained-original component probes verify this mechanism only. A failed portable allocation remains failed; fresh current-source portable qualification and its matching read-only verifier supply acceptance.
