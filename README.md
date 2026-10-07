# Airline Ops Lab

An internal platform for airline operations capability demos and experiments
with AI and agent workflows. Use this project to test employee tasks and
operational features in a simulation before implementation in the real tools.

The operational baseline is implemented in one pnpm monorepo. It includes a
neutral employee workstation, a durable simulator, synthetic records, and shared
staff runs. One Node service serves the built UI, API, simulator, and live events.
One Docker container deploys the application with a persistent SQLite volume.
Worldstream's role remains a later decision. Vercel is outside the deployment path.

## Run locally

Use Node 24.18.1 and pnpm 11.19.0:

```sh
nvm use
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://127.0.0.1:4317`. Start a private Normal or Core recovery demo.
The simulator starts paused. Home leads to flight and PNR search, seats,
check-in, review holds, bags, virtual output, Gate readiness, boarding, and
closeout. Run controls advance coherent background activity. Every visitor
gets an isolated operation. Staff can invite another workstation to a shared run.

For a single local production process:

```sh
pnpm build
pnpm start
```

Open `http://127.0.0.1:4318`. Development uses a UI server and backend behind
one proxy; the production application uses one process and one HTTP origin.
The [running guide](docs/development/running-the-lab.md) covers staff access,
configuration, Docker, health, seed, backup, and restore.
The [Station board guide](docs/development/station-board.md) covers arrivals and
departures, emulator and connected entry, filters, refresh, source coverage and
exact flight details.
The [Station connector guide](docs/development/station-connectors.md) covers
approved backend profiles, reviewed replacement, partial observation feeds and
the independent connector proof.

The named employee UI platform opens at `/app/` beside the existing workstation.
It uses an authorized workspace shell, compiled lazy modules, shared Radix
controls and a separate stylesheet. Its first module is read-only Station Board.
Global Administration at `/app/administration` allows an explicitly provisioned
named platform operator to create a tenant without workspace or demo access.
Use the [UI platform guide](docs/development/ui-platform.md) to configure the
persistent auth secret, provision accounts offline, apply explicit membership,
workspace/run grants and enable the server-owned rollout. Login grants no staff
role or implicit demo access. The guide also covers the catalog, migration and
current-source Docker check. The [verification record](docs/development/ui-platform-verification.md)
links the checked plan and local accepted evidence selection.

## Repository structure and process

| Path | Responsibility |
| --- | --- |
| `apps/workstation/` | React employee UI and facilitator controls |
| `apps/platform-ui/` | Named employee shell and compiled workspace/global feature modules |
| `apps/service/` | Node API, run access, SQLite authority, clock, scheduler, and SSE |
| `apps/controlled-provider/` | Optional independent synthetic HTTP provider for adapter conformance |
| `packages/domain/` | Pure operational rules and synthetic generation |
| `packages/contracts/` | Shared types and runtime validation |
| `packages/ui/` | Owned Radix controls, semantic tokens and Storybook catalog |
| `tests/` and `scripts/` | Independent API, browser, restart, packaging, and workload verification |
| `docs/` | Research, approved specifications, decisions, and verification evidence |

These are boundaries inside one repository and one deployed application.
The process moves from research and approved specification to vertical tickets,
parallel module work, integration, and independent acceptance. The parent agent
checks real API responses, SQLite records, browser behavior, and the packaged
service before closing each ticket. Routine decisions use delegated approval.

For agent implementation and review, follow the
[execution workflow](docs/agents/execution-workflow.md). Start with
`scripts/agent-env.sh --doctor` and run commands through that wrapper. Acceptance
plans bind criteria to current source, command logs and separate review reports.
The browser suite shares one verified build across fresh scenario fixtures.

## Verified baseline

The complete two-workstation Normal departure reaches 96 accepted and boarded
passengers and 50 accepted and loaded bags. Recovery covers duplicate and
wrong-flight scans, seat collisions, review holds, failed output/reprint, and
gate change/delay. Add Flight uses an exact synthetic preview. Lost replies,
ordered live recovery, reset, forced restart, export, and online backup are covered.

The [verification ledger](docs/development/verification-ledger.md) records
86 passing domain/service/client/API/system tests, eleven passing browser stories,
container recovery, responsive and keyboard checks, and the measured lab limits.
A fresh fidelity review found and corrected gaps in nine tickets. A later
completion audit corrected delayed check-in retries and recovery of already
saved blocked work. All fourteen tickets are independently revalidated. The
[review record](docs/development/ticket-fidelity-review.md) explains each correction
and its new proof. A public hosting destination and
company-profile publication remain future work.

