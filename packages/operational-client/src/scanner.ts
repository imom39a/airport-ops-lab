import {
  issuedPassSchema, scannerArmSchema, scannerCloseReplySchema, scannerCloseSchema,
  scannerFaultReplySchema, scannerFaultSchema, scannerGateEnrollmentReplySchema,
  scannerGateEnrollmentSchema, scannerHistorySchema, scannerPairingInputSchema,
  scannerPairingReplySchema, scannerPauseSchema, scannerRecoveryReplySchema,
  scannerRecoverySchema, scannerRosterSchema, scannerScanFrameSchema,
  scannerServerFrameSchema, scannerStateSchema,
  type ScannerServerFrame,
} from "@airline/contracts/scanner";
import type { ClientRealm, ContextLease } from "./context";
import { StaleContextError } from "./context";
import type { OperationalTransport } from "./transport";
import type { NamingCapture } from "./protocol";

export type ScannerPresentation = ReturnType<typeof scannerRecoverySchema.parse>;
export type ScannerEnrollment = ReturnType<typeof scannerGateEnrollmentReplySchema.parse>;
export type ScannerLaunch = { realm: ClientRealm; runId: string; workspaceId: string; pairingId: string; token: string };
export type ScannerSocketGrant = { role: "gate"; contextId: string; token: string } | { role: "emulator"; pairingId: string; token: string };
export type ScannerConnection = "Connecting" | "Connected" | "Reconnecting" | "Disconnected" | "Pairing unavailable";
export type ScannerSocket = { send(presentation: ScannerPresentation): boolean; close(): void };
export type ScannerSocketCallbacks = {
  frame(frame: ScannerServerFrame): void;
  connection(state: ScannerConnection): void;
  disconnected?(code: number): void;
};

/** The launch document declares one realm. A missing realm never selects a cookie. */
export function scannerLaunchURL(launch: ScannerLaunch) {
  return `/app/scanner?${new URLSearchParams(launch)}`;
}
export function readScannerLaunch(query: URLSearchParams): ScannerLaunch {
  const realm = query.get("realm");
  if (realm !== "named" && realm !== "demo") throw Error("Open this reader from an explicitly selected Gate credential realm.");
  const runId = query.get("runId"), workspaceId = query.get("workspaceId"), pairingId = query.get("pairingId"), token = query.get("token");
  if (!runId || !workspaceId || !pairingId || !token) throw Error("Open this reader from Gate with its exact pairing grant.");
  return { realm, runId, workspaceId, pairingId, token };
}

