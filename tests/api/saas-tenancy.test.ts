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

test("a baseline database migrates existing runs, invitations, and receipts into the public demo workspace", async (t) => {
  const { Store } = await import("../../apps/service/src/store.js");
  const { Authority } = await import("../../apps/service/src/authority.js");
  const { opaque, digest } = await import("../../apps/service/src/auth.js");
  const { createService } = await import("../../apps/service/src/service.js");
  const { LabClient, testOrigin } = await import("./helpers.js");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "legacy-tenant-migration-")),
    databasePath = join(dir, "baseline.sqlite");
  const store = new Store(databasePath),
    authority = new Authority(store),
    token = opaque(),
    actorId = "baseline-actor",
    csrf = opaque();
  // Prepare the previous public storage contract. Assertions below use HTTP only.
  store.run(
    "INSERT INTO sessions VALUES(?,?,?,?,?,?)",
    digest(token),
    actorId,
    csrf,
    1,
    Date.now(),
    Date.now() + 86400000,
  );
  const baseline = authority.create("normal", "staff", actorId),
    invitationToken = opaque();
  store.run(
    "INSERT INTO invitations VALUES(?,?,?,?,0)",
    digest(invitationToken),
    baseline.runId,
    "observer",
    Date.now() + 900000,
  );
  store.close();
  const service = await createService({ databasePath, origin: testOrigin });
  service.server.listen(0, "127.0.0.1");
  await once(service.server, "listening");
  t.after(async () => {
    await service.close();
    await rm(dir, { recursive: true, force: true });
  });
  const address = service.server.address() as { port: number },
    client = await LabClient.create(`http://127.0.0.1:${address.port}`);
  client.cookie = `ops_session=${token}`;
  client.csrf = csrf;
  client.runId = baseline.runId;
  const migrated = await client.snapshot();
  assert.equal(migrated.runId, baseline.runId);
  assert.deepEqual(migrated.state.passengers, baseline.state.passengers);
  assert.equal(
    (await client.request(`/runs/${baseline.runId}/context`)).body.workspaceId,
    "demo-workspace",
  );
  const participant = await LabClient.create(client.base);
  const joined = await participant.request("/invitations/redeem", {
    token: invitationToken,
  });
  assert.equal(joined.status, 200);
  assert.equal(joined.body.runId, baseline.runId);
  await client.register();
  const receipt = await client.command("pause");
  assert.equal(receipt.status, 200);
  assert.deepEqual(
    (
      await client.request(
        `/runs/${baseline.runId}/operations/${receipt.body.operationId}`,
      )
    ).body,
    receipt.body,
  );
});
