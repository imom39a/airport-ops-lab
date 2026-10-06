# Station arrivals and departures

Status: implementation authorized through `implement-spec` on 2026-10-06.

The user requested `grill-with-docs` before implementation on 2026-10-06.
The user selected the source approach and accepted the first workflow choices.
They then delegated the remaining decisions to domain judgment. The behavior
below replaces the earlier run-only sketch. The user then invoked `implement-spec` to deliver this design.

## Confirmed design decisions

On 2026-10-06, the user clarified the product approach:

- Build an operational emulator behind the adapter and shared-schema boundary.
  This approach applies to all feature development, including the station board.
- Clients should connect their backend through a supported connector and see
  their own records in the same workflows. The board must not depend on a set
  of records embedded in the UI or a demo-only data path.
- Treat the attached screenshot as a workflow concept. Fit the section into
  the product's existing design and operational setup.

The user accepted the Q4–Q6 recommendations with "this looks good" on the same
date. Those recommendations settle the first employee workflow, emulator
coherence and inbound visibility:

- The first board displays information and opens flight workflows. Gate and
  delay changes stay in existing operational workflows, subject to the active
  connector's capabilities and current permissions.
- The emulator supplies coherent schedules, movements, passenger and baggage
  records. Opening a flight preserves its dated identity and facts across
  Station, Gate and Lobby. The independent connector proof must not substitute
  synthetic records for missing client records.
- A desk may view inbound schedule and movement facts at the arrival station.
  Passenger access and operational actions retain their separate permissions.

