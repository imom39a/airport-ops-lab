import { useEffect, useRef, useState } from "react";
import type { SyntheticEnvironmentSummary } from "@airline/contracts";
import { Button, FormField, Notice, Panel, Select, StatusBadge } from "@airline/ui";

/** Selection presents service authority. Only the runtime can attach the exact reply. */
export function EnvironmentSelector({ environments, selectedRunId, pending = false, onSelect }: {
  environments: SyntheticEnvironmentSummary[]; selectedRunId?: string; pending?: boolean;
  onSelect(environmentId: string, runId?: string): Promise<void>;
}) {
  const [execution, setExecution] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const attempt = useRef(0);
  const identity = environments.map(environment => `${environment.id}:${environment.participationVersion}:${environment.lifecycle === "autonomous" ? environment.currentRunId : "scenario"}`).join("|");
  useEffect(() => { ++attempt.current; setExecution(""); setBusy(false); setProblem(null); }, [identity]);
  if (!environments.length) return null;
  async function select(environment: SyntheticEnvironmentSummary) {
    const current = ++attempt.current; setBusy(true); setProblem(null);
    try { await onSelect(environment.id, environment.lifecycle === "scenario" ? execution : undefined); }
    catch (failure) { if(current === attempt.current) setProblem(failure instanceof Error ? failure.message : "Environment selection could not be confirmed."); }
    finally { if(current === attempt.current) setBusy(false); }
  }
  return <Panel title="Synthetic environment" aria-label="Synthetic environment">
    {environments.map(environment => {
      const visibleRunId = environment.lifecycle === "autonomous" ? environment.currentRunId : selectedRunId;
      const visibleBinding = environment.executions.find(binding => binding.runId === visibleRunId);
      return <div key={environment.id}>
      <p><strong>{environment.name}</strong> · {environment.carrier} · <StatusBadge tone={environment.participation === "observer" || !environment.participation ? "neutral" : "success"}>{environment.participation ?? "Administration read"}</StatusBadge></p>
      <p>{environment.lifecycle === "autonomous" ? "Shared Operations" : "Isolated Scenarios"} · {environment.profile} · Reference {environment.referenceTime}</p>
      {environment.lifecycle === "scenario" && <FormField id={`environment-${environment.id}-execution`} label="Scenario execution">{props => <Select {...props} value={execution} options={environment.executions.filter(binding => binding.status === "active").map(binding => ({value:binding.runId,label:`Generation ${binding.bindingGeneration} · ${binding.runId.slice(0,8)}`}))} placeholder="Choose an exact Scenario" disabled={busy || pending} onValueChange={setExecution} />}</FormField>}
      {visibleBinding && <p>Execution {visibleBinding.runId.slice(0, 8)} · Generation {visibleBinding.bindingGeneration}{selectedRunId === visibleBinding.runId ? " · Current selection" : ""}</p>}
      <Button variant="secondary" loading={busy || pending} disabled={environment.lifecycle === "scenario" && !execution || environment.lifecycle === "autonomous" && !environment.currentRunId} onClick={() => void select(environment)}>{environment.lifecycle === "autonomous" ? "Open shared Operations" : "Open selected Scenario"}</Button>
      {environment.lifecycle === "scenario" && !environment.executions.some(binding => binding.status === "active") && <Notice title="No Scenario execution">A current facilitator can create an isolated execution in Lab.</Notice>}
      {environment.participation === "observer" || !environment.participation ? <p>Read only. Passenger actions require current operating participation and workspace authority.</p> : null}
    </div>; })}
    {problem && <Notice tone="danger" title="Environment unavailable">{problem}</Notice>}
  </Panel>;
}
