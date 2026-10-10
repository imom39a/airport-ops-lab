import type { NamingCapture } from "./client-naming";
import { useEffect, useState } from "react";
import type { Flight, Receipt } from "@airline/contracts";
import { RequestError, type TrainingFacts } from "./api";
import type { Desk } from "./presentation";

type ImportRequest = {
  operationId: string;
  workstationId: string;
  expected: { flightRevision: number };
};
type PendingImport = { request: ImportRequest; receipt?: Receipt; namingContext?: NamingCapture | null };
export function TrainingOverlay({
  desk,
  flight,
  onPending,
}: {
  desk: Desk;
  flight?: Flight;
  onPending: (value: boolean) => void;
}) {
  const training = desk.runContext?.training;
  const key = `airline-import-request-v1:${desk.session?.actorId}:${desk.snapshot?.runId}`;
  const [pending, setPending] = useState<PendingImport | null>(() => {
    try {
      const saved = sessionStorage.getItem(key);
      return saved ? (JSON.parse(saved) as PendingImport) : null;
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unresolved =
    !!pending &&
    (!pending.receipt || pending.receipt.outcome.status === "pending");
  useEffect(() => {
    onPending(unresolved);
    return () => onPending(false);
  }, [unresolved, onPending]);
  useEffect(() => {
    if (pending) sessionStorage.setItem(key, JSON.stringify(pending));
    else sessionStorage.removeItem(key);
  }, [pending, key]);
  if (!training) return null;
  const apply = async () => {
    if (!desk.workstation || !desk.snapshot || !flight || busy || pending)
      return;
    const runId = desk.snapshot.runId;
    const request: ImportRequest = {
      operationId: crypto.randomUUID(),
      workstationId: desk.workstation.workstationId,
      expected: { flightRevision: flight.revision },
    };
    setBusy(true);
    setError("");
    const namingContext = desk.captureNaming();
    setPending({ request, namingContext });
    sessionStorage.setItem(key, JSON.stringify({ request, namingContext }));
    try {
      const receipt = await desk.request<Receipt>(
        `/runs/${runId}/imported-flight/apply`,
        request,
        namingContext,
      );
      setPending({ request, receipt, namingContext });
      await desk.refresh(runId);
    } catch (e) {
      if (e instanceof RequestError && e.status < 500) {
        setPending(null);
        setError(`Imported change refused: ${e.message}`);
      } else
        setError(
          `Result not confirmed. Resolve the original imported-flight request. ${(e as Error).message}`,
        );
    } finally {
      setBusy(false);
    }
  };
  const resolve = async () => {
    if (!pending || !desk.snapshot) return;
    setBusy(true);
    setError("");
    try {
      let receipt: Receipt;
      try {
        receipt = await desk.request<Receipt>(`/runs/${desk.snapshot.runId}/operations/${pending.request.operationId}`);
      } catch (failure) {
        if (!(failure instanceof RequestError && failure.status === 404)) throw failure;
        receipt = await desk.request<Receipt>(`/runs/${desk.snapshot.runId}/imported-flight/apply`, pending.request, pending.namingContext ?? null);
      }
      setPending({ ...pending, receipt });
      await desk.refresh(desk.snapshot.runId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="training-overlay">
      <div>
        <b>Pinned training flight</b>
        <span>
          {String(
            training.importedFlight.data.displayFlight ??
              training.importedFlight.externalId,
          )}{" "}
          · source revision {training.importedFlight.provenance.sourceRevision}{" "}
          · imported generation {training.sourceGeneration}
        </span>
        <span>All passengers, documents, and devices stay synthetic.</span>
      </div>
      {training.comparison && (
        <div className="training-comparison table-scroll">
          <table aria-label="Training flight comparison">
            <thead><tr><th>Flight fact</th><th>Pinned import</th><th>Current source · read only</th><th>Synthetic operation</th></tr></thead>
            <tbody>
              {([ ["Gate", "gate"], ["Aircraft", "aircraftId"], ["Scheduled departure", "scheduledDeparture"], ["Scheduled arrival", "scheduledArrival"], ["Estimated departure", "estimatedDeparture"], ["Estimated arrival", "estimatedArrival"] ] as const).map(([label, field]) => (
                <tr key={field}><th scope="row">{label}</th>{[training.comparison!.imported, training.comparison!.current, training.comparison!.synthetic].map((facts, index) => <td key={index}>{factValue(facts?.[field])}</td>)}</tr>
              ))}
              {([ ["Booked passengers", "booked"], ["Accepted passengers", "accepted"], ["Boarded passengers", "boarded"], ["Accepted bags", "bagsAccepted"], ["Loaded bags", "bagsLoaded"] ] as const).map(([label, field]) => (
                <tr key={field}><th scope="row">{label}</th>{[training.comparison!.imported, training.comparison!.current, training.comparison!.synthetic].map((facts, index) => <td key={index}>{factValue(facts?.counts[field])}</td>)}</tr>
              ))}
            </tbody>
          </table>
          <small>Source counts describe source observations. Synthetic counts come from this training run. Missing source facts stay unavailable.</small>
        </div>
      )}
      <div>
        <b>Current external flight · read only</b>
        <span>
          {training.overlayReady
            ? `Source revision ${training.currentExternalFlight?.provenance.sourceRevision ?? "unavailable"} · observed ${training.currentExternalFlight?.provenance.sourceObservedAt ?? "unavailable"}`
            : "Live overlay unavailable"}
        </span>
        <span>
          Gate{" "}
          {String(training.currentExternalFlight?.data.gate ?? "unavailable")} ·
          synthetic gate {flight?.gate ?? "unavailable"}. Simulation time
          remains independent.
        </span>
        <button
          disabled={
            busy ||
            !!pending ||
            desk.busy ||
            !!desk.uncertain ||
            !desk.workstation ||
            !training.overlayReady ||
            desk.runContext?.role !== "facilitator"
          }
          onClick={apply}
        >
          Apply supported imported flight change
        </button>
        <small>
          Explicitly apply a gate or bounded positive delay at current
          simulation time. Aircraft or layout changes require a new scenario.
        </small>
      </div>
      {pending && (
        <div role="status">
          <b>
            {pending.receipt
              ? pending.receipt.outcome.status === "committed"
                ? "Imported change confirmed"
                : pending.receipt.outcome.status === "rejected"
                  ? "Imported change rejected"
                  : "Imported change pending"
              : "Imported change result unknown"}
          </b>
          <code>{pending.request.operationId}</code>
          <span>
            {pending.receipt?.outcome.message ??
              "Retain the original request until its outcome is known."}
          </span>
          <button disabled={busy} onClick={resolve}>
            Resolve original imported-flight request
          </button>
          {!unresolved && (
            <button onClick={() => setPending(null)}>
              Acknowledge imported change result
            </button>
          )}
        </div>
      )}
      {error && <div role="alert">{error}</div>}
    </div>
  );
}
function factValue(value: TrainingFacts[keyof TrainingFacts] | number | null | undefined) {
  if (value === undefined || value === null) return "Unavailable";
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) ? value.replace("T", " ").replace(/\.\d{3}Z$|Z$/, " UTC") : String(value);
}
