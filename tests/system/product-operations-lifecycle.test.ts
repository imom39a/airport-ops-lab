import { test } from "node:test";
import assert from "node:assert/strict";
import { employee, identityCommand, ProductClient, productLab } from "../support/product-identity.js";
import { LabClient } from "../api/helpers.js";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { productAdministrationContextSchema, productTenantAuditSchema } from "@airline/contracts";
import { nativeDeskFixture, labRolloutProvider } from "../support/product-desk-fixture.js";
import { snapshotSchema, originalRunResultSchema, receiptSchema } from "@airline/contracts";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const platform = "/api/v1/app/operations/platform";
const dedicated = { mode: "dedicated" as const, tenantId: "named-dedicated-customer", tenantName: "Named Dedicated Customer" };
const dedicatedEnvironment = { OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: dedicated.tenantId, OPS_DEDICATED_TENANT_NAME: dedicated.tenantName };

test("Native Lab interrupted clock resumes its original nonempty unfinished beat checkpoint", { timeout: 45000 }, async t => {
  const facts: Record<string, unknown>[] = [], ports: number[] = [], output = process.env.LAB_08_FACTS;
  const fact = async (value: Record<string, unknown>) => { facts.push(value); if (output) await writeFile(output, JSON.stringify({ classification: "Real default-time Native Lab process interruption; no scheduler mock", facts }, null, 2) + "\n"); };
  let cleanup: (() => Promise<void>) | undefined, child: ChildProcess | undefined;
  const fixture = await nativeDeskFixture({ after: close => { cleanup = close; } }, [], labRolloutProvider);
  t.after(async () => { await stop(); await cleanup?.(); await fact({ phase: "cleanup", ownedFixtureDirectory: fixture.lab.directory, ownedPorts: ports, processesStopped: true, fixtureDisposed: true }); });
  const previousBootstrap = await fixture.client.request("/api/v1/app/bootstrap"), previousAdmission = await fixture.client.request(`/api/v1/app/workspaces/${fixture.workspaceId}/modules/lab`);
  assert.equal(previousBootstrap.status, 200); assert.equal(previousAdmission.status, 200);
  await fixture.lab.stop();
  async function start() {
    const entry = `import { once } from "node:events";
import { createService } from ${JSON.stringify(new URL("../../apps/service/src/service.js", import.meta.url).href)};
import { hashStaffPassword } from ${JSON.stringify(new URL("../../apps/service/src/auth.js", import.meta.url).href)};
import { testOrigin, testPassword } from ${JSON.stringify(new URL("../api/helpers.js", import.meta.url).href)};
import { productSecret } from ${JSON.stringify(new URL("../support/product-identity.js", import.meta.url).href)};
import { labRolloutProvider } from ${JSON.stringify(new URL("../support/product-desk-fixture.js", import.meta.url).href)};
const databasePath = process.env.LAB_08_STORE, configurationPath = process.env.LAB_08_CONFIGURATION;
if (!databasePath || !configurationPath || !process.send) throw Error("The owned real-clock fixture requires its store, configuration and IPC parent.");
let observedBeats=0;
const log=entry=>{if(typeof entry.workId==="string"&&typeof entry.status==="string"&&process.env.LAB_08_STOP_AFTER_BEATS==="16"&&++observedBeats===16){process.send({phase:"postcommit-stop-notification",entry,observedBeats});process.kill(process.pid,"SIGSTOP");}};
const service = await createService({ databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), productIdentity: { secret: productSecret }, productPlatform: { rolloutProvider: labRolloutProvider }, log });
service.server.listen(0,"127.0.0.1"); await once(service.server,"listening");
const address=service.server.address(); if(!address||typeof address==="string") throw Error("The owned real-clock fixture requires its dynamic listener.");
process.send({phase:"listening",base:"http://127.0.0.1:"+address.port,port:address.port});`;
    child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", entry], { env: { ...process.env, LAB_08_STORE: fixture.lab.databasePath, LAB_08_CONFIGURATION: fixture.configurationPath, LAB_08_STOP_AFTER_BEATS: ports.length === 0 ? "16" : "" }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    child.stdout!.on("data", bytes => process.stdout.write(bytes)); child.stderr!.on("data", bytes => process.stderr.write(bytes));
    const message = await Promise.race([once(child, "message", { signal: AbortSignal.timeout(10000) }), once(child, "exit").then(() => { throw Error("The owned clock process exited before public startup."); })]);
    const ready: unknown = message[0]; assert.ok(ready && typeof ready === "object" && "base" in ready && typeof ready.base === "string" && "port" in ready && typeof ready.port === "number");
    fixture.client.base = ready.base; ports.push(ready.port);
    assert.equal((await fixture.client.request("/health/ready")).status, 200);
    await fact({ phase: "process-start", pid: child.pid, port: ready.port, defaultNow: true, defaultScheduler: true, sameStore: ports.length > 1, listener: "listen0/IPC" });
  }
  async function stop() {
    const current = child; if (!current) return; child = undefined;
    if (current.exitCode === null && current.signalCode === null) { const exited = once(current, "exit"); assert.ok(current.kill("SIGKILL")); await exited; }
    await fact({ phase: "process-stop", pid: current.pid, actualSignal: current.signalCode, exitCode: current.exitCode });
  }
  await fact({ phase: "fixture", directory: fixture.lab.directory, databasePath: fixture.lab.databasePath, actorId: fixture.actorId, workspaceId: fixture.workspaceId, publicNativeSetup: true });
  await start();
  const currentBootstrap = await fixture.client.request("/api/v1/app/bootstrap"), currentAdmission = await fixture.client.request(`/api/v1/app/workspaces/${fixture.workspaceId}/modules/lab`);
  assert.equal(currentBootstrap.status, 200); assert.equal(currentAdmission.status, 200); assert.deepEqual(currentBootstrap.body.workspaces, previousBootstrap.body.workspaces); assert.deepEqual(currentAdmission.body, previousAdmission.body);
  await fact({ phase: "equivalent-public-admission", bootstrapStatus: currentBootstrap.status, labAdmissionStatus: currentAdmission.status, originalAdmission: previousAdmission.body, currentAdmission: currentAdmission.body, effectiveModuleAvailabilityEqual: true, sameNativeWorkspaceScope: true, optionalConfigurationFileIo: false });
  const operating = "/api/v1/app/operations", created = await fixture.client.request(operating + "/lab/runs", { workspaceId: fixture.workspaceId, kind: "staff", preset: "normal" }, { headers: fixture.headers });
  assert.equal(created.status, 201);
  const run = snapshotSchema.parse(created.body), root = operating + "/lab/runs/" + run.runId;
  const registered = await fixture.client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers: fixture.headers }); assert.equal(registered.status, 201);
  const envelope = { operationId: randomUUID(), command: "advance", workstationId: registered.body.workstationId, expected: {}, payload: { flightLegId: "leg-102-20261004", milestone: "boarding-open" } };
  const pending = await fixture.client.request(root + "/commands", envelope, { headers: fixture.headers, signal: AbortSignal.timeout(10000) }); assert.equal(pending.status, 202); assert.equal(receiptSchema.parse(pending.body).outcome.code, "CLOCK_CONTROL_PENDING");
  const checkpoint = () => {
    const database = new DatabaseSync(fixture.lab.databasePath, { readOnly: true });
    try {
      const intent = database.prepare("SELECT target,result,envelope,actor_id FROM intents WHERE run_id=? AND operation_id=?").get(run.runId, envelope.operationId);
      const receipt = database.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=? AND operation_id=?").get(run.runId, envelope.operationId)!;
      return { intent, terminalReceipts: receipt.count };
    } finally { database.close(); }
  };
  assert.ok(child!.kill("SIGSTOP")); await delay(10);
  let stopped = checkpoint();
  for (let attempt = 0; stopped.intent && JSON.parse(String(stopped.intent.result)).length === 0 && attempt < 20; attempt++) {
    assert.ok(child!.kill("SIGCONT"));
    const rendezvous = await fixture.client.request(root + "/snapshot", undefined, { signal: AbortSignal.timeout(10000) }); assert.equal(rendezvous.status, 200);
    assert.ok(child!.kill("SIGSTOP")); await delay(10); stopped = checkpoint();
  }
  assert.ok(stopped.intent, "A completed or empty run is diagnostic; this proof requires the same unfinished accepted intent.");
  const previousBeats: { workId: string; outcome: string }[] = JSON.parse(String(stopped.intent.result));
  assert.ok(previousBeats.length > 0 && previousBeats.length < 38, "The stopped durable checkpoint must contain a nonempty unfinished beat prefix.");
  assert.equal(stopped.terminalReceipts, 0); assert.equal(stopped.intent.actor_id, fixture.actorId);
  assert.deepEqual(JSON.parse(String(stopped.intent.envelope)), envelope); assert.equal(stopped.intent.target, "2026-10-04T17:30:00.000Z");
  await fact({ phase: "stopped-unfinished-checkpoint", pid: child!.pid, actualSignal: "SIGSTOP", runId: run.runId, envelope, target: stopped.intent.target, retainedBeatPrefix: previousBeats, terminalReceipts: stopped.terminalReceipts });
  await stop(); await start();
  let recovered = originalRunResultSchema.parse((await fixture.client.request(operating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId)).body);
  for (let attempt = 0; recovered.receipt.outcome.status === "pending" && attempt < 200; attempt++) { await delay(10); const lookup = await fixture.client.request(operating + "/originals/runs/" + run.runId + "/operations/" + envelope.operationId); assert.equal(lookup.status, 200); recovered = originalRunResultSchema.parse(lookup.body); }
  assert.deepEqual(recovered.envelope, envelope); assert.equal(recovered.receipt.outcome.status, "committed"); assert.equal(recovered.receipt.outcome.details?.target, stopped.intent.target);
  const beats = recovered.receipt.outcome.details?.beats; assert.ok(Array.isArray(beats)); assert.equal(beats.length, 38); assert.equal(new Set(beats.map(beat => beat.workId)).size, 38); assert.deepEqual(beats.slice(0, previousBeats.length), previousBeats);
  const snapshotResponse = await fixture.client.request(root + "/snapshot"); assert.equal(snapshotResponse.status, 200); const after = snapshotSchema.parse(snapshotResponse.body);
  assert.equal(after.clock.simulationTime, stopped.intent.target); assert.equal(after.clock.state, "paused"); assert.equal(after.state.passengerLegs.filter(leg => leg.flightLegId === "leg-102-20261004" && leg.accepted).length, 93);
  const retry = await fixture.client.request(root + "/commands", envelope, { headers: fixture.headers }); assert.equal(retry.status, 200); assert.deepEqual(retry.body, recovered.receipt);
  assert.deepEqual(snapshotSchema.parse((await fixture.client.request(root + "/snapshot")).body), after); assert.equal(checkpoint().intent, undefined); assert.equal(checkpoint().terminalReceipts, 1);
  await fact({ phase: "current-original-recovered", runId: run.runId, currentOriginal: recovered, completedBeats: beats.length, uniqueBeats: 38, retainedPrefixLength: previousBeats.length, fixedTarget: after.clock.simulationTime, acceptedPassengers: 93, sameRetryReceipt: true, retryAdditionalEffects: 0 });
  await stop();
});
async function administrationConfiguration(lab: Awaited<ReturnType<typeof productLab>>) {
  const configurationPath = join(lab.directory, "enabled-platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  return { productPlatform: { configurationPath } };
}

test("dedicated initial tenant administration is offline, explicit and audited rather than granted by login", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee, employee.username, dedicatedEnvironment);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  const configuration = await administrationConfiguration(lab);
  const client = new ProductClient(await lab.start({ deployment: dedicated, ...configuration }));
  assert.equal((await client.login()).status, 200);
  const before = await client.request(`${platform}/context`);
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.equal(before.body.operator, false);
  assert.deepEqual(before.body.tenants, []);
  assert.deepEqual(before.body.workspaces, []);
  await lab.stop();
  const assigned = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.equal(assigned.status, 0, assigned.stderr);
  client.base = await lab.start({ deployment: dedicated, ...configuration });
  const after = await client.request(`${platform}/context`);
  assert.equal(after.status, 200, JSON.stringify(after.body));
  assert.equal(after.body.operator, false, "Tenant bootstrap supplies no deployment operator grant.");
  assert.deepEqual(after.body.tenants, [{ id: dedicated.tenantId, name: dedicated.tenantName, role: "tenant-admin" }]);
  assert.deepEqual(after.body.workspaces, [], "Tenant administration supplies no operational workspace or run.");
  const audit = await client.request(`${platform}/tenants/${dedicated.tenantId}/audit`);
  assert.equal(audit.status, 200, JSON.stringify(audit.body));
  assert.deepEqual(audit.body.entries.map((entry: any) => [entry.action, entry.actorId, entry.subject]), [["membership.provisioned-offline", "offline-provisioning", actorId]]);
  await lab.stop();
  const repeated = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.equal(JSON.parse(repeated.stdout).status, "already-provisioned");
  client.base = await lab.start({ deployment: dedicated, ...configuration });
  assert.deepEqual((await client.request(`${platform}/tenants/${dedicated.tenantId}/audit`)).body.entries, audit.body.entries, "Restart neither repeats bootstrap nor creates another audit mutation.");
});

