import { useEffect, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";
import { flightArchiveListSchema, flightArchiveSchema, type FlightArchive, type FlightArchiveList } from "@airline/contracts";
import { Button } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { RetiredFlights } from "./RetiredFlights";
export function RetiredFlightsHost() {
  const { runtime, transport } = useModuleContext(), frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const [parameters, setParameters] = useSearchParams(), open = parameters.get("history") === "retired", selected = parameters.get("retiredFlight") ?? "";
  const runId = frame.phase === "ready" ? frame.view?.snapshot.runId : null;
  const key = runId ? JSON.stringify([runId, frame.context?.workspaceId, frame.context?.sourceGeneration, frame.context?.visibilityVersion, frame.context?.runRole, frame.context?.environment]) : "";
  const [refresh, setRefresh] = useState(0), [cursor, setCursor] = useState<FlightArchiveList["nextBefore"]>(null);
  const [state, setState] = useState<{ key: string; listingKey: string; listing: FlightArchiveList | null; detail: FlightArchive | null; pending: boolean; problem: string | null }>({ key: "", listingKey: "", listing: null, detail: null, pending: false, problem: null });
  const listingKey = JSON.stringify([key, cursor]), requestKey = JSON.stringify([listingKey, selected]);
  useEffect(() => { setCursor(null); }, [key]);
  useEffect(() => {
    if (!open || !runId || !key) return;
    const resource = runtime.resource("home"), lease = resource.capture(); let active = true;
    setState(prior => ({ key: requestKey, listingKey, listing: prior.listingKey === listingKey ? prior.listing : null, detail: null, pending: true, problem: null }));
    void (async () => {
      try {
        const query = new URLSearchParams({ limit: "25" });
        if (cursor) { query.set("before", String(cursor.retiredAt)); query.set("beforeFlight", cursor.flightLegId); }
        const listing = await transport.request({ method: "GET", path: `/runs/${encodeURIComponent(runId)}/archives?${query}`, context: lease, decode: flightArchiveListSchema.parse });
        const detail = selected ? await transport.request({ method: "GET", path: `/runs/${encodeURIComponent(runId)}/archives/${encodeURIComponent(selected)}`, context: lease, decode: flightArchiveSchema.parse }) : null;
        if (detail && detail.state.runId !== runId) throw Error("History belongs to another execution.");
        if (active && lease.isCurrent()) setState({ key: requestKey, listingKey, listing, detail, pending: false, problem: null });
      } catch (failure) {
        if (active && lease.isCurrent()) setState({ key: requestKey, listingKey, listing: null, detail: null, pending: false, problem: failure instanceof Error ? failure.message : "Current retired history could not be read." });
      }
    })();
    return () => { active = false; resource.dispose(); };
  }, [runtime, transport, open, runId, key, selected, cursor, refresh]);
  if (!runId || !key) return null;
  if (!open) return <Button variant="secondary" onClick={() => setParameters(old => { const next = new URLSearchParams(old); next.set("history", "retired"); return next; })}>Open retired flight history</Button>;
  const visible = state.key === requestKey ? state : { listing: state.listingKey === listingKey ? state.listing : null, detail: null, pending: true, problem: null };
  // Internal request identity must not become React's component key. A newer
  // detail read preserves the same currently authorized list controls.
  return <RetiredFlights listing={visible.listing} detail={visible.detail} pending={visible.pending} problem={visible.problem} selected={selected} onSelect={id => setParameters(old => { const next = new URLSearchParams(old); next.set("retiredFlight", id); return next; })} onRefresh={() => setRefresh(value => value + 1)} onEarlier={() => { if (state.listing?.nextBefore) setCursor(state.listing.nextBefore); }} />;
}
