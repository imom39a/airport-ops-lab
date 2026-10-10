import { useCallback, useEffect, useRef, useState } from "react";
import { scannerServerFrameSchema, scannerStateSchema, scannerHistorySchema, scannerRecoveryReplySchema,
  scannerPairingReplySchema, scannerGateEnrollmentReplySchema,
  type IssuedPass, type ScannerAttempt, type ScannerPairing, type ScannerState, type ScannerHistory, type ScannerRoster, type ScannerServerFrame } from "@airline/contracts/scanner";
import type { Desk } from "./presentation";
import { RequestError } from "./api";

export type ReaderHistory = ScannerHistory;
export type ReaderRoster = ScannerRoster;
export type Presentation = { pairingId: string; scanId: string; armId: string; rawPayload: string };
export type ReaderResult = {
  status: "sending" | "outcome-unknown" | "not-received" | "rejected";
  scanId: string; rawPayload: string; message: string; code?: string;
  issuedPass: IssuedPass | null;
} | ScannerAttempt;
type GateContext = { gateContextId: string; gateToken: string; workstationId: string; readerId: string };
type Frame = ScannerServerFrame;
export const readerReason = (reason: string | null | undefined) => ({
  GATE_CONTEXT_REVOKED: "This Gate context expired. Connect the reader again, open a fresh emulator, and arm explicitly.",
  PAIRING_REVOKED: "This pairing expired. Open a fresh emulator from Gate.",
  GATE_DISCONNECTED: "Keep the original Gate page connected to accept new scans.",
  PAIRING_REQUIRED: "Open an emulator for this Gate reader.",
  EMULATOR_DISCONNECTED: "The emulator is disconnected. New input is paused.",
  ARM_REQUIRED: "Arm this reader explicitly from the flight's Boarding view.",
  READER_SCAN_UNRESOLVED: "Recover the original scan before presenting another pass.",
} as Record<string, string>)[reason ?? ""] ?? reason;
export const readerAccessExpired = (code: string) => ["SESSION_REQUIRED", "FORBIDDEN", "RUN_SCOPE_REQUIRED", "TENANT_SCOPE_REQUIRED", "WORKSPACE_SCOPE_REQUIRED", "OPERATIONAL_SCOPE_REQUIRED"].includes(code);
export const scannerPath = (runId: string, path: string) => `/runs/${encodeURIComponent(runId)}/scanner${path}`;
export const socketPath = (runId: string, query: URLSearchParams) => {
  const url = new URL(`/api/v1${scannerPath(runId, "/socket")}`, window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = query.toString();
  return url.href;
};

export function useReaderSocket(url: string | null, receive: (frame: Frame) => void, onConnect?: () => void, onDisconnect?: (code: number) => void) {
  const [connection, setConnection] = useState("Disconnected");
  const socket = useRef<WebSocket | null>(null);
  const callbacks = useRef({ receive, onConnect, onDisconnect });
  callbacks.current = { receive, onConnect, onDisconnect };
  useEffect(() => {
    if (!url) { setConnection("Disconnected"); return; }
    let stopped = false, attempt = 0;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      if (stopped) return;
      setConnection(attempt ? "Reconnecting" : "Connecting");
      const ws = new WebSocket(url);
      socket.current = ws;
      ws.onopen = () => {
        if (stopped || socket.current !== ws) { ws.close(); return; }
        attempt = 0; setConnection("Connected"); callbacks.current.onConnect?.();
      };
      ws.onmessage = (event) => {
        if (stopped || socket.current !== ws) return;
        try { callbacks.current.receive(scannerServerFrameSchema.parse(JSON.parse(event.data))); }
        catch { ws.close(); }
      };
      ws.onclose = (event) => {
        if (stopped) return;
        callbacks.current.onDisconnect?.(event.code);
        if (event.code === 1008) { setConnection("Pairing unavailable"); return; }
        setConnection("Reconnecting");
        reconnect = setTimeout(connect, Math.min(500 * 2 ** attempt++, 5000));
      };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => { stopped = true; clearTimeout(reconnect); socket.current?.close(); socket.current = null; };
  }, [url]);
  const send = useCallback((presentation: Presentation) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    socket.current.send(JSON.stringify({ type: "scan", scanId: presentation.scanId, armId: presentation.armId, rawPayload: presentation.rawPayload }));
    return true;
  }, []);
  return { connection, send };
}