test("operator grants are durable, offline revocable and protected by the single writer lease", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const configuration = await administrationConfiguration(lab);
  const client = new ProductClient(await lab.start(configuration));
  assert.equal((await client.login()).status, 200);
  const session = await client.session(), cookie = client.cookie;
  const tenant = await client.request(`${platform}/tenants`, { name: "Retained separately administered tenant" }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  assert.equal(tenant.status, 201, JSON.stringify(tenant.body));
  for (const action of ["assign-operator", "revoke-operator"]) {
    const blocked = identityCommand(lab.databasePath, action);
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stderr, /Another authority process owns/);
  }
  assert.equal((await client.request(`${platform}/context`)).body.operator, true, "Rejected second-writer commands have no authority effect.");
  await lab.stop();
  const revoked = identityCommand(lab.databasePath, "revoke-operator");
  assert.equal(revoked.status, 0, revoked.stderr);
  assert.deepEqual(JSON.parse(revoked.stdout), { action: "revoke-operator", actorId, operator: false });
  const audit = identityCommand(lab.databasePath, "operator-audit");
  assert.equal(audit.status, 0, audit.stderr);
  assert.deepEqual(JSON.parse(audit.stdout).entries.map((entry: any) => [entry.action, entry.subjectActorId, entry.source]), [["operator.revoked", actorId, "offline"], ["operator.assigned", actorId, "offline"]]);
  client.base = await lab.start(configuration); client.cookie = cookie;
  assert.equal((await client.session()).status, 200, "Revoking an operator role does not revoke the unrelated device credential.");
  assert.equal((await client.request(`${platform}/context`)).body.operator, false);
  const denied = await client.request(`${platform}/tenants`, { name: "Revoked operator tenant" }, { headers: { "X-CSRF-Token": session.body.csrfToken } });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, "OPERATOR_REQUIRED");
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants.map((entry: any) => entry.id), [tenant.body.id], "Operator revocation leaves the separately assigned tenant administration intact.");
  assert.equal((await client.request(`${platform}/operator-audit`)).status, 403);
});

