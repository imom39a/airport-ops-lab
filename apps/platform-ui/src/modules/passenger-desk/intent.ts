import type { Receipt } from "@airline/contracts";
import type { ContextLease, PartyCheckInTarget, PartyResult } from "@airline/operational-client";
import type { OperatingRuntimeController, OriginalOperationsController, OriginalRunOperation } from "../../runtime";
import { matchesPartyOriginal, partyMessage, partyStorageKey, passengerScope, readPartyIntent, type FeatureStorage, type PartyDraftTarget, type PartyRow, type PassengerScope, type StoredPartyIntent } from "./retention";

export type PassengerCategory = "all" | "accepted" | "boarded" | "remaining" | "hold" | "not-accepted";
export interface SeatFeedback {
  submission: number;
  seat: string;
  operationId?: string;
  status: "Recording" | "Not attempted" | "Unconfirmed" | "Completed" | "Review required";
  message: string;
}
export interface SeatDraft { chosen: string; busy: boolean; feedback: SeatFeedback | null }
const emptySeatDraft = (): SeatDraft => ({ chosen: "", busy: false, feedback: null });
export interface HoldFeedback {
  submission: number;
  reasonRevision: number;
  reason: string;
  passengerLegRevision: number;
  operationId?: string;
  status: "Recording" | "Not attempted" | "Unconfirmed" | "Completed" | "Review required";
  message: string;
}
export interface HoldDraft { reason: string; revision: number; busy: boolean; feedback: HoldFeedback | null }
const emptyHoldDraft = (): HoldDraft => ({ reason: "", revision: 0, busy: false, feedback: null });
export interface BagDraft { weight: string; revision: number }
const emptyBagDraft = (): BagDraft => ({ weight: "18", revision: 0 });
export interface PassengerIntentState {
  filter: string;
  category: PassengerCategory;
  scroll: { top: number; left: number };
  rows: PartyRow[];
  order: string[];
  revision: number;
  draftTargets: PartyDraftTarget[] | null;
  busy: boolean;
  restoring: boolean;
  problem: string | null;
  seats: Record<string, SeatDraft>;
  holds: Record<string, HoldDraft>;
  bags: Record<string, BagDraft>;
}
const emptyState = (): PassengerIntentState => ({ filter: "", category: "all", scroll: { top: 0, left: 0 }, rows: [], order: [], revision: 0, draftTargets: null, busy: false, restoring: true, problem: null, seats: {}, holds: {}, bags: {} });

