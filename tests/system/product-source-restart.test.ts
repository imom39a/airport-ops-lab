import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LabClient } from "../api/helpers.js";
import { gateRequest, provisionSource, sourceProfile, sourceProvider } from "../support/source-lab.js";
import { sourceWireRecorder } from "../support/source-wire-recorder.js";
import { nativeSourceRecoveryFixture, sourceFlightExternalId } from "../support/product-source-recovery-fixture.js";
import { ProductClient, employee } from "../support/product-identity.js";
import { eventually } from "../support/source-lab.js";
import { launchProductSourceProcess as launch } from "../support/product-source-process-fixture.js";
import { partyOriginalResultSchema, sourceOriginalResultSchema } from "@airline/contracts";
import { nativeResumedUnsentRestartFixture } from "../support/product-source-unsent-restart-fixture.js";
import { nativePartyFixture } from "../support/product-party-fixture.js";

for (const gap of ["before-party-io", "after-party-effect"] as const) test(`Native party ${gap} SIGKILL preserves its exact credential, request, group and independent effects`, { timeout: 30000 }, async t => {
  const now = Date.now();
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  const events: { pid?: number; event: string; signal?: string; at: string }[] = [];
  const facts: Record<string, unknown> = { gap, processEvents: events };
  const evidence = join(".scratch/party13/http", randomUUID());
  await mkdir(evidence, { recursive: true });
  t.after(async () => { await writeFile(join(evidence, `native-party-${gap}.json`), JSON.stringify(facts, null, 2) + "\n"); });
  const x = await nativePartyFixture(t, { count: 3, start: async (database, profile) => {
    app = await launch(database, profile, now, { customerFields: true });
    events.push({ pid: app.child.pid, event: "initial-ready", at: new Date().toISOString() });
    return { base: app.base, stop: async () => { await app?.stop(); } };
  } });
  if (gap === "before-party-io") await x.control({ holdPartyLookup: true });
  else await x.control({ partyLoseReply: true });
  const submitted = await x.client.request(`${x.sourceRoot}/party-operations`, x.request, { headers: x.headers });
  assert.equal(submitted.status, 202);
  const groups = submitted.body.groups;
  if (gap === "before-party-io") await eventually(x.control, value => value.heldPartyLookups === 1);
  else await eventually(x.control, value => value.partyEffects.length === 3);
  const observed = await x.client.request(`${x.sourceRoot}/party-operations?limit=20`);
  assert.equal(observed.status, 200);
  const beforeKill = observed.body.operations.find((row: { operationId: string }) => row.operationId === x.request.operationId);
  assert.ok(beforeKill); assert.equal(beforeKill.resolution, "unresolved");
  assert.deepEqual(beforeKill.groups, groups);
  const providerBefore = await x.control();
  assert.equal(providerBefore.partyEffects.length, gap === "before-party-io" ? 0 : 3);
  assert.equal(providerBefore.partyOperations.length, gap === "before-party-io" ? 0 : 1);
  facts.beforeKill = { request: x.request, submitted, beforeKill, provider: providerBefore };
  const killed = app!; await killed.stop(); assert.equal(killed.child.signalCode, "SIGKILL");
  events.push({ pid: killed.child.pid, event: gap, signal: killed.child.signalCode!, at: new Date().toISOString() });
  await x.control({ releasePartyLookups: true });
  app = await launch(x.lab.databasePath, x.profile, now + 1000, { customerFields: true });
  events.push({ pid: app.child.pid, event: "first-restored-ready", at: new Date().toISOString() });
  x.client.base = app.base;
  assert.equal((await x.client.session()).status, 200, "The admitted exact device credential remains current across the real restart.");
  assert.equal((await x.client.request(`${x.sourceRoot}/connections/${x.connection.id}/sync`, {}, { headers: x.headers })).status, 200);
  const recoveredReply = await x.client.request(`${x.sourceRoot}/party-operations/${x.request.operationId}/original`);
  assert.equal(recoveredReply.status, 200, JSON.stringify(recoveredReply.body));
  const recovered = partyOriginalResultSchema.parse(recoveredReply.body);
  assert.equal(recovered.state, "retained");
  if (recovered.state !== "retained") throw Error("A killed party must preserve its original input.");
  assert.equal(recovered.realm, "named"); assert.equal(recovered.actorId, x.actorId);
  assert.deepEqual(recovered.request, x.request); assert.deepEqual(recovered.receipt.groups, groups);
  if (gap === "before-party-io") {
    assert.deepEqual(recovered.receipt.items.map(item => [item.status, item.code]), x.request.items.map(() => ["localaccepted", "RECOVERED_NOT_SENT"]));
    assert.deepEqual((await x.control()).partyEffects, []);
    assert.equal((await x.client.request(`${x.sourceRoot}/connections/${x.connection.id}/pause`, { dispatchPaused: false }, { headers: x.headers })).status, 200);
  } else {
    assert.equal(recovered.receipt.outcome, "confirmed");
    assert.deepEqual((await x.control()).partyEffects, providerBefore.partyEffects);
  }
  const settled = await eventually(() => x.client.request(`${x.sourceRoot}/party-operations/${x.request.operationId}`), value => value.status === 200 && value.body.resolution === "resolved");
  assert.equal(settled.body.outcome, "confirmed"); assert.deepEqual(settled.body.groups, groups);
  const replay = await x.client.request(`${x.sourceRoot}/party-operations`, x.request, { headers: x.headers });
  assert.equal(replay.status, 202); assert.deepEqual(replay.body, settled.body);
  const provider = await x.control();
  assert.equal(provider.partyEffects.length, 3); assert.equal(provider.partyOperations.length, 1); assert.deepEqual(provider.effects, []);
  assert.deepEqual(provider.partyOperations[0].request.items.map((item: { itemId: string }) => item.itemId), x.request.items.map(item => item.itemId));
  assert.equal(provider.partyOperations[0].request.operationId, groups[0].externalKey);
  assert.ok(provider.partyEffects.every((effect: { operationId: string }) => effect.operationId === groups[0].externalKey));
  const restored = app; await restored.stop(); assert.equal(restored.child.signalCode, "SIGKILL");
  events.push({ pid: restored.child.pid, event: "confirmed-original-killed", signal: restored.child.signalCode!, at: new Date().toISOString() });
  app = await launch(x.lab.databasePath, x.profile, now + 2000, { customerFields: true });
  events.push({ pid: app.child.pid, event: "second-restored-ready", at: new Date().toISOString() });
  x.client.base = app.base;
  const durable = await x.client.request(`${x.sourceRoot}/party-operations/${x.request.operationId}/original`);
  assert.equal(durable.status, 200); assert.deepEqual(durable.body.request, x.request); assert.deepEqual(durable.body.receipt, settled.body);
  assert.deepEqual((await x.control()).partyEffects, provider.partyEffects);
  assert.deepEqual((await x.control()).partyOperations, provider.partyOperations);
  facts.outcome = { recovered, settled, replay, durable, provider };
  console.log(JSON.stringify({ evidence, gap, realKills: 2, partyEffects: 3, partyProviderRequests: 1 }));
});

