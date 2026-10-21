import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { ltmEnvironmentFixture, operationsPath } from "../support/ltm-environment-fixture.js";
import { recoveryProcess } from "../support/ltm-recovery-process.js";
import { ProductClient } from "../support/product-identity.js";
import { DatabaseSync, backup } from "node:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { identityCommand } from "../support/product-identity.js";
import { existsSync, readFileSync } from "node:fs";
import { materializeLegacyOperationalFixture } from "../support/legacy-operational-fixture.js";
import { once } from "node:events";
import { originalRunResultSchema, environmentRestoreResumeReceiptSchema, type AdministrationModelIntent } from "@airline/contracts";
async function administrationChange(fixture: Awaited<ReturnType<typeof ltmEnvironmentFixture>>, intent: AdministrationModelIntent) {
  const admin = await fixture.client("administrator"),
    root = operationsPath + "/platform/agent-tasks";
  fixture.model.enqueue({
    intents: [intent]
  });
  const planned = await admin.client.request(root, {
    requestId: randomUUID(),
    installationId: fixture.installationId,
    goal: "Apply this exact LTM recovery test configuration change."
  }, {
    headers: admin.headers
  });
  assert.equal(planned.status, 201, JSON.stringify(planned.body));
  const approved = await admin.client.request(`${root}/${planned.body.id}/approve`, {
    requestId: randomUUID(),
    expectedRevision: planned.body.revision,
    planDigest: planned.body.planDigest
  }, {
    headers: admin.headers
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const executed = await admin.client.request(`${root}/${planned.body.id}/execute`, {
    expectedRevision: approved.body.revision,
    planDigest: planned.body.planDigest,
    secrets: []
  }, {
    headers: admin.headers
  });
  assert.equal(executed.status, 200, JSON.stringify(executed.body));
  for (let attempt = 0; attempt < 100; attempt++) {
    const current = await admin.client.request(`${root}/${planned.body.id}`);
    assert.equal(current.status, 200);
    if (["completed", "blocked"].includes(current.body.status)) return current.body;
    await delay(10);
  }
  throw Error("Exact approved Administration task did not finish.");
}
import { setTimeout as delay } from "node:timers/promises";
function workTable(db: DatabaseSync): "run_work" | "run_work_read" {
  const format=db.prepare("SELECT value FROM metadata WHERE key='schema'").get()?.value;
  return format === "6" || format === "7" ? "run_work_read" : "run_work";
}
function pendingRaw(db:DatabaseSync,runId:string):string {
  const rows=db.prepare(`SELECT ordinal,value FROM ${workTable(db)} WHERE run_id=? ORDER BY ordinal`).all(runId),parent=db.prepare("SELECT work_count FROM runs WHERE id=?").get(runId)!;
  assert.equal(rows.length,parent.work_count);rows.forEach((row,index)=>{assert.equal(row.ordinal,index);assert.equal(typeof row.value,"string");JSON.parse(String(row.value));});return "["+rows.map(row=>String(row.value)).join(",")+"]";
}
function committed(databasePath: string, runId: string) {
  const db = new DatabaseSync(databasePath, {
    readOnly: true
  });
  try {
    const run = db.prepare(`SELECT clock,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM ${workTable(db)} WHERE run_id=runs.id ORDER BY ordinal)) AS pending,status,sequence FROM runs WHERE id=?`).get(runId)!;
    return {
      status: String(run.status),
      sequence: Number(run.sequence),
      clock: JSON.parse(String(run.clock)),
      state: JSON.parse(String(run.state)),
      pending: JSON.parse(pendingRaw(db,runId))
    };
  } finally {
    db.close();
  }
}
async function until(predicate: () => boolean) {
  const deadline = Date.now() + 15000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "A real scheduler wake must produce the committed result.");
    await delay(20);
  }
}
test("LTM Operations starts at one times speed without an employee and rejects accelerated controls", async t => {
  const fixture = await ltmEnvironmentFixture(t, {
    schedulerIntervalMs: 250
  });
  const actor = await fixture.client("facilitator");
  const environment = fixture.resources.workspaces.operations;
  const selected = await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
    headers: actor.headers
  });
  assert.equal(selected.status, 200, JSON.stringify(selected.body));
  const root = `${operationsPath}/lab/runs/${selected.body.runId}`;
  const snapshot = await actor.client.request(root + "/snapshot");
  assert.equal(snapshot.status, 200, JSON.stringify(snapshot.body));
  assert.equal(snapshot.body.clock.state, "running");
  assert.equal(snapshot.body.clock.speed, 1);
  const workstation = await actor.client.request(`${operationsPath}/runs/${selected.body.runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: actor.headers
  });
  assert.equal(workstation.status, 201, JSON.stringify(workstation.body));
  for (const [command, payload] of [["setSpeed", {
    speed: 4
  }], ["step", {}], ["advance", {
    flightLegId: "leg-102-20261004",
    milestone: "boarding-open"
  }]] as const) {
    const result = await actor.client.request(root + "/commands", {
      operationId: randomUUID(),
      workstationId: workstation.body.workstationId,
      command,
      expected: {},
      payload
    }, {
      headers: actor.headers
    });
    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.equal(result.body.error.code, "AUTONOMOUS_CLOCK_POLICY");
  }
});
test("first Operations restore resume rolls back initialization failure and retries after actual restart", {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await child?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false),
    operations = fixture.resources.workspaces.operations;
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const target = join(fixture.lab.directory, "first-init-fault.sqlite"),
    adminAccount = fixture.accounts.find(account => account.name === "administrator")!;
  const restored = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
    encoding: "utf8",
    input: JSON.stringify({
      actorId: adminAccount.actorId,
      accountRevision: 1,
      operatorVersion: 1,
      bindings: []
    })
  });
  assert.equal(restored.status, 0, restored.stderr);
  // A storage fault at the resume receipt INSERT follows graph/binding/clock creation.
  // It neither supplies a fabricated run nor changes retained authority/data.
  const wall = Date.now();
  child = await recoveryProcess(fixture.lab.directory, target, wall);
  await child.stop();
  const fault = new DatabaseSync(target);
  fault.exec("CREATE TRIGGER first_execution_fault BEFORE INSERT ON environment_restore_actions WHEN NEW.action='resume' BEGIN SELECT CASE WHEN EXISTS(SELECT 1 FROM environment_bindings b JOIN runs r ON r.id=b.run_id JOIN synthetic_environments e ON e.id=b.environment_id WHERE e.id=NEW.environment_id AND e.maintenance=0 AND b.generation=1 AND json_extract(r.clock,'$.state')='running' AND json_extract(r.clock,'$.speed')=1) THEN RAISE(ABORT,'controlled post-initialization receipt fault') ELSE RAISE(ABORT,'fault did not reach initialized execution') END; END;");
  fault.close();
  child = await recoveryProcess(fixture.lab.directory, target, wall);
  const witness = {
      restoreId: JSON.parse(restored.stdout).restoreId,
      runId: null,
      bindingGeneration: 0
    },
    root = `${operationsPath}/environments/${operations.environmentId}/restore`;
  const inspect = () => {
    const db = new DatabaseSync(target, {
      readOnly: true
    });
    try {
      return {
        environments: db.prepare("SELECT id,generation,current_run_id,maintenance FROM synthetic_environments ORDER BY id").all(),
        runs: db.prepare(`SELECT r.*,s.value AS state,i.value AS initial_state,(SELECT CASE WHEN count(*)=r.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM ${workTable(db)} WHERE run_id=r.id ORDER BY ordinal)) AS pending FROM runs r LEFT JOIN run_payloads s ON s.run_id=r.id AND s.kind='state' LEFT JOIN run_payloads i ON i.run_id=r.id AND i.kind='initial'`).all(),
        bindings: db.prepare("SELECT * FROM environment_bindings").all(),
        actions: db.prepare("SELECT action,request_id FROM environment_restore_actions ORDER BY request_id").all(),
        scopes: db.prepare("SELECT * FROM run_scopes ORDER BY run_id").all(),
        policies: db.prepare("SELECT * FROM environment_lifecycle_policy ORDER BY run_id").all(),
        issuances: db.prepare("SELECT * FROM scanner_issuances ORDER BY reference").all(),
        receipts: db.prepare("SELECT * FROM receipts ORDER BY run_id,actor_id,operation_id").all()
      };
    } finally {
      db.close();
    }
  };
  const admin = new ProductClient(child.base);
  assert.equal((await admin.login("ltm.administrator")).status, 200);
  const headers = {
    "X-CSRF-Token": (await admin.session()).body.csrfToken
  };
  const verified = await admin.request(root + "/verify", {
    requestId: randomUUID(),
    ...witness
  }, {
    headers
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const resume = {
      requestId: randomUUID(),
      ...witness,
      verificationId: verified.body.verificationId
    },
    before = inspect();
  const failed = await admin.request(root + "/resume", resume, {
    headers
  });
  assert.equal(failed.status, 500, JSON.stringify(failed.body));
  assert.deepEqual(inspect(), before);
  const repeatedFailure = await admin.request(root + "/resume", resume, {
    headers
  });
  assert.equal(repeatedFailure.status, 500);
  assert.deepEqual(inspect(), before);
  assert.match(child.output(), /controlled post-initialization receipt fault/);
  assert.doesNotMatch(child.output(), /fault did not reach initialized execution/);
  await child.stop("SIGKILL");
  child = await recoveryProcess(fixture.lab.directory, target, wall + 86400000);
  assert.deepEqual(inspect(), before);
  await child.stop();
  const repaired = new DatabaseSync(target);
  repaired.exec("DROP TRIGGER first_execution_fault");
  repaired.close();
  child = await recoveryProcess(fixture.lab.directory, target, wall + 86400000);
  const retry = new ProductClient(child.base);
  assert.equal((await retry.login("ltm.administrator")).status, 200);
  const retryHeaders = {
    "X-CSRF-Token": (await retry.session()).body.csrfToken
  };
  const resumed = await retry.request(root + "/resume", resume, {
    headers: retryHeaders
  });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  const receipt = environmentRestoreResumeReceiptSchema.parse(resumed.body);
  assert.ok(receipt.initializedExecution);
  const after = inspect();
  assert.equal(after.runs.length, 1);
  assert.equal(after.bindings.length, 1);
  assert.equal(after.bindings[0].environment_id, operations.environmentId);
  assert.equal(after.actions.filter(row => row.action === "resume").length, 1);
  for (const environment of after.environments) if (environment.id !== operations.environmentId) {
    assert.equal(environment.generation, 0);
    assert.equal(environment.current_run_id, null);
    assert.equal(environment.maintenance, 1);
  }
  const original = await retry.request(root + "/resume", resume, {
    headers: retryHeaders
  });
  assert.equal(original.status, 200);
  assert.deepEqual(original.body, resumed.body);
  assert.deepEqual(inspect(), after);
});
test("all expired retained Scenarios use an exact runless positive generation restore witness", {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await child?.stop();
  });
  const wall = Date.now(),
    fixture = await ltmEnvironmentFixture(t, {}, false, false, async lab => {
      assert.equal(identityCommand(lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
      child = await recoveryProcess(lab.directory, lab.databasePath, wall);
      return child.base;
    });
  const scenario = fixture.resources.workspaces.scenarios,
    operations = fixture.resources.workspaces.operations,
    facilitator = await fixture.client("facilitator");
  const selected = await facilitator.client.request(`${operationsPath}/environments/${operations.environmentId}/select`, {}, {
    headers: facilitator.headers
  });
  assert.equal(selected.status, 200);
  const station = await facilitator.client.request(`${operationsPath}/runs/${selected.body.runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: facilitator.headers
  });
  assert.equal(station.status, 201);
  assert.equal((await facilitator.client.request(`${operationsPath}/lab/runs/${selected.body.runId}/commands`, {
    operationId: randomUUID(),
    workstationId: station.body.workstationId,
    command: "pause",
    expected: {},
    payload: {}
  }, {
    headers: facilitator.headers
  })).status, 200);
  const created = await facilitator.client.request(operationsPath + "/lab/runs", {
    workspaceId: scenario.workspaceId,
    kind: "staff",
    preset: "empty-lab"
  }, {
    headers: facilitator.headers
  });
  assert.equal(created.status, 201);
  await child!.wall(wall + 8 * 86400000);
  await until(() => {
    const db = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    });
    try {
      return db.prepare("SELECT status FROM runs WHERE id=?").get(created.body.runId)?.status === "expired";
    } finally {
      db.close();
    }
  });
  child!.child.kill("SIGSTOP");
  const frozen = join(fixture.lab.directory, "expired-backup.sqlite"),
    source = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    });
  assert.equal(source.prepare("SELECT status FROM runs WHERE id=?").get(created.body.runId)?.status, "expired");
  await backup(source, frozen);
  source.close();
  await child!.stop("SIGKILL");
  const db = new DatabaseSync(frozen, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  assert.equal(bindings.length, 2);
  const target = join(fixture.lab.directory, "expired-restore.sqlite"),
    account = fixture.accounts.find(account => account.name === "administrator")!,
    restored = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", frozen, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: account.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restored.status, 0, restored.stderr);
  child = await recoveryProcess(fixture.lab.directory, target, wall + 8 * 86400000, undefined, { flagReadBarrier: { key: "ui.home", actorId: account.actorId } });
  const admin = new ProductClient(child.base);
  assert.equal((await admin.login("ltm.administrator")).status, 200);
  const headers = {
      "X-CSRF-Token": (await admin.session()).body.csrfToken
    },
    root = `${operationsPath}/environments/${scenario.environmentId}/restore`,
    scope = {
      restoreId: JSON.parse(restored.stdout).restoreId,
      runId: null,
      bindingGeneration: 1
    };
  const before = committed(target, created.body.runId);
  assert.equal(before.status, "expired");
  await delay(550);
  assert.deepEqual(committed(target, created.body.runId), before);
  assert.equal((await admin.request(root + "/verify", {
    requestId: randomUUID(),
    ...scope,
    bindingGeneration: 0
  }, {
    headers
  })).status, 409);
  assert.equal((await admin.request(root + "/verify", {
    requestId: randomUUID(),
    ...scope,
    runId: created.body.runId
  }, {
    headers
  })).status, 409);
  const verified = await admin.request(root + "/verify", {
    requestId: randomUUID(),
    ...scope
  }, {
    headers
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.deepEqual(committed(target, created.body.runId), before);
  const resume = {
      requestId: randomUUID(),
      ...scope,
      verificationId: verified.body.verificationId
    };
  // Admit the list while maintenance still retains the expired execution.
  // Resuming first allows the real purge timer to finish before list admission.
  const pendingEnvironmentList = admin.request(operationsPath + "/environments");
  const admission = await child.flagReadStarted();
  assert.equal(admission.key, "ui.home"); assert.equal(admission.actorId, account.actorId);
  const beforeResumeList = await admin.request(operationsPath + "/environments");
  assert.equal(beforeResumeList.status, 200, JSON.stringify(beforeResumeList.body));
  const beforeResumeScenario = beforeResumeList.body.environments.find((value: any) => value.id === scenario.environmentId);
  assert.equal(beforeResumeScenario.maintenance, true);
  assert.deepEqual(beforeResumeScenario.executions, [{ runId: created.body.runId, bindingGeneration: 1, status: "expired" }]);
  const resumed = await admin.request(root + "/resume", resume, { headers });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  environmentRestoreResumeReceiptSchema.parse(resumed.body);
  assert.equal(resumed.body.simulationTime, null);
  const freshLists: { status: number; body: unknown }[] = [];
  const deadline = Date.now() + 15_000;
  try {
    for (;;) {
      const fresh = await admin.request(operationsPath + "/environments");
      freshLists.push({ status: fresh.status, body: fresh.body });
      if (fresh.status === 409) {
        assert.equal(fresh.body.error.code, "VIEW_REPLACEMENT_REQUIRED", JSON.stringify(fresh.body));
        assert.equal(fresh.body.environments, undefined, "Rejected replacement cannot disclose an environment view.");
      } else {
        assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
        if (fresh.body.environments.find((value: any) => value.id === scenario.environmentId)?.executions.length === 0) break;
      }
      assert.ok(Date.now() < deadline, "Public current environment collection must observe the eligible expired Scenario purge.");
      await delay(20);
    }
  } finally {
    t.diagnostic(JSON.stringify({ probe: "runless-restore-fresh-read-replacements", admission, beforeResumeList, resumed, freshLists }));
    child.releaseFlagRead();
  }
  const environmentList = await pendingEnvironmentList;
  t.diagnostic(JSON.stringify({ probe: "runless-restore-real-await-and-public-purge", admission, beforeResumeList, resumed, freshLists, held: { status: environmentList.status, body: environmentList.body } }));
  t.diagnostic(JSON.stringify({ probe: "runless-restore-current-environment-list", status: environmentList.status, body: environmentList.body }));
  assert.equal(environmentList.status, 409, JSON.stringify(environmentList.body));
  assert.equal(environmentList.body.error.code, "VIEW_REPLACEMENT_REQUIRED");
  const currentEnvironmentList = await admin.request(operationsPath + "/environments");
  t.diagnostic(JSON.stringify({ probe: "runless-restore-current-list-after-replacement", status: currentEnvironmentList.status, body: currentEnvironmentList.body }));
  assert.equal(currentEnvironmentList.status, 200, JSON.stringify(currentEnvironmentList.body));
  const current = currentEnvironmentList.body.environments;
  const scenarioCurrent = current.find((value: any) => value.id === scenario.environmentId);
  assert.equal(scenarioCurrent.generation, 1);
  assert.equal(scenarioCurrent.currentRunId, null);
  assert.ok(scenarioCurrent.executions.every((execution: any) => execution.status === "expired"));
  assert.deepEqual(current.find((value: any) => value.id === operations.environmentId), beforeResumeList.body.environments.find((value: any) => value.id === operations.environmentId));
  assert.equal(current.find((value: any) => value.id === operations.environmentId).maintenance, true);
  const employee = new ProductClient(child.base);
  assert.equal((await employee.login("ltm.facilitator")).status, 200);
  const employeeHeaders = {
      "X-CSRF-Token": (await employee.session()).body.csrfToken
    },
    next = await employee.request(operationsPath + "/lab/runs", {
      workspaceId: scenario.workspaceId,
      kind: "staff",
      preset: "empty-lab"
    }, {
      headers: employeeHeaders
    });
  assert.equal(next.status, 201, JSON.stringify(next.body));
  const newRun = committed(target, next.body.runId),
    original = await admin.request(root + "/resume", resume, {
      headers
    });
  assert.equal(original.status, 200);
  assert.deepEqual(original.body, resumed.body);
  assert.deepEqual(committed(target, next.body.runId), newRun);
  const retained = new DatabaseSync(target, {
    readOnly: true
  });
  assert.equal(retained.prepare("SELECT generation FROM synthetic_environments WHERE id=?").get(scenario.environmentId)?.generation, 2);
  retained.close();
});
test("SIGKILL after backup copy cannot publish an unmarked restore and retry publishes maintenance", {
  timeout: 45000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t);
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const db = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  const input = JSON.stringify({
      actorId: fixture.accounts.find(row => row.name === "administrator")!.actorId,
      accountRevision: 1,
      operatorVersion: 1,
      bindings
    }),
    target = join(fixture.lab.directory, "interrupted-restore.sqlite"),
    barrier = join(fixture.lab.directory, "restore-copy-checkpoint.json");
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "test",
      OPS_LTM_RESTORE_TEST_BARRIERS: "1",
      OPS_LTM_RESTORE_TEST_BARRIER_FILE: barrier
    }
  });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  });
  child.stdin!.end(input);
  let output = "";
  child.stderr!.on("data", chunk => {
    output += String(chunk);
  });
  await until(() => {
    assert.equal(child.exitCode, null, output);
    return existsSync(barrier);
  });
  assert.equal(existsSync(target), false, "A copied unmarked database must remain private and unpublished.");
  const exit = once(child, "exit");
  child.kill("SIGKILL");
  const [code, signal] = await exit;
  assert.equal(code, null);
  assert.equal(signal, "SIGKILL");
  assert.equal(existsSync(target), false);
  const retried = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
    encoding: "utf8",
    input
  });
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(JSON.parse(retried.stdout).maintenance, true);
  const restored = new DatabaseSync(target, {
    readOnly: true
  });
  try {
    assert.equal(restored.prepare("SELECT COUNT(*) AS total FROM synthetic_environments WHERE maintenance=0").get()?.total, 0);
    assert.equal(restored.prepare("SELECT COUNT(*) AS total FROM environment_restore_markers").get()?.total, 2);
  } finally {
    restored.close();
  }
  t.diagnostic(JSON.stringify({
    actualSignal: "SIGKILL",
    phase: "copied-before-marker",
    targetPublishedBeforeMarker: false,
    retryPublishedMaintenance: true
  }));
});
test("health rejects retired shared bindings and current authority withdrawal while an old admitted read stays fenced", async t => {
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    environment = fixture.resources.workspaces.operations;
  const selected = await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
    headers: actor.headers
  });
  const path = `${operationsPath}/environments/${environment.environmentId}/health?runId=${selected.body.runId}`;
  const held = fixture.hold(actor.actorId),
    pending = actor.client.request(path);
  await held.started;
  assert.equal((await administrationChange(fixture, {
    kind: "environment-participation",
    workspace: environment.workspaceId,
    account: "ltm.facilitator",
    role: "facilitator",
    revoked: true
  })).status, "completed");
  held.release();
  const denied = await pending;
  assert.equal(denied.status, 403);
  assert.equal("clock" in denied.body, false);
  assert.equal((await administrationChange(fixture, {
    kind: "environment-participation",
    workspace: environment.workspaceId,
    account: "ltm.facilitator",
    role: "facilitator",
    revoked: false
  })).status, "completed");
  assert.equal((await actor.client.request(path)).status, 200);
  assert.equal((await administrationChange(fixture, {
    kind: "assign-grant",
    workspace: environment.workspaceId,
    account: "ltm.facilitator",
    role: "facilitator",
    airlines: ["LTM"],
    stations: ["BOS"]
  })).status, "completed");
  const narrowed = await actor.client.request(path);
  assert.equal(narrowed.status, 403);
  assert.equal(narrowed.body.error.code, "OPERATIONAL_SCOPE_REQUIRED");
  assert.equal("observedFlights" in narrowed.body, false);
  assert.equal((await administrationChange(fixture, {
    kind: "assign-grant",
    workspace: environment.workspaceId,
    account: "ltm.facilitator",
    role: "facilitator",
    airlines: ["LTM"],
    stations: ["JFK", "BOS", "ORD", "ATL"]
  })).status, "completed");
  assert.equal((await administrationChange(fixture, {
    kind: "replace-environment",
    workspace: environment.workspaceId
  })).status, "completed");
  const stale = await actor.client.request(path);
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.error.code, "ENVIRONMENT_EXECUTION_REPLACED");
});
test("online backup preserves pending device original through actual crash and maintenance until exact resume once", {
  timeout: 45000
}, async t => {
  let source: Awaited<ReturnType<typeof recoveryProcess>> | undefined, restored: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await source?.stop();
    await restored?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    environmentId = fixture.resources.workspaces.operations.environmentId;
  const selected = await actor.client.request(`${operationsPath}/environments/${environmentId}/select`, {}, {
      headers: actor.headers
    }),
    runId = selected.body.runId,
    root = `${operationsPath}/runs/${runId}`;
  const workstation = await actor.client.request(root + "/workstations", {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: actor.headers
  });
  assert.equal(workstation.status, 201);
  const pause = {
    operationId: randomUUID(),
    workstationId: workstation.body.workstationId,
    command: "pause",
    expected: {},
    payload: {}
  };
  assert.equal((await actor.client.request(`${operationsPath}/lab/runs/${runId}/commands`, pause, {
    headers: actor.headers
  })).status, 200);
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const wall = Date.now();
  source = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  actor.client.base = source.base;
  const snapshot = await actor.client.request(root + "/snapshot"),
    document = snapshot.body.state.boardingDocuments.find((row: any) => !snapshot.body.state.passengerLegs.find((leg: any) => leg.id === row.passengerLegId)?.boarded);
  assert.ok(document, "A real retained issued pass is required for the pending physical job.");
  const print = {
    operationId: randomUUID(),
    workstationId: workstation.body.workstationId,
    command: "printDocument",
    expected: {
      documentRevision: document.revision
    },
    payload: {
      documentId: document.id,
      documentKind: "pass",
      deviceId: "lobby-pass-1"
    }
  };
  const accepted = await actor.client.request(root + "/commands", print, {
    headers: actor.headers
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  const job = accepted.body.changes.updates.find((row: any) => row.collection === "printJobs").entity;
  assert.equal(job.state, "pending");
  const backup = join(fixture.lab.directory, "online-backup.sqlite"),
    backed = spawnSync(process.execPath, ["--import", "tsx", "scripts/backup.ts", backup], {
      encoding: "utf8",
      env: {
        ...process.env,
        OPS_DATABASE_PATH: fixture.lab.databasePath
      }
    });
  assert.equal(backed.status, 0, backed.stderr);
  assert.ok(existsSync(backup));
  const frozen = committed(backup, runId),
    db = new DatabaseSync(backup, {
      readOnly: true
    });
  const bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  assert.equal(frozen.state.printJobs.find((row: any) => row.id === job.id).state, "pending");
  await source.stop("SIGKILL");
  source = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  actor.client.base = source.base;
  const recovered = await actor.client.request(`${operationsPath}/originals/runs/${runId}/operations/${print.operationId}`);
  assert.equal(recovered.status, 200);
  assert.deepEqual(recovered.body.envelope, print);
  assert.deepEqual(recovered.body.receipt, accepted.body);
  await source.wall(wall + 501);
  await until(() => committed(fixture.lab.databasePath, runId).state.printJobs.find((row: any) => row.id === job.id)?.state === "succeeded");
  const sourceFinished = committed(fixture.lab.databasePath, runId);
  assert.equal(sourceFinished.clock.simulationTime, frozen.clock.simulationTime);
  assert.equal(sourceFinished.state.boardingDocuments.filter((row: any) => row.id === document.id).length, 1);
  await source.stop();
  const target = join(fixture.lab.directory, "restored-device.sqlite"),
    administrator = fixture.accounts.find(row => row.name === "administrator")!,
    manifest = {
      actorId: administrator.actorId,
      accountRevision: 1,
      operatorVersion: 1,
      bindings
    };
  const restore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", backup, target], {
    encoding: "utf8",
    input: JSON.stringify(manifest)
  });
  assert.equal(restore.status, 0, restore.stderr);
  restored = await recoveryProcess(fixture.lab.directory, target, wall + 1000);
  const current = new ProductClient(restored.base);
  assert.equal((await current.login("ltm.facilitator")).status, 200);
  const headers = {
    "X-CSRF-Token": (await current.session()).body.csrfToken
  };
  await delay(500);
  const maintenance = committed(target, runId);
  assert.deepEqual(maintenance.pending, frozen.pending);
  assert.equal(maintenance.state.printJobs.find((row: any) => row.id === job.id).state, "pending");
  const retained = await current.request(`${operationsPath}/originals/runs/${runId}/operations/${print.operationId}`);
  assert.equal(retained.status, 200);
  assert.deepEqual(retained.body.receipt, accepted.body);
  assert.equal((await current.request(root + "/commands", {
    ...print,
    operationId: randomUUID(),
    command: "reprintDocument"
  }, {
    headers
  })).body.error.code, "ENVIRONMENT_MAINTENANCE");
  await assert.rejects(recoveryProcess(fixture.lab.directory, target, wall + 1000), /Another authority process owns/);
  const blocked = identityCommand(target, "revoke-operator", undefined, "ltm.administrator");
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /Another authority process owns/);
  assert.deepEqual(committed(target, runId).pending, maintenance.pending);
  assert.equal((await current.login("ltm.administrator")).status, 200);
  const adminHeaders = {
      "X-CSRF-Token": (await current.session()).body.csrfToken
    },
    scope = {
      restoreId: JSON.parse(restore.stdout).restoreId,
      runId,
      bindingGeneration: selected.body.bindingGeneration
    };
  const verified = await current.request(`${operationsPath}/environments/${environmentId}/restore/verify`, {
    requestId: randomUUID(),
    ...scope
  }, {
    headers: adminHeaders
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const resumed = await current.request(`${operationsPath}/environments/${environmentId}/restore/resume`, {
    requestId: randomUUID(),
    ...scope,
    verificationId: verified.body.verificationId
  }, {
    headers: adminHeaders
  });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  await until(() => committed(target, runId).state.printJobs.find((row: any) => row.id === job.id)?.state === "succeeded");
  const completed = committed(target, runId);
  assert.equal(completed.clock.simulationTime, frozen.clock.simulationTime);
  assert.equal(completed.state.boardingDocuments.filter((row: any) => row.id === document.id).length, 1);
  assert.equal(completed.state.printJobs.filter((row: any) => row.id === job.id && row.state === "succeeded").length, 1);
  t.diagnostic(JSON.stringify({
    mode: "controlled-Date-real-timers",
    actualCrash: "SIGKILL",
    runId,
    documentId: document.id,
    jobId: job.id,
    operationId: print.operationId,
    onlineBackup: true,
    maintenancePending: true,
    completedJobs: 1,
    secondWriterDenied: true
  }));
});
test("legacy2 backup migrates before publication and preserves pending original through two maintenance starts until exact resume", {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => { await child?.stop(); });
  const wall = Date.now(), fixture = await ltmEnvironmentFixture(t, {now: () => wall, schedulerIntervalMs: 100000}),
    actor = await fixture.client("facilitator"), environmentId = fixture.resources.workspaces.operations.environmentId;
  const selected = await actor.client.request(`${operationsPath}/environments/${environmentId}/select`, {}, {headers: actor.headers});
  assert.equal(selected.status, 200);
  const runId = selected.body.runId, root = `${operationsPath}/runs/${runId}`;
  const station = await actor.client.request(root + "/workstations", {mode: "lobby", station: "JFK"}, {headers: actor.headers});
  assert.equal(station.status, 201);
  const snapshot = await actor.client.request(root + "/snapshot"),
    document = snapshot.body.state.boardingDocuments.find((row: any) => !snapshot.body.state.passengerLegs.find((leg: any) => leg.id === row.passengerLegId)?.boarded);
  assert.ok(document);
  const envelope = {operationId: randomUUID(), workstationId: station.body.workstationId, command: "printDocument",
    expected: {documentRevision: document.revision}, payload: {documentId: document.id, documentKind: "pass", deviceId: "lobby-pass-1"}};
  const accepted = await actor.client.request(root + "/commands", envelope, {headers: actor.headers});
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  const jobId = "print-" + envelope.operationId;
  assert.equal(accepted.body.changes.updates.find((row: any) => row.collection === "printJobs").entity.state, "pending");
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);

  // This is a NEW normative legacy fixture from public facts, not a downgrade of the source.
  const legacy = join(fixture.lab.directory, "owned-legacy2.sqlite"), sealed = join(fixture.lab.directory, "legacy2-backup.sqlite");
  materializeLegacyOperationalFixture(fixture.lab.databasePath, legacy, "2");
  const backed = spawnSync(process.execPath, ["--import", "tsx", "scripts/backup.ts", sealed], {
    encoding: "utf8", env: {...process.env, OPS_DATABASE_PATH: legacy}
  });
  assert.equal(backed.status, 0, backed.stderr);
  const sealedDigest = () => createHash("sha256").update(readFileSync(sealed)).digest("hex"), beforeDigest = sealedDigest();
  const frozenDb = new DatabaseSync(sealed, {readOnly: true});
  let bindings, frozenRow;
  try {
    assert.equal(frozenDb.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value, "2");
    assert.equal(frozenDb.prepare("SELECT 1 FROM sqlite_master WHERE name='run_payloads'").get(), undefined);
    bindings = frozenDb.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
    frozenRow = frozenDb.prepare("SELECT clock,state,pending,sequence FROM runs WHERE id=?").get(runId)!;
  } finally { frozenDb.close(); }
  const frozen = {clock: JSON.parse(String(frozenRow.clock)), state: JSON.parse(String(frozenRow.state)), pending: JSON.parse(String(frozenRow.pending)), sequence: Number(frozenRow.sequence)},
    work = frozen.pending.find((row: any) => row.kind === "print" && row.payload.printJobId === jobId);
  assert.ok(work, "The backup must retain the exact accepted device dependency.");
  assert.equal(frozen.state.printJobs.find((row: any) => row.id === jobId).state, "pending");
  assert.equal(frozen.clock.state, "paused");
  const target = join(fixture.lab.directory, "legacy-restored.sqlite"), administrator = fixture.accounts.find(row => row.name === "administrator")!;
  const restored = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", sealed, target], {
    encoding: "utf8", input: JSON.stringify({actorId: administrator.actorId, accountRevision: 1, operatorVersion: 1, bindings})
  });
  assert.equal(restored.status, 0, restored.stderr);
  const marker = JSON.parse(restored.stdout), published = new DatabaseSync(target, {readOnly: true});
  try {
    assert.equal(published.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value, "7");
    assert.equal(published.prepare("SELECT restore_id FROM environment_restore_markers WHERE environment_id=?").get(environmentId)!.restore_id, marker.restoreId);
    assert.equal(published.prepare("SELECT maintenance FROM synthetic_environments WHERE id=?").get(environmentId)!.maintenance, 1);
    const imported = published.prepare("SELECT r.clock,r.sequence,s.value AS state FROM runs r JOIN run_payloads s ON s.run_id=r.id AND s.kind='state' WHERE r.id=?").get(runId)!;
    imported.pending=pendingRaw(published,runId);
    assert.deepEqual(imported, frozenRow, "Migration and marking precede publication without rewriting raw logical bytes.");
  } finally { published.close(); }
  assert.equal(sealedDigest(), beforeDigest);

  for (let startup = 1; startup <= 2; startup++) {
    child = await recoveryProcess(fixture.lab.directory, target, wall + 1000, undefined, {schedulerBarrier: true});
    assert.ok((await child.schedulerObserved()).cycleSequence > 0, "Observe a real scheduler turn, not merely the listening boundary.");
    actor.client.base = child.base;
    assert.equal((await actor.client.login("ltm.facilitator")).status, 200);
    const health = await actor.client.request(`${operationsPath}/environments/${environmentId}/health?runId=${runId}`);
    assert.equal(health.status, 200, JSON.stringify(health.body));
    assert.equal(health.body.maintenance.active, true);
    assert.equal(health.body.maintenance.restoreId, marker.restoreId);
    const visible = await actor.client.request(root + "/snapshot");
    assert.equal(visible.status, 200);
    assert.deepEqual(visible.body.state, frozen.state);
    assert.deepEqual(visible.body.clock, frozen.clock);
    assert.deepEqual(committed(target, runId), {...frozen, status: "active"});
    const original = await actor.client.request(`${operationsPath}/originals/runs/${runId}/operations/${envelope.operationId}`);
    assert.equal(original.status, 200);
    assert.deepEqual(original.body.envelope, envelope);
    assert.deepEqual(original.body.receipt, accepted.body);
    t.diagnostic(JSON.stringify({maintenanceStartup: startup, actualPid: child.ready.pid, schedulerObserved: true, pendingJob: true, originalRetained: true}));
    if (startup === 1) {
      await child.stop();
      assert.equal(child.child.exitCode, 0);
      assert.equal(child.child.signalCode, null);
      child = undefined;
    }
  }
  assert.ok(child);
  const current = new ProductClient(child.base);
  assert.equal((await current.login("ltm.administrator")).status, 200);
  const headers = {"X-CSRF-Token": (await current.session()).body.csrfToken},
    scope = {restoreId: marker.restoreId, runId, bindingGeneration: selected.body.bindingGeneration}, restoreRoot = `${operationsPath}/environments/${environmentId}/restore`;
  const verified = await current.request(restoreRoot + "/verify", {requestId: randomUUID(), ...scope}, {headers});
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const resumeEnvelope = {requestId: randomUUID(), ...scope, verificationId: verified.body.verificationId},
    resumed = await current.request(restoreRoot + "/resume", resumeEnvelope, {headers});
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  await until(() => committed(target, runId).state.printJobs.find((row: any) => row.id === jobId)?.state === "succeeded");
  const after = await actor.client.request(root + "/snapshot");
  assert.equal(after.status, 200);
  assert.equal(after.body.clock.state, "running");
  assert.equal(after.body.clock.simulationTime, frozen.clock.simulationTime);
  assert.equal(after.body.state.printJobs.filter((row: any) => row.id === jobId && row.state === "succeeded").length, 1);
  actor.headers["X-CSRF-Token"] = (await actor.client.session()).body.csrfToken;
  assert.deepEqual((await actor.client.request(root + "/commands", envelope, {headers: actor.headers})).body, accepted.body);
  assert.deepEqual((await current.request(restoreRoot + "/resume", resumeEnvelope, {headers})).body, resumed.body);
  await child.stop();
  assert.equal(child.child.exitCode, 0);
  assert.equal(child.child.signalCode, null);
  child = undefined;
  const finished = new DatabaseSync(target, {readOnly: true});
  try {
    const events = finished.prepare("SELECT event FROM journal WHERE run_id=? AND sequence>? ORDER BY sequence").all(runId, frozen.sequence).map(row => JSON.parse(String(row.event))),
      completion = events.find(row => row.operationId === work.operationId && row.changes.updates.some((update: any) => update.collection === "printJobs" && update.entity.id === jobId && update.entity.state === "succeeded")),
      activation = events.find(row => row.type === "clock.changed" && row.clock.state === "running");
    assert.ok(completion); assert.ok(activation);
    assert.equal(completion.clock.state, "paused");
    assert.equal(completion.simulationTime, frozen.clock.simulationTime);
    assert.ok(completion.sequence < activation.sequence, "Exact accepted output completes before autonomous activation.");
    assert.equal(finished.prepare("SELECT count(*) AS n FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?").get(runId, `internal:${work.id}:${work.attempt}`, work.operationId)!.n, 1);
  } finally { finished.close(); }
  assert.equal(sealedDigest(), beforeDigest, "The sealed legacy backup remains byte-identical after migration, both starts and resume.");
});
test("supported fresh-volume restore marks maintenance before recovery or due native work can dispatch", {
  timeout: 45000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    environmentId = fixture.resources.workspaces.operations.environmentId;
  const selected = await actor.client.request(`${operationsPath}/environments/${environmentId}/select`, {}, {
      headers: actor.headers
    }),
    runId = selected.body.runId;
  await fixture.lab.stop();
  const administrator = fixture.accounts.find(account => account.name === "administrator")!;
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const frozen = new DatabaseSync(fixture.lab.databasePath, {
    readOnly: true
  });
  const bindings = frozen.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  frozen.close();
  const target = join(fixture.lab.directory, "restored.sqlite"),
    restore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: administrator.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restore.status, 0, restore.stderr);
  const before = committed(target, runId),
    wall = Date.now(),
    restored = await recoveryProcess(fixture.lab.directory, target, wall);
  t.after(() => restored.stop());
  await restored.wall(wall + 86400000);
  await delay(750);
  const after = committed(target, runId);
  assert.equal(after.clock.simulationTime, before.clock.simulationTime);
  assert.deepEqual(after.pending, before.pending);
  assert.deepEqual(after.state, before.state);
  assert.equal(after.sequence, before.sequence, "Maintenance startup/read/scheduler makes no authoritative clock or work effect.");
  const client = new ProductClient(restored.base);
  assert.equal((await client.login("ltm.facilitator")).status, 200);
  const health = await client.request(`${operationsPath}/environments/${environmentId}/health?runId=${runId}`);
  assert.equal(health.status, 200, JSON.stringify(health.body));
  assert.equal(health.body.maintenance.active, true);
  assert.equal(health.body.maintenance.restoreId, JSON.parse(restore.stdout).restoreId);
  assert.equal((await client.login("ltm.administrator")).status, 200);
  const headers = {
      "X-CSRF-Token": (await client.session()).body.csrfToken
    },
    restoreId = JSON.parse(restore.stdout).restoreId;
  const scope = {
    restoreId,
    runId,
    bindingGeneration: selected.body.bindingGeneration
  };
  const premature = await client.request(`${operationsPath}/environments/${environmentId}/restore/resume`, {
    requestId: randomUUID(),
    ...scope,
    verificationId: randomUUID()
  }, {
    headers
  });
  assert.equal(premature.status, 409);
  const verification = {
    requestId: randomUUID(),
    ...scope
  };
  const verified = await client.request(`${operationsPath}/environments/${environmentId}/restore/verify`, verification, {
    headers
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.generation.availability, "unavailable");
  const resumedEnvelope = {
    requestId: randomUUID(),
    ...scope,
    verificationId: verified.body.verificationId
  };
  const resumed = await client.request(`${operationsPath}/environments/${environmentId}/restore/resume`, resumedEnvelope, {
    headers
  });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  assert.equal(resumed.body.status, "resumed");
  const repeat = await client.request(`${operationsPath}/environments/${environmentId}/restore/resume`, resumedEnvelope, {
    headers
  });
  assert.equal(repeat.status, 200);
  assert.deepEqual(repeat.body, resumed.body);
  assert.equal((await client.request(`${operationsPath}/environments/${environmentId}/restore/resume`, {
    ...resumedEnvelope,
    verificationId: randomUUID()
  }, {
    headers
  })).status, 409);
  await until(() => committed(target, runId).sequence > after.sequence);
});
test("Operations survives unattended inactivity and seven day retention with coherent fresh named login", {
  timeout: 45000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    environmentId = fixture.resources.workspaces.operations.environmentId;
  const selected = await actor.client.request(`${operationsPath}/environments/${environmentId}/select`, {}, {
    headers: actor.headers
  });
  const runId = selected.body.runId,
    initial = committed(fixture.lab.databasePath, runId);
  await fixture.lab.stop();
  const wall = Date.now(),
    child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  t.after(() => child.stop());
  await child.wall(wall + 301000);
  await until(() => Date.parse(committed(fixture.lab.databasePath, runId).clock.simulationTime) >= Date.parse(initial.clock.simulationTime) + 301000);
  const inactive = committed(fixture.lab.databasePath, runId);
  assert.equal(inactive.clock.state, "running");
  assert.equal(inactive.clock.speed, 1);
  await child.wall(wall + 8 * 86400000);
  await until(() => Date.parse(committed(fixture.lab.databasePath, runId).clock.simulationTime) >= Date.parse(initial.clock.simulationTime) + 8 * 86400000);
  const retained = committed(fixture.lab.databasePath, runId);
  assert.equal(retained.status, "active");
  assert.equal(retained.state.seed, 42);
  assert.ok(retained.state.passengerLegs.filter((leg: any) => leg.accepted).length > initial.state.passengerLegs.filter((leg: any) => leg.accepted).length, "Native accepted work advanced without any browser or HTTP request.");
  actor.client.base = child.base;
  assert.equal((await actor.client.session()).status, 401);
  const renewed = new ProductClient(child.base);
  assert.equal((await renewed.login("ltm.facilitator")).status, 200);
  const health = await renewed.request(`${operationsPath}/environments/${environmentId}/health?runId=${runId}`);
  assert.equal(health.status, 200, JSON.stringify(health.body));
  assert.equal(health.body.runId, runId);
  assert.equal(health.body.bindingGeneration, selected.body.bindingGeneration);
  assert.equal(health.body.clock.desiredState, "running");
  t.diagnostic(JSON.stringify({
    mode: child.ready.mode,
    pid: child.ready.pid,
    unattendedWallDelta: 8 * 86400000,
    runId,
    bindingGeneration: selected.body.bindingGeneration,
    acceptedBefore: initial.state.passengerLegs.filter((leg: any) => leg.accepted).length,
    acceptedAfter: retained.state.passengerLegs.filter((leg: any) => leg.accepted).length
  }));
});
test("authenticated environment health describes the exact retained clock and admits no undeclared generation success", async t => {
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("observer");
  const environmentId = fixture.resources.workspaces.operations.environmentId;
  const selected = await actor.client.request(`${operationsPath}/environments/${environmentId}/select`, {}, {
    headers: actor.headers
  });
  const result = await actor.client.request(`${operationsPath}/environments/${environmentId}/health?runId=${selected.body.runId}`);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.runId, selected.body.runId);
  assert.equal(result.body.bindingGeneration, selected.body.bindingGeneration);
  assert.equal(result.body.clock.basis, "committed-simulation");
  assert.equal(result.body.clock.speed, 1);
  assert.equal(result.body.clock.desiredState, "running");
  assert.equal(result.body.clock.simulationMinusWallMs, Date.parse(result.body.clock.simulationTime) - Date.parse(result.body.clock.observedWallTime));
  assert.deepEqual(result.body.generation, {
    availability: "unavailable",
    reason: "rolling-generation-not-configured",
    lastSuccess: null,
    cursor: null,
    continuousHorizonUntil: null
  });
  assert.equal(result.body.observedFlights.futureLegs, 3);
  const missing = await actor.client.request(`${operationsPath}/environments/${environmentId}/health`);
  assert.equal(missing.status, 422);
  const member = await fixture.client("member");
  assert.equal((await member.client.request(`${operationsPath}/environments/${environmentId}/health?runId=${selected.body.runId}`)).status, 403);
});
test("real wall SIGKILL and SIGTERM restart resume committed Operations time without measured downtime", {
  timeout: 45000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    environmentId = fixture.resources.workspaces.operations.environmentId;
  const selected = await actor.client.request(`${operationsPath}/environments/${environmentId}/select`, {}, {
      headers: actor.headers
    }),
    runId = selected.body.runId;
  await fixture.lab.stop();
  let child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath);
  t.after(() => child.stop());
  for (const signal of ["SIGKILL", "SIGTERM"] as const) {
    const start = committed(fixture.lab.databasePath, runId);
    await until(() => Date.parse(committed(fixture.lab.databasePath, runId).clock.simulationTime) > Date.parse(start.clock.simulationTime) + 750);
    await child.stop(signal);
    const stopped = committed(fixture.lab.databasePath, runId),
      downAt = Date.now();
    await delay(1200);
    const downtime = Date.now() - downAt;
    child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath);
    const recovered = committed(fixture.lab.databasePath, runId);
    assert.equal(recovered.clock.simulationTime, stopped.clock.simulationTime, "Startup anchors at durable time; measured downtime contributes no simulation advance.");
    assert.equal(recovered.clock.state, "running");
    assert.equal(recovered.clock.speed, 1);
    await until(() => Date.parse(committed(fixture.lab.databasePath, runId).clock.simulationTime) > Date.parse(recovered.clock.simulationTime) + 750);
    t.diagnostic(JSON.stringify({
      mode: "real-wall",
      signal,
      actualExit: true,
      runId,
      downtimeMs: downtime,
      stoppedSimulationTime: stopped.clock.simulationTime,
      restartedSimulationTime: recovered.clock.simulationTime
    }));
  }
});
test("matching old pause and resume receipts cannot undo a later durable decision across actual restart", {
  timeout: 45000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    environmentId = fixture.resources.workspaces.operations.environmentId;
  const selected = await actor.client.request(`${operationsPath}/environments/${environmentId}/select`, {}, {
      headers: actor.headers
    }),
    runId = selected.body.runId;
  const workstation = await actor.client.request(`${operationsPath}/runs/${runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: actor.headers
  });
  assert.equal(workstation.status, 201);
  const root = `${operationsPath}/lab/runs/${runId}`,
    pause = {
      operationId: randomUUID(),
      workstationId: workstation.body.workstationId,
      command: "pause",
      expected: {},
      payload: {}
    },
    resume = {
      ...pause,
      operationId: randomUUID(),
      command: "resume"
    };
  const paused = await actor.client.request(root + "/commands", pause, {
      headers: actor.headers
    }),
    resumed = await actor.client.request(root + "/commands", resume, {
      headers: actor.headers
    });
  assert.equal(paused.status, 200);
  assert.equal(resumed.status, 200);
  assert.deepEqual((await actor.client.request(root + "/commands", pause, {
    headers: actor.headers
  })).body, paused.body);
  assert.equal((await actor.client.request(`${operationsPath}/environments/${environmentId}/health?runId=${runId}`)).body.clock.desiredState, "running");
  const last = {
    ...pause,
    operationId: randomUUID()
  };
  assert.equal((await actor.client.request(root + "/commands", last, {
    headers: actor.headers
  })).status, 200);
  assert.deepEqual((await actor.client.request(root + "/commands", resume, {
    headers: actor.headers
  })).body, resumed.body);
  assert.equal((await actor.client.request(root + "/commands", {
    ...pause,
    command: "resume"
  }, {
    headers: actor.headers
  })).status, 409);
  await fixture.lab.stop();
  const child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, Date.now());
  t.after(() => child.stop());
  actor.client.base = child.base;
  const health = await actor.client.request(`${operationsPath}/environments/${environmentId}/health?runId=${runId}`);
  assert.equal(health.status, 200);
  assert.equal(health.body.clock.desiredState, "paused");
  assert.equal(health.body.clock.effectiveState, "paused");
  const db = new DatabaseSync(fixture.lab.databasePath, {
    readOnly: true
  });
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS total FROM receipts WHERE run_id=? AND actor_id=? AND operation_id IN (?,?,?)").get(runId, actor.actorId, pause.operationId, resume.operationId, last.operationId)?.total, 3);
  } finally {
    db.close();
  }
});
test("restored Scenario retains exact originals past seven days, fences creation and returns to bounded expiry after resume", {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await child?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    administrator = await fixture.client("administrator"),
    scenario = fixture.resources.workspaces.scenarios;
  const created = await actor.client.request(`${operationsPath}/lab/runs`, {
    workspaceId: scenario.workspaceId,
    kind: "staff",
    preset: "normal"
  }, {
    headers: actor.headers
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const runId = created.body.runId;
  const selection = await actor.client.request(`${operationsPath}/environments/${scenario.environmentId}/select`, {
    runId
  }, {
    headers: actor.headers
  });
  assert.equal(selection.status, 200);
  const workstation = await actor.client.request(`${operationsPath}/runs/${runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: actor.headers
  });
  assert.equal(workstation.status, 201);
  const envelope = {
      operationId: randomUUID(),
      workstationId: workstation.body.workstationId,
      command: "setSpeed",
      expected: {},
      payload: {
        speed: 8
      }
    },
    receipt = await actor.client.request(`${operationsPath}/lab/runs/${runId}/commands`, envelope, {
      headers: actor.headers
    });
  assert.equal(receipt.status, 200);
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const db = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  const target = join(fixture.lab.directory, "restored-scenario.sqlite"),
    restore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: fixture.accounts.find(row => row.name === "administrator")!.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restore.status, 0, restore.stderr);
  const before = committed(target, runId),
    wall = Date.now() + 8 * 86400000;
  child = await recoveryProcess(fixture.lab.directory, target, wall, undefined, {
    model: fixture.model
  });
  actor.client.base = child.base;
  assert.equal((await actor.client.login("ltm.facilitator")).status, 200);
  actor.headers["X-CSRF-Token"] = (await actor.client.session()).body.csrfToken;
  await delay(500);
  const health = await actor.client.request(`${operationsPath}/environments/${scenario.environmentId}/health?runId=${runId}`);
  assert.equal(health.status, 200, JSON.stringify(health.body));
  assert.equal(health.body.maintenance.active, true);
  const snapshot = await actor.client.request(`${operationsPath}/runs/${runId}/snapshot`);
  assert.equal(snapshot.status, 200, JSON.stringify(snapshot.body));
  assert.equal(snapshot.body.run.status, "active");
  assert.equal(snapshot.body.clock.speed, 8);
  const original = await actor.client.request(`${operationsPath}/originals/runs/${runId}/operations/${envelope.operationId}`);
  assert.equal(original.status, 200);
  assert.deepEqual(original.body.envelope, envelope);
  assert.deepEqual(original.body.receipt, receipt.body);
  const denied = await actor.client.request(`${operationsPath}/lab/runs`, {
    workspaceId: scenario.workspaceId,
    kind: "staff",
    preset: "normal"
  }, {
    headers: actor.headers
  });
  assert.equal(denied.status, 409, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, "ENVIRONMENT_MAINTENANCE");
  const held = committed(target, runId);
  assert.equal(held.sequence, before.sequence);
  assert.deepEqual(held.pending, before.pending);
  assert.deepEqual(held.state, before.state);
  administrator.client.base = child.base;
  assert.equal((await administrator.client.login("ltm.administrator")).status, 200);
  administrator.headers["X-CSRF-Token"] = (await administrator.client.session()).body.csrfToken;
  const scope = {
      restoreId: JSON.parse(restore.stdout).restoreId,
      runId,
      bindingGeneration: selection.body.bindingGeneration
    },
    base = `${operationsPath}/environments/${scenario.environmentId}/restore`;
  const verified = await administrator.client.request(base + "/verify", {
    requestId: randomUUID(),
    ...scope
  }, {
    headers: administrator.headers
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const resumed = await administrator.client.request(base + "/resume", {
    requestId: randomUUID(),
    ...scope,
    verificationId: verified.body.verificationId
  }, {
    headers: administrator.headers
  });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  await until(() => {
    const db = new DatabaseSync(target, {
      readOnly: true
    });
    try {
      const row = db.prepare("SELECT status FROM runs WHERE id=?").get(runId);
      return !row || row.status !== "active";
    } finally {
      db.close();
    }
  });
  assert.notEqual((await actor.client.request(`${operationsPath}/runs/${runId}/snapshot`)).status, 200);
  t.diagnostic(JSON.stringify({
    mode: "controlled-Date-real-timers",
    runId,
    retainedDays: 8,
    originalOperationId: envelope.operationId,
    creationDenied: true,
    boundedExpiryAfterResume: true
  }));
});
for (const corruptKind of ["crossed passenger relationships", "missing frozen issuance"] as const) test(`restore verification rejects ${corruptKind} before any dispatch`, {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await child?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t),
    administrator = await fixture.client("administrator"),
    actor = await fixture.client("facilitator"),
    environment = fixture.resources.workspaces.operations;
  const selected = await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
      headers: actor.headers
    }),
    runId = selected.body.runId;
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const db = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  const target = join(fixture.lab.directory, "invalid-restored-graph.sqlite"),
    restore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: administrator.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restore.status, 0, restore.stderr);
  // Controlled corruption is fixture setup on an offline, already fenced target.
  const corrupt = new DatabaseSync(target),
    row = corrupt.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state FROM runs WHERE id=?").get(runId)!,
    state = JSON.parse(String(row.state));
  if (corruptKind === "crossed passenger relationships") {
    const leg = state.passengerLegs[0],
      other = state.segments.find((value: any) => value.passengerId !== leg.passengerId);
    assert.ok(other);
    leg.segmentId = other.id;
    corrupt.prepare("UPDATE run_payloads SET value=? WHERE kind='state' AND run_id=?").run(JSON.stringify(state), runId);
  } else {
    const document = state.boardingDocuments[0];
    assert.ok(document);
    corrupt.prepare("DELETE FROM scanner_issuances WHERE run_id=? AND document_id=?").run(runId, document.id);
  }
  corrupt.close();
  const before = committed(target, runId);
  child = await recoveryProcess(fixture.lab.directory, target, Date.now());
  administrator.client.base = child.base;
  assert.equal((await administrator.client.login("ltm.administrator")).status, 200);
  administrator.headers["X-CSRF-Token"] = (await administrator.client.session()).body.csrfToken;
  const result = await administrator.client.request(`${operationsPath}/environments/${environment.environmentId}/restore/verify`, {
    requestId: randomUUID(),
    restoreId: JSON.parse(restore.stdout).restoreId,
    runId,
    bindingGeneration: selected.body.bindingGeneration
  }, {
    headers: administrator.headers
  });
  assert.equal(result.status, 409, JSON.stringify(result.body));
  assert.equal(result.body.error.code, "RESTORE_DATA_INVALID");
  assert.deepEqual(committed(target, runId), before);
  assert.equal((await administrator.client.request(`${operationsPath}/environments/${environment.environmentId}/health?runId=${runId}`)).body.maintenance.active, true);
});
test("restore binds the current shared execution and current operator version; old resume retry cannot undo later pause", {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await child?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    admin = await fixture.client("administrator"),
    environment = fixture.resources.workspaces.operations;
  const old = (await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
    headers: actor.headers
  })).body;
  assert.equal((await administrationChange(fixture, {
    kind: "replace-environment",
    workspace: environment.workspaceId
  })).status, "completed");
  const current = (await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
    headers: actor.headers
  })).body;
  assert.notEqual(current.runId, old.runId);
  const station = await actor.client.request(`${operationsPath}/runs/${current.runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: actor.headers
  });
  assert.equal(station.status, 201);
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const db = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  const target = join(fixture.lab.directory, "restore-version.sqlite"),
    restored = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: admin.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restored.status, 0, restored.stderr);
  const wall = Date.now(),
    scope = {
      restoreId: JSON.parse(restored.stdout).restoreId,
      runId: current.runId,
      bindingGeneration: current.bindingGeneration
    },
    base = `${operationsPath}/environments/${environment.environmentId}/restore`,
    before = committed(target, current.runId);
  child = await recoveryProcess(fixture.lab.directory, target, wall);
  admin.client.base = child.base;
  actor.client.base = child.base;
  const rejected = await admin.client.request(base + "/verify", {
    requestId: randomUUID(),
    ...scope,
    runId: old.runId,
    bindingGeneration: old.bindingGeneration
  }, {
    headers: admin.headers
  });
  assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error.code, "RESTORE_BINDING_CHANGED");
  assert.deepEqual(committed(target, current.runId), before);
  const verified = await admin.client.request(base + "/verify", {
    requestId: randomUUID(),
    ...scope
  }, {
    headers: admin.headers
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  await child.stop();
  assert.equal(identityCommand(target, "revoke-operator", undefined, "ltm.administrator").status, 0);
  child = await recoveryProcess(fixture.lab.directory, target, wall);
  admin.client.base = child.base;
  const resume = {
    requestId: randomUUID(),
    ...scope,
    verificationId: verified.body.verificationId
  };
  const revoked = await admin.client.request(base + "/resume", resume, {
    headers: admin.headers
  });
  assert.equal(revoked.status, 403);
  assert.equal(revoked.body.error.code, "OPERATOR_REQUIRED");
  assert.deepEqual(committed(target, current.runId), before);
  await child.stop();
  assert.equal(identityCommand(target, "assign-operator", undefined, "ltm.administrator").status, 0);
  child = await recoveryProcess(fixture.lab.directory, target, wall);
  admin.client.base = child.base;
  actor.client.base = child.base;
  const stale = await admin.client.request(base + "/resume", resume, {
    headers: admin.headers
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, "RESTORE_VERIFICATION_REQUIRED");
  const fresh = await admin.client.request(base + "/verify", {
    requestId: randomUUID(),
    ...scope
  }, {
    headers: admin.headers
  });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  assert.equal(fresh.body.operatorVersion, 3);
  const envelope = {
      ...resume,
      requestId: randomUUID(),
      verificationId: fresh.body.verificationId
    },
    resumed = await admin.client.request(base + "/resume", envelope, {
      headers: admin.headers
    });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  const paused = await actor.client.request(`${operationsPath}/lab/runs/${current.runId}/commands`, {
    operationId: randomUUID(),
    workstationId: station.body.workstationId,
    command: "pause",
    expected: {},
    payload: {}
  }, {
    headers: actor.headers
  });
  assert.equal(paused.status, 200, JSON.stringify(paused.body));
  assert.deepEqual((await admin.client.request(base + "/resume", envelope, {
    headers: admin.headers
  })).body, resumed.body);
  const health = await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/health?runId=${current.runId}`);
  assert.equal(health.body.clock.desiredState, "paused");
  assert.equal(health.body.clock.effectiveState, "paused");
});
import { maintenanceGateSetup } from "../support/ltm-maintenance-gate.js";
import { awaitTask, taskMutation } from "../support/agent-task-fixture.js";
import { gateReviewRequestPayloadSchema, gateReviewPayloadSchema, customerProjectionSchema } from "@airline/contracts";
test("restore maintenance fences prepared delegated hold and assistance, new local edits and retains exact local original", {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await child?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t, {}, true),
    actor = await fixture.client("facilitator"),
    environment = fixture.resources.workspaces.operations;
  const selected = (await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
      headers: actor.headers
    })).body,
    runId = selected.runId;
  const station = await actor.client.request(`${operationsPath}/runs/${runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: actor.headers
  });
  assert.equal(station.status, 201);
  assert.equal((await actor.client.request(`${operationsPath}/lab/runs/${runId}/commands`, {
    operationId: randomUUID(),
    workstationId: station.body.workstationId,
    command: "pause",
    expected: {},
    payload: {}
  }, {
    headers: actor.headers
  })).status, 200);
  const setup = await maintenanceGateSetup(fixture, runId),
    assistance = await setup.create("assignAssistanceOwner");
  const preparedAssistance = await awaitTask(actor.client, assistance.taskId, value => value.status === "waiting_approval");
  const query = await actor.client.request(setup.selected("query"), {
    contractVersion: 1,
    kind: "passengerLeg",
    fields: {
      required: [setup.field.fieldId],
      optional: []
    },
    filters: [],
    sorts: [],
    limit: 100,
    reader: {
      versions: [1],
      features: []
    }
  }, {
    headers: actor.headers
  });
  assert.equal(query.status, 200);
  const row = customerProjectionSchema.parse(query.body).records.find(row => row.record.id !== assistance.scope.payload.passengerLeg.id)!;
  assert.ok(row);
  const edit = {
    operationId: randomUUID(),
    entity: {
      tenantId: row.record.tenantId,
      namespace: row.record.namespace,
      kind: row.record.kind,
      id: row.record.id
    },
    scope: {
      tenantId: fixture.resources.tenantId,
      installationId: setup.context.installation.id,
      environment: setup.context.installation.environment,
      runId,
      resetGeneration: 0
    },
    schemaRevision: 1,
    expectedContributionRevision: 0,
    changes: [{
      fieldId: setup.field.fieldId,
      definitionRevision: 1,
      op: "set",
      value: {
        state: "known",
        value: {
          type: "reference",
          value: {
            tenantId: fixture.resources.tenantId,
            namespace: "tenant-staff",
            kind: "staffActor",
            id: actor.actorId
          }
        }
      }
    }]
  };
  const saved = await actor.client.request(setup.selected("edits"), edit, {
    headers: actor.headers
  });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const hold = await setup.create("resolveSyntheticHold"),
    waiting = await awaitTask(actor.client, hold.taskId, value => value.reviewRequests.length === 1),
    request = waiting.reviewRequests[0]!,
    metadata = gateReviewRequestPayloadSchema.parse(request.payload);
  const reviewed = await taskMutation(actor.client, `/agent-tasks/${hold.taskId}/reviews`, {
    contractVersion: 1,
    requestId: randomUUID(),
    expectedRevision: waiting.revision,
    reviewRequestId: request.id,
    reviewTypeId: request.reviewTypeId,
    reviewVersion: request.reviewVersion,
    payload: gateReviewPayloadSchema.parse({
      passengerLegRevision: metadata.passengerLegRevision,
      holdFingerprint: metadata.holdFingerprint,
      procedureId: metadata.procedureId,
      procedureVersion: metadata.procedureVersion,
      decision: "cleared",
      note: "Staff reviewed this exact synthetic hold.",
      evidenceReferenceIds: metadata.evidenceReferenceIds
    })
  });
  assert.equal(reviewed.status, 201, JSON.stringify(reviewed.body));
  const preparedHold = await awaitTask(actor.client, hold.taskId, value => value.status === "waiting_approval");
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const db = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  const target = join(fixture.lab.directory, "maintenance-effects.sqlite"),
    restore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: setup.admin.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restore.status, 0, restore.stderr);
  child = await recoveryProcess(fixture.lab.directory, target, Date.now(), undefined, {
    gate: true,
    model: fixture.model
  });
  actor.client.base = child.base;
  setup.admin.client.base = child.base;
  const before = committed(target, runId),
    count = () => {
      const db = new DatabaseSync(target, {
        readOnly: true
      });
      try {
        return {
          native: db.prepare("SELECT COUNT(*) AS total FROM receipts WHERE run_id=? AND actor_id=?").get(runId, preparedHold.agentActorId)?.total,
          local: db.prepare("SELECT COUNT(*) AS total FROM customer_edit_receipts").get()?.total
        };
      } finally {
        db.close();
      }
    },
    originalCounts = count();
  const recovered = await actor.client.request(`${operationsPath}/originals/customer-fields/workspaces/${environment.workspaceId}/operations/${edit.operationId}?runId=${runId}&namespace=${encodeURIComponent(`synthetic:${runId}`)}`);
  assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
  assert.deepEqual(recovered.body.request, edit);
  assert.deepEqual(recovered.body.receipt, saved.body);
  const denied = await actor.client.request(setup.selected("edits"), {
    ...edit,
    operationId: randomUUID(),
    expectedContributionRevision: 1
  }, {
    headers: actor.headers
  });
  assert.equal(denied.status, 409, JSON.stringify(denied.body));
  assert.equal(denied.body.error.code, "ENVIRONMENT_MAINTENANCE");
  for (const retained of [preparedHold, preparedAssistance]) {
    const task = await awaitTask(actor.client, retained.taskId, value => value.status === "waiting_approval");
    const proposal = task.proposals.find(value => value.state === "prepared")!;
    assert.ok(proposal);
    const result = await taskMutation(actor.client, `/agent-tasks/${task.taskId}/decisions`, {
      contractVersion: 1,
      requestId: randomUUID(),
      expectedRevision: task.revision,
      proposalId: proposal.id,
      proposalRevision: proposal.revision,
      proposalDigest: proposal.digest,
      mandateId: proposal.mandateId,
      mandateRevision: proposal.mandateRevision,
      decision: "approve"
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const settled = await awaitTask(actor.client, task.taskId, value => ["failed", "partial", "suspended"].includes(value.status));
    assert.equal(settled.actions.some(action => action.state === "committed"), false);
  }
  assert.deepEqual(count(), originalCounts);
  const after = committed(target, runId);
  assert.deepEqual(after.state, before.state);
  assert.deepEqual(after.pending, before.pending);
  assert.equal(after.sequence, before.sequence);
  const actual = await setup.row(assistance.scope.payload.passengerLeg.id);
  assert.equal(actual.contributionRevision, 0);
  assert.equal(actual.fields[0]!.value.state, "unset");
  t.diagnostic(JSON.stringify({
    mode: "controlled-Date-real-timers",
    runId,
    preparedEffects: ["gate.resolveSyntheticHold", "gate.assignAssistanceOwner"],
    retainedLocalOperation: edit.operationId,
    originalCounts,
    newPassengerEffects: 0,
    newLocalEffects: 0
  }));
});
import { namedReaderPeer } from "../support/ltm-reader-process.js";
for (const phase of ["before-command-dispatch", "after-command-commit"] as const) test(`restored reader ${phase} retains exact scan and freezes new boarding effects during maintenance`, {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  const peers: Awaited<ReturnType<typeof namedReaderPeer>>[] = [];
  t.after(async () => {
    for (const peer of peers) peer.close();
    await child?.stop("SIGKILL");
  });
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    admin = await fixture.client("administrator"),
    environment = fixture.resources.workspaces.operations;
  const selected = (await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
      headers: actor.headers
    })).body,
    runId = selected.runId,
    root = `${operationsPath}/runs/${runId}`;
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const wall = Date.now(),
    barrier = join(fixture.lab.directory, "reader-checkpoint.json");
  child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall, undefined, {
    scannerPhase: {
      phase,
      path: barrier
    }
  });
  actor.client.base = child.base;
  await child.wall(wall + 15 * 60000);
  await until(() => Date.parse(committed(fixture.lab.databasePath, runId).clock.simulationTime) >= Date.parse("2026-10-04T12:15:00.000Z"));
  const station = await actor.client.request(root + "/workstations", {
    mode: "gate",
    station: "JFK"
  }, {
    headers: actor.headers
  });
  assert.equal(station.status, 201, JSON.stringify(station.body));
  const flightLegId = "leg-102-20261004",
    readerId = station.body.readerId;
  async function command(command: string, payload: unknown, expected: unknown = {}) {
    const response = await actor.client.request(root + "/commands", {
      operationId: randomUUID(),
      workstationId: station.body.workstationId,
      command,
      expected,
      payload
    }, {
      headers: actor.headers
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.outcome.status, "committed", JSON.stringify(response.body));
    return response.body;
  }
  const paused = await actor.client.request(`${operationsPath}/lab/runs/${runId}/commands`, {
    operationId: randomUUID(),
    workstationId: station.body.workstationId,
    command: "pause",
    expected: {},
    payload: {}
  }, {
    headers: actor.headers
  });
  assert.equal(paused.status, 200);
  let state = committed(fixture.lab.databasePath, runId).state,
    flight = state.flights.find((row: any) => row.id === flightLegId),
    device = state.devices.find((row: any) => row.id === readerId);
  await command("bindReader", {
    flightLegId,
    readerId
  }, {
    flightRevision: flight.revision,
    readerBindingRevision: device.bindingRevision ?? 1
  });
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) {
    state = committed(fixture.lab.databasePath, runId).state;
    flight = state.flights.find((row: any) => row.id === flightLegId);
    device = state.devices.find((row: any) => row.id === readerId);
    await command("acknowledgeReadiness", {
      flightLegId,
      readerId,
      task
    }, {
      flightRevision: flight.revision,
      readerBindingRevision: device.bindingRevision ?? 1
    });
  }
  flight = committed(fixture.lab.databasePath, runId).state.flights.find((row: any) => row.id === flightLegId);
  await command("startBoarding", {
    flightLegId,
    readerId
  }, {
    flightRevision: flight.revision
  });
  const enrollment = await actor.client.request(root + "/scanner/gates", {
    workstationId: station.body.workstationId,
    gateInstanceId: randomUUID()
  }, {
    headers: actor.headers
  });
  assert.equal(enrollment.status, 201);
  peers.push(await namedReaderPeer(actor.client, runId, {
    role: "gate",
    contextId: enrollment.body.gateContextId,
    token: enrollment.body.gateToken
  }));
  const paired = await actor.client.request(root + "/scanner/pairings", {
    gateContextId: enrollment.body.gateContextId,
    flightLegId,
    replace: false
  }, {
    headers: actor.headers
  });
  assert.equal(paired.status, 201);
  const emulator = await namedReaderPeer(actor.client, runId, {
    role: "emulator",
    pairingId: paired.body.pairing.id,
    token: paired.body.emulatorToken
  });
  peers.push(emulator);
  const readerState = await actor.client.request(root + `/scanner/state?gateContextId=${enrollment.body.gateContextId}`),
    armed = await actor.client.request(root + "/scanner/arm", {
      gateContextId: enrollment.body.gateContextId,
      pairingId: paired.body.pairing.id,
      armVersion: readerState.body.armVersion
    }, {
      headers: actor.headers
    });
  assert.equal(armed.status, 200, JSON.stringify(armed.body));
  assert.equal(armed.body.canScan, true);
  const roster = await actor.client.request(root + `/scanner/pairings/${paired.body.pairing.id}/roster`);
  assert.equal(roster.status, 200);
  const traveller = roster.body.passengers.find((row: any) => row.currentIssuedReference && !row.boarded && !row.holdReason);
  assert.ok(traveller);
  const issued = await actor.client.request(root + `/scanner/pairings/${paired.body.pairing.id}/passes/${traveller.passengerLegId}`);
  assert.equal(issued.status, 200);
  const scanId = randomUUID(),
    frame = {
      type: "scan",
      scanId,
      armId: armed.body.armId,
      rawPayload: issued.body.rawPayload
    };
  emulator.send(frame);
  await until(() => existsSync(barrier));
  const backup = join(fixture.lab.directory, "reader-online-backup.sqlite"),
    copied = spawnSync(process.execPath, ["--import", "tsx", "scripts/backup.ts", backup], {
      encoding: "utf8",
      env: {
        ...process.env,
        OPS_DATABASE_PATH: fixture.lab.databasePath
      }
    });
  assert.equal(copied.status, 0, copied.stderr);
  const frozen = committed(backup, runId);
  await child.stop("SIGKILL");
  for (const peer of peers) peer.close();
  const db = new DatabaseSync(backup, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all(),
    attempt = db.prepare("SELECT record,operation_envelope FROM scanner_attempts WHERE run_id=? AND scan_id=?").get(runId, scanId)!;
  db.close();
  const scan = JSON.parse(String(attempt.record));
  assert.equal(scan.scanId, scanId);
  assert.equal(scan.rawPayload, frame.rawPayload);
  assert.ok(attempt.operation_envelope);
  const target = join(fixture.lab.directory, "restored-reader.sqlite"),
    restore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", backup, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: admin.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restore.status, 0, restore.stderr);
  child = await recoveryProcess(fixture.lab.directory, target, wall + 16 * 60000);
  actor.client.base = child.base;
  const recover = {
      pairingId: paired.body.pairing.id,
      scanId,
      armId: frame.armId,
      rawPayload: frame.rawPayload
    },
    reply = await actor.client.request(root + "/scanner/recover", recover, {
      headers: actor.headers
    });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.equal(reply.body.admission, "admitted");
  assert.equal(reply.body.scan.operationId, scan.operationId);
  assert.equal(reply.body.scan.rawPayload, frame.rawPayload);
  if (phase === "after-command-commit") {
    assert.equal(reply.body.scan.status, "boarded");
    assert.equal(reply.body.scan.receipt.outcome.status, "committed");
    const original = await actor.client.request(`${operationsPath}/originals/runs/${runId}/operations/${scan.operationId}`);
    assert.equal(original.status, 200);
    assert.deepEqual(reply.body.scan.receipt, original.body.receipt);
  } else {
    assert.equal(reply.body.scan.receipt, null);
    assert.equal(reply.body.scan.status, scan.status);
  }
  assert.deepEqual((await actor.client.request(root + "/scanner/recover", recover, {
    headers: actor.headers
  })).body, reply.body);
  assert.equal((await actor.client.request(root + "/scanner/recover", {
    ...recover,
    rawPayload: frame.rawPayload + " "
  }, {
    headers: actor.headers
  })).status, 409);
  const maintenance = committed(target, runId);
  assert.deepEqual(maintenance.state, frozen.state);
  assert.deepEqual(maintenance.pending, frozen.pending);
  assert.equal(maintenance.sequence, frozen.sequence);
  const originalDb = new DatabaseSync(target, {
    readOnly: true
  });
  try {
    assert.equal(originalDb.prepare("SELECT COUNT(*) AS total FROM receipts WHERE run_id=? AND operation_id=?").get(runId, scan.operationId)?.total, phase === "after-command-commit" ? 1 : 0);
  } finally {
    originalDb.close();
  }
  const denied = await actor.client.request(root + "/commands", {
    operationId: randomUUID(),
    workstationId: station.body.workstationId,
    command: "boardPassenger",
    expected: JSON.parse(String(attempt.operation_envelope)).expected,
    payload: JSON.parse(String(attempt.operation_envelope)).payload
  }, {
    headers: actor.headers
  });
  assert.equal(denied.status, 409);
  assert.equal(denied.body.error.code, "ENVIRONMENT_MAINTENANCE");
  t.diagnostic(JSON.stringify({
    actualSignal: "SIGKILL",
    phase,
    runId,
    scanId,
    operationId: scan.operationId,
    originalBoardingEffects: phase === "after-command-commit" ? 1 : 0,
    newMaintenanceBoardingEffects: 0,
    rawBytesRetained: true,
    onlineBackup: true
  }));
});
test("field authority revoke and regrant after restore verification requires a fresh unchanged-state verification", {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await child?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t, {}, true),
    actor = await fixture.client("facilitator"),
    environment = fixture.resources.workspaces.operations;
  const selection = (await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
    headers: actor.headers
  })).body;
  const runId = selection.runId,
    setup = await maintenanceGateSetup(fixture, runId);
  const query = await actor.client.request(setup.selected("query"), {
    contractVersion: 1,
    kind: "passengerLeg",
    fields: {
      required: [setup.field.fieldId],
      optional: []
    },
    filters: [],
    sorts: [],
    limit: 100,
    reader: {
      versions: [1],
      features: []
    }
  }, {
    headers: actor.headers
  });
  assert.equal(query.status, 200, JSON.stringify(query.body));
  const row = customerProjectionSchema.parse(query.body).records[0]!;
  const edit = {
    operationId: randomUUID(),
    entity: {
      tenantId: row.record.tenantId,
      namespace: row.record.namespace,
      kind: row.record.kind,
      id: row.record.id
    },
    scope: {
      tenantId: fixture.resources.tenantId,
      installationId: setup.context.installation.id,
      environment: setup.context.installation.environment,
      runId,
      resetGeneration: 0
    },
    schemaRevision: 1,
    expectedContributionRevision: 0,
    changes: [{
      fieldId: setup.field.fieldId,
      definitionRevision: 1,
      op: "set",
      value: {
        state: "known",
        value: {
          type: "reference",
          value: {
            tenantId: fixture.resources.tenantId,
            namespace: "tenant-staff",
            kind: "staffActor",
            id: actor.actorId
          }
        }
      }
    }]
  };
  const saved = await actor.client.request(setup.selected("edits"), edit, {
    headers: actor.headers
  });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const db = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  const target = join(fixture.lab.directory, "verified-fields.sqlite"),
    restore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: setup.admin.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restore.status, 0, restore.stderr);
  child = await recoveryProcess(fixture.lab.directory, target, Date.now());
  setup.admin.client.base = child.base;
  actor.client.base = child.base;
  const scope = {
      restoreId: JSON.parse(restore.stdout).restoreId,
      runId,
      bindingGeneration: selection.bindingGeneration
    },
    base = `${operationsPath}/environments/${environment.environmentId}/restore`;
  const verified = await setup.admin.client.request(base + "/verify", {
    requestId: randomUUID(),
    ...scope
  }, {
    headers: setup.admin.headers
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const before = committed(target, runId),
    grant = {
      actorId: actor.actorId,
      airlines: ["LTM"],
      stations: ["JFK"]
    };
  const original = `${operationsPath}/originals/customer-fields/workspaces/${environment.workspaceId}/operations/${edit.operationId}?runId=${runId}&namespace=${encodeURIComponent(`synthetic:${runId}`)}`;
  const originalBefore = await actor.client.request(original);
  assert.equal(originalBefore.status, 200, JSON.stringify(originalBefore.body));
  assert.deepEqual(originalBefore.body.request, edit);
  assert.deepEqual(originalBefore.body.receipt, saved.body);
  const removed = await setup.admin.client.request(setup.selected("grants"), {
    ...grant,
    permissions: ["schema.preview", "staff.reference.read"]
  }, {
    headers: setup.admin.headers
  });
  assert.equal(removed.status, 201, JSON.stringify(removed.body));
  const hidden = await actor.client.request(original);
  assert.equal(hidden.status, 404, JSON.stringify(hidden.body));
  assert.equal(hidden.body.error.code, "RECEIPT_UNAVAILABLE");
  const regranted = await setup.admin.client.request(setup.selected("grants"), {
    ...grant,
    permissions: ["schema.preview", "staff.reference.read", "customer.assistance.read", "customer.assistance.write", "customer.assistance.ai"]
  }, {
    headers: setup.admin.headers
  });
  assert.equal(regranted.status, 201, JSON.stringify(regranted.body));
  assert.deepEqual((await actor.client.request(original)).body, originalBefore.body);
  const resume = {
      requestId: randomUUID(),
      ...scope,
      verificationId: verified.body.verificationId
    },
    stale = await setup.admin.client.request(base + "/resume", resume, {
      headers: setup.admin.headers
    });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.error.code, "RESTORE_VERIFICATION_REQUIRED");
  assert.deepEqual(committed(target, runId), before);
  const fresh = await setup.admin.client.request(base + "/verify", {
    requestId: randomUUID(),
    ...scope
  }, {
    headers: setup.admin.headers
  });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  assert.notEqual(fresh.body.fingerprint, verified.body.fingerprint);
  assert.equal((await setup.admin.client.request(base + "/resume", {
    ...resume,
    requestId: randomUUID(),
    verificationId: fresh.body.verificationId
  }, {
    headers: setup.admin.headers
  })).status, 200);
});
test("named Administration approved environment replacement stays fenced during protected restore maintenance", {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await child?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t),
    actor = await fixture.client("facilitator"),
    admin = await fixture.client("administrator"),
    environment = fixture.resources.workspaces.operations;
  const selection = await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
    headers: actor.headers
  });
  assert.equal(selection.status, 200);
  const runId = selection.body.runId,
    runPath = `${operationsPath}/runs/${runId}`;
  const station = await actor.client.request(runPath + "/workstations", {
    mode: "gate",
    station: "JFK"
  }, {
    headers: actor.headers
  });
  assert.equal(station.status, 201);
  const originalEnvelope = {
    operationId: randomUUID(),
    workstationId: station.body.workstationId,
    command: "pause",
    expected: {},
    payload: {}
  };
  const originalReceipt = await actor.client.request(runPath + "/commands", originalEnvelope, {
    headers: actor.headers
  });
  assert.equal(originalReceipt.status, 200);
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const db = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  const target = join(fixture.lab.directory, "admin-maintenance.sqlite"),
    restore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: admin.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restore.status, 0, restore.stderr);
  child = await recoveryProcess(fixture.lab.directory, target, Date.now(), undefined, {
    model: fixture.model
  });
  actor.client.base = child.base;
  admin.client.base = child.base;
  const snapshotBefore = await actor.client.request(runPath + "/snapshot"),
    environmentBefore = await actor.client.request(`${operationsPath}/environments`);
  assert.equal(snapshotBefore.status, 200);
  assert.equal(environmentBefore.status, 200);
  const retained = () => {
    const db = new DatabaseSync(target, {
      readOnly: true
    });
    try {
      return {
        environments: db.prepare("SELECT * FROM synthetic_environments ORDER BY id").all(),
        bindings: db.prepare("SELECT * FROM environment_bindings ORDER BY environment_id,generation").all(),
        runs: db.prepare(`SELECT id,status,sequence,clock,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM ${workTable(db)} WHERE run_id=runs.id ORDER BY ordinal)) AS pending FROM runs ORDER BY id`).all(),
        originals: db.prepare("SELECT * FROM receipts ORDER BY run_id,actor_id,operation_id").all(),
        intents: db.prepare("SELECT * FROM intents ORDER BY run_id,actor_id,operation_id").all(),
        localOriginals: db.prepare("SELECT * FROM customer_edit_receipts ORDER BY tenant_id,actor_id,operation_id").all()
      };
    } finally {
      db.close();
    }
  };
  const before = retained();
  const persistedOriginal = before.originals.find(row => row.operation_id === originalEnvelope.operationId && row.actor_id === actor.actorId);
  assert.ok(persistedOriginal);
  assert.equal(persistedOriginal.run_id, runId);
  assert.deepEqual(JSON.parse(String(persistedOriginal.envelope)), originalEnvelope);
  assert.deepEqual(JSON.parse(String(persistedOriginal.receipt)), originalReceipt.body);
  const taskRoot = operationsPath + "/platform/agent-tasks",
    create = {
      requestId: randomUUID(),
      installationId: fixture.installationId,
      goal: "Replace the exact current LTM Operations environment after explicit staff review."
    };
  fixture.model.enqueue({
    intents: [{
      kind: "replace-environment",
      workspace: environment.workspaceId
    }]
  });
  assert.equal((await admin.client.request(taskRoot, create)).status, 403, "Named plan creation requires CSRF.");
  assert.equal((await actor.client.request(taskRoot, create, {
    headers: actor.headers
  })).status, 403, "An ungranted named facilitator cannot plan this Administration action.");
  const planned = await admin.client.request(taskRoot, create, {
    headers: admin.headers
  });
  assert.equal(planned.status, 201, JSON.stringify(planned.body));
  assert.equal(planned.body.ownerActorId, admin.actorId);
  assert.equal(planned.body.status, "awaiting-approval");
  assert.deepEqual(planned.body.authorityTarget, {
    kind: "tenant",
    tenantId: fixture.resources.tenantId
  });
  assert.equal(planned.body.steps.length, 1);
  assert.deepEqual(planned.body.steps[0].operation, {
    tool: "admin.environment.replace",
    workspace: {
      id: environment.workspaceId
    },
    environmentId: environment.environmentId,
    expectedRunId: runId,
    expectedGeneration: selection.body.bindingGeneration
  });
  const exactPlan = await admin.client.request(taskRoot, create, {
    headers: admin.headers
  });
  assert.equal(exactPlan.status, 201);
  assert.deepEqual(exactPlan.body, planned.body);
  const alteredPlan = await admin.client.request(taskRoot, {
    ...create,
    goal: "A different replacement intent."
  }, {
    headers: admin.headers
  });
  assert.equal(alteredPlan.status, 409);
  assert.equal(alteredPlan.body.error.code, "ADMIN_REQUEST_CONFLICT");
  const taskPath = `${taskRoot}/${planned.body.id}`,
    approval = {
      requestId: randomUUID(),
      expectedRevision: planned.body.revision,
      planDigest: planned.body.planDigest
    };
  assert.equal((await admin.client.request(taskPath + "/approve", approval)).status, 403);
  assert.equal((await actor.client.request(taskPath + "/approve", approval, {
    headers: actor.headers
  })).status, 403);
  const approved = await admin.client.request(taskPath + "/approve", approval, {
    headers: admin.headers
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, "ready");
  const exactApproval = await admin.client.request(taskPath + "/approve", approval, {
    headers: admin.headers
  });
  assert.equal(exactApproval.status, 200, JSON.stringify(exactApproval.body));
  assert.deepEqual(exactApproval.body, approved.body);
  const execute = {
    expectedRevision: approved.body.revision,
    planDigest: planned.body.planDigest,
    secrets: []
  };
  assert.equal((await admin.client.request(taskPath + "/execute", execute)).status, 403);
  assert.equal((await actor.client.request(taskPath + "/execute", execute, {
    headers: actor.headers
  })).status, 403);
  const denied = await admin.client.request(taskPath + "/execute", execute, {
    headers: admin.headers
  });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  const blocked = await admin.client.request(taskPath);
  assert.equal(blocked.status, 200, JSON.stringify(blocked.body));
  assert.equal(blocked.body.status, "blocked");
  assert.deepEqual(blocked.body.receipts, []);
  assert.match(blocked.body.problem, /Verify this restored environment before creating or replacing its execution/);
  const exactOriginal = await admin.client.request(taskRoot, create, {
    headers: admin.headers
  });
  assert.equal(exactOriginal.status, 201);
  assert.deepEqual(exactOriginal.body, blocked.body);
  const repeatExecution = await admin.client.request(taskPath + "/execute", execute, {
    headers: admin.headers
  });
  assert.equal(repeatExecution.status, 409, JSON.stringify(repeatExecution.body));
  const changedExecution = await admin.client.request(taskPath + "/execute", {
    ...execute,
    expectedRevision: blocked.body.revision,
    planDigest: "0".repeat(64)
  }, {
    headers: admin.headers
  });
  assert.equal(changedExecution.status, 409);
  assert.equal(changedExecution.body.error.code, "ADMIN_TASK_NOT_READY");
  assert.deepEqual(retained(), before);
  assert.deepEqual((await actor.client.request(runPath + "/snapshot")).body, snapshotBefore.body);
  assert.deepEqual((await actor.client.request(`${operationsPath}/environments`)).body, environmentBefore.body);
  const selectedAgain = await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`, {}, {
    headers: actor.headers
  });
  assert.equal(selectedAgain.status, 200);
  assert.equal(selectedAgain.body.runId, runId);
  assert.equal(selectedAgain.body.bindingGeneration, selection.body.bindingGeneration);
  const original = await actor.client.request(`${operationsPath}/originals/runs/${runId}/operations/${originalEnvelope.operationId}`);
  assert.equal(original.status, 200);
  const recoveredOriginal = originalRunResultSchema.parse(original.body);
  assert.equal(recoveredOriginal.actorId, actor.actorId);
  assert.equal(recoveredOriginal.workspaceId, environment.workspaceId);
  assert.equal(recoveredOriginal.runId, runId);
  assert.deepEqual(recoveredOriginal.envelope, originalEnvelope);
  assert.deepEqual(recoveredOriginal.receipt, originalReceipt.body);
  assert.deepEqual(retained(), before);
  t.diagnostic(JSON.stringify({
    environmentId: environment.environmentId,
    runId,
    bindingGeneration: selection.body.bindingGeneration,
    namedAdministrator: admin.actorId,
    approvedEffect: "admin.environment.replace",
    blockedByMaintenance: true,
    operationalEffects: 0,
    retainedNativeOriginals: before.originals.length,
    planningAndApprovalOriginalsRecovered: true
  }));
});
for (const inventory of ["unopened-scenarios", "all-unbound"] as const) test(`protected restore can verify exact ${inventory} inventory without a fabricated run`, {
  timeout: 45000
}, async t => {
  let child: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await child?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, inventory === "all-unbound" ? false : undefined),
    scenario = fixture.resources.workspaces.scenarios,
    operations = fixture.resources.workspaces.operations;
  await fixture.lab.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const frozen = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    }),
    bindings = frozen.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  assert.equal(bindings.length, inventory === "all-unbound" ? 0 : 1);
  assert.equal(frozen.prepare("SELECT generation FROM synthetic_environments WHERE id=?").get(scenario.environmentId)?.generation, 0);
  frozen.close();
  const target = join(fixture.lab.directory, "empty-restore.sqlite"),
    administrator = fixture.accounts.find(account => account.name === "administrator")!,
    restore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", fixture.lab.databasePath, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: administrator.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restore.status, 0, restore.stderr);
  child = await recoveryProcess(fixture.lab.directory, target, Date.now());
  const admin = new ProductClient(child.base);
  assert.equal((await admin.login("ltm.administrator")).status, 200);
  const headers = {
      "X-CSRF-Token": (await admin.session()).body.csrfToken
    },
    restoreId = JSON.parse(restore.stdout).restoreId;
  const listed = await admin.request(operationsPath + "/environments");
  assert.equal(listed.status, 200);
  const empty = listed.body.environments.find((value: any) => value.id === scenario.environmentId);
  assert.equal(empty.generation, 0);
  assert.equal(empty.currentRunId, null);
  assert.deepEqual(empty.executions, []);
  assert.equal(empty.maintenance, true);
  const state = () => {
    const db = new DatabaseSync(target, {
      readOnly: true
    });
    try {
      return {
        runs: db.prepare(`SELECT id,status,clock,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM ${workTable(db)} WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs ORDER BY id`).all(),
        bindings: db.prepare("SELECT * FROM environment_bindings ORDER BY environment_id,generation").all(),
        originals: db.prepare("SELECT * FROM receipts ORDER BY run_id,actor_id,operation_id").all()
      };
    } finally {
      db.close();
    }
  };
  assert.equal((await admin.request(`${operationsPath}/environments/${operations.environmentId}/restore/verify`, {
    requestId: randomUUID(),
    restoreId,
    runId: null,
    bindingGeneration: 0
  }, {
    headers
  })).status, inventory === "all-unbound" ? 200 : 409);
  const before = state(),
    scope = {
      restoreId,
      runId: null,
      bindingGeneration: empty.generation
    },
    root = `${operationsPath}/environments/${scenario.environmentId}/restore`;
  const verified = await admin.request(root + "/verify", {
    requestId: randomUUID(),
    ...scope
  }, {
    headers
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.runId, null);
  const resume = {
      requestId: randomUUID(),
      ...scope,
      verificationId: verified.body.verificationId
    },
    resumed = await admin.request(root + "/resume", resume, {
      headers
    });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  environmentRestoreResumeReceiptSchema.parse(resumed.body);
  assert.equal(resumed.body.runId, null);
  assert.equal(resumed.body.simulationTime, null);
  assert.deepEqual(state(), before);
  const after = await admin.request(operationsPath + "/environments");
  assert.equal(after.body.environments.find((value: any) => value.id === scenario.environmentId).maintenance, false);
  assert.equal(after.body.environments.find((value: any) => value.id === operations.environmentId).maintenance, true);
  const facilitator = new ProductClient(child.base);
  assert.equal((await facilitator.login("ltm.facilitator")).status, 200);
  const facilitatorHeaders = {
      "X-CSRF-Token": (await facilitator.session()).body.csrfToken
    },
    created = await facilitator.request(operationsPath + "/lab/runs", {
      workspaceId: scenario.workspaceId,
      kind: "staff",
      preset: "empty-lab"
    }, {
      headers: facilitatorHeaders
    });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const withLaterExecution = state(),
    original = await admin.request(root + "/resume", resume, {
      headers
    });
  assert.equal(original.status, 200, JSON.stringify(original.body));
  assert.deepEqual(original.body, resumed.body);
  assert.deepEqual(state(), withLaterExecution);
  assert.equal((await admin.request(root + "/resume", {
    ...resume,
    bindingGeneration: 1
  }, {
    headers
  })).status, 409);
  if (inventory === "all-unbound") {
    const operationRoot = `${operationsPath}/environments/${operations.environmentId}/restore`,
      operationScope = {
        restoreId,
        runId: null,
        bindingGeneration: 0
      },
      verifiedOperations = await admin.request(operationRoot + "/verify", {
        requestId: randomUUID(),
        ...operationScope
      }, {
        headers
      });
    assert.equal(verifiedOperations.status, 200, JSON.stringify(verifiedOperations.body));
    const operationResume = {
        requestId: randomUUID(),
        ...operationScope,
        verificationId: verifiedOperations.body.verificationId
      },
      started = await admin.request(operationRoot + "/resume", operationResume, {
        headers
      });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    environmentRestoreResumeReceiptSchema.parse(started.body);
    const scenarioBeforeOps = state().runs.filter(row => row.id === created.body.runId);
    const current = (await admin.request(operationsPath + "/environments")).body.environments.find((value: any) => value.id === operations.environmentId);
    assert.equal(current.maintenance, false);
    assert.equal(current.generation, 1);
    assert.ok(current.currentRunId);
    assert.equal(current.executions[0].status, "active");
    const health = await admin.request(`${operationsPath}/environments/${operations.environmentId}/health?runId=${current.currentRunId}`);
    assert.equal(health.status, 200);
    assert.equal(health.body.clock.speed, 1);
    assert.equal(health.body.clock.effectiveState, "running");
    assert.deepEqual(state().runs.filter(row => row.id === created.body.runId), scenarioBeforeOps);
    assert.equal(started.body.initializedExecution.runId, current.currentRunId);
    const checkpoint = committed(target, current.currentRunId);
    await child.stop("SIGKILL");
    child = await recoveryProcess(fixture.lab.directory, target, Date.now() + 86400000);
    assert.equal(committed(target, current.currentRunId).clock.simulationTime, checkpoint.clock.simulationTime);
    const restarted = new ProductClient(child.base);
    assert.equal((await restarted.login("ltm.administrator")).status, 200);
    const restartHealth = await restarted.request(`${operationsPath}/environments/${operations.environmentId}/health?runId=${current.currentRunId}`);
    assert.equal(restartHealth.status, 200);
    assert.equal(restartHealth.body.clock.effectiveState, "running");
    assert.equal(restartHealth.body.clock.speed, 1);
    const restartedScenario = state().runs.filter(row => row.id === created.body.runId);
    assert.equal(restartedScenario.length, 1);
    assert.equal(restartedScenario[0].state, scenarioBeforeOps[0].state);
    assert.equal(restartedScenario[0].pending, scenarioBeforeOps[0].pending);
    assert.equal(restartedScenario[0].status, "active");
    const restartHeaders = {
      "X-CSRF-Token": (await restarted.session()).body.csrfToken
    };
    const beforeOldResume = state(),
      oldResume = await restarted.request(operationRoot + "/resume", operationResume, {
        headers: restartHeaders
      });
    assert.equal(oldResume.status, 200);
    assert.deepEqual(oldResume.body, started.body);
    assert.deepEqual(state(), beforeOldResume);
  }
});
