import {readQualifiedBinding} from './lib/ltm-soak-qualified-owner.ts';
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { archivedWorkSchema, environmentHealthSchema, generationPlanSchema, journalEventSchema, originalRunResultSchema, productGrantListSchema, productMembershipListSchema, snapshotSchema, syntheticEnvironmentsSchema } from "@airline/contracts";

// This consumer shares the packaging helper's UUID resources, private credentials,
// deadlines and cleanup. The fixture earns no measured soak hours.
export const DEFAULT_PORTABLE_PLAN = "docs/agents/acceptance/ltm-airlines.json";
const operations = "/api/v1/app/operations";
const stations = ["JFK", "BOS", "ORD", "ATL"];
type GrantList = ReturnType<typeof productGrantListSchema.parse>;
type Reply = { status: number; body: any };
interface Client {
  csrf: string;
  login(password: string, username: string): Promise<void>;
  request(path: string, body?: unknown, method?: string): Promise<Reply>;
  journal(path: string, throughSequence: number): Promise<{ event: string; data: unknown }[]>;
}
interface Harness {
  id: string; imageId: string; base: string;
  Client: new () => Client;
  cli(script: string, args?: string[], input?: unknown): Promise<{ code: number; stdout: string; stderr: string }>;
  createService(): Promise<void>; start(): Promise<void>; stop(): Promise<void>;
  killAndRestart(): Promise<void>;
  stoppedRestore(manifest: unknown): Promise<{ restoreId: string; maintenance: boolean }>;
  privateProof(name: string, value: unknown): Promise<string>;
  passed(name: string, detail?: unknown): void;
  protectSecret(value: string): void;
  inspectService(): Promise<unknown>;
  rejectOtherWriter(username: string): Promise<string>;
}
export async function portableRecovery(h: Harness) {
  const proofs: string[] = [];
  const proof = async (name: string, value: unknown) => { proofs.push(await h.privateProof(name, value)); };
  async function offline(script: string, args: string[], input?: unknown) {
    const result = await h.cli(script, args, input);
    assert.equal(result.code, 0, `Owned offline ${script} must succeed: ${result.stderr}`);
    return JSON.parse(result.stdout);
  }
  const roles = [
    { name: "administrator", role: "administrator", tenantRole: "tenant-admin" },
    { name: "facilitator", role: "facilitator", tenantRole: "member", participation: "facilitator" },
    { name: "desk", role: "airport-agent", tenantRole: "member", participation: "airport-agent" },
    { name: "observer", role: "observer", tenantRole: "member", participation: "observer" },
    { name: "member", role: "airport-agent", tenantRole: "member" },
  ];
  const accounts: { name: string; role: string; tenantRole: string; participation?: string; userId: string; actorId: string; username: string; password: string }[] = [];
  for (const role of roles) {
    const username = `ltm.${role.name}`, password = randomBytes(24).toString("hex");
    h.protectSecret(password);
    const account = await offline("scripts/product-identity.ts", ["create", "--username", username], {
      name: `Portable ${role.name}`, email: `${username}@example.invalid`, password,
    });
    accounts.push({ ...role, ...account, password });
  }
  // Restore verification requires native deployment authority. This sixth account
  // exists only in this disposable deployment, outside the five pilot employees.
  const operatorPassword = randomBytes(24).toString("hex"); h.protectSecret(operatorPassword);
  const operator = await offline("scripts/product-identity.ts", ["create", "--username", "portable.operator"], {
    name: "Disposable restore operator", email: "portable.operator@example.invalid", password: operatorPassword,
  });
  await offline("scripts/product-identity.ts", ["assign-operator", "--username", operator.username]);
  const maintenanceAccount: typeof accounts[number] = { name: "maintenance-operator", role: "administrator", tenantRole: "tenant-admin", userId: operator.userId, actorId: operator.actorId, username: operator.username, password: operatorPassword };
  const manifest = {
    version: 1, key: `portable-${h.id}`, carrier: "LTM", profile: "ltm-domestic-adults-v1",
    referenceTime: "2026-10-04T12:00:00.000Z", seed: 42,
    rollingTimetable: { version: 1, policy: "ltm-operations-v1", residentLegLimit: 48, pendingWorkLimit: 12000, snapshotByteLimit: 16777216 },
    employees: [...accounts, maintenanceAccount].map(account => ({ username: account.username, actorId: account.actorId, expectedRevision: 1,
      tenantRole: account.tenantRole, workspaces: ["operations", "scenarios"].map(environment => ({
        environment, role: account.role, airlines: ["LTM"], stations,
        ...(account.participation ? { participation: account.participation } : {}),
      })),
    })),
  };
  const plan = await offline("scripts/provision-ltm.ts", ["plan"], manifest);
  const partial = await offline("scripts/provision-ltm.ts", ["apply", "--digest", plan.digest, "--max-steps", "2"], manifest);
  assert.equal(partial.status, "incomplete");
  const provisioned = await offline("scripts/provision-ltm.ts", ["apply", "--digest", plan.digest], manifest);
  assert.equal(provisioned.status, "complete");
  assert.deepEqual(await offline("scripts/provision-ltm.ts", ["apply", "--digest", plan.digest], manifest), provisioned);
  await proof("offline-provisioning", { manifest, plan, partial, provisioned, accounts: accounts.map(({ password: _password, ...account }) => account), operator });
  await h.createService(); await h.start();
  proofs.push(await h.rejectOtherWriter(accounts[2]!.username));
  const sessions: unknown[] = [];
  async function login(account: { username: string; password: string; actorId?: string }) {
    const client = new h.Client(); await client.login(account.password, account.username);
    const session = await client.request("/api/v1/app/session"); assert.equal(session.status, 200);
    if (account.actorId) assert.equal(session.body.identity.actorId, account.actorId);
    sessions.push({ username: account.username, status: session.status, body: session.body });
    client.csrf = session.body.csrfToken;
    return client;
  }
  const clients = await Promise.all(accounts.map(login));
  const admin = clients[0]!, facilitator = clients[1]!;
  for (const client of clients) assert.equal((await client.request(operations + "/platform/operator-audit")).status, 403, "Pilot roster has no deployment authority.");
  const membershipPath = `${operations}/platform/tenants/${provisioned.tenantId}/memberships`;
  const memberships = await admin.request(membershipPath); assert.equal(memberships.status, 200);
  assert.equal(productMembershipListSchema.parse(memberships.body).memberships.find(row => row.actorId === operator.actorId)?.role, "tenant-admin");
  const grantSetup: unknown[] = [];
  for (const workspace of Object.values(provisioned.workspaces) as { workspaceId: string }[]) {
    const path = `${operations}/platform/workspaces/${workspace.workspaceId}/grants`;
    const existing = await admin.request(path); assert.equal(existing.status, 200);
    const grant = productGrantListSchema.parse(existing.body).grants.find(row => row.actorId === operator.actorId);
    assert.equal(grant?.role, "administrator"); assert.equal(grant?.version, 1);
    assert.deepEqual(grant.airlines, ["LTM"]); assert.deepEqual(grant.stations, stations);
    grantSetup.push({ path, existing });
  }
  const environment = provisioned.workspaces.operations, scenario = provisioned.workspaces.scenarios;
  const selected = await facilitator.request(`${operations}/environments/${environment.environmentId}/select`, {});
  assert.equal(selected.status, 200);
  const runId = selected.body.runId, runPath = `${operations}/runs/${runId}`;
  const startup: unknown[] = [], startupDeadline = performance.now() + 240000;
  let settled = false, startupCheckpoint: unknown;
  while (performance.now() < startupDeadline) {
    try {
      const reply = await facilitator.request(`${operations}/environments/${environment.environmentId}/health?runId=${runId}`);
      assert.equal(reply.status, 200);
      const health = environmentHealthSchema.parse(reply.body);
      assert.equal(health.runId, runId); assert.equal(health.bindingGeneration, selected.body.bindingGeneration);
      assert.equal(health.scheduler.faulted, false);
      const exported = await facilitator.request(runPath + "/export"); assert.equal(exported.status, 200);
      assert.equal(exported.body.runId, runId);
      const finalSnapshot = snapshotSchema.parse(exported.body.finalSnapshot);
      assert.ok(Array.isArray(exported.body.pendingWork) && exported.body.pendingWork.length <= 12000);
      const pendingWork = exported.body.pendingWork.map((value: unknown) => archivedWorkSchema.parse(value));
      const simulation = Date.parse(finalSnapshot.clock.simulationTime), wall = Date.parse(health.clock.observedWallTime);
      const due = pendingWork.filter((work: ReturnType<typeof archivedWorkSchema.parse>) => work.status === "pending" && Date.parse(work.retryAt ?? work.dueTime) <= (work.timeBasis === "wall" ? wall : simulation));
      const blocked = pendingWork.filter((work: ReturnType<typeof archivedWorkSchema.parse>) => work.status === "blocked");
      startup.push({ observedAt: new Date().toISOString(), health, exportCursor: finalSnapshot.cursor, pendingDue: due, blocked });
      settled = health.generation.availability === "available" && health.generation.status === "ready" && due.length === 0;
      if (settled) startupCheckpoint = { finalSnapshot, pendingWork };
      if (settled) break;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
      startup.push({ observedAt: new Date().toISOString(), status: "caller-timeout", runId, bindingGeneration: selected.body.bindingGeneration });
    }
    await delay(250);
  }
  assert.ok(settled, "Initial due work must settle naturally within the bounded functional startup window.");
  const inventory = await facilitator.request(runPath + "/workstations"); assert.equal(inventory.status, 200);
  assert.equal(inventory.body.workstations.length, 0, "Fresh named actor has no prior device registration.");
  let workstationId: string, registration: unknown;
  try {
    const created = await facilitator.request(runPath + "/workstations", { mode: "lobby", station: "JFK" });
    assert.equal(created.status, 201, "Scoped facilitator workstation registration must succeed.");
    workstationId = created.body.workstationId; registration = { created };
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
    const recovered = await facilitator.request(runPath + "/workstations"); assert.equal(recovered.status, 200);
    assert.equal(recovered.body.workstations.length, 1, "A lost registration reply must recover its exact owned device before another create.");
    const exact = recovered.body.workstations[0]; assert.equal(exact.mode, "lobby");
    workstationId = exact.workstationId; registration = { lostReply: true, recovered };
  }
  await proof("original-service", { imageId: h.imageId, sessions, membershipPath, memberships, grantSetup, selected, startup, startupCheckpoint, inventory, registration, service: await h.inspectService() });
  const envelope = { command: "pause", operationId: randomUUID(), workstationId, payload: {}, expected: {} };
  const committed = await facilitator.request(runPath + "/commands", envelope);
  assert.equal(committed.status, 200); assert.equal(committed.body.outcome.status, "committed");
  const originalPath = `${operations}/originals/runs/${runId}/operations/${envelope.operationId}`;
  async function recover() {
    const recovered = await facilitator.request(originalPath); assert.equal(recovered.status, 200);
    const original = originalRunResultSchema.parse(recovered.body);
    assert.equal(original.actorId, accounts[1]!.actorId); assert.equal(original.workspaceId, environment.workspaceId); assert.equal(original.runId, runId);
    assert.deepEqual(original.envelope, envelope); assert.deepEqual(original.receipt, committed.body);
    const replay = await facilitator.request(runPath + "/commands", envelope);
    assert.equal(replay.status, 200); assert.deepEqual(replay.body, committed.body);
    return original;
  }
  const before = snapshotSchema.parse((await facilitator.request(runPath + "/snapshot")).body);
  await proof("original-before-kill", { selected, envelope, committed, before, original: await recover() });
  await h.killAndRestart();
  const originalAfter = await recover();
  const after = snapshotSchema.parse((await facilitator.request(runPath + "/snapshot")).body);
  assert.deepEqual(after.run, before.run); assert.deepEqual(after.state, before.state);
  assert.deepEqual(after.clock, before.clock, "SIGKILL recovery preserves the paused committed simulation checkpoint at 1x.");
  assert.equal(after.cursor.runId, before.cursor.runId); assert.ok(after.cursor.sequence > before.cursor.sequence);
  const frames = await facilitator.journal(`${runPath}/events?after=${before.cursor.sequence}`, after.cursor.sequence);
  const events = frames.filter(frame => frame.event === "transaction").map(frame => journalEventSchema.parse(frame.data));
  assert.deepEqual(events.map(event => event.sequence), Array.from({ length: after.cursor.sequence - before.cursor.sequence }, (_, index) => before.cursor.sequence + index + 1));
  assert.equal(events.filter(event => event.type === "run.recovered").length, 1);
  for (const event of events) {
    assert.equal(event.runId, runId); assert.equal(event.simulationTime, before.clock.simulationTime);
    assert.deepEqual(event.changes, { updates: [], tombstones: [] }, "Recovery and retained history add no second graph effect.");
    if (event.type === "operation.committed") assert.equal(event.outcome?.code, "HISTORY_RETAINED");
    else assert.ok(["run.recovered", "clock.changed"].includes(event.type));
  }
  await proof("original-after-kill", { original: originalAfter, snapshot: after, frames, events });
  const scopes: { workspaceId: string; grants: GrantList }[] = [];
  for (const workspace of Object.values(provisioned.workspaces) as { workspaceId: string }[]) {
    const grants = await admin.request(`${operations}/platform/workspaces/${workspace.workspaceId}/grants`); assert.equal(grants.status, 200);
    scopes.push({ workspaceId: workspace.workspaceId, grants: productGrantListSchema.parse(grants.body) });
  }
  const bindings = [{ environmentId: environment.environmentId, bindingGeneration: selected.body.bindingGeneration, runId }];
  const marker = await h.stoppedRestore({ actorId: operator.actorId, accountRevision: 1, operatorVersion: 1, bindings });
  assert.equal(marker.maintenance, true);
  const retainedPlan = await offline("scripts/provision-ltm.ts", ["plan"], manifest);
  assert.deepEqual(retainedPlan.original, provisioned, "Stopped marked restore retains original manifest key, IDs and provisioning receipts.");
  await proof("restored-provisioning", { retainedPlan, scopes, marker });
  await h.start();
  async function maintenance(label: string) {
    const listed = await admin.request(operations + "/environments"); assert.equal(listed.status, 200);
    const inventory = syntheticEnvironmentsSchema.parse(listed.body);
    const unopened = inventory.environments.find(row => row.id === scenario.environmentId)!;
    assert.equal(unopened.currentRunId, null); assert.equal(unopened.generation, 0); assert.deepEqual(unopened.executions, []); assert.equal(unopened.maintenance, true); assert.equal(unopened.desiredClockState, "paused");
    const healthReply = await facilitator.request(`${operations}/environments/${environment.environmentId}/health?runId=${runId}`); assert.equal(healthReply.status, 200);
    const health = environmentHealthSchema.parse(healthReply.body);
    assert.equal(health.maintenance.active, true); assert.equal(health.maintenance.restoreId, marker.restoreId); assert.equal(health.clock.effectiveState, "paused");
    assert.deepEqual(snapshotSchema.parse((await facilitator.request(runPath + "/snapshot")).body).state, before.state);
    const original = await facilitator.request(originalPath); assert.equal(original.status, 200);
    assert.deepEqual(originalRunResultSchema.parse(original.body).receipt, committed.body);
    for (const scope of scopes) {
      const grants = await admin.request(`${operations}/platform/workspaces/${scope.workspaceId}/grants`); assert.equal(grants.status, 200);
      assert.deepEqual(productGrantListSchema.parse(grants.body), scope.grants);
    }
    await proof(label, { inventory, health, original: original.body, service: await h.inspectService() });
  }
  await maintenance("restored-first-start");
  await h.stop(); await h.start(); await maintenance("restored-second-start");
  const restoredOperator = await login({ username: operator.username, actorId: operator.actorId, password: operatorPassword });
  const resumeReceipts = [];
  for (const [environmentId, selectedRunId, generation] of [[environment.environmentId, runId, selected.body.bindingGeneration], [scenario.environmentId, null, 0]] as const) {
    const path = `${operations}/environments/${environmentId}/restore`;
    const scope = { restoreId: marker.restoreId, runId: selectedRunId, bindingGeneration: generation };
    const verified = await restoredOperator.request(path + "/verify", { requestId: randomUUID(), ...scope });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    assert.equal(verified.body.operatorVersion, 1); assert.equal(verified.body.accountRevision, 1);
    const resumeEnvelope = { requestId: randomUUID(), ...scope, verificationId: verified.body.verificationId };
    const resumed = await restoredOperator.request(path + "/resume", resumeEnvelope);
    assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
    assert.deepEqual((await restoredOperator.request(path + "/resume", resumeEnvelope)).body, resumed.body);
    resumeReceipts.push({ environmentId, verified, resumeEnvelope, resumed });
  }
  const healthReply = await facilitator.request(`${operations}/environments/${environment.environmentId}/health?runId=${runId}`); assert.equal(healthReply.status, 200);
  const health = environmentHealthSchema.parse(healthReply.body);
  assert.equal(health.maintenance.active, false);
  assert.equal(health.generation.availability, "available");
  if (health.generation.availability === "available") {
    assert.equal(health.generation.status, "ready"); assert.ok(health.generation.continuousHorizonUntil);
    assert.ok(Date.parse(health.generation.continuousHorizonUntil) >= Date.parse(health.clock.simulationTime) + 48 * 3600000);
  }
  const generationReply = await facilitator.request(`${operations}/environments/${environment.environmentId}/generation-plan?runId=${runId}`);
  assert.equal(generationReply.status, 200);
  const generation = generationPlanSchema.parse(generationReply.body);
  assert.ok(generation.manifest?.datasetId);
  await proof("authorized-resume", { resumeReceipts, health, generation, service: await h.inspectService() });
  h.passed("ltm-portable-stopped-restore", { restoredStartsBeforeResume: 2, pilotAccounts: 5, disposableOperators: 1, actualSoakHours: 0 });
  return { version: 1, kind: "functional-portable-recovery", actualSoakHours: 0, measurementHours: 0, proofPaths: proofs, key: manifest.key, provisioningDigest: plan.digest, datasetId: generation.manifest.datasetId, resources: provisioned };
}