test("a pre-I/O killed Native original stays observational until an explicit same-actor unsent handover dispatches the exact original once", async t => {
  const { source, second, secondHeaders, input, providerKey, resumed } = await nativeResumedUnsentRestartFixture(t);
  const unpaused = await source.admin.request(`${source.root}/connections/${source.connectionId}/pause`, { dispatchPaused: false }, { headers: source.adminHeaders });
  source.facts.explicitUnpause = { status: unpaused.status, body: unpaused.body };
  assert.equal(unpaused.status, 200);
  const settled = await eventually(() => second.request(source.root + "/operations/" + input.operationId), value => value.body.status === "confirmed");
  assert.equal(settled.body.connectionId, source.connectionId);
  assert.equal(settled.body.attempts, 1);
  assert.deepEqual((await source.provider.control()).effects, [{ operationId: providerKey, externalId: sourceFlightExternalId, gate: "R10" }]);
  const commands = source.wire.requests.filter(request => request.path === "/commands" && request.command?.operationId === providerKey);
  assert.equal(commands.length, 1);
  assert.deepEqual(commands[0]!.command, { operationId: providerKey, command: "setGate", externalId: sourceFlightExternalId, expectedRevision: 1, payload: { gate: "R10" } });
  const repeated = await second.request(`${source.root}/operations/${input.operationId}/resume`, {}, { headers: secondHeaders });
  assert.ok([200, 202].includes(repeated.status));
  assert.equal(repeated.body.operationId, input.operationId);
  assert.equal(source.wire.requests.filter(request => request.path === "/commands" && request.command?.operationId === providerKey).length, 1);
  assert.equal((await source.provider.control()).effects.length, 1);
  source.facts.outcome = { original: settled.body, resumeStatus: resumed.status, repeatedResumeStatus: repeated.status, providerKey, effects: 1, commandPosts: 1 };
});

