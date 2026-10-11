import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ltmEnvironmentFixture, operationsPath } from "../support/ltm-environment-fixture.js";
import { recoveryProcess, retained03Service } from "../support/ltm-recovery-process.js";
import { ProductClient } from "../support/product-identity.js";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
test("a stopped accepted03 service's latest employee pause is adopted once despite its shutdown clock", {
  timeout: 45000
}, async t => {
  let legacy!: Awaited<ReturnType<typeof recoveryProcess>>;
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, async lab => {
      legacy = await recoveryProcess(lab.directory, lab.databasePath, Date.now(), await retained03Service(lab.directory));
      return legacy.base;
    }),
    actor = await fixture.client("facilitator"),
    environmentId = fixture.resources.workspaces.operations.environmentId;
  t.after(() => legacy.stop());
  const selected = await actor.client.request(`${operationsPath}/environments/${environmentId}/select`, {}, {
      headers: actor.headers
    }),
    runId = selected.body.runId;
  const client = new ProductClient(legacy.base);
  assert.equal((await client.login("ltm.facilitator")).status, 200);
  const headers = {
    "X-CSRF-Token": (await client.session()).body.csrfToken
  };
  const workstation = await client.request(`${operationsPath}/runs/${runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers
  });
  assert.equal(workstation.status, 201, JSON.stringify(workstation.body));
  const envelope = {
    operationId: randomUUID(),
    workstationId: workstation.body.workstationId,
    command: "pause",
    expected: {},
    payload: {}
  };
  const paused = await client.request(`${operationsPath}/lab/runs/${runId}/commands`, envelope, {
    headers
  });
  assert.equal(paused.status, 200, JSON.stringify(paused.body));
  await legacy.stop("SIGTERM");
  const modern = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, Date.now());
  t.after(() => modern.stop());
  client.base = modern.base;
  const health = await client.request(`${operationsPath}/environments/${environmentId}/health?runId=${runId}`);
  assert.equal(health.status, 200, JSON.stringify(health.body));
  assert.equal(health.body.clock.desiredState, "paused");
  assert.equal(health.body.clock.effectiveState, "paused");
  const original = await client.request(`${operationsPath}/originals/runs/${runId}/operations/${envelope.operationId}`);
  assert.equal(original.status, 200);
  assert.deepEqual(original.body.envelope, envelope);
  assert.deepEqual(original.body.receipt, paused.body);
});
for (const variant of ["initial-paused-4", "resume-inactivity", "pause-resume-old-pause", "resume-pause-old-resume", "completed-advance"] as const) test(`accepted03 ${variant} adopts exact original order and remains authoritative on second restart`, {
  timeout: 45000
}, async t => {
  let legacy: Awaited<ReturnType<typeof recoveryProcess>> | undefined, modern: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await legacy?.stop();
    await modern?.stop();
  });
  const wall = Date.now(),
    fixture = await ltmEnvironmentFixture(t, {}, false, false, async lab => {
      legacy = await recoveryProcess(lab.directory, lab.databasePath, wall, await retained03Service(lab.directory));
      return legacy.base;
    }),
    actor = await fixture.client("facilitator"),
    environmentId = fixture.resources.workspaces.operations.environmentId;
  const selection = await actor.client.request(`${operationsPath}/environments/${environmentId}/select`, {}, {
      headers: actor.headers
    }),
    runId = selection.body.runId,
    root = `${operationsPath}/lab/runs/${runId}`;
  const station = await actor.client.request(`${operationsPath}/runs/${runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: actor.headers
  });
  assert.equal(station.status, 201);
  const command = async (name: string, payload: unknown = {}) => {
    const envelope = {
      operationId: randomUUID(),
      workstationId: station.body.workstationId,
      command: name,
      expected: {},
      payload
    };
    const reply = await actor.client.request(root + "/commands", envelope, {
      headers: actor.headers
    });
    assert.ok([200, 202].includes(reply.status), JSON.stringify(reply.body));
    return {
      envelope,
      receipt: reply.body
    };
  };
  let desired = "running",
    original: Awaited<ReturnType<typeof command>> | undefined;
  if (variant === "resume-inactivity") {
    original = await command("resume");
    await legacy!.wall(wall + 301000);
    for (let n = 0; n < 300; n++) {
      const db = new DatabaseSync(fixture.lab.databasePath, {
        readOnly: true
      });
      let reason;
      try {
        reason = JSON.parse(String(db.prepare("SELECT clock FROM runs WHERE id=?").get(runId)!.clock)).reason;
      } finally {
        db.close();
      }
      if (reason === "Paused for inactivity") break;
      assert.ok(n < 299, "Historical inactivity must occur without a new activity request.");
      await delay(10);
    }
  }
  if (variant === "pause-resume-old-pause") {
    original = await command("pause");
    await command("resume");
    assert.deepEqual((await actor.client.request(root + "/commands", original.envelope, {
      headers: actor.headers
    })).body, original.receipt);
  }
  if (variant === "resume-pause-old-resume") {
    original = await command("resume");
    await command("pause");
    assert.deepEqual((await actor.client.request(root + "/commands", original.envelope, {
      headers: actor.headers
    })).body, original.receipt);
    desired = "paused";
  }
  if (variant === "completed-advance") {
    original = await command("advance", {
      flightLegId: "leg-308-20261004",
      milestone: "boarding-close"
    });
    for (let n = 0; n < 300; n++) {
      const result = await actor.client.request(`${operationsPath}/originals/runs/${runId}/operations/${original.envelope.operationId}`);
      if (result.body.receipt.outcome.status === "committed") {
        original.receipt = result.body.receipt;
        break;
      }
      assert.ok(n < 299);
      await delay(10);
    }
    desired = "paused";
  }
  await legacy!.stop("SIGTERM");
  const restartWall = variant === "resume-inactivity" ? wall + 301000 : wall;
  modern = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, restartWall);
  actor.client.base = modern.base;
  for (let restart = 0; restart < 2; restart++) {
    const health = await actor.client.request(`${operationsPath}/environments/${environmentId}/health?runId=${runId}`);
    assert.equal(health.status, 200, JSON.stringify(health.body));
    assert.equal(health.body.clock.desiredState, desired);
    assert.equal(health.body.clock.effectiveState, desired);
    assert.equal(health.body.clock.speed, 1);
    if (original) {
      const result = await actor.client.request(`${operationsPath}/originals/runs/${runId}/operations/${original.envelope.operationId}`);
      assert.equal(result.status, 200);
      assert.deepEqual(result.body.envelope, original.envelope);
      assert.deepEqual(result.body.receipt, original.receipt);
    }
    if (restart === 0) {
      await modern.stop("SIGTERM");
      modern = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, restartWall);
      actor.client.base = modern.base;
    }
  }
  t.diagnostic(JSON.stringify({
    historicalService: "accepted03",
    variant,
    runId,
    bindingGeneration: selection.body.bindingGeneration,
    desired,
    actualRestarts: 2,
    clockMode: "controlled-Date-real-timers"
  }));
});
test("accepted03 pending advance retains nonempty exact prefix and establishes deliberate pause before autonomous resume", {
  timeout: 45000
}, async t => {
  const operationId = randomUUID(),
    wall = Date.now();
  let legacy: Awaited<ReturnType<typeof recoveryProcess>> | undefined, modern: Awaited<ReturnType<typeof recoveryProcess>> | undefined;
  t.after(async () => {
    await legacy?.stop("SIGKILL");
    await modern?.stop();
  });
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, async lab => {
      legacy = await recoveryProcess(lab.directory, lab.databasePath, wall, await retained03Service(lab.directory), {
        stopAfterBeats: 2,
        stopOperationId: operationId
      });
      return legacy.base;
    }),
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
  const envelope = {
    operationId,
    workstationId: workstation.body.workstationId,
    command: "advance",
    expected: {},
    payload: {
      flightLegId: "leg-308-20261004",
      milestone: "boarding-close"
    }
  };
  const pending = actor.client.request(`${operationsPath}/lab/runs/${runId}/commands`, envelope, {
    headers: actor.headers
  }).catch(() => undefined);
  const stopped = await legacy!.stopped();
  assert.equal(stopped.beats, 2);
  const db = new DatabaseSync(fixture.lab.databasePath, {
      readOnly: true
    }),
    intent = db.prepare("SELECT * FROM intents WHERE run_id=? AND operation_id=?").get(runId, operationId)!;
  assert.ok(intent);
  const prefix = JSON.parse(String(intent.result));
  assert.equal(prefix.length, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM receipts WHERE run_id=? AND operation_id=?").get(runId, operationId)?.total, 0);
  db.close();
  await legacy!.stop("SIGKILL");
  await pending;
  modern = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall + 86400000);
  actor.client.base = modern.base;
  assert.equal((await actor.client.login("ltm.facilitator")).status, 200);
  const original = await actor.client.request(`${operationsPath}/originals/runs/${runId}/operations/${operationId}`);
  assert.equal(original.status, 200, JSON.stringify(original.body));
  assert.deepEqual(original.body.envelope, envelope);
  assert.equal(original.body.receipt.outcome.status, "committed");
  assert.equal(original.body.receipt.outcome.details.target, intent.target);
  assert.deepEqual(original.body.receipt.outcome.details.beats.slice(0, 2), prefix);
  assert.equal(new Set(original.body.receipt.outcome.details.beats.map((beat: any) => beat.workId)).size, original.body.receipt.outcome.details.beats.length);
  const health = await actor.client.request(`${operationsPath}/environments/${environmentId}/health?runId=${runId}`);
  assert.equal(health.body.clock.desiredState, "paused");
  assert.equal(health.body.clock.effectiveState, "paused");
  assert.equal(health.body.clock.simulationTime, intent.target);
  t.diagnostic(JSON.stringify({
    historicalService: "accepted03",
    actualSignal: "SIGKILL",
    operationId,
    runId,
    prefixWorkIds: prefix.map((beat: any) => beat.workId),
    target: intent.target,
    finalDesired: "paused",
    completedBeats: original.body.receipt.outcome.details.beats.length
  }));
});
