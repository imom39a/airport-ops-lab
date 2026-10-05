# Tenant and source lab

The public demo still runs offline with one application service. Customer
workspaces add scoped demo runs, synthetic training, and connected observations.
The included HTTP provider is an independent synthetic system. It proves our
integration protocol; it does not connect to an airline reservation system or DCS.

## Create a workspace

Follow [the running guide](running-the-lab.md) to configure platform operator
access. Open Staff lab, sign in, and choose Workspaces. The operator can create
a tenant and nominate a current participant as its administrator. Tenant
administrators create demo, training, or connected workspaces and issue scoped,
single-use invitations. Another browser profile redeems the invitation.

Administration and operation are separate grants. An administrator can configure
sources but needs an explicit airport-agent or facilitator grant to submit work.
Observers can read their authorized view. Revocation closes an open view and
blocks further commands. The current lab uses server-held participant sessions;
enterprise identity federation remains a later integration.

Choose airline and station scopes deliberately. A customer demo fixture must fit
the whole grant. Normal includes LAB departures at JFK. A narrower
workspace cannot start a fixture containing another station. Training imports
one supported flight and generates synthetic passengers for it.

## Run the controlled provider

Use Node 24.18.1 and pnpm 11.19.0. Set `CONTROLLED_PROVIDER_TOKEN` in an untracked
`.env` file to a new local secret, then run:

```sh
pnpm provider:lab
```

The provider listens on loopback port 4320 and uses its own SQLite file at
`data/controlled-provider.sqlite`. Change those defaults with
`CONTROLLED_PROVIDER_PORT` and `CONTROLLED_PROVIDER_DATABASE`. Its ordinary
entry point disables test controls and independent effect inspection. Automated
acceptance starts a separate provider with explicit test-only control credentials.

The provider starts with a synthetic LAB102 JFK–LAX flight. It supports a
complete snapshot, revisioned changes, a conditional gate change, and original
operation lookup. Passenger, reservation, check-in, baggage, boarding, and
physical devices have no connected transaction capability.

## Approve a server profile

Create a protected JSON file outside the checkout, readable by the application
user. Set `OPS_INTEGRATION_PROFILES_FILE` to its absolute path. The file is an
array of approved source accounts. A local example is:

```json
[
  {
    "id": "controlled-lab",
    "label": "Synthetic HTTP provider",
    "namespace": "local-controlled-account",
    "tenantIds": ["REPLACE_WITH_CREATED_TENANT_ID"],
    "baseUrl": "http://127.0.0.1:4320",
    "secretRef": "local-v1",
    "secrets": { "local-v1": "REPLACE_WITH_CONTROLLED_PROVIDER_TOKEN" },
    "capabilities": ["flight.read", "flight.setGate", "operation.lookup"],
    "airlines": ["LAB"],
    "stations": ["JFK"],
    "timeoutMs": 2000,
    "pollIntervalMs": 1000,
    "maxRequestsPerMinute": 120
  }
]
```

Replace both placeholders, restrict the file's permissions, and restart the
application. Do not store this file in Git or expose it through the UI. The
tenant allowlist is mandatory. `"*"` is useful only for an isolated synthetic
lab where every test tenant may use the same account. Customer profiles should
name their authorized tenants explicitly.

The namespace identifies the authoritative account, not a credential or a
workspace. Two approved connections to that account share tenant-scoped record
identity. A different account needs a different namespace, even when flight
identifiers collide. The UI cannot choose an arbitrary endpoint or namespace.
HTTP redirects are rejected. Secrets stay in server configuration; database
backups retain references, not credential values.

In a connected workspace, choose the approved profile. Test authentication,
preview the snapshot, synchronize, then activate the complete source. Preview
does not ingest records. Activation creates a new workspace source generation.
Active ingestion polls for provider changes and delivers authorized snapshots
through SSE. Source timestamps and synchronization health remain separate from
browser delivery status. A source failure never substitutes simulator data.

## Recover an external request

A connected gate request has one stable operation identity and conditional source
revision. The UI distinguishes local acceptance, dispatch, provider acceptance,
confirmation, rejection, and uncertainty. A lost reply preserves the original
request. Recover its result through the original connection instead of issuing
replacement work. The provider's independently persisted effect history is the
test proof of a remote mutation.

Pause ingestion and dispatch independently during maintenance. Prepare and
compare a replacement before activation. Unresolved requests block transfer of
write ownership. Rollback uses the same protocol and creates another generation.
Credential rotation selects a server-approved reference. Keep an old reference
available while an unresolved request still needs its original route.

A current scoped administrator can inspect unresolved workspace requests and
recover their original results, including requests whose initiating participant
has left. Recovery queries the original provider; it does not replay another
participant's command. Unresolved requests remain durable and continue to fence
cutover until provider evidence establishes their outcome.

After restart or restoring a backup, connected dispatch starts fenced. Refresh
the authoritative source, reconcile unresolved original operations, and resume
dispatch explicitly. A connectivity test alone cannot establish a fresh view.
Use the existing online backup command for the application database. Back up the
controlled provider separately when preserving a lab presentation. Restore
credentials through their protected configuration procedure.

Tenant administration retains the newest 1,000 audit mutations per tenant.
Startup and successful mutations remove used or expired workspace invitations.
Source administration retains 1,000 audit entries and 100 quarantined diagnostics
per workspace. Current and staged source records have a 10,000-record limit per
record class. These delivery and diagnostic limits do not expire unresolved
external requests or current grants.

The controlled lab bounds each connection to one concurrent request and 60
requests per minute by default. A profile may configure its request rate. The
aggregate tenant bound is 240 requests per minute and four concurrent requests.
Provider responses stop at 2,000,000 bytes. Failed polling backs off up to one
minute. These are local lab limits, not measured airline throughput or an SLA.

## Train with imported flight facts

Activate a source in a training workspace and import a supported flight. The
snapshot pins the initial synthetic operation. External facts appear as a
read-only overlay with their own provenance. New wall-time observations do not
advance the simulator or change occupied seats.

A facilitator can explicitly apply a supported gate change or matching delay at
the current simulation time. Aircraft, layout, identity, and scheduled-time
changes require a new coherent training run. All passenger actions, bags, and
documents remain synthetic and use the existing simulator authority.

## Deploy and extend

Build the UI before running the ordinary process smoke check:

```sh
pnpm build
pnpm test:saas-production
```

This starts the actual application and ordinary provider entry points with
temporary stores, protected synthetic configuration, and isolated ports. It
checks the built UI, a confirmed source mutation, redaction, restart fencing,
and retained original results. Both processes and their temporary stores are
removed afterward. `pnpm test`, `pnpm test:e2e`, and `pnpm test:container` provide
the broader HTTP/SSE, browser, and image acceptance.

The default browser command runs eleven baseline stories in one fresh lab, then
each of the six source stories in its own fresh lab. This avoids cumulative
staff sign-in limits across independent tests. Each lab still uses the actual
HTTP/SSE service, temporary SQLite, and independent provider. Reports remain
separate, and any failed story fails the command. Explicit CLI arguments pass
through to Playwright for focused checks.

The application retains one image and one SQLite writer. The optional provider
is a separate external-system emulator, not another required application
service. In a container, mount the protected profile file read-only and configure
a provider endpoint reachable from that container; container loopback does not
refer to the host. Use a persistent local volume for the application database.

Actual flight feeds need approved access and data-use rights. Reservation and
DCS observations need authorized identity, schema, synchronization, and recovery
contracts. Production writes need a separately validated capability. PostgreSQL
and multiple application writers are a later deployment stage. These gates are
tracked separately from controlled-provider acceptance.
