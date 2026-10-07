import { flightWorkLimit } from "@airline/operational-client";
import { useEffect, useRef, useState } from "react";
import type {
  PassengerLeg,
  Flight,
  OperationalState,
  Passenger,
  Reservation,
  Outcome,
  Readiness,
} from "@airline/contracts";
import { boardingFeedback } from "@airline/operational-client";
import { fullName, status, time, relative, badge, type Desk } from "./presentation";
import { ScanLine, ShieldCheck } from "lucide-react";
import { ActionFeedback } from "./TaskTabs";
import { GateReaderControls } from "./GateReaderControls";
import type { GateReader } from "./scanner-client";

type ScanResult = Outcome & {
  operationId: string;
  name: string;
  seat: string | null | undefined;
  at: string;
};
type ReadinessTask = keyof Pick<
  Readiness,
  "gatePrepared" | "aircraftAcknowledged" | "readerAcknowledged"
>;
export function Gate({
  desk,
  flight,
  active,
  disabled,
  observer = false,
  scanner,
  boardingActive,
}: {
  desk: Desk;
  flight: Flight;
  active: PassengerLeg | undefined;
  disabled: boolean;
  observer?: boolean;
  scanner: GateReader;
  boardingActive: boolean;
}) {
  const [token, setToken] = useState(""),
    [last, setLast] = useState<ScanResult | null>(null),
    [scanning, setScanning] = useState(false),
    [attempts, setAttempts] = useState<ScanResult[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const s = desk.snapshot!.state;
  const [observedDeskId, setObservedDesk] = useState("");
  const operatingDesks = s.workstations.filter(
    (w) => w.mode === "gate" && w.station === flight.departureStation,
  );
  const operatingDesk = observer
    ? (operatingDesks.find((w) => w.id === observedDeskId) ?? operatingDesks[0])
    : s.workstations.find((w) => w.id === desk.workstation?.workstationId);
  const reader = s.devices.find((d) =>
    observer
      ? !!operatingDesk &&
        d.type === "reader" &&
        d.workstationId === operatingDesk.id
      : d.id === desk.workstation?.readerId,
  );
  const feedbackKey = `airline-scans-v1:${desk.session?.actorId}:${s.runId}:${flight.id}`;
  const [loadedFeedbackKey, setLoadedFeedbackKey] = useState("");
  useEffect(() => {
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(feedbackKey) ?? "[]",
      ) as ScanResult[];
      setAttempts(saved);
      setLast(saved[0] ?? null);
    } catch {
      setAttempts([]);
      setLast(null);
    }
    setLoadedFeedbackKey(feedbackKey);
  }, [feedbackKey]);
  useEffect(() => {
    if (loadedFeedbackKey === feedbackKey)
      sessionStorage.setItem(feedbackKey, JSON.stringify(attempts));
  }, [attempts, feedbackKey, loadedFeedbackKey]);
  useEffect(() => {
    if (!desk.completedOperation) return;
    const feedback = boardingFeedback(desk.completedOperation, s);
    if (!feedback || feedback.flightLegId !== flight.id) return;
    const result: ScanResult = {
      ...feedback,
      at: time(
        feedback.simulationTime,
        s.stations.find((st) => st.code === flight.departureStation)?.timeZone,
      ),
    };
    setLast(result);
    setAttempts((rows) =>
      [
        result,
        ...rows.filter((row) => row.operationId !== result.operationId),
      ].slice(0, 8),
    );
    if (result.status === "committed")
      setToken((value) =>
        value.trim() === desk.completedOperation!.envelope.payload.token
          ? ""
          : value,
      );
  }, [desk.completedOperation, flight.id]);
  const readiness = s.readiness.find(
    (r) => r.workstationId === operatingDesk?.id && r.flightLegId === flight.id,
  );
  const bound =
    reader?.flightLegId === flight.id && reader?.gate === flight.gate;
  const readyCount = [readiness?.gatePrepared, readiness?.aircraftAcknowledged, readiness?.readerAcknowledged].filter(Boolean).length;
  const ready = bound && readyCount === 3 && flight.readiness.crewReady;
  const now = new Date(desk.snapshot!.clock.simulationTime).getTime();
  const boardingProblem = flightWorkLimit(flight) ?? (flight.mode === "closed" ? "This flight is closed."
    : !bound ? `Bind this desk's reader to ${flight.gate}.`
    : now < new Date(relative(flight, 30)).getTime() ? `Boarding opens at ${time(relative(flight, 30), s.stations.find(st => st.code === flight.departureStation)?.timeZone)}. Advance simulation time from Run controls.`
    : now >= new Date(relative(flight, 5)).getTime() ? "The boarding window has closed. Review departure closeout."
    : !flight.readiness.crewReady ? "Crew readiness is not confirmed. Wait for its next simulation activity or advance time from Run controls."
    : !ready ? "Complete the current gate, aircraft, and reader acknowledgements before starting boarding."
    : "");
  const unconfirmedScan =
    desk.uncertain?.envelope.command === "boardPassenger" &&
    desk.uncertain.envelope.payload.flightLegId === flight.id;
  const readerUnresolved = !!scanner.state?.unresolvedScanId;
  const scan = async () => {
    if (disabled || readerUnresolved || !token.trim() || !reader) return;
    setScanning(true);
    const doc =
      s.boardingDocuments.find((d) => d.token === token.trim()) ??
      s.boardingDocuments.find((d) => d.id === token.trim().split(":").at(-2));
    const leg = s.passengerLegs.find((p) => p.id === doc?.passengerLegId);
    await desk.command(
      "boardPassenger",
      { flightLegId: flight.id, readerId: reader.id, token: token.trim() },
      {
        passengerLegRevision: leg?.revision ?? 1,
        documentRevision: doc?.revision ?? 1,
        readerBindingRevision: reader.bindingRevision ?? 1,
      },
    );
    setScanning(false);
    input.current?.focus();
  };
  return (
    <>
      <div className="sheet-heading">
        <h2>Scan virtual boarding document</h2>
        {badge("Virtual reader")}
      </div>
      <div className="inspector-body" data-ready={ready} data-mode={flight.mode}>
        {observer && (
          <label>
            Operating Gate desk
            <select
              value={operatingDesk?.id ?? ""}
              onChange={(e) => setObservedDesk(e.target.value)}
            >
              {operatingDesks.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.station} Gate desk · {w.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        )}
        {observer && !operatingDesk && (
          <p className="notice">
            No operating Gate desk is registered for this departure station. An
            airport agent must open Gate before reader readiness can be
            observed.
          </p>
        )}
        <div className={"reader-status " + (!bound ? "reader-warning" : "")}>
          <ScanLine size={16} />
          <b>
            {reader
              ? observer
                ? "Observed Gate reader · read only"
                : "Gate reader"
              : observer
                ? "No operating reader"
                : "Registering reader"}
          </b>
          <span>{reader?.gate ?? "Unbound"}</span>
        </div>
        {!bound && !observer && (
          <div className="binding-warning">
            <b>Reader needs binding to {flight.gate}</b>
            <p>This desk keeps its previous binding when the gate changes.</p>
            <button
              disabled={disabled || !reader}
              onClick={() =>
                desk.command(
                  "bindReader",
                  { flightLegId: flight.id, readerId: reader!.id },
                  {
                    readerBindingRevision: reader!.bindingRevision ?? 1,
                    flightRevision: flight.revision,
                  },
                )
              }
            >
              Bind reader to {flight.gate}
            </button>
          </div>
        )}
        <div className="gate-readiness">
        <div className="gate-actions">
          <strong>Gate · {flight.mode}</strong>
        </div>
        <details open={!ready}>
        <summary><span className="readiness-summary-full">Gate readiness · {readyCount} of 3 acknowledged</span><span className="readiness-summary-short" aria-hidden="true">{readyCount}/3 checks</span></summary>
        <p className="subtle">
          Acknowledge this flight, gate, aircraft, and reader context.
        </p>
        {[
          ["gatePrepared", "Gate prepared"],
          [
            "aircraftAcknowledged",
            `Aircraft ${flight.aircraftId} acknowledged`,
          ],
          ["readerAcknowledged", `Reader at ${flight.gate} acknowledged`],
        ].map(([task, title]) => (
          <label className="readiness-task" key={task}>
            <input
              type="checkbox"
              checked={!!readiness?.[task as ReadinessTask]}
              disabled={
                disabled || !bound || !!readiness?.[task as ReadinessTask]
              }
              onChange={() =>
                desk.command(
                  "acknowledgeReadiness",
                  { flightLegId: flight.id, readerId: reader!.id, task },
                  {
                    flightRevision: flight.revision,
                    readerBindingRevision: reader!.bindingRevision ?? 1,
                  },
                )
              }
            />
            <span>{title}</span>
          </label>
        ))}
        <div className="device-line">
          <span>
            <ShieldCheck size={14} /> Fixture crew ready
          </span>
          {badge(flight.readiness.crewReady ? "Ready" : "Review required")}
        </div>
        </details>
        <div className="gate-actions">
          <button
            className="primary"
            disabled={
              disabled ||
              !!boardingProblem ||
              flight.mode === "boarding" ||
              flight.mode === "closed"
            }
            onClick={() =>
              desk.command(
                "startBoarding",
                { flightLegId: flight.id, readerId: reader!.id },
                { flightRevision: flight.revision },
              )
            }
          >
            Start boarding
          </button>
          <button
            disabled={disabled || flight.mode !== "boarding"}
            onClick={() =>
              desk.command(
                "pauseBoarding",
                { flightLegId: flight.id },
                { flightRevision: flight.revision },
              )
            }
          >
            Stop boarding
          </button>
        </div>
        {boardingProblem && <p className="prerequisite" role="status">{boardingProblem}</p>}
        <ActionFeedback desk={desk} commands={["acknowledgeReadiness", "bindReader", "startBoarding", "pauseBoarding"]} targetId={flight.id} showReceipt={desk.receipt?.outcome.status === "rejected"} />
        </div>
        {unconfirmedScan && (
          <div className="scan-result review" role="status" data-operation-id={desk.uncertain?.envelope.operationId}>
            <h3>Boarding result not confirmed</h3>
            <p>Resolve the original request to recover this scan outcome. Keep the original operation; do not submit another scan.</p>
            <button disabled={desk.busy} onClick={desk.resolve}>Resolve original request</button>
          </div>
        )}
        <form
          className="scanner"
          onSubmit={(e) => {
            e.preventDefault();
            scan();
          }}
        >
          <label>
            Scan or paste a SIM token, then press Enter
            <div className="search-main">
              <input
                id="boarding-scanner"
                ref={input}
                aria-label="Scan virtual boarding token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                className="primary"
                disabled={disabled || readerUnresolved || scanning || !token.trim()}
              >
                {scanning ? "Recording" : "Board"}
              </button>
            </div>
          </label>
        </form>
        {!unconfirmedScan && (last || scanning) && (
          <div
            className={
              "scan-result " +
              (scanning ? "pending" : last?.status === "committed" ? "success" : "review")
            }
            role="status"
            data-operation-id={last?.operationId}
          >
            <div className="eyebrow">
              {scanning ? "Recording" : last!.code.replaceAll("_", " ")}
            </div>
            <h3>
              {scanning
                ? "Recording scan"
                : last!.code === "ALREADY_BOARDED"
                  ? "Already boarded"
                  : last!.code === "WRONG_FLIGHT"
                    ? "Wrong flight"
                    : last!.status === "committed"
                      ? "Boarding completed"
                      : "Review required"}
            </h3>
            {!scanning && (
              <>
                <p>{last!.message}</p>
                <strong>
                  {last!.name} · seat {last!.seat ?? "—"}
                </strong>
                {last!.code === "DOCUMENT_OUTDATED" && (
                  <p>Return to Lobby and output the current pass.</p>
                )}
                {last!.code === "ELIGIBILITY_HOLD" && (
                  <p>Resolve the review hold in Lobby before boarding.</p>
                )}
              </>
            )}
          </div>
        )}
        {!observer && <GateReaderControls reader={scanner} active={boardingActive} flightId={flight.id}
          ready={ready && flight.mode === "boarding" && !boardingProblem} />}
        <div className="scan-samples">
          {active && s.boardingDocuments.find(document => document.id === active.boardingDocumentId) && <button className="sample-token" onClick={() => {
            setToken(s.boardingDocuments.find(document => document.id === active.boardingDocumentId)!.token);
            input.current?.focus();
          }}>Load {fullName(s.passengers.find(person => person.id === active.passengerId))} pass</button>}
          <button className="sample-token" onClick={() => {
            const wrong = s.boardingDocuments.find(document => s.passengerLegs.find(leg => leg.id === document.passengerLegId)?.flightLegId !== flight.id);
            if (wrong) { setToken(wrong.token); input.current?.focus(); }
          }}>Load wrong-flight sample</button>
        </div>
        {active && (
          <div className="gate-selected">
            <span className="eyebrow">ACTIVE TRAVELLER</span>
            <strong>
              {fullName(s.passengers.find((p) => p.id === active.passengerId))}
            </strong>
            <span>
              Seat {active.seat ?? "not assigned"} · {status(active)}
            </span>
            <small>
              Bag loading observed ·{" "}
              {
                s.bags.filter((b) => b.passengerLegId === active.id && b.loaded)
                  .length
              }{" "}
              of {s.bags.filter((b) => b.passengerLegId === active.id).length}
            </small>
          </div>
        )}
        <details className="recent-scans">
          <summary>Recent scan attempts · {attempts.length}</summary>
          {attempts.length ? (
            attempts.map((a, i) => (
              <div key={a.operationId} data-operation-id={a.operationId}>
                <small>{a.at}</small>
                <span>{a.name}</span>
                {badge(
                  a.code === "ALREADY_BOARDED"
                    ? "Already boarded"
                    : a.code === "WRONG_FLIGHT"
                      ? "Wrong flight"
                      : a.status === "committed"
                        ? "Completed"
                        : "Review required",
                )}
              </div>
            ))
          ) : (
            <p className="subtle">
              Each attempt keeps its result. Duplicate scans do not add another
              boarding.
            </p>
          )}
        </details>

      </div>
    </>
  );
}
export function Reconcile({
  desk,
  flight,
  disabled,
  select,
}: {
  desk: Desk;
  flight: Flight;
  disabled: boolean;
  select: (id: string) => void;
}) {
  const s = desk.snapshot!.state;
  const legs = s.passengerLegs.filter((p) => p.flightLegId === flight.id),
    pending = legs.filter((p) => p.accepted && !p.boarded),
    bags = s.bags.filter(
      (b) => !b.loaded && legs.some((p) => p.id === b.passengerLegId),
    );
  const reader = s.devices.find((d) => d.id === desk.workstation?.readerId);
  const acknowledgement = s.readiness.find(r => r.workstationId === desk.workstation?.workstationId && r.flightLegId === flight.id);
  const closeoutProblem = flight.mode === "boarding" ? "Stop boarding before closeout."
    : new Date(desk.snapshot!.clock.simulationTime) < new Date(relative(flight, 5)) ? `Closeout is available from ${time(relative(flight, 5), s.stations.find(st => st.code === flight.departureStation)?.timeZone)}.`
    : pending.length || bags.length ? "Review the outstanding travellers and bag loading observations below."
    : !flight.readiness.crewReady ? "Crew readiness is not confirmed. Wait for its next simulation activity or advance time from Run controls."
    : reader?.flightLegId !== flight.id || reader?.gate !== flight.gate || !acknowledgement?.gatePrepared || !acknowledgement.aircraftAcknowledged || !acknowledgement.readerAcknowledged ? "Confirm the current reader binding and Gate readiness before closeout."
    : "";
  return (
    <section className="reconciliation">
      <div className="sheet-heading">
        <h2>Departure reconciliation</h2>
        {badge(
          flight.mode === "closed" ? "Completed" : "Review before closeout",
        )}
      </div>
      <ActionFeedback desk={desk} commands={["closeoutFlight"]} targetId={flight.id} />
      {closeoutProblem && <p className="prerequisite">{closeoutProblem}</p>}
      <div className="reconcile-summary">
        <div>
          <strong>{pending.length}</strong> accepted travellers not boarded
        </div>
        <div>
          <strong>{bags.length}</strong> accepted bags not loaded
        </div>
      </div>
      {pending.length > 0 && (
        <details>
          <summary>Review outstanding accepted travellers</summary>
          <div className="blocker-list">
            {pending.map((p) => (
              <button key={p.id} onClick={() => select(p.id)}>
                {fullName(s.passengers.find((x) => x.id === p.passengerId))} ·{" "}
                {p.seat}
              </button>
            ))}
          </div>
        </details>
      )}
      {bags.length > 0 && (
        <details>
          <summary>Review bags awaiting loading observation</summary>
          <div className="blocker-list">
            {bags.map((b) => (
              <button
                key={b.id}
                onClick={() => {
                  select(b.passengerLegId);

                }}
              >
                Tag {b.licensePlate} ·{" "}
                {fullName(
                  s.passengers.find(
                    (p) =>
                      p.id ===
                      legs.find((l) => l.id === b.passengerLegId)?.passengerId,
                  ),
                )}
              </button>
            ))}
          </div>
        </details>
      )}
      <div className="party-actions">
        <button
          disabled={disabled || !reader || !!closeoutProblem || flight.mode === "closed"}
          className="primary"
          onClick={() =>
            desk.command(
              "closeoutFlight",
              { flightLegId: flight.id, readerId: reader!.id },
              { flightRevision: flight.revision },
            )
          }
        >
          Close out flight
        </button>
        <span>
          Stop boarding, wait until closeout time, and reconcile all accepted
          travellers and bags.
        </span>
      </div>
    </section>
  );
}
