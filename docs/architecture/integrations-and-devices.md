# Integrations and devices

[Architecture home](README.md)

The same product workflows consume synthetic and connected records through
shared operational meanings. Approved adapters define what a backend can
observe, change and recover. Customer-specific values extend established
records through governed fields. Client names identify a position or portable
profile; the paired reader has a separate boarding authority contract.

## Provider boundary

```mermaid
flowchart TB
    UI["Shared product modules"] --> API["Scoped application APIs"]
    API --> Synthetic["Authority and syntheticSource"]
    API --> Connected["IntegrationRuntime"]
    Synthetic --> Canonical["Authorized operational projections"]
    Connected --> Canonical
    Canonical --> UI
    Connected --> Adapter["Approved observation and action adapters"]
    Adapter <-->|"Contracted HTTP"| Backend["Independent provider backend"]
    Connected --> Bindings["Workspace capability and scope ownership"]
    Connected --> History[("Local requests, evidence and checkpoints")]
```

`syntheticSource` converts the run graph into shared records. `IntegrationRuntime`
normalizes accepted backend observations, preserves provenance and filters them
through the current workspace. Station's source boundary supplies the same
movement contract over both kinds of data.

A weaker provider can leave facts unavailable. It does not receive invented
passengers, dates, timestamps, ordering or emulator devices. A source failure
retains appropriately authorized observations with health and freshness limits;
it never substitutes a synthetic departure.

Source: [synthetic projection](../../apps/service/src/synthetic-source.ts),
[Station source](../../apps/service/src/station-source.ts) and
[integration runtime](../../apps/service/src/integrations/runtime.ts).

## Approved profiles and adapter contracts

The deployment supplies protected profiles through
`OPS_INTEGRATION_PROFILES_FILE`. A profile names its adapter, endpoint, tenant
allowlist, authoritative namespace, environment, credential references, airline
and station scope, mapping/policy versions and operational limits. The UI
selects an approved profile. It cannot supply an arbitrary URL, secret or account
namespace.

| Adapter | Observation contract | Action and recovery contract |
| --- | --- | --- |
| `controlled-http` | Snapshot plus contiguous changes within an epoch; per-record revisions and explicit deletions | Declared gate change, check-in and boarding protocols with immutable keys and original-result lookup |
| `snapshot-inventory` | Flat inventory publication; no upstream revision, event time, replay or ordering | Observation only; no mutation or operation lookup |

Adapter manifests declare supported record fields, capabilities, mandatory
reads, mapping versions, authentication, synchronization, callback and request
limits. Unsupported or invalid facts are quarantined instead of being promoted
to known data. Snapshot-only publication identity is opaque. Local capture
revisions support application review without claiming upstream order.

Canonical source IDs bind tenant, namespace, record kind and external ID.
Approved relationship namespaces can link facts from different source accounts.
An upstream payload cannot choose another tenant. An environment is bound to
its approved namespace; different customer accounts require distinct namespaces.

Source: [profile loader](../../apps/service/src/integration-config.ts),
[adapter manifests](../../apps/service/src/integrations/adapters/index.ts) and
[connector runbook](../development/station-connectors.md).

## Source preparation and cutover

```mermaid
flowchart TB
    Profile["Select approved profile"] --> Test["Test authentication and health"]
    Test --> Preview["Preview mapped observations"]
    Preview --> Sync["Synchronize candidate capture"]
    Sync --> Review["Review identity, coverage, mapping and ownership"]
    Review --> Fence["Check current review and unresolved write effects"]
    Fence --> Activate["Activate selected capability and scope bindings"]
    Activate --> Generation["Advance workspace source generation"]
    Generation --> Refresh["Replace authorized snapshots and detail context"]
    Review -.->|"Candidate or admission changed"| Sync
```

Preview does not ingest records or establish readiness. Activation requires
current candidate evidence and deliberate capability selection. Bindings select
an owner for a workspace, capability, airline and station. Nonoverlapping owners
can coexist. Transferring selected capabilities preserves other owners.

Review pins candidate capture, interpretation, health, coverage, pause state
and current ownership generation. A changed candidate invalidates older review.
Activation advances the workspace source generation so old details, commands
and live views cannot silently refer to the replacement.

