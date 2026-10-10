# Tenancy and authentication

[Architecture home](README.md)

Authentication establishes the current actor and device credential.
Authorization checks deployment scope, tenant membership, workspace grants,
resource identity and action permissions. Named employees and Demo participants
use separate credential realms over the same application authority.

## Tenant and workspace model

```mermaid
flowchart TB
    Deployment["Shared application deployment"] --> TenantA["Tenant A"]
    Deployment --> TenantB["Tenant B"]
    TenantA --> Demo["Demo workspace"]
    TenantA --> Training["Training workspace"]
    TenantA --> Connected["Connected workspace"]
    Demo --> RunA["Synthetic run A"]
    Demo --> RunB["Synthetic run B"]
    Training --> RunC["Synthetic training run"]
    Connected --> Binding["Capability, airline and station bindings"]
    Binding --> Records["Tenant A and source namespace records"]
    TenantB --> Other["Tenant B workspaces and records"]
```

| Concept | Meaning |
| --- | --- |
| Deployment | One service and store, configured as shared or dedicated |
| Tenant | Customer organization and security boundary |
| Workspace | Tenant-owned operational scope, mode and source bindings |
| Run | Resettable synthetic execution inside a demo or training workspace |
| Installation | Tenant, authoritative account namespace and environment used by customer schema and contribution policy |
| Source generation | Version of workspace source ownership and interpretation |
| Visibility version | Version of an actor's workspace grant |

Workspace scope names airlines and stations. Actor grants must stay within that
scope. A grant can narrow the airline, station and capability sets further.
Synthetic operations also require run membership. A displayed flight number or
passenger name cannot identify a record outside these boundaries.

| Workspace mode | Record authority | Operating behavior |
| --- | --- | --- |
| `demo` | Synthetic run authority | Isolated repeatable scenarios; the public Demo workspace has fixed configuration |
| `training` | Synthetic authority plus separately attributed imported observations | Synthetic edits and explicit source comparison; imported facts do not authorize remote effects |
| `connected` | Designated provider observations and contracted actions | Shared tenant/source records; actions require grants, capabilities, readiness and exact recovery contracts |

Overlapping connected workspaces can view the same authorized tenant/namespace
record. They do not clone a real departure. Their views and capability ownership
remain scoped. Different namespaces keep different accounts and environments
apart, even when external IDs match.

Source: [Tenancy](../../apps/service/src/tenancy.ts),
[SaaS specification](../specifications/airline-operations-saas.md) and
[provider scope decision](../adr/0004-tenant-scoped-operational-providers.md).

## Shared and dedicated installations

Shared mode uses one store for multiple tenants and includes the fixed
`demo-tenant` / `demo-workspace`. Deliberate visitor entry receives a private
run. The service checks tenant and workspace scope on application access.
This is application-enforced isolation in a shared database; there is no
separate database or schema for each tenant.

Dedicated mode uses the same application image with one configured customer,
a separate origin and a separate persistent store. It disables public visitor
demos and shared tenant provisioning. The store pins its deployment identity.
Changing configuration cannot convert an occupied shared store into a customer
store or move its records.

Named initial tenant administration in a dedicated deployment is an explicit
offline grant. The retained Demo staff path has a separate compatibility
bootstrap for that configured tenant. That behavior does not run on named login
and does not grant customer operational scope.

Source: [deployment configuration](../../apps/service/src/deployment-config.ts),
[tenant bootstrap](../../apps/service/src/tenancy.ts) and
[identity runbook](../development/product-identity.md).

## Named identity and device sessions

```mermaid
erDiagram
    product_auth_user ||--|| product_actor_directory : maps
    product_auth_user ||--o{ product_auth_session : signs_in
    product_actor_directory ||--o{ tenant_memberships : receives
    tenants ||--o{ tenant_memberships : contains
    tenants ||--o{ operational_workspaces : owns
    operational_workspaces ||--o{ workspace_grants : bounds
    product_actor_directory ||--o{ workspace_grants : receives
    operational_workspaces ||--o{ run_scopes : contains
    runs ||--|| run_scopes : scoped_by
    runs ||--o{ memberships : admits
    product_actor_directory ||--o{ memberships : joins
```

This diagram shows logical relationships for named employees. Several actor
references are application-enforced rather than database foreign keys.
Retained Demo actors use the separate `sessions` table and do not become named
directory entries automatically.

Better Auth owns the canonical named account and session tables. The
`product_actor_directory` maps each user to one durable operational `actorId`.
Multiple device sessions map to that actor. Grants and attribution use the
actor; a device session remains a revocable credential.

