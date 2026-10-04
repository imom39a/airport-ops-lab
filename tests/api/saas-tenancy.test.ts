import { test } from "node:test";
import { once } from "node:events";
import assert from "node:assert/strict";
import { harness } from "./helpers.ts";

test("bootstrap operators provision scoped customer administrators without implicit passenger authority", async (t) => {
  const lab = await harness();
  t.after(() => lab.dispose());
  const visitor = await lab.client();
  const context = await visitor.request("/platform/context");
  assert.equal(context.status, 200);
  assert.equal(context.body.operator, false);
  assert.equal(context.body.workspaces[0].mode, "demo");
  assert.equal(
    (
      await visitor.request("/platform/tenants", {
        name: "Customer Alpha",
        role: "tenant-admin",
      })
    ).status,
    403,
  );
  const operator = await lab.client();
  await operator.staff();
  const tenant = await operator.request("/platform/tenants", {
    name: "Customer Alpha",
  });
  assert.equal(tenant.status, 201);
  const workspace = await operator.request(
    `/platform/tenants/${tenant.body.id}/workspaces`,
    {
      name: "Training desk",
      mode: "demo",
      airlines: ["LAB"],
      stations: ["JFK"],
    },
  );
  assert.equal(workspace.status, 201);
  assert.equal(
    (await visitor.request(`/platform/workspaces/${workspace.body.id}`)).status,
    403,
  );
  assert.equal(
    (
      await operator.request("/runs", {
        preset: "normal",
        kind: "staff",
        workspaceId: workspace.body.id,
      })
    ).status,
    403,
  );
  const actorId = (await operator.request("/session")).body.actorId;
  assert.equal(
    (
      await operator.request(
        `/platform/workspaces/${workspace.body.id}/grants`,
        { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] },
      )
    ).status,
    201,
  );
  const run = await operator.request("/runs", {
    preset: "normal",
    kind: "staff",
    workspaceId: workspace.body.id,
  });
  assert.equal(run.status, 201);
  assert.equal(
    (await operator.request(`/runs/${run.body.runId}/snapshot`)).status,
    200,
  );
});