The source boundary is recorded in
[ADR 0004](../adr/0004-tenant-scoped-operational-providers.md#feature-development-rule).
The visibility decision is recorded in
[ADR 0011](../adr/0011-station-visibility-and-departure-authority.md).

The user delegated Q7–Q9 on 2026-10-06. This design selects gate movement
semantics, station-local scheduled calendar views, rolling upcoming windows,
and explicit partial-data presentation. These are delegated design decisions,
not individual human answers. [ADR 0012](../adr/0012-station-gate-movement-semantics.md)
records the consequential time semantics. The
[movement research](../research/station-board-movement-conventions.md)
distinguishes primary-source evidence from our product choices.

## Source scheme

Both emulator and customer backends supply observations through supported
operational adapters. The platform applies mappings, source identity, workspace
scope and current access. The station board queries the resulting canonical
flight view. It uses the same view contract regardless of the active provider.

```mermaid
flowchart LR
    E[Operational emulator] --> EA[Emulator adapter]
    C[Client backend] --> CA[Client adapter]
    EA --> P[Scoped canonical operational view]
    CA --> P
    P --> Q[Station arrivals and departures query]
    Q --> U[Station board in the existing UI]
    P --> F[Existing flight and passenger workflows]
```

The scheme states the required boundary. The audit below records its current
implementation gaps. Reuse the existing typed source interpretation, mapping,
identity and governed installation lifecycle. Add a station movement read view
over those sources. One UI and view contract serve demo, training and connected
workspaces. A connected board must be usable without creating a synthetic run.

Movement reads use appropriate operational permissions and field restrictions.
They must not require granting schema administration or broad origin-station
access. A station query cannot turn an unsupported read or write into a supported
capability. Source-specific protocols stay behind trusted adapter releases.

The station view includes the selected station and its verified IANA time zone,
clock time and basis, exact flight references, movement facts, permitted drill-down,
and coverage/freshness for its source bindings. Do not guess a time zone from the
browser, or report one source's health as the health of the whole board.

## Current boundary audit

The first read-only audit finds an existing typed query/snapshot/event boundary.
The service selects the synthetic source for run-backed views and the integration
runtime for connected views. Reuse this boundary before proposing a new one.

Station scope currently follows the origin: synthetic grants filter flights by
departure station, and connected visibility filters records by their declared
station. Flight adapters also require the record station to match its origin.
A JFK-only grant therefore cannot establish a complete inbound board from
BOS-to-JFK records. Resolve arrival visibility and source collection coverage
explicitly. Changing a UI filter alone cannot repair this access boundary.

The [completed audit](../research/station-board-adapter-audit.md) records exact
paths, current contracts and delivery gaps. Existing run screens and connected
source screens are still separate. Connected actual-time fields exist, while
the simulator does not yet emit actual movements. Arrival gate, station clock
context and scoped station collection coverage need explicit contracts.

## Request and evidence

The user requested a station arrivals and departures section on 2026-10-06.
The attached photo shows station and date controls, a time window, and outbound
and inbound flight tables. Columns include flight, aircraft, scheduled and
estimated times, actual departure, delay, route and gate. Keep the original
photo local and unchanged.

The knowledge-transfer capture, page 70, describes inbound flights as flights
whose destination is the selected station. Pages 69–71 describe dated flight
search and entry into flight work. Screenshots 124–125 were checked for the
image content. These are source claims. They do not establish live integrations.

The photo establishes the station overview concept. It does not establish
backend protocols, movement milestones or authorization. The confirmed product
requirements and delegated decisions above establish this design. The baseline
operational authority and recorded adapter lifecycle remain applicable.

## Employee workflow

Add Station to the navigation for the current workspace. Name the page Station
arrivals and departures. Viewing it does not change the selected operational
flight, client location or workstation registration. Default to the workstation's
authorized station, then an authorized workspace station. Provide Both,
Departures and Arrivals view controls. Use the product's current visual language.

Show outbound and inbound tables side by side on wide screens. Stack them on
smaller screens. Keep horizontal overflow inside the tables. Preserve readable
flight identity and keyboard access at 320 px. Group controls above the tables.

Rows show dated flight identity, aircraft, scheduled/estimated/actual gate time,
delay or early variance, counterpart station, station gate and supported status.
Departures use the departure gate. Arrivals use an explicit arrival gate or
stand; never copy the origin gate into that column. Do not present an aircraft
identifier as an equipment type when the source has not provided the type.

Open flight details using the exact workspace, source and dated flight reference.
Offer Gate or Lobby work only when supported data, current access and capabilities
establish that workflow. A schedule-only connector can provide read-only details.
Do not open a synthetic substitute for a client flight. Preserve reader pause
behavior when leaving an armed Gate boarding task.

An arrival view conveys movement information. It does not expose passenger
records, counts or origin actions merely because the destination is visible.
Separate permissions can authorize additional servicing. Gate and delay changes
remain in their established workflows; this board adds no writes.

## Movement fields and meaning

Scheduled, estimated and actual departure mean gate departure. The corresponding
arrival fields mean gate arrival. Takeoff and landing use separately named detail
fields. Passenger closeout and aircraft movement remain distinct observations.
Adapters must verify source timestamp meanings before mapping them. Ambiguous
or missing times remain unavailable. A runway time cannot silently become a
gate time. Use UTC instants for calculations and station-local times for display.

Compare the corresponding scheduled gate instant with the actual once recorded,
or the latest estimate beforehand. Label the delay basis Actual or Estimated.
Show positive variance as minutes late and negative variance as minutes early.
Missing baselines or comparison times yield unavailable variance. Scheduled-only
data does not establish an estimate or an on-time status. Elapsed estimates never
establish movement completion.

Retain explicit cancellation and diversion facts from supported sources. Canceled
flights remain in their scheduled calendar results. A diverted flight cannot
become an arrival at its scheduled destination without destination evidence.
Missing actuals do not establish cancellation. This slice adds no cancellation,
diversion or rebooking transaction workflow. Corrections and gate-return history
retain the original flight identity and source attribution.

## Calendar dates, windows and clocks

Default to All day on the station's current local date. Use the persisted
simulation clock for emulator-backed runs and the service's current UTC time for
connected operations. Source observation and synchronization times describe
freshness; they do not replace the search clock. Pausing a demo freezes its
rolling window. A source refresh does not advance demo time.

Calendar views provide station, date, previous/next day, Today and an optional
same-day time range. Get flights applies the draft. Require a valid date, time
zone and range with end after start. Invalid drafts show a local error and retain
the previous applied results. Date arrows apply a valid draft to the adjacent
calendar date. Range starts are inclusive and ends are exclusive.

Departures use the scheduled local gate departure date. Arrivals use the scheduled
local gate arrival date. A late Monday BOS departure can appear on Tuesday's JFK
arrivals board. Its origin date remains unchanged. A delay crossing midnight
stays on the original station schedule date, with the new local date beside its
estimated or actual time. Sort calendar rows by scheduled instant, then identity.

Next 2/4/8 hours are rolling views independent of calendar date. Show the window's
start and end and disable date controls in this mode. Use the latest estimated
gate instant, with an explicitly labelled Scheduled fallback when unavailable.
Exclude movements recorded complete or canceled. Include eligible movements
across midnight. Keep past estimates without actuals visible in a separate
Movement confirmation overdue group; do not imply completion or silently drop
the unresolved operation. Sort upcoming movements by their effective instant.

Use IANA-zone rules for daylight-saving changes. A calendar day need not contain
24 hours. Repeated local hours retain distinct UTC instants and visible offset
context. Local clock ranges include both occurrences when both fit. Rolling
windows measure elapsed hours in UTC. An unavailable station time zone does not
default to the browser's zone.

## Partial data, coverage and refresh

Display available provider facts. Mark missing fields Unavailable or use a dash
with an explanation. A record with a verified station but no usable schedule date
belongs in a separate Date unavailable group. Do not count it as a dated match.
Distinguish records without usable upcoming times from timed results. Do not
guess identity, station or date from the displayed flight number. Invalid mappings
follow existing source diagnostics.

Coverage describes the actual airline/station/direction/query interval and its
active source bindings. Distinguish complete, partial and unknown inventory. A
successful HTTP call or a healthy primary source does not establish complete
coverage across all sources. Aggregate authorized owners under their declared
coverage. Preserve source account, mapping version, synchronization health and
available observation times. Local event delivery and upstream freshness remain
separate. Unknown source chronology remains unknown.

Only complete empty results may say no matching flights. Partial or unknown
results explain that no matching records are currently available from the feed.
Keep stale or paused-source limits visible alongside retained authorized facts.
Never fill missing connected fields or inventory from the emulator.

Live refresh updates facts without replacing newer filter drafts. Preserve applied
filters and drafts across navigation within the authorized workspace and source
generation. Ignore late replies for older queries or contexts. Bound and page
large results without claiming completeness before all pages arrive. Revalidate
generation-bound cursors. Source cutover, revocation, workspace replacement and
run reset clear references that no longer belong to the authorized context.

## Emulator and connector proof

Extend the emulator with coherent inbound and outbound schedules. Reuse existing
departure identities. Supply related synthetic passenger, reservation and baggage
records for supported drill-down. Persist explicit gate movement observations
through normal authority and live delivery. Do not derive actual departure directly
from closeout or duplicate an operational flight into an unrelated mock row.

Cover upcoming, delayed, gate-changed and completed movements, overnight dates
and partial observations. Calendar results can retain explicit canceled/diverted
observations without inventing their missing movement times. Keep the emulator's
clock and transitions deterministic and recoverable. Established passenger
operations retain their current prerequisites.

Connector onboarding follows the existing curated adapter and approved
installation model. For this slice, verify the source replacement promise with
an independent backend fixture. Client protocols without a supported adapter
remain a declared engineering prerequisite. The actual client backend is not
identified in this request.

The proof switches from emulator to an independent controlled backend through
approved configuration. The same UI must show that backend's distinct flights,
times, gates and updates. Verify capability-limited drill-down, missing data,
installation scope, stale data and source replacement. Training imports do not
demonstrate this connected-source replacement promise.

## Acceptance

Create a version-2 acceptance plan for implementation. Bind criterion IDs and
setup/action/result cases to public API and browser probes. Pin the baseline
`b7b60a4df3891507d6d34cc8de5523b7b6ee9a0e`. Keep failed initial probes, current
acceptance logs and separate Standards and Spec reports in `.scratch/station-board/`.
Design completion and plan validation do not establish implementation acceptance.

| Criterion | Required public evidence |
| --- | --- |
| station.contract | Emulator and independent backend serve the same typed station contract. Gate times, runway times, station zones, clock basis and missing fields retain their declared meanings. |
| station.scope | A JFK-only desk sees BOS-to-JFK movement facts. Direct passenger reads and origin writes remain denied. Revocation removes the view. Source profiles and capability bindings still constrain visibility. |
| station.emulator | The board and passenger workflows refer to the same dated flight and related synthetic records. Gate changes and explicit actual movements survive refresh and restart. Closeout alone never displays actual departure. |
| station.time | Overnight arrivals, delayed midnight crossings, repeated daylight-saving hours, scheduled fallbacks and paused clocks produce the expected calendar, upcoming and overdue groups. Completed movements leave upcoming lists. |
| station.partial | Schedule-only, missing-date, missing-zone, stale and incomplete feeds show available facts with accurate coverage. Missing estimates do not become on-time status. No connected result is filled from emulator data. |
| station.ui | Both directions, filters, exact flight drill-down, source attribution and navigation restoration work at desktop and 320 px sizes using keyboard controls. Inbound visibility does not alter client location or arm a reader. |
| station.context | Held requests followed by draft edits, station changes, run replacement, source cutover or revoked access cannot overwrite newer intent or expose an obsolete context. Pagination cannot establish premature completeness. |
| station.connector | Switching approved source configuration shows distinct independent-backend records and later updates in the same UI. Missing operational capabilities produce read-only details. No training import stands in for this proof. |
| station.regression | Pinned type, automated, contract-generation and affected browser checks pass. Both review axes resolve findings against the current source, requirements, cases and logs before closure. |

## Delivery sequence

1. Define the station movement contract and scoped read boundary. Keep origin
   record identity and authority intact. Expose view-specific coverage, clock,
   source context and appropriate employee read permissions.
2. Extend the emulator and supported controlled adapter with coherent schedules,
   declared gate movements and explicit arrival gates. Keep state, ordering and
   restart recovery behind the existing service authority.
3. Build one station screen over that contract. Add mode-aware entry and exact
   drill-down without requiring a connected user to create a synthetic run.
4. Prove source replacement, partial-provider behavior, scope isolation and
   asynchronous transitions. Run affected regressions, independent reviews and
   the repository acceptance verifier before closing implementation tickets.

All product questions in the design tree are resolved through user choices or
the user's delegated judgment. The user confirmed the implementation handoff by invoking `implement-spec` on
2026-10-06. The approved public test seams are the scoped service HTTP API,
independent backend protocols and employee browser actions. Implementation
acceptance uses those seams and the recorded criteria above.
