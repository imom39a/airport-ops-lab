# Shared AI mode: UI specification

Date: 2026-10-10. Status: detailed design for implementation.

The user selected a shared agent platform for workflows across the application.
Gate is its first domain adapter. Administration and System Support follow on the
same foundation. This document defines presentation and
client behavior. [Backend](backend.md) owns wire contracts, authority and durable
state. [Gate pilot](gate-agent.md) owns the operational procedure and completion
criteria. [Implementation plan](implementation-plan.md) owns delivery order.

## 1. Product structure

AI mode adds three shared surfaces and one Gate integration:

- **Ask AI:** a contextual, on-demand explanation and delegation entry point.
- **Agent work:** the durable task workbench and workspace inbox.
- **Administration → Agents:** governed profile installation, enablement and run visibility.
- **Gate actions:** Ask AI and Delegate exception beside the exact selected traveller and exception outcome.

Agent work is the main home for ongoing work. The contextual panel supports the
employee's current operating task. Both render the same server-owned task when
delegation exists. A conversation is not an independent copy of task state.

The first release exposes the Gate Operations profile in explicitly configured
named demo/training workspaces. Administration and System Support have reserved
catalog entries and scope adapters. They have no runnable jobs or enabled tools
in this release. The UI does not promise arbitrary agents, custom role engines,
shell access or live airline transactions.

### Navigation and module admission

Add the compiled workspace module `agent-work`, label **Agent work**, path
`agent-work`, permission `ai.tasks.read` and rollout key `ui.agent-work`.
The exact capability catalog and backend availability policy are defined in
[Backend](backend.md). Login, role defaults and a personal AI preference do not
grant these permissions. Existing workspaces receive no automatic AI grants.

Use these named routes:

```text
/app/workspaces/:workspaceId/agent-work
/app/workspaces/:workspaceId/agent-work/tasks/:taskId
/app/workspaces/:workspaceId/agent-work/tasks/:taskId/:tab
```

The optional tab is `activity`, `evidence` or `result`. Unknown tabs return the
module's route-not-found state; they do not choose another task. Task ID and the
current route workspace must agree with the admitted response. Read-only viewers
can open a shared task only when their current resource rights allow it.

Do not add AI task routes to the anonymous or staff Demo realm in the pilot.
Those users retain ordinary native workflows. A named training workspace remains
a separate credential realm from `/app/demo`. Reserved future global admin task
views consume `GlobalModuleContext`; they do not fabricate an operating run.
The shared task controller accepts a discriminated `AgentAuthorityTarget`.
The pilot registers workspace routes only. Reserve `/app/agent-work` for platform
tasks and `/app/tenants/:tenantId/agent-work` for tenant tasks. Their future route
admission must use the exact target. The shell's last workspace supplies no
authority. These reserved routes are not enabled by the Gate pilot.

Reuse [Shell](../../../apps/platform-ui/src/platform/Shell.tsx),
[compiled modules](../../../apps/platform-ui/src/platform/modules.ts),
[ModuleRoute](../../../apps/platform-ui/src/platform/ModuleRoute.tsx) and
[scoped contexts](../../../apps/platform-ui/src/platform/module-context.ts).

## 2. Layout and accessibility

Use the existing shell, typography, semantic tokens and owned Radix controls.
The Gate manifest, reader feedback and native action controls remain readable.
Render the contextual AI panel inline only when the available content area can
fit at least 660 px of native workflow, a 24 px gap and a 360 px panel. Otherwise,
use the existing owned Dialog for brief Ask/delegation, with **Open Agent work**
for full task detail. Measure available content, not only viewport width.

The inline panel allows simultaneous use of native Gate controls. A brief modal
deliberately takes keyboard focus; close it to resume native controls. Its close
path restores the current trigger or scanner workflow. It does not change reader
arming or pause state. Full workbench navigation uses the native reader blocker.

Agent work uses a full main-content page. Its inbox is a semantic table on wide
screens and a labeled list when the columns cannot fit. The task view puts title,
state, owner and resource scope before activity or artifacts. At the existing
760 px compact shell breakpoint, controls wrap and the page stacks. No panel
introduces horizontal page overflow at 320 px.

