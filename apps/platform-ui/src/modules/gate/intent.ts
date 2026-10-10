import type { OperatingRuntimeController } from "../../runtime";

export type GateCategory = "all" | "accepted" | "boarded" | "remaining" | "hold" | "not-accepted";
interface GateIntentState {
  filter: string;
  category: GateCategory;
  scroll: { top: number; left: number };
  token: string;
  tokenRevision: number;
}
const emptyState = (): GateIntentState => ({ filter: "", category: "all", scroll: { top: 0, left: 0 }, token: "", tokenRevision: 0 });

/** Gate view intent survives task return within its admitted run. */
export class GateIntent {
  private state = emptyState();
  private listeners = new Set<() => void>();
  private closed = false;
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  update(patch: Partial<GateIntentState>) {
    if (this.closed) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  editToken(token: string) { this.update({ token, tokenRevision: this.state.tokenRevision + 1 }); }
  consumeToken(token: string, revision: number) {
    if (this.state.tokenRevision === revision && this.state.token.trim() === token) this.editToken("");
  }
  dispose() {
    if (this.closed) return;
    this.state = emptyState();
    this.closed = true;
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }
}

const flights = new WeakMap<OperatingRuntimeController, Map<string, { intent: GateIntent; release: () => void }>>();
export function gateIntent(runtime: OperatingRuntimeController, runId: string, flightId: string) {
  const records = flights.get(runtime) ?? new Map<string, { intent: GateIntent; release: () => void }>();
  flights.set(runtime, records);
  const key = JSON.stringify([runId, flightId]), existing = records.get(key);
  if (existing) return existing.intent;
  const intent = new GateIntent();
  const entry = { intent, release: () => {} };
  records.set(key, entry);
  entry.release = runtime.ownModuleState("gate", () => { intent.dispose(); records.delete(key); });
  if (records.size > 8) {
    const oldest = records.entries().next().value;
    if (oldest) { oldest[1].release(); oldest[1].intent.dispose(); records.delete(oldest[0]); }
  }
  return intent;
}
