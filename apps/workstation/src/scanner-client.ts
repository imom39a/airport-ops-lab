import { useCallback, useEffect, useRef, useState } from "react";
import { scannerServerFrameSchema, scannerStateSchema, scannerHistorySchema, scannerRecoveryReplySchema,
  scannerPairingReplySchema, scannerGateEnrollmentReplySchema,
  type IssuedPass, type ScannerAttempt, type ScannerPairing, type ScannerState, type ScannerHistory, type ScannerRoster, type ScannerServerFrame } from "@airline/contracts/scanner";
import type { Desk } from "./presentation";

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
export const scannerPath = (runId: string, path: string) => `/runs/${encodeURIComponent(runId)}/scanner${path}`;
export const socketPath = (runId: string, query: URLSearchParams) => {
  const url = new URL(`/api/v1${scannerPath(runId, "/socket")}`, window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = query.toString();
  return url.href;
};

export function useReaderSocket(url: string | null, receive: (frame: Frame) => void, onConnect?: () => void) {
  const [connection, setConnection] = useState("Disconnected");
  const socket = useRef<WebSocket | null>(null);
  const callbacks = useRef({ receive, onConnect });
  callbacks.current = { receive, onConnect };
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
  const [history, setHistory] = useState<ReaderHistory>({ current: [], previousPairings: [] });
  const [result, setResult] = useState<ReaderResult | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [enrollmentEpoch, setEnrollmentEpoch] = useState(0);
  const instance = useRef(crypto.randomUUID());
  const enrollment = useRef(false);
  const contextRef = useRef(context); contextRef.current = context;
  const activeRef = useRef(active); activeRef.current = active;
  const runRef = useRef(runId); runRef.current = runId;
  const pairingRef = useRef(state?.pairing?.id); pairingRef.current = state?.pairing?.id;
  const previousPairKey = `airline-reader-pairing-v1:${desk.session?.actorId}:${runId}:${context?.workstationId ?? desk.workstation?.workstationId}`;
  const request = desk.request;
  const refreshHistory = useCallback(async (pairingId = state?.pairing?.id) => {
    pairingId ??= sessionStorage.getItem(previousPairKey) ?? undefined;
    if (!runId || !pairingId) return;
    try {
      const reply = scannerHistorySchema.parse(await request(scannerPath(runId, `/pairings/${pairingId}/history`)));
      if (runRef.current !== runId) return;
      setHistory(pairingRef.current === pairingId ? reply : { current: [], previousPairings: [...reply.current, ...reply.previousPairings] });
    }
    catch (e) { setError((e as Error).message); }
  }, [runId, state?.pairing?.id, previousPairKey, request]);
  const refresh = useCallback(async () => {
    const originalContext = contextRef.current;
    if (!runId || !originalContext) return;
    try {
      const next = scannerStateSchema.parse(await request(scannerPath(runId, `/state?gateContextId=${originalContext.gateContextId}`)));
      if (runRef.current !== runId || contextRef.current?.gateContextId !== originalContext.gateContextId) return;
      setState(next);
      if (next.pairing) { pairingRef.current = next.pairing.id; sessionStorage.setItem(previousPairKey, next.pairing.id); }
      await refreshHistory(next.pairing?.id);
    } catch (e) { setError((e as Error).message); }
  }, [runId, request, refreshHistory, previousPairKey]);
  const pause = useCallback(async () => {
    const current = contextRef.current;
    if (!runId || !current) return;
    // Stop the local arm indication immediately while the service fences admission.
    setState(s => s ? { ...s, armed: false, canScan: false, armId: null } : s);
    try {
      const next = scannerStateSchema.parse(await request(scannerPath(runId, "/pause"), { gateContextId: current.gateContextId }));
      if (runRef.current === runId && contextRef.current?.gateContextId === current.gateContextId) setState(next);
    }
    catch (e) { setError((e as Error).message); }
  }, [runId, request]);
  useEffect(() => {
    setContext(null); setState(null); setResult(null); setHistory({ current: [], previousPairings: [] }); setError("");
    enrollment.current = false;
    return () => {
      const current = contextRef.current;
      if (runId && current) void request(scannerPath(runId, "/close"), { gateContextId: current.gateContextId }).catch(() => {});
    };
  }, [runId, desk.session?.actorId, request]);
  useEffect(() => {
    if (!active || observer || !runId || !desk.session || desk.workstation?.mode !== "gate" || desk.snapshot?.run.status !== "active" || enrollment.current) return;
    if (context?.workstationId === desk.workstation.workstationId) return;
    enrollment.current = true;
    const enrolledRun = runId;
    request<GateContext>(scannerPath(runId, "/gates"), { workstationId: desk.workstation.workstationId, gateInstanceId: instance.current })
      .then(next => scannerGateEnrollmentReplySchema.parse(next))
      .then(next => { if (enrolledRun === runRef.current) { setContext(next); setError(""); } })
      .catch(e => setError(e.message))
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
    if (frame.type === "state") {
      setState(frame.state);
      pairingRef.current = frame.state.pairing?.id;
      if (frame.state.pairing) sessionStorage.setItem(previousPairKey, frame.state.pairing.id);
      void refreshHistory(frame.state.pairing?.id);
      if (frame.state.armed && !activeRef.current) void pause();
    } else if (frame.type === "scan") { setResult(frame.scan); void refreshHistory(frame.scan.pairingId); }
    else if (frame.type === "error") setError(frame.error.message);
  }, () => void refresh());
  useEffect(() => {
    if (!result || !["received", "validating"].includes(result.status)) return;
    const original = result.scanId;
    const timeout = setTimeout(() => setResult(current => current?.scanId === original && ["received", "validating"].includes(current.status)
      ? { ...current, status: "outcome-unknown" } : current), 4000);
    return () => clearTimeout(timeout);
  }, [result?.scanId, result?.status]);
  const manage = async (action: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await action(); } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const launch = (replace: boolean) => {
    if (!context || !runId) return;
    // Open synchronously so normal browser popup protection keeps this user action.
    const tab = window.open("about:blank", "_blank");
    if (!tab) { setError("Allow a new tab for this site, then open the emulator."); return; }
    void manage(async () => {
      try {
        const reply = scannerPairingReplySchema.parse(await request(scannerPath(runId, "/pairings"), { gateContextId: context.gateContextId, flightLegId: flightId, replace }));
        const query = new URLSearchParams({ runId, pairingId: reply.pairing.id, token: reply.emulatorToken });
        tab.location.replace(`/scanner?${query}`);
        await refresh();
      } catch (e) { tab.close(); throw e; }
    });
  };
  const arm = () => void manage(async () => {
    if (!runId || !context || !state?.pairing) return;
    setState(scannerStateSchema.parse(await request(scannerPath(runId, "/arm"), { gateContextId: context.gateContextId, pairingId: state.pairing.id })));
  });
  const recover = (scan: ScannerAttempt) => void manage(async () => {
    const reply = scannerRecoveryReplySchema.parse(await request(scannerPath(scan.runId, "/recover"), { pairingId: scan.pairingId, scanId: scan.scanId, armId: scan.armId, rawPayload: scan.rawPayload }));
    if (reply.admission === "admitted") setResult(reply.scan);
    await refreshHistory();
  });
  const reconnect = () => { instance.current = crypto.randomUUID(); setContext(null); setState(null); setEnrollmentEpoch(value => value + 1); };
  return { state, context, history, result, connection, busy, error, launch, arm, pause, recover, reconnect };
}
export type GateReader = ReturnType<typeof useGateReader>;
