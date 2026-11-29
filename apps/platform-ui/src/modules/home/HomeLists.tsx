import type { Flight, OperationalState, Reservation } from "@airline/contracts";
import { useRef } from "react";
import { Button, DeveloperOnly, Panel, Table } from "@airline/ui";
import type { Desk } from "../../platform/desk";
import type { OperatingRuntimeController, SelectionState } from "../../runtime";
import { reservationNames, stationTime } from "./presentation";
import styles from "./Home.module.css";
import { useDepartureScroll } from "./use-home-scroll";

export function HomeLists({ runtime, state, selection, desk = "lobby", openFlight, openReservation }: { runtime: OperatingRuntimeController; state: OperationalState; selection: SelectionState; desk?: Desk; openFlight: (flight: Flight, task: "lobby" | "gate") => void; openReservation: (reservation: Reservation) => void }) {
  const { draft, results } = selection;
  const departures = useRef<HTMLTableElement>(null);
  const flights = results ? results.flights.flatMap(result => state.flights.filter(current => current.id === result.id)) : state.flights.filter(flight => flight.departureStation === draft.station && (flight.departureLocalDate ?? flight.originDate) === draft.date);
  const reservations = results ? results.reservations.flatMap(result => state.reservations.filter(current => current.id === result.id)) : state.reservations.slice(0, 4);
  const showFlights = draft.kind !== "pnr" && !(results && !flights.length && reservations.length > 0);
  useDepartureScroll(runtime, state.runId, departures, showFlights);
  const flightsPanel = showFlights && <Panel key="flights" title={results ? "Flight results" : "Upcoming departures"} description="Station local times">
      <Table ref={departures} caption="Dated departures table" className={styles.flightTable}><thead><tr><th>Flight / date</th><th>Route</th><th>Departs</th><th>Gate</th><th>Checked in</th><th>Boarded</th><th>Open</th></tr></thead><tbody>{flights.map(flight => {
        const legs = state.passengerLegs.filter(leg => leg.flightLegId === flight.id);
        const lobby = <Button key="lobby" variant={desk === "lobby" ? "secondary" : "ghost"} onClick={() => openFlight(flight, "lobby")}>Lobby</Button>, gate = <Button key="gate" variant={desk === "gate" ? "secondary" : "ghost"} onClick={() => openFlight(flight, "gate")}>Gate</Button>;
        return <tr key={flight.id}><td><span className={styles.flightIdentity}>{flight.displayFlight}</span><span className={styles.secondary}>{flight.departureLocalDate ?? flight.originDate}</span></td><td>{flight.departureStation} → {flight.arrivalStation}</td><td>{stationTime(flight.estimatedDeparture, state.stations.find(station => station.code === flight.departureStation)?.timeZone)}</td><td>{flight.gate}</td><td>{legs.filter(leg => leg.accepted).length} / {legs.length}</td><td>{legs.filter(leg => leg.boarded).length}</td><td><div className={styles.actions}>{desk === "gate" ? [gate, lobby] : [lobby, gate]}</div></td></tr>;
      })}</tbody></Table>
      {!flights.length && <p className={styles.empty}>{state.flights.length ? "No flight matches this station and date. Change the filters or try a flight number." : <>No flights are scheduled.<DeveloperOnly inline> A staff facilitator can add a synthetic flight from Run controls.</DeveloperOnly></>}</p>}
    </Panel>;
  // A gate agent opens flights. Reservations appear at the gate only as search results.
  const reservationsPanel = draft.kind !== "flight" && (desk === "lobby" || !!results) && <Panel key="reservations" title={results ? "Reservation results" : "Reservations"} description={`${reservations.length} shown`}><ul className={styles.reservations}>{reservations.map(reservation => {
      const leg = state.passengerLegs.find(candidate => reservation.passengerIds.includes(candidate.passengerId));
      const flight = state.flights.find(candidate => candidate.id === leg?.flightLegId);
      return <li className={styles.reservation} key={reservation.id}><div className={styles.reservationDetails}><strong>{reservation.locator}</strong><span className={styles.secondary}>{reservationNames(reservation, state)}</span><span className={styles.secondary}>{flight ? `${flight.displayFlight} · ${flight.departureLocalDate ?? flight.originDate}` : "Flight unavailable"}</span></div><Button variant="secondary" onClick={() => openReservation(reservation)} aria-label={`Open PNR ${reservation.locator}`}>Open PNR</Button></li>;
    })}</ul>{!reservations.length && <p className={styles.empty}>No reservation matches this search. Try an exact locator or passenger surname.</p>}</Panel>;
  // A search that matched only reservations leads with them.
  return <>{results && !flights.length ? [reservationsPanel, flightsPanel] : [flightsPanel, reservationsPanel]}</>;
}
