# Station board adapter audit

Date: 2026-10-06. Scope: local code and recorded contracts. No implementation
changes or live airline compatibility checks were performed.

The user requires emulator and client backends to supply the same station-board
workflow through supported adapters. This audit identifies the existing seams
and the work needed to satisfy that requirement.

## Existing boundaries

- `apps/service/src/service.ts:161` selects `syntheticSource` for a run-backed
  customer-schema view and `IntegrationRuntime.snapshot` for a connected view.
  The public snapshot, query and event routes start at lines 1419, 1422 and 1445.
  Run and installation selection occurs at line 353.
- `packages/contracts/src/integrations.ts:47` defines canonical flight facts.
  They include operating identity, route, scheduled/estimated/actual instants,
  aircraft and one gate. Connected facts are optional. The simulator's Flight
  type in `packages/contracts/src/index.ts:41` lacks actual movement instants.
- Home, Gate and Lobby currently consume run snapshots. Connected observations
  and supported source actions live under Workspaces. A shared read seam exists;
  a fully interchangeable employee journey is not already implemented.

## Inbound scope gap

`synthetic-source.ts:20` filters observations by departure station. The controlled
HTTP and snapshot-inventory adapters require a flight's origin to match its
record station. `integrations/runtime.ts:1673` applies that origin scope to
connected visibility. `customer-schema.ts:159` applies it again during canonical
projection. The schema has no separate viewing-station field.

A JFK-only desk cannot obtain BOS-to-JFK arrivals by changing a browser filter.
The station movement read path needs destination visibility without exposing
origin passenger records or granting origin actions. Preserve source account
identity and the original dated flight identity.

## Coverage, health and weaker sources

- `integrations/runtime.ts:1245` requires a complete bootstrap before source
  readiness. Its snapshot at line 1683 includes per-binding readiness, health
  and freshness. Top-level health describes a selected primary source.
- Freshness at `runtime.ts:330` means age since successful synchronization.
  Source occurrence/observation time is separate. A connected source's unknown
  chronology must remain unknown.
- `customer-schema.ts:391` reports synthetic coverage as complete and connected
  coverage as unknown. Its projection omits per-source health. This cannot by
  itself establish complete station/date/window inventory.
- The snapshot-inventory adapter intentionally supplies no movement times,
  upstream order or replay. The board must distinguish missing filter facts
  from a confirmed absence of flights.
- Customer queries at `customer-schema.ts:434` require schema preview rights,
  page at 100 records and invalidate pages when the view changes. The employee
  board needs appropriate operational read access, bounded inventory and stable
  authorized refresh. It must not require granting administration privileges.
- Installation selection currently chooses one namespace. Several authorized
  installations require explicit aggregation and coverage accounting. Station
  time zones and simulation clock context are absent from the customer projection.

## Handoff implications

Use the common typed source interpretation, mappings and authorization. Define
a station read contract with viewing station, clock, movement fields and source
coverage. Make the emulator exercise it with coherent flight relationships.
Verify a switch to an independent provider through the same UI and query
contract. Do not use training imports as a substitute for connected backend data.

The adapter operating model specifies curated adapter releases and approved
installations. Supported connectors can be configured without changing screens.
A new backend protocol still needs adapter engineering, mapping and conformance.
This audit does not establish arbitrary plug-and-play protocol support.