/** Bounded reservation intent survives view return, but never its admitted run. */
export class PassengerIntent {
  private state = emptyState();
  private listeners = new Set<() => void>();
  private closed = false;
  private restoration = 0;
  private partyChoice = 0;
  private scope: PassengerScope | null = null;
  private storage: FeatureStorage | null = null;
  private storageKey = "";
  private lastRaw: string | null = null;
  private ownsRecord = false;
  constructor(private readonly runtime: OperatingRuntimeController, private readonly runId: string, private readonly flightId: string, private readonly reservationId: string | null) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<PassengerIntentState>) {
    if (this.closed) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  update(patch: Partial<Pick<PassengerIntentState, "filter" | "category" | "scroll">>) { this.publish(patch); }
  chooseParty(selectedLegIds: string[]) {
    if (this.closed) return;
    ++this.partyChoice;
    this.runtime.selection.setParty(selectedLegIds);
    this.rememberPartySelection();
  }
  rememberPartySelection() {
    if (this.closed || this.state.restoring || this.state.problem || !this.scope) return;
    const frame = this.runtime.snapshot();
    if (frame.phase !== "ready" || frame.view?.snapshot.runId !== this.runId || frame.view.snapshot.run.status !== "active") return;
    const selected = this.runtime.selection.snapshot();
    if (selected.flightId !== this.flightId || this.reservationId && selected.reservationId !== this.reservationId) return;
    const targets: PartyDraftTarget[] = [];
    for (const passengerLegId of selected.selectedLegIds) {
      const leg = frame.view.snapshot.state.passengerLegs.find(row => row.id === passengerLegId && row.flightLegId === this.flightId);
      const reservation = this.reservationId ? frame.view.snapshot.state.reservations.find(row => row.id === this.reservationId) : null;
      if (!leg || this.reservationId && !reservation?.passengerIds.includes(leg.passengerId)) return;
      targets.push({ passengerLegId: leg.id, revision: leg.revision });
    }
    if (targets.length > 512) return;
    if (this.state.draftTargets?.length === targets.length && targets.every((target, index) => this.state.draftTargets?.[index]?.passengerLegId === target.passengerLegId && this.state.draftTargets?.[index]?.revision === target.revision)) return;
    this.publish({ draftTargets: targets });
    try { this.persist(); } catch { /* The published problem fences another submission. */ }
  }
  seatDraft(passengerLegId: string) { return this.state.seats[passengerLegId] ?? emptySeatDraft(); }
  chooseSeat(passengerLegId: string, chosen: string) {
    this.publish({ seats: { ...this.state.seats, [passengerLegId]: { ...this.seatDraft(passengerLegId), chosen } } });
  }
  startSeat(passengerLegId: string, seat: string) {
    const draft = this.seatDraft(passengerLegId);
    if (this.closed || draft.busy) throw Error("This exact seat assignment is already active.");
    const submission = (draft.feedback?.submission ?? 0) + 1;
    this.publish({ seats: { ...this.state.seats, [passengerLegId]: { ...draft, busy: true, feedback: { submission, seat, status: "Recording", message: "Recording this exact seat assignment." } } } });
    return submission;
  }
  seatFeedback(passengerLegId: string, submission: number, patch: Partial<Pick<SeatFeedback, "operationId" | "status" | "message">>) {
    const draft = this.seatDraft(passengerLegId);
    if (this.closed || draft.feedback?.submission !== submission) return;
    this.publish({ seats: { ...this.state.seats, [passengerLegId]: { ...draft, feedback: { ...draft.feedback, ...patch } } } });
  }
  finishSeat(passengerLegId: string, submission: number) {
    const draft = this.seatDraft(passengerLegId);
    if (this.closed || draft.feedback?.submission !== submission) return;
    this.publish({ seats: { ...this.state.seats, [passengerLegId]: { ...draft, busy: false, feedback: draft.feedback.status === "Recording" ? { ...draft.feedback, status: draft.feedback.operationId ? "Unconfirmed" : "Not attempted", message: draft.feedback.operationId ? "Result not confirmed. Resolve this exact original before another action." : "This exact seat assignment was not submitted." } : draft.feedback } } });
  }
  holdDraft(passengerLegId: string) { return this.state.holds[passengerLegId] ?? emptyHoldDraft(); }
  editHoldReason(passengerLegId: string, reason: string) {
    const draft = this.holdDraft(passengerLegId);
    if (reason.length > 500 || draft.reason === reason) return;
    this.publish({ holds: { ...this.state.holds, [passengerLegId]: { ...draft, reason, revision: draft.revision + 1 } } });
  }
  startHold(passengerLegId: string, passengerLegRevision: number) {
    const draft = this.holdDraft(passengerLegId), reason = draft.reason.trim();
    if (this.closed || draft.busy || reason.length < 3 || reason.length > 500) throw Error("Enter a resolution reason of 3 to 500 characters.");
    const submission = (draft.feedback?.submission ?? 0) + 1;
    const feedback: HoldFeedback = { submission, reasonRevision: draft.revision, reason, passengerLegRevision, status: "Recording", message: "Recording this exact hold resolution." };
    this.publish({ holds: { ...this.state.holds, [passengerLegId]: { ...draft, busy: true, feedback } } });
    return feedback;
  }
  holdFeedback(passengerLegId: string, submission: number, patch: Partial<Pick<HoldFeedback, "operationId" | "status" | "message">>) {
    const draft = this.holdDraft(passengerLegId);
    if (this.closed || draft.feedback?.submission !== submission) return;
    this.publish({ holds: { ...this.state.holds, [passengerLegId]: { ...draft, feedback: { ...draft.feedback, ...patch } } } });
  }
  holdReceipt(passengerLegId: string, submission: number, receipt: Receipt) {
    const draft = this.holdDraft(passengerLegId);
    if (this.closed || draft.feedback?.submission !== submission || receipt.command !== "resolveHold" || receipt.runId !== this.runId || receipt.operationId !== draft.feedback.operationId) return false;
    const completed = receipt.outcome.status === "committed", sameReason = draft.revision === draft.feedback.reasonRevision;
    this.publish({ holds: { ...this.state.holds, [passengerLegId]: {
      ...draft,
      ...(completed && sameReason ? { reason: "", revision: draft.revision + 1 } : {}),
      feedback: { ...draft.feedback, status: receipt.outcome.status === "pending" ? "Unconfirmed" : completed ? "Completed" : "Review required", message: receipt.outcome.message },
    } } });
    return completed && sameReason;
  }
  finishHold(passengerLegId: string, submission: number) {
    const draft = this.holdDraft(passengerLegId);
    if (this.closed || draft.feedback?.submission !== submission) return;
    this.publish({ holds: { ...this.state.holds, [passengerLegId]: { ...draft, busy: false, feedback: draft.feedback.status === "Recording" ? { ...draft.feedback, status: draft.feedback.operationId ? "Unconfirmed" : "Not attempted", message: draft.feedback.operationId ? "Result not confirmed. Resolve this exact original before another action." : "This exact hold resolution was not submitted." } : draft.feedback } } });
  }
  bagDraft(passengerLegId: string) { return this.state.bags[passengerLegId] ?? emptyBagDraft(); }
  editBagWeight(passengerLegId: string, weight: string) {
    const draft = this.bagDraft(passengerLegId);
    if (draft.weight === weight) return;
    this.publish({ bags: { ...this.state.bags, [passengerLegId]: { weight, revision: draft.revision + 1 } } });
  }

  async restore(storage: FeatureStorage, originals: OriginalOperationsController) {
    if (this.closed || this.scope) return;
    const attempt = ++this.restoration, partyChoice = this.partyChoice, resource = this.runtime.resource("passenger-desk"), lease = resource.capture();
    this.publish({ restoring: true });
    try {
      const frame = this.runtime.snapshot();
      if (frame.phase !== "ready" || frame.view?.snapshot.runId !== this.runId || frame.view.snapshot.run.status !== "active") throw Error("A current admitted Passenger run is required.");
      const scope = await passengerScope(lease, this.flightId, this.reservationId);
      if (this.closed || attempt !== this.restoration || !lease.isCurrent()) return;
      this.scope = scope; this.storage = storage; this.storageKey = partyStorageKey(scope);
      const raw = storage.getItem(this.storageKey); this.lastRaw = raw;
      if (raw) {
        const stored = readPartyIntent(raw, scope);
        if (stored.rows.some(row => row.operationId && !originals.snapshot().some(original => matchesPartyOriginal(original, row, scope)))) throw Error("A stored party pointer cannot be matched to its retained original.");
        this.ownsRecord = true;
        this.publish({ revision: stored.revision, order: stored.order, draftTargets: stored.draft?.targets ?? null, rows: stored.rows.map(row => {
          const status = row.status === "Recording" ? "Unconfirmed" : row.status;
          return { ...row, status, message: partyMessage(status) };
        }) });
        if (stored.draft && partyChoice === this.partyChoice) this.runtime.selection.setParty(stored.draft.targets.map(target => target.passengerLegId));
      }
    } catch {
      if (!this.closed && attempt === this.restoration && lease.isCurrent()) this.publish({ problem: "Stored Passenger intent cannot be confirmed. Keep its bytes and resolve existing originals before another check-in." });
    } finally {
      if (!this.closed && attempt === this.restoration && lease.isCurrent()) this.publish({ restoring: false });
      resource.dispose();
    }
  }

  begin() {
    if (this.closed || this.state.restoring || this.state.problem || this.state.busy || !this.scope) throw Error("Current Passenger intent must be confirmed before check-in.");
    const revision = this.state.revision + 1;
    this.publish({ revision, busy: true });
    return revision;
  }
  initialize(revision: number, targets: readonly PartyCheckInTarget[], rows: PartyResult[]) {
    if (this.closed || revision !== this.state.revision) throw Error("The original party intent is no longer current.");
    if (!targets.length || targets.length > 512 || new Set(targets.map(row => row.passengerLegId)).size !== targets.length) throw Error("Choose a bounded party of exact travellers.");
    const next = rows.map(row => {
      const target = targets.find(value => value.passengerLegId === row.passengerLegId);
      if (!target) throw Error("The party result does not match its frozen target.");
      return { passengerLegId: target.passengerLegId, revision: target.revision, status: row.status, message: row.message };
    });
    this.publish({ order: targets.map(row => row.passengerLegId), rows: [...next, ...this.state.rows.filter(row => !targets.some(target => target.passengerLegId === row.passengerLegId))] });
    this.persist();
  }
  updateParty(revision: number, passengerLegId: string, patch: Partial<PartyResult>) {
    if (this.closed || revision !== this.state.revision) return;
    this.publish({ rows: this.state.rows.map(row => row.passengerLegId === passengerLegId ? { ...row, ...(patch.operationId ? { operationId: patch.operationId } : {}), ...(patch.status ? { status: patch.status } : {}), ...(patch.message ? { message: patch.message } : {}) } : row) });
    this.persist();
  }
  finish(revision: number) {
    if (this.closed || revision !== this.state.revision || !this.state.busy) return;
    const recording = this.state.rows.some(row => row.status === "Recording");
    const rows = this.state.rows.map((row): PartyRow => row.status === "Recording" ? { ...row, status: "Unconfirmed", message: partyMessage("Unconfirmed") } : row);
    this.publish({ busy: false, rows });
    if (recording) try { this.persist(); } catch { /* The published problem fences another submission. */ }
  }
  original(row: PartyRow, originals: readonly OriginalRunOperation[]) { return this.scope ? originals.find(original => matchesPartyOriginal(original, row, this.scope!)) : undefined; }
  applyReceipt(original: OriginalRunOperation, receipt: Receipt, lease: ContextLease) {
    if (this.closed || !lease.isCurrent() || !this.scope || receipt.runId !== this.runId || receipt.operationId !== original.envelope.operationId || receipt.command !== "checkIn") return;
    const row = this.state.rows.find(value => matchesPartyOriginal(original, value, this.scope!));
    if (!row) return;
    this.updateParty(this.state.revision, row.passengerLegId, { status: receipt.outcome.status === "pending" ? "Unconfirmed" : receipt.outcome.status === "committed" ? "Completed" : "Review required", message: receipt.outcome.message });
  }
  private persist() {
    if (!this.scope || !this.storage || this.closed) throw Error("Current Passenger intent cannot be retained.");
    try {
      if (this.storage.getItem(this.storageKey) !== this.lastRaw) throw Error("Stored Passenger intent changed.");
      const record: StoredPartyIntent = { version: 1, kind: "passenger-party-intent", scope: this.scope, revision: this.state.revision, order: [...this.state.order], rows: this.state.rows.map(({ passengerLegId, revision, status, operationId }) => ({ passengerLegId, revision, status, ...(operationId ? { operationId } : {}) })), ...(this.state.draftTargets ? { draft: { targets: this.state.draftTargets } } : {}) };
      const raw = JSON.stringify(record);
      readPartyIntent(raw, this.scope);
      this.storage.setItem(this.storageKey, raw); this.lastRaw = raw; this.ownsRecord = true;
    } catch {
      this.publish({ problem: "Passenger intent could not be safely retained. Keep existing bytes and recover the exact original before another check-in." });
      throw Error("Passenger intent could not be safely retained.");
    }
  }
  dispose() {
    if (this.closed) return;
    this.closed = true; ++this.restoration;
    try { if (this.ownsRecord && this.storage?.getItem(this.storageKey) === this.lastRaw) this.storage.removeItem(this.storageKey); } catch { /* An unavailable store cannot authorize a replacement write. */ }
    this.state = emptyState();
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }
}

const reservations = new WeakMap<OperatingRuntimeController, Map<string, PassengerIntent>>();
export function passengerIntent(runtime: OperatingRuntimeController, runId: string, flightId: string, reservationId: string | null) {
  const records = reservations.get(runtime) ?? new Map<string, PassengerIntent>();
  reservations.set(runtime, records);
  const key = JSON.stringify([runId, flightId, reservationId]);
  let intent = records.get(key);
  if (!intent) {
    intent = new PassengerIntent(runtime, runId, flightId, reservationId);
    records.set(key, intent);
    const original = intent;
    runtime.ownModuleState("passenger-desk", () => { original.dispose(); records.delete(key); });
  }
  return intent;
}
