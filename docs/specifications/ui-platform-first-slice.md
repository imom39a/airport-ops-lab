# UI platform first slice

The 2026-10-10 [primary app cutover](../specifications/ui-platform-primary-app.md)
supersedes the parallel root-entry requirement. The earlier contract below
records the migration period. Authentication, authority and module boundaries
still apply.

Date: 2026-10-06. Status: implementation authorized by the user's `to-spec` and
`implement-spec` request. This specification synthesizes the agreed platform
direction. It covers one read-only module beside the existing workstation.

## Problem Statement

The airline application needs a stable UI platform before more workflows are
added. Authentication, workspace context, access-dependent navigation, feature
rollout and shared styling need consistent ownership. Today the working
workstation combines these concerns with operational screens and global CSS.
Adding screens this way would make coordinated changes increasingly difficult.

The user wants a compact modern appearance inspired by Linear, reusable Radix
controls, and room for custom airline components. The existing application must
remain useful while the new platform proves itself.

## Solution

Build a separate application entry beside the existing workstation. A named
employee signs in with a username and password, selects an authorized workspace,
and opens Station Board when current access and rollout permit it. The server
remains the authority for identity, workspace scope and data access.

Give this application a shared shell, an explicit module registry, centrally
owned controls and tokens, consistent failure states, and a component catalog.
Serve both applications through the existing portable Node deployment. Reuse
the existing station read model, emulator and connected adapters. This establishes
contracts for subsequent migrations without rewriting operational workflows.

## User Stories

1. As an airport agent, I want to sign in with my own username and password, so that my access and work have a stable identity.
2. As an airport agent, I want a restored session after refreshing the page, so that I can return without repeating login unnecessarily.
3. As an airport agent, I want invalid credentials to produce a clear generic error, so that I can correct them without exposing account details.
4. As an airport agent, I want logout to end the current session, so that the workstation cannot continue using my access.
5. As an airport agent, I want separate device sessions, so that using another workstation does not change my actor identity.
6. As a local operator, I want to provision named accounts deliberately, so that the first release does not need public registration.
7. As a local operator, I want to reset a password and disable an account, so that I can recover or withdraw employee access.
8. As a local operator, I want account changes to survive a service restart, so that identity does not depend on process memory.
9. As a tenant administrator, I want to grant a provisioned actor access through existing membership and workspace rules, so that login does not invent a second permission system.
10. As an employee, I want only my authorized tenant and workspace choices, so that unrelated customer information is not exposed.
11. As an employee with no workspace grants, I want a clear empty state, so that successful login is not mistaken for operational access.
12. As an employee, I want a stable shell during bootstrap, so that privileged content does not flash while access is loading.
13. As an employee, I want to select another authorized workspace, so that navigation and data follow the selected operational context.
14. As an employee, I want delayed results from my previous workspace discarded, so that they cannot appear in the new context.
15. As an employee whose access changes, I want protected data removed and a clear explanation, so that stale access does not remain usable.
16. As an employee, I want the same access decision on navigation and direct links, so that a bookmarked route behaves predictably.
17. As an employee, I want unavailable modules distinguished from denied access and network failures, so that I know what action is possible.
18. As an employee with Station Board access, I want inbound and outbound flights through the established station contract, so that the new shell preserves operational meanings.
19. As an employee, I want station and airline scope applied to reads, so that visible flights match my current grant.
20. As an employee, I want connected observations and emulator records to use the same module, so that customer integrations do not require screen forks.
21. As an employee, I want missing facts and source limits shown explicitly, so that the UI does not invent operational evidence.
22. As an employee, I want exact flight details to retain source and dated-flight identity, so that a label does not select a different operation.
23. As an employee, I want refresh and paging to stay bound to the active context, so that stale responses cannot replace current information.
24. As a local operator, I want a server-controlled Station Board rollout switch, so that I can enable or withdraw the new presentation deliberately.
25. As a tenant administrator, I want rollout to respect existing permissions, so that a flag cannot elevate an employee's access.
26. As an employee, I want a withdrawn module to leave the rest of the shell usable, so that I can choose another context or sign out.
27. As an employee, I want a failed module load to have a contained recovery state, so that it does not destroy my login and workspace selection.
28. As an employee, I want deep-link reloads to work, so that navigation survives refresh and bookmarks.
29. As a keyboard user, I want labeled controls and predictable focus, so that the login, shell and board remain usable without a mouse.
30. As an employee, I want consistent compact typography, spacing, status treatment and theme, so that the application stays readable as modules grow.
31. As a UI engineer, I want reusable controls with documented states, so that new screens use the same visual and interaction conventions.
32. As a UI engineer, I want enforced public import and style boundaries, so that features do not become coupled through component internals or global selectors.
33. As a UI engineer, I want custom airline controls to use the shared tokens, so that specialist components can evolve without a separate design system.
34. As a local operator, I want the current workstation to remain reachable, so that existing passenger and scanner demonstrations continue during migration.
35. As a local operator, I want configuration failures to be explicit and secrets omitted from output, so that initial setup is reproducible.
36. As a future integrator, I want identity and module contracts that can accept OAuth and more modules later, so that this slice does not force a new permission model.

