import { openSettings } from "./support/product-home.js";
import { test, expect } from "@playwright/test";
import { nativeNamingFixture, registerNativePortable, associateNativeProfile } from "./support/product-naming";
import { fixedPositionInputSchema, originalNamingResultSchema, profileUpdateInputSchema, productBootstrapSchema } from "@airline/contracts";
import { readFile, writeFile } from "node:fs/promises";
import { registry, current, portable, editProfile, saveProfile, mapPosition, registerFixed, associateNativeFixedProfile, holdReply, nativeBackupAdministrator } from "./support/product-naming-transitions";
import { chooseOwned, nativePlatform } from "./support/product-home";
import { administrationEmployee } from "../support/product-platform-fixture.js";

test("native Client names registers and associates a portable profile without a simulator run", async ({ page }) => {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
  const code = await registerNativePortable(page, "Synthetic roaming desk");
  await associateNativeProfile(page);
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(code);
  const registryReply = await page.request.get(fixture.namingPath);
  expect(registryReply.status()).toBe(200);
  const registry = await registryReply.json();
  expect(registry.profiles).toHaveLength(1);
  expect(registry.profiles[0]).toMatchObject({ kind: "portable", code, friendlyLabel: "Synthetic roaming desk", lifecycle: "active", revision: 1 });
  const browserReply = await page.request.get(fixture.namingPath + "/browser-reference");
  expect(browserReply.status()).toBe(200);
  const reference = await browserReply.json();
  expect(reference).toMatchObject({ bindingRevision: 1, revision: 1 });
  const current = await page.request.get(`${fixture.namingPath}/associations/${reference.associationId}`);
  expect(current.status()).toBe(200);
  expect(await current.json()).toMatchObject({ associationId: reference.associationId, station: "JFK", profile: { id: registry.profiles[0].id, code } });
  await page.reload();
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(code);
  const runs = await page.request.get(`/api/v1/app/operations/runs?workspaceId=${fixture.workspace.id}`);
  expect((await runs.json()).runs).toEqual([]);
});

test("a lost native registry registration recovers the exact null-binding original after reload without another profile", async ({ page }) => {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
  const submitted: { operationId: string; kind: string; friendlyLabel: string }[] = [];
  page.on("request", request => { if (request.method() === "POST" && request.url().endsWith(fixture.namingPath + "/profiles")) submitted.push(request.postDataJSON()); });
  await page.getByLabel("Portable profile label", { exact: true }).fill("Recovered native portable");
  await page.route("**/client-naming/profiles", async route => {
    const committed = await route.fetch();
    expect(committed.status()).toBe(201);
    await route.abort("failed");
  }, { times: 1 });
  await page.getByRole("button", { name: "Register portable profile", exact: true }).click();
  await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toBeVisible();
  expect(submitted).toHaveLength(1);
  const input = submitted[0]!;
  const originalReply = await page.request.get(`${fixture.namingPath}/operations/${input.operationId}?original=1`);
  expect(originalReply.status()).toBe(200);
  const original = await originalReply.json();
  expect(original).toMatchObject({ state: "committed", operationId: input.operationId, actorId: fixture.actorId, tenantId: fixture.tenant.id, workspaceId: fixture.workspace.id, request: { action: "profile.create.portable", input }, browserReferenceId: null });
  expect(originalReply.headers()["set-cookie"]).toBeUndefined();
  expect((await (await page.request.get(fixture.namingPath)).json()).profiles).toHaveLength(1);
  await page.reload();
  await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Recover original naming request", exact: true }).click();
  await expect(page.getByText("Portable profile registered.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Permitted client profiles", exact: true }).locator("tbody tr")).toHaveCount(1);
  await associateNativeProfile(page);
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(original.receipt.value.code);
  expect(submitted).toHaveLength(1);
  const registry = await page.request.get(fixture.namingPath);
  expect((await registry.json()).profiles.map((row: { id: string }) => row.id)).toEqual([original.receipt.value.id]);
});

