import { expect, type Page, type TestInfo } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { customerRegistrySchema, customerSchemaContextSchema, productAdministrationWorkspaceSchema, productBootstrapSchema, productModuleAdmissionSchema, productTenantCreatedSchema, schemaGrantListSchema, sourceConnectionSchema, sourceSnapshotSchema } from "@airline/contracts";
import { administrationEmployee } from "../../support/product-platform-fixture.js";

const platform = "/api/v1/app/operations/platform";
export type SchemaBrowserFixture = Awaited<ReturnType<typeof nativeSchemaBrowserFixture>>;
export async function nativeSchemaBrowserFixture(page: Page, options: { stations?: string[] } = {}) {
  const stations = options.stations ?? ["JFK"];
  const fixturePath = process.env.OPS_E2E_PRODUCT_FIXTURE;
  if (!fixturePath) throw new Error("Run this public story with the certified browser runner.");
  const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as { configurationPath: string };
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, workspaceAdmin: { enabled: true, available: true }, sources: { enabled: true, available: true }, customerFields: { enabled: true, available: true } }));
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
  const tenantReply = await page.request.post(`${platform}/tenants`, { headers, data: { name: "Synthetic schema customer" } });
  expect(tenantReply.status()).toBe(201);
  const tenant = productTenantCreatedSchema.parse(await tenantReply.json());
  const workspaceReply = await page.request.post(`${platform}/tenants/${tenant.id}/workspaces`, { headers, data: { name: "Synthetic schema desk", mode: "connected", airlines: ["LAB"], stations } });
  expect(workspaceReply.status()).toBe(201);
  const workspace = productAdministrationWorkspaceSchema.parse(await workspaceReply.json()), sourceRoot = `${platform}/workspaces/${workspace.id}`;
  expect((await page.request.post(`${sourceRoot}/grants`, { headers, data: { actorId: bootstrap.identity.actorId, role: "administrator", airlines: ["LAB"], stations, capabilities: ["flight.read"] } })).status()).toBe(201);
  const connectionReply = await page.request.post(`${sourceRoot}/connections`, { headers, data: { profileId: "browser-schema" } });
  expect(connectionReply.status()).toBe(201);
  const connection = sourceConnectionSchema.parse(await connectionReply.json());
  expect((await page.request.post(`${sourceRoot}/connections/${connection.id}/sync`, { headers, data: {} })).status()).toBe(200);
  const activation = await page.request.post(`${sourceRoot}/connections/${connection.id}/activate`, { headers, data: {} });
  expect(activation.status()).toBe(200);
  const snapshot = sourceSnapshotSchema.parse((await activation.json()).snapshot);
  expect(snapshot.records.some(record => record.kind === "flightLeg")).toBe(true);
  const admission = await page.request.get(`/api/v1/app/workspaces/${workspace.id}/modules/customer-fields`);
  expect(admission.status()).toBe(200);
  expect(productModuleAdmissionSchema.parse(await admission.json()).module).toMatchObject({ id: "customer-fields", authorized: true, rollout: true, status: "ready" });
  const root = `${sourceRoot}/customer-schema`;
  const context = await schemaContext(page, { root });
  expect(context.installation.namespace).toBe("controlled-schema");
  expect(context.permissions).toEqual([]);
  expect(context.canOperate).toBe(false);
  expect((await page.request.get("/api/v1/platform/context")).status()).toBe(401);
  return { root, sourceRoot, tenant, workspace, connection, headers, actorId: bootstrap.identity.actorId, configurationPath: fixture.configurationPath };
}

export async function schemaContext(page: Page, fixture: { root: string }) {
  const response = await page.request.get(`${fixture.root}/context`);
  expect(response.status()).toBe(200);
  return customerSchemaContextSchema.parse(await response.json());
}
export async function schemaRegistry(page: Page, fixture: { root: string }, info?: TestInfo) {
  const response = await page.request.get(`${fixture.root}/registry`), raw = await response.text();
  expect(response.status()).toBe(200);
  if (info) await info.attach("independent-schema-registry", { body: raw, contentType: "application/json" });
  return customerRegistrySchema.parse(JSON.parse(raw));
}
export async function schemaGrants(page: Page, fixture: { root: string }, info?: TestInfo) {
  const response = await page.request.get(`${fixture.root}/grants`), raw = await response.text();
  expect(response.status()).toBe(200);
  if (info) await info.attach("independent-schema-grants", { body: raw, contentType: "application/json" });
  return schemaGrantListSchema.parse(JSON.parse(raw)).grants;
}
export async function chooseSchema(page: Page, name: string, label: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}
export async function schemaProviderInspection(page: Page) {
  const port = Number(process.env.OPS_E2E_SCHEMA_PROVIDER_PORT ?? 4375);
  const response = await page.request.get(`http://127.0.0.1:${port}/inspection`, { headers: { Authorization: "Bearer Synthetic-browser-control-only-2026" } });
  expect(response.status()).toBe(200);
  return response.json();
}
export async function schemaProviderControl(page: Page, input: unknown) {
  const port = Number(process.env.OPS_E2E_SCHEMA_PROVIDER_PORT ?? 4375);
  const response = await page.request.post(`http://127.0.0.1:${port}/control`, { headers: { Authorization: "Bearer Synthetic-browser-control-only-2026" }, data: input });
  expect(response.status()).toBe(200);
  return response.json();
}
