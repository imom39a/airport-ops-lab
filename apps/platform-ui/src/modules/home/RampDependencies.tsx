import type { RampWork, Snapshot } from "@airline/contracts";
import { Button, Disclosure, FormField, Notice, Panel, Spinner, StatusBadge, Textarea } from "@airline/ui";
import styles from "./RampDependencies.module.css";
type Entry = RampWork["entries"][number];
export function rampResolutionFacts(snapshot: Snapshot, entry: Entry) {
  const bag = snapshot.state.bags.find(row => row.id === entry.work.payload.bagId), leg = bag && snapshot.state.passengerLegs.find(row => row.id === bag.passengerLegId), flight = leg && snapshot.state.flights.find(row => row.id === leg.flightLegId), rejected = entry.rejection;
  if (entry.work.kind !== "bag-load" || entry.work.status !== "blocked" || entry.work.attempt < 1 || !bag?.accepted || bag.loaded || !leg?.boarded || !flight?.actualDeparture || !flight.actualTakeoff || !flight.actualLanding || !flight.actualArrival || rejected?.envelope.command !== "observeBagLoaded" || rejected.envelope.payload.bagId !== bag.id || rejected.envelope.operationId !== rejected.receipt.operationId || rejected.receipt.outcome.status !== "rejected" || rejected.receipt.outcome.code !== "MOVEMENT_COMPLETE") return null;
  return { bag, flight, rejected };
}
export function RampDependencies({ snapshot, entries, pending, busy, problem, message, reasons, onReason, onResolve, onRefresh }: {
  snapshot: Snapshot; entries: Entry[]; pending: boolean; busy: string; problem: string; message: string; reasons: Record<string, string>;
  onReason(id: string, value: string): void; onResolve(entry: Entry): void; onRefresh(): void;
}) {
  return <Panel title="Ramp dependencies" aria-label="Ramp dependencies" description="Inspect the accepted loading intent and its original outcome. Only a known rejected loading after all actual movements can be resolved. The bag stays unloaded." actions={<Button variant="secondary" loading={pending} disabled={!!busy} onClick={onRefresh}>Refresh ramp dependencies</Button>}>
    {pending && <Spinner label="Checking current ramp dependencies" />}
    {problem && <Notice title="Ramp context unavailable" tone="warning">{problem}</Notice>}
    {message && <Notice title="Ramp resolution">{message}</Notice>}
    {!pending && !entries.length && !problem && <p>No accepted loading dependencies remain for this dated flight.</p>}
    <div className={styles.page}>{entries.map(entry => {
      const facts = rampResolutionFacts(snapshot, entry), bag = snapshot.state.bags.find(row => row.id === entry.work.payload.bagId);
      return <Panel key={entry.work.id} title={entry.work.id} actions={<StatusBadge tone={entry.work.status === "blocked" ? "warning" : "neutral"}>{entry.work.status}</StatusBadge>}>
        <p className={styles.identity}>Bag {String(entry.work.payload.bagId ?? "unavailable")} · {bag?.loaded ? "Loaded" : "Unloaded"}</p>
        <Disclosure summary="Exact ramp intent and original rejection"><p className={styles.identity}>Work {entry.work.id} · attempt {entry.work.attempt}</p><p className={styles.identity}>Current work operation {entry.work.operationId}</p><p>Due {entry.work.dueTime} · {entry.work.timeBasis}</p>{entry.rejection ? <><p className={styles.identity}>Original operation {entry.rejection.receipt.operationId}</p><p>{entry.rejection.receipt.outcome.code} · {entry.rejection.receipt.outcome.message}</p></> : <p>The original outcome is pending or unknown. A missing rejection cannot establish a known failure.</p>}</Disclosure>
        {entry.rejection && <p>{entry.rejection.receipt.outcome.code}</p>}
        {facts ? <form className={styles.intent} onSubmit={event => { event.preventDefault(); if (!pending && !busy && reasons[entry.work.id]?.trim()) onResolve(entry); }}>
          <p>Known rejected loading. Accepted boarded bag remains unloaded. Current bag revision {facts.bag.revision} · flight revision {facts.flight.revision}.</p>
          <FormField id={`ramp-reason-${entry.work.id}`} label={`Resolution reason ${entry.work.id}`}>{props => <Textarea {...props} required maxLength={500} value={reasons[entry.work.id] ?? ""} onChange={event => onReason(entry.work.id, event.target.value)} />}</FormField>
          <Button type="submit" aria-label={`Resolve known rejected ramp work ${entry.work.id}`} loading={busy === entry.work.id} disabled={pending || !!busy || !reasons[entry.work.id]?.trim()}>Resolve known rejected loading</Button>
        </form> : <Notice title="Resolution unavailable">Keep this dependency fenced until its exact known rejection and current mandatory facts are available.</Notice>}
      </Panel>;
    })}</div>
  </Panel>;
}
