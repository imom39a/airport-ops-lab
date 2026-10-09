import type { Flight, Passenger, Reservation, Role, Snapshot, Preset, CommandName, Receipt, RetainedRunSummary, ProductWorkspaceModuleId, LocalEditReceipt } from "@airline/contracts";
import type { ClientView, CommandFeedback, ContextLease, Envelope, NamingCapture, RegisteredWorkstation, RunContext } from "@airline/operational-client";
import type { OriginalLocalEditOperation, RetainedLocalEditInput } from "./local-original";

export type HomeSearchDraft = { q: string; station: string; date: string; kind: "all" | "flight" | "pnr" };
export type HomeSearchResult = { flights: Flight[]; reservations: Reservation[]; passengers: Passenger[] };
export type OperatingTask = "home" | "lobby" | "gate";
export interface SelectionState {
  draft: HomeSearchDraft;
  applied: HomeSearchDraft | null;
  results: HomeSearchResult | null;
  searching: boolean;
  error: string | null;
  draftRevision: number;
  flightId: string;
  reservationId: string;
  selectedLegIds: string[];
  activeLegId: string;
  recent: string[];
  task: OperatingTask;
  scroll: Record<string, { top: number; left: number }>;
}
/** Independent task intent. A same-context refresh does not reset this owner. */
export interface OperatingSelectionController {
  snapshot(): SelectionState;
  subscribe(listener: () => void): () => void;
  reconcile(snapshot: Snapshot): void;
  updateDraft(patch: Partial<HomeSearchDraft>): void;
  clearSearch(): void;
  search(run: OperatingRuntimeController): Promise<void>;
  selectFlight(snapshot: Snapshot, flightId: string, task?: OperatingTask): void;
  selectReservation(snapshot: Snapshot, reservationId: string): void;
  setParty(selectedLegIds: string[], activeLegId?: string): void;
  setTask(task: OperatingTask): void;
  rememberScroll(taskKey: string, position: { top: number; left: number }): void;
}
export type OperatingRun = { runId: string; preset: Preset; status: "active" | "replaced"; role: Role; createdAt: string };
export interface OperatingFrame {
  phase: "idle" | "loading" | "ready" | "blocked";
  runs: OperatingRun[];
  view: ClientView | null;
  context: (RunContext & { runRole: Role; visibilityVersion: number }) | null;
  workstation: RegisteredWorkstation | null;
  connection: "Reconnecting" | "Catching up" | "Current";
  headSequence: number;
  message: string | null;
}
/** One scoped operating owner, mounted above feature/task views. */
export interface OperatingRuntimeController {
  readonly selection: OperatingSelectionController;
  snapshot(): OperatingFrame;
  subscribe(listener: () => void): () => void;
  refreshRuns(): Promise<void>;
  rememberedRun(): string | null;
  attach(runId: string): Promise<void>;
  create(preset: Preset, importRecordId?: string): Promise<void>;
  rejoin(): Promise<void>;
  refresh(): Promise<boolean>;
  register(mode: "lobby" | "gate", station: string): Promise<RegisteredWorkstation>;
  search(input: HomeSearchDraft): Promise<HomeSearchResult>;
  command(command: CommandName, payload?: Record<string, unknown>, expected?: Record<string, number>, feedback?: CommandFeedback, naming?: NamingCapture | null, preparation?: ContextLease): Promise<Receipt | null>;
  resource(moduleId: string): { capture(): ContextLease; dispose(): void; own(close: () => void): () => void };
  retireResources(moduleId: string): void;
  ownModuleState(moduleId: ProductWorkspaceModuleId, dispose: () => void): () => void;
  withdrawModule(moduleId: ProductWorkspaceModuleId): void;
  pauseSubscription(paused: boolean): void;
}
export type OriginalRunOperation = Omit<RetainedRunSummary, "envelope"> & { envelope: Envelope; receipt?: Receipt; message: string | null };
export interface OriginalOperationsController {
  snapshot(): readonly OriginalRunOperation[];
  subscribe(listener: () => void): () => void;
  resolve(record: OriginalRunOperation): Promise<Receipt | null>;
  localSnapshot(): readonly OriginalLocalEditOperation[];
  resolveLocal(record: OriginalLocalEditOperation): Promise<LocalEditReceipt>;
  resendLocal(record: OriginalLocalEditOperation): Promise<LocalEditReceipt>;
  closeLocalReceipt(record: OriginalLocalEditOperation): void;
  retainLocal(input: RetainedLocalEditInput): OriginalLocalEditOperation;
  settleLocal(record: OriginalLocalEditOperation, input: unknown, context: ContextLease): LocalEditReceipt;
  noteLocalUncertain(record: OriginalLocalEditOperation, message?: string): void;
}