test("A Native original killed after its provider effect reconciles the exact old route and body after two process restarts without repeating I/O", async t => {
  const now = Date.now();
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  const events: { pid?: number; event: string; signal?: string; at: string }[] = [];
  const source = await nativeSourceRecoveryFixture(t, { evidenceName: "post-effect-restart", start: async (database, profile) => {
    app = await launch(database, profile, now); events.push({ pid: app.child.pid, event: "initial-ready", at: new Date().toISOString() });
    return { base: app.base, stop: async () => { await app?.stop(); } };
  } });
  source.facts.processEvents = events;
  const replacement = new ProductClient(source.client.base);
  assert.equal((await replacement.login("source.originals", employee.password)).status, 200);
  const session = await replacement.session(); assert.equal(session.status, 200); assert.equal(session.body.identity.actorId, source.actorId);
  const replacementHeaders = { "X-CSRF-Token": session.body.csrfToken };
  await source.provider.control({ behavior: "hold-reply" });
  const input = { operationId: randomUUID(), command: "setGate", recordId: source.flight.id, generation: source.snapshot.generation, expectedRevision: 1, payload: { gate: "D92" } };
  const admitted = await source.client.request(source.root + "/commands", input, { headers: source.headers }); assert.equal(admitted.status, 202);
  const key = createHash("sha256").update(JSON.stringify([source.tenantId, input.operationId])).digest("hex").slice(0, 32);
  const expectedEffect = { operationId: key, externalId: sourceFlightExternalId, gate: "D92" };
  await eventually(() => source.provider.control(), value => value.effects.length === 1);
  assert.deepEqual((await source.provider.control()).effects, [expectedEffect]);
  await source.provider.control({ holdOperationLookup: true });
  const before = await source.admin.request(source.root + "/operations?limit=20"); assert.equal(before.status, 200);
  const dispatched = before.body.operations.find((value: { operationId: string }) => value.operationId === input.operationId);
  assert.ok(dispatched); assert.equal(dispatched.status, "dispatched"); assert.equal(dispatched.attempts, 1); assert.equal(dispatched.dispatchAdmission, "io-started");
  const sent = source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands");
  assert.equal(sent.length, 1); assert.deepEqual(sent[0]!.command, { operationId: key, command: "setGate", externalId: sourceFlightExternalId, expectedRevision: 1, payload: { gate: "D92" } });
  source.facts.beforeKill = { input, receipt: dispatched, providerKey: key, providerCommand: sent[0]!.command, providerPosts: 1, providerEffects: 1 };
  const killed = app!; await killed.stop(); assert.equal(killed.child.signalCode, "SIGKILL");
  events.push({ pid: killed.child.pid, event: "after-effect-before-reply-killed", signal: killed.child.signalCode!, at: new Date().toISOString() });
  app = await launch(source.lab.databasePath, source.profile, now + 1000);
  events.push({ pid: app.child.pid, event: "first-restored-ready", at: new Date().toISOString() });
  source.client.base = source.admin.base = replacement.base = app.base;
  assert.equal((await replacement.session()).status, 200);
  const resolving = replacement.request(source.root + "/operations/" + input.operationId);
  await eventually(() => source.provider.control(), value => value.heldOperationLookups === 1);
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 1);
  assert.deepEqual((await source.provider.control()).effects, [expectedEffect]);
  await source.provider.control({ behavior: "normal", releaseOperationLookups: true });
  const recovered = await resolving; assert.equal(recovered.status, 200); assert.equal(recovered.body.status, "confirmed");
  assert.equal(recovered.body.operationId, input.operationId); assert.equal(recovered.body.connectionId, source.connectionId); assert.equal(recovered.body.attempts, 1);
  const originalReply = await replacement.request(source.root + "/operations/" + input.operationId + "/original"); assert.equal(originalReply.status, 200);
  const original = sourceOriginalResultSchema.parse(originalReply.body); assert.equal(original.state, "retained");
  if (original.state !== "retained") throw Error("The newly recovered original must retain its immutable native input and captured route.");
  assert.deepEqual(original.envelope, input); assert.equal(original.actorId, source.actorId); assert.equal(original.target.connectionId, source.connectionId);
  assert.equal(original.target.providerOperationId, key); assert.equal(original.target.namespace, source.profile.namespace);
  assert.equal(original.target.externalId, sourceFlightExternalId); assert.equal(original.target.configurationVersion, 1);
  const repeated = await replacement.request(source.root + "/commands", input, { headers: replacementHeaders }); assert.equal(repeated.status, 202); assert.equal(repeated.body.operationId, input.operationId);
  assert.equal(repeated.body.status, "confirmed");
  const altered = await replacement.request(source.root + "/commands", { ...input, payload: { gate: "ALTER" } }, { headers: replacementHeaders }); assert.equal(altered.status, 409);
  assert.equal(altered.body.error.code, "OPERATION_ID_REUSED");
  const firstRestored = app; await firstRestored.stop(); assert.equal(firstRestored.child.signalCode, "SIGKILL");
  events.push({ pid: firstRestored.child.pid, event: "confirmed-original-killed", signal: firstRestored.child.signalCode!, at: new Date().toISOString() });
  app = await launch(source.lab.databasePath, source.profile, now + 2000);
  events.push({ pid: app.child.pid, event: "second-restored-ready", at: new Date().toISOString() });
  source.client.base = source.admin.base = replacement.base = app.base;
  const after = await replacement.request(source.root + "/operations/" + input.operationId + "/original"); assert.equal(after.status, 200);
  const durable = sourceOriginalResultSchema.parse(after.body); assert.equal(durable.state, "retained");
  if (durable.state !== "retained") throw Error("The confirmed original's immutable details must survive the second real restart.");
  assert.deepEqual(durable.envelope, input); assert.deepEqual(durable.target, original.target); assert.deepEqual(durable.receipt, original.receipt);
  assert.equal(source.wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 1);
  assert.deepEqual((await source.provider.control()).effects, [expectedEffect]);
  source.facts.recoveredPostEffect = { original: durable, providerKey: key, providerPosts: 1, providerEffects: 1, exactRetryStatus: repeated.status, alteredRetryStatus: altered.status, realKillCount: 2 };
});

