import type { Store } from "../store.js";
import { HttpError } from "../auth.js";
import type { ConnectedRecord } from "../../../../packages/contracts/src/integrations.js";

export interface BoundSource {
  id: string;
  workspaceId: string;
  namespace: string;
  ready: boolean;
  capabilities: string[];
  airlines: string[];
  stations: string[];
  mappingVersion: number;
  policyVersion: number;
  configurationFingerprint: string;
}
export interface SourceBinding {
  capability: string;
  airline: string;
  station: string;
  connectionId: string;
}
/** An ownership transfer changes only its declared capabilities. */
export class SourceBindings {
  constructor(private store: Store) {}
  owner(workspaceId: string, capability: string, airline?: string, station?: string) {
    const rows = this.store.all("SELECT DISTINCT connection_id FROM source_bindings WHERE workspace_id=? AND capability=? AND (? IS NULL OR airline=?) AND (? IS NULL OR station=?)", workspaceId, capability, airline ?? null, airline ?? null, station ?? null, station ?? null);
    return rows.length === 1 ? rows[0].connection_id as string : undefined;
  }
  all(workspaceId: string): SourceBinding[] {
    return this.store.all("SELECT capability,airline,station,connection_id AS connectionId FROM source_bindings WHERE workspace_id=? ORDER BY capability,airline,station", workspaceId) as SourceBinding[];
  }
  selection(candidate: BoundSource, input: any) {
    const selected = input.capabilities ?? candidate.capabilities;
    if (!Array.isArray(selected) || !selected.length || selected.some((capability) => typeof capability !== "string" || !candidate.capabilities.includes(capability)) || new Set(selected).size !== selected.length || Object.keys(input).some((key) => !["capabilities", "replace", "reviewFingerprint"].includes(key)))
      throw new HttpError(400, "INVALID_SOURCE_BINDING", "Select declared source capabilities. Replacement must be explicit.");
    if (input.capabilities !== undefined && input.replace !== true && selected.some((capability) => candidate.airlines.some((airline) => candidate.stations.some((station) => { const owner = this.owner(candidate.workspaceId, capability, airline, station); return owner && owner !== candidate.id; }))))
      throw new HttpError(409, "SOURCE_OWNER_CONFLICT", "A current source owns this capability. Review a replacement before transferring ownership.");
    return selected as string[];
  }
  transfer(candidate: BoundSource, capabilities: string[]) {
    for (const capability of capabilities)
      for (const airline of candidate.airlines)
        for (const station of candidate.stations)
          this.store.run("INSERT INTO source_bindings VALUES(?,?,?,?,?) ON CONFLICT(workspace_id,capability,airline,station) DO UPDATE SET connection_id=excluded.connection_id", candidate.workspaceId, capability, airline, station, candidate.id);
    return this.all(candidate.workspaceId);
  }
  comparison(candidate: BoundSource, activeSources: BoundSource[], includesRecord: (owner: BoundSource, record: ConnectedRecord) => boolean) {
    const active = activeSources[0];
    const records = (owner: BoundSource) => this.store.all("SELECT value FROM source_records WHERE connection_id=? AND deleted=0", owner.id).map((row) => JSON.parse(row.value) as ConnectedRecord).filter((record) => includesRecord(owner, record));
    const prepared = records(candidate), prior = activeSources.flatMap(records);
    const identity = (record: any) => `${record.kind}:${record.externalId}`;
    const candidateKeys = new Set(prepared.map(identity)), priorKeys = new Set(prior.map(identity));
    const count = (values: any[]) => Object.fromEntries([...new Set(values.map((record) => record.kind))].sort().map((kind) => [kind, values.filter((record) => record.kind === kind).length]));
    return {
      candidateConnectionId: candidate.id, activeConnectionId: active?.id ?? null,
      activeConnectionIds: activeSources.map((owner) => owner.id),
      ready: candidate.ready,
      identity: { namespaceChanged: activeSources.some((owner) => owner.namespace !== candidate.namespace), missing: prior.filter((record) => !candidateKeys.has(identity(record))).map(identity), added: prepared.filter((record) => !priorKeys.has(identity(record))).map(identity) },
      differences: prepared.flatMap((record) => {
        const old = prior.find((item) => identity(item) === identity(record));
        if (!old) return [];
        const fields = [...new Set([...Object.keys(old.data), ...Object.keys(record.data)])].filter((field) => JSON.stringify(old.data[field]) !== JSON.stringify(record.data[field]));
        return fields.length ? [{ identity: identity(record), fields }] : [];
      }),
      coverage: { active: count(prior), candidate: count(prepared) },
      scope: { active: active ? { airlines: [...new Set(activeSources.flatMap((owner) => owner.airlines))], stations: [...new Set(activeSources.flatMap((owner) => owner.stations))] } : null, candidate: { airlines: candidate.airlines, stations: candidate.stations } },
      mapping: { active: active?.mappingVersion ?? null, activeVersions: [...new Set(activeSources.map((owner) => owner.mappingVersion))], candidate: candidate.mappingVersion },
      policy: { active: active?.policyVersion ?? null, activeVersions: [...new Set(activeSources.map((owner) => owner.policyVersion))], candidate: candidate.policyVersion },
      capabilities: { active: active?.capabilities ?? [], candidate: candidate.capabilities },
      configurationFingerprint: candidate.configurationFingerprint,
      currentBindings: this.all(candidate.workspaceId),
    };
  }
}
