import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { LabClient } from "./helpers.js";
import { sourceLab, sourceProvider, sourceProfile, provisionSource, gateRequest, eventually } from "../support/source-lab.js";

test("a provider budget below the declared action minimum remains observable without admitting an unserviceable write", async () => {
  const x = await sourceLab({ maxRequestsPerMinute: 2 });
  try {
    const { snapshot } = await x.create();
    assert.equal(snapshot.records.length, 1);
    assert.equal(snapshot.sourceHealth.stale, false);
    assert.equal(snapshot.bindings.find((binding: any) => binding.capability === "flight.setGate").available, false);
    assert.ok(!snapshot.capabilities.includes("flight.setGate"));
    const profiles = (await x.c.request(`${x.root}/connections`)).body.profiles;
    assert.equal(profiles[0].manifest.actions["flight.setGate"].minimumRequestsPerMinute, 3);
    const request = gateRequest(snapshot, "UNAVAILABLE");
    const response = await x.c.request(`${x.root}/commands`, request);
    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, "CAPABILITY_QUOTA_UNAVAILABLE");
    assert.match(response.body.error.message, /at least 3 provider requests/);
    assert.equal((await x.c.request(`${x.root}/operations`)).body.operations.length, 0);
    assert.equal((await x.control()).effects.length, 0);
    assert.equal((await x.control()).operations.length, 0);
  } finally { await x.dispose(); }
});

test("quota refusal before command I/O retains a queued original intent and retries once after eligibility", async () => {
  let now = Date.now();
  const x = await sourceLab({ maxRequestsPerMinute: 3 }, { now: () => now });
  try {
    const { connection, snapshot } = await x.create();
    const request = gateRequest(snapshot);
    assert.equal((await x.c.request(`${x.root}/commands`, request)).body.status, "localaccepted");
    const queued = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_USAGE_LIMIT");
    assert.equal(queued.body.status, "localaccepted");
    assert.equal(queued.body.dispatchAdmission, "not-sent");
    assert.equal(queued.body.attempts, 0);
    assert.equal((await x.control()).effects.length, 0);
    assert.equal((await x.control()).operations.length, 0);
    now += 61000;
    const result = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
    assert.equal(result.body.connectionId, connection.id);
    assert.equal(result.body.attempts, 1);
    assert.ok(result.body.transitions.some((entry: any) => entry.status === "dispatched" && entry.evidence.dispatchAdmission === "io-started"));
    assert.equal((await x.control()).effects.length, 1);
    assert.equal((await x.c.request(`${x.root}/commands`, request)).body.status, "confirmed");
    assert.equal((await x.control()).effects.length, 1);
  } finally { await x.dispose(); }
});

test("a held observation request defers external commands without inventing unknown effects", async () => {
  const x = await sourceLab();
  try {
    const { connection, snapshot } = await x.create();
    await x.control({ holdChanges: true });
    const sync = x.c.request(`${x.root}/connections/${connection.id}/sync`, {});
    await eventually(x.control, (value: any) => value.heldChanges === 1);
    const request = gateRequest(snapshot, "C30");
    await x.c.request(`${x.root}/commands`, request);
    const queued = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_BUSY");
    assert.equal(queued.body.status, "localaccepted");
    assert.equal(queued.body.attempts, 0);
    assert.equal((await x.control()).effects.length, 0);
    await x.control({ releaseChanges: true }); await sync;
    const receipt = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
    assert.equal(receipt.body.attempts, 1);
    assert.equal((await x.control()).effects.length, 1);
  } finally { await x.control({ releaseChanges: true }); await x.dispose(); }
});

