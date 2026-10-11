import { useEffect, useState, useSyncExternalStore } from "react";
import { environmentHealthSchema, type EnvironmentHealth as Health } from "@airline/contracts";
import { useModuleContext } from "../platform/module-context";
import type { OperatingRuntimeController } from "./contracts";
import { EnvironmentHealth } from "./EnvironmentHealth";

/** Exact scoped observations have a separate lifetime from employee drafts. */
export function EnvironmentHealthHost({runtime, moduleId}: {runtime: OperatingRuntimeController; moduleId: "home" | "lab"}) {
  const {transport} = useModuleContext(), frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const environment = frame.context?.environment, runId = frame.view?.snapshot.runId, workspaceId = frame.context?.workspaceId;
  const key = environment && runId ? `${workspaceId}:${environment.id}:${runId}:${environment.bindingGeneration}:${environment.participationVersion}:${frame.context?.sourceGeneration}:${frame.context?.visibilityVersion}:${frame.context?.runRole}` : "";
  const [state, setState] = useState<{key: string; health: Health | null; pending: boolean; problem: string | null}>({key: "", health: null, pending: false, problem: null});
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!environment || !runId || !workspaceId) return;
    const resource = runtime.resource(moduleId), lease = resource.capture();
    let active = true, request = 0, pending = false;
    const current = () => active && lease.isCurrent();
    async function read() {
      if (!current() || pending) return;
      pending = true;
      const attempt = ++request;
      setState(old => ({key, health: old.key === key ? old.health : null, pending: true, problem: null}));
      try {
        const health = await transport.request({method: "GET", path: `/environments/${encodeURIComponent(environment!.id)}/health?${new URLSearchParams({runId: runId!})}`, context: lease, decode: environmentHealthSchema.parse});
        if (!current() || attempt !== request) return;
        if (health.environmentId !== environment!.id || health.runId !== runId || health.workspaceId !== workspaceId || health.bindingGeneration !== environment!.bindingGeneration) throw Error("Health does not match the selected execution.");
        setState({key, health, pending: false, problem: null});
      } catch (failure) {
        if (current() && attempt === request) setState({key, health: null, pending: false, problem: failure instanceof Error ? failure.message : "The exact environment health could not be read."});
      } finally { pending = false; }
    }
    void read();
    const timer = setInterval(() => void read(), 5_000);
    return () => { active = false; ++request; clearInterval(timer); resource.dispose(); };
  }, [key, refresh, runtime, transport, moduleId]);
  if (!key) return null;
  const visible = state.key === key ? state : {health: null, pending: true, problem: null};
  return <EnvironmentHealth {...visible} onRefresh={() => setRefresh(value => value + 1)} />;
}
