import { useCallback, useEffect, useRef, useState } from "react";
import { Plane, ScanLine } from "lucide-react";
import { issuedPassSchema, scannerStateSchema, scannerRosterSchema, scannerHistorySchema, scannerRecoverySchema, scannerRecoveryReplySchema, scannerFaultReplySchema,
  type IssuedPass, type ScannerAttempt, type ScannerState } from "@airline/contracts/scanner";
import { RequestError, type Session } from "./api";
import { ScannerHistory, ScannerResult } from "./ScannerFeedback";
import { readerAccessExpired, readerReason, scannerPath, socketPath, useReaderSocket, type Presentation, type ReaderHistory, type ReaderResult, type ReaderRoster } from "./scanner-client";

type Loaded = { issuedPass: IssuedPass | null; rawPayload: string; fault?: string };
export function ScannerEmulator() {
  const query = new URLSearchParams(window.location.search);
  const runId = query.get("runId") ?? "", pairingId = query.get("pairingId") ?? "", token = query.get("token") ?? "";
  const [session, setSession] = useState<Session | null>(null);
  const csrf = useRef("");
  const [state, setState] = useState<ScannerState | null>(null), [roster, setRoster] = useState<ReaderRoster | null>(null);
  const stateRef = useRef(state);
  const [history, setHistory] = useState<ReaderHistory>({ current: [], previousPairings: [] });
  const [loaded, setLoaded] = useState<Loaded | null>(null), [selectedId, setSelected] = useState("");
  const [result, setResult] = useState<ReaderResult | null>(null), [pending, setPending] = useState<Presentation | null>(null);
  const pendingRef = useRef(pending); pendingRef.current = pending;
  const generation = useRef(0), stateVersion = useRef(0), mounted = useRef(true), authorized = useRef(true), pairingActive = useRef<boolean | null>(null);
  const rosterRequest = useRef(0), historyRequest = useRef(0);
  const actor = useRef<string | null>(null);
  const hideNextReply = useRef(false), manualRecoveryScan = useRef<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const pendingKey = `airline-reader-pending-v1:${runId}:${pairingId}`;
  const pointerKey = `airline-reader-recovery-v1:${runId}:${pairingId}`;
  const accepts = (lifetime: number, requireActive = false) => mounted.current && authorized.current && generation.current === lifetime && (!requireActive || pairingActive.current === true);
  const clearAccess = () => {
    generation.current++; authorized.current = false; pairingActive.current = false;
    const original = pendingRef.current;
    if (original) sessionStorage.setItem(pointerKey, JSON.stringify({ pairingId: original.pairingId, scanId: original.scanId, armId: original.armId }));
    sessionStorage.removeItem(pendingKey);
    pendingRef.current = null;
    stateRef.current = null;
    setPending(null); setSession(null); setState(null); setLoaded(null); setSelected(""); setRoster(null);
    setHistory({ current: [], previousPairings: [] }); setResult(null); setBusy(false);
    setError("Reader access expired. Return to an authorized Gate context. Original recovery references remain available there.");
  };
  const failed = (e: unknown, lifetime: number) => {
    if (!mounted.current || lifetime !== generation.current) return;
    if (e instanceof RequestError && [401, 403].includes(e.status)) clearAccess();
    else setError((e as Error).message);
  };
  const request = useCallback(async <T,>(path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`/api/v1${path}`, { credentials: "include", method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(body === undefined ? {} : { "X-CSRF-Token": csrf.current }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new RequestError(data.error?.message ?? data.message ?? "Reader request could not be completed.", response.status);
    return data;
  }, []);
  const remember = (next: Presentation | null) => {
    pendingRef.current = next; setPending(next);
    if (next) {
      sessionStorage.setItem(pendingKey, JSON.stringify(next));
      sessionStorage.setItem(pointerKey, JSON.stringify({ pairingId: next.pairingId, scanId: next.scanId, armId: next.armId }));
    } else { sessionStorage.removeItem(pendingKey); sessionStorage.removeItem(pointerKey); manualRecoveryScan.current = null; }
  };
  const matchesPending = (presentation: Presentation) => {
    const original = pendingRef.current;
    return !!original && original.scanId === presentation.scanId && original.pairingId === presentation.pairingId
      && original.armId === presentation.armId && original.rawPayload === presentation.rawPayload;
  };
  const feedbackIsCurrent = (scanId: string) => (!pendingRef.current || pendingRef.current.scanId === scanId)
    && (!stateRef.current?.unresolvedScanId || stateRef.current.unresolvedScanId === scanId);
  const applyAttempt = (attempt: ScannerAttempt) => {
    if (!feedbackIsCurrent(attempt.scanId) || pendingRef.current && !matchesPending(attempt)) return;
    setResult(attempt);
    if (attempt.status === "boarded" && attempt.scanId === manualRecoveryScan.current) hideNextReply.current = false;
    if (["boarded", "rejected"].includes(attempt.status) && matchesPending(attempt)) remember(null);
  };
  const refreshHistory = useCallback(async () => {
    const lifetime = generation.current, requestId = ++historyRequest.current;
    try {
      const next = scannerHistorySchema.parse(await request(scannerPath(runId, `/pairings/${pairingId}/history`)));
      if (accepts(lifetime) && requestId === historyRequest.current) { setHistory(next); return next; }
    }
    catch (e) { if (requestId === historyRequest.current) failed(e, lifetime); }
  }, [runId, pairingId, request]);
  const refreshRoster = useCallback(async () => {
    if (!pairingActive.current) return;
    const lifetime = generation.current, requestId = ++rosterRequest.current;
    try {
      const next = scannerRosterSchema.parse(await request(scannerPath(runId, `/pairings/${pairingId}/roster`)));
      if (accepts(lifetime, true) && requestId === rosterRequest.current) setRoster(next);
    }
    catch (e) { if (requestId === rosterRequest.current) failed(e, lifetime); }
  }, [runId, pairingId, request]);
  const updateState = (next: ScannerState) => {
    if (!authorized.current || !mounted.current) return;
    const active = next.pairing?.id === pairingId && next.pairing.status === "active";
    if (active && pairingActive.current === false) return;
    if (!active && pairingActive.current !== false) { generation.current++; setBusy(false); }
    stateVersion.current++;
    pairingActive.current = active;
    stateRef.current = next;
    setState(next);
    if (!active) { setLoaded(null); setSelected(""); setRoster(null); }
  };
  useEffect(() => () => { mounted.current = false; generation.current++; }, []);
  useEffect(() => {
    let alive = true;
    const lifetime = generation.current;
    if (!runId || !pairingId || !token) { setError("Open this emulator from a Gate workstation."); return; }
    request<Session>("/session").then(async next => {
      if (!alive || !accepts(lifetime)) return;
      if (!next.memberships.some(m => m.runId === runId)) { clearAccess(); return; }
      actor.current = next.actorId;
      csrf.current = next.csrfToken; setSession(next);
      try {
        const parsed = scannerRecoverySchema.safeParse(JSON.parse(sessionStorage.getItem(pendingKey) ?? "null"));
        const saved = parsed.success && parsed.data.pairingId === pairingId ? parsed.data : null;
        if (saved) {
          setPending(saved); pendingRef.current = saved;
          setResult({ status: "outcome-unknown", scanId: saved.scanId, rawPayload: saved.rawPayload, issuedPass: null, message: "Recover this original presentation before scanning again." });
        }
      } catch { sessionStorage.removeItem(pendingKey); }
      const version = stateVersion.current;
      const nextState = scannerStateSchema.parse(await request(scannerPath(runId, `/state?pairingId=${pairingId}`)));
      if (!alive || !accepts(lifetime)) return;
      if (version === stateVersion.current) updateState(nextState);
      const historyLifetime = generation.current;
      const [, savedHistory] = await Promise.all([refreshRoster(), refreshHistory()]);
      if (!pendingRef.current && savedHistory && accepts(historyLifetime) && alive) {
        const pointer = scannerRecoverySchema.omit({ rawPayload: true }).safeParse(JSON.parse(sessionStorage.getItem(pointerKey) ?? "null"));
        const original = pointer.success && [...savedHistory.current, ...savedHistory.previousPairings].find(scan => scan.scanId === pointer.data.scanId && scan.pairingId === pointer.data.pairingId && scan.armId === pointer.data.armId);
        if (original) {
          setResult(original);
          if (!["boarded", "rejected"].includes(original.status)) remember({ pairingId: original.pairingId, scanId: original.scanId, armId: original.armId, rawPayload: original.rawPayload });
        }
      }
    }).catch(e => { if (alive) failed(e, lifetime); });
    return () => { alive = false; };
  }, [runId, pairingId, token, pendingKey, request, refreshRoster, refreshHistory]);
  const recover = async (presentation: Presentation = pendingRef.current!) => {
    if (!presentation) return;
    setBusy(true); setError("");
    const lifetime = generation.current;
    try {
      const reply = scannerRecoveryReplySchema.parse(await request(scannerPath(runId, "/recover"), presentation));
      if (!accepts(lifetime)) return;
      if (reply.admission === "admitted") {
        applyAttempt(reply.scan);
      } else if (feedbackIsCurrent(presentation.scanId) && (!pendingRef.current || matchesPending(presentation))) {
        setResult({ status: "not-received", scanId: reply.scanId, rawPayload: presentation.rawPayload, issuedPass: null,
          message: "The service fenced the original context. This presentation cannot arrive later. Pair and arm again for a new Scan." });
        if (matchesPending(presentation)) remember(null);
      }
      const version = stateVersion.current;
      const nextState = scannerStateSchema.parse(await request(scannerPath(runId, `/state?pairingId=${pairingId}`)));
      if (!accepts(lifetime)) return;
      if (version === stateVersion.current) updateState(nextState);
      await refreshHistory(); await refreshRoster();
    } catch (e) { failed(e, lifetime); }
    finally { if (accepts(lifetime)) setBusy(false); }
  };
  const verifyAccess = async () => {
    const lifetime = generation.current;
    try {
      const next = await request<Session>("/session");
      if (!accepts(lifetime)) return;
      if (next.actorId !== actor.current || !next.memberships.some(m => m.runId === runId)) { clearAccess(); return; }
      const version = stateVersion.current;
      const nextState = scannerStateSchema.parse(await request(scannerPath(runId, `/state?pairingId=${pairingId}`)));
      if (accepts(lifetime) && version === stateVersion.current) updateState(nextState);
    } catch (e) { failed(e, lifetime); }
  };
  const reconnectSeen = useRef(false);
  const url = session && runId && pairingId && token ? socketPath(runId, new URLSearchParams({ role: "emulator", pairingId, token })) : null;
  const { connection, send } = useReaderSocket(url, frame => {
    if (!authorized.current) return;
    if (frame.type === "error" && readerAccessExpired(frame.error.code)) { clearAccess(); return; }
    if (frame.type === "state") { updateState(frame.state); void refreshRoster(); void refreshHistory(); }
    else if (frame.type === "roster-changed") { void refreshRoster(); void refreshHistory(); }
    else if (frame.type === "scan") {
      applyAttempt(frame.scan);
      void refreshHistory();
    } else if (frame.type === "error") {
      if (frame.scanId && frame.scanId === pendingRef.current?.scanId) {
        setResult({ status: "rejected", scanId: frame.scanId, rawPayload: pendingRef.current.rawPayload, issuedPass: loaded?.issuedPass ?? null,
          code: frame.error.code, message: frame.error.message });
        remember(null);
      } else setError(frame.error.message);
    }
  }, () => {
    void refreshRoster(); void refreshHistory();
    if (reconnectSeen.current && pendingRef.current && pendingRef.current.scanId !== manualRecoveryScan.current) void recover(pendingRef.current);
    reconnectSeen.current = true;
  }, code => { if (code === 1008) clearAccess(); else void verifyAccess(); });
  useEffect(() => {
    if (!pending || result?.status === "outcome-unknown") return;
    const timeout = setTimeout(() => setResult(current => current?.scanId === pending.scanId && !["boarded", "rejected", "not-received"].includes(current.status)
      ? { ...current, status: "outcome-unknown" } : current), connection === "Connected" ? 4000 : 0);
    return () => clearTimeout(timeout);
  }, [pending?.scanId, connection, result?.status]);
  const load = async (passengerLegId: string) => {
    const lifetime = generation.current;
    setBusy(true); setError(""); setSelected(passengerLegId);
    try {
      const issuedPass = issuedPassSchema.parse(await request(scannerPath(runId, `/pairings/${pairingId}/passes/${passengerLegId}`)));
      if (!accepts(lifetime, true)) return;
      setLoaded({ issuedPass, rawPayload: issuedPass.rawPayload });
    } catch (e) { failed(e, lifetime); }
    finally { if (accepts(lifetime)) setBusy(false); }
  };
  const scan = () => {
    if (!loaded || !state?.armId || !state.canScan || connection !== "Connected" || pendingRef.current) return;
    const presentation = { scanId: crypto.randomUUID(), pairingId, armId: state.armId, rawPayload: loaded.rawPayload };
    if (hideNextReply.current) manualRecoveryScan.current = presentation.scanId;
    remember(presentation);
    setResult({ status: "sending", scanId: presentation.scanId, rawPayload: presentation.rawPayload, issuedPass: loaded.issuedPass,
      message: "Sending the loaded document's exact decoded payload. Boarding is not yet confirmed." });
    if (!send(presentation)) {
      remember(null);
      setResult({ status: "not-received", scanId: presentation.scanId, rawPayload: presentation.rawPayload, issuedPass: loaded.issuedPass,
        message: "The reader was disconnected before sending. Reconnect and make a new deliberate Scan." });
    }
  };
  const fault = async (kind: string) => {
    const lifetime = generation.current;
    setBusy(true); setError("");
    try {
      const reply = scannerFaultReplySchema.parse(await request(scannerPath(runId, `/pairings/${pairingId}/faults`),
        { fault: kind, ...(selectedId ? { passengerLegId: selectedId } : {}) }));
      if (!accepts(lifetime, true)) return;
      if ("rawPayload" in reply) setLoaded({ issuedPass: reply.issuedPass, rawPayload: reply.rawPayload, fault: kind });
      else { hideNextReply.current = true; setError("The next committed result will be hidden. Recover that original scan to confirm boarding."); }
    } catch (e) { failed(e, lifetime); }
    finally { if (accepts(lifetime)) setBusy(false); }
  };
  const pairing = state?.pairing ?? roster?.pairing;
  const pass = loaded?.issuedPass;
  const live = roster?.passengers.find(p => p.passengerLegId === pass?.passengerLegId);
  const newer = !!pass && !!live?.currentIssuedReference && live.currentIssuedReference !== pass.issuedReference;
  const facilitator = session?.memberships.some(m => m.runId === runId && m.role === "facilitator");
  const revoked = !state?.pairing || state.pairing.status === "revoked";
  const recoverScan = (attempt: ScannerAttempt) => void recover({ pairingId: attempt.pairingId, scanId: attempt.scanId, armId: attempt.armId, rawPayload: attempt.rawPayload });
  return <div className="reader-app">
    <header className="topbar"><div className="brand"><Plane size={19} /><b>AIRLINE OPS LAB</b><span className="sim-label">SIMULATION</span></div>
      <button onClick={() => window.opener?.focus()}>Return to Gate</button></header>
    <main className="reader-main">
      <div className="reader-page-heading"><div><div className="eyebrow">SYNTHETIC BOARDING DOCUMENTS</div><h1>Gate reader emulator</h1></div><ScanLine size={30} /></div>
      <section className="reader-context" aria-label="Paired reader context">
        <div><strong>{pairing?.flight.displayFlight ?? "Waiting for pairing"}</strong><span>{pairing?.flight.originDate} · {pairing?.flight.departureStation} → {pairing?.flight.arrivalStation} · gate {pairing?.flight.gate}</span></div>
        <div><strong>{connection}</strong><span>{state?.armed ? "Armed" : "Paused"} · {state?.gateOnline ? "Gate online" : "Gate offline"}</span></div>
        <small>Reader {pairing?.readerId ?? "—"} · desk {pairing?.workstationId ?? "—"}</small>
      </section>
      {state?.reason && <p className="notice" role="status">{readerReason(state.reason)}{revoked && " Join a replacement run in Gate after reset."}</p>}
      {error && <p className="notice" role="alert">{error}</p>}
      <div className="reader-grid">
        <section className="sheet reader-roster"><div className="sheet-heading"><h2>Paired flight roster</h2><span>{roster?.passengers.length ?? 0} synthetic travellers</span></div>
          <div className="reader-table-scroll"><table aria-label="Paired flight roster"><thead><tr><th>Traveller</th><th>Live seat</th><th>Check-in</th><th>Boarding</th><th>Issued pass</th></tr></thead><tbody>
            {roster?.passengers.map(person => <tr key={person.passengerLegId} aria-selected={person.passengerLegId === selectedId}>
              <td><strong>{person.passengerName}</strong>{person.holdReason && <small>{person.holdReason}</small>}</td><td>{person.seat ?? "—"}</td>
              <td>{person.accepted ? "Accepted" : "Not accepted"}</td><td>{person.boarded ? "Boarded" : "Not boarded"}</td>
              <td>{person.currentIssuedReference ? <button disabled={busy || revoked} onClick={() => void load(person.passengerLegId)} aria-label={`Load pass for ${person.passengerName}, seat ${person.seat ?? "unassigned"}`}>Load pass</button> : <span>No pass issued</span>}</td>
            </tr>)}
          </tbody></table></div>
        </section>
        <section className="sheet reader-loaded" aria-label="Loaded boarding pass"><div className="sheet-heading"><h2>Loaded boarding pass</h2></div>
          <div className="reader-pass-body">
            {pass ? <>
              <div className="reader-pass-name">{pass.passenger.givenName} {pass.passenger.familyName}</div>
              <dl className="reader-facts">
                <div><dt>Flight</dt><dd>{pass.flight.displayFlight} · {pass.flight.originDate}</dd></div>
                <div><dt>Route</dt><dd>{pass.flight.departureStation} → {pass.flight.arrivalStation}</dd></div>
                <div><dt>Issued seat</dt><dd aria-label="Loaded seat">{pass.seat ?? "—"}</dd></div>
                <div><dt>Issued at</dt><dd>{pass.issuedAt}</dd></div>
                <div><dt>Document revision</dt><dd>{pass.documentRevision}</dd></div>
                <div><dt>Issued pass reference</dt><dd aria-label="Loaded issuance">{pass.issuedReference}</dd></div>
              </dl>
              {pass.barcode ? <img className="reader-barcode" src={pass.barcode.dataUrl} alt="PDF417 for loaded boarding pass" /> : <p className="notice">PDF417 image is unavailable for this issuance.</p>}
              <p className="subtle">{pass.profile} · one synthetic passenger and operating leg</p>
              {live && <p>Live status · {live.accepted ? "Accepted" : "Not accepted"} · {live.boarded ? "Boarded" : "Not boarded"} · seat {live.seat ?? "—"}</p>}
              {newer && <div className="binding-warning"><strong>Newer pass available</strong><p>The loaded issuance and barcode remain unchanged.</p><button disabled={busy || revoked} onClick={() => void load(pass.passengerLegId)}>Load latest</button></div>}
            </> : loaded ? <p>Malformed decoded payload loaded for the next deliberate presentation.</p> : <p className="subtle">Load an existing pass from the roster. Create passes through check-in in the employee workstation.</p>}
            {loaded?.fault && <p className="reader-fault-label">Facilitator sample · {loaded.fault.replaceAll("-", " ")}</p>}
            {loaded && <details><summary>Loaded decoded payload</summary><pre className="reader-payload" aria-label="Loaded decoded payload">{loaded.rawPayload}</pre></details>}
            <button className="primary reader-scan-button" disabled={busy || !loaded || !state?.canScan || connection !== "Connected" || !!pending}
              onClick={scan}><ScanLine size={18} />Scan loaded pass</button>
            {(pending || state?.unresolvedScanId) && <p className="prerequisite">One original scan is unresolved. Inspection and recovery remain available.</p>}
            <ScannerResult result={result} recover={pending ? () => void recover(pending) : undefined} busy={busy} />
          </div>
        </section>
      </div>
      {facilitator && <section className="sheet reader-faults"><details><summary>Faults · facilitator controls</summary><p className="subtle">Load a sample, then make a deliberate Scan. Outdated pass uses an existing superseded issuance.</p><div className="reader-management">
        <button disabled={busy || revoked} onClick={() => void fault("wrong-flight")}>Load wrong-flight pass</button>
        <button disabled={busy || revoked} onClick={() => void fault("outdated-pass")}>Load outdated pass</button>
        <button disabled={busy || revoked} onClick={() => void fault("malformed-payload")}>Load malformed payload</button>
        <button disabled={busy || revoked} onClick={() => void fault("lost-reply")}>Hide next boarding reply</button>
      </div></details></section>}
      <section className="sheet reader-history-sheet"><div className="sheet-heading"><h2>Saved presentations</h2></div><ScannerHistory history={history} recover={recoverScan} busy={busy} /></section>
    </main>
  </div>;
}
