import { captureNaming, namingCaptureKey, namingHeaders, type NamingCapture } from "./client-naming";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  commandEnvelopeSchema,
  type Snapshot,
  type CommandName,
  type Receipt,
  type Role,
  type Workstation,
} from "@airline/contracts";
import type { WorkspaceContext } from "../../../packages/contracts/src/platform";
import type { ConnectedRecord } from "../../../packages/contracts/src/integrations";
import { connectionFreshness } from "./delivery-state";
import {
  applyTransaction,
  installSnapshot,
  mergeReceipt,
  operationEnvelope,
  type ClientView,
  type Envelope,
} from "./client-state";
export type RunContext = WorkspaceContext & {
  workspaceId: string;
  training?: {
    importedFlight: ConnectedRecord;
    syntheticFlightId: string;
    sourceGeneration: number;
    currentExternalFlight: ConnectedRecord | null;
    overlayReady: boolean;
    comparison?: { imported: TrainingFacts; current: TrainingFacts | null; synthetic: TrainingFacts | null };
  };
};
export type TrainingFacts = {
  recordId?: string; observedAt?: string; flightLegId?: string;
  gate: string | null; aircraftId: string | null;
  scheduledDeparture: string | null; scheduledArrival: string | null;
  estimatedDeparture: string | null; estimatedArrival: string | null;
  counts: { booked: number | null; accepted: number | null; boarded: number | null; bagsAccepted?: number; bagsLoaded?: number };
};
export type Session = {
  actorId: string;
  csrfToken: string;
  staff: boolean;
  memberships: { runId: string; role: Role }[];
  workstations?: { workstationId: string; runId: string; mode: Workstation["mode"]; readerId?: string }[];
};
export type RegisteredWorkstation = {
  workstationId: string;
  readerId?: string;
  station: string;
  mode: Workstation["mode"];
};
export type WorkstationReply = {
  workstationId: string;
  readerId?: string;
  workstation: Workstation;
  snapshot: Snapshot;
};
export type JoinReply = { runId: string; role: Role; snapshot: Snapshot };
export type CompletedOperation = { envelope: Envelope; receipt: Receipt };
export type CommandFeedback = {
  started?: (envelope: Envelope) => void;
  unconfirmed?: () => void;
  failed?: (message: string) => void;
};
export type InvitationReply = { token: string; expiresAt: string };
export class RequestError extends Error {
  readonly confirmed = true;
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export function useDesk() {
  const [runContext, setRunContext] = useState<RunContext | null>(null);
  const [session, setSession] = useState<Session | null>(null),
    [view, setView] = useState<ClientView | null>(null),
    [freshness, setFreshness] = useState("Loading"),
    [error, setError] = useState(""),
    [receipt, setReceipt] = useState<Receipt | null>(null),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState<{
      runId: string;
      envelope: Envelope;
      namingContext?: NamingCapture | null;
    } | null>(null);
  const [completedOperation, setCompletedOperation] =
    useState<CompletedOperation | null>(null);
  const [workstation, setWorkstation] = useState<RegisteredWorkstation | null>(
    null,
  );
  const registrations = useRef<Partial<Record<string, RegisteredWorkstation>>>(
    {},
  );
  const registering = useRef<
    Partial<Record<string, Promise<RegisteredWorkstation>>>
  >({});
  const pendingOperation = useRef<{ runId: string; envelope: Envelope; namingContext?: NamingCapture | null } | null>(
    null,
  );
  const catchup = useRef(0);
  const needsSnapshot = useRef(false);
  const current = useRef(view);
  current.current = view;
  const csrf = useRef("");
  const source = useRef<EventSource | null>(null);
  const reconnect = useRef<ReturnType<typeof setTimeout> | null>(null);
  const namingWorkspace = useRef("");
  namingWorkspace.current = runContext?.workspaceId ?? runContext?.id ?? "";
  const captureClient = useCallback((workspaceId?: string) => captureNaming(workspaceId ?? namingWorkspace.current), []);
  const request = useCallback(
    async <T = unknown>(path: string, body?: unknown, captured?: NamingCapture | null): Promise<T> => {
      const workspace = path.match(/^\/platform\/workspaces\/([^/?]+)/)?.[1];
      const naming = captured === undefined ? captureClient(workspace) : captured;
      const r = await fetch("/api/v1" + path, {
        credentials: "include",
        method: body === undefined ? "GET" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(body === undefined ? {} : { "X-CSRF-Token": csrf.current, ...namingHeaders(naming) }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok && !data.outcome)
        throw new RequestError(
          data.message ??
            data.error?.message ??
            (typeof data.error === "string" ? data.error : undefined) ??
            "The request could not be completed. Try again.",
          r.status,
        );
      return data as T;
    },
    [captureClient],
  );
  const install = useCallback((s: Snapshot) => {
    const v = installSnapshot(s);
    current.current = v;
    setView(v);
    localStorage.setItem("airline-run", s.runId);
    needsSnapshot.current = false;
    catchup.current = s.cursor.sequence;
    setFreshness("Current");
  }, []);
  const refresh = useCallback(
    async (runId: string) => {
      setFreshness("Reconnecting");
      try {
        const snapshot = await request<Snapshot>(`/runs/${runId}/snapshot`);
        if (current.current?.snapshot.runId !== runId) return false;
        install(snapshot);
        return true;
      } catch (e) {
        setError(String((e as Error).message));
        setFreshness("Reconnecting");
        return false;
      }
    },
    [install, request],
  );
  useEffect(() => {
    let alive = true;
    request<Session>("/session")
      .then(async (s) => {
        if (!alive) return;
        csrf.current = s.csrfToken;
        setSession(s);
        const saved = localStorage.getItem("airline-run");
        if (saved && s.memberships.some((m) => m.runId === saved)) {
          install(await request<Snapshot>(`/runs/${saved}/snapshot`));
        } else setFreshness("Current");
      })
      .catch((e) => setError(e.message));
    return () => {
      alive = false;
    };
  }, [request, install]);
  const runId = view?.snapshot.runId;
  useEffect(() => {
    setRunContext(null);
    if (!runId) return;
    let alive = true;
    let events: EventSource | undefined;
    let sequence = 0;
    const load = async () => {
      const requested = ++sequence;
      try {
        const context = await request<RunContext>(`/runs/${runId}/context`);
        if (!alive || requested !== sequence) return;
        setRunContext(context);
        return context;
      } catch {
        if (alive) setRunContext(null);
      }
    };
    void load().then((context) => {
      if (!alive || context?.mode !== "training") return;
      events = new EventSource(
        `/api/v1/platform/workspaces/${context.id}/events`,
      );
      events.addEventListener("snapshot", () => void load());
      events.addEventListener("refreshed", () => void load());
      events.onerror = () => {
        if (alive)
          setRunContext((current) =>
            current?.training
              ? {
                  ...current,
                  training: { ...current.training, overlayReady: false },
                }
              : current,
          );
      };
    });
    return () => {
      alive = false;
      events?.close();
    };
  }, [runId, request, session?.actorId]);
  const pendingKey = (run: string) =>
    `airline-pending-v1:${session?.actorId}:${run}`;
  useEffect(() => {
    if (!runId || !session) return;
    const saved = sessionStorage.getItem(
      `airline-pending-v1:${session.actorId}:${runId}`,
    );
    if (!saved) {
      pendingOperation.current = null;
      setUncertain(null);
      return;
    }
    try {
      const envelope = commandEnvelopeSchema.parse(
        JSON.parse(saved),
      ) as Envelope;
      const namingContext = JSON.parse(sessionStorage.getItem(namingCaptureKey(`airline-pending-v1:${session.actorId}:${runId}`)) ?? "null") as NamingCapture | null;
      pendingOperation.current = { runId, envelope, namingContext };
      setUncertain({ runId, envelope, namingContext });
      setError(
        "Result not confirmed. Resolve the original request before trying a new action.",
      );
    } catch {
      pendingOperation.current = null;
      setUncertain(null);
      sessionStorage.removeItem(
        `airline-pending-v1:${session.actorId}:${runId}`,
      );
    }
  }, [runId, session?.actorId]);
  useEffect(() => {
    if (!runId) return;
    let stopped = false;
    let attempt = 0;
    const recover = () => {
      needsSnapshot.current = true;
      setFreshness("Reconnecting");
      refresh(runId).then((success) => {
        if (stopped) return;
        if (success) connect();
        else
          reconnect.current = setTimeout(
            recover,
            Math.min(500 * 2 ** attempt++, 5000),
          );
      });
    };
    const connect = () => {
      if (stopped) return;
      let validatedHead = false;
      setFreshness("Reconnecting");
      const after = current.current?.appliedSequence ?? 0;
      const es = new EventSource(
        `/api/v1/runs/${runId}/events?after=${after}${workstation?.workstationId ? "&workstationId=" + workstation.workstationId : ""}`,
        { withCredentials: true },
      );
      source.current = es;
      es.onopen = () => {
        attempt = 0;
        setFreshness("Reconnecting");
      };
      es.addEventListener("transaction", (raw) => {
        if (stopped || source.current !== es) return;
        try {
          const event = JSON.parse((raw as MessageEvent).data);
          const previous = current.current;
          if (!previous) return;
          const result = applyTransaction(previous, event);
          if (result.resync) {
            es.close();
            setFreshness("Reconnecting");
            recover();
            return;
          }
          current.current = result.view;
          setView(result.view);
          if (validatedHead && result.view.appliedSequence >= catchup.current)
            setFreshness("Current");
          if (event.type === "run.replaced") {
            setFreshness("Run replaced");
            es.close();
          }
        } catch {
          es.close();
          recover();
        }
      });
      es.addEventListener("delivery.status", (raw) => {
        if (stopped || source.current !== es) return;
        try {
          const notice: unknown = JSON.parse((raw as MessageEvent).data);
          if (
            !notice ||
            typeof notice !== "object" ||
            !("schemaVersion" in notice) ||
            notice.schemaVersion !== 1 ||
            !("runId" in notice) ||
            notice.runId !== runId ||
            !("headSequence" in notice) ||
            typeof notice.headSequence !== "number" ||
            !Number.isSafeInteger(notice.headSequence) ||
            notice.headSequence < (current.current?.appliedSequence ?? 0) ||
            !("delayMs" in notice) ||
            (notice.delayMs !== 0 && notice.delayMs !== 5000)
          ) {
            es.close();
            recover();
            return;
          }
          validatedHead = true;
          catchup.current = Math.max(catchup.current, notice.headSequence);
          if (!needsSnapshot.current)
            setFreshness(
              connectionFreshness(
                validatedHead,
                current.current?.appliedSequence ?? 0,
                catchup.current,
              ),
            );
        } catch {
          es.close();
          recover();
        }
      });
      es.addEventListener("resync.required", () => {
        es.close();
        recover();
      });
      es.onerror = () => {
        es.close();
        if (stopped) return;
        setFreshness("Reconnecting");
        reconnect.current = setTimeout(
          connect,
          Math.min(500 * 2 ** attempt++, 5000),
        );
      };
    };
    connect();
    const presence = setInterval(() => {
      if (document.visibilityState === "visible")
        request(`/runs/${runId}/presence`, {}).catch(() => {});
    }, 30000);
    return () => {
      stopped = true;
      source.current?.close();
      if (reconnect.current) clearTimeout(reconnect.current);
      clearInterval(presence);
    };
  }, [runId, workstation?.workstationId, request, refresh]);
  const register = useCallback(
    async (mode: Workstation["mode"], station = "JFK") => {
      if (!current.current) return;
      const run = current.current.snapshot.runId;
      const key = `${run}:${mode}:${station}`;
      if (registrations.current[key]) {
        setWorkstation(registrations.current[key]!);
        return registrations.current[key]!;
      }
      const savedKey = `airline-workstation-v1:${session?.actorId}:${key}`;
      const savedId = sessionStorage.getItem(savedKey);
      const owned = session?.workstations?.find(w => w.workstationId === savedId && w.runId === run && w.mode === mode);
      const saved = current.current.snapshot.state.workstations.find(w => w.id === owned?.workstationId && w.mode === mode && w.station === station);
      if (saved) {
        const ws = { workstationId: saved.id, readerId: owned?.readerId, mode: saved.mode, station: saved.station };
        registrations.current[key] = ws; setWorkstation(ws); return ws;
      }
      if (registering.current[key]) return registering.current[key];
      const pending = request<WorkstationReply>(`/runs/${run}/workstations`, {
        mode,
        station,
      })
        .then((result) => {
          const ws = { ...result, mode, station: result.workstation.station };
          registrations.current[key] = ws;
          sessionStorage.setItem(savedKey, ws.workstationId);
          if (current.current?.snapshot.runId !== run) return ws;
          setWorkstation(ws);
          if (result.snapshot) install(result.snapshot);
          return ws;
        })
        .finally(() => {
          delete registering.current[key];
        });
      registering.current[key] = pending;
      return pending;
    },
    [request, install, session?.actorId, session?.workstations],
  );
  useEffect(() => {
    if (
      runId &&
      !workstation &&
      !!session?.memberships.find((m) => m.runId === runId) &&
      session?.memberships.find((m) => m.runId === runId)?.role !== "observer"
    )
      register(
        "lobby",
        current.current?.snapshot.state.flights[0]?.departureStation ?? "JFK",
      ).catch((e) => setError(e.message));
  }, [runId, workstation, register, session]);
  const absorb = useCallback((r: Receipt) => {
    setReceipt(r);
    const old = current.current;
    if (old) {
      catchup.current = Math.max(catchup.current, r.committedCursor.sequence);
      if (r.committedCursor.sequence > old.appliedSequence)
        setFreshness("Catching up");
      const next = mergeReceipt(old, r);
      current.current = next;
      setView(next);
    }
    if (r.outcome.status === "rejected") setError(r.outcome.message);
    else setError("");
    return r;
  }, []);
  const settle = useCallback(
    async (run: string, envelope: Envelope, namingContext: NamingCapture | null = null) => {
      let r = await request<Receipt>(`/runs/${run}/commands`, envelope, namingContext);
      if (r.outcome?.status === "pending") {
        for (let n = 0; n < 120 && r.outcome.status === "pending"; n++) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          r = await request<Receipt>(
            `/runs/${run}/operations/${envelope.operationId}`,
          );
        }
      }
      if (r.outcome?.status === "pending")
        throw new Error(
          "The original request is still recording. Resolve it before continuing.",
        );
      const receipt = absorb(r);
      setCompletedOperation({ envelope, receipt });
      return receipt;
    },
    [request, absorb],
  );
  const command = useCallback(
    async (
      name: CommandName,
      payload: Record<string, unknown> = {},
      expected: Record<string, number> = {},
      feedback?: CommandFeedback,
    ) => {
      if (pendingOperation.current) {
        setError(
          "Resolve the original request before starting another action.",
        );
        return null;
      }
      if (!current.current || !workstation)
        throw new Error("Open a workstation first.");
      const run = current.current.snapshot.runId;
      const envelope = operationEnvelope(
        name,
        workstation.workstationId,
        payload,
        expected,
      );
      const namingContext = captureClient();
      pendingOperation.current = { runId: run, envelope, namingContext };
      feedback?.started?.(envelope);
      setBusy(true);
      setError("");
      sessionStorage.setItem(pendingKey(run), JSON.stringify(envelope));
      sessionStorage.setItem(namingCaptureKey(pendingKey(run)), JSON.stringify(namingContext));
      try {
        const r = await settle(run, envelope, namingContext);
        sessionStorage.removeItem(pendingKey(run));
        sessionStorage.removeItem(namingCaptureKey(pendingKey(run)));
        pendingOperation.current = null;
        return r;
      } catch (e) {
        if (e instanceof RequestError) {
          sessionStorage.removeItem(pendingKey(run));
          sessionStorage.removeItem(namingCaptureKey(pendingKey(run)));
          pendingOperation.current = null;
          setError((e as Error).message);
          feedback?.failed?.((e as Error).message);
          return null;
        }
        setUncertain({ runId: run, envelope, namingContext });
        feedback?.unconfirmed?.();
        setError(
          "Result not confirmed. Resolve the original request before trying a new action.",
        );
        return null;
      } finally {
        setBusy(false);
      }
    },
    [workstation, settle, session?.actorId, captureClient],
  );
  const resolve = useCallback(async () => {
    if (!uncertain) return;
    setBusy(true);
    try {
      let r: Receipt | null;
      try {
        r = await request<Receipt>(
          `/runs/${uncertain.runId}/operations/${uncertain.envelope.operationId}`,
        );
      } catch {
        r = null;
      }
      if (!r?.outcome || r.outcome.status === "pending")
        r = await settle(uncertain.runId, uncertain.envelope, uncertain.namingContext ?? null);
      else {
        absorb(r);
        setCompletedOperation({ envelope: uncertain.envelope, receipt: r });
      }
      sessionStorage.removeItem(pendingKey(uncertain.runId));
      sessionStorage.removeItem(namingCaptureKey(pendingKey(uncertain.runId)));
      pendingOperation.current = null;
      setUncertain(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [uncertain, request, settle, absorb, session?.actorId]);
  const start = useCallback(
    async (
      preset: string,
      kind = "visitor",
      workspaceId?: string,
      importRecordId?: string,
    ) => {
      setBusy(true);
      try {
        const next = await request<Snapshot>("/runs", {
          preset,
          kind,
          ...(workspaceId ? { workspaceId } : {}),
          ...(importRecordId ? { importRecordId } : {}),
        });
        install(next);
        setWorkstation(null);
        setError("");
        setReceipt(null);
        const s = await request<Session>("/session");
        csrf.current = s.csrfToken;
        setSession(s);
        return next;
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [request, install],
  );
  return {
    session,
    runContext,
    view,
    snapshot: view?.snapshot,
    freshness,
    error,
    setError,
    receipt,
    completedOperation,
    busy,
    uncertain,
    resolve,
    request,
    captureNaming: captureClient,
    start,
    register,
    workstation,
    command,
    install,
    refresh,
    signin: async (password: string) => {
      const s = await request<Session>("/session/staff", { password });
      csrf.current = s.csrfToken;
      setSession(s);
    },
    signout: async () => {
      await request("/session/signout", {});
      source.current?.close();
      registrations.current = {};
      current.current = null;
      pendingOperation.current = null;
      setView(null); setWorkstation(null); setReceipt(null); setCompletedOperation(null); setUncertain(null);
      setError("");
      localStorage.removeItem("airline-run");
      const next = await request<Session>("/session");
      csrf.current = next.csrfToken; setSession(next);
    },
    rejoin: async () => {
      if (!current.current) return;
      const r = await request<JoinReply>(
        `/runs/${current.current.snapshot.runId}/rejoin`,
        {},
      );
      install(r.snapshot);
      setWorkstation(null);
      const s = await request<Session>("/session");
      csrf.current = s.csrfToken;
      setSession(s);
    },
    join: async (token: string) => {
      const r = await request<JoinReply>("/invitations/redeem", { token });
      install(r.snapshot);
      setWorkstation(null);
      const s = await request<Session>("/session");
      csrf.current = s.csrfToken;
      setSession(s);
    },
  };
}