test("workspace invitations retain tenant scope, observers cannot act, and revocation closes existing demo streams", async (t) => {
  const lab = await harness();
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  const tenant = await owner.request("/platform/tenants", {
    name: "Scoped Training",
  });
  const workspace = await owner.request(
    `/platform/tenants/${tenant.body.id}/workspaces`,
    { name: "Desk", mode: "demo", airlines: ["LAB"], stations: ["JFK"] },
  );
  const actorId = (await owner.request("/session")).body.actorId;
  await owner.request(`/platform/workspaces/${workspace.body.id}/grants`, {
    actorId,
    role: "facilitator",
    airlines: ["LAB"],
    stations: ["JFK"],
  });
  const run = await owner.request("/runs", {
    kind: "staff",
    workspaceId: workspace.body.id,
  });
  owner.runId = run.body.runId;
  await owner.register();
  const observer = await lab.client();
  const scopedInvite = await owner.request(
    `/platform/workspaces/${workspace.body.id}/invitations`,
    { role: "observer", airlines: ["LAB"], stations: ["JFK"] },
  );
  assert.equal(
    (
      await observer.request("/platform/invitations/redeem", {
        token: scopedInvite.body.token,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await observer.request("/platform/invitations/redeem", {
        token: scopedInvite.body.token,
      })
    ).status,
    422,
  );
  const runInvite = await owner.request(`/runs/${owner.runId}/invitations`, {
    role: "airport-agent",
  });
  const stranger = await lab.client();
  assert.equal(
    (
      await stranger.request("/invitations/redeem", {
        token: runInvite.body.token,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await observer.request("/invitations/redeem", {
        token: runInvite.body.token,
      })
    ).status,
    200,
  );
  observer.runId = owner.runId;
  assert.equal(
    (
      await observer.request(`/runs/${observer.runId}/workstations`, {
        mode: "lobby",
      })
    ).status,
    403,
  );
  assert.equal(
    (await observer.request(`/runs/${observer.runId}/export`)).status,
    403,
  );
  const abort = new AbortController();
  t.after(() => abort.abort());
  const stream = await fetch(`${lab.base}/api/v1/runs/${owner.runId}/events`, {
    headers: { Cookie: observer.cookie },
    signal: abort.signal,
  });
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  await reader.read();
  const observerId = (await observer.request("/session")).body.actorId;
  assert.equal(
    (
      await owner.request(
        `/platform/workspaces/${workspace.body.id}/grants/${observerId}`,
        undefined,
        { method: "DELETE" },
      )
    ).status,
    200,
  );
  let ended = false;
  for (let n = 0; n < 5; n++) {
    const chunk = await reader.read();
    if (chunk.done) {
      ended = true;
      break;
    }
  }
  assert.equal(ended, true);
  assert.equal(
    (await observer.request(`/runs/${owner.runId}/snapshot`)).status,
    403,
  );
  assert.equal(
    (await observer.request(`/platform/workspaces/${workspace.body.id}`))
      .status,
    403,
  );
  assert.equal(
    (await stranger.request(`/runs/${owner.runId}/operations/missing`)).status,
    403,
  );
});

test("airline and station grants constrain synthetic run records and scope changes fence an open view", async (t) => {
  const lab = await harness();
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  const tenant = await owner.request("/platform/tenants", {
    name: "Scoped Demo",
  });
  const workspace = await owner.request(
    `/platform/tenants/${tenant.body.id}/workspaces`,
    {
      name: "Scoped Desk",
      mode: "demo",
      airlines: ["LAB", "ZZ"],
      stations: ["JFK", "BOS"],
    },
  );
  const id = (await owner.request("/session")).body.actorId;
  await owner.request(`/platform/workspaces/${workspace.body.id}/grants`, {
    actorId: id,
    role: "facilitator",
    airlines: ["ZZ"],
    stations: ["JFK"],
  });
  assert.equal(
    (
      await owner.request("/runs", {
        kind: "staff",
        workspaceId: workspace.body.id,
      })
    ).status,
    403,
  );
  await owner.request(`/platform/workspaces/${workspace.body.id}/grants`, {
    actorId: id,
    role: "facilitator",
    airlines: ["LAB"],
    stations: ["BOS"],
  });
  assert.equal(
    (
      await owner.request("/runs", {
        kind: "staff",
        workspaceId: workspace.body.id,
      })
    ).status,
    403,
  );
  await owner.request(`/platform/workspaces/${workspace.body.id}/grants`, {
    actorId: id,
    role: "facilitator",
    airlines: ["LAB"],
    stations: ["JFK"],
  });
  const run = await owner.request("/runs", {
    kind: "staff",
    workspaceId: workspace.body.id,
  });
  assert.equal(run.status, 201);
  owner.runId = run.body.runId;
  await owner.register();
  const abort = new AbortController();
  t.after(() => abort.abort());
  const stream = await fetch(`${lab.base}/api/v1/runs/${owner.runId}/events`, {
    headers: { Cookie: owner.cookie },
    signal: abort.signal,
  });
  const reader = stream.body!.getReader();
  await reader.read();
  await owner.request(`/platform/workspaces/${workspace.body.id}/grants`, {
    actorId: id,
    role: "observer",
    airlines: ["LAB"],
    stations: ["JFK"],
  });
  let closed = false;
  for (let n = 0; n < 5; n++) {
    if ((await reader.read()).done) {
      closed = true;
      break;
    }
  }
  assert.equal(closed, true);
  assert.equal((await owner.command("pause")).status, 403);
  assert.equal(
    (await owner.request(`/runs/${owner.runId}/snapshot`)).status,
    200,
  );
});

test("training imports pin a coherent synthetic departure while live facts remain a read-only overlay", async (t) => {
  const { createControlledProvider } = await import(
    "../../apps/controlled-provider/src/provider.js"
  );
  const { join } = await import("node:path");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(join(tmpdir(), "training-provider-"));
  const provider = await createControlledProvider({
    databasePath: join(dir, "provider.sqlite"),
    token: "training-token",
    controlToken: "training-control",
  });
  provider.server.listen(0, "127.0.0.1");
  await once(provider.server, "listening");
  const address = provider.server.address() as { port: number };
  const providerUrl = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    await provider.close();
    await rm(dir, { recursive: true, force: true });
  });
  const lab = await harness({
    integrationProfiles: [
      {
        id: "training",
        label: "Controlled training source",
        namespace: "training-lab",
        tenantIds: ["*"],
        baseUrl: providerUrl,
        secretRef: "primary",
        secrets: { primary: "training-token" },
        capabilities: ["flight.read", "flight.setGate", "operation.lookup"],
        airlines: ["LAB"],
        stations: ["JFK"],
      },
    ],
  });
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  const tenant = await owner.request("/platform/tenants", {
    name: "Training airline",
  });
  const workspace = await owner.request(
    `/platform/tenants/${tenant.body.id}/workspaces`,
    {
      name: "Source training",
      mode: "training",
      airlines: ["LAB"],
      stations: ["JFK"],
    },
  );
  const prefix = `/platform/workspaces/${workspace.body.id}`;
  const actorId = (await owner.request("/session")).body.actorId;
  await owner.request(`${prefix}/grants`, {
    actorId,
    role: "facilitator",
    airlines: ["LAB"],
    stations: ["JFK"],
  });
  const connection = await owner.request(`${prefix}/connections`, {
    profileId: "training",
  });
  assert.equal(connection.status, 201);
  assert.equal(
    (
      await owner.request(
        `${prefix}/connections/${connection.body.id}/sync`,
        {},
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await owner.request(
        `${prefix}/connections/${connection.body.id}/activate`,
        {},
      )
    ).status,
    200,
  );
  const source = (await owner.request(`${prefix}/snapshot`)).body;
  const record = source.records[0];
  const run = await owner.request("/runs", {
    kind: "staff",
    workspaceId: workspace.body.id,
    importRecordId: record.id,
  });
  assert.equal(run.status, 201);
  assert.equal(run.body.state.flights.length, 1);
  assert.equal(
    run.body.state.flights[0].scheduledDeparture,
    "2026-10-04T14:00:00.000Z",
  );
  assert.equal(run.body.state.flights[0].gate, "A12");
  assert.equal(run.body.state.flights[0].arrivalStation, "LAX");
  assert.equal(run.body.state.passengers.length, 96);
  assert.ok(run.body.state.passengers.every((p: any) => p.synthetic));
  owner.runId = run.body.runId;
  await owner.register();
  const before = await owner.snapshot();
  const inspection = await fetch(providerUrl + "/inspection", {
    headers: { Authorization: "Bearer training-control" },
  }).then((r) => r.json());
  const changed = {
    ...inspection.records[0],
    revision: 2,
    observedAt: "2026-10-04T10:01:00.000Z",
    data: {
      ...inspection.records[0].data,
      gate: "B20",
      estimatedDeparture: "2026-10-04T14:20:00.000Z",
      estimatedArrival: "2026-10-04T20:20:00.000Z",
    },
  };
  await fetch(providerUrl + "/control", {
    method: "POST",
    headers: {
      Authorization: "Bearer training-control",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ record: changed }),
  });
  await owner.request(`${prefix}/connections/${connection.body.id}/sync`, {});
  assert.deepEqual((await owner.snapshot()).state, before.state);
  assert.equal(
    (await owner.snapshot()).clock.simulationTime,
    before.clock.simulationTime,
  );
  const context = (await owner.request(`/runs/${owner.runId}/context`)).body;
  assert.equal(context.training.importedFlight.data.gate, "A12");
  assert.equal(context.training.currentExternalFlight.data.gate, "B20");
  const { randomUUID } = await import("node:crypto");
  const operationId = randomUUID();
  const applied = await owner.request(
    `/runs/${owner.runId}/imported-flight/apply`,
    {
      operationId,
      workstationId: owner.workstationId,
      expected: { flightRevision: before.state.flights[0].revision },
    },
  );
  assert.equal(applied.status, 200);
  assert.equal(applied.body.outcome.status, "committed");
  assert.equal((await owner.snapshot()).state.flights[0].gate, "B20");
  assert.equal(
    (await owner.snapshot()).clock.simulationTime,
    before.clock.simulationTime,
  );
  assert.equal(
    (
      await owner.request(`${prefix}/commands`, {
        operationId: randomUUID(),
        command: "setGate",
        recordId: record.id,
        generation: source.generation,
        expectedRevision: 2,
        payload: { gate: "C9" },
      })
    ).status,
    403,
  );
  await owner.accept("pax-001-leg-102");
  const effects = await fetch(providerUrl + "/inspection", {
    headers: { Authorization: "Bearer training-control" },
  }).then((r) => r.json());
  assert.equal(effects.effects.length, 0);
  const retryInput = {
    operationId,
    workstationId: owner.workstationId,
    expected: { flightRevision: before.state.flights[0].revision },
  };
  assert.deepEqual(
    (
      await owner.request(
        `/runs/${owner.runId}/imported-flight/apply`,
        retryInput,
      )
    ).body,
    applied.body,
  );
  assert.equal(
    (
      await owner.request(`/runs/${owner.runId}/imported-flight/apply`, {
        ...retryInput,
        expected: { flightRevision: 99 },
      })
    ).status,
    409,
  );
  const aircraftChanged = {
    ...changed,
    revision: 3,
    data: { ...changed.data, aircraftId: "different-aircraft", gate: "C21" },
  };
  await fetch(providerUrl + "/control", {
    method: "POST",
    headers: {
      Authorization: "Bearer training-control",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ record: aircraftChanged }),
  });
  await owner.request(`${prefix}/connections/${connection.body.id}/sync`, {});
  const unchanged = await owner.snapshot();
  const incompatible = await owner.request(
    `/runs/${owner.runId}/imported-flight/apply`,
    {
      operationId: randomUUID(),
      workstationId: owner.workstationId,
      expected: { flightRevision: unchanged.state.flights[0].revision },
    },
  );
  assert.equal(incompatible.status, 422);
  assert.equal(
    incompatible.body.error.code,
    "TRAINING_CHANGE_REQUIRES_NEW_RUN",
  );
  assert.deepEqual((await owner.snapshot()).state, unchanged.state);
  const reset = await owner.command("reset", { preset: "normal" });
  assert.equal(reset.status, 200);
  const replacementId = reset.body.outcome.details.replacementRunId;
  const replacement = (await owner.request(`/runs/${replacementId}/snapshot`))
    .body;
  assert.equal(replacement.state.flights.length, 1);
  assert.equal(replacement.state.flights[0].gate, "A12");
  assert.equal(
    (await owner.request(`/runs/${replacementId}/context`)).body.workspaceId,
    workspace.body.id,
  );
});

test("a customer facilitator can start and reset a scoped demo without the platform operator credential", async (t) => {
  const lab = await harness();
  t.after(() => lab.dispose());
  const operator = await lab.client();
  await operator.staff();
  const tenant = await operator.request("/platform/tenants", {
    name: "Customer Operations",
  });
  const workspace = await operator.request(
    `/platform/tenants/${tenant.body.id}/workspaces`,
    { name: "Demo desk", mode: "demo", airlines: ["LAB"], stations: ["JFK"] },
  );
  const invitation = await operator.request(
    `/platform/workspaces/${workspace.body.id}/invitations`,
    { role: "facilitator", airlines: ["LAB"], stations: ["JFK"] },
  );
  const facilitator = await lab.client();
  assert.equal(
    (
      await facilitator.request("/platform/invitations/redeem", {
        token: invitation.body.token,
      })
    ).status,
    200,
  );
  assert.equal((await facilitator.request("/session")).body.staff, false);
  const run = await facilitator.request("/runs", {
    kind: "staff",
    preset: "core-recovery",
    workspaceId: workspace.body.id,
  });
  assert.equal(run.status, 201);
  facilitator.runId = run.body.runId;
  await facilitator.register();
  const reset = await facilitator.command("reset", { preset: "normal" });
  assert.equal(reset.status, 200);
  const nextId = reset.body.outcome.details.replacementRunId;
  assert.equal(
    (await facilitator.request(`/runs/${nextId}/context`)).body.workspaceId,
    workspace.body.id,
  );
  const observer = await lab.client();
  assert.equal(
    (await observer.request(`/runs/${nextId}/snapshot`)).status,
    403,
  );
});

test("a baseline database preserves existing receipts, workstations, grants, and identities across repeated tenancy migration", async (t) => {
  const { Store } = await import("../../apps/service/src/store.js");
  const { Authority } = await import("../../apps/service/src/authority.js");
  const { opaque, digest } = await import("../../apps/service/src/auth.js");
  const { createService } = await import("../../apps/service/src/service.js");
  const { parseCommand } = await import("@airline/contracts");
  const { randomUUID } = await import("node:crypto");
  const { LabClient, testOrigin } = await import("./helpers.js");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "legacy-tenant-migration-")),
    databasePath = join(dir, "baseline.sqlite");
  let service: Awaited<ReturnType<typeof createService>> | undefined;
  t.after(async () => {
    await service?.close();
    await rm(dir, { recursive: true, force: true });
  });
  const store = new Store(databasePath),
    authority = new Authority(store),
    token = opaque(),
    actorId = "baseline-actor",
    csrf = opaque();
  // Prepare the previous public storage contract before Tenancy exists.
  store.run(
    "INSERT INTO sessions VALUES(?,?,?,?,?,?)",
    digest(token), actorId, csrf, 1, Date.now(), Date.now() + 86400000,
  );
  const baseline = authority.create("normal", "staff", actorId),
    invitationToken = opaque();
  store.run(
    "INSERT INTO invitations VALUES(?,?,?,?,0)",
    digest(invitationToken), baseline.runId, "observer", Date.now() + 900000,
  );
  const workstation = {
    id: randomUUID(), mode: "lobby" as const, station: "JFK",
    deviceIds: baseline.state.devices.filter(device => device.type !== "reader").map(device => device.id),
  };
  baseline.state.workstations.push(workstation);
  store.transaction(() => {
    store.run(
      "INSERT INTO workstations(id,run_id,actor_id,mode,reader_id) VALUES(?,?,?,?,?)",
      workstation.id, baseline.runId, actorId, "lobby", null,
    );
    authority.save(
      baseline.runId, baseline.state, baseline.clock, authority.pending(baseline.runId),
      "workstation.registered", randomUUID(),
      { updates: [{ collection: "workstations", entity: workstation }], tombstones: [] },
    );
  });
  const passengerLeg = baseline.state.passengerLegs.find(leg => leg.id === "pax-001-leg-102")!,
    targetSeat = baseline.state.seats.find(seat => seat.flightLegId === passengerLeg.flightLegId && seat.label === "20A")!;
  const oldCommand = parseCommand({
    operationId: randomUUID(), command: "assignSeat", workstationId: workstation.id,
    expected: { passengerLegRevision: passengerLeg.revision, targetSeatRevision: targetSeat.revision },
    payload: { passengerLegId: passengerLeg.id, seat: "20A" },
  });
  const oldReceipt = authority.operational(baseline.runId, actorId, "facilitator", oldCommand),
    oldReceiptBytes = JSON.stringify(oldReceipt);
  store.close();

  async function reopen(cookie: string, csrfToken: string) {
    service = await createService({ databasePath, origin: testOrigin });
    service.server.listen(0, "127.0.0.1");
    await once(service.server, "listening");
    const address = service.server.address() as { port: number },
      client = await LabClient.create(`http://127.0.0.1:${address.port}`);
    client.cookie = cookie; client.csrf = csrfToken;
    client.runId = baseline.runId; client.workstationId = workstation.id;
    return client;
  }
  async function verifyPreserved(client: Awaited<ReturnType<typeof LabClient.create>>) {
    const receiptResponse = await fetch(`${client.base}/api/v1/runs/${baseline.runId}/operations/${oldCommand.operationId}`, {
      headers: { Cookie: client.cookie },
    });
    assert.equal(receiptResponse.status, 200);
    const receiptBytes = await receiptResponse.text();
    assert.equal(receiptBytes, oldReceiptBytes);
    assert.equal(JSON.parse(receiptBytes).outcome.status, "committed");
    const migrated = await client.snapshot();
    assert.equal(migrated.runId, baseline.runId);
    assert.deepEqual(migrated.state.passengers, baseline.state.passengers);
    assert.equal(migrated.state.passengerLegs.find(leg => leg.id === "pax-001-leg-102")!.seat, "20A");
    assert.deepEqual(migrated.state.workstations.find(ws => ws.id === workstation.id), workstation);
    const context = await client.request(`/runs/${baseline.runId}/context`);
    assert.equal(context.body.workspaceId, "demo-workspace");
    assert.equal(context.body.tenantId, "demo-tenant");
    const session = await client.request("/session");
    assert.equal(session.body.actorId, actorId);
    assert.deepEqual(session.body.memberships, [{ runId: baseline.runId, role: "facilitator" }]);
    assert.deepEqual(session.body.workstations, [{ workstationId: workstation.id, runId: baseline.runId, mode: "lobby", readerId: null }]);
    const retry = await client.request(`/runs/${baseline.runId}/commands`, oldCommand);
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.body, oldReceipt);
    const history = await client.request(`/runs/${baseline.runId}/history`);
    const seatEntries = history.body.entries.filter((entry: any) => entry.operationId === oldCommand.operationId);
    assert.equal(seatEntries.length, 1);
    assert.equal(seatEntries[0].command, "assignSeat");
    assert.equal(seatEntries[0].actorId, actorId);
    assert.equal(seatEntries[0].workstationId, workstation.id);
    assert.ok(seatEntries[0].facts.some((fact: any) => fact.value === "20A"));
  }
  const client = await reopen(`ops_session=${token}`, csrf);
  await verifyPreserved(client);
  const participant = await LabClient.create(client.base);
  const joined = await participant.request("/invitations/redeem", { token: invitationToken });
  assert.equal(joined.status, 200);
  assert.equal(joined.body.runId, baseline.runId);
  assert.equal(joined.body.role, "observer");
  const participantActorId = (await participant.request("/session")).body.actorId;
  await service!.close();

  const secondClient = await reopen(client.cookie, client.csrf);
  await verifyPreserved(secondClient);
  const secondParticipant = await LabClient.create(secondClient.base);
  secondParticipant.cookie = participant.cookie; secondParticipant.csrf = participant.csrf;
  const observerSession = await secondParticipant.request("/session");
  assert.equal(observerSession.body.actorId, participantActorId);
  assert.deepEqual(observerSession.body.memberships, [{ runId: baseline.runId, role: "observer" }]);
  assert.equal((await secondParticipant.request(`/runs/${baseline.runId}/snapshot`)).status, 200);
});