function savedLegacyOriginal(databasePath: string, operationId: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const row = database.prepare("SELECT actor_id,envelope,receipt,destination FROM external_operations WHERE operation_id=?").get(operationId);
    const state = database.prepare("SELECT value FROM source_operation_state WHERE operation_id=?").get(operationId);
    assert.ok(row);
    return { actorId: String(row.actor_id), envelope: String(row.envelope), receipt: String(row.receipt), destination: String(row.destination), state: state ? JSON.parse(String(state.value)) : undefined };
  } finally { database.close(); }
}

for (const continuation of ["worker-restart", "credential-loss", "missing-admission", "ambiguous-admission"] as const) {
  test(`synthetic pre-reference Legacy ${continuation} retains absent original authority and requires a proven explicit handover`, { timeout: 30000 }, async t => {
    const provider = await sourceProvider(), wire = await sourceWireRecorder(provider.base);
    const now = Date.now(), databasePath = join(provider.directory, "legacy-original.sqlite");
    const admissionProfile = sourceProfile(wire.base, { maxRequestsPerMinute: 3 });
    const recoveryProfile = { ...admissionProfile, maxRequestsPerMinute: 24 };
    let app: Awaited<ReturnType<typeof launch>> | undefined;
    const facts: Record<string, unknown> = { classification: "Synthetic compatibility projection of a real Legacy unsent admission. This is not genuine retained-store upgrade evidence.", continuation, originalAdmissionBudget: 3, recoveryBudget: 24 };
    t.after(async () => {
      if (app) await app.stop();
      facts.wire = wire.requests; facts.effects = (await provider.control()).effects;
      await wire.close(); await provider.dispose();
      facts.cleanup = { appExitCode: app?.child.exitCode, appSignal: app?.child.signalCode, wireCloseCompleted: true, ownedProviderDisposeCompleted: true };
      if (process.env.OPS_SOURCE_RECOVERY_EVIDENCE) {
        await mkdir(process.env.OPS_SOURCE_RECOVERY_EVIDENCE, { recursive: true });
        await writeFile(join(process.env.OPS_SOURCE_RECOVERY_EVIDENCE, `pre-reference-legacy-${continuation}-public.json`), JSON.stringify(facts, null, 2) + "\n");
      }
    });
    app = await launch(databasePath, admissionProfile, now);
    const originalActor = await LabClient.create(app.base), { root, tenant, actorId } = await provisionSource(originalActor);
    const administrator = await LabClient.create(app.base); await administrator.staff();
    const administratorId: string = (await administrator.request("/session")).body.actorId;
    assert.notEqual(administratorId, actorId);
    assert.equal((await originalActor.request(`/platform/tenants/${tenant.id}/memberships`, { actorId: administratorId, role: "tenant-admin" })).status, 201);
    assert.equal((await originalActor.request(root + "/grants", { actorId: administratorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] })).status, 201);
    const connection = await originalActor.request(root + "/connections", { profileId: admissionProfile.id });
    assert.equal(connection.status, 201);
    assert.equal((await originalActor.request(`${root}/connections/${connection.body.id}/sync`, {})).status, 200);
    const activated = await originalActor.request(`${root}/connections/${connection.body.id}/activate`, {});
    assert.equal(activated.status, 200);
    assert.equal((await originalActor.request(`${root}/connections/${connection.body.id}/test`, {})).status, 200);
    const input = gateRequest(activated.body.snapshot, "OLD81");
    assert.equal((await originalActor.request(root + "/commands", input)).status, 202);
    const queued = await eventually(() => originalActor.request(`${root}/operations/${input.operationId}`), response => response.body.code === "SOURCE_USAGE_LIMIT");
    assert.equal(queued.body.dispatchAdmission, "not-sent"); assert.equal(queued.body.attempts, 0);
    assert.deepEqual((await provider.control()).effects, []); assert.equal(wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 0);
    await app.stop();
    const admitted = savedLegacyOriginal(databasePath, input.operationId), route = JSON.parse(admitted.destination);
    assert.equal(admitted.actorId, actorId); assert.deepEqual(JSON.parse(admitted.envelope), input);
    assert.equal(admitted.state.originalCredential.realm, "legacy"); assert.equal(admitted.state.dispatchCredential.realm, "legacy");
    // Remove only later authority/installation metadata. The available older
    // authorization, dated target, route, versions and unsent evidence are real.
    delete route.credentialRealm; delete route.installation;
    const oldState = { ...admitted.state }; delete oldState.originalCredential; delete oldState.dispatchCredential;
    if (continuation === "ambiguous-admission") { oldState.admission = "io-started"; oldState.attempts = 1; }
    const database = new DatabaseSync(databasePath);
    try {
      database.prepare("UPDATE external_operations SET destination=? WHERE operation_id=?").run(JSON.stringify(route), input.operationId);
      if (continuation === "missing-admission") database.prepare("DELETE FROM source_operation_state WHERE operation_id=?").run(input.operationId);
      else database.prepare("UPDATE source_operation_state SET value=? WHERE operation_id=?").run(JSON.stringify(oldState), input.operationId);
    } finally { database.close(); }
    const historical = savedLegacyOriginal(databasePath, input.operationId);
    assert.equal(historical.envelope, admitted.envelope); assert.equal(historical.receipt, admitted.receipt); assert.equal(historical.actorId, admitted.actorId);
    for (const key of ["baseUrl", "secretRef", "profileId", "externalId", "airline", "station", "requestKey", "namespace", "configurationFingerprint", "mappingVersion", "policyVersion", "operatingSubjectId"]) assert.equal(route[key], JSON.parse(admitted.destination)[key]);
    const key: string = route.requestKey;
    facts.protocolProjection = { input, actorId, providerOperationId: key, routeFieldsUnchanged: true,
      absentLaterMetadata: ["originalCredential", "dispatchCredential", "credentialRealm", "installation"], originalReceiptBytesUnchanged: true,
      envelopeSha256: createHash("sha256").update(historical.envelope).digest("hex"), historicalDestinationSha256: createHash("sha256").update(historical.destination).digest("hex") };
    app = await launch(databasePath, recoveryProfile, now + 61000);
    const recovered = await LabClient.create(app.base); recovered.cookie = originalActor.cookie; recovered.csrf = originalActor.csrf;
    const observer = await LabClient.create(app.base); observer.cookie = administrator.cookie; observer.csrf = administrator.csrf;
    const current = await recovered.request(root);
    assert.equal(current.status, 200); assert.equal(current.body.actorId, actorId); assert.equal(current.body.canOperate, true);
    assert.equal((await recovered.request(`${root}/connections/${connection.body.id}/sync`, {})).status, 200);
    const passive = await recovered.request(`${root}/operations/${input.operationId}`), stateBeforeResume = savedLegacyOriginal(databasePath, input.operationId);
    facts.passiveLookup = { status: passive.status, body: passive.body, originalReferencePresent: Object.hasOwn(stateBeforeResume.state ?? {}, "originalCredential"), dispatchReferencePresent: Object.hasOwn(stateBeforeResume.state ?? {}, "dispatchCredential") };
    assert.equal(passive.status, 202); assert.equal(passive.body.status, "unknown"); assert.equal(passive.body.operationId, input.operationId);
    assert.equal(Object.hasOwn(stateBeforeResume.state ?? {}, "originalCredential"), false); assert.equal(Object.hasOwn(stateBeforeResume.state ?? {}, "dispatchCredential"), false);
    assert.equal((await recovered.request(root + "/snapshot")).body.dispatchPaused, true);
    assert.deepEqual((await provider.control()).effects, []); assert.equal(wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 0);
    assert.equal((await observer.request(`${root}/operations/${input.operationId}/resume`, {})).status, 404, "Current administration cannot become the original actor.");
    if (continuation === "missing-admission" || continuation === "ambiguous-admission") {
      const refused = await recovered.request(`${root}/operations/${input.operationId}/resume`, {});
      facts.refusedResume = refused;
      assert.ok([403, 409].includes(refused.status), "Missing or ambiguous durable admission cannot prove unsent safety.");
      const after = savedLegacyOriginal(databasePath, input.operationId);
      assert.equal(after.envelope, historical.envelope); assert.equal(after.destination, historical.destination);
      assert.equal(Object.hasOwn(after.state ?? {}, "originalCredential"), false); assert.equal(Object.hasOwn(after.state ?? {}, "dispatchCredential"), false);
      assert.equal(after.state?.attempts ?? 0, continuation === "ambiguous-admission" ? 1 : 0);
      assert.deepEqual((await provider.control()).effects, []); assert.equal(wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 0);
      return;
    }
    assert.equal(passive.body.dispatchAdmission, "not-sent"); assert.equal(passive.body.attempts, 0);
    const resumed = await recovered.request(`${root}/operations/${input.operationId}/resume`, {});
    facts.explicitResume = resumed;
    assert.equal(resumed.status, 202, "Safely proven pre-reference Legacy work must support an explicit same-actor handover without an invented original reference.");
    assert.equal(resumed.body.code, "EXPLICIT_UNSENT_RESUMED"); assert.equal(resumed.body.dispatchAdmission, "not-sent"); assert.equal(resumed.body.attempts, 0);
    const resumedState = savedLegacyOriginal(databasePath, input.operationId), transition = resumed.body.transitions.find((entry: { evidence: { explicitResume?: boolean } }) => entry.evidence.explicitResume);
    assert.equal(Object.hasOwn(resumedState.state, "originalCredential"), false); assert.equal(resumedState.state.dispatchCredential.realm, "legacy"); assert.equal(resumedState.state.dispatchCredential.actorId, actorId);
    assert.equal(JSON.stringify(resumedState.state.dispatchCredential) === JSON.stringify(admitted.state.dispatchCredential), true, "Only the exact current same-actor credential is attached for worker dispatch.");
    assert.equal(transition.evidence.originalCredentialDigest, null); assert.equal(transition.evidence.previousDispatchCredentialDigest, null); assert.equal(transition.evidence.realm, "legacy");
    assert.match(transition.evidence.currentDispatchCredentialDigest, /^[a-f0-9]{32}$/);
    const audit = (await observer.request(root + "/audit")).body.entries.filter((entry: { code: string; subject: string }) => entry.code === "operation.unsent-resumed" && entry.subject === input.operationId);
    assert.equal(audit.length, 1); assert.equal(audit[0].actorId, actorId); assert.equal(audit[0].details.realm, "legacy");
    assert.equal((await recovered.request(root + "/snapshot")).body.dispatchPaused, true);
    const paused = await eventually(() => recovered.request(`${root}/operations/${input.operationId}`), response => response.body.code === "SOURCE_DISPATCH_PAUSED");
    assert.equal(paused.body.status, "localaccepted"); assert.equal(paused.body.attempts, 0);
    facts.pausedAfterResume = paused;
    assert.deepEqual((await provider.control()).effects, []); assert.equal(wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 0);
    if (continuation === "credential-loss") {
      assert.equal((await recovered.request("/session/signout", {})).status, 200);
      assert.equal((await recovered.request(root + "/commands", { ...input, operationId: randomUUID() })).status, 401);
      assert.equal((await observer.request(`${root}/connections/${connection.body.id}/pause`, { dispatchPaused: false })).status, 200);
      const rejected = await eventually(() => observer.request(`${root}/operations/${input.operationId}`), response => response.body.status === "rejected");
      assert.equal(rejected.body.code, "SESSION_REQUIRED"); assert.equal(rejected.body.attempts, 0);
      facts.workerCredentialLoss = rejected;
    } else {
      await app.stop(); app = await launch(databasePath, recoveryProfile, now + 122000);
      const restarted = await LabClient.create(app.base); restarted.cookie = originalActor.cookie; restarted.csrf = originalActor.csrf;
      assert.equal((await restarted.request(`${root}/connections/${connection.body.id}/sync`, {})).status, 200);
      const restartRead = await restarted.request(`${root}/operations/${input.operationId}`);
      assert.equal(restartRead.body.status, "unknown"); assert.equal(restartRead.body.dispatchAdmission, "not-sent"); assert.equal(restartRead.body.attempts, 0);
      assert.deepEqual((await provider.control()).effects, []); assert.equal(wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 0);
      const restartState = savedLegacyOriginal(databasePath, input.operationId);
      assert.equal(Object.hasOwn(restartState.state, "originalCredential"), false); assert.equal(JSON.stringify(restartState.state.dispatchCredential) === JSON.stringify(resumedState.state.dispatchCredential), true);
      assert.equal((await restarted.request(`${root}/connections/${connection.body.id}/pause`, { dispatchPaused: false })).status, 409, "A restart still requires explicit audited recovery; the saved worker reference is not automatic fresh authority.");
      const explicitAgain = await restarted.request(`${root}/operations/${input.operationId}/resume`, {});
      assert.equal(explicitAgain.status, 202); assert.equal(explicitAgain.body.code, "EXPLICIT_UNSENT_RESUMED");
      assert.equal((await restarted.request(root + "/snapshot")).body.dispatchPaused, true);
      assert.equal((await restarted.request(`${root}/connections/${connection.body.id}/pause`, { dispatchPaused: false })).status, 200);
      const settled = await eventually(() => restarted.request(`${root}/operations/${input.operationId}`), response => response.body.status === "confirmed");
      assert.equal(settled.body.attempts, 1); assert.equal(settled.body.result.gate, "OLD81");
      facts.workerRestart = { passive: restartRead, explicitAgain, settled };
      assert.deepEqual((await provider.control()).effects, [{ operationId: key, externalId: route.externalId, gate: "OLD81" }]);
      const posts = wire.requests.filter(request => request.method === "POST" && request.path === "/commands");
      assert.equal(posts.length, 1); assert.deepEqual(posts[0]!.command, { operationId: key, command: "setGate", externalId: route.externalId, expectedRevision: input.expectedRevision, payload: input.payload });
      assert.equal((await restarted.request(root + "/commands", input)).body.status, "confirmed");
    }
    const final = savedLegacyOriginal(databasePath, input.operationId);
    assert.equal(final.envelope, historical.envelope); assert.equal(final.destination, historical.destination); assert.equal(final.actorId, historical.actorId);
    assert.equal(Object.hasOwn(final.state, "originalCredential"), false);
    facts.final = { actorId: final.actorId, originalReferencePresent: false, dispatchRealm: final.state.dispatchCredential.realm, admission: final.state.admission, attempts: final.state.attempts,
      originalEnvelopeBytesUnchanged: true, historicalRouteBytesUnchanged: true, receipt: JSON.parse(final.receipt) };
    if (continuation === "credential-loss") {
      assert.deepEqual((await provider.control()).effects, []); assert.equal(wire.requests.filter(request => request.method === "POST" && request.path === "/commands").length, 0);
    }
  });
}
