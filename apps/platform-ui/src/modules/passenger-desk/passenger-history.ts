import { operationalHistorySchema } from "@airline/contracts";
import { appendHistory, refreshHistory, HistoryLifetime, RequestError, type ContextLease, type HistoryPage, type OperationalTransport } from "@airline/operational-client";
import type { OperatingRuntimeController } from "../../runtime";

interface HistoryState {
  page: HistoryPage;
  loaded: boolean;
  latestLoading: boolean;
  olderLoading: boolean;
  latestError: string | null;
  olderError: string | null;
  scroll: { top: number; left: number };
}
const empty = (): HistoryState => ({ page: { entries: [] }, loaded: false, latestLoading: false, olderLoading: false, latestError: null, olderError: null, scroll: { top: 0, left: 0 } });
type Resource = ReturnType<OperatingRuntimeController["resource"]>;
interface HistoryRead {
  lifetime: HistoryLifetime;
  resource: Resource;
  lease: ContextLease;
  latest: number;
  older: number;
}

/** Task reads retire on departure. The authorized scope keeps its page and scroll. */
export class PassengerHistory {
  private state = empty();
  private listeners = new Set<() => void>();
  private read: HistoryRead | null = null;
  private closed = false;
  private releaseOwner = () => {};
  private releaseSelection = () => {};
  constructor(private runtime: OperatingRuntimeController, private transport: OperationalTransport, readonly runId: string, readonly reservationId: string, readonly flightId: string) {
    this.releaseSelection = runtime.selection.subscribe(() => {
      const selected = runtime.selection.snapshot();
      if (selected.reservationId !== reservationId || selected.flightId !== flightId) this.close();
    });
    this.releaseOwner = runtime.ownModuleState("passenger-desk", () => this.close());
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  isClosed() { return this.closed; }
  private publish(patch: Partial<HistoryState>) {
    if (this.closed) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  scroll(top: number, left: number) { this.publish({ scroll: { top, left } }); }
  private current(read: HistoryRead) { return !this.closed && read.lifetime.accepts(this.read?.lifetime ?? null) && read.lease.isCurrent(); }
  private end(read: HistoryRead) {
    read.lifetime.close(); read.resource.dispose();
    if (this.read !== read) return;
    this.read = null;
    this.publish({ latestLoading: false, olderLoading: false, latestError: null, olderError: null });
  }
  open() {
    if (this.closed) throw Error("This reservation History context has retired.");
    if (this.read) this.end(this.read);
    const resource = this.runtime.resource("passenger-desk"), read: HistoryRead = { lifetime: new HistoryLifetime(JSON.stringify([this.runId, this.reservationId, this.flightId])), resource, lease: resource.capture(), latest: 0, older: 0 };
    this.read = read; resource.own(() => this.end(read));
    return { refresh: () => this.load(read), older: () => { const before = this.state.page.nextBefore; return before === undefined ? Promise.resolve() : this.load(read, before); }, close: () => this.end(read) };
  }
  private async load(read: HistoryRead, before?: number) {
    const older = before !== undefined;
    if (!this.current(read) || older && this.state.olderLoading) return;
    const ticket = older ? ++read.older : ++read.latest;
    const owns = () => this.current(read) && ticket === (older ? read.older : read.latest);
    this.publish(older ? { olderLoading: true, olderError: null } : { latestLoading: true, latestError: null });
    try {
      const query = new URLSearchParams({ reservationId: this.reservationId, flightLegId: this.flightId });
      if (older) query.set("before", String(before));
      const history = await this.transport.request({ method: "GET", path: `/runs/${encodeURIComponent(this.runId)}/history?${query}`, context: read.lease, decode: operationalHistorySchema.parse });
      if (!owns()) return;
      if (history.runId !== this.runId || history.reservationId !== this.reservationId || history.flightLegId !== this.flightId) throw Error("The returned History belongs to another reservation or flight.");
      this.publish({ page: before === undefined ? refreshHistory(this.state.page, history) : appendHistory(this.state.page, history, before), loaded: true });
    } catch (failure) {
      if (!owns()) return;
      const message = failure instanceof Error ? failure.message : "Reservation History could not be read.";
      const withdrawn = failure instanceof RequestError && [401, 403, 404, 409, 410].includes(failure.status);
      if (withdrawn) this.end(read);
      this.publish({ ...(withdrawn ? { page: { entries: [] }, loaded: false, scroll: { top: 0, left: 0 } } : {}), ...(older ? { olderError: message } : { latestError: message }) });
      if (withdrawn) void this.runtime.refresh();
    } finally {
      if (owns()) this.publish(older ? { olderLoading: false } : { latestLoading: false });
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.read) this.end(this.read);
    this.releaseOwner(); this.releaseSelection(); this.state = empty();
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }
}

const histories = new WeakMap<OperatingRuntimeController, PassengerHistory>();
export function passengerHistory(runtime: OperatingRuntimeController, transport: OperationalTransport, runId: string, reservationId: string, flightId: string) {
  let history = histories.get(runtime);
  if (history && (history.isClosed() || history.runId !== runId || history.reservationId !== reservationId || history.flightId !== flightId)) { history.close(); history = undefined; }
  if (!history) { history = new PassengerHistory(runtime, transport, runId, reservationId, flightId); histories.set(runtime, history); }
  return history;
}
