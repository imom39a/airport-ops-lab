# Agent platform: foundation and architecture

Date: 2026-10-10. Status: proposed implementation contract.

The agent platform is a shared application capability. It turns a bounded request
into authorized work with durable state, typed effects, human decisions and
verifiable outcomes. Gate is the first adapter. The shared implementation must
also accept a workflow with no flight, passenger, reader or operating run.

Read [Backend](backend.md) for exact records and protocol,
[UI](ui.md) for presentation, [Gate](gate-agent.md) for its first recipe and
[Implementation plan](implementation-plan.md) for delivery gates. This document
owns the architecture and extension rules.

## 1. Shared model

Use these names consistently:

| Name | Meaning |
| --- | --- |
| Agent profile | Compiled role definition: knowledge, permitted tool ceiling, supported recipes and approved runtime policy. |
| Agent installation | An explicitly installed profile on one platform, tenant or workspace target, with enablement and bounded grants. Separate from a data/source installation. |
| Task recipe | Versioned focused workflow: input and scope codec, permitted step types, required human inputs, typed artifacts and deterministic completion handler. |
| Task | One durable instance of a recipe with an immutable resource scope and human owner. |
| Mandate | A time-bounded delegation for that task and authority target. It limits data, tools and effects. |
| Attempt | One leased execution under a task generation, pinned recipe/profile and model adapter. |
| Tool | A registered typed read, preparation, effect or original-recovery operation. Its descriptor declares permission and outcome semantics. |
| Proposal | An immutable exact proposed effect bound to current evidence, revisions and mandate. |
| Review | Typed human observation or judgment required by a domain procedure. |
| Input request | A versioned clarification or choice awaiting one current-authorized human answer. |
| Decision | A human approval or rejection of one exact proposal. |
| Action | The durable original effect intent and its dispatch/outcome accounting. |
| Artifact | Typed evidence, result, change set or native handoff with current audience dependencies. |

A profile can support multiple recipes. A recipe can use several tools. Neither
profile instructions nor model prose replace recipe completion, effect policy
or a required human decision. Investigation and resolution share the same task
model, with different mandates.

## 2. Modules and seams

Use a small outward interface over the complex shared implementation.
Application screens create/read/control tasks through `AgentApplication` and
the shared client controller. Domain adapters register with the platform. They
do not own duplicate task engines or persistence protocols.

```mermaid
flowchart TB
  UI[Shared Ask AI and Agent work] --> APP[AgentApplication]
  SCREEN[Gate and future screen adapters] --> UI
  APP --> STORE[Task repository, request ledger and outbox]
  STORE --> EXEC[AgentExecutor]
  EXEC --> MODEL[Scripted or model adapter]
  EXEC --> BROKER[AgentToolBroker]
  BROKER --> AUTH[Current authority and mandate checks]
  AUTH --> DOMAIN[Registered domain adapters]
  DOMAIN --> COMMAND[Existing application command authority]
  COMMAND --> RECEIPT[Domain state and exact receipts]
  RECEIPT --> STORE
  STORE --> VIEW[Current-authorized task projections]
  VIEW --> UI
```

| Module | Owns | Keeps outside |
| --- | --- | --- |
| Shared contracts | Strict envelopes, target references, type/version identifiers, statuses and current-authorized views | UI components, SQLite and SDK imports |
| Agent core | Task/attempt/action transitions, mandate limits, descriptor compatibility, generation fencing and completion accounting | Gate passenger/reader rules and database I/O |
| AgentApplication | Human admission, ownership/audience, request recovery, reviews, exact decisions and controls | Model-driven privilege selection |
| AgentExecutor | Leases, bounded planning, allowed typed calls, durable wakeups and recovery ordering | Domain database writes and claimed business completion |
| AgentToolBroker | Current delegation, descriptor validation, effect preparation/admission and outcome matching | Unrestricted network, SQL, shell or filesystem access |
| AgentRepository | Durable task records, atomic transitions, request fences, usage reservations and outbox | Awaited model/provider I/O inside a transaction |
| AgentContext | Permitted facts, approved knowledge and dependency labels for each invocation | Unfiltered snapshots and conversation-derived authority |
| Domain adapter | Resource admission, domain rights, fact projection, review codec, command, receipt validation, completion and handoff | Generic lease, approval or recovery reimplementation |
| Shared UI runtime | Target-aware leases, task views, mutation recovery, drafts and attention projection | Operational reader control and model secrets |

