import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { Button, FormField, Input, Panel, Select, StatusBadge, Table } from "@airline/ui";
import type { GateIntent } from "./intent";
import styles from "./Gate.module.css";

export function Manifest({ state, legs, intent, activeLegId, select }: { state: OperationalState; legs: PassengerLeg[]; intent: GateIntent; activeLegId: string; select: (legId: string) => void }) {
  const local = useSyncExternalStore(intent.subscribe, intent.snapshot), region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (region.current) { region.current.scrollTop = intent.snapshot().scroll.top; region.current.scrollLeft = intent.snapshot().scroll.left; }
  }, [intent]);
  const bags = state.bags.filter(bag => legs.some(leg => leg.id === bag.passengerLegId));
  const visible = legs.filter(leg => {
    const person = state.passengers.find(row => row.id === leg.passengerId), reservation = state.reservations.find(row => row.id === person?.reservationId);
    return `${person?.givenName} ${person?.familyName} ${reservation?.locator} ${leg.seat ?? ""}`.toLowerCase().includes(local.filter.toLowerCase()) &&
      (local.category === "all" || local.category === "accepted" && leg.accepted || local.category === "boarded" && leg.boarded || local.category === "remaining" && leg.accepted && !leg.boarded || local.category === "hold" && !!leg.hold || local.category === "not-accepted" && !leg.accepted);
  });
  return <Panel className={styles.manifestPanel} aria-label="Passenger list" title="Passenger list" description={`${legs.length} booked`} actions={<div className={styles.filters}>
      <FormField id="gate-filter" label="Filter passenger, PNR, or seat">{props => <Input {...props} placeholder="Name, PNR or seat" value={local.filter} onChange={event => intent.update({ filter: event.currentTarget.value })} />}</FormField>
      <FormField id="gate-category" label="Gate passenger category">{props => <Select {...props} aria-label="Gate passenger category" value={local.category} options={[{ value: "all", label: "All passengers" }, { value: "accepted", label: "Checked in" }, { value: "boarded", label: "Boarded" }, { value: "remaining", label: "Checked in, not boarded" }, { value: "hold", label: "Review holds" }, { value: "not-accepted", label: "Not checked in" }]} onValueChange={category => {
        if (category === "all" || category === "accepted" || category === "boarded" || category === "remaining" || category === "hold" || category === "not-accepted") intent.update({ category });
      }} />}</FormField>
    </div>}>
    <Table caption="Gate passengers" regionRef={region} regionClassName={styles.manifestRegion} className={styles.manifest} onRegionScroll={event => intent.update({ scroll: { top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft } })}><thead><tr><th scope="col">Passenger</th><th scope="col">PNR</th><th scope="col">Seat</th><th scope="col">Check-in</th><th scope="col">Boarding</th><th scope="col">Bags</th></tr></thead>
      <tbody>{visible.map(leg => {
        const person = state.passengers.find(row => row.id === leg.passengerId);
        const reservation = state.reservations.find(row => row.id === person?.reservationId);
        const ownBags = bags.filter(bag => bag.passengerLegId === leg.id);
        return <tr key={leg.id} className={activeLegId === leg.id ? styles.activeRow : undefined}><td><Button variant="ghost" aria-pressed={activeLegId === leg.id} onClick={() => select(leg.id)}>{person ? `${person.givenName} ${person.familyName}` : "Unavailable passenger"}</Button></td><td>{reservation?.locator ?? "Unavailable PNR"}</td><td>{leg.seat ?? "Unassigned"}</td><td><div className={styles.checkCell}><StatusBadge tone={leg.accepted ? "success" : "neutral"}>{leg.accepted ? "Checked in" : "Not checked in"}</StatusBadge>{leg.hold && <small className={styles.secondary} title={leg.hold.reason}>Review hold: {leg.hold.reason}</small>}</div></td><td><StatusBadge tone={leg.boarded ? "success" : leg.hold ? "warning" : "neutral"}>{leg.boarded ? "Boarded" : leg.hold ? "Review hold" : leg.accepted ? "To board" : "—"}</StatusBadge></td><td>{ownBags.filter(bag => bag.loaded).length} loaded / {ownBags.length}</td></tr>;
      })}</tbody>
    </Table>
    <div className={styles.manifestFooter}>Showing {visible.length} of {legs.length} passengers · {bags.filter(bag => bag.loaded).length} loaded / {bags.length} checked bags</div>
    {!visible.length && <div><p>No passengers match this category or filter.</p><Button variant="secondary" onClick={() => intent.update({ filter: "", category: "all" })}>Clear filters</Button></div>}
  </Panel>;
}
