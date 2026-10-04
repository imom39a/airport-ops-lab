import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createService } from "../../apps/service/src/service.ts";
import { setTimeout as delay } from "node:timers/promises";
import {
  operationalHistorySchema,
  type CommandName,
  type JournalEvent,
} from "@airline/contracts";
import { harness, counts, testOrigin } from "./helpers.ts";

test("reset tells old subscribers the replacement identity without granting its snapshot", async (t) => {
  const lab = await harness({ schedulerIntervalMs: 100000 });
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  await owner.createRun("normal", "staff");
  await owner.register();
  const invite = await owner.request(`/runs/${owner.runId}/invitations`, {
    role: "airport-agent",
  });
  const shared = await lab.client();
  const joined = await shared.request("/invitations/redeem", {
    token: invite.body.token,
  });
  shared.runId = joined.body.runId;
  const before = await shared.snapshot();
  const abort = new AbortController();
  t.after(() => abort.abort());
  const stream = await fetch(
    `${lab.base}/api/v1/runs/${owner.runId}/events?after=${before.cursor.sequence}`,
    {
      headers: { Cookie: shared.cookie },
      signal: abort.signal,
    },
  );
  assert.equal(stream.status, 200);
  const reset = await owner.command("reset");
  assert.equal(reset.status, 200);
  const replacement = reset.body.outcome.details.replacementRunId;
  assert.equal(
    reset.body.outcome.details.snapshot.runId,
    replacement,
    "The owner receipt retains its authorized replacement snapshot.",
  );
  assert.equal(
    (await shared.request(`/runs/${replacement}/snapshot`)).status,
    403,
  );
  const frames = await stream.text();
  const transactions = frames
    .split("\n\n")
    .filter((frame) => frame.includes("event: transaction"))
    .map(
      (frame) =>
        JSON.parse(
          frame
            .split("\n")
            .find((line) => line.startsWith("data:"))!
            .slice(5),
        ) as JournalEvent,
    );
  const replaced = transactions.find((event) => event.type === "run.replaced")!;
  assert.ok(
    replaced,
    "The old stream must deliver its fencing fact and terminate.",
  );
  assert.equal(replaced.run?.replacementRunId, replacement);
  assert.deepEqual(Object.keys(replaced.outcome?.details ?? {}), [
    "replacementRunId",
  ]);
  assert.equal(replaced.outcome?.details?.replacementRunId, replacement);
  assert.ok(
    !frames.includes('"snapshot"'),
    "Shared replacement facts must contain no snapshot from another generation.",
  );
  const journal = JSON.parse(
    lab.store.get(
      "SELECT event FROM journal WHERE run_id=? AND sequence=?",
      owner.runId,
      replaced.sequence,
    )!.event,
  );
  assert.deepEqual(
    journal,
    replaced,
    "Replay has the same safe facts as the live stream.",
  );
  const receipt = await owner.request(
    `/runs/${owner.runId}/operations/${reset.body.operationId}`,
  );
  assert.deepEqual(receipt.body, reset.body);
  const rejoined = await shared.request(`/runs/${owner.runId}/rejoin`, {});
  assert.equal(rejoined.status, 200);
  assert.equal(
    rejoined.body.snapshot.runId,
    replacement,
    "Only explicit rejoin gives the invitee the replacement projection.",
  );
});

test("inactivity pause settles every due check-in at its chronological simulation time", async (t) => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 10 });
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  await owner.createRun("normal", "staff");
  await owner.register();
  assert.equal((await owner.command("resume")).status, 200);
  const participantAt = lab.store.get(
    "SELECT activity FROM runs WHERE id=?",
    owner.runId,
  )!.activity;
  wall += 300001;
  for (
    let n = 0;
    n < 200 && lab.authority.clock(owner.runId).state !== "paused";
    n++
  )
    await delay(10);
  assert.equal(
    lab.authority.clock(owner.runId).reason,
    "Paused for inactivity",
  );
  // A subsequent pulse must not move any overdue check-in beyond its original window.
  await delay(40);
  assert.equal(
    lab.store.get("SELECT activity FROM runs WHERE id=?", owner.runId)!
      .activity,
    participantAt,
  );
  const snapshot = await owner.snapshot();
  assert.equal(counts(snapshot).accepted, 93);
  assert.equal(snapshot.clock.state, "paused");
  assert.equal(snapshot.clock.simulationTime, "2026-10-04T17:35:00.004Z");
  const receipts = lab.store
    .all(
      "SELECT receipt FROM receipts WHERE run_id=? ORDER BY rowid",
      owner.runId,
    )
    .map((row) => JSON.parse(row.receipt));
  const checkIns = receipts.filter((receipt) => receipt.command === "checkIn");
  assert.equal(checkIns.length, 37);
  assert.ok(
    checkIns.every((receipt) => receipt.outcome.status === "committed"),
  );
  assert.equal(checkIns[0].simulationTime, "2026-10-04T17:16:00.000Z");
  assert.equal(checkIns.at(-1).simulationTime, "2026-10-04T17:28:00.000Z");
  assert.equal(
    lab.store.get("SELECT activity FROM runs WHERE id=?", owner.runId)!
      .activity,
    wall,
  );
  assert.ok(
    participantAt < wall,
    "Only the final participant snapshot renews activity; simulated work did not prevent the pause.",
  );
});

