# SaaS UI platform foundation

Date: 2026-10-06. Status: research and architecture proposal. No implementation,
dependency installation or production authentication change is included.
Undated official documentation was reviewed on this date; package publication
dates are identified below.

Build a new UI host beside the existing workstation. Give it one shared shell,
named-user authentication, tenant context, module navigation, feature rollout,
shared controls and consistent failure handling. Start with username/password
login and an authenticated shell; add OAuth later. Preserve the portable Node
service and its operational authority throughout the migration.

These are the user's requested direction and the architecture interpretation
below. Exact contracts, account provisioning, migrations and acceptance belong
to a subsequent specification.

## Repository evidence

The current [App](../../legacy/workstation/src/App.tsx) combines manual screen/tab
state, workspace selection, naming, scanner coordination and recovery. It
statically imports feature workspaces and handles `/scanner` through a pathname
check. Its shared [stylesheet](../../legacy/workstation/src/styles.css) is global.
This is a working application, but its navigation and shell are not a reusable
module host.

There is already a useful platform seam.
[platform-api.ts](../../legacy/workstation/src/platform-api.ts) fetches
`/platform/context`, exposes authorized tenants/workspaces and handles withdrawn
access. [Platform contracts](../../packages/contracts/src/platform.ts) define
workspace modes and scoped roles.
[Tenancy](../../apps/service/src/tenancy.ts) owns airline, station and capability
grants and revocation. Reuse those meanings rather than creating another tenant
model in the UI.

Existing [session routes](../../apps/service/src/service.ts) create an anonymous
actor that can be upgraded through a configured staff password. The
[password utility](../../apps/service/src/auth.ts) hashes and verifies that
password; it does not provide named product accounts. New authentication needs a
stable user-to-actor mapping that preserves memberships, receipts and audit
attribution. The [store](../../apps/service/src/store.ts) makes `sessions.actor_id`
unique and requires synchronous authority transactions. A named user with several
device sessions cannot simply reuse that session-table assumption. These are
backend integration changes, even though the new UI can be built separately.

The historical source distinguishes Lobby and Gate code and configuration
bootstrap, with the UI calling backend APIs. It does not establish requirements
for the new SaaS identity system or current technical stack.
[Captured architecture, page 29](../../context/source-captures/knowledge-transfer-2026-10-04/pages/029.txt).

## What the primary sources establish

