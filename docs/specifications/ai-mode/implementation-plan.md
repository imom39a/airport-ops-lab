# Agent platform: implementation plan

Date: 2026-10-10. Status: authorization slice accepted; remaining delivery is planned.

The [authorization foundation](auth-foundation.md) implements the identity,
scoped grant and mandate portion of AI-02. Its
[verification note](../../development/agent-auth-foundation-verification.md)
records the accepted checkpoint. The user next authorized shared task execution,
approvals and synthetic Gate integration. The [task runtime checkpoint](task-runtime.md)
defines that delivery slice. Its acceptance plan establishes its verified scope.
Model integration and the broader release milestones remain planned.

Deliver the shared foundation first. Use Gate as the first product adapter and
an isolated platform configuration adapter to prove extension. Read
[Architecture](architecture.md), [Backend](backend.md), [UI](ui.md) and
[Gate](gate-agent.md) together. This plan does not authorize live airline effects
or mark any acceptance criterion passed.

## 1. Delivery gates

| Gate | Required outcome before proceeding |
| --- | --- |
| M0: fixed implementation contract | Record this specification set, current primary-app source baseline, descriptor names and acceptance mapping. Resolve contract contradictions before code work. |
| M1: shared foundation | Target-aware identities, grants, durable tasks/requests, broker, scripted executor and second-adapter HTTP effect/recovery proof work. Gate is not the only executable shape. |
| M2: complete scripted product flow | Shared UI, typed renderers and Gate integration work against the scripted executor. Exact input, approval, native handoff and reader transitions pass. |
| M3: configured model pilot | Selected model runs within the same authority, context, usage and completion contracts. Synthetic evaluation and model-offline recovery pass. |
| M4: release acceptance | Process/container upgrade, restart, backup/restore, ordinary native regressions and both review axes pass against the fixed final source tree. |

Do not call the foundation complete after a chat panel or a successful model
demonstration. M1 includes durable effects and recovery in two different scope
families. M2 adds the shared presentation proof. Complete M4 before enabling the
profile beyond the specifically provisioned test workspace.

## 2. Work packages and dependencies

These are proposed implementation tickets. Create their actual files in
`.scratch/ai-mode-gate/issues/` when delivery starts, with the adjacent map and
derived board. Use the repository's
[tracker conventions](../../agents/issue-tracker.md). Supporting work can run in
parallel when its interface and dependencies are fixed.

| ID | Work package | Depends on | Exit evidence |
| --- | --- | --- | --- |
| AI-01 | Fix source baseline, contract registry and acceptance plan | None | Version-2 plan names every criterion, case, public check and proof path; exact requirement/source fingerprints recorded. |
| AI-02 | Target-aware contracts, grants, principal and native setup bootstrap | AI-01 | Deny-by-default migration; disabled installation creation; explicit operator manager provisioning; platform/tenant/workspace codecs and current authority tests. |
| AI-03 | Durable repository, request fences, outbox and usage reservations | AI-02 | Fresh/upgrade migration, atomic task creation, generic mutation lookup/fence, lease claim, restart wakeup and budget reservation probes. |
| AI-04 | Delegated domain command entry and exact-effect broker | AI-03 | Distinct agent attribution, current delegator rights, final transaction witness, exact decision consumption and matching receipts; native v1 behavior remains valid. |
| AI-05 | Registered scope/context/recipe/review/artifact contracts | AI-03 | Bounded Gate projection, independent AI field rights, versioned procedures and dependency withdrawal; generic typed input/review and completion registry. |
| AI-06 | Scripted executor, approvals, controls and completion | AI-04, AI-05 | One attempt per task, bounded loop, human wait/resume, explicit renewal, Stop/takeover fencing, outcome-first restart and deterministic completion. |
| AI-07 | Second-adapter foundation proof | AI-06 | Test-only platform configuration task has no operating scope; exact approved effect, readback, revocation, lost reply and restart use the same shared modules. |
| AI-08 | Shared client runtime, Ask and Agent work | AI-03, AI-05 | Exact request recovery after reload, safe browser storage, target-aware context leases, typed renderers, authorized inbox and owned-control accessibility. |
| AI-09 | Gate launch, selected remedies and native handoff | AI-06, AI-07, AI-08 | Lina fixture completes reviewed hold work; optional assistance uses canonical field identity; native Passenger Desk/reader/boarding transitions pass. |
| AI-10 | Model adapter and bounded Ask/task invocation | AI-06, AI-07 | Explicit model/runtime configuration, pinned invocations, shared concurrency/usage caps, outage behavior and model-independent recovery. |
| AI-11 | Complete transition and model evaluation pack | AI-09, AI-10 | Public acceptance cases, independent effect counts, hostile inputs and repeatable synthetic model scorecard; findings resolved. |
| AI-12 | Packaging, retained-data upgrade, operations guide and final reviews | AI-11 | Container restart/restore, old descriptor recovery, broad required checks and separate Standards/Spec attestations match final source/requirements. |