for (const name of ["pause", "reset", "delayLiveDelivery"] as const) {
  test(`role downgrade during due-work settlement denies ${name} before its commit`, async (t) => {
    let wall = Date.now();
    const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 });
    t.after(() => lab.dispose());
    const owner = await lab.client();
    await owner.staff();
    await owner.createRun("normal", "staff");
    await owner.register();
    const invite = await owner.request(`/runs/${owner.runId}/invitations`, {
      role: "observer",
    });
    assert.equal((await owner.command("resume")).status, 200);
    wall += 150000;
    let reached!: () => void, release!: () => void;
    const settled = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = lab.authority.settle.bind(lab.authority);
    let hold = true;
    // Preserve real scheduled work, while controlling the await boundary where grant changes may arrive.
    lab.authority.settle = async (...args) => {
      const outcomes = await original(...args);
      if (hold) {
        hold = false;
        reached();
        await held;
      }
      return outcomes;
    };
    t.after(() => release());
    const operationId = randomUUID();
    const payload =
      name === "delayLiveDelivery"
        ? { workstationId: owner.workstationId, delayMs: 5000 }
        : {};
    const pending = owner.command(
      name as CommandName,
      payload,
      {},
      operationId,
    );
    await Promise.race([
      settled,
      delay(2000).then(() => {
        throw new Error("The command did not reach its due-work await.");
      }),
    ]);
    assert.ok(
      counts(lab.authority.snapshot(owner.runId)).accepted > 56,
      "Real background check-in preceded the controlled await.",
    );
    const downgrade = await owner.request("/invitations/redeem", {
      token: invite.body.token,
    });
    assert.equal(downgrade.status, 200);
    assert.equal(downgrade.body.role, "observer");
    release();
    const denied = await pending;
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, "FORBIDDEN");
    assert.equal(lab.authority.snapshot(owner.runId).run.status, "active");
    assert.equal(lab.authority.clock(owner.runId).state, "running");
    assert.equal(
      lab.store.get(
        "SELECT fault_delay FROM workstations WHERE id=?",
        owner.workstationId,
      )!.fault_delay,
      0,
    );
    assert.equal(
      lab.store.get(
        "SELECT count(*) AS n FROM receipts WHERE run_id=? AND operation_id=?",
        owner.runId,
        operationId,
      )!.n,
      0,
    );
  });
}

