import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { harness, LabClient } from "./helpers.ts";
import { sourceLab, sourceProvider, sourceProfile, provisionSource, gateRequest, eventually } from "../support/source-lab.ts";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startProcess } from "../system/process.ts";
import { pairedReader, openBoarding, availablePass } from "../support/scanner-lab.ts";
import { ScannerPeer } from "../support/scanner-peer.ts";
import { request as httpRequest } from 'node:http';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { once } from 'node:events';
import { createControlledProvider } from '../../apps/controlled-provider/src/provider.ts';

const demoRoot = "/platform/workspaces/demo-workspace/client-naming";
async function associate(client: LabClient, root: string, input: Record<string, unknown>) {
  const reference = await client.request(root + "/browser-reference");
  assert.equal(reference.status, 200, JSON.stringify(reference.body));
  return client.request(root + "/associations", { ...input, expectedBrowserRevision: reference.body.bindingRevision });
}
async function submitCaptured(client: LabClient, path: string, input: unknown, cookie: string) {
  const response = await fetch(client.base + "/api/v1" + path, { method: "POST",
    headers: { Cookie: cookie, Origin: client.origin, "Content-Type": "application/json", "X-CSRF-Token": client.csrf },
    body: JSON.stringify(input) });
  return { status: response.status, body: await response.json(), setCookie: response.headers.get("Set-Cookie") };
}
async function namedClient(client: LabClient, root = demoRoot, friendlyLabel = "Original portable desk") {
  const created = await client.request(root + "/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const profile = created.body.value;
  const associated = await associate(client, root, { operationId: randomUUID(), profileId: profile.id, station: "JFK" });
  assert.equal(associated.status, 201, JSON.stringify(associated.body));
  const association = associated.body.value;
  const headers = { "X-Client-Association": association.associationId, "X-Client-Context": association.captureReference };
  return { profile, association, headers };
}
async function seatRequest(client: LabClient) {
  const { state } = await client.snapshot();
  const leg = state.passengerLegs.find(p => p.id === "pax-001-leg-102")!;
  const seat = state.seats.find(s => s.flightLegId === leg.flightLegId && s.label === "20A")!;
  return { operationId: randomUUID(), command: "assignSeat", workstationId: client.workstationId,
    expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: "20A" } };
}

async function localFieldLab() {
  const source = await sourceLab();
  const { snapshot } = await source.create();
  const schemaRoot = source.root + '/customer-schema';
  for (const id of ['customer.memo.read', 'customer.memo.write'])
    assert.equal((await source.c.request(schemaRoot + '/registry', { id, label: id })).status, 201);
  assert.equal((await source.c.request(schemaRoot + '/grants', { actorId: source.actorId, permissions: ['schema.preview', 'customer.memo.read', 'customer.memo.write'], airlines: ['LAB'], stations: ['JFK'] })).status, 201);
  const context = (await source.c.request(schemaRoot + '/context')).body;
  const namespace = `custom.${source.tenant.id}`, fieldId = namespace + '.memo';
  const published = await source.c.request(schemaRoot + '/publish', { expectedActiveRevision: 0, bundle: {
    contractVersion: 1, bundleId: 'naming-local-memo', tenantId: source.tenant.id, revision: 1,
    fields: [{ fieldId, namespace, tenantId: source.tenant.id, entityKind: 'flightLeg', definitionRevision: 1,
      label: 'Local memo', meaning: 'Synthetic local handoff', owner: 'local', localScope: 'tenant',
      type: { kind: 'text', minLength: 0, maxLength: 80 }, nullable: true,
      applicability: { airlines: ['LAB'], stations: ['JFK'], workspaceIds: [] },
      permissions: { read: ['customer.memo.read'], write: ['customer.memo.write'], search: [], export: [], ai: [] }, dependencies: [], lifecycle: 'active' }],
    forms: [], layouts: [], packs: [], mappings: [],
  } });
  assert.equal(published.status, 201, JSON.stringify(published.body));
  const record = snapshot.records.find((item: any) => item.kind === 'flightLeg');
  const edit = (value: string, revision = 0) => ({ operationId: randomUUID(),
    entity: { tenantId: source.tenant.id, namespace: record.provenance.namespace, kind: 'flightLeg', id: record.id },
    scope: { tenantId: source.tenant.id, installationId: context.installation.id, environment: context.installation.environment },
    schemaRevision: 1, expectedContributionRevision: revision,
    changes: [{ fieldId, definitionRevision: 1, op: 'set', value: { state: 'known', value: { type: 'text', value } } }],
  });
  return { ...source, snapshot, schemaRoot, edit, fieldId };
}

test('a retired named profile cannot admit a fresh employee local-field save', async t => {
  const source = await localFieldLab(); t.after(() => source.dispose());
  const namingRoot = source.root + '/client-naming';
  const named = await namedClient(source.c, namingRoot);
  assert.equal((await source.c.request(namingRoot + `/profiles/${named.profile.id}/retire`, { operationId: randomUUID(), expectedRevision: named.profile.revision })).status, 201);
  const request = source.edit('Forbidden after profile retirement');
  const refused = await source.c.request(source.schemaRoot + '/edits', request, { headers: named.headers });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal((await source.c.request(source.schemaRoot + `/receipts/${request.operationId}`)).status, 404);
  const projection = (await source.c.request(source.schemaRoot + '/snapshot')).body;
  assert.equal(projection.records[0].contributionRevisions?.tenant ?? 0, 0);
  assert.equal((await source.control()).effects.length, 0);
});

