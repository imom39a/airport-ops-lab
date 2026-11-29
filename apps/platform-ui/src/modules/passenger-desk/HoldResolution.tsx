import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { Button, Dialog, FormField, Notice, StatusBadge, Textarea, DeveloperOnly, useDeveloperMode } from "@airline/ui";
import { UnconfirmedRequests } from "../../runtime/UnconfirmedRequests";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation, OperatingRuntimeController } from "../../runtime";
import { PassengerIntent } from "./intent";
import styles from "./PassengerDesk.module.css";
import { resultLabel } from "./result-wording";

type Resource = ReturnType<OperatingRuntimeController["resource"]>;

/** The active inspector pins this component to one exact leg, even after its hold clears. */
export function HoldResolution({ state, leg, name, intent, canOperate }: { state: OperationalState; leg: PassengerLeg; name: string; intent: PassengerIntent; canOperate: boolean }) {
  const { runtime, originals, workspace } = useModuleContext(), developer = useDeveloperMode();
  const local = useSyncExternalStore(intent.subscribe, intent.snapshot), records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const [open, setOpen] = useState(false), [error, setError] = useState<string | null>(null), [resolving, setResolving] = useState<string | null>(null);
  const reason = useRef<HTMLTextAreaElement>(null), trigger = useRef<HTMLButtonElement>(null), focusResource = useRef<Resource | null>(null), resources = useRef(new Set<Resource>());
  useEffect(() => () => { for (const resource of resources.current) resource.dispose(); resources.current.clear(); }, [runtime, intent]);
  const draft = local.holds[leg.id] ?? intent.holdDraft(leg.id), trimmed = draft.reason.trim();
  const unresolved = records.some(row => row.runId === state.runId && row.workspaceId === workspace.id && row.state !== "terminal");
  const submitting = local.busy || Object.values(local.seats).some(row => row.busy) || Object.values(local.holds).some(row => row.busy);
  const original = records.find(row => row.runId === state.runId && row.workspaceId === workspace.id && row.envelope.operationId === draft.feedback?.operationId && row.envelope.command === "resolveHold" && row.envelope.payload.passengerLegId === leg.id && row.envelope.payload.reason === draft.feedback?.reason && row.envelope.expected.passengerLegRevision === draft.feedback?.passengerLegRevision);

  function acquire() {
    const resource = runtime.resource("passenger-desk"); resources.current.add(resource); return resource;
  }
  function dispose(resource: Resource) { resource.dispose(); resources.current.delete(resource); }
  function changeOpen(value: boolean) {
    if (value) {
      if (!canOperate || !leg.hold) return;
      if (focusResource.current) dispose(focusResource.current);
      focusResource.current = acquire(); setError(null);
    }
    setOpen(value);
  }
  async function submit() {
    if (!canOperate || !leg.hold || unresolved || submitting || trimmed.length < 3 || trimmed.length > 500) return;
    const resource = acquire(), lease = resource.capture(), passengerLegId = leg.id;
    if (!lease.isCurrent()) { dispose(resource); return; }
    let submission = 0, release = () => {};
    setError(null);
    try {
      const submitted = intent.startHold(passengerLegId, leg.revision); submission = submitted.submission;
      release = resource.own(() => intent.finishHold(passengerLegId, submission));
      const receipt = await runtime.command("resolveHold", { passengerLegId, reason: submitted.reason }, { passengerLegRevision: submitted.passengerLegRevision }, {
        started: envelope => { if (lease.isCurrent()) intent.holdFeedback(passengerLegId, submission, { operationId: envelope.operationId }); },
        unconfirmed: () => { if (lease.isCurrent()) intent.holdFeedback(passengerLegId, submission, { status: "Unconfirmed", message: "Result not confirmed. Resolve this exact original before another action." }); },
        failed: message => { if (lease.isCurrent()) intent.holdFeedback(passengerLegId, submission, { status: "Review required", message }); },
      }, undefined, lease);
      if (!receipt || !lease.isCurrent()) return;
      if (intent.holdReceipt(passengerLegId, submission, receipt)) {
        setOpen(false);
        // The resolved passenger would vanish from a list filtered to holds. Show the whole party again.
        if (receipt.outcome.status === "committed" && intent.snapshot().category === "hold") intent.update({ category: "all" });
      }
      if (receipt.outcome.status === "rejected") await runtime.refresh();
    } catch (failure) { if (lease.isCurrent()) setError(failure instanceof Error ? failure.message : "This exact hold resolution could not be confirmed."); }
    finally { release(); intent.finishHold(passengerLegId, submission); dispose(resource); }
  }
  async function resolve(record: OriginalRunOperation) {
    if (!draft.feedback) return;
    const resource = acquire(), lease = resource.capture(), passengerLegId = leg.id, submission = draft.feedback.submission;
    setResolving(record.envelope.operationId); setError(null);
    try {
      const receipt = await originals.resolve(record);
      if (!receipt || !lease.isCurrent()) return;
      if (intent.holdReceipt(passengerLegId, submission, receipt)) setOpen(false);
      await runtime.refresh();
    } catch (failure) { if (lease.isCurrent()) setError(failure instanceof Error ? failure.message : "The exact original hold resolution could not be confirmed."); }
    finally { if (lease.isCurrent()) setResolving(null); dispose(resource); }
  }

  return <>
    {leg.hold && <Button ref={trigger} id={`hold-trigger-${leg.id}`} variant="secondary" disabled={!canOperate} onClick={() => changeOpen(true)}>Resolve review hold</Button>}
    <Dialog open={open} onOpenChange={changeOpen} title={`Resolve review hold for ${name}`} description={leg.hold ? `Hold: ${leg.hold.reason}. Verify this with the passenger, then record why the hold is cleared. Check-in remains a separate step.` : "Record why the hold is cleared. Check-in remains a separate step."}
      onOpenAutoFocus={event => { event.preventDefault(); reason.current?.focus(); }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        const resource = focusResource.current;
        if (resource?.capture().isCurrent()) {
          if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus();
          else document.getElementById(`passenger-traveller-${leg.id}`)?.focus();
        }
        if (resource) dispose(resource); focusResource.current = null;
      }}>
      <FormField id={`hold-resolution-${leg.id}`} label="Resolution reason" hint="Use 3 to 500 characters.">{props => <Textarea {...props} ref={reason} maxLength={500} rows={4} value={draft.reason} onChange={event => intent.editHoldReason(leg.id, event.currentTarget.value)} />}</FormField>
      <div className={styles.actions}><Button disabled={!canOperate || !leg.hold || unresolved || submitting || trimmed.length < 3 || trimmed.length > 500 || !!resolving} loading={draft.busy} onClick={() => void submit()}>Resolve hold</Button></div>
      {!leg.hold && <p>This passenger has no review hold. Check-in remains a separate step.</p>}
      <UnconfirmedRequests runId={state.runId} moduleId="passenger-desk" busy={submitting || !!resolving} inline={draft.feedback?.status === "Unconfirmed"}>Resolve the exact original before another action in this run.</UnconfirmedRequests>
      {error && <Notice tone="warning" title="Hold resolution could not be confirmed">{error}</Notice>}
      {draft.feedback && <div className={styles.assignment} role="status" aria-label={`Hold resolution for ${name}`}><StatusBadge tone={draft.feedback.status === "Completed" ? "success" : draft.feedback.status === "Recording" || draft.feedback.status === "Not attempted" ? "neutral" : "warning"}>{resultLabel(draft.feedback.status, "hold", developer)}</StatusBadge><strong>{name}</strong><p>{developer ? draft.feedback.message : draft.feedback.status === "Completed" ? "Review hold resolved." : draft.feedback.status === "Unconfirmed" ? "Not confirmed. Check again before your next action." : draft.feedback.status === "Recording" ? "Resolving the hold." : draft.feedback.message}</p>{draft.feedback.operationId && <DeveloperOnly inline><small className={styles.originalId}>Original {draft.feedback.operationId}</small></DeveloperOnly>}{original && (developer || draft.feedback.status === "Unconfirmed") && <Button variant="secondary" disabled={!!resolving} loading={resolving === original.envelope.operationId} aria-label={developer ? undefined : `Check again: hold resolution for ${name}`} onClick={() => void resolve(original)}>{developer ? `Resolve original hold for ${name}` : "Check again"}</Button>}</div>}
    </Dialog>
  </>;
}