test("revocation while quota-deferred rejects original work before sending any command", async () => {
  let now = Date.now(); const x = await sourceLab({ maxRequestsPerMinute: 3 }, { now: () => now });
  try {
    const { snapshot } = await x.create(); const request = gateRequest(snapshot);
    await x.c.request(`${x.root}/commands`, request);
    await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_USAGE_LIMIT");
    await x.c.request(`${x.root}/grants`, { actorId: x.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"] });
    now += 61000;
    const result = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "rejected");
    assert.equal(result.body.attempts, 0);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

async function launch(database: string, profiles: unknown[], now: number) {
  const child = spawn(process.execPath, ["--import", "tsx", resolve("tests/support/source-process.ts")], { env: { ...process.env, SOURCE_PROCESS_DB: database, SOURCE_PROCESS_PROFILES: JSON.stringify(profiles), SOURCE_PROCESS_NOW: String(now) }, stdio: ["ignore", "pipe", "pipe"] });
  let error = ""; child.stderr!.on("data", (chunk) => error += chunk);
  const base = await new Promise<string>((resolve, reject) => { let output = ""; const timer = setTimeout(() => reject(new Error(error || "Application process failed to start")), 5000); child.once("exit", () => { clearTimeout(timer); reject(new Error(error)); }); child.stdout!.on("data", (chunk) => { output += chunk; try { const ready = JSON.parse(output.split("\n")[0]); clearTimeout(timer); resolve(ready.base); } catch {} }); });
  return { child, base };
}
async function kill(child: ChildProcess) { if (child.exitCode === null && child.signalCode === null) { const exited = once(child, "exit"); child.kill("SIGKILL"); await exited; } }

test("actual process kill before command I/O keeps passive lookup fenced until explicit audited same-actor resume", async () => {
  const source = await sourceProvider(); let app: Awaited<ReturnType<typeof launch>> | undefined; const now = Date.now();
  const profile = sourceProfile(source.base, { maxRequestsPerMinute: 5 });
  try {
    const database = join(source.directory, "application.sqlite"); app = await launch(database, [profile], now);
    const c = await LabClient.create(app.base); const { root } = await provisionSource(c);
    const connection = (await c.request(`${root}/connections`, { profileId: profile.id })).body;
    await c.request(`${root}/connections/${connection.id}/sync`, {});
    const snapshot = (await c.request(`${root}/connections/${connection.id}/activate`, {})).body.snapshot;
    for (let i = 0; i < 3; i++) assert.equal((await c.request(`${root}/connections/${connection.id}/test`, {})).status, 200);
    const request = gateRequest(snapshot, "K80"); await c.request(`${root}/commands`, request);
    await eventually(() => c.request(`${root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_USAGE_LIMIT");
    assert.equal((await source.control()).effects.length, 0);
    // The initial admission still exhausts its five-request budget. Recovery has
    // its own larger budget for passive observation, explicit Resume and dispatch.
    await kill(app.child); app = await launch(database, [{ ...profile, maxRequestsPerMinute: 12 }], now + 61000);
    const recovered = await LabClient.create(app.base); recovered.cookie = c.cookie; recovered.csrf = c.csrf;
    assert.equal((await recovered.request(`${root}/commands`, { ...request, operationId: "14f75703-af60-470f-9d3e-2ce5b8427ac6" })).body.error.code, "DISPATCH_PAUSED");
    await recovered.request(`${root}/connections/${connection.id}/sync`, {});
    const reconciled = await recovered.request(`${root}/operations/${request.operationId}`);
    assert.equal(reconciled.body.status, "unknown"); assert.equal(reconciled.body.operationId, request.operationId);
    assert.equal(reconciled.body.dispatchAdmission, "not-sent"); assert.equal(reconciled.body.attempts, 0);
    assert.equal((await source.control()).effects.length, 0);
    assert.equal((await recovered.request(`${root}/snapshot`)).body.dispatchPaused, true);
    assert.equal((await recovered.request(`${root}/connections/${connection.id}/pause`, { dispatchPaused: false })).status, 409);
    const resumed = await recovered.request(`${root}/operations/${request.operationId}/resume`, {});
    assert.equal(resumed.status, 202); assert.equal(resumed.body.status, "localaccepted"); assert.equal(resumed.body.code, "EXPLICIT_UNSENT_RESUMED");
    assert.equal(resumed.body.operationId, request.operationId); assert.equal(resumed.body.recordId, request.recordId); assert.equal(resumed.body.connectionId, connection.id);
    assert.equal(resumed.body.dispatchAdmission, "not-sent"); assert.equal(resumed.body.attempts, 0);
    const resumeTransition = resumed.body.transitions.find((transition: { evidence: { explicitResume?: boolean } }) => transition.evidence.explicitResume);
    assert.ok(resumeTransition); assert.equal(resumeTransition.evidence.realm, "legacy");
    assert.match(resumeTransition.evidence.originalCredentialDigest, /^[a-f0-9]{32}$/);
    assert.equal(resumeTransition.evidence.currentDispatchCredentialDigest, resumeTransition.evidence.originalCredentialDigest);
    const audit = (await recovered.request(`${root}/audit`)).body.entries.filter((entry: { code: string; subject: string }) => entry.code === "operation.unsent-resumed" && entry.subject === request.operationId);
    assert.equal(audit.length, 1); assert.equal(audit[0].actorId, resumed.body.transitions.at(-1).actorId);
    assert.equal(audit[0].details.realm, "legacy");
    assert.equal(audit[0].details.currentDispatchCredentialDigest, undefined, "The public audit retains identity and realm without credential fields.");
    assert.equal((await recovered.request(`${root}/snapshot`)).body.dispatchPaused, true);
    assert.equal((await source.control()).effects.length, 0);
    assert.equal((await recovered.request(`${root}/connections/${connection.id}/pause`, { dispatchPaused: false })).status, 200);
    const confirmed = await eventually(() => recovered.request(`${root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
    assert.equal(confirmed.body.attempts, 1);
    const effects = (await source.control()).effects;
    assert.deepEqual(effects, [{ operationId: resumeTransition.evidence.providerOperationId, externalId: (await source.control()).records[0].externalId, gate: "K80" }]);
    assert.equal((await recovered.request(`${root}/commands`, request)).body.status, "confirmed");
    if (process.env.OPS_SOURCE_RECOVERY_EVIDENCE) {
      await mkdir(process.env.OPS_SOURCE_RECOVERY_EVIDENCE, { recursive: true });
      await writeFile(join(process.env.OPS_SOURCE_RECOVERY_EVIDENCE, "legacy-lifecycle-public.json"), JSON.stringify({
        originalRequest: request, originalAdmissionBudget: 5, restartedRecoveryBudget: 12,
        passiveLookup: reconciled.body, explicitResume: resumed.body, audit, confirmed: confirmed.body, effects,
      }, null, 2) + "\n");
    }
  } finally { if (app) await kill(app.child); await source.dispose(); }
});

test("another provider client cannot confirm our request merely by producing its requested state", async () => {
  const x = await sourceLab();
  try {
    const { snapshot } = await x.create(), request = gateRequest(snapshot, "Q40");
    const external = await fetch(x.base + "/commands", { method: "POST", headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: JSON.stringify({ operationId: "another-provider-client", command: "setGate", externalId: snapshot.records[0].externalId, expectedRevision: 1, payload: request.payload }) });
    assert.equal((await external.json()).status, "confirmed");
    await x.c.request(`${x.root}/commands`, request);
    const result = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "rejected");
    assert.equal(result.body.code, "REVISION_CONFLICT");
    assert.deepEqual((await x.control()).effects.map((effect: any) => effect.operationId), ["another-provider-client"]);
  } finally { await x.dispose(); }
});
