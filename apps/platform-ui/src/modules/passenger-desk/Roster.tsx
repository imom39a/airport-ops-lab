import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { Button, Checkbox, FormField, Input, Label, Select, StatusBadge, Table } from "@airline/ui";
import type { OperatingSelectionController, SelectionState } from "../../runtime";
import { PassengerIntent, type PassengerCategory } from "./intent";
import styles from "./PassengerDesk.module.css";

export function Roster({ state, legs, selection, controller, intent }: { state: OperationalState; legs: PassengerLeg[]; selection: SelectionState; controller: OperatingSelectionController; intent: PassengerIntent }) {
  const local = useSyncExternalStore(intent.subscribe, intent.snapshot), region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (region.current) { region.current.scrollTop = intent.snapshot().scroll.top; region.current.scrollLeft = intent.snapshot().scroll.left; } }, [intent]);
  const visible = legs.filter(leg => {
    const person = state.passengers.find(row => row.id === leg.passengerId), reservation = state.reservations.find(row => row.id === person?.reservationId);
    return `${person?.givenName} ${person?.familyName} ${reservation?.locator} ${leg.seat ?? ""}`.toLowerCase().includes(local.filter.toLowerCase()) &&
      (local.category === "all" || local.category === "accepted" && leg.accepted || local.category === "boarded" && leg.boarded || local.category === "remaining" && leg.accepted && !leg.boarded || local.category === "hold" && !!leg.hold || local.category === "not-accepted" && !leg.accepted);
  });
  return <><div className={styles.filters}>
    <FormField id="passenger-filter" label="Filter passenger, PNR, or seat">{props => <Input {...props} value={local.filter} onChange={event => intent.update({ filter: event.currentTarget.value })} />}</FormField>
    <FormField id="passenger-category" label="Passenger category">{props => <Select {...props} aria-label="Passenger category" value={local.category} onValueChange={category => intent.update({ category: category as PassengerCategory })} options={[{ value: "all", label: "All passengers" }, { value: "accepted", label: "Accepted" }, { value: "boarded", label: "Boarded" }, { value: "remaining", label: "Accepted, not boarded" }, { value: "hold", label: "Review holds" }, { value: "not-accepted", label: "Not accepted" }]} />}</FormField>
    <span>{visible.length} of {legs.length} travellers</span>
  </div><Table caption="Passenger roster" regionRef={region} regionClassName={styles.rosterRegion} className={styles.roster} onRegionScroll={event => intent.update({ scroll: { top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft } })}>
    <thead><tr><th scope="col"><span className="sr-only">Select</span></th><th scope="col">Passenger / PNR</th><th scope="col">Seat</th><th scope="col">Acceptance</th><th scope="col">Cabin</th><th scope="col">Bags</th><th scope="col">SSR</th><th scope="col">Boarding</th></tr></thead>
    <tbody>{visible.map(leg => {
      const person = state.passengers.find(row => row.id === leg.passengerId), reservation = state.reservations.find(row => row.id === person?.reservationId), name = person ? `${person.givenName} ${person.familyName}` : "Unavailable traveller";
      const id = `passenger-select-${leg.id}`;
      return <tr key={leg.id} className={selection.activeLegId === leg.id ? styles.activeRow : undefined}><td><Checkbox id={id} checked={selection.selectedLegIds.includes(leg.id)} onCheckedChange={checked => intent.chooseParty(checked === true ? [...selection.selectedLegIds, leg.id] : selection.selectedLegIds.filter(value => value !== leg.id))} /><Label htmlFor={id} className="sr-only">Select {name}</Label></td>
        <td><Button variant="ghost" id={`passenger-traveller-${leg.id}`} aria-pressed={selection.activeLegId === leg.id} onClick={() => controller.setParty(selection.selectedLegIds, leg.id)}>{name}</Button><small>{reservation?.locator ?? "—"}</small></td><td>{leg.seat ?? "—"}</td><td><StatusBadge tone={leg.hold ? "warning" : leg.accepted ? "success" : "neutral"}>{leg.hold ? "Review hold" : leg.accepted ? "Accepted" : "Not accepted"}</StatusBadge></td><td>{state.coupons.find(coupon => coupon.id === leg.couponId)?.cabin ?? "Unavailable"}</td><td>{state.bags.filter(bag => bag.passengerLegId === leg.id).length}</td><td>{person?.ssrs?.length ? "WCHR" : "—"}</td><td>{leg.boarded ? "Boarded" : leg.accepted ? "Awaiting boarding" : "—"}</td>
      </tr>;
    })}</tbody>
  </Table>{!visible.length && <p>No travellers match this category or filter.</p>}</>;
}
