import type { SyntheticEnvironmentSummary, Flight, Passenger, Reservation, Role, Snapshot, Preset, CommandName, Receipt, RetainedRunSummary, ProductWorkspaceModuleId, RunInvitationRole, RunInvitationReply, OperatingMembers, LocalEditReceipt } from "@airline/contracts";
import type { ClientView, CommandFeedback, ContextLease, Envelope, NamingCapture, RegisteredWorkstation, RunContext } from "@airline/operational-client";
import type { OriginalLocalEditOperation, RetainedLocalEditInput } from "./local-original";
import type { OriginalTrainingApply } from "./training-original";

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
  environments?: SyntheticEnvironmentSummary[];
  view: ClientView | null;
  context: (RunContext & { runRole: Role; visibilityVersion: number }) | null;
  workstation: RegisteredWorkstation | null;
  connection: "Reconnecting" | "Catching up" | "Current";
  headSequence: number;
  message: string | null;
}
/** Prepared creation keeps mounted UI intent separate from the run lease that attach replaces. */
export interface RunCreationPreparation {
  readonly lease: ContextLease;
  readonly kind?: "visitor" | "staff";
  isCurrent(): boolean;
}
/** One scoped operating owner, mounted above feature/task views. */
export interface OperatingRuntimeController {
  readonly selection: OperatingSelectionController;
  /** Server-selected Lab purpose over the same run and Original Operations owner. */
  forPurpose(purpose: "lab"): OperatingRuntimeController;
  snapshot(): OperatingFrame;
  subscribe(listener: () => void): () => void;
  /** Capture the current owner lifetime in an event; it outlives a disposed feature request. */
  capture(): ContextLease;
  /** Pure owner-lease check. It never changes read purpose or creates a resource. */
  isCurrent(lease: ContextLease): boolean;
  refreshRuns(): Promise<void>;
  refreshEnvironments?(): Promise<void>;
  selectEnvironment?(environmentId: string, runId?: string): Promise<string | null>;
  /** Retire pending selection before another explicit navigation starts its reads. */
  cancelEnvironmentSelection?(): void;
  rememberedRun(): string | null;
  attach(runId: string): Promise<void>;
  create(preset: Preset, importRecordId?: string, preparation?: RunCreationPreparation): Promise<string | null>;
  redeemRunInvitation(token: string, preparation: ContextLease): Promise<string | null>;
  createRunInvitation(role: RunInvitationRole, preparation: ContextLease): Promise<RunInvitationReply | null>;
  readRunMembers(preparation: ContextLease): Promise<OperatingMembers | null>;
  revokeRunMember(actorId: string, preparation: ContextLease): Promise<OperatingMembers | null>;
  /** Exact server experiment JSON, admitted for the current facilitator and mounted Lab lifetime. */
  readRunExperiment(preparation: ContextLease): Promise<string | null>;
  applyTraining(preparation: ContextLease): Promise<Receipt | null>;
  resolveTraining(record: OriginalTrainingApply, preparation: ContextLease): Promise<Receipt | null>;
  rejoin(): Promise<void>;
  refresh(): Promise<boolean>;
  /** Read-only training comparison under the caller's current source and mounted feature witness. */
  refreshTraining(preparation: ContextLease): Promise<boolean>;
  forgetTrainingComparison(owner: ContextLease): void;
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
  trainingSnapshot(): readonly OriginalTrainingApply[];
  resolveTraining(record: OriginalTrainingApply, context?: ContextLease): Promise<Receipt | null>;
  acknowledgeTraining(record: OriginalTrainingApply): void;
  forgetTrainingReceipts(workspaceId?: string): void;
  hasUnresolvedRun(workspaceId: string, runId: string): boolean;
}