test("scoped retained history survives generated audit rollover and is safe for observers and old members", async (t) => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 });
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  await owner.createRun("normal", "staff");
  await owner.register();
  const pnrId = "pnr-002",
    flightId = "leg-102-20261004",
    linaId = "pax-003-leg-102";
  const reason =
    "Synthetic review resolved after checking the training record.";
  const resolve = await owner.command(
    "resolveHold",
    { passengerLegId: linaId, reason },
    { passengerLegRevision: 1 },
  );
  assert.equal(resolve.status, 200);
  assert.equal((await owner.accept(linaId)).status, 200);
  let snapshot = await owner.snapshot();
  const lina = snapshot.state.passengerLegs.find((p) => p.id === linaId)!;
  const pass = snapshot.state.boardingDocuments.find(
    (d) => d.id === lina.boardingDocumentId,
  )!;
  const passPrinter = snapshot.state.devices.find(
    (d) => d.type === "passPrinter",
  )!;
  const bagPrinter = snapshot.state.devices.find(
    (d) => d.type === "bagTagPrinter",
  )!;
  const fault = await owner.command("failNextOutput", {
    deviceId: passPrinter.id,
  });
  assert.equal(fault.status, 200);
  assert.equal(
    (
      await owner.command(
        "printDocument",
        { documentId: pass.id, documentKind: "pass", deviceId: passPrinter.id },
        { documentRevision: pass.revision },
      )
    ).status,
    200,
  );
  wall += 501;
  await owner.command("pause");
  assert.equal(
    (
      await owner.command(
        "reprintDocument",
        { documentId: pass.id, documentKind: "pass", deviceId: passPrinter.id },
        { documentRevision: pass.revision },
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await owner.command(
        "acceptBag",
        { passengerLegId: linaId, weightKg: 17, deviceId: bagPrinter.id },
        {
          passengerLegRevision: (
            await owner.snapshot()
          ).state.passengerLegs.find((p) => p.id === linaId)!.revision,
        },
      )
    ).status,
    200,
  );
  wall += 501;
  await owner.command("pause");
  const otherFlight = (await owner.snapshot()).state.flights.find(
    (f) => f.id === "leg-204-20261004",
  )!;
  const unrelated = await owner.command(
    "changeGate",
    { flightLegId: otherFlight.id, gate: "C11" },
    { flightRevision: otherFlight.revision },
  );
  assert.equal(unrelated.status, 200);
  await owner.advance(flightId, "boarding-open");
  await owner.register("gate");
  await owner.ready(flightId);
  assert.equal(
    (
      await owner.command(
        "startBoarding",
        { flightLegId: flightId, readerId: owner.readerId },
        {
          flightRevision: (await owner.snapshot()).state.flights.find(
            (f) => f.id === flightId,
          )!.revision,
        },
      )
    ).status,
    200,
  );
  assert.equal((await owner.scan(flightId, pass.token)).status, 200);
  await owner.advance(flightId, "closeout");
  await owner.advance(otherFlight.id, "boarding-open");
  snapshot = await owner.snapshot();
  assert.equal(snapshot.state.audit.length, 200);
  assert.ok(
    !snapshot.state.audit.some(
      (a) => a.operationId === resolve.body.operationId,
    ),
  );
  const generated = lab.store
    .all(
      "SELECT envelope,receipt FROM receipts WHERE run_id=? AND actor_id LIKE ?",
      owner.runId,
      "internal:%",
    )
    .map((row) => ({
      input: JSON.parse(row.envelope),
      receipt: JSON.parse(row.receipt),
    }))
    .filter(
      (row) =>
        row.input.payload.passengerLegId !== linaId &&
        row.input.payload.token !== pass.token &&
        row.input.payload.bagId !== `bag-${linaId}` &&
        row.input.command !== "completePrintJob",
    );
  assert.ok(
    generated.length > 200,
    "More than 200 unrelated generated operations must roll over the recent audit list.",
  );
  const invitation = await owner.request(`/runs/${owner.runId}/invitations`, {
    role: "observer",
  });
  const observer = await lab.client();
  const joined = await observer.request("/invitations/redeem", {
    token: invitation.body.token,
  });
  observer.runId = joined.body.runId;
  const path = `/runs/${owner.runId}/history?reservationId=${pnrId}&flightLegId=${flightId}`;
  const response = await observer.request(path);
  assert.equal(response.status, 200);
  const history = operationalHistorySchema.parse(response.body);
  const hold = history.entries.find(
    (entry) => entry.operationId === resolve.body.operationId,
  )!;
  assert.ok(
    hold,
    "The full retained receipt history must outlive the recent audit slice.",
  );
  assert.ok(
    hold.facts.some((f) => f.label === "Traveller" && f.value === "Lina Patel"),
  );
  assert.ok(
    hold.facts.some(
      (f) => f.label === "Prior hold" && f.value === "REVIEW_REQUIRED",
    ),
  );
  assert.ok(
    hold.facts.some(
      (f) => f.label === "Resolution reason" && f.value === reason,
    ),
  );
  assert.ok(
    history.entries.some(
      (entry) => entry.operationId === fault.body.operationId,
    ),
  );
  assert.deepEqual(
    new Set(history.entries.map((entry) => entry.actorKind)),
    new Set(["employee", "simulator", "device", "ramp"]),
  );
  assert.ok(
    !history.entries.some(
      (entry) => entry.operationId === unrelated.body.operationId,
    ),
  );
  const otherHistory = operationalHistorySchema.parse(
    (
      await observer.request(
        `/runs/${owner.runId}/history?flightLegId=${otherFlight.id}`,
      )
    ).body,
  );
  const gateChange = otherHistory.entries.find(
    (entry) => entry.operationId === unrelated.body.operationId,
  )!;
  assert.ok(
    gateChange.facts.some(
      (f) => f.label === "Previous gate" && f.value === otherFlight.gate,
    ),
  );
  assert.ok(
    gateChange.facts.some((f) => f.label === "New gate" && f.value === "C11"),
  );
  for (const entry of history.entries) {
    const stored = lab.store.get(
      "SELECT actor_id,envelope,receipt FROM receipts WHERE run_id=? AND operation_id=?",
      owner.runId,
      entry.operationId,
    )!;
    assert.equal(entry.actorId, stored.actor_id);
    assert.equal(
      entry.workstationId,
      JSON.parse(stored.envelope).workstationId,
    );
    assert.equal(
      entry.simulationTime,
      JSON.parse(stored.receipt).simulationTime,
    );
  }
  const page = operationalHistorySchema.parse(
    (
      await observer.request(
        `/runs/${owner.runId}/history?flightLegId=${flightId}`,
      )
    ).body,
  );
  assert.equal(page.entries.length, 100);
  assert.ok(page.nextBefore);
  const earlier = operationalHistorySchema.parse(
    (
      await observer.request(
        `/runs/${owner.runId}/history?flightLegId=${flightId}&before=${page.nextBefore}`,
      )
    ).body,
  );
  assert.ok(earlier.entries.length);
  assert.ok(
    earlier.entries.every((entry) => entry.sequence < page.nextBefore!),
  );
  assert.ok(
    !earlier.entries.some((entry) =>
      page.entries.some((newer) => newer.operationId === entry.operationId),
    ),
  );
  assert.equal(
    (await observer.request(`/runs/${owner.runId}/history?before=0`)).status,
    400,
  );
  assert.equal(
    (
      await observer.request(
        `/runs/${owner.runId}/history?reservationId=foreign-pnr`,
      )
    ).status,
    404,
  );
  const outsider = await lab.client();
  await outsider.createRun();
  assert.equal((await outsider.request(path)).status, 403);
  const reset = await owner.command("reset");
  assert.equal(reset.status, 200);
  const replacement = reset.body.outcome.details.replacementRunId;
  assert.equal(
    (await observer.request(`/runs/${replacement}/history`)).status,
    403,
  );
  const oldHistory = operationalHistorySchema.parse(
    (await observer.request(path)).body,
  );
  assert.ok(
    oldHistory.entries.some(
      (entry) => entry.operationId === resolve.body.operationId,
    ),
  );
  const runHistory = operationalHistorySchema.parse(
    (await observer.request(`/runs/${owner.runId}/history`)).body,
  );
  const serialized = JSON.stringify(runHistory);
  for (const secret of [
    '"payload"',
    '"expected"',
    '"context"',
    '"snapshot"',
    '"csrf"',
    invitation.body.token,
    pass.token,
  ])
    assert.ok(
      !serialized.includes(secret),
      `Public history must not expose ${secret}.`,
    );
  const resetHistory = runHistory.entries.find(
    (entry) => entry.operationId === reset.body.operationId,
  )!;
  assert.ok(resetHistory);
  assert.deepEqual(resetHistory.facts, []);
});

