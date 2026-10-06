import type { Flight } from "@airline/contracts";

/** Physical observations fence actions without hiding passenger operation history. */
export function flightWorkLimit(flight: Flight | undefined): string | null {
  if (!flight) return null;
  if (flight.movementStatus === "canceled")
    return "Canceled observation. Passenger operations are unavailable.";
  if (flight.movementStatus === "diverted")
    return "Diverted observation. Passenger operations are unavailable.";
  if (
    flight.actualDeparture ||
    flight.actualTakeoff ||
    flight.actualLanding ||
    flight.actualArrival
  )
    return "Aircraft movement recorded. Passenger operations are unavailable; history remains visible.";
  return null;
}
