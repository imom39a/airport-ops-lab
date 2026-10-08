import type { ContextLease, PartyResult } from "@airline/operational-client";
import type { OriginalRunOperation } from "../../runtime";

export type FeatureStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type PartyRow = Pick<PartyResult, "passengerLegId" | "operationId" | "status" | "message"> & { revision: number };
type StoredPartyRow = Omit<PartyRow, "message">;
export interface PartyDraftTarget { passengerLegId: string; revision: number }
export interface PassengerScope {
  realm: "named" | "demo";
  actorId: string;
  credentialDigest: string;
  tenantId: string;
  workspaceId: string;
  runId: string;
  installationId: string | null;
  sourceGeneration: number;
  visibilityVersion: string | number;
  flightId: string;
  reservationId: string | null;
}
export interface StoredPartyIntent {
  version: 1;
  kind: "passenger-party-intent";
  scope: PassengerScope;
  revision: number;
  order: string[];
  rows: StoredPartyRow[];
  draft?: { targets: PartyDraftTarget[] };
}
const statuses: PartyRow["status"][] = ["Not attempted", "Recording", "Unconfirmed", "Completed", "Review required"];
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 160;
const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const status = (value: unknown): value is PartyRow["status"] => statuses.some(entry => entry === value);

export function partyMessage(status: PartyRow["status"]) {
  if (status === "Not attempted") return "Waiting for the preceding traveller outcome. No request was submitted.";
  if (status === "Recording") return "Recording this exact traveller check-in.";
  if (status === "Completed") return "The matched original completed.";
  if (status === "Review required") return "Review the matched original before another check-in.";
  return "Result not confirmed. Resolve this exact original before another action.";
}

/** Client retention scope never supplies server authority or a dispatch credential. */
export async function passengerScope(lease: ContextLease, flightId: string, reservationId: string | null): Promise<PassengerScope> {
  const context = lease.context;
  if (!lease.isCurrent() || !context.actorId || !context.credentialReference || !context.tenantId || !context.workspaceId || !context.runId || context.sourceGeneration === null || context.visibilityVersion === null) throw Error("A current admitted Passenger run is required.");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(context.credentialReference));
  if (!lease.isCurrent()) throw Error("The original Passenger context is no longer current.");
  const credentialDigest = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
  return { realm: context.realm, actorId: context.actorId, credentialDigest, tenantId: context.tenantId, workspaceId: context.workspaceId, runId: context.runId, installationId: context.installationId, sourceGeneration: context.sourceGeneration, visibilityVersion: context.visibilityVersion, flightId, reservationId };
}
export function partyStorageKey(scope: PassengerScope) { return "airline-passenger-intent-v1:" + JSON.stringify(Object.values(scope)); }

/** Strict owned format. Unknown fields or owners stay byte intact and fence writes. */
export function readPartyIntent(raw: string, scope: PassengerScope): StoredPartyIntent {
  if (raw.length > 200_000) throw Error("Stored Passenger intent exceeds its bounded format.");
  const value: unknown = JSON.parse(raw);
  if (!object(value) || !exactKeys(value, ["version", "kind", "scope", "revision", "order", "rows", ...(Object.hasOwn(value, "draft") ? ["draft"] : [])]) || value.version !== 1 || value.kind !== "passenger-party-intent" || typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) || value.revision < 0 || !object(value.scope)) throw Error("Unrecognized Passenger intent.");
  const owner = value.scope;
  if (!exactKeys(owner, Object.keys(scope)) || Object.entries(scope).some(([key, entry]) => owner[key] !== entry)) throw Error("This Passenger intent belongs to another scope.");
  if (!Array.isArray(value.rows) || value.rows.length > 512 || !Array.isArray(value.order) || value.order.length > 512) throw Error("Unrecognized Passenger party.");
  const rows: StoredPartyRow[] = value.rows.map(input => {
    if (!object(input) || !exactKeys(input, ["passengerLegId", "revision", "status", ...(Object.hasOwn(input, "operationId") ? ["operationId"] : [])]) || !id(input.passengerLegId) || !positive(input.revision) || !status(input.status) || Object.hasOwn(input, "operationId") && !id(input.operationId)) throw Error("Unrecognized Passenger target.");
    if (input.status === "Not attempted" && input.operationId || ["Recording", "Unconfirmed", "Completed"].includes(input.status) && !input.operationId) throw Error("Unrecognized Passenger operation pointer.");
    return { passengerLegId: input.passengerLegId, revision: input.revision, status: input.status, ...(id(input.operationId) ? { operationId: input.operationId } : {}) };
  });
  const order = value.order;
  if (!order.every(id) || new Set(order).size !== order.length || new Set(rows.map(row => row.passengerLegId)).size !== rows.length || order.some(target => !rows.some(row => row.passengerLegId === target))) throw Error("Unrecognized Passenger party order.");
  let draft: StoredPartyIntent["draft"];
  if (Object.hasOwn(value, "draft")) {
    if (!object(value.draft) || !exactKeys(value.draft, ["targets"]) || !Array.isArray(value.draft.targets) || value.draft.targets.length > 512) throw Error("Unrecognized Passenger draft.");
    const targets = value.draft.targets.map(input => {
      if (!object(input) || !exactKeys(input, ["passengerLegId", "revision"]) || !id(input.passengerLegId) || !positive(input.revision)) throw Error("Unrecognized Passenger draft target.");
      return { passengerLegId: input.passengerLegId, revision: input.revision };
    });
    if (new Set(targets.map(target => target.passengerLegId)).size !== targets.length) throw Error("Unrecognized Passenger draft order.");
    draft = { targets };
  }
  if (value.revision === 0 && (rows.length || order.length || !draft)) throw Error("Unrecognized unsubmitted Passenger intent.");
  return { version: 1, kind: "passenger-party-intent", scope, revision: value.revision, order, rows, ...(draft ? { draft } : {}) };
}
export function matchesPartyOriginal(original: OriginalRunOperation, row: Pick<PartyRow, "passengerLegId" | "operationId" | "revision">, scope: PassengerScope) {
  return original.realm === scope.realm && original.actorId === scope.actorId && original.tenantId === scope.tenantId && original.workspaceId === scope.workspaceId && original.runId === scope.runId && original.sourceGeneration === scope.sourceGeneration && original.envelope.operationId === row.operationId && original.envelope.command === "checkIn" && original.envelope.payload.passengerLegId === row.passengerLegId && original.envelope.expected.passengerLegRevision === row.revision;
}
