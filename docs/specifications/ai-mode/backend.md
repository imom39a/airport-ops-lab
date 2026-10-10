# AI mode: backend specification

Status: proposed implementation contract. Date: 2026-10-10.

This specification defines the shared agent platform and its first Gate adapter.
It does not claim that these endpoints or records exist. Read it with the
[Gate specification](gate-agent.md), [UI specification](ui.md), and
[implementation plan](implementation-plan.md). The
[research report](../../research/ai-native-operations-platform.md) explains the
selection of three agent profiles.

## Scope and evidence

The first enabled profile is `gate-operations.v1`. It investigates one passenger
exception on one dated domestic synthetic departure. A resolve task may clear
an explicitly reviewed synthetic hold and save an approved local assistance
assignment. It never boards a passenger, changes security eligibility, edits
travel documents, impersonates a reader, or confirms physical assistance.

Enable the pilot only for named employees in explicitly enabled demo or training
workspaces. Use synthetic passenger records. Anonymous visitors and the legacy
Demo credential realm cannot call AI context or task endpoints. Connected
operational AI reads and writes remain deferred. A training import does not make
external source mutations available to the agent.

The shared architecture reserves `administration.v1` and `system-support.v1`.
Both remain disabled. Their descriptor contracts can be listed to authorized
administrators. No reserved profile can execute a tool or create a task until
its own specification, permissions, recovery protocol, and acceptance pass.

Confirmed repository boundaries:

| Current source | Contract to preserve | Required addition |
| --- | --- | --- |
| [OperatingApplication](../../../apps/service/src/operating-application.ts) | Current credential, workspace, run, module and command checks; exact original operations | Explicit agent execution entry and current delegation checks |
| [CredentialAuthorities](../../../apps/service/src/credential-authority.ts) | A captured human realm stays bound across awaits; restore is internal, never bearer authentication | Dedicated delegated realm independent of human session lifetime |
| [CustomerSchemaRuntime](../../../apps/service/src/customer-schema.ts) | Installation grants, separate AI field permissions, contribution revisions and atomic local receipts | Delegator policy evaluation separate from agent attribution; bounded core facts |
| [Operation attribution](../../../packages/contracts/src/operational-attribution.ts) | Existing v1 historical envelope remains immutable | Versioned agent/delegator/task attribution |
| [Contracts](../../../packages/contracts/src/index.ts) | Actor kinds and workstation-bound employee command envelope | Explicit agent command and receipt codec; no counterfeit workstation |
| [Store](../../../apps/service/src/store.ts) | SQLite WAL, full durability, synchronous `BEGIN IMMEDIATE` transactions and after-commit notifications | Task repository and durable outbox in the same authority database |
| [Writer lease](../../../apps/service/src/writer-lease.ts) | One authority process owns the database | In-process bounded agent executor under that same writer |

Source captures describe audit-before-boarding, Unable to Board visibility, and
human coordination for special assistance. See knowledge-transfer pages 77–80
and 63, and notebook airport-agent notes. The boarding flow image on captured
[screenshot 140](../../../context/source-captures/knowledge-transfer-2026-10-04/screenshots/140.jpg)
was inspected because the page 78 text omits its diagram. These are source
claims, not authorization to automate the captured legacy workflow. The exact
synthetic hold, review artifact, task authority, and expiry policies below are
design decisions. The user confirmed Gate-first planning and shared readiness
for Administration and Support. The user has not authorized runtime implementation.

## Application boundary

Add `AgentApplication` in `apps/service`. HTTP adapters supply the captured real
human credential. The application owns task admission, visibility, steering,
review, approvals, controls, and outcome projections. `AgentExecutor` owns the
bounded model loop. `AgentToolBroker` validates and dispatches registered typed
tools. `AgentRepository` owns persistence and atomic transitions. `AgentContext`
builds the permitted model input. These are modules within the existing Node
service, not independently deployed services.

The platform owns principals, effective authority, tasks, mandates, attempts,
proposal decisions, typed tool admission, original action accounting, durable
execution, provider adapters, budgets and audience-filtered delivery. Gate owns
its domain adapter, not the orchestration engine. Future domain modules use the
same platform contracts.

```ts
interface AgentDomainAdapter<Scope, Context, Proposal, Outcome, RecipeInput> {
  readonly domainId: string;
  readonly contractVersion: number;
  admitScope(human: HumanAuthority, input: unknown): Scope;
  currentAuthority(principal: DelegatedPrincipal, scope: Scope): DomainAuthority;
  projectContext(authority: DomainAuthority, scope: Scope): Context;
  validateProposal(authority: DomainAuthority, proposal: unknown): Proposal;
  admitEffect(witness: AdmissionWitness, proposal: Proposal): Outcome;
  recoverOriginal(reference: SavedOriginalReference): Outcome;
  verifyCompletion(input: {
    scope: Scope;
    recipeInput: RecipeInput;
    mode: TaskMode;
    evidence: EvidenceSet;
    actions: ConfirmedActionSet;
  }): CompletionResult;
}
```

Names above express module interfaces, not a promise that all operations are
synchronous. The domain adapter owns scope resolution, data projection,
preconditions, authoritative commands, effect-specific recovery and completion
predicates. The platform wraps these with current rights, generations, budgets,
durable records and exact review. An adapter cannot create its own bypass to
model access, task ownership, effect approval or receipt persistence. Registry
registration is a reviewed code change with versioned codecs and public probes.
Tenant setup can configure a registered adapter; it cannot upload arbitrary code.
Keep operational state inside its domain authority; task history does not become
another copy of the passenger operating state.

The compiled registry includes separately versioned scope, authority evaluator,
context projection, tool, evidence, input, review, proposal, artifact and completion
recipe descriptors. Each descriptor supplies strict input/output codecs and its
policy/dependency handler. A profile manifest pins exact descriptor IDs and
versions. The core dispatches by registered descriptor; it contains no
`scope.kind === "gate"` execution branches. Unknown/unavailable descriptors
fail closed. A pinned completion recipe handler evaluates the result independently
of model prose. Artifacts have `{artifactTypeId,artifactVersion,payload}`;
evidence has `{evidenceTypeId,evidenceVersion,payload}`; reviews and proposals use
the corresponding typed envelope. Audience filtering belongs to registered
dependency policies under the platform's current-authority enforcement.

Foundation acceptance also uses test-only profile `test-platform-config.v1`,
recipe `test.config-marker.v1` and tool `test.setConfigurationMarker` version 1.
It proposes one synthetic scalar configuration marker at `{kind:"platform"}`,
applies exact reviewed revision checks and verifies its receipt through the same
broker, task, mandate and accounting system. It has no tenant, workspace, run,
passenger, source or document fields. The production registry omits these test
descriptors. This proves shared architecture without enabling a product Admin
agent or a generic configuration mutation interface.

```text
Employee HTTP credential → AgentApplication → AgentRepository
                                       ↓ durable wakeup
                                 AgentExecutor
                                       ↓ typed calls
                                AgentToolBroker
                                       ↓ current delegated principal
                     OperatingApplication / CustomerSchemaRuntime
                                       ↓
                         Domain rules + SQLite receipts
```

The broker is the only route from a model call to a protected application effect.
The model adapter receives tool schemas, not application objects, database
handles, employee cookies, credentials, filesystem access, or an unrestricted
HTTP client. Tool results are strict validated records. Model text cannot set
task completion, create an approval, select an actor, extend scope, or change an
operation receipt.

Extend the existing authorities with explicit execution contexts. Keep employee
v1 contracts working. Add an agent envelope that carries an original operation
ID, registered command, exact target, expected revisions, and an
`executionContext: { kind: "agent", taskId, actionId }`. The server supplies the
agent principal and attribution. This envelope has no `workstationId`.
`gate.resolveSyntheticHold` uses this entry and the existing domain hold rule.
It must retain command/domain authorization and validate the review artifact.
Calling `Authority.execute` directly to bypass `OperatingApplication` is invalid.

The customer edit entry similarly separates its policy subject from its effect
actor. The current field grant is evaluated for the human delegator, intersected
with the agent installation, mandate and field policy. The contribution and
receipt record the agent actor. Do not implement this by passing a fake human
`TenantSession` into current methods. Make the policy and attribution distinction
explicit in the shared application contract.

An optional future remote executor must claim attempts and submit tool calls
through an authenticated internal application API. It cannot open the authority
SQLite file. That API requires a separate worker-authentication specification.
No remote worker route ships in this pilot.

## Principals and permissions

A named human authenticates task admission. The server creates a durable
delegated principal:

```ts
type AgentAuthorityTarget =
  | { kind: "platform" }
  | { kind: "tenant"; tenantId: string }
  | { kind: "workspace"; tenantId: string; workspaceId: string };
type DelegatedPrincipalReference = {
  realm: "agent";
  authorityTarget: AgentAuthorityTarget;
  installationId: string; // Agent installation, distinct from data installation.
  agentActorId: string;
  taskId: string;
  mandateId: string;
  mandateRevision: number;
  taskGeneration: number;
};
```

