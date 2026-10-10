import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { presetSchema, type Preset, type ProductWorkspace } from "@airline/contracts";
import { Button, FormField, Notice, Panel, Select } from "@airline/ui";
import type { OperatingRuntimeController, RunCreationPreparation } from "../../runtime";
import type { TrainingSource } from "../../runtime/training-source";
import { presetLabel } from "./presentation";
import styles from "./Lab.module.css";

const presets: Preset[] = ["normal", "core-recovery", "station-operations", "empty-lab"];

export function CreateRun({ runtime, workspace, source: sourceOwner, destination, onCreated }: {
  runtime: OperatingRuntimeController;
  workspace: ProductWorkspace;
  source: TrainingSource;
  destination: string;
  onCreated(runId: string): void;
}) {
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const sourceFrame = useSyncExternalStore(sourceOwner.subscribe, sourceOwner.snapshot), source = sourceFrame.view, training = workspace.mode === "training";
  const [preset, setPreset] = useState<Preset>("normal"), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const [importRecordId, setImportRecordId] = useState("");
  const revision = useRef(0), attempt = useRef(0), inFlight = useRef(false);
  const active = useRef<ReturnType<OperatingRuntimeController["resource"]> | null>(null);
  const sourceReady = workspace.modules.some(module => module.id === "sources" && module.status === "ready");
  useEffect(() => {
    setBusy(false); setProblem(null);
    return () => { ++attempt.current; inFlight.current = false; active.current?.dispose(); active.current = null; };
  }, [runtime, destination]);
  const records = source?.records.filter(record => record.kind === "flightLeg") ?? [];
  const eligible = workspace.role === "facilitator" && (workspace.mode === "demo" || training && sourceReady);
  const disabled = !eligible || frame.phase === "blocked" || frame.phase === "loading";
  const imported = records.find(record => record.id === importRecordId);
  const canImport = !!source?.ready && !!imported;

  function newerIntent() {
    ++revision.current; ++attempt.current; active.current?.dispose(); active.current = null;
    inFlight.current = false; setBusy(false); setProblem(null);
  }

  async function create() {
    if (disabled || inFlight.current || training && !canImport) return;
    const serial = ++attempt.current, inputRevision = revision.current, resource = runtime.resource("lab"), lease = resource.capture(), witness = training ? sourceFrame.witness : null;
    const sameIntent = () => serial === attempt.current && inputRevision === revision.current && (!training || !!witness?.isCurrent());
    const preparation: RunCreationPreparation = { lease: { context: lease.context, signal: witness ? AbortSignal.any([lease.signal, witness.signal]) : lease.signal, isCurrent: () => lease.isCurrent() && sameIntent() }, isCurrent: sameIntent };
    active.current = resource; inFlight.current = true; setBusy(true); setProblem(null);
    try {
      const runId = await runtime.create(preset, training ? importRecordId : undefined, preparation), current = runtime.snapshot();
      if (runId && sameIntent() && current.phase === "ready" && current.context?.workspaceId === workspace.id && current.view?.snapshot.runId === runId) onCreated(runId);
    } catch (failure) {
      if (sameIntent() && preparation.lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "This scoped run could not be created.");
    } finally {
      if (serial === attempt.current) { inFlight.current = false; setBusy(false); }
      if (active.current === resource) active.current = null;
      resource.dispose();
    }
  }

  return <Panel title="Create a scoped run" description={training ? "Choose an authorized flight snapshot and a paused synthetic scenario." : "Choose a paused synthetic staff preset for this demo workspace."}>
    <form className={training ? styles.trainingRow : styles.createRow} onSubmit={event => { event.preventDefault(); void create(); }}>
      <FormField id="lab-preset" label="Lab preset">{props => <Select {...props} value={preset} options={(training ? presets.filter(value => value !== "station-operations") : presets).map(value => ({ value, label: presetLabel(value) }))} disabled={disabled} onValueChange={value => { newerIntent(); setPreset(presetSchema.parse(value)); }} />}</FormField>
      {training && <FormField id="training-import-flight" label="Imported flight">{props => <Select {...props} value={importRecordId || undefined} options={records.map(record => ({ value: record.id, label: `${String(record.data.displayFlight ?? record.externalId)} · ${record.id} · revision ${record.provenance.sourceRevision}` }))} placeholder="Choose an exact source flight" disabled={disabled || !source?.ready} onValueChange={value => { newerIntent(); setImportRecordId(value); }} />}</FormField>}
      <Button type="submit" loading={busy} disabled={disabled || busy || training && !canImport}>{training ? "Import snapshot and start training" : "Create scoped run"}</Button>
    </form>
    {training && <Notice title="Pinned training import">The source stays read only. Training uses synthetic passengers, seats and an independent clock. Empty has no initial flight and cannot import a source flight.</Notice>}
    {problem && <Notice tone="danger" title="Scoped run unavailable">{problem}</Notice>}
  </Panel>;
}