## Implementation Decisions

- Keep React, TypeScript, Vite, one Node HTTP origin, SQLite persistence and one
  writable service instance. Add a separate application entry under `/app` with
  its own assets and document. Preserve the existing root workstation and scanner
  routes. Development and production commands build and serve both entries.
- Use Better Auth with its username plugin and native SQLite adapter if the
  pinned-stack integration proof passes. Pin dependencies and generated auth
  schema. Do not replace it with a hand-built password/session implementation.
  Identity integration failure must be resolved before completing the slice.
- Provision accounts through a local operator CLI. Require name, work email and
  a globally unique normalized username. Read passwords through standard input
  or an equivalent non-logged secret input. Provide create, password reset,
  disable/enable and session revocation. Commands honor the existing writer
  lifecycle; documentation explains when the running service must be stopped.
  Local authority is deliberate and does not imply automatic tenant membership.
- Disable public signup. Do not provide email reset delivery in this slice.
  Local assisted password reset is the initial recovery method. Configure a
  persistent authentication secret without a production fallback secret.
- Better Auth owns one canonical database-backed product session store. Keep
  cookie session caching and secondary session storage disabled initially. Use
  same-origin HttpOnly cookies, Secure on HTTPS, explicit origin checks, durable
  login rate limits and the existing operational API's CSRF protection.
- Restrict live auth endpoints to username sign-in, session retrieval and logout.
  Use explicitly coordinated single-row runtime database operations without
  asynchronous multi-statement auth transactions on the shared connection.
  Complete migrations before listening; provisioning/lifecycle runs offline under
  the writer lease. Do not add asynchronous database-writing hooks. Confirm
  canonical session deletion before reporting successful logout. Prove concurrent
  auth and legacy operational activity; revise this ownership contract before
  enabling richer live account endpoints later.
- Maintain a durable named-user-to-actor mapping independent of device sessions.
  Existing memberships, grants, audit records and receipts retain actor identity.
  Anonymous demo sessions cannot authenticate the product shell. Named sessions
  do not gain the shared staff flag or dedicated bootstrap-operator authority.
- Resolve product credentials at HTTP admission and use a narrow current-principal
  interface for synchronous authority checks. Recheck canonical session existence,
  expiry, account status and current grants at product read admission and before
  returning authorized projections. Encapsulate version-specific auth schema
  reads. Give the first product APIs an explicit realm, separate from legacy
  cookie selection. Reuse authorized station readers beneath that boundary.
  Preserve legacy read, stream, command and scanner session checks unchanged;
  migrating those paths to named credentials belongs to their later slices.
  Product cookies alone do not authenticate legacy operational APIs.
- The actor directory accepts provisioned named actors for existing grant APIs
  even while signed out. Product bootstrap includes only explicitly authorized
  memberships and workspace choices. The public demo is not implicitly inserted.
- Add a versioned authenticated bootstrap over the existing platform-context seam.
  It returns a sanitized identity, CSRF data where needed, authorized context,
  module availability, resolved rollout decisions and revision information. The
  browser cannot supply authoritative actor, grants or entitlement decisions.
- Keep deployment/tenant module availability, actor authorization, adapter
  capabilities and rollout distinct. Use OpenFeature server evaluation with a
  small server-owned configuration provider. Give Station Board a stable rollout
  key and explicit default. Support tenant-specific overrides through server
  configuration; no flag-management application is required.
- The browser receives resolved flag values, not targeting rules or secrets.
  A rollout change takes effect on fresh bootstrap/refresh and current product
  module admission. The server does not disable an existing legacy authorized
  station API merely because the new UI presentation is withdrawn.
- Use a compiled allowlist of module IDs, route and navigation metadata, lazy
  implementations, access/rollout keys and lifecycle ownership. Use React Router
  Data Mode. Keep permission-aware presentation in platform helpers. All protected
  reads still use current server authorization.
- The shell owns session status, workspace selection, navigation, theme, global
  connection/failure feedback and context revisions. Modules own domain screens
  and local interaction state. Empty, loading, signed-out, denied, unavailable
  and failed states have distinct presentations.