`ProductIdentity.admit` validates the cookie through Better Auth. Its narrow
`assertCurrent` check then reads the same canonical session row, expiry,
enabled directory entry and actor mapping. Cookie session caching and secondary
session storage are disabled. The facade returns `staff: 0` for named users.
Signing in creates no tenant membership, workspace grant, run membership or
deployment-operator role.

## Login and command admission

```mermaid
sequenceDiagram
    participant UI as React shell
    participant Auth as ProductIdentity
    participant Platform as Platform policy
    participant App as Command handler
    participant DB as SQLite
    UI->>Auth: Username sign-in<br/>at configured Origin
    Auth->>DB: Validate account<br/>and create device session
    Auth-->>UI: HttpOnly cookie and success
    UI->>Platform: Named bootstrap with cookie
    Platform->>Auth: Admit exact session
    Platform->>DB: Current memberships and grants
    Platform-->>UI: Identity, CSRF and module decisions
    UI->>App: Scoped command<br/>with cookie, Origin and CSRF
    App->>Auth: Retain exact device credential
    App->>Platform: Current module and resource admission
    Note over Platform,App: Recheck after body,<br/>policy and queue waits
    App->>DB: Commit under current authority
    App-->>UI: Receipt after current-access check
```

The auth router exposes username login, session retrieval and logout. Named
deployment operators also create accounts, reset passwords, enable/disable and
revoke every device session through authenticated Administration routes. The
offline identity CLI remains available under the writer lease for bootstrap,
provisioning and recovery. Public registration and email password reset delivery
are disabled.

Live account management uses the service's existing SQLite connection and writer
lease. ProductIdentity hashes with the pinned Better Auth implementation before
a short synchronous transaction. It commits canonical user and credential rows,
the durable actor mapping and account audit together. No asynchronous library
account transaction overlaps operational work. The same canonical commit seam
serves the retained offline CLI. Lifecycle requests carry the target authorization
revision and reject a concurrent change before effect. Every lifecycle change
advances that revision. Exact device, current operator and Administration admission
are rechecked after body, hashing and policy waits, inside the transaction and
before protected delivery.

Operators discover the deployment directory. Tenant administrators discover only
named members of their current tenant, including withdrawn memberships. They
cannot change any account-wide password, status or device session. Workspace
administrators retain scoped access duties. Account creation never assigns tenant
membership, workspace grants, operator roles or run participation. Directory and
audit responses omit credential material. Password input remains outside browser
persistence, URLs, diagnostics and unconfirmed intent records. Account mutation
bodies have a 4 KiB limit. Account history retains 1,000 mutations with stable
performing and subject actors; identities retain their separate durable lifetime.

Source: [live account scope decision](../specifications/live-account-management.md)
and [account administration](../../apps/service/src/account-administration.ts).

Enabling named auth requires `OPS_PRODUCT_AUTH_ENABLED=true` and a persistent
`OPS_AUTH_SECRET` of at least 32 characters. Cookies are HttpOnly and
SameSite=Lax; an HTTPS origin sets Secure. Auth mutations require the exact
configured Origin. Operational writes also require their current realm's
`X-CSRF-Token`. Named CSRF derives from the admitted canonical device session.

Login attempts are limited durably to five per socket peer in fifteen minutes.
The service replaces the internal peer header with the socket address. A
reverse proxy therefore shares one peer bucket until a trusted proxy policy is
designed. Authentication bodies are bounded to 4 KiB.

Source: [identity facade](../../apps/service/src/product-identity.ts),
[credential adapters](../../apps/service/src/credential-authority.ts) and
[offline identity CLI](../../scripts/product-identity.ts).

## Explicit Demo credentials

The Demo entry deliberately opens an opaque `ops_session` credential. The
service stores its token hash, actor, CSRF, expiry and staff marker in `sessions`.
The browser receives an HttpOnly cookie. A Demo actor is distinct from a named
employee account, even when the same browser holds both cookies.

Staff elevation requires the configured salted scrypt password hash. It enables
the explicit staff laboratory and retained Demo operator duties. Named accounts
cannot inherit that flag. The service never copies Demo credentials into Better
Auth or chooses another live session to make an operation authorized.

The internal `CredentialReference` stores realm, actor and canonical credential
ID for deferred source and scanner work. Its internal realms are `product` and
`legacy`; browser transports call them `named` and `demo`. A saved reference is
not a bearer token or public authentication input. Workers restore the exact
admitted reference and recheck their original scope before effects.

