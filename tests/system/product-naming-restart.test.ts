import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { request as httpRequest } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { snapshotSchema } from "@airline/contracts";
import { employee, identityCommand, ProductClient, productSecret } from "../support/product-identity.js";
import { testOrigin } from "../api/helpers.js";
import { startProcess } from "./process.js";

const platform = "/api/v1/app/operations/platform", operating = "/api/v1/app/operations";
const stations = ["JFK", "ATL", "BOS", "ORD"];
async function discardCommittedReply(client: ProductClient, path: string, input: unknown, headers: Record<string, string>, status = 201) {
  await new Promise<void>((resolve, reject) => {
    const request = httpRequest(client.base + path, { method: "POST", headers: { Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", ...headers } }, response => {
      assert.equal(response.statusCode, status); response.destroy(); resolve();
    });
    request.on("error", reject); request.end(JSON.stringify(input));
  });
}
async function setup(client: ProductClient) {
  assert.equal((await client.login()).status, 200);
  const session = await client.session(), actorId = session.body.identity.actorId, headers = { "X-CSRF-Token": session.body.csrfToken };
  const tenant = await client.request(platform + "/tenants", { name: "Durable synthetic naming" }, { headers }); assert.equal(tenant.status, 201);
  const workspace = await client.request(`${platform}/tenants/${tenant.body.id}/workspaces`, { name: "Durable naming desk", mode: "demo", airlines: ["LAB"], stations }, { headers }); assert.equal(workspace.status, 201);
  assert.equal((await client.request(`${platform}/workspaces/${workspace.body.id}/grants`, { actorId, role: "facilitator", airlines: ["LAB"], stations }, { headers })).status, 201);
  return { actorId, tenantId: tenant.body.id, workspaceId: workspace.body.id, headers, prefix: `${platform}/workspaces/${workspace.body.id}/client-naming` };
}
async function provision(database: string) {
  const created = identityCommand(database, "create", employee); assert.equal(created.status, 0, created.stderr);
  assert.equal(identityCommand(database, "assign-operator").status, 0);
}

test("real native process restarts recover allocation and immutable original attribution across retirement, forget and reset", { timeout: 45000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "native-naming-restart-")), database = join(directory, "operations.sqlite"), configuration = join(directory, "platform.json");
  await provision(database);
  await writeFile(configuration, JSON.stringify({ workspaceAdmin: { enabled: true }, lab: { enabled: true }, home: { enabled: true }, clientNaming: { enabled: true } }));
  const environment = { OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret, OPS_PRODUCT_PLATFORM_CONFIG_PATH: configuration };
  let child = await startProcess(database, undefined, testOrigin, environment, { legacyAdministrationTestMode: true });
  t.after(async () => { await child.stop("SIGKILL"); await rm(directory, { recursive: true, force: true }); });
  const client = new ProductClient(child.base), { prefix, headers, workspaceId, actorId } = await setup(client);
  const reference = (await client.request(prefix + "/current")).body.reference;
  const registration = { operationId: randomUUID(), kind: "portable", friendlyLabel: "Native code at admission" };
  await discardCommittedReply(client, prefix + "/profiles", registration, headers);
  await child.stop("SIGKILL"); child = await startProcess(database, child.port, testOrigin, environment, { legacyAdministrationTestMode: true });
  const restored = await client.request(`${prefix}/operations/${registration.operationId}?original=1`); assert.equal(restored.status, 200); assert.equal(restored.body.state, "committed"); assert.equal(restored.body.browserReferenceId, null);
  const profile = restored.body.receipt.value; assert.match(profile.code, /^NOMAD[0-9A-HJKMNP-TV-Z]{9}$/); assert.equal(profile.code.length, 14);
  assert.deepEqual((await client.request(prefix + "/profiles", registration, { headers })).body, restored.body.receipt);
  const associationInput = { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: reference.bindingRevision };
  const linked = await client.request(prefix + "/associations", associationInput, { headers }); assert.equal(linked.status, 201);
  const captured = { ...headers, "X-Client-Association": linked.body.value.associationId, "X-Client-Context": linked.body.value.captureReference };
  const run = await client.request(operating + "/runs", { workspaceId, kind: "staff", preset: "normal" }, { headers }); assert.equal(run.status, 201);
  const root = `${operating}/runs/${run.body.runId}`, workstation = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(workstation.status, 201);
  const flight = snapshotSchema.parse((await client.request(root + "/snapshot")).body).state.flights[0]!;
  const command = { operationId: randomUUID(), command: "changeGate", workstationId: workstation.body.workstationId, expected: { flightRevision: flight.revision }, payload: { flightLegId: flight.id, gate: "R14" } };
  await discardCommittedReply(client, root + "/commands", command, captured, 200);
  const original = await client.request(`${operating}/originals/runs/${run.body.runId}/operations/${command.operationId}`); assert.equal(original.status, 200); assert.equal(original.body.actorId, actorId); assert.deepEqual(original.body.envelope, command); assert.equal(original.body.clientAttribution.code, profile.code);
  const retirement = { operationId: randomUUID(), expectedRevision: 1 };
  await discardCommittedReply(client, `${prefix}/profiles/${profile.id}/retire`, retirement, headers);
  await child.stop("SIGKILL"); child = await startProcess(database, child.port, testOrigin, environment, { legacyAdministrationTestMode: true });
  const retired = await client.request(`${prefix}/operations/${retirement.operationId}?original=1`); assert.equal(retired.body.receipt.value.lifecycle, "retired"); assert.equal(retired.body.receipt.value.code, profile.code);
  assert.equal((await client.request(prefix + "/current")).body.state, "unavailable");
  assert.deepEqual((await client.request(`${operating}/originals/runs/${run.body.runId}/operations/${command.operationId}`)).body, original.body);
  assert.deepEqual((await client.request(root + "/commands", command, { headers: captured })).body, original.body.receipt);
  const after = snapshotSchema.parse((await client.request(root + "/snapshot")).body), actualFlight = after.state.flights.find(row => row.id === flight.id)!;
  assert.equal(actualFlight.gate, "R14");
  const fresh = { ...command, operationId: randomUUID(), expected: { flightRevision: actualFlight.revision }, payload: { ...command.payload, gate: "BAD14" } };
  assert.equal((await client.request(root + "/commands", fresh, { headers: captured })).status, 409); assert.equal((await client.request(root + "/operations/" + fresh.operationId)).status, 404);
  const current = (await client.request(prefix + "/current")).body;
  const forgot = await client.request(prefix + "/associations/forget", { operationId: randomUUID(), expectedBrowserRevision: current.reference.bindingRevision, expectedAssociationId: current.reference.associationId, expectedRevision: current.reference.revision }, { headers }); assert.equal(forgot.status, 201);
  const reset = await client.request(root + "/commands", { operationId: randomUUID(), command: "reset", workstationId: workstation.body.workstationId, expected: {}, payload: {} }, { headers }); assert.equal(reset.status, 200); assert.equal(reset.body.outcome.code, "RUN_REPLACED");
  assert.equal((await client.request(prefix)).body.profiles[0].code, profile.code); assert.equal((await client.request(prefix)).body.profiles[0].lifecycle, "retired");
  assert.deepEqual((await client.request(`${prefix}/operations/${registration.operationId}?original=1`)).body, restored.body);
  assert.deepEqual((await client.request(`${prefix}/profiles/${profile.id}/retire`, retirement, { headers })).body, retired.body.receipt);
  const records = new DatabaseSync(database, { readOnly: true });
  try { assert.equal(records.prepare("SELECT COUNT(*) AS count FROM naming_codes WHERE tenant_id=? AND code=?").get(profile.tenantId, profile.code)!.count, 1); assert.equal(records.prepare("SELECT COUNT(*) AS count FROM naming_profiles WHERE id=?").get(profile.id)!.count, 1); assert.equal(records.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?").get(run.body.runId, actorId, command.operationId)!.count, 1); }
  finally { records.close(); }
});

test("genuine pre-naming original bytes upgrade twice beside a separate native registry without adopting legacy attribution", { timeout: 45000 }, async t => {
  const fixture = JSON.parse(await readFile(new URL("../fixtures/pre-naming-retained.json", import.meta.url), "utf8"));
  assert.equal(fixture.sourceRevision, "8085aacbf539abffad2ebefd211f57b275b62498");
  assert.equal(fixture.operations.tables.some((row: { name: string }) => row.name.startsWith("naming_") || row.name === "operational_client_attribution"), false);
  const directory = await mkdtemp(join(tmpdir(), "native-pre-naming-upgrade-")), database = join(directory, "operations.sqlite"), configuration = join(directory, "platform.json");
  const token = randomUUID(), csrf = randomUUID(), session = fixture.operations.tables.find((row: { name: string }) => row.name === "sessions").rows[0];
  session.token_hash = createHash("sha256").update(token).digest("hex"); session.csrf = csrf;
  // Refresh only disposable authentication; retained original operation bytes stay unchanged.
  session.expires = Date.now() + (session.expires - session.created);
  const retainedRun = fixture.operations.tables.find((table: { name: string }) => table.name === "runs").rows.find((row: { id: string }) => row.id === fixture.runId);
  retainedRun.retained_until = session.expires;
  const restored = new DatabaseSync(database);
  try {
    restored.exec("PRAGMA foreign_keys=OFF");
    for (const table of fixture.operations.tables) restored.exec(table.sql);
    for (const table of fixture.operations.tables) for (const row of table.rows) { const names = Object.keys(row); restored.prepare(`INSERT INTO "${table.name}" (${names.map(name => `"${name}"`).join(",")}) VALUES(${names.map(() => "?").join(",")})`).run(...Object.values<SQLInputValue>(row)); }
    for (const sql of fixture.operations.indexes) restored.exec(sql);
  } finally { restored.close(); }
  await provision(database); await writeFile(configuration, JSON.stringify({ workspaceAdmin: { enabled: true }, clientNaming: { enabled: true } }));
  const environment = { OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret, OPS_PRODUCT_PLATFORM_CONFIG_PATH: configuration };
  let child = await startProcess(database, undefined, testOrigin, environment, { legacyAdministrationTestMode: true });
  t.after(async () => { await child.stop("SIGKILL"); await rm(directory, { recursive: true, force: true }); });
  const native = new ProductClient(child.base), named = await setup(native);
  const created = await native.request(named.prefix + "/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Separate native registry" }, { headers: named.headers }); assert.equal(created.status, 201);
  for (let upgrade = 0; upgrade < 2; upgrade++) {
    if (upgrade) { await child.stop("SIGKILL"); child = await startProcess(database, child.port, testOrigin, environment, { legacyAdministrationTestMode: true }); }
    for (const original of [fixture.simulator, fixture.scanner]) {
      const path = `/api/v1/runs/${fixture.runId}/operations/${original.request.operationId}`;
      const receipt = await fetch(child.base + path, { headers: { Cookie: `ops_session=${token}` } }); assert.equal(receipt.status, 200); assert.equal(await receipt.text(), original.receiptBytes);
      const attribution = await fetch(child.base + path + "/client-attribution", { headers: { Cookie: `ops_session=${token}` } }); assert.equal((await attribution.json()).clientAttribution, null);
      const retry = await fetch(child.base + `/api/v1/runs/${fixture.runId}/commands`, { method: "POST", headers: { Cookie: `ops_session=${token}`, Origin: testOrigin, "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify(original.request) }); assert.equal(await retry.text(), original.receiptBytes);
      const nativeLookup = await native.request(`${operating}/originals/runs/${fixture.runId}/operations/${original.request.operationId}`); assert.equal(nativeLookup.status, 403);
    }
    const registry = await native.request(named.prefix); assert.equal(registry.body.profiles.length, 1); assert.equal(registry.body.profiles[0].code, created.body.value.code);
  }
});
