import { test, expect, type Page } from "@playwright/test";
import { password, workspaceTask } from "./helpers";

async function openFields(page: Page) {
  await page.goto("/");
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page.getByRole("button", { name: "Sign in to staff lab", exact: true }).click();
  const context = await page.evaluate(async () => {
    const session = await (await fetch("/api/v1/session")).json();
    const post = async (path: string, input: unknown) => {
      const response = await fetch("/api/v1" + path, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: JSON.stringify(input) });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    };
    const tenant = await post("/platform/tenants", { name: "Customer field audit" });
    const workspace = await post(`/platform/tenants/${tenant.id}/workspaces`, { name: "Synthetic audit desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] });
    const root = `/platform/workspaces/${workspace.id}`;
    await post(`${root}/grants`, { actorId: session.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] });
    const connection = await post(`${root}/connections`, { profileId: "browser-schema" });
    await post(`${root}/connections/${connection.id}/sync`, {});
    await post(`${root}/connections/${connection.id}/activate`, {});
    return { tenant, workspace, actorId: session.actorId, root };
  });
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await page.getByRole("combobox", { name: "Tenant", exact: true }).selectOption(context.tenant.id);
  await workspaceTask(page, "Fields");
  await page.getByLabel("Stable field key", { exact: true }).fill("count");
  await page.getByLabel("Label", { exact: true }).fill("Count");
  await page.getByRole("combobox", { name: "Value type", exact: true }).selectOption("integer");
  await page.getByRole("button", { name: "Publish customer field", exact: true }).click();
  for (const right of ["Preview authorized schema data", "Customer fields: read", "Customer fields: write", "Customer fields: search", "Customer fields: ai"]) await page.getByRole("checkbox", { name: right, exact: true }).check();
  await page.getByRole("button", { name: "Save field permissions", exact: true }).click();
  await expect(page.locator(".schema-table-wrap tbody tr")).toHaveCount(3);
  return context;
}

async function editCount(page: Page) {
  await page.locator(".schema-table-wrap tbody tr").first().getByRole("button").click();
  await page.getByRole("combobox", { name: "Editable field", exact: true }).selectOption({ label: "Count" });
}