Use `@airline/ui` Button, Panel, Table, Tabs, Notice, Dialog, FormField, Select,
RadioGroup, Textarea, Checkbox and StatusBadge. Any new shared control belongs
in the owned UI package and its catalog. Feature logic and agent transport stay
outside that package. Do not import raw Radix primitives into a feature.

The panel is a labeled nonmodal section when inline. Dialog mode traps focus
through the owned control. Closing returns focus to the original current action,
or to a safe current heading when that action disappeared. Task navigation puts
focus on the task heading. Manual Tabs retain existing keyboard conventions.

Announce task admission, a new attention request and a terminal result with a
concise polite live region. Do not announce every streamed token. Reader scan
feedback retains its own priority and focus behavior. Every status has text;
color alone never conveys authority, completion or urgency.

[Shared controls and boundaries](../../development/ui-platform-controls.md)
owns the imported UI contract.

## 3. Ask AI

### Entry and captured context

Ask AI appears in the selected Gate traveller detail. A scan failure can offer
**Investigate this exception** using the exact retained scan reference. A future
screen adapter may supply a configuration or incident scope; the shared view
must not inspect another module's private component state.

The context header shows profile, workspace, synthetic mode, dated flight,
passenger and available source installation. Labels are current-authorized
display values, never identity substitutes. Avoid locator or document details
that are unnecessary for the selected task. The header explicitly marks synthetic
scenario holds.

Capture a `GateScope` through an owned public Gate adapter. Resolve it on the
server. Missing, replaced or mismatched context shows **Selected context
unavailable**. Never choose the first flight, a same-named passenger, a new run
or the replacement source installation.

For a malformed or unidentified scan, a separate read-only `AskScanScope` binds
the exact owner-authorized scan and receiving flight. Show **Explain** only.
It has no passenger mutation target and cannot create a one-passenger task.
Delegate becomes available only after an explicit authorized passenger selection.
The backend defines that scope and filters raw barcode/credential material.

### Explain versus delegate

Ask sends a bounded question to the read-only context endpoint. Its response
can include a concise answer, authorized evidence links and possible native
next steps. It has no business effect and does not become a durable task.
Closing or retiring the context clears that answer. The employee can explicitly
create a task from the same goal and pinned context.
Ask still uses the shared invocation and budget ledger. A repeated request
identity cannot launch unmetered model calls. Rate or budget denial shows the
server-admitted unavailable state. Ask does not create a conversation archive.
Before dispatch, save only its minimal invocation index: realm, actor ID,
authority target, request ID and digest. Reload can check that original invocation
without the question. A duplicate `running` response shows **Explanation in
progress**; it does not invoke again. `completed_response_not_retained` shows
**Previous explanation is no longer available**. Failed or `usage_unknown`
responses show the current accounting state. The user may explicitly ask again
with a new identity after the prior usage is accounted for and caps permit it.
Do not reconstruct the answer, prompt or hidden conversation after reload.

The initial suggestions are:

- **Explain this exception**: read-only question.
- **Investigate and propose a remedy**: investigation task.
- **Resolve permitted steps**: bounded resolution task, with the reviewed effect policy described below.

A delegate submission shows the goal, passenger leg, dated flight, profile,
allowed effect categories, duration and native completion boundary. The Gate
template supplies defaults. The user can edit the goal or choose investigation
instead. Do not ask them to select models, token limits or internal tools.

The Gate recipe submits structured `recipeInput.requestedRemedies`. Investigate
uses an empty list. Resolve explicitly selects **Resolve synthetic hold** and,
when desired, **Assign assistance owner**. The hold remedy is the default for
the held fixture; assistance is an optional selection. Free-text goals cannot
add a remedy. The server evaluates completion against these selections. A
blocked requested remedy shows a human choice while `waiting_input`; accepting
its handoff produces terminal partial work. An unrequested optional remedy is
not a completion failure. A human original reference, when present,
belongs to the Gate recipe input and remains owner-bound.

Gate resolution is limited to the supported synthetic hold procedure and
optional configured assistance-owner field. The initial policy requires review
of each exact effect proposal. Task creation authorizes investigation and
proposal preparation; it is not approval to clear any hold or write any field.
Read-only investigation cannot apply an approved proposal until a new resolution
mandate is explicitly admitted.

