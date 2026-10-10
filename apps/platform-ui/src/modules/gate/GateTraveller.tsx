import type { Flight, OperationalState, PassengerLeg } from "@airline/contracts";
import { Panel } from "@airline/ui";
import styles from "./Gate.module.css";
import type { ReactNode } from "react";

export function GateTraveller({ state, flight, leg, agent }: { state: OperationalState; flight: Flight; leg: PassengerLeg | undefined; agent?: ReactNode }) {
  const person = state.passengers.find(row => row.id === leg?.passengerId), reservation = state.reservations.find(row => row.id === person?.reservationId);
  const bags = state.bags.filter(bag => bag.passengerLegId === leg?.id);
  return <Panel title="Active Gate traveller">{leg ? <dl className={styles.details}>
    <div><dt>Traveller</dt><dd>{person ? `${person.givenName} ${person.familyName}` : "Unavailable traveller"}</dd></div>
    <div><dt>PNR</dt><dd>{reservation?.locator ?? "Unavailable PNR"}</dd></div>
    <div><dt>Flight</dt><dd>{flight.displayFlight} · {flight.departureStation} → {flight.arrivalStation}</dd></div>
    <div><dt>Cabin / seat</dt><dd>{state.coupons.find(row => row.id === leg.couponId)?.cabin ?? "Unavailable cabin"} · {leg.seat ?? "Unassigned"}</dd></div>
    <div><dt>Acceptance</dt><dd>{leg.accepted ? "Accepted" : "Not accepted"}</dd></div>
    <div><dt>Boarding</dt><dd>{leg.boarded ? "Boarded" : "Not boarded"}</dd></div>
    {leg.hold && <div><dt>Review hold</dt><dd>{leg.hold.reason}</dd></div>}
    <div><dt>Bags</dt><dd>{bags.filter(bag => bag.loaded).length} loaded / {bags.length} accepted</dd></div>
  </dl> : <p>Choose a traveller from this flight's manifest.</p>}{agent}</Panel>;
}
