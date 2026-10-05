import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { harness, type LabClient } from "../api/helpers.js";
import { createControlledProvider } from "../../apps/controlled-provider/src/provider.js";
import type { IntegrationProfile } from "../../apps/service/src/integrations/runtime.js";

export async function sourceProvider() {
  const directory = await mkdtemp(join(tmpdir(), "source-provider-"));
  const provider = await createControlledProvider({ databasePath: join(directory, "source.sqlite"), token: "source-secret", controlToken: "source-control", callbackSecret: "source-callback-secret" });
  provider.server.listen(0, "127.0.0.1"); await once(provider.server, "listening");
  const base = `http://127.0.0.1:${(provider.server.address() as { port: number }).port}`;
  return {
    provider, base, directory,
    control: async (value?: unknown) => (await fetch(base + (value ? "/control" : "/inspection"), { method: value ? "POST" : "GET", headers: { Authorization: "Bearer source-control", "Content-Type": "application/json" }, body: value ? JSON.stringify(value) : undefined })).json(),
    dispose: async () => { await provider.close(); await rm(directory, { recursive: true, force: true }); },
  };
}
export function sourceProfile(base: string, override: Partial<IntegrationProfile> = {}): IntegrationProfile {
  return { id: "controlled", label: "Independent source", namespace: "controlled-account", tenantIds: ["*"], baseUrl: base, secretRef: "primary", secrets: { primary: "source-secret", callback: "source-callback-secret" }, callbackSecretRef: "callback", capabilities: ["flight.read", "flight.setGate", "operation.lookup"], airlines: ["LAB"], stations: ["JFK"], pollIntervalMs: 60000, ...override };
}
export async function provisionSource(c: LabClient, scope: { airlines?: string[]; stations?: string[] } = {}) {
  const airlines = scope.airlines ?? ["LAB"], stations = scope.stations ?? ["JFK"];
  await c.staff();
  const tenant = (await c.request("/platform/tenants", { name: "Source audit airline" })).body;
  const workspace = (await c.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Source desk", mode: "connected", airlines, stations })).body;
  const root = `/platform/workspaces/${workspace.id}`;
  const actorId = (await c.request("/session")).body.actorId;
  await c.request(`${root}/grants`, { actorId, role: "facilitator", airlines, stations });
  return { tenant, workspace, root, actorId };
}
export async function sourceLab(override: Partial<IntegrationProfile> = {}, options: { now?: () => number; profiles?: IntegrationProfile[] | ((base: string) => IntegrationProfile[]); scope?: { airlines?: string[]; stations?: string[] } } = {}) {
  const source = await sourceProvider();
  const profile = sourceProfile(source.base, override);
  const h = await harness({ now: options.now, integrationProfiles: [profile, ...(typeof options.profiles === "function" ? options.profiles(source.base) : options.profiles ?? [])] });
  const c = await h.client(), context = await provisionSource(c, options.scope);
  const create = async (profileId = profile.id, activation: any = {}) => {
    const connection = (await c.request(`${context.root}/connections`, { profileId })).body;
    const sync = await c.request(`${context.root}/connections/${connection.id}/sync`, {});
    if (sync.status !== 200) throw new Error(JSON.stringify(sync));
    const active = await c.request(`${context.root}/connections/${connection.id}/activate`, activation);
    if (active.status !== 200) throw new Error(JSON.stringify(active));
    return { connection: active.body.connection, snapshot: active.body.snapshot };
  };
  return { ...source, ...context, profile, h, c, create, dispose: async () => { await h.dispose(); await source.dispose(); } };
}
export function gateRequest(snapshot: any, gate = "B20") {
  const record = snapshot.records.find((record: any) => record.kind === "flightLeg");
  return { operationId: randomUUID(), command: "setGate", recordId: record.id, generation: snapshot.generation, expectedRevision: record.provenance.sourceRevision, payload: { gate } };
}
export async function eventually<T>(read: () => Promise<T>, accepted: (value: T) => boolean, message = "Source result did not settle") {
  for (let i = 0; i < 200; i++) { const value = await read(); if (accepted(value)) return value; await new Promise((resolve) => setTimeout(resolve, 10)); }
  throw new Error(message);
}
