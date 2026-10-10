import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useParams, useSearchParams } from "react-router";
import type { RegisteredWorkstation } from "@airline/operational-client";
import { useModuleContext } from "../../platform/module-context";

export type GateTask = "boarding" | "manifest" | "closeout";

export function useGateContext() {
  const { runtime, workspace } = useModuleContext();
  const [parameters] = useSearchParams(), runId = parameters.get("runId"), passengerLegId = parameters.get("passengerLegId");
  const destination = useParams()["*"], parts = (destination ?? "").split("/");
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const subscribeSelection = useCallback((listener: () => void) => runtime.selection.subscribe(listener), [runtime]);
  const readSelection = useCallback(() => runtime.selection.snapshot(), [runtime]);
  const selection = useSyncExternalStore(subscribeSelection, readSelection);
  const [problem, setProblem] = useState<string | null>(null);
  const [workstation, setWorkstation] = useState<RegisteredWorkstation | null>(null);
  const [observed, setObserved] = useState<{ runId: string; flightId: string; workstationId: string } | null>(null);
  useEffect(() => {
    const resource = runtime.resource("gate"), lease = resource.capture();
    setProblem(null);
    void runtime.refreshRuns().then(async () => {
      if (!lease.isCurrent() || !runId) return;
      const current = runtime.snapshot();
      if (!current.runs.some(run => run.runId === runId)) {
        setProblem("This exact operating run is unavailable in the current workspace."); return;
      }
      if (current.phase !== "ready" || current.view?.snapshot.runId !== runId) await runtime.attach(runId);
    }).catch(failure => {
      if (lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "Gate context could not be confirmed.");
    }).finally(() => resource.dispose());
    return () => resource.dispose();
  }, [runtime, runId]);
  const snapshot = frame.phase === "ready" && frame.view?.snapshot.runId === runId && !problem ? frame.view.snapshot : null;
  const task: GateTask | null = parts[2] === "boarding" || parts[2] === "manifest" || parts[2] === "closeout" ? parts[2] : null;
  const candidateFlight = parts.length === 3 && parts[0] === "flights" && task
    ? snapshot?.state.flights.find(row => row.id === parts[1]) : undefined;
  const requestedLeg = passengerLegId ? snapshot?.state.passengerLegs.find(row => row.id === passengerLegId && row.flightLegId === candidateFlight?.id) : undefined;
  const flight = candidateFlight && (!passengerLegId || requestedLeg) ? candidateFlight : undefined;
  useLayoutEffect(() => {
    if (!snapshot || !flight || snapshot.run.status !== "active") return;
    if (runtime.selection.snapshot().flightId !== flight.id) runtime.selection.selectFlight(snapshot, flight.id, "gate");
    else runtime.selection.setTask("gate");
    if (requestedLeg) runtime.selection.setParty([], requestedLeg.id);
  }, [runtime, snapshot?.runId, flight?.id, requestedLeg?.id]);
  useEffect(() => {
    setWorkstation(null);
    if (!snapshot || !flight || snapshot.run.status !== "active" || frame.context?.runRole === "observer") return;
    const resource = runtime.resource("gate"), lease = resource.capture();
    void runtime.register("gate", flight.departureStation).then(value => {
      if (lease.isCurrent()) setWorkstation(value);
    }).catch(failure => {
      if (lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "Gate registration could not be confirmed.");
    }).finally(() => resource.dispose());
    return () => resource.dispose();
  }, [runtime, snapshot?.runId, snapshot?.run.status, flight?.id, flight?.departureStation, frame.context?.runRole]);
  const legs = snapshot?.state.passengerLegs.filter(leg => leg.flightLegId === flight?.id) ?? [];
  const operatingDesks = snapshot?.state.workstations.filter(desk => desk.mode === "gate" && desk.station === flight?.departureStation) ?? [];
  const observedDesk = operatingDesks.find(desk => observed?.runId === runId && observed.flightId === flight?.id && observed.workstationId === desk.id) ?? operatingDesks[0];
  const observedReader = snapshot?.state.devices.find(device => device.type === "reader" && device.workstationId === observedDesk?.id);
  const selectedWorkstation: RegisteredWorkstation | null = frame.context?.runRole === "observer" ? observedDesk ? { workstationId: observedDesk.id, station: observedDesk.station, mode: "gate", ...(observedReader ? { readerId: observedReader.id } : {}) } : null : workstation;
  function selectObservedDesk(workstationId: string) {
    if (runId && flight && operatingDesks.some(desk => desk.id === workstationId)) setObserved({ runId, flightId: flight.id, workstationId });
  }
  return { runtime, workspace, runId, frame, selection, problem, snapshot, flight, legs, workstation: selectedWorkstation, operatingDesks, selectObservedDesk, task };
}
