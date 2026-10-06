# Station movement reads

The [approved design](../specifications/station-arrivals-departures.md) uses one
employee read contract for emulator and connected operations. The implementation
starts at `GET /api/v1/platform/workspaces/:workspaceId/station-board`.
The runtime codecs and exported types are in
[`station-board.ts`](../../packages/contracts/src/station-board.ts).

Supply `station`. Optional parameters are `direction` (`both`, `departures`,
`arrivals`), `mode` (`calendar`, `upcoming`), `date`, `startTime`, `endTime`,
`hours` (2, 4 or 8), `limit` (1–100), and `cursor`. Emulator reads also supply
`runId`. Calendar defaults to the selected station's date at the returned clock.
Rolling windows use elapsed UTC hours. They ignore a supplied calendar date.
Calendar ranges use local clock values and include both repeated hours when
both match. Starts are inclusive. Ends are exclusive.

The envelope gives the selected station and verified zone, allowed stations,
clock basis, source generation, exact references, and movement rows. Gate times
remain distinct from runway times and passenger closeout. `movement.local`
describes the scheduled station instant, including its UTC offset. Other
instants retain their explicit UTC values. A diverted arrival requires a matching
`actualArrivalStation` before an actual can establish arrival at that station.

Rows use `dated`, `upcoming`, `overdue`, `date-unavailable`, or `time-unavailable`
groups. Missing dates or times never become dated matches. The collection reports
`matchedTotal` and `unavailableTotal` separately. `collection.complete` means
that no further pages remain; the caller must finish the page chain before
presenting a collected board as complete. Inventory coverage is a separate fact.
Each coverage binding names its airline, station, direction, query interval,
source account, mapping, freshness, health and pause limits.

Page snapshots expire after one minute. They are bound to the actor, current
grant, query, scoped facts, source configuration and generation. Changes require
a fresh query. A board is bounded to ten thousand authorized flight observations.
Stored page snapshots are bounded to one hundred across the service.

Open details with
`GET /api/v1/platform/workspaces/:workspaceId/station-board/flights/:recordId`.
Supply the row's `namespace`, `contextId`, viewing `station`, and optional
`runId`. URL-encode string parameters. The typed response contains the exact
movement, separate runway observations and available Gate/Lobby flags. This
route adds no writes. Connected sources currently provide movement details;
their existence does not establish a complete passenger workstation workflow.

## Complete a returned read

After a board page, exact detail or workflow read returns, recheck its context
with `GET /api/v1/platform/workspaces/:workspaceId/station-board/context`.
Supply the viewing `station`, captured `contextId` and optional emulator `runId`.
The response contains only the workspace, selected station, context, generation
and optional run identity. It uses the same movement-purpose authority and
source calculation as the Station board, including empty and limited boards.
It needs no complete passenger snapshot, origin servicing grant, session run
listing or customer-schema administration grant.

A revoked read returns 403. A replaced source, grant context or run returns 409.
Validate the returned context against the captured identity, then recheck the
local query and request lifetime before installing facts or opening a workflow.
The workstation applies this check to every returned page. An obsolete page
cannot complete the old collection; its existing bounded fresh retry uses the
current context. Ordinary fact refresh retains the board's captured observations
and paging semantics.

## Approved collection declarations

Connected reads use `flight.read` and current workspace access. They need no
synthetic run or customer-schema administration grant. Approved protected source
profiles can declare station collections:

```json
{
  "stationBoard": {
    "stations": {
      "JFK": {
        "timeZone": "America/New_York",
        "departures": "complete",
        "arrivals": "partial"
      }
    }
  }
}
```

These stations must be inside the profile's approved station scope. An explicit
collection admits inbound flight observations at that destination. The original
record still belongs to its origin. It does not admit origin passenger records
or origin writes. Existing profiles without this declaration retain their origin
collection. Missing or conflicting zone declarations remain unavailable.

An optional `stationBoard.fields` list restricts canonical movement facts in this
read surface. Verified collection placement remains separate from the disclosed
fields. Arrival validity uses mapped destination evidence before those fields
are hidden. Hidden diversion fields cannot establish an actual at the scheduled
destination. Original cancellation and valid actual gate facts also determine
Upcoming eligibility before disclosure. Hiding them cannot restore a completed
movement to Upcoming. Calendar and exact details retain their disclosure limits.
This list cannot expose private passenger attributes. The controlled
adapter declares scheduled, estimated and actual departure/arrival as gate
observations. `actualTakeoff` and `actualLanding` have runway meanings.
`arrivalGate` or `arrivalStand` supplies the arrival position; the departure gate
is never used as its fallback.

An explicitly declared station profile containing only observation capabilities
can synchronize and activate a partial inventory for viewing. It remains
operationally unready. Partial captures do not erase records absent from that
capture. Tombstones or a later complete capture establish removal. Stronger
profiles retain their existing complete-snapshot requirement. Retained observations
carry the source's limits and never receive emulator substitutes.

An independently valid newer explicit destination correction ends prior inbound
membership when the flight leaves the approved collection. The connection keeps
only a revision fence and withdraws the old exact detail. It does not admit the
new out-of-scope facts. Stale corrections, invalid mappings and omitted partial
inventory rows cannot establish that removal. A later valid observation back in
scope retains the original source identity.

Within an ordered source epoch, the destination revision fence survives complete
resynchronization and service restart. A valid correction first received inside
a complete capture is fenced before that capture replaces the old collection.
Present ordered entities also retain their highest accepted revision during a
complete resynchronization. Equal or older captured observations cannot roll back
a route correction between authorized stations, other source facts, or private
mapped attributes. This applies across record kinds in the common capture merge.
A newer revision can replace those facts. A new ordered epoch resets prior
observations and fences. Complete captures still remove ordinary omissions.
An unordered capture can restore a current observation while its upstream
revision, occurrence time and completion facts remain unavailable.

The emulator uses the same source identity and movement projection. A separate
movement membership check permits a destination-scoped employee to view the
filtered board while the original passenger run routes retain their full origin
scope check. Gate/Lobby flags require the actual servicing route, permissions and
capabilities to be usable. Viewing the board changes no client registration.

## Public evidence

[`station-board.test.ts`](../../tests/api/station-board.test.ts) uses service HTTP
responses, independently persisted controlled-provider observations, and the
independent snapshot inventory protocol. It covers inbound scope, field limits,
partial inventory, source ownership, tombstones, revocation, calendar and rolling
queries, daylight-saving ranges, paused clocks, and source-bound pagination.
Review probes also cover hidden diversion evidence, explicit destination
corrections, pending partial ingestion, omitted-row retention, actual service
restart, current grant revocation, failed and paused refresh, complete empty
captures, and mixed ordered/unordered owners.
Further review probes cover hidden completion eligibility, gap recovery, complete
capture corrections, retained fences after restart, and ordered epoch reset.
Failed initial probes live in `.scratch/station-board/red-01/` in the parent
checkout. The review repair probes and their log index live in
`.scratch/station-board/red-01-review/`. Acceptance uses the
[ticket 01 plan](../agents/acceptance/station-board-01.json).
Round 02 repair red/green logs live in `.scratch/station-board/red-01-review-02/`.
Round 03 probes cover accepted ordered routes, departures, passenger records and
mapped private values through complete resynchronization, ordinary omissions
and epoch reset. Their red/green logs live in
`.scratch/station-board/red-01-review-03/`.