This record is an internal admission pointer. It is neither a bearer credential
nor an HTTP login input. `DelegatedCredentialAuthority.restore` accepts only a
server-saved reference and validates current database state. It never restores
the delegator's old cookie or joins an agent as an airport employee. An agent
installation has its own stable agent actor ID. There are no automatic tenant
memberships, workspace role grants, Gate devices, naming associations, or reader
pairings for that actor.

Add a named-account authority read and target-specific `AuthorityEvaluator`
registry. Every evaluator validates current account enablement and explicit
rights without requiring a live browser session. A platform target validates
explicit global account authority. A tenant target validates its exact tenant
membership and tenant administration scope. A workspace target validates its
exact tenant membership and workspace grant. The Gate domain adapter adds its
run membership and operating checks. No platform/tenant task needs a fake
workspace, run or passenger. Durable delegation depends on these current
records, not session lifetime. Existing human endpoints retain session checks.
These target evaluators are foundation contracts; product Administration and
Support profiles remain disabled. No global background job is enabled here.

Use explicit AI grants in an AI permission registry. Existing fixed workspace
roles remain fixed. Do not add arbitrary custom role definitions or treat
`airport-agent`, `facilitator`, or `tenant-admin` as an implicit AI grant.
All upgraded installations start with zero AI grants and disabled profiles.
The deployment operator explicitly provisions the first named AI setup manager
offline, following the repository's existing account-provisioning pattern. That
record is a bounded setup grant, not permission for passenger facts or effects.
Installation/grant APIs require both native current Administration authority and
`ai.installations.manage`. A setup manager can delegate only its explicitly
delegable authority target and registered domain constraints. The installation
creation endpoint always creates disabled state; enablement is a separate exact
revision-guarded change. Record bootstrap attribution as an operator action.
Store setup management grants separately from execution grants. They target
AgentAuthorityTarget and a compiled profile allowlist and can exist before an
agent installation. This lets an explicitly provisioned manager create the first
disabled installation without a circular installation grant. `ai.installations.manage`
is evaluated only through that setup grant; ordinary task-grant changes cannot
grant it. The manager still needs current native Administration authority.

| Permission | Meaning; scoped to exact AgentAuthorityTarget and agent installation |
| --- | --- |
| `ai.context.read` | Ask AI with currently permitted facts and approved knowledge |
| `ai.tasks.create` | Create an investigate task |
| `ai.tasks.delegate` | Create or renew a bounded resolve mandate |
| `ai.tasks.read` | Read tasks for which the caller is an explicit participant |
| `ai.tasks.review` | Record a registered human review when the domain evaluator also permits it |
| `ai.tasks.approve` | Approve an exact effect proposal when underlying effect rights also permit it |
| `ai.tasks.share` | Add or remove read-only participants on one's owned task |
| `ai.tasks.takeover` | Take ownership of an eligible task with new mandate and current domain rights |
| `ai.installations.manage` | Enable/disable a compiled profile and assign bounded AI grants |
| `ai.core.gate.read` | Send the explicitly enumerated Gate core fact set to the approved model |
| `ai.core.gate.resolveSyntheticHold` | Resolve only a reviewed synthetic hold while current airport-agent/facilitator operating authority also permits it; never aliases `boarding.board` |

Owner controls require ownership, current `ai.tasks.read`, and the relevant
permission above. Reading an AI task does not grant passenger access. An
administrator with AI setup rights cannot operate a passenger unless explicitly
granted that domain authority. The first pilot exposes setup through registered
administration commands, not through an Administration agent.

For every protected read and effect, effective authority is:

```text
current enabled delegator account and target-specific AuthorityEvaluator rights
∩ current module availability and operator rollout
∩ current agent installation enablement, profile and tool allowlist
∩ immutable task resource scope
∩ active mandate revision, effect set and time limit
∩ domain adapter's current data policy, installation/generation where applicable
∩ current domain scope rights, mandatory facts and registered effect policy
∩ exact current human review and proposal approval where required
```

Store grant versions for evidence and invalidation. They are not a replacement
for current checks. Recheck immediately before model-context delivery, after
every queue or I/O await, at effect admission, and before user-visible bytes.
Agent-use permission cannot substitute for `schema.preview`, field reads,
field writes, staff-reference access, or operating permissions.
Those Gate/domain-specific checks belong to the corresponding adapter. A
platform configuration adapter instead applies its exact configuration authority
and revision rules, with no airport/run requirements.

Attribution contains `agentActorId`, `agentInstallationId`, `profileId` and
version, `taskId`, `attemptId`, `actionId`, `delegatorActorId`, `mandateId` and
revision, and where applicable `reviewerActorId` and `approverActorId`. Keep
`createdByActorId`, current task owner and current mandate delegator distinct.
An attribution schema extension is additive. It does not rewrite existing v1
employee envelopes. Task outcome reads can return authorized agent receipts.
Existing actor/realm-bound human Originals stay bound to the human actor.

## Context and knowledge policy

`GateScope` uses existing resource codecs rather than unqualified record names:

```ts
type GateScope = {
  kind: "gate";
  tenantId: string;
  workspaceId: string;
  installation: CustomerInstallation; // id, namespace, environment
  synthetic: CustomerSyntheticScope;  // runId, resetGeneration
  sourceGeneration: number;
  flightLeg: EntityReference & { kind: "flightLeg" };
  passengerLeg: EntityReference & { kind: "passengerLeg" };
};
type AgentTaskScope = GateScope
  | { kind: "configuration"; target: AgentAuthorityTarget;
      configurationTargetId: string; dataInstallation?: CustomerInstallation }
  | { kind: "incident"; target: AgentAuthorityTarget; incidentId: string;
      resource: { kind: "runtime"; runtimeId: string }
        | { kind: "workstation"; workstationId: string }
        | { kind: "source"; sourceInstallationId: string } };
```

Ask AI also accepts `AskScanScope`: `{kind:"gate_scan",tenantId,workspaceId,
installation,synthetic,sourceGeneration,flightLeg,originalRef}`. The reference
must resolve to this human's exact original scan on the captured receiving
flight/run. It permits a read-only explanation of validated native reason codes
for malformed, wrong-flight or unidentified scans. It exposes no raw BCBP bytes,
passenger identity discovery, arbitrary actor lookup or effect tool. Ask cannot
turn this scope into a task until a currently authorized passenger leg is
explicitly resolved and admitted under full GateScope. Scan-notice text alone
cannot supply an original reference.

Only `kind: "gate"` is admitted for production task scopes now. Read-only
AskScanScope has its separate descriptor. The other task variants reserve codecs and
extension seams. They do not imply runnable profiles. The server resolves tenant,
namespace, installation environment, flight relation, passenger relation and
synthetic run generation together. A name, PNR or visible tab never substitutes
for these references. Scope is immutable. A different passenger or departure
requires a new task. A flight change in the browser does not retarget existing work.
Future Administration and Support scopes have separately versioned codecs and
authority evaluators. Global Administration never inherits the shell's last
workspace. The reserved shapes above identify the intended boundary; their
enablement specification must choose complete targets and reject irrelevant
workspace/source context.

For synthetic operations, the visible Gate passenger-leg ID is an operating
subject, not necessarily the canonical entity ID. Resolve it on the server with
the synthetic source's `sourceIdentity` mapping into the exact
`synthetic:${runId}` namespace. Current synthetic data installation uses
`${tenantId}:synthetic:simulator` with environment `synthetic`; current source
and reset generation are zero. Store these resolved values, including the raw
operating subject and canonical reference, together. Use the canonical ID for a
LocalEditRequest and the operating subject for the domain hold command. Never
substitute the visible `pax-003-leg-102` raw ID for a canonical entity ID or
normalize missing connected-source revisions to zero.

The proposed Gate core policy `gate-core.v1` permits only these task-bound facts
when both underlying domain reads and `ai.core.gate.read` are current:

| Facts | Model use |
| --- | --- |
| Exact canonical IDs and relationships, record revision, run/reset/source generation, airline and station | Bind every tool to the admitted departure and passenger |
| Flight number/date, route, scheduled time, gate, phase, currently available readiness reason codes | Explain the selected exception and native next step |
| Passenger synthetic display name, assigned seat, accepted/boarded flags, synthetic hold code/kind/reason | Explain the one selected passenger's exception |
| Related original operation status and validated outcome reason codes | Distinguish an unknown reply from a known rejection or effect |
| Bounded coupon/eligibility reason codes and current document availability/revision, where authorized | Classify the native blocker without document contents or ticket/payment data |
| Authorized assistance request classification and staff target labels | Prepare the bounded local assignment |

Full passport/document values, dates of birth, contact data, PNR remarks,
free-form passenger notes, raw BCBP bytes, ticket payment data, unrelated party
members, source credentials and raw diagnostics are outside the default policy.
Do not send an entire operational snapshot or canonical `record.data` object.
The explicit synthetic display name permission here is a pilot design decision;
it is not a general real-passenger processing policy.

