import { useState } from "react";
import { useNavigate } from "react-router";
import { gateScopePayloadSchema, type AgentTaskView } from "@airline/contracts";
import { useModuleContext } from "../../platform/module-context";
import type { GateNativeHandoff } from "./GateAgentViews";

/** Native navigation keeps its reader blocker and exact operating selection owner. */
export function useGateAgentHandoff() {
  const context = useModuleContext(), navigate = useNavigate();
  const [problem, setProblem] = useState("");
  function openNative(handoff: GateNativeHandoff, task: AgentTaskView) {
    const scope = gateScopePayloadSchema.safeParse(task.scope.payload), lease = context.operations.capture();
    if (!scope.success || handoff.workspaceId !== context.workspace.id || scope.data.workspaceId !== handoff.workspaceId || scope.data.synthetic.runId !== handoff.runId || scope.data.flightLegId !== handoff.flightLegId || scope.data.passengerLegId !== handoff.passengerLegId) { setProblem("The exact native handoff is unavailable."); return; }
    const destination = handoff.destination === "passenger-desk" ? "passenger-desk" : "gate";
    if (!lease.isCurrent() || !context.workspace.modules.some(module => module.id === destination && module.status === "ready")) { setProblem("Current access does not include the native handoff application."); return; }
    setProblem("");
    // The destination admits the exact run/flight/passenger after the existing
    // reader navigation blocker completes. Do not attach or select before it.
    navigate(`/workspaces/${encodeURIComponent(context.workspace.id)}/${destination}/flights/${encodeURIComponent(handoff.flightLegId)}/${destination === "passenger-desk" ? "overview" : "boarding"}?${new URLSearchParams({ runId: handoff.runId, passengerLegId: handoff.passengerLegId })}`);
  }
  return { openNative, problem };
}
