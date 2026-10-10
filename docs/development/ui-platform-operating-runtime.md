# Home and the shared operating runtime

Home opens at `/app/workspaces/:workspaceId/home`. It uses the named employee
identity and the same origin as `/app/`. Its flight retrieval, reservation picker,
search cache and task intent share one operating runtime above their mounted views.
Original operations opens independently at `/app/originals`.

This is a synthetic operating application. Connected Sources, Passenger Desk,
Gate, schema workflows, naming, scanner and training presentation have their own
migration owners. Their unavailable destinations do not establish parity. The
archived workstation is available only through explicit local comparison.

## Enable an explicit operating workspace

Use the account and administrative setup in [the platform guide](ui-platform.md).
Named login creates no tenant, grant, run membership or staff authority. Enable
Home in the operator-owned configuration outside served assets:

```json
{"home":{"available":true,"enabled":true}}
```

Availability, the OpenFeature `ui.home` rollout and current authorization are
independent. Atomic configuration replacement withdraws new Home admission and
its protected projection without deleting retained runs or original receipts.
Use the same protected origin, database and authentication secret across service
restarts. Keep one writable service and fully close it before offline commands.

A full operating view requires every capability in
`FULL_RUN_READ_CAPABILITIES`: flight, reservation, entitlement, passenger,
acceptance, seat, document, output, bag, loading, boarding and closeout reads.
The current grant must cover each flight's carrier and departure station in the
whole run. An arrival-station grant cannot substitute for a missing departure.
This view does not filter private rows into a partially authorized snapshot.
Station Board's movement-only `flight.read` view remains a separate contract.

A named facilitator needs an explicit grant in a nonpublic `demo` or `training`
workspace. Its principal remains a named employee, with no fabricated legacy staff
session. Native run creation requires that current duty, complete read scope and
an explicit workspace. Synthetic creation rejects a connected workspace. Connected operations use their
own source contracts in later source and desk slices. Training creation requires
an authorized import record;
training selection and comparison presentation belongs to its later slice.

An airport agent must join the actual run and hold each action's explicit
capability. A retained facilitator membership does not override a downgraded
current airport-agent grant. An observer can read an admitted run but creates no
operating workstation and cannot mutate it. Tenant administration supports
administrative discovery; it does not imply operating run membership or complete
read scope. The server checks these distinctions again before returning bytes or
producing an effect.

## Keep one application authority

`OperatingApplication` owns run policy, registration, membership and command
execution. Native routes capture the real named device credential. Retained
legacy routes use their actual legacy credential and call the same application.
Neither route copies a domain command dispatcher or validator. Mutation admission
checks Origin, the current device's CSRF value, current grants, mandatory facts
and action permissions. Body completion, queue waits, effect admission and
protected delivery are separate checks.

The native operating prefix is `/api/v1/app/operations`:

| Method and relative path | Purpose |
| --- | --- |
| `GET /runs?workspaceId=…` | Discover this actor's assigned operating runs |
| `POST /runs` | Explicit `{workspaceId,kind:"staff",preset,importRecordId?}` creation |
| `GET /runs/:runId/context` | Current run membership, role and context versions |
| `GET /runs/:runId/snapshot` | Complete admitted operating snapshot |
| `GET /runs/:runId/search` | Exact flight, locator and surname retrieval |
| `GET` or `POST /runs/:runId/workstations` | Own devices or deliberate registration |
| `POST /runs/:runId/presence` | Visible current operating presence |
| `POST /runs/:runId/commands` | The immutable original command envelope |
| `POST /runs/:runId/rejoin` | Deliberate admission to the exact replacement |
| `GET /runs/:runId/events?after=…&workstationId=…` | Ordered transactions and validated delivery status |
| `GET /originals/runs/:runId/operations/:operationId` | Current-authorized lookup of this actor's exact original |

Run invitation, export and Add Flight authority reuse the same application.
Their complete mounted control workflows remain with Lab's migration slice.
Source administration and naming mutations must use their own resource protocol;
they cannot fabricate a simulator run envelope to borrow this authority.