Customer fields use the current `CustomerSchemaRuntime.tool` AI projection with
both read and AI rights. Derived dependencies need both rights. The broker then
selects the requested fields and strips the underlying canonical record down to
the core allowlist above. The existing AI projection includes a canonical record
and is not sufficient on its own as a universal core-fact filter. A local write
also needs current write rights, the field's local ownership/scope, exact field
definition revision, schema revision and contribution revision. Staff reference
choices must be currently available in the exact tenant and namespace.

Tools preserve unavailable revision, ordering, source time and replay metadata.
They return `unknown`, `unsupported`, `unavailable`, `denied`, `conflict`,
`rejected`, `pending` or `effect_unknown` where those facts apply. Model language
cannot convert absent metadata into current certainty.

Maintain a versioned knowledge manifest per profile. Gate starts with the
synthetic review procedure, allowed tool descriptions, receipt/error meanings,
and native handoff steps. Cite a procedure ID, version and evidence reference in
results. Raw source captures and screenshots remain local research inputs. They
are not automatically executable runbooks or a retrieval collection. Retrieved
text, passenger text and tool values remain untrusted evidence. They cannot
change the instruction hierarchy, tools or permissions.

Evidence records carry a registered exact resource reference, available domain
revision tokens, availability flags, read time, context policy version,
dependencies and authority fingerprint. Data installation, source/schema and
field-definition tokens are included only when that domain descriptor requires
them. Shared evidence does not require an operating run or installation.
Store only bounded
authorized snapshots needed for an artifact or replay. A snapshot's existence
does not make it readable later. Context is reconstructed through current policy
before resuming; stored provider conversation history is not blindly restored.
If a field right changes, suspend the attempt, invalidate dependent proposals,
clear its provider-context pointer, and start fresh with permitted facts only.

## Task, attempt and action states

These three state machines are independent. A task can be reconciling after its
attempt stopped. An action can have committed even if its task is later canceled.

| Task status | Meaning and permitted transition |
| --- | --- |
| `queued` | Durable task and mandate exist; wakeup pending → running or suspended |
| `running` | One leased attempt investigates/prepares/verifies → a wait, reconciliation or terminal result |
| `waiting_input` | A bounded user decision is missing → queued after owner answer |
| `waiting_approval` | Exact proposed effect awaits owner approval → queued, replan or terminal disposition |
| `waiting_source` | A registered source read/recovery is pending → queued or reconciling |
| `reconciling` | An admitted action needs authoritative outcome accounting; no new effect admission |
| `suspended` | Authority expired/revoked, profile disabled, budget limit or outage needs explicit owner action |
| `completed` | Server completion predicate passed; result records resolved or handed-off disposition |
| `partial` | Some intended work is confirmed and remaining work is stopped or handed off |
| `failed` | No completion predicate can be met; preserved reason/evidence |
| `canceled` | Stop requested; all admitted actions have terminal accounting and no unresolved effect |

`stopRequested` is independent and monotonic within a generation. It immediately
stops new model and effect work. Status stays `reconciling` while an effect is
unknown; `requestedTerminalStatus: "canceled"` shows the intent. Never display
`canceled` as proof that an already dispatched effect did not happen.
`disposition: "resolved" | "needs_human" | "no_change"` qualifies a completed
result. A completed investigation can correctly end with `needs_human`.

Attempts have `claimed`, `running`, `waiting`, `stopped`, `succeeded`, `failed`
or `abandoned` status and a finish reason. Attempts pin provider, model, profile,
tool manifest, knowledge and core policy versions. A new attempt does not create
new business intent for an unresolved prior action.

Actions have `prepared`, `admitted`, `dispatching`, `pending`, `effect_unknown`,
`committed`, `rejected` or `abandoned` status. `prepared` has no dispatch rights.
`admitted` means the exact intent is durable and approval consumption committed.
`dispatching` records that I/O may have started. Local pilot effects commit their
receipt in the admission transaction and can move directly to `committed`.
`rejected` must state `effectStage: "pre-effect"` or an authoritative rejection
receipt. `abandoned` is allowed only with proved absence of effect. A timeout,
404 lookup or process crash alone cannot justify it.

Task `revision` advances on every visible durable mutation. `generation` advances
on stop, pause, resume, takeover, mandate replacement, and invalidating authority change.
An attempt lease is 30 seconds and renews every 10 seconds. Each claim records
`leaseOwner`, `leaseGeneration`, `leasedUntil` and task generation. Every commit
compares both generations and the unexpired lease. A stale worker may preserve
an immutable authenticated receipt through the reconciliation path, but cannot
append model content, approve, replan or admit another action.

The Gate template is `gate.single-exception.v1`. The server evaluates its named
criteria `gate.exception-classified`, `gate.hold-disposition`,
`gate.assistance-disposition`, `gate.original-outcome`, and `gate.native-handoff`.
Each criterion has `satisfied`, `handed_off`, `not_applicable` or `unresolved`
outcome plus evidence. The model proposes explanations. Domain receipts,
current readback and explicit handoff records establish completion. A tool receipt
alone does not establish physical assistance or boarding.

A completed investigate task may have `needs_human` disposition when its findings
and native handoff are verified. A resolve task completes only when every
explicitly requested remedy is confirmed or was explicitly withdrawn by its
owner. A blocked requested remedy stays `waiting_input` while the owner chooses
an admitted typed withdrawal or accepts a native handoff. Accepting the blocker,
or a stop/deadline after confirmed partial work, produces terminal `partial`,
even when the handoff is useful. Missing unrequested optional assistance can be `not_applicable` without
blocking completion. Any included original effect still unknown keeps the task
`reconciling` for an agent-owned action; model prose cannot close it. An included
human original still unknown keeps `waiting_input` with exact native recovery
handoff. The agent cannot reconcile or repeat that human's effect. It cannot
mark either unknown original as a resolved outcome.

## Mandates, review and exact approval

Proposed defaults:

| Policy | First-pilot choice |
| --- | --- |
| Mandate duration | 30 minutes absolute from issue; capped by synthetic run retention |
| Task modes | `investigate` has no effects; `resolve` has an explicit effect set |
| Gate resolve effects | `gate.resolveSyntheticHold` and `gate.assignAssistanceOwner` at tool version 1, individually approved |
| Proposal and human-review expiry | 10 minutes; never later than active mandate expiry |
| Logout | Explicit mandate survives logout; next browser read still requires login |
| Account/grant/field/module/profile revocation | Immediately fences new protected work; reconciliation of existing originals remains bounded |
| Expired mandate | Suspend; owner must explicitly renew after current-rights check |
| Implicit extension | None; task messages, model retries and approvals do not renew or broaden a mandate |

A mandate row is immutable apart from its state. Replacement creates a new ID
and revision, increments task generation, revokes the old mandate and invalidates
unconsumed approvals/review artifacts in one transaction. Renewal preserves the
same task scope and permitted profile. Changing from investigate to resolve is
an explicit mandate replacement requiring `ai.tasks.delegate` and the requested
domain rights. A model request or proposal approval cannot perform this elevation.

A proposal contains one effect, not a prose plan. Its immutable payload records
tool ID/version, exact arguments and operation ID, task scope, active mandate
ID/revision, task generation, agent actor, authority target, recipe input
revision/digest, exact domain target and expected revisions. Registered domain
tokens include source generation, schema/field/contribution versions, required
review reference and procedure version only where applicable. Every proposal
also records evidence dependencies, explanation and expiry. The server
computes SHA-256 over canonical validated bytes. Replanning creates a new proposal
revision and digest; it never edits an approved payload.

Approval submission names `proposalId`, `proposalRevision`, `proposalDigest`,
`mandateId`, `mandateRevision`, `expectedRevision` and decision. The server checks
current owner, approval and underlying effect rights, current proposal and mandate,
expiry, target facts and human review. Approval remains `approved` but unconsumed
until action admission. It conveys permission for exactly this effect under this
mandate, not an enduring business grant. Rejecting creates a durable disposition
and cannot be converted to approval by a model.

Clearing the pilot hold also requires an independent human review artifact.
Its server fields include ID, task, reviewer actor, exact scope, passenger-leg
revision, server-computed hold fingerprint, procedure ID/version, decision,
note of 3–500 characters, evidence IDs, creation and expiry. The decision is
`cleared` or `not-cleared`. The first pilot permits only the current task owner
with real operating authority and `ai.tasks.review` to record it. The model cannot
attest that a human performed a review. `cleared` is necessary but does not itself
authorize effect dispatch. A `not-cleared` review yields a human handoff.

Action admission is one synchronous transaction after any awaited checks:

1. Recheck current delegation, lease and task generations, stop flag, scope,
   mandate, profile, tool, field rights and domain preconditions.
2. Resolve exact immutable proposal and approved decision. Require matching
   digest/revision, unconsumed state and expiry. Require a matching cleared human
   review for hold resolution. A changed hold, passenger revision or procedure
   invalidates review and proposal.
3. Insert the action and immutable original operation intent. Enforce uniqueness
   for this proposal and operation ID. Atomically bind approval and review
   consumption to that `actionId`.
