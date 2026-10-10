# Use the Station board

The Radix platform is now the main app. Use the [current platform guide](product-station.md)
for entry and navigation. This guide retains earlier workflow details and
compatibility API examples. The [archive guide](../../legacy/README.md) owns
explicit comparison commands.

Station shows gate departures and gate arrivals in the workstation's existing
visual scheme. The same screen reads emulator and connected workspace data.
Its clock, source generation, time zone and coverage come from the selected
workspace's authorized Station read.

## Open a board

Start a **Station operations** private demo or staff run. Select **Station** in
the rail. The curated scenario includes overnight estimates, completed movements,
canceled and diverted observations, missing times and daylight saving changes.
The [emulator guide](station-emulator.md) describes its movement program.

For a connected workspace, open **Workspaces**, choose its tenant and workspace,
then select **Open Station**. An approved active `flight.read` connector supplies
the board. No synthetic run is required. A retained demo does not supply missing
connected records, clock values or fields. The frame identifies the selected
workspace and its service clock.

A retained emulator run reference can also support a destination-only employee.
Station validates that reference independently. A denied complete passenger
snapshot or an origin-filtered session membership does not prevent an authorized
destination movement read. Station selection leaves client registration and the
employee's operational work location intact.

## Apply filters

Choose a station, direction and calendar day or the next 2, 4 or 8 hours.
**Get flights** applies the draft. Previous and next arrows apply adjacent dates.
**Today** asks the service for the date in the verified station time zone.
The applied query remains visible beside the results when a newer draft is
unsaved. Invalid dates or a same-day range whose end is not after its start leave
the applied results intact.

While a changed query is pending, previous rows keep their applied station label.
Flight actions wait until a reply installs the newly requested results.

Calendar membership follows scheduled gate time at the selected station.
Rolling membership follows its estimate, with a labeled scheduled fallback.
Movement confirmation overdue and unavailable observations have separate groups.
A completed or canceled movement does not appear as an upcoming movement.

The table emphasizes the local clock. A changed date appears below an overnight
estimate. Every clock retains its UTC offset, including both occurrences of a
repeated daylight saving hour. The full timestamp is available on the time's
title and in flight details. Zero variance is labeled **No variance**. Variance
also identifies whether an estimate or an actual observation supplies it.

Without a verified station time zone, calendar controls are unavailable.
Station and direction reads still use the service's default query. Present
timestamps use explicit UTC, and the board preserves unavailable date placement.
Configured named airports remain selectable after a denied initial station;
each submitted read still checks current authority.

## Refresh and source limits

Station starts an automatic refresh every four seconds when its current query
has finished. **Refresh flights** starts a fresh read immediately, including
while another reply is pending. Refresh updates facts without overwriting newer
unsaved filters. Applied filters and drafts restore across navigation within the
same actor, workspace and source generation.

The UI reads pages of up to 100 movement rows. It reports the number received
against the captured collection total. Collection completeness appears only
after all pages arrive in the same query and authorized source context. A
replaced or expired cursor withdraws the old collection and tries one fresh
capture. A changed context cannot append an old returned page. The service
bounds the inventory to ten thousand flight observations.

Source coverage and collection completeness describe separate facts. Complete
collection paging does not make partial or unknown source coverage complete.
Expand **Source coverage and freshness** for each airline and direction's
declaration, active owner, mapping, configuration, health, ingestion pause and
observation freshness. Expand a row's source for its exact namespace, source
observation, ordering and ingestion time. Emulator UUIDs remain in this provenance
detail instead of the main movement cells.

Workspace withdrawal presents an explicit workspace choice. It does not select
a retained public demo. Run replacement immediately clears old references and
offers **Join replacement run**. Returned board, detail and workflow replies
recheck current Station movement access and source identity before installation
or navigation. Every returned page uses the same completion check. A revoked or
replaced context clears its old references without waiting for another refresh.
Local query and request checks then protect newer intent.

## Open exact flight details

**Flight details** reads the exact workspace, namespace, record, source context
and dated flight identity. Gate arrival and departure observations remain
separate from runway takeoff and landing facts. Missing observations remain
unavailable. An aircraft identifier is labeled **Aircraft**, without inferring
an equipment type.

Arrival details and schedule-only connectors are read-only. **Open Gate** and
**Open Lobby** appear for a supported emulator departure with current servicing
access. Each action revalidates the exact flight before opening the workflow.
Returning to **Home** also rechecks complete passenger desk access. A narrowed
movement grant can continue to read Station while passenger work is denied.

Historical Gate and Lobby views remain useful. Canceled, diverted and actual
aircraft movements show physical action fences. Passenger and reader actions,
gate changes and delay changes are unavailable for those observations. History
and global simulation clock controls remain accessible. Leaving an armed Gate
boarding task pauses its reader before navigation.

Tables appear side by side on a wide screen and stack on narrower screens.
Each table has a named, keyboard-focusable horizontal scroll region. Controls
and exact flight details remain reachable at 320 px without horizontal page
overflow.

The [Station read contract](station-board-read-contract.md) documents provider
scope, movement semantics and the HTTP boundary. Connector onboarding and
replacement use the approved adapters rather than UI-specific data stores.
The [connector guide](station-connectors.md) gives the supported protocols,
server setup, reviewed activation steps and independent replacement evidence.