## Separate the three client owners

The shell reconciles `OperatingHost` with its canonical bootstrap identity and
workspace. It does not fetch a second identity or choose a legacy cookie.

| Owner | Lifetime and responsibility |
| --- | --- |
| `OperatingRuntime` | Actor, credential realm/device, workspace, admitted run and current source/visibility context; one projection, stream, registration cache and presence timer |
| `OperatingSelection` | Independent Home query/applied results, exact flight/PNR, per-task traveller group/active target, recent PNRs and keyed scroll within that run |
| `OriginalOperations` | Immutable actor/realm/run request evidence, independent of workspace-module projection admission |

`ModuleContext.runtime` supplies the shared controller. Import the public
`@airline/operational-client` root for transport, context leases, reducers and party
contracts. Import `@airline/ui` for controls and semantic tokens. Features use CSS
Modules for their own layout; they do not import legacy views or styles.

Home validates an explicit or remembered run against freshly assigned runs before
attachment. It never adopts the first list item or a similarly named foreign
record. Child URLs retain the originating `runId`; missing or mismatched targets
remain unavailable. First-flight defaults use the actual dated departure and do
not overwrite a newer query. Clearing search retains its station, date and result
type. Same-context refresh and task return preserve permitted caches, exact party
intent and scroll. Replacing or withdrawing that context disposes private intent.

## Fence asynchronous work

`runtime.resource(moduleId)` creates a lease pinned to its original context and
returns `capture`, `own` and `dispose`. Register feature timers and cleanup with
`own`. Retire that module's resources on unmount with
`runtime.retireResources(moduleId)`. A late completion must still own its lease
and attempt before installing a result or clearing pending state. It cannot ask a
mutable owner for a fresh lease and relabel old work as current.

Gate pairs also have a run-owned lifetime through `runtime.ownModuleState`.
Leaving Boarding confirms pause before navigation. Home and another dated flight
retain the exact paused pairing and its loaded pass until explicit replacement.
Workspace, run, credential or Gate access withdrawal disposes the owner. A closed
reader stays sanitized until the user selects Connect reader again. Transient
service loss retries only current-authorized reads under the original lease;
restored delivery never creates a pair, arms a reader or repeats a command.

Same-context refresh preserves newer drafts. Changed actor, realm, credential,
workspace, source generation, visibility or run retires the relevant projection
and resources. Definite current read denial clears protected run facts. A
transient network failure is not evidence that the operation had no effect.
Deduplication cleanup belongs to the exact originating promise, including an
A-to-B-to-A return.

Registration caches remain run-owned. Only the latest exact navigation intent
promotes a workstation. A different promoted workstation closes the old stream
and binds one current stream with its own delivery fault context. A real
`run.replaced` transaction stops old delivery and presence, retires feature work,
and retains the authorized old run and intent for explicit Join replacement.
It does not automatically join, recreate a workstation or resend an operation.

Snapshot installation uses the floor established by delivery, run, clock and
entity facts. Receipt merges can advance known facts without advancing the
ordered delivery cursor. Complete transactions advance that cursor. Delivery is
Current only after a valid matching server head and no pending sequence gap.
Expired replay triggers current context/snapshot reconciliation before the single
stream reconnects at its installed cursor. Newer same-context selection survives
that reconciliation. The selected future gateway in ADR0015 remains a separate
implementation; this slice retains ordered SSE without a new dependency.

## Preserve originals before dispatch

The shared command signature is:

```ts
command(command, payload?, expected?, feedback?, naming?): Promise<Receipt | null>
```

Its fourth argument matches `CommandFeedback` in the existing party consumer.
Capture naming once before I/O in the fifth slot. The runtime freezes UUID,
command body, actor, realm, workspace, run, source generation and naming, then
writes the actor-owned session-storage record before sending the command. A
storage failure prevents dispatch. Credentials and cookies are never stored in
that record. Storage contains only immutable command/naming intent, its exact
actor/realm/resource pointers, uncertainty and a bounded authoritative outcome
status. It excludes full receipts, private changes, rejected-context observations,
replacement snapshots and arbitrary server feedback.