test("bulk flight generation never invents a representative traveller association in PNR history", async (t) => {
  const lab = await harness({ schedulerIntervalMs: 100000 });
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  await owner.createRun("empty-lab", "staff");
  await owner.register();
  const preview = await owner.request(`/runs/${owner.runId}/flights/preview`, {
    flightNumber: "410",
    departureStation: "JFK",
    arrivalStation: "BOS",
    departureLocalDate: "2026-10-04",
    departureLocalTime: "15:00",
    durationMinutes: 75,
    gate: "C10",
    layoutId: "demo-narrowbody-120",
    profile: "small",
  });
  assert.equal(preview.status, 201);
  const add = await owner.command("addFlight", {
    previewId: preview.body.previewId,
  });
  assert.equal(add.status, 200);
  const reservation = preview.body.records.reservations[0];
  const history = operationalHistorySchema.parse(
    (
      await owner.request(
        `/runs/${owner.runId}/history?reservationId=${reservation.id}`,
      )
    ).body,
  );
  assert.deepEqual(history.entries, []);
  const flightHistory = operationalHistorySchema.parse(
    (
      await owner.request(
        `/runs/${owner.runId}/history?flightLegId=${preview.body.records.flights[0].id}`,
      )
    ).body,
  );
  assert.equal(flightHistory.entries.length, 1);
  assert.equal(flightHistory.entries[0].operationId, add.body.operationId);
  assert.ok(
    flightHistory.entries[0].facts.some((f) => f.label === "Flight added"),
  );
  assert.ok(
    !flightHistory.entries[0].facts.some((f) =>
      ["Traveller", "PNR", "Pass", "Bag tag"].includes(f.label),
    ),
  );
});

