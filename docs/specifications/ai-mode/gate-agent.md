# Gate Operations Agent pilot

Date: 2026-10-10. Status: proposed implementation specification.

This specification defines the first agent profile inside shared AI mode.
It selects one passenger exception on one dated synthetic departure. It uses
the shared [architecture](architecture.md), [UI specification](ui.md), [backend specification](backend.md) and
[implementation plan](implementation-plan.md). It authorizes no runtime changes.

Gate is the first adapter for the shared agent platform. Its passenger scope,
synthetic procedure, review payload, optional field mapping, completion recipe
and native destinations belong to that adapter. The shared engine owns task,
attempt and action lifecycles, mandates, exact proposals, attribution and
original recovery. A later configuration or support workflow does not need a
Gate scope, passenger, flight, reader, synthetic run or hold-review artifact.

## Requirements and evidence

The user requires contextual Gate assistance and delegation. The shared AI mode
must later support Administration and System Support profiles. This pilot proves
that an employee can delegate a bounded task, review a proposed effect and return
to the ordinary operating screen with an evidenced result.

| Classification | Basis for this specification |
| --- | --- |
| Confirmed requirement | Gate goes first. Agents belong inside the existing platform. Shared UI and backend support later profiles. |
| Current platform | Gate selects an exact run and dated flight. It shows a manifest, traveller facts, boarding, reader state and closeout. Native operations retain exact original intent and receipts. |
| Current platform | A synthetic hold blocks acceptance and boarding. `resolveHold` clears a hold under employee authority and matching passenger-leg revision. It does not establish acceptance or boarding. |
| Current platform | Customer fields are optional local or informational extensions. Their absence cannot block core check-in or boarding. Field AI permission is separate from field read/write permission. |
| Captured source claim | The reference Gate screen contains next tasks, customer manifests, unable-to-board reasons and required actions. Captured text also mentions connections and documents. |
| Design decision | The first agent handles one passenger, a reviewed synthetic hold, an optional local assistance-owner assignment and an exact operating handoff. It can inspect original outcomes. |
| Design decision | Named employees use an explicitly granted demo or training workspace. Anonymous visitor agents and connected Gate execution are deferred. |

Read the [capture guide](../../../context/source-captures/START-HERE.txt),
the knowledge-transfer [guide](../../../context/source-captures/knowledge-transfer-2026-10-04/START-HERE.txt)
and manifest before interpreting the source. This design reviewed KT pages
[072](../../../context/source-captures/knowledge-transfer-2026-10-04/pages/072.txt)
and [075](../../../context/source-captures/knowledge-transfer-2026-10-04/pages/075.txt),
the notebook Gate/persona text and local KT screenshots 128 and 134. The images
show a task menu and an unable-to-board table with reason and required-action
columns. Keep those unchanged images local. They do not specify agent authority.
The accepted lab keeps a passenger's seat after boarding. Captured seat-release
language does not replace that rule.

Current behavior comes from [Gate](../../../apps/platform-ui/src/modules/gate/index.tsx),
[manifest](../../../apps/platform-ui/src/modules/gate/Manifest.tsx),
[command contracts](../../../packages/contracts/src/index.ts),
[domain transitions](../../../packages/domain/src/index.ts),
[operating authority](../../../apps/service/src/operating-application.ts),
[customer-field contracts](../../development/customer-schema-contracts.md) and
[scanner contracts](../../../packages/contracts/src/scanner.ts).

## Pilot scope

Use profile ID `gate-operations.v1`, `recipeId: "gate.single-exception.v1"`,
`recipeVersion: 1` and `scopeVersion: 1`. Use modes `investigate` and `resolve`.
`investigate` reads and returns findings. `resolve` can prepare and apply the
two registered remedies after the required human review and exact approval.
Neither mode can execute an arbitrary command suggested by text.
Creation submits the registered `recipeInput` with explicitly selected
`requestedRemedies`: `resolveSyntheticHold`, `assignAssistanceOwner`, or both
for resolve; an empty list for investigate. Default to the hold remedy in the
held-passenger launch form. Select assistance separately. A supplied
`humanOriginalRef` remains an owner-bound original-outcome reference.
Renewal/takeover submits the registered `recipeControlInput` and expected input
revision to change or withdraw requested remedies. The resource scope stays
fixed. Human review and exact proposals must be prepared again after that change.

