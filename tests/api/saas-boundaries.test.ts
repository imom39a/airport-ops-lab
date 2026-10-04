import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createControlledProvider } from "../../apps/controlled-provider/src/provider.js";
import { harness, type LabClient } from "./helpers.js";

test("colliding source identities stay distinct across accounts and tenants while shared views stay current", async (t) => {
  const directory = await mkdtemp(
    join(tmpdir(), "airline-namespace-acceptance-"),
  );
  const sources = await Promise.all(
    ["north", "south"].map(async (name) => {
      const provider = await createControlledProvider({
        databasePath: join(directory, `${name}.sqlite`),
        token: `${name}-data-token`,
        controlToken: `${name}-control-token`,
      });
      provider.server.listen(0, "127.0.0.1");
      await once(provider.server, "listening");
      const address = provider.server.address() as { port: number };
      const base = `http://127.0.0.1:${address.port}`;
      const control = async (input?: unknown) => {
        const response = await fetch(
          base + (input ? "/control" : "/inspection"),
          {
            method: input ? "POST" : "GET",
            headers: {
              Authorization: `Bearer ${name}-control-token`,
              "Content-Type": "application/json",
            },
            body: input ? JSON.stringify(input) : undefined,
          },
        );
        assert.equal(response.status, 200);
        return response.json();
      };
      return {
        provider,
        control,
        profile: {
          id: name,
          label: `${name} account`,
          namespace: `${name}-account`,
          tenantIds: ["*"],
          baseUrl: base,
          secretRef: "primary",
          secrets: { primary: `${name}-data-token` },
          capabilities: ["flight.read"],
          airlines: ["LAB"],
          stations: ["JFK"],
          pollIntervalMs: 60000,
        },
      };
    }),
  );
  t.after(async () => {
    await Promise.all(sources.map((source) => source.provider.close()));
    await rm(directory, { recursive: true, force: true });
  });
  const lab = await harness({
    integrationProfiles: sources.map((source) => source.profile),
  });
  t.after(() => lab.dispose());
  const operator = await lab.client();
  await operator.staff();
  const alpha = (
    await operator.request("/platform/tenants", { name: "Customer Alpha" })
  ).body;
  const beta = (
    await operator.request("/platform/tenants", { name: "Customer Beta" })
  ).body;
  const createView = async (tenantId: string, profileId: string) => {
    const workspace = await operator.request(
      `/platform/tenants/${tenantId}/workspaces`,
      {
        name: `${profileId} desk`,
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      },
    );
    assert.equal(workspace.status, 201);
    const root = `/platform/workspaces/${workspace.body.id}`;
    const connection = await operator.request(`${root}/connections`, {
      profileId,
    });
    assert.equal(connection.status, 201);
    assert.equal(
      (
        await operator.request(
          `${root}/connections/${connection.body.id}/sync`,
          {},
        )
      ).status,
      200,
    );
    const activation = await operator.request(
      `${root}/connections/${connection.body.id}/activate`,
      {},
    );
    assert.equal(activation.status, 200);
    return {
      root,
      workspace: workspace.body,
      connection: connection.body,
      snapshot: activation.body.snapshot,
    };
  };
  const alphaNorth = await createView(alpha.id, "north");
  const alphaShared = await createView(alpha.id, "north");
  const alphaSouth = await createView(alpha.id, "south");
  const betaNorth = await createView(beta.id, "north");
  const first = alphaNorth.snapshot.records[0];
  assert.equal(first.externalId, alphaSouth.snapshot.records[0].externalId);
  assert.equal(first.externalId, betaNorth.snapshot.records[0].externalId);
  assert.equal(first.id, alphaShared.snapshot.records[0].id);
  assert.notEqual(first.id, alphaSouth.snapshot.records[0].id);
  assert.notEqual(first.id, betaNorth.snapshot.records[0].id);
  const sourceRecord = (await sources[0].control()).records[0];
  await sources[0].control({
    record: {
      ...sourceRecord,
      revision: 2,
      data: { ...sourceRecord.data, gate: "N22" },
    },
  });
  assert.equal(
    (
      await operator.request(
        `${alphaNorth.root}/connections/${alphaNorth.connection.id}/sync`,
        {},
      )
    ).status,
    200,
  );
  const shared = (await operator.request(`${alphaShared.root}/snapshot`)).body;
  assert.equal(shared.records.length, 1);
  assert.equal(shared.records[0].data.gate, "N22");
  assert.equal(
    (await operator.request(`${alphaSouth.root}/snapshot`)).body.records[0].data
      .gate,
    "A12",
  );
  assert.equal(
    (await operator.request(`${betaNorth.root}/snapshot`)).body.records[0].data
      .gate,
    "A12",
  );
  const alphaUser = await lab.client();
  const invitation = await operator.request(`${alphaNorth.root}/invitations`, {
    role: "observer",
    airlines: ["LAB"],
    stations: ["JFK"],
  });
  assert.equal(
    (
      await alphaUser.request("/platform/invitations/redeem", {
        token: invitation.body.token,
      })
    ).status,
    200,
  );
  assert.equal(
    (await alphaUser.request(`${alphaNorth.root}/snapshot`)).body.records[0]
      .data.gate,
    "N22",
  );
  for (const route of [
    "snapshot",
    "events",
    "export",
    "diagnostics",
    `connections/${betaNorth.connection.id}`,
    "operations/not-owned",
  ]) {
    assert.equal(
      (await alphaUser.request(`${betaNorth.root}/${route}`)).status,
      403,
      `cross-tenant ${route}`,
    );
  }
  const unapproved = await operator.request(`${alphaNorth.root}/connections`, {
    profileId: "south",
    namespace: "north-account",
  });
  assert.equal(unapproved.status, 422);
  assert.equal(unapproved.body.error.code, "NAMESPACE_NOT_APPROVED");
});

