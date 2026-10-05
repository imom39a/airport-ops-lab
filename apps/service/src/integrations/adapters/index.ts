import { createHash } from "node:crypto";
import type { SourceRecord, SourceKind } from "../../../../../packages/contracts/src/integrations.js";
import { sourceDataSchemas } from "../../../../../packages/contracts/src/integrations.js";
import { ControlledHttpAdapter, type ProviderResult, type ProviderGateRequest, type CallbackNotice } from "./controlled-http.js";

export interface AdapterDiagnostic { code: string; externalId?: string; kind?: string; fields?: string[] }
export class AdapterError extends Error {
  constructor(readonly code: string, readonly diagnostics: AdapterDiagnostic[] = [{ code }]) {
    super("The approved source does not satisfy its declared adapter contract.");
  }
}
export interface AdapterConfig { adapterId?: string; protocol?: string; capabilities: string[]; mappingVersion?: number; policyVersion?: number; relationshipNamespaces?: Record<string, string> }
/** Runtime owns approved endpoint, secrets, durable admission and response-size limits. */
export type AdapterTransport = (path: string, init?: RequestInit) => Promise<unknown>;
export interface AdapterManifest {
  protocol: string; mappingVersion: number; policyVersion: number;
  supportedCapabilities: string[];
  supportedMappingVersions: number[];
  mappings: Record<number, string>;
  reads: Record<string, SourceKind[]>;
  fields: Record<SourceKind, string[]>;
  actions: Record<string, { kind: SourceKind; fields: string[]; requires: string[]; minimumRequestsPerMinute: number }>;
  synchronization: { snapshot: string; changes: string; ordering: string; deletions: string };
  recovery: { idempotency: string; lookup: boolean };
  callback: { signatureHeader: string; maxAgeMs: number; maxBytes: number };
  authentication: { scheme: string };
  rateHints: { maximumConcurrentRequestsPerConnection: number; defaultRequestsPerMinute: number };
}
const reads: Record<string, SourceKind[]> = {
  "flight.read": ["flightLeg", "codeshare"],
  "reservation.read": ["reservation", "itinerarySegment"],
  "entitlement.read": ["entitlement"], "passenger.read": ["passengerLeg"],
  "acceptance.read": ["acceptance"], "seat.read": ["seat"],
  "document.read": ["document"], "output.read": ["output"], "bag.read": ["bag"],
  "loading.read": ["loading"], "boarding.read": ["boarding"], "closeout.read": ["closeout"],
};
export const controlledHttpManifest: AdapterManifest = {
  protocol: "controlled-http", mappingVersion: 1, policyVersion: 1,
  supportedCapabilities: [...Object.keys(reads), "flight.setGate", "operation.lookup"],
  supportedMappingVersions: [1, 2],
  mappings: { 1: "Canonical controlled fields with explicit external relationships.", 2: "Flight gateCode maps to canonical gate; conflicting gate aliases reject." },
  reads,
  fields: Object.fromEntries(Object.entries(sourceDataSchemas).map(([kind, schema]) => [kind, Object.keys(schema.shape)])) as Record<SourceKind, string[]>,
  actions: { "flight.setGate": { kind: "flightLeg", fields: ["gate"], requires: ["operation.lookup"], minimumRequestsPerMinute: 3 } },
  synchronization: { snapshot: "complete snapshot and cursor", changes: "contiguous sequence within epoch", ordering: "per-entity revision", deletions: "explicit tombstone or complete snapshot absence" },
  recovery: { idempotency: "immutable request key", lookup: true },
  callback: { signatureHeader: "x-source-signature", maxAgeMs: 300000, maxBytes: 65536 },
  authentication: { scheme: "Bearer" },
  rateHints: { maximumConcurrentRequestsPerConnection: 1, defaultRequestsPerMinute: 60 },
};
export function manifestFor(adapterId = "controlled-http"): AdapterManifest {
  if (adapterId !== "controlled-http") throw new AdapterError("SOURCE_ADAPTER_UNAVAILABLE");
  return controlledHttpManifest;
}
export function authenticationHeaders(adapterId: string | undefined, secret: string): Record<string, string> {
  manifestFor(adapterId);
  return { Authorization: `Bearer ${secret}` };
}
export function createObservationAdapter(config: AdapterConfig, transport: AdapterTransport) {
  const manifest = manifestFor(config.adapterId ?? config.protocol);
  if (config.capabilities.some((capability) => !manifest.supportedCapabilities.includes(capability)))
    throw new AdapterError("SOURCE_CAPABILITY_UNAVAILABLE");
  if (!manifest.supportedMappingVersions.includes(config.mappingVersion ?? 1) || (config.policyVersion ?? 1) !== manifest.policyVersion)
    throw new AdapterError("SOURCE_MAPPING_UNAVAILABLE");
  return new ControlledHttpAdapter(config, transport);
}
export interface ObservationAdapter {
  readonly manifest: AdapterManifest;
  normalize(raw: unknown): SourceRecord;
  snapshot(): Promise<{ epoch: string; cursor: number; complete: boolean; records: SourceRecord[] }>;
  changes(checkpoint: { epoch: string; cursor: number }): Promise<{ epoch: string; cursor: number; changes: { sequence: number; record: SourceRecord }[] }>;
  previewSnapshot(): Promise<{ snapshot: { epoch: string; cursor: number; complete: boolean; records: SourceRecord[] }; errors: string[]; diagnostics: AdapterDiagnostic[] }>;
  health(): Promise<void>;
  parseCallback(rawBody: string, signature: string | undefined, secret: string, now: number): CallbackNotice;
}
export interface ActionAdapter {
  setGate(request: ProviderGateRequest): Promise<ProviderResult>;
  lookup(operationId: string): Promise<ProviderResult>;
}
export function sourceIdentity(tenant: string, namespace: string, kind: SourceKind | "passenger", externalId: string) {
  return createHash("sha256").update(JSON.stringify([tenant, namespace, kind, externalId])).digest("hex").slice(0, 32);
}
const relationships: Record<string, SourceKind | "passenger"> = {
  operatingLegId: "flightLeg", marketedFlightId: "codeshare", reservationId: "reservation",
  itinerarySegmentId: "itinerarySegment", entitlementId: "entitlement", passengerId: "passenger",
  passengerLegId: "passengerLeg", documentId: "document", bagId: "bag",
};
export const relationshipFields = Object.keys(relationships);
/** Target namespaces come only from the approved server profile; source payloads cannot select tenants. */
export function relationshipIdentities(tenant: string, namespace: string, record: SourceRecord, relationshipNamespaces: Record<string, string> = {}) {
  return Object.fromEntries(Object.entries(record.data).flatMap(([field, value]) => {
    const kind = relationships[field];
    return kind && typeof value === "string" ? [[field, { id: sourceIdentity(tenant, relationshipNamespaces[field] ?? namespace, kind, value), kind, externalId: value }]] : [];
  }));
}
export function operatingSubjectIdentity(tenant: string, record: SourceRecord) {
  if (record.kind !== "flightLeg" || record.deleted) return undefined;
  const { operatingCarrier, operatingFlightNumber, originDate, departureStation } = record.data;
  if (![operatingCarrier, operatingFlightNumber, originDate, departureStation].every((value) => typeof value === "string" && value.length > 0)) return undefined;
  const data = { operatingCarrier: operatingCarrier as string, operatingFlightNumber: operatingFlightNumber as string, originDate: originDate as string, departureStation: departureStation as string };
  const id = createHash("sha256").update(JSON.stringify([tenant, "operatingLeg", data.operatingCarrier, data.operatingFlightNumber, data.originDate, data.departureStation])).digest("hex").slice(0, 32);
  return { id, ...data };
}