test('fresh employee local-field saves fence missing and replaced naming while permitted current capture commits once', async t => {
  const source = await localFieldLab(); t.after(() => source.dispose());
  const namingRoot = source.root + '/client-naming', capturedCookie = source.c.cookie;
  const named = await namedClient(source.c, namingRoot), request = source.edit('Permitted current local intent');
  assert.equal((await source.c.request(source.schemaRoot + '/edits', request)).status, 409);
  assert.equal((await submitCaptured(source.c, source.schemaRoot + '/edits', request, capturedCookie)).status, 409);
  const profile = (await source.c.request(namingRoot + '/profiles', { operationId: randomUUID(), kind: 'portable', friendlyLabel: 'Current local field client' })).body.value;
  const changed = await associate(source.c, namingRoot, { operationId: randomUUID(), profileId: profile.id, station: 'JFK', associationId: named.association.associationId, expectedRevision: named.association.revision });
  assert.equal(changed.status, 201);
  assert.equal((await source.c.request(source.schemaRoot + '/edits', request, { headers: named.headers })).status, 409);
  assert.equal((await source.c.request(source.schemaRoot + `/receipts/${request.operationId}`)).status, 404);
  const headers = { 'X-Client-Association': changed.body.value.associationId, 'X-Client-Context': changed.body.value.captureReference };
  const admitted = await source.c.request(source.schemaRoot + '/edits', request, { headers });
  assert.equal(admitted.status, 201, JSON.stringify(admitted.body));
  assert.equal(admitted.body.contributionRevision, 1);
  assert.equal('clientAttribution' in admitted.body, false);
  const evidence = await source.c.request(source.schemaRoot + `/receipts/${request.operationId}/client-attribution`);
  assert.equal(evidence.status, 200, JSON.stringify(evidence.body));
  assert.equal(evidence.body.clientAttribution.profileId, profile.id);
  assert.equal(evidence.body.clientAttribution.friendlyLabel, 'Current local field client');
  assert.deepEqual((await source.c.request(source.schemaRoot + '/edits', request, { headers: named.headers })).body, admitted.body);
  assert.equal((await source.c.request(source.schemaRoot + '/edits', { ...request, clientAttribution: { code: profile.code } }, { headers })).status, 400);
  assert.equal((await source.control()).effects.length, 0);
});

test('lost local-field reply retains original attribution through replacement retirement and current access independently of a connected UUID', async t => {
  const source = await localFieldLab(); t.after(() => source.dispose());
  const namingRoot = source.root + '/client-naming', named = await namedClient(source.c, namingRoot, 'Local label at admission');
  const request = source.edit('Original contribution after lost reply');
  await new Promise<void>((resolve, reject) => {
    const post = httpRequest(source.c.base + '/api/v1' + source.schemaRoot + '/edits', { method: 'POST', headers: {
      Cookie: source.c.cookie, Origin: source.c.origin, 'Content-Type': 'application/json', 'X-CSRF-Token': source.c.csrf, ...named.headers,
    } }, response => { assert.equal(response.statusCode, 201); response.destroy(); resolve(); });
    post.on('error', reject); post.end(JSON.stringify(request));
  });
  const originalResponse = await fetch(source.c.base + '/api/v1' + source.schemaRoot + `/receipts/${request.operationId}`, { headers: { Cookie: source.c.cookie } });
  assert.equal(originalResponse.status, 200); const originalBytes = await originalResponse.text();
  const renamed = await source.c.request(namingRoot + `/profiles/${named.profile.id}/update`, { operationId: randomUUID(), expectedRevision: named.profile.revision, friendlyLabel: 'Later local profile label' });
  assert.equal(renamed.status, 201);
  const profile = (await source.c.request(namingRoot + '/profiles', { operationId: randomUUID(), kind: 'portable', friendlyLabel: 'Connected producer client' })).body.value;
  const changed = await associate(source.c, namingRoot, { operationId: randomUUID(), profileId: profile.id, station: 'JFK', associationId: named.association.associationId, expectedRevision: named.association.revision });
  assert.equal(changed.status, 201);
  const headers = { 'X-Client-Association': changed.body.value.associationId, 'X-Client-Context': changed.body.value.captureReference };
  const connected = { ...gateRequest(source.snapshot, 'B21'), operationId: request.operationId };
  assert.equal((await source.c.request(source.root + '/commands', connected, { headers })).status, 202);
  await eventually(() => source.c.request(source.root + `/operations/${connected.operationId}`), reply => reply.body.status === 'confirmed');
  assert.equal((await source.c.request(namingRoot + `/profiles/${named.profile.id}/retire`, { operationId: randomUUID(), expectedRevision: renamed.body.value.revision })).status, 201);
  assert.equal((await source.c.request(namingRoot + `/profiles/${profile.id}/retire`, { operationId: randomUUID(), expectedRevision: profile.revision })).status, 201);
  const recovered = await source.c.request(source.schemaRoot + '/edits', request);
  assert.equal(recovered.status, 201, JSON.stringify(recovered.body));
  assert.equal(JSON.stringify(recovered.body), originalBytes);
  assert.equal((await source.c.request(source.schemaRoot + '/edits', { ...request, changes: [{ ...request.changes[0], value: { state: 'known', value: { type: 'text', value: 'Altered original intent' } } }] })).status, 409);
  assert.equal((await source.c.request(source.schemaRoot + '/edits', source.edit('Fresh input after retirement', 1), { headers })).status, 409);
  const local = await source.c.request(source.schemaRoot + `/receipts/${request.operationId}/client-attribution`);
  const external = await source.c.request(source.root + `/operations/${request.operationId}/client-attribution`);
  assert.equal(local.body.clientAttribution.profileId, named.profile.id);
  assert.equal(local.body.clientAttribution.friendlyLabel, 'Local label at admission');
  assert.equal(external.body.clientAttribution.profileId, profile.id);
  assert.equal(external.body.clientAttribution.friendlyLabel, 'Connected producer client');
  assert.equal(local.body.actorId, source.actorId);
  assert.equal(JSON.stringify(local.body).includes(named.association.captureReference), false);
  assert.equal((await source.c.request(source.schemaRoot + '/snapshot')).body.records[0].contributionRevisions.tenant, 1);
  assert.equal((await source.control()).effects.length, 1);
  assert.equal((await source.c.request(source.schemaRoot + '/grants', { actorId: source.actorId, permissions: [], airlines: ['LAB'], stations: ['JFK'] })).status, 201);
  assert.equal((await source.c.request(source.schemaRoot + `/receipts/${request.operationId}`)).status, 403);
  assert.equal((await source.c.request(source.schemaRoot + `/receipts/${request.operationId}/client-attribution`)).status, 403);
  assert.equal((await source.c.request(source.schemaRoot + '/edits', request)).status, 403);
});