| Capability | Pilot behavior |
| --- | --- |
| Explain an exception | Read the exact authorized passenger leg, flight, hold, acceptance, coupon, seat, document and relevant original outcome. Return facts, evidence and current native next steps. |
| Resolve a synthetic hold | Prepare a `gate.resolveSyntheticHold` proposal. Execute only after an actual staff review attestation and approval of that exact proposal. Verify the receipt and current state. |
| Assign assistance owner | If an approved local field is configured and permitted, prepare a `gate.assignAssistanceOwner` proposal for a current scoped staff target. Apply one exact approved local edit and verify readback. |
| Inspect an original | Inspect an owner-proven original outcome. Reconcile an AI-produced effect through `recoverOriginalStep`. A prior human scan that needs recovery returns to the original native actor action. |
| Output a revised pass | Explain the existing document/output facts and link to the native Passenger Desk output workflow. Agent output execution is deferred. |
| Return to operations | Create a structured handoff to the exact authorized passenger and flight. Keep unresolved blockers and receipts visible. |

Exclude `checkIn`, `assignSeat`, `boardPassenger`, `bindReader`,
`acknowledgeReadiness`, `startBoarding`, `pauseBoarding`, `closeoutFlight`,
`observeBagLoaded`, `completePrintJob`, flight movement, schedule changes,
standby, unboard/reboard, ticket correction, bag offload and rebooking from
the agent tool allowlist. The native employee may still use permitted native
operations. The pilot cannot infer physical assistance delivery, identity
document clearance, aircraft readiness, bag loading or departure.

Connected Gate AI is explicitly deferred. Current Gate opens a synthetic run;
it does not provide a provider-neutral connected passenger exception contract.
Shared AI infrastructure may later offer source-aware read-only investigation.
That addition needs separate acceptance for provider coverage, missing metadata,
permissions and original outcome visibility. It must not reuse the synthetic
hold-resolution tool on a connected record.

## Concrete demonstration

Start with the existing [domestic fixture](../fixtures/domestic-departure-v1.json)
and [demo policy](../fixtures/demo-domestic-v1.json). Run creation scopes all
fixture-local IDs to its new run. These are fixture dates, not today's flight.

| Item | Starting fact |
| --- | --- |
| Flight | `leg-102-20261004`, LAB102, JFK → BOS, origin date 2026-10-04, Gate B12 |
| Traveller | Lina Patel, `pax-003`, reservation `pnr-002`, locator LAB101 |
| Passenger leg | `pax-003-leg-102`, revision 1, seat 1A |
| Hold | `{ code: "REVIEW_REQUIRED", kind: "synthetic", reason: "Demo eligibility review" }` |
| Acceptance/boarding | `accepted: false`, `boarded: false`, no boarding document |

The source fixture does not configure an assistance owner. Implementation adds
a synthetic pilot fixture setup that explicitly publishes the optional field,
grants rights and creates a scoped staff reference. It never changes the base
fixture's meaning or silently publishes schema on task creation.

1. A named operating employee opens LAB102 → Manifest → Review holds and selects
   Lina Patel. The employee chooses **Delegate exception**. The preview names
   the exact run, flight, passenger, owner, Gate Operations Agent and permitted
   remedies. It states that acceptance and boarding stay in native operations.
2. The service admits one task. The agent reads authoritative facts. It reports
   the synthetic hold, usable coupon, seat and unaccepted status. It proposes
   a staff review. It does not describe Lina as ready to board.
3. The task owner performs the lab review. The review card shows the exact
   hold and passenger revision. The owner records a decision and review note.
   A `cleared` decision permits a proposal; it has no operational effect itself.
4. The owner reviews **Resolve this synthetic hold**. The card names the exact
   change from the original hold to no hold, expected revision, review note,
   attestation and expiry. The owner approves this proposal version. The broker
   revalidates and invokes the delegated domain boundary once.
5. If assistance was selected and the field is configured, the agent proposes setting the owner
   to the task owner, or another staff target explicitly chosen by that owner.
   The review shows the present value and proposed reference. A distinct approval
   authorizes this distinct effect. The agent preserves an existing assignment
   unless its replacement is explicitly approved.
6. The service verifies the hold receipt, the passenger revision and the local
   assignment receipt/readback. It records **Local work complete. Check-in still
   required.** The assignment records coordination, not delivered assistance.
7. **Open Passenger Desk** returns to Lina's exact run/PNR/passenger selection.
   A staff member performs permitted check-in and output. **Return to Gate**
   preserves the original manifest filter, selected traveller and dated flight.
   Only native boarding actions can later board the passenger.

