import { expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { productAdministrationWorkspaceSchema, productBootstrapSchema, productGrantListSchema, productModuleAdmissionSchema, productTenantCreatedSchema } from "@airline/contracts";
import { administrationEmployee } from "../../support/product-platform-fixture.js";
import { nativePlatform, chooseOwned } from "./product-home";

export { chooseOwned };

/** Offline accounts come from the cohort; every role and target below is native. */
export async function nativeNamingFixture(page: Page) {
  const fixture: { configurationPath: string } = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8"));
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, workspaceAdmin: { enabled: true, available: true }, home: { enabled: true, available: true }, clientNaming: { enabled: true, available: true } }));
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
  const createdTenant = await page.request.post(`${nativePlatform}/tenants`, { headers, data: { name: "Native naming customer" } });
  expect(createdTenant.status()).toBe(201);
  const tenant = productTenantCreatedSchema.parse(await createdTenant.json());
  const stations = ["JFK", "ATL", "BOS", "ORD"];
  const createdWorkspace = await page.request.post(`${nativePlatform}/tenants/${tenant.id}/workspaces`, { headers, data: { name: "Native naming desk", mode: "demo", airlines: ["LAB"], stations } });
  expect(createdWorkspace.status()).toBe(201);
  const workspace = productAdministrationWorkspaceSchema.parse(await createdWorkspace.json());
  const grant = await page.request.post(`${nativePlatform}/workspaces/${workspace.id}/grants`, { headers, data: { actorId: bootstrap.identity.actorId, role: "facilitator", airlines: ["LAB"], stations } });
  expect(grant.status()).toBe(201);
  const grants = productGrantListSchema.parse(await (await page.request.get(`${nativePlatform}/workspaces/${workspace.id}/grants`)).json());
  expect(grants.grants.map(row => [row.actorId, row.role, row.revoked])).toEqual([[bootstrap.identity.actorId, "facilitator", 0]]);
  const admissionReply = await page.request.get(`/api/v1/app/workspaces/${workspace.id}/modules/client-naming`);
  expect(admissionReply.status()).toBe(200);
  const admission = productModuleAdmissionSchema.parse(await admissionReply.json());
  expect(admission.module).toMatchObject({ id: "client-naming", available: true, authorized: true, rollout: true, status: "ready" });
  const runs = await page.request.get(`/api/v1/app/operations/runs?workspaceId=${workspace.id}`);
  expect(runs.status()).toBe(200);
  expect((await runs.json()).runs).toEqual([]);
  return { workspace, tenant, headers, actorId: bootstrap.identity.actorId, configurationPath: fixture.configurationPath,
    namingPath: `/api/v1/app/operations/platform/workspaces/${workspace.id}/client-naming`,
    route: `/app/workspaces/${workspace.id}/client-naming` };
}

export async function registerNativePortable(page: Page, label: string) {
  await page.getByLabel("Portable profile label", { exact: true }).fill(label);
  await page.getByRole("button", { name: "Register portable profile", exact: true }).click();
  await expect(page.getByText("Portable profile registered.", { exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: "Permitted client profiles", exact: true });
  const code = await table.getByRole("row").filter({ hasText: label }).locator("code").innerText();
  expect(code).toMatch(/^NOMAD[0-9A-HJKMNP-TV-Z]{9}$/);
  return code;
}

export async function associateNativeProfile(page: Page, station = "JFK · New York John F. Kennedy") {
  await chooseOwned(page, "Client work station", station);
  await page.getByRole("button", { name: "Associate profile", exact: true }).click();
  await expect(page.getByText("Client profile associated.", { exact: true })).toBeVisible();
}
