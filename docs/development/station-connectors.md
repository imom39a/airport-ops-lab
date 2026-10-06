# Connect a backend to Station

Station reads the selected workspace's emulator or approved backend through the
same movement contract. Switching to a connected workspace changes its source;
the screen and movement meanings stay the same. A retained emulator run stays
available in its own workspace. It supplies no missing connected facts.

Use the [Station board guide](station-board.md) for employee controls and the
[read contract](station-board-read-contract.md) for HTTP parameters, scope,
coverage and movement semantics. The [tenant and source guide](tenant-and-source-lab.md)
describes platform access and the existing governed installation lifecycle.

## Approve the backend contract

The included releases support two different observation protocols:

| Adapter | Observation protocol | Source authority | Operations |
| --- | --- | --- | --- |
| `controlled-http` | Bearer-authenticated complete snapshot and revisioned changes | Source epoch, cursor, per-record revision and observation instant | Only separately declared and authorized actions |
| `snapshot-inventory` | `X-Inventory-Key` authenticated current flat inventory | Opaque publication identity; upstream order, revision and observation time remain unavailable | Observation reads only |

The controlled adapter maps named scheduled, estimated and actual departure and
arrival timestamps as gate movements. Takeoff and landing use their own fields.
Its mapping version 2 also accepts the verified `gateCode` alias. The flat
adapter maps `airport` to the record's origin scope, `origin` to departure
station, `destination` to arrival station, `stand` to departure gate and
`equipment` to aircraft identifier. Conflicting origin fields are rejected.
This flat release provides no scheduled, estimated, actual or runway instants
and no arrival position. Its departure stand never becomes an arrival gate.

A client endpoint must implement a supported wire contract. Another protocol
requires a curated adapter release and provider-specific acceptance before
installation. A configuration change cannot establish absent timestamp meaning,
ordering, inventory completeness or safe transactions. The actual customer
backend was not identified for this feature.

## Configure an approved installation

Create a protected JSON file outside Git and set
`OPS_INTEGRATION_PROFILES_FILE` to its absolute path. Restart the application
after setting it. Endpoints, account namespaces, credentials and trusted
collection declarations remain server controlled. The UI selects an approved
profile; it does not accept an arbitrary endpoint or namespace.

This example selects a flat observation account for one authorized customer:

```json
[
  {
    "id": "client-station-inventory",
    "label": "Client station observations",
    "namespace": "client-account-environment",
    "tenantIds": ["REPLACE_WITH_AUTHORIZED_TENANT_ID"],
    "baseUrl": "https://client-backend.example.invalid",
    "adapterId": "snapshot-inventory",
    "mappingVersion": 1,
    "policyVersion": 1,
    "secretRef": "inventory-v1",
    "secrets": { "inventory-v1": "REPLACE_WITH_BACKEND_KEY" },
    "capabilities": ["flight.read"],
    "airlines": ["LAB"],
    "stations": ["JFK"],
    "timeoutMs": 2000,
    "pollIntervalMs": 1000,
    "maxRequestsPerMinute": 120,
    "freshnessMs": 60000,
    "stationBoard": {
      "stations": {
        "JFK": {
          "timeZone": "America/New_York",
          "departures": "complete",
          "arrivals": "complete"
        }
      }
    }
  }
]
```

Replace the placeholders, airline and station scope with verified client values.
Each collection declaration states the approved account's coverage contract.
An actual partial capture still limits the displayed coverage. Declare `partial`
or `unknown` when that is the account's contract. Verify its IANA station zone;
an absent zone remains unavailable. Profile stations must include every declared
Station collection. An optional `stationBoard.fields` list restricts movement
disclosure while mapped routes still establish authorized collection placement.

The namespace identifies an authoritative account and environment. Another
account needs another namespace even when external IDs coincide. Restrict
`tenantIds` to its customer. A wildcard allowlist belongs only to an isolated
synthetic laboratory. Keep credential files private and read-only in containers.
Container loopback does not refer to a backend on the host.

For the flat release, `GET /readiness` returns
`{"available":true,"dialect":"inventory/v1"}`. `GET /inventory` returns:

```json
{
  "publicationId": "opaque-publication-A",
  "coverage": "partial",
  "inventory": [
    {
      "key": "client-out-901",
      "category": "flight",
      "carrier": "LAB",
      "airport": "JFK",
      "origin": "JFK",
      "destination": "BOS",
      "flightNo": "901",
      "stand": "F90"
    },
    {
      "key": "client-in-902",
      "category": "flight",
      "carrier": "LAB",
      "airport": "BOS",
      "origin": "BOS",
      "destination": "JFK",
      "flightNo": "902",
      "stand": "ORIGIN-F91"
    }
  ]
}
```