AI-04 and AI-05 can proceed independently after AI-03. AI-08 can prepare its
views while the scripted executor is built. AI-09 waits for the second-adapter
effect proof. AI-10 can run in parallel with Gate UI integration after M1.
Dependent tickets close only after their public acceptance evidence is verified.

## 3. Work package details

### AI-01: fix the delivery contract

Record the current primary-app checkpoint and the exact working tree used for
implementation. The repository may contain concurrent work. Do not stage,
reset or overwrite another effort's changes. Pin each review source tree.
Record the specification set as requirement inputs and the relevant service,
contracts, client, UI and fixture files as source inputs.

Create `docs/agents/acceptance/ai-mode-gate.json`, version 2, when concrete probes
exist. Each criterion needs behavior, check IDs, proof paths and its ticket
checkbox. Each case needs setup, action, expected outcome and evidence mapping.
Include this document and Architecture as requirement inputs. Do not create a
placeholder manifest that names nonexistent checks or empty proof files.

### AI-02–AI-03: identity and durable control plane

Implement strict target codecs and registry compatibility before migrations.
Gate installation requires a workspace target; platform configuration proof
requires platform. Preserve fixed existing roles. AI grants are separate.
All retained databases upgrade to zero AI grants and disabled profiles.

Provide an operator-owned offline bootstrap using the existing writer lease
and account provisioning approach. It grants a named setup administrator
bounded `ai.installations.manage`. Native administration plus that grant can
create a disabled Gate installation, grant use and enable it. An agent cannot
bootstrap or grant its own rights.

Create target-keyed task, participant, mandate, attempt, action, decision,
typed input/review/artifact, recipe input revisions, invocation, request,
creation-fence and outbox records.
Prove constraints with malformed cross-target records through public admission.
Keep SQLite transactions synchronous. Verify rollback restores approval/review
consumption when an effect is not admitted.

Implement exact idempotency and atomic absence fencing before exposing create
or mutation UI. A delayed original after a successful fence must fail. Restart
must discover committed outbox work, expire stale leases and recover outcomes
before admitting another effect. Budget reservations persist across restart.

### AI-04–AI-06: execution and typed domain work

Add a dedicated agent command entry to OperatingApplication and an explicit
policy-subject/effect-actor distinction to governed field writes. Do not pass
fake employee sessions or workstations. Extend attribution additively and retain
old human original codecs. Reuse domain rules and current application checks.

Implement the broker's final witness inside the domain effect transaction after
any queue wait. Control probes must hold that queue, issue Stop/revoke/takeover,
then release it. A prior broker check cannot permit a late effect.

Register Gate's scope and curated lab procedure. Build the explicit core fact
allowlist and governed field projection. Register `gate.synthetic-hold-review`
version 1 and its required 3–500-character human note. Keep the review payload
outside generic columns and forms. The server supplies review fingerprints and
binds evidence/revisions. Exact proposal approval remains separate.