test("invitation redemption uses the issuer's current station scope before granting access or consuming the token", async (t) => {
  const lab = await harness();
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  const tenant = await owner.request("/platform/tenants", { name: "Scoped administration" });
  const workspace = await owner.request(`/platform/tenants/${tenant.body.id}/workspaces`, {
    name: "Two-station desk", mode: "demo", airlines: ["LAB"], stations: ["JFK", "LAX"],
  });
  const prefix = `/platform/workspaces/${workspace.body.id}`;
  const administrator = await lab.client();
  const administratorId = (await administrator.request("/session")).body.actorId;
  assert.equal((await owner.request(`/platform/tenants/${tenant.body.id}/memberships`, {
    actorId: administratorId, role: "member",
  })).status, 201);
  const administratorGrant = { actorId: administratorId, role: "administrator", airlines: ["LAB"], stations: ["JFK", "LAX"] };
  assert.equal((await owner.request(`${prefix}/grants`, administratorGrant)).status, 201);
  const invitation = await administrator.request(`${prefix}/invitations`, {
    role: "airport-agent", airlines: ["LAB"], stations: ["LAX"],
  });
  assert.equal(invitation.status, 201);
  assert.equal((await owner.request(`${prefix}/grants`, {
    ...administratorGrant, stations: ["JFK"],
  })).status, 201);

  const newcomer = await lab.client();
  const newcomerId = (await newcomer.request("/session")).body.actorId;
  const denied = await newcomer.request("/platform/invitations/redeem", { token: invitation.body.token });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, "SCOPE_EXCEEDS_ADMINISTRATOR");
  assert.equal((await newcomer.request(prefix)).status, 403);
  assert.equal((await newcomer.request("/platform/context")).body.workspaces.some((w: any) => w.id === workspace.body.id), false);
  assert.equal((await owner.request(`${prefix}/grants`)).body.grants.some((g: any) => g.actorId === newcomerId), false);

  const narrowInvitation = await administrator.request(`${prefix}/invitations`, {
    role: "observer", airlines: ["LAB"], stations: ["JFK"],
  });
  assert.equal(narrowInvitation.status, 201);
  const observer = await lab.client();
  assert.equal((await observer.request("/platform/invitations/redeem", { token: narrowInvitation.body.token })).status, 200);
  assert.deepEqual((await observer.request(prefix)).body.stations, ["JFK"]);

  assert.equal((await owner.request(`${prefix}/grants`, administratorGrant)).status, 201);
  assert.equal((await newcomer.request("/platform/invitations/redeem", { token: invitation.body.token })).status, 200);
  const restored = await newcomer.request(prefix);
  assert.equal(restored.body.role, "airport-agent");
  assert.deepEqual(restored.body.stations, ["LAX"]);
});

