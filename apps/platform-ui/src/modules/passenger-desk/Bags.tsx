import { useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { Button, FormField, Input, Notice, StatusBadge } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation } from "../../runtime";
import type { PassengerIntent } from "./intent";
import { usePassengerAction } from "./usePassengerAction";
import styles from "./PassengerDesk.module.css";

export function Bags({ state, leg, name, intent, canOperate }: { state: OperationalState; leg: PassengerLeg; name: string; intent: PassengerIntent; canOperate: boolean }) {
  const { runtime, originals, workspace } = useModuleContext();
  const local = useSyncExternalStore(intent.subscribe, intent.snapshot), records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const draft = local.bags[leg.id] ?? intent.bagDraft(leg.id);
  const action = usePassengerAction(runtime, originals, intent), { busy, resolving, error } = action;
  const bags = state.bags.filter(row => row.passengerLegId === leg.id);
  const registered = runtime.snapshot().workstation;
  const workstation = registered?.mode === "lobby" ? state.workstations.find(row => row.id === registered.workstationId) : undefined;
  const printer = workstation && state.devices.find(row => row.type === "bagTagPrinter" && workstation.deviceIds.includes(row.id));
  const unresolved = records.some(row => row.runId === state.runId && row.workspaceId === workspace.id && row.state !== "terminal");
  const original = records.filter(row => row.runId === state.runId && row.workspaceId === workspace.id && (row.envelope.command === "acceptBag" && row.envelope.payload.passengerLegId === leg.id || row.envelope.command === "reprintDocument" && row.envelope.payload.documentKind === "bag" && bags.some(bag => bag.id === row.envelope.payload.documentId))).at(-1);

  async function submit(bagId?: string) {
    if (!canOperate || !printer || busy || resolving || unresolved || !bagId && (!leg.accepted || bags.length)) return;
    const bag = bagId ? bags.find(row => row.id === bagId) : undefined;
    if (bagId && !bag) return;
    const draftRevision = draft.revision;
    const command = bag ? "reprintDocument" : "acceptBag";
    const payload = bag ? { documentId: bag.id, documentKind: "bag", deviceId: printer.id } : { passengerLegId: leg.id, weightKg: Number(draft.weight), deviceId: printer.id };
    const expected: Record<string, number> = bag ? { documentRevision: bag.revision } : { passengerLegRevision: leg.revision };
    await action.submit({ command, payload, expected, failureMessage: "This exact bag request could not be confirmed.", failureCurrent: () => intent.bagDraft(leg.id).revision === draftRevision });
  }
  async function resolve(record: OriginalRunOperation) {
    if (busy || resolving) return;
    await action.resolve(record, "The exact original bag request could not be confirmed.");
  }

  return <section aria-label={`Bags for ${name}`} className={styles.bags}><div className={styles.taskHeading}><h3>Bags · {name}</h3><small>One bag · up to 23 kg · before cutoff</small></div>
    <form className={styles.bagForm} onSubmit={event => { event.preventDefault(); void submit(); }}><FormField id={`bag-weight-${leg.id}`} label="Bag weight (kg)">{props => <Input {...props} type="number" min="0.1" max="23" step="0.1" required value={draft.weight} onChange={event => intent.editBagWeight(leg.id, event.currentTarget.value)} />}</FormField><Button type="submit" disabled={!canOperate || !printer || !leg.accepted || !!bags.length || busy || !!resolving || unresolved} loading={busy}>Accept one bag</Button></form>
    {!leg.accepted && <p>Check in the traveller before accepting a bag.</p>}
    {!printer && <p>Register your own Lobby with a tag printer before accepting or reprinting a bag.</p>}
    {bags.map(bag => <div className={styles.bagRecord} key={bag.id}><strong>Tag {bag.licensePlate}</strong><p>{bag.weightKg} kg · {bag.accepted ? "Accepted" : "Not accepted"} · {bag.loaded ? "Loading observed" : "Not yet loaded"}</p><div className={styles.actions}><StatusBadge tone={bag.tagOutputState === "succeeded" ? "success" : bag.tagOutputState === "failed" ? "warning" : "neutral"}>{bag.tagOutputState === "failed" ? "Output failed" : bag.tagOutputState === "pending" ? "Recording" : bag.tagOutputState === "issued" ? "Output required" : "Completed"}</StatusBadge><Button variant="secondary" disabled={!canOperate || !printer || busy || !!resolving || unresolved} onClick={() => void submit(bag.id)}>Reprint bag tag</Button></div>{state.printJobs.filter(job => job.documentKind === "bag" && job.documentId === bag.id).map(job => <div className={styles.outputJob} key={job.id}><StatusBadge tone={job.state === "succeeded" ? "success" : job.state === "failed" ? "warning" : "neutral"}>{job.state === "failed" ? "Output failed" : job.state === "pending" ? "Recording" : "Completed"}</StatusBadge><small>{job.failureReason ?? "Virtual bag tag output"} · {job.deviceId} · document revision {job.documentRevision}</small></div>)}</div>)}
    {original && <div className={styles.assignment} role="status" aria-label={`Bag request for ${name}`}><StatusBadge tone={original.state === "terminal" && original.outcome?.status === "committed" ? "success" : "warning"}>{original.state !== "terminal" ? "Unconfirmed" : original.outcome?.status === "committed" ? "Bag request recorded" : "Review required"}</StatusBadge><p>{original.message}</p><p>{original.envelope.command === "acceptBag" ? `Requested weight ${String(original.envelope.payload.weightKg)} kg · traveller revision ${original.envelope.expected.passengerLegRevision}` : `Tag reprint · document revision ${original.envelope.expected.documentRevision}`}</p><small className={styles.originalId}>Original {original.envelope.operationId} · {String(original.envelope.payload.deviceId)}</small><Button variant="secondary" disabled={busy || !!resolving} loading={resolving === original.envelope.operationId} onClick={() => void resolve(original)}>Resolve original bag request for {name}</Button></div>}
    {unresolved && <Notice tone="warning" title="Original request unresolved">Resolve the exact original before another action in this run.</Notice>}
    {error && <Notice tone="warning" title="Bag request could not be confirmed">{error}</Notice>}
  </section>;
}
