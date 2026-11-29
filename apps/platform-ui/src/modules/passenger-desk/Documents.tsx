import { useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { Button, FormField, Input, Notice, StatusBadge, DeveloperOnly, useDeveloperMode } from "@airline/ui";
import { UnconfirmedRequests } from "../../runtime/UnconfirmedRequests";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation } from "../../runtime";
import { usePassengerAction } from "./usePassengerAction";
import { outputPresentation } from "./outputPresentation";
import { outputLabel } from "./result-wording";
import styles from "./PassengerDesk.module.css";

export function Documents({ state, leg, name, canOperate }: { state: OperationalState; leg: PassengerLeg; name: string; canOperate: boolean }) {
  const { runtime, originals, workspace } = useModuleContext(), developer = useDeveloperMode();
  const records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const action = usePassengerAction(runtime, originals), { busy, resolving, error } = action;
  const document = state.boardingDocuments.find(row => row.id === leg.boardingDocumentId && row.passengerLegId === leg.id);
  const carrier = state.flights.find(row => row.id === leg.flightLegId)?.operatingCarrier;
  // Older LAB demo flights omit operatingCarrier. Keep their established label.
  const carrierLabel = carrier && carrier !== "LAB" ? carrier : "LAB AIR";
  const jobs = state.printJobs.filter(row => row.documentKind === "pass" && row.documentId === document?.id);
  const registered = runtime.snapshot().workstation;
  const workstation = registered?.mode === "lobby" ? state.workstations.find(row => row.id === registered.workstationId) : undefined;
  const printer = workstation && state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id));
  const unresolved = records.some(row => row.runId === state.runId && row.workspaceId === workspace.id && row.state !== "terminal");
  const original = document && records.filter(row => row.runId === state.runId && row.workspaceId === workspace.id && (row.envelope.command === "printDocument" || row.envelope.command === "reprintDocument") && row.envelope.payload.documentKind === "pass" && row.envelope.payload.documentId === document.id).at(-1);

  async function output() {
    if (!canOperate || !document || !printer || busy || resolving || unresolved) return;
    const command = jobs.length ? "reprintDocument" : "printDocument";
    const payload = { documentId: document.id, documentKind: "pass", deviceId: printer.id }, expected = { documentRevision: document.revision };
    await action.submit({ command, payload, expected, failureMessage: "The exact output request could not be confirmed." });
  }
  async function resolve(record: OriginalRunOperation) {
    if (busy || resolving) return;
    await action.resolve(record, "The exact original output could not be confirmed.");
  }

  return <section className={styles.documents} aria-label={`Boarding pass for ${name}`}><h4>Boarding pass</h4>
    {document ? <>
      <div className={styles.pass}><small>{developer ? `${carrierLabel} · SYNTHETIC PASS` : carrierLabel}</small><strong>{name}</strong><div>Seat {document.seat}<DeveloperOnly inline> · revision {document.revision}</DeveloperOnly></div><DeveloperOnly><FormField id={`pass-token-${leg.id}`} label="Virtual boarding pass token">{props => <Input {...props} readOnly value={document.token} onFocus={event => event.currentTarget.select()} />}</FormField></DeveloperOnly></div>
      <div className={styles.actions}><StatusBadge tone={outputPresentation[document.outputState].tone}>{outputLabel(document.outputState, developer)}</StatusBadge><Button disabled={!canOperate || !printer || busy || !!resolving || unresolved} loading={busy} onClick={() => void output()}>{jobs.length ? "Reprint pass" : "Print pass"}</Button></div>
      {!printer && <p className={styles.originalId}>{developer ? "Register your own Lobby with a pass printer before output." : "No boarding pass printer is set up at this desk."}</p>}
      {jobs.slice(-3).map(job => <div className={styles.outputJob} key={job.id}><StatusBadge tone={outputPresentation[job.state].tone}>{outputLabel(job.state, developer)}</StatusBadge><small>{job.failureReason ?? (developer ? "Virtual pass output" : "Boarding pass")}<DeveloperOnly inline> · {job.deviceId} · document revision {job.documentRevision}</DeveloperOnly></small></div>)}
      {original && (developer || original.state !== "terminal" || original.outcome?.status !== "committed") && <div className={styles.assignment} role="status" aria-label={`Pass output request for ${name}`}><StatusBadge tone={original.state === "terminal" && original.outcome?.status === "committed" ? "success" : "warning"}>{original.state !== "terminal" ? "Unconfirmed" : original.outcome?.status === "committed" ? "Output request recorded" : "Review required"}</StatusBadge><p>{developer ? original.message : original.state !== "terminal" ? "Not confirmed. Check again before your next action." : original.message}</p><DeveloperOnly inline><small className={styles.originalId}>Original {original.envelope.operationId} · document revision {original.envelope.expected.documentRevision} · {String(original.envelope.payload.deviceId)}</small></DeveloperOnly>{(developer || original.state !== "terminal") && <Button variant="secondary" disabled={busy || !!resolving} loading={resolving === original.envelope.operationId} aria-label={developer ? undefined : `Check again: boarding pass for ${name}`} onClick={() => void resolve(original)}>{developer ? `Resolve original pass output for ${name}` : "Check again"}</Button>}</div>}
      <UnconfirmedRequests runId={state.runId} moduleId="passenger-desk" busy={busy || !!resolving} inline={!!original && original.state !== "terminal"}>Resolve the exact original before another action in this run.</UnconfirmedRequests>
      {error && <Notice tone="warning" title="Pass output could not be confirmed">{error}</Notice>}
    </> : <p>Check in this passenger to issue their boarding pass.</p>}
  </section>;
}