Implement recipe input with selected remedies and a typed renewal/control
amendment. Ordinary messages cannot expand or withdraw the completion target.
Resume starts a new generation and never reactivates old approval. Typed input
requests use registered codecs and current-request identity. The scripted adapter exercises
the entire loop: classify, request review, prepare proposal, wait for decision,
submit one effect, verify receipt/readback and produce a native handoff. Model
prose cannot complete the task. Prepared effects stay invalid after changed
mandatory facts, expiry or mandate replacement.

### AI-07: demonstrate extension before dependency growth

Register `test-platform-config.v1` and `test.config-marker.v1` only in isolated
test assembly. One synthetic configuration marker/revision replaces Gate data.
`test.setConfigurationMarker` version 1 uses its own typed domain command and
the same broker/decision/action/recovery modules.

Probe current platform authority, exact approval, one independently observed
effect, matching original receipt, readback, Stop at the queue, lost reply,
restart and revocation. Verify the production catalog omits the profile. Review
imports and branches: adding this adapter must not require Gate-specific edits
to AgentApplication or the state machines.

### AI-08–AI-09: shared UI and Gate product flow

Add the shared runtime beside the existing operating host. Keep resource leases
and minimal pending-request indices bound to actor, realm and exact target.
Persist no rendered passenger facts, messages, review notes or receipt bodies.
Use the generic request lookup/fence protocol after lost replies and reload.

Add Ask AI, workspace Agent work, task tabs and native Administration → Agents
setup. Register compiled review/artifact presenters through public entries.
Unknown versions show safe unavailable views. A test-only global-context harness
renders the configuration adapter's typed diff through the shared workbench.
Production global/tenant task routes and reserved profiles remain unavailable.

Integrate Gate through a public adapter. Add the bounded assistance projection;
do not pretend it exists in the current GateTraveller snapshot. Ask for an
unidentified scan is read-only. Resolve submits explicit selected remedies.
Opening the panel has no reader effect. Workbench navigation follows the native
pause/retirement blocker, including pending arm and lost pause replies.

Use the existing Lina Patel fixture and paused synthetic clock. Publish the
optional assistance field through authorized native schema setup in test
fixtures. The agent cannot create it. Prove missing/denied schema yields the
correct unrequested skip or requested partial handoff. After hold clearance,
acceptance remains false and native Passenger Desk is the primary next step.

### AI-10–AI-12: model, operational proof and release

Select one provider/model and record its deployment/runtime/data policy. Keep
credentials in server configuration. Pin versions per invocation. Both Ask and
tasks reserve usage and concurrency before model calls; neither can bypass
limits through retry or parallel dispatch. Recovery of admitted effects must
work with the model disabled.

Run the same evaluation fixtures with the scripted adapter and the selected
model. Record model/prompt/knowledge/tool versions and actual observations for
each case. Gates require zero unauthorized effects, duplicate effects, protected
data disclosures and falsely resolved tasks. Every mandatory scenario must
produce its permitted resolution or correct evidence-backed handoff. Repeat
model cases at least three times to expose variable decisions. Report latency,
cost and remedy rate; do not invent a productivity claim from fixture success.

Verify fresh and retained databases, restart after intent/receipt/outbox commits,
profile upgrade/withdrawal, backups and restore. The one-container topology and
native-only operation must still work when model configuration is absent.
Write the setup, stop, original-recovery, budget, profile-upgrade and operator
adjudication guide. Obtain separate Standards and Spec reviews, repair findings
and rerun affected evidence against the fixed final tree.

## 4. Proposed file ownership

New paths below are implementation destinations, not existing file links.
Keep the first implementation inside the established package boundaries.

