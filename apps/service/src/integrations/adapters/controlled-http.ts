import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { providerChangesSchema, providerSnapshotSchema, sourceRecordSchema, sourceDataSchemas, type SourceRecord } from "../../../../../packages/contracts/src/integrations.js";
import { AdapterError, controlledHttpManifest, type AdapterConfig, type AdapterDiagnostic, type AdapterTransport } from "./index.js";

const resultSchema = z.strictObject({
  operationId: z.string().min(1).max(160), status: z.enum(["confirmed", "rejected", "accepted", "unknown", "not-found"]),
  code: z.string().regex(/^[A-Z0-9_]{1,80}$/).optional(), record: sourceRecordSchema.optional(),
});
export type ProviderResult = z.infer<typeof resultSchema>;
export interface ProviderGateRequest { operationId: string; externalId: string; expectedRevision: number; payload: { gate: string } }
const callbackSchema = z.strictObject({ eventId: z.string().min(1).max(160), occurredAt: z.iso.datetime(), event: z.literal("source.changed") });
export type CallbackNotice = z.infer<typeof callbackSchema>;

/** All controlled-provider paths, payloads, ordering and mapping rules live here. */
export class ControlledHttpAdapter {
  readonly manifest = controlledHttpManifest;
  constructor(private config: AdapterConfig, private transport: AdapterTransport) {}
  normalize(raw: unknown): SourceRecord {
    return this.map(raw, true);
  }
  private map(raw: unknown, requireRead: boolean): SourceRecord {
    const envelope = sourceRecordSchema.safeParse(raw);
    if (!envelope.success) throw new AdapterError("SOURCE_SCHEMA_INVALID", [{ code: "SOURCE_SCHEMA_INVALID", fields: envelope.error.issues.map((issue) => issue.path.map(String).join(".")).slice(0, 20) }]);
    const record = envelope.data;
    if (record.sourceMetadata !== undefined) throw new AdapterError("SOURCE_METADATA_INVALID", [{ code: "SOURCE_METADATA_INVALID", externalId: record.externalId, kind: record.kind }]);
    const supported = this.config.capabilities.some((capability) => this.manifest.reads[capability]?.includes(record.kind));
    if (requireRead && !supported) throw new AdapterError("SOURCE_CAPABILITY_UNAVAILABLE", [{ code: "SOURCE_CAPABILITY_UNAVAILABLE", externalId: record.externalId, kind: record.kind }]);
    // A tombstone needs identity and revision; it must not invent missing former fields.
    if (record.deleted) return { ...record, data: {} };
    let mapped = record.data;
    if (record.kind === "flightLeg" && this.config.mappingVersion === 2 && Object.hasOwn(mapped, "gateCode")) {
      if (Object.hasOwn(mapped, "gate") && mapped.gate !== mapped.gateCode) throw new AdapterError("SOURCE_MAPPING_CONFLICT", [{ code: "SOURCE_MAPPING_CONFLICT", externalId: record.externalId, kind: record.kind, fields: ["gate", "gateCode"] }]);
      const { gateCode, ...rest } = mapped;
      mapped = { ...rest, gate: gateCode };
    }
    const data = sourceDataSchemas[record.kind].safeParse(mapped);
    if (!data.success) throw new AdapterError("SOURCE_MAPPING_INVALID", [{ code: "SOURCE_MAPPING_INVALID", externalId: record.externalId, kind: record.kind, fields: data.error.issues.map((issue) => issue.path.map(String).join(".")).slice(0, 20) }]);
    if (record.kind === "flightLeg") {
      if ((mapped.operatingCarrier !== undefined && mapped.operatingCarrier !== record.airline) || (mapped.departureStation !== undefined && mapped.departureStation !== record.station)) throw new AdapterError("SOURCE_MAPPING_SCOPE_CONFLICT", [{ code: "SOURCE_MAPPING_SCOPE_CONFLICT", externalId: record.externalId, kind: record.kind, fields: ["operatingCarrier", "departureStation"] }]);
      if (mapped.originDate !== undefined && mapped.departureLocalDate !== undefined && mapped.originDate !== mapped.departureLocalDate) throw new AdapterError("SOURCE_MAPPING_DATE_CONFLICT", [{ code: "SOURCE_MAPPING_DATE_CONFLICT", externalId: record.externalId, kind: record.kind, fields: ["originDate", "departureLocalDate"] }]);
    }
    return { ...record, data: data.data };
  }
  preview(raw: unknown) {
    const parsed = providerSnapshotSchema.safeParse(raw);
    if (!parsed.success) throw new AdapterError("SOURCE_SCHEMA_INVALID");
    const records: SourceRecord[] = [], diagnostics: AdapterDiagnostic[] = [];
    for (const record of parsed.data.records) {
      try { records.push(this.normalize(record)); }
      catch (error) { if (!(error instanceof AdapterError)) throw error; diagnostics.push(...error.diagnostics); }
    }
    return { snapshot: { ...parsed.data, records }, errors: [...new Set(diagnostics.map((entry) => entry.code))], diagnostics: diagnostics.slice(0, 100) };
  }
  async snapshot() {
    const preview = await this.previewSnapshot();
    if (preview.errors.length) throw new AdapterError(preview.errors[0], preview.diagnostics);
    return preview.snapshot;
  }
  async previewSnapshot() { return this.preview(await this.transport("/snapshot")); }
  async changes(checkpoint: { epoch: string; cursor: number }) {
    const parsed = providerChangesSchema.safeParse(await this.transport(`/changes?after=${checkpoint.cursor}&epoch=${encodeURIComponent(checkpoint.epoch)}`));
    if (!parsed.success) throw new AdapterError("SOURCE_SCHEMA_INVALID");
    const diagnostics: AdapterDiagnostic[] = [], changes: z.infer<typeof providerChangesSchema>["changes"] = [];
    for (const change of parsed.data.changes) {
      try { changes.push({ ...change, record: this.normalize(change.record) }); }
      catch (error) { if (!(error instanceof AdapterError)) throw error; diagnostics.push(...error.diagnostics); }
    }
    if (diagnostics.length) throw new AdapterError(diagnostics[0].code, diagnostics.slice(0, 100));
    return { ...parsed.data, changes };
  }
  async health() {
    const value = z.strictObject({ ok: z.literal(true), protocol: z.literal("controlled-http-v1") }).safeParse(await this.transport("/health"));
    if (!value.success) throw new AdapterError("SOURCE_SCHEMA_INVALID");
  }
  async setGate(request: ProviderGateRequest) {
    if (!this.config.capabilities.includes("flight.setGate") || !this.config.capabilities.includes("operation.lookup")) throw new AdapterError("SOURCE_CAPABILITY_UNAVAILABLE");
    return this.result(await this.transport("/commands", { method: "POST", body: JSON.stringify({ ...request, command: "setGate" }) }));
  }
  async lookup(operationId: string) {
    if (!this.config.capabilities.includes("operation.lookup")) throw new AdapterError("SOURCE_CAPABILITY_UNAVAILABLE");
    return this.result(await this.transport(`/operations/${encodeURIComponent(operationId)}`));
  }
  private result(raw: unknown): ProviderResult {
    const result = resultSchema.safeParse(raw);
    if (!result.success) throw new AdapterError("RESULT_CORRELATION_INVALID");
    if (result.data.record && result.data.record.kind !== "flightLeg") throw new AdapterError("RESULT_CORRELATION_INVALID");
    // Command confirmation is evidence for its action owner, not an observation grant.
    return { ...result.data, ...(result.data.record ? { record: this.map(result.data.record, false) } : {}) };
  }
  parseCallback(rawBody: string, signature: string | undefined, secret: string, now: number): CallbackNotice {
    if (Buffer.byteLength(rawBody) > this.manifest.callback.maxBytes || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) throw new AdapterError("CALLBACK_AUTH_FAILED");
    const expected = createHmac("sha256", secret).update(rawBody).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"))) throw new AdapterError("CALLBACK_AUTH_FAILED");
    let raw: unknown;
    try { raw = JSON.parse(rawBody); } catch { throw new AdapterError("CALLBACK_SCHEMA_INVALID"); }
    const notice = callbackSchema.safeParse(raw);
    if (!notice.success) throw new AdapterError("CALLBACK_SCHEMA_INVALID");
    if (Math.abs(now - Date.parse(notice.data.occurredAt)) > this.manifest.callback.maxAgeMs) throw new AdapterError("CALLBACK_EXPIRED");
    return notice.data;
  }
}