A healthy partial observation source can become a read owner under its trusted
coverage contract. Full operational readiness remains separate. Action-capable
sources need their mandatory facts, validated recovery contract and approvals.
Unknown external effects fence affected write-ownership transfers. Rollback
uses the same reviewed protocol and creates another generation.

Ingestion and dispatch can pause independently. Credential rotation selects an
approved secret reference while preserving account identity and checkpoint.
Unresolved originals can still need their original credential route. Signed
controlled-provider callbacks trigger synchronization; the notification itself
does not publish operational facts.

Source: [binding policy](../../apps/service/src/integrations/bindings.ts),
[source lifecycle](../../apps/service/src/integrations/lifecycle.ts) and
[source laboratory guide](../development/tenant-and-source-lab.md).

## Connected action and confirmation

```mermaid
sequenceDiagram
    participant UI as Authorized product client
    participant App as IntegrationRuntime
    participant DB as Application SQLite
    participant Provider as Original provider
    UI->>App: Exact operation, target,<br/>generation and expected revision
    App->>App: Check authority, owner,<br/>readiness and mandatory facts
    App->>DB: Commit intent and destination<br/>as localaccepted
    App->>Provider: Lookup original provider request key
    Provider-->>App: Original result or absence
    App->>App: Recheck exact credential,<br/>target and current owner
    App->>DB: Mark I/O admission<br/>and dispatched status
    App->>Provider: Command with original key
    alt Matched authoritative provider result
        Provider-->>App: Matched outcome evidence
        App->>DB: Record correlated outcome<br/>and transition evidence
    else Reply lost or effect cannot be established
        App->>DB: Preserve original as unknown
        UI->>App: Recover the same operation
        App->>Provider: Lookup original destination<br/>and request key
        Provider-->>App: Original authoritative evidence
        App->>DB: Reconcile original outcome
    end
    App-->>UI: Current-authorized receipt
```

The local transaction records the request, actor, realm, workspace, destination,
provider key and interpretation before command I/O. It does not claim a remote
commit. Dispatch checks the exact captured authority and original dated target
again after provider waits. Server workers restore only the saved credential,
not an arbitrary session for the same actor.

| Status | Meaning |
| --- | --- |
| `localaccepted` | Durable local intent; the command may still be unsent |
| `dispatched` | Provider command I/O began; completion is not yet established |
| `externallyaccepted` | Provider accepted the original request but has not confirmed the effect |
| `confirmed` | Matched provider evidence establishes the original effect |
| `rejected` | Authoritative rejection or a definite pre-dispatch block |
| `unknown` | Original effect remains unresolved |

Quota or connection-busy refusal before command I/O can keep the original queued.
Safe dispatch retains its immutable key and rechecks current authority. A
timeout after possible I/O becomes unknown. A matching current gate or boarded
flag cannot confirm the original request. Recovery uses the original destination
and evidence. Provider contracts constrain safe retries; the application makes
no universal exactly-once claim across arbitrary airline systems.

Multi-passenger check-in and boarding retain each item, original passenger leg,
mandatory relationships and provider evidence. Mixed outcomes stay mixed.
Provider action approval and current actor transaction grants remain separate.
Restarts preserve uncertainty fences; proven unsent work requires the explicit
safe-resumption contract before another credential can continue dispatch.