test("original local save survives access replacement and access restoration", async ({ page }) => {
  const context = await openFields(page);
  await editCount(page);
  await page.getByLabel("Count", { exact: true }).fill("7");
  await page.route("**/customer-schema/edits", async route => { await route.fetch(); await route.abort("failed"); }, { times: 1 });
  await page.getByRole("button", { name: "Save field", exact: true }).click();
  await expect(page.getByRole("button", { name: "Recover original save", exact: true })).toBeVisible();
  const original = await page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(key => key.startsWith("customer-edit:"))!)!);
  // Keep the first permission save in flight while the administrator drafts the next change.
  let releaseGrant!: () => void;
  const heldGrant = new Promise<void>(resolve => { releaseGrant = resolve; });
  let grantStarted!: () => void;
  const startedGrant = new Promise<void>(resolve => { grantStarted = resolve; });
  await page.route("**/customer-schema/grants", async route => {
    grantStarted();
    await heldGrant;
    await route.continue();
  }, { times: 1 });
  await page.getByRole("checkbox", { name: "Customer fields: ai", exact: true }).uncheck();
  await page.getByRole("button", { name: "Save field permissions", exact: true }).click();
  await startedGrant;
  const previewRight = page.getByRole("checkbox", { name: "Preview authorized schema data", exact: true });
  await previewRight.uncheck();
  releaseGrant();
  await expect(page.getByRole("button", { name: "Save field permissions", exact: true })).toBeEnabled();
  await expect(previewRight).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Recover original save", exact: true })).toBeVisible();
  await editCount(page);
  await expect(page.getByRole("button", { name: "Save field", exact: true })).toBeDisabled();
  const revokedGrant = page.waitForRequest(request => request.url().includes("/customer-schema/grants") && request.method() === "POST");
  await page.getByRole("button", { name: "Save field permissions", exact: true }).click();
  expect((await revokedGrant).postDataJSON().permissions).not.toContain("schema.preview");
  await expect(page.locator(".schema-table-wrap tbody tr")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Recover original save", exact: true })).not.toBeVisible();
  await page.getByRole("checkbox", { name: "Preview authorized schema data", exact: true }).check();
  await page.getByRole("button", { name: "Save field permissions", exact: true }).click();
  await expect(page.getByRole("button", { name: "Recover original save", exact: true })).toBeVisible();
  const recovery = page.waitForRequest(request => request.url().includes("/customer-schema/edits") && request.method() === "POST");
  await page.getByRole("button", { name: "Recover original save", exact: true }).click();
  expect((await recovery).postDataJSON()).toEqual(JSON.parse(original));
  expect((await recovery).url()).toContain(`namespace=${JSON.parse(original).entity.namespace}`);
  await expect(page.getByRole("button", { name: "Recover original save", exact: true })).not.toBeVisible();
  const receipt = await page.request.get(`/api/v1${context.root}/customer-schema/receipts/${JSON.parse(original).operationId}`);
  expect((await receipt.json()).contributionRevision).toBe(1);
  // An unsaved draft belongs to the selected actor and source installation.
  await previewRight.uncheck();
  const grantActor = page.getByLabel("Approved tenant actor", { exact: true });
  await grantActor.fill("another-synthetic-actor");
  await expect(page.getByRole("checkbox", { name: "Customer fields: read", exact: true })).not.toBeChecked();
  await grantActor.fill(context.actorId);
  await expect(previewRight).toBeChecked();
  await page.evaluate(async ({ root }) => {
    const session = await (await fetch("/api/v1/session")).json();
    const response = await fetch(`/api/v1${root}/connections`, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: JSON.stringify({ profileId: "browser-source" }) });
    if (!response.ok) throw new Error(await response.text());
    const connection = await response.json();
    const sync = await fetch(`/api/v1${root}/connections/${connection.id}/sync`, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: "{}" });
    if (!sync.ok) throw new Error(await sync.text());
    const comparisonResponse = await fetch(`/api/v1${root}/connections/${connection.id}/comparison`);
    if (!comparisonResponse.ok) throw new Error(await comparisonResponse.text());
    const comparison = await comparisonResponse.json();
    const activate = await fetch(`/api/v1${root}/connections/${connection.id}/activate`, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: JSON.stringify({ capabilities: ["flight.read"], replace: true, reviewFingerprint: comparison.reviewFingerprint }) });
    if (!activate.ok) throw new Error(await activate.text());
  }, context);
  await page.getByRole("button", { name: "Refresh fields", exact: true }).click();
  const installation = page.getByRole("combobox", { name: "Source installation", exact: true });
  await expect(installation.locator('option[value="controlled-lab"]')).toHaveCount(1);
  await page.getByRole("checkbox", { name: "Customer fields: ai", exact: true }).check();
  await installation.selectOption("controlled-lab");
  await expect(page.locator(".schema-table-wrap tbody tr")).toHaveCount(0);
  await expect(previewRight).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Customer fields: ai", exact: true })).not.toBeChecked();
  await installation.selectOption("controlled-schema");
  await expect(previewRight).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Customer fields: ai", exact: true })).not.toBeChecked();
  await expect(page.locator(".schema-table-wrap tbody tr")).toHaveCount(3);
});