- Context changes abort irrelevant reads, ignore old-generation results, stop
  refresh timers and clear protected projections. Do not reinterpret a pending
  command or recovery record under a new actor/workspace. This module performs
  no operational writes. Existing command and scanner regressions remain required.
- Implement Station Board through the existing typed station endpoint and shared
  emulator/connected provider boundary. Include scoped station selection,
  arrivals/departures, established date/upcoming filters, refresh/paging and exact
  read-only flight details. Preserve unavailable facts, zone/clock/source context
  and station visibility versus departure authority. Do not import the legacy
  global stylesheet or introduce screen-local operational fixtures.
- Provide explicit offline observer assignment to an existing synthetic run for
  the named-user emulator demonstration. Validate the actor, run and current
  workspace scope under the writer lease. This assignment neither creates an
  operational run through product login nor broadens a workspace grant. Preserve
  run membership/revocation checks on board, context and exact-detail reads.
- Own reusable Radix-based controls behind a shared UI package. Use semantic tokens
  and Tailwind for shared controls/layout; use CSS Modules for specialist custom
  rules. The shell owns the global reset and themed overlays. Feature modules
  cannot import other feature internals, raw primitive internals or service code.
  UI controls cannot import authentication or domain service clients. Enforce
  these boundaries in repository checks.
- Add a Storybook catalog using the same owned controls and tokens. Cover inputs,
  buttons, selection, dialogs and common status/loading/error patterns with the
  states used by the first slice. Avoid creating a large speculative UI library.
- Contain lazy-load and request failures. Deep-link reloads use the correct entry;
  missing assets are not answered with HTML. Offer module retry or navigation
  recovery without dropping session/context. Keep legacy and new styles separate.
- Preserve the current deployment and data schema compatibility expectations.
  Document backup, migration and provisioning before rollout. Keep authentication
  secrets and operational/customer records out of the component catalog.

## Testing Decisions

- Reuse the user-selected public browser and HTTP seams from the repository's
  execution workflow. Observe identity persistence through restart and public
  responses. Use CLI input/output for provisioning behavior. Do not add private
  helper or table-shape unit tests as substitutes for these behaviors.
- Follow TDD: preserve a failing public probe, implement that behavior, then make
  the same probe pass. Use independent synthetic users, tenants and provider
  records, not expectations calculated from production implementation.
- Test login errors, restored sessions, stable identity across devices, scoped
  logout, password reset, account disablement, rate limiting, cross-origin/CSRF
  denial and anonymous-versus-product credential separation.
- Test no-workspace bootstrap, tenant/workspace membership, direct-link and direct
  API denials, station/airline scope, entitlement versus rollout, and fresh policy
  after revocation. A login must not manufacture tenant-admin authority.
- Hold a previous-workspace browser request, change context, then release it.
  Assert that old data cannot appear in the new view. Revoke identity/grants during
  product reads and inspect subsequent public outcomes. Keep existing legacy
  subscription/command protection paths regressed; this read-only pilot does not
  establish named-user operational stream or dispatch acceptance. A route guard
  alone is not evidence.
- Prove Station Board against both the emulator and an independent connected
  backend with distinct records. Check source/clock/unavailable meanings and exact
  flight identity. Preserve the existing station and passenger/scanner regressions.
- Test deep-link reload, contained chunk failure, missing assets, keyboard focus,
  theme/density, and separate document styles through built production assets.
  Storybook stories describe actual first-slice controls, not screenshots alone.
- Reuse the existing browser request barrier, station/provider fixtures, restart
  harness, production build receipt and checked acceptance runner. Final version-2
  criteria and cases bind tests, current source, logs and ticket text. Independent
  Standards and Spec review must resolve findings before closure.

## Out of Scope

- Migrating passenger editing, boarding, Gate, scanner or customer schema screens.
- New airline transaction semantics or a replacement command/receipt authority.
- OAuth/OIDC delivery, public signup, invitations, MFA and email delivery. Keep
  integration space through the canonical identity boundary.
- A full permission administration product, billing/plan engine, flag console,
  tenant-supplied code, custom module marketplace or arbitrary script loading.
- Independent module servers, runtime federation, a new hosting provider,
  PostgreSQL, multiple writable instances or a Worldstream dependency.
- Claiming production certification or real-airline connector acceptance from
  synthetic first-slice evidence.

## Further Notes

The user authorized specification and implementation on 2026-10-06. Existing
public test boundaries and controlled transition testing were selected in the
repository workflow; the current seam check asks about those same boundaries.
No additional interview or product approval is required for routine decisions.

The research remains the rationale, not executable acceptance evidence:
[SaaS UI platform foundation](../research/saas-ui-platform-foundation.md).
The local tracker records the implementation graph and checked proof. Exact
dependency compatibility must be demonstrated in this effort.
