import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startProcess } from "./process.ts";
import { LabClient, testOrigin } from "../api/helpers.ts";
import { loadIntegrationProfiles } from "../../apps/service/src/integration-config.ts";

test("the portable process loads approved tenant source profiles without exposing credentials", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "airline-source-config-"));
  const configuration = join(directory, "source-profiles.json");
  await writeFile(
    configuration,
    JSON.stringify([
      {
        id: "configured-lab",
        label: "Configured synthetic source",
        namespace: "configured-account",
        tenantIds: ["*"],
        baseUrl: "http://127.0.0.1:4320",
        secretRef: "primary",
        secrets: { primary: "Synthetic-config-testing-only-2026" },
        capabilities: ["flight.read"],
        airlines: ["LAB"],
        stations: ["JFK"],
        pollIntervalMs: 2000,
      },
    ]),
  );
  const server = await startProcess(
    join(directory, "operations.sqlite"),
    undefined,
    testOrigin,
    {
      OPS_INTEGRATION_PROFILES_FILE: configuration,
    },
  );
  t.after(async () => {
    await server.stop();
    await rm(directory, { recursive: true, force: true });
  });
  const operator = await LabClient.create(server.base);
  await operator.staff();
  const tenant = await operator.request("/platform/tenants", {
    name: "Configured customer",
  });
  assert.equal(tenant.status, 201);
  const workspace = await operator.request(
    `/platform/tenants/${tenant.body.id}/workspaces`,
    {
      name: "Configured observation desk",
      mode: "connected",
      airlines: ["LAB"],
      stations: ["JFK"],
    },
  );
  assert.equal(workspace.status, 201);
  const catalog = await operator.request(
    `/platform/workspaces/${workspace.body.id}/connections`,
  );
  assert.equal(catalog.status, 200);
  assert.deepEqual(
    catalog.body.profiles.map((profile: { id: string }) => profile.id),
    ["configured-lab"],
  );
  assert.ok(
    !JSON.stringify(catalog.body).includes(
      "Synthetic-config-testing-only-2026",
    ),
  );
});

test("invalid approved account configuration stops startup without printing its credentials", async (t) => {
  const directory = await mkdtemp(
    join(tmpdir(), "airline-source-config-rejection-"),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  const configuration = join(directory, "source-profiles.json");
  const profile = {
    id: "invalid-account",
    label: "Invalid account",
    namespace: "invalid account namespace",
    baseUrl: "http://127.0.0.1:4320",
    secretRef: "primary",
    secrets: { primary: "Synthetic-config-secret-must-not-be-logged" },
    capabilities: ["flight.read"],
    airlines: ["LAB"],
    stations: ["JFK"],
  };
  for (const candidate of [
    { ...profile, tenantIds: ["*"] },
    { ...profile, namespace: "valid-account" },
  ]) {
    await writeFile(configuration, JSON.stringify([candidate]));
    await assert.rejects(
      startProcess(
        join(directory, "operations.sqlite"),
        undefined,
        testOrigin,
        { OPS_INTEGRATION_PROFILES_FILE: configuration },
      ),
      (error) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Approved source configuration is invalid/);
        assert.ok(
          !error.message.includes("Synthetic-config-secret-must-not-be-logged"),
        );
        return true;
      },
    );
  }
});

test("approved adapter policy and callback configuration is validated before startup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "airline-adapter-config-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const configuration = join(directory, "profiles.json");
  const profile = {
    id: "policy-account", label: "Protected adapter policy", namespace: "policy-account",
    tenantIds: ["customer-one"], baseUrl: "http://127.0.0.1:4320",
    secretRef: "primary", callbackSecretRef: "callback",
    secrets: { primary: "synthetic-secret-only", callback: "synthetic-callback-only" },
    capabilities: ["flight.read"], airlines: ["LAB"], stations: ["JFK"],
    adapterId: "controlled-http", mappingVersion: 2, policyVersion: 1, freshnessMs: 5000,
    relationshipNamespaces: { operatingLegId: "approved-flight-account" },
    retention: { auditEntries: 100, diagnosticEntries: 25, viewEntries: 50, completedOperationDetails: 40, operationTransitions: 30, callbackEntries: 80 },
  };
  await writeFile(configuration, JSON.stringify([profile]));
  assert.deepEqual(loadIntegrationProfiles(configuration), [profile]);
  for (const override of [
    { adapterId: "unknown-airline-protocol" }, { mappingVersion: 0 },
    { policyVersion: -1 }, { policyVersion: 999 }, { mappingVersion: 999 }, { callbackSecretRef: "missing-secret" },
    { freshnessMs: 0 }, { capabilities: ["unvalidated.production-write"] },
    { retention: { diagnosticEntries: 0 } }, { retention: { currentRecords: 0 } },
    { relationshipNamespaces: { tenantId: "another-tenant" } },
    { relationshipNamespaces: { operatingLegId: "invalid namespace" } },
  ]) {
    await writeFile(configuration, JSON.stringify([{ ...profile, ...override }]));
    assert.throws(() => loadIntegrationProfiles(configuration), (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Approved source configuration is invalid/);
      assert.ok(!error.message.includes("synthetic-secret-only"));
      assert.ok(!error.message.includes("synthetic-callback-only"));
      return true;
    });
  }
});
