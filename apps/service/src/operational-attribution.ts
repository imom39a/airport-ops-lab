import { operationClientAttributionSchema, type OperationClientAttribution } from "../../../packages/contracts/src/operational-attribution.js";
import type { Store } from "./store.js";

/** Additive evidence leaves all original v1 envelope and receipt bytes untouched. */
export class OperationalAttribution {
  constructor(private store: Store) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS operational_client_attribution(
      kind TEXT NOT NULL, scope_id TEXT NOT NULL, actor_id TEXT NOT NULL, operation_id TEXT NOT NULL,
      value TEXT NOT NULL, PRIMARY KEY(kind,scope_id,actor_id,operation_id));`);
  }
  save(kind: "simulator" | "connected" | "customer-edit", scopeId: string, value: OperationClientAttribution) {
    const safe = operationClientAttributionSchema.parse(value);
    const previous = this.read(kind, scopeId, safe.actorId, safe.operationId);
    if (previous) {
      if (JSON.stringify(previous) !== JSON.stringify(safe)) throw new Error("Original naming attribution cannot be replaced.");
      return;
    }
    this.store.run("INSERT INTO operational_client_attribution VALUES(?,?,?,?,?)", kind, scopeId, safe.actorId, safe.operationId, JSON.stringify(safe));
  }
  read(kind: "simulator" | "connected" | "customer-edit", scopeId: string, actorId: string, operationId: string) {
    const row = this.store.get("SELECT value FROM operational_client_attribution WHERE kind=? AND scope_id=? AND actor_id=? AND operation_id=?", kind, scopeId, actorId, operationId);
    return row ? operationClientAttributionSchema.parse(JSON.parse(row.value)) : undefined;
  }
}