Source: [external request authority](../../apps/service/src/integrations/runtime.ts),
[party authority](../../apps/service/src/integrations/party-operations.ts),
[connected contracts](../../packages/contracts/src/integrations.ts) and
[party lifecycle guide](../development/customer-schema-contracts.md#controlled-party-lifecycle).

## Governed customer fields

Customer fields add tenant-qualified definitions, mappings, layouts and forms
to established operational records. They do not replace the core boarding
model. Informational capture does not block check-in or boarding when customer
values are missing.

| Value owner | Stored meaning | Mutation boundary |
| --- | --- | --- |
| Provider | Mapped source observation with available provenance | Authorized provider adapter |
| Local contribution | Attributed employee value within its declared contribution scope | Governed local edit API |
| Derived | Approved definition evaluated from authorized dependencies | Published derivation; no direct edit |

An installation binds tenant, source account namespace and environment.
Synthetic values additionally retain their run and reset identity. Schema
grants bind tenant, workspace, actor and installation. A sandbox grant cannot
silently become a production grant. Retained broad legacy grants remain audit
records and require explicit installation grants after upgrade.

Publication compares the expected active revision and commits an immutable
release, generation and hash. Field IDs cannot change meaning or type under a
retained identity. Preview and publication do not grant field access. Reads,
writes, search, export and AI projection apply their distinct purposes.

Local edits pin entity, installation, schema and definition revisions, together
with the expected contribution revision. Values, attribution, audit and receipt
commit atomically. Identical retries recover the original receipt; altered
reuse rejects. `known`, `null`, `unset`, `unavailable` and `quarantined` remain
distinct states. Recovery uses current rights while preserving original receipt
interpretation.

Source: [schema runtime](../../apps/service/src/customer-schema.ts),
[schema application boundary](../../apps/service/src/schema-application.ts),
[scope decision](../adr/0005-scope-customer-schema-extensions.md) and
[executable contracts](../development/customer-schema-contracts.md).

## Station movement scope

Station combines emulator and connected movement facts under one read contract.
Trusted collection declarations can expose an inbound flight at its arrival
station. That visibility does not grant passenger reads or writes at its origin.
Departure authority remains attached to the actual operating leg and grant.

The board preserves source health, freshness, coverage and missing dates.
An incomplete inventory is not proof of an empty airport. Partial omission
does not remove retained observations; a tombstone or a complete replacement
can establish removal. Selecting a movement does not change workstation
location, reader binding or arming.

Source: [Station projection](../../apps/service/src/station-board.ts),
[movement scope decision](../adr/0011-station-visibility-and-departure-authority.md)
and [Station read contract](../development/station-board-read-contract.md).

## Client naming and attribution

Fixed service positions use codes such as `JFKT04B12XXP01`. Portable logical
profiles use stable codes such as `NOMAD7K3M9X2Q4`. Names identify a position or
profile. They do not authenticate a user, grant access or pair a reader.

The naming runtime manages registry policy and browser associations. A portable
profile can move without changing its name. Legacy location aliases remain
traceable. New operations capture naming once before I/O and retain that
attribution with the original request. A later association change cannot
rewrite the earlier request's client context.

Source: [naming runtime](../../apps/service/src/client-naming.ts),
[attribution](../../apps/service/src/operational-attribution.ts) and
[naming specification](../specifications/workstation-and-mobile-naming.md).

## Paired boarding pass reader

```mermaid
sequenceDiagram
    participant Gate as Authorized Gate tab
    participant Bridge as ScannerRuntime
    participant Reader as Paired emulator tab
    participant DB as SQLite
    participant Authority as Existing boarding authority
    Gate->>Bridge: Enroll owned workstation<br/>and reader
    Gate->>Reader: Open separate reader document
    Reader->>Bridge: Connect with realm, session<br/>and pairing grant
    Gate->>Bridge: Arm dated receiving flight
    Reader->>Bridge: Exact scan ID<br/>and frozen BCBP payload
    Bridge->>DB: Commit scan, context<br/>and unresolved slot
    Bridge-->>Reader: Received
    Bridge->>DB: Persist exact boarding envelope
    Bridge->>Authority: Current-authorized dispatch
    Authority->>DB: Commit boarding receipt<br/>and operational state
    Bridge->>DB: Correlate original receipt
    Bridge-->>Gate: Protected original result
    Bridge-->>Reader: Original scan result
```

Gate and reader use separate grants on the same-origin scanner WebSocket.
Each grant belongs to the original realm, credential, actor, run, workstation
and pairing. New input requires current Gate presence and explicit arming.
The declared `lab-bcbp-v1` codec resolves the presented bytes against frozen,
dated issuance facts. A later document or seat change does not rewrite an
earlier issuance.

Durable admission precedes `Received`. Validation then persists the exact
boarding envelope before dispatching through the existing command authority.
`Boarded` requires the correlated committed receipt. Parsing failures are
recorded attempts; they do not fabricate boarding receipts.

Each run and reader has one unresolved slot. Loss of presence pauses new input
and clears arming. Service restart revokes Gate contexts and pairing permissions
while preserving original recovery records. Reset does not copy an attempt to
the replacement run. A missing lookup requires a durable ingress fence before
the bridge can report `Not received`.

Source: [scanner runtime](../../apps/service/src/scanner.ts),
[scanner contracts](../../packages/contracts/src/scanner.ts),
[reader bridge guide](../development/scanner-service.md) and
[declared BCBP profile](../specifications/lab-bcbp-profile-v1.md).