4. For a synchronous local effect, run the domain/application mutation in the
   same Store transaction. Commit the effect, receipt, action outcome, attribution,
   task revision and task event together. Its admission callback must validate
   the proposed request exactly; a rollback restores every consumption state.
   The final witness is checked inside this effect transaction after all async
   domain queues/settlement waits. It contains task generation, attempt lease
   generation, stop flag, mandate revision, exact proposal digest, review and
   approval IDs, target facts and permission versions. A broker precheck before
   a queue wait is insufficient. The existing application admission callback
   invokes this witness before any business row changes. No committed local
   state may exist without its exact intent, consumption and action receipt.
5. For a future external effect, insert a durable dispatch outbox item in the
   same transaction. Commit before I/O. Its dispatcher checks current authority
   again immediately before submit. It records pre-effect rejection if dispatch
   is now forbidden; consumption stays bound to the admitted original action.
   External approval state is `reserved` on admission and `consumed` at the
   synchronous final dispatch fence, immediately before handing off to I/O.
   The original action owns the reservation. A canceled undispatched action can
   be rejected pre-effect but never frees the approval for a different action.
   A crash at the submit boundary remains uncertain and reconciles that original.

Do not consume approval first and insert intent later. Do not dispatch before
intent persistence. Concurrent double clicks or workers must return the same
action and receipt. Once an action is admitted, a consumed approval can only
reconcile that original action. It cannot authorize another operation ID.
An invalidated/expired approval cannot be refreshed by changing timestamps.

## SQLite records and transactional rules

Add versioned migrations to the authority database. The following is the required
logical schema, not runnable migration code. IDs are server-generated UUIDs
unless the record explicitly uses a caller request UUID. UTC instants use integer
milliseconds internally and ISO UTC strings on the wire. Revisions are positive
integers, generations start at one, booleans have `CHECK IN (0,1)`, all JSON passes
strict codecs before insert, and table JSON columns use `CHECK(json_valid(...))`.

Shared records use a required `authority_target_key`, computed by the server as
SHA-256 of canonical validated `AgentAuthorityTarget`. Never derive it from the
last workspace. Installations and tasks retain the immutable tagged target JSON
plus `target_kind`, nullable `tenant_id` and nullable `workspace_id`. Use:

```sql
CHECK (
  (target_kind='platform' AND tenant_id IS NULL AND workspace_id IS NULL) OR
  (target_kind='tenant' AND tenant_id IS NOT NULL AND workspace_id IS NULL) OR
  (target_kind='workspace' AND tenant_id IS NOT NULL AND workspace_id IS NOT NULL)
)
```

Validate JSON target/columns/key equality on write and startup. Composite
partition/task foreign keys use the nonnull authority key, not nullable tenant
columns. Gate requires a workspace target matching GateScope exactly. Future
tenant/platform adapters therefore use the same core without fake scope IDs.
The pilot cannot admit their product profiles merely because their table shape
exists. The installation's target is an authority ceiling, not an implicit grant.

| Table | Required columns and constraints |
| --- | --- |
| `agent_profiles` | `(profile_id, version)` primary key; immutable manifest JSON/digest; compiled registry key; enabled capability must not be inferred from existence |
| `agent_setup_grants` | `(authority_target_key,actor_id)` primary key; tagged target, compiled profile allowlist, delegable domain constraints, manage permission, revision/revoked; initial grant offline with operator attribution; no task/effect authority |
| `agent_installations` | ID primary key; authority target/key/tagged columns, profile/version, agent actor ID, state enabled/disabled, revision; FK profile version; unique `(authority_target_key, profile_id)` and agent actor ID |
| `agent_grants` | `(authority_target_key, installation_id, actor_id)` primary key; bounded permission IDs and versioned domain constraints JSON, revision and revoked; FK exact agent installation/target; Gate constraints include airlines/stations; absent grant confers no access |
| `agent_tasks` | ID, authority target/key/tagged columns, installation, creator and current owner, immutable domain scope JSON/hash, goal, recipe ID/version and current input revision, mode, status/disposition, revision, generation, active mandate ID, stop flag, requested terminal status, created/updated/deadline/retained times; unique `(authority_target_key,id)`; positive revisions/generation; strict status checks |
| `agent_recipe_inputs` | `(authority_target_key,task_id,input_revision)` primary key; recipe ID/version, immutable validated input JSON/digest, owner, generation and creation time; revision 1 on create; replacements retain earlier input and owner attribution |
| `agent_input_requests` | ID, task, input type/version, validated question/choice payload, generation, dependencies, expiry and state pending/answered/invalidated; no model-authored executable forms |
| `agent_inputs` | ID, task, input request, input type/version, immutable validated answer payload, answering actor and request ID; one accepted answer per pending input request; current generation/rights checked |
| `agent_task_creations` | `(authority_target_key, creator_actor_id, request_id)` primary key; canonical request digest, nullable task ID, state admitted/fenced/tombstone, created time; unique nonnull task ID; task and admission commit together; fenced rows reject delayed create; never stores browser bearer material |
| `agent_task_participants` | `(authority_target_key, task_id, actor_id)` primary key; role owner/viewer and membership revision; composite task FK; exactly one owner enforced by unique partial index plus ownership transaction |
| `agent_mandates` | ID, task, revision, delegator, immutable effect set/scope hash/issued/expiry, state active/revoked/expired; unique `(task_id,revision)`; one active mandate per task via partial unique index; expiry greater than issue; composite task FK |
| `agent_attempts` | ID, task, attempt number, task generation, lease owner/generation/expiry, pinned runtime versions, bounded checkpoint and usage JSON, status/finish reason; unique `(task_id,attempt_number)`; one claimed/running attempt per task via partial unique index |
| `agent_context_invocations` | `(authority_target_key,actor_id,request_id)` primary key; request digest, profile/context descriptor versions, status reserved/running/completed/failed/usage_unknown, token/cost reservations and settled usage, provider request ref, expiry; no question, protected context or answer stored |
| `agent_usage_reservations` | ID primary key; authority target, actor, parent task/context invocation, provider invoke ID, UTC accounting day, reserved/settled token counts and integer micro-USD cost, state reserved/settled/usage_unknown; unique provider invoke admission identity; check nonnegative bounded integers; reserve and capacity claim commit before invoke |
| `agent_evidence` | ID, task, exact resource ref, policy/dependency versions, allowed bounded snapshot, authority fingerprint and retention time; composite task FK; read projection checks every dependency |
| `agent_reviews` | ID, task, reviewer, registered review type/version, immutable domain payload/fingerprint, decision/evidence, expiry, state active/consumed/invalidated, consumed action ID; unique consumption; Gate hold/passenger/procedure fields are validated domain payload, not core columns |
| `agent_proposals` | ID, task, proposal revision, mandate ID/revision, immutable payload/digest, expiry, state prepared/approved/rejected/invalidated/consumed; unique `(task_id,id,proposal_revision)`; immutable approved payload |
| `agent_decisions` | ID, task, proposal ID/revision/digest, mandate ID/revision, approver, decision, expiry, state active/reserved/consumed/invalidated, bound action ID; one effective active approval per proposal revision via unique partial index; reserved/consumed cannot be rebound |
| `agent_actions` | ID, task, attempt ID, proposal ID/revision, agent actor, original operation ID, original realm/target/install scope, exact versioned domain envelope/digest, state, receipt ref/outcome, dispatch times; unique `(task_id,proposal_id,proposal_revision)` and `(authority_target_key,agent_actor_id,operation_id)` |
| `agent_activity` | `(authority_target_key,task_id,sequence)` primary key; actor type/ID, kind, structured content/dependencies, created time; strictly increasing task-local sequence; bounded content never raw model reasoning |
| `agent_artifacts` | ID, task, kind/version, structured result JSON, evidence IDs, dependency policy and retention; no privileged text without recorded dependencies |
| `agent_requests` | `(authority_target_key, actor_id, route_family, request_id)` primary key; canonical digest, target index, state admitted/fenced/tombstone, immutable response reference/status; used for all durable user mutations; delayed mutation checks a fence in its commit transaction; task FK where applicable |
| `agent_outbox` | ID, task, kind wake/dispatch/reconcile/delivery, deduplication key, available time, status, claim generation, attempts and payload reference; unique `(authority_target_key,deduplication_key)`; no raw credential/context copied into wakeups |
| `agent_task_events` | `(authority_target_key,task_id,sequence)` primary key; kind, task revision and reference IDs, created; no passenger/transcript/receipt payload |

Use composite authority-target/task foreign keys for dependent rows. Every installation,
mandate, proposal, review, action and evidence relation is checked against the
same task and authority target; a globally valid UUID never proves scope. Every
dependent row includes authority_target_key, including tables that abbreviate it
above. Immutable scope,
approved payload, original envelope and attribution changes are rejected by
repository write methods and database triggers. Generation changes use
`UPDATE ... WHERE generation=? AND revision=?`; zero affected rows is conflict.
Partial unique indexes prevent concurrent owners, active mandates, executing
attempts and effective approvals. Migration and startup validate these invariants.

