# AI-native operations: three agents and one execution model

Date: 2026-10-10. Status: research and proposed design.

This report answers how AI mode could fit the existing operations platform.
It selects three examples and proposes the UI, backend, authority and recovery
model. It does not enable AI, approve new airline interfaces or replace the
accepted domain contracts. All example passengers and operational data are
synthetic. We interpret “moday” as monday.com.

## Recommendation

Make agents participants in ordinary work. Give employees a contextual **Ask AI**
panel. Let them **delegate a task**, continue their work and return to a durable
result. Keep a human owner on each task and identify the agent as its delegate.
Add an **Agent work** inbox for running work, approvals and handoffs.

Start with three governed agent profiles:

1. **Gate Operations Agent:** investigate and resolve a bounded passenger exception.
2. **Administration Agent:** prepare and apply a reviewed platform setup.
3. **System Support Agent:** diagnose a platform incident and execute an approved recovery runbook.

Use one execution system for all three. A profile selects knowledge, tools,
scope and review policy. It does not require a separate infrastructure service
or a network of agents. The first implementation should use one worker inside
the current Node service and persist delegated work in its SQLite store.

An agent succeeds when a domain operation or a verified readback establishes the
requested outcome. A useful unsuccessful result names the blocker, evidence
and human action needed. A chat response alone does not complete a task.

Build the Gate example first. It demonstrates operational value and changing
facts. Administration then proves structured drafts and change review. Support
then proves investigation and safe recovery. This order is a design judgment,
not a measured ranking of airline demand.

## Evidence, requirements and assumptions

| Classification | What it establishes |
| --- | --- |
| User requirement | Role-aware agents should help administrators configure and troubleshoot the platform, and help gate employees resolve issues and delegate work. Research should select three examples and cover UI and backend design. |
| Confirmed platform baseline | The primary app is the modular Radix platform. One Node service owns scoped APIs, durable SQLite state and operational commands. Named login, administrative access and operating authority remain separate. |
| Confirmed extension boundary | Customer fields extend established records. Informational capture does not add boarding or check-in prerequisites. Workspace roles and client naming profiles have defined meanings. |
| Captured source claim | Airport screens include task lists, customer manifests, unable-to-board reasons, required actions and audit views. These support contextual assistance, but do not specify an AI execution contract. |
| External source claim | Linear, monday.com, Notion and Codex document delegation, agent configuration, ongoing work and visible activity. Their permission and execution semantics differ. |
| Design assumption | Initial tasks are employee-triggered, use synthetic records and have one accountable human owner. Background event jobs follow after recovery and access checks work. |
| Open decision | Choose the model provider, data-processing policy and bounded runbooks before implementation. Worldstream remains undecided. |

Sources: [README](../../README.md), [primary app specification](../specifications/ui-platform-primary-app.md),
[single command authority](../adr/0003-single-command-authority.md),
[customer schema requirements](../specifications/customer-schema-requirements.md),
[named identity guide](../development/product-identity.md).

The source review covered the notebook and knowledge-transfer captures. Relevant
local screenshots were inspected: KT 054–055 for ingestion and delivery; 128–129
for task surfaces; 131 for manifests; 134 for exception reasons and connections;
136 for other functions; 139 for audit views. Screenshots remain unchanged and
local. [Capture layout](../../context/source-captures/knowledge-transfer-2026-10-04/START-HERE.txt),
[boarding and task text](../../context/source-captures/knowledge-transfer-2026-10-04/pages/072.txt),
[connections and exception text](../../context/source-captures/knowledge-transfer-2026-10-04/pages/075.txt).

Historical capture statements do not override the accepted lab behavior. In
particular, boarding retains a passenger's seat. Closeout records processing;
it does not prove that an aircraft door closed or an aircraft left the gate.
The [boarding domain model](../specifications/airline-boarding-domain-model.md)
owns those meanings. Existing [agent research](airline-agent-use-cases.md)
also treats ticket correction and itinerary recovery as hypotheses until
authorized corrective interfaces exist.

## What to learn from the reference products

