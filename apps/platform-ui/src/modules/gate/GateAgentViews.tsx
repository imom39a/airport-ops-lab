import { useState, useSyncExternalStore } from "react";
import { useModuleContext } from "../../platform/module-context";
import {
  gateScopePayloadSchema, gateReviewRequestPayloadSchema, gateReviewPayloadSchema,
  gateHoldProposalPresentationSchema, gateAssistanceProposalPresentationSchema,
  gateExceptionFactsSchema, gateNativeHandoffSchema, gateRemedyDispositionSchema,
  gateRecipeInputSchema,
  type AgentTaskView,
} from "@airline/contracts";
import { Button, Checkbox, FormField, Label, Notice, RadioGroup, Select, Textarea, DeveloperOnly, useDeveloperMode } from "@airline/ui";
import type { AgentWorkbenchPresenters, AgentReviewPresenterProps, AgentRenewalPresenterProps } from "../agent-work";
import styles from "./Gate.module.css";

export type GateNativeHandoff = ReturnType<typeof gateNativeHandoffSchema.parse>;
/** Names who and which flight a task concerns. Outside that run the goal text still names them. */
function GateTaskSubject({ runId, flightLegId, passengerLegId, originDate }: { runId: string; flightLegId: string; passengerLegId: string; originDate: string }) {
  const { runtime } = useModuleContext(), frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const state = frame.view?.snapshot.runId === runId ? frame.view.snapshot.state : undefined;
  const flight = state?.flights.find(row => row.id === flightLegId), leg = state?.passengerLegs.find(row => row.id === passengerLegId), person = state?.passengers.find(row => row.id === leg?.passengerId);
  if (!flight || !person) return <p className={styles.secondary}>Flight date {originDate}</p>;
  return <p className={styles.taskSubject}><strong>{person.givenName} {person.familyName}</strong> · {flight.displayFlight} · {flight.departureStation} → {flight.arrivalStation} · {flight.departureLocalDate ?? flight.originDate}{leg?.seat ? ` · seat ${leg.seat}` : ""}</p>;
}
function GateMandateRenewal({ task, permissions, disabled, submit }: AgentRenewalPresenterProps) {
  const parsed = gateRecipeInputSchema.safeParse(task.recipeInput);
  const [mode, setMode] = useState<"investigate" | "resolve">(task.mode);
  const [hold, setHold] = useState(parsed.success && parsed.data.requestedRemedies.includes("resolveSyntheticHold"));
  const [assistance, setAssistance] = useState(parsed.success && parsed.data.requestedRemedies.includes("assignAssistanceOwner"));
  const [duration, setDuration] = useState("900");
  const resolveAllowed = permissions.includes("ai.tasks.delegate"), holdAllowed = resolveAllowed && permissions.includes("ai.core.gate.resolveSyntheticHold");
  const invalid = mode === "resolve" && (!resolveAllowed || !hold && !assistance || hold && !holdAllowed);
  return <form className={styles.gate} onSubmit={event => {
    event.preventDefault(); if (disabled || invalid) return;
    const requestedRemedies = mode === "investigate" ? [] : [...(hold ? ["resolveSyntheticHold" as const] : []), ...(assistance ? ["assignAssistanceOwner" as const] : [])];
    const recipeControlInput = gateRecipeInputSchema.parse({ requestedRemedies, ...(mode === "resolve" && assistance ? { assistanceOwnerActorId: task.ownerActorId } : {}) });
    submit({ mode, durationSeconds: Number(duration), allowedEffects: requestedRemedies.map(remedy => `gate.${remedy}`), recipeControlInput });
  }}>
    <p>The exact task scope stays fixed. Renewal replaces its mandate and remedy selection. Old reviews and approvals expire. Original effects remain accounted for.</p>
    {!parsed.success && <p>Earlier remedy choices are unavailable. Choose the remedies for this renewed mandate explicitly.</p>}
    <RadioGroup label="Renewed AI task mode" value={mode} onValueChange={value => { if (value === "investigate" || value === "resolve") setMode(value); }} disabled={disabled} options={[{ value: "investigate", label: "Investigate this exact exception" }, { value: "resolve", label: "Resolve selected synthetic remedies", disabled: !resolveAllowed }]} />
    {mode === "resolve" && <><div className={styles.actions}><Checkbox id={`renew-hold-${task.taskId}`} checked={hold} disabled={disabled || !holdAllowed} onCheckedChange={checked => setHold(checked === true)} /><Label htmlFor={`renew-hold-${task.taskId}`}>Resolve synthetic hold</Label></div><div className={styles.actions}><Checkbox id={`renew-assistance-${task.taskId}`} checked={assistance} disabled={disabled || !resolveAllowed} onCheckedChange={checked => setAssistance(checked === true)} /><Label htmlFor={`renew-assistance-${task.taskId}`}>Assign me as assistance coordinator</Label></div><p>Local coordination may still require native field setup. Physical assistance is not established.</p></>}
    <FormField id={`renew-duration-${task.taskId}`} label="New mandate duration">{props => <Select {...props} value={duration} disabled={disabled} onValueChange={setDuration} options={[{ value: "300", label: "5 minutes" }, { value: "900", label: "15 minutes" }, { value: "1800", label: "30 minutes" }]} />}</FormField>
    <p>Permitted effects: {mode === "investigate" ? "Read only" : [...(hold ? ["Clear synthetic hold"] : []), ...(assistance ? ["Local assistance coordinator assignment"] : [])].join("; ") || "Choose at least one remedy"}.</p>
    <Button type="submit" disabled={disabled || invalid}>Renew exact task mandate</Button>
  </form>;
}
function SyntheticHoldReview({ request, note, editNote, disabled, submit }: AgentReviewPresenterProps) {
  const [decision, setDecision] = useState(""), developer = useDeveloperMode();
  const parsed = gateReviewRequestPayloadSchema.safeParse(request.payload);
  if (!parsed.success) return <Notice title="Review evidence unavailable">The exact synthetic review facts could not be confirmed. Refresh this task.</Notice>;
  const { data } = parsed;
  return <form className={styles.gate} onSubmit={event => {
    event.preventDefault();
    const payload = gateReviewPayloadSchema.safeParse({ passengerLegRevision: data.passengerLegRevision, holdFingerprint: data.holdFingerprint, procedureId: data.procedureId, procedureVersion: data.procedureVersion, evidenceReferenceIds: data.evidenceReferenceIds, decision, note });
    if (payload.success) submit(payload.data);
  }}>
    <p>{data.displayName} · {data.displayFlight}</p><Notice tone="warning" title={developer ? "Synthetic review hold" : "Review hold"}>{data.hold.reason}</Notice>
    <p>{developer ? "Review the exact traveller and lab exception. This records a synthetic staff judgment." : "Review this passenger and the hold. Your decision is recorded."}</p>
    <DeveloperOnly><p className={styles.secondary}>Passenger revision {data.passengerLegRevision} · procedure version {data.procedureVersion}</p></DeveloperOnly>
    <RadioGroup label="Staff review decision" value={decision} onValueChange={setDecision} disabled={disabled} options={[{ value: "cleared", label: "Cleared for this synthetic procedure" }, { value: "not-cleared", label: "Needs native staff follow-up" }]} />
    <FormField id={`gate-agent-review-${request.id}`} label="Staff review note" hint="Record your actual lab review. Use 3–500 characters.">{props => <Textarea {...props} value={note} onChange={event => editNote(event.target.value)} required minLength={3} maxLength={500} rows={3} />}</FormField>
    <Button type="submit" disabled={disabled || !decision || note.trim().length < 3}>Record staff review</Button>
  </form>;
}
function scopedHandoff(task: AgentTaskView, value: unknown): GateNativeHandoff | undefined {
  const handoff = gateNativeHandoffSchema.safeParse(value), scope = gateScopePayloadSchema.safeParse(task.scope.payload);
  if (!handoff.success || !scope.success || task.scope.scopeTypeId !== "gate.single-exception" || task.scope.scopeVersion !== 1) return undefined;
  const a = handoff.data, b = scope.data;
  return a.workspaceId === b.workspaceId && a.runId === b.synthetic.runId && a.flightLegId === b.flightLegId && a.passengerLegId === b.passengerLegId ? a : undefined;
}
export function gateWorkbenchPresenters(openNative?: (handoff: GateNativeHandoff, task: AgentTaskView) => void): AgentWorkbenchPresenters {
  return {
    scope: task => {
      const scope = gateScopePayloadSchema.safeParse(task.scope.payload);
      // The scope is identifiers only. The header names the passenger and flight when this desk has the run open.
      return scope.success ? <><GateTaskSubject runId={scope.data.synthetic.runId} flightLegId={scope.data.flightLegId} passengerLegId={scope.data.passengerLegId} originDate={scope.data.originDate} /><DeveloperOnly><dl className={styles.details}><div><dt>Synthetic flight</dt><dd>{scope.data.flightLegId} · {scope.data.originDate}</dd></div><div><dt>Passenger leg</dt><dd>{scope.data.passengerLegId}</dd></div><div><dt>Run</dt><dd>{scope.data.synthetic.runId}</dd></div></dl></DeveloperOnly></> : <Notice title="Gate scope unavailable">The admitted task scope cannot be displayed.</Notice>;
    },
    reviews: [{ typeId: "gate.synthetic-hold-review", version: 1, render: props => <SyntheticHoldReview {...props} /> }],
    renewals: [{ recipeId: "gate.single-exception.v1", recipeVersion: 1, render: props => <GateMandateRenewal key={`${props.task.taskId}:${props.task.generation}:${props.task.recipeInputRevision}`} {...props} /> }],
    proposals: [
      { typeId: "gate.hold-proposal", version: 1, validate: payload => gateHoldProposalPresentationSchema.safeParse(payload).success, render: proposal => {
        const value = gateHoldProposalPresentationSchema.safeParse(proposal.presentation.payload);
        return value.success ? <><p>{value.data.displayName} · {value.data.displayFlight}</p><dl className={styles.details}><div><dt>Current hold</dt><dd>{value.data.before.reason}</dd></div><div><dt>Proposed change</dt><dd>Clear this synthetic hold</dd></div><div><dt>Staff review note</dt><dd>{value.data.note}</dd></div></dl><DeveloperOnly><p className={styles.secondary}>Passenger revision {value.data.passengerLegRevision}</p></DeveloperOnly><p>Acceptance and boarding require native staff operations.</p></> : <Notice title="Exact change unavailable">Refresh the proposal before making a decision.</Notice>;
      } },
      { typeId: "gate.assistance-proposal", version: 1, validate: payload => gateAssistanceProposalPresentationSchema.safeParse(payload).success, render: proposal => {
        const value = gateAssistanceProposalPresentationSchema.safeParse(proposal.presentation.payload);
        return value.success ? <><dl className={styles.details}><div><dt>Assistance coordinator</dt><dd>{value.data.targetLabel}</dd></div><div><dt>Current assignment</dt><dd>{value.data.before.state === "known" ? "Existing assignment" : value.data.before.state}</dd></div><div><dt>Proposed change</dt><dd>Assign {value.data.targetLabel}</dd></div></dl><p>{value.data.meaning}</p></> : <Notice title="Assignment unavailable">The exact field proposal cannot be displayed.</Notice>;
      } },
    ],
    inputs: [{ typeId: "gate.remedy-disposition", version: 1, render: ({ request, disabled, submit }) => {
      const remedy = request.payload.remedy;
      if (remedy !== "resolveSyntheticHold" && remedy !== "assignAssistanceOwner") return <Notice title="Handoff choice unavailable">This remedy cannot be confirmed.</Notice>;
      return <><p>{remedy === "assignAssistanceOwner" ? "The requested assistance assignment is unavailable." : "The requested hold remedy needs human follow-up."}</p><div className={styles.actions}><Button disabled={disabled} onClick={() => submit(gateRemedyDispositionSchema.parse({ remedy, decision: "accept-handoff" }))}>Accept native handoff</Button><Button variant="secondary" disabled={disabled} onClick={() => submit(gateRemedyDispositionSchema.parse({ remedy, decision: "withdraw" }))}>Withdraw this requested remedy</Button></div></>;
    } }],
    artifacts: [
      { typeId: "gate.exception-facts", version: 1, render: artifact => {
        const facts = gateExceptionFactsSchema.safeParse(artifact.payload);
        return facts.success ? <><p>{facts.data.displayName} · {facts.data.displayFlight} · {facts.data.originDate}</p><dl className={styles.details}><div><dt>Review hold</dt><dd>{facts.data.hold?.reason ?? "No review hold"}</dd></div><div><dt>Check-in</dt><dd>{facts.data.accepted ? "Checked in" : "Not checked in"}</dd></div><div><dt>Boarding</dt><dd>{facts.data.boarded ? "Boarded" : "Not boarded"}</dd></div><div><dt>Seat</dt><dd>{facts.data.seat ?? "Unassigned"}</dd></div></dl><p className={styles.secondary}>Observed {new Date(facts.data.observedAt).toLocaleString()}.</p></> : <Notice title="Result facts unavailable">Current Gate facts cannot be displayed.</Notice>;
      } },
      { typeId: "gate.native-handoff", version: 1, render: (artifact, task) => {
        const handoff = scopedHandoff(task, artifact.payload);
        return handoff ? <><p>{handoff.nextStep === "check-in" ? "Hold work does not establish check-in, boarding pass issuance or boarding. Continue in Lobby." : "Continue the deliberate native Gate boarding workflow."}</p><Button variant="secondary" disabled={!openNative} onClick={() => openNative?.(handoff, task)}>{handoff.destination === "passenger-desk" ? "Open Lobby for check-in" : "Return to native Gate"}</Button></> : <Notice title="Native handoff unavailable">The exact task and native destination could not be matched.</Notice>;
      } },
    ],
  };
}
