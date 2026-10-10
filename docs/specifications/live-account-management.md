# Agent-led named account administration

The user requires live employee and configuration management through the
Administration agent. A named administrator submits a goal. The agent discovers
current facts, asks for missing or ambiguous details, and presents exact actions.
The human approves that plan and explicitly starts execution. Traditional UI
supports inspection, approval, status, receipts and audit. Normal named
configuration writes have no parallel manual form path. The offline CLI remains
available for bootstrap, provisioning and recovery.

The authorization foundation's accepted checkpoint remains historical.
The [Administration verification record](../development/administration-agent-verification.md)
owns current acceptance for this feature through the shared task runtime.

## Confirmed product requirements

The compound goal “Create Avery, add them to Example Air, and give them
airport-agent access to Departure practice” must become separate, ordered
account, tenant membership and workspace grant actions. Missing username or
work email requires an agent question. Duplicate resource names require an exact
selection. Neither the model nor the planner picks the first match.

Supported tools create named accounts, create tenants, create workspaces, assign
and withdraw tenant memberships, assign and withdraw workspace grants, reset
passwords, disable accounts, enable accounts, and revoke all device sessions.
Discovery supports current authorized named subjects. Creating an account grants
no access. Operating run participation remains a separate explicit grant.
Deployment operator assignment stays offline.

The human selected OpenRouter on 2026-10-10. The deployment owns its API key and
model ID. The model proposes strict typed domain intents. It cannot execute
tools, author policy, supply credentials, or establish completion. Server code
resolves exact native resources and validates registered tools and permissions.
Unsupported or unavailable model responses cause no configuration effect.

The server normalizes overlapping intents before approval. Identical membership
or workspace grant assignments become one action when the latest write to that
same relation is identical. Different roles, scope or capabilities remain ordered
actions. Withdrawals preserve a following restoration. Actual membership edits
also prevent reuse of an earlier workspace assignment because withdrawal can
revoke its grants. Creation and lifecycle actions remain separate. Normalization
does not change saved plans, approvals or committed originals.

## Native and AI authority

| Human delegator | Discovery | Account creation and lifecycle | Configuration tools |
| --- | --- | --- | --- |
| Named deployment operator | Deployment directory | Explicit platform tools | Tenant and workspace native authority still applies |
| Tenant administrator | Current and withdrawn named members of that tenant | None | Memberships and bounded workspaces in that tenant |
| Workspace administrator | Existing scoped grant subjects | None | Bounded workspace grants |
| Demo staff | No named directory | None | Existing explicit Demo duties |

Native authority and explicit AI execution grants are both required. Enabling an
installation grants no execution permission. Platform, tenant and workspace
installations use exact targets. A parent installation does not silently grant a
child installation. Account-wide credentials and status belong to the
deployment. A tenant administrator cannot change them for a single-tenant user.

Mandates bind the human delegator, distinct agent actor, installation, compiled
profile version and epoch, exact target, mode, duration and allowed effects.
Approval binds immutable action IDs, typed arguments, dependencies, plan digest,
task generation, current mandate and human approver. Each native effect has its
own original action and receipt in the shared task runtime. The Administration
adapter does not own a second production dispatch or recovery journal.

The agent actor receives no canonical employee account, copied cookie,
CredentialAuthority, Demo staff session, tenant membership or workspace grant.
Native policy reads use the current human ID. Effects and audit identify the
agent performer. Receipts retain both that performer and the human delegator and
approver.

## Current commit and lifecycle

The running service owns the existing SQLite writer lease. All model, rollout
and credential preparation waits occur outside the final transaction. Current
native and AI policy applies after waits and inside the final synchronous
delegated commit. Canonical credentials, actor mapping, audit and the original
shared action receipt commit together. There is no second writer or asynchronous
library transaction around an operational effect.

An account revision, operator epoch, lower-scope membership or grant epoch,
installation revision, AI grant revision, profile epoch, mandate replacement,
stop, or context change invalidates stale execution. Revoke and restore do not
revive an old approved task. Created tenant and workspace references resolve
only from that task's committed creation receipts. Their creation epochs fence
later dependent actions too.

Lifecycle actions carry the target account's authorization revision. Reset,
disable and revoke delete every canonical device session. Every lifecycle
change advances that revision. Enable preserves the actor and requires fresh
login. Deleted cookies remain invalid. Existing memberships, workspace grants,
run attribution and historical receipts keep the same actor.

## Secure input and recovery

Passwords enter a separate authenticated secure-input step after approval. They
never enter the goal, model prompt, domain intent, recipe input, proposal,
approval, request digest, task record, receipt, activity, audit, URL, browser
persistence or diagnostic evidence. The UI clears its masked input at dispatch,
task replacement, scope replacement and unmount. Passwords have 12–128
characters. Public signup and email reset delivery remain disabled.

Secure input binds the exact current task, generation, mandate, proposal and
decision. Hashing occurs before the final transaction. Restart before commit
requires secret reentry. Restart after commit recovers the original receipt and
does not repeat account creation or password reset. The browser never retries a
secret or an uncertain effect automatically.

Request IDs retain original nonsecret interpretation. Altered reuse rejects.
A lost reply recovers through a current authorized read of that original task.
Partial execution keeps every committed receipt. Failure or denial of a later
action cannot report the compound goal as complete. Stop wins before a pending
local commit and preserves already committed actions.

Current native scope, explicit AI read permission, module availability and rollout
also protect saved plans, discovery and historical receipts. Actor, credential,
realm or installation replacement retires protected UI state. A same-scope
refresh preserves a newer nonsecret goal draft. Reference-only shared task events
retire protected plans and secure inputs when authority ends, including during a
held mutation reply. The browser confirms a fresh protected task read before
delivering a mutation response. An earlier task-list read cannot replace a newer
returned plan.

## Inspection and source interpretation

The named Administration entry opens Agent and Inspect tabs. Inspect shows
current scopes, the bounded employee directory and audit. Normal named direct
configuration endpoints reject writes with AGENT_WORKFLOW_REQUIRED.
Recipient invitation redemption keeps its separate authenticated purpose.
An explicit trusted test fixture can exercise retained native primitives for
regression evidence. Production environment and HTTP inputs cannot enable it.

Directory reads filter native scope before pagination. Reads return at most 100
accounts per page. The model receives a bounded initial inventory. Server-side
scoped search resolves exact account selectors and discovery queries beyond that
first page. A tenant administrator retains workspace administration when their
separate operating grant uses another role. Account activity retains the newest 1,000 mutations and
returns the newest 100. Unknown and out-of-scope tenant discovery deny uniformly.

The knowledge-transfer capture describes employee login and authenticated API
boundaries. It supplies no Administration agent design or account screen.
The user confirmed the agent-led workflow and provider choice. Exact approvals,
secure input and shared local commits are design decisions for those
requirements. Screenshots remain unchanged and local. All acceptance uses
synthetic employees and passengers. The version-2 plan lives in
docs/agents/acceptance/live-account-management.json.
