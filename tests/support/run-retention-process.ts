import {replaceOwnedPending} from './work-ledger-storage.js';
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
  // Build real accepted output originals before modeling their retained location.
  const terminalWork = new Map<string, ReturnType<typeof lab.authority.pending>[number]>();
  for (const client of [expired, scenario, protectedRun]) {
    await client.register();await client.seat("pax-001-leg-102", "20A");await client.accept("pax-001-leg-102");
    const document=(await client.snapshot()).state.boardingDocuments.find(d=>d.passengerLegId==="pax-001-leg-102")!;
    assert.equal((await client.command("printDocument",{documentId:document.id,documentKind:"pass",deviceId:"lobby-pass-1"},{documentRevision:document.revision})).body.outcome.status,"committed");
    wall+=1000;let observed=await client.snapshot();for(let n=0;n<100&&observed.state.printJobs.find(j=>j.documentId===document.id)?.state==="pending";n++){await delay(10);observed=await client.snapshot();}
    assert.equal(observed.state.printJobs.find(j=>j.documentId===document.id)?.state,"succeeded");
    const work=lab.authority.pending(client.runId).find(w=>w.kind==="print")!;assert.equal(work.status,"done");terminalWork.set(client.runId,work);
  }
  await unresolved.register();await unresolved.seat("pax-001-leg-102","20A");await unresolved.accept("pax-001-leg-102");
  const document=(await unresolved.snapshot()).state.boardingDocuments.find(d=>d.passengerLegId==="pax-001-leg-102")!;
  assert.equal((await unresolved.command("printDocument",{documentId:document.id,documentKind:"pass",deviceId:"lobby-pass-1"},{documentRevision:document.revision})).body.outcome.status,"committed");
  const unresolvedWork=lab.authority.pending(unresolved.runId).find(w=>w.kind==="print")!;assert.equal(unresolvedWork.status,"pending");
  for (const client of [expired, scenario, protectedRun]) {
    const id = client.runId,work=terminalWork.get(id)!;
    replaceOwnedPending(lab.store.db,id,JSON.stringify(lab.authority.pending(id).filter(w=>w.id!==work.id)));
    lab.store.run("INSERT INTO historical_work VALUES(?,?,?,?)",id,work.id,"leg-102-20261004",JSON.stringify(work));
    lab.store.run("INSERT INTO generation_work_execution VALUES(?,?,?)", id, "work", "{}");
    lab.store.run("INSERT INTO generation_progress VALUES(?,?,?,?,?,?,?,?)", id, "{}", 1, 0, null, null, null, null);
    lab.store.run("INSERT INTO generation_legs VALUES(?,?,?,?,?)", id, "schedule", "flight", 1, "{}");
    lab.store.run("INSERT INTO generation_locators VALUES(?,?,?)", id, "ABCDEF", "reservation");
    lab.store.run("INSERT INTO generation_baggage VALUES(?,?,?,?)", id, "passenger", "plate", "{}");
    lab.store.run("INSERT INTO flight_movement_programs VALUES(?,?,?,?)", id, "flight", "ltm-movement-v1", "{}");
    lab.store.run("INSERT INTO flight_archives VALUES(?,?,?,?,?,?)", id, "flight", wall - 31 * 86400000, wall - 1, "{}", "digest");
    lab.store.run("INSERT INTO archived_entities VALUES(?,?,?,?)", id, "flights", "flight", "flight");
    lab.store.run("INSERT INTO archived_typed_entities VALUES(?,?,?,?)", id, "flight", "flight", "flight");
  }
  lab.store.run("INSERT INTO flight_archives VALUES(?,?,?,?,?,?)", cold.runId, "flight", wall, wall + 30 * 86400000, "{}", "digest");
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
  replaceOwnedPending(lab.store.db,unresolved.runId,JSON.stringify(lab.authority.pending(unresolved.runId).filter(w=>w.id!==unresolvedWork.id)));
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
