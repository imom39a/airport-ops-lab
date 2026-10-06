---
status: accepted-under-delegated-judgment
date: 2026-10-06
---

# Give station movement times explicit gate meanings

The user delegated the remaining station-board decisions on 2026-10-06.
Use gate departure and gate arrival for scheduled, estimated and actual movement
times. Keep takeoff, landing and passenger closeout separate. The
[primary-source review](../research/station-board-movement-conventions.md)
supports that distinction. An adapter must declare and verify its source time
semantics; a field called departure or arrival does not establish them.

Calendar views retain the movement's scheduled date at the viewing station.
Rolling upcoming views use estimated gate times, with an explicit scheduled
fallback, and may span midnight. Source-specific clocks, unavailable fields,
coverage and freshness remain explicit. Replacing an emulator with a client
connector changes the provider without changing these product meanings.
