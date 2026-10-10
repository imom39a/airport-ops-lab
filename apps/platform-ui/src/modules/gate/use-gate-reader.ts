import { useEffect, useState, useSyncExternalStore } from "react";
import { useBlocker, useHref } from "react-router";
import { useModuleContext } from "../../platform/module-context";
import { GateReaderController, gateReader, forgetGateReader, emptyReaderFrame } from "./reader-controller";

const subscribeEmpty = () => () => {};
const readEmpty = () => emptyReaderFrame;
export function useGateReader(runId: string | null, flightId: string | undefined, workstationId: string | undefined, canOwnReader: boolean, boardingActive: boolean) {
  const { runtime, transport, naming, featureStorage, workspace } = useModuleContext();
  const [reader, setReader] = useState<GateReaderController | null>(null), [reconnect, setReconnect] = useState(0);
  useEffect(() => {
    setReader(null);
    if (!runId || !flightId || !workstationId || !canOwnReader) return;
    const owner = gateReader({ runtime, transport, runId, flightId, workstationId, storage: featureStorage, captureNaming: () => naming.capture() });
    setReader(owner);
    return () => owner.leave();
  }, [runtime, transport, naming, featureStorage, runId, flightId, workstationId, canOwnReader, reconnect]);
  const frame = useSyncExternalStore(reader?.subscribe ?? subscribeEmpty, reader?.snapshot ?? readEmpty);
  useEffect(() => { if (!boardingActive && reader && frame.state?.armed) void reader.pause(); }, [reader, boardingActive, frame.state?.armed]);
  const gatePath = `/workspaces/${encodeURIComponent(workspace.id)}/gate/flights/${encodeURIComponent(flightId ?? "")}/`, gateHref = useHref(gatePath);
  // The predicate receives basename-relative paths; the retained blocked
  // location includes that basename. Resolve it through the owning router.
  const ownsDestination = (location: { pathname: string; search: string }) => (location.pathname.startsWith(gatePath) || location.pathname.startsWith(gateHref)) && new URLSearchParams(location.search).get("runId") === runId;
  const workspacePath = `/workspaces/${encodeURIComponent(workspace.id)}/`, workspaceHref = useHref(workspacePath);
  const retainsRun = (location: { pathname: string; search: string }) => {
    const relative = location.pathname.startsWith(workspacePath) ? location.pathname.slice(workspacePath.length) : location.pathname.startsWith(workspaceHref) ? location.pathname.slice(workspaceHref.length) : "";
    return (relative === "home" || relative.startsWith("gate/") || relative === "passenger-desk" || relative.startsWith("passenger-desk/")) && new URLSearchParams(location.search).get("runId") === runId;
  };
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !!reader && !!frame.enrollment && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search) && (reader.needsPause() || !ownsDestination(nextLocation)));
  const blockedKey = blocker.state === "blocked" ? blocker.location.key : null;
  useEffect(() => {
    if (blocker.state !== "blocked" || !reader) return;
    let cancelled = false;
    void (reader.needsPause() ? reader.pause() : Promise.resolve(true)).then(confirmed => {
      if (cancelled) return;
      if (!confirmed) { blocker.reset(); return; }
      // Home and flight selection retain the paused original pairing in this
      // exact admitted run. Leaving that scope retires it before navigation.
      if (!retainsRun(blocker.location)) reader.close();
      blocker.proceed();
    });
    return () => { cancelled = true; };
  }, [reader, blocker.state, blockedKey]);
  return { reader, frame, reconnect: () => { if (runId && workstationId) forgetGateReader(runtime, runId, workstationId); setReconnect(value => value + 1); } };
}