Free text cannot broaden the admitted scope or allowed effects. Explain the
task's actual permitted steps even when the goal asks for a broader result.
Boarding and closeout remain native staff operations.

### Pending admission

Generate a request ID and canonical-body digest before POST. Save a minimal
actor/realm/authority-target/request/digest recovery index before dispatch. The index
contains safe resource identifiers only. A storage failure prevents dispatch.
It contains no cookies, CSRF token, goal text, passenger facts or response body.

Disable repeat submission for that originating request. If the reply is lost,
show **Task creation needs confirmation** with **Check original task**. Lookup
uses the exact creation route in [Backend](backend.md). Reload can perform that
authorized GET; it never automatically repeats POST with a new request ID.

A definitive not-found result does not itself prove that an in-flight create
cannot later arrive. Keep the original request fence until the backend proves
absence under its atomic creation-abandonment protocol. **Abandon original
creation** installs a durable fence or returns the same already-admitted task.
Offer a new submission only after confirmed fenced absence. A lookup of an
already-created task returns to it; stopping it is an explicit task action.
Another user or workspace cannot adopt this unresolved request.

## 4. Agent work inbox

The initial inbox offers **Mine**, **Shared** and **Needs attention**.
These are views of currently authorized tasks. They never expose counts or
snippets for hidden tasks. Server-side pagination and filtering run over the
authorized view. No global client cache contains another tenant's tasks.

Each row shows task title, profile with an **AI** label, safe scope summary,
owner where permitted, task state, last activity and deadline when present.
The task's scope remains pinned. The UI does not label an AI agent with the
human role string `airport-agent`.

Needs attention includes input, approval, unresolved outcome, suspension and
partial-result work that requires human action. Completed work appears under
Mine or Shared with its actual result. An investigation that produces a handoff
is clearly distinct from a resolved operational exception.

Default sharing is private to the owner. Explicitly shared users have read-only
task access in the first pilot and still need current resource rights. Sharing
does not grant passenger, field-AI, field-read, run or source access. Assistance
assignment does not share a task or grant access to its assignee.

A separately granted takeover capability can authorize ownership transfer under
the backend's current-rights checks. Read-only sharing itself never supplies it.

The inbox has distinct initial-loading, empty, denied, unavailable and transient
connection states. A failed refresh does not report “no tasks.” A disappeared
task becomes unavailable; the list cannot retain its private cached snippet.

## 5. Task workbench

The task header contains:

- Title and bounded goal.
- Human owner and explicit agent delegate, filtered by current staff-label rights.
- Exact scope and synthetic/installation context.
- Current state and next responsible actor.
- Available server-admitted controls.

Three tabs render typed server records:

| Tab | Content |
| --- | --- |
| Activity | Attributed user messages, concise progress, human-input requests, proposal cards, accepted/rejected effects and original outcome notices. |
| Evidence | Authorized fact/procedure references, available source revision/time metadata and explicit unavailable evidence. |
| Result | Deterministic checklist, confirmed action outcomes, unresolved work and native handoff. Present only when an artifact exists. |

Do not render unrestricted tool dumps, private model reasoning, credentials,
raw logs or unfiltered provider text. Render model prose as sanitized plain
text/approved Markdown. Disable raw HTML and executable links. Evidence links
point to application routes or trusted maintained documents. Free-form model
URLs do not become privileged navigation actions.

### State vocabulary

Use the backend's exact wire states and these user labels:

| State | UI label and next action |
| --- | --- |
| `queued` | Waiting to start. Stop is available. |
| `running` | Working. Show recent verified progress; allow owner steering and Stop. |
| `waiting_input` | Needs your input. Show the typed question or staff-review form. |
| `waiting_approval` | Review a proposed change. Show exact proposal and current review requirements. |
| `waiting_source` | Waiting for required evidence. Show available authorized detail; no blind Retry effect button. |
| `reconciling` | Checking the original outcome. Show original action identity and retained uncertainty. |
| `suspended` | Work paused by policy, authority, expiry or budget. Offer only current-admitted continuation controls. |
| `completed` | Bounded task complete. Describe the actual result, including native follow-up still required. |
| `partial` | Some work needs handoff. Keep confirmed steps and unresolved steps distinct. |
| `failed` | Task could not finish. Show an evidenced cause and supported next step. |
| `canceled` | Task stopped. Preserve the action accounting and any confirmed effects. |

