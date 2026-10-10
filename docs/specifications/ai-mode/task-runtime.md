# Shared task execution checkpoint

The user authorized shared task execution and approvals, then synthetic Gate
execution, on 2026-10-10. This checkpoint extends the accepted authorization
foundation. It does not activate a Gate model connection. The earlier research
and full AI specifications retain their broader future scope.

## Runtime ownership

`AgentApplication` owns admission, current views, task control, exact approvals,
worker attempts, local dispatch and original recovery. `AgentRepository` owns
the SQLite journal, partition keys, request outcomes, leases and durable wakeups.
The existing `AgentAuthorization` owns current human and delegated authority.
Each compiled domain registers profiles, scope codecs, recipes and tools through
`AgentRuntimeDomain`. Gate knowledge remains in the Gate domain.

A recipe reads bounded registered facts and determines the next review, input,
proposal, ordered plan or completion. A planner adapter can propose registered
work. The compiled recipe must independently establish completion. Every effect
passes the shared broker; free text never establishes an effect or success.
After a planner wait, completion refreshes registered facts and runs the
compiled procedure again. Changed evidence can return the task to waiting or
review; the earlier observation cannot establish a completed result.

The Gate scripted adapter requires explicit service configuration for this
synthetic slice. Set `OPS_AGENT_RUNTIME_MODE=scripted` to enable Gate in local
service assembly. Trusted test assembly can supply `ServiceConfig.agentRuntime`.
Without that setting, Gate remains unavailable for execution. Administration
registers its compiled execution recipe when named identity and the platform are
configured. Its domain planner owns model configuration. Neither registration
grants installation or task authority. A future Gate model failure must never
silently select the scripted adapter.

## Authority and current views

All human task routes use named application auth, the current device session,
Origin and CSRF. Mutations require an `Idempotency-Key` equal to `requestId`.
The service captures the owner and installation identity. A caller cannot supply
an agent credential, performer, delegator or approver identity.

The installation, scoped AI grant, native account rights, exact resource scope,
compiled profile and bounded mandate all apply. Domain authority fingerprints
can include durable epochs for permissions outside the shared native tables.
Gate includes run membership and local field permission epochs. Revoke then
restore therefore requires explicit mandate renewal.

Views recheck current authority after asynchronous availability reads. Lists
refence every retained item before delivery. An inactive mandate removes saved
facts, reviews, proposals, plans, receipts and artifacts from the returned view.
Terminal lifecycle state stays accurate. A missing current AI or native read
grant denies task and original reads. Reference-only activity and SSE notices
do not carry protected facts. SSE checks current access before delivery and
closes with `scope_revoked` when access ends.

## Review, approval and local effects

Staff review records an attestation about exact evidence. Review has no effect.
A proposal binds tool identity/version, parsed input, displayed changes, resource
dependencies, review, task generation, mandate, input revision and expiry.
Approval binds the exact proposal revision and digest. It does not itself run
a native command. Gate queues the approved proposal for the common worker.
Recipes with explicit dispatch wait for a separate execution request.

A compound plan has at most eight ordered proposals. Its digest binds every
proposal and the typed presentation. One decision on the first proposal must
submit the complete plan digest. Each native effect still receives its own
generic action, immutable operation identity and original receipt. Domain
validation resolves dependent resources only from earlier committed originals.

Tools prepare outside the write transaction. Preparation returns a plain
`{commit}` object. The commit callback must be synchronous. Async functions,
generators and callable thenables are rejected before invocation. Synchronous
policy and receipt validators receive the same guard.

After every preparation wait, the broker checks current dependencies again.
Inside one final synchronous SQLite transaction, it checks the lease, current
authority, mandate, generation, proposal, approval and review. It admits an
original action, consumes the approval, applies the native effect, validates
the exact receipt and saves the receipt. Failure rolls back those changes.
The native application invokes the broker's final witness inside its own commit.
That witness is valid only during the broker's synchronous commit window. The
window closes on success or rollback. A queued continuation cannot use it later.