test("tenant audit retains the newest thousand mutations per tenant without deleting current memberships or grants", async (t) => {
  const lab = await harness();
  t.after(() => lab.dispose());
  const owner = await lab.client();
  await owner.staff();
  const tenant = (await owner.request("/platform/tenants", { name: "Bounded audit" })).body;
  const otherTenant = (await owner.request("/platform/tenants", { name: "Independent audit" })).body;
  const workspace = (await owner.request(`/platform/tenants/${tenant.id}/workspaces`, {
    name: "Audited desk", mode: "demo", airlines: ["LAB"], stations: ["JFK"],
  })).body;
  const participant = await lab.client();
  const actorId = (await participant.request("/session")).body.actorId;
  assert.equal((await owner.request(`/platform/tenants/${tenant.id}/memberships`, { actorId, role: "member" })).status, 201);
  for (let mutation = 0; mutation < 1002; mutation++) {
    assert.equal((await owner.request(`/platform/workspaces/${workspace.id}/grants`, {
      actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"],
    })).status, 201);
  }
  // Independent durable-store inspection proves physical retention, rather than a capped HTTP page.
  const { DatabaseSync } = await import("node:sqlite");
  const database = new DatabaseSync(lab.databasePath, { readOnly: true });
  try {
    const count = (tenantId: string) => (database.prepare("SELECT count(*) AS count FROM tenant_audit WHERE tenant_id=?").get(tenantId) as { count: number }).count;
    assert.equal(count(tenant.id), 1000);
    assert.equal(count(otherTenant.id), 1);
  } finally { database.close(); }
  const audit = await owner.request(`/platform/tenants/${tenant.id}/audit`);
  assert.equal(audit.status, 200);
  assert.equal(audit.body.entries.length, 100);
  assert.ok(audit.body.entries.every((entry: any) => entry.action === "workspace.granted" && entry.subject === actorId && entry.workspaceId === workspace.id));
  assert.equal((await participant.request(`/platform/workspaces/${workspace.id}`)).body.role, "airport-agent");
  assert.ok((await owner.request(`/platform/tenants/${tenant.id}/memberships`)).body.memberships.some((member: any) => member.actorId === actorId && !member.revoked));
  assert.equal((await participant.request(`/platform/tenants/${tenant.id}/audit`)).status, 403);
});

