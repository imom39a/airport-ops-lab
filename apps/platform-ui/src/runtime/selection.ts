import type { Snapshot } from "@airline/contracts";
import type { HomeSearchDraft, OperatingRuntimeController, OperatingSelectionController, OperatingTask, SelectionState } from "./contracts";

function neutralSelection(): SelectionState {
  return { draft: { q: "", station: "", date: "", kind: "all" }, applied: null, results: null, searching: false, error: null, draftRevision: 0, flightId: "", reservationId: "", selectedLegIds: [], activeLegId: "", recent: [], task: "home", scroll: {} };
}

/** One run's navigation intent; owned above individual task mounts. */
export class OperatingSelection implements OperatingSelectionController {
  private state = neutralSelection();
  private listeners = new Set<() => void>();
  private runId = "";
  private firstFlightSeen = false;
  private searchAttempt = 0;
  private taskIntents = new Map<string, Pick<SelectionState, "selectedLegIds" | "activeLegId">>();

  snapshot(): SelectionState { return this.state; }
  clearContext(): void {
    ++this.searchAttempt;
    this.runId = "";
    this.firstFlightSeen = false;
    this.taskIntents.clear();
    this.state = neutralSelection();
    this.publish();
  }
  /** An authorized replaced run retains its Home draft until explicit rejoin, while retiring actionable selection. */
  retireReplacedRun(): void {
    ++this.searchAttempt;
    this.taskIntents.clear();
    const { draft, draftRevision } = this.state;
    this.state = { ...neutralSelection(), draft: { ...draft }, draftRevision };
    this.publish();
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  reconcile(snapshot: Snapshot): void {
    const replaced = snapshot.runId !== this.runId;
    if (replaced) {
      ++this.searchAttempt;
      this.runId = snapshot.runId;
      this.firstFlightSeen = false;
      this.taskIntents.clear();
      this.state = neutralSelection();
    }
    const first = snapshot.state.flights[0];
    if (first && !this.firstFlightSeen) {
      this.firstFlightSeen = true;
      this.state = { ...this.state, draft: this.state.draftRevision === 0 ? { ...this.state.draft, station: first.departureStation, date: first.departureLocalDate ?? first.originDate } : this.state.draft, flightId: first.id };
    } else if (!replaced) return;
    this.publish();
  }
  private publish(): void { for (const listener of this.listeners) listener(); }
  private taskKey(task: OperatingTask, flightId = this.state.flightId, reservationId = this.state.reservationId): string {
    return JSON.stringify([task, flightId, task === "lobby" ? reservationId : ""]);
  }
  private rememberTaskIntent(): void {
    if (this.state.task === "home") return;
    this.taskIntents.set(this.taskKey(this.state.task), { selectedLegIds: [...this.state.selectedLegIds], activeLegId: this.state.activeLegId });
  }
  updateDraft(patch: Partial<HomeSearchDraft>): void {
    const draft = { ...this.state.draft, ...patch };
    if (draft.q === this.state.draft.q && draft.station === this.state.draft.station && draft.date === this.state.draft.date && draft.kind === this.state.draft.kind) return;
    this.state = { ...this.state, draft, draftRevision: this.state.draftRevision + 1, applied: null, results: null, searching: false, error: null };
    this.publish();
  }
  clearSearch(): void {
    this.state = { ...this.state, draft: { ...this.state.draft, q: "" }, draftRevision: this.state.draftRevision + 1, applied: null, results: null, searching: false, error: null };
    this.publish();
  }
  async search(run: OperatingRuntimeController): Promise<void> {
    if (this.state.searching) return;
    const attempt = ++this.searchAttempt;
    const resource = run.resource("home"), lease = resource.capture();
    const draft = { ...this.state.draft }, revision = this.state.draftRevision, runId = this.runId;
    const sameIntent = () => attempt === this.searchAttempt && revision === this.state.draftRevision && runId === this.runId;
    const releaseRetirement = resource.own(() => {
      if (!sameIntent()) return;
      ++this.searchAttempt;
      this.state = { ...this.state, searching: false };
      this.publish();
    });
    this.state = { ...this.state, searching: true, error: null };
    this.publish();
    try {
      const results = await run.search(draft);
      if (!sameIntent() || !lease.isCurrent()) return;
      this.state = { ...this.state, applied: draft, results, searching: false };
      this.publish();
    } catch (failure) {
      if (!sameIntent() || !lease.isCurrent()) return;
      this.state = { ...this.state, searching: false, error: failure instanceof Error ? failure.message : "The current search could not be completed." };
      this.publish();
    } finally {
      releaseRetirement();
      if (sameIntent() && this.state.searching) { this.state = { ...this.state, searching: false }; this.publish(); }
      resource.dispose();
    }
  }
  selectFlight(snapshot: Snapshot, flightId: string, task: OperatingTask = "lobby"): void {
    this.reconcile(snapshot);
    if (!snapshot.state.flights.some(row => row.id === flightId)) {
      this.state = { ...this.state, error: "This exact dated flight is unavailable in the current operation." };
      this.publish();
      return;
    }
    const changed = flightId !== this.state.flightId;
    this.rememberTaskIntent();
    if (changed) this.taskIntents.clear();
    const intent = !changed ? this.taskIntents.get(this.taskKey(task, flightId)) : undefined;
    this.state = { ...this.state, flightId, task, error: null, ...(changed || task === "lobby" ? { reservationId: "", selectedLegIds: [], activeLegId: "" } : intent ?? { selectedLegIds: [], activeLegId: "" }) };
    this.publish();
  }
  selectReservation(snapshot: Snapshot, reservationId: string): void {
    this.reconcile(snapshot);
    const reservation = snapshot.state.reservations.find(row => row.id === reservationId);
    if (!reservation) {
      this.state = { ...this.state, error: "This reservation is unavailable in the current operation." };
      this.publish();
      return;
    }
    const legs = snapshot.state.passengerLegs.filter(row => reservation.passengerIds.includes(row.passengerId));
    const changed = reservationId !== this.state.reservationId;
    this.rememberTaskIntent();
    const flightId = changed ? legs[0]?.flightLegId ?? this.state.flightId : this.state.flightId;
    const intent = this.taskIntents.get(this.taskKey("lobby", flightId, reservationId));
    this.state = {
      ...this.state, reservationId, flightId,
      selectedLegIds: intent?.selectedLegIds ?? (changed ? legs.map(row => row.id) : this.state.selectedLegIds),
      activeLegId: intent?.activeLegId ?? (changed ? legs[0]?.id ?? "" : this.state.activeLegId),
      recent: [reservationId, ...this.state.recent.filter(id => id !== reservationId)].slice(0, 5), task: "lobby", error: null,
    };
    this.publish();
  }
  setParty(selectedLegIds: string[], activeLegId = this.state.activeLegId): void {
    this.state = { ...this.state, selectedLegIds: [...new Set(selectedLegIds)], activeLegId };
    this.rememberTaskIntent();
    this.publish();
  }
  setTask(task: OperatingTask): void {
    if (task === this.state.task) return;
    this.rememberTaskIntent();
    const intent = task !== "home" ? this.taskIntents.get(this.taskKey(task)) : undefined;
    this.state = { ...this.state, task, ...(task === "home" ? {} : intent ?? { selectedLegIds: [], activeLegId: "" }) };
    this.publish();
  }
  rememberScroll(taskKey: string, position: { top: number; left: number }): void {
    this.state = { ...this.state, scroll: { ...this.state.scroll, [taskKey]: { ...position } } };
    this.publish();
  }
}
