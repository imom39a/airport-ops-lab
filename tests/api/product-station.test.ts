import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { employee, identityCommand, ProductClient, productLab, productSecret } from "../support/product-identity.js";
import { LabClient, testOrigin } from "./helpers.js";
import { sourceProvider, sourceProfile } from "../support/source-lab.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";

function assignObserver(databasePath: string, runId: string, username = employee.username, environment: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/product-identity.ts", "assign-observer", "--username", username, "--run-id", runId], {
    encoding: "utf8", env: { ...process.env, OPS_DATABASE_PATH: databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret, ...environment },
  });
}

async function desk(operator: LabClient, actorId: string, mode = "demo", capabilities = ["flight.read"], airlines = ["LAB"]) {
  const tenant = await operator.request("/platform/tenants", { name: "Synthetic Station Airline" }); assert.equal(tenant.status, 201);
  assert.equal((await operator.request(`/platform/tenants/${tenant.body.id}/memberships`, { actorId, role: "member" })).status, 201);
  const workspace = await operator.request(`/platform/tenants/${tenant.body.id}/workspaces`, { name: "Station product desk", mode, airlines, stations: ["*"] }); assert.equal(workspace.status, 201);
  assert.equal((await operator.request(`/platform/workspaces/${workspace.body.id}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities })).status, 201);
  const operatorId = (await operator.request("/session")).body.actorId;
  assert.equal((await operator.request(`/platform/workspaces/${workspace.body.id}/grants`, { actorId: operatorId, role: "facilitator", airlines, stations: ["*"] })).status, 201);
  return { id: workspace.body.id as string, tenantId: tenant.body.id as string, root: `/api/v1/app/workspaces/${workspace.body.id}/station-board`, legacy: `/platform/workspaces/${workspace.body.id}` };
}

test("named Station reads require an explicit run observer and retain only read-only movement scope after restart", async (t) => {
  const lab = await productLab(), flags = externalFlags(); t.after(async () => { flags.releaseAll(); await lab.dispose(); });
  const created = identityCommand(lab.databasePath, "create", employee); assert.equal(created.status, 0, created.stderr);
  const actorId = JSON.parse(created.stdout).actorId;
  const configurationPath = join(lab.directory, "platform.json"); await writeFile(configurationPath, JSON.stringify({ stationBoard: { enabled: true } }));
  let base = await lab.start({ productPlatform: { configurationPath, rolloutProvider: flags.provider } });
  const operator = await LabClient.create(base); await operator.staff();
  const workspace = await desk(operator, actorId);
  const run = await operator.request("/runs", { preset: "station-operations", kind: "staff", workspaceId: workspace.id }); assert.equal(run.status, 201, JSON.stringify(run.body));
  let client = new ProductClient(base); assert.equal((await client.login()).status, 200);
  const path = `${workspace.root}?runId=${run.body.runId}&station=JFK&date=2026-10-04`;
  assert.equal((await client.request(path)).status, 403);
  assert.equal((await client.request(`${workspace.root}/runs`)).body.runs.length, 0);
  assert.notEqual(assignObserver(lab.databasePath, run.body.runId).status, 0, "A live writer must exclude the operator CLI.");
  await lab.stop();
  const assigned = assignObserver(lab.databasePath, run.body.runId); assert.equal(assigned.status, 0, assigned.stderr);
  assert.deepEqual(JSON.parse(assigned.stdout), { actorId, runId: run.body.runId, tenantId: workspace.tenantId, workspaceId: workspace.id, role: "observer" });
  assert.equal(assignObserver(lab.databasePath, run.body.runId).status, 0, "Observer assignment is idempotent.");
  base = await lab.start({ productPlatform: { configurationPath, rolloutProvider: flags.provider } });
  const cookie = client.cookie; client = new ProductClient(base); client.cookie = cookie;
  const runs = await client.request(`${workspace.root}/runs`); assert.equal(runs.status, 200);
  assert.equal(runs.body.runs.length, 1); assert.equal(runs.body.runs[0].runId, run.body.runId);
  assert.equal(JSON.stringify(runs.body).includes("passenger"), false);
  const board = await client.request(path); assert.equal(board.status, 200, JSON.stringify(board.body));
  assert.equal(board.body.clock.basis, "simulation"); assert.equal(board.body.clock.state, "paused");
  assert.equal(board.body.station.timeZone, "America/New_York");
  assert.ok(board.body.rows.some((row: any) => row.flight.displayFlight === "LAB102" && row.movement.gate === "B12"));
  assert.ok(board.body.rows.some((row: any) => row.flight.displayFlight === "LAB610" && row.direction === "arrivals"));
  assert.ok(board.body.rows.every((row: any) => row.reference.runId === run.body.runId && !row.workflows.gate && !row.workflows.lobby));
  const inbound = board.body.rows.find((row: any) => row.flight.displayFlight === "LAB610");
  const detail = await client.request(`${workspace.root}/flights/${inbound.reference.recordId}?runId=${run.body.runId}&station=JFK&namespace=${inbound.reference.namespace}&contextId=${inbound.reference.contextId}`);
  assert.equal(detail.status, 200); assert.equal(detail.body.movement.flight.departureStation, "BOS");
  assert.equal(detail.body.movement.reference.recordId, inbound.reference.recordId);
  assert.equal(JSON.stringify(detail.body).includes("passenger"), false);
  const legacy = new LabClientForProduct(base, client.cookie);
  assert.equal((await legacy.get(`/api/v1/runs/${run.body.runId}/snapshot`)).status, 401);
  const resumedOperator = await LabClient.create(base); resumedOperator.cookie = operator.cookie; resumedOperator.csrf = operator.csrf;
  const audit = await resumedOperator.request(`/platform/tenants/${workspace.tenantId}/audit`);
  assert.equal(audit.body.entries.filter((entry: any) => entry.action === "run.observer.assigned").length, 1);
  const routes = [path, `${workspace.root}/context?runId=${run.body.runId}&station=JFK&contextId=${board.body.contextId}`, `${workspace.root}/flights/${inbound.reference.recordId}?runId=${run.body.runId}&station=JFK&namespace=${inbound.reference.namespace}&contextId=${inbound.reference.contextId}`, `${workspace.root}/runs`];
  const gate = async (status: number, code: string) => {
    for (const route of routes) { const response = await client.request(route); assert.equal(response.status, status); assert.equal(response.body.error.code, code); }
  };
  flags.enabled(false); await gate(404, "MODULE_WITHDRAWN"); flags.enabled(true);
  await writeFile(configurationPath, JSON.stringify({ stationBoard: { available: false, enabled: true } })); await gate(404, "MODULE_UNAVAILABLE");
  await writeFile(configurationPath, JSON.stringify({ stationBoard: { available: true, enabled: true } }));
  flags.unavailable(true); await gate(503, "MODULE_ROLLOUT_UNAVAILABLE"); flags.unavailable(false);
  assert.equal((await resumedOperator.request(`${workspace.legacy}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: [] })).status, 201);
  await gate(403, "MODULE_ACCESS_DENIED");
  assert.equal((await resumedOperator.request(`${workspace.legacy}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
  const heldRun = flags.holdNext(), revoked = client.request(path); await heldRun.started;
  assert.equal((await resumedOperator.request(`/runs/${run.body.runId}/memberships/${actorId}`, undefined, { method: "DELETE" })).status, 200);
  heldRun.release(); assert.equal((await revoked).status, 403, "Held flag admission must finish before obtaining current run membership.");
  for (const route of routes.slice(0, 3))
    assert.equal((await client.request(route)).status, 403);
  assert.deepEqual((await client.request(`${workspace.root}/runs`)).body.runs, []);
});

class LabClientForProduct {
  constructor(readonly base: string, readonly cookie: string) {}
  get(path: string) { return fetch(this.base + path, { headers: { Cookie: this.cookie } }); }
}

function externalFlags() {
  let release!: () => void, reached!: () => void, pending: Promise<void> | undefined;
  let enabled = true, unavailable = false;
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    metadata: { name: "independent-station-rollout" }, runsOn: "server",
    async resolveBooleanEvaluation(_key, _default) {
      if (pending) { const hold = pending; pending = undefined; reached(); await hold; }
      if (unavailable) throw new Error("Synthetic external rollout failure.");
      return { value: enabled, reason: "STATIC" };
    },
    async resolveStringEvaluation(_key, value) { return { value }; },
    async resolveNumberEvaluation(_key, value) { return { value }; },
    async resolveObjectEvaluation(_key, value) { return { value }; },
  };
  return { provider, enabled(value: boolean) { enabled = value; }, unavailable(value: boolean) { unavailable = value; }, releaseAll() { release?.(); }, holdNext() { pending = new Promise<void>(resolve => { release = resolve; }); return { started: new Promise<void>(resolve => { reached = resolve; }), release: () => release() }; } };
}

test("one product Station contract reads unlike connected records, pages and refreshes exact identities with explicit source limits", async (t) => {
  const source = await sourceProvider(), lab = await productLab(), flags = externalFlags(); t.after(async () => { flags.releaseAll(); await lab.dispose(); await source.dispose(); });
  const created = identityCommand(lab.databasePath, "create", employee); assert.equal(created.status, 0);
  const actorId = JSON.parse(created.stdout).actorId;
  const seed = (await source.control()).records[0]; await source.control({ record: { ...seed, revision: 2, deleted: true } });
  for (const [externalId, station, destination, number, gate, arrivalGate] of [["product-client-out", "JFK", "BOS", "821", "C82", "B82"], ["product-client-in", "BOS", "JFK", "822", "ORIGIN-C83", "C83"]])
    await source.control({ record: { externalId, kind: "flightLeg", airline: "LAB", station, revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "LAB", operatingFlightNumber: number, originDate: "2026-10-04", departureStation: station, arrivalStation: destination, scheduledDeparture: "2026-10-04T17:00:00.000Z", scheduledArrival: "2026-10-04T18:00:00.000Z", gate, arrivalGate, aircraftId: `CLIENT-${number}` } } });
  await source.control({ record: { externalId: "foreign-airline-out", kind: "flightLeg", airline: "ALT", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { operatingCarrier: "ALT", operatingFlightNumber: "999", originDate: "2026-10-04", departureStation: "JFK", arrivalStation: "BOS", scheduledDeparture: "2026-10-04T17:00:00.000Z", gate: "FOREIGN-GATE" } } });
  const stationBoard = { stations: { JFK: { timeZone: "America/New_York", departures: "complete" as const, arrivals: "complete" as const } } };
  const profiles = [sourceProfile(source.base, { airlines: ["LAB", "ALT"], capabilities: ["flight.read"], stationBoard }), sourceProfile(source.base, { id: "replacement", namespace: "replacement-account", airlines: ["LAB", "ALT"], capabilities: ["flight.read"], stationBoard }), sourceProfile(source.base, { id: "limited", namespace: "limited-account", airlines: ["LAB", "ALT"], capabilities: ["flight.read"], stationBoard: { stations: { JFK: { departures: "unknown", arrivals: "unknown" } }, fields: ["gate", "arrivalGate", "scheduledDeparture", "scheduledArrival"] } })];
  const base = await lab.start({ now: () => Date.parse("2026-10-04T16:30:00.000Z"), productPlatform: { rolloutProvider: flags.provider }, integrationProfiles: profiles });
  const operator = await LabClient.create(base); await operator.staff();
  const workspace = await desk(operator, actorId, "connected", ["flight.read"], ["LAB", "ALT"]);
  const activate = async (profileId: string, replace = false) => {
    const connection = await operator.request(`${workspace.legacy}/connections`, { profileId }); assert.equal(connection.status, 201);
    assert.equal((await operator.request(`${workspace.legacy}/connections/${connection.body.id}/sync`, {})).status, 200);
    const review = replace ? (await operator.request(`${workspace.legacy}/connections/${connection.body.id}/comparison`)).body : undefined;
    const activated = await operator.request(`${workspace.legacy}/connections/${connection.body.id}/activate`, { replace, capabilities: ["flight.read"], ...(review ? { reviewFingerprint: review.reviewFingerprint } : {}) });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));
    return connection.body.id as string;
  };
  const connectionId = await activate("controlled");
  const operatorBoard = await operator.request(`${workspace.legacy}/station-board?station=JFK&date=2026-10-04`);
  const foreign = operatorBoard.body.rows.find((row: any) => row.reference.externalId === "foreign-airline-out");
  assert.ok(foreign, "The independent source and operator inventory contain the foreign airline.");
  const client = new ProductClient(base); assert.equal((await client.login()).status, 200);
  const path = `${workspace.root}?station=JFK&date=2026-10-04&limit=1`;
  const first = await client.request(path); assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(JSON.stringify(first.body).includes("FOREIGN-GATE"), false);
  assert.equal((await client.request(`${workspace.root}/flights/${foreign.reference.recordId}?station=JFK&namespace=${foreign.reference.namespace}&contextId=${first.body.contextId}`)).status, 404);
  assert.equal(first.body.sourceMode, "connected"); assert.equal(first.body.clock.basis, "service");
  assert.equal(first.body.rows[0].reference.externalId, "product-client-out"); assert.equal(first.body.rows[0].movement.gate, "C82");
  assert.equal(first.body.rows[0].movement.estimated, null); assert.equal(first.body.rows[0].movement.varianceMinutes, null);
  assert.equal(first.body.collection.complete, false); assert.equal(first.body.collection.total, 2);
  const second = await client.request(`${path}&cursor=${encodeURIComponent(first.body.collection.nextCursor)}`); assert.equal(second.status, 200);
  assert.equal(second.body.collection.complete, true); assert.equal(second.body.rows[0].reference.externalId, "product-client-in"); assert.equal(second.body.rows[0].movement.gate, "C83");
  const inbound = second.body.rows[0], detailPath = `${workspace.root}/flights/${inbound.reference.recordId}?station=JFK&namespace=${inbound.reference.namespace}&contextId=${inbound.reference.contextId}`;
  const detail = await client.request(detailPath); assert.equal(detail.status, 200); assert.equal(detail.body.movement.reference.externalId, "product-client-in");
  assert.equal(detail.body.runway.takeoff, null); assert.equal(detail.body.movement.workflows.gate, false);
  assert.equal((await client.request(`${workspace.root}?station=BOS&date=2026-10-04`)).status, 403);
  const upcoming = await client.request(`${workspace.root}?station=JFK&mode=upcoming&hours=2`);
  assert.equal(upcoming.body.rows.length, 2); assert.ok(upcoming.body.rows.every((row: any) => row.movement.effectiveBasis === "scheduled"));
  assert.deepEqual((await client.request(`${workspace.root}/runs`)).body.runs, []);
  const providerFlight = (await source.control()).records.find((record: any) => record.externalId === "product-client-out");
  await source.control({ record: { ...providerFlight, revision: 2, data: { ...providerFlight.data, gate: "C88" } } });
  assert.equal((await operator.request(`${workspace.legacy}/connections/${connectionId}/sync`, {})).status, 200);
  assert.equal((await client.request(path)).body.rows[0].movement.gate, "C88");
  const held = flags.holdNext(), pending = client.request(path); await Promise.race([held.started, pending.then(result => { throw new Error(`Admission finished before the external flag barrier: ${JSON.stringify(result.body)}`); })]);
  await activate("replacement", true); held.release();
  const replaced = await pending; assert.equal(replaced.status, 200);
  assert.equal(replaced.body.rows[0].reference.namespace, "replacement-account"); assert.ok(replaced.body.generation > first.body.generation);
  assert.equal((await client.request(detailPath)).status, 404);
  assert.equal((await client.request(`${workspace.root}/context?station=JFK&contextId=${first.body.contextId}`)).status, 409);
  assert.equal((await client.request(`${path}&cursor=${encodeURIComponent(first.body.collection.nextCursor)}`)).status, 409);
  await activate("limited", true);
  const limited = await client.request(path); assert.equal(limited.status, 200);
  assert.equal(limited.body.station.timeZone, null); assert.equal(limited.body.coverage.state, "unknown");
  assert.equal(limited.body.rows[0].flight.departureStation, null); assert.equal(limited.body.rows[0].movement.local, null);
  assert.equal(limited.body.rows[0].movement.estimated, null); assert.equal(limited.body.rows[0].movement.status, null);
  const limitedRow = limited.body.rows[0];
  const routes = [path, `${workspace.root}/context?station=JFK&contextId=${limited.body.contextId}`, `${workspace.root}/flights/${limitedRow.reference.recordId}?station=JFK&namespace=${limitedRow.reference.namespace}&contextId=${limitedRow.reference.contextId}`, `${workspace.root}/runs`];
  const heldGrant = flags.holdNext(), denied = client.request(routes[1]!); await heldGrant.started;
  assert.equal((await operator.request(`${workspace.legacy}/grants/${actorId}`, undefined, { method: "DELETE" })).status, 200);
  heldGrant.release(); assert.equal((await denied).status, 403);
  for (const route of routes) assert.equal((await client.request(route)).status, 403);
  assert.equal((await operator.request(`${workspace.legacy}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
  const heldSession = flags.holdNext(), signedOut = client.request(routes[2]!); await heldSession.started;
  assert.equal((await client.request("/api/auth/sign-out", {})).status, 200);
  heldSession.release(); assert.equal((await signedOut).status, 401);
  for (const route of routes) assert.equal((await client.request(route)).status, 401);
  const legacyCookie = new ProductClient(base); legacyCookie.cookie = operator.cookie;
  for (const route of routes) assert.equal((await legacyCookie.request(route)).status, 401);
  assert.deepEqual((await source.control()).effects, []);
});

test("the offline named observer command rejects withdrawn, mismatched and expired scope without widening grants or inheriting a replacement", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const created = identityCommand(lab.databasePath, "create", employee); assert.equal(created.status, 0);
  const actorId = JSON.parse(created.stdout).actorId, configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ stationBoard: { enabled: true } }));
  let wall = Date.now();
  let base = await lab.start({ now: () => wall, productPlatform: { configurationPath } });
  let operator = await LabClient.create(base); await operator.staff();
  const allowed = await desk(operator, actorId), noRead = await desk(operator, actorId, "demo", []), noGrant = await desk(operator, actorId), noMovement = await desk(operator, actorId);
  const run = async (workspaceId: string) => {
    const response = await operator.request("/runs", { preset: "station-operations", kind: "staff", workspaceId });
    assert.equal(response.status, 201, JSON.stringify(response.body)); return response.body.runId as string;
  };
  const allowedRun = await run(allowed.id), noReadRun = await run(noRead.id), noGrantRun = await run(noGrant.id), noMovementRun = await run(noMovement.id);
  assert.equal((await operator.request(`${noGrant.legacy}/grants/${actorId}`, undefined, { method: "DELETE" })).status, 200);
  assert.equal((await operator.request(`${noMovement.legacy}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["LHR"], capabilities: ["flight.read"] })).status, 201);
  const publicRun = (await operator.createRun("station-operations", "staff")).runId;
  wall -= 8 * 86400000; const expiredRun = await run(allowed.id); wall += 8 * 86400000;
  const savedOperator = { cookie: operator.cookie, csrf: operator.csrf };
  await lab.stop();
  assert.notEqual(assignObserver(lab.databasePath, allowedRun, employee.username, { OPS_AUTH_SECRET: "short" }).status, 0, "Observer assignment requires valid persistent identity configuration.");
  assert.notEqual(assignObserver(lab.databasePath, allowedRun, employee.username, { OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: "different-customer", OPS_DEDICATED_TENANT_NAME: "Synthetic dedicated customer" }).status, 0, "Observer assignment cannot change an existing deployment marker.");
  for (const [runId, username, reason] of [
    [allowedRun, "missing.named.account", "a missing named account"],
    ["missing-run", employee.username, "a nonexistent run"],
    [noReadRun, employee.username, "a grant without flight.read"],
    [noGrantRun, employee.username, "a withdrawn workspace grant"],
    [noMovementRun, employee.username, "station scope without any current movement"],
    [publicRun, employee.username, "implicit public demo access"],
    [expiredRun, employee.username, "a retained run past its expiry"],
  ]) assert.notEqual(assignObserver(lab.databasePath, runId!, username).status, 0, `Observer assignment must reject ${reason}.`);
  assert.equal(identityCommand(lab.databasePath, "disable").status, 0);
  assert.notEqual(assignObserver(lab.databasePath, allowedRun).status, 0, "Disabled named actors cannot be assigned.");
  assert.equal(identityCommand(lab.databasePath, "enable").status, 0);
  assert.equal(assignObserver(lab.databasePath, allowedRun).status, 0);
  base = await lab.start({ now: () => wall, productPlatform: { configurationPath } });
  operator = await LabClient.create(base); operator.cookie = savedOperator.cookie; operator.csrf = savedOperator.csrf;
  const client = new ProductClient(base); assert.equal((await client.login()).status, 200);
  const boardPath = `${allowed.root}?runId=${allowedRun}&station=JFK&date=2026-10-04`;
  assert.equal((await client.request(boardPath)).status, 200);
  assert.deepEqual((await client.request(`${allowed.root}/runs`)).body.runs.map((value: any) => value.runId), [allowedRun]);
  assert.equal((await client.request(`${noRead.root}/runs`)).status, 403);
  assert.equal((await client.request(`${noGrant.root}/runs`)).status, 403);
  assert.deepEqual((await client.request(`${noMovement.root}/runs`)).body.runs, []);
  assert.equal((await client.request(`${noMovement.root}?runId=${allowedRun}&station=LHR`)).status, 403, "A run cannot cross workspaces.");
  assert.equal((await client.request(`${allowed.root}?runId=${expiredRun}&station=JFK`)).status, 403);
  assert.equal((await client.request(`/api/v1/app/workspaces/demo-workspace/station-board?runId=${publicRun}&station=JFK`)).status, 403);
  operator.runId = allowedRun; await operator.register();
  const reset = await operator.command("reset", { preset: "station-operations" }); assert.equal(reset.status, 200, JSON.stringify(reset.body));
  const replacement = reset.body.outcome.details.replacementRunId;
  assert.equal((await client.request(boardPath)).status, 409);
  assert.deepEqual((await client.request(`${allowed.root}/runs`)).body.runs, []);
  assert.equal((await client.request(`${allowed.root}?runId=${replacement}&station=JFK`)).status, 403, "A reset does not transfer the named observer membership.");
  const audit = await operator.request(`/platform/tenants/${allowed.tenantId}/audit`);
  assert.equal(audit.body.entries.filter((entry: any) => entry.action === "run.observer.assigned").length, 1, "Rejected offline assignments create no successful-assignment audit.");
  const grants = await operator.request(`${allowed.legacy}/grants`);
  const grant = grants.body.grants.find((value: any) => value.actorId === actorId);
  assert.deepEqual(grant.airlines, ["LAB"]); assert.deepEqual(grant.stations, ["JFK"]); assert.deepEqual(grant.capabilities, ["flight.read"]);
  await lab.stop();
  assert.notEqual(assignObserver(lab.databasePath, allowedRun).status, 0, "The offline command cannot reopen a replaced run.");
  assert.equal(assignObserver(lab.databasePath, replacement).status, 0, "The replacement requires a separate explicit assignment.");
});