The declared JFK collection admits the second flight as an arrival observation.
Its identity and record origin remain BOS. JFK movement visibility grants no BOS
passenger read or origin write. Missing flight dates and gate instants place
these observations in **Date unavailable**; they establish no dated match or
on-time estimate. The inbound gate remains unavailable.

## Select and replace a source

1. Sign in to Staff lab. Create or choose the authorized tenant and a connected
   workspace. Give the employee a scoped `flight.read` grant. Source
   administration and employee movement reads retain separate permissions.
2. In **Workspaces → Sources**, select the approved provider profile and create
   its connection. Test authentication and preview mapped facts. Preview alone
   does not ingest or establish readiness.
3. Select **Synchronize source**, then **Review source comparison**. Review
   namespace, scope, normalized record coverage, missing/added identities,
   changed field names, mapping and policy. Flight coverage includes trusted
   inbound movement collections before field masks. Passenger records retain
   their origin scope. Custom private attributes are not exposed by comparison.
4. Select the intended **Capabilities to activate**. For replacement, check
   **Transfer selected capabilities from current owners**, then select
   **Activate reviewed capabilities**. Other capability owners stay bound to
   their declared scopes. Original requests keep their original destinations.
5. Select **Open Station**. A connected board uses the service clock and needs
   no synthetic run or training import. Open exact **Flight details** to inspect
   its installation and available source facts.

A healthy partial feed with a trusted Station declaration and only observation
capabilities can become the read owner. Review labels it **read-only
observations** and shows its partial coverage. Complete operational readiness
stays false. An unavailable or paused source cannot activate. An incomplete
action-capable source still requires a complete capture. Selection never enables
an action absent from its adapter, current grant or operational prerequisites.

Reviews bind candidate capture evidence, capability eligibility, current health,
ingestion pause, collection declarations and ownership generation. Refreshing a
flat capture requires fresh review even when its identities and changed field
names stay the same. A delayed older review rejects before transfer. Synchronizing
or changing admission state withdraws the old UI comparison. This platform
capture fence does not invent upstream revision, timestamp or order.

## Observe later updates and failures

Active connections poll at their configured interval. Station starts a new read
every four seconds after its preceding query completes. A later accepted backend
publication reaches the still-open board through those paths. **Refresh flights**
reads current accepted facts immediately; it does not itself fetch the backend.
**Synchronize source** explicitly fetches that connection's observations.

Updates retain applied filters and newer unsaved drafts. Source replacement
withdraws old references and exact details. Partial omission does not remove a
retained flight. A tombstone or later complete capture establishes removal.
Healthy transport does not prove complete inventory. A failed or paused source
keeps its authorized retained facts beside explicit health and freshness limits.
Source observation time stays separate from local ingestion and delivery.

Schedule-only details remain read-only. Gate/Lobby workflows do not substitute
emulator passengers or devices. Inbound visibility also leaves the workstation's
registration, work location and reader arming unchanged.

## Verification and limits

[`station-connector.test.ts`](../../tests/api/station-connector.test.ts) exercises
public HTTP with independent controlled and flat backend protocols.
[`station-connected.spec.ts`](../../tests/browser/station-connected.spec.ts)
uses the real reviewed controls. One client keeps its emulator run while selecting
connected sources, inspects distinct client-only observations, receives a later
polled update, and verifies both backend effect histories. A fresh client also
reads without a run, rejects a delayed old review and shows failed/stale feed
limits. Each browser story gets fresh service stores and independent providers.

Run the focused stories through the pinned wrapper:

```sh
scripts/agent-env.sh node --import tsx --test tests/api/station-connector.test.ts
scripts/agent-env.sh pnpm test:e2e tests/browser/station-connected.spec.ts
```

The [integrated acceptance plan](../agents/acceptance/station-arrivals-departures.json)
owns final verification and both independent review axes. The local current
evidence pointer is [accepted](../../.scratch/station-board/accepted); it is
populated only after verified closure. Historical failed probes remain in
`.scratch/station-board/red-04/` in the parent checkout. Counts and fingerprints
belong to the manifests.

This proves supported adapter replacement with synthetic independent backends.
A real customer connector still needs its approved contract, access, source
semantics and provider acceptance. No external deployment or airline transaction
enablement follows from this laboratory proof.