test("an unnamed original receipt has an honest null attribution view without changing its bytes", async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun(); await client.register();
  const request = await seatRequest(client);
  const admitted = await submitCaptured(client, `/runs/${client.runId}/commands`, request, client.cookie);
  assert.equal(admitted.status, 200);
  assert.equal(admitted.setCookie, null);
  const evidence = await client.request(`/runs/${client.runId}/operations/${request.operationId}/client-attribution`);
  assert.equal(evidence.status, 200, JSON.stringify(evidence.body));
  assert.equal(evidence.body.clientAttribution, null);
  assert.equal(evidence.body.operationId, request.operationId);
  assert.equal(evidence.body.workstationId, client.workstationId);
  assert.deepEqual((await client.request(`/runs/${client.runId}/operations/${request.operationId}`)).body, admitted.body);
});

test("an admitted named simulator request retains original evidence and exact receipt after profile retirement", async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun(); await client.register();
  const named = await namedClient(client), request = await seatRequest(client);
  const admitted = await client.request(`/runs/${client.runId}/commands`, request, { headers: named.headers });
  assert.equal(admitted.status, 200, JSON.stringify(admitted.body)); assert.equal(admitted.body.outcome.status, "committed");
  const retired = await client.request(demoRoot + `/profiles/${named.profile.id}/retire`, { operationId: randomUUID(), expectedRevision: named.profile.revision });
  assert.equal(retired.status, 201, JSON.stringify(retired.body));
  const retried = await client.request(`/runs/${client.runId}/commands`, request);
  assert.deepEqual(retried.body, admitted.body);
  const evidence = await client.request(`/runs/${client.runId}/operations/${request.operationId}/client-attribution`);
  assert.equal(evidence.status, 200, JSON.stringify(evidence.body));
  assert.equal(evidence.body.clientAttribution.profileId, named.profile.id);
  assert.equal(evidence.body.clientAttribution.code, named.profile.code);
  assert.equal(evidence.body.clientAttribution.friendlyLabel, "Original portable desk");
  assert.equal(evidence.body.actorId, (await client.request("/session")).body.actorId);
  assert.equal(evidence.body.workstationId, client.workstationId);
  assert.equal(evidence.body.operationId, request.operationId);
  assert.equal(JSON.stringify(evidence.body).includes(named.association.captureReference), false);
  assert.equal("clientAttribution" in admitted.body, false);
  const foreign = await lab.client(); await foreign.createRun();
  assert.equal((await foreign.request(`/runs/${client.runId}/operations/${request.operationId}/client-attribution`)).status, 403);
});

test("label changes preserve fresh captured context while history and export retain admission labels", async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.staff(); await client.createRun("normal", "staff"); await client.register();
  const named = await namedClient(client), request = await seatRequest(client);
  const renamed = await client.request(demoRoot + `/profiles/${named.profile.id}/update`, { operationId: randomUUID(), expectedRevision: named.profile.revision, friendlyLabel: "Label at admission" });
  assert.equal(renamed.status, 201);
  const fresh = await client.request(`/runs/${client.runId}/commands`, request, { headers: named.headers });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  assert.equal((await client.request(demoRoot + `/profiles/${named.profile.id}/update`, { operationId: randomUUID(), expectedRevision: renamed.body.value.revision, friendlyLabel: "Newer label" })).status, 201);
  const history = await client.request(`/runs/${client.runId}/history`);
  const entry = history.body.entries.find((item: any) => item.operationId === request.operationId);
  assert.ok(entry.facts.some((fact: any) => fact.label === "Client label" && fact.value === "Label at admission"), JSON.stringify(entry));
  assert.ok(entry.facts.some((fact: any) => fact.label === "Client profile" && fact.value === named.profile.id));
  const exported = await client.request(`/runs/${client.runId}/export`);
  const original = exported.body.commands.find((item: any) => item.input.operationId === request.operationId);
  assert.equal(original.clientAttribution.friendlyLabel, "Label at admission");
  assert.deepEqual(original.input, request); assert.deepEqual(original.outcome, fresh.body);
  const encoded = JSON.stringify(exported.body);
  assert.equal(encoded.includes(named.association.captureReference), false);
  assert.equal(encoded.includes(client.csrf), false);
  assert.equal(encoded.includes("ops_client_association"), false);
});

test("named fresh commands reject missing and replaced assignment context and altered original bodies", async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun(); await client.register();
  const named = await namedClient(client), held = await seatRequest(client);
  assert.equal((await client.request(`/runs/${client.runId}/commands`, held)).status, 409);
  const replacement = await client.request(demoRoot + "/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Replacement" });
  const moved = await associate(client, demoRoot, { operationId: randomUUID(), profileId: replacement.body.value.id, station: "JFK", associationId: named.association.associationId, expectedRevision: named.association.revision });
  assert.equal(moved.status, 201);
  assert.equal((await client.request(`/runs/${client.runId}/commands`, held, { headers: named.headers })).status, 409);
  assert.equal((await client.request(`/runs/${client.runId}/operations/${held.operationId}`)).status, 404);
  assert.equal((await client.snapshot()).state.passengerLegs.find(p => p.id === "pax-001-leg-102")!.seat, null);
  const headers = { "X-Client-Association": moved.body.value.associationId, "X-Client-Context": moved.body.value.captureReference };
  const committed = await client.request(`/runs/${client.runId}/commands`, held, { headers });
  assert.equal(committed.status, 200);
  assert.equal((await client.request(`/runs/${client.runId}/commands`, { ...held, payload: { ...held.payload, seat: "20B" } }, { headers })).status, 409);
  assert.deepEqual((await client.request(`/runs/${client.runId}/commands`, held, { headers: named.headers })).body, committed.body);
  assert.equal((await client.request(`/runs/${client.runId}/commands`, { ...held, operationId: randomUUID(), clientAttribution: { code: "NOMAD7K3M9X2Q4" } }, { headers })).status, 400);
});