`stopRequested` is independently visible as **Stopping new work** until the
backend finishes accounting for dispatched actions. A spinner never establishes
whether a business action occurred.

### Human input

Clarification and staff review are different typed requests. A clarification
uses an admitted input-request ID, `inputTypeId`, `inputVersion` and payload.
Its compiled form submits through the shared inputs route. A free-form message
cannot satisfy a structured review or change selected remedies. A staff-review card
names the synthetic procedure, relevant hold and expected passenger revision.
The owner records the actual lab review decision and a required note of 3–500
characters.
A new message saying “approved” does not satisfy that structured review.

Staff review records a human observation/judgment. Proposal approval permits one
exact effect. Present them as separate records even when they appear together
in the same workbench. The backend owns their binding and invalidation rules.
The UI must not claim government or real travel-document clearance.

An unauthorized reviewer sees no actionable input form. Current capability
decisions, rather than role-name heuristics, govern the controls.
The shared view selects a compiled review renderer by `reviewTypeId` and
`reviewVersion`. Gate registers `gate.synthetic-hold-review`, version 1. Its
payload contains the Gate-specific attestation. The task workbench does not
require passenger or hold fields for every review. Unknown review versions show
an unavailable form and cannot submit a guessed payload.

### Exact proposal review

Show one action per proposal in the pilot. The card includes:

- Exact dated target and current relevant value or state.
- Proposed command or local-field change in employee terms.
- Concise reason and cited evidence.
- Required staff review, where applicable.
- Revision/conflict and expiry state.
- A precise action label, such as **Approve synthetic hold remedy** or **Approve assistance assignment**.

The UI submits the proposal ID, revision/digest, current task revision and a
request ID. It cannot edit hidden command arguments. An edited goal produces a
new evaluated proposal. Stale or expired cards show **Proposal changed** and
require refresh/replanning. Approval is not auto-repeated after conflict.

After approval, show **Approved; outcome pending** until a matched receipt
arrives. Disable an additional approval while the original decision is unresolved.
Approval consumption and action intent belong to the server's atomic protocol.

### Follow-up, stop, continuation and takeover

An owner can steer the same task with a bounded message. A message can narrow
the goal or provide context, but cannot expand resource scope or authority.
Input that materially changes a prepared effect invalidates its proposal.

Stop prevents new work. It does not roll back effects or resolve a lost reply.
Already dispatched actions remain visible and are reconciled by the service.
Closing the panel or browser is separate from stopping the task.

Continuation shows the current scope, permitted effects and renewed mandate
before submission. A read-only task can move to resolution only through this
explicit server-admitted change. Resume never repeats a confirmed or unknown
effect. A permanently unavailable context requires a new task.
Renewal and takeover include the current recipe-input revision and registered
`recipeControlInput`. Gate's form explicitly selects requested remedies. Changing
from investigate to resolve requires at least one selection; withdrawal also
uses this structured control. A text message cannot perform that change. The
server advances generation, records the new input and invalidates old proposals,
reviews and approvals. Ordinary Resume opens a fresh generation under a still
valid mandate; it does not silently renew an expired mandate.
Withdrawing the last remedy selects investigate mode. Confirmed and unknown
effects remain accounted for. A terminal partial result offers a successor task,
not renewal of the terminal original.

Takeover is shown only for an eligible participant with the required authority.
Show the new human owner and current mandate. The backend advances generation,
invalidates old review/proposals and retains prior original action identities.
It does not impersonate the original delegator.
Label that action **Transfer ownership to me**. The current owner's ordinary
**Continue in native workflow** stops new agent work and retains that owner;
it is not an ownership transfer or authority elevation.

## 6. Gate integration and handoff

Attach task badges and actions to the exact selected passenger leg. The Gate
adapter exposes only the needed captured references and authorized display
summary. The shared agent module cannot import Gate's internal controller.
Add the assistance context as a new bounded customer-field projection; it is
not currently part of GateTraveller's core snapshot.

