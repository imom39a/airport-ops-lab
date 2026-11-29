import { useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { Button, FormField, Input, Notice, StatusBadge, DeveloperOnly, useDeveloperMode } from "@airline/ui";
import { UnconfirmedRequests } from "../../runtime/UnconfirmedRequests";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation } from "../../runtime";
import type { PassengerIntent } from "./intent";
import { usePassengerAction } from "./usePassengerAction";
import { outputPresentation } from "./outputPresentation";
import { outputLabel } from "./result-wording";
import styles from "./PassengerDesk.module.css";

export function Bags({ state, leg, name, intent, canOperate }: { state: OperationalState; leg: PassengerLeg; name: string; intent: PassengerIntent; canOperate: boolean }) {
  const { runtime, originals, workspace } = useModuleContext(), developer = useDeveloperMode();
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
    {!leg.accepted && <p>Check in the passenger before accepting a bag.</p>}
    {!printer && <p>{developer ? "Register your own Lobby with a tag printer before accepting or reprinting a bag." : "No bag tag printer is set up at this desk."}</p>}
    {bags.map(bag => <div className={styles.bagRecord} key={bag.id}><strong>Tag {bag.licensePlate}</strong><p>{bag.weightKg} kg · {bag.accepted ? "Checked" : "Not checked"} · {bag.loaded ? "Loaded" : "Not yet loaded"}</p><div className={styles.actions}><StatusBadge tone={outputPresentation[bag.tagOutputState].tone}>{outputLabel(bag.tagOutputState, developer)}</StatusBadge><Button variant="secondary" disabled={!canOperate || !printer || busy || !!resolving || unresolved} onClick={() => void submit(bag.id)}>Reprint bag tag</Button></div>{state.printJobs.filter(job => job.documentKind === "bag" && job.documentId === bag.id).map(job => <div className={styles.outputJob} key={job.id}><StatusBadge tone={outputPresentation[job.state].tone}>{outputLabel(job.state, developer)}</StatusBadge><small>{job.failureReason ?? (developer ? "Virtual bag tag output" : "Bag tag")}<DeveloperOnly inline> · {job.deviceId} · document revision {job.documentRevision}</DeveloperOnly></small></div>)}</div>)}
    {original && (developer || original.state !== "terminal" || original.outcome?.status !== "committed") && <div className={styles.assignment} role="status" aria-label={`Bag request for ${name}`}><StatusBadge tone={original.state === "terminal" && original.outcome?.status === "committed" ? "success" : "warning"}>{original.state !== "terminal" ? "Unconfirmed" : original.outcome?.status === "committed" ? "Bag request recorded" : "Review required"}</StatusBadge><p>{developer ? original.message : original.state !== "terminal" ? "Not confirmed. Check again before your next action." : original.message}</p><DeveloperOnly><p>{original.envelope.command === "acceptBag" ? `Requested weight ${String(original.envelope.payload.weightKg)} kg · traveller revision ${original.envelope.expected.passengerLegRevision}` : `Tag reprint · document revision ${original.envelope.expected.documentRevision}`}</p><small className={styles.originalId}>Original {original.envelope.operationId} · {String(original.envelope.payload.deviceId)}</small></DeveloperOnly>{(developer || original.state !== "terminal") && <Button variant="secondary" disabled={busy || !!resolving} loading={resolving === original.envelope.operationId} aria-label={developer ? undefined : `Check again: bag request for ${name}`} onClick={() => void resolve(original)}>{developer ? `Resolve original bag request for ${name}` : "Check again"}</Button>}</div>}
    <UnconfirmedRequests runId={state.runId} moduleId="passenger-desk" busy={busy || !!resolving} inline={!!original && original.state !== "terminal"}>Resolve the exact original before another action in this run.</UnconfirmedRequests>
    {error && <Notice tone="warning" title="Bag request could not be confirmed">{error}</Notice>}
  </section>;
}