test("a request captured before first browser setup rejects after that authenticated browser becomes named", async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun(); await client.register();
  const held = { body: await seatRequest(client), cookie: client.cookie };
  const named = await namedClient(client);
  const released = await submitCaptured(client, `/runs/${client.runId}/commands`, held.body, held.cookie);
  assert.equal(released.status, 409, JSON.stringify(released.body));
  assert.equal(released.body.error.code, "CLIENT_CONTEXT_REQUIRED");
  assert.equal(released.setCookie, null);
  assert.equal((await client.request(`/runs/${client.runId}/operations/${held.body.operationId}`)).status, 404);
  assert.equal((await client.snapshot()).state.passengerLegs.find(p => p.id === "pax-001-leg-102")!.seat, null);
  const fresh = await client.request(`/runs/${client.runId}/commands`, held.body, { headers: named.headers });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  assert.equal((await client.request(`/runs/${client.runId}/operations/${held.body.operationId}/client-attribution`)).body.clientAttribution.profileId, named.profile.id);
});

test("an unnamed arm established before first setup cannot admit scans after its browser becomes named", async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id);
  const oldArmId = reader.state.armId, named = await namedClient(client), scanId = randomUUID();
  reader.emulator.send({ type: "scan", scanId, armId: oldArmId, rawPayload: pass.rawPayload });
  const result = await reader.emulator.waitFor(m => m.type === "error" && m.scanId === scanId || m.type === "scan" && m.scan.scanId === scanId);
  assert.equal(result.type, "error", JSON.stringify(result));
  assert.equal(result.error.code, "CLIENT_CONTEXT_REQUIRED");
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current.length, 0);
  const freshArm = await client.request(`/runs/${client.runId}/scanner/arm`, { gateContextId: reader.grant.gateContextId, pairingId: reader.launch.pairing.id }, { headers: named.headers });
  assert.equal(freshArm.status, 200, JSON.stringify(freshArm.body));
  const freshId = randomUUID(); reader.emulator.send({ type: "scan", scanId: freshId, armId: freshArm.body.armId, rawPayload: pass.rawPayload });
  const boarded = (await reader.emulator.waitFor(m => m.type === "scan" && m.scan.scanId === freshId && m.scan.status === "boarded")).scan;
  assert.equal(boarded.clientAttribution.profileId, named.profile.id);
});

test('a friendly-label-only edit preserves an already named arm and captures the edited label on a fresh scan', async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const named = await namedClient(client), pass = await availablePass(client, reader.launch.pairing.id);
  const armed = await client.request(`/runs/${client.runId}/scanner/arm`, { gateContextId: reader.grant.gateContextId, pairingId: reader.launch.pairing.id }, { headers: named.headers });
  assert.equal(armed.status, 200);
  assert.equal((await client.request(demoRoot + `/profiles/${named.profile.id}/update`, { operationId: randomUUID(), expectedRevision: named.profile.revision, friendlyLabel: 'Label at fresh scanner admission' })).status, 201);
  const scanId = randomUUID(), frame = { type: 'scan', scanId, armId: armed.body.armId, rawPayload: pass.rawPayload };
  reader.emulator.send(frame);
  const message = await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === scanId && m.scan.status === 'boarded' || m.type === 'error' && m.scanId === scanId);
  assert.equal(message.type, 'scan', JSON.stringify(message));
  assert.equal(message.scan.armId, armed.body.armId);
  assert.equal(message.scan.clientAttribution.profileId, named.profile.id);
  assert.equal(message.scan.clientAttribution.friendlyLabel, 'Label at fresh scanner admission');
  assert.equal((await client.request(demoRoot + `/profiles/${named.profile.id}/update`, { operationId: randomUUID(), expectedRevision: 2, friendlyLabel: 'Later scanner label' })).status, 201);
  const recovered = await client.request(`/runs/${client.runId}/scanner/recover`, { pairingId: reader.launch.pairing.id, scanId, armId: frame.armId, rawPayload: frame.rawPayload });
  assert.equal(recovered.status, 200);
  assert.deepEqual(recovered.body.scan.receipt, message.scan.receipt);
  assert.equal(recovered.body.scan.clientAttribution.friendlyLabel, 'Label at fresh scanner admission');
  const snapshot = await client.snapshot();
  assert.equal(snapshot.state.audit.filter(item => item.operationId === message.scan.operationId).length, 1);
  assert.equal(snapshot.state.passengerLegs.find(item => item.id === pass.passengerLegId)?.boarded, true);
});

test("explicit browser forget fences held named input and permits fresh unnamed work without relabeling originals", async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun(); await client.register();
  const named = await namedClient(client), original = await seatRequest(client);
  const admitted = await client.request(`/runs/${client.runId}/commands`, original, { headers: named.headers });
  assert.equal(admitted.status, 200);
  const held = { ...await seatRequest(client), command: "pause", expected: {}, payload: {} };
  const reference = await client.request(demoRoot + "/browser-reference");
  const forgotten = await client.request(demoRoot + "/associations/forget", {
    operationId: randomUUID(), expectedBrowserRevision: reference.body.bindingRevision,
    expectedAssociationId: named.association.associationId, expectedRevision: named.association.revision,
  });
  assert.equal(forgotten.status, 201, JSON.stringify(forgotten.body));
  const stale = await client.request(`/runs/${client.runId}/commands`, held, { headers: named.headers });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal((await client.request(`/runs/${client.runId}/operations/${held.operationId}`)).status, 404);
  const fresh = await client.request(`/runs/${client.runId}/commands`, held);
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  const unnamed = await client.request(`/runs/${client.runId}/operations/${held.operationId}/client-attribution`);
  assert.equal(unnamed.body.clientAttribution, null);
  assert.deepEqual((await client.request(`/runs/${client.runId}/commands`, original, { headers: named.headers })).body, admitted.body);
  const saved = await client.request(`/runs/${client.runId}/operations/${original.operationId}/client-attribution`);
  assert.equal(saved.body.clientAttribution.profileId, named.profile.id);
  assert.equal(saved.body.clientAttribution.associationRevision, named.association.revision);
});