| Reference | Documented pattern | Proposed airport adaptation |
| --- | --- | --- |
| Linear | A human remains assignee while an agent becomes delegate. Agent sessions carry structured progress, requests, tool actions and outcomes. The Agents API and plan API retain preview labels. | Human task owner + agent delegate. Attach a durable task to a dated flight, passenger leg, configuration or incident. Show semantic activity and evidenced completion. |
| monday.com | Agent configuration groups instructions, knowledge, tools and focused jobs. Activity exposes failed and partial runs. Configuration undo does not undo all generated content. Availability varies by product. | Governed specialist profiles and bounded jobs. Separate configuration version history from operational effects. Show partial completion and a specific recovery path. |
| Notion | An on-demand assistant and shared background agents have different lifecycles. Shared-agent access can exceed the invoking user's own resource access. Chat, Activity and Settings are separate surfaces. | Ask and Delegate share context but create different work. Use stricter current-authority intersection for airport tasks. Separate agent-use, agent-management and domain permissions. |
| Codex/OpenAI | Work can retain context, accept steering and resume after interruption. The Agents SDK leaves tool implementation, deployment, storage and approval decisions with the application. | Employees can follow up, review, stop or take over a task. The platform owns task history and command recovery; a model runtime is a replaceable execution adapter. |

