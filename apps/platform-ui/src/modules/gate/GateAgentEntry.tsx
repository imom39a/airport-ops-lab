import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { AgentTaskScope, Flight, PassengerLeg } from "@airline/contracts";
import { Button, Checkbox, Dialog, FormField, Label, Notice, Panel, RadioGroup, Textarea, useDeveloperMode } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { TaskWorkbench, createAgentTransport, resolveAgentTaskScope, useAgentTasks, type AgentTaskApi } from "../agent-work";
import { gateWorkbenchPresenters } from "./GateAgentViews";
import { useGateAgentHandoff } from "./use-gate-agent-handoff";
import styles from "./Gate.module.css";

export function GateAgentEntry({ runId, flight, leg, displayName, inline, client }: { runId: string; flight: Flight; leg: PassengerLeg; displayName: string; inline: boolean; client?: { api: AgentTaskApi; resolveScope(): Promise<AgentTaskScope> } }) {
  const developer = useDeveloperMode();
  const context = useModuleContext(), navigate = useNavigate(), trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false), [mode, setMode] = useState<"investigate" | "resolve">(leg.hold ? "resolve" : "investigate"), [assistance, setAssistance] = useState(false), [resolving, setResolving] = useState(false), [problem, setProblem] = useState("");
  const target = { kind: "workspace" as const, tenantId: context.workspace.tenantId, workspaceId: context.workspace.id };
  const { controller, model } = useAgentTasks({ actorId: context.actorId, contextKey: JSON.stringify([context.contextKey, runId, flight.id, leg.id]), capture: () => context.runtime.capture(), storage: context.featureStorage, refreshAccess: context.refreshAccess, api: client?.api }, target);
  const handoff = useGateAgentHandoff(), frame = model.frame;
  useEffect(() => { controller.editGoal(`Investigate the synthetic exception for ${displayName} on ${flight.displayFlight} · ${flight.departureLocalDate ?? flight.originDate}.`); }, [controller]);
  const installation = frame.catalog?.installations.find(item => item.profileId === "gate-operations.v1" && item.enabled);
  const createAllowed = !!installation && frame.catalog?.permissions.includes("ai.tasks.create") && frame.catalog.permissions.includes("ai.core.gate.read");
  const resolveAllowed = !!frame.catalog?.permissions.includes("ai.tasks.delegate") && frame.catalog.permissions.includes("ai.core.gate.resolveSyntheticHold");
  async function start() {
    if (!createAllowed || !installation || resolving || frame.pending || frame.original || frame.stale) return;
    const lease = context.runtime.capture(), goalDraft = controller.captureGoal(), goal = goalDraft.text.trim(), selectedMode = mode, selectedAssistance = assistance;
    setResolving(true); setProblem("");
    try {
      const scope = await (client ? client.resolveScope() : resolveAgentTaskScope(createAgentTransport(), lease, { contractVersion: 1, profileId: "gate-operations.v1", authorityTarget: target, payload: { workspaceId: context.workspace.id, runId, flightLegId: flight.id, passengerLegId: leg.id } }));
      if (!lease.isCurrent()) return;
      const requestedRemedies = selectedMode === "investigate" ? [] : ["resolveSyntheticHold", ...(selectedAssistance ? ["assignAssistanceOwner"] : [])];
      await controller.create({ contractVersion: 1, requestId: crypto.randomUUID(), installationId: installation.id, authorityTarget: target, profileId: "gate-operations.v1", scope, goal, recipeId: "gate.single-exception.v1", recipeVersion: 1,
        recipeInput: { requestedRemedies, ...(selectedAssistance && selectedMode === "resolve" ? { assistanceOwnerActorId: context.actorId } : {}) }, mode: selectedMode,
        mandate: { durationSeconds: 1_800, allowedEffects: selectedMode === "investigate" ? [] : ["gate.resolveSyntheticHold", ...(selectedAssistance ? ["gate.assignAssistanceOwner"] : [])] },
      }, goalDraft);
    } catch (error) { if (lease.isCurrent()) setProblem(error instanceof Error ? error.message : "The exact selected exception could not be confirmed."); }
    finally { if (lease.isCurrent()) setResolving(false); }
  }
  const sameScope = !frame.task || frame.task.scope.payload.flightLegId === flight.id && frame.task.scope.payload.passengerLegId === leg.id && typeof frame.task.scope.payload.synthetic === "object" && frame.task.scope.payload.synthetic !== null && !Array.isArray(frame.task.scope.payload.synthetic) && frame.task.scope.payload.synthetic.runId === runId;
  const workbench = `/workspaces/${encodeURIComponent(context.workspace.id)}/agent-work${frame.task ? `/tasks/${encodeURIComponent(frame.task.taskId)}` : ""}`;
  const content = <div className={styles.gate}>
    <p>{displayName} · {flight.displayFlight} · {flight.departureLocalDate ?? flight.originDate}</p>
    <p>{developer ? "Synthetic operation. Staff review and exact approval are required before a permitted change." : "AI proposes. Nothing changes until you review and approve it."}</p>
    {problem && <Notice tone="warning" title={developer ? "Selected context unavailable" : "This passenger is not open"}>{problem}</Notice>}
    {handoff.problem && <Notice tone="warning" title="Native handoff unavailable">{handoff.problem}</Notice>}
    {!frame.loading && !createAllowed && <Notice title={developer ? "AI authority required" : "AI help is not available to you here"}>{developer ? "An enabled Gate installation and an explicit scoped AI execution grant are required. Native Gate remains available." : "Ask your supervisor for AI task access. You can still work this passenger yourself."}</Notice>}
    {!frame.task && <form className={styles.gate} onSubmit={event => { event.preventDefault(); void start(); }}>
      <FormField id={`gate-agent-goal-${leg.id}`} label={developer ? "Delegated goal" : "What should the AI do?"}>{props => <Textarea {...props} value={frame.goal} onChange={event => controller.editGoal(event.target.value)} required maxLength={2_000} rows={3} />}</FormField>
      <RadioGroup label="AI task mode" value={mode} onValueChange={value => { if (value === "investigate" || value === "resolve") setMode(value); }} options={[{ value: "investigate", label: "Investigate and propose a remedy" }, { value: "resolve", label: developer ? "Resolve permitted synthetic steps" : "Fix it, with my approval", disabled: !resolveAllowed }]} />
      {mode === "resolve" && <><p>{developer ? "Requested remedy: Resolve synthetic hold." : "Requested remedy: resolve the review hold."}</p><div className={styles.actions}><Checkbox id={`gate-agent-assistance-${leg.id}`} checked={assistance} onCheckedChange={checked => setAssistance(checked === true)} /><Label htmlFor={`gate-agent-assistance-${leg.id}`}>Assign me as assistance coordinator</Label></div><p className={styles.secondary}>An assignment records local coordination. Missing field setup or permission requires a native handoff.</p></>}
      <Button type="submit" loading={resolving || frame.pending} disabled={!createAllowed || frame.loading || frame.stale || !!frame.original || !frame.goal.trim() || mode === "resolve" && !resolveAllowed}>Start task</Button>
    </form>}
    {sameScope ? <TaskWorkbench model={model} presenters={gateWorkbenchPresenters(handoff.openNative)} compact /> : <Notice title="Earlier exception task">{developer ? "The recovered task belongs to an earlier selection. Open AI tasks to inspect that exact task." : "An earlier task is still open for another passenger. Open AI tasks to see it."}</Notice>}
    {(frame.task || frame.original) && <Button variant="secondary" onClick={() => navigate(workbench)}>Open AI tasks</Button>}
  </div>;
  return <div className={styles.gate}><Button ref={trigger} variant="secondary" onClick={() => setOpen(value => !value)}>Delegate exception</Button>{open && inline ? <Panel title="Gate AI" actions={<Button variant="ghost" onClick={() => setOpen(false)}>Close AI panel</Button>}>{content}</Panel> : <Dialog open={open && !inline} onOpenChange={setOpen} title="Delegate Gate exception" description={developer ? "Delegate this exact selected synthetic traveller." : "Ask AI to look into this passenger."} onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>{content}</Dialog>}</div>;
}