Rippling publicly describes permission profiles that combine people scope,
accessible data/apps and permitted actions. It also describes configurable
profile layouts that change with the viewer's permissions. This supports the
user's shared-platform direction. It does not establish Rippling's internal
module loader, deployment topology or authorization implementation.
[Permissions](https://www.rippling.com/en-GB/platform/permissions),
[Configurable profiles](https://www.rippling.com/blog/configurable-profiles-launch),
[earlier platform investigation](rippling-platform-extensibility.md).
Direct fetching of those Rippling pages returned 403; their indexed first-party
contents were reviewed. No authenticated Rippling tenant was inspected.

React Router's current Data Mode adds loaders, actions, pending states and error
handling while retaining control over bundling and server abstractions.
Framework Mode adds a Vite plugin, generated route types and automatic splitting.
The modes are architectural choices, not different permission models.
[Mode guide](https://reactrouter.com/start/modes).

Data route objects support `lazy` implementations and route `handle` metadata.
The router can know lightweight paths before loading components and loaders.
This supports an explicit module registry without runtime federation.
[Route objects](https://reactrouter.com/start/data/route-object),
[route discovery distinction](https://api.reactrouter.com/v8/functions/react-router.createBrowserRouter.html).

Vite supports dynamic imports, CSS Modules and CSS splitting for asynchronous
chunks. Its backend integration guide supports serving assets through an
existing backend. Those mechanisms do not require a hosted frontend service.
[Features](https://vite.dev/guide/features.html),
[backend integration](https://vite.dev/guide/backend-integration).

Webpack Module Federation combines independent builds at runtime. Its shared
dependency configuration includes version selection and singleton behavior.
Cam Jackson's original engineering article, completed June 19, 2019, describes
independent delivery as a core microfrontend benefit, alongside dependency,
integration and operational costs. These are tradeoffs, not requirements for
every modular application.
[Federation mechanism](https://webpack.js.org/plugins/module-federation-plugin),
[original microfrontend article](https://martinfowler.com/articles/micro-frontends.html).

OpenFeature separates the evaluation API from a provider that connects to an
in-house, open-source or commercial flag system. The Node SDK supports targeting
context and request context propagation. Its browser SDK uses resolved flag
values and synchronous evaluation after initialization; context changes can
require provider reconciliation. Flags therefore need explicit readiness and
tenant-transition handling.
[Evaluation API](https://openfeature.dev/docs/reference/concepts/evaluation-api/),
[Node SDK](https://openfeature.dev/docs/reference/sdks/server/javascript/),
[Web SDK](https://openfeature.dev/docs/reference/sdks/client/web/).

OWASP recommends server-side permission checks on every request and default
denial. Its microfrontend guidance states that route guards and hidden controls
only affect presentation. Scripts in one page share access to exposed origin
state; module boundaries and storage prefixes are not security isolation.
[Authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html),
[microfrontend boundaries](https://cheatsheetseries.owasp.org/cheatsheets/Micro_Frontend_Security_Cheat_Sheet.html).

## Proposed architecture: a modular monolith UI

Use `apps/platform-ui` for a separate React/Vite entry under `/app/*`. Keep the
current root workstation as the working reference. Serve both through the same
Node origin, deployment and existing database. The application grows through
lazy modules in one reviewed build.

```mermaid
flowchart LR
  Legacy[Existing workstation entry] --> API[Shared Node service]
  Host[New platform UI at /app] --> API
  Host --> Shell[Session and tenant shell]
  Shell --> Registry[Compiled module registry]
  Registry --> Modules[Lazy feature modules]
  Modules --> API
  Shell --> UI[Shared Radix controls and tokens]
  API --> Identity[Named identity and actor mapping]
  API --> Policy[Tenant grants and rollout decisions]
  API --> Authority[Existing operational authority and receipts]
```

**Interpretation:** this provides module ownership and incremental migration
without independent module servers or deployment pipelines. Lazy loading reduces
initial work; it does not create independent deployment or hide code from users.
Never place credentials, protected records or authoritative permissions in
module source. Authorization still applies when an API is called directly.

Reconsider federation when independent teams demonstrably need independent
release schedules and can operate versioned host contracts, dependency
coordination, remote failures and rollout compatibility. A future extraction
would still preserve common server authorization and operational contracts.

Start feature modules as directories with explicit public exports. Extract
workspace packages when ownership or reuse warrants them. Avoid creating a new
package for every page. Modules may depend on shared contracts, UI controls and
platform clients; the shared UI package must not depend on feature modules or
airline service implementations.

Enforce public-import boundaries through lint rules, rather than directory names
alone. ESLint's `no-restricted-imports` can prohibit internal cross-module paths.
[Rule documentation](https://eslint.org/docs/latest/rules/no-restricted-imports).

## Shell, identity and tenant bootstrap

The shell owns login/session status, tenant and workspace selection, navigation,
theme, overlays, global connectivity and access-change feedback. Modules own
their domain screens and local interaction state.

Username/password is the first authentication method. OAuth should later attach
to the same canonical user and application session. Authentication proves
identity; the existing service resolves tenant membership, scoped roles,
capabilities and resource/action access. Login alone must not create tenant-admin
authority or inherit the current shared staff-password privilege.

Propose one authenticated bootstrap response containing the canonical actor,
authorized tenant/workspace choices, filtered module availability, coarse
capability projections, resolved rollout values and a revision/generation.
Resource/action eligibility remains a fresh service decision. A browser-selected
tenant identifies requested scope; the server verifies the selection.
Evolve the current platform-context contract or version it explicitly; avoid
keeping separate bootstrap endpoints with competing access semantics.

Treat loading, unauthenticated, unauthorized and unavailable as distinct states.
Do not briefly render a privileged default while context is loading. A logged-in
user with no eligible workspace receives a clear empty state. Failed bootstrap
does not become an empty permission list or successful login.

Tenant changes stop old subscriptions, cancel irrelevant reads, clear private
projections/drafts and await the next authorized bootstrap. Scope client state
by actor, workspace and installation; ignore earlier-generation responses.
Logout/revocation also close SSE and reader/scanner connections. Pending commands
retain original scope, targets and immutable identity for authorized recovery;
switching tenants cannot reinterpret them. Server enforcement continues. A
context change should warn about unsaved work before leaving when feasible;
withdrawn access still removes unauthorized data immediately.

## Authentication candidate and integration proof

**Recommendation:** investigate Better Auth as the first authentication library.
It documents a native `node:sqlite` adapter and schema generation/migration. This
matches the existing Node/SQLite direction without requiring a new identity
server. Exact integration with our transaction and lifecycle rules is untested.
[SQLite adapter](https://better-auth.com/docs/adapters/sqlite).

Its username plugin adds username/password sign-in to email/password accounts.
Account creation still requires email and name. Propose administrator-provisioned
staff accounts with a work email and globally unique normalized username for the
first slice. Public registration and tenant-local duplicate usernames are not
assumed requirements.
[Username plugin](https://better-auth.com/docs/plugins/username).

Better Auth supplies password hashing and password lifecycle endpoints. Reset
delivery and account provisioning still need an application-owned flow. Its
generic OAuth plugin supports OAuth/OIDC providers, allowing later identity
connections to use the same account model with an explicit linking policy.
[Email/password](https://better-auth.com/docs/authentication/email-password),
[OAuth/OIDC](https://better-auth.com/docs/plugins/generic-oauth).

The published Node integration supplies `toNodeHandler` and header conversion.
Mount the auth handler before the current application body/session handling; an
Express migration is not implied. Keep the existing operational API's origin and
CSRF checks. The auth library's endpoint protections do not automatically cover
the service's other routes.
[Node integration source](https://github.com/better-auth/better-auth/blob/main/packages/better-auth/src/integrations/node.ts),
[integration guide](https://better-auth.com/docs/integrations/express),
[security behavior](https://better-auth.com/docs/reference/security).

Use same-origin cookies and a database-backed product session. Disable cookie
session caching initially: the library documents that a revoked cached session
can remain valid until its cache expires. Avoid secondary session storage in this
first integration.
[Cookies](https://better-auth.com/docs/concepts/cookies),
[session caching and revocation](https://better-auth.com/docs/concepts/session-management).

Configure durable auth rate limits and trusted proxy handling. The documented
default limiter is production-enabled and in memory; direct `auth.api` calls do
not run the endpoint limiter. Browser sign-in should use the mounted endpoint.
[Rate limits](https://better-auth.com/docs/concepts/rate-limit).

Do not adopt the Organization plugin as a competing tenant/role authority. Keep
the existing memberships, workspace grants, station/airline scope and field
policies. An authentication library is useful here without replacing that model.
[Organization plugin](https://better-auth.com/docs/plugins/organization).

**Proposed bridge, requiring a spike:** Better Auth owns one canonical product
session store. Do not copy its sessions into the current `sessions` table.
Validate the browser credential at HTTP/SSE/scanner admission, then resolve a
durable user-to-actor mapping and an internal principal handle. Within the
existing synchronous authority transaction, a narrow service adapter rechecks
that same canonical session record, expiry, user association and account status,
then the current grant/resource policy. Stream delivery and queued dispatch use
the same current-principal check. Hooks may close connections promptly; they are
not the only enforcement. Receipts remain attached to the stable actor across
logins and device sessions.

Better Auth documents session records and configurable schema names. It does not
document the synchronous authority adapter proposed here. Pin explicit table and
column names, validate them at startup, and prove timestamp encoding, revocation,
transaction ordering and upgrades through public tests. Domain modules should
consume a principal interface, not cookie formats or auth table names.
[Database contract](https://better-auth.com/docs/concepts/database).

This bridge is the main integration uncertainty. If it cannot preserve existing
admission/dispatch semantics cleanly, settle that boundary before moving write
workflows. Legacy anonymous demo credentials need explicit mode boundaries and
must not authenticate the new product shell. Do not implicitly claim old
anonymous actors as named accounts.

Auth.js Credentials would leave more account, password and lifecycle work in our
application. Keycloak offers an independent identity service, but adds a server
and a supported production database beyond the current SQLite baseline. Neither
is the preferred first slice; a later OIDC connection can remain an option.
[Auth.js Credentials](https://authjs.dev/getting-started/authentication/credentials),
[Keycloak database requirements](https://www.keycloak.org/server/db).

## Module registry and route contracts

Use a build-time allowlist, not tenant-provided JavaScript URLs. A module
definition should expose:

| Contract | Purpose |
| --- | --- |
| Stable module ID and contract version | Identify code independently of labels or navigation order |
| Route paths and explicit lazy import | Enable deterministic matching and code splitting |
| Navigation and search metadata | Supply titles, icons, grouping and breadcrumbs consistently |
| Entitlement, required capability and rollout key | Derive presentation from server context |
| Error/pending behavior and cleanup contract | Contain failures and stop subscriptions on exit |

The shell derives visible navigation from registered modules, server availability,
actor scope and rollout state. Direct URLs run the same presentation policy and
receive useful unavailable/denied states. This is a UX contract, not server
authorization and not a guarantee that chunks cannot be downloaded or prefetched.

Use React Router Data Mode initially. Keep paths and small metadata eager; import
heavy screen implementations lazily. Preserve the current typed HTTP clients and
service endpoints. Browser route loaders fetch authorized projections; route
actions delegate to the existing command client rather than inventing generic
mutation semantics. A parent screen guard must not be the only control on data
requests.

The shell supplies an error boundary and navigation recovery. A failed module
chunk should not destroy login or tenant selection. Deployment needs consistent
HTML/assets and a recoverable stale-chunk response. Reloading must recover
pending receipts rather than recreate commands.

## Flags, entitlements and permissions

Keep three separate questions:

| Question | Owner |
| --- | --- |
| Is this feature available to the tenant/install? | Product/capability entitlement |
| May this actor read or act on this resource? | Server authorization |
| Should this eligible actor receive this release? | Feature rollout policy |

For example, Station Board module availability is distinct from `flight.read`
and station scope, and from a flag selecting the new board presentation. Keep
module availability separate from adapter-supported operational capabilities.
Use existing authorization semantics wherever they already express the needed
access; do not add arbitrary module strings to operational grants.

**Proposal:** evaluate initial rollout decisions on Node using trusted session,
tenant and workspace context. An OpenFeature provider can adapt a small
versioned in-house configuration; it does not require a commercial flag service.
Send an allowlisted resolved snapshot to the shell. Add the React/Web SDK only
when browser-side evaluation and live provider behavior offer a concrete benefit.

Use stable identifiers for cohort selection and minimize personal data in
evaluation context. OpenFeature explicitly cautions that providers may handle or
persist that data.
[Evaluation context](https://openfeature.dev/docs/reference/concepts/evaluation-context/).

Each flag needs a code default, owner, rollout purpose, retirement condition and
compatibility behavior. Missing/unready rollout data defaults to the reviewed
safe path. A flag never grants tenant membership or permission. If an API feature
must be disabled, enforce that server-side as well.

Disabling new boarding initiation must not erase an in-flight request or its
recovery path. Retain receipt lookup and authorized status/recovery presentation.
A UI rollback can return a module to the legacy route only after pending work
has a safe handoff. Feature flags do not reverse committed operational facts.

## Shared controls, tokens and style boundaries

Use the selected shadcn/Radix foundation inside an owned `packages/ui`, with
shared tokens, icons, focus treatment, density, status patterns and overlays.
Radix is a durable primitive layer; the owned component API contains library
changes so feature screens do not depend directly on primitive internals.
Keep module-specific domain meaning outside raw primitives. Forward required
handlers, refs and accessibility props through wrappers. Radix leaves styling
and functional layout to the application.
[Composition](https://www.radix-ui.com/primitives/docs/guides/composition),
[styling](https://www.radix-ui.com/primitives/docs/guides/styling).

Separate old/new HTML entries and styles during parallel development. Navigate
to the reference application through a document transition. Do not mount its
global stylesheet inside the new shell. Propose Tailwind utilities and semantic
tokens for shared controls and layout, with CSS Modules for specialist custom
components. Feature modules must not add global selectors or their own resets.
Own one reset in the shell and place overlays in a themed shell layer. Tailwind's
Preflight is a global base-style opinion; its docs provide an omission path when
integrating existing applications.
[Preflight](https://tailwindcss.com/docs/preflight).

The design goal remains Linear-inspired: compact, modern and readable. Define
typography, spacing, surface/border colors, focus, density and semantic operational
status once. New custom controls use these same tokens. Keep keyboard and scanner
focus behavior explicit in dense operational screens. A shared header, stable
navigation, contextual command area and consistent loading/error language matter
more than selecting every component from one vendor.
[Earlier UI research](open-source-airline-ui-platform.md).

Use Storybook for the owned component catalog, with loading, empty, error,
read-only, disabled, compact and theme variants. A component is promoted to shared
UI when it has a stable reusable purpose, not merely because one screen uses it.
Keep permission decisions in the platform layer and operational meaning in domain
components. Shared controls should not import auth clients or tenant grants.
[Storybook purpose](https://storybook.js.org/docs).

## Existing frameworks and current compatibility

Refine supplies headless providers for data, routing, access, notifications and
live updates. It can help a CRUD-heavy administration module. Adopting it as the
whole shell is not necessary to gain modularity, and its frontend access checks
still do not replace service enforcement.
[General concepts](https://refine.dev/core/docs/guides-concepts/general-concepts/).

Backstage demonstrates explicit plugin IDs, routes, APIs and shared extension
boundaries. Its product is a developer portal around a software catalog, with
its own framework/tooling. Borrow the contract discipline; do not add that
platform solely to host airline screens.
[Frontend plugins](https://backstage.io/docs/frontend-system/architecture/plugins/),
[technical purpose](https://backstage.io/docs/overview/technical-overview/).

Publisher metadata reviewed on 2026-10-06:

| Candidate | Latest publication | Declared compatibility |
| --- | --- | --- |
| [Better Auth](https://registry.npmjs.org/better-auth/latest) | 1.7.7; MIT | React 18/19 peers; Node integration and documented native SQLite adapter; no package engine minimum declared |
| [React Router](https://registry.npmjs.org/react-router) | 8.4.0; 2026-09-15; MIT | React/DOM >=19.2.7; Node >=22.22.0 |
| [Framework tooling](https://registry.npmjs.org/%40react-router%2Fdev/latest) | 8.4.0 | Vite 7/8 and TypeScript 5/6/7 |
| [OpenFeature Node](https://registry.npmjs.org/%40openfeature%2Fserver-sdk) | 1.23.0; 2026-07-28; Apache-2.0 | Node >=20; matching Core peer |
| [OpenFeature Web](https://registry.npmjs.org/%40openfeature%2Fweb-sdk) / [React](https://registry.npmjs.org/%40openfeature%2Freact-sdk) | 1.10.0 / 1.4.1; 2026-07-28 / 2026-06-19; Apache-2.0 | React SDK React >=16.8; compatible Web/Core peers |

These declared ranges fit the direction of the existing pinned stack. They do
not prove integration. The first slice should verify exact pins, same-origin
serving, deep links, session expiry, denied requests, tenant transitions, lazy
failures and style separation.

Include the read-only Station Board in the first usable platform slice. Its
existing service checks `flight.read` and station scope. It can prove module
registration, routing, grants and rollout without introducing an operational
write migration.
[Existing Station Board authorization](../../apps/service/src/station-board.ts).

## Delivery and migration plan

The user favors a parallel workflow over a rewrite. Use a thin end-to-end slice,
then extend the foundation through actual migrations. The following order is a
proposal, not a schedule or completed acceptance evidence.

1. **Specify boundaries and prove identity compatibility.** Write an ADR for the
   parallel host, canonical identity/session store, module contract and ownership
   rules. Define account provisioning, recovery and the stable actor mapping.
   Spike Better Auth against the pinned Node/SQLite/TypeScript stack. Prove two
   device sessions, sign-out/revocation, restart, account disablement, migrations
   and admission rechecks without changing operational meanings. Resolve schema
   and transaction coupling before committing to the auth integration.
2. **Deliver one usable platform slice.** Add the new `/app` entry, shared tokens,
   the first owned controls and their catalog. Implement username/password login,
   session restore, logout, an authenticated shell, workspace selection, bootstrap
   and a compiled lazy module registry. Add the Station Board using existing
   authorized APIs. Prove denied access and a server-resolved rollout switch as
   part of this slice, so the foundation includes more than a login screen.
3. **Make migration repeatable.** Enforce public imports and style ownership.
   Give every module consistent route/error/loading/cleanup behavior. Add small
   platform helpers for permission presentation and flag decisions. Include
   denied direct links, unavailable modules, expired sessions and no-workspace
   states. Add correlation across bootstrap, API errors and existing operational
   audit records. Keep flags versioned; defer a general flag-management UI until
   there is a concrete need.
4. **Migrate in increasing operational risk.** Move read-only workspaces first.
   Move tenant configuration and customer-field administration after their field
   policy and draft-state parity is demonstrated. Then move passenger workflows,
   Gate and paired scanner behavior. Preserve the existing command clients,
   envelopes, receipts and recovery identities. Keep the reference routes until
   each module passes parity; retire them individually after a safe handoff.
5. **Expand identity and distribution when justified.** Add OAuth/OIDC with
   explicit account linking to existing users. Add deployment/tenant entitlements
   as commercial requirements become concrete. Revisit independent module
   servers only when teams need independent releases. More screens alone do not
   require federation.

The service currently serves one asset root with an SPA fallback. The parallel
host needs deliberate routing for `/app/*`, its assets and deep links before the
legacy fallback, plus both outputs in the existing container. No new hosting
provider is necessary. Separate documents prevent legacy global CSS from entering
the new shell; they do not isolate same-origin scripts for security.
[Current static serving](../../apps/service/src/service.ts),
[portable deployment decision](../adr/0002-portable-persistent-service.md).

Preserving reference routes does not imply a database rollback. Before deploying
new auth tables, define a backup and compatibility plan for older binaries.
Maintain one writable service instance until the accepted deployment/storage
architecture changes. Building the UI foundation does not establish multi-region
or horizontally scaled backend readiness.

## Acceptance proposed for the first slice

Use two synthetic tenants and named users with distinct existing grants. Cover:

| Case | Observable proof |
| --- | --- |
| Login, restore and multiple devices | Stable actor identity; separate sessions; restart retains accounts; logout revokes the intended session |
| Tenant/module policy | Only eligible modules appear; direct URLs show the proper state; direct API calls enforce current grants and station scope |
| Flag changes | Eligible users receive the selected UI; disabled API initiation is rejected where applicable; flags cannot elevate access |
| Context races | Hold tenant A's request, switch to B, then release A; no A data or draft enters B's view |
| Revocation | Revoke session or grants while a request/subscription is active; subsequent admission and stream delivery cannot use stale authority |
| Shell and assets | Deep-link reload works; failed lazy chunks are contained; old/new styles do not bleed across entries |
| Shared controls | Keyboard navigation, labels, focus restoration, density and theme states work in the catalog and actual first module |

Later write-module migrations additionally prove lost-reply recovery, queued
dispatch, current authority at effects, flag-off recovery and immutable original
receipt identities. Do not claim these properties from the read-only pilot.
Use version-2 acceptance plans, controlled ordering and separate Standards/Spec
review evidence under the repository's
[execution workflow](../agents/execution-workflow.md).

The research supports a parallel modular UI host with shared server authority.
The first implementation should produce login, an authorized shell and one real
module. It should establish tested contracts that the next module can reuse.
This note is research and a migration proposal; no production readiness or exact
dependency integration has been demonstrated. No Vercel or Worldstream dependency
is proposed.