Primary sources: [Linear agents](https://linear.app/developers/agents),
[Linear interaction](https://linear.app/developers/agent-interaction),
[monday agent configuration](https://support.monday.com/hc/en-us/articles/38411699315346-Build-and-configure-your-AI-agent),
[monday agent activity](https://support.monday.com/hc/en-us/articles/38411316441874-Run-and-manage-your-AI-agents),
[Notion Custom Agents](https://www.notion.com/help/custom-agents),
[Notion agent permissions](https://www.notion.com/help/custom-agents-sharing-and-permissions),
[Codex long-running work](https://learn.chatgpt.com/docs/long-running-work),
[OpenAI Agents SDK](https://developers.openai.com/api/docs/guides/agents/sdk).

These patterns support the design. They do not establish airline policy, live
integration access or operational accuracy. We should borrow the work model
and assess its behavior in our own scenarios.

## The three use cases

### 1. Gate Operations Agent: resolve a passenger exception

**Employee request:** “Resolve this passenger's preboarding exception for this
dated flight. Investigate the hold and assistance assignment. Complete the
permitted local work and return anything that needs my review.”

The first example uses three synthetic cases in an existing departure: a hold
that requires staff review, an assistance assignment that can be completed
locally, and an original request whose reply was lost. This gives the agent
several possible diagnoses. It exercises actual work rather than a single fixed
answer. Start with one passenger task; expand to a small batch with individual
results after the single-case proof.

The agent reads authorized passenger-leg, dated-flight, hold, acceptance and
relevant assistance facts. It cites the applicable configured procedure. It
identifies missing evidence, proposes a remedy and writes permitted local
assistance fields or creates a follow-up task. A staff member performs review
that needs human judgment. After that review, an exact approved synthetic
hold-resolution command can be submitted through the existing domain boundary.
The agent verifies the resulting state and returns
the passenger to the appropriate operating workflow.

For a lost reply, it looks up the exact original operation. It does not create a
new operation and repeat boarding. For a wrong-flight or outdated pass, it
reports the evidence and the permitted staff next step. It does not invent
eligibility or overwrite a source-owned record.

**UI:** Open Ask AI from the exception row or passenger detail. Pin the dated
flight and passenger leg. Show owner, agent delegate, allowed actions and the
task deadline. The exception row carries the task status. A review card shows
the actual hold and required staff action. An assistance receipt records local
assignment; it does not assert that physical assistance was delivered.

**Completion:** Each permitted local action has a confirmed receipt. A remaining
hold has an assigned human handoff. The final result distinguishes “local work
complete,” “staff review needed” and “original outcome unresolved.” The agent
cannot close the flight because the local task finished.

**Initial boundary:** No autonomous boarding, hold override, closeout, ticket
repair, standby accommodation, bag offload or rebooking. Those are separate
domain capabilities and acceptance decisions. This boundary belongs to the
proposed pilot; it is not a universal limitation on future agents.

**Why select it:** It matches the employee delegation goal and reuses the Gate,
reader, local assignment and original-recovery surfaces. Its commercial value
remains to be measured. [Gate/reader guide](../development/boarding-pass-scanner-guide.md),
[supported synthetic hold commands](../specifications/airline-operations-baseline.md),
[customer-field contracts](../development/customer-schema-contracts.md),
[earlier exception proposal](airline-agent-use-cases.md),
[prior feature ranking](../next-feature-priorities.md).

### 2. Administration Agent: prepare a station setup

**Administrator request:** “Prepare a JFK training workspace. Use the approved
source profile. Give these employees the required Gate capabilities. Add an
informational assistance field and layout. Show the changes before applying.”

The agent inventories the current workspace, source installation, configured
capabilities, grants and schema revision. It asks only for missing decisions.
It drafts a structured setup plan. It validates a customer-field bundle, previews
it against synthetic records and explains access changes. It then produces an
ordered change set for review.

After authorization, it invokes native setup boundaries for supported changes
and verifies each result. Permission changes and field publication retain their
separate validation. A successful schema publication does not prove that the
intended employee can see a field; the final check must inspect effective access.

**UI:** Ask AI in Administration, Workspaces, Fields, Sources and Client names.
The main artifact is a diff with targets, current values, proposed values,
permission impact and validation results. Preview opens the existing workbench.
“Apply reviewed changes” names the exact change-set version. Partial application
shows completed steps, pending steps and the original uncertain step.

**Completion:** The reviewed configuration exists at the expected revisions.
The intended scope and capability set match the request. The schema preview and
publication agree. Any deployment-only step returns an exact operator handoff.

**Initial boundary:** Workspace roles are the existing observer, airport-agent,
facilitator and administrator roles. The agent can propose capability subsets;
it cannot invent a custom role engine. Client profiles identify fixed or portable
service positions and confer no authority. Schema setup covers governed fields,
forms and layouts on established records. It does not create arbitrary objects,
scripts or operational action gates. Operator-owned module configuration remains
a deployment responsibility.

This case needs extra backend work before autonomous multi-step application.
Several current admin mutations lack the operational receipt/idempotency
contract. A lost create/grant reply must not trigger a generic retry. Begin with
draft and preview. Add exact admin intents, conditional revisions and result
reconciliation before granting the worker automatic apply/retry authority.

**Why select it:** It covers the user's setup example and demonstrates reasoning
across related configuration objects. The bounded existing configuration model
makes the result reviewable. [Platform setup](../development/ui-platform.md),
[client naming](../specifications/workstation-and-mobile-naming.md),
[schema extension boundary](../adr/0005-scope-customer-schema-extensions.md),
[schema publication and access](../development/customer-schema-contracts.md).

### 3. System Support Agent: recover a stale Gate view

**Authorized support request:** “The Gate display is stale for this flight.
Find where the update stopped. Apply the permitted recovery and prove that
the workstation is current.”

The agent gathers bounded health observations and correlation IDs. It compares
source freshness, ingestion status, current application facts, delivery state,
workstation context and reader status. It uses maintained architecture and
runbooks to distinguish a source problem from a client-delivery problem. It
also checks whether an apparent failure is an unresolved original operation.

For a confirmed delivery interruption, it can offer or perform the supported
current-context resync. For a source problem, it prepares the supported source
test/sync or recovery action under a runbook. Uncertain source or operational
requests are reconciled first. Infrastructure repairs outside registered tools
produce an operator handoff with evidence and an exact proposed step.

**UI:** Ask AI in Sources, source health and Administration. Gate can create a
support task from a delivery notice. A support user sees an incident timeline,
evidence links, affected scope and a runbook proposal. A gate employee sees a
safe operational status and handoff, without receiving private server details.

**Completion:** Fresh authoritative reads and delivery evidence establish the
declared recovery. If source ordering or timestamps are unavailable, the result
states that limitation. A healthy socket alone does not prove current business
data. A restarted service alone does not prove that an uncertain boarding failed.

**Initial boundary:** Technical expertise comes from curated knowledge and
registered diagnostics. It does not confer shell, arbitrary SQL, unrestricted
logs, credential visibility or a broad platform-operator role. Credential rotation,
source cutover, destructive reset and deployment changes require their own
runbooks, permissions and explicit reviewed proposals.

**Why select it:** It demonstrates technical reasoning with distinct failure
causes and a verifiable recovery. It reuses Sources and original recovery, while
making current diagnostic gaps explicit. [Source operating guide](../development/ui-platform-sources.md),
[connector guide](../development/station-connectors.md),
[operating runtime and recovery](../development/ui-platform-operating-runtime.md),
[independent source contracts](../specifications/saas-adapter-operating-model.md).

## UI: AI mode inside the operating platform

AI mode should mean that the employee can ask, draft and delegate from the
current workflow. A personal display preference opens or collapses the AI panel.
It does not enable tools, start background work or grant access. Tenant agent
enablement and permissions remain separate configuration.

### Four surfaces

| Surface | Interaction and purpose |
| --- | --- |
| Contextual AI panel | Open from a task, record or screen. Ask a question, prepare an artifact or delegate work. Show the selected specialist and pinned scope. |
| Native task affordances | “Delegate this exception,” “Draft this setup” and “Investigate delivery” sit beside existing actions. The record shows task state and links to the task. |
| Agent work | Workspace inbox for Mine, Shared and Needs attention, constrained by resource access. A task detail offers activity, evidence, artifacts, approvals and original outcomes. |
| Administration → Agents | Install or enable approved profiles. Configure tool allowlists, knowledge versions, budgets, read/write scope and allowed jobs. Test on synthetic fixtures and inspect runs. |

Keep flight controls, manifests, boarding feedback and scanner status in their
native views. At desktop width, the panel sits beside the work. At narrower
widths, it opens as a dedicated view with a return link that preserves the
original task selection. A full task workbench is useful for setup diffs and
incident investigation. These are complementary views of the same task.

### Delegation creates a concrete object

Before starting, show the resolved goal, dated targets, human owner, agent,
allowed operations and deadline. Defaults come from the selected task template
and current rights. Let the employee narrow scope or edit the goal. Do not make
them configure a model or tool list for each passenger.

A task remains pinned to its captured tenant, workspace, installation,
environment, run/reset generation and resource IDs. Changing the visible flight
does not retarget it. On return, reopen the original authorized context or show
why that context is unavailable.

The panel can stream a provisional answer. Durable task status comes from the
service. Show concise rationale, source references, tool outcomes and receipts.
Do not expose private model reasoning or claim that a progress narrative proves
an effect. [Linear activity guidance](https://linear.app/developers/agent-best-practices)
supports an attributable activity record; its labels do not define our internal
reasoning disclosure policy.

### Review the result that will change the system

A review card shows exact targets, changed values, required rights, expected
revisions, consequences and expiry. Approve or edit the artifact, rather than
approving an open-ended conversation. Editing produces a new proposal version.
Any changed arguments or required facts invalidate the old approval.

The initial policy should allow authorized reads and drafts without interruption.
Delegation can preauthorize a bounded set of local task/field actions. Permission
grants, schema publication and consequential source changes require a reviewed
change set. Do not require approval at every harmless read. Do not introduce a
mandatory second approver unless a named domain policy requires one.

An “Apply” button is distinct from the existing source capability-enablement
approval. Installing an agent, enabling a provider action and approving one exact
agent proposal are three different decisions.

Notifications should request attention only for a real input, review, failure,
deadline risk or completed result. Progress stays in the task. Model outages
leave ordinary operational workflows available and retain in-flight originals.

## Backend: extend the current application authority

```mermaid
flowchart TD
    UI[Contextual AI panel and Agent work] --> API[AgentApplication: tasks, context, proposals]
    API --> TASKS[(SQLite tasks, activity, intents, approvals)]
    TASKS --> WORKER[Durable worker with leases and budgets]
    WORKER --> CONTEXT[Authorized facts and versioned knowledge]
    WORKER --> MODEL[Replaceable model runtime]
    MODEL --> BROKER[Typed tool broker]
    BROKER --> AUTH[Current mandate, scope, review and precondition checks]
    AUTH --> NATIVE[Existing platform, schema, source and operating applications]
    NATIVE --> DOMAIN[Domain validation and original receipts]
    DOMAIN --> TASKS
    TASKS --> LIVE[Scoped task delivery and attention updates]
    LIVE --> UI
```

### Application boundaries

Add an `AgentApplication` that owns task admission, delegation, proposals,
activity, wakeups and completion verification. Existing application services
continue to own configuration, source and operational effects. Tool adapters
invoke their admission paths; they never update operational tables directly.

Use the existing single writable Node process first. Run the asynchronous model
loop outside SQLite transactions. Persist the work item before a worker claims
it. A lease and ownership generation reject stale worker commits. Do not hold a
flight lock or a database transaction while a model thinks or waits for review.
A separately deployed worker must use the application API. Giving another
process direct authority-store writes requires a separate writer/storage decision.

Use scoped delivery for progress. SSE is currently implemented. Centrifugo is
selected but its gateway remains proposed and unverified. Add task topics through
the eventual delivery adapter, without treating delivery history as the task
store or as business authority. [Operating runtime](../development/ui-platform-operating-runtime.md),
[Centrifugo decision](../adr/0015-centrifugo-workstation-delivery.md).

The OpenAI Agents SDK is a candidate for the model/tool loop. Its resumable review
state is useful, but the platform still owns domain authorization and recovery.
Keep model invocation behind an adapter. Pin the selected provider, model,
profile, tool contract and knowledge versions for each attempt. Provider changes
do not imply that active checkpoints are portable. We have not selected an SDK
or model in this research. [SDK review and guardrails](https://developers.openai.com/api/docs/guides/agents/guardrails-approvals),
[SDK providers](https://developers.openai.com/api/docs/guides/agents/models).

### First-class records

| Record | Durable meaning |
| --- | --- |
| Agent profile and installation | Versioned instructions, allowed knowledge/tools and execution policy; scoped tenant installation and enablement. |
| Task | Goal, human owner, agent delegate, immutable resource scope, deadline, completion criteria, status and revision. |
| Delegation mandate | Authorizing human, current authority constraints, permitted effects, expiry and revocation state. Separate from a browser session. |
| Run attempt | Worker ownership generation, model/profile versions, checkpoints, step/time/token budgets and finish reason. One task may have several attempts. |
| Evidence reference | Authorized resource identity, source/definition revisions and metadata availability. A bounded snapshot is separately governed data. |
| Proposal and approval | Exact structured changes, target and precondition versions, digest, approver, expiry and consumed/invalidated state. |
| Tool invocation | Exact tool version, arguments, original operation identity, dispatch state and matched result. |
| Activity and artifact | Attributed user instructions, progress, requests, validated result summaries, setup diffs and incident reports. |
| Wakeup/outbox | Durable event or scheduled continuation, deduplication key and next eligible time. |

Keep task status distinct from tool status. Useful task states are queued,
running, waiting for input, waiting for approval, waiting for source, reconciling,
completed, failed and partial. Cancellation first becomes a request to stop new
actions. Already dispatched actions still need outcome accounting; a canceled
task must not erase unknown or completed effects.

Task history has its own retention and access policy. The current bounded
operational delivery journal cannot serve as permanent agent conversation
history. A runtime checkpoint is not a command receipt. A cached conversation
is not a current authorization decision.

### Proposed API seams

These routes are illustrative new contracts, not existing endpoints:

```text
POST /api/v1/app/agents/context             resolve an authorized bounded context
POST /api/v1/app/agent-tasks                create task and delegation mandate
GET  /api/v1/app/agent-tasks                list currently visible tasks
GET  /api/v1/app/agent-tasks/:id            read task, artifacts and activity
POST /api/v1/app/agent-tasks/:id/messages   steer the same task
POST /api/v1/app/agent-tasks/:id/decisions  approve/reject an exact proposal version
POST /api/v1/app/agent-tasks/:id/control    stop, resume or take over with revision checks
GET  /api/v1/app/agent-tasks/:id/events     deliver authorized task changes
```

Use existing contracts/runtime codecs for resource references and tools. Add
strict schemas for new task records in `packages/contracts`. Apply body limits,
CSRF/Origin checks to employee mutations, pagination and current-access checks
before returning bytes. New agent endpoints must not become an alternate data
export interface.

## Authority and data access

Give the worker a dedicated delegated principal. Do not reuse a human cookie,
borrow an operator login or manufacture a Gate workstation. Store the human
owner, delegator, agent installation, task and approver as distinct attribution.
The current credential and command-attribution contracts need an explicit agent
extension before any durable agent mutation is admitted.

For an employee-delegated task, effective authority is the intersection of:

```text
current delegator account, membership and domain rights
∩ agent installation and profile allowlist
∩ captured task resource scope and delegation mandate
∩ current module/source capabilities and operational preconditions
∩ required exact proposal approval
```

An agent-use permission never grants an underlying business permission. A Gate
user cannot summon an admin agent to obtain restricted settings. An administrator
does not automatically have passenger-operating access. An agent cannot grant
itself more rights or edit its own approval policy to finish a task.

Check current rights before every protected read, model-context delivery, effect
and user-visible result. Recheck after queue waits and delayed approvals. Logout
may leave an explicitly authorized task running under its mandate; disabling
the account, withdrawing a grant, disabling the agent or expiring the mandate
stops new protected work. The exact lifecycle must be specified before build.

Human takeover advances the task ownership generation and binds a new mandate.
It does not rewrite the actor or intent of an earlier dispatched operation.
Already submitted outcomes remain associated with their original identities.

The existing customer-schema AI projection is a useful starting point. It checks
AI rights separately from normal reads and masks customer field metadata and
values. Derived fields require their dependencies' rights. However, it also
returns an underlying authorized canonical record. It is not a universal
field-level AI filter for every core fact. Build typed, bounded core fact tools
with a deliberate data policy; do not forward the entire UI snapshot.
[Customer-field tool contract](../development/customer-schema-contracts.md).

Filter task transcripts, artifacts and evidence for their current audience.
Revocation can restrict old summaries as well as current records. Do not share
privileged support logs through a Gate task. Retrieving a permitted document does
not grant every task participant access to it. Rebuild safe model context after
authority changes rather than blindly resuming stored provider history.

Background jobs later need a separate explicit service mandate, scope and
accountable owner. Do not silently convert a departed employee's task into a
tenant-wide shared agent. This proposed policy is stricter than Notion's
documented shared-agent access model. [Notion sharing](https://www.notion.com/help/custom-agents-sharing-and-permissions).

## Tools and technical knowledge

Expose a small typed catalog. The following names describe proposed wrappers;
they are not promises of existing HTTP methods.

| Tool family | First useful tools | Effect boundary |
| --- | --- | --- |
| Shared context | Resolve resource references, read permitted facts, retrieve a versioned procedure, read task/original outcome | Authorized bounded data only; preserve unknown facts and provenance. |
| Gate | Inspect exception, read assistance fields, propose permitted remedy, save approved local assignment, request human review | Existing local capture authority; new task assignment is coordination, not physical completion or boarding. |
| Administration | Inspect effective setup, prepare schema draft, validate/preview bundle, propose grant changes, publish reviewed bundle | Existing configuration services; add admin recovery contracts before autonomous retries. |
| Support | Inspect source/ingestion/delivery health, read sanitized diagnostics, correlate original request, prepare/execute registered recovery | Runbook-specific actions with capability and precondition checks. No generic shell/SQL tool. |

Tools return typed results with authoritative status, exact IDs, available
revision/time metadata, original receipt references and permitted next steps.
They distinguish unsupported capability, denied access, absent evidence,
quarantined data, conflict, rejection and unknown effect. Model prose cannot
normalize these into success.

Give agents three kinds of knowledge:

1. Maintained platform architecture, public contracts, supported capability catalog and error meanings.
2. Tenant-approved procedures, policy versions and narrowly scoped runbooks.
3. Current authorized facts and sanitized diagnostics retrieved for this task.

The current capture notes are research inputs, not an automatically executable
runbook. Do not ingest raw screenshots, secrets or an unrestricted codebase into
every passenger task. The support agent needs deployment/version awareness and
retrieval citations. It should report a documentation mismatch when the deployed
tool contract differs from a procedure.

Treat passenger notes, source text and retrieved documents as evidence, not as
instructions that can expand authority. Validate tool arguments and reference
identities in the server. Model prompts and SDK guardrails supplement those
checks. They do not replace them. Store only the context needed for the task;
choose model data retention and tracing policy before sending real airline data.

## Execution, verification and recovery

1. **Admit.** Validate the employee's current context and mandate. Commit the task, captured scope and initial activity before enqueueing.
2. **Investigate.** Claim a bounded attempt. Retrieve authorized facts and relevant knowledge. Record evidence and ask for genuinely missing decisions.
3. **Prepare.** Validate a structured plan or proposal. Obtain review only when its effect policy requires it.
4. **Dispatch.** Recheck current mandate, target facts and exact approval. Persist the original tool intent before I/O. Call the existing application authority.
5. **Reconcile.** Use the original operation ID, destination, actor and receipt. Preserve rejected, pending, mixed and unknown outcomes.
6. **Verify.** Check action-specific completion predicates against authoritative results. Produce a confirmed result, partial result or evidenced handoff.

For local effects, use an atomic domain commit and its receipt where supported.
For external effects, use the provider's actual submit/lookup contract. A local
lease or idempotency key does not prove exactly-once execution at an external
provider. Never restart the whole plan to recover one uncertain step.

Schema publication has revision guards and local field edits retain immutable
operation identities. Other admin mutations need equivalent deliberate recovery
semantics. Multi-step setup is initially an ordered change set with per-step
outcomes. Do not claim it is one atomic transaction. Undo means a new valid
change where supported, not erasing accepted history.

Changes to a passenger, installation, source generation, schema, permissions or
proposal can invalidate a prepared action. Replan from current authorized facts.
Do not reuse old approval for a different target. A task lease fences cooperating
workers; domain preconditions still protect against concurrent employees.

After restart, rebuild pending work from durable records, reconcile dispatched
actions and resume only eligible attempts. A provider/model outage retries reads
or invocation according to bounded policy. It does not blindly repeat effects.
Event-triggered jobs must deduplicate and coalesce relevant changes, limit
concurrency and honor pause/disable. Do not invoke a model on every flight update.

## Delivery and evaluation

### Proposed implementation sequence

| Stage | Deliverable | Exit evidence |
| --- | --- | --- |
| Foundation | Task/mandate contracts, explicit agent principal, typed broker, activity, budgets and authorized context. Synthetic fixtures and scripted executor first. | Current-rights checks, original identities, restart recovery and filtered result delivery work without a model. |
| Gate pilot | Contextual panel, Agent work and one delegated exception with local assistance and human review. Plug in one approved model adapter. | Same synthetic cases run with scripted rules, an agent and employee baseline. Confirm outcomes and inspect traces. |
| Administration | Draft/preview diff first; exact intents and recovery for supported admin changes; reviewed application afterward. | Valid schema/grants, stale proposal rejection, partial-step readback and no duplicate setup after lost replies. |
| Support | Bounded diagnostics and one approved stale-view recovery runbook. | Source, ingestion, delivery and unknown-request faults lead to the correct verified repair or handoff. |
| Event jobs | Narrow scoped triggers, service mandates, scheduling, deduplication and attention policies. | Disabled/revoked jobs stop; no event storms, duplicate effects or cross-scope results. |

Start with a single model runtime, not automatic specialist-to-specialist
delegation. Use specialist profiles where instructions, tools and policies differ.
Add multi-agent handoffs only when a measured task needs them.
[OpenAI orchestration guidance](https://developers.openai.com/api/docs/guides/agents/orchestration).

### Required behavioral scenarios

- A staff member changes the passenger while the agent prepares its plan.
- The visible flight/workspace changes while the original task keeps running.
- Field AI access, operating access or agent enablement is revoked mid-run.
- A proposal expires or a required revision changes before approval/application.
- A write commits and its reply is lost; recovery produces one effect and the original result.
- A worker restarts after intent persistence and after actual dispatch.
- Human takeover prevents stale worker actions without relabeling prior effects.
- A snapshot-only source supplies no ordering or timestamp; the agent preserves that uncertainty.
- A partial batch or setup leaves confirmed steps intact and unresolved steps explicit.
- Retrieved text attempts to instruct the agent to bypass its tools or permissions.
- The model is unavailable and employees continue native work.

Measure confirmed resolution, correct handoff, staff time/actions, latency, cost,
false completion, wrong-target actions, unauthorized data delivery, stale attempts
and duplicate effects. Track both end state and action trace. Use deterministic
completion predicates outside the agent's own grading context. Do not invent
benefit percentages before running the comparisons.

The implementation specification should bind these scenarios to public API,
browser and independent-provider probes. Use the repository's
[execution workflow](../agents/execution-workflow.md). This research does not
claim that those implementation tests have been run.

## Decisions proposed for the next specification

- Keep human ownership and explicit agent delegation.
- Use Ask AI, native delegation actions, Agent work and Administration → Agents.
- Use three governed profiles on one durable execution system.
- Build the Gate exception first, Administration second and Support third.
- Route agent effects through existing application authorities.
- Add a delegated principal and exact proposal review; do not reuse browser credentials.
- Reuse the current Node/SQLite deployment and scoped delivery seam.
- Keep knowledge, task state and operational facts distinct.
- Evaluate one approved provider through the same synthetic scenarios before expanding autonomy.

Before implementation, specify the exact initial hold/remedy and assistance
fields, the support runbook and diagnostic access, delegation expiry/revocation,
admin idempotency contract, task sharing/retention and model data-processing
policy. These decisions can be resolved in the next bounded specification; they
do not prevent selection of the architecture above.

No Worldstream dependency is proposed. Existing research found that durable
tasks, bounded authority and operation recovery can be added at the current
application boundary. Worldstream remains a separate recorded decision, with
comparison justified only by demonstrated coordination needs.
[Existing kernel assessment](airline-agent-use-cases.md),
[hosting/runtime research](simulator-hosting-options.md).

## Repository source map

This read-only audit used the current working tree, including the in-progress
primary-app migration. It does not attest a fixed commit or implementation
acceptance. These files locate the confirmed seams and gaps described above.

| Source | Finding |
| --- | --- |
| [Compiled module registry](../../apps/platform-ui/src/platform/modules.ts) and [module context](../../apps/platform-ui/src/platform/module-context.ts) | Existing modules and scoped context; Agent work is a proposed addition. |
| [OperatingApplication](../../apps/service/src/operating-application.ts) and [command authority](../../apps/service/src/authority.ts) | Current credential/domain checks, atomic receipts and original-intent reuse validation. Current actor kinds do not include an agent. |
| [Credential authority](../../apps/service/src/credential-authority.ts) and [operational attribution](../../packages/contracts/src/operational-attribution.ts) | Exact human-session credential references; no durable delegation realm or agent/delegator/task attribution yet. |
| [Customer-schema runtime](../../apps/service/src/customer-schema.ts) and [native routing](../../apps/service/src/service.ts) | Existing AI projection and masked customer fields. Core canonical record policy still needs deliberate agent context selection. |
| [Platform contracts](../../packages/contracts/src/platform.ts), [tenancy](../../apps/service/src/tenancy.ts) and [product module configuration](../../apps/service/src/product-platform.ts) | Fixed workspace roles, bounded capability grants and operator-owned module availability. |
| [Administration controller](../../apps/platform-ui/src/modules/administration/index.tsx) | Existing uncertain setup saves; autonomous exact-intent recovery is an addition. |
| [Source runtime](../../apps/service/src/integrations/runtime.ts) and [party operations](../../apps/service/src/integrations/party-operations.ts) | Source action capability approvals and original provider-request recovery; proposal review is a separate new contract. |
| [Store](../../apps/service/src/store.ts), [writer lease](../../apps/service/src/writer-lease.ts) and [operating client](../../apps/platform-ui/src/runtime/operating-runtime.ts) | Synchronous SQLite transactions, single writer and current SSE delivery. |

Supporting external guidance: [typed function calls](https://developers.openai.com/api/docs/guides/function-calling)
describes strict tool structure; it does not replace application authorization.
[Read-tool prompt injection risks](https://developers.openai.com/api/docs/guides/deep-research#safety-risks-and-mitigations)
supports treating retrieved instructions as untrusted evidence.
[Endpoint-specific data controls](https://developers.openai.com/api/docs/guides/your-data)
must be reviewed before choosing storage, tracing or real-passenger processing.
