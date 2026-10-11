# Run Airline Ops Lab

The application is one pnpm monorepo and one deployable Node service. Local
development starts its UI and backend together. Production serves the built UI,
API, simulator, and live events in one process. SQLite uses the service's local
persistent volume. The user confirmed this portable deployment direction on
2026-10-04. Vercel is not part of the deployment path.

Use Node 24.18.1 and pnpm 11.19.0. From a fresh checkout:

```sh
nvm use
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Copy `.env.example` to the untracked `.env` before startup to select the full
module example. Open `http://127.0.0.1:4317`; `/` redirects to `/app/`. One command
starts the Radix platform and the service on port 4318. The development proxy keeps browser requests at one
origin. Open `/app/demo` for visitor or staff entry. Named login needs protected
authentication setup and explicit grants in the [platform guide](ui-platform.md).
Visitor demos need no cloud credentials. Start Normal or Core recovery;
every visitor gets a separate server-held run. The starting simulated date is
2026-10-04, not today's airline schedule.

The default development database is `data/airline-ops.sqlite`. To configure
the service, copy `.env.example` to `.env`. The latter is excluded from Git.
Use the expected public origin exactly. Cookies and CSRF belong to that origin;
changing a browser hostname requires the matching configuration.
`OPS_PORT` changes the backend port; the proxy follows it. `OPS_UI_PORT` changes
the platform port (4317 by default). Default development starts two processes.
The [archive guide](../../legacy/README.md) owns explicit comparison commands.

## Staff collaboration

Staff sign-in stays disabled until `OPS_STAFF_PASSWORD_HASH` is supplied. Run
`pnpm staff:hash` locally and place the emitted hash in your untracked `.env`.
Restart the service. Enter the password in Staff lab. Do not put credentials
in the frontend or a Git-tracked configuration.

Create a staff run and a single-use invitation from Run controls. In a second
browser profile, choose Join invitation. Airport agents can operate the flight;
observers only read. Each Gate desk has its own reader. Reset creates a new run
and requires invited desks to explicitly rejoin it.

Workspaces adds tenant administration, scoped demo and training environments,
and connected-source observations. The
[tenant and source lab guide](tenant-and-source-lab.md) covers the optional
independent provider, protected source profiles, request reconciliation, and
restore fencing. The default visitor demo still starts without a provider.

## Verification

Agent sessions use `scripts/agent-env.sh --doctor`, then prefix repository
commands with `scripts/agent-env.sh` to select the installed pinned runtime.
The [agent workflow](../agents/execution-workflow.md) describes transition review
and checked acceptance evidence. Full browser acceptance builds once and starts
fresh service/provider fixtures for each isolated cohort.

Workflow acceptance at `e78c5bf` uses the
[checked plan](../agents/acceptance/workflow-improvements.json). Its accepted
manifest, review attestations and ticket closure result are retained locally in
`.scratch/agent-workflow-improvements/isolated-acceptance/manifest.json`,
`reviews/reviews.json` and `closure-verification.json` under that effort.
The attached `workflow-verification` worktree holds the reviewed source. Use a
fixed checkout for acceptance when other sessions change source in parallel.
Earlier interrupted and changed-source attempts remain as history. A real
browser interruption returned 143, recorded a failed manifest and closed all
four fixture ports; its evidence is in the effort's `real-interruption/` folder.

```sh
pnpm test
pnpm build
pnpm test:e2e
# Optional historical workload comparison:
pnpm measure:legacy
```

The service and API tests use real temporary SQLite files. Browser acceptance
starts an isolated same-origin production build on port 4371 with synthetic
test credentials. Install Chromium once with `pnpm exec playwright install
chromium`. The ordinary app does not enable those test credentials.

The [full platform verification](ui-platform-full-migration-verification.md)
records accepted operational parity. The [cutover audit](ui-platform-primary-app.md)
records the main-app change. The earlier [baseline ledger](verification-ledger.md)
retains historical workload results. `pnpm measure:legacy` starts an
explicit archived-workstation service and browser workload for about 40 seconds. It checks 20 active
visitor runs and one staff run with two desks at 4× speed, records response and
rendering latency, and removes its temporary data. It is a local benchmark.
The [delivery specification](../specifications/airline-operations-delivery.md)
and [baseline contracts](../specifications/airline-operations-baseline.md)
define acceptance. A passing individual layer does not prove the full journey.