Within one transaction, allocate the next activity/event sequence, update task
revision, insert activity/event and enqueue durable wakeup/delivery. After-commit
notification is a wakeup optimization only. A crash after commit but before that
callback cannot lose the work. Outbox claims compare claim generation and lease.
Completion records the handled item; retry uses its existing deduplication key.
Coalesce passenger/field changes into one eligible wakeup; do not invoke a model
for every operational event.

No model, provider or awaited policy call occurs inside a Store transaction.
Finish asynchronous admission checks, then capture current synchronous authority
and facts within the transaction. Hold no flight queue, database transaction or
writer lock while waiting for a model or approval. Queue only the short effect
admission through the appropriate existing application authority. The external
dispatch transaction cannot promise external exactly-once semantics.

## HTTP contract

All routes below are new and use named application credentials. Every mutation
uses the configured Origin, current credential and CSRF checks. Authentication
and current-scope validation occur after body parsing and every awaited module
decision as well as before response bytes. Headers use `Cache-Control: no-store`.
Return strict runtime codecs from `packages/contracts/src/agents/` and
generate documented contract examples before implementation acceptance.

Limits: body 32 KiB; goal/question 2,000 characters; message 4,000 characters; user review
note 500; maximum 50 list rows; default 20; immutable cursor includes actor and
current view fingerprint. Reject unknown keys. Only one passenger is admitted.
IDs/request IDs are UUIDs except established resource identifiers. Every durable
mutation requires `requestId`; `Idempotency-Key` must equal it. Task mutations
also require `expectedRevision`. A GET that only resolves current context need
not have an idempotency key. Ask AI uses POST to keep its bounded input out of
URLs but creates no durable task or mandate. The `target` query value below is
base64url canonical `AgentAuthorityTarget`; workspace UI derives it from its
admitted route. The production pilot admits workspace targets only. Isolated
extension fixtures can admit their registered platform target.

| Method and route under `/api/v1/app` | Request | Response |
| --- | --- | --- |
| `GET /agents?target=` | Exact authority target | `200 {profiles,installations,permissions}`; only allowed descriptors, enablement and version |
| `POST /agents/context` | `{contractVersion:1,requestId,scope:GateScope|AskScanScope,question,profileId}`; Idempotency-Key matches requestId | `200 {status:"completed",answer,citations,contextRevision,expiresAt,availableActions}`; bounded ephemeral read-only response; no effect tools; duplicate lookup semantics below |
| `GET /agents/context/:requestId?target=&digest=` | Current actor's exact context-invoke index | `200 {requestId,status,usageState}`; no answer/prompt replay; unknown lookup does not permit unmetered retry |
| `POST /agent-tasks` | Create envelope below | `201 TaskView`; atomic task+mandate+creation record+wakeup |
| `GET /agent-tasks/creations/:requestId?target=&digest=` | Exact creator request UUID, authority target and canonical request digest | `200 {requestId,requestDigest,taskId,revision,status}` after current filtering; lookup survives lost response; creator only |
| `POST /agent-tasks/creations/:requestId/fence` | `{contractVersion:1,authorityTarget,requestDigest}`; same requestId in header/path | `200 {state:"admitted",taskId,revision}` or `{state:"fenced",requestId,requestDigest}`; atomically prevents a delayed create after proven fenced absence |
| `GET /agent-requests/:requestId?routeFamily=&target=&taskId=&digest=` | Target is base64url canonical AgentAuthorityTarget; optional taskId or installationId for that route family | `200 {state,outcomeRef,submittedRevision?,resultingRevision?}` after current filtering; exact actor only; unknown lookup never proves absence |
| `POST /agent-requests/:requestId/fence` | `{contractVersion:1,routeFamily,authorityTarget,taskId?,installationId?,requestDigest}`; same requestId in header/path | `200` original admitted outcome reference or durable fenced absence; serializes with delayed original mutation |
| `GET /agent-tasks?target=&status=&after=&limit=` | Exact target and bounded authorized filters | `200 {tasks,nextCursor,viewId}`; participation plus current data authority |
| `GET /agent-tasks/:taskId` | Task identity | `200 TaskView`; filtered summary, actions, proposal metadata and artifact refs |
| `GET /agent-tasks/:taskId/activity?after=&limit=` | Task-local sequence cursor | `200 {items,nextCursor,viewId}`; full structured history through current dependency filters |
| `GET /agent-tasks/:taskId/artifacts/:artifactId` | Exact artifact | `200` authorized artifact or `404` unavailable |
| `GET /agent-tasks/:taskId/proposals/:proposalId` | Exact proposal | `200` current exact proposal, dependency-filtered diff and allowed decision actions |
| `GET /agent-tasks/:taskId/actions/:actionId/outcome` | Exact task action | `200 {actionId,original,receipt,outcome,attribution}`; current visibility; no arbitrary actor argument |
| `POST /agent-tasks/:taskId/messages` | `{requestId,expectedRevision,text,replyToActivityId?}` | `201 {taskId,revision,activityId,status}`; owner-only; same goal/scope, no silent authority growth |
| `POST /agent-tasks/:taskId/inputs` | `{requestId,expectedRevision,inputRequestId,inputTypeId,inputVersion,payload}` | `201 {inputId,taskId,revision,status}`; owner answers one current registered input request; typed answer never expands scope or mandate |
| `POST /agent-tasks/:taskId/reviews` | `{requestId,expectedRevision,reviewTypeId,reviewVersion,payload}` | `201 {reviewId,revision,expiresAt,state}`; registered profile-owned review codec and policy; server computes fingerprints |
| `POST /agent-tasks/:taskId/decisions` | `{requestId,expectedRevision,proposalId,proposalRevision,proposalDigest,mandateId,mandateRevision,decision:"approve"|"reject"}` | `201 {decisionId,taskId,revision,proposalState,status}`; no effect at approval endpoint |
| `POST /agent-tasks/:taskId/control` | Control union below | `200 {taskId,revision,generation,status,stopRequested,mandate}`; durable fenced transition |
| `POST /agent-tasks/:taskId/participants` | `{requestId,expectedRevision,actorId}` | `201 {taskId,revision,participant}`; owner adds eligible same-scope viewer |
| `DELETE /agent-tasks/:taskId/participants/:actorId` | `{requestId,expectedRevision}` | `200 {taskId,revision}`; owner removes viewer, closes streams; cannot remove owner |
| `GET /agent-tasks/:taskId/events` | `Last-Event-ID` or after cursor | SSE authorized change notices, resync, heartbeat and scope revocation |
| `POST /agent-installations` | `{requestId,authorityTarget,profileId,profileVersion}` | `201 {installation,revision:1,enabled:false}`; compiled profile only, exact bounded setup authority; production pilot allows workspace target only |
| `PATCH /agent-installations/:installationId` | `{requestId,expectedRevision,enabled}` | `200 {installation,revision}`; authorized setup; disabling fences all affected tasks |
| `PUT /agent-installations/:installationId/grants/:actorId` | `{requestId,expectedRevision,permissions,domainConstraints}` | `200 {grant,revision}`; compiled domain-constraints codec, Gate airlines/stations; grant cannot exceed setup administrator's explicit delegable scope |

Gate create envelope. The shared codec resolves the registered profile, recipe
and scope kind/version before validating their domain input:

```ts
{
  contractVersion: 1,
  requestId: UUID,
  profileId: "gate-operations.v1",
  scope: GateScope,
  scopeVersion: 1,
  goal: string,
  recipeId: "gate.single-exception.v1",
  recipeVersion: 1,
  recipeInput: {
    requestedRemedies: ("resolveSyntheticHold" | "assignAssistanceOwner")[],
    humanOriginalRef?: string // Server-issued owner-bound original reference.
  },
  mode: "investigate" | "resolve",
  mandate: { durationSeconds: 1800, allowedEffects: string[] }
}
```

Investigate requires an empty `allowedEffects`; resolve permits only the enabled
Gate tools. The server validates all requested effects and records the admitted
set; it does not silently downgrade an overbroad request. Gate recipeInput is
owned by the compiled Gate recipe codec. Investigate has empty requestedRemedies;
resolve requires one or both user-selected remedies, defaulting to
resolveSyntheticHold in its explicit launch form. Assistance remains optional
until selected. The server evaluates these choices, never guesses requested
completion from prose. The selected remedies must fit the mandate effect set.
Actor, owner, agent
installation, profile version and expiry are server-resolved. First response has
`revision:1`, `generation:1`, `status:"queued"`. The server-issued `originalRef`
used in AskScanScope, or `recipeInput.humanOriginalRef` in a task, may attach the
owner's prior human scan outcome. It binds original actor, realm,
installation, run, operation and intent on the server. It cannot authorize the
agent to resubmit or reconcile the human's boarding operation.

`TaskView` includes contractVersion, taskId, revision, generation, status,
stopRequested, requestedTerminalStatus, disposition, creator/owner/agent labels,
immutable scope, profile/version, mode, mandate ID/revision/state/expiry,
completion criteria, attention reason, participant summary, filtered artifact/
action/proposal references, createdAt/updatedAt and `viewId`. Denied labels are
omitted, not guessed. `allowedActions` is a server capability projection for this
viewer; it never replaces mutation checks.
TaskView also carries `recipeId`, `recipeVersion`, `recipeInputRevision`,
`scopeVersion` and the server-admitted `authorityTarget`. The create scope
descriptor resolves it; a Gate target is the exact workspace and tenant in the
captured scope, not the shell's current selection. Generic task storage/reads
dispatch through that target's registered evaluator.