test("connected gate work retains named original destination and recovery after retirement", async t => {
  const source = await sourceLab(); t.after(() => source.dispose());
  const { connection, snapshot } = await source.create();
  const root = source.root + "/client-naming", capturedCookie = source.c.cookie;
  const request = gateRequest(snapshot), named = await namedClient(source.c, root);
  const beforeBootstrap = await submitCaptured(source.c, source.root + "/commands", request, capturedCookie);
  assert.equal(beforeBootstrap.status, 409, JSON.stringify(beforeBootstrap.body));
  assert.equal(beforeBootstrap.body.error.code, "CLIENT_CONTEXT_REQUIRED");
  assert.equal(beforeBootstrap.setCookie, null);
  assert.equal((await source.control()).effects.length, 0);
  await source.control({ holdOperationLookup: true });
  const refreshed = await associate(source.c, root, { operationId: randomUUID(), profileId: named.profile.id, station: "JFK", associationId: named.association.associationId, expectedRevision: named.association.revision });
  assert.equal(refreshed.status, 201);
  assert.equal((await source.c.request(source.root + "/commands", request, { headers: named.headers })).status, 409);
  assert.equal((await source.control()).effects.length, 0);
  named.association = refreshed.body.value;
  named.headers = { "X-Client-Association": refreshed.body.value.associationId, "X-Client-Context": refreshed.body.value.captureReference };
  const admitted = await source.c.request(source.root + "/commands", request, { headers: named.headers });
  assert.equal(admitted.status, 202);
  await eventually(source.control, (value: any) => value.heldOperationLookups === 1);
  assert.equal((await source.c.request(root + `/profiles/${named.profile.id}/retire`, { operationId: randomUUID(), expectedRevision: named.profile.revision })).status, 201);
  await source.control({ releaseOperationLookups: true });
  const recovered = await eventually(() => source.c.request(source.root + `/operations/${request.operationId}`), r => r.body.status === "confirmed");
  const evidence = await source.c.request(source.root + `/operations/${request.operationId}/client-attribution`);
  assert.equal(evidence.status, 200, JSON.stringify(evidence.body));
  assert.equal(evidence.body.clientAttribution.profileId, named.profile.id);
  assert.equal(evidence.body.destinations[0].connectionId, connection.id);
  assert.equal(evidence.body.destinations[0].namespace, "controlled-account");
  assert.equal(evidence.body.destinations[0].externalId, "LAB102-2026-10-04-JFK-LAX");
  const retried = (await source.c.request(source.root + "/commands", request)).body;
  assert.equal(retried.operationId, recovered.body.operationId); assert.deepEqual(retried.result, recovered.body.result);
  assert.deepEqual((await source.c.request(source.root + `/operations/${request.operationId}`)).body, recovered.body);
  assert.equal((await source.c.request(source.root + "/commands", { ...request, payload: { gate: "B21" } })).status, 409);
  assert.equal((await source.control()).effects.length, 1);
  const encoded = JSON.stringify(evidence.body);
  assert.equal(encoded.includes("source-secret"), false); assert.equal(encoded.includes(named.association.captureReference), false);
});