test("dedicated offline bootstrap cannot repeat a revoked tenant administrator grant", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee, employee.username, dedicatedEnvironment);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  assert.equal(identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment).status, 0);
  const client = new ProductClient(await lab.start({ deployment: dedicated }));
  assert.equal((await client.login()).status, 200);
  const blocked = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /Another authority process owns/);
  const demo = await LabClient.create(client.base); await demo.staff();
  assert.equal((await demo.request(`/platform/tenants/${dedicated.tenantId}/memberships/${actorId}`, undefined, { method: "DELETE" })).status, 200);
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, [], "The named credential remains valid but tenant administration was revoked.");
  await lab.stop();
  const rejected = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Initial administration was already provisioned/);
  client.base = await lab.start({ deployment: dedicated });
  assert.equal((await client.session()).status, 200);
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, []);
});

test("initial tenant bootstrap stays spent after administrators are explicitly demoted", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const account = identityCommand(lab.databasePath, "create", employee, employee.username, dedicatedEnvironment);
  assert.equal(account.status, 0, account.stderr);
  const actorId = JSON.parse(account.stdout).actorId;
  assert.equal(identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment).status, 0);
  const client = new ProductClient(await lab.start({ deployment: dedicated }));
  assert.equal((await client.login()).status, 200);
  const demo = await LabClient.create(client.base); await demo.staff();
  const demoActorId = (await demo.request("/session")).body.actorId;
  assert.equal((await demo.request(`/platform/tenants/${dedicated.tenantId}/memberships`, { actorId, role: "member" })).status, 201);
  assert.equal((await demo.request(`/platform/tenants/${dedicated.tenantId}/memberships`, { actorId: demoActorId, role: "member" })).status, 201);
  await lab.stop();
  const rejected = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.notEqual(rejected.status, 0, "An initial-assignment command cannot override a later explicit role decision.");
  assert.match(rejected.stderr, /Initial administration was already provisioned/);
  client.base = await lab.start({ deployment: dedicated });
  assert.equal((await client.session()).status, 200);
  assert.deepEqual((await client.request(`${platform}/context`)).body.tenants, [{ id: dedicated.tenantId, name: dedicated.tenantName, role: "member" }]);
});

