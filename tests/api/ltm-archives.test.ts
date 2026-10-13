import { FULL_RUN_READ_CAPABILITIES, type AdministrationModelIntent } from "@airline/contracts";
import { existsSync, writeFileSync } from "node:fs";
import { namedReaderPeer } from "../support/ltm-reader-process.js";
import { decodePdf417 } from "../support/pdf417-decoder.js";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { identityCommand } from "../support/product-identity.js";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ltmEnvironmentFixture, operationsPath as root } from "../support/ltm-environment-fixture.js";
import { recoveryProcess } from "../support/ltm-recovery-process.js";
import { ProductClient } from "../support/product-identity.js";
const rollingTimetable = {
  version: 1,
  policy: "ltm-operations-v1",
  residentLegLimit: 4,
  pendingWorkLimit: 12000,
  snapshotByteLimit: 16777216
};
async function waitFor<T>(read: () => Promise<T>, matches: (value: T) => boolean, message: string, timeout = 120000) {
  const deadline = Date.now() + timeout;
  let value: T;
  do {
    value = await read();
    if (matches(value)) return value;
    await delay(50);
  } while (Date.now() < deadline);
  throw Error(message + ": " + JSON.stringify(value!));
}
async function eventFor(client: ProductClient, path: string, matches: (event: {
  type: string;
  data: any;
}) => boolean) {
  const abort = new AbortController(),
    response = await fetch(client.base + path, {
      headers: {
        Cookie: client.cookie,
        Origin: client.origin
      },
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)])
    });
  assert.equal(response.status, 200);
  const reader = response.body!.getReader(),
    decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      assert.ok(!chunk.done, "Expected public stream event");
      buffer += decoder.decode(chunk.value, {
        stream: true
      });
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const type = frame.split("\n").find(line => line.startsWith("event: "))?.slice(7),
          data = frame.split("\n").find(line => line.startsWith("data: "))?.slice(6);
        if (type && data) {
          const event = {
            type,
            data: JSON.parse(data)
          };
          if (matches(event)) return event;
        }
      }
    }
  } finally {
    abort.abort();
    await reader.cancel().catch(() => {});
  }
}
test("unattended movement retires only after actual gate arrival and retains truthful incomplete passenger facts", {
  timeout: 180000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false, {
      rollingTimetable
    }),
    wall = Date.now();
  const child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  t.after(() => child.stop());
  child.child.stderr!.once("data", chunk => process.stdout.write("ARCHIVE_DIAGNOSTIC " + String(chunk)));
  const observer = new ProductClient(child.base);
  assert.equal((await observer.login("ltm.observer")).status, 200);
  const headers = {
      "X-CSRF-Token": (await observer.session()).body.csrfToken
    },
    environment = fixture.resources.workspaces.operations;
  const selected = await observer.request(`${root}/environments/${environment.environmentId}/select`, {}, {
    headers
  });
  assert.equal(selected.status, 200);
  const runId = selected.body.runId,
    snapshot = await observer.request(`${root}/runs/${runId}/snapshot`),
    flight = snapshot.body.state.flights.find((f: any) => f.id.startsWith("generated-"));
  assert.ok(flight);
  const archives = () => observer.request(`${root}/runs/${runId}/archives`);
  const initial = await archives();
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body.entries, []);
  await child.wall(wall + Date.parse(flight.estimatedDeparture) - Date.parse(fixture.manifest.referenceTime) + 1000);
  const departed = await waitFor(() => observer.request(`${root}/runs/${runId}/snapshot`), r => !!r.body.state.flights.find((f: any) => f.id === flight.id)?.actualDeparture, "gate departure did not commit");
  assert.equal(departed.body.state.flights.find((f: any) => f.id === flight.id).actualArrival, undefined);
  assert.ok(!(await archives()).body.entries.some((e: any) => e.flightLegId === flight.id));
  await child.wall(wall + Date.parse(flight.estimatedArrival) - Date.parse(fixture.manifest.referenceTime) + 1000);
  await waitFor(() => observer.request(`${root}/runs/${runId}/snapshot`), r => Date.parse(r.body.clock.simulationTime) >= Date.parse(flight.estimatedArrival) + 1000, "arrival target did not settle");
  await child.wall(wall + Date.parse(flight.estimatedArrival) - Date.parse(fixture.manifest.referenceTime) + 5000);
  const retired = await waitFor(archives, r => r.status === 200 && r.body.entries.some((e: any) => e.flightLegId === flight.id), "actual gate arrival did not archive");
  const pages: any[] = [];
  let historyCursor: {
    retiredAt: number;
    flightLegId: string;
  } | null = null;
  do {
    const query = new URLSearchParams({
        limit: "1",
        ...(historyCursor ? {
          before: String(historyCursor.retiredAt),
          beforeFlight: historyCursor.flightLegId
        } : {})
      }),
      page = await observer.request(`${root}/runs/${runId}/archives?${query}`);
    assert.equal(page.status, 200);
    assert.ok(page.body.entries.length <= 1, "Scoped archive display needs a bounded keyset page");
    pages.push(...page.body.entries);
    historyCursor = page.body.nextBefore;
  } while (historyCursor);
  assert.deepEqual(pages, retired.body.entries, "Timestamp ties cannot hide retained dated flights between history pages");
  const entry = retired.body.entries.find((e: any) => e.flightLegId === flight.id),
    detail = await observer.request(`${root}/runs/${runId}/archives/${flight.id}`);
  assert.equal(detail.status, 200);
  const final = detail.body.state.flights[0];
  assert.equal(final.id, flight.id);
  assert.ok(final.actualDeparture && final.actualTakeoff && final.actualLanding && final.actualArrival);
  assert.notEqual(final.mode, "closed");
  assert.equal(final.closedAt, undefined);
  assert.ok(detail.body.state.passengerLegs.some((p: any) => !p.accepted));
  assert.ok(detail.body.state.passengerLegs.every((p: any) => !p.boarded));
  assert.ok(detail.body.work.some((w: any) => w.status === "cancelled" && w.terminalReason === "ORIGIN_SERVICING_ENDED"));
  assert.equal(entry.readOnly, true);
  assert.equal(Date.parse(entry.historyUntil) - Date.parse(entry.retiredAt), 30 * 86400000);
  const live = (await observer.request(`${root}/runs/${runId}/snapshot`)).body;
  assert.ok(!live.state.flights.some((f: any) => f.id === flight.id));
  assert.ok(live.state.flights.length <= 4);
  assert.ok(!live.state.passengerLegs.some((p: any) => p.flightLegId === flight.id));
  const tombstone = await eventFor(observer, `${root}/runs/${runId}/events?after=${snapshot.body.cursor.sequence}`, event => event.data.changes?.tombstones?.some((row: any) => row.collection === "flights" && row.id === flight.id));
  assert.ok(tombstone.data.changes.tombstones.some((row: any) => row.collection === "passengerLegs"));
  const history = await observer.request(`${root}/runs/${runId}/history?flightLegId=${flight.id}`);
  assert.equal(history.status, 200);
  assert.ok(history.body.entries.length >= 4);
});
test("employee delay postpones generated movement; archived command originals recover exactly and new writes reject", {
  timeout: 180000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, true, false, {
      rollingTimetable
    }),
    wall = Date.now();
  const child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  t.after(() => child.stop());
  const desk = new ProductClient(child.base);
  assert.equal((await desk.login("ltm.facilitator")).status, 200);
  const headers = {
      "X-CSRF-Token": (await desk.session()).body.csrfToken
    },
    environment = fixture.resources.workspaces.operations;
  const selected = await desk.request(`${root}/environments/${environment.environmentId}/select`, {}, {
      headers
    }),
    runId = selected.body.runId;
  const snapshot = (await desk.request(`${root}/runs/${runId}/snapshot`)).body,
    flight = snapshot.state.flights.find((f: any) => f.id.startsWith("generated-")),
    person = snapshot.state.passengerLegs.find((p: any) => p.flightLegId === flight.id && !p.hold && snapshot.state.coupons.find((c: any) => c.id === p.couponId)?.status === "usable");
  const admin = new ProductClient(child.base);
  assert.equal((await admin.login("ltm.administrator")).status, 200);
  const adminHeaders = {
      "X-CSRF-Token": (await admin.session()).body.csrfToken
    },
    tenantId = fixture.resources.tenantId,
    schemaRoot = `${root}/platform/workspaces/${environment.workspaceId}/customer-schema`,
    params = new URLSearchParams({
      runId,
      namespace: `synthetic:${runId}`
    }),
    schema = (route: string) => `${schemaRoot}/${route}?${params}`;
  for (const id of ["customer.archive.note.read", "customer.archive.note.write"]) {
    const registered = await admin.request(schema("registry"), {
      id,
      label: id
    }, {
      headers: adminHeaders
    });
    assert.equal(registered.status, 201, JSON.stringify(registered.body));
  }
  const field = {
    fieldId: `custom.${tenantId}.archive-note`,
    namespace: `custom.${tenantId}`,
    tenantId,
    entityKind: "passengerLeg",
    definitionRevision: 1,
    label: "Archive note",
    meaning: "Synthetic employee note",
    owner: "local",
    localScope: "tenant",
    type: {
      kind: "text",
      minLength: 0,
      maxLength: 100
    },
    nullable: true,
    applicability: {
      airlines: ["LTM"],
      stations: [flight.departureStation],
      workspaceIds: []
    },
    permissions: {
      read: ["customer.archive.note.read"],
      write: ["customer.archive.note.write"],
      search: [],
      export: [],
      ai: []
    },
    dependencies: [],
    lifecycle: "active"
  };
  assert.equal((await admin.request(schema("publish"), {
    expectedActiveRevision: 0,
    bundle: {
      contractVersion: 1,
      tenantId,
      bundleId: "archive-note",
      revision: 1,
      fields: [field],
      forms: [],
      layouts: [],
      packs: [],
      mappings: []
    }
  }, {
    headers: adminHeaders
  })).status, 201);
  assert.equal((await admin.request(schema("grants"), {
    actorId: fixture.accounts.find(a => a.name === "facilitator")!.actorId,
    permissions: ["schema.preview", "customer.archive.note.read", "customer.archive.note.write"],
    airlines: ["LTM"],
    stations: [flight.departureStation]
  }, {
    headers: adminHeaders
  })).status, 201);
  const context = (await desk.request(schema("context"))).body;
  let cursor: string | undefined, record: any;
  do {
    const query = await desk.request(schema("query"), {
      contractVersion: 1,
      kind: "passengerLeg",
      fields: {
        required: [field.fieldId],
        optional: []
      },
      filters: [],
      sorts: [],
      limit: 100,
      reader: {
        versions: [1],
        features: []
      },
      ...(cursor ? {
        cursor
      } : {})
    }, {
      headers
    });
    assert.equal(query.status, 200, JSON.stringify(query.body));
    record = query.body.records.find((r: any) => r.record.id === createHash("sha256").update(JSON.stringify([tenantId, `synthetic:${runId}`, "passengerLeg", person.id])).digest("hex").slice(0, 32))?.record;
    cursor = query.body.nextCursor;
  } while (!record && cursor);
  assert.ok(record);
  const edit = {
      operationId: randomUUID(),
      entity: {
        tenantId,
        namespace: record.namespace,
        kind: record.kind,
        id: record.id
      },
      scope: {
        tenantId,
        installationId: context.installation.id,
        environment: context.installation.environment,
        ...context.synthetic
      },
      schemaRevision: 1,
      expectedContributionRevision: 0,
      changes: [{
        fieldId: field.fieldId,
        definitionRevision: 1,
        op: "set",
        value: {
          state: "known",
          value: {
            type: "text",
            value: "retained exact employee intent"
          }
        }
      }]
    },
    editSaved = await desk.request(schema("edits"), edit, {
      headers
    });
  assert.equal(editSaved.status, 201, JSON.stringify(editSaved.body));
  const registered = await desk.request(`${root}/runs/${runId}/workstations`, {
    mode: "lobby",
    station: flight.departureStation
  }, {
    headers
  });
  assert.equal(registered.status, 201);
  const seat = snapshot.state.seats.find((s: any) => s.flightLegId === flight.id && !s.passengerLegId && s.cabin === snapshot.state.coupons.find((c: any) => c.id === person.couponId).cabin),
    command = {
      command: "assignSeat",
      operationId: randomUUID(),
      workstationId: registered.body.workstationId,
      payload: {
        passengerLegId: person.id,
        seat: seat.label
      },
      expected: {
        passengerLegRevision: person.revision,
        targetSeatRevision: seat.revision
      }
    };
  const saved = await desk.request(`${root}/runs/${runId}/commands`, command, {
    headers
  });
  assert.equal(saved.body.outcome.status, "committed");
  const delayed = await desk.request(`${root}/runs/${runId}/commands`, {
    command: "delayFlight",
    operationId: randomUUID(),
    workstationId: registered.body.workstationId,
    payload: {
      flightLegId: flight.id,
      delayMinutes: 60
    },
    expected: {
      flightRevision: flight.revision
    }
  }, {
    headers
  });
  assert.equal(delayed.body.outcome.status, "committed");
  await child.wall(wall + Date.parse(flight.estimatedDeparture) - Date.parse(fixture.manifest.referenceTime) + 1000);
  const before = await waitFor(() => desk.request(`${root}/runs/${runId}/snapshot`), r => Date.parse(r.body.clock.simulationTime) >= Date.parse(flight.estimatedDeparture), "original departure checkpoint did not settle");
  assert.equal(before.body.state.flights.find((f: any) => f.id === flight.id).actualDeparture, undefined);
  await child.wall(wall + Date.parse(flight.estimatedArrival) - Date.parse(fixture.manifest.referenceTime) + 3601000);
  await waitFor(() => desk.request(`${root}/runs/${runId}/snapshot`), r => Date.parse(r.body.clock.simulationTime) >= Date.parse(flight.estimatedArrival) + 3601000, "delayed arrival target did not settle");
  await child.wall(wall + Date.parse(flight.estimatedArrival) - Date.parse(fixture.manifest.referenceTime) + 3605000);
  await waitFor(() => desk.request(`${root}/runs/${runId}/archives/${flight.id}`), r => r.status === 200, "delayed flight did not retire");
  const detail = await desk.request(`${root}/runs/${runId}/archives/${flight.id}`);
  assert.equal(detail.body.state.flights[0].actualDeparture, new Date(Date.parse(flight.estimatedDeparture) + 3600000).toISOString());
  assert.equal(detail.body.state.passengerLegs.find((p: any) => p.id === person.id).seat, seat.label);
  const original = await desk.request(`${root}/originals/runs/${runId}/operations/${command.operationId}`);
  assert.equal(original.status, 200);
  assert.deepEqual(original.body.envelope, command);
  assert.deepEqual(original.body.receipt, saved.body);
  const retry = await desk.request(`${root}/runs/${runId}/commands`, command, {
    headers
  });
  assert.deepEqual(retry.body, saved.body);
  const typedOriginal = await desk.request(`${root}/originals/customer-fields/workspaces/${environment.workspaceId}/operations/${edit.operationId}?${params}`);
  assert.equal(typedOriginal.status, 200, JSON.stringify(typedOriginal.body));
  assert.deepEqual(typedOriginal.body.request, edit);
  assert.deepEqual(typedOriginal.body.receipt, editSaved.body);
  const typedRetry = await desk.request(schema("edits"), edit, {
    headers
  });
  assert.equal(typedRetry.status, 201);
  assert.deepEqual(typedRetry.body, editSaved.body);
  assert.equal((await desk.request(schema("edits"), {
    ...edit,
    changes: [{
      ...edit.changes[0],
      value: {
        state: "known",
        value: {
          type: "text",
          value: "altered intent"
        }
      }
    }]
  }, {
    headers
  })).status, 409);
  assert.equal((await desk.request(schema("edits"), {
    ...edit,
    operationId: randomUUID()
  }, {
    headers
  })).status, 404);
  const altered = await desk.request(`${root}/runs/${runId}/commands`, {
    ...command,
    payload: {
      ...command.payload,
      seat: "20C"
    }
  }, {
    headers
  });
  assert.equal(altered.status, 409);
  const fresh = await desk.request(`${root}/runs/${runId}/commands`, {
    ...command,
    operationId: randomUUID()
  }, {
    headers
  });
  assert.equal(fresh.status, 409);
  assert.equal(fresh.body.error.code, "ARCHIVED_FLIGHT_READ_ONLY");
  const foreign = new ProductClient(child.base);
  assert.equal((await foreign.login("ltm.foreign")).status, 200);
  for (const path of [`${root}/runs/${runId}/archives/${flight.id}`, `${root}/originals/runs/${runId}/operations/${command.operationId}`, `${root}/originals/customer-fields/workspaces/${environment.workspaceId}/operations/${edit.operationId}?${params}`]) {
    const denied = await foreign.request(path);
    assert.ok([403, 404].includes(denied.status), JSON.stringify(denied.body));
    assert.ok(!JSON.stringify(denied.body).includes("retained exact employee intent"));
  }
  const revoked = await admin.request(schema(`grants/${fixture.accounts.find(a => a.name === "facilitator")!.actorId}`), undefined, {
    method: "DELETE",
    headers: adminHeaders
  });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  assert.equal((await desk.request(`${root}/originals/customer-fields/workspaces/${environment.workspaceId}/operations/${edit.operationId}?${params}`)).status, 403);
  assert.equal((await desk.request(schema("edits"), edit, {
    headers
  })).status, 403);
  const pause = {
    command: "pause",
    operationId: randomUUID(),
    workstationId: registered.body.workstationId,
    payload: {},
    expected: {}
  };
  assert.equal((await desk.request(`${root}/runs/${runId}/commands`, pause, {
    headers
  })).body.outcome.status, "committed");
  const historyFloor = Date.parse(detail.body.historyUntil);
  await child.wall(historyFloor - 1);
  assert.equal((await desk.login("ltm.facilitator")).status, 200);
  headers["X-CSRF-Token"] = (await desk.session()).body.csrfToken;
  assert.equal((await desk.request(`${root}/runs/${runId}/archives/${flight.id}`)).status, 200);
  const replay = await eventFor(desk, `${root}/runs/${runId}/events?after=${snapshot.cursor.sequence}`, event => event.type === "resync.required");
  assert.ok(replay.data.floor > snapshot.cursor.sequence);
  const repaired = await desk.request(`${root}/runs/${runId}/snapshot`);
  assert.equal(repaired.status, 200);
  assert.equal(repaired.body.run.status, "active");
  assert.ok(!repaired.body.state.flights.some((row: any) => row.id === flight.id));
  assert.deepEqual((await desk.request(`${root}/originals/runs/${runId}/operations/${command.operationId}`)).body.receipt, saved.body);
  const historyCursor = saved.body.committedCursor.sequence + 1;
  const displayedOriginal = await desk.request(`${root}/runs/${runId}/history?before=${historyCursor}`);
  assert.equal(displayedOriginal.status, 200);
  assert.ok(displayedOriginal.body.entries.some((entry: any) => entry.operationId === command.operationId));
  await child.wall(historyFloor + 1);
  const expiredUnselected = await desk.request(`${root}/runs/${runId}/history?before=${historyCursor}`);
  assert.equal(expiredUnselected.status, 200);
  assert.ok(!expiredUnselected.body.entries.some((entry: any) => entry.operationId === command.operationId), "An unselected page cannot bypass archived display expiry");
  assert.equal((await desk.request(`${root}/runs/${runId}/archives/${flight.id}`)).status, 410);
  assert.equal((await desk.request(`${root}/runs/${runId}/history?flightLegId=${flight.id}`)).status, 410);
  assert.ok(!(await desk.request(`${root}/runs/${runId}/archives`)).body.entries.some((row: any) => row.flightLegId === flight.id));
  assert.deepEqual((await desk.request(`${root}/runs/${runId}/commands`, command, {
    headers
  })).body, saved.body);
  assert.equal((await desk.request(`${root}/runs/${runId}/commands`, {
    ...command,
    payload: {
      ...command.payload,
      seat: "20C"
    }
  }, {
    headers
  })).status, 409);
  assert.equal((await admin.login("ltm.administrator")).status, 200);
  adminHeaders["X-CSRF-Token"] = (await admin.session()).body.csrfToken;
  assert.equal((await admin.request(schema("grants"), {
    actorId: fixture.accounts.find(a => a.name === "facilitator")!.actorId,
    permissions: ["schema.preview", "customer.archive.note.read", "customer.archive.note.write"],
    airlines: ["LTM"],
    stations: [flight.departureStation]
  }, {
    headers: adminHeaders
  })).status, 201);
  assert.deepEqual((await desk.request(`${root}/originals/customer-fields/workspaces/${environment.workspaceId}/operations/${edit.operationId}?${params}`)).body.receipt, editSaved.body);
  assert.deepEqual((await desk.request(schema("edits"), edit, {
    headers
  })).body, editSaved.body);
});
test("supported restore verifies exact archived and resident partitions before explicit resume and process restart", {
  timeout: 180000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false, {
      rollingTimetable
    }),
    wall = Date.now();
  let child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  t.after(() => child.stop());
  const observer = new ProductClient(child.base);
  assert.equal((await observer.login("ltm.observer")).status, 200);
  const environment = fixture.resources.workspaces.operations,
    headers = {
      "X-CSRF-Token": (await observer.session()).body.csrfToken
    };
  const selected = await observer.request(`${root}/environments/${environment.environmentId}/select`, {}, {
      headers
    }),
    runId = selected.body.runId,
    snapshot = (await observer.request(`${root}/runs/${runId}/snapshot`)).body,
    flight = snapshot.state.flights.find((f: any) => f.id.startsWith("generated-"));
  await child.wall(wall + Date.parse(flight.estimatedArrival) - Date.parse(fixture.manifest.referenceTime) + 1000);
  await waitFor(() => observer.request(`${root}/runs/${runId}/snapshot`), r => Date.parse(r.body.clock.simulationTime) >= Date.parse(flight.estimatedArrival) + 1000, "arrival target did not settle");
  await child.wall(wall + Date.parse(flight.estimatedArrival) - Date.parse(fixture.manifest.referenceTime) + 5000);
  const archived = await waitFor(() => observer.request(`${root}/runs/${runId}/archives/${flight.id}`), r => r.status === 200, "generated archive unavailable before backup");
  const facilitator = new ProductClient(child.base);
  assert.equal((await facilitator.login("ltm.facilitator")).status, 200);
  const facilitatorHeaders = {
    "X-CSRF-Token": (await facilitator.session()).body.csrfToken
  };
  await facilitator.request(`${root}/environments/${environment.environmentId}/select`, {}, {
    headers: facilitatorHeaders
  });
  const workstation = await facilitator.request(`${root}/runs/${runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: facilitatorHeaders
  });
  const paused = await facilitator.request(`${root}/runs/${runId}/commands`, {
    command: "pause",
    operationId: randomUUID(),
    workstationId: workstation.body.workstationId,
    payload: {},
    expected: {}
  }, {
    headers: facilitatorHeaders
  });
  assert.equal(paused.body.outcome.status, "committed");
  const live = (await observer.request(`${root}/runs/${runId}/snapshot`)).body,
    plan = (await observer.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${runId}`)).body;
  await child.stop();
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const backup = join(fixture.lab.directory, "archive-supported.sqlite"),
    saved = spawnSync(process.execPath, ["--import", "tsx", "scripts/backup.ts", backup], {
      encoding: "utf8",
      env: {
        ...process.env,
        OPS_DATABASE_PATH: fixture.lab.databasePath
      }
    });
  assert.equal(saved.status, 0, saved.stderr);
  const db = new DatabaseSync(backup, {
      readOnly: true
    }),
    bindings = db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  db.close();
  const target = join(fixture.lab.directory, "archive-restored.sqlite"),
    admin = fixture.accounts.find(a => a.name === "administrator")!,
    restored = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", backup, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: admin.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restored.status, 0, restored.stderr);
  child = await recoveryProcess(fixture.lab.directory, target, wall + 86400000);
  const operator = new ProductClient(child.base);
  assert.equal((await operator.login(admin.username)).status, 200);
  const auth = {
      "X-CSRF-Token": (await operator.session()).body.csrfToken
    },
    scope = {
      restoreId: JSON.parse(restored.stdout).restoreId,
      runId,
      bindingGeneration: selected.body.bindingGeneration
    },
    path = `${root}/environments/${environment.environmentId}/restore`;
  const verified = await operator.request(path + "/verify", {
    requestId: randomUUID(),
    ...scope
  }, {
    headers: auth
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const copy = await operator.request(`${root}/runs/${runId}/archives/${flight.id}`);
  assert.equal(copy.status, 200);
  assert.deepEqual(copy.body, archived.body);
  const before = (await operator.request(`${root}/runs/${runId}/snapshot`)).body;
  assert.deepEqual(before.state, live.state);
  assert.deepEqual((await operator.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${runId}`)).body, plan);
  const resumed = await operator.request(path + "/resume", {
    requestId: randomUUID(),
    ...scope,
    verificationId: verified.body.verificationId
  }, {
    headers: auth
  });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  await child.stop("SIGKILL");
  child = await recoveryProcess(fixture.lab.directory, target, wall + 2 * 86400000);
  operator.base = child.base;
  const after = await operator.request(`${root}/runs/${runId}/archives/${flight.id}`);
  assert.deepEqual(after.body, archived.body);
});
for (const phase of ["before-command-dispatch", "after-command-commit"] as const) test(`reader ${phase} retains its recovery fence and exact pass across movement retirement`, {
  timeout: 180000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, true, false, {
      rollingTimetable: {
        ...rollingTimetable,
        residentLegLimit: 3
      }
    }),
    wall = Date.now(),
    barrier = join(fixture.lab.directory, `archive-${phase}.json`);
  let child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall, undefined, {
    scannerPhase: {
      phase,
      path: barrier
    }
  });
  const peers: Awaited<ReturnType<typeof namedReaderPeer>>[] = [];
  t.after(async () => {
    for (const peer of peers) peer.close();
    await child.stop("SIGKILL");
  });
  const actor = new ProductClient(child.base);
  assert.equal((await actor.login("ltm.facilitator")).status, 200);
  const headers = {
      "X-CSRF-Token": (await actor.session()).body.csrfToken
    },
    environment = fixture.resources.workspaces.operations,
    selected = await actor.request(`${root}/environments/${environment.environmentId}/select`, {}, {
      headers
    }),
    runId = selected.body.runId,
    path = `${root}/runs/${runId}`,
    flightLegId = "leg-102-20261004",
    snapshot = () => actor.request(path + "/snapshot");
  await child.wall(wall + 15 * 60000);
  await waitFor(snapshot, r => Date.parse(r.body.clock.simulationTime) >= Date.parse("2026-10-04T12:15:00.000Z"), "gate checkpoint did not settle");
  const station = await actor.request(path + "/workstations", {
    mode: "gate",
    station: "JFK"
  }, {
    headers
  });
  assert.equal(station.status, 201, JSON.stringify(station.body));
  const readerId = station.body.readerId;
  async function command(command: string, payload: unknown = {}, expected: unknown = {}) {
    const reply = await actor.request(path + "/commands", {
      command,
      operationId: randomUUID(),
      workstationId: station.body.workstationId,
      payload,
      expected
    }, {
      headers
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.outcome.status, "committed", JSON.stringify(reply.body));
    return reply.body;
  }
  await command("pause");
  let state = (await snapshot()).body.state,
    flight = state.flights.find((f: any) => f.id === flightLegId),
    device = state.devices.find((d: any) => d.id === readerId);
  await command("bindReader", {
    flightLegId,
    readerId
  }, {
    flightRevision: flight.revision,
    readerBindingRevision: device.bindingRevision ?? 1
  });
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) {
    state = (await snapshot()).body.state;
    flight = state.flights.find((f: any) => f.id === flightLegId);
    device = state.devices.find((d: any) => d.id === readerId);
    await command("acknowledgeReadiness", {
      flightLegId,
      readerId,
      task
    }, {
      flightRevision: flight.revision,
      readerBindingRevision: device.bindingRevision ?? 1
    });
  }
  flight = (await snapshot()).body.state.flights.find((f: any) => f.id === flightLegId);
  await command("startBoarding", {
    flightLegId,
    readerId
  }, {
    flightRevision: flight.revision
  });
  const enrolled = await actor.request(path + "/scanner/gates", {
    workstationId: station.body.workstationId,
    gateInstanceId: randomUUID()
  }, {
    headers
  });
  assert.equal(enrolled.status, 201);
  peers.push(await namedReaderPeer(actor, runId, {
    role: "gate",
    contextId: enrolled.body.gateContextId,
    token: enrolled.body.gateToken
  }));
  const paired = await actor.request(path + "/scanner/pairings", {
    gateContextId: enrolled.body.gateContextId,
    flightLegId,
    replace: false
  }, {
    headers
  });
  assert.equal(paired.status, 201);
  const pairingId = paired.body.pairing.id,
    emulator = await namedReaderPeer(actor, runId, {
      role: "emulator",
      pairingId,
      token: paired.body.emulatorToken
    });
  peers.push(emulator);
  const readerState = await actor.request(path + `/scanner/state?gateContextId=${enrolled.body.gateContextId}`),
    armed = await actor.request(path + "/scanner/arm", {
      gateContextId: enrolled.body.gateContextId,
      pairingId,
      armVersion: readerState.body.armVersion
    }, {
      headers
    });
  assert.equal(armed.body.canScan, true, JSON.stringify(armed.body));
  const roster = await actor.request(path + `/scanner/pairings/${pairingId}/roster`),
    traveller = roster.body.passengers.find((p: any) => p.currentIssuedReference && !p.boarded && !p.holdReason);
  assert.ok(traveller);
  const passPath = path + `/scanner/pairings/${pairingId}/passes/${traveller.passengerLegId}`,
    issued = await actor.request(passPath);
  assert.equal(issued.status, 200);
  assert.deepEqual(Buffer.from(await decodePdf417(Buffer.from(issued.body.barcode.dataUrl.split(",")[1], "base64"))), Buffer.from(issued.body.rawPayload, "ascii"));
  const arrivalWall = wall + 15 * 60000 + Date.parse(flight.estimatedArrival) - Date.parse("2026-10-04T12:15:00.000Z") + 1000;
  const scanId = randomUUID(),
    frame = {
      type: "scan",
      scanId,
      armId: armed.body.armId,
      rawPayload: issued.body.rawPayload
    };
  emulator.send(frame);
  await waitFor(async () => existsSync(barrier), Boolean, "reader phase barrier was not reached");
  const attempt = (await actor.request(path + `/scanner/pairings/${pairingId}/history`)).body.current.find((s: any) => s.scanId === scanId);
  assert.ok(attempt.operationId);
  await command("resume");
  await child.wall(arrivalWall);
  await waitFor(snapshot, r => Date.parse(r.body.clock.simulationTime) >= Date.parse(flight.estimatedArrival) + 1000, "movement checkpoint did not settle");
  await child.wall(arrivalWall + 5000);
  const beforeRecovery = (await snapshot()).body.state.passengerLegs.find((p: any) => p.id === traveller.passengerLegId);
  if (phase === "before-command-dispatch") {
    const pressured = await actor.request(`${root}/environments/${environment.environmentId}/health?runId=${runId}`);
    assert.equal(pressured.body.generation.status, "degraded");
    assert.equal(pressured.body.generation.reason, "RESIDENT_LEG_LIMIT");
    const plan = await actor.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${runId}`);
    assert.equal(plan.body.cursor, 0);
    assert.equal((await snapshot()).body.state.flights.length, 3);
  }
  if (phase === "before-command-dispatch") {
    const live = (await snapshot()).body.state.flights.find((f: any) => f.id === flightLegId);
    assert.ok(live.actualArrival);
    assert.equal((await actor.request(path + `/archives/${flightLegId}`)).status, 404);
    assert.equal((await actor.request(`${root}/originals/runs/${runId}/operations/${attempt.operationId}`)).status, 404);
  } else {
    await waitFor(() => actor.request(path + `/archives/${flightLegId}`), r => r.status === 200, "known committed scan prevented retirement");
    const retainedPass = await actor.request(passPath);
    assert.equal(retainedPass.status, 200, JSON.stringify(retainedPass.body));
    assert.deepEqual(retainedPass.body, issued.body);
  }
  await child.stop("SIGKILL");
  for (const peer of peers) peer.close();
  child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, arrivalWall + 5000);
  actor.base = child.base;
  const recover = {
      pairingId,
      scanId,
      armId: frame.armId,
      rawPayload: frame.rawPayload
    },
    recovered = await actor.request(path + "/scanner/recover", recover, {
      headers
    });
  assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
  assert.equal(recovered.body.scan.operationId, attempt.operationId);
  assert.equal(recovered.body.scan.rawPayload, frame.rawPayload);
  assert.equal(recovered.body.scan.status, phase === "after-command-commit" ? "boarded" : "rejected");
  await waitFor(() => actor.request(path + `/archives/${flightLegId}`), r => r.status === 200, "resolved original did not allow retirement");
  await waitFor(() => actor.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${runId}`), r => r.body.cursor > 0, "resolved archive did not replenish capacity");
  const graph = (await actor.request(path + `/archives/${flightLegId}`)).body.state;
  if (phase === "before-command-dispatch") assert.deepEqual(graph.passengerLegs.find((p: any) => p.id === traveller.passengerLegId), beforeRecovery);else assert.equal(graph.passengerLegs.find((p: any) => p.id === traveller.passengerLegId).boarded, true);
  const original = await actor.request(`${root}/originals/runs/${runId}/operations/${attempt.operationId}`);
  assert.equal(original.status, 200);
  assert.deepEqual(original.body.receipt, recovered.body.scan.receipt);
  assert.deepEqual((await actor.request(path + "/commands", original.body.envelope, {
    headers
  })).body, original.body.receipt);
  assert.equal((await actor.request(path + "/commands", {
    ...original.body.envelope,
    payload: {
      ...original.body.envelope.payload,
      token: original.body.envelope.payload.token + "X"
    }
  }, {
    headers
  })).status, 409);
  assert.equal((await actor.request(path + "/scanner/recover", {
    ...recover,
    rawPayload: frame.rawPayload + " "
  }, {
    headers
  })).status, 409);
  const finalPass = await actor.request(passPath);
  assert.equal(finalPass.status, 200);
  assert.deepEqual(finalPass.body, issued.body);
  assert.deepEqual(Buffer.from(await decodePdf417(Buffer.from(finalPass.body.barcode.dataUrl.split(",")[1], "base64"))), Buffer.from(frame.rawPayload, "ascii"));
  const retainedRoster = await actor.request(path + `/scanner/pairings/${pairingId}/roster`);
  assert.equal(retainedRoster.status, 200);
  assert.equal(retainedRoster.body.passengers.length, graph.passengerLegs.length);
  assert.equal(retainedRoster.body.passengers.find((p: any) => p.passengerLegId === traveller.passengerLegId).boarded, graph.passengerLegs.find((p: any) => p.id === traveller.passengerLegId).boarded);
  const foreign = new ProductClient(child.base);
  assert.equal((await foreign.login("ltm.foreign")).status, 200);
  assert.ok([403, 404].includes((await foreign.request(passPath)).status));
  let finalRestartWall = arrivalWall + 6000;
  if (phase === "after-command-commit") {
    await child.stop("SIGKILL");
    const renderBarrier = join(fixture.lab.directory, "archive-pass-render.marker");
    child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, arrivalWall + 5500, undefined, {
      scannerPhase: {
        phase: "after-pass-render",
        path: renderBarrier
      }
    });
    actor.base = child.base;
    const heldPass = actor.request(passPath);
    await waitFor(async () => existsSync(renderBarrier), Boolean, "The actual archived PDF417 render continuation did not reach its barrier");
    assert.equal((await actor.request("/api/auth/sign-out", {}, {
      headers
    })).status, 200);
    writeFileSync(renderBarrier + ".release", "");
    assert.equal((await heldPass).status, 401, "A revoked current device session cannot complete an archived pass render");
    assert.equal((await actor.login("ltm.facilitator")).status, 200);
    headers["X-CSRF-Token"] = (await actor.session()).body.csrfToken;
    const pausedHistory = await actor.request(path + "/commands", {
      command: "pause",
      operationId: randomUUID(),
      workstationId: station.body.workstationId,
      expected: {},
      payload: {}
    }, {
      headers
    });
    assert.equal(pausedHistory.body.outcome.status, "committed");
    const displayFloor = Date.parse((await actor.request(path + `/archives/${flightLegId}`)).body.historyUntil);
    await child.wall(displayFloor + 1);
    finalRestartWall = displayFloor + 2;
    assert.equal((await actor.login("ltm.facilitator")).status, 200);
    headers["X-CSRF-Token"] = (await actor.session()).body.csrfToken;
    assert.equal((await actor.request(passPath)).status, 410);
    assert.equal((await actor.request(path + `/scanner/pairings/${pairingId}/roster`)).status, 410);
    const retainedOriginal = await actor.request(path + "/scanner/recover", recover, {
      headers
    });
    assert.equal(retainedOriginal.status, 200);
    assert.deepEqual(retainedOriginal.body.scan.receipt, recovered.body.scan.receipt);
    assert.deepEqual((await actor.request(`${root}/originals/runs/${runId}/operations/${attempt.operationId}`)).body.receipt, recovered.body.scan.receipt);
  }
  await child.stop("SIGKILL");
  assert.equal(identityCommand(fixture.lab.databasePath, "revoke", undefined, "ltm.facilitator").status, 0);
  child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, finalRestartWall);
  actor.base = child.base;
  assert.equal((await actor.request(passPath)).status, 401);
  assert.equal((await actor.request(path + "/scanner/recover", recover, {
    headers
  })).status, 401);
  assert.equal((await actor.request(`${root}/originals/runs/${runId}/operations/${attempt.operationId}`)).status, 401);
});
test("a tighter pending budget rejects the whole supplemental movement program before effects", {
  timeout: 180000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false, {
      rollingTimetable: {
        ...rollingTimetable,
        pendingWorkLimit: 1
      }
    }),
    wall = Date.now(),
    child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  t.after(() => child.stop());
  const observer = new ProductClient(child.base);
  assert.equal((await observer.login("ltm.observer")).status, 200);
  const headers = {
      "X-CSRF-Token": (await observer.session()).body.csrfToken
    },
    environment = fixture.resources.workspaces.operations,
    selected = await observer.request(`${root}/environments/${environment.environmentId}/select`, {}, {
      headers
    }),
    runId = selected.body.runId;
  const before = (await observer.request(`${root}/runs/${runId}/snapshot`)).body,
    flight = before.state.flights.find((f: any) => f.id === "leg-102-20261004");
  await child.wall(wall + Date.parse(flight.estimatedDeparture) - Date.parse(fixture.manifest.referenceTime) + 1000);
  const settled = await waitFor(() => observer.request(`${root}/runs/${runId}/snapshot`), r => Date.parse(r.body.clock.simulationTime) >= Date.parse(flight.estimatedDeparture) + 1000, "budget checkpoint did not settle");
  assert.equal(settled.body.state.flights.find((f: any) => f.id === flight.id).actualDeparture, undefined);
  const health = await observer.request(`${root}/environments/${environment.environmentId}/health?runId=${runId}`);
  assert.equal(health.body.generation.status, "degraded");
  assert.equal(health.body.generation.reason, "PENDING_WORK_LIMIT");
  const plan = await observer.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${runId}`);
  assert.equal(plan.body.cursor, 0);
  assert.equal(plan.body.admissions.length, 3);
  assert.equal(settled.body.state.flights.length, 3);
});
test("continued replenishment admits more than 48 all-time legs with bounded resident records and plan pages", {
  timeout: 360000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false, {
      rollingTimetable
    }),
    wall = Date.now(),
    child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  t.after(() => child.stop());
  const observer = new ProductClient(child.base);
  assert.equal((await observer.login("ltm.observer")).status, 200);
  const headers = {
      "X-CSRF-Token": (await observer.session()).body.csrfToken
    },
    environment = fixture.resources.workspaces.operations,
    selected = await observer.request(`${root}/environments/${environment.environmentId}/select`, {}, {
      headers
    }),
    runId = selected.body.runId,
    planPath = `${root}/environments/${environment.environmentId}/generation-plan?runId=${runId}`;
  let now = wall + 5 * 86400000,
    plan: any,
    snapshot: any;
  const deadline = performance.now() + 280000;
  await child.wall(now);
  do {
    now += 5000;
    await child.wall(now);
    snapshot = await observer.request(`${root}/runs/${runId}/snapshot`);
    assert.equal(snapshot.status, 200);
    assert.ok(snapshot.body.state.flights.length <= 4);
    assert.ok(Buffer.byteLength(JSON.stringify(snapshot.body)) <= rollingTimetable.snapshotByteLimit);
    plan = await observer.request(planPath);
    assert.equal(plan.status, 200);
    if (plan.body.cursor >= 50) break;
    assert.ok(performance.now() < deadline, "Actual scheduler must keep replenishing after safe retirement: " + JSON.stringify({
      cursor: plan.body.cursor,
      clock: snapshot.body.clock
    }));
    await delay(50);
  } while (true);
  const facilitator = new ProductClient(child.base);
  assert.equal((await facilitator.login("ltm.facilitator")).status, 200);
  const facilitatorHeaders = {
    "X-CSRF-Token": (await facilitator.session()).body.csrfToken
  };
  assert.equal((await facilitator.request(`${root}/environments/${environment.environmentId}/select`, {}, {
    headers: facilitatorHeaders
  })).status, 200);
  const station = await facilitator.request(`${root}/runs/${runId}/workstations`, {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: facilitatorHeaders
  });
  assert.equal(station.status, 201);
  const paused = await facilitator.request(`${root}/runs/${runId}/commands`, {
    command: "pause",
    operationId: randomUUID(),
    workstationId: station.body.workstationId,
    expected: {},
    payload: {}
  }, {
    headers: facilitatorHeaders
  });
  assert.equal(paused.body.outcome.status, "committed");
  snapshot = await observer.request(`${root}/runs/${runId}/snapshot`);
  assert.equal(snapshot.status, 200);
  plan = await observer.request(planPath);
  assert.equal(plan.status, 200);
  assert.ok(plan.body.cursor + 3 > 48);
  assert.ok(plan.body.admissions.length <= 48, "All-time admission evidence needs a bounded public page");
  assert.equal(plan.body.totalAdmissions, plan.body.cursor + 3);
  const all: any[] = [...plan.body.admissions];
  let after = plan.body.nextAfterNamespace;
  while (after !== null) {
    const page = await observer.request(planPath + `&afterNamespace=${after}`);
    assert.equal(page.status, 200);
    assert.ok(page.body.admissions.length <= 48);
    assert.ok(page.body.admissions.every((item: any) => item.namespace > after));
    all.push(...page.body.admissions);
    after = page.body.nextAfterNamespace;
  }
  assert.equal(all.length, plan.body.totalAdmissions);
  assert.equal(new Set(all.map(item => item.scheduleKey)).size, all.length);
  assert.equal(new Set(all.map(item => item.flightLegId)).size, all.length);
  const generated = all.filter(item => item.source === "profile");
  assert.deepEqual(generated.map(item => item.namespace), Array.from({
    length: plan.body.cursor
  }, (_, index) => index + 1));
  const plates = generated.flatMap(item => item.bagAllocations.map((allocation: any) => allocation.licensePlate));
  assert.equal(new Set(plates).size, plates.length);
  const archive = await observer.request(`${root}/runs/${runId}/archives`);
  assert.equal(archive.status, 200);
  assert.ok(archive.body.entries.length >= 45);
  const ids = new Set([...snapshot.body.state.flights.map((flight: any) => flight.id), ...archive.body.entries.map((entry: any) => entry.flightLegId)]);
  assert.ok(all.every(item => ids.has(item.flightLegId)));
  const health = await observer.request(`${root}/environments/${environment.environmentId}/health?runId=${runId}`);
  assert.ok(health.body.work.pending + health.body.work.blocked <= rollingTimetable.pendingWorkLimit);
});
test("an employee delay across UTC midnight preserves scheduled dated identity through archived gate arrival", {
  timeout: 180000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false, {
      referenceTime: "2026-10-04T21:00:00.000Z",
      rollingTimetable: {
        ...rollingTimetable,
        residentLegLimit: 3
      }
    }),
    wall = Date.now(),
    child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  t.after(() => child.stop());
  const actor = new ProductClient(child.base);
  assert.equal((await actor.login("ltm.facilitator")).status, 200);
  const headers = {
      "X-CSRF-Token": (await actor.session()).body.csrfToken
    },
    environment = fixture.resources.workspaces.operations,
    selected = await actor.request(`${root}/environments/${environment.environmentId}/select`, {}, {
      headers
    }),
    runId = selected.body.runId,
    path = `${root}/runs/${runId}`,
    before = (await actor.request(path + "/snapshot")).body,
    flight = before.state.flights[0];
  const workstation = await actor.request(path + "/workstations", {
      mode: "lobby",
      station: flight.departureStation
    }, {
      headers
    }),
    delayed = await actor.request(path + "/commands", {
      command: "delayFlight",
      operationId: randomUUID(),
      workstationId: workstation.body.workstationId,
      payload: {
        flightLegId: flight.id,
        delayMinutes: 120
      },
      expected: {
        flightRevision: flight.revision
      }
    }, {
      headers
    });
  assert.equal(delayed.body.outcome.status, "committed", JSON.stringify(delayed.body));
  const estimate = new Date(Date.parse(flight.estimatedArrival) + 120 * 60000).toISOString();
  assert.notEqual(estimate.slice(0, 10), flight.scheduledDeparture.slice(0, 10));
  const arrivalWall = wall + Date.parse(estimate) - Date.parse(fixture.manifest.referenceTime) + 1000;
  await child.wall(arrivalWall);
  await waitFor(() => actor.request(path + "/snapshot"), r => Date.parse(r.body.clock.simulationTime) >= Date.parse(estimate) + 1000, "overnight arrival target did not settle");
  await child.wall(arrivalWall + 5000);
  const archive = await waitFor(() => actor.request(path + `/archives/${flight.id}`), r => r.status === 200, "overnight delayed flight did not retire"),
    retained = archive.body.state.flights[0];
  for (const key of ["id", "originDate", "departureLocalDate", "scheduledDeparture", "scheduledArrival", "operatingCarrier", "flightNumber"]) assert.equal(retained[key], flight[key]);
  assert.equal(retained.actualArrival, estimate);
  assert.equal(retained.actualArrivalStation, flight.arrivalStation);
});
function expectedDatedKeys(canonical: any[], reference: string, horizon: string) {
  const slots = [["600", "JFK", "06:30"], ["601", "BOS", "07:30"], ["602", "ORD", "08:30"], ["603", "ATL", "09:30"], ["604", "JFK", "10:30"], ["605", "BOS", "11:30"], ["606", "ORD", "12:30"], ["607", "ATL", "13:30"], ["608", "JFK", "14:30"], ["609", "BOS", "15:30"], ["610", "ORD", "16:30"], ["611", "ATL", "23:30"]];
  const keys = canonical.map(f => JSON.stringify([f.operatingCarrier, f.flightNumber, f.departureLocalDate, f.departureStation]));
  // Independent UTC minute search through IANA formatting, without generator or domain time resolver.
  for (let day = Date.parse(reference.slice(0, 10)) - 86400000; day <= Date.parse(horizon) + 86400000; day += 86400000) {
    const date = new Date(day).toISOString().slice(0, 10),
      adopted = canonical.filter(f => f.departureLocalDate === date).length;
    for (const [index, [number, origin, time]] of slots.entries()) {
      if (index < adopted) continue;
      const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: origin === "ORD" ? "America/Chicago" : "America/New_York",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
      });
      let found: number | undefined;
      for (let offset = 0; offset < 30 * 60; offset += 30) {
        const instant = day + offset * 60000,
          parts = Object.fromEntries(formatter.formatToParts(instant).map(p => [p.type, p.value]));
        if (`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}` === `${date}T${time}`) {
          assert.equal(found, undefined);
          found = instant;
        }
      }
      assert.notEqual(found, undefined);
      if (found! >= Date.parse(reference) && found! < Date.parse(horizon)) keys.push(JSON.stringify(["LTM", number, date, origin]));
    }
  }
  return keys.sort();
}
test("ordinary 48 resident policy keeps a healthy complete horizon after more than 48 all-time admissions", {
  timeout: 2700000
}, async t => {
  const policy = {
      ...rollingTimetable,
      residentLegLimit: 48
    },
    fixture = await ltmEnvironmentFixture(t, {}, false, false, false, {
      rollingTimetable: policy
    }),
    wall = Date.now(),
    child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall);
  t.after(() => child.stop("SIGKILL"));
  const observer = new ProductClient(child.base);
  assert.equal((await observer.login("ltm.observer")).status, 200);
  const headers = {
      "X-CSRF-Token": (await observer.session()).body.csrfToken
    },
    environment = fixture.resources.workspaces.operations,
    selected = await observer.request(`${root}/environments/${environment.environmentId}/select`, {}, {
      headers
    }),
    runId = selected.body.runId,
    path = `${root}/runs/${runId}`,
    planPath = `${root}/environments/${environment.environmentId}/generation-plan?runId=${runId}`,
    healthPath = `${root}/environments/${environment.environmentId}/health?runId=${runId}`;
  const initial = (await observer.request(path + "/snapshot")).body,
    canonical = initial.state.flights.filter((f: any) => !f.id.startsWith("generated-"));
  assert.equal(canonical.length, 3);
  const initialHealth = await observer.request(healthPath);
  assert.equal(initialHealth.status, 200);
  let now = wall + 3 * 86400000,
    snapshot: any,
    plan: any,
    health: any;
  await child.wall(now);
  const started = performance.now(),
    deadline = started + 2640000;
  let nextSnapshot = 0,
    nextProgress = 0,
    sawCurrentGap = false,
    sawCoveredReady = false;
  const initialKeys = new Set(initial.state.flights.map((flight: any) => JSON.stringify([flight.operatingCarrier, flight.flightNumber, flight.departureLocalDate, flight.departureStation])));
  do {
    now += 5000;
    await child.wall(now);
    health = await observer.request(healthPath);
    plan = await observer.request(planPath);
    assert.equal(health.status, 200);
    assert.equal(plan.status, 200);
    assert.ok(health.body.work.pending + health.body.work.blocked <= policy.pendingWorkLimit);
    if (plan.body.cursor === 23) assert.equal(health.body.generation.lastSuccess, initialHealth.body.generation.lastSuccess, "Computed health cannot rewrite the last successful admission timestamp");
    if (Date.parse(health.body.generation.continuousHorizonUntil) < Date.parse(health.body.clock.simulationTime) + 48 * 3600000) {
      assert.equal(health.body.generation.status, "degraded", "Ready must promise the current committed 48-hour horizon, not only the last successful admission");
      assert.ok(health.body.generation.reason, "The current incomplete horizon must have an explicit diagnostic");
      if (!sawCurrentGap && plan.body.cursor === 23) {
        const expected = expectedDatedKeys(canonical, fixture.manifest.referenceTime, new Date(Date.parse(health.body.clock.simulationTime) + 48 * 3600000).toISOString());
        assert.ok(expected.some(key => !initialKeys.has(key)), "Current degraded horizon requires an independently expected, actually unadmitted dated slot");
        assert.equal(health.body.generation.reason, "HORIZON_REPLENISHING");
        sawCurrentGap = true;
      }
    } else if (plan.body.cursor === 23 && Date.parse(health.body.clock.simulationTime) > Date.parse(fixture.manifest.referenceTime)) {
      assert.equal(health.body.generation.status, "ready");
      assert.equal(health.body.generation.reason, null);
      sawCoveredReady = true;
    }
    const complete = plan.body.cursor + 3 > 48 && health.body.generation.status === "ready" && Date.parse(health.body.generation.continuousHorizonUntil) >= Date.parse(health.body.clock.simulationTime) + 48 * 3600000;
    if (performance.now() >= nextSnapshot || complete) {
      snapshot = await observer.request(path + "/snapshot");
      assert.equal(snapshot.status, 200);
      assert.ok(snapshot.body.state.flights.length <= 48);
      assert.ok(Buffer.byteLength(JSON.stringify(snapshot.body)) <= policy.snapshotByteLimit);
      nextSnapshot = performance.now() + 15000;
    }
    if (performance.now() >= nextProgress) {
      process.stdout.write(JSON.stringify({
        probe: "normal48-real-timers",
        elapsedMs: Math.round(performance.now() - started),
        cursor: plan.body.cursor,
        clock: health.body.clock,
        work: health.body.work,
        generation: health.body.generation,
        resident: snapshot.body.state.flights.length,
        snapshotBytes: Buffer.byteLength(JSON.stringify(snapshot.body)),
        pollCadenceMs: 500,
        snapshotCadenceMs: 15000
      }) + "\n");
      nextProgress = performance.now() + 30000;
    }
    if (complete) break;
    assert.ok(performance.now() < deadline, "Default policy did not settle a healthy horizon: " + JSON.stringify({
      cursor: plan.body.cursor,
      clock: health.body.clock,
      work: health.body.work,
      health: health.body.generation,
      resident: snapshot.body.state.flights.length
    }));
    await delay(500);
  } while (true);
  const all: any[] = [...plan.body.admissions];
  assert.ok(all.length <= 48);
  let after = plan.body.nextAfterNamespace;
  while (after !== null) {
    const page = await observer.request(planPath + `&afterNamespace=${after}`);
    assert.equal(page.status, 200);
    assert.ok(page.body.admissions.length <= 48);
    assert.ok(page.body.admissions.every((item: any) => item.namespace > after));
    all.push(...page.body.admissions);
    after = page.body.nextAfterNamespace;
  }
  assert.ok(sawCoveredReady, "Stale success metadata alone must not degrade a still-complete current slot range");
  assert.ok(sawCurrentGap, "Real catch-up must expose current missing-slot health before later horizon repair");
  assert.equal(all.length, plan.body.totalAdmissions);
  assert.equal(all.length, plan.body.cursor + 3);
  assert.deepEqual(all.map(item => item.scheduleKey).sort(), expectedDatedKeys(canonical, fixture.manifest.referenceTime, health.body.generation.continuousHorizonUntil));
  assert.equal(new Set(all.map(item => item.flightLegId)).size, all.length);
  const archive = await observer.request(path + "/archives");
  assert.equal(archive.status, 200);
  assert.ok(archive.body.entries.length > 0);
  const ids = new Set([...snapshot.body.state.flights.map((f: any) => f.id), ...archive.body.entries.map((entry: any) => entry.flightLegId)]);
  assert.ok(all.every(item => ids.has(item.flightLegId)));
  assert.equal(health.body.generation.reason, null);
  assert.equal((await observer.request(planPath + "&afterNamespace=0")).status, 400);
  assert.equal((await observer.request(planPath + "&afterNamespace=1.5")).status, 400);
});
test("accepted print and ramp dependencies independently fence early employee-observed gate arrival", {
  timeout: 180000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, true, false, {
      rollingTimetable: {
        ...rollingTimetable,
        residentLegLimit: 3
      }
    }),
    wall = Date.now();
  let child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall, undefined, {
    model: fixture.model
  });
  t.after(() => child.stop("SIGKILL"));
  const actor = new ProductClient(child.base);
  assert.equal((await actor.login("ltm.facilitator")).status, 200);
  const headers = {
      "X-CSRF-Token": (await actor.session()).body.csrfToken
    },
    environment = fixture.resources.workspaces.operations,
    selected = await actor.request(`${root}/environments/${environment.environmentId}/select`, {}, {
      headers
    }),
    runId = selected.body.runId,
    path = `${root}/runs/${runId}`,
    flightLegId = "leg-102-20261004",
    snapshot = () => actor.request(path + "/snapshot");
  const gateWall = wall + 15 * 60000;
  await child.wall(gateWall);
  await waitFor(snapshot, r => Date.parse(r.body.clock.simulationTime) >= Date.parse("2026-10-04T12:15:00.000Z"), "dependency boarding checkpoint did not settle");
  const station = await actor.request(path + "/workstations", {
    mode: "gate",
    station: "JFK"
  }, {
    headers
  });
  assert.equal(station.status, 201);
  async function command(command: string, payload: unknown = {}, expected: unknown = {}, workstationId = station.body.workstationId) {
    const reply = await actor.request(path + "/commands", {
      command,
      operationId: randomUUID(),
      workstationId,
      payload,
      expected
    }, {
      headers
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.body.outcome.status, "committed", JSON.stringify(reply.body));
    return reply.body;
  }
  await command("pause");
  let state = (await snapshot()).body.state,
    flight = state.flights.find((f: any) => f.id === flightLegId),
    reader = state.devices.find((d: any) => d.id === station.body.readerId);
  const readerId = reader.id;
  await command("bindReader", {
    flightLegId,
    readerId
  }, {
    flightRevision: flight.revision,
    readerBindingRevision: reader.bindingRevision ?? 1
  });
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) {
    state = (await snapshot()).body.state;
    flight = state.flights.find((f: any) => f.id === flightLegId);
    reader = state.devices.find((d: any) => d.id === readerId);
    await command("acknowledgeReadiness", {
      flightLegId,
      readerId,
      task
    }, {
      flightRevision: flight.revision,
      readerBindingRevision: reader.bindingRevision ?? 1
    });
  }
  flight = (await snapshot()).body.state.flights.find((f: any) => f.id === flightLegId);
  await command("startBoarding", {
    flightLegId,
    readerId
  }, {
    flightRevision: flight.revision
  });
  state = (await snapshot()).body.state;
  const bag = state.bags.find((b: any) => b.accepted && !b.loaded && state.passengerLegs.some((p: any) => p.id === b.passengerLegId && p.flightLegId === flightLegId && !p.boarded && !p.hold));
  assert.ok(bag);
  const person = state.passengerLegs.find((p: any) => p.id === bag.passengerLegId),
    document = state.boardingDocuments.find((d: any) => d.id === person.boardingDocumentId);
  reader = state.devices.find((d: any) => d.id === readerId);
  const boarded = await command("boardPassenger", {
    flightLegId,
    readerId,
    token: document.token
  }, {
    passengerLegRevision: person.revision,
    documentRevision: document.revision,
    readerBindingRevision: reader.bindingRevision ?? 1
  });
  const pendingDiagnostics = await actor.request(path + `/ramp-work?flightLegId=${flightLegId}`);
  assert.equal(pendingDiagnostics.status, 200);
  const pendingRamp = pendingDiagnostics.body.entries.find((entry: any) => entry.work.payload.bagId === bag.id);
  assert.equal(pendingRamp.work.status, "pending");
  assert.equal(pendingRamp.rejection, null);
  state = (await snapshot()).body.state;
  flight = state.flights.find((f: any) => f.id === flightLegId);
  const earlyResolution = await actor.request(path + "/commands", {
    command: "resolveRampWork",
    operationId: randomUUID(),
    workstationId: station.body.workstationId,
    expected: {
      flightRevision: flight.revision,
      bagRevision: bag.revision
    },
    payload: {
      flightLegId,
      bagId: bag.id,
      workId: pendingRamp.work.id,
      attempt: 1,
      workOperationId: pendingRamp.work.operationId,
      rejectedOperationId: randomUUID(),
      reason: "Pending work has no known no-effect original."
    }
  }, {
    headers
  });
  assert.equal(earlyResolution.status, 409);
  const administratorClient = new ProductClient(child.base);
  assert.equal((await administratorClient.login("ltm.administrator")).status, 200);
  const administrationHeaders = {
    "X-CSRF-Token": (await administratorClient.session()).body.csrfToken
  };
  async function grant(capabilities?: string[]) {
    const intent: AdministrationModelIntent = {
      kind: "assign-grant",
      workspace: environment.workspaceId,
      account: "ltm.facilitator",
      role: "facilitator",
      airlines: ["LTM"],
      stations: ["JFK", "BOS", "ORD", "ATL"],
      ...(capabilities ? {
        capabilities
      } : {})
    };
    fixture.model.enqueue({
      intents: [intent]
    });
    const tasks = root + "/platform/agent-tasks",
      planned = await administratorClient.request(tasks, {
        requestId: randomUUID(),
        installationId: fixture.installationId,
        goal: "Apply the exact current native ramp resolution grant transition."
      }, {
        headers: administrationHeaders
      });
    assert.equal(planned.status, 201, JSON.stringify(planned.body));
    const approved = await administratorClient.request(`${tasks}/${planned.body.id}/approve`, {
      requestId: randomUUID(),
      expectedRevision: planned.body.revision,
      planDigest: planned.body.planDigest
    }, {
      headers: administrationHeaders
    });
    assert.equal(approved.status, 200);
    assert.equal((await administratorClient.request(`${tasks}/${planned.body.id}/execute`, {
      expectedRevision: approved.body.revision,
      planDigest: planned.body.planDigest,
      secrets: []
    }, {
      headers: administrationHeaders
    })).status, 200);
    await waitFor(() => administratorClient.request(`${tasks}/${planned.body.id}`), r => r.body.status === "completed", "Current native ramp capability transition did not finish");
  }
  await grant([...FULL_RUN_READ_CAPABILITIES]);
  const withoutLookup = await actor.request(path + "/commands", {
    command: "resolveRampWork",
    operationId: randomUUID(),
    workstationId: station.body.workstationId,
    expected: {
      flightRevision: flight.revision,
      bagRevision: bag.revision
    },
    payload: {
      flightLegId,
      bagId: bag.id,
      workId: pendingRamp.work.id,
      attempt: 1,
      workOperationId: pendingRamp.work.operationId,
      rejectedOperationId: randomUUID(),
      reason: "Current full read without original lookup cannot authorize resolution."
    }
  }, {
    headers
  });
  assert.equal(withoutLookup.status, 403);
  assert.equal(withoutLookup.body.error.code, "ACTION_CAPABILITY_REQUIRED");
  await grant();
  const lobby = await actor.request(path + "/workstations", {
    mode: "lobby",
    station: "JFK"
  }, {
    headers
  });
  assert.equal(lobby.status, 201);
  state = (await snapshot()).body.state;
  const printer = state.devices.find((d: any) => d.type === "passPrinter" && state.workstations.find((w: any) => w.id === lobby.body.workstationId).deviceIds.includes(d.id));
  assert.ok(printer);
  const output = await command("reprintDocument", {
    documentKind: "pass",
    documentId: document.id,
    deviceId: printer.id
  }, {
    documentRevision: document.revision
  }, lobby.body.workstationId);
  const job = output.changes.updates.find((u: any) => u.collection === "printJobs").entity;
  assert.equal(job.state, "pending");
  const observedAt = (await snapshot()).body.clock.simulationTime;
  for (const milestone of ["gate-departure", "takeoff", "landing", "gate-arrival"]) {
    flight = (await snapshot()).body.state.flights.find((f: any) => f.id === flightLegId);
    await command("observeFlightMovement", {
      flightLegId,
      milestone,
      observedAt,
      ...(milestone === "gate-arrival" ? {
        station: flight.arrivalStation
      } : {})
    }, {
      flightRevision: flight.revision
    });
  }
  assert.equal((await actor.request(path + `/archives/${flightLegId}`)).status, 404);
  assert.equal((await snapshot()).body.state.printJobs.find((j: any) => j.id === job.id).state, "pending");
  await child.wall(gateWall + 1000);
  await waitFor(snapshot, r => r.body.state.printJobs.find((j: any) => j.id === job.id)?.state === "succeeded", "accepted print output did not settle");
  assert.equal((await actor.request(path + `/archives/${flightLegId}`)).status, 404, "Accepted ramp work must fence after the print dependency settles");
  assert.equal((await snapshot()).body.state.bags.find((b: any) => b.id === bag.id).loaded, false);
  await command("resume");
  const arrivalWall = wall + Date.parse(flight.estimatedArrival) - Date.parse(fixture.manifest.referenceTime) + 1000;
  await child.wall(arrivalWall + 5000);
  await waitFor(snapshot, r => Date.parse(r.body.clock.simulationTime) >= Date.parse(flight.estimatedArrival) + 1000, "Known employee observations did not settle past the scheduled dependency checkpoints");
  await child.wall(arrivalWall + 10000);
  assert.equal((await actor.request(path + `/archives/${flightLegId}`)).status, 404, "An accepted unresolved ramp intent cannot be implicitly cancelled by arrival");
  const fenced = (await snapshot()).body;
  assert.equal(fenced.state.bags.find((b: any) => b.id === bag.id).loaded, false);
  assert.equal(fenced.state.printJobs.find((j: any) => j.id === job.id).state, "succeeded");
  assert.equal(fenced.state.flights.find((f: any) => f.id === flightLegId).actualArrival, observedAt);
  const health = await actor.request(`${root}/environments/${environment.environmentId}/health?runId=${runId}`);
  assert.ok(health.body.work.blocked >= 1);
  assert.deepEqual((await actor.request(`${root}/originals/runs/${runId}/operations/${boarded.operationId}`)).body.receipt, boarded);
  await child.stop("SIGKILL");
  child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, arrivalWall + 11000);
  actor.base = child.base;
  assert.equal((await actor.request(path + `/archives/${flightLegId}`)).status, 404);
  assert.equal((await snapshot()).body.state.bags.find((b: any) => b.id === bag.id).loaded, false);
  const diagnostics = await actor.request(path + `/ramp-work?flightLegId=${flightLegId}`);
  assert.equal(diagnostics.status, 200);
  const dependency = diagnostics.body.entries.find((entry: any) => entry.work.payload.bagId === bag.id);
  assert.equal(dependency.work.status, "blocked");
  assert.equal(dependency.rejection.receipt.outcome.status, "rejected");
  assert.equal(dependency.rejection.receipt.outcome.code, "MOVEMENT_COMPLETE");
  assert.equal(dependency.rejection.envelope.operationId, dependency.rejection.receipt.operationId);
  const currentBag = fenced.state.bags.find((b: any) => b.id === bag.id),
    currentFlight = fenced.state.flights.find((f: any) => f.id === flightLegId),
    resolution = {
      command: "resolveRampWork",
      operationId: randomUUID(),
      workstationId: station.body.workstationId,
      expected: {
        flightRevision: currentFlight.revision,
        bagRevision: currentBag.revision
      },
      payload: {
        flightLegId,
        bagId: bag.id,
        workId: dependency.work.id,
        attempt: dependency.work.attempt,
        workOperationId: dependency.work.operationId,
        rejectedOperationId: dependency.rejection.receipt.operationId,
        reason: "Known rejected ramp loading after employee-observed departure; retain the unloaded bag."
      }
    };
  const wrong = await actor.request(path + "/commands", {
    ...resolution,
    operationId: randomUUID(),
    payload: {
      ...resolution.payload,
      attempt: resolution.payload.attempt + 1
    }
  }, {
    headers
  });
  assert.equal(wrong.status, 409);
  for (const altered of [{
    payload: {
      ...resolution.payload,
      rejectedOperationId: randomUUID()
    }
  }, {
    payload: {
      ...resolution.payload,
      workOperationId: randomUUID()
    }
  }, {
    expected: {
      ...resolution.expected,
      bagRevision: resolution.expected.bagRevision + 1
    }
  }, {
    expected: {
      ...resolution.expected,
      flightRevision: resolution.expected.flightRevision + 1
    }
  }]) assert.equal((await actor.request(path + "/commands", {
    ...resolution,
    ...altered,
    operationId: randomUUID()
  }, {
    headers
  })).status, 409);
  const foreign = new ProductClient(child.base);
  assert.equal((await foreign.login("ltm.foreign")).status, 200);
  assert.ok([403, 404].includes((await foreign.request(path + `/ramp-work?flightLegId=${flightLegId}`)).status));
  assert.ok([403, 404].includes((await foreign.request(path + "/commands", resolution, {
    headers: {
      "X-CSRF-Token": (await foreign.session()).body.csrfToken
    }
  })).status));
  const desk = new ProductClient(child.base);
  assert.equal((await desk.login("ltm.desk")).status, 200);
  const deskHeaders = {
    "X-CSRF-Token": (await desk.session()).body.csrfToken
  };
  assert.equal((await desk.request(`${root}/environments/${environment.environmentId}/select`, {}, {
    headers: deskHeaders
  })).status, 200);
  const deskStation = await desk.request(path + "/workstations", {
    mode: "lobby",
    station: "JFK"
  }, {
    headers: deskHeaders
  });
  assert.equal(deskStation.status, 201);
  assert.equal((await desk.request(path + "/commands", {
    ...resolution,
    operationId: randomUUID(),
    workstationId: deskStation.body.workstationId
  }, {
    headers: deskHeaders
  })).status, 403);
  const resolved = await actor.request(path + "/commands", resolution, {
    headers
  });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  assert.equal(resolved.body.outcome.code, "RAMP_FAILURE_RESOLVED");
  assert.deepEqual((await actor.request(path + "/commands", resolution, {
    headers
  })).body, resolved.body);
  const archived = await waitFor(() => actor.request(path + `/archives/${flightLegId}`), r => r.status === 200, "Explicit known-rejection ramp resolution did not release retirement");
  assert.equal(archived.body.state.bags.find((b: any) => b.id === bag.id).loaded, false);
  assert.equal(archived.body.state.printJobs.find((j: any) => j.id === job.id).state, "succeeded");
  const saved = archived.body.work.find((w: any) => w.id === dependency.work.id);
  assert.equal(saved.status, "failed");
  assert.equal(saved.terminalReason, "RAMP_LOADING_REJECTED");
  for (const key of ["attempt", "operationId", "payload"]) assert.deepEqual(saved[key], dependency.work[key]);
  assert.equal(saved.resolution.rejectedOperationId, dependency.rejection.receipt.operationId);
  assert.equal(saved.resolution.reason, resolution.payload.reason);
  assert.deepEqual((await actor.request(path + "/commands", resolution, {
    headers
  })).body, resolved.body);
  assert.equal((await actor.request(path + "/commands", {
    ...resolution,
    payload: {
      ...resolution.payload,
      reason: "altered reused resolution"
    }
  }, {
    headers
  })).status, 409);
  await waitFor(() => actor.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${runId}`), r => r.body.cursor > 0, "Authorized ramp resolution did not release cap backpressure");
  await command("pause");
  await child.stop("SIGKILL");
  assert.equal(identityCommand(fixture.lab.databasePath, "assign-operator", undefined, "ltm.administrator").status, 0);
  const backup = join(fixture.lab.directory, "ramp-supported.sqlite"),
    backed = spawnSync(process.execPath, ["--import", "tsx", "scripts/backup.ts", backup], {
      encoding: "utf8",
      env: {
        ...process.env,
        OPS_DATABASE_PATH: fixture.lab.databasePath
      }
    });
  assert.equal(backed.status, 0, backed.stderr);
  const backupDb = new DatabaseSync(backup, {
      readOnly: true
    }),
    bindings = backupDb.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
  backupDb.close();
  const target = join(fixture.lab.directory, "ramp-restored.sqlite"),
    administrator = fixture.accounts.find(account => account.name === "administrator")!,
    restored = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", backup, target], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: administrator.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(restored.status, 0, restored.stderr);
  child = await recoveryProcess(fixture.lab.directory, target, arrivalWall + 86400000);
  const operator = new ProductClient(child.base);
  assert.equal((await operator.login(administrator.username)).status, 200);
  const operatorHeaders = {
      "X-CSRF-Token": (await operator.session()).body.csrfToken
    },
    restorePath = `${root}/environments/${environment.environmentId}/restore`,
    restoreScope = {
      restoreId: JSON.parse(restored.stdout).restoreId,
      runId,
      bindingGeneration: selected.body.bindingGeneration
    },
    verified = await operator.request(restorePath + "/verify", {
      requestId: randomUUID(),
      ...restoreScope
    }, {
      headers: operatorHeaders
    });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  actor.base = child.base;
  assert.deepEqual((await actor.request(path + `/archives/${flightLegId}`)).body, archived.body);
  assert.deepEqual((await actor.request(path + "/commands", resolution, {
    headers
  })).body, resolved.body);
  assert.equal((await operator.request(restorePath + "/resume", {
    requestId: randomUUID(),
    ...restoreScope,
    verificationId: verified.body.verificationId
  }, {
    headers: operatorHeaders
  })).status, 200);
  await child.stop("SIGKILL");
  child = await recoveryProcess(fixture.lab.directory, target, arrivalWall + 2 * 86400000);
  actor.base = child.base;
  assert.deepEqual((await actor.request(path + "/commands", resolution, {
    headers
  })).body, resolved.body);
  assert.equal((await actor.request(path + `/archives/${flightLegId}`)).body.work.find((work: any) => work.id === saved.id).status, "failed");
  await child.stop("SIGKILL");
  // Deliberate backup-interpretation corruption is a restore negative, never an operational write seam.
  const corruptTarget = join(fixture.lab.directory, "ramp-corrupt-restored.sqlite"),
    corruptRestore = spawnSync(process.execPath, ["--import", "tsx", "scripts/restore-ltm.ts", backup, corruptTarget], {
      encoding: "utf8",
      input: JSON.stringify({
        actorId: administrator.actorId,
        accountRevision: 1,
        operatorVersion: 1,
        bindings
      })
    });
  assert.equal(corruptRestore.status, 0, corruptRestore.stderr);
  const corruptScope = {
    ...restoreScope,
    restoreId: JSON.parse(corruptRestore.stdout).restoreId
  };
  const corrupt = new DatabaseSync(corruptTarget),
    row = corrupt.prepare("SELECT record FROM historical_work WHERE run_id=? AND work_id=?").get(runId, saved.id)!,
    changed = JSON.parse(String(row.record));
  changed.order += 1;
  corrupt.prepare("UPDATE historical_work SET record=? WHERE run_id=? AND work_id=?").run(JSON.stringify(changed), runId, saved.id);
  corrupt.close();
  child = await recoveryProcess(fixture.lab.directory, corruptTarget, arrivalWall + 2 * 86400000 + 1000);
  operator.base = child.base;
  assert.equal((await operator.login(administrator.username)).status, 200);
  const corruptHeaders = {
    "X-CSRF-Token": (await operator.session()).body.csrfToken
  };
  const rejected = await operator.request(restorePath + "/verify", {
    requestId: randomUUID(),
    ...corruptScope
  }, {
    headers: corruptHeaders
  });
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error.code, "RESTORE_DATA_INVALID");
  await child.stop("SIGKILL");
  const relabellingResults: any[] = [];
  for (const [index, status] of ["cancelled", "done"].entries()) {
    const relabelled = new DatabaseSync(corruptTarget),
      terminal = JSON.parse(String(row.record));
    terminal.status = status;
    delete terminal.resolution;
    if (status === "cancelled") terminal.terminalReason = "ORIGIN_SERVICING_ENDED";else {
      delete terminal.terminalReason;
      delete terminal.terminalAt;
    }
    relabelled.prepare("UPDATE historical_work SET record=? WHERE run_id=? AND work_id=?").run(JSON.stringify(terminal), runId, saved.id);
    relabelled.close();
    child = await recoveryProcess(fixture.lab.directory, corruptTarget, arrivalWall + 2 * 86400000 + 2000 + index * 1000);
    operator.base = child.base;
    assert.equal((await operator.login(administrator.username)).status, 200);
    const relabelledHeaders = {
        "X-CSRF-Token": (await operator.session()).body.csrfToken
      },
      relabelling = await operator.request(restorePath + "/verify", {
        requestId: randomUUID(),
        ...corruptScope
      }, {
        headers: relabelledHeaders
      });
    relabellingResults.push({
      label: status,
      status: relabelling.status,
      code: relabelling.body.error?.code
    });
    await child.stop("SIGKILL");
  }
  assert.deepEqual(relabellingResults, [{
    label: "cancelled",
    status: 409,
    code: "RESTORE_DATA_INVALID"
  }, {
    label: "done",
    status: 409,
    code: "RESTORE_DATA_INVALID"
  }], "Accepted failed ramp work cannot become unused cancellation or invented loaded completion in strict restore");
  const injected = new DatabaseSync(corruptTarget);
  injected.prepare("UPDATE historical_work SET record=? WHERE run_id=? AND work_id=?").run(String(row.record), runId, saved.id);
  const targetArchive = injected.prepare("SELECT graph FROM flight_archives WHERE run_id=? AND flight_id=?").get(runId, flightLegId)!;
  const targetGraph = JSON.parse(String(targetArchive.graph));
  const differentOriginals = injected.prepare("SELECT receipt FROM receipts WHERE run_id=? AND json_extract(envelope,'$.payload.flightLegId') IS NOT NULL AND json_extract(envelope,'$.payload.flightLegId')<>?").all(runId, flightLegId);
  const unrelatedAudit = differentOriginals.flatMap(original => JSON.parse(String(original.receipt)).changes.updates).find(update => update.collection === "audit" && !targetGraph.audit.some((audit: any) => audit.id === update.entity.id))?.entity;
  assert.ok(unrelatedAudit, "Disposable restore fixture must retain an exact original for a different flight");
  targetGraph.audit.push(unrelatedAudit);
  const injectedGraph = JSON.stringify(targetGraph);
  injected.prepare("UPDATE flight_archives SET graph=?,digest=? WHERE run_id=? AND flight_id=?").run(injectedGraph, createHash("sha256").update(injectedGraph).digest("hex"), runId, flightLegId);
  injected.close();
  child = await recoveryProcess(fixture.lab.directory, corruptTarget, arrivalWall + 2 * 86400000 + 5000);
  operator.base = child.base;
  assert.equal((await operator.login(administrator.username)).status, 200);
  const auditVerification = await operator.request(restorePath + "/verify", {
    requestId: randomUUID(),
    ...corruptScope
  }, {
    headers: {
      "X-CSRF-Token": (await operator.session()).body.csrfToken
    }
  });
  assert.equal(auditVerification.status, 409, "A recomputed archive digest cannot bless audit for an unrelated original target");
  assert.equal(auditVerification.body.error.code, "RESTORE_DATA_INVALID");
});
test('current narrowed access guards historical native, generation and scanner views', {
  timeout: 600000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false, {
      rollingTimetable: {
        version: 1,
        policy: 'ltm-operations-v1',
        residentLegLimit: 3,
        pendingWorkLimit: 12000,
        snapshotByteLimit: 16777216
      }
    }),
    wall = Date.now();
  let child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall, undefined, {
    model: fixture.model
  });
  t.after(() => child.stop("SIGKILL"));
  const actor = new ProductClient(child.base),
    admin = new ProductClient(child.base);
  assert.equal((await actor.login('ltm.facilitator')).status, 200);
  assert.equal((await admin.login('ltm.administrator')).status, 200);
  const headers = {
      'X-CSRF-Token': (await actor.session()).body.csrfToken
    },
    ah = {
      'X-CSRF-Token': (await admin.session()).body.csrfToken
    },
    env = fixture.resources.workspaces.operations;
  const select = await actor.request(`${root}/environments/${env.environmentId}/select`, {}, {
    headers
  });
  assert.equal(select.status, 200);
  const run = select.body.runId,
    path = `${root}/runs/${run}`;
  process.stdout.write('phase ready\n');
  const initialSnapshot = await actor.request(path + '/snapshot');
  await child.wall(wall + 15 * 60000);
  for (let i = 0;; i++) {
    const r = await actor.request(path + '/snapshot');
    if (Date.parse(r.body.clock.simulationTime) >= Date.parse('2026-10-04T12:15:00.000Z')) break;
    assert.ok(i < 1000);
    await delay(25);
  }
  process.stdout.write('phase initial 12:15\n');
  const gateStation = await actor.request(path + '/workstations', {
    mode: 'gate',
    station: 'JFK'
  }, {
    headers
  });
  assert.equal(gateStation.status, 201);
  const scannerFlight = 'leg-102-20261004',
    readerId = gateStation.body.readerId;
  async function command(command: string, payload: any = {}, expected: any = {}, workstationId = gateStation.body.workstationId) {
    const result = await actor.request(path + '/commands', {
      command,
      operationId: randomUUID(),
      workstationId,
      payload,
      expected
    }, {
      headers
    });
    assert.equal(result.body.outcome.status, 'committed', JSON.stringify(result.body));
    return result.body;
  }
  await command('pause');
  let native = (await actor.request(path + '/snapshot')).body.state,
    flight = native.flights.find((f: any) => f.id === scannerFlight),
    device = native.devices.find((d: any) => d.id === readerId);
  await command('bindReader', {
    flightLegId: scannerFlight,
    readerId
  }, {
    flightRevision: flight.revision,
    readerBindingRevision: device.bindingRevision ?? 1
  });
  for (const task of ['gatePrepared', 'aircraftAcknowledged', 'readerAcknowledged']) {
    native = (await actor.request(path + '/snapshot')).body.state;
    flight = native.flights.find((f: any) => f.id === scannerFlight);
    device = native.devices.find((d: any) => d.id === readerId);
    await command('acknowledgeReadiness', {
      flightLegId: scannerFlight,
      readerId,
      task
    }, {
      flightRevision: flight.revision,
      readerBindingRevision: device.bindingRevision ?? 1
    });
  }
  flight = (await actor.request(path + '/snapshot')).body.state.flights.find((f: any) => f.id === scannerFlight);
  await command('startBoarding', {
    flightLegId: scannerFlight,
    readerId
  }, {
    flightRevision: flight.revision
  });
  process.stdout.write('phase boarding ready\n');
  const enrolled = await actor.request(path + '/scanner/gates', {
    workstationId: gateStation.body.workstationId,
    gateInstanceId: randomUUID()
  }, {
    headers
  });
  assert.equal(enrolled.status, 201);
  const gatePeer = await namedReaderPeer(actor, run, {
    role: 'gate',
    contextId: enrolled.body.gateContextId,
    token: enrolled.body.gateToken
  });
  t.after(() => gatePeer.close());
  const paired = await actor.request(path + '/scanner/pairings', {
    gateContextId: enrolled.body.gateContextId,
    flightLegId: scannerFlight,
    replace: false
  }, {
    headers
  });
  assert.equal(paired.status, 201);
  const pairingId = paired.body.pairing.id,
    emulator = await namedReaderPeer(actor, run, {
      role: 'emulator',
      pairingId,
      token: paired.body.emulatorToken
    });
  t.after(() => emulator.close());
  process.stdout.write('phase pairing ready\n');
  const readerState = await actor.request(path + '/scanner/state?gateContextId=' + enrolled.body.gateContextId),
    armed = await actor.request(path + '/scanner/arm', {
      gateContextId: enrolled.body.gateContextId,
      pairingId,
      armVersion: readerState.body.armVersion
    }, {
      headers
    });
  assert.equal(armed.body.canScan, true);
  const roster = await actor.request(path + '/scanner/pairings/' + pairingId + '/roster'),
    traveller = roster.body.passengers.find((p: any) => p.currentIssuedReference && !p.boarded && !p.holdReason);
  assert.ok(traveller);
  const issued = await actor.request(path + '/scanner/pairings/' + pairingId + '/passes/' + traveller.passengerLegId);
  assert.equal(issued.status, 200);
  process.stdout.write('phase issued pass\n');
  const frame = {
    type: 'scan',
    scanId: randomUUID(),
    armId: armed.body.armId,
    rawPayload: issued.body.rawPayload
  };
  emulator.send(frame);
  const scanMessage = await emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === frame.scanId && m.scan.status === 'boarded');
  assert.equal(scanMessage.scan.receipt.outcome.status, 'committed');
  process.stdout.write('phase committed scan\n');
  flight = (await actor.request(path + '/snapshot')).body.state.flights.find((f: any) => f.id === scannerFlight);
  await command('pauseBoarding', {
    flightLegId: scannerFlight
  }, {
    flightRevision: flight.revision
  });
  gatePeer.close();
  emulator.close();
  await command('resume');
  await child.wall(wall + 3 * 86400000);
  let now = wall + 3 * 86400000;
  for (let i = 0;; i++) {
    const plan = await actor.request(`${root}/environments/${env.environmentId}/generation-plan?runId=${run}`);
    assert.equal(plan.status, 200);
    if (i % 20 === 0) process.stdout.write(JSON.stringify({
      phase: 'generation catch-up',
      i,
      cursor: plan.body.cursor
    }) + '\n');
    const inventory = await actor.request(path + '/snapshot');
    assert.equal(inventory.status, 200);
    const simulation = Date.parse(inventory.body.clock.simulationTime);
    if (plan.body.cursor >= 8 && simulation >= Date.parse(fixture.manifest.referenceTime) + 3 * 86400000 && inventory.body.state.flights.some((f:any) => f.departureStation !== 'JFK' && Date.parse(f.estimatedDeparture) - 25 * 60000 > simulation && !f.actualDeparture && !f.actualTakeoff && !f.actualLanding && !f.actualArrival)) break;
    assert.ok(i < 180, 'Public scheduler must admit diverse origins');
    now += 5000;
    await child.wall(now);
    await delay(100);
  }
  const ws = await actor.request(path + '/workstations', {
    mode: 'lobby',
    station: 'JFK'
  }, {
    headers
  });
  assert.equal(ws.status, 201);
  assert.equal((await actor.request(path + '/commands', {
    command: 'pause',
    operationId: randomUUID(),
    workstationId: ws.body.workstationId,
    expected: {},
    payload: {}
  }, {
    headers
  })).body.outcome.status, 'committed');
  let frozen = await actor.request(path + '/snapshot');
  const receivingFlight = frozen.body.state.flights.find((f: any) => f.departureStation !== 'JFK' && Date.parse(f.estimatedDeparture) - 25 * 60000 > Date.parse(frozen.body.clock.simulationTime) && !f.actualDeparture && !f.actualTakeoff && !f.actualLanding && !f.actualArrival);
  assert.ok(receivingFlight, 'A genuinely predeparture allowed receiving target must exist');
  const receivingStation = await actor.request(path + '/workstations', {
    mode: 'gate',
    station: receivingFlight.departureStation
  }, {
    headers
  });
  assert.equal(receivingStation.status, 201);
  const receivingFlightId = receivingFlight.id,
    receivingReader = receivingStation.body.readerId,
    receivingWorkstation = receivingStation.body.workstationId;
  native = (await actor.request(path + '/snapshot')).body.state;
  flight = native.flights.find((f: any) => f.id === receivingFlightId);
  device = native.devices.find((d: any) => d.id === receivingReader);
  await command('bindReader', {
    flightLegId: receivingFlightId,
    readerId: receivingReader
  }, {
    flightRevision: flight.revision,
    readerBindingRevision: device.bindingRevision ?? 1
  }, receivingWorkstation);
  for (const task of ['gatePrepared', 'aircraftAcknowledged', 'readerAcknowledged']) {
    native = (await actor.request(path + '/snapshot')).body.state;
    flight = native.flights.find((f: any) => f.id === receivingFlightId);
    device = native.devices.find((d: any) => d.id === receivingReader);
    await command('acknowledgeReadiness', {
      flightLegId: receivingFlightId,
      readerId: receivingReader,
      task
    }, {
      flightRevision: flight.revision,
      readerBindingRevision: device.bindingRevision ?? 1
    }, receivingWorkstation);
  }
  const receivingWindow = Date.parse(receivingFlight.estimatedDeparture) - 25 * 60000,
    currentSimulation = Date.parse(frozen.body.clock.simulationTime);
  assert.ok(receivingWindow > currentSimulation);
  await command('resume');
  now += receivingWindow - currentSimulation;
  await child.wall(now);
  for (let i = 0;; i++) {
    const checkpoint = await actor.request(path + '/snapshot');
    if (Date.parse(checkpoint.body.clock.simulationTime) >= receivingWindow) break;
    assert.ok(i < 4000, 'Actual beats must reach receiving boarding window');
    await delay(25);
  }
  await command('pause');
  frozen = await actor.request(path + '/snapshot');
  assert.ok(Date.parse(frozen.body.clock.simulationTime) < Date.parse(receivingFlight.estimatedDeparture) - 5 * 60000);
  flight = (await actor.request(path + '/snapshot')).body.state.flights.find((f: any) => f.id === receivingFlightId);
  assert.equal(flight.actualDeparture, undefined);
  await command('startBoarding', {
    flightLegId: receivingFlightId,
    readerId: receivingReader
  }, {
    flightRevision: flight.revision
  }, receivingWorkstation);
  const receivingEnrolled = await actor.request(path + '/scanner/gates', {
    workstationId: receivingWorkstation,
    gateInstanceId: randomUUID()
  }, {
    headers
  });
  assert.equal(receivingEnrolled.status, 201);
  const receivingGate = await namedReaderPeer(actor, run, {
    role: 'gate',
    contextId: receivingEnrolled.body.gateContextId,
    token: receivingEnrolled.body.gateToken
  });
  t.after(() => receivingGate.close());
  const receivingPaired = await actor.request(path + '/scanner/pairings', {
    gateContextId: receivingEnrolled.body.gateContextId,
    flightLegId: receivingFlightId,
    replace: false
  }, {
    headers
  });
  assert.equal(receivingPaired.status, 201);
  const receivingPairing = receivingPaired.body.pairing.id,
    receivingEmulator = await namedReaderPeer(actor, run, {
      role: 'emulator',
      pairingId: receivingPairing,
      token: receivingPaired.body.emulatorToken
    });
  t.after(() => receivingEmulator.close());
  const receivingState = await actor.request(path + '/scanner/state?pairingId=' + receivingPairing),
    receivingArm = await actor.request(path + '/scanner/arm', {
      gateContextId: receivingEnrolled.body.gateContextId,
      pairingId: receivingPairing,
      armVersion: receivingState.body.armVersion
    }, {
      headers
    });
  assert.equal(receivingArm.body.canScan, true);
  const wrongFrame = {
    type: 'scan',
    scanId: randomUUID(),
    armId: receivingArm.body.armId,
    rawPayload: issued.body.rawPayload
  };
  receivingEmulator.send(wrongFrame);
  const wrongScan = (await receivingEmulator.waitFor(m => m.type === 'scan' && m.scan.scanId === wrongFrame.scanId && m.scan.status === 'rejected')).scan;
  assert.equal(wrongScan.flightLegId, receivingFlightId);
  assert.ok(wrongScan.error || wrongScan.receipt?.outcome.status === 'rejected');
  const receivingAdmission = (await actor.request(`${root}/environments/${env.environmentId}/generation-plan?runId=${run}`)).body.admissions.find((entry: any) => entry.flightLegId === receivingFlightId);
  assert.ok(receivingAdmission?.source === 'profile');
  const ownRoster = await actor.request(path + '/scanner/pairings/' + receivingPairing + '/roster');
  assert.equal(ownRoster.status, 200);
  const ownTraveller = ownRoster.body.passengers.find((p: any) => p.currentIssuedReference && !p.boarded && !p.holdReason && !receivingAdmission.baggage.some((bag: any) => bag.passengerLegId === p.passengerLegId));
  assert.ok(ownTraveller, 'An actually issued traveller with no frozen baggage choice must exist');
  const receivingPass = await actor.request(path + '/scanner/pairings/' + receivingPairing + '/passes/' + ownTraveller.passengerLegId);
  assert.equal(receivingPass.status, 200);
  assert.equal(receivingPass.body.flight.id, receivingFlightId);
  const allowedFrame = {
    type: 'scan',
    scanId: randomUUID(),
    armId: receivingArm.body.armId,
    rawPayload: receivingPass.body.rawPayload
  };
  receivingEmulator.send(allowedFrame);
  const allowedScan = (await receivingEmulator.waitFor(m => m.type === 'scan' && m.scan.scanId === allowedFrame.scanId && m.scan.status === 'boarded')).scan;
  assert.equal(allowedScan.receipt.outcome.status, 'committed');
  assert.equal(allowedScan.issuedPass.flight.id, receivingFlightId);
  flight = (await actor.request(path + '/snapshot')).body.state.flights.find((f: any) => f.id === receivingFlightId);
  await command('pauseBoarding', {
    flightLegId: receivingFlightId
  }, {
    flightRevision: flight.revision
  }, receivingWorkstation);
  receivingGate.close();
  receivingEmulator.close();
  const stations = [...new Set<string>(frozen.body.state.flights.map((f: any) => f.departureStation))];
  const archives = await actor.request(path + '/archives');
  assert.equal(archives.status, 200);
  const graphs = [];
  for (const entry of archives.body.entries) {
    const detail = await actor.request(path + '/archives/' + entry.flightLegId);
    assert.equal(detail.status, 200);
    graphs.push({
      entry,
      ...detail.body
    });
  }
  const originals = new Map();
  for (const other of graphs) if (!stations.includes(other.state.flights[0].departureStation)) for (const work of other.work) if (work.kind === 'flight-movement') originals.set(work.operationId, {
    flight: other.state.flights[0],
    work
  });
  const other = graphs.find(detail => !stations.includes(detail.state.flights[0].departureStation));
  assert.ok(other);
  const otherWork = other.work.find((work: any) => work.kind === 'flight-movement' && work.status === 'done');
  assert.ok(otherWork);
  const target = graphs.find(detail => stations.includes(detail.state.flights[0].departureStation) && Date.parse(detail.entry.retiredAt) >= Date.parse(other.entry.retiredAt));
  assert.ok(target);
  const found = {
    stations,
    entry: target.entry,
    graph: target.state,
    unrelated: {
      id: 'audit-' + otherWork.operationId,
      operationId: otherWork.operationId
    },
    otherOriginal: {
      flight: other.state.flights[0],
      work: otherWork
    }
  };
  const excludedHistory = await actor.request(path + '/history?flightLegId=' + found.otherOriginal.flight.id);
  assert.equal(excludedHistory.status, 200);
  const excludedEntry = excludedHistory.body.entries.find((entry: any) => entry.operationId === found.unrelated.operationId);
  assert.ok(excludedEntry, 'Independent original history must identify the exact retained sequence');
  const recoveryBody = {
    pairingId,
    scanId: frame.scanId,
    armId: frame.armId,
    rawPayload: frame.rawPayload
  };
  const authorizedRecovery = await actor.request(path + '/scanner/recover', recoveryBody, {
    headers
  });
  assert.equal(authorizedRecovery.status, 200);
  assert.deepEqual(authorizedRecovery.body.scan.receipt, scanMessage.scan.receipt);
  const authorizedHistory = await actor.request(path + '/scanner/pairings/' + receivingPairing + '/history');
  assert.equal(authorizedHistory.status, 200);
  assert.ok(authorizedHistory.body.current.some((s: any) => s.scanId === wrongFrame.scanId));
  assert.ok(authorizedHistory.body.previousPairings.some((s: any) => s.scanId === frame.scanId));
  await child.stop();
  const barrier = join(fixture.lab.directory, 'historical-response-barrier');
  child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, now, undefined, {
    model: fixture.model,
    scannerPhase: {
      phase: 'before-http-response',
      path: barrier
    }
  });
  actor.base = child.base;
  admin.base = child.base;
  const heldRecovery = actor.request(path + '/scanner/recover', recoveryBody, {
    headers
  });
  for (let i = 0; !existsSync(barrier); i++) {
    assert.ok(i < 500, 'Exact recovery must reach real response await');
    await delay(20);
  }
  const intent: AdministrationModelIntent = {
    kind: 'assign-grant',
    workspace: env.workspaceId,
    account: 'ltm.facilitator',
    role: 'facilitator',
    airlines: ['LTM'],
    stations: found.stations
  };
  fixture.model.enqueue({
    intents: [intent]
  });
  const tasks = root + '/platform/agent-tasks',
    p = await admin.request(tasks, {
      requestId: randomUUID(),
      installationId: fixture.installationId,
      goal: 'Narrow current archive audit probe to every remaining resident origin.'
    }, {
      headers: ah
    });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const approval = await admin.request(`${tasks}/${p.body.id}/approve`, {
    requestId: randomUUID(),
    expectedRevision: p.body.revision,
    planDigest: p.body.planDigest
  }, {
    headers: ah
  });
  assert.equal(approval.status, 200);
  assert.equal((await admin.request(`${tasks}/${p.body.id}/execute`, {
    expectedRevision: approval.body.revision,
    planDigest: p.body.planDigest,
    secrets: []
  }, {
    headers: ah
  })).status, 200);
  let completed = false;
  for (let i = 0; i < 100; i++) {
    const task = await admin.request(`${tasks}/${p.body.id}`);
    if (task.body.status === 'completed') {
      completed = true;
      break;
    }
    assert.notEqual(task.body.status, 'blocked', JSON.stringify(task.body));
    await delay(20);
  }
  assert.ok(completed);
  writeFileSync(barrier + ".release", "");
  const heldResult = await heldRecovery;
  assert.ok([403, 409].includes(heldResult.status), "The receiving archive scope must be checked after the real response await");
  const live = await actor.request(path + '/snapshot');
  assert.equal(live.status, 200, JSON.stringify(live.body));
  const controller = new AbortController(),
    replay = await fetch(actor.base + path + '/events?after=' + initialSnapshot.body.cursor.sequence, {
      headers: {
        Cookie: actor.cookie,
        Origin: actor.origin
      },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    });
  assert.equal(replay.status, 200);
  let replayLeak = false,
    replayRepair = false,
    replayCount = 0;
  const reader = replay.body!.getReader(),
    decoder = new TextDecoder();
  let buffer = '';
  try {
    outer: for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, {
        stream: true
      });
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const type = frame.split('\n').find(line => line.startsWith('event: '))?.slice(7),
          raw = frame.split('\n').find(line => line.startsWith('data: '))?.slice(6);
        if (type === 'resync.required') {
          replayRepair = true;
          break outer;
        }
        if (type === 'transaction' && raw) {
          const event = JSON.parse(raw);
          replayCount++;
          if (event.changes.updates.some((u: any) => u.collection === 'audit' && u.entity.operationId === found.unrelated.operationId)) replayLeak = true;
          if (event.sequence >= live.body.cursor.sequence) break outer;
        }
      }
    }
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
  }
  process.stdout.write(JSON.stringify({
    classification: 'public current narrowed native projection probe',
    stations: found.stations,
    excludedFlight: found.otherOriginal.flight.id,
    excludedOperation: found.unrelated.operationId,
    snapshotLeak: live.body.state.audit.some((a: any) => a.operationId === found.unrelated.operationId),
    replayLeak,
    replayRepair,
    replayCount
  }) + '\n');
  const unscopedHistory = await actor.request(path + '/history?before=' + (excludedEntry.sequence + 1));
  assert.equal(unscopedHistory.status, 200);
  process.stdout.write(JSON.stringify({
    classification: 'public paged unscoped historical current grant probe',
    excludedOperation: excludedEntry.operationId,
    excludedSequence: excludedEntry.sequence,
    excludedFlight: found.otherOriginal.flight.id,
    stations: found.stations,
    disclosed: unscopedHistory.body.entries.some((entry: any) => entry.operationId === excludedEntry.operationId)
  }) + '\n');
  const admissions = await actor.request(`${root}/environments/${env.environmentId}/generation-plan?runId=${run}`);
  assert.equal(admissions.status, 200);
  const generationLeak = admissions.body.admissions.some((entry: any) => !found.stations.includes(JSON.parse(entry.scheduleKey)[3]));
  assert.ok(!found.stations.includes('JFK'), 'Scanner original origin must be absent from narrowed grant');
  const scannerResults = [];
  for (const route of ['/scanner/state?gateContextId=' + enrolled.body.gateContextId, '/scanner/state?gateContextId=' + enrolled.body.gateContextId + '&pairingId=' + pairingId, '/scanner/pairings/' + pairingId + '/history', '/scanner/pairings/' + pairingId + '/roster', '/scanner/pairings/' + pairingId + '/passes/' + traveller.passengerLegId]) {
    const r = await actor.request(path + route);
    scannerResults.push({
      route,
      status: r.status,
      disclosedScan: r.body.current?.some((scan: any) => scan.scanId === frame.scanId),
      disclosedFlight: r.body.pairing?.flightLegId
    });
  }
  const recovered = await actor.request(path + '/scanner/recover', {
    pairingId,
    scanId: frame.scanId,
    armId: frame.armId,
    rawPayload: frame.rawPayload
  }, {
    headers
  });
  scannerResults.push({
    route: '/scanner/recover',
    status: recovered.status,
    disclosedScan: recovered.body.scan?.scanId === frame.scanId
  });
  process.stdout.write(JSON.stringify({
    classification: 'public historical entrypoint batch',
    stations: found.stations,
    unscopedHistoryLeak: unscopedHistory.body.entries.some((e: any) => e.operationId === excludedEntry.operationId),
    generationLeak,
    scannerResults
  }) + '\n');
  assert.ok(!unscopedHistory.body.entries.some((entry: any) => entry.operationId === excludedEntry.operationId), 'History filters exact historical target authority before paging');
  assert.ok(admissions.body.manifest.adopted.every((entry: any) => found.stations.includes(JSON.parse(entry.key)[3])));
  assert.equal(admissions.body.totalAdmissions, admissions.body.admissions.length);
  const scopedScanHistory = await actor.request(path + '/scanner/pairings/' + receivingPairing + '/history');
  assert.equal(scopedScanHistory.status, 200);
  assert.ok(scopedScanHistory.body.current.some((scan: any) => scan.scanId === allowedFrame.scanId), 'An authorized actual scan must remain visible under current scope');
  assert.deepEqual(scopedScanHistory.body.current.find((scan: any) => scan.scanId === allowedFrame.scanId).receipt, allowedScan.receipt);
  assert.ok(!scopedScanHistory.body.current.some((scan: any) => scan.scanId === wrongFrame.scanId), 'An authorized receiving pairing cannot disclose an excluded issuing flight');
  const allowedRecovery = await actor.request(path + '/scanner/recover', {
    pairingId: receivingPairing,
    scanId: allowedFrame.scanId,
    armId: allowedFrame.armId,
    rawPayload: allowedFrame.rawPayload
  }, {
    headers
  });
  assert.equal(allowedRecovery.status, 200);
  assert.deepEqual(allowedRecovery.body.scan.receipt, allowedScan.receipt);
  process.stdout.write(JSON.stringify({
    classification: 'public current receiving and issuance target scope',
    receivingFlightId,
    receivingStation: receivingFlight.departureStation,
    allowedScanId: allowedFrame.scanId,
    wrongScanId: wrongFrame.scanId,
    priorExcludedScanId: frame.scanId,
    visibleCurrent: scopedScanHistory.body.current.map((scan: any) => scan.scanId),
    visiblePrevious: scopedScanHistory.body.previousPairings.map((scan: any) => scan.scanId),
    exactAuthorizedRecovery: allowedRecovery.status
  }) + '\n');
  assert.deepEqual(scopedScanHistory.body.previousPairings, [], 'Authorized selected history cannot carry excluded earlier pairings');
  const wrongRecovery = await actor.request(path + '/scanner/recover', {
    pairingId: receivingPairing,
    scanId: wrongFrame.scanId,
    armId: wrongFrame.armId,
    rawPayload: wrongFrame.rawPayload
  }, {
    headers
  });
  assert.equal(wrongRecovery.status, 403, 'Exact known rejected original still requires current issuance target scope');
  assert.ok(!generationLeak, 'Generation plan must apply current historical origin scope before paging allocations');
  assert.ok(scannerResults.every(r => r.status === 403), 'Every retained scanner read/recovery must apply current exact flight target scope');
  const read = await actor.request(path + '/archives/' + found.entry.flightLegId);
  process.stdout.write(JSON.stringify({
    classification: 'public current narrowed grant archive audit probe',
    stations: found.stations,
    target: found.entry,
    unrelatedAudit: found.unrelated,
    otherFlightOriginal: found.otherOriginal,
    readStatus: read.status,
    readError: read.body.error,
    disclosed: read.body.state?.audit.some((a: any) => a.id === found.unrelated.id),
    sharedMetadataStations: read.body.state?.workstations.map((w: any) => w.station)
  }) + '\n');
  assert.ok(!live.body.state.audit.some((a: any) => a.operationId === found.unrelated.operationId), 'Current native snapshot must hide excluded historical audit');
  assert.ok(!replayLeak, 'Retained native replay must not disclose excluded historical audit');
  assert.equal(read.status, 200);
  assert.ok(read.body.state.audit.some((a: any) => target.work.some((w: any) => w.kind === 'flight-movement' && w.operationId === a.operationId)), 'Authorized archived movement audit must remain exact');
  assert.ok(!read.body.state.audit.some((a: any) => a.id === found.unrelated.id), 'Allowed archive must not disclose operational audit from excluded historical station');
  assert.ok(replayRepair);
  assert.equal(replayCount, 0);
  assert.equal((await actor.request(path + '/archives/' + found.otherOriginal.flight.id)).status, 403);
  const scopedNativeHistory = await actor.request(path + '/history?flightLegId=' + found.entry.flightLegId);
  assert.equal(scopedNativeHistory.status, 200);
  assert.ok(scopedNativeHistory.body.entries.some((entry: any) => target.work.some((work: any) => work.kind === 'flight-movement' && work.operationId === entry.operationId)));
  const scopedWorkstation = await actor.request(path + '/workstations', {
    mode: 'lobby',
    station: found.stations[0]
  }, {
    headers
  });
  assert.equal(scopedWorkstation.status, 201);
  const safeOperation = randomUUID(),
    safeReplay = eventFor(actor, path + '/events?after=' + live.body.cursor.sequence, event => event.type === 'transaction' && event.data.operationId === safeOperation);
  assert.equal((await actor.request(path + '/commands', {
    command: 'pause',
    operationId: safeOperation,
    workstationId: scopedWorkstation.body.workstationId,
    expected: {},
    payload: {}
  }, {
    headers
  })).body.outcome.status, 'committed');
  const safeEvent = await safeReplay;
  assert.equal(safeEvent.data.operationId, safeOperation);
  assert.ok(read.body.state.audit.some((a: any) => target.work.some((w: any) => w.kind === 'flight-movement' && w.operationId === a.operationId)), 'Authorized archived movement audit must remain exact');
  assert.ok(!read.body.state.audit.some((a: any) => a.id === found.unrelated.id), 'Allowed archive must not disclose operational audit from excluded historical station');
});

test('native cross-flight originals and routine audit require every current target', {
  timeout: 600000
}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false, {
      rollingTimetable: {
        version: 1,
        policy: 'ltm-operations-v1',
        residentLegLimit: 3,
        pendingWorkLimit: 12000,
        snapshotByteLimit: 16777216
      }
    }),
    wall = Date.now();
  let child = await recoveryProcess(fixture.lab.directory, fixture.lab.databasePath, wall, undefined, {
    model: fixture.model
  });
  t.after(() => child.stop("SIGKILL"));
  const actor = new ProductClient(child.base),
    admin = new ProductClient(child.base);
  assert.equal((await actor.login('ltm.facilitator')).status, 200);
  assert.equal((await admin.login('ltm.administrator')).status, 200);
  const headers = {
      'X-CSRF-Token': (await actor.session()).body.csrfToken
    },
    ah = {
      'X-CSRF-Token': (await admin.session()).body.csrfToken
    },
    env = fixture.resources.workspaces.operations;
  const select = await actor.request(`${root}/environments/${env.environmentId}/select`, {}, {
    headers
  });
  assert.equal(select.status, 200);
  const run = select.body.runId,
    path = `${root}/runs/${run}`;
  process.stdout.write('phase ready\n');
  const initialSnapshot = await actor.request(path + '/snapshot');
  await child.wall(wall + 15 * 60000);
  for (let i = 0;; i++) {
    const r = await actor.request(path + '/snapshot');
    if (Date.parse(r.body.clock.simulationTime) >= Date.parse('2026-10-04T12:15:00.000Z')) break;
    assert.ok(i < 1000);
    await delay(25);
  }
  process.stdout.write('phase initial 12:15\n');
  const gateStation = await actor.request(path + '/workstations', {
    mode: 'gate',
    station: 'JFK'
  }, {
    headers
  });
  assert.equal(gateStation.status, 201);
  const scannerFlight = 'leg-102-20261004',
    readerId = gateStation.body.readerId;
  async function command(command: string, payload: any = {}, expected: any = {}, workstationId = gateStation.body.workstationId) {
    const result = await actor.request(path + '/commands', {
      command,
      operationId: randomUUID(),
      workstationId,
      payload,
      expected
    }, {
      headers
    });
    assert.equal(result.body.outcome.status, 'committed', JSON.stringify(result.body));
    return result.body;
  }
  await command('pause');
  let native = (await actor.request(path + '/snapshot')).body.state,
    flight = native.flights.find((f: any) => f.id === scannerFlight),
    device = native.devices.find((d: any) => d.id === readerId);
  await command('bindReader', {
    flightLegId: scannerFlight,
    readerId
  }, {
    flightRevision: flight.revision,
    readerBindingRevision: device.bindingRevision ?? 1
  });
  for (const task of ['gatePrepared', 'aircraftAcknowledged', 'readerAcknowledged']) {
    native = (await actor.request(path + '/snapshot')).body.state;
    flight = native.flights.find((f: any) => f.id === scannerFlight);
    device = native.devices.find((d: any) => d.id === readerId);
    await command('acknowledgeReadiness', {
      flightLegId: scannerFlight,
      readerId,
      task
    }, {
      flightRevision: flight.revision,
      readerBindingRevision: device.bindingRevision ?? 1
    });
  }
  flight = (await actor.request(path + '/snapshot')).body.state.flights.find((f: any) => f.id === scannerFlight);
  await command('startBoarding', {
    flightLegId: scannerFlight,
    readerId
  }, {
    flightRevision: flight.revision
  });
  process.stdout.write('phase boarding ready\n');
  const enrolled = await actor.request(path + '/scanner/gates', {
    workstationId: gateStation.body.workstationId,
    gateInstanceId: randomUUID()
  }, {
    headers
  });
  assert.equal(enrolled.status, 201);
  const gatePeer = await namedReaderPeer(actor, run, {
    role: 'gate',
    contextId: enrolled.body.gateContextId,
    token: enrolled.body.gateToken
  });
  t.after(() => gatePeer.close());
  const paired = await actor.request(path + '/scanner/pairings', {
    gateContextId: enrolled.body.gateContextId,
    flightLegId: scannerFlight,
    replace: false
  }, {
    headers
  });
  assert.equal(paired.status, 201);
  const pairingId = paired.body.pairing.id,
    emulator = await namedReaderPeer(actor, run, {
      role: 'emulator',
      pairingId,
      token: paired.body.emulatorToken
    });
  t.after(() => emulator.close());
  process.stdout.write('phase pairing ready\n');
  const readerState = await actor.request(path + '/scanner/state?gateContextId=' + enrolled.body.gateContextId),
    armed = await actor.request(path + '/scanner/arm', {
      gateContextId: enrolled.body.gateContextId,
      pairingId,
      armVersion: readerState.body.armVersion
    }, {
      headers
    });
  assert.equal(armed.body.canScan, true);
  const roster = await actor.request(path + '/scanner/pairings/' + pairingId + '/roster'),
    traveller = roster.body.passengers.find((p: any) => p.currentIssuedReference && !p.boarded && !p.holdReason);
  assert.ok(traveller);
  const issued = await actor.request(path + '/scanner/pairings/' + pairingId + '/passes/' + traveller.passengerLegId);
  assert.equal(issued.status, 200);
  process.stdout.write('phase issued pass\n');
  const frame = {
    type: 'scan',
    scanId: randomUUID(),
    armId: armed.body.armId,
    rawPayload: issued.body.rawPayload
  };
  emulator.send(frame);
  const scanMessage = await emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === frame.scanId && m.scan.status === 'boarded');
  assert.equal(scanMessage.scan.receipt.outcome.status, 'committed');
  process.stdout.write('phase committed scan\n');
  flight = (await actor.request(path + '/snapshot')).body.state.flights.find((f: any) => f.id === scannerFlight);
  await command('pauseBoarding', {
    flightLegId: scannerFlight
  }, {
    flightRevision: flight.revision
  });
  gatePeer.close();
  emulator.close();
  await command('resume');
  await child.wall(wall + 3 * 86400000 - 90 * 60000);
  let now = wall + 3 * 86400000 - 90 * 60000;
  for (let i = 0;; i++) {
    const plan = await actor.request(`${root}/environments/${env.environmentId}/generation-plan?runId=${run}`);
    assert.equal(plan.status, 200);
    if (i % 20 === 0) process.stdout.write(JSON.stringify({
      phase: 'generation catch-up',
      i,
      cursor: plan.body.cursor
    }) + '\n');
    const inventory = await actor.request(path + '/snapshot');
    assert.equal(inventory.status, 200);
    const simulation = Date.parse(inventory.body.clock.simulationTime);
    if (plan.body.cursor >= 8 && simulation >= Date.parse(fixture.manifest.referenceTime) + 3 * 86400000 - 90 * 60000 && ['BOS','ORD'].every(station => inventory.body.state.flights.some((f:any) => f.departureStation === station && Date.parse(f.estimatedDeparture) - (station === 'BOS' ? 30 : 25) * 60000 > simulation && !f.actualDeparture && !f.actualTakeoff && !f.actualLanding && !f.actualArrival))) break;
    assert.ok(i < 180, 'Public scheduler must admit diverse origins');
    now += 5000;
    await child.wall(now);
    await delay(100);
  }
  const ws = await actor.request(path + '/workstations', {
    mode: 'lobby',
    station: 'JFK'
  }, {
    headers
  });
  assert.equal(ws.status, 201);
  assert.equal((await actor.request(path + '/commands', {
    command: 'pause',
    operationId: randomUUID(),
    workstationId: ws.body.workstationId,
    expected: {},
    payload: {}
  }, {
    headers
  })).body.outcome.status, 'committed');
  let frozen = await actor.request(path + '/snapshot');
  const bosBefore = frozen.body.state.flights.find((f:any)=>f.departureStation==='BOS'&&Date.parse(f.estimatedDeparture)-30*60000>Date.parse(frozen.body.clock.simulationTime)&&!f.actualDeparture);
  assert.ok(bosBefore,'BOS must be independently resident before check-in cutoff');
  const bosStation=await actor.request(path+'/workstations',{mode:'lobby',station:'BOS'},{headers});
  assert.equal(bosStation.status,201);
  let bosLeg=frozen.body.state.passengerLegs.find((p:any)=>p.flightLegId===bosBefore.id&&p.seat&&!p.hold&&frozen.body.state.coupons.some((c:any)=>c.id===p.couponId&&c.status==='usable')&&(!p.accepted||frozen.body.state.boardingDocuments.some((d:any)=>d.id===p.boardingDocumentId)));
  assert.ok(bosLeg,'A seated usable BOS traveller must exist');
  if(!bosLeg.accepted) await command('checkIn',{passengerLegId:bosLeg.id},{passengerLegRevision:bosLeg.revision},bosStation.body.workstationId);
  const bosIssued=(await actor.request(path+'/snapshot')).body.state;
  bosLeg=bosIssued.passengerLegs.find((p:any)=>p.id===bosLeg.id);
  const bosDocument=bosIssued.boardingDocuments.find((d:any)=>d.id===bosLeg.boardingDocumentId);
  assert.ok(bosDocument?.token);
  process.stdout.write(JSON.stringify({phase:'actual BOS issuance',flight:bosBefore.id,passenger:bosLeg.id,document:bosDocument.id,simulationTime:frozen.body.clock.simulationTime})+'\n');
  const receivingFlight = frozen.body.state.flights.find((f: any) => f.departureStation === 'ORD' && Date.parse(f.estimatedDeparture)-25*60000>Date.parse(frozen.body.clock.simulationTime) && !f.actualDeparture && !f.actualTakeoff && !f.actualLanding && !f.actualArrival);
  assert.ok(receivingFlight, 'A genuinely predeparture allowed receiving target must exist');
  const receivingStation = await actor.request(path + '/workstations', {
    mode: 'gate',
    station: receivingFlight.departureStation
  }, {
    headers
  });
  assert.equal(receivingStation.status, 201);
  const receivingFlightId = receivingFlight.id,
    receivingReader = receivingStation.body.readerId,
    receivingWorkstation = receivingStation.body.workstationId;
  native = (await actor.request(path + '/snapshot')).body.state;
  flight = native.flights.find((f: any) => f.id === receivingFlightId);
  device = native.devices.find((d: any) => d.id === receivingReader);
  await command('bindReader', {
    flightLegId: receivingFlightId,
    readerId: receivingReader
  }, {
    flightRevision: flight.revision,
    readerBindingRevision: device.bindingRevision ?? 1
  }, receivingWorkstation);
  for (const task of ['gatePrepared', 'aircraftAcknowledged', 'readerAcknowledged']) {
    native = (await actor.request(path + '/snapshot')).body.state;
    flight = native.flights.find((f: any) => f.id === receivingFlightId);
    device = native.devices.find((d: any) => d.id === receivingReader);
    await command('acknowledgeReadiness', {
      flightLegId: receivingFlightId,
      readerId: receivingReader,
      task
    }, {
      flightRevision: flight.revision,
      readerBindingRevision: device.bindingRevision ?? 1
    }, receivingWorkstation);
  }
  const receivingWindow = Date.parse(receivingFlight.estimatedDeparture) - 25 * 60000,
    currentSimulation = Date.parse(frozen.body.clock.simulationTime);
  assert.ok(receivingWindow > currentSimulation);
  await command('resume');
  now += receivingWindow - currentSimulation;
  await child.wall(now);
  for (let i = 0;; i++) {
    const checkpoint = await actor.request(path + '/snapshot');
    if (Date.parse(checkpoint.body.clock.simulationTime) >= receivingWindow) break;
    assert.ok(i < 4000, 'Actual beats must reach receiving boarding window');
    await delay(25);
  }
  await command('pause');
  frozen = await actor.request(path + '/snapshot');
  assert.ok(Date.parse(frozen.body.clock.simulationTime) < Date.parse(receivingFlight.estimatedDeparture) - 5 * 60000);
  flight = (await actor.request(path + '/snapshot')).body.state.flights.find((f: any) => f.id === receivingFlightId);
  assert.equal(flight.actualDeparture, undefined);
  await command('startBoarding', {
    flightLegId: receivingFlightId,
    readerId: receivingReader
  }, {
    flightRevision: flight.revision
  }, receivingWorkstation);
  const receivingEnrolled = await actor.request(path + '/scanner/gates', {
    workstationId: receivingWorkstation,
    gateInstanceId: randomUUID()
  }, {
    headers
  });
  assert.equal(receivingEnrolled.status, 201);
  const receivingGate = await namedReaderPeer(actor, run, {
    role: 'gate',
    contextId: receivingEnrolled.body.gateContextId,
    token: receivingEnrolled.body.gateToken
  });
  t.after(() => receivingGate.close());
  const receivingPaired = await actor.request(path + '/scanner/pairings', {
    gateContextId: receivingEnrolled.body.gateContextId,
    flightLegId: receivingFlightId,
    replace: false
  }, {
    headers
  });
  assert.equal(receivingPaired.status, 201);
  const receivingPairing = receivingPaired.body.pairing.id,
    receivingEmulator = await namedReaderPeer(actor, run, {
      role: 'emulator',
      pairingId: receivingPairing,
      token: receivingPaired.body.emulatorToken
    });
  t.after(() => receivingEmulator.close());
  const receivingState = await actor.request(path + '/scanner/state?pairingId=' + receivingPairing),
    receivingArm = await actor.request(path + '/scanner/arm', {
      gateContextId: receivingEnrolled.body.gateContextId,
      pairingId: receivingPairing,
      armVersion: receivingState.body.armVersion
    }, {
      headers
    });
  assert.equal(receivingArm.body.canScan, true);
  const wrongFrame = {
    type: 'scan',
    scanId: randomUUID(),
    armId: receivingArm.body.armId,
    rawPayload: issued.body.rawPayload
  };
  receivingEmulator.send(wrongFrame);
  const wrongScan = (await receivingEmulator.waitFor(m => m.type === 'scan' && m.scan.scanId === wrongFrame.scanId && m.scan.status === 'rejected')).scan;
  assert.equal(wrongScan.flightLegId, receivingFlightId);
  assert.ok(wrongScan.error || wrongScan.receipt?.outcome.status === 'rejected');
  const receivingAdmission = (await actor.request(`${root}/environments/${env.environmentId}/generation-plan?runId=${run}`)).body.admissions.find((entry: any) => entry.flightLegId === receivingFlightId);
  assert.ok(receivingAdmission?.source === 'profile');
  const ownRoster = await actor.request(path + '/scanner/pairings/' + receivingPairing + '/roster');
  assert.equal(ownRoster.status, 200);
  const ownTraveller = ownRoster.body.passengers.find((p: any) => p.currentIssuedReference && !p.boarded && !p.holdReason && !receivingAdmission.baggage.some((bag: any) => bag.passengerLegId === p.passengerLegId));
  assert.ok(ownTraveller, 'An actually issued traveller with no frozen baggage choice must exist');
  const receivingPass = await actor.request(path + '/scanner/pairings/' + receivingPairing + '/passes/' + ownTraveller.passengerLegId);
  assert.equal(receivingPass.status, 200);
  assert.equal(receivingPass.body.flight.id, receivingFlightId);
  const allowedFrame = {
    type: 'scan',
    scanId: randomUUID(),
    armId: receivingArm.body.armId,
    rawPayload: receivingPass.body.rawPayload
  };
  receivingEmulator.send(allowedFrame);
  const allowedScan = (await receivingEmulator.waitFor(m => m.type === 'scan' && m.scan.scanId === allowedFrame.scanId && m.scan.status === 'boarded')).scan;
  assert.equal(allowedScan.receipt.outcome.status, 'committed');
  assert.equal(allowedScan.issuedPass.flight.id, receivingFlightId);

  native = (await actor.request(path + '/snapshot')).body.state;
  const issuer = native.flights.find((f: any) => f.departureStation === 'BOS' && f.actualTakeoff && !f.actualArrival);
  assert.ok(issuer, 'Independent BOS issuing flight must still be resident in flight');
  const issuerLeg = native.passengerLegs.find((p: any) => p.id === bosLeg.id),
    issuerDocument = native.boardingDocuments.find((d: any) => d.id === issuerLeg.boardingDocumentId);
  assert.ok(issuerDocument?.token);
  device = native.devices.find((d: any) => d.id === receivingReader);
  const crossEnvelope = {command:'boardPassenger',operationId:randomUUID(),workstationId:receivingWorkstation,payload:{flightLegId:receivingFlightId,readerId:receivingReader,token:issuerDocument.token},expected:{passengerLegRevision:issuerLeg.revision,documentRevision:issuerDocument.revision,readerBindingRevision:device.bindingRevision ?? 1}};
  const rejected = await actor.request(path + '/commands', crossEnvelope, {headers});
  assert.equal(rejected.status,422,JSON.stringify(rejected.body));
  assert.equal(rejected.body.outcome.status,'rejected');
  assert.equal(rejected.body.outcome.code,'WRONG_FLIGHT');
  assert.ok(rejected.body.outcome.context.passengerLegs.some((p:any)=>p.id===issuerLeg.id));
  assert.ok(rejected.body.outcome.context.boardingDocuments.some((d:any)=>d.id===issuerDocument.id));
  process.stdout.write(JSON.stringify({phase:'exact native wrong-flight original',operationId:crossEnvelope.operationId,issuer:issuer.id,issuerStation:issuer.departureStation,receiving:receivingFlightId,digest:createHash('sha256').update(JSON.stringify(rejected.body)).digest('hex')})+'\n');
  flight = native.flights.find((f:any)=>f.id===receivingFlightId);
  await command('pauseBoarding',{flightLegId:receivingFlightId},{flightRevision:flight.revision},receivingWorkstation);
  receivingGate.close(); receivingEmulator.close();
  await command('resume');
  const at = Date.parse(issuer.estimatedArrival)+1000,
    before = Date.parse((await actor.request(path+'/snapshot')).body.clock.simulationTime);
  now += at-before;
  await child.wall(now);
  for(let i=0;;i++){
    const archive=await actor.request(path+'/archives/'+issuer.id);
    if(archive.status===200)break;
    assert.ok(i<4000,'Actual simulator gate arrival must retire issuer'); await delay(25);
  }
  await command('pause');
  const fullOriginal=await actor.request(`${root}/originals/runs/${run}/operations/${crossEnvelope.operationId}`),
    fullRetry=await actor.request(path+'/commands',crossEnvelope,{headers});
  assert.equal(fullOriginal.status,200);
  assert.deepEqual(fullOriginal.body.receipt,rejected.body);
  assert.equal(fullRetry.status,422);
  assert.deepEqual(fullRetry.body,rejected.body);
  const fullLive=await actor.request(path+'/snapshot');
  assert.ok(fullLive.body.state.audit.some((a:any)=>a.operationId===crossEnvelope.operationId&&JSON.stringify(a).includes(issuerDocument.id)));
  async function retireObserved(flightId:string){
    for(const [milestone,field] of [['gate-departure','actualDeparture'],['takeoff','actualTakeoff'],['landing','actualLanding'],['gate-arrival','actualArrival']]){
      const current=await actor.request(path+'/snapshot');
      assert.equal(current.status,200);
      const observed=current.body.state.flights.find((f:any)=>f.id===flightId);
      if(!observed) break;
      if(observed[field!]) continue;
      const station=await actor.request(path+'/workstations',{mode:'lobby',station:observed.departureStation},{headers});
      assert.equal(station.status,201);
      await command('observeFlightMovement',{flightLegId:flightId,milestone,observedAt:current.body.clock.simulationTime,...(milestone==='gate-arrival'?{station:observed.arrivalStation}:{})},{flightRevision:observed.revision},station.body.workstationId);
    }
    for(let i=0;i<1000;i++){
      const archive=await actor.request(path+'/archives/'+flightId);
      if(archive.status===200)return archive;
      assert.equal(archive.status,404,JSON.stringify(archive.body));
      now+=5000;await child.wall(now);await delay(25);
    }
    throw Error('Explicit employee observations must retire settled receiving graph');
  }
  const receivingArchive=await retireObserved(receivingFlightId);
  assert.ok(receivingArchive.body.state.audit.some((a:any)=>a.operationId===crossEnvelope.operationId&&JSON.stringify(a).includes(issuerDocument.id)));
  // All current resident origins remain permitted. No grant is widened by a read.
  for(let i=0;i<1000;i++){
    const current=await actor.request(path+'/snapshot');
    const bos=current.body.state.flights.find((f:any)=>f.departureStation==='BOS');
    // A partially replenished resident graph can still admit another BOS leg.
    // Require a full paused partition and use that same public snapshot.
    if(!bos&&current.body.state.flights.length===3){frozen=current;break;}
    if(bos)await retireObserved(bos.id);
    else await delay(25);
    assert.ok(i<999,'A full current resident scope without BOS must be reachable');
  }
  assert.equal(frozen.body.clock.state,'paused');
  assert.equal(frozen.body.state.flights.length,3);
  const stations=[...new Set<string>(frozen.body.state.flights.map((f:any)=>f.departureStation))];
  assert.ok(!stations.includes('BOS'),'Current full resident scope can exclude retired BOS');
  const intent: AdministrationModelIntent = {
    kind: 'assign-grant',
    workspace: env.workspaceId,
    account: 'ltm.facilitator',
    role: 'facilitator',
    airlines: ['LTM'],
    stations: stations
  };
  fixture.model.enqueue({
    intents: [intent]
  });
  const tasks = root + '/platform/agent-tasks',
    p = await admin.request(tasks, {
      requestId: randomUUID(),
      installationId: fixture.installationId,
      goal: 'Narrow current archive audit probe to every remaining resident origin.'
    }, {
      headers: ah
    });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const approval = await admin.request(`${tasks}/${p.body.id}/approve`, {
    requestId: randomUUID(),
    expectedRevision: p.body.revision,
    planDigest: p.body.planDigest
  }, {
    headers: ah
  });
  assert.equal(approval.status, 200);
  assert.equal((await admin.request(`${tasks}/${p.body.id}/execute`, {
    expectedRevision: approval.body.revision,
    planDigest: p.body.planDigest,
    secrets: []
  }, {
    headers: ah
  })).status, 200);
  let completed = false;
  for (let i = 0; i < 100; i++) {
    const task = await admin.request(`${tasks}/${p.body.id}`);
    if (task.body.status === 'completed') {
      completed = true;
      break;
    }
    assert.notEqual(task.body.status, 'blocked', JSON.stringify(task.body));
    await delay(20);
  }
  assert.ok(completed);

  const live=await actor.request(path+'/snapshot');
  assert.equal(live.status,200,JSON.stringify(live.body));
  const original=await actor.request(`${root}/originals/runs/${run}/operations/${crossEnvelope.operationId}`),
    retry=await actor.request(path+'/commands',crossEnvelope,{headers});
  const hasForeign=(v:any)=>JSON.stringify(v).includes(issuerDocument.id);
  const snapshotLeak=live.body.state.audit.some((a:any)=>a.operationId===crossEnvelope.operationId&&hasForeign(a));
  process.stdout.write(JSON.stringify({phase:'public post-narrow cross-target native verdict',stations,snapshotLeak,originalStatus:original.status,originalLeak:hasForeign(original.body),retryStatus:retry.status,retryLeak:hasForeign(retry.body),exactOriginal:original.status===200&&JSON.stringify(original.body.receipt)===JSON.stringify(rejected.body),exactRetry:retry.status===200&&JSON.stringify(retry.body)===JSON.stringify(rejected.body)})+'\n');
  assert.equal(original.status,403,'Exact native original must authorize both receiving and issuing graphs');
  assert.equal(retry.status,403,'Exact retry cannot disclose foreign rejection context');
  assert.ok(!snapshotLeak,'Native snapshot audit cannot disclose retired issuing graph');
  const scopedArchive=await actor.request(path+'/archives/'+receivingFlightId);
  assert.equal(scopedArchive.status,200,JSON.stringify(scopedArchive.body));
  assert.ok(!scopedArchive.body.state.audit.some((a:any)=>a.operationId===crossEnvelope.operationId));
  assert.ok(scopedArchive.body.state.audit.some((a:any)=>a.operationId===allowedScan.receipt.operationId),'Permitted receiving boarding receipt stays visible');
  assert.ok(scopedArchive.body.state.passengerLegs.some((p:any)=>p.id===ownTraveller.passengerLegId&&p.boarded));
  process.stdout.write(JSON.stringify({phase:'scoped receiving archive',status:scopedArchive.status,crossRowAbsent:true,ownReceiptPresent:true})+'\n');
});