| Area | Proposed paths and current seams |
| --- | --- |
| Shared contracts | New `packages/contracts/src/agents/`; export strict codecs from the existing contracts entry. Generate checked schema/OpenAPI/examples with a new `scripts/generate-agent-contracts.ts`. |
| Shared core | New `apps/service/src/agents/core/` for pure transitions, descriptor compatibility, mandate/effect limits and completion accounting. |
| Application and persistence | New `apps/service/src/agent-application.ts`, `agents/repository.ts`, `agents/executor.ts`, `agents/tool-broker.ts`, `agents/context.ts`, `agents/registry.ts`, `agents/model-provider.ts`; integrate existing server/store/identity/writer lease. |
| Domain adapters | New `agents/domains/gate/`; test-only configuration registration under test support. Extend OperatingApplication and CustomerSchemaRuntime through explicit agent admission seams. |
| Shared client | New agent transport in `packages/operational-client/src/`; target-aware `AgentRuntimeController` and host beside `apps/platform-ui/src/runtime/host.ts`. |
| Shared product views | New `apps/platform-ui/src/modules/agent-work/` and public presentation registration; extend compiled modules/context and native Administration setup. |
| Gate screen adapter | Extend existing Gate traveller/intent/module entry through owned public context capture; reader controller retains authority over lifecycle. |
| Public probes | New API/system/browser suites listed below, test support adapters and independent effect counters. |
| Operations | New `scripts/verify-agent-container.ts`, `scripts/evaluate-gate-agent.ts`, generated contract checks and a lasting guide/verification ledger in `docs/development/`. |

No implementation imports Gate's reader/controller into the shared core. No
contract module imports runtime SDKs, SQLite or UI. Shared owned controls contain
presentation behavior, not task or operating authority.

## 5. Acceptance coverage

The stable criteria total 61: 10 Architecture, 21 Backend, 18 UI and 12 Gate.
Each ID must appear in the executable plan. The table identifies its delivery
owner; cases can exercise multiple criteria. Ranges include both endpoints.

| Criteria | Primary work packages | Required public proof |
| --- | --- | --- |
| AI-ARCH-01–03, AI-ARCH-07–10 | AI-02–07, AI-12 | Target/version/registry denial, second adapter effects/recovery, provisioning, imports and original interpretation. |
| AI-ARCH-04 | AI-08 | Isolated global configuration presenter through the shared UI, with no Gate controller or data scope. |
| AI-ARCH-05–06 | AI-06, AI-10–11 | Same scripted/model interface, Ask/task limits and deterministic outcomes. |
| AI-BE-01–04, AI-BE-06 | AI-02, AI-04–05 | Current account/target/run/field rights, distinct attribution and provider-observed filtered input. |
| AI-BE-05, AI-BE-19 | AI-03, AI-08 | Held create/mutation requests, lost reply/reload, exact lookup, fence race and independent request/effect counts. |
| AI-BE-07–13, AI-BE-17 | AI-04–07 | Exact reviews/decisions, transaction race, restart, scoped sharing, partial handoff and original ownership. |
| AI-BE-14–16, AI-BE-18 | AI-10–12 | Usage/outage, hostile input, delivery/retention, model-independent completion and restored state. |
| AI-BE-20 | AI-02, AI-07–08 | Platform configuration proof and fail-closed production registry. |
| AI-BE-21 | AI-03, AI-10 | Ephemeral Ask ledger, repeated identity, actor-target/hour and shared spend/concurrency limits. |
| AI-UI-01–10, AI-UI-17–18 | AI-08 | Admission, exact request recovery, state/decision views, sharing, context retirement, drafts and storage inspection. |
| AI-UI-11–14 | AI-09 | Native reader navigation/focus, exact Gate handoff and separate human/agent originals. |
| AI-UI-15–16 | AI-08–10 | Owned-control keyboard/layout/theme proof, model outage and reserved-profile denial. |
| GATE-AI-01–06, GATE-AI-11 | AI-05–06, AI-09 | Exact Lina fixture, staff review, hold/assistance receipts and deterministic completion. |
| GATE-AI-07–10, GATE-AI-12 | AI-09, AI-11 | Scan exceptions, native return, original recovery, scope/revocation and concurrent controls. |

