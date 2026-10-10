# Authorized workspace shell

Open `/` or `/app/` for the main named employee platform. Explicit Demo opens
at `/app/demo`; the reader opens at `/app/scanner`. These use one origin. Sign-in restores
only explicit tenant membership and workspace authority. It creates no demo,
staff role or tenant administration grant.

Use the [identity guide](product-identity.md) to configure the persistent secret
and provision an employee through the offline writer lease. Existing tenant and
workspace administration accepts the returned stable actor ID. A member needs
both tenant membership and a workspace grant. Station Board also needs
`flight.read`. The initial local recovery path is an operator-assisted password
reset.

## Rollout configuration

Station Board is available to the deployment by default. Its new presentation
rollout defaults to **off**. Configure `OPS_PRODUCT_PLATFORM_CONFIG_PATH` with an
operator-owned JSON file to enable it deliberately:

```json
{
  "stationBoard": {
    "available": true,
    "enabled": true,
    "tenants": {
      "replace-with-an-explicit-tenant-id": {
        "available": true,
        "enabled": false
      }
    }
  }
}
```

Replace the file atomically when changing policy. Keep it outside the served
asset directories. It has a 64 KiB bound and at most 200 tenant overrides.
Missing, malformed or invalid configured files fail startup. A later read
failure returns an explicit unavailable state and does not expose the path.
Without a configured path, availability stays on and rollout stays off.

`available` describes deployment/tenant module availability. `enabled` controls
the OpenFeature key `ui.station-board`. Neither grants actor access. Existing
workspace capabilities and resource scope still own reads. Withdrawing this
presentation does not disable an authorized legacy Station Board read. Adapter
capability and source health retain their own station meanings.

The Node OpenFeature SDK receives stable actor, tenant and workspace values on
each invocation. The browser receives only resolved decisions. Separate service
instances use separate provider domains. Shutdown replaces only its own provider
and recycles that domain; it never closes or clears another service's provider.
The default configuration provider holds no tenant/user targeting state.

## Contracts and ownership

`GET /api/v1/app/bootstrap` returns version 1, sanitized named identity, expiry,
CSRF data, authorized tenant/workspace choices, independent module decisions and
a revision. `GET /api/v1/app/workspaces/:workspaceId/modules/station-board`
performs current module admission. Both require the named session realm. Client
actor, tenant, permission or rollout query values do not establish authority.

The ProductPlatform service owns these projections. Domain reads use its
`admit` and `revalidate` contract around IO. It rechecks the canonical principal,
current Tenancy grant, availability and rollout. Module decisions have distinct
ready, denied, unavailable and withdrawn values. An unknown module never selects
arbitrary code. Product writes, operational streams and scanner credentials
remain outside this slice.

React Router Data Mode owns bookmarks and module admission. The browser registry
contains literal lazy imports with route, navigation, permission and rollout
metadata. The matched route carries its compiled module ID through admission.
That descriptor selects the cached lazy component, current server decision and
loading/failure labels. The shell owns identity, workspace context, refresh,
theme and failure recovery. Features import shared controls from `@airline/ui`
and obtain the current workspace through `useModuleContext`. They own local
operational data and interaction intent.

Workspace replacement and logout abort old reads and advance the shell context.
Protected projections disappear before the replacement is installed. Background
access refresh runs every 30 seconds and when the visible window regains focus.
Current policy changes replace the module context. An unchanged workspace
authority preserves the module mount identity and local filters. A failed module
asset remains inside its boundary. Reload retries the compiled asset while
restoring identity and current access through the server.

Theme persistence is optional. Storage reads and writes can fail without
interrupting login or workspace access. The current document retains its applied
light/dark choice across login and shell mounts; a fresh document falls back to
light when storage cannot be read.

The [Station module](product-station.md) connects the existing emulator and
connected station readers. Explicit offline run observer assignment controls
emulator entry. Current source context, paging and exact movement details retain
the shared Station contract. The shell introduces no airline records or
screen-local fixtures.

## Public verification

The API probes exercise scoped bootstrap, independent policy values, tenant
overrides, current revocation after an external flag evaluation, configuration
failure and service lifecycle isolation. Browser stories exercise built login,
deep links, distinct states, direct denial, returned old replies, logout,
revocation, denied optional theme storage and a failed actual module asset.
Synthetic browser accounts are provisioned offline and granted through the public
administration API.

`pnpm test:e2e tests/browser/platform-ui.spec.ts` isolates stories in fresh
services while sharing one verified production build. Explicit groups of files
also isolate registered stories. This preserves the production default of five
login requests per socket peer per 15 minutes. Catalog/control checks share the
same prepared assets without weakening login admission.