**Open Agent work** uses the ordinary application router. Gate's existing
reader blocker must complete its current pause/retirement path before departure.
A lost or unconfirmed pause prevents navigation. Do not bypass it with location
replacement or a parallel history implementation.

Opening the inline AI panel never arms, pauses, scans, binds or retargets the
reader. Navigating to Agent work is outside the existing run-retaining native
destinations and retires the pairing according to current policy. Return to Gate
requires the existing deliberate pairing/arming steps. The task cannot do those
steps for the employee.

A result links to the exact Passenger Desk or Gate context needed for native
follow-up. For the initial held fixture, resolving the hold does not establish
check-in or issuance. The primary handoff is **Open Passenger Desk for check-in**.
If a native destination is unavailable, show a safe unavailable handoff rather
than selecting a replacement flight. No **Board now** shortcut is introduced.

Agent-produced originals appear through authorized task outcome projections.
Do not insert them into the employee's browser Original operations store.
Owner-originated human scan/original recovery remains in its native exact-actor
path; the task can link to it and display only the permitted bound outcome.

[Reader navigation policy](../../../apps/platform-ui/src/modules/gate/use-gate-reader.ts),
[Gate implementation](../../../apps/platform-ui/src/modules/gate/index.tsx) and
[original recovery](../../development/ui-platform-operating-runtime.md)
own the retained native behavior.

## 7. Context lifetime, privacy and refresh

Add an `AgentRuntimeController` above panel/tab presentation. It owns authorized
task/detail reads, event subscription, pending human request IDs and same-context
drafts. It is independent of the operational command/reader controller.
Components cannot create a second operational snapshot or stream for convenience.
Keep the controller target-aware. Its client interface does not require a
Gate run, reader, passenger or data installation for other registered domains.
Compiled artifact renderers receive already filtered typed records. They can
render a checklist, configuration diff or diagnostic result. They cannot load
model-provided code, HTML, tool definitions or navigation destinations.

The pilot refreshes an open inbox every 15 seconds, on focus and after a local
task mutation. Stop refresh when the view is hidden, retired or denied. Apply
each response through its original current lease. Task detail uses its admitted
SSE stream. Do not claim instant workspace-wide attention delivery or show a
global unread count without its own current-authorized index projection.

Capture a resource lease for every request and stream. A completion can update
only its original live lease and attempt. An A→B→A navigation must not allow
the first A response to overwrite the later A draft or task detail.

Same-context access refresh preserves newer unsent drafts and selection when
still authorized. Definite context retirement clears private answer tokens,
drafts, task snippets, activity, evidence, result artifacts and attention notices.
Retirement includes actor, realm, workspace, run/reset, installation, source
generation and access changes. Abort in-flight reads and subscriptions. Late
responses are discarded; they cannot ask for a new lease and adopt it.

Only display preferences, safe task/read markers and minimal pending Ask/create/
mutation indices may persist in browser storage. A durable mutation index binds
actor, realm, exact `AgentAuthorityTarget`, route family, request ID, digest,
task/installation IDs where applicable and submitted revision. It contains no
body. Ask uses the smaller index described above. Lost input, message, decision,
stop, resume, renewal, sharing, setup and takeover replies
recover through exact current-authorized request lookup after reload. Preserve
the original fence until its outcome or backend abandonment is definitive.
Do not automatically issue a changed decision or another request ID.
Do not persist conversations, rendered
facts, review notes, receipt bodies or setup diff values. The server owns the
durable record and returns a fresh authorized projection after reload.

Delivery events carry references and revisions. Fetch the current authorized
view before installing protected detail. Reconnection may replace the whole
view. Event cursor/head agreement proves delivery position, not task or business
completion. Missing historical event recovery triggers a current-authorized
snapshot replacement.

A transient network failure may show retained same-context content as stale,
with writes disabled until current admission is established. An explicit read
denial clears it. The AI preference can remain, but no unauthorized task title
or model answer can survive access withdrawal.

## 8. Enablement and future agents

