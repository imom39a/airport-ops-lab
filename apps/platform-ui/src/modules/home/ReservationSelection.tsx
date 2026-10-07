import type { Flight, OperationalState, Reservation } from "@airline/contracts";
import { Button, Checkbox, Label, Panel } from "@airline/ui";
import type { OperatingSelectionController, SelectionState } from "../../runtime";
import { passengerName } from "./presentation";
import styles from "./Home.module.css";

export function ReservationSelection({ flight, reservation, state, selection, controller }: { flight: Flight; reservation: Reservation; state: OperationalState; selection: SelectionState; controller: OperatingSelectionController }) {
  const legs = state.passengerLegs.filter(leg => leg.flightLegId === flight.id && reservation.passengerIds.includes(leg.passengerId));
  return <Panel title={`Reservation · ${reservation.locator}`} description={`${legs.filter(leg => selection.selectedLegIds.includes(leg.id)).length} of ${legs.length} travellers selected`}><fieldset className={styles.travellers} aria-label="Reservation travellers"><legend>Travellers in this dated flight</legend>{legs.map(leg => {
    const name = passengerName(state.passengers.find(person => person.id === leg.passengerId));
    const id = `home-traveller-${leg.id}`;
    return <div key={leg.id} className={styles.traveller}><Checkbox id={id} checked={selection.selectedLegIds.includes(leg.id)} onCheckedChange={checked => controller.setParty(checked === true ? [...selection.selectedLegIds, leg.id] : selection.selectedLegIds.filter(selected => selected !== leg.id))} /><Label htmlFor={id} className="sr-only">Select {name}</Label><div className={styles.travellerName}><Button variant="ghost" aria-pressed={selection.activeLegId === leg.id} onClick={() => controller.setParty(selection.selectedLegIds, leg.id)}>{name}</Button><span className={styles.secondary}>{leg.seat ? `Seat ${leg.seat}` : "Seat unassigned"} · {leg.accepted ? "Accepted" : "Not accepted"}</span></div></div>;
  })}</fieldset>{!legs.length && <p className={styles.empty}>No travellers are available in this exact reservation and flight.</p>}</Panel>;
}
