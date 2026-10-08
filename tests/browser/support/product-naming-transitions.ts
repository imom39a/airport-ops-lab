import { expect, request, type Page } from "@playwright/test";
import { namingRegistrySchema, currentNamingSchema, namingMutationReceiptSchema, productBootstrapSchema } from "@airline/contracts";
import { emptyEmployee } from "../../support/product-platform-fixture.js";
import { nativeNamingFixture, registerNativePortable, associateNativeProfile, chooseOwned } from "./product-naming";
import { nativePlatform } from "./product-home";

export type NamingFixture = Awaited<ReturnType<typeof nativeNamingFixture>>;

export async function registry(page: Page, fixture: NamingFixture) {
  const reply = await page.request.get(fixture.namingPath);
  expect(reply.status()).toBe(200);
  return namingRegistrySchema.parse(await reply.json());
}

export async function current(page: Page, fixture: NamingFixture) {
  const reply = await page.request.get(fixture.namingPath + "/current");
  expect(reply.status()).toBe(200);
  return currentNamingSchema.parse(await reply.json());
}

export async function portable(page: Page, label = "Native shared client", associate = true) {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
  const code = await registerNativePortable(page, label);
  if (associate) await associateNativeProfile(page);
  const profile = (await registry(page, fixture)).profiles.find(row => row.code === code)!;
  return { ...fixture, code, profile };
}

export async function editProfile(page: Page) {
  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  await expect(page.getByLabel("Client friendly label", { exact: true })).toBeVisible();
}

export async function saveProfile(page: Page, label: string) {
  await page.getByLabel("Client friendly label", { exact: true }).fill(label);
  await page.getByRole("button", { name: "Save client profile", exact: true }).click();
  await expect(page.getByText("Client profile saved.", { exact: true })).toBeVisible();
}

export async function mapPosition(page: Page, station = "JFK · New York John F. Kennedy", raw = "B12", alias = "B12XX", kind = "Gate", position = "1") {
  await chooseOwned(page, "Fixed position station", station);
  await chooseOwned(page, "Location kind", kind);
  await page.getByLabel("Location raw label", { exact: true }).fill(raw);
  const locationAlias = page.getByLabel("Location alias", { exact: true });
  if (await locationAlias.isEditable()) await locationAlias.fill(alias);
  else await expect(locationAlias).toHaveValue(alias);
  await page.getByLabel("Logical position", { exact: true }).fill(position);
  await page.getByRole("button", { name: "Register service position", exact: true }).click();
  await expect(page.getByText("Service position registered.", { exact: true })).toBeVisible();
}

export async function registerFixed(page: Page, label: string) {
  await page.getByLabel("Fixed profile label", { exact: true }).fill(label);
  await page.getByRole("button", { name: "Register fixed profile", exact: true }).click();
  await expect(page.getByText("Fixed profile registered.", { exact: true })).toBeVisible();
}

export async function associateNativeFixedProfile(page: Page, station = "JFK · New York John F. Kennedy") {
  const derived = page.getByRole("combobox", { name: "Client work station", exact: true });
  await expect(derived).toBeDisabled();
  await expect(derived).toContainText(station);
  await page.getByRole("button", { name: "Associate profile", exact: true }).click();
  await expect(page.getByText("Client profile associated.", { exact: true })).toBeVisible();
}

/** Fetch real returned bytes first; delivery alone is held or lost. */
export async function holdReply(page: Page, url: string, delivery: "reply" | "drop" = "reply") {
  let release!: () => void, reached!: (result: { input: unknown; status: number; receipt: ReturnType<typeof namingMutationReceiptSchema.parse> }) => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const committed = new Promise<{ input: unknown; status: number; receipt: ReturnType<typeof namingMutationReceiptSchema.parse> }>(resolve => { reached = resolve; });
  await page.route(url, async route => {
    const response = await route.fetch(), body = await response.body();
    reached({ input: route.request().postDataJSON(), status: response.status(), receipt: namingMutationReceiptSchema.parse(JSON.parse(body.toString())) });
    await released;
    if (delivery === "drop") await route.abort("failed").catch(() => {});
    else await route.fulfill({ response, body }).catch(() => {});
  }, { times: 1 });
  return { committed, release };
}

export async function nativeBackupAdministrator(page: Page, fixture: NamingFixture) {
  const origin = new URL(page.url()).origin;
  const client = await request.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } });
  expect((await client.post("/api/auth/sign-in/username", { data: { username: emptyEmployee.username, password: emptyEmployee.password } })).status()).toBe(200);
  const bootstrap = productBootstrapSchema.parse(await (await client.get("/api/v1/app/bootstrap")).json());
  expect((await page.request.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: fixture.headers, data: { actorId: bootstrap.identity.actorId, role: "tenant-admin" } })).status()).toBe(201);
  return { client, actorId: bootstrap.identity.actorId, headers: { Origin: origin, "X-CSRF-Token": bootstrap.csrfToken } };
}
