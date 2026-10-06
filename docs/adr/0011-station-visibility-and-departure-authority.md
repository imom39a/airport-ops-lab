---
status: accepted
date: 2026-10-06
---

# Separate station visibility from departure authority

The current source model restricts flight visibility to the departure station.
The user accepted destination-station visibility for the station board on
2026-10-06. An authorized station desk may view inbound schedule and movement
facts for a flight arriving at that station. Passenger servicing and operational
actions keep their separate grants and capability checks at the applicable
station. Viewing an inbound flight does not grant origin-station authority.

Preserve one dated flight identity across the station board, Gate and Lobby.
The viewing station is a query and access context; it does not replace the
flight's origin or create a second flight record. Apply this distinction to
emulator and connected-provider views through the shared adapter boundary.
