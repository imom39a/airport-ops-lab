import { useState, useSyncExternalStore } from "react";
import type { Snapshot } from "@airline/contracts";
import { Button, FormField, Notice, Panel, Select } from "@airline/ui";
import type { OperatingRuntimeController } from "../../runtime";
import { useModuleContext } from "../../platform/module-context";
import { canControlLabClock } from "./control-access";
import styles from "./Lab.module.css";

export function LabWorkstation({ runtime, snapshot }: { runtime: OperatingRuntimeController; snapshot: Snapshot }) {
  const { transport } = useModuleContext();
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const [station, setStation] = useState(frame.workstation?.station ?? ""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const scope = frame.context?.stations ?? [];
  const stations = snapshot.state.stations.filter(row => scope.includes("*") || scope.includes(row.code));
  const enabled = snapshot.run.status === "active" && canControlLabClock(transport.realm, frame.context?.runRole);
  async function register() {
    if (!enabled || !station || busy) return;
    const resource = runtime.resource("lab"), lease = resource.capture();
    setBusy(true); setProblem(null);
    try { await runtime.register("lobby", station); }
    catch (failure) { if (lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "The current workstation could not be registered."); }
    finally { if (lease.isCurrent()) setBusy(false); resource.dispose(); }
  }
  return <Panel title="Lab workstation" description="Register your own lobby devices at an explicit station.">
    <div className={styles.stationPicker}><FormField id="lab-workstation-station" label="Lab workstation station">{props => <Select {...props} value={station} options={stations.map(row => ({ value: row.code, label: `${row.code} · ${row.name}` }))} placeholder="Choose a current station" disabled={!enabled || busy} onValueChange={setStation} />}</FormField><Button disabled={!enabled || !station || busy} loading={busy} onClick={() => void register()}>Use this station</Button></div>
    {problem && <Notice tone="danger" title="Workstation unavailable">{problem}</Notice>}
  </Panel>;
}
