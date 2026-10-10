# Named employee identity

The platform uses named employee accounts. Each account has one durable actor.
Device sessions use Better Auth's canonical database rows. Login does not create
tenant membership, workspace access, a demo run or a staff/operator role.
Explicit Demo credentials remain a separate realm. Retained compatibility
credentials keep their original authority; archiving the UI does not adopt actors.

## Configuration and migration

Set `OPS_PRODUCT_AUTH_ENABLED=true` and configure `OPS_AUTH_SECRET` in protected
deployment configuration. Keep the same secret across restarts. It must have at
least 32 characters. There is no enabled-mode fallback secret. Use the same
`OPS_ORIGIN`, `OPS_DATABASE_PATH` and deployment identity for the service and
account commands. HTTPS origins receive Secure cookies. Cookies are HttpOnly
and SameSite=Lax. Product session caching and secondary storage are disabled.

Back up an existing database before enabling identity. The existing online backup
command includes the new tables once present. Authentication migration completes
under the writer lease before the service listens. The generated SQL artifact is
pinned to Better Auth 1.7.7. A fresh migration must match that artifact. The narrow
canonical reader also checks its required columns at startup. Keep the identity
facade, its configured schema and the public restart/revocation tests together
when upgrading the library.

The additive tables retain existing operational records. Disable the product
entry for rollback and retain its identity tables. Do not delete an actor's
directory row: memberships, grants and audit attribution use its stable actor ID.

## Administration agent

Enable the global Administration module and sign in as a named administrator.
Open `/app/administration` → Agent. Submit a goal such as “Create Avery, add them
to Example Air, and give them airport-agent access to Departure practice.”
The agent asks for an exact tenant or workspace when names are ambiguous. It
asks for a missing username and work email. Review the resulting actions and
identifiers. Approve the exact plan, then choose Execute. Account creation and
password reset request a separate masked secure input after approval.

The agent creates accounts, tenants and workspaces. It assigns and withdraws
tenant membership and workspace grants. It resets passwords, disables and enables
accounts, and revokes device sessions. Creating an account installs one canonical
user and stable actor. Each requested membership and grant is a separate approved
action. Operating run participation is a separate explicit grant too. The named
entry's Inspect tab shows current scopes, the employee directory and audit.

