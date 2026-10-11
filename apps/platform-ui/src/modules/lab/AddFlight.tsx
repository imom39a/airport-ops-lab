import { useEffect, useState, useSyncExternalStore } from "react";
import type { FlightPreviewReply, Snapshot } from "@airline/contracts";
import { Button, Dialog, FormField, Input, Notice, Panel, Select } from "@airline/ui";
import type { OperatingRuntimeController } from "../../runtime";
import { useModuleContext } from "../../platform/module-context";
import { flightIntent, type FlightDraft } from "./flight-intent";
import { localDate, localTime } from "./presentation";
import styles from "./Lab.module.css";

const collections = ["flights", "reservations", "passengers", "segments", "coupons", "passengerLegs", "boardingDocuments", "bags", "seats"] as const;

function ExactPreview({ preview, snapshot }: { preview: FlightPreviewReply; snapshot: Snapshot }) {
  const [expanded, setExpanded] = useState<readonly string[]>([]);
  const origin = snapshot.state.stations.find(station => station.code === preview.input.departureStation), destination = snapshot.state.stations.find(station => station.code === preview.input.arrivalStation);
  const toggle = (name: string) => setExpanded(current => current.includes(name) ? current.filter(value => value !== name) : [...current, name]);
  return <Panel title="Immutable flight preview" description="The commit uses these exact generated records and this background schedule.">
    <dl className={styles.facts}>
      <div><dt>Flight</dt><dd>{preview.flight.displayFlight} · {preview.input.departureStation} → {preview.input.arrivalStation}</dd></div>
      <div><dt>Origin local departure</dt><dd>{preview.departureLocalTime}<span className={styles.detail}>{origin?.timeZone}</span><span className={styles.detail}>{preview.departureUtc} UTC</span></dd></div>
      <div><dt>Destination arrival</dt><dd>{destination && <>{localDate(preview.arrivalUtc, destination.timeZone)} · {localTime(preview.arrivalUtc, destination.timeZone)}<span className={styles.detail}>{destination.timeZone}</span></>}<span className={styles.detail}>{preview.arrivalUtc} UTC</span></dd></div>
      <div><dt>Counts</dt><dd>{Object.entries(preview.counts).map(([name, count]) => <span className={styles.detail} key={name}>{name}: {count}</span>)}</dd></div>
      <div><dt>Reproducible seed</dt><dd>{preview.seed}</dd></div>
      <div><dt>Versions</dt><dd>{Object.entries(preview.versions).map(([name, version]) => <span className={styles.detail} key={name}>{name}: {version}</span>)}</dd></div>
      <div><dt>Wall expiry</dt><dd>{preview.expiresAt}</dd></div>
    </dl>
    <div className={styles.records}>{collections.map(collection => <div key={collection}><Button variant="secondary" aria-expanded={expanded.includes(collection)} onClick={() => toggle(collection)}>Show {collection}</Button>{expanded.includes(collection) && <pre className={styles.exact} role="region" aria-label={`Exact ${collection}`} tabIndex={0}>{JSON.stringify(preview.records[collection], null, 2)}</pre>}</div>)}<div><Button variant="secondary" aria-expanded={expanded.includes("schedule")} onClick={() => toggle("schedule")}>Show background schedule</Button>{expanded.includes("schedule") && <pre className={styles.exact} role="region" aria-label="Exact background schedule" tabIndex={0}>{JSON.stringify(preview.schedule, null, 2)}</pre>}</div></div>
  </Panel>;
}

