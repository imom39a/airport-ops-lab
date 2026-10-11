import { useEffect, useState, useSyncExternalStore } from "react";
import type { CommandName, Snapshot } from "@airline/contracts";
import { Button, Dialog, FormField, Input, Notice, Panel, Select } from "@airline/ui";
import { flightWorkLimit } from "@airline/operational-client";
import type { OperatingRuntimeController } from "../../runtime";
import { useModuleContext } from "../../platform/module-context";
import { canControlLabClock, canSubmitLabControl } from "./control-access";
import styles from "./Lab.module.css";

export function RunControls({ runtime, snapshot }: { runtime: OperatingRuntimeController; snapshot: Snapshot }) {
  const { originals, transport } = useModuleContext(), frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const commandOriginals = useSyncExternalStore(originals.subscribe, originals.snapshot), trainingOriginals = useSyncExternalStore(originals.subscribe, originals.trainingSnapshot);
  const [open, setOpen] = useState(false), [confirmReset, setConfirmReset] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState<string | null>(null);
  const [flightId, setFlightId] = useState(""), [milestone, setMilestone] = useState("boarding-open");
  const [gate, setGate] = useState("B18"), [delay, setDelay] = useState("15");
  const [deviceId, setDeviceId] = useState("");
  const [deliveryId, setDeliveryId] = useState("");
  useEffect(() => { setOpen(false); setConfirmReset(false); setBusy(false); setMessage(null); setFlightId(""); setMilestone("boarding-open"); setGate("B18"); setDelay("15"); setDeviceId(""); setDeliveryId(""); }, [snapshot.runId, snapshot.run.status]);
  const facilitator = frame.context?.runRole === "facilitator";
  const autonomous = frame.context?.environment?.lifecycle === "autonomous";
  const unresolved = [...commandOriginals, ...trainingOriginals].some(record => record.workspaceId === frame.context?.workspaceId && record.runId === snapshot.runId && record.state !== "terminal");
  const draftEnabled = snapshot.run.status === "active" && canControlLabClock(transport.realm, frame.context?.runRole) && !!frame.workstation && frame.connection === "Current";
  const enabled = draftEnabled && !unresolved;
  const flight = flightId ? snapshot.state.flights.find(row => row.id === flightId) : snapshot.state.flights.find(row => row.departureStation === frame.workstation?.station);
  const printers = snapshot.state.devices.filter(row => row.type === "passPrinter" || row.type === "bagTagPrinter");
  const printer = deviceId ? printers.find(row => row.id === deviceId) : printers[0];
  const delivery = snapshot.state.workstations.find(row => row.id === (deliveryId || frame.workstation?.workstationId));
  async function control(command: CommandName, payload: Record<string, unknown> = {}, expected: Record<string, number> = {}) {
    if (!enabled || busy || !canSubmitLabControl(transport.realm, frame.context?.runRole, command)) return;
    const resource = runtime.resource("lab"), lease = resource.capture();
    let operationId: string | undefined;
    setBusy(true); setMessage(null);
    try {
      let receipt = await runtime.command(command, payload, expected, { started: envelope => { operationId = envelope.operationId; }, unconfirmed: () => { if (lease.isCurrent()) setMessage("Result not confirmed. Recover the exact original from Original Operations."); } }, undefined, lease);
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
  async function downloadExperiment() {
    if (!enabled || !facilitator || busy) return;
    const resource = runtime.resource("lab"), lease = resource.capture();
    let downloading = false;
    setBusy(true); setMessage(null);
    try {
      const json = await runtime.readRunExperiment(lease);
      if (!json || !lease.isCurrent()) return;
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = "airline-run-export.json"; link.click();
      const timer = setTimeout(resource.dispose, 1000);
      resource.own(() => { clearTimeout(timer); URL.revokeObjectURL(url); }); downloading = true;
      setMessage("Experiment downloaded.");
    } catch (failure) { if (lease.isCurrent()) setMessage(failure instanceof Error ? failure.message : "The experiment could not be downloaded."); }
    finally { if (lease.isCurrent()) setBusy(false); if (!downloading) resource.dispose(); }
  }
  return <Dialog title="Run controls" description="Explicit controls for this synthetic run." open={open} onOpenChange={value => { setOpen(value); setConfirmReset(false); }} trigger={<Button variant="secondary" disabled={snapshot.run.status !== "active"}>Run controls</Button>}>
    <div className={styles.controls}>
      <Panel title="Simulation clock" aria-label="Simulation clock"><p>{snapshot.clock.state === "paused" ? "Paused" : "Running"} · {snapshot.clock.speed}× · {snapshot.clock.simulationTime} simulation</p><div className={styles.actions}><Button disabled={!enabled || busy || snapshot.clock.state !== "paused"} onClick={() => void control("resume")}>Resume simulation</Button><Button variant="secondary" disabled={!enabled || busy || snapshot.clock.state === "paused"} onClick={() => void control("pause")}>Pause simulation</Button>{!autonomous && <Button variant="secondary" disabled={!enabled || busy} onClick={() => void control("step")}>Step next activity</Button>}</div>{autonomous && <Notice title="Shared Operations clock">Shared Operations uses 1×. Pause and resume deliberately. Scenario executions retain step, speed and milestone controls.</Notice>}{!autonomous && <FormField id="lab-speed" label="Speed">{props => <Select {...props} value={String(snapshot.clock.speed)} options={(facilitator ? [1, 4, 8, 16] : [1, 4, 8]).map(speed => ({ value: String(speed), label: `${speed}×` }))} disabled={!enabled || busy} onValueChange={speed => void control("setSpeed", { speed: Number(speed) })} />}</FormField>}</Panel>
      <Panel title="Dated flight" description="Choose the exact departure for a gate change or a Scenario milestone.">
        <FormField id="lab-control-flight" label="Run control flight">{props => <Select {...props} value={flight?.id ?? ""} options={snapshot.state.flights.map(row => ({ value: row.id, label: `${row.displayFlight} · ${row.departureStation} → ${row.arrivalStation} · ${row.departureLocalDate ?? row.originDate}` }))} placeholder="Choose a dated flight" disabled={!enabled || busy} onValueChange={setFlightId} />}</FormField>
        {!autonomous && <><FormField id="lab-milestone" label="Advance to milestone">{props => <Select {...props} value={milestone} options={[{ value: "boarding-open", label: "Boarding opens" }, { value: "check-in-close", label: "Check-in closes" }, { value: "boarding-close", label: "Boarding closes" }, { value: "closeout", label: "Closeout time" }]} disabled={!enabled || busy || !flight} onValueChange={setMilestone} />}</FormField>
        <Button disabled={!enabled || busy || !flight} onClick={() => { if (flight) void control("advance", { flightLegId: flight.id, milestone }); }}>Advance and pause</Button></>}
      </Panel>
      {facilitator && <><Panel title="Gate and delay">
        <form aria-label="Change flight gate and delay" onSubmit={event => { event.preventDefault(); if (flight && !flightWorkLimit(flight)) void control("changeGateAndDelay", { flightLegId: flight.id, gate, delayMinutes: Number(delay) }, { flightRevision: flight.revision }); }}>
          <div className={styles.formGrid}>
            <FormField id="lab-control-gate" label="New gate">{props => <Input {...props} value={gate} required disabled={!draftEnabled || !flight} onChange={event => setGate(event.target.value)} />}</FormField>
            <FormField id="lab-control-delay" label="Delay (minutes)">{props => <Input {...props} type="number" min={1} max={180} required value={delay} disabled={!draftEnabled || !flight} onChange={event => setDelay(event.target.value)} />}</FormField>
          </div>
          {flightWorkLimit(flight) && <p>{flightWorkLimit(flight)}</p>}
          <Button type="submit" disabled={!enabled || busy || !flight || !!flightWorkLimit(flight)}>Change gate and delay</Button>
        </form>
      </Panel>
      <Panel title="Virtual output fault" description="Fail the next output on the selected printer. Passenger acceptance stays separate from virtual output.">
        <FormField id="lab-output-device" label="Output fault device">{props => <Select {...props} value={printer?.id ?? ""} options={printers.map(row => ({ value: row.id, label: `${row.type === "passPrinter" ? "Pass printer" : "Bag tag printer"} · ${row.id}` }))} placeholder="Choose a virtual printer" disabled={!enabled || busy} onValueChange={setDeviceId} />}</FormField>
        <Button disabled={!enabled || busy || !printer} onClick={() => { if (printer) void control("failNextOutput", { deviceId: printer.id }); }}>Fail next virtual output</Button>
      </Panel>
      <Panel title="Delivery diagnostics" description="Exercise recovery for the selected workstation while authority continues to record valid operations.">
        <FormField id="lab-delivery-workstation" label="Delivery test workstation">{props => <Select {...props} value={delivery?.id ?? ""} options={snapshot.state.workstations.map(row => ({ value: row.id, label: `${row.mode === "gate" ? "Gate" : "Lobby"} desk · ${row.id.slice(0, 8)}` }))} placeholder="Choose a current workstation" disabled={!enabled || busy} onValueChange={setDeliveryId} />}</FormField>
        <div className={styles.actions}>
          <Button disabled={!enabled || busy || !delivery} onClick={() => { if (delivery) void control("delayLiveDelivery", { workstationId: delivery.id, delayMs: 5000 }); }}>Delay live delivery 5 seconds</Button>
          <Button variant="secondary" disabled={!enabled || busy || !delivery} onClick={() => { if (delivery) void control("delayLiveDelivery", { workstationId: delivery.id, delayMs: 0 }); }}>Restore normal delivery</Button>
          <Button variant="secondary" disabled={!enabled || busy || !delivery} onClick={() => { if (delivery) void control("loseNextReply", { workstationId: delivery.id }); }}>Lose next successful reply</Button>
          <Button variant="secondary" disabled={!enabled || busy} onClick={() => void control("expireHistory")}>Exercise history recovery</Button>
        </div>
      </Panel>
      <Panel title="Experiment evidence" description="Download the initial and final synthetic state, exact original commands, outcomes, versions and retained client attribution.">
        <Button variant="secondary" disabled={!enabled || busy} onClick={() => void downloadExperiment()}>Download experiment</Button>
      </Panel></>}
      {frame.context?.environment?.lifecycle !== "autonomous" && <Panel title="Reset this demo" description="Replace this run with a fresh paused run. Join its replacement explicitly; existing registrations stay with this run.">
        {confirmReset ? <div className={styles.actions}><Button disabled={!enabled || busy} onClick={() => { setConfirmReset(false); void control("reset"); }}>Confirm reset</Button><Button variant="secondary" disabled={busy} onClick={() => setConfirmReset(false)}>Cancel reset</Button></div> : <Button variant="secondary" disabled={!enabled || busy} onClick={() => setConfirmReset(true)}>Reset this demo</Button>}
      </Panel>}
      {message && <div role="region" aria-label="Run control feedback"><Notice title="Run control result">{message}</Notice></div>}
      {!frame.workstation && <Notice title="Workstation required">Choose an explicit station before running a control.</Notice>}
    </div>
  </Dialog>;
}