## Control and recovery

Reconciliation views withhold current success predicates and result artifacts.
They require human review. Immutable action records and retained committed
receipts remain historical accounting; they do not confirm a missing native
original or authorize a handoff.

Pause and cancel advance the authorization generation, invalidate unused
reviews and approvals, clear temporary inputs and end the active attempt.
Stop remains available to the native owner after an AI grant is withdrawn.
Confirmed original receipts remain durable. An old prepared callback cannot
commit after Stop or replacement.

Renewal is explicit. It retains the task scope, validates replacement recipe
input and issues a new bounded mandate. Typed remedy withdrawal can only reduce
the allowed effects. It renews the generation without extending the original
expiry. Resume likewise cannot extend expiry implicitly. Terminal tasks cannot
resume or renew.

Exact request outcomes survive lost replies and restart. Altered reuse rejects.
An unknown lookup does not prove no effect. A transactional absence fence denies
a late original request. Clients retain only the nonsecret request binding and
refetch current authorized views; they never store task payloads for replay.

Startup matches each action to its registered tool and original receipt. An
admitted or dispatched action without a provable original is quarantined for
reconciliation. It must not become a fresh effect. Committed receipt mismatch
also requires reconciliation, including retained terminal or stopped tasks.
The task summary must match its immutable child rows. A mismatch retains the
damaged summary for investigation and restores original journal rows for display.
The task remains in reconciliation across restart. It permits cancel only;
renewal or resume cannot turn an unproven original into another effect.
Authorized paused and expired tasks remain discoverable with protected content
redacted. Current read withdrawal still removes them from the worklist.

The runtime caps active tasks at five per owner and twenty per exact target,
with four service attempts and two attempts per target. A task has at most
eight effects, ten procedure steps and twenty counted reads. Leases expire in
thirty seconds and renew while active. Preparation waits are bounded and
cancelable. Durable wakeups remain the scheduling source of truth.

## Admin and System Support seams

A recipe can select explicit dispatch. Its approval records authority without
enqueuing effects. A separate authenticated execution request starts the same
worker and broker. A tool can register a secure input codec. Submission binds
current task, generation, mandate, plan, proposal and input type/version.

Secure payloads stay in process memory and go only to their registered tool's
preparation. They do not enter task input, canonical request digests, journal
rows, model input, activities or receipts. Stop and replacement clear them.
Restart before a credential effect requires fresh input. A committed original
is recovered from its receipt without another credential submission.

Administration uses these shared seams for ordered local tools. Its domain facade
owns planning, questions and secure input presentation. It derives execution
state and receipts from the common journal. System Support remains
a reserved profile until its tools and native policies are implemented. Neither
requires a fabricated Gate workspace, departure or traveller scope.

## Synthetic Gate behavior

The Gate recipe captures one exact passenger leg and dated departure in a named
demo or training workspace. It supports investigation, staff-reviewed synthetic
hold clearance and separately approved local assistance-owner assignment.
The optional assistance field must already be published with explicit read,
write, AI and staff-reference rights. Gate AI does not publish its own schema.

Agent effects have a distinct agent actor. They carry the task, original action,
mandate, review and human approval attribution into native history and receipts.
They do not borrow a workstation. Check-in, boarding, physical assistance and
output remain explicit native staff work. The task returns an exact Passenger
Desk or Gate handoff with the original run, departure and passenger leg.

The shared Agent Work UI presents current task state, typed review and approval,
confirmed effects, controls, uncertainty and native handoff. Gate supplies its
typed presenters. Reader ownership and native retirement blockers remain in
the Gate module. A task does not retarget or steal an active reader.

Model integration, proactive triggers, sharing, takeover, external effects,
retention purge and provider uncertainty protocols remain later milestones.
The checked acceptance plan and review reports establish this checkpoint's
proof; the broader design documents do not imply those milestones are complete.