test("spent dedicated bootstrap rejects a different enabled named subject before and after administrator demotion", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const secondEmployee = { ...employee, username: "second.administrator", email: "second@example.invalid", name: "Synthetic Second Administrator" };
  const originalAccount = identityCommand(lab.databasePath, "create", employee, employee.username, dedicatedEnvironment);
  const secondAccount = identityCommand(lab.databasePath, "create", secondEmployee, secondEmployee.username, dedicatedEnvironment);
  assert.equal(originalAccount.status, 0, originalAccount.stderr);
  assert.equal(secondAccount.status, 0, secondAccount.stderr);
  const originalActorId = JSON.parse(originalAccount.stdout).actorId;
  const secondActorId = JSON.parse(secondAccount.stdout).actorId;
  assert.notEqual(secondActorId, originalActorId);
  const initial = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, employee.username, dedicatedEnvironment);
  assert.equal(initial.status, 0, initial.stderr);
  assert.equal(JSON.parse(initial.stdout).status, "provisioned");

  const configuration = await administrationConfiguration(lab);
  const original = new ProductClient(await lab.start({ deployment: dedicated, ...configuration }));
  const second = new ProductClient(original.base);
  assert.equal((await original.login()).status, 200);
  assert.equal((await second.login(secondEmployee.username)).status, 200);
  const originalSession = await original.session(), secondSession = await second.session();
  assert.equal(originalSession.status, 200);
  assert.equal(secondSession.status, 200, "The second account is actually enabled and can use its own native credential.");
  assert.equal(originalSession.body.identity.actorId, originalActorId);
  assert.equal(secondSession.body.identity.actorId, secondActorId);

  async function context(client: ProductClient) {
    const response = await client.request(`${platform}/context`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return productAdministrationContextSchema.parse(response.body);
  }
  async function audit() {
    const response = await original.request(`${platform}/tenants/${dedicated.tenantId}/audit`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return productTenantAuditSchema.parse(response.body);
  }
  async function noSecondAuthority() {
    const current = await context(second);
    assert.deepEqual(current, { operator: false, deploymentMode: "dedicated", tenants: [], workspaces: [] });
    const denied = await second.request(`${platform}/tenants/${dedicated.tenantId}/audit`);
    assert.equal(denied.status, 403);
    assert.equal("entries" in denied.body, false, "Rejection exposes no protected audit projection to the second subject.");
    return current;
  }
  async function rejectSecondBootstrap(phase: string) {
    const rejected = identityCommand(lab.databasePath, "bootstrap-tenant-admin", undefined, secondEmployee.username, dedicatedEnvironment);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /Initial administration was already provisioned/);
    assert.doesNotMatch(rejected.stderr, /Another authority process owns/, "The service writer is stopped; this proves spent bootstrap rather than lease exclusion.");
    t.diagnostic(JSON.stringify({ phase, subjectActorId: secondActorId, cli: { action: "bootstrap-tenant-admin", status: rejected.status, stdout: rejected.stdout, stderr: rejected.stderr } }));
  }
  async function restart() {
    original.base = second.base = await lab.start({ deployment: dedicated, ...configuration });
    assert.equal((await original.session()).status, 200);
    const restored = await second.session();
    assert.equal(restored.status, 200);
    assert.equal(restored.body.identity.actorId, secondActorId);
  }

  const originalContext = await context(original), originalAudit = await audit();
  assert.deepEqual(originalContext, { operator: false, deploymentMode: "dedicated", tenants: [{ id: dedicated.tenantId, name: dedicated.tenantName, role: "tenant-admin" }], workspaces: [] });
  assert.deepEqual(originalAudit.entries.map(entry => [entry.action, entry.actorId, entry.subject]), [["membership.provisioned-offline", "offline-provisioning", originalActorId]]);
  await noSecondAuthority();
  await lab.stop();
  await rejectSecondBootstrap("original-administrator-active");
  await restart();
  assert.deepEqual(await context(original), originalContext, "Another enabled subject cannot replace or alter the original administrator grant.");
  assert.deepEqual(await audit(), originalAudit, "Rejected initial provisioning creates no tenant audit mutation.");
  await noSecondAuthority();

  const administrator = await LabClient.create(original.base); await administrator.staff();
  const administratorActorId = (await administrator.request("/session")).body.actorId;
  assert.equal((await administrator.request(`/platform/tenants/${dedicated.tenantId}/memberships`, { actorId: originalActorId, role: "member" })).status, 201);
  assert.equal((await administrator.request(`/platform/tenants/${dedicated.tenantId}/memberships`, { actorId: administratorActorId, role: "member" })).status, 201);
  const demotedContext = await context(original);
  assert.deepEqual(demotedContext, { ...originalContext, tenants: [{ id: dedicated.tenantId, name: dedicated.tenantName, role: "member" }] });
  assert.equal((await original.request(`${platform}/tenants/${dedicated.tenantId}/audit`)).status, 403);
  await lab.stop();
  await rejectSecondBootstrap("all-initial-administrators-demoted");
  await restart();
  assert.deepEqual(await context(original), demotedContext, "The later explicit member decision survives the rejected command and restart.");
  assert.equal((await original.request(`${platform}/tenants/${dedicated.tenantId}/audit`)).status, 403);
  await noSecondAuthority();

  // Explicit public fixture setup restores only the original subject's audit authority.
  // The spent initial named bootstrap is never used to recover either subject's role.
  const auditAdministrator = await LabClient.create(original.base); await auditAdministrator.staff();
  const auditAdministratorActorId = (await auditAdministrator.request("/session")).body.actorId;
  assert.notEqual(auditAdministratorActorId, administratorActorId);
  assert.equal((await auditAdministrator.request(`/platform/tenants/${dedicated.tenantId}/memberships`, { actorId: originalActorId, role: "tenant-admin" })).status, 201);
  assert.deepEqual(await context(original), originalContext);
  const finalAudit = await audit();
  assert.deepEqual(finalAudit.entries.map(entry => [entry.action, entry.actorId, entry.subject]), [
    ["membership.granted", auditAdministratorActorId, originalActorId],
    ["membership.bootstrap", auditAdministratorActorId, auditAdministratorActorId],
    ["membership.granted", administratorActorId, administratorActorId],
    ["membership.granted", administratorActorId, originalActorId],
    ["membership.bootstrap", administratorActorId, administratorActorId],
    ["membership.provisioned-offline", "offline-provisioning", originalActorId],
  ], "Every mutation has its original public actor attribution; rejected bootstrap adds no effect for the second subject.");
  assert.deepEqual(finalAudit.entries.at(-1), originalAudit.entries[0], "The original offline attribution and recorded event are retained exactly.");
  assert.ok(finalAudit.entries.every(entry => entry.actorId !== secondActorId && entry.subject !== secondActorId));
  t.diagnostic(JSON.stringify({ phase: "authorized-final-native-audit", originalActorId, secondActorId, secondContext: await noSecondAuthority(), audit: finalAudit }));
});