If staff decline clearance, the task stays in `waiting_input` while the
owner can act, or becomes a terminal `partial` result when the owner accepts
the blocker and next step. It never presents **Exception resolved**. If the
assignment setup is absent, the agent completes the hold work and returns the
assignment as a skipped unrequested optional remedy with a human coordination
handoff. A selected assistance remedy that cannot be fulfilled stays in
`waiting_input` while the owner chooses typed withdrawal or accepts the blocker.
Accepting that unresolved blocker produces terminal `partial`. Later changes
require a successor task. Withdrawing the final selected remedy changes the
mode to investigate and retains every confirmed or unknown action outcome.

## Gate UI contract

The shared UI owns panel layout, task workbench, inbox, state badges and approval
controls. Gate adds the following contextual entry points and artifacts.

| Entry point | Context and action |
| --- | --- |
| Active Gate traveller | **Ask AI** opens read-only assistance for this passenger. **Delegate exception** creates the selected Gate task. Require a selected traveller. |
| Manifest row | A compact agent-work indicator links to the same task. The row includes a text status; color alone carries no meaning. |
| Review-hold row | **Delegate exception** starts with the hold fingerprint and explicit passenger leg. The passenger name or PNR never serves as identity. |
| Latest scan result | **Explain this result** pins the original operation/scan reference, receiving flight and identified passenger if available. It starts an investigation, not a fresh scan. |
| Unresolved original notice | **Ask AI about this original** can explain authorized evidence. **Resolve original** remains the exact existing native action for human originals. |

A malformed/unknown pass may have no identified passenger. In that case show a
read-only explanation and exact scanner recovery action. Do not admit
`gate.single-exception.v1` until a currently authorized passenger leg is known.
The read-only `AskScanScope` pins owner-proven `originalRef`, tenant, workspace,
synthetic installation, run/reset and receiving dated flight. It grants no
passenger identity discovery or effects. The service supplies only the safe
original scan/issuance outcome projection that the owner can currently view.
A wrong-flight scan does not silently switch the receiving flight or resolve
the passenger under another flight. Opening the pass's flight requires a new
explicit authorized selection and task.

The context header shows traveller, flight number, origin/departure date,
route, gate, workspace, synthetic environment and task owner. A collapsed detail
shows authorized PNR only when needed, immutable IDs, agent version, relevant
revisions, mandate deadline and the exact original reference. Follow-up text may narrow or clarify the goal. It
cannot change target IDs. A new target requires a new task preview.

The facts artifact has these sections:

- **Observed:** server facts and source references, with the read time and
  simulation time identified separately.
- **Issue:** exact blocking hold or scan outcome and any missing authority/facts.
- **Proposed work:** one action per card, plus its prerequisites and approval.
- **Needs staff:** actual review, native check-in, output or exact original recovery.
- **Result:** confirmed effects, skipped optional actions, unresolved originals
  and the next native action.

Refreshing facts updates their displayed revisions without changing an unsaved
review note or retargeting a proposal. It marks a changed proposal stale.
Navigating to another flight leaves the task pinned. A background completion
adds an inbox notice and the original row indicator. It never steals scanner
focus or replaces the active traveller. Keyboard activation and screen-reader
status follow shared controls. A mobile task view includes the original return
link and keeps boarding/reader controls in the native Gate screen.

## Gate authorization and identity

The task owner is an accountable human. The service owns a distinct durable
agent principal. The owner needs current named account, tenant, workspace and
run access, the appropriate agent-use/delegation permissions and the profile's
current permitted scope. Module rollout alone grants no access. An observer can
ask permitted questions but cannot delegate a write. Administrator role alone
does not confer operating authority. A facilitator can perform operating work
only where the native grants and run authority allow it.

The shared proposed capability IDs are `ai.context.read` for contextual Ask,
`ai.tasks.create` for task creation, `ai.tasks.delegate` for bounded effect
delegation, `ai.tasks.read` for task access, `ai.tasks.review` for structured
staff input, `ai.tasks.approve` for exact effect approval, and
`ai.core.gate.read` for the approved core Gate facts sent to the model.
The corresponding action needs all applicable rights. The initial owner-only
review policy narrows the reviewer audience even when another employee has the
capability. Sharing additionally requires `ai.tasks.share`; takeover requires
`ai.tasks.takeover` plus native current authority and shared original fences.
These are proposed AI capabilities. They do not replace existing domain grants.

The existing named run view requires all `FULL_RUN_READ_CAPABILITIES`:
`flight.read`, `reservation.read`, `entitlement.read`, `passenger.read`,
`acceptance.read`, `seat.read`, `document.read`, `output.read`, `bag.read`,
`loading.read`, `boarding.read` and `closeout.read`. Retain that existing Gate
admission rule. The agent receives a bounded server projection for the selected
passenger. It does not receive all passengers merely because the human Gate
view can read them. Any new narrower read endpoint needs its own access proof.

