# Station Board in the UI platform

Station Board is the read-only movement module in the primary `/app` platform. It uses the existing
Station movement contract, emulator and connected adapters. It imports owned
controls from `@airline/ui` and specialist CSS Modules. It does not import the
legacy workstation stylesheet or operational screens.

## Explicit emulator entry

Provision the named account using the [identity guide](product-identity.md).
Grant tenant membership and a workspace `flight.read` grant through the existing
operator API. The workspace must be demo or training mode. Create a retained
synthetic run in that workspace through the authorized legacy operator workflow.
The named account may have destination movement scope without origin passenger
authority.

Stop the complete service before assigning a named observer. Closing only its
HTTP listener does not release the writer lease. Use the same database, origin,
persistent authentication secret and deployment configuration as the service:

```sh
scripts/agent-env.sh node --import tsx scripts/product-identity.ts assign-observer \
  --username station.reader --run-id <existing-run-id>
```

The command requires an enabled account, a retained active run, current tenant
and workspace access, `flight.read`, and a movement in the actor's airline and
station scope. It assigns only observer membership. It creates no run or grant.
Existing active observer membership is idempotent. It never replaces another
run role. A deliberate new assignment can restore a revoked observer when its
current scope is still valid. Membership and its bounded tenant audit entry
commit atomically. Output contains only actor/run/workspace/tenant IDs and role.

Restart the service, sign in under `/app`, and select the workspace. A single
eligible assigned run opens automatically. Multiple runs require selection.
Refresh runs updates the eligible choices. Run reset or withdrawal removes the
old projection; it never silently selects a replacement run. There is no implicit
public demo or invitation redemption through the product realm.

## Current product reads

All paths start with `/api/v1/app/workspaces/:workspaceId/station-board`:

| Path | Meaning |
| --- | --- |
| `/runs` | Version 1 eligible explicit run descriptors and simulation clocks. No passenger or operational snapshot. |
| `?station=JFK&date=2026-10-04&runId=...` | Existing typed Station query. Omit runId for a connected workspace. |
| `/context?station=JFK&contextId=...&runId=...` | Fresh completion check for the exact Station source and view. |
| `/flights/:recordId?station=JFK&namespace=...&contextId=...&runId=...` | Exact read-only dated flight and source identity. |

Use the established `contractVersion`, `direction`, `mode`, `date`, `startTime`,
`endTime`, `hours`, `limit` and opaque `cursor` query fields. Product query values
cannot supply actor authority. A synthetic read requires explicit current run
membership. A connected read uses its approved bound source without creating a
run. Every product path checks the canonical named session, current Tenancy
scope, module availability and rollout. Public demo cookies do not authenticate
these paths. Product cookies do not authenticate legacy operational APIs.

Station projection finishes synchronously after awaited module admission. It
captures current run/source facts only after OpenFeature and configuration work
finishes. It reasserts canonical identity, workspace scope and run membership
before returning. The shared legacy wrapper retains its own session checks and
servicing policy. Product Station always returns Gate/Lobby capability false.
Any later asynchronous domain IO must finish current policy revalidation before
recapturing source/run facts; matching module revision alone is insufficient.

Station envelope/context generation identifies actual source ownership. The
shell's bootstrap `sourceGeneration` field does not replace this authority.
Source replacement invalidates old exact references and cursors. Cursor pages
also bind retained source facts, query, grants and simulation clock.

## Screen and lifecycle

Calendar filters use the scheduled station date, IANA zone and optional same-day
range. Today uses the server-owned clock. Rolling windows use estimated gate
time or an explicit Scheduled fallback. Completed or canceled movements leave
rolling results. Overdue unconfirmed movements remain visible. Missing dates,
times, zones, chronology and fields remain unavailable. Rows label the supplied
Aircraft ID; an identifier does not imply an equipment type. Arrival gates never
copy the origin gate. Source limits and clock basis remain visible beside records.

The standard desktop layout shows each movement table at full width. Wider
screens place arrivals beside departures. Narrow screens keep the table inside
a labeled, keyboard-scrollable region. Local time, date and GMT offset stay
together. Expand Source details to inspect namespace and configuration versions.

Page size bounds each wire reply. Load more appends only a current revalidated
page. The screen says all pages loaded only after the complete collection arrives.
Refresh preserves newer draft edits and current applied intent. A bounded local
intent cache preserves filters within the same authorized module context; it
stores no operational projection. Remount reads the previous applied query and
revalidates current data without submitting or replacing a newer unsaved draft.
The first view and Today choose the server clock date. A cleared draft stays cleared.
Once a calendar reply passes fresh admission, its server-resolved date becomes
the applied date for refresh and remount. A later clock advance does not submit
another day. Get flights submits the chosen date; Today deliberately resolves
the current clock date again. Rolling queries retain their hours and slide with
the current clock. Cursor pages keep the exact wire query of their first page;
a refreshed calendar query uses the resolved applied date.

The module owns abort controllers, board/detail/page sequences and its visible
refresh timer. Each returned board, detail and page receives a fresh product
`/context` check before installation. Workspace, actor, run or access replacement
invalidates local requests and removes protected projections. A server response
already transmitted cannot report a later revocation by itself. Fresh admission
and browser generations establish the current transition boundary.

The same module displays the independent controlled provider and weaker
snapshot-inventory provider. Missing connected facts are never filled from the
emulator. The browser fixture provisions identities offline, grants and creates
runs through public APIs, fully closes the service, assigns observers through
the documented CLI, then recreates the service. Each Station browser story owns
a fresh service and shares one prepared production build with the group.