export interface PortableExpectedBinding {
  planPath?: string; imageId?: string; sourceFingerprint?: string; requirementFingerprint?: string;
  planDigest?: string; configurationHash?: string; provisioningDigest?: string; datasetId?: string;
}
async function privateEvidence(path: string, maximumBytes: number) {
  const absolute = resolve(path), information = await lstat(absolute);
  assert.ok(!information.isSymbolicLink(), "Evidence must not use a symbolic link.");
  assert.equal(await realpath(absolute), absolute, "Evidence ancestors must not use a symbolic link.");
  assert.ok(information.isFile() && information.size <= maximumBytes, "Evidence exceeds the parser bound.");
  assert.equal(information.mode & 0o077, 0, "Functional evidence must stay private.");
  if (process.getuid) assert.equal(information.uid, process.getuid(), "Functional evidence must belong to the current user.");
  const parent = await lstat(dirname(absolute));
  assert.ok(parent.isDirectory() && !parent.isSymbolicLink(), "Functional evidence parent must be a directory.");
  assert.equal(parent.mode & 0o077, 0, "Functional evidence directory must stay private.");
  if (process.getuid) assert.equal(parent.uid, process.getuid(), "Functional evidence directory must belong to the current user.");
  return absolute;
}
export async function verifyLtmPortableResult(resultPath: string, expected: PortableExpectedBinding = {}) {
  const canonicalResult = await privateEvidence(resultPath, 1024 * 1024);
  const information = await stat(canonicalResult);
  assert.ok(information.isFile() && information.size <= 1024 * 1024, "Result exceeds the parser bound.");
  assert.equal(information.mode & 0o077, 0, "Functional result must stay private.");
  const result = JSON.parse(await readFile(canonicalResult, "utf8"));
  assert.equal(result.result, "passed"); assert.equal(result.cleanup.result, "passed");
  assert.equal(result.portable.kind, "functional-portable-recovery");
  assert.equal(resolve(result.planPath), resolve(expected.planPath ?? DEFAULT_PORTABLE_PLAN), "Portable evidence must use the expected whole plan.");
  for (const [key, value] of Object.entries(expected)) {
    if (key === "planPath") continue;
    const actual: Record<string, unknown> = {
      imageId: result.image.id, sourceFingerprint: result.source.fingerprint,
      requirementFingerprint: result.source.requirementFingerprint, planDigest: result.source.planDigest,
      configurationHash: result.configuration.sha256, provisioningDigest: result.portable.provisioningDigest,
      datasetId: result.portable.datasetId,
    };
    assert.ok(key in actual, "Unknown portable binding.");
    assert.equal(actual[key], value, `Portable ${key} binding differs.`);
  }
  assert.equal(result.portable.actualSoakHours, 0); assert.equal(result.portable.measurementHours, 0);
  assert.match(result.image.id, /^sha256:[a-f0-9]{64}$/); assert.match(result.source.head, /^[a-f0-9]{40}$/);
  assert.match(result.source.fingerprint, /^[a-f0-9]{64}$/); assert.match(result.configuration.sha256, /^[a-f0-9]{64}$/);
  const names = ["offline-provisioning", "writer-exclusion", "original-service", "original-before-kill", "original-after-kill", "stopped-restore", "restored-provisioning", "restored-first-start", "restored-second-start", "authorized-resume"];
  assert.deepEqual(result.proofs.map((proof: { name: string }) => proof.name).sort(), names.sort());
  const modulePath = "./lib/acceptance-store.mjs";
  const { evidenceStore } = await import(modulePath);
  const store = evidenceStore(process.cwd()), { plan, planDigest } = await store.loadPlan(result.planPath);
  assert.equal(planDigest, result.source.planDigest, "Functional evidence plan changed.");
  assert.equal((await store.fingerprint(plan.sourceInputs)).fingerprint, result.source.fingerprint, "Functional evidence source changed.");
  assert.equal((await store.fingerprint(plan.requirementInputs)).fingerprint, result.source.requirementFingerprint, "Functional evidence requirements changed.");
  for (const proof of result.proofs) {
    assert.equal(dirname(resolve(proof.path)), dirname(resolve(resultPath)));
    await privateEvidence(proof.path, 16 * 1024 * 1024);
    const information = await stat(proof.path); assert.ok(information.size <= 16 * 1024 * 1024);
    assert.equal(information.mode & 0o077, 0);
    assert.equal(createHash("sha256").update(await readFile(proof.path)).digest("hex"), proof.sha256);
  }
  if (result.qualifiedOwnership) {
    const nativeJournalModule = "./lib/ltm-qualified-native-journal.mjs";
    const {verifyQualifiedPortableNativeJournal} = await import(nativeJournalModule);
    verifyQualifiedPortableNativeJournal(result, canonicalResult, {
      sourceFingerprint: result.source.fingerprint,
      requirementFingerprint: result.source.requirementFingerprint, planDigest: result.source.planDigest,
    });
  }
  return { result: "passed", planPath: resolve(result.planPath), kind: result.portable.kind, actualSoakHours: 0, imageId: result.image.id, sourceFingerprint: result.source.fingerprint, requirementFingerprint: result.source.requirementFingerprint, planDigest: result.source.planDigest, configurationHash: result.configuration.sha256, provisioningDigest: result.portable.provisioningDigest, datasetId: result.portable.datasetId };
}

