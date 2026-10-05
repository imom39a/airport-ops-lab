import { z } from "zod";
import { sourceDataSchemas, type SourceRecord } from "../../../../../packages/contracts/src/integrations.js";
import { AdapterError, snapshotInventoryManifest, type AdapterConfig, type AdapterDiagnostic, type AdapterTransport } from "./index.js";
import type { CallbackNotice, ProviderGateRequest, ProviderResult } from "./controlled-http.js";

const key = z.string().min(1).max(160);
const base = { key, carrier: key, airport: key };
const rowSchema = z.discriminatedUnion("category", [
  z.strictObject({ ...base, category: z.literal("flight"), flightNo: key.optional(), businessDate: z.iso.date().optional(), origin: key.optional(), destination: key.optional(), stand: z.string().min(1).max(12).optional(), equipment: key.optional() }),
  z.strictObject({ ...base, category: z.literal("person"), forename: z.string().max(160).optional(), surname: z.string().max(160).optional() }),
  z.strictObject({ ...base, category: z.literal("traveler"), personKey: key, flightKey: key, handlingCode: key.optional() }),
]);
const publicationSchema = z.strictObject({ publicationId: key, coverage: z.enum(["complete", "partial"]), inventory: z.array(z.unknown()).max(10000) });

/** No upstream ordering, revision, occurrence time, replay, webhook or operational writes. */
export class SnapshotInventoryAdapter {
  readonly manifest = snapshotInventoryManifest;
  constructor(private config: AdapterConfig, private transport: AdapterTransport) {}
  normalize(raw: unknown): SourceRecord {
    const parsed = rowSchema.safeParse(raw);
    if (!parsed.success) throw new AdapterError("SOURCE_MAPPING_INVALID", [{ code: "SOURCE_MAPPING_INVALID", fields: parsed.error.issues.map(issue => issue.path.map(String).join(".")).slice(0, 20) }]);
    const row = parsed.data;
    const kind = row.category === "flight" ? "flightLeg" : row.category === "person" ? "passenger" : "passengerLeg";
    if (!this.config.capabilities.some(capability => this.manifest.reads[capability]?.includes(kind))) throw new AdapterError("SOURCE_CAPABILITY_UNAVAILABLE", [{ code: "SOURCE_CAPABILITY_UNAVAILABLE", externalId: row.key, kind }]);
    const entries = row.category === "flight" ? {
      operatingCarrier: row.carrier, operatingFlightNumber: row.flightNo, originDate: row.businessDate,
      departureStation: row.origin, arrivalStation: row.destination, gate: row.stand, aircraftId: row.equipment,
    } : row.category === "person" ? { givenName: row.forename, familyName: row.surname } : { passengerId: row.personKey, operatingLegId: row.flightKey };
    const data = sourceDataSchemas[kind].parse(Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined)));
    if (row.category === "flight" && row.origin !== undefined && row.origin !== row.airport) throw new AdapterError("SOURCE_MAPPING_SCOPE_CONFLICT");
    return {
      externalId: row.key, kind, airline: row.carrier, station: row.airport,
      // These are normalized-envelope bookkeeping. sourceMetadata fences their use as upstream evidence.
      revision: 1, observedAt: new Date().toISOString(), data,
      sourceMetadata: { revision: "unavailable", observedAt: "unavailable", checkpoint: "unavailable", ordering: "none" },
      ...(row.category === "traveler" && row.handlingCode !== undefined ? { attributes: { handlingContract: row.handlingCode } } : {}),
    };
  }
  async previewSnapshot() {
    const parsed = publicationSchema.safeParse(await this.transport("/inventory"));
    if (!parsed.success) throw new AdapterError("SOURCE_SCHEMA_INVALID");
    const records: SourceRecord[] = [], diagnostics: AdapterDiagnostic[] = [];
    const identities = new Set<string>();
    for (const row of parsed.data.inventory) {
      try {
        const record = this.normalize(row);
        const identity = JSON.stringify([record.kind, record.externalId]);
        if (identities.has(identity)) throw new AdapterError("SOURCE_IDENTITY_CONFLICT");
        identities.add(identity);
        records.push({ ...record, sourceMetadata: { ...record.sourceMetadata!, publicationId: parsed.data.publicationId } });
      } catch (error) {
        if (!(error instanceof AdapterError)) throw error;
        diagnostics.push(...error.diagnostics);
      }
    }
    return {
      // Compatibility slots are internal only. Runtime never persists them as provider authority.
      snapshot: { epoch: "snapshot-inventory", cursor: 0, publicationId: parsed.data.publicationId, complete: parsed.data.coverage === "complete", records },
      errors: [...new Set(diagnostics.map(entry => entry.code))], diagnostics: diagnostics.slice(0, 100),
    };
  }
  async snapshot() {
    const preview = await this.previewSnapshot();
    if (preview.errors.length) throw new AdapterError(preview.errors[0], preview.diagnostics);
    return preview.snapshot;
  }
  async changes(_checkpoint: { epoch: string; cursor: number }): Promise<{ epoch: string; cursor: number; changes: { sequence: number; record: SourceRecord }[] }> { throw new AdapterError("SOURCE_REPLAY_UNAVAILABLE"); }
  async health() {
    const value = z.strictObject({ available: z.literal(true), dialect: z.literal("inventory/v1") }).safeParse(await this.transport("/readiness"));
    if (!value.success) throw new AdapterError("SOURCE_SCHEMA_INVALID");
  }
  async setGate(_request: ProviderGateRequest): Promise<ProviderResult> { throw new AdapterError("SOURCE_CAPABILITY_UNAVAILABLE"); }
  async lookup(_operationId: string): Promise<ProviderResult> { throw new AdapterError("SOURCE_CAPABILITY_UNAVAILABLE"); }
  parseCallback(_rawBody: string, _signature: string | undefined, _secret: string, _now: number): CallbackNotice { throw new AdapterError("SOURCE_CALLBACK_UNAVAILABLE"); }
}