test("integer capture rejects absent and invalid input but accepts explicit zero", async ({ page }) => {
  const context = await openFields(page);
  await editCount(page);
  const saves: unknown[] = [];
  page.on("request", request => { if (request.url().includes("/customer-schema/edits") && request.method() === "POST") saves.push(request.postDataJSON()); });
  for (const input of ["", "   ", "1.2", "NaN", "1e2"]) {
    await page.getByLabel("Count", { exact: true }).fill(input);
    await page.getByRole("button", { name: "Save field", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Enter a whole number");
    expect(saves).toHaveLength(0);
  }
  await page.getByLabel("Count", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Save field", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Field saved");
  expect(saves).toHaveLength(1);
  expect((saves[0] as { changes: { value: unknown }[] }).changes[0].value).toEqual({ state: "known", value: { type: "integer", value: 0 } });
  await page.evaluate(async ({ root, tenant }) => {
    const session = await (await fetch("/api/v1/session")).json();
    const registry = await (await fetch(`/api/v1${root}/customer-schema/registry`)).json();
    const template = registry.bundle.fields[0];
    const fields = [{ ...template, fieldId: `custom.${tenant.id}.passengerLeg.flag`, label: "Flag", type: { kind: "boolean" } }, { ...template, fieldId: `custom.${tenant.id}.passengerLeg.note`, label: "Note", type: { kind: "text", minLength: 0, maxLength: 256 } }];
    const response = await fetch(`/api/v1${root}/customer-schema/publish`, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: JSON.stringify({ expectedActiveRevision: registry.activeRevision, bundle: { ...registry.bundle, revision: registry.activeRevision + 1, fields: [...registry.bundle.fields, ...fields] } }) });
    if (!response.ok) throw new Error(await response.text());
  }, context);
  await page.getByRole("button", { name: "Refresh fields", exact: true }).click();
  await expect(page.locator(".schema-table-wrap thead")).toContainText("Flag");
  await page.locator(".schema-table-wrap tbody tr").first().getByRole("button").click();
  await page.getByRole("combobox", { name: "Editable field", exact: true }).selectOption({ label: "Flag" });
  await page.getByRole("button", { name: "Save field", exact: true }).click();
  await expect.poll(() => saves.length).toBe(2);
  await expect(page.getByRole("button", { name: "Save field", exact: true })).toBeEnabled();
  await page.getByRole("combobox", { name: "Editable field", exact: true }).selectOption({ label: "Note" });
  await page.getByRole("button", { name: "Save field", exact: true }).click();
  await expect.poll(() => saves.length).toBe(3);
  expect((saves[1] as { changes: { value: unknown }[] }).changes[0].value).toEqual({ state: "known", value: { type: "boolean", value: false } });
  expect((saves[2] as { changes: { value: unknown }[] }).changes[0].value).toEqual({ state: "known", value: { type: "text", value: "" } });
});

test("authorized late fields remain selectable within the twenty-field query budget", async ({ page }) => {
  const context = await openFields(page);
  const ids = await page.evaluate(async ({ root, tenant }) => {
    const session = await (await fetch("/api/v1/session")).json();
    const registry = await (await fetch(`/api/v1${root}/customer-schema/registry`)).json();
    const template = registry.bundle.fields[0];
    const extras = Array.from({ length: 21 }, (_, index) => ({ ...template, fieldId: `custom.${tenant.id}.passengerLeg.extra-${index}`, label: `Extra ${index}`, type: { kind: "text", minLength: 0, maxLength: 256 } }));
    const late = { ...template, fieldId: `custom.${tenant.id}.flightLeg.late`, entityKind: "flightLeg", label: "Late flight field" };
    const hidden = { ...extras[20], fieldId: `custom.${tenant.id}.passengerLeg.hidden`, label: "Restricted hidden field", permissions: { read: ["schema.admin"], write: [], search: [], export: [], ai: [] } };
    // schema.admin is granted to this facilitator; a separately registered permission remains withheld.
    const registryResponse = await fetch(`/api/v1${root}/customer-schema/registry`, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: JSON.stringify({ id: "customer.restricted.read", label: "Restricted read" }) });
    if (!registryResponse.ok) throw new Error(await registryResponse.text());
    hidden.permissions.read = ["customer.restricted.read"];
    hidden.permissions.write = ["customer.restricted.read"];
    const response = await fetch(`/api/v1${root}/customer-schema/publish`, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: JSON.stringify({ expectedActiveRevision: registry.activeRevision, bundle: { ...registry.bundle, revision: registry.activeRevision + 1, fields: [...registry.bundle.fields, ...extras, late, hidden], layouts: [...registry.bundle.layouts, { layoutId: "late-layout", entityKind: "passengerLeg", label: "Late fields", placement: "columns", fieldIds: [extras[20].fieldId] }] } }) });
    if (!response.ok) throw new Error(await response.text());
    return { extra: extras[20].fieldId, late: late.fieldId };
  }, context);
  const queries: { fields: { optional: string[]; required: string[] }; filters: { fieldId: string }[]; sorts: { fieldId: string }[] }[] = [];
  page.on("request", request => { if (request.url().includes("/customer-schema/query") && request.method() === "POST") queries.push(request.postDataJSON()); });
  await page.getByRole("button", { name: "Refresh fields", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Search customer field", exact: true }).locator("option").filter({ hasText: "Extra 20" })).toHaveCount(1);
  await page.getByRole("combobox", { name: "Search customer field", exact: true }).selectOption({ label: "Extra 20" });
  await page.getByLabel("Starts with", { exact: true }).fill("synthetic");
  await expect.poll(() => queries.some(query => query.fields.optional.length === 20 && query.filters.some(filter => filter.fieldId === ids.extra))).toBe(true);
  await page.getByLabel("Starts with", { exact: true }).fill("");
  await page.getByRole("combobox", { name: "Search customer field", exact: true }).selectOption("");
  await page.getByRole("combobox", { name: "Field layout", exact: true }).selectOption("late-layout");
  await expect(page.locator(".schema-table-wrap thead")).toContainText("Extra 20");
  await page.getByRole("combobox", { name: "Field layout", exact: true }).selectOption("");
  await page.getByRole("listbox", { name: "Visible customer fields", exact: true }).selectOption([ids.extra]);
  await page.getByRole("combobox", { name: "Search customer field", exact: true }).selectOption({ label: "Extra 0" });
  await page.getByLabel("Starts with", { exact: true }).fill("synthetic");
  await expect.poll(() => queries.some(query => query.filters.length > 0)).toBe(true);
  await expect(page.locator(".customer-schema-workbench")).not.toContainText("Restricted hidden field");
  await page.getByRole("combobox", { name: "Record type", exact: true }).selectOption("flightLeg");
  await expect(page.locator(".schema-table-wrap")).toContainText("Late flight field");
  expect(queries.some(query => query.fields.optional.includes(ids.extra))).toBe(true);
  expect(queries.every(query => new Set([...query.fields.optional, ...query.fields.required, ...query.filters.map(filter => filter.fieldId), ...query.sorts.map(sort => sort.fieldId)]).size <= 20)).toBe(true);
});

test("refresh uses the latest record kind and discards an older in-flight query", async ({ page }) => {
  await openFields(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let intercepted!: () => void;
  const started = new Promise<void>(resolve => { intercepted = resolve; });
  let releaseFlight!: () => void;
  const heldFlight = new Promise<void>(resolve => { releaseFlight = resolve; });
  const kinds: string[] = [];
  await page.route("**/customer-schema/query*", async route => {
    const kind = route.request().postDataJSON().kind;
    kinds.push(kind);
    if (kind === "passengerLeg" && kinds.length === 1) { intercepted(); await held; }
    if (kind === "flightLeg") await heldFlight;
    await route.continue();
  });
  await page.getByRole("button", { name: "Refresh fields", exact: true }).click();
  await started;
  await page.getByRole("combobox", { name: "Record type", exact: true }).selectOption("flightLeg");
  await expect(page.locator(".schema-table-wrap tbody tr")).toHaveCount(0);
  releaseFlight();
  await expect(page.locator(".schema-table-wrap tbody tr")).toHaveCount(1);
  release();
  await expect(page.getByRole("button", { name: "Refresh fields", exact: true })).toBeEnabled();
  await expect(page.locator(".schema-table-wrap tbody tr")).toHaveCount(1);
  expect(kinds.slice(1).every(kind => kind === "flightLeg")).toBe(true);
  await expect(page.locator(".schema-table-wrap tbody")).not.toContainText("Passenger leg");
});