test("invitation cleanup removes used and expired delivery records while retaining valid invitations and granted access", async (t) => {
  let wall = Date.now();
  const lab = await harness({ now: () => wall, schedulerIntervalMs: 100000 });
  let restarted: { close: () => Promise<void> } | undefined;
  t.after(async () => { await restarted?.close(); await lab.dispose(); });
  const owner = await lab.client();
  await owner.staff();
  const tenant = (await owner.request("/platform/tenants", { name: "Invitation retention" })).body;
  const workspace = (await owner.request(`/platform/tenants/${tenant.id}/workspaces`, {
    name: "Invitation desk", mode: "demo", airlines: ["LAB"], stations: ["JFK"],
  })).body;
  const prefix = `/platform/workspaces/${workspace.id}`;
  const invite = () => owner.request(`${prefix}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["JFK"] });
  const used = await invite();
  const participant = await lab.client();
  assert.equal((await participant.request("/platform/invitations/redeem", { token: used.body.token })).status, 200);
  const { DatabaseSync } = await import("node:sqlite");
  const invitationCount = () => {
    const database = new DatabaseSync(lab.databasePath, { readOnly: true });
    try { return (database.prepare("SELECT count(*) AS count FROM workspace_invitations WHERE tenant_id=?").get(tenant.id) as { count: number }).count; }
    finally { database.close(); }
  };
  assert.equal(invitationCount(), 0, "Redeemed delivery records do not need retention once the durable grant exists.");
  assert.equal((await participant.request("/platform/invitations/redeem", { token: used.body.token })).status, 422);
  const expired = await invite();
  wall += 900001;
  const valid = await invite();
  assert.equal(invitationCount(), 1, "A new tenant mutation removes expired invitations while retaining valid unused ones.");
  const newcomer = await lab.client();
  assert.equal((await newcomer.request("/platform/invitations/redeem", { token: expired.body.token })).status, 422);
  assert.equal((await participant.request(prefix)).body.role, "observer");
  assert.equal((await newcomer.request("/platform/invitations/redeem", { token: valid.body.token })).status, 200);
  assert.equal(invitationCount(), 0);
  assert.equal((await newcomer.request(prefix)).body.role, "observer");

  const expiresDuringDowntime = await invite();
  assert.equal(invitationCount(), 1);
  await lab.close();
  wall += 900001;
  const { createService } = await import("../../apps/service/src/service.js");
  const { LabClient, testOrigin } = await import("./helpers.js");
  const service = await createService({ databasePath: lab.databasePath, origin: testOrigin, now: () => wall });
  restarted = service;
  service.server.listen(0, "127.0.0.1");
  await once(service.server, "listening");
  assert.equal(invitationCount(), 0, "Startup removes invitations that expired while the service was stopped.");
  const address = service.server.address() as { port: number };
  const restored = await LabClient.create(`http://127.0.0.1:${address.port}`);
  restored.cookie = participant.cookie; restored.csrf = participant.csrf;
  assert.equal((await restored.request(prefix)).body.role, "observer");
  assert.equal((await restored.request("/platform/invitations/redeem", { token: expiresDuringDowntime.body.token })).status, 422);
});
