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
  const accepted = legs.filter(leg => leg.accepted).length, boarded = legs.filter(leg => leg.boarded).length;
  const bags = state.bags.filter(bag => legs.some(leg => leg.id === bag.passengerLegId));
  const visible = legs.filter(leg => {
    const person = state.passengers.find(row => row.id === leg.passengerId), reservation = state.reservations.find(row => row.id === person?.reservationId);
    return `${person?.givenName} ${person?.familyName} ${reservation?.locator} ${leg.seat ?? ""}`.toLowerCase().includes(local.filter.toLowerCase()) &&
      (local.category === "all" || local.category === "accepted" && leg.accepted || local.category === "boarded" && leg.boarded || local.category === "remaining" && leg.accepted && !leg.boarded || local.category === "hold" && !!leg.hold || local.category === "not-accepted" && !leg.accepted);
  });
  return <Panel title="Flight manifest" description={`${legs.length} travellers`}>
    <div className={styles.facts}><span>{accepted} accepted / {legs.length} booked</span><span>{boarded} boarded</span><span>{accepted - boarded} remaining</span><span>{bags.filter(bag => bag.loaded).length} loaded / {bags.length} bags</span></div>
    <div className={styles.filters}>
      <FormField id="gate-filter" label="Filter Gate traveller, PNR, or seat">{props => <Input {...props} value={local.filter} onChange={event => intent.update({ filter: event.currentTarget.value })} />}</FormField>
      <FormField id="gate-category" label="Gate passenger category">{props => <Select {...props} aria-label="Gate passenger category" value={local.category} options={[{ value: "all", label: "All travellers" }, { value: "accepted", label: "Accepted" }, { value: "boarded", label: "Boarded" }, { value: "remaining", label: "Accepted, not boarded" }, { value: "hold", label: "Review holds" }, { value: "not-accepted", label: "Not accepted" }]} onValueChange={category => {
        if (category === "all" || category === "accepted" || category === "boarded" || category === "remaining" || category === "hold" || category === "not-accepted") intent.update({ category });
      }} />}</FormField><span>{visible.length} of {legs.length} travellers</span>
    </div>
    <Table caption="Gate travellers" regionRef={region} regionClassName={styles.manifestRegion} className={styles.manifest} onRegionScroll={event => intent.update({ scroll: { top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft } })}><thead><tr><th scope="col">Traveller / PNR</th><th scope="col">Seat</th><th scope="col">Acceptance</th><th scope="col">Boarding</th><th scope="col">Bags</th></tr></thead>
      <tbody>{visible.map(leg => {
        const person = state.passengers.find(row => row.id === leg.passengerId);
        const reservation = state.reservations.find(row => row.id === person?.reservationId);
        const ownBags = bags.filter(bag => bag.passengerLegId === leg.id);
        return <tr key={leg.id} className={activeLegId === leg.id ? styles.activeRow : undefined}><td><Button variant="ghost" aria-pressed={activeLegId === leg.id} onClick={() => select(leg.id)}>{person ? `${person.givenName} ${person.familyName}` : "Unavailable traveller"}</Button><small className={styles.secondary}>{reservation?.locator ?? "Unavailable PNR"}</small></td><td>{leg.seat ?? "Unassigned"}</td><td><StatusBadge tone={leg.accepted ? "success" : "neutral"}>{leg.accepted ? "Accepted" : "Not accepted"}</StatusBadge>{leg.hold && <small className={styles.secondary}>Review hold: {leg.hold.reason}</small>}</td><td>{leg.boarded ? "Boarded" : "Not boarded"}</td><td>{ownBags.filter(bag => bag.loaded).length} loaded / {ownBags.length}</td></tr>;
      })}</tbody>
    </Table>
    {!visible.length && <p>No travellers match this category or filter.</p>}
  </Panel>;
}