export interface LtmPortableReference {
  version: 1;
  kind: "ltm-portable-functional-reference";
  resultPath: string;
  resultSha256: string;
  proofs: { name: string; path: string; sha256: string }[];
  bindings: Awaited<ReturnType<typeof verifyLtmPortableResult>>;
}
/** Returns a reference for the capsule owner to write privately; never copies evidence. */
export async function createLtmPortableReference(resultPath: string, expected: PortableExpectedBinding = {}): Promise<LtmPortableReference> {
  const bindings = await verifyLtmPortableResult(resultPath, expected);
  const canonicalResult = await privateEvidence(resultPath, 1024 * 1024);
  const bytes = await readFile(canonicalResult), result = JSON.parse(bytes.toString("utf8"));
  return { version: 1, kind: "ltm-portable-functional-reference", resultPath: canonicalResult,
    resultSha256: createHash("sha256").update(bytes).digest("hex"), proofs: result.proofs, bindings };
}
export async function verifyLtmPortableReference(reference: LtmPortableReference, expected: PortableExpectedBinding = {}) {
  assert.equal(reference.version, 1); assert.equal(reference.kind, "ltm-portable-functional-reference");
  assert.equal(resolve(reference.resultPath), reference.resultPath, "Use the canonical original result path.");
  assert.match(reference.resultSha256, /^[a-f0-9]{64}$/);
  const canonicalResult = await privateEvidence(reference.resultPath, 1024 * 1024);
  const bytes = await readFile(canonicalResult), result = JSON.parse(bytes.toString("utf8"));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), reference.resultSha256, "Original functional result changed.");
  assert.deepEqual(reference.proofs, result.proofs, "The reference must bind the full original proof inventory.");
  const bindings = await verifyLtmPortableResult(canonicalResult, expected);
  assert.deepEqual(reference.bindings, bindings, "Original functional bindings differ from the reference.");
  return bindings;
}