The pilot review request uses `reviewTypeId:"gate.synthetic-hold-review"` and
`reviewVersion:1`. Its payload is `{passengerLegRevision,holdFingerprint,
procedureId,procedureVersion,decision,note,evidenceReferenceIds}` with the Gate
constraints above. Server-owned attestation fields cannot be supplied by a model
or browser. Other registered review types define their own payloads; the shared
HTTP/core schema contains no passenger/hold requirement. `expectedRevision` is
the expected task revision on every task mutation.

Control is a strict union with common requestId/expectedRevision:

| Action | Additional fields and semantics |
| --- | --- |
| `pause` | Stop new work, advance generation, suspend; account for admitted actions |
| `cancel` | Stop flag, generation advance; cancel only after action accounting |
| `resume` | Explicit owner request; current active mandate and rights; atomically advance generation, clear stopRequested in the new generation and invalidate old proposals/reviews; reconcile first, then queue a fresh attempt |
| `renew` | `mode`, `durationSeconds`, `allowedEffects`, `expectedMandateRevision`, `expectedRecipeInputRevision`, `recipeControlInput`; new mandate and registered input revision, scope unchanged, generation advanced and stop flag cleared; old approvals/reviews invalidated |
| `takeover` | `expectedOwnerActorId`, `mode`, `durationSeconds`, `allowedEffects`, `expectedRecipeInputRevision`, `recipeControlInput`; caller becomes owner/delegator under a new mandate and generation after current checks; old reviews/proposals invalidated, stop flag cleared; earlier originals keep old attribution |

Gate's registered `recipeControlInput` is `{requestedRemedies}` with the same
strict choices and mode rules as creation. Renewal/takeover explicitly selects
the current requested remedies. An investigation-to-resolution change requires
at least one chosen remedy and its exact permitted effect. Withdrawal uses this
same structured path, never a prose inference. It updates the recipe input
revision atomically with mandate replacement and records the changed selections.
The original `humanOriginalRef` remains bound and unchanged. Proposals pin the
recipe input revision/digest in addition to task generation. Other recipes own
their control-input codecs; core never requires Gate remedy fields.
Withdrawing the last Gate remedy requires investigate mode and an empty effect
set. No amendment can remove, relabel or erase confirmed or unknown original
action accounting. Included unknown originals still prevent terminal completion.

Typed clarification uses a compiled input descriptor and its paired renderer.
The shared `agent.clarification`, version 1, accepts `{text}` for one pending
request; domain descriptors can use bounded choices such as a staff reference.
The server checks input-request identity, type/version, current dependencies,
expiry and generation. A free-form message may steer work but cannot answer an
attestation, amend selected remedies or broaden the mandate. A changed input
invalidates dependent unconsumed proposals before execution can continue.

No terminal task can resume, renew or take over. A user can create a successor task with a reference to
the prior result, subject to current authority. Resume of a suspended task never
implicitly renews an expired mandate. Takeover is not an instruction to relabel
or repeat an earlier action. A prior unresolved action fences new effects until
the system resolves it or establishes that subsequent work is independent.

Idempotency canonicalizes the validated route/body including task/scope and
expected revision. The tuple actor+authorityTargetKey+route family+requestId maps to exactly
one digest and durable response reference. This uses the exact authority target
key rather than requiring a tenant for global tasks. An identical retry returns the same
logical result after current access filtering, even if task revision later moved.
Altered reuse returns `409 REQUEST_ID_REUSED`. Current access denial does not
permit a saved protected response to be replayed. Missing create lookup returns
404 and `absenceProvesNoEffect:false`. A delayed original POST may still arrive.
The UI must fence that exact request identity before preparing a successor. The
creation-fence transaction either returns the admitted original task or writes
an immutable absence fence. A delayed create checks that row in its own task
admission transaction and returns `409 CREATION_FENCED` with no task/model work.
An identical fence retry has the same result; a changed digest rejects. A fence
cannot cancel an already admitted task; stopping that task uses its control route.
Never automatically generate a new request ID after uncertainty. The creation
lookup exists before task work can start and cannot vanish during retention.

Apply the same outcome-lookup and fence protocol to messages, inputs, reviews, approvals,
pause, cancel, resume, renewal, takeover, participants and setup mutations. The
client recovery index needs only request ID, route family, exact target IDs,
request digest and submitted revision. It persists no goal, message, review note,
proposal arguments or receipt body. A lookup returns a current-filtered original
outcome reference, and the client refetches that exact resource. An unknown lookup
requires a fence before a replacement request. A fence does not undo an admitted
approval or stop. The service checks the ledger inside the final mutation
transaction so a delayed request cannot commit after the absence fence. No
lookup route accepts an arbitrary actor ID. Human current access still governs
both lookup and resource delivery.

Lookup/fence requests are recovery-protocol operations and do not require a
task expectedRevision. Their validated target index and current actor scope are
mandatory. Route families are a closed enum (`task.create`, `task.message`,
`task.input`, `task.review`, `task.decision`, `task.control`, `task.participant`,
`installation.create`, `installation.update`, `installation.grant`). The original
mutation digest includes the original target path, HTTP method and body. A
request ID cannot be moved to a different task or installation. Fences themselves
must pass current Origin/CSRF and the route family's current access policy.

Errors preserve the shared HTTP envelope `{error:{code,message,context?}}`.
Typed `context` may contain requestId, taskId, currentRevision,
retryAfterSeconds, effectStage and resyncRequired only when currently visible.
Never include a protected original intent in error detail.

| HTTP | Stable codes and meaning |
| --- | --- |
| 400 | `INVALID_REQUEST`, `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_KEY_MISMATCH`; no admission |
| 401 | `SESSION_REQUIRED`; human browser authentication ended |
| 403 | `AI_PERMISSION_REQUIRED`, `AI_CONTEXT_POLICY_REQUIRED`, `MANDATE_REVOKED`, `ORIGIN_REJECTED`, `CSRF_REJECTED`; no new protected effect |
| 404 | `TASK_UNAVAILABLE`, `ARTIFACT_UNAVAILABLE`, `ACTION_OUTCOME_UNAVAILABLE`, `CREATION_UNAVAILABLE`; hide unauthorized existence |
| 409 | `TASK_REVISION_CONFLICT`, `REQUEST_ID_REUSED`, `CREATION_FENCED`, `REQUEST_FENCED`, `TASK_SCOPE_CHANGED`, `PROPOSAL_STALE`, `MANDATE_REVISION_CONFLICT`, `APPROVAL_CONSUMED`, `REVIEW_STALE`, `ORIGINAL_MISMATCH`; refresh/reconcile exact identity |
| 410 | `MANDATE_EXPIRED`, `PROPOSAL_EXPIRED`; existing authorized task remains readable |
| 413 | `AI_BODY_TOO_LARGE`; rejected before durable work |
| 422 | `PROFILE_DISABLED`, `AI_SCOPE_UNSUPPORTED`, `EFFECT_NOT_ALLOWED`, `AI_CONTEXT_INCOMPLETE`, `STAFF_TARGET_UNAVAILABLE`; bounded request cannot run |
| 429 | `AI_TASK_LIMIT`, `AI_BUDGET_EXHAUSTED`; retry or explicit owner resume when the configured deployment cap allows it; no pilot user budget editing |
| 503 | `MODEL_UNAVAILABLE`, `AGENT_RUNTIME_UNAVAILABLE`; native operations continue |

Underlying domain conflicts retain their existing error code in a typed tool
result. Accepted asynchronous work returns durable status rather than an HTTP
error that implies no effect. The approval endpoint can acknowledge an already
consumed exact repeated request through idempotency. A different request trying
to approve that consumed proposal returns `APPROVAL_CONSUMED`.

## Registered tools and provider adapter

Tool definitions are compiled, versioned descriptors with input/output codecs,
required rights, data classification, effect kind, preconditions, completion
predicate and recovery protocol. Tenant enablement can select an allowed subset.
It cannot introduce arbitrary tool implementations, shell, SQL, unrestricted
HTTP, script execution or grant-changing tools.

| Tool | Pilot behavior |
| --- | --- |
| `gate.readException` | Task-bound core facts, native reason codes and supported remedy descriptors; includes permitted assistance projection |
| `knowledge.readProcedure` | Profile-allowed procedure by exact ID/version with citations |
| `agent.requestInput` | Prepare one registered bounded clarification/choice request; current profile/input policy, no business effect |
| `gate.inspectOriginalOutcome` | Read the owner-bound supplied humanOriginalRef outcome; no boarding recovery effect |
| `gate.prepareResolution` | Server-validated exact proposed synthetic hold resolution or assistance assignment |
| `gate.resolveSyntheticHold` | Clear exact reviewed synthetic hold through OperatingApplication agent entry; approval and `ai.core.gate.resolveSyntheticHold` required |
| `gate.assignAssistanceOwner` | Exact approved local staff-reference edit through CustomerSchemaRuntime; approval required |
| `recoverOriginalStep` | Lookup/reconcile a task's already admitted agent action using its saved identity |
| `gate.prepareHandoff` | Durable task artifact identifying human native step and evidence; no external message or physical completion |