/** HTTP and socket routes share the selected operational transport. */
export function createScannerClient(transport: OperationalTransport) {
  function root(context: ContextLease, runId: string) {
    if (!context.isCurrent()) throw new StaleContextError();
    if (context.context.realm !== transport.realm || context.context.runId !== runId) throw Error("Use the scanner's exact operating run and credential realm.");
    return `/runs/${encodeURIComponent(runId)}/scanner` as const;
  }
  function get<T>(context: ContextLease, runId: string, path: string, decode: (input: unknown) => T) {
    return transport.request({ method: "GET", path: `${root(context, runId)}${path}`, context, decode });
  }
  function post<T>(context: ContextLease, runId: string, path: string, body: unknown, decode: (input: unknown) => T, naming: NamingCapture | null = null, keepalive = false) {
    return transport.request({ method: "POST", path: `${root(context, runId)}${path}`, context, body, decode, naming, ...(keepalive ? { keepalive: true } : {}) });
  }
  const pairPath = (pairingId: string) => `/pairings/${encodeURIComponent(pairingId)}`;
  return {
    realm: transport.realm,
    enroll: (context: ContextLease, runId: string, input: ReturnType<typeof scannerGateEnrollmentSchema.parse>, naming: NamingCapture | null = null) => post(context, runId, "/gates", scannerGateEnrollmentSchema.parse(input), scannerGateEnrollmentReplySchema.parse, naming),
    pair: (context: ContextLease, runId: string, input: ReturnType<typeof scannerPairingInputSchema.parse>, naming: NamingCapture | null = null) => post(context, runId, "/pairings", scannerPairingInputSchema.parse(input), scannerPairingReplySchema.parse, naming),
    state: (context: ContextLease, runId: string, selected: { gateContextId: string } | { pairingId: string }) => get(context, runId, `/state?${new URLSearchParams(selected)}`, scannerStateSchema.parse),
    arm: (context: ContextLease, runId: string, input: ReturnType<typeof scannerArmSchema.parse>, naming: NamingCapture | null = null) => post(context, runId, "/arm", scannerArmSchema.parse(input), scannerStateSchema.parse, naming),
    pause: (context: ContextLease, runId: string, input: ReturnType<typeof scannerPauseSchema.parse>, naming: NamingCapture | null = null) => post(context, runId, "/pause", scannerPauseSchema.parse(input), scannerStateSchema.parse, naming),
    close: (context: ContextLease, runId: string, input: ReturnType<typeof scannerCloseSchema.parse>, naming: NamingCapture | null = null) => post(context, runId, "/close", scannerCloseSchema.parse(input), scannerCloseReplySchema.parse, naming, true),
    roster: (context: ContextLease, runId: string, pairingId: string) => get(context, runId, pairPath(pairingId) + "/roster", scannerRosterSchema.parse),
    pass: (context: ContextLease, runId: string, pairingId: string, passengerLegId: string) => get(context, runId, pairPath(pairingId) + `/passes/${encodeURIComponent(passengerLegId)}`, issuedPassSchema.parse),
    history: (context: ContextLease, runId: string, pairingId: string) => get(context, runId, pairPath(pairingId) + "/history", scannerHistorySchema.parse),
    recover: (context: ContextLease, runId: string, input: ScannerPresentation) => post(context, runId, "/recover", scannerRecoverySchema.parse(input), scannerRecoveryReplySchema.parse),
    fault: (context: ContextLease, runId: string, pairingId: string, input: ReturnType<typeof scannerFaultSchema.parse>) => post(context, runId, pairPath(pairingId) + "/faults", scannerFaultSchema.parse(input), scannerFaultReplySchema.parse),
    socket(context: ContextLease, runId: string, grant: ScannerSocketGrant, callbacks: ScannerSocketCallbacks): ScannerSocket {
      const url = new URL(transport.url(`${root(context, runId)}/socket`), window.location.origin);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.search = new URLSearchParams(grant).toString();
      let stopped = false, attempt = 0, socket: WebSocket | null = null, retry: ReturnType<typeof setTimeout> | undefined;
      const current = () => !stopped && context.isCurrent() && !context.signal.aborted;
      const close = () => { stopped = true; clearTimeout(retry); socket?.close(); socket = null; context.signal.removeEventListener("abort", close); };
      const connect = () => {
        if (!current()) return;
        callbacks.connection(attempt ? "Reconnecting" : "Connecting");
        const peer = new WebSocket(url); socket = peer;
        peer.onopen = () => {
          if (!current() || peer !== socket) { peer.close(); return; }
          attempt = 0; callbacks.connection("Connected");
        };
        peer.onmessage = event => {
          if (!current() || peer !== socket) return;
          let frame: ScannerServerFrame;
          try { frame = scannerServerFrameSchema.parse(JSON.parse(event.data)); }
          catch { peer.close(1008); return; }
          if (frame.type === "state" && (grant.role === "gate" ? frame.state.gateContextId !== grant.contextId : frame.state.pairing?.id !== grant.pairingId)) return;
          callbacks.frame(frame);
        };
        peer.onerror = () => peer.close();
        peer.onclose = event => {
          if (!current() || peer !== socket) return;
          callbacks.disconnected?.(event.code);
          if (!current()) return;
          callbacks.connection(event.code === 1008 ? "Pairing unavailable" : "Reconnecting");
          if (event.code !== 1008) retry = setTimeout(connect, Math.min(500 * 2 ** attempt++, 5000));
        };
      };
      context.signal.addEventListener("abort", close, { once: true });
      connect();
      return {
        close,
        send(presentation) {
          if (!current() || grant.role !== "emulator" || presentation.pairingId !== grant.pairingId || socket?.readyState !== WebSocket.OPEN) return false;
          const frame = scannerScanFrameSchema.parse({ type: "scan", scanId: presentation.scanId, armId: presentation.armId, rawPayload: presentation.rawPayload });
          socket.send(JSON.stringify(frame)); return true;
        },
      };
    },
  };
}
export type ScannerClient = ReturnType<typeof createScannerClient>;

export const scannerAccessExpired = (code: string) => ["SESSION_REQUIRED", "PRODUCT_SESSION_REQUIRED", "PRODUCT_ACCOUNT_DISABLED", "FORBIDDEN", "RUN_SCOPE_REQUIRED", "TENANT_SCOPE_REQUIRED", "WORKSPACE_SCOPE_REQUIRED", "OPERATIONAL_SCOPE_REQUIRED", "MODULE_ACCESS_DENIED"].includes(code);
export const scannerReason = (reason: string | null | undefined) => ({
  GATE_CONTEXT_REVOKED: "This Gate context expired. Return to Gate, pair a fresh reader and arm explicitly.",
  PAIRING_REVOKED: "This pairing expired. Open a fresh reader from Gate.",
  GATE_DISCONNECTED: "Keep the original Gate page connected to accept new scans.",
  PAIRING_REQUIRED: "Open a reader for this Gate context.",
  EMULATOR_DISCONNECTED: "The reader is disconnected. New input is paused.",
  ARM_REQUIRED: "Arm explicitly in the flight's Boarding view.",
  READER_SCAN_UNRESOLVED: "Recover the original scan before presenting another pass.",
} as Record<string, string>)[reason ?? ""] ?? reason;
