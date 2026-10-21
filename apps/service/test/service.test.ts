import { request as httpRequest } from "node:http";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { createService, type ServiceConfig } from "../src/service.js";
import { hashStaffPassword } from "../src/auth.js";
const origin = "http://localhost:4317";
const password = "Only-local-synthetic-test-password";
const staffPasswordHash = hashStaffPassword(password);
async function lab(config: ServiceConfig = {}) {
  const dir = await mkdtemp(join(tmpdir(), "airline-service-"));
  const path = join(dir, "authority.sqlite");
  const instance = await createService({
    databasePath: path,
    origin,
    staffPasswordHash,
    ...config,
  });
  instance.server.listen(0, "127.0.0.1");
  await once(instance.server, "listening");
  const address = instance.server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing address");
  const url = `http://127.0.0.1:${address.port}/api/v1`;
  const client = async () => {
    let cookie = "",
      csrf = "";
    const request = async (
      path: string,
      data?: unknown,
      headers: Record<string, string> = {},
    ) => {
      const response = await fetch(url + path, {
        method: data === undefined ? "GET" : "POST",
        headers: {
          Cookie: cookie,
          Origin: origin,
          "X-CSRF-Token": csrf,
          "Content-Type": "application/json",
          ...headers,
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      const setCookie = response.headers.getSetCookie();
      if (setCookie.length) cookie = setCookie[0]!.split(";")[0]!;
      const value = await response.json();
      return { status: response.status, body: value };
    };
    const s = await request("/session");
    csrf = s.body.csrfToken;
    return {
      request,
      get cookie() {
        return cookie;
      },
      get csrf() {
        return csrf;
      },
    };
  };
  return {
    ...instance,
    dir,
    path,
    url,
    client,
    dispose: async () => {
      await instance.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
const cmd = (
  name: string,
  workstationId: string,
  payload: unknown = {},
  expected: unknown = {},
  operationId = randomUUID(),
) => ({ operationId, command: name, workstationId, payload, expected });
const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
async function begin(
  h: Awaited<ReturnType<typeof lab>>,
  kind = "visitor",
  preset = "normal",
) {
  const c = await h.client();
  if (kind === "staff")
    assert.equal((await c.request("/session/staff", { password })).status, 200);
  const r = await c.request("/runs", { kind, preset });
  assert.equal(r.status, 201);
  const runId = r.body.runId;
  const w = await c.request(`/runs/${runId}/workstations`, { mode: "lobby" });
  assert.equal(w.status, 201);
  return {
    ...c,
    runId,
    ws: w.body.workstationId,
    snapshot: () => c.request(`/runs/${runId}/snapshot`),
    send: (e: unknown) => c.request(`/runs/${runId}/commands`, e),
  };
}

test("SQLite persists exactly one seat winner, canonical retry and rejected outcome", async () => {
  const h = await lab();
  try {
    const c = await begin(h);
    const a = cmd(
      "assignSeat",
      c.ws,
      { passengerLegId: "pax-001-leg-102", seat: "20A" },
      { passengerLegRevision: 1, targetSeatRevision: 1 },
    );
    const b = cmd(
      "assignSeat",
      c.ws,
      { passengerLegId: "pax-002-leg-102", seat: "20A" },
      { passengerLegRevision: 1, targetSeatRevision: 1 },
    );
    const results = await Promise.all([c.send(a), c.send(b)]);
    assert.equal(
      results.filter((r) => r.body.outcome.status === "committed").length,
      1,
    );
    assert.equal(
      results.filter((r) => r.body.outcome.code === "STALE_CONTEXT").length,
      1,
    );
    const first = await c.send(a);
    assert.deepEqual(first.body, results[0]!.body);
    const altered = await c.send({
      ...a,
      payload: { ...(a.payload as object), seat: "20B" },
    });
    assert.equal(altered.status, 409);
    assert.equal(altered.body.error.code, "OPERATION_ID_REUSED");
    const rows = h.store.all(
      "SELECT * FROM seat_occupancy WHERE run_id=? AND seat=?",
      c.runId,
      "20A",
    );
    assert.equal(rows.length, 1);
    assert.equal(
      h.store.get("SELECT count(*) AS n FROM receipts WHERE run_id=?", c.runId)!
        .n,
      2,
    );
    assert.equal(
      h.store.get("SELECT count(*) AS n FROM journal WHERE run_id=?", c.runId)!
        .n,
      3,
    );
  } finally {
    await h.dispose();
  }
});

test("opaque session, CSRF, scoped invitations and observer access are enforced", async () => {
  const h = await lab();
  try {
    const owner = await begin(h, "staff");
    const stranger = await h.client();
    assert.equal(
      (await stranger.request(`/runs/${owner.runId}/snapshot`)).status,
      403,
    );
    assert.equal(
      (
        await owner.request(
          `/runs/${owner.runId}/presence`,
          {},
          { "X-CSRF-Token": "invalid" },
        )
      ).status,
      403,
    );
    const invite = await owner.request(`/runs/${owner.runId}/invitations`, {
      role: "observer",
    });
    const observer = await h.client();
    assert.equal(
      (
        await observer.request("/invitations/redeem", {
          token: invite.body.token,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await observer.request("/invitations/redeem", {
          token: invite.body.token,
        })
      ).status,
      422,
    );
    assert.equal(
      (await observer.request(`/runs/${owner.runId}/snapshot`)).status,
      200,
    );
    assert.equal(
      (
        await observer.request(`/runs/${owner.runId}/workstations`, {
          mode: "gate",
        })
      ).status,
      403,
    );
    const record = h.store.all("SELECT * FROM invitations");
    assert.notEqual(record[0]!.token_hash, invite.body.token);
    const exported = await owner.request(`/runs/${owner.runId}/export`);
    assert.ok(!JSON.stringify(exported.body).includes(invite.body.token));
    assert.ok(!JSON.stringify(exported.body).includes(staffPasswordHash));
  } finally {
    await h.dispose();
  }
});

test("a paused print completes in wall time and keeps acceptance through failure and reprint", async () => {
  let wall = Date.now();
  const h = await lab({ now: () => wall, schedulerIntervalMs: 10 });
  try {
    const c = await begin(h, "staff", "core-recovery");
    const seat = await c.send(
      cmd(
        "assignSeat",
        c.ws,
        { passengerLegId: "pax-001-leg-102", seat: "20A" },
        { passengerLegRevision: 1, targetSeatRevision: 1 },
      ),
    );
    assert.equal(seat.status, 200);
    assert.equal(
      (
        await c.send(
          cmd(
            "checkIn",
            c.ws,
            { passengerLegId: "pax-001-leg-102" },
            { passengerLegRevision: 2 },
          ),
        )
      ).status,
      200,
    );
    let s = (await c.snapshot()).body;
    const document = s.state.boardingDocuments.find(
      (d: any) => d.passengerLegId === "pax-001-leg-102",
    );
    assert.equal(
      (
        await c.send(
          cmd(
            "printDocument",
            c.ws,
            {
              documentId: document.id,
              documentKind: "pass",
              deviceId: "lobby-pass-1",
            },
            { documentRevision: document.revision },
          ),
        )
      ).status,
      200,
    );
    wall += 501;
    await wait();
    s = (await c.snapshot()).body;
    assert.equal(s.clock.state, "paused");
    assert.equal(s.state.printJobs[0].state, "failed");
    assert.ok(
      s.state.passengerLegs.find((p: any) => p.id === "pax-001-leg-102")
        .accepted,
    );
    assert.equal(
      (
        await c.send(
          cmd(
            "reprintDocument",
            c.ws,
            {
              documentId: document.id,
              documentKind: "pass",
              deviceId: "lobby-pass-1",
            },
            { documentRevision: document.revision },
          ),
        )
      ).status,
      200,
    );
    wall += 501;
    await wait();
    s = (await c.snapshot()).body;
    assert.equal(s.state.printJobs[1].state, "succeeded");
    assert.equal(
      s.state.boardingDocuments.find((d: any) => d.id === document.id).revision,
      document.revision,
    );
  } finally {
    await h.dispose();
  }
});

test("snapshot cursor replays a transaction committed before stream registration", async () => {
  const h = await lab();
  const abort = new AbortController();
  try {
    const c = await begin(h);
    const before = (await c.snapshot()).body;
    const result = await c.send(
      cmd(
        "assignSeat",
        c.ws,
        { passengerLegId: "pax-001-leg-102", seat: "20A" },
        { passengerLegRevision: 1, targetSeatRevision: 1 },
      ),
    );
    const response = await fetch(
      `${h.url}/runs/${c.runId}/events?after=${before.cursor.sequence}`,
      { headers: { Cookie: c.cookie }, signal: abort.signal },
    );
    const reader = response.body!.getReader();
    let text = "";
    while (!text.includes("event: transaction")) {
      const item = await reader.read();
      text += new TextDecoder().decode(item.value);
    }
    const transaction = text
      .split("\n\n")
      .find((block) => block.includes("event: transaction"))!;
    const data = transaction
      .split("\n")
      .find((line) => line.startsWith("data: "));
    const event = JSON.parse(data!.slice(6));
    assert.equal(event.sequence, result.body.committedCursor.sequence);
    assert.equal(event.runId, c.runId);
    assert.ok(event.changes.updates.some((u: any) => u.collection === "seats"));
    abort.abort();
  } finally {
    abort.abort();
    await h.dispose();
  }
});

test("reset atomically fences old writes while preserving actor receipt lookup", async () => {
  const h = await lab();
  try {
    const c = await begin(h);
    const e = cmd(
      "assignSeat",
      c.ws,
      { passengerLegId: "pax-001-leg-102", seat: "20A" },
      { passengerLegRevision: 1, targetSeatRevision: 1 },
    );
    const accepted = await c.send(e);
    const reset = await c.send(cmd("reset", c.ws));
    assert.equal(reset.status, 200);
    const replacement = reset.body.outcome.details.replacementRunId;
    assert.notEqual(replacement, c.runId);
    assert.equal(
      (await c.send(cmd("pause", c.ws))).body.error.code,
      "RUN_REPLACED",
    );
    assert.deepEqual((await c.send(e)).body, accepted.body);
    assert.equal(
      (await c.request(`/runs/${c.runId}/operations/${e.operationId}`)).status,
      200,
    );
    assert.equal(
      (
        await c.request(`/runs/${replacement}/snapshot`)
      ).body.state.passengerLegs.find((p: any) => p.id === "pax-001-leg-102")
        .seat,
      null,
    );
    const outsider = await h.client();
    assert.equal(
      (await outsider.request(`/runs/${replacement}/snapshot`)).status,
      403,
    );
  } finally {
    await h.dispose();
  }
});

test("immutable flight preview commits exact records and online backup restores state and receipts", async () => {
  const h = await lab();
  try {
    const c = await begin(h, "staff", "empty-lab");
    const preview = await c.request(`/runs/${c.runId}/flights/preview`, {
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
    const add = await c.send(
      cmd("addFlight", c.ws, { previewId: preview.body.previewId }),
    );
    assert.equal(add.status, 200);
    const snapshot = (await c.snapshot()).body;
    assert.deepEqual(snapshot.state.flights, preview.body.records.flights);
    assert.deepEqual(
      snapshot.state.passengers,
      preview.body.records.passengers,
    );
    const backupPath = join(h.dir, "backup.sqlite");
    await h.backup(backupPath);
    const db = new DatabaseSync(backupPath);
    try {
      assert.equal(
        db
          .prepare("SELECT count(*) AS n FROM receipts WHERE run_id=?")
          .get(c.runId)!.n,
        1,
      );
      assert.deepEqual(
        JSON.parse(
          db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state FROM runs WHERE id=?").get(c.runId)!
            .state as string,
        ).flights,
        snapshot.state.flights,
      );
    } finally {
      db.close();
    }
    const restored = await createService({ databasePath: backupPath, origin });
    try {
      assert.deepEqual(
        restored.authority.snapshot(c.runId).state.passengers,
        snapshot.state.passengers,
      );
      assert.equal(restored.authority.snapshot(c.runId).clock.state, "paused");
    } finally {
      await restored.close();
    }
  } finally {
    await h.dispose();
  }
});

test("an accepted clock target completes before a concurrently queued employee command", async () => {
  const h = await lab({ schedulerIntervalMs: 100000 });
  try {
    const c = await begin(h);
    assert.equal(
      (
        await c.send(
          cmd(
            "assignSeat",
            c.ws,
            { passengerLegId: "pax-001-leg-102", seat: "20A" },
            { passengerLegRevision: 1, targetSeatRevision: 1 },
          ),
        )
      ).status,
      200,
    );
    let release!: () => void;
    const blocked = h.authority.queue(
      c.runId,
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    await wait();
    const advance = c.send(
      cmd("advance", c.ws, {
        flightLegId: "leg-102-20261004",
        milestone: "boarding-open",
      }),
    );
    await wait();
    const acceptance = c.send(
      cmd(
        "checkIn",
        c.ws,
        { passengerLegId: "pax-001-leg-102" },
        { passengerLegRevision: 2 },
      ),
    );
    await wait();
    release();
    await blocked;
    await advance;
    const result = await acceptance;
    assert.equal(result.body.outcome.code, "CHECK_IN_WINDOW_CLOSED");
    assert.equal(result.body.simulationTime, "2026-10-04T17:30:00.000Z");
    const intent = h.store.get(
      "SELECT count(*) AS n FROM intents WHERE run_id=?",
      c.runId,
    );
    assert.equal(intent!.n, 0);
  } finally {
    await h.dispose();
  }
});

test("the SQLite writer lease rejects a second authority and releases on shutdown", async () => {
  const h = await lab();
  try {
    await assert.rejects(
      createService({ databasePath: h.path, origin }),
      /Another authority process/,
    );
    const c = await begin(h);
    await h.close();
    const reopened = await createService({ databasePath: h.path, origin });
    try {
      assert.equal(reopened.authority.snapshot(c.runId).clock.state, "paused");
    } finally {
      await reopened.close();
    }
  } finally {
    await h.dispose();
  }
});

test("a revoked replacement membership cannot regain snapshot access through the old rejoin link", async () => {
  const h = await lab();
  try {
    const owner = await begin(h, "staff"),
      shared = await h.client();
    const invitation = await owner.request(`/runs/${owner.runId}/invitations`, {
      role: "airport-agent",
    });
    await shared.request("/invitations/redeem", {
      token: invitation.body.token,
    });
    const actor = (await shared.request("/session")).body.actorId;
    const replacement = (await owner.send(cmd("reset", owner.ws))).body.outcome
      .details.replacementRunId;
    assert.equal(
      (await shared.request(`/runs/${owner.runId}/rejoin`, {})).status,
      200,
    );
    const revoked = await fetch(
      `${h.url}/runs/${replacement}/memberships/${actor}`,
      {
        method: "DELETE",
        headers: {
          Cookie: owner.cookie,
          Origin: origin,
          "X-CSRF-Token": owner.csrf,
        },
      },
    );
    assert.equal(revoked.status, 200);
    assert.equal(
      (await shared.request(`/runs/${replacement}/snapshot`)).status,
      403,
    );
    const retry = await shared.request(`/runs/${owner.runId}/rejoin`, {});
    assert.equal(retry.status, 403);
    assert.equal(retry.body.error.code, "MEMBERSHIP_REVOKED");
    assert.equal(retry.body.snapshot, undefined);
  } finally {
    await h.dispose();
  }
});

test("an established stream closes when its original authenticated session expires", async (t) => {
  let wall = Date.now();
  let initialHeadTimer: ReturnType<typeof setTimeout> | undefined;
  const h = await lab({ now: () => wall, schedulerIntervalMs: 10 });
  const abort = new AbortController();
  try {
    const owner = await h.client();
    await owner.request("/session/staff", { password });
    wall += 6 * 86400000;
    const run = (
      await owner.request("/runs", { kind: "staff", preset: "normal" })
    ).body;
    const invitation = (
      await owner.request(`/runs/${run.runId}/invitations`, {
        role: "airport-agent",
      })
    ).body;
    const shared = await h.client();
    await shared.request("/invitations/redeem", { token: invitation.token });
    const ws = (
      await shared.request(`/runs/${run.runId}/workstations`, { mode: "lobby" })
    ).body.workstationId;
    const snapshot = (await owner.request(`/runs/${run.runId}/snapshot`)).body;
    const response = await fetch(
      `${h.url}/runs/${run.runId}/events?after=${snapshot.cursor.sequence}`,
      { headers: { Cookie: owner.cookie }, signal: abort.signal },
    );
    const reader = response.body!.getReader();
    const initial = await reader.read();
    t.diagnostic(JSON.stringify({ stage: "initial", status: response.status, done: initial.done, chunk: new TextDecoder().decode(initial.value), wall }));
    assert.match(new TextDecoder().decode(initial.value), /connected/);
    const decoder = new TextDecoder();
    let initialFrames = decoder.decode(initial.value, { stream: true });
    const headFrame = () => initialFrames.split("\n\n").slice(0, -1).find(frame => frame.startsWith("event: delivery.status\n"));
    const initialHeadDeadline = new Promise<never>((_, reject) => {
      initialHeadTimer = setTimeout(() => reject(new Error("Initial authenticated delivery head was not received")), 1000);
    });
    while (!headFrame()) {
      const part = await Promise.race([reader.read(), initialHeadDeadline]);
      assert.equal(part.done, false, "Authenticated stream ended before its initial delivery head.");
      initialFrames += decoder.decode(part.value, { stream: true });
    }
    clearTimeout(initialHeadTimer);
    const head = JSON.parse(headFrame()!.split("\n").find(line => line.startsWith("data: "))!.slice(6));
    assert.deepEqual(head, { schemaVersion: 1, runId: run.runId, headSequence: snapshot.cursor.sequence, delayMs: 0 });
    t.diagnostic(JSON.stringify({ stage: "initial-head-barrier", head, wall }));
    wall += 86400000 + 1;
    const next = await shared.request(
      `/runs/${run.runId}/commands`,
      cmd(
        "assignSeat",
        ws,
        { passengerLegId: "pax-001-leg-102", seat: "20A" },
        { passengerLegRevision: 1, targetSeatRevision: 1 },
      ),
    );
    assert.equal(next.status, 200);
    const closed = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("Expired authenticated stream stayed open")),
          1000,
        ),
      ),
    ]);
    t.diagnostic(JSON.stringify({ stage: "after-expiry", peerCommandStatus: next.status, done: closed.done, chunk: new TextDecoder().decode(closed.value), wall }));
    assert.equal(closed.done, true);
    assert.equal(
      (await owner.request(`/runs/${run.runId}/snapshot`)).status,
      401,
    );
  } finally {
    clearTimeout(initialHeadTimer);
    abort.abort();
    await h.dispose();
  }
});

test("a membership revoked while a command body is arriving cannot authorize its eventual commit", async () => {
  const h = await lab();
  try {
    const owner = await begin(h, "staff"),
      shared = await h.client();
    const token = (
      await owner.request(`/runs/${owner.runId}/invitations`, {
        role: "airport-agent",
      })
    ).body.token;
    await shared.request("/invitations/redeem", { token });
    const actor = (await shared.request("/session")).body.actorId;
    const ws = (
      await shared.request(`/runs/${owner.runId}/workstations`, {
        mode: "lobby",
      })
    ).body.workstationId;
    const envelope = cmd(
        "assignSeat",
        ws,
        { passengerLegId: "pax-001-leg-102", seat: "20A" },
        { passengerLegRevision: 1, targetSeatRevision: 1 },
      ),
      payload = JSON.stringify(envelope);
    const headersReceived = once(h.server, "request");
    let request!: ReturnType<typeof httpRequest>;
    const result = new Promise<{ status: number; body: any }>(
      (resolve, reject) => {
        request = httpRequest(
          `${h.url}/runs/${owner.runId}/commands`,
          {
            method: "POST",
            headers: {
              Cookie: shared.cookie,
              Origin: origin,
              "X-CSRF-Token": shared.csrf,
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(payload),
            },
          },
          (response) => {
            let text = "";
            response.on("data", (chunk) => (text += chunk));
            response.on("end", () =>
              resolve({ status: response.statusCode!, body: JSON.parse(text) }),
            );
          },
        );
        request.on("error", reject);
        request.flushHeaders();
      },
    );
    await headersReceived;
    const revoked = await fetch(
      `${h.url}/runs/${owner.runId}/memberships/${actor}`,
      {
        method: "DELETE",
        headers: {
          Cookie: owner.cookie,
          Origin: origin,
          "X-CSRF-Token": owner.csrf,
        },
      },
    );
    assert.equal(revoked.status, 200);
    request.end(payload);
    const denied = await result;
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, "RUN_SCOPE_REQUIRED");
    assert.equal(
      (await owner.snapshot()).body.state.passengerLegs.find(
        (p: any) => p.id === "pax-001-leg-102",
      ).seat,
      null,
    );
    assert.equal(
      h.store.get(
        "SELECT count(*) AS n FROM receipts WHERE run_id=? AND operation_id=?",
        owner.runId,
        envelope.operationId,
      )!.n,
      0,
    );
  } finally {
    await h.dispose();
  }
});

test("startup backfills only missing known fixture seeds without reseeding records or losing receipts", async () => {
  const h = await lab();
  try {
    const owner = await begin(h, "staff");
    assert.equal((await owner.snapshot()).body.state.seed, 246104);
    const envelope = cmd(
      "assignSeat",
      owner.ws,
      { passengerLegId: "pax-001-leg-102", seat: "20A" },
      { passengerLegRevision: 1, targetSeatRevision: 1 },
    );
    const accepted = await owner.send(envelope);
    await h.close();
    const old = new DatabaseSync(h.path);
    try {
      const row = old
        .prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='initial') AS initial_state FROM runs WHERE id=?")
        .get(owner.runId)!;
      const state = JSON.parse(row.state as string),
        initial = JSON.parse(row.initial_state as string);
      delete state.seed;
      delete initial.seed;
      old
        .prepare("UPDATE run_payloads SET value=CASE WHEN kind='state' THEN ? ELSE ? END WHERE run_id=? AND kind IN ('state','initial')")
        .run(JSON.stringify(state), JSON.stringify(initial), owner.runId);
    } finally {
      old.close();
    }
    const reloaded = await createService({ databasePath: h.path, origin });
    reloaded.server.listen(0, "127.0.0.1");
    await once(reloaded.server, "listening");
    try {
      const address = reloaded.server.address();
      assert.ok(address && typeof address !== "string");
      const url = `http://127.0.0.1:${address.port}/api/v1/runs/${owner.runId}`;
      const projection = await (
        await fetch(url + "/snapshot", { headers: { Cookie: owner.cookie } })
      ).json();
      assert.equal(projection.state.seed, 246104);
      assert.equal(
        projection.state.passengerLegs.find(
          (p: any) => p.id === "pax-001-leg-102",
        ).seat,
        "20A",
      );
      const exported = await (
        await fetch(url + "/export", { headers: { Cookie: owner.cookie } })
      ).json();
      assert.equal(exported.initialState.seed, 246104);
      assert.equal(exported.finalSnapshot.state.seed, 246104);
      assert.equal(
        exported.initialState.passengerLegs.find(
          (p: any) => p.id === "pax-001-leg-102",
        ).seat,
        null,
      );
      assert.deepEqual(
        reloaded.authority.lookup(
          owner.runId,
          exported.commands[0].outcome.changes.updates.find(
            (u: any) => u.collection === "audit",
          ).entity.actorId,
          envelope.operationId,
        ),
        accepted.body,
      );
      const record = reloaded.store.get(
        "SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='initial') AS initial_state FROM runs WHERE id=?",
        owner.runId,
      )!;
      const state = JSON.parse(record.state),
        initial = JSON.parse(record.initial_state);
      state.seed = 123;
      initial.seed = 456;
      reloaded.store.run(
        "UPDATE run_payloads SET value=CASE WHEN kind='state' THEN ? ELSE ? END WHERE run_id=? AND kind IN ('state','initial')",
        JSON.stringify(state),
        JSON.stringify(initial),
        owner.runId,
      );
      reloaded.authority.backfillFixtureSeeds();
      assert.equal(reloaded.authority.snapshot(owner.runId).state.seed, 123);
      assert.equal(
        JSON.parse(
          reloaded.store.get(
            "SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='initial') AS initial_state FROM runs WHERE id=?",
            owner.runId,
          )!.initial_state,
        ).seed,
        456,
      );
    } finally {
      await reloaded.close();
    }
  } finally {
    await h.dispose();
  }
});

test("actual scenario work follows the fixture program's exclusions, cadence, gate fault and separate ramp delays", async () => {
  const asset = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/specifications/fixtures/departure-program-v1.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const policy = JSON.parse(
    readFileSync(
      new URL(
        "../../../docs/specifications/fixtures/demo-domestic-v1.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const h = await lab({ schedulerIntervalMs: 100000 });
  try {
    const owner = await begin(h, "staff");
    const state = (await owner.snapshot()).body.state;
    const scheduled = JSON.parse(
      h.store.get("SELECT (SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending FROM runs WHERE id=?", owner.runId)!.pending,
    );
    const main = state.flights.find((f: any) => f.id === "leg-102-20261004");
    for (const flight of state.flights) {
      const jobs = scheduled.filter(
        (w: any) =>
          w.kind === "check-in" &&
          state.passengerLegs.find(
            (p: any) => p.id === w.payload.passengerLegId,
          )?.flightLegId === flight.id,
      );
      assert.equal(jobs.length, flight.id === main.id ? 37 : 12);
      const cadence =
        flight.id === main.id
          ? asset.backgroundCheckIn.mainCadenceSimulationSeconds
          : asset.backgroundCheckIn.companionCadenceSimulationSeconds;
      const start =
        Date.parse(flight.estimatedDeparture) -
        asset.backgroundCheckIn.startsMinutesBeforeEstimatedDeparture * 60000;
      jobs.forEach((work: any, index: number) => {
        assert.equal(Date.parse(work.dueTime), start + index * cadence * 1000);
        assert.equal(work.timeBasis, "simulation");
        const passenger = state.passengerLegs.find(
          (p: any) => p.id === work.payload.passengerLegId,
        );
        assert.ok(
          !asset.backgroundCheckIn.excludePassengerIds.includes(
            passenger.passengerId,
          ),
        );
      });
      assert.equal(
        Date.parse(
          scheduled.find(
            (w: any) =>
              w.kind === "boarding" && w.payload.flightLegId === flight.id,
          ).dueTime,
        ),
        Date.parse(flight.estimatedDeparture) -
          policy.boarding.opensMinutesBeforeEstimatedDeparture * 60000,
      );
    }
    const advance = async (milestone: string) => {
      let result = (
        await owner.send(
          cmd("advance", owner.ws, { flightLegId: main.id, milestone }),
        )
      ).body;
      while (result.outcome.status === "pending") {
        await wait();
        result = (
          await owner.request(
            `/runs/${owner.runId}/operations/${result.operationId}`,
          )
        ).body;
      }
      assert.equal(result.outcome.status, "committed");
    };
    await advance("boarding-open");
    let snapshot = (await owner.snapshot()).body;
    assert.ok(
      snapshot.state.passengerLegs
        .filter(
          (p: any) =>
            p.flightLegId === main.id &&
            !asset.backgroundCheckIn.excludePassengerIds.includes(
              p.passengerId,
            ),
        )
        .every(
          (p: any) =>
            !asset.backgroundCheckIn.reservedPresentationSeats.includes(p.seat),
        ),
    );
    const gate = (
      await owner.request(`/runs/${owner.runId}/workstations`, { mode: "gate" })
    ).body;
    for (const task of [
      "gatePrepared",
      "aircraftAcknowledged",
      "readerAcknowledged",
    ]) {
      assert.equal(
        (
          await owner.request(
            `/runs/${owner.runId}/commands`,
            cmd(
              "acknowledgeReadiness",
              gate.workstationId,
              { flightLegId: main.id, readerId: gate.readerId, task },
              { flightRevision: 1, readerBindingRevision: 1 },
            ),
          )
        ).status,
        200,
      );
    }
    assert.equal(
      (
        await owner.request(
          `/runs/${owner.runId}/commands`,
          cmd(
            "startBoarding",
            gate.workstationId,
            { flightLegId: main.id, readerId: gate.readerId },
            { flightRevision: 1 },
          ),
        )
      ).status,
      200,
    );
    await advance("boarding-close");
    snapshot = (await owner.snapshot()).body;
    const boarded = snapshot.state.passengerLegs
      .filter((p: any) => p.flightLegId === main.id && p.boarded)
      .sort(
        (a: any, b: any) => Date.parse(a.boardedAt) - Date.parse(b.boardedAt),
      );
    assert.equal(boarded.length, 93);
    boarded.forEach((p: any, index: number) => {
      assert.ok(
        !asset.backgroundBoarding.excludePassengerIds.includes(p.passengerId),
      );
      if (index)
        assert.equal(
          Date.parse(p.boardedAt) - Date.parse(boarded[index - 1].boardedAt),
          asset.backgroundBoarding.cadenceSimulationSeconds * 1000,
        );
    });
    for (const bag of snapshot.state.bags.filter((b: any) => b.loaded)) {
      const passenger = snapshot.state.passengerLegs.find(
        (p: any) => p.id === bag.passengerLegId,
      );
      assert.equal(
        Date.parse(bag.loadedAt) - Date.parse(passenger.boardedAt),
        asset.virtualRamp.loadDelayAfterPassengerBoardsSimulationSeconds * 1000,
      );
    }
    const core = await begin(h, "staff", "core-recovery");
    const coreSnapshot = (await core.snapshot()).body;
    assert.equal(coreSnapshot.state.seed, 246104);
    const coreWork = JSON.parse(
      h.store.get("SELECT (SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending FROM runs WHERE id=?", core.runId)!.pending,
    );
    const change = asset.presets["core-recovery"].faults.find(
      (f: any) => f.kind === "gate-and-delay-change",
    );
    const flight = coreSnapshot.state.flights.find(
      (f: any) => f.id === change.flightLegId,
    );
    const changeJob = coreWork.find((w: any) => w.kind === "gate-change");
    assert.equal(
      Date.parse(changeJob.dueTime),
      Date.parse(flight.scheduledDeparture) -
        change.dueMinutesBeforeOriginalDeparture * 60000,
    );
    assert.deepEqual(changeJob.payload, {
      flightLegId: flight.id,
      gate: change.gate,
      delayMinutes: change.delayMinutes,
    });
    const printerFault = asset.presets["core-recovery"].faults.find(
      (f: any) => f.kind === "fail-next-output",
    );
    assert.equal(
      coreSnapshot.state.devices.find(
        (d: any) => d.id === printerFault.deviceId,
      ).failNext,
      true,
    );
  } finally {
    await h.dispose();
  }
});

test("delivery notices expose intentional lag without changing the durable cursor or transaction order", async () => {
  const h = await lab();
  const abort = new AbortController();
  let pump: Promise<void> | undefined;
  try {
    const owner = await begin(h, "staff"),
      shared = await h.client();
    const token = (
      await owner.request(`/runs/${owner.runId}/invitations`, {
        role: "airport-agent",
      })
    ).body.token;
    await shared.request("/invitations/redeem", { token });
    const gate = (
      await shared.request(`/runs/${owner.runId}/workstations`, {
        mode: "gate",
      })
    ).body;
    const snapshot = (await shared.request(`/runs/${owner.runId}/snapshot`))
      .body;
    const response = await fetch(
      `${h.url}/runs/${owner.runId}/events?after=${snapshot.cursor.sequence}&workstationId=${gate.workstationId}`,
      { headers: { Cookie: shared.cookie }, signal: abort.signal },
    );
    const notices: any[] = [],
      transactions: any[] = [];
    let unexpected: unknown;
    pump = (async () => {
      const reader = response.body!.getReader();
      let buffer = "";
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += new TextDecoder().decode(chunk.value);
        let end: number;
        while ((end = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const name = frame
            .split("\n")
            .find((line) => line.startsWith("event: "))
            ?.slice(7);
          const data = frame
            .split("\n")
            .find((line) => line.startsWith("data: "))
            ?.slice(6);
          if (!data) continue;
          if (name === "delivery.status") notices.push(JSON.parse(data));
          if (name === "transaction") transactions.push(JSON.parse(data));
        }
      }
    })().catch((error) => {
      if (!abort.signal.aborted) unexpected = error;
    });
    await wait();
    assert.deepEqual(notices[0], {
      schemaVersion: 1,
      runId: owner.runId,
      headSequence: snapshot.cursor.sequence,
      delayMs: 0,
    });
    assert.equal(
      h.authority.snapshot(owner.runId).cursor.sequence,
      snapshot.cursor.sequence,
    );
    await owner.send(
      cmd("delayLiveDelivery", owner.ws, {
        workstationId: gate.workstationId,
        delayMs: 5000,
      }),
    );
    const seat = await owner.send(
      cmd(
        "assignSeat",
        owner.ws,
        { passengerLegId: "pax-001-leg-102", seat: "20A" },
        { passengerLegRevision: 1, targetSeatRevision: 1 },
      ),
    );
    await wait();
    assert.ok(
      notices.some(
        (notice) =>
          notice.delayMs === 5000 &&
          notice.headSequence === seat.body.committedCursor.sequence,
      ),
    );
    assert.equal(transactions.length, 0);
    assert.equal(
      h.authority.snapshot(owner.runId).cursor.sequence,
      seat.body.committedCursor.sequence,
    );
    const restored = await owner.send(
      cmd("delayLiveDelivery", owner.ws, {
        workstationId: gate.workstationId,
        delayMs: 0,
      }),
    );
    await wait();
    assert.equal(transactions.length, 3);
    assert.deepEqual(
      transactions.map((event) => event.sequence),
      [
        snapshot.cursor.sequence + 1,
        snapshot.cursor.sequence + 2,
        snapshot.cursor.sequence + 3,
      ],
    );
    assert.deepEqual(notices.at(-1), {
      schemaVersion: 1,
      runId: owner.runId,
      headSequence: restored.body.committedCursor.sequence,
      delayMs: 0,
    });
    assert.equal(unexpected, undefined);
  } finally {
    abort.abort();
    await pump;
    await h.dispose();
  }
});

test("a lost successful reply delivers incomplete HTTP 200 JSON and recovers the same committed receipt", async () => {
  const h = await lab();
  try {
    const owner = await begin(h, "staff");
    assert.equal(
      (
        await owner.send(
          cmd("loseNextReply", owner.ws, { workstationId: owner.ws }),
        )
      ).status,
      200,
    );
    const envelope = cmd(
      "assignSeat",
      owner.ws,
      { passengerLegId: "pax-001-leg-102", seat: "20A" },
      { passengerLegRevision: 1, targetSeatRevision: 1 },
    );
    const response = await fetch(`${h.url}/runs/${owner.runId}/commands`, {
      method: "POST",
      headers: {
        Cookie: owner.cookie,
        Origin: origin,
        "X-CSRF-Token": owner.csrf,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(envelope),
    });
    assert.equal(response.status, 200);
    assert.ok(Number(response.headers.get("content-length")) > 96);
    const reader = response.body!.getReader();
    const beginning = await reader.read();
    assert.equal(beginning.done, false);
    assert.match(
      new TextDecoder().decode(beginning.value),
      /^\{"schemaVersion":1/,
    );
    await assert.rejects(reader.read(), /terminated|socket|aborted/i);
    const receipt = (
      await owner.request(
        `/runs/${owner.runId}/operations/${envelope.operationId}`,
      )
    ).body;
    assert.equal(receipt.outcome.status, "committed");
    assert.deepEqual((await owner.send(envelope)).body, receipt);
    assert.equal(
      h.store.get(
        "SELECT count(*) AS n FROM receipts WHERE run_id=? AND operation_id=?",
        owner.runId,
        envelope.operationId,
      )!.n,
      1,
    );
    assert.equal(
      (await owner.snapshot()).body.state.passengerLegs.find(
        (p: any) => p.id === "pax-001-leg-102",
      ).seat,
      "20A",
    );
    assert.equal(
      h.store.get("SELECT lose_reply FROM workstations WHERE id=?", owner.ws)!
        .lose_reply,
      0,
    );
  } finally {
    await h.dispose();
  }
});

test("clock checkpoints retain operational state and pending bytes, roll back with the journal, and replay one coherent cursor", async () => {
  const h = await lab({ schedulerIntervalMs: 100000 });
  try {
    const owner = await begin(h, "staff");
    await owner.send(
      cmd(
        "assignSeat",
        owner.ws,
        { passengerLegId: "pax-001-leg-102", seat: "20A" },
        { passengerLegRevision: 1, targetSeatRevision: 1 },
      ),
    );
    const before = h.authority.record(owner.runId);
    const target = Date.parse(JSON.parse(before.clock).simulationTime) + 4000;
    const receiptCount = h.store.get(
      "SELECT count(*) AS n FROM receipts WHERE run_id=?",
      owner.runId,
    )!.n;
    h.store.db.exec(
      "CREATE TEMP TRIGGER reject_checkpoint BEFORE INSERT ON journal BEGIN SELECT RAISE(ABORT, 'checkpoint journal rejected'); END",
    );
    assert.throws(
      () => h.authority.checkpoint(owner.runId, target),
      /checkpoint journal rejected/,
    );
    assert.deepEqual(h.authority.record(owner.runId), before);
    h.store.db.exec("DROP TRIGGER reject_checkpoint");
    await h.authority.queue(owner.runId, () =>
      h.authority.checkpoint(owner.runId, target),
    );
    const after = h.authority.record(owner.runId);
    assert.equal(after.state, before.state);
    assert.equal(after.initial_state, before.initial_state);
    assert.equal(after.pending, before.pending);
    assert.equal(after.sequence, before.sequence + 1);
    assert.equal(
      h.store.get(
        "SELECT count(*) AS n FROM receipts WHERE run_id=?",
        owner.runId,
      )!.n,
      receiptCount,
    );
    const projection = (await owner.snapshot()).body;
    assert.equal(projection.cursor.sequence, after.sequence);
    assert.equal(
      projection.clock.simulationTime,
      new Date(target).toISOString(),
    );
    const controller = new AbortController();
    const stream = await fetch(
      `${h.url}/runs/${owner.runId}/events?after=${before.sequence}`,
      {
        headers: { Cookie: owner.cookie },
        signal: controller.signal,
      },
    );
    const reader = stream.body!.getReader();
    let text = "";
    while (!text.includes("event: transaction"))
      text += new TextDecoder().decode((await reader.read()).value);
    const fact = text
      .split("\n\n")
      .find((block) => block.includes("event: transaction"))!;
    const event = JSON.parse(
      fact
        .split("\n")
        .find((line) => line.startsWith("data: "))!
        .slice(6),
    );
    assert.equal(event.sequence, projection.cursor.sequence);
    assert.equal(event.type, "clock.changed");
    assert.deepEqual(event.clock, projection.clock);
    assert.deepEqual(event.changes, { updates: [], tombstones: [] });
    controller.abort();
  } finally {
    await h.dispose();
  }
});