## Source context

| Source | Scope | Read first |
| --- | --- | --- |
| Airline operations notebook | 15 pages of application and domain notes | [Notebook text](context/source-captures/notebook-2026-10-04/all-pages.txt) |
| Knowledge transfer document | 85 pages of airport workflows and technical architecture | [Document text](context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt) |
| Lounge overview and walkthrough | 39 slides of lounge workflows and API examples | [Slide text](context/source-captures/lounge-walkthrough-2026-10-04/all-slides.txt) |

The text, filenames, and metadata use generic demo names. Original source URLs
are removed. API examples use `airline-ops-lab.invalid` as a placeholder host.
They describe reference interfaces, not working integrations.

Read each capture's START-HERE.txt and manifest.json for its file layout and
capture limitations. Some words occur only in images. Consult the screenshots
when the text is incomplete.

Screenshots retain their original pixels and are excluded from Git. Use
synthetic passenger records in demos. Validate source rules and integration
assumptions before adopting them as application requirements.

## Existing exploration

- [Airline passenger operations](docs/research/airline-agent-use-cases.md)
- [Flight operations data generators](docs/research/flight-operations-data-generators.md)
- [Airport workstation identity and naming](docs/research/airport-workstation-identity.md)
- [Fixed workstation and NOMAD naming specification](docs/specifications/workstation-and-mobile-naming.md)

These notes contain earlier proposals and research. They do not select a stack
or approve kernel integration. Worldstream references use the source commit
recorded in [migration provenance](context/migration.json).

## Approved baseline

The [baseline specification](docs/specifications/airline-operations-baseline.md)
defines the employee journey, operational authority, synthetic fixtures, clock,
run access, live recovery, UI direction, acceptance, and implementation handoff.
The user selected faithful
workflows with a fresh neutral UI and isolated visitor demos plus a staff lab.
The first release completes a domestic departure with core recovery cases.
Standby accommodation and unboard/reboard follow afterward. The user delegated
approval of the remaining recommendations on 2026-10-04.

Use React/TypeScript/Vite, one portable TypeScript Node service, SQLite on a
persistent local volume, and per-run SSE. The service owns employee and generated
activity through the same commands. The UI direction is Operations desk,
informed by captured screenshots and public airline software references.

- [Synthetic fixture, policy, and scenario program](docs/specifications/fixtures/README.md)
- [Local layout prototype and review guide](.scratch/airline-operations-baseline/prototypes/README.md)
- [UI reference research](docs/research/airline-workstation-ui-references.md)

- [Airline systems research](docs/research/airline-systems-ecosystem.md)
- [Airport workflow baseline](docs/research/airport-workflow-baseline.md)
- [Simulator and hosting options](docs/research/simulator-hosting-options.md)
- [Domain glossary](docs/CONTEXT.md)
- [Boarding SaaS domain model](docs/specifications/airline-boarding-domain-model.md)
- [Boarding domain gaps and verification](docs/development/boarding-domain-gaps.md)
- [Demo run isolation decision](docs/adr/0001-isolated-demo-runs.md)
- [Portable persistent service decision](docs/adr/0002-portable-persistent-service.md)
- [Single command authority decision](docs/adr/0003-single-command-authority.md)
- [Tenant-scoped providers decision](docs/adr/0004-tenant-scoped-operational-providers.md)

The [earlier research proposal](docs/airline-operations-demo-plan.md) preserves
its reasoning and alternatives. The approved specification owns current
implementation contracts. The local prototype is a throwaway UI study; the
operational application runs from the monorepo commands above.

## Local decision tracker

The completed planning route lives in
`.scratch/airline-operations-baseline/map.md`. Implementation tickets and their
evidence live in `.scratch/airline-operations-implementation/`. Each ticket has
one file; the adjacent board shows status and dependencies. These folders stay
local and are excluded from Git.

See [tracker conventions](docs/agents/issue-tracker.md) before claiming or
resolving a ticket. Lasting specifications and verification live in `docs/`.

## Next experiments

