import { expect, type Page, type TestInfo } from "@playwright/test";
import { productModuleAdmissionSchema, sourceConnectionSchema } from "@airline/contracts";
import { nativeRead, nativeSave, nativeSourceSnapshot, nativeSourcesBrowserFixture, providerInspection } from "./product-sources.js";

export const sourceRecoveryExternalId = "LAB102-2026-10-04-JFK-LAX";

/** Current Native operating scope and an independently inspected source, without a simulator run. */
export async function nativeSourceRecoveryBrowserFixture(page: Page, info: TestInfo) {
  const source = await nativeSourcesBrowserFixture(page);
  const created = await nativeSave(page, source, source.root + "/connections", { profileId: "browser-source" }, info);
  expect(created.response.status()).toBe(201);
  const connection = sourceConnectionSchema.parse(created.body);
  for (const action of ["test", "sync", "activate"]) {
    const result = await nativeSave(page, source, `${source.root}/connections/${connection.id}/${action}`, {}, info);
    expect(result.response.status()).toBe(200);
  }
  const capabilities = ["flight.read", "flight.setGate", "operation.lookup"];
  const grant = await nativeSave(page, source, source.root + "/grants", { actorId: source.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities }, info);
  expect(grant.response.status()).toBe(201);
  const current = await nativeRead(page, `/api/v1/app/workspaces/${source.workspace.id}/modules/sources`, info);
  expect(current.response.status()).toBe(200);
  const admission = productModuleAdmissionSchema.parse(current.body);
  expect(admission.module).toMatchObject({ id: "sources", authorized: true, rollout: true, status: "ready" });
  expect(admission.workspace.role).toBe("airport-agent");
  expect(admission.workspace.capabilities).toEqual(capabilities);
  const view = await nativeSourceSnapshot(page, source, info);
  expect(view.canOperate).toBe(true);
  const flight = view.records.find(record => record.kind === "flightLeg" && record.externalId === sourceRecoveryExternalId);
  expect(flight).toBeDefined();
  if (!flight) throw new Error("The actual dated operating flight is absent from the Native source view.");
  const owner = view.bindings.find(binding => binding.capability === "flight.setGate" && binding.airline === "LAB" && binding.station === "JFK");
  expect(owner).toMatchObject({ connectionId: connection.id, namespace: "controlled-lab", ready: true, available: true, dispatchPaused: false });
  expect(owner?.installation.namespace).toBe("controlled-lab");
  expect((await page.request.get("/api/v1/platform/context")).status()).toBe(401);
  expect((await providerInspection(page)).effects).toEqual([]);
  await info.attach("native-original-prerequisites", { body: JSON.stringify({ actorId: source.actorId, tenantId: source.tenant.id, workspaceId: source.workspace.id,
    role: admission.workspace.role, capabilities, connectionId: connection.id, generation: view.generation, recordId: flight.id,
    externalId: flight.externalId, sourceRevision: flight.provenance.sourceRevision, installation: owner?.installation,
    moduleStatus: current.response.status(), legacyContextStatus: 401, workspaceMode: admission.workspace.mode,
    simulatorRunCreatedByFixture: false, providerEffects: 0 }), contentType: "application/json" });
  return { ...source, connection, view, flight, owner };
}
