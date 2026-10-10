# Shared task runtime verification and synthetic Gate setup

Delivery boundary: deterministic shared tasks and synthetic local Gate effects.
Checked acceptance and separate review records establish verification status.

The [runtime contract](../specifications/ai-mode/task-runtime.md) defines this
delivery. One shared application admits tasks, records typed review and exact
approval, controls attempts and commits local effects with original receipts.
The Gate adapter supplies its native policy, facts, procedure and tool codecs.
Administration uses the same foundation. System Support retains a reserved
profile until its native policies and tools are implemented.

The [version 2 acceptance plan](../agents/acceptance/ai-mode-gate.json) maps the
delivery criteria and transition cases to public API, CLI, process restart,
client and browser checks. Execution logs and the local ticket tracker live in
`.scratch/ai-mode-gate/`. A passing probe is preliminary evidence. Acceptance
requires a current manifest and separate resolved Standards and Spec reviews.
The [current acceptance pointer](../../.scratch/ai-mode-gate/acceptance/current.json)
is published only after manifest verification. The
[review records](../../.scratch/ai-mode-gate/reviews/reviews.json) bind the separate
reports to source, requirements, plan and mapped cases. Missing or stale records
establish no current acceptance result.
Earlier authorization acceptance remains the historical
[foundation checkpoint](agent-auth-foundation-verification.md).

## Public evidence

The platform configuration fixture registers an independent compiled domain. It
uses a platform resource and has no Gate workspace, run, departure or traveller.
Its HTTP observation server reads the marker independently of task receipts.
Public tests compare review, approval, authority withdrawal and actual effects.
They reject fake planner completion and async, generator or callable-thenable
local commit callbacks before those callbacks start.
A synchronous-looking callback that queues a Promise continuation also receives
no native effect. Its final witness expires when the commit transaction exits.
Held planner completion also spans an independent source change through the
fixture's HTTP interface. Fresh compiled evaluation prevents a stale success
artifact without relying on an authority or task-generation change.

Gate tests admit one canonical synthetic passenger leg. They compare native
snapshot, local field contribution, agent history and original receipts. A
controlled native queue lets Stop, AI revocation or run-membership removal win
before the final commit. Another held boundary lets a native staff command
change the hold after preparation. Actual reset replaces the run and cannot
retarget the old task. Restored membership requires explicit renewal, fresh
review and fresh approval.

Restart evidence includes a separately spawned authority killed after admission
and after a committed effect whose HTTP reply was lost. The replacement process
recovers the same task, action, operation and original receipt. Missing or
mismatched originals require reconciliation and cannot become a new effect.
Their current views withhold success criteria and result artifacts while keeping
immutable action accounting. The workbench requires native review and does not
present a retained receipt as current original verification.
An independently controlled source wait retains its due wake across restart.
The Administration adapter provides another shared-runtime proof: compound
approval alone has no effect, explicit execution records each dependent native
original, and credential input stays outside durable task and request rows.
Its model and browser delivery have a separate domain acceptance boundary.
The Administration facade also rechecks every accumulated task at final list
delivery. Grant withdrawal during a later read removes earlier private results.

Browser cases select the exact synthetic traveller among duplicate names, record
staff review separately from approval and follow the exact Passenger Desk
handoff. They lose a real admitted create reply and recover its original after
reload. Stored request indices contain only identity, digest, family, target and
task/revision pointers. A paused task reloads with redacted input and receives a
fresh typed investigation mandate with no permitted effects. Reader focus and
confirmed-pause navigation are checked
through the native Gate reader flow. Affected shared workbench and Gate stories
cover the owned controls and layouts.
The actual task SSE stream carries validated reference-only `task` notices and
closes with `scope_revoked` when the grant is withdrawn. A browser probe holds a
committed review reply during withdrawal and checks that old private content
disappears before the reply returns.

## Enable the synthetic Gate runner

Use a named account and persistent identity secret as described in
[product identity](product-identity.md). Start with an existing named demo or
training workspace and a staff run. The human needs native Gate read
capabilities, the airport-agent or facilitator role, and current run membership.
The provisioning manager needs native administrator authority for that exact
workspace. Native role membership alone does not grant AI execution.

Configure `OPS_AGENT_RUNTIME_MODE=scripted`. This explicitly assembles the
synthetic Gate runner. An unset value leaves Gate execution unavailable.
Administration registers its compiled shared execution recipe with named
identity; its planner has separate model configuration.
The example environment is an opt-in local setup. Use one writable service
instance on the persistent store.

Enable `gate` and `agentWork` in the operator's platform configuration. Enable
`passengerDesk` for check-in handoff. Configuration uses this shape:

```json
{
  "gate": { "available": true, "enabled": true },
  "agentWork": { "available": true, "enabled": true },
  "passengerDesk": { "available": true, "enabled": true }
}
```

The workspace catalog and direct module admission must allow those modules.
Module enablement grants no task permission. `ui.agent-work` has the same
actor, tenant and workspace targeting as the other workspace module flags.