The Administration → Agents section lists compiled profiles, current configured
availability, exact installation target and model-runtime readiness.
Pilot administrators can create a disabled Gate installation, grant bounded AI
permissions and enable/pause it within current native administration and AI
management rights. Deployment-owned budget limits are read-only in this pilot.
The backend defines the offline operator bootstrap of the first AI manager;
the UI cannot infer management rights from an existing role. Administrators
can inspect authorized task metadata. They cannot edit
arbitrary prompts/tools to bypass the registered profile.

Pausing prevents new task execution and protected tool admission. In-flight
originals remain accounted for through the backend reconciliation policy.
Hiding the UI is a separate rollout operation and does not delete tasks.

Admin and System Support catalog entries say **Planned** and identify their
future work type. Their scope adapters, artifact types and registry identifiers
are reserved; start buttons remain absent. Adding them later should reuse
delegation, task detail, proposal review, activity and outcomes. Their artifact
renderers can add configuration diffs or incident evidence without forking task
authorization or history.

Budget, provider and diagnostic internals belong in administration. Gate users
see actionable progress, elapsed work and a clear unavailable state. An unavailable
model does not obscure or disable native operating actions.

## 9. Acceptance criteria

All criteria are public UI behavior with supporting HTTP/original-result proof.
Implementation must map them to version-2 acceptance cases; this document does
not preclaim passing checks.

| ID | Required behavior and proof |
| --- | --- |
| AI-UI-01 | AI/module preferences do not grant access. Unconfigured, disabled, Demo-realm and unauthorized entries cannot create or expose tasks. |
| AI-UI-02 | Gate launch captures exact dated resource scope. Missing/replaced context never defaults to another flight, passenger, run or installation. |
| AI-UI-03 | Ask is read-only and ephemeral. Delegate creates a durable task with explicit bounded goal and mandate; free text cannot expand it. |
| AI-UI-04 | Lost task-create reply and reload recover the same request/task through GET. Missing lookup does not release the fence; atomic abandonment prevents a delayed original from creating a second task. |
| AI-UI-05 | Inbox filters/pagination reveal only currently visible tasks and counts; shared access requires explicit sharing and current domain rights. |
| AI-UI-06 | Task state and action outcome are distinct. Accepted approval and a spinner never become a confirmed effect. |
| AI-UI-07 | Structured staff review and exact proposal approval remain distinct; unauthorized, stale, expired and changed proposals cannot be applied. |
| AI-UI-08 | Input, stop, resume, renewal and takeover use the original task with server revision checks. Renewal/takeover explicitly select remedies and invalidate old decisions. Lost mutation replies recover exact outcomes after reload. Confirmed/unknown effects are retained and not repeated. |
| AI-UI-09 | Workspace/actor/realm/run/source/access retirement clears private content; held old reads and stream tokens cannot install after A→B→A navigation. |
| AI-UI-10 | Same-context refresh preserves a newer unsent draft; unresolved mutation state belongs to the original promise and request ID. |
| AI-UI-11 | Gate-to-workbench navigation obeys reader pause/retirement, including held/lost pause replies. Return requires ordinary deliberate reader admission. |
| AI-UI-12 | Opening AI has no reader or business effect. Inline use preserves native controls and feedback; modal close restores native focus. Unknown-pass Ask is read-only and cannot delegate without an authorized passenger. |
| AI-UI-13 | Gate result names confirmed bounded work and correct native handoff; hold resolution alone never claims acceptance, issuance or board readiness. |
| AI-UI-14 | Agent-original outcomes stay in task projections; native human Originals retain their exact actor/realm protocol. |
| AI-UI-15 | Keyboard, focus, live notices, 320 px layout and light/dark presentation work through owned controls without private-data overflow. |
| AI-UI-16 | Model/AI failures retain task originals and leave native operations available. Reserved Admin/Support entries cannot execute work. |
| AI-UI-17 | Browser storage contains no credentials, conversation prose, facts, review notes, receipts or configuration values. |
| AI-UI-18 | Installation pause and UI withdrawal have distinct behavior. Neither erases durable tasks nor admits new protected effects. |

Use the [browser request barrier](../../../tests/browser/helpers.ts) for controlled
ordering. Extend the existing native platform, reader, original-recovery and
shared-control browser stories. Avoid arbitrary sleeps as evidence of a race.