Source: [Demo session routing](../../apps/service/src/service.ts),
[staff password handling](../../apps/service/src/auth.ts) and
[CredentialAuthorities](../../apps/service/src/credential-authority.ts).

## Roles and permissions

| Authority | Grants | Does not grant by itself |
| --- | --- | --- |
| Named deployment operator | Explicit deployment account lifecycle and shared tenant provisioning duties | Tenant membership, workspace operation or run membership |
| Tenant `tenant-admin` | Tenant membership administration and workspace setup | An operating role or automatic run participation |
| Tenant `member` | Membership prerequisite for workspace access | Any particular workspace or action |
| Workspace `administrator` | Administration within current delegated scope | Run mutation authority |
| Workspace `facilitator` | Eligible operational and synthetic facilitation duty | Access outside its grant or participation in every run |
| Workspace `airport-agent` | Eligible operational duty within its scope | Facilitator-only scenario controls |
| Workspace `observer` | Authorized reads | Transaction capabilities or operating effects |
| Run membership | Participation in one original synthetic run under a run role | Tenant/workspace authority or access to its replacement |
| Field/schema grant | Explicit installation and field purposes | Core operational actions, broader source reads or all field purposes |
| Source action approval | Approval for a declared connection, action and interpretation | Actor transaction authority or a capability the adapter lacks |

Workspace grants can select capabilities explicitly. Omitting the capability
field uses the role's declared defaults; an empty array grants none. Observer
defaults omit transaction actions. Delegation cannot exceed the administrator's
current airline, station or capability scope.

The effective run role cannot exceed workspace authority. An observer or
administrator workspace grant yields an observer run role. An airport agent
cannot retain facilitator powers just because an older run membership says
facilitator. Named full operating views require the complete declared read
capability set. Station's filtered movement view has a narrower read purpose.

Field read, write, search, export and AI permissions are separate. Schema
preview, staff reference reads and source action approval have their own grants.
UI layouts and module visibility are not field security policies.

Source: [workspace policy](../../apps/service/src/tenancy.ts),
[run policy](../../apps/service/src/operating-application.ts),
[operator policy](../../apps/service/src/deployment-operators.ts) and
[schema permission contracts](../development/customer-schema-contracts.md).

Agent setup and execution rights form an additional explicit boundary. Native
operator or administrator status supplies no implicit AI permission. The
[agent authorization guide](agent-authorization.md) describes the implemented
foundation and its exact target, installation and mandate checks.

## Layered enforcement and revocation

```mermaid
flowchart TB
    Request["Request or deferred effect"] --> Credential["Exact current realm and device credential"]
    Credential --> Scope["Deployment, tenant, workspace and resource scope"]
    Scope --> Module["Module authority, availability and rollout"]
    Module --> Action["Current role, capability and field purpose"]
    Action --> Source["Source owner, generation and readiness when connected"]
    Source --> Facts["Mandatory facts, revisions and exact target"]
    Facts --> Commit["Effect admission and atomic local commit"]
    Commit --> Delivery["Current authority before protected delivery"]
```

This is a logical checklist. Each API applies the relevant checks in its own
order. A module must be authorized, available and rolled out. Connected writes
add source capability, ownership, health, freshness and action prerequisites.
Read projections filter records and fields against their actual resource scope.

Credential, grant or module changes can occur while a request waits. The server
retains the original credential and revalidates the relevant admission before
effects and protected delivery. Current checks also guard SSE and scanner
frames. A revoked credential cannot be replaced by a different device session
belonging to the same actor.

Logout deletes the current canonical session. Live and offline reset, disable and revoke
remove the account's device sessions while preserving the actor and historical
attribution. Tenant revocation also withdraws that actor's workspace grants.
Grant updates advance the visibility version. The client retires private data,
requests and subscriptions when its authority context changes.

Revocation can deny a reply after a command committed. It does not undo the
effect or erase its receipt. Current authorized original recovery resolves the
outcome. Durable simulator intents retain their established completion policy;
source and scanner work retain their own exact credential and restart fences.

Workspace invitations expire after fifteen minutes and redeem once. Redemption
checks the issuer's current delegation and cannot restore revoked membership.
Run invitations have a separate purpose and do not broaden workspace grants.

Source: [module admission](../../apps/service/src/product-platform.ts),
[workspace read context](../../apps/service/src/workspace-read-context.ts) and
[original recovery](operations-and-data.md#original-operations-and-recovery).
