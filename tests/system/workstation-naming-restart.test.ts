import { test } from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LabClient, testOrigin } from "../api/helpers.ts";
import { startProcess } from "./process.ts";

async function discardCommittedReply(client: LabClient, path: string, value: unknown) {
  // The real process sends headers only after its atomic mutation commits.
  // Destroy the client response before consuming its JSON body.
  await new Promise<void>((resolve, reject) => {
    const request = httpRequest(client.base + "/api/v1" + path, { method: "POST", headers: {
      Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", "X-CSRF-Token": client.csrf,
    } }, (response) => { assert.equal(response.statusCode, 201); response.destroy(); resolve(); });
    request.on("error", reject); request.end(JSON.stringify(value));
  });
}

test("forced process restarts recover naming mutations, associations and reserved retired names independently of run reset", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "airline-naming-restart-"));
  const database = join(directory, "operations.sqlite");
  let process = await startProcess(database);
  t.after(async () => { await process.stop("SIGKILL"); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(process.base); await client.staff();
  const tenant = (await client.request("/platform/tenants", { name: "Synthetic durable names" })).body;
  const workspace = (await client.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Durable desk", mode: "demo", airlines: ["LAB"], stations: ["JFK", "ATL"] })).body;
  const actorId = (await client.request("/session")).body.actorId;
  await client.request(`/platform/workspaces/${workspace.id}/grants`, { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "ATL"] });
  const prefix = `/platform/workspaces/${workspace.id}/client-naming`;
  const browser = (await client.request(`${prefix}/browser-reference`)).body;
  const positionRequest = { operationId: randomUUID(), station: "JFK", terminalId: "terminal-4", terminalLabel: "4", terminalAlias: "T04", locationId: "gate-b12", locationLabel: "B12", locationKind: "gate", locationAlias: "B12XX", position: 1 };
  const position = (await client.request(`${prefix}/positions`, positionRequest)).body.value;
  const registration = { operationId: randomUUID(), kind: "portable", friendlyLabel: "Durable synthetic mobile" };
  await discardCommittedReply(client, `${prefix}/profiles`, registration);
  await process.stop("SIGKILL"); process = await startProcess(database, process.port);
  const recovered = await client.request(`${prefix}/operations/${registration.operationId}`);
  assert.equal(recovered.status, 200);
  const profile = recovered.body.value;
  assert.match(profile.code, /^NOMAD[0-9A-HJKMNP-TV-Z]{9}$/);
  assert.equal(profile.code.length, 14);
  assert.deepEqual((await client.request(`${prefix}/profiles`, registration)).body, recovered.body);
  assert.deepEqual((await client.request(`${prefix}/positions`, positionRequest)).body.value, position);
  const link = { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: browser.bindingRevision };
  const association = (await client.request(`${prefix}/associations`, link)).body.value;
  await process.stop("SIGKILL"); process = await startProcess(database, process.port);
  assert.deepEqual((await client.request(`${prefix}/associations/${association.associationId}`)).body, association);
  assert.equal((await client.request(prefix)).body.profiles.length, 1);
  const run = await client.request("/runs", { preset: "normal", kind: "staff", workspaceId: workspace.id });
  const operating = await client.request(`/runs/${run.body.runId}/workstations`, { mode: "lobby", station: "JFK" });
  const reset = await client.request(`/runs/${run.body.runId}/commands`, {
    operationId: randomUUID(), command: "reset", workstationId: operating.body.workstationId, expected: {}, payload: {},
  }, { headers: { "X-Client-Association": association.associationId, "X-Client-Context": association.captureReference } });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.outcome.code, "RUN_REPLACED");
  assert.deepEqual((await client.request(`${prefix}/associations/${association.associationId}`)).body, association);
  assert.equal((await client.request(prefix)).body.positions[0].code, "JFKT04B12XXP01");
  const retirement = { operationId: randomUUID(), expectedRevision: 1 };
  await discardCommittedReply(client, `${prefix}/profiles/${profile.id}/retire`, retirement);
  await process.stop("SIGKILL"); process = await startProcess(database, process.port);
  const retired = (await client.request(`${prefix}/operations/${retirement.operationId}`)).body;
  assert.equal(retired.value.lifecycle, "retired");
  assert.equal(retired.value.code, profile.code);
  assert.deepEqual((await client.request(`${prefix}/profiles/${profile.id}/retire`, retirement)).body, retired);
  assert.equal((await client.request(`${prefix}/associations/${association.associationId}`)).body.error.code, "PROFILE_RETIRED");
  assert.deepEqual((await client.request(`${prefix}/operations/${registration.operationId}`)).body, recovered.body);
  const current = (await client.request(prefix)).body;
  assert.equal(current.profiles.length, 1);
  assert.equal(current.profiles[0].id, profile.id);
  assert.equal(current.profiles[0].lifecycle, "retired");
  assert.equal(current.terminals[0].label, "4");
  assert.equal(current.locations[0].label, "B12");
});