test("a failed source leaves another tenant healthy and diagnostics never expose provider credentials", async (t) => {
  const directory = await mkdtemp(
    join(tmpdir(), "airline-provider-isolation-"),
  );
  const provider = await createControlledProvider({
    databasePath: join(directory, "provider.sqlite"),
    token: "Scoped-provider-good-token",
    controlToken: "Scoped-provider-control-token",
  });
  provider.server.listen(0, "127.0.0.1");
  await once(provider.server, "listening");
  const address = provider.server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    await provider.close();
    await rm(directory, { recursive: true, force: true });
  });
  const profile = {
    id: "scoped",
    label: "Scoped provider",
    namespace: "scoped-account",
    tenantIds: ["*"],
    baseUrl: base,
    secretRef: "good",
    secrets: {
      good: "Scoped-provider-good-token",
      expired: "Scoped-provider-expired-token",
    },
    capabilities: ["flight.read", "flight.setGate", "operation.lookup"],
    airlines: ["LAB"],
    stations: ["JFK"],
    pollIntervalMs: 60000,
  };
  const lab = await harness({ integrationProfiles: [profile] });
  t.after(() => lab.dispose());
  const operator = await lab.client();
  await operator.staff();
  const createView = async (client: LabClient, name: string) => {
    const tenant = (await client.request("/platform/tenants", { name })).body;
    const workspace = (
      await client.request(`/platform/tenants/${tenant.id}/workspaces`, {
        name: "Desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).body;
    const root = `/platform/workspaces/${workspace.id}`;
    const connection = (
      await client.request(`${root}/connections`, { profileId: "scoped" })
    ).body;
    assert.equal(
      (await client.request(`${root}/connections/${connection.id}/sync`, {}))
        .status,
      200,
    );
    assert.equal(
      (
        await client.request(
          `${root}/connections/${connection.id}/activate`,
          {},
        )
      ).status,
      200,
    );
    return { root, connection };
  };
  const healthy = await createView(operator, "Healthy customer");
  const failing = await createView(operator, "Failing customer");
  assert.equal(
    (
      await operator.request(
        `${failing.root}/connections/${failing.connection.id}/rotate`,
        { secretRef: "expired" },
      )
    ).status,
    200,
  );
  const failure = await operator.request(
    `${failing.root}/connections/${failing.connection.id}/sync`,
    {},
  );
  assert.equal(failure.status, 502);
  assert.equal(failure.body.error.code, "SOURCE_AUTH_FAILED");
  const failedSnapshot = (await operator.request(`${failing.root}/snapshot`))
    .body;
  assert.equal(failedSnapshot.sourceHealth.code, "SOURCE_AUTH_FAILED");
  assert.ok(!failedSnapshot.capabilities.includes("flight.setGate"));
  assert.equal(
    (
      await operator.request(
        `${healthy.root}/connections/${healthy.connection.id}/sync`,
        {},
      )
    ).status,
    200,
  );
  const healthySnapshot = (await operator.request(`${healthy.root}/snapshot`))
    .body;
  assert.equal(healthySnapshot.sourceHealth.state, "healthy");
  assert.equal(healthySnapshot.records[0].data.gate, "A12");
  const exported = JSON.stringify(
    (await operator.request(`${failing.root}/export`)).body,
  );
  assert.ok(!exported.includes("Scoped-provider-good-token"));
  assert.ok(!exported.includes("Scoped-provider-expired-token"));
  assert.ok(!exported.includes("secretRef"));
});
