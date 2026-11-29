import { useEffect, useRef } from "react";
import { Button, FormField, Input, Select } from "@airline/ui";
import type { Station } from "@airline/contracts";
import type { OperatingRuntimeController, SelectionState } from "../../runtime";
import styles from "./Home.module.css";

export function HomeSearch({ runtime, selection, stations, focus }: { runtime: OperatingRuntimeController; selection: SelectionState; stations: Station[]; focus?: boolean }) {
  const { draft, applied } = selection, query = useRef<HTMLInputElement>(null);
  // A lobby agent starts by searching. Take focus when the desk opens.
  // A remount, for example after a reconnect, never takes focus from a control the agent has focused since.
  useEffect(() => {
    const active = document.activeElement;
    if (focus && (!active || active === document.body || active.closest("nav"))) query.current?.focus({ preventScroll: true });
  }, [focus]);
  const scope = applied ?? draft;
  return <form className={styles.search} onSubmit={event => { event.preventDefault(); void runtime.selection.search(runtime); }}>
    <div className={styles.searchMain}><div className={styles.searchInput}><FormField id="home-query" label="Find a flight, PNR, or passenger">{props => <Input {...props} ref={query} value={draft.q} placeholder={`${runtime.snapshot().context?.environment ? runtime.snapshot().context?.airlines[0] : "LAB"}102, LAB100, or Rios`} onChange={event => runtime.selection.updateDraft({ q: event.target.value })} />}</FormField></div><Button type="submit" loading={selection.searching}>Search</Button></div>
    <div className={styles.filters}>
      {draft.kind !== "pnr" && <><FormField id="home-station" label="Station">{props => <Select {...props} aria-label="Station" value={draft.station} options={stations.map(station => ({ value: station.code, label: station.code }))} onValueChange={station => runtime.selection.updateDraft({ station })} />}</FormField><FormField id="home-date" label="Departure date">{props => <Input {...props} type="date" value={draft.date} onChange={event => runtime.selection.updateDraft({ date: event.target.value })} />}</FormField></>}
      <FormField id="home-result-type" label="Result type">{props => <Select {...props} aria-label="Result type" value={draft.kind} options={[{ value: "all", label: "Flights and reservations" }, { value: "flight", label: "Flights" }, { value: "pnr", label: "Reservations" }]} onValueChange={kind => { if (kind === "all" || kind === "flight" || kind === "pnr") runtime.selection.updateDraft({ kind }); }} />}</FormField>
    </div>
    <p className={styles.scope}>{scope.kind === "pnr" ? "Reservations and passengers." : `Flights from ${scope.station} on ${scope.date}.`}{scope.kind === "all" && " Reservations and passengers on any flight."}</p>
    {(draft.q || selection.results) && <div><Button variant="ghost" onClick={() => runtime.selection.clearSearch()}>Clear search</Button></div>}
  </form>;
}
