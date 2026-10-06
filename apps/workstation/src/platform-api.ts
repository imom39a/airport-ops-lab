import type { NamingCapture } from "./client-naming";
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
  ConnectedCommand as SourceEnvelope,
} from "../../../packages/contracts/src/integrations";
import type {
  ConnectedReceipt,
  ConnectedCommand as SourceEnvelope,
  ConnectedRecord as SourceRecord,
} from "../../../packages/contracts/src/integrations";
export type SourceReceipt = ConnectedReceipt & {
  dispatchAdmission?: string; attempts?: number; nextAttemptAt?: string; mappingVersion?: number; policyVersion?: number;
  transitions?: { actorId: string; created: number; status: string; code?: string; attempt: number }[];
};
export type SourceBinding = { capability: string; airline: string; station: string; connectionId: string; namespace?: string; ready?: boolean; available?: boolean; dispatchPaused?: boolean; health?: SourceConnection["health"]; freshness?: { ageMs: number | null; maximumAgeMs: number; stale: boolean } };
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
  bindings?: SourceBinding[];
  owners?: SourceConnection[];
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
  | "bindings"
> & { viewId: string };
export type SourceConnection = {
  id: string;
  profileId: string;
  label: string;
  namespace: string;
  configurationVersion: number;
  mappingVersion: number;
  policyVersion?: number;
  ownedCapabilities?: string[];
  generation: number;
  active: boolean;
  health: {
    state: string;
    code?: string;
    lastSuccessAt?: string;
    upstreamObservedAt?: string;
    synchronizationAgeMs?: number | null; upstreamAgeMs?: number | null; backlog?: number | null;
    ageMs?: number | null; maximumAgeMs?: number; stale?: boolean;
  };
  ingestionPaused: boolean;
  dispatchPaused: boolean;
  ready: boolean;
  observationReady?: boolean;
  observationCoverage?: "complete" | "partial";
  localObservationRevision?: number;
  preparedObservationRevision?: number;
  checkpoint: { epoch: string; cursor: number } | null;
  usage: { requests: number; failures: number };
  capabilities: string[];
  airlines: string[];
  stations: string[];
};
export type SourceComparison = {
  candidateConnectionId: string; activeConnectionId: string | null; ready: boolean;
  activation: {
    mode: "operational" | "observations" | "unavailable";
    eligibleCapabilities: string[];
    observationReady: boolean;
    coverage: "complete" | "partial" | "unknown";
    health: { state: string; code?: string };
    ingestionPaused: boolean;
  };
  identity: { namespaceChanged: boolean; missing: string[]; added: string[] };
  coverage: { active: Record<string, number>; candidate: Record<string, number> };
  scope: { active: { airlines: string[]; stations: string[] } | null; candidate: { airlines: string[]; stations: string[] } };
  mapping: { active: number | null; candidate: number }; policy: { active: number | null; candidate: number };
  capabilities: { active: string[]; candidate: string[] }; currentBindings: SourceBinding[];
  recovery?: { idempotency: string; lookup: boolean };
  reviewFingerprint?: string;
  differences?: { identity: string; fields: string[] }[];
};
export type SourceRetention = { auditEntries: number; diagnosticEntries: number; viewEntries: number; completedOperationDetails: number; operationTransitions: number; callbackEntries: number };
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
  namingContext?: NamingCapture | null;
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
  const hasSelection = useRef(localStorage.getItem(selectionKey) !== null);
  selected.current = workspaceId;
  const refreshSequence = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    const next = await desk.request<PlatformContext>("/platform/context");
    if (sequence !== refreshSequence.current) return next;
    setContext(next);
    if (!next.workspaces.some((w) => w.id === selected.current)) {
      if (selected.current && hasSelection.current) {
        setError("The selected workspace access was withdrawn. Choose an authorized workspace.");
        return next;
      }
      const id = next.workspaces[0]?.id ?? "";
      setWorkspaceId(id);
      localStorage.setItem(selectionKey, id);
    }
    hasSelection.current = true;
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
  const select = useCallback((id: string) => {
    selected.current = id;
    hasSelection.current = true;
    setWorkspaceId(id);
    setError("");
    localStorage.setItem(selectionKey, id);
  }, []);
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
