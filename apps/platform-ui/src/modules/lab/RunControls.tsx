import { useEffect, useState, useSyncExternalStore } from "react";
import type { CommandName, Snapshot } from "@airline/contracts";
import { Button, Dialog, FormField, Notice, Panel, Select } from "@airline/ui";
import type { OperatingRuntimeController } from "../../runtime";
import { useModuleContext } from "../../platform/module-context";
import styles from "./Lab.module.css";

export function RunControls({ runtime, snapshot }: { runtime: OperatingRuntimeController; snapshot: Snapshot }) {
  const { originals } = useModuleContext(), frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const [open, setOpen] = useState(false), [confirmReset, setConfirmReset] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState<string | null>(null);
  useEffect(() => { setOpen(false); setConfirmReset(false); setBusy(false); setMessage(null); }, [snapshot.runId, snapshot.run.status]);
  const enabled = snapshot.run.status === "active" && frame.context?.runRole === "facilitator" && !!frame.workstation && frame.connection === "Current";
  async function control(command: CommandName, payload: Record<string, unknown> = {}) {
    if (!enabled || busy) return;
    const resource = runtime.resource("lab"), lease = resource.capture();
    let operationId: string | undefined;
    setBusy(true); setMessage(null);
    try {
      let receipt = await runtime.command(command, payload, {}, { started: envelope => { operationId = envelope.operationId; }, unconfirmed: () => { if (lease.isCurrent()) setMessage("Result not confirmed. Recover the exact original from Original Operations."); } }, undefined, lease);
      // Resolve the same Original Operations record. A poll never submits another command.
      for (let attempt = 0; !receipt && operationId && lease.isCurrent() && attempt < 100; attempt++) {
        const original = originals.snapshot().find(row => row.kind === "run-command" && row.runId === snapshot.runId && row.envelope.operationId === operationId);
        if (!original) break;
        receipt = await originals.resolve(original);
        if (receipt?.outcome.status === "pending") receipt = null;
        if (!receipt) await new Promise<void>(resolve => { const finish = () => { clearTimeout(timer); lease.signal.removeEventListener("abort", finish); resolve(); }, timer = setTimeout(finish, 100); lease.signal.addEventListener("abort", finish, { once: true }); });
      }
      if (!lease.isCurrent()) return;
      if (receipt) setMessage(receipt.outcome.message);
      await runtime.refresh();
    } catch (failure) { if (lease.isCurrent()) setMessage(failure instanceof Error ? failure.message : "Run control could not be confirmed."); }
    finally { if (lease.isCurrent()) setBusy(false); resource.dispose(); }
  }
  return <Dialog title="Run controls" description="Explicit controls for this synthetic run." open={open} onOpenChange={value => { setOpen(value); setConfirmReset(false); }} trigger={<Button variant="secondary" disabled={snapshot.run.status !== "active"}>Run controls</Button>}>
    <div className={styles.controls}>
      <Panel title="Simulation clock" aria-label="Simulation clock"><p>{snapshot.clock.state === "paused" ? "Paused" : "Running"} · {snapshot.clock.speed}× · {snapshot.clock.simulationTime} simulation</p><div className={styles.actions}><Button disabled={!enabled || busy || snapshot.clock.state !== "paused"} onClick={() => void control("resume")}>Resume simulation</Button><Button variant="secondary" disabled={!enabled || busy || snapshot.clock.state === "paused"} onClick={() => void control("pause")}>Pause simulation</Button><Button variant="secondary" disabled={!enabled || busy} onClick={() => void control("step")}>Step next activity</Button></div><FormField id="lab-speed" label="Speed">{props => <Select {...props} value={String(snapshot.clock.speed)} options={[1, 4, 8, 16].map(speed => ({ value: String(speed), label: `${speed}×` }))} disabled={!enabled || busy} onValueChange={speed => void control("setSpeed", { speed: Number(speed) })} />}</FormField></Panel>
      <Panel title="Reset this demo" description="Replace this run with a fresh paused run. Join its replacement explicitly; existing registrations stay with this run.">
        {confirmReset ? <div className={styles.actions}><Button disabled={!enabled || busy} onClick={() => { setConfirmReset(false); void control("reset"); }}>Confirm reset</Button><Button variant="secondary" disabled={busy} onClick={() => setConfirmReset(false)}>Cancel reset</Button></div> : <Button variant="secondary" disabled={!enabled || busy} onClick={() => setConfirmReset(true)}>Reset this demo</Button>}
      </Panel>
      {message && <div role="region" aria-label="Run control feedback"><Notice title="Run control result">{message}</Notice></div>}
      {!frame.workstation && <Notice title="Workstation required">Choose an explicit station before running a control.</Notice>}
    </div>
  </Dialog>;
}
