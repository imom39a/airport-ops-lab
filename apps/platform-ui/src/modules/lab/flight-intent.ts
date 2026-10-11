import { addFlightInputSchema, flightPreviewReplySchema, type AddFlightInput, type FlightPreviewReply, type Snapshot } from "@airline/contracts";
import type { ContextLease, OperationalTransport } from "@airline/operational-client";
import type { OperatingRuntimeController } from "../../runtime";
import { localDate } from "./presentation";

export type FlightDraft = Omit<AddFlightInput, "durationMinutes"> & { durationMinutes: string };
export type FlightIntentState = {
  draft: FlightDraft;
  revision: number;
  pending: boolean;
  committing: boolean;
  preview: FlightPreviewReply | null;
  problem: string | null;
  message: string | null;
};
type Resource = ReturnType<OperatingRuntimeController["resource"]>;
const intents = new WeakMap<OperatingRuntimeController, Map<string, FlightIntent>>();
const fieldLabels: Record<keyof AddFlightInput, string> = {
  operatingCarrier: "operating carrier", flightNumber: "flight number", departureStation: "origin station", arrivalStation: "destination station", departureLocalDate: "local departure date", departureLocalTime: "local departure time", durationMinutes: "duration", gate: "gate", layoutId: "aircraft layout", profile: "manifest profile",
};

/** The draft belongs to the admitted run. A preview belongs to one current read resource. */
export class FlightIntent {
  private state: FlightIntentState;
  private listeners = new Set<() => void>();
  private previewResource: Resource | null = null;
  private commitResource: Resource | null = null;
  private attempt = 0;
  private closed = false;

  constructor(private readonly runtime: OperatingRuntimeController, private readonly runId: string, snapshot: Snapshot, station: string | undefined) {
    const origin = snapshot.state.stations.find(row => row.code === station) ?? snapshot.state.stations[0];
    this.state = {
      draft: { operatingCarrier: runtime.snapshot().context?.airlines.find(carrier => carrier !== "*") ?? snapshot.state.flights[0]?.operatingCarrier ?? "LAB", flightNumber: "410", departureStation: origin?.code ?? "", arrivalStation: snapshot.state.stations.find(row => row.code !== origin?.code)?.code ?? "", departureLocalDate: localDate(snapshot.clock.simulationTime, origin?.timeZone ?? "UTC"), departureLocalTime: "15:00", durationMinutes: "75", gate: "B20", layoutId: snapshot.state.layouts[0]?.id ?? "", profile: "small" },
      revision: 0, pending: false, committing: false, preview: null, problem: null, message: null,
    };
  }

  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<FlightIntentState>) {
    if (this.closed) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  update(patch: Partial<FlightDraft>) {
    if (this.closed || Object.entries(patch).every(([key, value]) => this.state.draft[key as keyof FlightDraft] === value)) return;
    this.publish({ draft: { ...this.state.draft, ...patch }, revision: this.state.revision + 1, preview: null, problem: null });
    // A same-context input edit does not cancel the real response. Its revision prevents installation.
    if (!this.state.pending) this.dropPreview();
  }

  private dropPreview() {
    const resource = this.previewResource;
    this.previewResource = null;
    resource?.dispose();
    this.publish({ preview: null });
  }

  retirePreview() {
    ++this.attempt;
    this.dropPreview();
    const commit = this.commitResource;
    this.commitResource = null;
    commit?.dispose();
    this.publish({ pending: false, committing: false, problem: null });
  }

  async preview(transport: OperationalTransport) {
    if (this.closed || this.state.pending || this.state.committing) return;
    const parsed = addFlightInputSchema.safeParse({ ...this.state.draft, durationMinutes: Number(this.state.draft.durationMinutes) });
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map(issue => fieldLabels[issue.path[0] as keyof AddFlightInput]).filter(Boolean))];
      this.publish({ problem: `Check ${fields.join(", ")} before requesting an exact preview.` });
      return;
    }
    this.dropPreview();
    const resource = this.runtime.resource("lab"), lease = resource.capture(), revision = this.state.revision, attempt = ++this.attempt;
    this.previewResource = resource;
    resource.own(() => {
      if (this.previewResource !== resource) return;
      this.previewResource = null;
      this.publish({ pending: false, preview: null });
    });
    this.publish({ pending: true, problem: null, message: null });
    try {
      const preview = await transport.request({ method: "POST", path: `/lab/runs/${encodeURIComponent(this.runId)}/flights/preview`, body: parsed.data, context: lease, naming: null, decode: flightPreviewReplySchema.parse });
      if (!lease.isCurrent() || this.closed || attempt !== this.attempt) return;
      if (revision === this.state.revision) this.publish({ preview });
      else this.dropPreview();
    } catch (failure) {
      if (lease.isCurrent() && attempt === this.attempt && revision === this.state.revision) this.publish({ problem: failure instanceof Error ? failure.message : "The exact preview could not be confirmed." });
      if (this.previewResource === resource) this.dropPreview();
    } finally {
      if (attempt === this.attempt) this.publish({ pending: false });
    }
  }

  async commit() {
    const preview = this.state.preview, previewLease = this.previewResource?.capture();
    if (this.closed || !preview || !previewLease?.isCurrent() || this.state.pending || this.state.committing) return;
    const resource = this.runtime.resource("lab"), lease = resource.capture(), revision = this.state.revision;
    const preparation: ContextLease = { ...previewLease, isCurrent: () => previewLease.isCurrent() && lease.isCurrent() && revision === this.state.revision && this.state.preview === preview };
    this.commitResource = resource;
    resource.own(() => { if (this.commitResource === resource) { this.commitResource = null; this.publish({ committing: false }); } });
    this.publish({ committing: true, problem: null, message: null });
    try {
      const receipt = await this.runtime.command("addFlight", { previewId: preview.id }, {}, {
        unconfirmed: () => { if (lease.isCurrent()) this.publish({ message: "Result not confirmed. Resolve the exact original from Original Operations." }); },
        failed: message => { if (lease.isCurrent()) this.publish({ message }); },
      }, undefined, preparation);
      if (!lease.isCurrent()) return;
      if (receipt) this.publish({ message: receipt.outcome.message });
      if (this.state.preview === preview) this.dropPreview();
      await this.runtime.refresh();
    } catch (failure) {
      if (lease.isCurrent()) this.publish({ problem: failure instanceof Error ? failure.message : "Add Flight could not be confirmed." });
    } finally {
      if (this.commitResource === resource) { this.commitResource = null; this.publish({ committing: false }); }
      resource.dispose();
    }
  }

  dispose() {
    this.retirePreview();
    this.closed = true;
    this.listeners.clear();
  }
}

export function flightIntent(runtime: OperatingRuntimeController, snapshot: Snapshot, station?: string) {
  let runs = intents.get(runtime);
  if (!runs) { runs = new Map(); intents.set(runtime, runs); }
  let intent = runs.get(snapshot.runId);
  if (!intent) {
    intent = new FlightIntent(runtime, snapshot.runId, snapshot, station);
    runs.set(snapshot.runId, intent);
    const owned = intent, runIntents = runs;
    runtime.ownModuleState("lab", () => { owned.dispose(); if (runIntents.get(snapshot.runId) === owned) runIntents.delete(snapshot.runId); });
  }
  return intent;
}