async function main() {
  const args = process.argv.slice(2);
  if(args[0]==='--verify-qualified'&&args.length===3&&args[1]==='--binding'){
    const binding=readQualifiedBinding(resolve(args[2]!));assert.equal(binding.expected.entry,'portable');
    const functional=await verifyLtmPortableResult(binding.paths.capsule,{sourceFingerprint:binding.expected.sourceFingerprint,requirementFingerprint:binding.expected.requirementFingerprint,planDigest:binding.expected.planDigest});
    console.info(JSON.stringify({functional,ownership:binding.ownership}));return;
  }
  let qualification: {processOwnership:'reserved-supervisor';dockerExecutable:string;dockerDigest:string;dockerHost:string;dockerConfig:string}|undefined;
  if(args[0]==='--qualified-out'){
    assert.equal(args.length,4);assert.equal(args[2],'--docker-profile');
    const profilePath=await privateEvidence(resolve(args[3]!),65536),profile=JSON.parse(await readFile(profilePath,'utf8'));
    assert.deepEqual(Object.keys(profile).sort(),['dockerConfig','dockerDigest','dockerExecutable','dockerHost']);
    assert.equal(typeof profile.dockerExecutable,'string');assert.equal(typeof profile.dockerHost,'string');assert.equal(typeof profile.dockerConfig,'string');
    qualification={processOwnership:'reserved-supervisor',dockerExecutable:profile.dockerExecutable,dockerDigest:profile.dockerDigest,dockerHost:profile.dockerHost,dockerConfig:profile.dockerConfig};
    args.splice(0,4,'--out',args[1]!);
  }
  if (args.length === 1 && args[0] === "--help") {
    console.info("Usage: verify-ltm-portable.ts --out <fresh-private-directory> [--plan <whole-plan>] | --verify --result <completed-result.json> [--plan <whole-plan>]"); return;
  }
  let planPath = DEFAULT_PORTABLE_PLAN;
  const planIndex = args.indexOf("--plan");
  if (planIndex >= 0) {
    assert.ok(args[planIndex + 1] && args.indexOf("--plan", planIndex + 1) < 0, "Supply one exact whole plan path.");
    planPath = args[planIndex + 1]!; args.splice(planIndex, 2);
  }
  if (args.length === 3 && args[0] === "--verify" && args[1] === "--result") {
    console.info(JSON.stringify(await verifyLtmPortableResult(resolve(args[2]!), { planPath }))); return;
  }
  assert.ok(args.length === 2 && args[0] === "--out" && args[1], "Use --out with a fresh private directory.");
  const out = resolve(args[1]!); await mkdir(out, { mode: 0o700 });
  const modulePath = "./verify-ui-platform-container.mjs";
  const { verifyUIPlatformContainer } = await import(modulePath);
  const receipt = await verifyUIPlatformContainer({ planPath, receiptFile: join(out, "result.json"), platformModules: true, portableScenario: portableRecovery },qualification);
  assert.equal(receipt.result, "passed");
  await verifyLtmPortableResult(join(out, "result.json"), { planPath });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : "Portable recovery failed."); process.exitCode = 1; });
}
