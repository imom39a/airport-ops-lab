import { useCallback, useEffect, useRef, useState } from "react";
import type { Desk } from "./presentation";

export type {
  WorkspaceContext as Workspace,
  PlatformContext,
} from "../../../packages/contracts/src/platform";
import type {
  WorkspaceContext as Workspace,
  PlatformContext,
} from "../../../packages/contracts/src/platform";
export type {
  ConnectedRecord as SourceRecord,
  ConnectedReceipt as SourceReceipt,
  ConnectedCommand as SourceEnvelope,
} from "../../../packages/contracts/src/integrations";
import type {
  ConnectedReceipt as SourceReceipt,
  ConnectedCommand as SourceEnvelope,
  ConnectedRecord as SourceRecord,
} from "../../../packages/contracts/src/integrations";
export type SourceSnapshot = {
  workspaceId: string;
  generation: number;
  ready: boolean;
  connectionId: string | null;
  records: SourceRecord[];
  cursor: { generation: number; sequence: number; viewId: string };
  capabilities: string[];
  sourceHealth: SourceConnection["health"];
  ingestionPaused: boolean;
  dispatchPaused: boolean;
};
export type SourceStatus = Pick<
  SourceSnapshot,
  | "workspaceId"
  | "generation"
  | "connectionId"
  | "ready"
  | "sourceHealth"
  | "ingestionPaused"
  | "dispatchPaused"
> & { viewId: string };
export type SourceConnection = {
  id: string;
  profileId: string;
  label: string;
  namespace: string;
  configurationVersion: number;
  mappingVersion: number;
  generation: number;
  active: boolean;
  health: {
    state: string;
    code?: string;
    lastSuccessAt?: string;
    upstreamObservedAt?: string;
  };
  ingestionPaused: boolean;
  dispatchPaused: boolean;
  ready: boolean;
  checkpoint: { epoch: string; cursor: number } | null;
  usage: { requests: number; failures: number };
  capabilities: string[];
  airlines: string[];
  stations: string[];
};
export type SourceCatalog = {
  profiles: {
    id: string;
    label: string;
    protocol: string;
    capabilities: string[];
    airlines: string[];
    stations: string[];
  }[];
  connections: SourceConnection[];
};
export type PendingSource = {
  workspaceId: string;
  viewId?: string;
  scope?: { airline: string; station: string };
  envelope: SourceEnvelope;
  receipt?: SourceReceipt;
};
const selectionKey = "airline-workspace-v1";

export function usePlatform(desk: Desk) {
  const [context, setContext] = useState<PlatformContext | null>(null);
  const [workspaceId, setWorkspaceId] = useState(
    () => localStorage.getItem(selectionKey) ?? "demo-workspace",
  );
  const [error, setError] = useState("");
  const selected = useRef(workspaceId);
  selected.current = workspaceId;
  const refreshSequence = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    const next = await desk.request<PlatformContext>("/platform/context");
    if (sequence !== refreshSequence.current) return next;
    setContext(next);
    if (!next.workspaces.some((w) => w.id === selected.current)) {
      const id = next.workspaces[0]?.id ?? "";
      setWorkspaceId(id);
      localStorage.setItem(selectionKey, id);
    }
    setError("");
    return next;
  }, [desk.request]);
  useEffect(() => {
    if (!desk.session) return;
    let alive = true;
    refresh().catch((e) => {
      if (alive) setError(e.message);
    });
    return () => {
      alive = false;
    };
  }, [desk.session?.actorId, desk.session?.staff, refresh]);
  const select = (id: string) => {
    selected.current = id;
    setWorkspaceId(id);
    localStorage.setItem(selectionKey, id);
  };
  return {
    context,
    workspace: context?.workspaces.find((w) => w.id === workspaceId),
    workspaceId,
    select,
    refresh,
    error,
  };
}
export type Platform = ReturnType<typeof usePlatform>;