export function AddFlight({ runtime, snapshot }: { runtime: OperatingRuntimeController; snapshot: Snapshot }) {
  const { transport, originals } = useModuleContext(), frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const intent = flightIntent(runtime, snapshot, frame.workstation?.station), state = useSyncExternalStore(intent.subscribe, intent.snapshot), originalRows = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const [open, setOpen] = useState(false), [wallTime, setWallTime] = useState(Date.now);
  useEffect(() => () => intent.retirePreview(), [intent]);
  useEffect(() => {
    if (!open || !state.preview) return;
    setWallTime(Date.now());
    const timer = setInterval(() => setWallTime(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open, state.preview]);
  const permitted = snapshot.run.status === "active" && frame.context?.runRole === "facilitator" && frame.connection === "Current";
  const unresolved = originalRows.some(row => row.kind === "run-command" && row.runId === snapshot.runId && row.state !== "terminal");
  const preview = state.preview, wallExpired = !!preview && wallTime >= Date.parse(preview.expiresAt), departurePassed = !!preview && Date.parse(preview.departureUtc) - Date.parse(snapshot.clock.simulationTime) < 45 * 60_000;
  const origins = snapshot.state.stations.filter(station => frame.context?.stations.includes("*") || frame.context?.stations.includes(station.code));
  const stations = snapshot.state.stations.map(station => ({ value: station.code, label: `${station.code} · ${station.name}` }));
  const change = <K extends keyof FlightDraft>(key: K, value: FlightDraft[K]) => intent.update({ [key]: value });
  const close = (next: boolean) => { setOpen(next); if (!next) intent.retirePreview(); };
  return <Dialog title="Add synthetic flight" description="Review an exact dated flight and synthetic manifest before committing it to this run." open={open} onOpenChange={close} trigger={<Button variant="secondary" disabled={snapshot.run.status !== "active"}>Add synthetic flight</Button>}>
    <div className={styles.controls}>
      <div className={styles.formGrid}>
        <FormField id="lab-flight-carrier" label="Operating carrier">{props => <Select {...props} value={state.draft.operatingCarrier ?? "LAB"} options={[...new Set([...(frame.context?.airlines.filter(carrier => carrier !== "*") ?? []), ...snapshot.state.flights.map(flight => flight.operatingCarrier ?? "LAB")])].map(carrier => ({value:carrier,label:carrier}))} onValueChange={value => change("operatingCarrier", value)} />}</FormField>
        <FormField id="lab-flight-number" label="Lab flight number" hint="One to four digits for the selected operating carrier.">{props => <Input {...props} value={state.draft.flightNumber} inputMode="numeric" onChange={event => change("flightNumber", event.target.value)} />}</FormField>
        <FormField id="lab-flight-origin" label="Origin station">{props => <Select {...props} value={state.draft.departureStation} options={origins.map(station => ({ value: station.code, label: `${station.code} · ${station.name}` }))} onValueChange={value => change("departureStation", value)} />}</FormField>
        <FormField id="lab-flight-destination" label="Destination station">{props => <Select {...props} value={state.draft.arrivalStation} options={stations} onValueChange={value => change("arrivalStation", value)} />}</FormField>
        <FormField id="lab-flight-date" label="Local departure date" hint={`Origin zone: ${snapshot.state.stations.find(station => station.code === state.draft.departureStation)?.timeZone ?? "Choose an origin"}`}>{props => <Input {...props} type="date" value={state.draft.departureLocalDate} onChange={event => change("departureLocalDate", event.target.value)} />}</FormField>
        <FormField id="lab-flight-time" label="Local departure time">{props => <Input {...props} type="time" value={state.draft.departureLocalTime} onChange={event => change("departureLocalTime", event.target.value)} />}</FormField>
        <FormField id="lab-flight-duration" label="Duration in minutes" hint="15 to 720 minutes.">{props => <Input {...props} type="number" min={15} max={720} value={state.draft.durationMinutes} onChange={event => change("durationMinutes", event.target.value)} />}</FormField>
        <FormField id="lab-flight-gate" label="Initial gate">{props => <Input {...props} value={state.draft.gate} onChange={event => change("gate", event.target.value)} />}</FormField>
        <FormField id="lab-flight-layout" label="Aircraft layout">{props => <Select {...props} value={state.draft.layoutId} options={snapshot.state.layouts.map(layout => ({ value: layout.id, label: `${layout.name} · ${layout.capacity} seats` }))} onValueChange={value => change("layoutId", value)} />}</FormField>
        <FormField id="lab-flight-profile" label="Manifest profile">{props => <Select {...props} value={state.draft.profile} options={[{ value: "small", label: "Small · 18 travellers" }, { value: "standard", label: "Standard · 96 travellers" }]} onValueChange={value => { if (value === "small" || value === "standard") change("profile", value); }} />}</FormField>
      </div>
      <Button disabled={!permitted || state.pending || state.committing || snapshot.state.flights.length >= 3} loading={state.pending} onClick={() => void intent.preview(transport)}>Preview exact records</Button>
      {state.problem && <Notice tone="danger" title="Flight could not be prepared">{state.problem}</Notice>}
      {preview && <ExactPreview key={preview.id} preview={preview} snapshot={snapshot} />}
      {wallExpired && <Notice tone="warning" title="Preview expired">The 15 minute wall limit passed. Request a new exact preview.</Notice>}
      {departurePassed && <Notice tone="warning" title="Departure too soon">The simulation clock is within 45 minutes of departure. Review a later departure in a new preview.</Notice>}
      {snapshot.state.flights.length >= 3 && <Notice title="Flight limit reached">A Lab run holds at most three dated flights.</Notice>}
      {unresolved && <Notice tone="warning" title="Original result unresolved">Resolve the exact Original Operations record before another run command.</Notice>}
      <Button disabled={!permitted || !frame.workstation || !preview || wallExpired || departurePassed || unresolved || state.committing || snapshot.state.flights.length >= 3} loading={state.committing} onClick={() => void intent.commit()}>Add previewed flight</Button>
      {state.message && <div role="region" aria-label="Add Flight feedback"><Notice title="Add Flight result">{state.message}</Notice></div>}
    </div>
  </Dialog>;
}