The [SaaS tenants and data adapters specification](docs/specifications/airline-operations-saas.md)
defines tenant/workspace scope, the simulator as a provider, connected-source
observations, recoverable external requests, and controlled source cutovers.
The tenant foundation and controlled-provider adapter are implemented. Workspaces
separate scoped demos, synthetic training, and connected observations. Source
administration includes preview, synchronization, health, credential rotation,
request recovery, and controlled source cutover. Use the
[tenant and source lab guide](docs/development/tenant-and-source-lab.md) to run
the optional independent provider. The
[SaaS verification ledger](docs/development/saas-verification-ledger.md) records
the earlier 124-test and seventeen-browser-story checkpoint, process and container
recovery, and the independent review corrections. The
[90-story audit](docs/development/saas-story-audit.md) records the subsequent
coverage review and completed repairs: 88 stories verified locally, with two
externally gated. The final checks pass 184 automated tests and 20 browser
journeys. Real integrations retain explicit contract, authorization, and data-use
gates. The local execution board is
`.scratch/airline-operations-saas/board.md`.

Choose a concrete agent experiment against the same authorized command API.
Standby, unboard/reboard, richer operations, and standards adapters follow the
baseline. Worldstream's role remains a separate recorded decision. Server
selection, public deployment, and hosted verification follow the portable build.

The [station arrivals and departures design](docs/specifications/station-arrivals-departures.md)
defines one station board over emulator and client adapters, explicit gate
movements, scoped inbound visibility, and connector replacement acceptance.
Implementation was authorized through `implement-spec` on 2026-10-06.
The [Station emulator guide](docs/development/station-emulator.md) describes its
coherent preset, explicit aircraft observations and deterministic time examples.

## Customer fields and contracted operations

Workspaces → Fields uses the shared typed operational model with governed tenant
attributes. Administrators publish bounded definitions and layouts. Authorized
desks read mapped provider fields, share local assistance assignments and recover
original saves. Select a source installation to keep account/environment values
separate. Explicit field, preview, staff-reference and action-approval permissions
retain their own purposes.

The user selected extensions on established records and informational/local
capture. Missing customer capture does not block core check-in or boarding.
The optional controlled provider exercises recoverable multi-passenger check-in
and boarding. A separate snapshot-only adapter proves that a weaker provider can
offer current observations without inventing ordering, timestamps or replay.

- [Schema requirements](docs/specifications/customer-schema-requirements.md)
- [Executable contracts and setup](docs/development/customer-schema-contracts.md)
- [Customer schema verification](docs/development/customer-schema-verification-ledger.md)
- [Completion audit and reacceptance](docs/development/customer-schema-completion-audit.md)

The latest ticket fidelity audit passes 466 automated tests and 31 browser stories.
All 29 original criteria and 22 derived repair criteria are accepted. Both
independent review axes have zero remaining findings. Existing databases need
explicit customer field permissions for each installation after upgrading; the contract guide
describes this retained-data, fail-closed grant migration.

Regenerate the JSON Schema, OpenAPI and validated examples with
`node --import tsx scripts/generate-customer-contracts.ts`. Add `--check` to verify
that the checked-in artifacts match the runtime codecs. Real airline transaction
enablement retains provider-specific acceptance gates.

## Paired boarding pass reader

Gate opens a paired reader emulator in a separate browser tab. Explicit arming
selects the dated receiving flight. The emulator loads existing synthetic passes,
shows their frozen PDF417 bytes beside live passenger status, and presents decoded
BCBP data over WebSocket. Both tabs retain the original issuance, receiving
context, scan and boarding receipt for history and recovery. A staff facilitator
can demonstrate wrong-flight, outdated, malformed and lost-reply outcomes.

- [Paired reader guide](docs/development/boarding-pass-scanner-guide.md)
- [Scanner verification](docs/development/boarding-pass-scanner-verification.md)
- [Reader bridge and recovery](docs/development/scanner-service.md)
- [Scanner requirements](docs/specifications/boarding-pass-scanner-requirements.md)
- [Declared lab profile](docs/specifications/lab-bcbp-profile-v1.md)
- [Scanner profile verification](docs/development/scanner-profile-verification.md)

## Client names

Fixed service positions use 14-character codes such as `JFKT04B12XXP01`.
Portable logical profiles use stable codes such as `NOMAD7K3M9X2Q4`. Location
aliases preserve the original labels, and portable movement keeps the name
separate from operational authority and reader pairing.

- [Naming specification](docs/specifications/workstation-and-mobile-naming.md)
- [Client naming guide](docs/development/workstation-naming.md)
- [Naming verification](docs/development/workstation-naming-verification.md)