Place the shared implementation in `apps/service/src/agents/`, with a thin
`agent-application.ts` application entry. Put its pure core in `agents/core/`.
Put Gate registration in `agents/domains/gate/`. Keep browser contracts in
`packages/contracts/src/agents/` and the shared transport/controller in the
existing client/runtime layers. These are proposed new paths.

This is one deployed Node application with one SQLite writer. Internal modules
can be tested through their interfaces. It does not require a new microservice,
workflow engine or externally published agent SDK. Extract a package or remote
executor when actual consumers require that deployment seam. A future remote
worker must call the application through explicit worker authentication; it
must not share the SQLite file or receive employee credentials.

## 3. Authority target and resource scope

The shared target is discriminated:

```ts
type AgentAuthorityTarget =
  | { kind: "platform" }
  | { kind: "tenant"; tenantId: string }
  | { kind: "workspace"; tenantId: string; workspaceId: string };
```

An installation and task carry an exact target. Persist a stable canonical
target key and tagged target columns. Platform rows have no invented tenant.
Tenant rows have no invented workspace. A workspace target is not a wildcard
for all resources in that workspace. Broader targets do not automatically
inherit lower-scope grants; each capability has an explicit target evaluator.

Resource scope is supplied by a registered versioned codec. Gate binds its
dated passenger leg, flight, source/data installation and run/reset generation.
Configuration can bind a platform or tenant configuration resource and its
revision. Support can bind an incident and runtime, workstation or source.
The platform checks installation/target agreement before domain admission.
The adapter then resolves exact relationships and mandatory domain rights.

`AuthorityEvaluator` resolves the current named account, target grants and
domain-specific delegator rights. Gate requires run and operating authority.
A platform configuration workflow requires explicit global account authority.
Neither evaluator can satisfy missing rights with an old session, visible tab,
tenant-admin label or fabricated operating context.

The common principal and attribution distinguish creator, current owner,
delegator, agent actor, initiator, reviewer and approver. A browser logout does
not itself undo an admitted durable mandate. Account disablement or withdrawn
authority fences new work. Result accounting can retain original identities
without granting new model access or effects. [Backend](backend.md) owns the
current-check and restricted reconciliation protocol.

## 4. Domain registration interface

Compile registrations in source. Validate the entire registry at startup before
enabling a profile. A profile/recipe references only available compatible
registrations. Expose safe catalog metadata; do not expose handlers or secrets.

Every domain registration supplies these contracts:

| Contract | Required behavior |
| --- | --- |
| Scope codec and authority evaluator | Strict shape/version; exact target and resource admission; current read/effect rights. |
| Context projector | Bounded current facts with evidence and policy dependencies; absent data remains absent. |
| Knowledge manifest | Maintained procedure IDs/versions, tool meanings and trusted handoff guidance; untrusted text cannot override policy. |
| Tool descriptors | Strict input/output codecs, mode, required grants, supported scope, effect policy and timeout/outcome meaning. |
| Input/proposal/review descriptors | Typed payload, paired human form, exact dependencies and expiry; domain review is distinct from effect approval. |
| Effect/recovery adapter | Submit through the domain application, match the exact original and receipt, preserve unknown outcomes and verify readback. |
| Completion handler | Deterministic predicates over typed artifacts and confirmed domain outcomes; returns remaining native work. |
| Presentation descriptors | Safe scope summary, compiled review/artifact renderer and registered native destination resolver. |

The public HTTP envelope is versioned separately from each domain descriptor.
Persist the scope, profile, recipe, tool, review and artifact versions and
descriptor digests that interpret each original record. Backend uses `recipeId`
and `recipeVersion` for the task recipe selector and `scopeVersion` for its
registered scope codec. No `templateId` or `successCriteriaId` alias is accepted.
An original action never changes meaning because
a newer profile is installed.

Gate's `gate.synthetic-hold-review` payload contains its procedure, hold and
passenger revision. Generic review storage contains type/version/payload and
dependencies. It does not require Gate columns. Future setup reviews can carry
structured configuration evidence; support reviews can carry incident checks.
Unknown versions cannot execute or render arbitrary JSON as a privileged form.
Retain supported old codecs for original recovery. Withdrawn effect versions
can remain recovery-only.

