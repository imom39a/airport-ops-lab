import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { harness } from "./helpers.js";
import { provisionSource, sourceLab } from "../support/source-lab.js";
import { customerProjectionSchema } from "../../packages/contracts/src/customer-schema.js";

const rights = ["customer.integration.read", "customer.integration.write", "customer.integration.search", "customer.integration.export", "customer.integration.ai"];
async function permissions(client: any, root: string, actorId: string) {
  for (const id of rights) assert.equal((await client.request(`${root}/registry`, { id, label: id })).status, 201);
  assert.equal((await client.request(`${root}/grants`, { actorId, permissions: ["schema.preview", "staff.reference.read", ...rights], airlines: ["LAB"], stations: ["JFK", "ATL"] })).status, 201);
}
function field(tenantId: string, entityKind = "passengerLeg", extra: Record<string, unknown> = {}) {
  const namespace = `custom.${tenantId}`;
  return { fieldId: `${namespace}.handlingContract`, namespace, tenantId, entityKind, definitionRevision: 1, label: "Handling agreement", meaning: "Synthetic handling agreement reference", owner: "provider", type: { kind: "text", minLength: 0, maxLength: 80 }, nullable: true, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]], write: [], search: [rights[2]], export: [rights[3]], ai: [rights[4]] }, dependencies: [], lifecycle: "active", ...extra };
}
function bundle(tenantId: string, fields: unknown[], extra: Record<string, unknown> = {}) {
  return { contractVersion: 1, bundleId: "synthetic-customer-extension", tenantId, revision: 1, fields, forms: [], layouts: [], packs: [], mappings: [], ...extra };
}