test("output history retains the requested seat and document revision through later moves, shared reads, and restart", async (t) => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 });
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  await owner.createRun("normal", "staff");
  await owner.register();
  assert.equal((await owner.seat("pax-001-leg-102", "20A")).status, 200);
  assert.equal((await owner.accept("pax-001-leg-102")).status, 200);
  const snapshot = await owner.snapshot();
  const pass = snapshot.state.boardingDocuments.find(
    (d) => d.passengerLegId === "pax-001-leg-102",
  )!;
  const printer = snapshot.state.devices.find((d) => d.type === "passPrinter")!;
  const output = await owner.command(
    "printDocument",
    { documentId: pass.id, documentKind: "pass", deviceId: printer.id },
    { documentRevision: 1 },
  );
  assert.equal(output.status, 200);
  const jobId = output.body.changes.updates.find(
    (u: any) => u.collection === "printJobs",
  ).entity.id;
  const path = `/runs/${owner.runId}/history?reservationId=pnr-001&flightLegId=leg-102-20261004`;
  const original = operationalHistorySchema
    .parse((await owner.request(path)).body)
    .entries.find((e) => e.operationId === output.body.operationId)!;
  assert.ok(
    original.facts.some((f) => f.label === "Seat" && f.value === "20A"),
  );
  assert.equal((await owner.seat("pax-001-leg-102", "20B")).status, 200);
  // Complete revision 1 only after the passenger and current pass moved to 20B/revision 2.
  wall += 501;
  await owner.command("pause");
  const reprint = await owner.command(
    "reprintDocument",
    { documentId: pass.id, documentKind: "pass", deviceId: printer.id },
    { documentRevision: 2 },
  );
  assert.equal(reprint.status, 200);
  wall += 501;
  await owner.command("pause");
  await owner.register("gate");
  const badIds: string[] = [];
  for (const token of [
    pass.token + ":extra",
    pass.token.replace(":1", ":999"),
    pass.token.replace(`SIM:${owner.runId}:`, `SIM:${randomUUID()}:`),
  ]) {
    const attempt = await owner.command(
      "boardPassenger",
      { flightLegId: "leg-102-20261004", readerId: owner.readerId, token },
      {
        passengerLegRevision: 4,
        documentRevision: 2,
        readerBindingRevision: 1,
      },
    );
    assert.equal(attempt.body.outcome.status, "rejected");
    badIds.push(attempt.body.operationId);
  }
  const verify = (raw: unknown) => {
    const history = operationalHistorySchema.parse(raw);
    const oldOutput = history.entries.find(
      (e) => e.operationId === output.body.operationId,
    )!;
    assert.deepEqual(
      oldOutput,
      original,
      "Later seat changes must not rewrite facts of the original output request.",
    );
    const oldCompletion = history.entries.find(
      (e) =>
        e.command === "completePrintJob" &&
        e.facts.some((f) => f.label === "Output job" && f.value === jobId),
    )!;
    assert.ok(oldCompletion);
    for (const entry of [oldOutput, oldCompletion]) {
      assert.ok(
        entry.facts.some((f) => f.label === "Seat" && f.value === "20A"),
      );
      assert.ok(
        entry.facts.some((f) => f.label === "Pass revision" && f.value === "1"),
      );
    }
    const revised = history.entries.find(
      (e) => e.operationId === reprint.body.operationId,
    )!;
    assert.ok(
      revised.facts.some((f) => f.label === "Seat" && f.value === "20B"),
    );
    assert.ok(
      revised.facts.some((f) => f.label === "Pass revision" && f.value === "2"),
    );
    assert.ok(
      !history.entries.some((e) => badIds.includes(e.operationId)),
      "Malformed, never-issued revision and foreign-run tokens cannot invent PNR associations.",
    );
  };
  verify((await owner.request(path)).body);
  const invite = await owner.request(`/runs/${owner.runId}/invitations`, {
    role: "observer",
  });
  const observer = await lab.client();
  await observer.request("/invitations/redeem", { token: invite.body.token });
  verify((await observer.request(path)).body);
  await lab.close();
  const restarted = await createService({
    databasePath: lab.databasePath,
    now: () => wall,
    origin: testOrigin,
    schedulerIntervalMs: 100000,
  });
  t.after(() => restarted.close());
  restarted.server.listen(0, "127.0.0.1");
  await once(restarted.server, "listening");
  const address = restarted.server.address();
  assert.ok(address && typeof address !== "string");
  const reloaded = await fetch(
    `http://127.0.0.1:${address.port}/api/v1${path}`,
    { headers: { Cookie: observer.cookie } },
  );
  assert.equal(reloaded.status, 200);
  verify(await reloaded.json());
});