test("a named scan admitted before retirement survives restart with its frozen attribution and command", async t => {
  const directory = await mkdtemp(join(tmpdir(), "named-scan-")), database = join(directory, "operations.sqlite"), marker = join(directory, "phase.json");
  let service = await startProcess(database, undefined, undefined, { NODE_ENV: "test", OPS_SCANNER_TEST_BARRIERS: "1", OPS_SCANNER_TEST_PHASE: "before-command-dispatch", OPS_SCANNER_TEST_BARRIER_FILE: marker });
  t.after(async () => { await service.stop("SIGKILL"); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const pass = await availablePass(client, reader.launch.pairing.id), named = await namedClient(client);
  const armed = await client.request(`/runs/${client.runId}/scanner/arm`, { gateContextId: reader.grant.gateContextId, pairingId: reader.launch.pairing.id }, { headers: named.headers });
  assert.equal(armed.status, 200);
  const scanId = randomUUID(), frame = { type: "scan", scanId, armId: armed.body.armId, rawPayload: pass.rawPayload };
  reader.emulator.send(frame);
  await eventually(async () => { try { return JSON.parse(await readFile(marker, "utf8")); } catch { return {}; } }, value => value.scanId === scanId);
  const original = (await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current[0];
  assert.equal(original.clientAttribution.profileId, named.profile.id);
  assert.ok(original.operationId); assert.equal(original.receipt, null);
  assert.equal((await client.request(demoRoot + `/profiles/${named.profile.id}/retire`, { operationId: randomUUID(), expectedRevision: named.profile.revision })).status, 201);
  await service.stop("SIGKILL"); service = await startProcess(database, service.port);
  await assert.rejects(ScannerPeer.connect(client, `role=emulator&pairingId=${reader.launch.pairing.id}&token=${reader.launch.emulatorToken}`), /403/);
  const recovery = { pairingId: reader.launch.pairing.id, scanId, armId: frame.armId, rawPayload: frame.rawPayload };
  const recovered = await client.request(`/runs/${client.runId}/scanner/recover`, recovery);
  assert.equal(recovered.body.scan.status, "boarded", JSON.stringify(recovered.body));
  assert.equal(recovered.body.scan.operationId, original.operationId);
  assert.deepEqual(recovered.body.scan.clientAttribution, original.clientAttribution);
  const receipt = (await client.request(`/runs/${client.runId}/operations/${original.operationId}`)).body;
  assert.deepEqual(recovered.body.scan.receipt, receipt);
  const evidence = (await client.request(`/runs/${client.runId}/operations/${original.operationId}/client-attribution`)).body;
  assert.deepEqual(evidence.clientAttribution, original.clientAttribution);
  assert.deepEqual((await client.request(`/runs/${client.runId}/scanner/recover`, recovery)).body.scan.receipt, receipt);
});

test("a named party retains each independent provider destination after retirement and original retries", async t => {
  const first = await sourceProvider(), second = await sourceProvider();
  t.after(() => first.dispose()); t.after(() => second.dispose());
  const capabilities = ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "operation.lookup"];
  await first.control({ fixture: "party-passengers", partyBehavior: { "first-item": "pending" } });
  await second.control({ fixture: "party-passengers", partyBehavior: { "second-item": "pending" } });
  for (const record of (await second.control()).records) await second.control({ record: { ...record, airline: "ALT", data: { ...record.data, ...(record.kind === "flightLeg" ? { operatingCarrier: "ALT" } : {}) } } });
  const lab = await harness({ integrationProfiles: [sourceProfile(first.base, { capabilities }), sourceProfile(second.base, { id: "alternate", namespace: "alternate-account", airlines: ["ALT"], capabilities })] });
  t.after(() => lab.dispose());
  const client = await lab.client(), { root, actorId } = await provisionSource(client, { airlines: ["LAB", "ALT"] });
  const connections: any[] = [];
  for (const profileId of ["controlled", "alternate"]) {
    const connection = (await client.request(root + "/connections", { profileId })).body;
    assert.equal((await client.request(root + `/connections/${connection.id}/sync`, {})).status, 200);
    const active = await client.request(root + `/connections/${connection.id}/activate`, {});
    assert.equal(active.status, 200, JSON.stringify(active.body)); connections.push(connection);
  }
  for (const [n, connection] of connections.entries()) {
    const namespace = n ? "alternate-account" : "controlled-account";
    assert.equal((await client.request(root + `/customer-schema/grants?namespace=${namespace}`, { actorId, permissions: ["source.actions.approve"], airlines: ["LAB", "ALT"], stations: ["JFK"] })).status, 201);
    const approved = await client.request(root + `/connections/${connection.id}/party-approval?namespace=${namespace}`, { action: "checkIn" });
    assert.equal(approved.status, 201, JSON.stringify(approved.body));
  }
  const snapshot = (await client.request(root + "/snapshot")).body;
  const capturedCookie = client.cookie;
  const request = { contractVersion: 1, operationId: randomUUID(), action: "checkIn", items: ["LAB", "ALT"].map((airline, n) => {
    const record = snapshot.records.find((r: any) => r.kind === "passengerLeg" && r.airline === airline);
    assert.ok(record, JSON.stringify(snapshot));
    return { itemId: n ? "second-item" : "first-item", passengerLegId: record.id, expectedRevision: record.provenance.sourceRevision, input: {} };
  }) };
  const named = await namedClient(client, root + "/client-naming");
  const beforeBootstrap = await submitCaptured(client, root + "/party-operations", request, capturedCookie);
  assert.equal(beforeBootstrap.status, 409, JSON.stringify(beforeBootstrap.body));
  assert.equal(beforeBootstrap.body.error.code, "CLIENT_CONTEXT_REQUIRED");
  assert.equal(beforeBootstrap.setCookie, null);
  assert.equal((await first.control()).partyEffects.length, 0); assert.equal((await second.control()).partyEffects.length, 0);
  assert.equal((await client.request(root + "/party-operations", request)).status, 409);
  const replacementProfile = (await client.request(root + "/client-naming/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Original two-provider desk" })).body.value;
  const replacement = await associate(client, root + "/client-naming", { operationId: randomUUID(), profileId: replacementProfile.id, station: "JFK", associationId: named.association.associationId, expectedRevision: named.association.revision });
  assert.equal(replacement.status, 201);
  assert.equal((await client.request(root + "/party-operations", request, { headers: named.headers })).status, 409);
  assert.equal((await first.control()).partyEffects.length, 0); assert.equal((await second.control()).partyEffects.length, 0);
  named.profile = replacementProfile; named.association = replacement.body.value;
  named.headers = { "X-Client-Association": replacement.body.value.associationId, "X-Client-Context": replacement.body.value.captureReference };
  const admitted = await client.request(root + "/party-operations", request, { headers: named.headers });
  assert.equal(admitted.status, 202, JSON.stringify(admitted.body)); assert.equal(admitted.body.groups.length, 2);
  const get = () => client.request(root + `/party-operations/${request.operationId}`);
  const pending = await eventually(get, result => result.body.items.every((item: any) => item.status === "externallyaccepted"));
  assert.equal((await client.request(root + `/client-naming/profiles/${named.profile.id}/retire`, { operationId: randomUUID(), expectedRevision: named.profile.revision })).status, 201);
  const original = await client.request(root + `/party-operations/${request.operationId}/client-attribution`);
  assert.equal(original.body.clientAttribution.profileId, named.profile.id);
  assert.deepEqual(original.body.destinations.map((d: any) => d.connectionId), connections.map(c => c.id));
  assert.deepEqual(original.body.destinations.map((d: any) => d.namespace), ["controlled-account", "alternate-account"]);
  assert.deepEqual(original.body.destinations.map((d: any) => d.itemId), ["first-item", "second-item"]);
  for (const [n, provider] of [first, second].entries()) {
    const group = pending.body.groups.find((g: any) => g.connectionId === connections[n].id);
    await provider.control({ resolvePartyOperation: { operationId: group.externalKey } });
  }
  const recovered = await eventually(get, result => result.body.outcome === "confirmed");
  assert.deepEqual(recovered.body.groups, admitted.body.groups);
  assert.deepEqual((await client.request(root + "/party-operations", request)).body, recovered.body);
  assert.equal((await client.request(root + "/party-operations", { ...request, items: request.items.map(item => ({ ...item, expectedRevision: Number(item.expectedRevision) + 1 })) })).status, 409);
  assert.equal((await first.control()).partyEffects.length, 1); assert.equal((await second.control()).partyEffects.length, 1);
  const diagnostic = await client.request(root + "/diagnostics");
  assert.ok(diagnostic.body.clientAttributions.some((value: any) => value.operationId === request.operationId && value.clientAttribution.profileId === named.profile.id));
  assert.equal(JSON.stringify(diagnostic.body).includes(named.association.captureReference), false);
  assert.equal(JSON.stringify(diagnostic.body).includes("source-secret"), false);
});

test("named training apply captures the original naming snapshot at pinned request admission", async t => {
  const source = await sourceLab(); t.after(() => source.dispose());
  const workspace = (await source.c.request(`/platform/tenants/${source.tenant.id}/workspaces`, { name: "Named training", mode: "training", airlines: ["LAB"], stations: ["JFK"] })).body;
  const root = `/platform/workspaces/${workspace.id}`;
  assert.equal((await source.c.request(root + "/grants", { actorId: source.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] })).status, 201);
  const connection = (await source.c.request(root + "/connections", { profileId: "controlled" })).body;
  await source.c.request(root + `/connections/${connection.id}/sync`, {});
  assert.equal((await source.c.request(root + `/connections/${connection.id}/activate`, {})).status, 200);
  const record = (await source.c.request(root + "/snapshot")).body.records.find((r: any) => r.kind === "flightLeg");
  const run = await source.c.request("/runs", { kind: "staff", workspaceId: workspace.id, importRecordId: record.id });
  assert.equal(run.status, 201, JSON.stringify(run.body)); source.c.runId = run.body.runId; await source.c.register();
  const named = await namedClient(source.c, root + "/client-naming");
  const providerRecord = (await source.control()).records.find((r: any) => r.kind === "flightLeg");
  await source.control({ record: { ...providerRecord, revision: providerRecord.revision + 1, data: { ...providerRecord.data, gate: "B20" } } });
  await source.c.request(root + `/connections/${connection.id}/sync`, {});
  const before = await source.c.snapshot(), request = { operationId: randomUUID(), workstationId: source.c.workstationId, expected: { flightRevision: before.state.flights[0].revision } };
  const path = `/runs/${source.c.runId}/imported-flight/apply`;
  assert.equal((await source.c.request(path, request)).status, 409);
  const admitted = await source.c.request(path, request, { headers: named.headers });
  assert.equal(admitted.status, 200, JSON.stringify(admitted.body));
  assert.equal((await source.c.request(root + `/client-naming/profiles/${named.profile.id}/retire`, { operationId: randomUUID(), expectedRevision: named.profile.revision })).status, 201);
  assert.deepEqual((await source.c.request(path, request)).body, admitted.body);
  assert.equal((await source.c.request(`/runs/${source.c.runId}/operations/${request.operationId}/client-attribution`)).body.clientAttribution.profileId, named.profile.id);
});