A matched terminal receipt returns `Receipt`, including an authoritative rejected
outcome. Pending or unconfirmed results return `null` and notify `unconfirmed`;
the party consumer stops on that uncertainty. An unresolved original fences a
later command in the same run. The callback receives the frozen original, not a
later editable draft.

`/app/originals` exposes safe actor/realm/resource identifiers and explicit exact
lookup. A current GET can resolve a retained request after Home rollout withdrawal
when the original actor's current run access permits it. It never dispatches a
new UUID, borrows another workspace's authority or retargets the request. Pending,
rejected and completed outcomes remain distinct. Unknown or malformed indexes
stay byte-intact and show a recovery notice; they are not silently emptied or
replaced.

A recognized older index is sanitized on read without an HTTP request or effect.
Its exact intent and pending/rejected/completed interpretation survive. Cached
receipt bodies never become current observations after reload. A fresh authorized
lookup can return the complete unchanged server receipt for a current consumer.
Receipt/message memory retires with its creation lease, current workspace access,
rollout or operating context; failed lookup cannot erase a previously confirmed
terminal interpretation. Original recovery never resends a stored command.

Session storage survives reload in that browser session; it is not a shared
cross-device store. Server receipts and deferred intents remain in the retained
SQLite database. Force or graceful restart can append established recovery clock
facts. Recovery compares exact originals and current authority rather than
normalizing unrelated state or journal differences.

An HTTP status or `RequestError` alone does not establish no effect after
dispatch. A command can commit while its protected reply is denied or lost.
Retain the exact original until a terminal matched result confirms it. Offline
account recovery, backups and binary rollback use the platform and identity
runbooks. Presentation withdrawal does not delete operation history.

## Match each transition to its owner

| Transition | Current contract |
| --- | --- |
| Initial and deferred dispatch | Check the exact named credential after body completion and queue waits, then current action permission and complete run scope before the effect. |
| Pending completion | An admitted durable simulator clock target keeps its established completion policy. Consumers stop on a pending result; current-authorized exact lookup resolves it. |
| Retry and lost reply | Retain the same immutable request before dispatch. A committed effect with denied delivery remains uncertain until its matched receipt arrives; recovery sends only the exact GET. |
| Restart and recovery | Server receipts and intents survive the retained store. Current identity still gates lookup. Force and graceful restart preserve exact history prefixes and established recovery clock facts. |
| Revocation and context replacement | Withdraw protected run frames and retire their resources. Keep immutable actor/realm originals separately. Known reset retains an exact authorized old reference only for deliberate replacement rejoin. |
| Concurrent edit and refresh | Same-context refresh cannot replace newer query, party, scroll or registration intent. A held older snapshot cannot overwrite newer receipt facts. Originating promises own their deduplication cleanup. |
| Empty inventory and weaker sources | An actual empty run stays empty and has no default workstation. Filtered no-match remains distinct. Controlled provider and source protocols belong to their later migration owners. |

## Verify the public slice

Use [the scoped acceptance plan](../agents/acceptance/ui-platform-migration-05.json)
as the current command and criterion inventory. Its native probes use fresh
synthetic named cohorts, real grants, actual REST/SSE and independent receipt,
intent, journal, clock and state observations. The complete browser files use one
certified current build and a fresh cohort per story. Selection probes exercise
the public owner and actual HTTP returned-byte barriers.

Retain actual behavioral RED/GREEN, first-GREEN regressions and setup/build
failures separately. Build failure does not prove a UI behavior failure. Read raw
results and current assets/receipt, not discovery totals alone. Parent acceptance
and independent reviews precede closure. The local migration completion record
owns the final accepted selection; this guide does not preclaim final parity or
manual test totals.