Each tool declares whether it reads, prepares, effects or recovers. The broker
supplies saved principal/task/mandate/action context. Model arguments cannot
select the actor, expand scope or supply an approval. Domain handlers receive
the exact intent plus a platform admission witness. After every asynchronous
queue wait, that witness checks the current task generation and authority inside
the final effect transaction. A prior broker check alone cannot fence a late
effect after Stop or revocation.

For a local effect, consume the exact decision, admit the original, commit domain
state/receipt and account for the task in one transaction. For a future external
effect, use its declared submit/lookup/replay protocol and retain uncertainty.
Local request deduplication cannot promise external exactly-once delivery.

## 5. Durable execution contract

The durable task is the control plane. The model is one replaceable planner.
The shared executor reads current permitted context, accepts strict typed calls,
invokes the broker and evaluates the recipe's completion. It records concise
progress and verified artifacts. It does not expose private model reasoning.

Use the shared states and action accounting in Backend for every domain.
Replanning never replays a confirmed or unknown effect. A task can wait for
input, approval or evidence. Stop/pause/takeover advance a generation and fence
new work. Unknown dispatched effects remain in reconciliation until their
outcome is known or an authorized operator adjudicates it.

An outbox makes admitted work discoverable after restart. Leases fence stale
attempts. Durable request identities recover lost human mutation replies,
including creation, reviews, approvals and Stop. Atomic absence fencing prevents
a delayed request from committing after a replacement is admitted. These
protocols belong to the platform and apply to future adapters unchanged.

Keep deterministic constraints outside prompts: valid targets, available tools,
mandatory reviews, maximum steps, allowed effect categories, expected revisions,
approval expiry, budgets and completion predicates. Each recipe supplies bounded
decision points. The pilot uses one bounded recipe, with no recursive fan-out.
Future parallel steps need distinct action identities and explicit dependency
and stop semantics. A multi-step configuration change is not one atomic effect
unless its domain application explicitly guarantees that transaction.

## 6. Context, knowledge and memory

Keep three stores conceptually separate:

- Approved knowledge is maintained, versioned procedure content selected by the profile.
- Task context is bounded current evidence, human input and typed artifacts with policy dependencies.
- Durable history accounts for decisions, actions, outcomes and user-visible activity.

There is no default shared conversation memory across tasks, employees or tenants.
An agent cannot promote its inference into a new operational fact or permanent
runbook. A future knowledge-update capability needs its own reviewed effect and
provenance. A future retrieval adapter must filter authorized targets and data
before supplying blocks, attach dependencies and recheck before model delivery.
It must not use a global vector search as a permission layer.

Core facts and customer fields have independent AI-use policy. Redact values
and metadata before model input. Derived summaries retain their dependencies.
If a text block cannot be classified safely, bind it to the full admitted data
policy and withdraw it when any required right disappears. Current view checks
apply to list, detail, activity, artifacts, originals and delivery.

Ask AI uses the same context/provider/usage modules, without a durable task.
It still has a bounded invocation identity, usage reservation and current scope
checks. Closing Ask clears its answer. Model failure must leave native operations
usable and existing action recovery available.

## 7. Provider, delivery and operational interfaces

The model interface accepts permitted context, registered tool descriptions,
pinned instructions and budget. It returns strict tool calls, safe text and
usage/request identity. Implement a scripted adapter first, then an explicitly
configured model adapter. Persist selected provider/model versions per invocation.
Provider conversation IDs are internal metadata, never task identity or authority.

Switching a model or continuing an attempt rebuilds current permitted context.
It does not restore an unrestricted hosted conversation. Reserve concurrency,
tokens and estimated spend before dispatch, and settle or retain uncertain usage.
Retries consume the same budget. Record the selected provider's permitted data
processing policy before expanding beyond synthetic pilot data.

Keep delivery notices separate from authority. SSE initially carries references
and revisions. The UI refetches filtered views. Inbox polling is explicit in UI.
Centrifugo can replace delivery after its gateway is verified, without replacing
task or receipt truth. Worldstream remains a separate decision.

Emit correlated task/attempt/invocation/tool/action/receipt IDs to structured
operational telemetry. Record admission, authority denial, model usage, review,
decision, dispatch, reconciliation and control transitions. Exclude passenger
payloads, prompts, review notes, credentials and private reasoning from ordinary
logs. Keep protected task audit records under their own policy.