test("station reassignment and retirement fence new scans without erasing previous admissions", async t => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); await client.createRun();
  const reader = await pairedReader(client); t.after(() => reader.close()); await openBoarding(client);
  const named = await namedClient(client), pass = await availablePass(client, reader.launch.pairing.id);
  const armBody = { gateContextId: reader.grant.gateContextId, pairingId: reader.launch.pairing.id };
  assert.equal((await client.request(`/runs/${client.runId}/scanner/arm`, armBody)).status, 409);
  const armed = (await client.request(`/runs/${client.runId}/scanner/arm`, armBody, { headers: named.headers })).body;
  const moved = await associate(client, demoRoot, { operationId: randomUUID(), profileId: named.profile.id, associationId: named.association.associationId, expectedRevision: named.association.revision, station: "ORD" });
  assert.equal(moved.status, 201);
  const scanId = randomUUID(); reader.emulator.send({ type: "scan", scanId, armId: armed.armId, rawPayload: pass.rawPayload });
  assert.equal((await reader.emulator.waitFor(m => m.type === "error" && m.scanId === scanId)).error.code, "NAMING_CONTEXT_CHANGED");
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current.length, 0);
  const movedHeaders = { "X-Client-Association": moved.body.value.associationId, "X-Client-Context": moved.body.value.captureReference };
  assert.equal((await client.request(`/runs/${client.runId}/scanner/arm`, armBody, { headers: movedHeaders })).body.error.code, "CLIENT_STATION_CHANGED");
  const returned = await associate(client, demoRoot, { operationId: randomUUID(), profileId: named.profile.id, associationId: moved.body.value.associationId, expectedRevision: moved.body.value.revision, station: "JFK" });
  const headers = { "X-Client-Association": returned.body.value.associationId, "X-Client-Context": returned.body.value.captureReference };
  const current = (await client.request(`/runs/${client.runId}/scanner/arm`, armBody, { headers })).body;
  assert.equal((await client.request(demoRoot + `/profiles/${named.profile.id}/retire`, { operationId: randomUUID(), expectedRevision: named.profile.revision })).status, 201);
  const retiredScan = randomUUID(); reader.emulator.send({ type: "scan", scanId: retiredScan, armId: current.armId, rawPayload: pass.rawPayload });
  assert.equal((await reader.emulator.waitFor(m => m.type === "error" && m.scanId === retiredScan)).error.code, "PROFILE_RETIRED");
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/history`)).body.current.length, 0);
});

test('genuine pre-naming simulator provider and scanner records upgrade twice with exact original bytes and no historical naming', async t => {
  const fixture = JSON.parse(await readFile(new URL('../fixtures/pre-naming-retained.json', import.meta.url), 'utf8'));
  assert.equal(fixture.sourceRevision, '8085aacbf539abffad2ebefd211f57b275b62498');
  assert.equal(fixture.operations.tables.some((table: { name: string }) => /client_naming|client_profiles|operational_client_attribution|scanner_client_contexts/.test(table.name)), false);
  const directory = await mkdtemp(join(tmpdir(), 'genuine-naming-upgrade-')), database = join(directory, 'operations.sqlite'), providerPath = join(directory, 'provider.sqlite');
  const restore = (path: string, dump: { tables: { name: string; sql: string; rows: Record<string, SQLInputValue>[] }[]; indexes: string[] }) => {
    const db = new DatabaseSync(path);
    db.exec('PRAGMA foreign_keys=OFF');
    for (const table of dump.tables) db.exec(table.sql);
    for (const table of dump.tables) for (const row of table.rows) {
      const names = Object.keys(row);
      db.prepare(`INSERT INTO "${table.name}" (${names.map(name => `"${name}"`).join(',')}) VALUES(${names.map(() => '?').join(',')})`).run(...Object.values(row));
    }
    for (const sql of dump.indexes) db.exec(sql);
    db.close();
  };
  const sessionToken = randomUUID(), csrf = randomUUID();
  const retainedSession = fixture.operations.tables.find((table: { name: string }) => table.name === 'sessions').rows[0];
  retainedSession.token_hash = createHash('sha256').update(sessionToken).digest('hex'); retainedSession.csrf = csrf;
  restore(database, fixture.operations); restore(providerPath, fixture.provider);
  const provider = await createControlledProvider({ databasePath: providerPath, token: 'source-secret', controlToken: 'source-control', callbackSecret: 'source-callback-secret' });
  provider.server.listen(0, '127.0.0.1'); await once(provider.server, 'listening');
  const address = provider.server.address(); assert.ok(address && typeof address !== 'string');
  const providerBase = `http://127.0.0.1:${address.port}`;
  let lab: Awaited<ReturnType<typeof harness>> | undefined, cookie = `ops_session=${sessionToken}`, namedOperation: string | undefined, namedProfile: string | undefined;
  t.after(async () => { await lab?.dispose(); await provider.close(); await rm(directory, { recursive: true, force: true }); });
  for (let upgrade = 0; upgrade < 2; upgrade++) {
    lab = await harness({ databasePath: database, now: () => fixture.now, integrationProfiles: [sourceProfile(providerBase)] });
    const client = await LabClient.create(lab.base); client.cookie = cookie; client.csrf = csrf; client.runId = fixture.runId; client.workstationId = fixture.scanner.workstationId;
    for (const original of [fixture.simulator, fixture.scanner]) {
      const path = `/runs/${fixture.runId}/operations/${original.request.operationId}`;
      const response = await fetch(client.base + '/api/v1' + path, { headers: { Cookie: client.cookie } });
      assert.equal(response.status, 200); assert.equal(await response.text(), original.receiptBytes);
      assert.deepEqual((await client.request(`/runs/${fixture.runId}/commands`, original.request)).body, JSON.parse(original.receiptBytes));
      assert.equal((await client.request(path + '/client-attribution')).body.clientAttribution, null);
      assert.equal((await client.request(`/runs/${fixture.runId}/commands`, { ...original.request, expected: { ...original.request.expected, passengerLegRevision: original.request.expected.passengerLegRevision + 1 } })).status, 409);
    }
    const scan = await client.request(`/runs/${fixture.runId}/scanner/recover`, fixture.scanner.recovery);
    assert.equal(scan.status, 200, JSON.stringify(scan.body));
    assert.equal(JSON.stringify(scan.body.scan), fixture.scanner.attemptBytes);
    assert.equal(JSON.stringify(scan.body.scan.receipt), fixture.scanner.receiptBytes);
    assert.equal('clientAttribution' in scan.body.scan, false);
    const history = (await client.request(`/runs/${fixture.runId}/scanner/pairings/${fixture.scanner.recovery.pairingId}/history`)).body;
    assert.equal(JSON.stringify([...history.current, ...history.previousPairings].find((item: any) => item.scanId === fixture.scanner.frame.scanId)), fixture.scanner.attemptBytes);
    const externalPath = fixture.connected.root + `/operations/${fixture.connected.request.operationId}`;
    const externalResponse = await fetch(client.base + '/api/v1' + externalPath, { headers: { Cookie: client.cookie } });
    assert.equal(externalResponse.status, 200); assert.equal(await externalResponse.text(), fixture.connected.receiptBytes);
    assert.deepEqual((await client.request(fixture.connected.root + '/commands', fixture.connected.request)).body, JSON.parse(fixture.connected.commandReceiptBytes));
    assert.equal((await client.request(externalPath + '/client-attribution')).body.clientAttribution, null);
    assert.equal((await client.request(fixture.connected.root + '/commands', { ...fixture.connected.request, payload: { gate: 'B28' } })).status, 409);
    const providerOriginal = await fetch(providerBase + `/operations/${fixture.connected.providerOperationId}`, { headers: { Authorization: 'Bearer source-secret' } });
    assert.equal(providerOriginal.status, 200); assert.equal(await providerOriginal.text(), fixture.connected.providerResultBytes);
    const providerRetry = await fetch(providerBase + '/commands', { method: 'POST', headers: { Authorization: 'Bearer source-secret', 'Content-Type': 'application/json' }, body: fixture.connected.providerRequestBytes });
    assert.equal(providerRetry.status, 200); assert.equal(await providerRetry.text(), fixture.connected.providerResultBytes);
    const inspection = await (await fetch(providerBase + '/inspection', { headers: { Authorization: 'Bearer source-control' } })).json();
    assert.deepEqual(inspection.effects, [fixture.connected.providerEffect]);
    const exported = (await client.request(`/runs/${fixture.runId}/export`)).body;
    for (const original of [fixture.simulator, fixture.scanner]) {
      const saved = exported.commands.find((item: any) => item.input.operationId === original.request.operationId);
      assert.deepEqual(saved.input, original.request); assert.equal(JSON.stringify(saved.outcome), original.receiptBytes);
      assert.equal('clientAttribution' in saved, false);
    }
    if (upgrade === 0) {
      const named = await namedClient(client); namedProfile = named.profile.id; namedOperation = randomUUID();
      assert.equal((await client.request(`/runs/${fixture.runId}/commands`, { operationId: namedOperation, command: 'pause', workstationId: client.workstationId, expected: {}, payload: {} }, { headers: named.headers })).status, 200);
      await namedClient(client, fixture.connected.root + '/client-naming', 'Current connected name');
    } else {
      assert.equal((await client.request(`/runs/${fixture.runId}/operations/${namedOperation}/client-attribution`)).body.clientAttribution.profileId, namedProfile);
      const operationalHistory = (await client.request(`/runs/${fixture.runId}/history`)).body;
      for (const original of [fixture.simulator, fixture.scanner]) assert.equal(operationalHistory.entries.find((entry: any) => entry.operationId === original.request.operationId).facts.some((fact: any) => fact.label === 'Client code'), false);
    }
    cookie = client.cookie; await lab.dispose(); lab = undefined;
  }
});