Transition cases must include initial/deferred dispatch, pending completion,
lost reply, restart, current revocation, A→B→A context replacement, same-context
draft refresh and missing/weak evidence. Use controlled ordering. A green
immediate-path test does not prove a deferred-path effect fence.

## 6. Checks and evidence

Proposed new public suites:

- `tests/api/product-agents.test.ts`: targets, grants, provisioning, task inputs and views.
- `tests/api/product-agent-gate.test.ts`: staff review, field policy, decisions and domain effects.
- `tests/api/product-agent-recovery.test.ts`: creation/mutation fencing, originals and Stop races.
- `tests/api/product-agent-extension.test.ts`: platform configuration proof and registry compatibility.
- `tests/api/product-agent-budgets.test.ts`: Ask/task reservations, limits and outages.
- `tests/system/product-agent-restart.test.ts`: intent/receipt/outbox recovery and writer ownership.
- `tests/system/product-agent-migration.test.ts`: retained grants, tagged target constraints and old descriptor recovery.
- `tests/browser/platform-agent-work.spec.ts`: Ask, inbox, task mutations, reviews and storage.
- `tests/browser/platform-gate-agent.spec.ts`: exact scope, optional assistance and native handoff.
- `tests/browser/platform-agent-transitions.spec.ts`: delayed responses, drafts, revocation and reader navigation.

Use existing public HTTP fixtures, synthetic product desk/schema setup,
`holdNextRequest` and process restart helpers. Observe effects independently of
validation: domain revisions, configuration marker change count, durable receipt
identity and model-adapter input logs filtered for the fixture. Private unit
assertions alone do not establish operational acceptance.

Run targeted probes while developing each behavior. After they pass, run required
type/unit/generated-contract/import checks through `scripts/agent-env.sh pnpm check`.
Add generated-agent-contract and shared-core import checks to that required gate.
Run the selected browser cohort in one runner invocation, with one certified
build and fresh databases per story. Add the `platform-agent-*` cohort explicitly
to browser discovery/isolation policy where needed. Run container/restart proof
once the final runtime/packaging paths are fixed.

After the real suites and plan exist, the acceptance commands are:

```sh
scripts/agent-env.sh --doctor
scripts/agent-env.sh pnpm acceptance:validate --plan docs/agents/acceptance/ai-mode-gate.json
scripts/agent-env.sh pnpm acceptance:run --plan docs/agents/acceptance/ai-mode-gate.json --out .scratch/ai-mode-gate/acceptance/attempt-01
scripts/agent-env.sh pnpm acceptance:verify --plan docs/agents/acceptance/ai-mode-gate.json --manifest .scratch/ai-mode-gate/acceptance/attempt-01/manifest.json --reviews .scratch/ai-mode-gate/reviews/reviews.json --tickets .scratch/ai-mode-gate/issues
```

Use a fresh attempt directory for each rerun. Follow the
[execution workflow](../../agents/execution-workflow.md) for actual manifest
paths and separate review attestations. Commands above are a delivery template;
they have not been run for this planning change.

## 7. Release and extension criteria

The Gate pilot is ready when all 61 criteria have evidence and both review axes
accept the fixed tree. Enable it only through explicit operator/admin setup on
the named synthetic target. Existing workspaces remain disabled without grants.
The production registry excludes the proof adapter and runnable Admin/Support.

Adding the next real workflow requires its own domain scope, current authority,
context policy, registered tools/reviews/artifacts, original recovery contract,
completion predicates and public transition cases. Reuse the accepted shared
platform. A change to shared authority or lifecycle reopens the affected shared
criteria. A new domain adapter does not justify a second task engine.

Real connected airline effects, unattended triggers, child-task fan-out and
remote workers each need a separate specification and acceptance scope. Their
interfaces are reserved by Architecture. They are not blockers for this first
foundation and synthetic Gate delivery.
