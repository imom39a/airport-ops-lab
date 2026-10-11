import type { OperatingContext, ConnectedRecord, Receipt, Role, Snapshot, Workstation, WorkspaceContext } from "@airline/contracts";
import type { Envelope } from "./client-state";

/** Compatibility participant identity. Named identity is supplied by its own admission. */
export type DemoSession = {
  actorId: string;
  csrfToken: string;
  staff: boolean;
  memberships: { runId: string; role: Role }[];
  workstations?: { workstationId: string; runId: string; mode: Workstation["mode"]; readerId?: string }[];
};
export type TrainingFacts = {
  recordId?: string; observedAt?: string; flightLegId?: string;
  gate: string | null; aircraftId: string | null;
  scheduledDeparture: string | null; scheduledArrival: string | null;
  estimatedDeparture: string | null; estimatedArrival: string | null;
  counts: { booked: number | null; accepted: number | null; boarded: number | null; bagsAccepted?: number; bagsLoaded?: number };
};
export type RunContext = WorkspaceContext & {
  workspaceId: string;
  environment?: OperatingContext["environment"];
  training?: {
    importedFlight: ConnectedRecord;
    syntheticFlightId: string;
    sourceGeneration: number;
    currentExternalFlight: ConnectedRecord | null;
    overlayReady: boolean;
    comparison?: { imported: TrainingFacts; current: TrainingFacts | null; synthetic: TrainingFacts | null };
  };
};
export type RegisteredWorkstation = {
  workstationId: string;
  readerId?: string;
  station: string;
  mode: Workstation["mode"];
};
export type WorkstationReply = {
  workstationId: string;
  readerId?: string;
  workstation: Workstation;
  snapshot: Snapshot;
};
export type JoinReply = { runId: string; role: Role; snapshot: Snapshot };
export type CompletedOperation = { envelope: Envelope; receipt: Receipt };
export type CommandFeedback = {
  started?: (envelope: Envelope) => void;
  unconfirmed?: () => void;
  failed?: (message: string) => void;
};
export type InvitationReply = { token: string; expiresAt: string };
export type NamingCapture = { associationId: string; captureReference: string };
export function namingHeaders(capture: NamingCapture | null): Record<string, string> {
  return capture ? { "X-Client-Association": capture.associationId, "X-Client-Context": capture.captureReference } : {};
}
export class RequestError extends Error {
  readonly confirmed = true;
  constructor(message: string, readonly status: number, readonly response?: unknown) {
    super(message);
  }
}