test("two customers map different provider attributes with one release and retain known missing and invalid states", async () => {
  const x = await sourceLab({ capabilities: ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read"], stations: ["JFK", "ATL"] }, { scope: { stations: ["JFK", "ATL"] } });
  try {
    await x.control({ fixture: "party-passengers" });
    await x.create();
    const root = `${x.root}/customer-schema`;
    await permissions(x.c, root, x.actorId);
    const first = field(x.tenant.id);
    const publish = await x.c.request(`${root}/publish`, { expectedActiveRevision: 0, bundle: bundle(x.tenant.id, [first], { mappings: [{ fieldId: first.fieldId, sourceKind: "passengerLeg", namespace: x.profile.namespace, selector: ["handlingContract"], conversion: "identity", onInvalid: "quarantine" }] }) });
    assert.equal(publish.status, 201, JSON.stringify(publish.body));
    const before = customerProjectionSchema.parse((await x.c.request(`${root}/snapshot`)).body);
    const values = before.records.filter((entry) => entry.record.kind === "passengerLeg").map((entry) => entry.fields[0]?.value);
    assert.equal(values.filter((value) => value?.state === "known").length, 1);
    assert.equal(values.filter((value) => value?.state === "unavailable").length, 2);
    assert.equal(JSON.stringify((await x.c.request(`${x.root}/snapshot`)).body).includes("SYN-HANDLER-A"), false, "Private attributes never enter the legacy source payload.");

    const secondClient = await x.h.client();
    const second = await provisionSource(secondClient, { stations: ["JFK", "ATL"] });
    const connection = (await secondClient.request(`${second.root}/connections`, { profileId: x.profile.id })).body;
    assert.equal((await secondClient.request(`${second.root}/connections/${connection.id}/sync`, {})).status, 200);
    assert.equal((await secondClient.request(`${second.root}/connections/${connection.id}/activate`, {})).status, 200);
    const secondRoot = `${second.root}/customer-schema`;
    await permissions(secondClient, secondRoot, second.actorId);
    const secondField = field(second.tenant.id, "passengerLeg", { label: "Customer B handler" });
    assert.equal((await secondClient.request(`${secondRoot}/publish`, { expectedActiveRevision: 0, bundle: bundle(second.tenant.id, [secondField], { mappings: [{ fieldId: secondField.fieldId, sourceKind: "passengerLeg", namespace: x.profile.namespace, selector: ["agreementCode"], conversion: "identity", onInvalid: "quarantine" }] }) })).status, 201);
    const other = customerProjectionSchema.parse((await secondClient.request(`${secondRoot}/snapshot`)).body);
    assert.ok(JSON.stringify(other).includes("SYN-HANDLER-B"));
    assert.equal(JSON.stringify(other).includes(first.fieldId), false);
    assert.equal((await secondClient.request(`${root}/snapshot`)).status, 403);

    const invalid = (await x.control()).records.find((record: any) => record.externalId === "party-leg-1");
    await x.control({ record: { ...invalid, revision: invalid.revision + 1, attributes: { handlingContract: false } } });
    const catalog = (await x.c.request(`${x.root}/connections`)).body;
    assert.equal((await x.c.request(`${x.root}/connections/${catalog.connections[0].id}/sync`, {})).status, 200);
    const after = customerProjectionSchema.parse((await x.c.request(`${root}/snapshot`)).body);
    assert.equal(after.records.find((entry) => entry.fields.some((entry) => entry.value.state === "quarantined"))?.record.kind, "passengerLeg");
    assert.ok(after.records.some((entry) => entry.fields.some((value) => value.value.state === "quarantined" && !!value.provenance)));
  } finally { await x.dispose(); }
});

test("synthetic contributions use the same typed view and stay isolated by run and reset", async () => {
  const h = await harness();
  try {
    const c = await h.client(); await c.staff();
    const tenant = (await c.request("/platform/tenants", { name: "Synthetic schema tenant" })).body;
    const workspace = (await c.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Synthetic schema desk", mode: "demo", airlines: ["LAB"], stations: ["JFK", "ATL"] })).body;
    const actorId = (await c.request("/session")).body.actorId;
    const base = `/platform/workspaces/${workspace.id}`;
    assert.equal((await c.request(`${base}/grants`, { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "ATL"] })).status, 201);
    const root = `${base}/customer-schema`;
    await permissions(c, root, actorId);
    const memo = field(tenant.id, "passengerLeg", { fieldId: `custom.${tenant.id}.memo`, owner: "local", localScope: "tenant", permissions: { read: [rights[0]], write: [rights[1]], search: [rights[2]], export: [rights[3]], ai: [rights[4]] } });
    assert.equal((await c.request(`${root}/publish`, { expectedActiveRevision: 0, bundle: bundle(tenant.id, [memo]) })).status, 201);
    const runA = await c.request("/runs", { preset: "normal", kind: "staff", workspaceId: workspace.id });
    assert.equal(runA.status, 201, JSON.stringify(runA.body));
    const runB = await c.request("/runs", { preset: "normal", kind: "staff", workspaceId: workspace.id });
    assert.equal(runB.status, 201);
    const query = { contractVersion: 1, kind: "passengerLeg", fields: { required: [memo.fieldId], optional: [] }, filters: [], sorts: [], limit: 10, reader: { versions: [1], features: [] } };
    const a = await c.request(`${root}/query?runId=${runA.body.runId}`, query);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const record = customerProjectionSchema.parse(a.body).records[0]!.record;
    const context = (await c.request(`${root}/context?runId=${runA.body.runId}`)).body;
    const edit = { operationId: randomUUID(), entity: { tenantId: tenant.id, namespace: record.namespace, kind: record.kind, id: record.id }, scope: { tenantId: tenant.id, installationId: context.installation.id, environment: context.installation.environment, ...context.synthetic }, schemaRevision: 1, expectedContributionRevision: 0, changes: [{ fieldId: memo.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "synthetic-run-A-only" } } }] };
    assert.equal((await c.request(`${root}/edits?runId=${runA.body.runId}`, edit)).status, 201);
    const b = await c.request(`${root}/query?runId=${runB.body.runId}`, query);
    assert.equal(b.status, 200);
    assert.ok(b.body.records.every((entry: any) => entry.fields[0].value.state === "unset"));
    assert.equal(JSON.stringify(b.body).includes("synthetic-run-A-only"), false);
    assert.equal((await c.request(`${root}/edits?runId=${runB.body.runId}`, edit)).status, 403);
    assert.equal((await c.request(`${root}/query?runId=${runA.body.runId}`, { ...query, reader: { versions: [2], features: [] } })).body.error.code, "SCHEMA_UPGRADE_REQUIRED");

    c.runId = runA.body.runId;
    await c.register("lobby");
    const reset = await c.command("reset", { preset: "normal" });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.equal(reset.body.outcome.status, "committed");
    const replacementId = reset.body.outcome.details.replacementRunId;
    assert.ok(replacementId); assert.notEqual(replacementId, runA.body.runId);
    for (const response of [
      await c.request(`${root}/query?runId=${runA.body.runId}`, query),
      await c.request(`${root}/edits?runId=${runA.body.runId}`, edit),
      await c.request(`${root}/receipts/${edit.operationId}?runId=${runA.body.runId}`),
    ]) {
      assert.equal(response.status, 409, JSON.stringify(response.body));
      assert.equal(response.body.error.code, "VIEW_REPLACEMENT_REQUIRED");
    }
    const replacement = await c.request(`${root}/query?runId=${replacementId}`, query);
    assert.equal(replacement.status, 200, JSON.stringify(replacement.body));
    const replacementView = customerProjectionSchema.parse(replacement.body);
    assert.equal(replacementView.schemaRevision, a.body.schemaRevision);
    assert.equal(replacementView.fields[0]!.fieldId, memo.fieldId);
    assert.ok(replacementView.records.length);
    assert.ok(replacementView.records.every((entry) => entry.fields[0]!.value.state === "unset"));
    assert.equal(JSON.stringify(replacementView).includes("synthetic-run-A-only"), false);
    const staleScope = await c.request(`${root}/edits?runId=${replacementId}`, { ...edit, operationId: randomUUID() });
    assert.equal(staleScope.status, 403); assert.equal(staleScope.body.error.code, "VALUE_SCOPE_MISMATCH");
    const replacementContext = (await c.request(`${root}/context?runId=${replacementId}`)).body;
    assert.equal(replacementContext.installation.id, context.installation.id, "The published simulator definitions survive reset.");
    assert.equal(replacementContext.synthetic.runId, replacementId);
    assert.notEqual(replacementView.records[0]!.record.namespace, record.namespace);
  } finally { await h.dispose(); }
});