Configure `OPENROUTER_API_KEY` and `OPS_ADMIN_AGENT_MODEL` in protected deployment
configuration or the ignored local `.env`. The local selected model is
`openai/gpt-6-luna` (GPT-6 Luna). The service sets `reasoning_effort: "none"`
for its Chat Completions function calls, as required by the
[model documentation](https://developers.openai.com/api/docs/models/gpt-6-luna).
The key stays on the service. Never put it in a tracked
configuration, browser storage or evidence. An unavailable connection prevents
planning and causes no configuration change. API and browser acceptance use an
independent HTTP model fixture. Live provider proof uses synthetic goals.

Enablement alone grants no agent authority. Explicit AI setup and execution
permissions remain separate from native operator, tenant and workspace authority.
Bootstrap an enabled operator while the service is stopped. Then use
`scripts/agent-authorization.ts grant --username platform.operator` to install an
exact setup ceiling and `install --username platform.operator` to create the
Administration installation and execution grant. Pass protected JSON through
standard input. The compiled profile is `administration.v1`; the constraint is
`administration.tools`, version 1, with an explicit `tools` allowlist. Installation
input includes an exact authority target, `enabled`, explicit permission IDs,
constraints and expected installation/grant revisions. Existing revision zero
means creation. There is no automatic setup, inherited execution or public
bootstrap endpoint. Both commands acquire the existing writer lease.

Only named deployment operators can use platform account creation or lifecycle
tools. Tenant administrators can discover current and withdrawn named members of
their own tenant and configure native bounded access. Workspace administrators
can manage bounded workspace grants. Neither can change account-wide passwords,
status or device sessions. Demo staff receives no named account authority.
Deployment operator assignment remains offline.

Reset, disable and revoke remove every canonical device session. Enable preserves
the actor and requires fresh login. Existing memberships, grants and historical
attribution retain the actor. A lifecycle plan binds the target's current
`authorizationRevision`. Concurrent changes reject stale execution.

The domain facade exposes these routes under
`/api/v1/app/operations/platform`:

| Route | Behavior |
| --- | --- |
| `GET /agent-catalog?target=` | Exact target catalog and configured model availability |
| `GET /agent-tasks` | Current authorized Administration tasks |
| `POST /agent-tasks` | Original request UUID, installation ID and nonsecret goal |
| `GET /agent-tasks/:id` | Current plan, question, status and committed receipts |
| `POST /agent-tasks/:id/answer` | Exact question ID, task revision and bounded answer |
| `POST /agent-tasks/:id/approve` | Exact task revision and plan digest; no configuration effect |
| `POST /agent-tasks/:id/execute` | Explicit dispatch with separate ephemeral secure input when required |
| `POST /agent-tasks/:id/stop` | Bounded stop acknowledgment under current native authority |
| `GET /agent-requests/:requestId` | Protected recovery of the original create request |
| `GET /accounts?q=&offset=0` | Operator directory, at most 100 accounts per page |
| `GET /accounts/audit` | Operator account activity, newest 100 entries |
| `GET /tenants/:tenantId/accounts?q=&offset=0` | Tenant members; native filtering precedes pagination |

The shared task runtime owns exact proposals, approval decisions, attempts,
original actions and receipt recovery. The Administration adapter owns domain
planning and native account tools. All named direct configuration writes reject
with `AGENT_WORKFLOW_REQUIRED` in production. A trusted test-only service option
can exercise retained native primitives for regression checks. It has no
environment setting or HTTP control. Invitation redemption keeps its separate
recipient purpose and current issuer checks.

Task writes require configured Origin and that exact named device's CSRF. Current
native and explicit AI authority, compiled profile epoch, mandate, target and
Administration availability apply before and after waits and at final commit.
The agent has a distinct performer ID. Audit and receipts identify that agent,
the human delegator and the human approver. Agents receive no employee account,
operator role, copied cookie or Demo staff session.

Passwords have 12–128 characters. They never enter goals, model prompts, saved
input, plans, approvals, request digests, task history, receipts, audit or browser
persistence. The UI clears its masked input at dispatch or context replacement.
The service prepares the Better Auth password hash outside the final transaction.
Its synchronous callback commits canonical credentials, actor mapping, audit and
the original action receipt together on the existing SQLite connection.

An unconfirmed reply never triggers automatic replay. Recover the original task
and inspect its receipts. Altered request UUID reuse rejects. Restart before a
credential commit requires secret reentry. Restart after commit returns its
original receipt without repeating the mutation. A partially completed task keeps
each committed action and cannot claim the full goal completed. Current native
and AI read access still protects retained plans and receipts. Self-revocation
can commit and then invalidate delivery; sign in again or use offline recovery.

Implementation and fresh acceptance of the shared Administration adapter are in
progress. The [feature specification](../specifications/live-account-management.md)
defines current requirements and the evidence plan.

## Offline operator commands

Stop the writable service before running the retained CLI. All account
commands acquire the same writer lease. A running service rejects a second
writer. Use the pinned wrapper and load the same local configuration:

```sh
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts create --username station.reader < /protected/location/new-account.json
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts reset --username station.reader < /protected/location/reset-password.json
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts disable --username station.reader
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts enable --username station.reader
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts revoke --username station.reader
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts assign-operator --username platform.operator
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts revoke-operator --username platform.operator
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts operator-audit --username platform.operator
```

Create input supplies `name`, `email` and `password` through standard input.
The username comes from the command option. Reset input supplies only `password`.
Use a protected secret input or a temporary file readable only by the operator;
remove temporary secret files after use. Do not pass passwords in command
arguments, tracked files or shell history. Input is bounded to 4 KiB. Passwords
have 12–128 characters. Usernames have 3–30 letters, digits, underscores or dots
and normalize to lowercase. Names have 1–100 characters. Work email is required.
Public signup and email reset delivery are disabled.

Deployment operator assignment is a separate durable grant. Assignment requires
an enabled named account. Revocation works for a disabled account too. It changes
no password, device session, tenant membership, workspace grant or run membership.
The offline audit records each assignment and revocation with its target actor.
Audit history retains its latest 1,000 mutations; current grants have an independent
lifetime. The CLI still requires the writer lease for audit inspection.

A dedicated deployment receives initial named tenant administration explicitly:

```sh
scripts/agent-env.sh node --env-file-if-exists=.env --import tsx scripts/product-identity.ts bootstrap-tenant-admin --username platform.operator
```

This command uses the configured dedicated tenant and creates no deployment
operator or operational grant. It records `membership.provisioned-offline` with
the `offline-provisioning` audit actor. Repeating an active initial assignment
does not add another mutation. Once administration has been provisioned, the
command cannot restore a revoked grant or select another administrator. Use
explicit authorized tenant administration for subsequent changes. Named login
never invokes bootstrap. The separate shared-password demo wrapper retains its
established compatibility behavior.

Create prints the actor ID needed by existing authorized membership/grant APIs.
The actor remains a valid grant subject while signed out. Duplicate username or
email conflicts reject rather than changing an existing employee's password.
Local reset and disable revoke all device sessions. Revoke keeps the password
and actor. Enable keeps the actor and requires a fresh login; old cookies remain
revoked. Output does not include passwords, password hashes or session tokens.

The CLI binds a new store to its deployment identity. It cannot convert a shared
store into a dedicated customer store. A partially provisioned library account
without an actor directory cannot sign in. Resolve that account explicitly rather
than treating another create command as an implicit password reset.

## Runtime contract

The authentication router exposes username sign-in, session retrieval and
sign-out. Authenticated Administration routes separately manage accounts. The
product session facade exposes `userId`, `actorId`, `name`,
`username`, expiry and a CSRF value. Browser responses never expose a bearer
token, credential account or password hash. Sign-out verifies canonical deletion
before reporting success. Invalid usernames/passwords use one generic error.

Mutation endpoints require the configured origin. Login has a persistent limit
of five requests in fifteen minutes per peer address. The service overwrites the
internal peer header from the socket; client-supplied forwarded addresses cannot
bypass admission. A reverse proxy therefore shares its peer bucket initially.
Record a trusted proxy policy before exposing richer public account flows.
Authentication request bodies are bounded to 4 KiB.

Operational modules use `ProductIdentity.admit` at the HTTP boundary and
`assertCurrent` at current-authority boundaries. The retained handle is internal.
The facade checks the same canonical session, expiry, directory mapping and
account status. It returns an actor with `staff: 0`. Modules then apply current
tenant/workspace/resource policy. A product cookie cannot select a legacy actor,
and an anonymous cookie cannot open product APIs. The existing operational CSRF,
stream, receipt and scanner protection paths retain their own checks.

`CredentialAuthorities` supplies explicit product and legacy adapters to shared
application handlers. Each adapter keeps the exact admitted credential and actor
through body, policy and domain waits. Product current checks always return
`staff: 0`. Mutation checks use that realm's origin and CSRF value. The internal
saved reference contains realm, actor and canonical credential ID. It is neither
a bearer token nor a browser projection. Server workers restore only their saved
original reference through the identity facade. No public authenticate-by-ID
endpoint, copied session or search for another live actor session is provided.
Deferred source and scanner consumers apply their own current scope, ownership,
mandatory facts and original recovery contracts when adopting this seam.

Named administration starts under `/api/v1/app/operations/platform`. The
`context` endpoint supplies authenticated shell grant discovery without a public
demo default. Administrative entry, tenant/workspace creation, membership/grant
administration, invitation issuance and audit reads additionally require global
`workspace-admin` admission outside a workspace. Its server-owned
availability and OpenFeature `ui.workspace-admin` rollout remain separate from
operator and tenant roles. The static configuration defaults rollout to disabled.
Enable it explicitly for the deployment:

```json
{ "workspaceAdmin": { "available": true, "enabled": true } }
```

Configure this in the same operator-owned platform JSON used for Station. An
external OpenFeature provider supplies rollout when configured; the local
configuration still owns availability. Tenant effects retain their original
credential through module admission and body reads, then revalidate admission
before the synchronous transaction. Withdrawal blocks new effects and protected
audit delivery. It does not delete an existing tenant or offline grant.
The feature's `/platform/view` read also requires this admission before returning
its typed tenant projection; it does not use ungated shell discovery for module
data installation. `/app/administration` opens the agent workbench and read-only
inspection. Native tenant, membership and grant primitives remain shared tool
implementations. Production named configuration dispatch uses exact approved
agent tasks. Demo presentation retains its explicit realm and native duties.
All named writes require this device's canonical CSRF value and configured Origin.

Invitation redemption has its own fixed entry at `/app/invitations/redeem` and
`GET /api/v1/app/operations/platform/invitations/admission`. This authenticated
purpose checks current availability and rollout but requires no existing tenant,
workspace or Admin grant. `POST /.../invitations/redeem` retains that original
credential and checks its own CSRF, the issuer's current delegation, token expiry,
single use and current membership. It cannot restore revoked membership or grant
global administration to an observer. Bearers stay in the form, outside URLs,
logs, browser persistence and volatile uncertainty records.

Canonical bootstrap also returns typed global module decisions. The compiled
client registry distinguishes global administration from workspace Station entry.
The administration view receives a realm-specific operational transport and a
shared context lease. The opaque canonical CSRF value identifies the native
credential's lifetime in that lease; no database session ID reaches the browser.
Changing that credential invalidates old replies even when actor and workspace
remain equal. Current access refreshes preserve newer same-context form intent.

Runtime auth uses single-row operations on the existing SQLite connection with
asynchronous multi-statement transactions disabled. Both live and offline account
creation and lifecycle use the same facade's synchronous canonical commits.
Public signup and email reset remain unavailable. OAuth/OIDC remains a separate
ownership and authority decision.

Public proof lives in the product identity API and lifecycle tests. It includes
multiple devices, logout, recovery, disable/enable/revoke, writer contention,
grant subjects, realm isolation, durable rate limits, bounded uploads and abrupt
process restart. The operation-authority and lifecycle probes cover named tenant
creation, explicit offline administration, strict realms and held policy checks.
The product-workspaces probes cover native bounded setup, four grant roles,
default versus empty capabilities, invitations, recipient admission, revocation
and held current-authority checks. Built Administration stories exercise the
actual agent workbench, inspection, secure-input states and draft lifetimes. Deferred source consumers,
scanner, Home/Passenger/Gate return and explicit demo presentation retain their
own migration and acceptance work.