## Provision exact AI setup authority

Stop the service before using the offline CLI. The CLI shares the database
writer lease and rejects a competing live writer. It uses the same deployment
identity and persistent named-account configuration as the service.

Create a protected input file with the actual workspace and tenant IDs, and the
current setup grant revision. Use zero only when that exact grant is absent.
This example permits both implemented Gate effects in the delegation ceiling:

```json
{
  "authorityTarget": {
    "kind": "workspace",
    "tenantId": "<tenant-id>",
    "workspaceId": "<workspace-id>"
  },
  "profileIds": ["gate-operations.v1"],
  "delegablePermissions": [
    "ai.context.read", "ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read",
    "ai.tasks.review", "ai.tasks.approve", "ai.core.gate.read",
    "ai.core.gate.resolveSyntheticHold"
  ],
  "domainConstraints": {
    "constraintTypeId": "gate.effects",
    "constraintVersion": 1,
    "payload": {
      "effects": ["gate.resolveSyntheticHold", "gate.assignAssistanceOwner"]
    }
  },
  "expectedRevision": 0
}
```

Run the CLI through the pinned environment. JSON travels through standard input;
the command emits only the authority target, actor, revision and lifecycle state.

```sh
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx \
  scripts/agent-authorization.ts grant --username named.operator \
  < /protected/path/gate-setup.json
```

Use `revoke` with the current revision to withdraw the setup ceiling. This
offline action provisions no Gate installation, execution grant or mandate.
Restart with the explicit runtime configuration before enabling an installation.

## Install and grant execution

Sign in as the exact setup-granted manager. Mutating application requests need
the current named session cookie, matching Origin and bootstrap CSRF token.
Every mutation envelope has a fresh UUID `requestId`; the `Idempotency-Key`
header equals it. Retry an uncertain request with its original exact identity.

1. POST `/api/v1/app/agent-installations` with `contractVersion: 1`, the exact
   `authorityTarget`, `profileId: "gate-operations.v1"`, `profileVersion: 1`
   and `requestId`. Retain the returned installation ID and revision.
2. PATCH `/api/v1/app/agent-installations/<installation-id>` with
   `contractVersion`, `requestId`, the current `expectedRevision` and
   `enabled: true`.
3. PUT `/api/v1/app/agent-installations/<installation-id>/grants/<owner-actor-id>`
   with `contractVersion`, `requestId`, `expectedRevision`, the selected
   permissions and `domainConstraints` within the setup ceiling. A first grant
   uses revision zero. Later updates and revocations use the returned revision.

GET `/api/v1/app/agents?target=<base64url-encoded-target-json>` as the human
owner to inspect current profile, installation and permissions. The server
checks native rights and current AI rights again when admitting or delivering
a task. An enabled installation cannot substitute for an execution grant.

For optional assistance, publish the governed local assistance-owner field
before task admission. Its canonical passenger entity and tenant-staff reference
must resolve. The owner needs explicit field read, write, AI and staff-reference
permissions. Gate AI does not publish the field or create these permissions.
Missing setup produces an evidenced native handoff or remedy withdrawal.

## Exercise one exact synthetic task

Open Gate for the admitted run and dated departure. Select the exact passenger
leg and choose **Delegate exception**. The UI resolves the canonical scope on
the server. Investigation has an empty effect mandate. Resolution starts with
the synthetic hold remedy; assistance must be selected explicitly.

For HTTP callers, POST `/api/v1/app/agent-tasks/scopes` with `contractVersion: 1`,
`profileId: "gate-operations.v1"`, the exact authority target and a `payload`
containing `workspaceId`, `runId`, `flightLegId` and `passengerLegId`. Use the
returned canonical `scope` unchanged in task creation. The recipe is
`gate.single-exception.v1`, version 1. A hold-resolution recipe input is
`{"requestedRemedies":["resolveSyntheticHold"]}`. Its resolve mandate permits
`gate.resolveSyntheticHold` with a bounded duration, at most 1,800 seconds.

The task asks for typed staff review about the captured synthetic procedure.
The reviewer chooses a decision and records a note. Review changes no native
facts. **Approve exact change** is a separate decision on the current proposal.
After execution, inspect confirmed readback and the original receipt. A cleared
hold does not establish check-in or boarding. Use the exact native handoff for
the remaining staff work.

Pause or Stop invalidates unused reviews and approvals. Revocation keeps old
work suspended even if rights are later restored. Explicit renewal validates a
replacement input and bounded mandate; it needs a fresh procedure review and
approval. Stop remains available to the native owner after AI grant withdrawal.
An uncertain reply requires original request recovery. An unknown lookup alone
does not prove that nothing happened; use the explicit absence fence before
abandoning an unadmitted identity.

The intended acceptance boundary covers synthetic local effects through the
checked plan.
Model integration, proactive triggers, sharing, takeover, external effects and
retention purge remain later delivery work.
