import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { harness } from "../api/helpers.js";

let wall = Date.now();
const lab = await harness({ now: () => wall, schedulerIntervalMs: 20 });
try {
  const expired = await lab.client(); await expired.staff(); await expired.createRun("normal", "staff"); await expired.register();
  const retained = await lab.client(); await retained.staff(); await retained.createRun("normal", "staff"); await retained.register();
  const receipt = await retained.seat("pax-001-leg-102", "20A"); assert.equal(receipt.status, 200);
  const scenario = await lab.client(); await scenario.staff(); await scenario.createRun("normal", "staff");
  const protectedRun = await lab.client(); await protectedRun.staff(); await protectedRun.createRun("normal", "staff");
  const cold = await lab.client(); await cold.staff(); await cold.createRun("normal", "staff");
  const unresolved = await lab.client(); unresolved.cookie = expired.cookie; unresolved.csrf = expired.csrf; await unresolved.createRun("normal", "staff");
  // Retained-data setup models old native tables. The real service timer owns deletion.
  for (const client of [expired, scenario, protectedRun]) {
    const id = client.runId;
    lab.store.run("INSERT INTO accepted_work_dependencies VALUES(?,?,?,?,?)", id, "accepted", "actor", "operation", "{}");
    lab.store.run("INSERT INTO historical_work VALUES(?,?,?,?)", id, "accepted", "flight", JSON.stringify({ id: "accepted", status: "done" }));
    lab.store.run("INSERT INTO generation_work_execution VALUES(?,?,?)", id, "work", "{}");
    lab.store.run("INSERT INTO generation_progress VALUES(?,?,?,?,?,?,?,?)", id, "{}", 1, 0, null, null, null, null);
    lab.store.run("INSERT INTO generation_legs VALUES(?,?,?,?,?)", id, "schedule", "flight", 1, "{}");
    lab.store.run("INSERT INTO generation_locators VALUES(?,?,?)", id, "ABCDEF", "reservation");
    lab.store.run("INSERT INTO generation_baggage VALUES(?,?,?,?)", id, "passenger", "plate", "{}");
    lab.store.run("INSERT INTO flight_movement_programs VALUES(?,?,?,?)", id, "flight", "ltm-movement-v1", "{}");
    lab.store.run("INSERT INTO historical_work VALUES(?,?,?,?)", id, "terminal", "flight", "{}");
    lab.store.run("INSERT INTO flight_archives VALUES(?,?,?,?,?,?)", id, "flight", wall - 31 * 86400000, wall - 1, "{}", "digest");
    lab.store.run("INSERT INTO archived_entities VALUES(?,?,?,?)", id, "flights", "flight", "flight");
    lab.store.run("INSERT INTO archived_typed_entities VALUES(?,?,?,?)", id, "flight", "flight", "flight");
  }
  lab.store.run("INSERT INTO flight_archives VALUES(?,?,?,?,?,?)", cold.runId, "flight", wall, wall + 30 * 86400000, "{}", "digest");
  lab.store.run("INSERT INTO accepted_work_dependencies VALUES(?,?,?,?,?)", unresolved.runId, "accepted", "actor", "operation", "{}");
  lab.store.run("UPDATE runs SET pending=? WHERE id=?", JSON.stringify([{ id: "accepted", status: "blocked" }]), unresolved.runId);
  for (const [client, lifecycle] of [[scenario, "scenario"], [protectedRun, "autonomous"]] as const) {
    const scope = lab.store.get("SELECT tenant_id,workspace_id FROM run_scopes WHERE run_id=?", client.runId)!;
    lab.store.run("INSERT INTO operational_workspaces SELECT ?,tenant_id,name,mode,airlines,stations,created FROM operational_workspaces WHERE id=?", client.runId, scope.workspace_id);
    lab.store.run("INSERT INTO synthetic_environments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", client.runId, scope.tenant_id, client.runId, "Retained fixture", lifecycle, "DM", "fixture", 1, "2026-10-04T12:00:00.000Z", lifecycle === "autonomous" ? client.runId : null, 1, "paused", 0, wall);
    lab.store.run("INSERT INTO environment_bindings VALUES(?,?,?,?)", client.runId, 1, client.runId, wall);
    lab.store.run("INSERT INTO environment_lifecycle_policy VALUES(?,?,?,?,?,?,?,?)", client.runId, client.runId, 1, 1, null, null, null, wall);
  }
  for (const client of [expired, scenario, protectedRun, cold, unresolved]) lab.store.run("UPDATE runs SET status='expired',retained_until=? WHERE id=?", wall - 1, client.runId);
  const deadline = Date.now() + 3000;
  while (lab.store.get("SELECT id FROM runs WHERE id=?", expired.runId) && Date.now() < deadline) await delay(20);
  assert.equal((await fetch(lab.base + "/health/live")).status, 200);
  for (const client of [expired, scenario]) {
    assert.equal(lab.store.get("SELECT id FROM runs WHERE id=?", client.runId), undefined);
    assert.equal((await client.request(`/runs/${client.runId}/snapshot`)).status, 404);
  }
  assert.ok(lab.store.get("SELECT id FROM runs WHERE id=?", protectedRun.runId));
  assert.ok(lab.store.get("SELECT run_id FROM accepted_work_dependencies WHERE run_id=?", protectedRun.runId));
  assert.ok(lab.store.get("SELECT id FROM runs WHERE id=?", cold.runId), "Future cold history retains the entire execution.");
  assert.ok(lab.store.get("SELECT id FROM runs WHERE id=?", unresolved.runId), "Accepted unresolved work retains its original recovery fence.");
  lab.store.run("UPDATE runs SET pending='[]' WHERE id=?", unresolved.runId);
  assert.deepEqual((await retained.request(`/runs/${retained.runId}/operations/${receipt.body.operationId}`)).body, receipt.body);
  assert.equal((await retained.snapshot()).state.passengerLegs.find(p => p.id === "pax-001-leg-102")!.seat, "20A");
  assert.deepEqual(lab.store.all("PRAGMA foreign_key_check"), []);
  // A bounded history fence ends only after its declared interval. Unresolved
  // work remains protected independently, even beyond that interval.
  wall += 30 * 86400000 + 1;
  const historyDeadline = Date.now() + 3000;
  while (lab.store.get("SELECT id FROM runs WHERE id=?", cold.runId) && Date.now() < historyDeadline) await delay(20);
  assert.equal(lab.store.get("SELECT id FROM runs WHERE id=?", cold.runId), undefined);
  assert.ok(lab.store.get("SELECT id FROM runs WHERE id=?", unresolved.runId), "Missing accepted-work state does not establish a terminal outcome.");
  assert.ok(lab.store.get("SELECT id FROM runs WHERE id=?", protectedRun.runId));
  assert.equal((await fetch(lab.base + "/health/live")).status, 200);
  console.log("retention graph verified");
} finally { await lab.dispose(); }