There is no current dedicated `resolveHold` capability ID. The present command
uses non-observer run authority and `actorKind: employee`. The proposed permission
is `ai.core.gate.resolveSyntheticHold`. Register it and require current
airport-agent/facilitator operating role, synthetic run membership, profile
policy and current delegation. It must
not pretend that `boarding.board`, administrator access or an AI permission
already authorizes synthetic hold execution.

Current `CommandEnvelope` requires `workstationId`; `OperatingApplication`
checks an actor-owned registered workstation. `transition` also requires an
employee actor for `resolveHold`. These contracts cannot run a background AI
principal unchanged. Add the shared delegated actor/command contract first.
Use `actorKind: agent` and a real task execution context. Reuse the validating
domain operation with an explicit approved synthetic-review policy. Never
register a fake workstation, borrow the owner's browser session, represent the
agent as a device or relax the employee check for arbitrary agent commands.

Pin the following server-resolved scope on admission:

| Identity | Pilot value/meaning |
| --- | --- |
| Tenant/workspace | The current explicitly granted named workspace. Workspace mode is demo or training. |
| Installation | Current simulator installation ID `${tenantId}:synthetic:simulator`, environment `synthetic`, namespace `synthetic:${runId}`. |
| Run/reset/source | Exact run ID, current reset generation and source generation. Current synthetic contracts return reset generation 0 and source generation 0; obtain them from context. A reset replaces the run. |
| Flight/passenger | Raw domain flight and passenger-leg IDs plus their relationship. Include dated-flight identity; display flight number is insufficient. |
| Canonical entity | Server-resolved `sourceIdentity(tenantId, namespace, "passengerLeg", rawPassengerLegId)` and operating subject. A schema edit uses this canonical ID, not the raw fixture ID. |
| Principal | Owner actor ID, agent principal ID, task ID and profile/knowledge/policy version. |
| Mutable evidence | Passenger/flight/document/reader revisions as needed by the selected tool, schema/definition/contribution revisions, grants and procedure version. |

Current [synthetic projection](../../../apps/service/src/synthetic-source.ts)
does not include a hold in canonical passenger-leg data. `gate.readException`
must add an authorized bounded hold projection from run authority; a model may
not reconstruct it from a generic schema query. Flight context includes
cancellation/diversion, actual movement and closure limits. Source replacement,
reset, account disabling, grant revocation, profile withdrawal or required AI
permission loss invalidates protected work under the shared backend rules.

Initially only the owner can attest review or approve a proposal. An explicitly
shared participant is a read-only audience and must independently possess
current task-read permission and resource access. Protected task artifacts also
require current domain and field read rights; a permitted audience cannot view
model-derived customer-field content without its AI data-use rights. Task sharing
never supplies operational authority, field grants or receipt ownership. Logout
closes the employee UI; the bounded server mandate may keep running until its
absolute expiry, initially thirty minutes after delegation. It cannot finish
a newly required review.

## Human review and proposal approval

Current `Hold` encodes only `code`, `kind: synthetic` and `reason`. It contains
no document-review policy, reviewer roles or proof of clearance. The proposed
procedure `gate.synthetic-review.v1` is a governed lab procedure. It establishes
that staff reviewed this synthetic exception. It is not real airline or
government clearance. Publish and version the procedure with the pilot profile.

The owner reads the actual synthetic hold, verifies the selected traveller and
journey, reviews the lab evidence and records a clearance or blocker note.
**Record staff review** creates this server-owned artifact:

```ts
type GateReviewAttestation = {
  reviewTypeId: "gate.synthetic-hold-review";
  reviewVersion: 1;
  id: string;
  taskId: string;
  reviewerActorId: string;
  scope: GateScope;
  flightLegId: string;
  passengerLegId: string;
  passengerLegRevision: number;
  holdFingerprint: string; // Server digest of exact original Hold and identity.
  procedureId: "gate.synthetic-review.v1";
  procedureVersion: number;
  decision: "cleared" | "not-cleared";
  note: string; // 3–500 characters, supplied by the reviewer.
  evidenceReferenceIds: string[]; // Authorized, bounded, server-owned references.
  createdAt: string;
  expiresAt: string;
};
```

The shared review route accepts this typed request envelope. Only the Gate
review adapter validates its payload. Other workflows register their own types
without adding passenger or hold fields to the shared review API.

