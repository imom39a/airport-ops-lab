import type { Flight, OperationalState, PassengerLeg } from "@airline/contracts";
import { Panel, StatusBadge } from "@airline/ui";
import styles from "./Gate.module.css";
import type { ReactNode } from "react";

export function GateTraveller({ state, flight, leg, agent }: { state: OperationalState; flight: Flight; leg: PassengerLeg | undefined; agent?: ReactNode }) {
  const person = state.passengers.find(row => row.id === leg?.passengerId), reservation = state.reservations.find(row => row.id === person?.reservationId);
  const bags = state.bags.filter(bag => bag.passengerLegId === leg?.id);
  return <Panel title="Active Gate traveller" className={styles.travellerPanel}>{leg ? <><h3 className={styles.travellerName}>{person ? `${person.givenName} ${person.familyName}` : "Unavailable traveller"}</h3><dl className={styles.details}>
    <div><dt>PNR</dt><dd>{reservation?.locator ?? "Unavailable PNR"}</dd></div>
    <div><dt>Flight</dt><dd>{flight.displayFlight} · {flight.departureStation} → {flight.arrivalStation}</dd></div>
    <div><dt>Cabin / seat</dt><dd>{state.coupons.find(row => row.id === leg.couponId)?.cabin ?? "Unavailable cabin"} · {leg.seat ?? "Unassigned"}</dd></div>
    <div><dt>Acceptance</dt><dd><StatusBadge tone={leg.accepted ? "success" : "neutral"}>{leg.accepted ? "Accepted" : "Not accepted"}</StatusBadge></dd></div>
    <div><dt>Boarding</dt><dd><StatusBadge tone={leg.boarded ? "success" : "neutral"}>{leg.boarded ? "Boarded" : "Awaiting boarding"}</StatusBadge></dd></div>
    {leg.hold && <div><dt>Review hold</dt><dd>{leg.hold.reason}</dd></div>}
    <div><dt>Bags</dt><dd>{bags.filter(bag => bag.loaded).length} loaded / {bags.length} accepted</dd></div>
  </dl>{!leg.hold && <p className={styles.noHolds}>No review holds</p>}</> : <p>Choose a traveller from this flight's manifest.</p>}{agent}</Panel>;
}
