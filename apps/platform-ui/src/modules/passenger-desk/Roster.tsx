import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { Button, Checkbox, FormField, Input, Label, Select, StatusBadge, Table } from "@airline/ui";
import type { OperatingSelectionController, SelectionState } from "../../runtime";
import { PassengerIntent, type PassengerCategory } from "./intent";
import styles from "./PassengerDesk.module.css";
import { ssrCodes } from "./ssr";

export function Roster({ state, legs, selection, controller, intent, chooseSeat }: { state: OperationalState; legs: PassengerLeg[]; selection: SelectionState; controller: OperatingSelectionController; intent: PassengerIntent; chooseSeat?: (passengerLegId: string) => void }) {
  const local = useSyncExternalStore(intent.subscribe, intent.snapshot), region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (region.current) { region.current.scrollTop = intent.snapshot().scroll.top; region.current.scrollLeft = intent.snapshot().scroll.left; } }, [intent]);
  const visible = legs.filter(leg => {
    const person = state.passengers.find(row => row.id === leg.passengerId), reservation = state.reservations.find(row => row.id === person?.reservationId);
    return `${person?.givenName} ${person?.familyName} ${reservation?.locator} ${leg.seat ?? ""}`.toLowerCase().includes(local.filter.toLowerCase()) &&
      (local.category === "all" || local.category === "accepted" && leg.accepted || local.category === "boarded" && leg.boarded || local.category === "remaining" && leg.accepted && !leg.boarded || local.category === "hold" && !!leg.hold || local.category === "not-accepted" && !leg.accepted);
  });
  // The result of the last check-in attempt shows in the row it describes, until the passenger's state overtakes it.
  const rowResult = (leg: PassengerLeg) => {
    const row = local.rows.find(value => value.passengerLegId === leg.id);
    if (!row || leg.accepted || leg.revision !== row.revision && row.status !== "Unconfirmed") return null;
    return row.status === "Review required" ? <small className={styles.rowProblem}>Not checked in: {row.message}</small> : row.status === "Unconfirmed" ? <small className={styles.rowProblem}>Not confirmed. Check again below.</small> : null;
  };
  return <><div className={styles.filters}>
    <FormField id="passenger-filter" label="Filter passenger, PNR, or seat">{props => <Input {...props} value={local.filter} onChange={event => intent.update({ filter: event.currentTarget.value })} />}</FormField>
    <FormField id="passenger-category" label="Passenger category">{props => <Select {...props} aria-label="Passenger category" value={local.category} onValueChange={category => intent.update({ category: category as PassengerCategory })} options={[{ value: "all", label: "All passengers" }, { value: "accepted", label: "Checked in" }, { value: "boarded", label: "Boarded" }, { value: "remaining", label: "Checked in, not boarded" }, { value: "hold", label: "Review holds" }, { value: "not-accepted", label: "Not checked in" }]} />}</FormField>
    <span>{visible.length} of {legs.length} passengers</span>
  </div><Table caption="Passenger list" regionRef={region} regionClassName={styles.rosterRegion} className={styles.roster} onRegionScroll={event => intent.update({ scroll: { top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft } })}>
    <thead><tr><th scope="col"><span className="sr-only">Select</span></th><th scope="col">Passenger / PNR</th><th scope="col">Seat</th><th scope="col">Check-in</th><th scope="col">Cabin</th><th scope="col">Bags</th><th scope="col">SSR</th><th scope="col">Boarding</th></tr></thead>
    <tbody>{visible.map(leg => {
      const person = state.passengers.find(row => row.id === leg.passengerId), reservation = state.reservations.find(row => row.id === person?.reservationId), name = person ? `${person.givenName} ${person.familyName}` : "Unavailable passenger";
      const id = `passenger-select-${leg.id}`;
      return <tr key={leg.id} className={selection.activeLegId === leg.id ? styles.activeRow : undefined}><td className={styles.selectCell}><Checkbox id={id} checked={selection.selectedLegIds.includes(leg.id)} onCheckedChange={checked => {
          const chosen = checked === true ? [...selection.selectedLegIds, leg.id] : selection.selectedLegIds.filter(value => value !== leg.id);
          intent.chooseParty(chosen);
          // One selection model: ticking a passenger also shows that passenger in the details panel.
          if (checked === true) controller.setParty(chosen, leg.id);
        }} /><Label htmlFor={id} className="sr-only">Select {name}</Label></td>
        <td><Button variant="ghost" id={`passenger-traveller-${leg.id}`} aria-pressed={selection.activeLegId === leg.id} onClick={() => controller.setParty(selection.selectedLegIds, leg.id)}>{name}</Button><small>{reservation?.locator ?? "—"}</small></td><td>{leg.seat ?? (leg.accepted ? "—" : chooseSeat ? <Button variant="ghost" className={styles.needs} aria-label={`Needs seat. Choose a seat for ${name}`} onClick={() => chooseSeat(leg.id)}>Needs seat</Button> : <span className={styles.needs}>Needs seat</span>)}</td><td><StatusBadge tone={leg.hold ? "warning" : leg.accepted ? "success" : "neutral"}>{leg.hold ? "Review hold" : leg.accepted ? "Checked in" : "Not checked in"}</StatusBadge>{!leg.hold && !leg.accepted && local.holds[leg.id]?.feedback?.status === "Completed" && <small className={styles.rowNote}>Hold resolved</small>}{rowResult(leg)}</td><td>{state.coupons.find(coupon => coupon.id === leg.couponId)?.cabin ?? "Unavailable"}</td><td>{state.bags.filter(bag => bag.passengerLegId === leg.id).length}</td><td>{ssrCodes(person?.ssrs)}</td><td>{leg.boarded ? "Boarded" : leg.accepted ? "Awaiting boarding" : "—"}</td>
      </tr>;
    })}</tbody>
  </Table>{!visible.length && <p>No passengers match this category or filter.</p>}</>;
}
