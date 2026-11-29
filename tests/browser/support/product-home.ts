import { expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { productAdministrationWorkspaceSchema, productBootstrapSchema, productGrantListSchema, productModuleAdmissionSchema, productTenantCreatedSchema, snapshotSchema, type Preset } from "@airline/contracts";
import { administrationEmployee } from "../../support/product-platform-fixture.js";

export const nativePlatform = "/api/v1/app/operations/platform";
export const nativeOperating = "/api/v1/app/operations";

/** Fresh cohort supplies offline accounts; all operating setup below is native. */
export async function nativeHomeFixture(page: Page, preset: Preset = "normal", stations = ["JFK", "ATL", "BOS", "ORD", "LAX"]) {
  const fixture: { configurationPath: string } = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8"));
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, workspaceAdmin: { enabled: true, available: true }, home: { enabled: true, available: true }, passengerDesk: { enabled: true, available: true } }));
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
  const createdTenant = await page.request.post(`${nativePlatform}/tenants`, { headers, data: { name: "Native Home customer" } });
  expect(createdTenant.status()).toBe(201);
  const tenant = productTenantCreatedSchema.parse(await createdTenant.json());
  const createdWorkspace = await page.request.post(`${nativePlatform}/tenants/${tenant.id}/workspaces`, { headers, data: { name: "Native Home operation", mode: "demo", airlines: ["LAB"], stations } });
  expect(createdWorkspace.status()).toBe(201);
  const workspace = productAdministrationWorkspaceSchema.parse(await createdWorkspace.json());
  const grant = await page.request.post(`${nativePlatform}/workspaces/${workspace.id}/grants`, { headers, data: { actorId: bootstrap.identity.actorId, role: "facilitator", airlines: ["LAB"], stations } });
  expect(grant.status()).toBe(201);
  const grants = productGrantListSchema.parse(await (await page.request.get(`${nativePlatform}/workspaces/${workspace.id}/grants`)).json());
  expect(grants.grants.map(row => [row.actorId, row.role, row.revoked])).toEqual([[bootstrap.identity.actorId, "facilitator", 0]]);
  const admissionReply = await page.request.get(`/api/v1/app/workspaces/${workspace.id}/modules/home`);
  expect(admissionReply.status()).toBe(200);
  const admission = productModuleAdmissionSchema.parse(await admissionReply.json());
  expect(admission.module).toMatchObject({ id: "home", available: true, authorized: true, rollout: true, status: "ready" });
  const createdRun = await page.request.post(`${nativeOperating}/runs`, { headers, data: { preset, kind: "staff", workspaceId: workspace.id } });
  expect(createdRun.status()).toBe(201);
  const run = snapshotSchema.parse(await createdRun.json());
  expect(run.clock.state).toBe("paused");
  const context = await page.request.get(`${nativeOperating}/runs/${run.runId}/context`);
  expect(context.status()).toBe(200);
  expect(await context.json()).toMatchObject({ workspaceId: workspace.id, runRole: "facilitator" });
  return { workspace, tenant, run, headers, actorId: bootstrap.identity.actorId, configurationPath: fixture.configurationPath };
}

export async function chooseOwned(page: Page, name: string, value: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}

export async function openHomeRun(page: Page, fixture: Awaited<ReturnType<typeof nativeHomeFixture>>) {
  await page.goto(`/app/workspaces/${fixture.workspace.id}/home`);
  await expect(page.getByRole("heading", { name: "Find a passenger", exact: true, level: 1 })).toBeVisible();
  const preset = fixture.run.run.preset.split("-").map(word => word[0]!.toUpperCase() + word.slice(1)).join(" ");
  await chooseOwned(page, "Operating run", `${preset} · ${fixture.run.runId.slice(0, 8)} · Active`);
  await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(fixture.run.runId.slice(0, 8));
  await expect(page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true })).toBeVisible();
}

export async function currentNativeRun(page: Page, runId: string) {
  const response = await page.request.get(`${nativeOperating}/runs/${runId}/snapshot`);
  expect(response.status()).toBe(200);
  return snapshotSchema.parse(await response.json());
}

/**
 * Open an application address without reloading the document. The Home flight and
 * reservation tasks remain as deep links; the landing buttons now open Lobby directly.
 */
export async function clientNavigate(page: Page, path: string) {
  await page.evaluate(target => { history.pushState(null, "", target); dispatchEvent(new PopStateEvent("popstate")); }, path);
}

/** Settings sits in the account area. A narrow shell folds that area into "Workspace and account". */
export async function openSettings(page: Page) {
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  if (!(await settings.isVisible())) await page.getByText("Workspace and account", { exact: true }).click();
  await settings.click();
}
