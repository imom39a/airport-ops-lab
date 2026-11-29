import type { Flight, OperationalState, Reservation } from "@airline/contracts";
import { flightWorkLimit } from "@airline/operational-client";
import { Disclosure, Panel, StatusBadge } from "@airline/ui";
import { stationTime } from "./presentation";
import styles from "./Home.module.css";

export function FlightContext({ flight, reservation, state }: { flight: Flight; reservation?: Reservation; state: OperationalState }) {
  const zone = state.stations.find(station => station.code === flight.departureStation)?.timeZone;
  const close = new Date(Date.parse(flight.estimatedDeparture) - 30 * 60_000).toISOString();
  const boardingClose = new Date(Date.parse(flight.estimatedDeparture) - 5 * 60_000).toISOString();
  const layout = state.layouts.find(candidate => candidate.id === flight.layoutId);
  const limit = flightWorkLimit(flight);
  return <Panel title="Flight and reservation context" aria-label="Flight and reservation context"><dl className={styles.contextFacts}><div><dt>Flight</dt><dd>{flight.displayFlight} · {flight.departureLocalDate ?? flight.originDate}</dd></div><div><dt>Route</dt><dd>{flight.departureStation} → {flight.arrivalStation}</dd></div><div><dt>Departure</dt><dd>{stationTime(flight.estimatedDeparture, zone)} station local</dd></div><div><dt>Gate</dt><dd>{flight.gate} · <StatusBadge>{({ boarding: "Boarding", paused: "Boarding paused", closed: "Closed" } as Record<string, string>)[flight.mode] ?? "Preparing"}</StatusBadge></dd></div>{reservation && <div><dt>PNR</dt><dd>{reservation.locator} · {reservation.passengerIds.length} passengers</dd></div>}</dl>{limit && <p className={styles.empty}>{limit}</p>}<Disclosure className={styles.contextDetails} summary={<>Flight details</>}><dl className={styles.contextFacts}><div><dt>Aircraft</dt><dd>{flight.aircraftId}</dd></div><div><dt>Capacity</dt><dd>{layout ? `${layout.capacity} seats` : "Unavailable"}</dd></div><div><dt>Check-in / bags close</dt><dd>{stationTime(close, zone)}</dd></div><div><dt>Boarding</dt><dd>{stationTime(close, zone)}–{stationTime(boardingClose, zone)}</dd></div></dl></Disclosure></Panel>;
}