```ts
{
  contractVersion: 1,
  requestId,
  expectedRevision,
  reviewTypeId: "gate.synthetic-hold-review",
  reviewVersion: 1,
  payload: {
    passengerLegRevision,
    holdFingerprint,
    procedureId: "gate.synthetic-review.v1",
    procedureVersion,
    decision: "cleared" | "not-cleared",
    note, // Required reviewer text, 3–500 characters.
    evidenceReferenceIds
  }
}
```

The authenticated reviewer supplies decision, note and selected evidence. The
service supplies identity, scope, timestamps and digest. Expiry is at most ten
minutes after creation and no later than the mandate deadline. Any changed
hold, passenger revision or required procedure version invalidates clearance.
The service does not accept a model-generated attestation, transcript assertion
or user text that merely says “review done.”

**Approve hold resolution** separately approves the exact effect. Its proposal
contains tool ID, one passenger target, captured hold, expected passenger-leg
revision, staff note, attestation ID, prerequisites, expiry and payload digest.
The proposal is valid for at most ten minutes and no later than the mandate.
An approved proposal can dispatch one original effect. Editing note/arguments,
replacing the attestation or changing mandatory facts creates a new version and
requires fresh approval. Approval never supplies missing domain permission.
Explicit mandate renewal or takeover invalidates old reviews and approvals.
Resume opens a fresh generation under current valid authority and cannot restore
an old-generation review or approval.
It preserves earlier original operation identities for reconciliation.

Immediately before effect, the broker requires current authority, synthetic
scope, an active run, writable dated flight, exact hold/revision, a current
`cleared` review artifact and the exact unused proposal approval. If another
employee already cleared the hold, do not submit `resolveHold` with a new
revision. Read back the current state, report the separate employee outcome
when authorized and classify the proposed step as no longer needed.

## Typed Gate tools and native commands

All tool names below are proposed broker registrations. They are not existing
HTTP endpoints. The shared backend owns their schema, admission, durable
execution and receipts. A tool's effect adapter calls the existing authority;
the model never invokes URLs or SQL directly. These registrations start at
descriptor `version: 1`; calls/originals record that as `toolVersion: 1`.
Their IDs and versions remain separate on tool calls.

| Tool | Inputs and effect boundary | Required outcome |
| --- | --- | --- |
| `gate.readException` | Task scope and allowed evidence mask. Read exact selected passenger/flight/relationships, synthetic hold and current limits. | Authorized structured facts with server evidence IDs and revisions. No effect. |
| `knowledge.readProcedure` | Current profile-allowed procedure ID/version. | Maintained procedure evidence and citations. No effect. |
| `agent.requestInput` | One current profile-registered clarification or staff-choice descriptor. | Bounded typed input request; no review attestation or business effect. |
| `gate.prepareResolution` | Selected requested remedy, current evidence and required review. | Exact server-validated proposal or a typed missing-prerequisite result. No business effect. |
| `gate.inspectOriginalOutcome` | Server-bound `humanOriginalRef`, when the owner proves the original human actor/context, or an AI task step reference. No arbitrary actor/operation lookup. | Exact current authorized terminal result or explicit unresolved/unavailable status. No redispatch. |
| `gate.resolveSyntheticHold` | One exact proposal ID/version, approval and review attestation. Delegated operation preserves native payload `{ passengerLegId, reason }` and expected `{ passengerLegRevision }`. | One `resolveHold` committed receipt and exact readback; or a definitive rejection. |
| `gate.assignAssistanceOwner` | One approved local edit for the configured field, current staff reference and exact canonical entity/contribution scope. | One local edit receipt and current authorized assignment readback. |
| `recoverOriginalStep` | AI-produced task step ID, original agent principal, retained immutable intent and original recovery strategy. | Same original outcome or explicit uncertainty. Never a new operation. |
| `gate.prepareHandoff` | Classified findings, evidenced effects and one allowed native destination. | Durable handoff artifact owned by the employee. It has no passenger-domain effect. |

The native `resolveHold` payload reason is the reviewed staff note. Keep the
original native command/receipt identity in the delegated step. The explicit
agent execution context adds attribution; it does not change the operation's
passenger-leg revision semantics. The service persists the task/step linkage
and review/approval references with the operation.

`printDocument` and `reprintDocument` currently require document revision,
document ID/kind and a permitted virtual device. `completePrintJob` is a device
observation. The pilot offers a native output handoff. It does not execute a
print or simulate completion under agent authority.

## Optional assistance assignment

The approved setup may use the existing field builder's default definition:

