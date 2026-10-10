import { expect, request as playwrightRequest, type Page, type Request, type TestInfo } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { productAdministrationWorkspaceSchema, productBootstrapSchema, productModuleAdmissionSchema, productTenantCreatedSchema, sourceCatalogSchema, sourceConnectionSchema, sourceSnapshotSchema, type SourceConnection } from "@airline/contracts";
import { administrationEmployee } from "../../support/product-platform-fixture.js";

export const sourcesPlatform = "/api/v1/app/operations/platform";
export type SourcesBrowserFixture = Awaited<ReturnType<typeof nativeSourcesBrowserFixture>>;
export async function nativeRead(page: Page, path: string, info?: TestInfo) {
  const response = await page.request.get(path), raw = await response.text();
  if (info) await info.attach(`native-GET-${path.split("/").at(-1)}`, { body: JSON.stringify({ method: "GET", path, status: response.status(), returned: raw }), contentType: "application/json" });
  return { response, body: JSON.parse(raw) };
}
export async function nativeSave(page: Page, fixture: SourcesBrowserFixture, path: string, body: unknown, info?: TestInfo) {
  const response = await page.request.post(path, { headers: fixture.headers, data: body }), raw = await response.text();
  if (info) await info.attach(`native-POST-${path.split("/").at(-1)}`, { body: JSON.stringify({ method: "POST", path, submitted: JSON.stringify(body), status: response.status(), returned: raw }), contentType: "application/json" });
  return { response, body: JSON.parse(raw) };
}
export async function nativeSourceSnapshot(page: Page, fixture: SourcesBrowserFixture, info?: TestInfo) { const result = await nativeRead(page, fixture.root + "/snapshot", info); expect(result.response.status()).toBe(200); return sourceSnapshotSchema.parse(result.body); }
export async function nativeSourceConnection(page: Page, fixture: SourcesBrowserFixture, id: string, info?: TestInfo) { const result = await nativeRead(page, fixture.root + "/connections/" + id, info); expect(result.response.status()).toBe(200); return sourceConnectionSchema.parse(result.body); }
export const sourceCard = (page: Page, connection: SourceConnection) => page.getByRole("region", { name: `Connection ${connection.label} · ${connection.id.slice(0, 8)}`, exact: true });
export async function openSources(page: Page, fixture: SourcesBrowserFixture) { await page.goto(`/app/workspaces/${fixture.workspace.id}/sources`); await expect(page.getByRole("heading", { name: "Sources", level: 1, exact: true })).toBeVisible(); await expect(page.getByRole("region", { name: "Source observations", exact: true })).toBeVisible(); }
export async function sourceConnections(page: Page) { await page.getByRole("tab", { name: "Connections", exact: true }).click(); }
export async function createSourceUI(page: Page, fixture: SourcesBrowserFixture, label: string, info: TestInfo) {
  await sourceConnections(page); await chooseSource(page, "Approved profile", label);
  const reply = page.waitForResponse(response => response.url().endsWith(fixture.root + "/connections") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Create prepared connection", exact: true }).click(); const response = await reply, raw = await response.text();
  await info.attach("prepared-connection", { body: JSON.stringify({ submitted: response.request().postData(), status: response.status(), returned: raw }), contentType: "application/json" });
  expect(response.status()).toBe(201); const connection = sourceConnectionSchema.parse(JSON.parse(raw)); await expect(sourceCard(page, connection)).toBeVisible(); return connection;
}
export async function sourceActionUI(page: Page, fixture: SourcesBrowserFixture, connection: SourceConnection, name: string, action: string, info: TestInfo, status = 200) {
  const path = `${fixture.root}/connections/${connection.id}/${action}`, pattern = "**" + path;
  let complete!: (value: { request: Request; status: number; raw: string }) => void, fail!: (error: unknown) => void;
  const reply = new Promise<{ request: Request; status: number; raw: string }>((resolve, reject) => { complete = resolve; fail = reject; });
  const trigger = sourceCard(page, connection).getByRole("button", { name, exact: true });
  const triggerElement = await trigger.elementHandle();
  if (!triggerElement) throw new Error("The exact Source action trigger must exist before submission.");
  let collected = false;
  const collect = async (route: import("@playwright/test").Route) => {
    if (collected) { await route.fallback(); return; }
    collected = true;
    try {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), raw = (await response.body()).toString();
      const actual = { request: route.request(), status: response.status(), raw };
      await expect.poll(() => triggerElement.evaluate(element => !element.isConnected || element.getAttribute("aria-busy") === "true")).toBe(true);
      await route.fulfill({ response, body: raw }); complete(actual);
    } catch (error) { fail(error); }
  };
  await page.route(pattern, collect);
  try {
    const [actual] = await Promise.all([reply, trigger.click()]);
    expect(actual.request.method()).toBe("POST"); expect(new URL(actual.request.url()).pathname).toBe(path);
    await info.attach(`source-${action}`, { body: JSON.stringify({ method: actual.request.method(), path, submitted: actual.request.postData(), headers: await actual.request.allHeaders(), status: actual.status, returned: actual.raw, collection: "Same original native POST fetched once; actual bytes fulfilled unchanged." }), contentType: "application/json" });
    expect(actual.status).toBe(status);
    // The same public trigger survives pause/resume naming changes. Keep interception stable through its refresh.
    await expect.poll(() => triggerElement.evaluate(element => !element.isConnected || element.getAttribute("aria-busy") !== "true")).toBe(true);
    return JSON.parse(actual.raw);
  } finally {
    // Reviewed activation retires its trigger before delivery. Its collected, fallback-only route ends with this test Page.
    if (!page.isClosed() && await triggerElement.evaluate(element => element.isConnected)) await page.unroute(pattern, collect);
  }
}
export async function holdSourceReply(page: Page, url: string, info: TestInfo, delivery: "reply" | "drop" | "deny" = "reply") {
  const pattern = "**" + url, orderPath = info.outputPath(`held-source-delivery-order-${process.hrtime.bigint()}.json`);
  let wake!: () => void, reached!: (value: { request: Request; status: number; payload: unknown; raw: string }) => void, failStarted!: (error: unknown) => void;
  const waiting = new Promise<void>(resolve => { wake = resolve; }), started = new Promise<{ request: Request; status: number; payload: unknown; raw: string }>((resolve, reject) => { reached = resolve; failStarted = reject; });
  void started.catch(() => {});
  let captured: Request | undefined, claimed = false, released = false, closed = false, observed = false, cleaned = false, premature: Error | undefined;
  const events: { order: number; event: string; at: number; released: boolean; status?: number }[] = [];
  const record = (event: string, status?: number) => { if (events.length < 16) events.push({ order: events.length + 1, event, at: Date.now(), released, ...(status === undefined ? {} : { status }) }); };
  const observe = (response: import("@playwright/test").Response) => {
    if (response.request() !== captured || observed) return;
    observed = true; record("browser-response", response.status());
    if (!released) { premature = new Error("The held native reply reached the browser before caller release."); failStarted(premature); }
  };
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true; page.off("response", observe); page.off("close", abandon);
    let cleanupError: unknown;
    try { await page.unroute(pattern, handler); } catch (error) { if (!page.isClosed()) cleanupError = error; }
    record("owned-cleanup");
    await writeFile(orderPath, JSON.stringify({ path: url, delivery, released, closed, browserResponseObserved: observed, prematureDelivery: Boolean(premature), events }));
    await info.attach("held-source-delivery-order", { path: orderPath, contentType: "application/json" }).catch(() => {});
    if (cleanupError) throw cleanupError;
  };
  const abandon = () => {
    closed = true; record("page-closed"); wake();
    if (!claimed) { failStarted(new Error("The page closed before the held native request was captured.")); void cleanup().catch(() => {}); }
  };
  const handler = async (route: import("@playwright/test").Route) => {
    if (claimed) { await route.fallback(); return; }
    claimed = true; captured = route.request(); record("request-captured");
    try {
      const response = await route.fetch(), raw = (await response.body()).toString(); record("native-reply-fetched", response.status());
      await info.attach("held-original-reply", { body: JSON.stringify({ path: new URL(route.request().url()).pathname, method: route.request().method(), submitted: route.request().postData(), status: response.status(), returned: raw }), contentType: "application/json" });
      reached({ request: route.request(), status: response.status(), payload: JSON.parse(raw), raw });
      await waiting;
      if (closed) { record("context-abandoned"); return; }
      if (premature) throw premature;
      record("delivery-attempt");
      if (delivery === "drop") await route.abort("failed").catch(() => {}); else if (delivery === "deny") await route.fulfill({ status: 403, json: { error: { code: "CONTROLLED_DELIVERY_DENIAL", message: "The reply could not be delivered." } } }).catch(() => {}); else await route.fulfill({ response, body: raw }).catch(() => {});
      record("delivery-attempt-settled");
      const browserResponse = await captured.response(); if (browserResponse) observe(browserResponse); else record("request-ended-without-response");
    } catch (error) { failStarted(error); await route.abort("failed").catch(() => {}); }
    finally { await cleanup(); }
  };
  const release = () => { if (!released) { released = true; record("caller-release"); wake(); } if (premature) throw premature; };
  page.on("response", observe); page.on("close", abandon);
  try { await page.route(pattern, handler); } catch (error) { failStarted(error); await cleanup(); throw error; }
  record("barrier-registered");
  return { started, release };
}
export async function holdSourceDispatch(page: Page, url: string) {
  let release!: () => void, reached!: (request: Request) => void; const waiting = new Promise<void>(resolve => { release = resolve; }), started = new Promise<Request>(resolve => { reached = resolve; });
  await page.route("**" + url, async route => { reached(route.request()); await waiting; await route.continue().catch(() => {}); }, { times: 1 }); return { started, release };
}
export async function namedSourceActor(page: Page, employee: { username: string; password: string }) {
  const origin = new URL(page.url()).origin, client = await playwrightRequest.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } });
  expect((await client.post("/api/auth/sign-in/username", { data: { username: employee.username, password: employee.password } })).status()).toBe(200);
  const session = await (await client.get("/api/v1/app/session")).json(); return { client, actorId: session.identity.actorId as string, headers: { Origin: origin, "X-CSRF-Token": session.csrfToken as string } };
}
export async function recordSourceBrowserHTTP(page: Page, info: TestInfo) {
  const rows: unknown[] = [], pending = new Set<Promise<void>>();
  page.on("response", response => { if (!new URL(response.url()).pathname.startsWith("/api/") || response.request().resourceType() === "eventsource") return; const work = (async () => { try { rows.push({ path: new URL(response.url()).pathname, method: response.request().method(), submitted: response.request().postData(), status: response.status(), returned: await response.text() }); } catch { rows.push({ path: new URL(response.url()).pathname, status: response.status(), body: "Response bytes were cancelled with their context." }); } })(); pending.add(work); void work.finally(() => { pending.delete(work); }); });
  return async () => { await Promise.all(pending); await info.attach("actual-browser-http", { body: JSON.stringify(rows), contentType: "application/json" }); };
}
export async function nativeSourcesBrowserFixture(page: Page) {
  const fixture: { configurationPath: string } = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8"));
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, workspaceAdmin: { enabled: true, available: true }, sources: { enabled: true, available: true } }));
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
  const tenantReply = await page.request.post(sourcesPlatform + "/tenants", { headers, data: { name: "Synthetic Sources09 customer" } }); expect(tenantReply.status()).toBe(201);
  const tenant = productTenantCreatedSchema.parse(await tenantReply.json());
  const workspaceReply = await page.request.post(`${sourcesPlatform}/tenants/${tenant.id}/workspaces`, { headers, data: { name: "Synthetic Sources09 connected desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] } }); expect(workspaceReply.status()).toBe(201);
  const workspace = productAdministrationWorkspaceSchema.parse(await workspaceReply.json()), root = `${sourcesPlatform}/workspaces/${workspace.id}`;
  const grant = await page.request.post(root + "/grants", { headers, data: { actorId: bootstrap.identity.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup", "passenger.read"] } }); expect(grant.status()).toBe(201);
  const admissionReply = await page.request.get(`/api/v1/app/workspaces/${workspace.id}/modules/sources`); expect(admissionReply.status()).toBe(200);
  expect(productModuleAdmissionSchema.parse(await admissionReply.json()).module).toMatchObject({ id: "sources", authorized: true, rollout: true, status: "ready" });
  const catalogReply = await page.request.get(root + "/connections"); expect(catalogReply.status()).toBe(200);
  const catalog = sourceCatalogSchema.parse(await catalogReply.json());
  expect(catalog.profiles.some(profile => profile.id === "browser-source")).toBe(true);
  expect((await page.request.get("/api/v1/platform/context")).status()).toBe(401);
  return { workspace, tenant, root, headers, actorId: bootstrap.identity.actorId, configurationPath: fixture.configurationPath };
}

export async function chooseSource(page: Page, name: string, label: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

export async function providerInspection(page: Page, port = 4372, input?: unknown) {
  const response = input === undefined
    ? await page.request.get(`http://127.0.0.1:${port}/inspection`, { headers: { Authorization: "Bearer Synthetic-browser-control-only-2026" } })
    : await page.request.post(`http://127.0.0.1:${port}/control`, { headers: { Authorization: "Bearer Synthetic-browser-control-only-2026" }, data: input });
  expect(response.status()).toBe(200);
  return response.json();
}

export async function inventoryInspection(page: Page, input?: unknown) {
  const response = input === undefined
    ? await page.request.get("http://127.0.0.1:4377/inspection", { headers: { "X-Control-Key": "independent-inventory-control" } })
    : await page.request.post("http://127.0.0.1:4377/control", { headers: { "X-Control-Key": "independent-inventory-control" }, data: input });
  expect(response.status()).toBe(200); return response.json();
}
