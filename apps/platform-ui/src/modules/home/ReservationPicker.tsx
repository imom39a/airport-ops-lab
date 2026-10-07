import type { Flight, OperationalState, Reservation } from "@airline/contracts";
import { Button, Panel } from "@airline/ui";
import { reservationNames } from "./presentation";
import styles from "./Home.module.css";

export function ReservationPicker({ flight, state, openReservation }: { flight: Flight; state: OperationalState; openReservation: (reservation: Reservation) => void }) {
  const legs = state.passengerLegs.filter(leg => leg.flightLegId === flight.id);
  const reservations = state.reservations.filter(reservation => legs.some(leg => reservation.passengerIds.includes(leg.passengerId)));
  return <section aria-label="Reservation picker"><Panel role="group" title={`Choose a reservation · ${flight.displayFlight}`}><ul className={styles.reservations}>{reservations.map(reservation => <li className={styles.reservation} key={reservation.id}><div className={styles.reservationDetails}><strong>{reservation.locator}</strong><span className={styles.secondary}>{reservationNames(reservation, state)}</span></div><Button variant="secondary" aria-label={`Open PNR ${reservation.locator}`} onClick={() => openReservation(reservation)}>Open PNR</Button></li>)}</ul>{!reservations.length && <p className={styles.empty}>No reservations are available for this exact dated flight.</p>}</Panel></section>;
}