Track completion accuracy, handoff correctness, false-success rate, duplicate
effects, unresolved outcomes, revocation leaks, latency to attention, budget
usage and native workflow parity. Availability is separate for the application,
agent executor and model provider. Backup/restore includes task, original,
usage and outbox records together. Schema migration and old-descriptor recovery
must be proved before a runtime upgrade enables a new profile.

## 8. Future workflow extension

| Future workflow | Adds through the registration interface | Reuses unchanged |
| --- | --- | --- |
| Administration | Configuration scopes, grant/schema diff tools, preview validation, ordered change artifacts and configuration completion | Principals, mandates, decisions, action recovery, workbench and budgets |
| System Support | Incident scopes, filtered technical evidence, typed diagnostics and approved runbook effects with verification | Task history, current access, generation fences, outcomes and provider runtime |
| Other operations desks | Domain resource codec, operational reads/remedies and native handoff | Ask, durable tasks, typed reviews, approvals and receipts |

Reserve trigger metadata for manual, event and schedule initiators. Only manual
employee initiation is enabled in the pilot. Later event/schedule definitions
need explicit versioned scope, sponsor/service authority, deduplication,
coalescing, budget and pause/disable behavior. They must obtain a fresh bounded
mandate. They cannot reuse a dormant or departed employee's delegation.

Reserve parent/root task references for lineage. Creating a child requires a
registered capability, distinct mandate/action identities, budget accounting,
scope containment or new human delegation, and defined Stop propagation.
The pilot exposes no child-task creation or scheduler endpoints. These are
extension constraints, not incomplete pilot features.

## 9. Prove the foundation with a second adapter

Register `test-platform-config.v1` only in isolated acceptance fixtures. Its
recipe is `test.config-marker.v1`. Its target is platform. Its synthetic resource
has only a marker and revision. It uses no tenant, workspace, passenger, flight,
reader, run or data installation.

Its typed read returns the marker/revision. Its proposal describes the exact
before/after value. After exact human approval, `test.setConfigurationMarker`,
version 1, commits one marker change and receipt through a test domain command
application. Deterministic readback completes a typed configuration result.
It requires no Gate staff-review codec. Use its own current authority evaluator.

Prove lost reply, delayed-request fencing, Stop during dispatch, restart,
revocation and current-authorized result rendering. The test may register a
compiled configuration-diff renderer in an isolated global-context harness.
Production registry and routes must omit this profile. Actual Administration
and Support remain disabled. A read-only second adapter is insufficient because
it would not prove shared decision, effect and recovery behavior.

## 10. Architectural acceptance

| ID | Required evidence |
| --- | --- |
| AI-ARCH-01 | Gate and platform configuration proof use the same task, mandate, attempt, approval and action modules; shared core has no Gate-kind dispatch branches. |
| AI-ARCH-02 | Platform target admission/storage/view needs no tenant/workspace/run; Gate requires its exact domain scope. Cross-target access and implicit hierarchical grants reject. |
| AI-ARCH-03 | Registered codecs reject unknown/mismatched versions; original receipts retain their admitted interpretation after profile upgrade or withdrawal. |
| AI-ARCH-04 | A second adapter has a typed result/review presentation through the shared workbench interface, without importing Gate's controller or bypassing owned UI controls. |
| AI-ARCH-05 | Scripted and model adapters cross the same invocation interface; budgets, current context and domain completion remain independent of provider prose. |
| AI-ARCH-06 | Ask and tasks use the same usage reservation and context policy modules; no durable conversation is required for Ask. |
| AI-ARCH-07 | Only manual initiation is enabled. Event/schedule/child-task requests cannot execute through unregistered routes or extend a human mandate. |
| AI-ARCH-08 | Agent installation setup has explicit operator bootstrap and native manager authority; no agent, role label or rollout flag can grant its own access. |
| AI-ARCH-09 | Public probes show the same request fencing, exact-effect recovery and current-authorized delivery for both adapters, including model-offline recovery. |
| AI-ARCH-10 | Package/import checks and review show contracts/core contain no SQLite, UI, model SDK, Gate reader or unrestricted application-effect handle. |

These criteria extend the UI, Backend and Gate criteria. They are implementation
requirements, not reported test results. [Implementation plan](implementation-plan.md)
binds them to work packages and public proof.
