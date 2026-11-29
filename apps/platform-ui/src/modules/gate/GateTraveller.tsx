import type { Flight, OperationalState, PassengerLeg } from "@airline/contracts";
import { Panel, StatusBadge, Button } from "@airline/ui";
import styles from "./Gate.module.css";
import type { ReactNode } from "react";

export function GateTraveller({ state, flight, leg, agent, openLobby }: { state: OperationalState; flight: Flight; leg: PassengerLeg | undefined; agent?: ReactNode; openLobby?: () => void }) {
  const person = state.passengers.find(row => row.id === leg?.passengerId), reservation = state.reservations.find(row => row.id === person?.reservationId);
  const bags = state.bags.filter(bag => bag.passengerLegId === leg?.id);
  return <Panel title="Selected passenger" className={styles.travellerPanel}>{leg ? <><h3 className={styles.travellerName}>{person ? `${person.givenName} ${person.familyName}` : "Unavailable passenger"}</h3><dl className={styles.details}>
    <div><dt>PNR</dt><dd>{reservation?.locator ?? "Unavailable PNR"}</dd></div>
    <div><dt>Flight</dt><dd>{flight.displayFlight} · {flight.departureStation} → {flight.arrivalStation}</dd></div>
    <div><dt>Cabin / seat</dt><dd>{state.coupons.find(row => row.id === leg.couponId)?.cabin ?? "Unavailable cabin"} · {leg.seat ?? "Unassigned"}</dd></div>
    <div><dt>Check-in</dt><dd><StatusBadge tone={leg.accepted ? "success" : "neutral"}>{leg.accepted ? "Checked in" : "Not checked in"}</StatusBadge></dd></div>
    <div><dt>Boarding</dt><dd><StatusBadge tone={leg.boarded ? "success" : "neutral"}>{leg.boarded ? "Boarded" : leg.accepted ? "To board" : "Not checked in"}</StatusBadge></dd></div>
    {leg.hold && <div><dt>Review hold</dt><dd>{leg.hold.reason}</dd></div>}
    <div><dt>Bags</dt><dd>{bags.filter(bag => bag.loaded).length} loaded / {bags.length} accepted</dd></div>
  </dl>{!leg.hold && <p className={styles.noHolds}>No review holds</p>}{(leg.hold || !leg.accepted) && !leg.boarded && <div className={styles.nextStep}><p>{leg.hold ? "This passenger cannot board until the hold is resolved." : "This passenger is not checked in."}</p>{openLobby && <Button variant="secondary" onClick={openLobby}>Open in Lobby</Button>}</div>}</> : <p>Choose a passenger from the list.</p>}{agent}</Panel>;
}
