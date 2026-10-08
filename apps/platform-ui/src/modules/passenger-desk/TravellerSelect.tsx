import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { FormField, Select } from "@airline/ui";
import type { OperatingSelectionController, SelectionState } from "../../runtime";
import styles from "./PassengerDesk.module.css";

interface TravellerSelectProps {
  id: string;
  label: string;
  state: OperationalState;
  legs: PassengerLeg[];
  selection: SelectionState;
  controller: OperatingSelectionController;
}

/** Active-person intent shares the current party without changing its membership. */
export function TravellerSelect({ id, label, state, legs, selection, controller }: TravellerSelectProps) {
  const options = legs.map(leg => {
    const person = state.passengers.find(row => row.id === leg.passengerId);
    return { value: leg.id, label: person ? person.givenName + " " + person.familyName : "Unavailable target " + leg.id, disabled: !person };
  });
  function choose(passengerLegId: string) {
    if (!options.some(option => option.value === passengerLegId && !option.disabled)) return;
    controller.setParty(controller.snapshot().selectedLegIds, passengerLegId);
  }
  return <div className={styles.travellerSelect}><FormField id={id} label={label}>{props => <Select {...props} aria-label={label} value={selection.activeLegId} onValueChange={choose} options={options} />}</FormField></div>;
}
