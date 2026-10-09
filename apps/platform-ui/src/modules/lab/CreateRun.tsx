import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { presetSchema, type Preset, type ProductWorkspace } from "@airline/contracts";
import { Button, FormField, Notice, Panel, Select } from "@airline/ui";
import type { OperatingRuntimeController, RunCreationPreparation } from "../../runtime";
import { presetLabel } from "./presentation";
import styles from "./Lab.module.css";

const presets: Preset[] = ["normal", "core-recovery", "station-operations", "empty-lab"];

export function CreateRun({ runtime, workspace, destination, onCreated }: {
  runtime: OperatingRuntimeController;
  workspace: ProductWorkspace;
  destination: string;
  onCreated(runId: string): void;
}) {
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const [preset, setPreset] = useState<Preset>("normal"), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const revision = useRef(0), attempt = useRef(0), inFlight = useRef(false);
  const active = useRef<ReturnType<OperatingRuntimeController["resource"]> | null>(null);
  useEffect(() => {
    setBusy(false); setProblem(null);
    return () => { ++attempt.current; inFlight.current = false; active.current?.dispose(); active.current = null; };
  }, [runtime, destination]);
  const eligible = workspace.role === "facilitator" && workspace.mode === "demo";
  const disabled = !eligible || busy || frame.phase === "blocked" || frame.phase === "loading";

  async function create() {
    if (disabled || inFlight.current) return;
    const serial = ++attempt.current, inputRevision = revision.current, resource = runtime.resource("lab");
    const sameIntent = () => serial === attempt.current && inputRevision === revision.current;
    const preparation: RunCreationPreparation = { lease: resource.capture(), isCurrent: sameIntent };
    active.current = resource; inFlight.current = true; setBusy(true); setProblem(null);
    try {
      const runId = await runtime.create(preset, undefined, preparation), current = runtime.snapshot();
      if (runId && sameIntent() && current.phase === "ready" && current.context?.workspaceId === workspace.id && current.view?.snapshot.runId === runId) onCreated(runId);
    } catch (failure) {
      if (sameIntent() && preparation.lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "This scoped run could not be created.");
    } finally {
      if (serial === attempt.current) { inFlight.current = false; setBusy(false); }
      if (active.current === resource) active.current = null;
      resource.dispose();
    }
  }

  return <Panel title="Create a scoped run" description="Choose a paused synthetic staff preset for this demo workspace.">
    <form className={styles.createRow} onSubmit={event => { event.preventDefault(); void create(); }}>
      <FormField id="lab-preset" label="Lab preset">{props => <Select {...props} value={preset} options={presets.map(value => ({ value, label: presetLabel(value) }))} disabled={disabled} onValueChange={value => { ++revision.current; setPreset(presetSchema.parse(value)); setProblem(null); }} />}</FormField>
      <Button type="submit" loading={busy} disabled={disabled}>Create scoped run</Button>
    </form>
    {workspace.mode === "training" && <Notice title="Choose an imported flight">Training creation requires an explicitly selected authorized flight import.</Notice>}
    {problem && <Notice tone="danger" title="Scoped run unavailable">{problem}</Notice>}
  </Panel>;
}
