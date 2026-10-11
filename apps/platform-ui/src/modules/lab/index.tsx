import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Button, FormField, Notice, Panel, Select, Spinner, StatusBadge } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { localDate, localTime, presetLabel, roleLabels } from "./presentation";
import { EnvironmentHealthHost } from "../../runtime/EnvironmentHealthHost";
import { EnvironmentSelector } from "../../runtime/EnvironmentSelector";
import { RunControls } from "./RunControls";
import { AddFlight } from "./AddFlight";
import { LabWorkstation } from "./Workstation";
import { CreateRun } from "./CreateRun";
import { RunInvitations } from "./Invitations";
import { RunMembers } from "./Members";
import { TrainingComparisonHost } from "../../runtime/TrainingComparisonHost";
import { useTrainingSource } from "../../runtime/use-training-source";
import { TrainingApply } from "../../runtime/TrainingApply";
import styles from "./Lab.module.css";

export default function Lab() {
  const { runtime: owner, workspace, actorId, originals } = useModuleContext(), runtime = owner.forPurpose("lab"), navigate = useNavigate();
  const [parameters] = useSearchParams(), explicitRunId = parameters.get("runId");
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const source = useTrainingSource(workspace.mode === "training" && workspace.modules.some(module => module.id === "sources" && module.status === "ready"));
  const [problem, setProblem] = useState<string | null>(null);
  const navigation = useRef(0);
  useEffect(() => {
    ++navigation.current; runtime.cancelEnvironmentSelection?.();
    const resource = runtime.resource("lab"), lease = resource.capture();
    setProblem(null);
    void Promise.all([runtime.refreshEnvironments?.(), runtime.refreshRuns()]).then(async () => {
      if (!lease.isCurrent()) return;
      const id = explicitRunId ?? runtime.rememberedRun();
      if (!id) return;
      const current = runtime.snapshot();
      if (!current.runs.some(run => run.runId === id)) { setProblem("This exact run is unavailable to the current Lab member. Choose an assigned run."); return; }
      if (current.phase !== "ready" || current.view?.snapshot.runId !== id) await runtime.attach(id);
    }).catch(failure => { if (lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "Lab access could not be confirmed."); }).finally(() => resource.dispose());
    return () => { ++navigation.current; runtime.cancelEnvironmentSelection?.(); resource.dispose(); runtime.retireResources("lab"); };
  }, [runtime, explicitRunId]);
  const snapshot = frame.phase === "ready" && !problem && (!explicitRunId || frame.view?.snapshot.runId === explicitRunId) ? frame.view?.snapshot : null;
  const labPath = `/workspaces/${encodeURIComponent(workspace.id)}/lab`;
  const clockZone = snapshot?.state.stations.find(station => station.code === frame.workstation?.station)?.timeZone ?? "UTC";
  return <section className={styles.lab}>
    <div className={styles.heading}><div><h1>Lab</h1><p>Control your synthetic operating run.</p></div><div className={styles.picker}><FormField id="lab-run" label="Operating run">{props => <Select {...props} value={snapshot?.runId ?? ""} options={frame.runs.map(run => ({ value: run.runId, label: `${presetLabel(run.preset)} · ${run.runId.slice(0, 8)} · ${run.status === "active" ? "Active" : "Replaced"}` }))} placeholder="Choose an assigned run" disabled={frame.phase === "loading"} onValueChange={runId => { ++navigation.current; runtime.cancelEnvironmentSelection?.(); navigate(`${labPath}?${new URLSearchParams({ runId })}`); }} />}</FormField></div></div>
    <EnvironmentSelector environments={frame.environments ?? []} selectedRunId={snapshot?.runId} pending={frame.phase === "loading"} onSelect={async (environmentId, runId) => { const attempt=++navigation.current; const selected = await runtime.selectEnvironment?.(environmentId, runId); if (selected && attempt===navigation.current) { setProblem(null); navigate(`${labPath}?${new URLSearchParams({ runId:selected })}`); } }} />
    <EnvironmentHealthHost runtime={runtime} moduleId="lab" />
    {workspace.role === "facilitator" && !frame.environments?.some(environment => environment.lifecycle === "autonomous") && <CreateRun runtime={runtime} workspace={workspace} source={source} destination={JSON.stringify([workspace.id, explicitRunId])} onCreated={runId => navigate(`${labPath}?${new URLSearchParams({ runId })}`)} />}
    {problem && <Notice tone="danger" title="Lab run unavailable">{problem}</Notice>}
    {frame.phase === "blocked" && <Notice tone="danger" title="Lab access unavailable">{frame.message ?? "Refresh current Lab access before continuing."}</Notice>}
    {frame.phase === "loading" && <Spinner label="Opening the current Lab context" />}
    {!snapshot && frame.phase === "idle" && <Notice title="Choose your Lab run">Choose an exact assigned run. Its current role and scope are checked before controls open.</Notice>}
    {snapshot && frame.context && <>
      <Panel title="Lab operating context" aria-label="Lab operating context" actions={<><RunControls runtime={runtime} snapshot={snapshot} />{frame.context.runRole === "facilitator" && <AddFlight key={snapshot.runId} runtime={runtime} snapshot={snapshot} />}</>}>
        <dl className={styles.facts}><div><dt>Run</dt><dd>{presetLabel(snapshot.run.preset)} · {snapshot.runId.slice(0, 8)}</dd></div><div><dt>Role</dt><dd>{roleLabels[frame.context.runRole]}</dd></div><div><dt>Workspace</dt><dd>{workspace.name} · {workspace.mode}</dd></div><div><dt>Clock</dt><dd>{snapshot.clock.state === "paused" ? "Paused" : "Running"} · {snapshot.clock.speed}×<time className={styles.detail} dateTime={snapshot.clock.simulationTime}>{localDate(snapshot.clock.simulationTime, clockZone)}<span className={styles.detail}>{localTime(snapshot.clock.simulationTime, clockZone)}</span></time><span className={styles.detail}>{clockZone} simulation</span></dd></div><div><dt>Delivery</dt><dd><StatusBadge tone={frame.connection === "Current" ? "success" : "warning"}>{frame.connection}</StatusBadge></dd></div><div><dt>Workstation</dt><dd>{frame.workstation ? `${frame.workstation.station} · ${frame.workstation.mode}` : "Choose an explicit station before acting"}</dd></div></dl>
      </Panel>
      {frame.context.training && <TrainingComparisonHost runtime={runtime} source={source} moduleId="lab" />}
      {frame.context.training && <TrainingApply key={`training:${snapshot.runId}`} runtime={runtime} originals={originals} workspaceId={workspace.id} runId={snapshot.runId} />}
      <LabWorkstation key={`workstation:${snapshot.runId}`} runtime={runtime} snapshot={snapshot} />
      {frame.context.runRole === "facilitator" && <><RunInvitations key={`invitations:${snapshot.runId}`} runtime={runtime} snapshot={snapshot} /><RunMembers key={`members:${snapshot.runId}`} runtime={runtime} snapshot={snapshot} actorId={actorId} /></>}
      {snapshot.run.status === "replaced" && <Notice title="Run replaced" action={<Button onClick={() => void runtime.rejoin().then(() => { const replacement = runtime.snapshot().view?.snapshot.runId; if (replacement) navigate(`${labPath}?${new URLSearchParams({ runId: replacement })}`); })}>Join replacement</Button>}>Join the exact replacement explicitly. Existing registrations belong to the old run.</Notice>}
      {snapshot.state.flights.length === 0 && <Notice title="Empty Lab">This run has no dated flights. Create an exact flight preview before adding its manifest.</Notice>}
    </>}
  </section>;
}
