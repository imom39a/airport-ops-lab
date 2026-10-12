import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { rampWorkSchema, type RampWork } from "@airline/contracts";
import { Button, FormField, Notice, Select } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { RampDependencies, rampResolutionFacts } from "./RampDependencies";
import styles from "./RampDependencies.module.css";
export function RampDependenciesHost() {
  const { runtime, transport } = useModuleContext(), frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot), snapshot = frame.phase === "ready" ? frame.view?.snapshot : undefined;
  const [open, setOpen] = useState(false), [selected, setSelected] = useState(""), [refresh, setRefresh] = useState(0);
  const flight = snapshot?.state.flights.find(row => row.id === selected) ?? (!selected ? snapshot?.state.flights[0] : undefined);
  const key = JSON.stringify([snapshot?.runId, frame.context?.workspaceId, frame.context?.sourceGeneration, frame.context?.visibilityVersion, frame.context?.environment, flight?.id]);
  const currentKey = useRef(key), mutations = useRef(0); currentKey.current = key;
  const [state, setState] = useState<{ key: string; entries: RampWork["entries"]; pending: boolean; problem: string; message: string; busy: string }>({ key: "", entries: [], pending: false, problem: "", message: "", busy: "" });
  const [draft, setDraft] = useState<{ key: string; reasons: Record<string, string> }>({ key: "", reasons: {} });
  const facilitator = frame.context?.runRole === "facilitator";
  useEffect(() => {
    if (!open || !snapshot || !flight || !facilitator) return;
    const resource = runtime.resource("home"), lease = resource.capture(); let active = true;
    setState(old => ({ key, entries: old.key === key ? old.entries : [], pending: true, problem: "", message: old.key === key ? old.message : "", busy: "" }));
    void transport.request({ method: "GET", path: `/runs/${encodeURIComponent(snapshot.runId)}/ramp-work?flightLegId=${encodeURIComponent(flight.id)}`, context: lease, decode: rampWorkSchema.parse }).then(result => {
      if (result.flightLegId !== flight.id) throw Error("Ramp reply belongs to another dated flight.");
      if (active && lease.isCurrent()) setState(old => ({ ...old, key, entries: result.entries, pending: false }));
    }).catch(failure => {
      if (active && lease.isCurrent()) setState({ key, entries: [], pending: false, problem: failure instanceof Error ? failure.message : "Current ramp dependencies could not be read.", message: "", busy: "" });
    }).finally(resource.dispose);
    return () => { active = false; resource.dispose(); };
  }, [runtime, transport, open, key, refresh, facilitator]);
  if (!snapshot || !facilitator) return null;
  if (!open) return <Button variant="secondary" onClick={() => setOpen(true)}>Inspect ramp dependencies</Button>;
  const visible = state.key === key ? state : { entries: [], pending: !!flight, problem: "", message: "", busy: "" }, reasons = draft.key === key ? draft.reasons : {};
  async function resolve(entry: RampWork["entries"][number]) {
    const latest = runtime.snapshot(), current = latest.phase === "ready" ? latest.view?.snapshot : undefined, facts = current && rampResolutionFacts(current, entry), reason = reasons[entry.work.id]?.trim();
    if (!facts || current?.runId !== snapshot?.runId || facts.flight.id !== flight?.id || !reason || visible.pending || visible.busy || latest.context?.runRole !== "facilitator" || latest.connection !== "Current" || !latest.workstation) return;
    const resource = runtime.resource("home"), lease = resource.capture(), attempt = ++mutations.current;
    const currentIntent = () => lease.isCurrent() && currentKey.current === key && mutations.current === attempt;
    setState(old => ({ ...old, key, busy: entry.work.id, message: "" }));
    try {
      const receipt = await runtime.command("resolveRampWork", { flightLegId: facts.flight.id, bagId: facts.bag.id, workId: entry.work.id, attempt: entry.work.attempt, workOperationId: entry.work.operationId, rejectedOperationId: facts.rejected.receipt.operationId, reason }, { flightRevision: facts.flight.revision, bagRevision: facts.bag.revision }, { unconfirmed: () => { if (currentIntent()) setState(old => ({ ...old, message: "Result not confirmed. Recover this exact original in Original operations before another effect." })); } }, undefined, lease);
      if (currentIntent() && receipt) setState(old => ({ ...old, message: receipt.outcome.message }));
      if (currentIntent()) { await runtime.refresh(); if (currentIntent()) setRefresh(value => value + 1); }
    } catch (failure) { if (currentIntent()) setState(old => ({ ...old, message: failure instanceof Error ? failure.message : "Resolution could not be confirmed." })); }
    finally { if (currentIntent()) setState(old => ({ ...old, busy: "" })); resource.dispose(); }
  }
  return <div className={styles.page}><FormField id="ramp-flight" label="Ramp dated flight">{props => <Select {...props} value={flight?.id ?? ""} options={snapshot.state.flights.map(row => ({ value: row.id, label: `${row.displayFlight} · ${row.departureStation} → ${row.arrivalStation} · ${row.departureLocalDate ?? row.originDate}` }))} placeholder="Choose a resident dated flight" onValueChange={setSelected} />}</FormField>{flight ? <RampDependencies snapshot={snapshot} {...visible} reasons={reasons} onRefresh={() => setRefresh(value => value + 1)} onReason={(id, value) => setDraft(old => ({ key, reasons: { ...(old.key === key ? old.reasons : {}), [id]: value } }))} onResolve={entry => void resolve(entry)} /> : <Notice title="Ramp context retired">Choose an exact resident flight. Read retained terminal work in retired flight history.</Notice>}</div>;
}