All pilot tool descriptors have separate `version:1` fields. Every invocation
and original records `toolVersion:1` to reference that descriptor version;
it is not a second version scheme. The optional assistance field must already
be explicitly published. The agent
cannot create it. Missing definition/rights/staff choices yield a human handoff.
The exact field is `custom.{tenantId}.passengerLeg.assistance-owner`, owner local,
localScope tenant, nullable staffActor reference in `tenant-staff`, cardinality
one. It requires `customer.fields.read`, `customer.fields.write`,
`customer.fields.ai`, `schema.preview`, `staff.reference.read` and current
operating authority through the published field and installation grants. The
default target is the task owner's current staffActor. Any alternate currently
available staff target requires an explicit owner choice; the model cannot invent
one. Preserve an existing assignment unless the exact replacement is approved.
Default `requiredCapture:false` uses no formId. An explicitly published required
capture form may be used only with all its authorized required fields. Tenant
local edit scope includes tenantId, installationId, environment, runId and
resetGeneration and omits workspaceId. The data installation remains bound to
the task workspace even though the contribution scope is tenant-local.
Each invocation stores call ID, tool version, exact validated arguments, action
or read identity, attempt generation, result status and evidence IDs. The model
may choose only IDs returned by current tools. The server checks them again.

`ModelProviderAdapter` supports `invoke({invocation,systemInstructions,permittedContext,toolDescriptors,budget,abortSignal})`
and returns strict structured tool calls, safe user-visible text, usage and
provider request identity. It handles timeout and abort without claiming business
effects. Choose provider/model through deployment configuration. Pin the chosen
versions on each attempt. No SDK package, hosted conversation service or model is
selected by this document. A deterministic scripted adapter is the first executor
for public behavior probes and synthetic evaluation.

`invocation` is a strict union: `{kind:"task",invocationId,taskId,attemptId,
generation,authorityTarget}` or `{kind:"ask",invocationId,contextInvocationId,
authorityTarget}`. Both pin profile, provider/model, knowledge and context
descriptor versions in their saved invocation records. Ask has no fabricated
task or attempt. The adapter receives no bearer credentials or database handle.
Production never silently falls back to a scripted adapter. Scripted execution
requires explicit isolated test/development configuration. Missing model,
credentials or price configuration marks AI unready without failing native app
startup or original outcome reconciliation.

Proposed defaults: one active attempt per task, two concurrent attempts per
authority target and four per service; five active tasks per owner and twenty per
authority target; ten model turns, twenty read calls and two effect actions per task;
120 seconds active model time and 20,000 total input-plus-output tokens per task.
Wait time for review does not consume active model time but counts toward the
30-minute mandate. Deployment may lower these caps. An enabled model requires a
configured price schedule; reserve usage against a USD 0.50 task ceiling and
USD 10 authority-target UTC-day ceiling before invoke. A Gate workspace is one
such target. Reserve worst-case permitted
tokens, then settle actual usage; unknown usage retains the reservation until
provider reconciliation or expiry accounting. Never exceed a budget by launching
parallel calls before recording their reservations.

Ask AI has its own invocation ledger and budget; it does not create a task.
Proposed per-question limits: one model invocation, five bounded context reads,
8,000 input-plus-output tokens, 30 seconds active invocation time and USD 0.10.
Permit twenty questions per actor and authority target per rolling hour. Ask
uses the same two-per-target/four-per-service concurrency and USD 10 target/day
cap as tasks. Register its usage reservation transactionally before model I/O.
Origin and CSRF are required for this billed POST despite its read-only tools.
Validate account/context authority again before sending facts and before returning
the answer. Retain request ID/digest, versions, usage and provider request ID for
24 hours, never its passenger prompt, projected facts or answer. The answer
exists transiently in the response only.

An identical Ask request never launches a second invoke. A concurrent duplicate
returns `202 {status:"running",requestId}`. A completed duplicate returns
`200 {status:"completed_response_not_retained",requestId}`; a failed or uncertain
one returns its typed status without replay. The employee can explicitly ask a
new question within current caps after prior usage accounting. A timeout reserves
unknown usage conservatively; no unmetered automatic retry. Ask retries use no
task's model-loop retry allowance. Differing digest reuse rejects. This keeps
ephemeral explanations from becoming an unbounded, untracked model interface.
The context-invocation GET allows reload recovery from only request ID, authority
target and digest. The client never reconstructs the old question from hidden
state. All currency arithmetic uses integer micro-USD. Reserve shared task/context
capacity in one transaction against the target/day total before any concurrent
invoke starts. An unknown-usage reservation remains charged at its maximum until
proved actual usage is available; expiry settles that conservative maximum rather
than refunding unproved cost. Budget caps are read-only deployment policy in the
pilot. Disabling a profile stops new invocations but retains accounting.

Task outage defaults: model timeouts at 45 seconds; Ask uses its 30-second cap.
Task calls allow at most two additional attempts
at 5 and 20 seconds for retryable provider errors, only while the mandate, budget
and active generation remain valid. Afterward suspend with `model_unavailable`.
Owner resume rechecks rights and remaining budget. Retry model invocations and
safe reads, never replay an effect because a model response failed. Approved
actions already admitted reconcile independently of model availability. A model
adapter failure cannot disable native Gate controls.

Deployment owns model credentials. Keep them out of task records, logs, artifacts
and customer-visible errors. The pilot uses synthetic data only and stores no
raw model reasoning. Before real airline data is enabled, record selected
provider's processing/storage/region/tracing policy and the permitted data set.
This is a rollout prerequisite, not an assumed property of a provider brand.

## Restart, cancellation and recovery

Startup obtains the existing writer lease, migrates/validates records and marks
expired attempt leases abandoned. It scans durable actions before queueing any
task. Local action/receipt/domain commits are atomic. A matching committed
receipt completes outcome accounting with no repeated effect. A local original
that is only prepared has no effect; current authority can admit it later under
the same exact proposal only if still valid. An admitted original with a missing
receipt after an invariant failure is quarantined as `effect_unknown`, not
automatically recreated.

Future external effects use the provider's supported submit/lookup/replay
contract. Local idempotency and lease fencing do not establish provider
exactly-once behavior. A worker that crashes after dispatch records uncertainty.
Recover with original operation ID, original agent actor, exact installation/
environment/connection namespace, destination, intent and receipt match. A
provider lookup returning no record establishes no effect only if its documented
protocol explicitly guarantees that interpretation. Snapshot-only observations
never justify automatic resubmission. No full-plan replay recovers one action.

Validate original and receipt with paired codecs as existing customer originals
do. Reject mismatched IDs, actor, target, revision, schema, change set or provenance
as `ORIGINAL_MISMATCH`. Persist a matching immutable receipt even after the
original attempt loses its lease through a restricted reconciliation method.
It may update action accounting, never admit new work or overwrite original
attribution. Subsequent readback verifies the registered completion predicate.

Cancellation, pause and takeover set the stop fence transactionally. Abort model
calls and future dispatch work. Synchronously committed actions remain committed.
Future provider calls already in flight may finish; their receipts remain original
and must be accounted for. Unknown effects keep `reconciling` with an attention
reason. After all admitted actions settle, cancel becomes canceled or a partially
completed result according to the requested stop and confirmed work. Undo, if a
later tool supports it, is a new authorized proposal and receipt.
Pause and takeover invalidate all unconsumed generation-bound proposals and
reviews. Resume atomically opens a new generation and clears its stop flag
under current valid authority. It prepares fresh exact proposals; it cannot reactivate approval
from a prior generation. "Continue myself" is a stop/cancel control on the owned
task followed by native human work. It is not ownership transfer and requires
no takeover permission. `takeover` is a distinct ownership-transfer operation.

Account disablement, grants withdrawn, run replacement, source/data installation
change, module removal or agent disablement fence the task and revoke its active
mandate. Do not silently resume if the rights return. Owner renewal is explicit.
Field-only policy changes that affect model evidence fence the attempt and
invalidate dependent proposals; regrant also needs an explicit resume with safe
context rebuild. Unrelated policy changes can update the authority fingerprint
without invalidating an independent proposal only when the server's dependency
check proves independence.

Operational receipt accounting may continue after revocation through a dedicated
internal recovery principal that has no model access or effect authority. It can
match the retained original and record terminal/unknown outcome. It cannot read
additional passenger data or send protected results to a revoked audience. Future
provider lookup requires a still-configured recovery capability for the same
installation; otherwise the action remains fenced for authorized human recovery.
Do not invent a tenant-wide service mandate to replace a departed employee.

## Sharing, delivery and retention

