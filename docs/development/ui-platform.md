# Run and extend the UI platform

The named employee platform opens at `/app/`. Deliberate Demo entry opens at
`/app/demo`. The paired reader opens from Gate in a separate `/app/scanner`
document. One Node service serves the platform documents and APIs from one
origin. `/` opens `/app/`. The [primary app specification](../specifications/ui-platform-primary-app.md)
owns the cutover. Archived source and explicit comparison commands live in
[legacy](../../legacy/README.md).

The platform uses a workspace shell, compiled lazy modules, owned Radix controls,
semantic tokens and scoped feature styles. Home, Passenger Desk, Gate, Lab,
Station Board, Sources, Customer fields and Client names share the operating
host. Administration is global at `/app/administration`; it needs no selected
workspace. The [operating runtime guide](ui-platform-operating-runtime.md)
explains exact selection, current authorization, live delivery and uncertainty.
The [shared controls guide](ui-platform-controls.md) covers the component library.

Named login creates no tenant, grant, staff role or public demo. Named Originals
open at `/app/originals`; Demo Originals open at `/app/demo/originals`. Recovery
keeps its original actor, credential realm, installation and submitted intent.
The [migration specification](../specifications/ui-platform-full-migration.md)
and checked acceptance record govern parity; a served route alone is not proof.

## Configure a persisted installation

Use the pinned runtime and frozen dependencies. Agent commands use the wrapper:

```sh
scripts/agent-env.sh --doctor
scripts/agent-env.sh pnpm install --frozen-lockfile
scripts/agent-env.sh pnpm hooks:install
```

Create protected deployment configuration outside Git and served assets. Use
these settings for the service and every offline account command:

| Setting | Purpose |
| --- | --- |
| `OPS_PRODUCT_AUTH_ENABLED=true` | Enables the named account realm |
| `OPS_AUTH_SECRET` | At least 32 characters; persist it across restarts and restore |
| `OPS_DATABASE_PATH` | The retained SQLite file; the service and CLI use the same path |
| `OPS_ORIGIN` | Exact browser origin, including scheme, hostname and port |
| `OPS_PRODUCT_PLATFORM_CONFIG_PATH` | Operator-owned module configuration outside assets |
| `OPS_STAFF_PASSWORD_HASH` | Separate explicit Demo staff credential |

There is no enabled identity fallback secret. Generate the authentication secret
with a secret manager or local secure random source. Do not put it in frontend
configuration, tracked files, catalog stories or command output. Generate the
Demo staff hash with `scripts/agent-env.sh pnpm staff:hash`; store its output
in protected deployment configuration. It does not become a product password.

`pnpm dev` uses `http://127.0.0.1:4317` as the browser origin. Its proxies connect
the platform Vite server and backend. For the built service, use
`http://127.0.0.1:4318` or the configured HTTPS public origin. Keep the same origin
in the browser, service and account CLI. Product cookies are HttpOnly and
SameSite=Lax; HTTPS sets Secure. Origin checks protect auth mutations. The durable
login limit is five requests per socket peer in fifteen minutes. A reverse proxy
shares that peer bucket until a trusted proxy policy is explicitly designed.

The ordinary `pnpm dev` and `pnpm start` commands load an untracked `.env` from
the checkout. When configuration lives in a protected external environment file,
launch the same entries explicitly after installing/building:

```sh
scripts/agent-env.sh node --env-file=/protected/location/platform.env scripts/dev.mjs
scripts/agent-env.sh node --env-file=/protected/location/platform.env --import tsx apps/service/src/main.ts
```