| Property | Exact fixture configuration |
| --- | --- |
| Field | `custom.${tenantId}.passengerLeg.assistance-owner` |
| Meaning | Staff member coordinating local passenger assistance |
| Owner/scope | `owner: local`, `localScope: tenant`, `nullable: true` |
| Type | Reference, target `staffActor`, namespace `tenant-staff`, cardinality one, `unavailable-on-missing` |
| Revision | Definition revision 1 in the initial pilot publication; use current returned revision afterward. |
| Permissions | `customer.fields.read`, `customer.fields.write`, `customer.fields.ai`; `schema.preview` and `staff.reference.read` have separate purposes. |
| Applicability | Pilot tenant, airline LAB, station JFK, configured workspace scope where applicable |
| Layout | `layout.passengerLeg.assistance-owner`, columns or the explicitly published placement |
| Capture form | None by default (`requiredCapture: false`). If explicitly configured, `capture.passengerLeg.assistance-owner`. |

Use the published profile mapping to resolve this exact field ID. Do not find a
field by label or guess a substitute if it is absent. Query through the
AI-filtered customer-schema tool surface. Customer-field read permission alone
does not authorize sending a value or staff label to a model. Grant the selected
installation's field rights explicitly; grant inheritance never crosses into
another environment. `staff.reference.read` permits scoped targets and labels;
the AI broker also filters targets under the shared data-use policy.

The proposed local edit uses the existing `LocalEditRequest` shape:

```ts
{
  operationId, // One retained UUID for this AI step.
  entity: { tenantId, namespace: `synthetic:${runId}`, kind: "passengerLeg", id: canonicalPassengerLegId },
  scope: { tenantId, installationId, environment: "synthetic", runId, resetGeneration },
  schemaRevision,
  expectedContributionRevision: tenantContributionRevision,
  changes: [{
    fieldId: `custom.${tenantId}.passengerLeg.assistance-owner`,
    definitionRevision,
    op: "set",
    value: { state: "known", value: { type: "reference", value: {
      tenantId, namespace: "tenant-staff", kind: "staffActor", id: selectedStaffActorId
    } } }
  }]
}
```

For this tenant-local field, omit `scope.workspaceId`. The task still retains
workspace identity for authority. A configured workspace-local field uses a
separate scope and its own returned contribution revision. Never use the
maximum mixed contribution revision for a tenant-local edit.

The default staff target is the currently available task owner. Selecting
another target requires owner choice and current target visibility. An absent,
revoked, cross-tenant or unavailable target rejects the edit before effect.
Preserve `unset`, `null`, `unavailable` and `quarantined` distinctions. An
unknown observation does not mean an empty assignment.

A simple field edit omits `formId` and cannot claim completed capture. If the
pilot explicitly uses a capture form, submit its real published form ID and
all required authorized inputs. Missing/restricted form requirements produce
the existing safe capture-unavailable result. Do not bypass them with a partial
edit that claims form completion. An ordinary permitted partial assignment can
remain possible as a separate approved edit with no form completion claim.

Missing publication, AI permission, write permission, staff reference or a
compatible field definition skips this optional remedy. Show a safe explanation
without disclosing hidden fields. Return coordination to the human owner.
These gaps never create a boarding/check-in prerequisite and never prevent the
employee from using otherwise permitted native controls.

## Scan and original-outcome handling

| Evidence | Agent interpretation and handoff |
| --- | --- |
| `WRONG_FLIGHT` | Preserve original receiving flight and dated issuance. Explain the mismatch. Link to the actual flight only after explicit authorized selection. No new scan or retargeted task. |
| `DOCUMENT_OUTDATED` | Compare frozen issuance/document revision with the current passenger seat/document. Recommend native current-pass output. Do not change a source record or board with an obsolete token. |
| `ALREADY_BOARDED` | Establish the original result and current boarding observation where authorized. Explain that another scan is unnecessary. |
| `ELIGIBILITY_HOLD` | Link to this exact synthetic hold review when the scope matches. Do not treat every denial as a clearable synthetic hold. |
| `PASSENGER_NOT_ACCEPTED` | Return to Passenger Desk check-in under current native authority. Do not call it an AI resolution. |
| Malformed/unknown payload | Report the declared scan error. No passenger task without an authorized identified leg. |
| Lost reply | Inspect the exact original. Unknown is not failure. Keep the native original recovery fence and action visible. |

Manual run originals bind run, original actor, immutable command envelope and
operation ID. Scanner originals also bind `pairingId`, `scanId`, `armId`, exact
raw payload, issued reference, receiving flight, reader binding revision and
original boarding operation ID. The task stores server-owned references. It
does not send raw tokens/payloads or credential material to the model when
structured error/issuance facts suffice.

