import { z } from "zod";
import { AdapterError, type AdapterTransport } from "./index.js";

const target = z.strictObject({ itemId: z.string().min(1).max(160), externalId: z.string().min(1).max(160), operatingLegId: z.string().min(1).max(160), airline: z.string().min(1).max(160), station: z.string().min(1).max(160), expectedRevision: z.number().int().positive() });
export interface ProviderPartyRequest { operationId: string; requestHash: string; action: "checkIn" | "board"; items: z.infer<typeof target>[] }
const itemResult = target.omit({ expectedRevision: true }).extend({ status: z.enum(["confirmed", "rejected", "accepted", "unknown"]), code: z.string().regex(/^[A-Z0-9_]{1,80}$/).optional(), revision: z.number().int().positive().optional() });
const resultSchema = z.strictObject({ operationId: z.string().min(1).max(160), status: z.enum(["known", "not-found"]), requestHash: z.string().min(1).max(160).optional(), items: z.array(itemResult).max(100).optional() }).superRefine((result, ctx) => {
  if (result.status === "known" && result.requestHash === undefined || result.status === "not-found" && (result.requestHash !== undefined || result.items !== undefined)) ctx.addIssue({ code: "custom", message: "Known results require the original intent hash; absence cannot carry item or intent evidence." });
});
export type ProviderPartyResult = z.infer<typeof resultSchema>;
/** Synthetic party protocol. Real providers require their own accepted action semantics. */
export class ControlledPartyAdapter {
  constructor(private transport: AdapterTransport) {}
  private result(value: unknown): ProviderPartyResult {
    const parsed = resultSchema.safeParse(value);
    if (!parsed.success) throw new AdapterError("PARTY_RESULT_INVALID");
    return parsed.data;
  }
  async submit(request: ProviderPartyRequest) { return this.result(await this.transport("/party-commands", { method: "POST", body: JSON.stringify(request) })); }
  async lookup(key: string) { return this.result(await this.transport(`/party-operations/${encodeURIComponent(key)}`)); }
}