Both entries share the configured store and deployment identity. A dedicated
customer installation also requires `OPS_DEPLOYMENT_MODE=dedicated`,
`OPS_DEDICATED_TENANT_ID` and `OPS_DEDICATED_TENANT_NAME` before its first startup.
Keep these identical for its CLI. Changing an occupied store's deployment
identity rejects; it does not migrate a shared customer's records. See the
[portable service guide](running-the-lab.md#portable-service).

## Provision the first employee

Use the offline CLI for the first account and administrative bootstrap. Stop the
complete writable service before CLI commands. Stopping a browser
or closing only an HTTP listener does not release the writer lease. For a
container, stop it and run the CLI in a temporary container using the same image,
protected environment and persistent volume. Keep only one writer active.

Create a protected JSON input with `name`, `email` and `password`. Passwords have
12–128 characters. Usernames have 3–30 ASCII letters, digits, underscores or dots
and normalize to lowercase. Names have 1–100 characters; a work email is required.
The input is bounded to 4 KiB. Supply it through standard input and remove a
temporary input file after use:

```sh
scripts/agent-env.sh node --env-file=/protected/location/platform.env --import tsx scripts/product-identity.ts create --username station.reader < /protected/location/new-account.json
```

Use the operator's actual protected paths. Passwords never belong in command
arguments or shell history. The command returns a stable `actorId`, `userId` and
normalized username. Keep the actor ID for authorized administration. Duplicate
username or email rejects. Public registration and email reset delivery are off.

After bootstrap, a named deployment operator creates further employees in
Administration → Users while the service runs. A fresh employee can sign in but sees no workspaces until
explicit grants exist. Provision a named administrator as described below and
enable Administration. At `/app/administration`, choose the customer tenant.
Use Setup to create its workspace and Access to assign current membership and
bounded grants. The Actor identifier accepts the provisioned actor ID even while
that employee is signed out. A dedicated installation uses its configured tenant
and an explicitly provisioned tenant administrator.

1. Add the named actor as a tenant `member`.
2. Create a `demo` or `training` workspace with explicit airline/station scope.
   For the Station preset, use airline `LAB` and stations `JFK,BOS,ATL,ORD`.
3. For a retained synthetic-run fixture, authorize a separate named lab operator
   as a tenant member and `facilitator` over the whole workspace scope. Use the
   provisioned actor ID and its intentional role-default capabilities. Enable
   Home for this explicit operating duty; login alone supplies no run or lab role.
4. Grant the employee `observer`, airline `LAB`, station `JFK`, and selected
   capability `flight.read`. Choosing no capabilities grants no source reads.
5. Use that named lab operator's native `POST /api/v1/app/operations/runs` with
   `{workspaceId,kind:"staff",preset:"station-operations"}` and retain its run ID.
   Supply its canonical product cookie, configured Origin and current own CSRF
   value. The preset supplies coherent synthetic movement records. Home admission
   and the complete operating read scope must be current; Administration creates
   no implicit run membership or facilitator duty.
6. Stop the service fully. Assign this enabled employee as an observer of the
   retained run, then restart:

```sh
scripts/agent-env.sh node --env-file=/protected/location/platform.env --import tsx scripts/product-identity.ts assign-observer --username station.reader --run-id <existing-run-id>
```

Observer assignment verifies the current account, active run, workspace grant,
`flight.read` and movement scope. It does not create a run or broaden a grant.
The active assignment is idempotent. Reset or run withdrawal removes old access;
assign any replacement deliberately after checking its scope.

Administration has native public API equivalents. They require the named device's
canonical cookie, configured Origin, current own `X-CSRF-Token` and administrative
admission. Product and legacy credentials cannot substitute for one another.

| Method and path under `/api/v1/app/operations/platform` | Input |
| --- | --- |
| `POST /tenants` | `{name}` in the shared lab |
| `POST /tenants/:tenantId/memberships` | `{actorId,role:"member"}` |
| `POST /tenants/:tenantId/workspaces` | `{name,mode:"demo",airlines:["LAB"],stations:["JFK","BOS","ATL","ORD"]}` |
| `POST /workspaces/:workspaceId/grants` | `{actorId,role,airlines,stations,capabilities}`; omit capabilities only for intentional role defaults |

The existing first-slice container verifier retains its separately authorized
legacy fixture: `POST /api/v1/runs` with
`{workspaceId,kind:"staff",preset:"station-operations"}` and that lab operator's
legacy cookie and CSRF value. It uses public interfaces rather than private SQL.
Native operating routes use the named credential exclusively and reuse the same
application authority. Legacy reference APIs remain compatible with retained
data. Explicit Demo presentation uses its canonical `/api/v1/demo/operations`
boundary. A named cookie cannot replace the Demo credential.

Older retained party admissions may lack an original device reference. Reading
their result preserves the restart fence. The original legacy actor can explicitly
resume proven unsent work with `POST /api/v1/platform/workspaces/:workspaceId/party-operations/:operationId/resume`
and an empty object, using its current cookie, Origin and CSRF value. The service
checks current permission, exact targets and provider absence before recording a
separate dispatch credential and scope with an audit event. It preserves the
original request and historical authorization. Another administrator cannot resume
the request, and existing provider evidence permits recovery without submission.

For a connected workspace, bind and activate an approved backend profile through
the [source lab workflow](tenant-and-source-lab.md). Grant the employee current
membership and `flight.read` scope. It needs no synthetic run or observer
assignment. The same Station module displays supplied observations. It preserves
missing facts, source health and coverage rather than filling them from a demo.

## Provision a named platform operator

Stop the writer and create the named account with the existing offline account
command. Assign deployment authority explicitly with the same protected
configuration:

```sh
scripts/agent-env.sh node --env-file=/protected/location/platform.env --import tsx scripts/product-identity.ts assign-operator --username platform.operator
```

Enable the global presentation in the operator-owned platform JSON:

```json
{"workspaceAdmin":{"available":true,"enabled":true}}
```

Restart, sign in at `/app/` and open Administration. An operator with zero
workspace grants can create a shared-deployment tenant. The operator becomes
that tenant's initial administrator. The page shows current tenants and their
attributable activity. Users searches and creates named employee accounts without
stopping the service. Choose Use for access to put the employee's stable actor into
Access. Setup creates bounded `demo`, `training` or `connected`
workspaces. Access saves tenant memberships, the four workspace roles, current
carrier/station/capability grants and single-use invitations. Workspace creation
assigns no operating grant. Named login creates none of these roles.

Only a named deployment operator creates accounts, resets passwords, enables or
disables accounts and revokes every device session. These changes apply across
all tenants. Tenant administrators see only their selected tenant's named members,
including withdrawn members. They manage tenant membership and workspace access
separately. Workspace administrators retain their existing bounded delegation.
Access provides Withdraw tenant membership and Withdraw workspace access.
Account creation and workspace grants create no synthetic run participation.
An employee explicitly creates or joins an authorized run under its own authority.
The normal preset uses a Demo workspace; Training uses its explicit fixture program.

Password inputs are masked and clear on submission, cancellation or context change.
Use an approved secure channel to share an initial or replacement password.
Account responses, activity and browser storage contain no credential material.
Lifecycle requests carry the displayed account revision. Refresh when a concurrent
change rejects a stale action. After a lost reply, inspect the directory and recent
account activity before another submission. The application never replays it.

Role permissions omit the capability field and use the role's declared defaults.
Selected capabilities with no checked items saves an explicit empty list.
Administration discovery creates no explicit operating grant or run membership.
Operational reads and commands apply their own current resource, role and
capability checks.
A workspace administrator can delegate only its current scope and capabilities;
tenant membership editing and workspace creation require tenant administration.
Grant and invitation drafts are independent. Same-workspace refresh preserves
newer edits. Workspace replacement, changed visibility, revoked authority or a new
credential disposes old private projections and issued tokens.

An administrator uses Copy invitation token to share the masked value securely.
This deliberate action writes the clipboard; it does not persist the bearer in
the application. Copy feedback belongs to that issued invitation and context.
An authenticated recipient can
open Join workspace at `/app/invitations/redeem` with zero tenant/workspace grants.
This purpose uses current application availability and rollout, not Admin-role
eligibility. The token stays in the form and never belongs in a URL or browser
storage. Invitations expire after fifteen minutes and redeem once. Redemption
checks the issuer's current delegation and cannot restore revoked membership.
An observer recipient remains ineligible for Administration.

`ui.workspace-admin` rollout defaults off. Availability, rollout and current
operator/tenant/workspace administration eligibility remain separate. Withdrawal
removes the page's private projections and blocks new effects; it retains existing
tenants and offline grants. The [identity guide](product-identity.md) covers grant
revocation, audit and dedicated initial tenant administration. Existing dedicated
tenant administration requires an explicit authorized membership grant; initial
bootstrap does not adopt retained opaque actors or override their role decisions.

The global host injects the public operational transport and context lease. Each
named mutation supplies its own canonical bootstrap CSRF value. A new native
credential replaces the lease even for the same actor and workspace. Refreshes
with unchanged credentials and authority preserve local intent. Tenant creation
does not have an original-operation receipt or automatic retry: review current
tenants after an unconfirmed submission before making another deliberate request.

Delivery loss or denial retains the original submitted name separately from a
newer editable draft. This small intent record belongs to its actor and explicit
credential realm. It survives disposal of the module view within the current
browser document and appears only under current module admission. It stores no
credential, draft or private projection and supplies no authority. A matching
current tenant name does not resolve that original uncertainty. A delivered,
decoded tenant result remains confirmed if its later context or audit read fails;
the page reports that read failure separately. Document reload still uses current
tenant discovery and deliberate review; this baseline action has no durable
original receipt or resend protocol. Workspace, membership, grant, invitation and
redemption saves likewise retain only volatile original uncertainty when delivery
is lost or denied. They never resend automatically or store an invitation bearer
in that record. A decoded save remains known when its following read fails.

Entering Administration from Station retains that admitted Station destination.
Return to Station Board opens fresh authorized data while retaining the original
run and applied query. If its current access or availability is withdrawn, the
page explains why return is unavailable. The shared operating host retains exact
run, flight, party and traveller selection across Home, Passenger Desk, Gate
and Lab. Changing credential realm starts a new document and retires the old
private views.

## Enter Demo deliberately

Open `/app/demo` or use Explicit demo access in the named shell. Select Normal
departure, Core recovery or Station operations and choose Start private demo.
The private run starts paused. Reload restores the same eligible run. Visitor
controls preserve the existing bounded speed, reset and operational permissions.

Staff lab accepts the separately configured staff password. It offers Normal,
Core recovery, Station operations and Empty runs, plus bounded single-use run
invitations. A named employee login does not supply that staff authority.
Join run redeems only its intended Demo invitation. Reset requires deliberate
replacement entry; it does not silently switch the current operation.

The shell labels its credential realm. Named employee workspace and Explicit
demo access perform full document changes. Each destination admits its own
current credential, grants and module rollout. Module configuration controls
presentation in both realms; it grants neither run membership nor an operation.

Open the paired reader from Gate. Its launch declares `named` or `demo`, the
exact workspace, run, pairing and one-time reader token. Arm remains deliberate.
Current and Previous scan history retain their own decoded payload, issuance,
Original and receipt. Leaving Boarding must confirm the pause before navigation.

## Enable the modules

For the full local platform, copy `.env.example` to the untracked `.env`. Its
`OPS_PRODUCT_PLATFORM_CONFIG_PATH=./config/platform.example.json` selects the
[secret-free example](../../config/platform.example.json), enabling Home, Passenger
Desk, Gate, Lab, Station, Sources, Fields, Naming and Administration presentation.
Accounts, roles and grants remain explicit. Named login additionally needs
`OPS_PRODUCT_AUTH_ENABLED=true` and a persistent `OPS_AUTH_SECRET` of at least
32 characters. Configure both in protected deployment configuration.

Production operators should copy the example to protected configuration and
select only their intended modules. Existing installations keep their chosen
rollout. Unspecified modules still default off. The minimal Station example is:

Station Board availability defaults on; its new presentation rollout defaults
off. Put this JSON at `OPS_PRODUCT_PLATFORM_CONFIG_PATH` to enable it deliberately:

```json
{"stationBoard":{"available":true,"enabled":true}}
```

`available` describes deployment/tenant module availability. `enabled` evaluates
the OpenFeature key `ui.station-board`. Optional tenant overrides use explicit
tenant IDs. Neither value grants tenant membership, `flight.read`, station scope
or run membership. Adapter capabilities remain a separate source constraint.

Replace configuration atomically. Keep its directory readable by the service and
outside assets. For Docker, mount the containing configuration directory read-only
so an atomic file replacement remains visible. A configured missing or invalid
file fails startup; runtime failure returns an unavailable state. The
[shell guide](authorized-ui-platform.md#rollout-configuration) covers bounds and
tenant override syntax.

Open `/app/`, sign in and select the authorized workspace. A single assigned
eligible run opens automatically. Station rows and exact details remain read-only.
Refreshing, paging and changing workspace use fresh session, grant, rollout and
Station context checks. Calendar refresh retains the successfully applied date
and newer unsaved drafts; Today deliberately selects the current server clock
date. See the [Station guide](product-station.md).

## Recover or withdraw an account

A named deployment operator can use Users while the service runs. Reset password,
Disable account and Revoke device sessions end all canonical device sessions.
Enable account requires a fresh sign-in. The account's actor, tenant memberships,
workspace grants and historical attribution remain durable. Use Access to withdraw
only a tenant membership or workspace grant. Tenant administrators cannot reset,
disable or revoke an account-wide identity, including an employee shared with
another tenant.

Keep the offline CLI for bootstrap, provisioning and recovery when live admission
is unavailable. The following commands still require stopping the complete writer.

Stop the writer and use the same protected configuration. Reset input contains
only `{password}`. Every command keeps the stable actor identity:

```sh
scripts/agent-env.sh node --env-file=/protected/location/platform.env --import tsx scripts/product-identity.ts reset --username station.reader < /protected/location/reset-password.json
scripts/agent-env.sh node --env-file=/protected/location/platform.env --import tsx scripts/product-identity.ts disable --username station.reader
scripts/agent-env.sh node --env-file=/protected/location/platform.env --import tsx scripts/product-identity.ts enable --username station.reader
scripts/agent-env.sh node --env-file=/protected/location/platform.env --import tsx scripts/product-identity.ts revoke --username station.reader
```

Reset, disable and revoke delete all product sessions. Revoke retains the
password. Enable requires fresh login and does not restore old cookies. Restart
after the offline changes. Tenant/workspace grants remain explicit, current and
independently withdrawable through the authorized operator APIs. Never delete
the actor directory to remove access; grants, audits and receipts retain it.

## Build, catalog and packaging

```sh
scripts/agent-env.sh pnpm dev
scripts/agent-env.sh pnpm build
scripts/agent-env.sh pnpm start
scripts/agent-env.sh pnpm ui:catalog
scripts/agent-env.sh pnpm ui:catalog:build
scripts/agent-env.sh pnpm ui:boundaries
```

The root build creates the platform documents and the actual Storybook catalog.
Docker excludes the archived app. Explicit local comparison uses the archive guide.
The catalog opens at `http://127.0.0.1:6006`; its examples are synthetic controls,
not authenticated operational data. Deep links use the matching document.
Missing asset requests return 404 rather than HTML. The
[shared controls guide](ui-platform-controls.md) describes themes, variants,
keyboard behavior and public exports.

The existing Dockerfile uses the pinned tools, runs as the non-root `node` user
and stores SQLite under `/data`. Supply the protected environment, one persistent
volume and the operator-owned configuration directory. Keep one writable service
instance. Do not use a shared network filesystem or multiple writers over SQLite.
For host bind mounts, grant the container user appropriate volume permissions.

Run the focused disposable image check with Docker available:

```sh
scripts/agent-env.sh pnpm test:ui-platform-container --receipt .scratch/ui-platform-first-slice/container/receipt.json
```

It builds the current source once under a unique tag and uses the inspected image
ID for every owned container. It creates only generated credentials and a fresh
synthetic volume. Public checks cover the root redirect, platform and reader assets, retired routes,
archive exclusion, non-root execution,
explicit provisioning/grants/run assignment, named login, forced and graceful
restart, exact retained Station reads, offline recovery, rollout versus permission
and writer exclusion. Its receipt records the image/source identity, outcomes and
cleanup on success or failure. It removes its own containers, volume, temporary
secret input and image tag. It never uses the operator's normal store or `.env`.

## Backup, migrate and roll back

Back up the current database before enabling identity or upgrading its pinned
library. The existing SQLite online backup includes authentication tables and
operational data. Pick a fresh backup destination. Keep its matching persistent
auth secret and deployment configuration in protected recovery storage:

```sh
scripts/agent-env.sh node --env-file=/protected/location/platform.env --import tsx scripts/backup.ts /protected/location/backups/new-platform.sqlite
```

Do not copy only an active database's main file; committed work may reside in its
WAL. Stop the target writer before restore, restore to a fresh path, then start
one service and inspect readiness, current access and retained run context.
Restored active simulations pause. Restoring a backup retains the sessions and
account state of that backup; revoke affected sessions before reopening access
when recovery must withdraw historical credentials.

The additive Better Auth schema migrates under the writer lease before listening.
Existing operational records remain. Library upgrades must keep the generated
schema, narrow canonical reader and public identity/restart/revocation proof
together. The [identity guide](product-identity.md) owns these details.

For presentation rollback, set `stationBoard.enabled=false`. Current product
admission withdraws Station; existing authorized API compatibility remains available. To disable
all named identity admission, set `OPS_PRODUCT_AUTH_ENABLED=false` and restart.
The `/app` document can still be served, but sign-in/product APIs are unavailable.
Retain the auth tables and actor mappings. Use a supported pre-upgrade backup or
compatible application version for a binary rollback; do not infer reverse
migration support or delete identity rows.

## Add the next module

Keep shared controls and semantic tokens in `packages/ui`. Add custom airline
controls there when they have a reusable contract; keep specialist feature rules
in CSS Modules. Import `@airline/ui`, not raw Radix internals. The shell owns the
single global reset, theme, identity, workspace context, navigation and failure
recovery. Modules own local intent, domain reads, request cancellation and timers.

Register literal lazy imports and public metadata in the compiled registry. Add
server admission with current identity, grant, availability and rollout checks.
Transport actor or permission fields never create authority. Each asynchronous
completion must revalidate current domain/source facts before installing a
projection. A shell bootstrap generation does not replace Station source context.

Extend the migrated modules after public transition acceptance. Keep comparison
work explicitly scoped to the archived source. Shared styles and public import checks prevent
cross-feature coupling; they do not establish security isolation. Independent
module servers and runtime federation remain deferred until separate release
needs justify that deployment contract.

The platform delivers native passenger/scanner work and explicit permission
administration. OAuth, public signup, MFA, email recovery, multiple writable
services and real-airline certification remain outside the implemented scope.
The [full migration record](ui-platform-full-migration-verification.md) owns the
operational parity checkpoint. The [primary app audit](ui-platform-primary-app.md)
owns the later cutover. The [first-slice record](ui-platform-verification.md)
remains historical.