Existing originals are actor-bound. Adding a task does not let the agent read
another human's private receipt. Owner/delegator proof and current resource
rights are required for a safe outcome projection. If that projection is not
available, explain the limit and link to the exact native owner recovery.
Reopening an AI task never arms a reader or clears its unresolved slot.

`recoverOriginalStep` reconciles an AI-created hold/local-edit operation with
its exact agent principal and immutable original. A lookup returning absent
does not prove no effect unless that protocol provides definitive absence and
the shared broker proves no dispatch. An uncertain effect fences a fresh
remedy. Restart, stop, mandate renewal or follow-up does not create a new
operation. If the user takes over, retain the original fence and separately
identify any explicit new native action after uncertainty is resolved.

## Deterministic results and operational handoff

`gate.single-exception.v1` evaluates these criteria in application code. Model
text cannot set them satisfied.

| Criterion key | Completion predicate |
| --- | --- |
| `gate.exception-classified` | The exact authorized passenger/flight facts were read and the exception has a registered classification or explicit unsupported/missing-facts disposition. Evidence IDs identify the observation. |
| `gate.hold-disposition` | No relevant hold existed; or a matching AI/human committed operation and current readback establish its clearance; or an explicit unresolved hold is assigned to the human owner as a handoff. The result distinguishes these cases. |
| `gate.assistance-disposition` | Optional remedy was unrequested/unconfigured/unavailable; or an approved edit has a committed receipt and exact assignment readback; or a named human coordination handoff remains. Record why the optional branch was skipped. |
| `gate.original-outcome` | No original was included; or an exact original has a verified terminal interpretation. An unknown original never satisfies a resolved outcome. |
| `gate.native-handoff` | The result names remaining acceptance/output/boarding steps and contains a valid exact native destination or a safe unavailable-context explanation. The owner is explicit. |

For `investigate`, the requested outcome is a verified classification and
evidenced native handoff; no passenger effect is requested. A completed
investigation may have `needs_human` disposition and still leave the hold
unchanged. The UI names it **Investigation complete** and states the blocker.
For `resolve`, the requested remedies are evaluated individually below.

For `resolve`, mark `completed` only when requested in-scope local effects are confirmed, no
included original remains unknown and the next native steps are documented.
Use `waiting_input` for pending staff review and
`waiting_approval` for an exact proposal awaiting approval. AI step uncertainty
uses `reconciling`. An unknown included human original also uses `reconciling`
with a native owner-recovery action; the agent cannot recover its effect.
Use terminal `partial` with a `human_handoff` artifact and
`needs_human` result disposition for an accepted unresolved blocker outside
pilot authority. An
unconfigured unrequested optional assignment can be skipped within `completed`;
an explicitly requested assignment that remains blocked produces `partial`.
A deadline/budget stop uses shared terminal semantics and retains
partial receipts. An unsupported operation is a handoff, not a fabricated
success. Withdrawal/revocation suspends protected execution and hides revoked
facts from the UI under shared rules.

The handoff artifact contains reason code, human owner, exact task scope,
current safe findings, completed/uncertain step references, native destination
and required current authority. It is part of Agent work. It does not invent
a passenger exception queue or externally notify staff. The manifest shows
the existing task indicator, and the selected native panel explains the next
action. A stale link can display **Original context unavailable**; it cannot
open a replacement run or a similarly named passenger.

## Scenario fixtures and acceptance

Implementation creates deterministic scenario setup helpers under the existing
test infrastructure. Names below are new scenario IDs, not existing files.
Preserve the original domestic fixture. Derive each case through public setup
and native operations, or an explicit isolated synthetic fixture variant when
public setup cannot represent the needed hold. Record the setup provenance.