export function useGateReader(desk: Desk, active: boolean, flightId: string, observer: boolean) {
  const runId = desk.snapshot?.runId;
  const [context, setContext] = useState<GateContext | null>(null);
  const [state, setState] = useState<ScannerState | null>(null);
  const stateRef = useRef(state);
  const [history, setHistory] = useState<ReaderHistory>({ current: [], previousPairings: [] });
  const [result, setResult] = useState<ReaderResult | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [enrollmentEpoch, setEnrollmentEpoch] = useState(0);
  const instance = useRef(crypto.randomUUID());
  const enrollment = useRef(false);
  const contextRef = useRef(context); contextRef.current = context;
  const activeRef = useRef(active); activeRef.current = active;
  const runRef = useRef(runId); runRef.current = runId;
  const generation = useRef(0), stateVersion = useRef(0), authorized = useRef(true);
  const pairingRef = useRef(state?.pairing?.id); pairingRef.current = state?.pairing?.id;
  const historyRequest = useRef(0);
  const previousPairKey = `airline-reader-pairing-v1:${desk.session?.actorId}:${runId}:${context?.workstationId ?? desk.workstation?.workstationId}`;
  const request = desk.request;
  const updateState = (next: ScannerState | null) => { stateRef.current = next; setState(next); };
  const applyAttempt = (attempt: ScannerAttempt) => {
    const unresolved = stateRef.current?.unresolvedScanId;
    if (!unresolved || unresolved === attempt.scanId) setResult(attempt);
  };
  const clearAccess = () => {
    generation.current++; authorized.current = false;
    contextRef.current = null; pairingRef.current = undefined;
    setContext(null); updateState(null); setResult(null); setHistory({ current: [], previousPairings: [] }); setBusy(false);
    setError("Reader access expired. Return to an authorized Gate context.");
  };
  const failed = (e: unknown) => {
    if (e instanceof RequestError && [401, 403].includes(e.status)) clearAccess();
    else setError((e as Error).message);
  };
  const refreshHistory = useCallback(async (pairingId = state?.pairing?.id) => {
    const lifetime = generation.current, originalPairing = pairingRef.current;
    pairingId ??= sessionStorage.getItem(previousPairKey) ?? undefined;
    if (!runId || !pairingId) return;
    const requestId = ++historyRequest.current;
    try {
      const reply = scannerHistorySchema.parse(await request(scannerPath(runId, `/pairings/${pairingId}/history`)));
      if (runRef.current !== runId || lifetime !== generation.current || !authorized.current || originalPairing !== pairingRef.current || requestId !== historyRequest.current) return;
      setHistory(pairingRef.current === pairingId ? reply : { current: [], previousPairings: [...reply.current, ...reply.previousPairings] });
    }
    catch (e) { if (lifetime === generation.current && requestId === historyRequest.current) failed(e); }
  }, [runId, state?.pairing?.id, previousPairKey, request]);
  const refresh = useCallback(async () => {
    const originalContext = contextRef.current;
    const lifetime = generation.current;
    const version = stateVersion.current;
    if (!runId || !originalContext) return;
    try {
      const next = scannerStateSchema.parse(await request(scannerPath(runId, `/state?gateContextId=${originalContext.gateContextId}`)));
      if (runRef.current !== runId || contextRef.current?.gateContextId !== originalContext.gateContextId || lifetime !== generation.current || version !== stateVersion.current || !authorized.current) return;
      stateVersion.current++;
      updateState(next);
      pairingRef.current = next.pairing?.id;
      if (next.pairing) sessionStorage.setItem(previousPairKey, next.pairing.id);
      await refreshHistory(next.pairing?.id);
    } catch (e) { if (lifetime === generation.current) failed(e); }
  }, [runId, request, refreshHistory, previousPairKey]);
  const pause = useCallback(async () => {
    const current = contextRef.current;
    const lifetime = generation.current;
    if (!runId || !current) return true;
    const version = ++stateVersion.current;
    setBusy(true); setError("");
    // Stop the local arm indication immediately while the service fences admission.
    if (stateRef.current) updateState({ ...stateRef.current, armed: false, canScan: false, armId: null });
    try {
      const next = scannerStateSchema.parse(await request(scannerPath(runId, "/pause"), { gateContextId: current.gateContextId }));
      if (runRef.current !== runId || contextRef.current?.gateContextId !== current.gateContextId || lifetime !== generation.current || !authorized.current) return false;
      if (version === stateVersion.current) { stateVersion.current++; updateState(next); }
      return true;
    }
    catch (e) {
      if (lifetime === generation.current) {
        if (e instanceof RequestError && [401, 403].includes(e.status)) failed(e);
        else { setError("Reader pause was not confirmed. Keep Boarding open and try Pause reader again."); void refresh(); }
      }
      return false;
    }
    finally { if (lifetime === generation.current && authorized.current) setBusy(false); }
  }, [runId, request, refresh]);
  useEffect(() => {
    generation.current++; authorized.current = true;
    contextRef.current = null; pairingRef.current = undefined;
    setContext(null); updateState(null); setResult(null); setHistory({ current: [], previousPairings: [] }); setBusy(false); setError("");
    enrollment.current = false;
    return () => {
      generation.current++;
      const current = contextRef.current;
      if (runId && current) void request(scannerPath(runId, "/close"), { gateContextId: current.gateContextId }).catch(() => {});
    };
  }, [runId, desk.session?.actorId, request]);
  useEffect(() => {
    if (!active || observer || !runId || !desk.session || desk.workstation?.mode !== "gate" || desk.snapshot?.run.status !== "active" || enrollment.current) return;
    if (context?.workstationId === desk.workstation.workstationId) return;
    enrollment.current = true;
    const enrolledRun = runId;
    const lifetime = generation.current;
    request<GateContext>(scannerPath(runId, "/gates"), { workstationId: desk.workstation.workstationId, gateInstanceId: instance.current })
      .then(next => scannerGateEnrollmentReplySchema.parse(next))
      .then(next => { if (enrolledRun === runRef.current && lifetime === generation.current) { authorized.current = true; setContext(next); setError(""); } })
      .catch(e => { if (lifetime === generation.current) failed(e); })
      .finally(() => { enrollment.current = false; });
  }, [active, observer, runId, desk.session?.actorId, desk.workstation?.workstationId, desk.workstation?.mode, desk.snapshot?.run.status, context?.workstationId, enrollmentEpoch, request]);
  useEffect(() => {
    if (context && (!active || state?.pairing && state.pairing.flightLegId !== flightId || desk.snapshot?.run.status !== "active")) void pause();
  }, [active, flightId, context?.gateContextId, state?.pairing?.flightLegId, desk.snapshot?.run.status, pause]);
  useEffect(() => {
    if (!runId || !context) return;
    const close = () => {
      void fetch(`/api/v1${scannerPath(runId, "/close")}`, {
        method: "POST", credentials: "include", keepalive: true,
        headers: { "Content-Type": "application/json", "X-CSRF-Token": desk.session?.csrfToken ?? "" },
        body: JSON.stringify({ gateContextId: context.gateContextId }),
      }).catch(() => {});
    };
    window.addEventListener("pagehide", close);
    return () => window.removeEventListener("pagehide", close);
  }, [runId, context?.gateContextId, desk.session?.csrfToken]);
  const url = runId && context ? socketPath(runId, new URLSearchParams({ role: "gate", contextId: context.gateContextId, token: context.gateToken })) : null;
  const { connection } = useReaderSocket(url, frame => {
    if (!authorized.current) return;
    if (frame.type === "error" && readerAccessExpired(frame.error.code)) { clearAccess(); return; }
    if (frame.type === "state") {
      if (frame.state.gateContextId !== contextRef.current?.gateContextId) return;
      stateVersion.current++;
      updateState(frame.state);
      pairingRef.current = frame.state.pairing?.id;
      if (frame.state.pairing) sessionStorage.setItem(previousPairKey, frame.state.pairing.id);
      void refreshHistory(frame.state.pairing?.id);
      if (frame.state.armed && !activeRef.current) void pause();
    } else if (frame.type === "scan" && frame.scan.runId === runRef.current) { applyAttempt(frame.scan); void refreshHistory(frame.scan.pairingId); }
    else if (frame.type === "error") setError(frame.error.message);
  }, () => void refresh(), code => { if (code === 1008) clearAccess(); else void refresh(); });
  useEffect(() => {
    if (!result || !["received", "validating"].includes(result.status)) return;
    const original = result.scanId;
    const timeout = setTimeout(() => setResult(current => current?.scanId === original && ["received", "validating"].includes(current.status)
      ? { ...current, status: "outcome-unknown" } : current), 4000);
    return () => clearTimeout(timeout);
  }, [result?.scanId, result?.status]);
  const manage = async (action: (isCurrent: () => boolean) => Promise<void>) => {
    const lifetime = generation.current, originalContext = contextRef.current;
    const isCurrent = () => lifetime === generation.current && authorized.current && runRef.current === runId && contextRef.current?.gateContextId === originalContext?.gateContextId;
    setBusy(true); setError("");
    try { await action(isCurrent); } catch (e) { if (isCurrent()) failed(e); }
    finally { if (isCurrent()) setBusy(false); }
  };
  const launch = (replace: boolean) => {
    if (!context || !runId) return;
    const lifetime = generation.current;
    // Open synchronously so normal browser popup protection keeps this user action.
    const tab = window.open("about:blank", "_blank");
    if (!tab) { setError("Allow a new tab for this site, then open the emulator."); return; }
    void manage(async () => {
      try {
        const reply = scannerPairingReplySchema.parse(await request(scannerPath(runId, "/pairings"), { gateContextId: context.gateContextId, flightLegId: flightId, replace }));
        if (lifetime !== generation.current || !authorized.current || contextRef.current?.gateContextId !== context.gateContextId) { tab.close(); return; }
        const query = new URLSearchParams({ runId, pairingId: reply.pairing.id, token: reply.emulatorToken });
        tab.location.replace(`/scanner?${query}`);
        await refresh();
      } catch (e) { tab.close(); throw e; }
    });
  };
  const arm = () => void manage(async isCurrent => {
    const current = stateRef.current;
    if (!runId || !context || !current?.pairing || !activeRef.current) return;
    const version = stateVersion.current, pairingId = current.pairing.id, armVersion = current.armVersion;
    const next = scannerStateSchema.parse(await request(scannerPath(runId, "/arm"), { gateContextId: context.gateContextId, pairingId, armVersion }));
    if (isCurrent() && activeRef.current && version === stateVersion.current && pairingRef.current === pairingId) { stateVersion.current++; updateState(next); }
  });
  const recover = (scan: ScannerAttempt) => void manage(async isCurrent => {
    const reply = scannerRecoveryReplySchema.parse(await request(scannerPath(scan.runId, "/recover"), { pairingId: scan.pairingId, scanId: scan.scanId, armId: scan.armId, rawPayload: scan.rawPayload }));
    if (!isCurrent()) return;
    if (reply.admission === "admitted") applyAttempt(reply.scan);
    await refreshHistory();
  });
  const reconnect = () => { generation.current++; authorized.current = true; contextRef.current = null; pairingRef.current = undefined; instance.current = crypto.randomUUID(); setContext(null); updateState(null); setBusy(false); setEnrollmentEpoch(value => value + 1); };
  return { state, context, history, result, connection, busy, error, launch, arm, pause, recover, reconnect };
}
export type GateReader = ReturnType<typeof useGateReader>;