test("two native tabs share the saved label while retaining a newer draft and exact profile revision", async ({ page, context }) => {
  const fixture = await portable(page, "Original shared label");
  await editProfile(page);
  await page.getByLabel("Client friendly label", { exact: true }).fill("Newer unsaved local label");
  const sibling = await context.newPage();
  try {
    await sibling.goto(fixture.route);
    await expect(sibling.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(fixture.code);
    await editProfile(sibling);
    await saveProfile(sibling, "Confirmed remote label");
    await expect(page.getByLabel("Current client", { exact: true })).toContainText("Confirmed remote label");
    await expect(page.getByLabel("Client friendly label", { exact: true })).toHaveValue("Newer unsaved local label");
    await expect(page.getByText("Saved profile changed", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save client profile", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Discard profile draft", exact: true }).click();
    await editProfile(page);
    await expect(page.getByLabel("Client friendly label", { exact: true })).toHaveValue("Confirmed remote label");
    expect((await registry(page, fixture)).profiles).toMatchObject([{ id: fixture.profile.id, code: fixture.code, revision: 2, friendlyLabel: "Confirmed remote label" }]);
  } finally { await sibling.close(); }
});

test("confirmed native saves remain confirmed through server and network registry refresh failures", async ({ page }) => {
  const fixture = await portable(page, "Before refresh failure");
  await editProfile(page);
  let outage: "server" | "network" | null = null;
  await page.route("**/client-naming", async route => {
    if (outage === "network") await route.abort("failed");
    else if (outage === "server") await route.fulfill({ status: 503, json: { error: { code: "REFRESH_UNAVAILABLE", message: "Native registry temporarily unavailable." } } });
    else await route.continue();
  });
  for (const failure of ["server", "network"] as const) {
    await page.route("**/client-naming/profiles/*/update", async route => {
      const response = await route.fetch(); expect(response.status()).toBe(201); outage = failure; await route.fulfill({ response });
    }, { times: 1 });
    await saveProfile(page, `Confirmed ${failure} label`);
    await expect(page.getByRole("alert")).toContainText("Change confirmed. Refresh client context");
    await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toHaveCount(0);
    expect((await registry(page, fixture)).profiles[0]).toMatchObject({ id: fixture.profile.id, code: fixture.code, friendlyLabel: `Confirmed ${failure} label` });
    outage = null;
    await page.getByRole("button", { name: "Refresh client context", exact: true }).click();
    await expect(page.getByLabel("Current client", { exact: true })).toContainText(`Confirmed ${failure} label`);
  }
  expect((await registry(page, fixture)).profiles[0]!.revision).toBe(3);
});

test("a held native save and later remote save preserve the original receipt and newer local draft", async ({ page, context }) => {
  const fixture = await portable(page, "Initial held label");
  await editProfile(page);
  const held = await holdReply(page, "**/client-naming/profiles/*/update");
  const sibling = await context.newPage();
  try {
    await page.getByLabel("Client friendly label", { exact: true }).fill("Immutable submitted label");
    await page.getByRole("button", { name: "Save client profile", exact: true }).click();
    const original = await held.committed;
    expect(original.status).toBe(201);
    const input = profileUpdateInputSchema.parse(original.input);
    expect(input).toMatchObject({ expectedRevision: 1, friendlyLabel: "Immutable submitted label" });
    await page.getByLabel("Client friendly label", { exact: true }).fill("Newer unsaved held draft");
    await sibling.goto(fixture.route);
    await editProfile(sibling);
    await expect(sibling.getByLabel("Client friendly label", { exact: true })).toHaveValue("Immutable submitted label");
    await saveProfile(sibling, "Later remote saved label");
    await expect(page.getByLabel("Current client", { exact: true })).toContainText("Later remote saved label");
    held.release();
    await expect(page.getByText("Client profile saved.", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Client friendly label", { exact: true })).toHaveValue("Newer unsaved held draft");
    const recovered = await page.request.get(`${fixture.namingPath}/operations/${input.operationId}?original=1`);
    expect(recovered.status()).toBe(200);
    expect(await recovered.json()).toMatchObject({ request: { action: "profile.update", targetId: fixture.profile.id, input }, browserReferenceId: null, receipt: { value: { id: fixture.profile.id, code: fixture.code, friendlyLabel: "Immutable submitted label", revision: 2 } } });
    expect((await registry(page, fixture)).profiles[0]).toMatchObject({ friendlyLabel: "Later remote saved label", revision: 3 });
  } finally { held.release(); await sibling.close(); }
});

test("a lost native profile save recovers its exact label without replacing a newer draft or repeating the save", async ({ page }) => {
  const fixture = await portable(page, "Before lost save");
  await editProfile(page);
  const posts: unknown[] = [];
  page.on("request", request => { if (/\/client-naming\/profiles\/[^/]+\/update$/.test(request.url()) && request.method() === "POST") posts.push(request.postDataJSON()); });
  await page.route("**/client-naming/profiles/*/update", async route => { expect((await route.fetch()).status()).toBe(201); await route.abort("failed"); }, { times: 1 });
  await page.getByLabel("Client friendly label", { exact: true }).fill("Original lost save label");
  await page.getByRole("button", { name: "Save client profile", exact: true }).click();
  await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toBeVisible();
  await page.getByLabel("Client friendly label", { exact: true }).fill("Newer draft after lost save");
  await page.route("**/client-naming", route => route.fulfill({ status: 503, json: { error: { code: "REFRESH_UNAVAILABLE", message: "Post-recovery registry unavailable." } } }));
  await page.getByRole("button", { name: "Recover original naming request", exact: true }).click();
  await expect(page.getByText("Client profile saved.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Client friendly label", { exact: true })).toHaveValue("Newer draft after lost save");
  await expect(page.getByRole("alert")).toContainText("Change confirmed. Refresh client context");
  await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toHaveCount(0);
  await page.unroute("**/client-naming");
  await page.getByRole("button", { name: "Refresh client context", exact: true }).click();
  await expect(page.getByLabel("Current client", { exact: true })).toContainText("Original lost save label");
  expect(posts).toHaveLength(1);
  const input = profileUpdateInputSchema.parse(posts[0]);
  expect(await (await page.request.get(`${fixture.namingPath}/operations/${input.operationId}?original=1`)).json()).toMatchObject({ receipt: { value: { id: fixture.profile.id, friendlyLabel: "Original lost save label", revision: 2 } } });
  expect((await registry(page, fixture)).profiles[0]).toMatchObject({ code: fixture.code, revision: 2 });
});

test("fixed naming creates opaque canonical mappings, derives its station and keeps first forget current after reassignment", async ({ page }) => {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  const requests: unknown[] = [];
  page.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/client-naming/positions")) requests.push(request.postDataJSON()); });
  await mapPosition(page, "JFK · New York John F. Kennedy", "Departure B12", "B12XX");
  const mapped = fixedPositionInputSchema.parse(requests[0]);
  expect(mapped.terminalId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(mapped.locationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  await registerFixed(page, "Synthetic fixed desk");
  await expect(page.getByRole("combobox", { name: "Client work station", exact: true })).toBeDisabled();
  await expect(page.getByRole("combobox", { name: "Client work station", exact: true })).toContainText("JFK");
  await page.getByRole("button", { name: "Associate profile", exact: true }).click();
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText("JFKT04B12XXP01");
  await mapPosition(page, "JFK · New York John F. Kennedy", "Departure C7", "C7XXX", "Gate", "2");
  await editProfile(page);
  await chooseOwned(page, "Reassign fixed position", "JFKT04C7XXXP02 · 4 · gate Departure C7");
  await saveProfile(page, "Synthetic fixed desk");
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText("JFKT04C7XXXP02");
  await expect(page.getByLabel("Current client", { exact: true })).toContainText("JFK");
  const beforeForget = await current(page, fixture);
  expect(beforeForget.state).toBe("named");
  if (beforeForget.state !== "named") throw Error("A current native fixed association is required.");
  expect(beforeForget.association.revision).toBe(2);
  expect(beforeForget.reference.revision).toBe(beforeForget.association.revision);
  const firstForget = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/client-naming/associations/forget"));
  await page.getByRole("button", { name: "Forget this browser association", exact: true }).click();
  const forgotten = await firstForget;
  expect(forgotten.status()).toBe(201);
  expect(forgotten.request().postDataJSON()).toMatchObject({ expectedRevision: 2, expectedBrowserRevision: beforeForget.reference.bindingRevision, expectedAssociationId: beforeForget.association.associationId });
  await expect(page.getByText("Browser association forgotten.", { exact: true })).toBeVisible();
  expect((await current(page, fixture)).state).toBe("unnamed");

  await associateNativeFixedProfile(page);
  const beforeCrossStation = await current(page, fixture);
  expect(beforeCrossStation.state).toBe("named");
  if (beforeCrossStation.state !== "named") throw Error("The explicit current JFK association is required before cross-station reassignment.");
  await mapPosition(page, "BOS · Boston Logan", "Departure C7", "C7XXX", "Gate", "2");
  await chooseOwned(page, "Reassign fixed position", "BOST04C7XXXP02 · 4 · gate Departure C7");
  await saveProfile(page, "Synthetic fixed desk");
  const unavailable = await current(page, fixture);
  expect(unavailable.state).toBe("unavailable");
  expect(unavailable.association).toBeNull();
  expect(unavailable.reference).toEqual(beforeCrossStation.reference);
  await expect(page.getByLabel("Current client", { exact: true })).toContainText("Client association unavailable");
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveCount(0);
  await associateNativeFixedProfile(page, "BOS · Boston Logan");
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText("BOST04C7XXXP02");
  const moved = await current(page, fixture);
  expect(moved.state).toBe("named");
  if (moved.state !== "named") throw Error("The explicit current BOS association is required before forgetting it.");
  expect(moved.association.station).toBe("BOS");
  expect(moved.association.revision).toBe(2);
  expect(moved.reference.revision).toBe(moved.association.revision);
  const movedForget = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/client-naming/associations/forget"));
  await page.getByRole("button", { name: "Forget this browser association", exact: true }).click();
  const movedForgotten = await movedForget;
  expect(movedForgotten.status()).toBe(201);
  expect(movedForgotten.request().postDataJSON()).toMatchObject({ expectedRevision: moved.association.revision, expectedBrowserRevision: moved.reference.bindingRevision, expectedAssociationId: moved.association.associationId });
  await expect(page.getByText("Browser association forgotten.", { exact: true })).toBeVisible();
  expect((await current(page, fixture)).state).toBe("unnamed");
  const saved = await registry(page, fixture);
  expect(saved.positions.map(row => row.code).sort()).toEqual(["BOST04C7XXXP02", "JFKT04B12XXP01", "JFKT04C7XXXP02"]);
  expect(saved.profiles).toMatchObject([{ code: "BOST04C7XXXP02", revision: 3 }]);
});

test("fixed naming reuses canonical aliases, distinguishes Gate and Lobby and offers legal short suggestions", async ({ page }) => {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  await chooseOwned(page, "Fixed position station", "JFK · New York John F. Kennedy");
  await page.getByLabel("Location raw label", { exact: true }).fill("B12");
  await page.getByRole("button", { name: "Suggest location alias", exact: true }).click();
  await expect(page.getByLabel("Location alias", { exact: true })).toHaveValue("B12XX");
  await page.getByRole("button", { name: "Register service position", exact: true }).click();
  await expect(page.getByText("Service position registered.", { exact: true })).toBeVisible();
  await mapPosition(page, "JFK · New York John F. Kennedy", "B12", "B12XX", "Gate", "2");
  await mapPosition(page, "JFK · New York John F. Kennedy", "B12", "LOB12", "Lobby", "1");
  const saved = await registry(page, fixture);
  expect(saved.terminals).toHaveLength(1);
  expect(saved.locations.map(row => [row.label, row.kind, row.alias])).toEqual([["B12", "gate", "B12XX"], ["B12", "lobby", "LOB12"]]);
  expect(saved.positions.map(row => row.code)).toEqual(["JFKT04B12XXP01", "JFKT04B12XXP02", "JFKT04LOB12P01"]);
});

test("native profile and position retirement render exact unavailable choices and keep names reserved through lost replies", async ({ page }) => {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  await mapPosition(page);
  await registerFixed(page, "Retired synthetic fixed client");
  await associateNativeFixedProfile(page);
  const selected = (await registry(page, fixture)).profiles[0]!;
  const held = await holdReply(page, "**/client-naming/profiles/*/retire", "drop");
  try {
    await page.getByRole("button", { name: "Retire selected profile", exact: true }).click();
    const original = await held.committed;
    expect(original.status).toBe(201);
    expect((await registry(page, fixture)).profiles[0]).toMatchObject({ id: selected.id, lifecycle: "retired", revision: 2 });
    held.release();
    await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Recover original naming request", exact: true }).click();
    await expect(page.getByText("Client profile retired.", { exact: true })).toBeVisible();
    await expect(page.getByText("Selected client profile unavailable", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Associate profile", exact: true })).toBeDisabled();
    expect((await current(page, fixture)).state).toBe("unavailable");
    await page.getByRole("button", { name: "Retire JFKT04B12XXP01", exact: true }).click();
    await expect(page.getByText("Service position retired.", { exact: true })).toBeVisible();
    await expect(page.getByText("Selected service position unavailable", { exact: true })).toBeVisible();
    const before = await registry(page, fixture);
    await page.getByRole("button", { name: "Register service position", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("reserved");
    await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toHaveCount(0);
    expect(await registry(page, fixture)).toEqual(before);
  } finally { held.release(); }
});

test("a lost registration recovered after a newer explicit selection preserves that browser intent", async ({ page }) => {
  const fixture = await portable(page, "Deliberate existing selection", false);
  const oldId = fixture.profile.id;
  await page.route("**/client-naming/profiles", async route => { expect((await route.fetch()).status()).toBe(201); await route.abort("failed"); }, { times: 1 });
  await page.getByLabel("Portable profile label", { exact: true }).fill("Original lost created selection");
  await page.getByRole("button", { name: "Register portable profile", exact: true }).click();
  await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Select Deliberate existing selection", exact: true }).click();
  await page.getByLabel("Portable profile label", { exact: true }).fill("Newer unsaved portable label");
  await page.getByRole("button", { name: "Recover original naming request", exact: true }).click();
  await expect(page.getByText("Portable profile registered.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select Deliberate existing selection", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Portable profile label", { exact: true })).toHaveValue("Newer unsaved portable label");
  expect((await registry(page, fixture)).profiles).toHaveLength(2);
  expect((await registry(page, fixture)).profiles.find(row => row.id === oldId)?.code).toBe(fixture.code);
});

test("NOMAD movement changes only this browser's station and explicit forget preserves another device and the code", async ({ page, browser }) => {
  const fixture = await portable(page, "Mobile native client");
  const device = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const other = await device.newPage();
  try {
    await other.goto("/app/");
    await other.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
    await other.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
    const login = other.waitForResponse(response => response.url().endsWith("/api/auth/sign-in/username") && response.request().method() === "POST");
    await other.getByRole("button", { name: "Sign in", exact: true }).click();
    expect((await login).status()).toBe(200);
    await expect(other.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
    await other.goto(fixture.route);
    await other.getByRole("button", { name: "Select Mobile native client", exact: true }).click();
    await associateNativeProfile(other, "BOS · Boston Logan");
    await associateNativeProfile(page, "ATL · Atlanta Hartsfield–Jackson");
    const moved = await current(page, fixture), untouched = await current(other, fixture);
    expect(moved.state).toBe("named"); expect(untouched.state).toBe("named");
    if (moved.state !== "named" || untouched.state !== "named") throw Error("Both devices must have admitted naming bindings.");
    expect(moved.association).toMatchObject({ station: "ATL", profile: { id: fixture.profile.id, code: fixture.code } });
    expect(untouched.association).toMatchObject({ station: "BOS", profile: { id: fixture.profile.id, code: fixture.code } });
    expect(moved.reference.browserReferenceId).not.toBe(untouched.reference.browserReferenceId);
    await page.getByRole("button", { name: "Forget this browser association", exact: true }).click();
    await expect(page.getByText("Browser association forgotten.", { exact: true })).toBeVisible();
    expect((await current(page, fixture)).state).toBe("unnamed");
    expect(await current(other, fixture)).toEqual(untouched);
    expect((await registry(page, fixture)).profiles).toMatchObject([{ id: fixture.profile.id, code: fixture.code, lifecycle: "active", revision: 1 }]);
  } finally { await device.close(); }
});

test("mobile native setup keeps its draft through dialog closure and supports keyboard association in both themes", async ({ page }, info) => {
  const fixture = await nativeNamingFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(fixture.route);
  await page.getByRole("button", { name: "Open client setup", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Client setup", exact: true });
  await dialog.getByLabel("Portable profile label", { exact: true }).fill("Keyboard native mobile");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Open client setup", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Open client setup", exact: true }).click();
  await expect(dialog.getByLabel("Portable profile label", { exact: true })).toHaveValue("Keyboard native mobile");
  await dialog.getByLabel("Portable profile label", { exact: true }).press("Enter");
  await expect(dialog.getByText("Portable profile registered.", { exact: true })).toBeVisible();
  const station = dialog.getByRole("combobox", { name: "Client work station", exact: true });
  await station.focus(); await page.keyboard.press("Space");
  await page.keyboard.press("j"); await page.keyboard.press("Enter");
  await expect(station).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(station).toContainText("JFK · New York John F. Kennedy");
  await expect(station).toBeFocused();
  await dialog.getByRole("button", { name: "Associate profile", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("Client profile associated.", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText((await registry(page, fixture)).profiles[0]!.code);
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole("button", { name: "Open client setup", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.screenshot({ path: info.outputPath("native-naming-desktop.png"), fullPage: true });
  await openSettings(page); await page.getByRole("radio", { name: "Dark", exact: true }).click(); await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath("native-naming-mobile.png"), fullPage: true });
  expect((await current(page, fixture)).state).toBe("named");
});

test("tenant naming administration stays separate from observer authority to allocate or associate an operating client", async ({ page }) => {
  const fixture = await portable(page, "Observer-readable native name");
  expect((await page.request.post(`${nativePlatform}/workspaces/${fixture.workspace.id}/grants`, { headers: fixture.headers, data: { actorId: fixture.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD"] } })).status()).toBe(201);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("table", { name: "Permitted client profiles", exact: true })).toContainText(fixture.code);
  for (const name of ["Register portable profile", "Associate profile"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  for (const name of ["Register fixed profile", "Register service position"]) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  const seen = await registry(page, fixture);
  expect(seen).toMatchObject({ canAdmin: true, canRegister: false });
  expect((await page.request.post(fixture.namingPath + "/profiles", { headers: fixture.headers, data: { operationId: crypto.randomUUID(), kind: "portable", friendlyLabel: "Observer denied" } })).status()).toBe(403);
  expect(await registry(page, fixture)).toEqual(seen);
  await mapPosition(page);
  await registerFixed(page, "Administrative fixed name without operating authority");
  expect((await registry(page, fixture)).profiles).toHaveLength(2);
});

test("same-browser signout and login revalidate its logical name while registry rollout withdrawal keeps minimal binding visible", async ({ page }) => {
  const fixture = await portable(page, "Revalidated native client");
  const before = await current(page, fixture);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByLabel("Current client", { exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
  const login = page.waitForResponse(response => response.url().endsWith("/api/auth/sign-in/username") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect((await login).status()).toBe(200);
  await expect(page.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
  await page.goto(fixture.route);
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(fixture.code);
  expect(await current(page, fixture)).toEqual(before);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { enabled: false, available: true } }));
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Register portable profile", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(fixture.code);
  expect(await current(page, fixture)).toEqual(before);
});

test("held native association and forget replies cannot detach or replace another tab's newer binding", async ({ page, context }) => {
  const fixture = await portable(page, "Original native binding");
  const originalBinding = await current(page, fixture);
  const sibling = await context.newPage();
  try {
    await sibling.goto(fixture.route);
    await registerNativePortable(sibling, "Replacement native binding");
    const replacement = (await registry(page, fixture)).profiles.find(row => row.friendlyLabel === "Replacement native binding")!;
    const held = await holdReply(page, "**/client-naming/associations");
    try {
      await associateNativeProfileStart(page, "BOS · Boston Logan");
      const admitted = await held.committed; expect(admitted.status).toBe(201);
      expect(await current(sibling, fixture)).toMatchObject({ state: "named", association: admitted.receipt.value });
      const associationRefresh = sibling.waitForResponse(response => response.url().endsWith(fixture.namingPath + "/current") && response.request().method() === "GET");
      await sibling.getByRole("button", { name: "Refresh client context", exact: true }).click();
      expect((await associationRefresh).status()).toBe(200);
      await expect(sibling.getByLabel("Current client", { exact: true })).toContainText("BOS");
      await sibling.getByRole("button", { name: "Select Replacement native binding", exact: true }).click();
      await associateNativeProfile(sibling);
      const latest = await current(sibling, fixture);
      held.release();
      await expect(page.getByText("Client profile associated.", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(replacement.code);
      expect(await current(page, fixture)).toEqual(latest);
    } finally { held.release(); }
    const forgetting = await holdReply(page, "**/client-naming/associations/forget");
    try {
      await page.getByRole("button", { name: "Forget this browser association", exact: true }).click();
      expect((await forgetting.committed).status).toBe(201);
      expect(await current(sibling, fixture)).toMatchObject({ state: "unnamed", association: null });
      const forgetRefresh = sibling.waitForResponse(response => response.url().endsWith(fixture.namingPath + "/current") && response.request().method() === "GET");
      await sibling.getByRole("button", { name: "Refresh client context", exact: true }).click();
      expect((await forgetRefresh).status()).toBe(200);
      await expect(sibling.getByLabel("Current client", { exact: true })).toContainText("Unnamed client");
      await sibling.getByRole("button", { name: "Select Original native binding", exact: true }).click();
      await associateNativeProfile(sibling);
      const latest = await current(sibling, fixture);
      forgetting.release();
      await expect(page.getByText("Browser association forgotten.", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(fixture.code);
      expect(await current(page, fixture)).toEqual(latest);
      expect(latest.reference.bindingRevision).toBeGreaterThan(originalBinding.reference.bindingRevision);
    } finally { forgetting.release(); }
    expect((await registry(page, fixture)).profiles).toHaveLength(2);
  } finally { await sibling.close(); }
});

async function associateNativeProfileStart(page: import("@playwright/test").Page, station: string) {
  await chooseOwned(page, "Client work station", station);
  await page.getByRole("button", { name: "Associate profile", exact: true }).click();
}

test("a held fixed-profile creation cannot restore omitted records after native membership and station narrowing", async ({ page }) => {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  await mapPosition(page);
  const backup = await nativeBackupAdministrator(page, fixture);
  const before = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  const held = await holdReply(page, "**/client-naming/profiles");
  try {
    await page.getByLabel("Fixed profile label", { exact: true }).fill("Original private JFK fixed creation");
    await page.getByRole("button", { name: "Register fixed profile", exact: true }).click();
    const original = await held.committed; expect(original.status).toBe(201);
    expect((await registry(page, fixture)).profiles).toHaveLength(1);
    expect((await backup.client.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: backup.headers, data: { actorId: fixture.actorId, role: "member" } })).status()).toBe(201);
    expect((await backup.client.post(`${nativePlatform}/workspaces/${fixture.workspace.id}/grants`, { headers: backup.headers, data: { actorId: fixture.actorId, role: before.role, airlines: before.airlines, stations: ["BOS"], capabilities: before.capabilities } })).status()).toBe(201);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(page.getByRole("table", { name: "Permitted client profiles", exact: true }).locator("tbody tr")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Register fixed profile", exact: true })).toHaveCount(0);
    held.release();
    await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("Original private JFK fixed creation");
    await expect(page.getByRole("main")).not.toContainText("JFKT04B12XXP01");
    expect(await registry(page, fixture)).toMatchObject({ canAdmin: false, profiles: [], positions: [], terminals: [], locations: [] });
    const denied = await page.request.get(`${fixture.namingPath}/operations/${original.receipt.operationId}?original=1`);
    expect(denied.status()).toBe(403);
  } finally { held.release(); await backup.client.dispose(); }
});

test("membership-only withdrawal retires private controls and held receipt values while identical operating grants remain readable", async ({ page }) => {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  await mapPosition(page);
  await registerFixed(page, "Readable fixed profile before downgrade");
  await associateNativeFixedProfile(page);
  const backup = await nativeBackupAdministrator(page, fixture);
  const before = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  await editProfile(page);
  const held = await holdReply(page, "**/client-naming/profiles/*/update");
  try {
    await page.getByLabel("Client friendly label", { exact: true }).fill("Original admitted fixed save");
    await page.getByRole("button", { name: "Save client profile", exact: true }).click();
    const original = await held.committed; expect(original.status).toBe(201);
    if (original.receipt.action !== "profile.update") throw new Error("Expected the admitted fixed-profile update receipt.");
    await page.getByLabel("Client friendly label", { exact: true }).fill("Retired private newer administrator draft");
    expect((await backup.client.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: backup.headers, data: { actorId: fixture.actorId, role: "member" } })).status()).toBe(201);
    const after = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json()).workspaces.find(row => row.id === fixture.workspace.id)!;
    const grant = (row: typeof before) => [row.role, row.airlines, row.stations, row.capabilities, row.visibilityVersion, row.sourceGeneration];
    expect(grant(after)).toEqual(grant(before));
    expect(after.namingAccess).toEqual({ canAdmin: false, canRegister: true, administrationStations: [] });
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(page.getByRole("table", { name: "Permitted client profiles", exact: true })).toContainText("Original admitted fixed save");
    for (const name of ["Register fixed profile", "Register service position", "Edit profile", "Save client profile", "Retire selected profile"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    held.release();
    await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toBeVisible();
    await expect(page.getByLabel("Client friendly label", { exact: true })).toHaveCount(0);
    const lookup = await page.request.get(`${fixture.namingPath}/operations/${original.receipt.operationId}?original=1`);
    expect(lookup.status()).toBe(200);
    expect(originalNamingResultSchema.parse(await lookup.json())).toEqual({ state: "committed", operationId: original.receipt.operationId, actorId: fixture.actorId, tenantId: fixture.tenant.id, workspaceId: fixture.workspace.id,
      request: { action: "profile.update", targetId: original.receipt.value.id, input: profileUpdateInputSchema.parse(original.input) }, browserReferenceId: null, receipt: original.receipt });
    await page.getByRole("button", { name: "Recover original naming request", exact: true }).click();
    await expect(page.getByText("Client profile saved.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Recover original naming request", exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Client friendly label", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("main")).not.toContainText("Retired private newer administrator draft");
    for (const name of ["Register fixed profile", "Register service position", "Edit profile", "Save client profile", "Retire selected profile"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    const beforeDenied = await registry(page, fixture);
    const denied = await page.request.post(`${fixture.namingPath}/profiles/${original.receipt.value.id}/update`, { headers: fixture.headers, data: { ...profileUpdateInputSchema.parse(original.input), operationId: crypto.randomUUID(), expectedRevision: original.receipt.value.revision, friendlyLabel: "Denied fresh member fixed edit" } });
    expect(denied.status()).toBe(403);
    expect(await registry(page, fixture)).toEqual(beforeDenied);
    expect((await registry(page, fixture)).profiles).toMatchObject([{ code: "JFKT04B12XXP01", friendlyLabel: "Original admitted fixed save", revision: 2 }]);
    expect((await backup.client.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: backup.headers, data: { actorId: fixture.actorId, role: "tenant-admin" } })).status()).toBe(201);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await page.getByRole("button", { name: "Select Original admitted fixed save", exact: true }).click();
    await editProfile(page);
    await expect(page.getByLabel("Client friendly label", { exact: true })).toHaveValue("Original admitted fixed save");
    expect((await registry(page, fixture)).profiles).toMatchObject([{ code: "JFKT04B12XXP01", revision: 2 }]);
  } finally { held.release(); await backup.client.dispose(); }
});

test("first narrowed registry read failure and older returned bytes cannot restore former station data or administrator drafts", async ({ page }) => {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  await mapPosition(page);
  await registerFixed(page, "Private former JFK profile");
  await associateNativeFixedProfile(page);
  await editProfile(page);
  await page.getByLabel("Client friendly label", { exact: true }).fill("Private former administrator draft");
  const backup = await nativeBackupAdministrator(page, fixture);
  const before = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  let release!: () => void, reached!: () => void, delivered!: () => void, outage = false;
  const released = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { reached = resolve; });
  const finished = new Promise<void>(resolve => { delivered = resolve; });
  await page.route("**/client-naming", async route => {
    if (outage) await route.fulfill({ status: 503, json: { error: { code: "REFRESH_UNAVAILABLE", message: "First narrowed naming read unavailable." } } });
    else { const response = await route.fetch(), body = await response.body(); expect(response.status()).toBe(200); reached(); await released; await route.fulfill({ response, body }).catch(() => {}); delivered(); }
  });
  try {
    await page.getByRole("button", { name: "Refresh client context", exact: true }).click();
    await started;
    outage = true;
    expect((await backup.client.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: backup.headers, data: { actorId: fixture.actorId, role: "member" } })).status()).toBe(201);
    expect((await backup.client.post(`${nativePlatform}/workspaces/${fixture.workspace.id}/grants`, { headers: backup.headers, data: { actorId: fixture.actorId, role: before.role, airlines: before.airlines, stations: ["BOS"], capabilities: before.capabilities } })).status()).toBe(201);
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("First narrowed naming read unavailable.");
    const hidden = async () => {
      for (const text of ["Private former JFK profile", "Private former administrator draft", "JFKT04B12XXP01"]) await expect(page.getByRole("main")).not.toContainText(text);
      await expect(page.getByRole("table", { name: "Permitted client profiles", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Register fixed profile", exact: true })).toHaveCount(0);
    };
    await hidden();
    release(); await finished;
    await hidden();
    outage = false; await page.unroute("**/client-naming");
    await page.getByRole("button", { name: "Refresh client context", exact: true }).click();
    await expect(page.getByRole("table", { name: "Permitted client profiles", exact: true }).locator("tbody tr")).toHaveCount(0);
    expect(await registry(page, fixture)).toMatchObject({ profiles: [], positions: [], locations: [], terminals: [] });
    expect((await current(page, fixture)).state).toBe("unavailable");
  } finally { release(); await backup.client.dispose(); }
});

test("a failed first registry read after membership-only downgrade removes old administration without changing operating scope", async ({ page }) => {
  const fixture = await nativeNamingFixture(page);
  await page.goto(fixture.route);
  await mapPosition(page);
  await registerFixed(page, "Readable exact fixed profile");
  await associateNativeFixedProfile(page);
  await editProfile(page);
  await page.getByLabel("Client friendly label", { exact: true }).fill("Private draft before administrative withdrawal");
  const before = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  expect((await page.request.post(`${nativePlatform}/tenants/${fixture.tenant.id}/memberships`, { headers: fixture.headers, data: { actorId: fixture.actorId, role: "member" } })).status()).toBe(201);
  const after = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json()).workspaces.find(row => row.id === fixture.workspace.id)!;
  expect([after.role, after.stations, after.airlines, after.capabilities, after.visibilityVersion, after.sourceGeneration]).toEqual([before.role, before.stations, before.airlines, before.capabilities, before.visibilityVersion, before.sourceGeneration]);
  await page.route("**/client-naming", route => route.fulfill({ status: 503, json: { error: { code: "REFRESH_UNAVAILABLE", message: "First member naming read unavailable." } } }));
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("First member naming read unavailable.");
  for (const name of ["Register fixed profile", "Register service position", "Save client profile", "Retire selected profile"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Permitted client profiles", exact: true })).toHaveCount(0);
  await page.unroute("**/client-naming");
  await page.getByRole("button", { name: "Refresh client context", exact: true }).click();
  await expect(page.getByRole("table", { name: "Permitted client profiles", exact: true })).toContainText("Readable exact fixed profile");
  await expect(page.getByLabel("Client friendly label", { exact: true })).toHaveCount(0);
  expect((await registry(page, fixture)).canAdmin).toBe(false);
});