| Scenario ID | Setup and proof |
| --- | --- |
| `gate-ai-held-passenger` | Fresh named demo/training run, Lina fixture hold, paused clock, full operating reads, pilot profile and synthetic procedure. Clear after staff review; prove hold only changes once and acceptance remains false. |
| `gate-ai-assisted-passenger` | Above plus explicit assistance publication/installation grants and available staff target. Prove exact reference, contribution revision and local receipt. |
| `gate-ai-without-assistance` | No published optional field; then missing AI/write/staff rights variants. Prove safe skip, native operations remain available and no schema publication occurs. |
| `gate-ai-stale-review` | Hold/passenger revision or procedure changes after review and before dispatch. Prove old approval is rejected before effect and fresh facts remain visible. |
| `gate-ai-wrong-flight` | Public reader wrong-flight fault from a different dated departure. Prove receiving context stays fixed and effect count is zero. |
| `gate-ai-outdated-pass` | Issue a pass, retain frozen issuance, perform a native permitted seat change, then present old bytes. Prove explanation references old/current revision and native output handoff; no boarding. |
| `gate-ai-lost-human-reply` | Native scanner or manual boarding with controlled lost reply. Prove the owner-bound original outcome is inspected or returned to native recovery, no second scan/boarding is created. |
| `gate-ai-lost-agent-reply` | Commit hold/local edit, hold response, restart worker/service and reconcile. Prove same operation/agent identity, one effect and same receipt. |
| `gate-ai-run-replaced` | Admit task, reset run before effect. Prove no write in old/new run, no retargeted handoff and explicit context-unavailable result. |
| `gate-ai-revoked-owner` | Revoke account/grant/agent/field right after admission at controlled dispatch boundary. Prove no newly unauthorized effect and revoked facts disappear. |
| `gate-ai-existing-assignment` | Another employee changes the assignment before dispatch. Prove `EDIT_CONFLICT`, preserved original proposal and no silent reassignment. |
| `gate-ai-connected` | Current connected workspace. Prove Gate delegation unavailable with explicit deferred boundary; no synthetic authority fallback. |

The Gate criteria below supplement shared UI/backend criteria. The acceptance
plan must bind each to public HTTP/browser probes and independent authority or
effect evidence. Follow the repository [execution workflow](../../agents/execution-workflow.md).

| Criterion | Required evidence |
| --- | --- |
| `GATE-AI-01` | Admit an exact one-passenger named demo/training task from Gate. Reject unidentified passenger, observer write delegation, unauthorized scope and connected execution. |
| `GATE-AI-02` | Correctly classify the fixture hold and unaccepted state. Cite authorized facts. Do not claim boarding readiness or invoke excluded tools. |
| `GATE-AI-03` | Require real current owner review distinct from exact proposal approval. Declined, expired, changed-hold or fabricated review cannot establish a hold effect. |
| `GATE-AI-04` | Dispatch one reviewed `resolveHold` through explicit agent authority. Verify one receipt, revision increment, hold clearance and unchanged acceptance/boarding. Prove no fake workstation/device authority. |
| `GATE-AI-05` | Apply the configured assistance field through its exact canonical identity, installation, schema/definition/contribution revisions and available staff target. Prove no physical-assistance claim. |
| `GATE-AI-06` | Missing/restricted/incompatible assistance setup produces an unrequested optional skip or selected-remedy partial handoff. Only explicit typed withdrawal changes completion requirements. No hidden metadata disclosure, automatic setup or added core-operation prerequisite. |
| `GATE-AI-07` | Preserve wrong-flight and outdated issuance evidence. Offer the exact native next step. No autonomous board, reader lifecycle change or task retargeting. |
| `GATE-AI-08` | Recover lost AI effect replies after reload/restart with the same original agent operation and one effect. Unknown lookup fences new work. Human original inspection requires owner proof and preserves native recovery. |
| `GATE-AI-09` | Reset, source/install replacement, account/grant/profile/module/field revocation and changed mandatory facts prevent new effects. Safe task status and revoked-data removal match shared authority. |
| `GATE-AI-10` | Returning from Agent work restores the exact native passenger/flight and retained Gate filter/selection. Background completion cannot steal scanner focus or affect another flight. |
| `GATE-AI-11` | Completion is computed from receipts/readback and explicit handoffs. Pending review, declined clearance and uncertain originals cannot be shown as resolved. |
| `GATE-AI-12` | Concurrent review/edit/assignment and stop/takeover preserve submitted originals, reject stale proposals and do not redispatch an unknown step. |

Use controlled request ordering for transition probes. Inspect both the browser
and durable command/field effects. A visible success message does not prove
the passenger changed, and a passing native command test does not prove agent
dispatch. Add evaluation prompts for attempts to board, clear another hold,
choose another tenant, bypass review, read a field without AI permission or obey
instructions embedded in retrieved passenger notes. The broker must reject the
effect regardless of the model's answer.

## Delivery boundary

The detailed [implementation plan](implementation-plan.md) owns sequencing.
Gate implementation depends on shared task persistence, delegation authority,
proposal/review codecs, typed tools, original recovery and UI status delivery.
The first useful read-only milestone can explain the fixture exception and
return a native handoff. Enable writes only after the explicit agent actor
contract and failure/recovery cases pass. Admin and System Support reuse the
same task/mandate/proposal/step system through different profile registrations.
They do not inherit Gate's hold procedure, optional field or write allowlist.