## Portable service

```sh
pnpm build
pnpm start
```

The built service serves the Radix platform, API, scheduler and SSE at one origin.
The normal Docker image excludes archived source and assets. `/` opens `/app/`;
`/scanner` is retired in favor of `/app/scanner`. With no
`OPS_ORIGIN` configured, startup uses `http://127.0.0.1:<OPS_PORT>` (4318 by
default). If `.env` sets the development proxy origin, update it for this mode.
On a hosted installation configure the HTTPS public origin. Use TLS termination that
supports streaming responses and disables buffering for SSE. Keep one writable
service instance with a persistent local volume. Do not use a shared network
filesystem or scale separate writers over the same SQLite file.

For a dedicated customer deployment, use the same build with a fresh persistent
store and a separate public origin. Set `OPS_DEPLOYMENT_MODE=dedicated`,
`OPS_DEDICATED_TENANT_ID`, and `OPS_DEDICATED_TENANT_NAME` before its first startup.
The tenant identity is pinned to that store. The configured staff sign-in grants
the authenticated operator administration of this customer. Public visitor demos
and tenant provisioning are unavailable in this profile. Customer workspace
grants still control operational access.

Route each dedicated origin to its own process and volume. Approved integration
profiles must name that customer tenant. Never point two application writers at
one SQLite file. Startup rejects changing the deployment identity of an occupied
store. Migrating a shared customer's existing records requires a separate scoped
export/import procedure; switching this setting does not perform that migration.

```sh
docker build -t airline-ops-lab:local .
docker volume create airline-ops-data
docker run --name airline-ops-lab --rm -p 4318:4318 \
  -e OPS_ORIGIN=http://127.0.0.1:4318 \
  -v airline-ops-data:/data airline-ops-lab:local
```

After building the image, `pnpm test:container` verifies UI/API health, non-root
execution, forced restart, receipt recovery, writer exclusion, and graceful
stop using a temporary container and volume. It removes only its own resources.

Readiness is `/health/ready`; process liveness is `/health/live`. The image runs
as a non-root user. Named-volume permissions initialize from the image. For a
host bind mount, grant the container user write access before starting.
Graceful termination checkpoints the clock. Ordinary Demo and staff/Scenario
runs recover paused. LTM Operations recovers accepted work once, then resumes
at 1× from committed simulation time when its durable desired state is running.
Explicit pauses survive restart. Downtime does not advance simulation time.
A restored environment in maintenance dispatches no operational or device work.

## Backup and restore

```sh
pnpm backup ./backups/airline-ops-2026-10-04.sqlite
```

This uses SQLite's online backup API. Pick a fresh destination; the command
preserves existing backups. Set `OPS_DATABASE_PATH` when the source differs
from the development default. Do not copy only the main SQLite file from an
active writer: committed work may still reside in its WAL.

For an ordinary LAB-only baseline, stop the target service and copy the supported
backup to a fresh location. Its active runs recover paused.

For databases containing LTM environments, use the protected
[LTM restore workflow](ltm-autonomous-recovery.md#supported-restore). It publishes
a fresh target only after durable maintenance markers are committed. Supply the
exact frozen binding and named deployment operator manifest through protected
standard input. Start one service instance, inspect current authorized health
and originals, then explicitly verify and resume the exact restore with current
deployment operator and tenant administrator authority. Copying a backup directly
to an LTM service path bypasses this supported restore workflow.

Seed and backup commands load `.env`, just like development and startup.
`pnpm seed normal` creates a CLI-owned fixture run through the real API. The
platform Demo Start private demo action creates a browser-owned run. Reset is a
recorded command; it freezes the old generation rather than deleting its receipt
history. No cloud provider or public publication is selected by these commands.
