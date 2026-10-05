import test from "node:test";
import assert from "node:assert/strict";
import { sourceLab } from "../support/source-lab.js";
import { customerProjectionSchema, customerSchemaEventSchema } from "../../packages/contracts/src/customer-schema.js";

test("HTTP masks and reader negotiation also apply to live schema views and reconnection", async () => {
  const x = await sourceLab();
  const controllers: AbortController[] = [];
  try {
    await x.create();
    const root = `${x.root}/customer-schema`;
    const rights = ["customer.wire.read", "customer.wire.export"];
    for (const id of rights) assert.equal((await x.c.request(`${root}/registry`, { id, label: id })).status, 201);
    assert.equal((await x.c.request(`${root}/grants`, { actorId: x.actorId, permissions: ["schema.preview", ...rights], airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    const namespace = `custom.${x.tenant.id}`;
    const fields = ["visible", "other"].map((key) => ({ fieldId: `${namespace}.${key}`, namespace, tenantId: x.tenant.id, entityKind: "flightLeg", definitionRevision: 1, label: key, meaning: `Synthetic wire ${key}`, owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 80 }, nullable: true, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]], write: [rights[0]], search: [], export: [rights[1]], ai: [] }, dependencies: [], lifecycle: "active" }));
    const bundle = { contractVersion: 1, bundleId: "wire-fields", tenantId: x.tenant.id, revision: 1, fields, forms: [], layouts: [], packs: [], mappings: [] };
    assert.equal((await x.c.request(`${root}/publish`, { expectedActiveRevision: 0, bundle })).status, 201);
    const mask = new URLSearchParams({ fields: fields[0]!.fieldId, reader: JSON.stringify({ versions: [1], features: ["typed-fields-v1"] }) });
    for (const endpoint of ["snapshot", "export"]) {
      const response = await x.c.request(`${root}/${endpoint}?${mask}`);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      const projection = customerProjectionSchema.parse(response.body);
      assert.deepEqual(projection.fields.map((field) => field.fieldId), [fields[0]!.fieldId]);
      assert.equal(JSON.stringify(projection).includes(fields[1]!.fieldId), false);
    }
    const unsupported = new URLSearchParams({ reader: JSON.stringify({ versions: [2], features: [] }) });
    for (const endpoint of ["snapshot", "export", "events"]) {
      const response = await x.c.request(`${root}/${endpoint}?${unsupported}`);
      assert.equal(response.status, 422);
      assert.equal(response.body.error.code, "SCHEMA_UPGRADE_REQUIRED");
    }
    const firstEvent = async (after?: string) => {
      const controller = new AbortController(); controllers.push(controller);
      const response = await fetch(`${x.h.base}/api/v1${root}/events?${mask}`, { headers: { Cookie: x.c.cookie, ...(after ? { "Last-Event-ID": after } : {}) }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) });
      assert.equal(response.status, 200);
      const reader = response.body!.getReader(), decoder = new TextDecoder();
      let chunk = "";
      while (!chunk.includes("\n\n")) chunk += decoder.decode((await reader.read()).value, { stream: true });
      const lines = chunk.split("\n\n")[0]!.split("\n");
      const entry = (name: string) => lines.find((line) => line.startsWith(`${name}: `))!.slice(name.length + 2);
      const event = customerSchemaEventSchema.parse({ event: entry("event"), id: entry("id"), data: JSON.parse(entry("data")) });
      controller.abort();
      return event;
    };
    const initial = await firstEvent();
    assert.equal(initial.event, "snapshot");
    assert.equal(JSON.stringify(initial).includes(fields[1]!.fieldId), false);
    assert.equal((await x.c.request(`${root}/publish`, { expectedActiveRevision: 1, bundle: { ...bundle, revision: 2 } })).status, 201);
    const replacement = await firstEvent(initial.id);
    assert.equal(replacement.event, "replacement", "A changed published interpretation must explicitly replace a reconnecting view.");
    assert.equal(replacement.data.schemaRevision, 2);
  } finally { for (const controller of controllers) controller.abort(); await x.dispose(); }
});