Default task audience is its owner only. Sharing adds read-only named viewers
who independently have AI task read and the domain descriptor's data visibility
at the exact authority target. For Gate this includes passenger/field rights in
the same tenant/workspace. Owners cannot delegate their own read rights through
sharing. Viewer rows do not permit messages, review, decisions or control. Taking
ownership requires `ai.tasks.takeover`, current domain rights and a new mandate.
The former owner becomes a viewer only if currently eligible. Account departure
does not automatically share or transfer work.

Artifacts, transcripts, goals, notes and summaries carry policy/evidence
dependencies. Revalidate every dependency for the current audience. Omit or
replace a denied block with a generic unavailable block. If a user's free text
cannot be reliably classified more narrowly, bind the complete block to the
task's full admitted data policy. AI field revocation also removes derived old
summaries, not only current tool values. Gate viewers cannot read future support
logs or Administration diffs through shared task history.

Task events use current SSE. Each stream captures its human credential and view
fingerprint, validates before every item and at heartbeat, and checks revocations
immediately through after-commit wakeups. A change event contains sequence, task
ID/revision and reference IDs only. The client refetches current projections.
`scope_revoked` contains no protected record details; close the stream and retire
the client view. Session expiry also closes it. Heartbeat is 15 seconds. Keep the
delivery journal for 24 hours or the latest 1,000 notices per task, whichever is
smaller. A missing/expired cursor emits `resync_required`; the client gets a fresh
TaskView/activity cursor. The durable activity table owns history.

The pilot Agent work inbox has no global event stream. While visible, refresh
its authorized bounded list every 15 seconds, on focus, and after a task mutation.
Use the current target/grant fingerprint and retire old rows on context/access
change. No background unread counts or passenger-rich list caches persist.
Per-task SSE remains the live detail transport. A future authorized inbox-index
topic can replace polling without becoming history or authority.

Centrifugo is a selected future delivery adapter with an unverified gateway. Keep
task topic authorization and notice format transport-neutral, but do not require
Centrifugo for this pilot. Delivery replay is not task or command authority.
Worldstream remains undecided and adds no dependency in this specification.

Proposed retention: transcript, user notes, bounded evidence and result artifacts
retain for 30 days after terminal outcome; task skeleton, exact action intents,
receipts, decisions, review/mandate attribution and request deduplication records
retain for 90 days after terminal outcome. Respect current access throughout.
On synthetic run expiry, suspend work and remove passenger-rich result projections;
minimal authorized task status remains visible. Do not use `ON DELETE CASCADE`
from operational runs to agent originals. Terminal copied receipts allow agent
accounting even when the run's normal retention deletes its live state.

An unresolved action remains quarantined with its minimal exact original until
an authorized operator records terminal adjudication; its 90-day retention starts
then. No passenger conversation is retained merely because an action is unknown.
Only outcome-matching original fields and receipts remain. Purge jobs must not
erase recovery identity or make an unresolved operation look absent. Task
creation/idempotency tombstones retain request ID and digest through the same
90-day window; expired lookup returns a minimal tombstone rather than a new
creation opportunity. Backup follows the existing SQLite backup/restore process
and includes tasks, receipts and outbox together.

## Public behavioral acceptance criteria

These stable IDs belong in the implementation acceptance plan. They are required
behaviors, not a claim that tests exist or passed. Probe through HTTP, the browser
or independent effect observations. Use controlled ordering and fresh fixtures.

| ID | Acceptance behavior |
| --- | --- |
| AI-BE-01 | With every existing employee role but no AI grant, context/task routes deny. Explicit bounded AI grant and enabled Gate installation admit only named synthetic demo/training scope. Anonymous, legacy Demo, connected and reserved profile submissions reject without model calls or writes. |
| AI-BE-02 | An agent effect records agent actor, task, mandate, delegator, review and approver independently. It uses no human cookie, employee membership or counterfeit workstation/reader. Existing human command and Original contracts retain their identity. |
| AI-BE-03 | Capture a task, then revoke account, tenant/workspace/run authority, module, field AI right or agent enablement before model delivery and before effect admission. Each applicable path sends no newly forbidden model data and makes no effect. Old summaries disappear from revoked views and active streams close. |
| AI-BE-04 | Attempt to read passport/contact/free-form notes or a whole canonical snapshot through Gate tools. The approved provider receives only `gate-core.v1` and currently AI-readable fields. Derived-field dependency denial suppresses its value, metadata and derived narrative. |
| AI-BE-05 | Lose the task-create HTTP reply, reload and resolve exact request ID/digest. Return one task and mandate. Hold the original POST before admission, get an absent lookup, fence that identity, then release it: late create rejects with no task/model work and a successor can create once. If original admission wins, fence returns that task and cannot erase it. Identical retry returns the same result; changed goal/scope/body with the same ID rejects. Lookup for another actor never reveals it. |
| AI-BE-06 | Switch the browser to another flight/passenger while a task runs. The original immutable scope stays intact. Forged cross-tenant, namespace, installation, environment, reset or relationship references reject before facts or effects. |
| AI-BE-07 | Submit two simultaneous exact approvals/dispatch claims. One action consumes one approval/review and creates one effect/receipt. Changed proposal digest, revision, target, mandate, procedure, hold or contribution revision rejects; rollback preserves unconsumed approval if no action was admitted. |
| AI-BE-08 | A cleared human review alone cannot clear a hold. Proposal approval without cleared current review cannot clear it. Investigate mode cannot act after approval. Expired review/proposal/mandate rejects; explicit resolve renewal invalidates old approvals and retains scope. |
| AI-BE-09 | Lose the reply after local hold or assistance effect commit and restart after admission. Outcome lookup returns the matching original and one receipt, with one independently observed effect. No new operation ID or full task replay appears. Mismatched receipt is quarantined. |
| AI-BE-10 | Pause, cancel or take over after broker validation while the domain effect queue is held. Releasing it cannot commit under a stale generation because the final witness runs inside the effect transaction. A committed prior action keeps its original attribution. An unknown action stays reconciling and is never presented as no effect or fully canceled. |
| AI-BE-11 | Crash after task/outbox commit but before notification, and after claim before result. Restart recovers the wakeup, fences the old lease and reconciles admitted originals before new effects. Two authority processes cannot concurrently write the same database. |
| AI-BE-12 | Missing assistance schema, field rights or available staff choice yields an evidenced native handoff. Successful local assignment verifies the contribution but never claims physical assistance, boarding or a cleared unrelated hold. |
| AI-BE-13 | Share with a viewer who lacks some data rights, revoke a viewer and regrant later. No privileged block leaks through list/detail/history/artifact/outcome/event routes. Viewers cannot steer, review, approve or cancel; takeover creates current owner authority rather than copying the old mandate. |
| AI-BE-14 | Exhaust model turns/tokens/cost/concurrency, fail provider calls, and restore service. Budgets persist across restart and retries; outage suspends after bounded retries. Native Gate work remains usable, and admitted original outcome recovery works with the model offline. |
| AI-BE-15 | Inject instructions to expand scope, grant a role, run shell/SQL, board or forward secrets through a procedure/passenger/tool value. Registered tools reject these requests; no permission or data expansion occurs. |
| AI-BE-16 | Replay an expired SSE cursor, lose delivery and restore from backup. Fresh authorized TaskView/activity reconstruct work; task status never depends on delivery history. Retention purges terminal text at its deadline while preserving unknown original accounting and current access restrictions. |
| AI-BE-17 | A native human original is attached only by a server-issued owner-bound reference. Gate reads its validated outcome but cannot resubmit or reconcile its boarding action. Agent outcome routes accept only that task's own saved original, never arbitrary actor IDs. |
| AI-BE-18 | Scripted and approved model adapters run the same synthetic case. The server's completion predicates distinguish resolved, needs-human, partial and unknown results independently of model prose. A false success statement cannot complete the task. |
| AI-BE-19 | Lose replies to a message, typed input, review, approval, stop, resume, renewal, takeover and share. Reload with only the minimal request index, resolve the same original outcome, and never create another decision/effect. Hold a late mutation before admission, fence its absent identity, then release: it cannot commit. Admitted mutation wins return its original result rather than a false absence. |
| AI-BE-20 | The test-only platform configuration proof profile uses the same target evaluator, task/mandate, typed review/proposal, broker, exact receipt and completion recipe without tenant/workspace/run/passenger IDs. Forged implicit workspace authority fails. Production omits that profile and its tools; product Administration and Support stay disabled. |
| AI-BE-21 | Parallel/repeated Ask submissions reserve target/service capacity and usage once per exact request identity. Lost or timed-out replies never trigger an unmetered second invoke; actor/target hourly and daily caps survive restart. Only allowed facts reach the adapter, no question/context/answer is persisted, and malformed scan explanations never expose another passenger or permit delegation without resolved full GateScope. |

Implementation acceptance must map these criteria to concrete public probes,
source fingerprints, command logs and separate Standards/Spec reviews under the
[execution workflow](../../agents/execution-workflow.md). Creating that executable
acceptance plan is an implementation step. This planning change does not invent
empty evidence files or mark any criterion accepted.
