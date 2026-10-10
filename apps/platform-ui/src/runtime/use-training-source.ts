import { useEffect, useMemo, useRef } from "react";
import { useModuleContext } from "../platform/module-context";
import { TrainingSource } from "./training-source";

export function useTrainingSource(enabled: boolean) {
  const { workspace, transport, operations, contextKey, refreshAccess } = useModuleContext();
  const refresh = useRef(refreshAccess); refresh.current = refreshAccess;
  const source = useMemo(() => new TrainingSource({ workspaceId: workspace.id, transport, capture: () => operations.capture(), refreshAccess: () => refresh.current() }), [workspace.id, transport, operations, contextKey, enabled]);
  useEffect(() => { if (enabled) void source.start(); return () => source.dispose(); }, [source, enabled]);
  return source;
}
