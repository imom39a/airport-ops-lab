// Unexecuted first Native story draft. Intended path: tests/browser/platform-training.spec.ts.
// Current missing control is only a predicted RED. Fixture/compile failures do not establish it.
import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { productAdministrationWorkspaceSchema, productBootstrapSchema, productModuleAdmissionSchema, productTenantCreatedSchema, sourceConnectionSchema, sourceSnapshotSchema, snapshotSchema } from "@airline/contracts";
import { administrationEmployee } from "../support/product-platform-fixture.js";
import { chooseOwned } from "./support/product-home.js";
import { providerInspection } from "./support/product-sources.js";

const platform = "/api/v1/app/operations/platform";
const labRuns = "/api/v1/app/operations/lab/runs";

async function prepareTraining(page: Page, info: TestInfo) {
  const fixturePath = process.env.OPS_E2E_PRODUCT_FIXTURE;
  if (!fixturePath) throw Error("A fresh isolated Native browser fixture is required.");
  const fixture: { configurationPath: string } = JSON.parse(await readFile(fixturePath, "utf8"));
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration,
    workspaceAdmin: { enabled: true, available: true }, sources: { enabled: true, available: true },
    home: { enabled: true, available: true }, lab: { enabled: true, available: true },
  }));
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(administrationEmployee.username);
  await page.getByLabel("Password", { exact: true }).fill(administrationEmployee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(administrationEmployee.name, { exact: true })).toBeVisible();
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": bootstrap.csrfToken };
  const post = async (path: string, input: unknown, status: number) => {
    const response = await page.request.post(path, { headers, data: input }), returned = await response.text();
    await info.attach("training-setup-" + path.split("/").at(-1), {
      body: JSON.stringify({ method: "POST", path, submitted: JSON.stringify(input), status: response.status(), returned }), contentType: "application/json",
    });
    expect(response.status(), returned).toBe(status);
    return JSON.parse(returned);
  };
  const tenant = productTenantCreatedSchema.parse(await post(platform + "/tenants", { name: "Native pinned training customer" }, 201));
  const workspace = productAdministrationWorkspaceSchema.parse(await post(`${platform}/tenants/${tenant.id}/workspaces`, {
    name: "Native pinned training", mode: "training", airlines: ["LAB"], stations: ["JFK"],
  }, 201));
  const root = `${platform}/workspaces/${workspace.id}`;
  await post(root + "/grants", { actorId: bootstrap.identity.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] }, 201);
  for (const module of ["sources", "lab"] as const) {
    const response = await page.request.get(`/api/v1/app/workspaces/${workspace.id}/modules/${module}`), returned = await response.text();
    expect(response.status(), returned).toBe(200);
    expect(productModuleAdmissionSchema.parse(JSON.parse(returned)).module).toMatchObject({ id: module, available: true, authorized: true, rollout: true, status: "ready" });
    await info.attach("training-current-" + module + "-admission", { body: returned, contentType: "application/json" });
  }
  const connection = sourceConnectionSchema.parse(await post(root + "/connections", { profileId: "browser-source" }, 201));
  await post(`${root}/connections/${connection.id}/sync`, {}, 200);
  await post(`${root}/connections/${connection.id}/activate`, {}, 200);
  const sourceReply = await page.request.get(root + "/snapshot"), raw = await sourceReply.text();
  expect(sourceReply.status(), raw).toBe(200);
  const source = sourceSnapshotSchema.parse(JSON.parse(raw));
  expect(source.ready).toBe(true);
  const imported = source.records.find(record => record.kind === "flightLeg");
  if (!imported) throw Error("The authorized current source contains no training flight.");
  await info.attach("training-authorized-source", { body: raw, contentType: "application/json" });
  return { workspace, root, headers, source, imported };
}

test("Native training starts an exact imported flight through the real Lab control", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await prepareTraining(page, info);
  const providerPort = Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372);
  const before = await providerInspection(page, providerPort);
  expect(before.effects).toEqual([]);
  const legacy: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (/^\/api\/v1\/(runs|platform|session)(\/|$)/.test(path)) legacy.push(path);
  });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/lab`);
  await expect(page.getByRole("heading", { name: "Lab", exact: true, level: 1 })).toBeVisible();
  const start = page.getByRole("button", { name: "Import snapshot and start training", exact: true });
  // This is the intended first public product RED in the current tree.
  await expect(start).toBeVisible();
  // Proposed accessible label for explicit record selection; retain exact selected identity.
  await page.getByRole("combobox", { name: "Imported flight", exact: true }).click();
  await page.getByRole("option").filter({ hasText: fixture.imported.id }).click();
  await chooseOwned(page, "Lab preset", "Normal");
  const created = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === labRuns);
  await start.click();
  const response = await created, returned = await response.text();
  expect(response.status(), returned).toBe(201);
  expect(response.request().postDataJSON()).toEqual({ preset: "normal", kind: "staff", workspaceId: fixture.workspace.id, importRecordId: fixture.imported.id });
  const run = snapshotSchema.parse(JSON.parse(returned));
  expect(run.clock.state).toBe("paused");
  await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText(run.runId.slice(0, 8));
  await expect(page.getByRole("table", { name: "Training flight comparison", exact: true })).toBeVisible();
  expect(legacy).toEqual([]);
  const after = await providerInspection(page, providerPort);
  expect(after.effects).toEqual(before.effects);
  await info.attach("native-training-entry", { body: JSON.stringify({ selected: fixture.imported.id, importedGeneration: fixture.source.generation, submitted: response.request().postData(), status: response.status(), returned, providerBefore: before, providerAfter: after, legacy }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-training-entry.png"), fullPage: true });
});

import { randomUUID } from "node:crypto";
import { currentNamingSchema, namingMutationReceiptSchema, originalRunResultSchema, receiptSchema, retainedOriginalIndexSchema } from "@airline/contracts";
import { holdSourceReply, recordSourceBrowserHTTP } from "./support/product-sources.js";

test("Native training preserves an original apply and Naming across absence, lost delivery and independent recovery", async ({ page }, info) => {
  test.setTimeout(90_000);
  const fixture = await prepareTraining(page, info), flushHTTP = await recordSourceBrowserHTTP(page, info);
  const emitted = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8"));
  const configurationBefore = await readFile(emitted.configurationPath, "utf8");
  await writeFile(emitted.configurationPath, JSON.stringify({ ...JSON.parse(configurationBefore), clientNaming: { enabled: true, available: true } }));
  const observations: unknown[] = [], submitted: import("@playwright/test").Request[] = [];
  const held: Awaited<ReturnType<typeof holdSourceReply>>[] = [];
  const publicCall = async (label: string, path: string, status: number, input?: unknown) => {
    const response = input === undefined ? await page.request.get(path) : await page.request.post(path, { headers: fixture.headers, data: input });
    const raw = await response.text(); observations.push({ label, method: input === undefined ? "GET" : "POST", path, input, status: response.status(), raw });
    expect(response.status(), label + ": " + raw).toBe(status); return JSON.parse(raw);
  };
  const bootstrap = productBootstrapSchema.parse(await publicCall("current-exact-actor", "/api/v1/app/bootstrap", 200));
  const before = snapshotSchema.parse(await publicCall("create-exact-training-run", labRuns, 201, { preset: "normal", kind: "staff", workspaceId: fixture.workspace.id, importRecordId: fixture.imported.id }));
  const runRoot = `${labRuns}/${before.runId}`, applyPath = runRoot + "/imported-flight/apply", namingRoot = fixture.root + "/client-naming";
  const profile = namingMutationReceiptSchema.parse(await publicCall("name-original-training-desk", namingRoot + "/profiles", 201, { operationId: randomUUID(), kind: "portable", friendlyLabel: "Original training capture" }));
  const current = currentNamingSchema.parse(await publicCall("current-browser-naming-reference", namingRoot + "/current", 200));
  expect(profile.action).toBe("profile.create.portable");
  if (!("id" in profile.value)) throw Error("The admitted profile needs its exact identity.");
  const association = namingMutationReceiptSchema.parse(await publicCall("associate-original-training-desk", namingRoot + "/associations", 201, { operationId: randomUUID(), profileId: profile.value.id, station: "JFK", expectedBrowserRevision: current.reference.bindingRevision }));
  expect(association.action).toBe("association.save");
  if (!("captureReference" in association.value)) throw Error("The admitted Naming association needs its exact capture.");
  const capture = association.value;
  const providerPort = Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372), providerBefore = await providerInspection(page, providerPort);
  const source = providerBefore.records.find((record: { externalId: string }) => record.externalId === fixture.imported.externalId);
  expect(source).toBeTruthy();
  const changedGate = source.data.gate === "B16" ? "B17" : "B16";
  await providerInspection(page, providerPort, { record: { ...source, revision: source.revision + 1, data: { ...source.data, gate: changedGate, bookedCount: 999 } } });
  await publicCall("sync-current-external-change", `${fixture.root}/connections/${fixture.imported.provenance.connectionId}/sync`, 200, {});
  const recordApply = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === applyPath) submitted.push(request); };
  page.on("request", recordApply);
  const summary = async (label: string) => {
    const raw = await page.evaluate(key => sessionStorage.getItem(key), `airline-original-runs-v1:named:${bootstrap.identity.actorId}`);
    expect(raw, "The existing single named session index must retain the original before dispatch.").not.toBeNull();
    if (!raw) throw Error("The canonical named session index is absent.");
    const rows = retainedOriginalIndexSchema.parse(JSON.parse(raw));
    const record = rows.find(row => String(row.kind) === "training-apply");
    expect(record, label).toBeTruthy(); observations.push({ label, raw, record }); return record;
  };
  try {
    await page.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${before.runId}`);
    const comparison = page.getByRole("table", { name: "Training flight comparison", exact: true });
    await expect(comparison).toBeVisible();
    await expect(comparison.getByRole("row", { name: /^Gate / }).getByRole("cell")).toHaveText([source.data.gate, changedGate, source.data.gate]);
    await expect(comparison.getByRole("row", { name: /^Booked passengers / }).getByRole("cell")).toHaveText(["Unavailable", "999", String(before.state.passengerLegs.length)]);
    await expect(comparison.getByRole("row", { name: /^Accepted bags / }).getByRole("cell").first()).toHaveText("Unavailable");
    await expect(comparison.getByRole("row", { name: /^Loaded bags / }).getByRole("cell").nth(1)).toHaveText("Unavailable");
    const apply = page.getByRole("button", { name: "Apply supported imported flight change", exact: true });
    await expect(apply).toBeEnabled();
    const registered = snapshotSchema.parse(await publicCall("registered-training-before-any-apply", runRoot + "/snapshot", 200));
    const { workstations: registeredWorkstations, ...registeredState } = registered.state;
    const { workstations: createdWorkstations, ...createdState } = before.state;
    expect(registered.clock).toEqual(before.clock); expect(registered.run).toEqual(before.run); expect(registeredState).toEqual(createdState);
    expect(createdWorkstations).toEqual([]); expect(registeredWorkstations).toHaveLength(1);
    expect(registeredWorkstations[0]).toMatchObject({ mode: "lobby", station: "JFK" }); expect(registered.cursor.sequence).toBe(before.cursor.sequence + 1);
    await page.route("**" + applyPath, route => route.abort("failed"), { times: 1 });
    await apply.click();
    await expect.poll(() => submitted.length).toBe(1);
    const input = submitted[0]!.postDataJSON(), firstHeaders = await submitted[0]!.allHeaders();
    expect(Object.keys(input).sort()).toEqual(["expected", "operationId", "workstationId"]);
    expect(input.expected).toEqual({ flightRevision: before.state.flights[0]!.revision });
    expect(input.workstationId).toBe(registeredWorkstations[0]!.id);
    expect(firstHeaders["x-client-context"]).toBe(capture.captureReference);
    const retained = await summary("lost-before-admission-keeps-exact-input-and-naming");
    expect(retained).toMatchObject({ kind: "training-apply", actorId: bootstrap.identity.actorId, workspaceId: fixture.workspace.id, runId: before.runId, request: input, naming: { associationId: capture.associationId, captureReference: capture.captureReference }, state: "uncertain" });
    const originalPath = `/api/v1/app/operations/originals/runs/${before.runId}/operations/${input.operationId}`;
    await publicCall("established-original-absence", originalPath, 404);
    expect(snapshotSchema.parse(await publicCall("no-effect-before-original-resend", runRoot + "/snapshot", 200))).toEqual(registered);
    const originalPanel = page.getByRole("region", { name: `Original imported-flight request ${input.operationId}`, exact: true });
    await expect(originalPanel).toBeVisible(); await expect(apply).toBeDisabled();
    await page.getByRole("button", { name: "Run controls", exact: true }).click();
    const controls = page.getByRole("dialog", { name: "Run controls", exact: true });
    await expect(controls.getByRole("button", { name: "Step next activity", exact: true })).toBeDisabled();
    await controls.getByRole("button", { name: "Close dialog", exact: true }).click();
    const lost = await holdSourceReply(page, applyPath, info, "drop"); held.push(lost);
    await originalPanel.getByRole("button", { name: "Resolve original imported-flight request", exact: true }).click();
    const saved = await lost.started;
    expect(saved.status).toBe(200); const receipt = receiptSchema.parse(saved.payload); expect(receipt.outcome.status).toBe("committed");
    expect(saved.request.postDataJSON()).toEqual(input); expect((await saved.request.allHeaders())["x-client-context"]).toBe(capture.captureReference);
    expect(submitted).toHaveLength(2); lost.release(); expect(await saved.request.response()).toBeNull();
    const original = originalRunResultSchema.parse(await publicCall("actual-committed-original-after-lost-reply", originalPath, 200));
    expect(original.envelope).toMatchObject({ ...input, command: "changeGate", payload: { flightLegId: before.state.flights[0]!.id, gate: changedGate } });
    expect(original.receipt).toEqual(receipt);
    await publicCall("rename-later-live-profile", `${namingRoot}/profiles/${capture.profile.id}/update`, 201, { operationId: randomUUID(), expectedRevision: capture.profile.revision, friendlyLabel: "Later unsent training label" });
    await providerInspection(page, providerPort, { record: { ...source, revision: source.revision + 2, data: { ...source.data, gate: "C30" } } });
    await publicCall("sync-later-source-without-changing-original", `${fixture.root}/connections/${fixture.imported.provenance.connectionId}/sync`, 200, {});
    await writeFile(emitted.configurationPath, JSON.stringify({ ...JSON.parse(await readFile(emitted.configurationPath, "utf8")), lab: { enabled: false, available: true } }));
    await page.goto("/app/originals"); await page.reload();
    const global = page.getByRole("region", { name: `Original imported-flight request ${input.operationId}`, exact: true });
    await expect(global).toBeVisible(); expect(await summary("reload-keeps-one-index-and-original-naming")).toEqual(retained);
    await global.getByRole("button", { name: "Recover original imported-flight request", exact: true }).click();
    await expect(global).toContainText("Imported change confirmed"); await expect(global).toContainText("Original training capture");
    await expect(global).not.toContainText("Later unsent training label"); await expect(global).not.toContainText(capture.captureReference);
    expect(submitted).toHaveLength(2); expect(await summary("passive-recovery-under-withdrawn-lab")).toMatchObject({ request: input, state: "terminal", outcome: { status: "committed" } });
    expect(await publicCall("immutable-original-after-current-source-and-name-change", originalPath, 200)).toEqual(original);
    const after = snapshotSchema.parse(await publicCall("one-synthetic-apply-after-recovery", `/api/v1/app/operations/runs/${before.runId}/snapshot`, 200));
    expect(after.state.flights[0]).toMatchObject({ gate: changedGate, revision: before.state.flights[0]!.revision + 1 });
    expect(after.clock).toEqual(before.clock); expect(after.state.passengers).toEqual(before.state.passengers); expect(after.state.seats).toEqual(before.state.seats);
    const providerAfter = await providerInspection(page, providerPort); expect(providerAfter.effects).toEqual([]); expect(providerAfter.partyEffects).toEqual([]); expect(providerAfter.operations).toEqual([]);
    observations.push({ providerBefore, providerAfter, input, original, before, after });
    await global.getByRole("button", { name: "Acknowledge imported change result", exact: true }).click(); await expect(global).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("native-training-original.png"), fullPage: true });
  } finally {
    for (const barrier of held) barrier.release(); page.off("request", recordApply);
    await writeFile(emitted.configurationPath, configurationBefore);
    await info.attach("native-training-original-public-facts", { body: JSON.stringify({ observations, requests: await Promise.all(submitted.map(async request => ({ path: new URL(request.url()).pathname, input: request.postData(), headers: await request.allHeaders(), failure: request.failure() }))) }), contentType: "application/json" });
    await page.close(); await flushHTTP();
  }
});

test("Native training retains newer import choices and retires held comparisons on current source, run and authority changes", async ({ page }, info) => {
  test.setTimeout(90_000);
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await prepareTraining(page, info), flushHTTP = await recordSourceBrowserHTTP(page, info);
  const observations: unknown[] = [], held: Awaited<ReturnType<typeof holdSourceReply>>[] = [];
  const bootstrap = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
  const publicCall = async (label: string, path: string, status: number, input?: unknown) => {
    const response = input === undefined ? await page.request.get(path) : await page.request.post(path, { headers: fixture.headers, data: input });
    const raw = await response.text(); observations.push({ label, method: input === undefined ? "GET" : "POST", path, input, status: response.status(), raw });
    expect(response.status(), label + ": " + raw).toBe(status); return JSON.parse(raw);
  };
  const providerPort = Number(process.env.OPS_E2E_PROVIDER_PORT ?? 4372), beforeProvider = await providerInspection(page, providerPort);
  const source = beforeProvider.records.find((record: { externalId: string }) => record.externalId === fixture.imported.externalId);
  expect(source).toBeTruthy();
  try {
    await page.goto(`/app/workspaces/${fixture.workspace.id}/lab`);
    await page.getByRole("combobox", { name: "Imported flight", exact: true }).click();
    await page.getByRole("option").filter({ hasText: fixture.imported.id }).click();
    const start = page.getByRole("button", { name: "Import snapshot and start training", exact: true });
    await expect(start).toBeEnabled();
    const creation = await holdSourceReply(page, labRuns, info); held.push(creation);
    await start.click(); const created = await creation.started; expect(created.status).toBe(201);
    const originalRun = snapshotSchema.parse(created.payload);
    expect(created.request.postDataJSON()).toEqual({ preset: "normal", kind: "staff", workspaceId: fixture.workspace.id, importRecordId: fixture.imported.id });
    await expect(page.getByRole("combobox", { name: "Lab preset", exact: true })).toBeEnabled();
    await chooseOwned(page, "Lab preset", "Core Recovery");
    await expect.poll(() => created.request.failure()?.errorText ?? null, { message: "Newer creation intent must cancel the held caller before release." }).toBe("net::ERR_ABORTED");
    await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toHaveCount(0);
    creation.release(); expect(await created.request.response()).toBeNull();
    await expect(page.getByRole("combobox", { name: "Lab preset", exact: true })).toContainText("Core Recovery");
    await expect(page.getByRole("combobox", { name: "Imported flight", exact: true })).toContainText(fixture.imported.id);
    const next = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === labRuns);
    await start.click(); const response = await next, raw = await response.text(); expect(response.status(), raw).toBe(201);
    const run = snapshotSchema.parse(JSON.parse(raw)); expect(run.runId).not.toBe(originalRun.runId); expect(run.run.preset).toBe("core-recovery");
    expect(response.request().postDataJSON()).toEqual({ preset: "core-recovery", kind: "staff", workspaceId: fixture.workspace.id, importRecordId: fixture.imported.id });
    const context = page.getByRole("region", { name: "Lab operating context", exact: true }); await expect(context).toContainText(run.runId.slice(0, 8));
    const comparison = page.getByRole("table", { name: "Training flight comparison", exact: true }), refresh = page.getByRole("button", { name: "Refresh training comparison", exact: true });
    await expect(comparison).toBeVisible(); await expect(refresh).toBeEnabled();
    const registered = snapshotSchema.parse(await publicCall("registered-core-training-before-refresh", `${labRuns}/${run.runId}/snapshot`, 200));
    const { workstations: registeredWorkstations, ...registeredState } = registered.state;
    const { workstations: createdWorkstations, ...createdState } = run.state;
    expect(registered.clock).toEqual(run.clock); expect(registered.run).toEqual(run.run); expect(registeredState).toEqual(createdState);
    expect(createdWorkstations).toEqual([]); expect(registeredWorkstations).toHaveLength(1); expect(registered.cursor.sequence).toBe(run.cursor.sequence + 1);
    const currentPath = `${labRuns}/${run.runId}/context`, older = await holdSourceReply(page, currentPath, info); held.push(older);
    await refresh.click(); const old = await older.started; expect(old.status).toBe(200);
    await chooseOwned(page, "Lab preset", "Empty Lab");
    await providerInspection(page, providerPort, { record: { ...source, revision: source.revision + 1, observedAt: "2026-10-04T18:00:00.000Z", data: { ...source.data, gate: "D40", bookedCount: 777, acceptedCount: 333, boardedCount: 222 } } });
    await publicCall("sync-newer-source-while-old-comparison-is-held", `${fixture.root}/connections/${fixture.imported.provenance.connectionId}/sync`, 200, {});
    await expect.poll(() => old.request.failure()?.errorText ?? null, { message: "Current source evidence must retire the old comparison before caller release." }).toBe("net::ERR_ABORTED");
    await expect(comparison.getByRole("row", { name: /^Gate / }).getByRole("cell")).toHaveText([source.data.gate, "D40", source.data.gate]);
    older.release(); expect(await old.request.response()).toBeNull();
    await expect(page.getByRole("combobox", { name: "Lab preset", exact: true })).toContainText("Empty Lab");
    expect(snapshotSchema.parse(await publicCall("source-wall-time-keeps-paused-core-state", `${labRuns}/${run.runId}/snapshot`, 200))).toEqual(registered);
    await expect(comparison.getByRole("row", { name: /^Booked passengers / }).getByRole("cell").nth(1)).toHaveText("777");
    const weakerData = { ...source.data, gate: "D40" }; delete weakerData.bookedCount; delete weakerData.acceptedCount; delete weakerData.boardedCount;
    await providerInspection(page, providerPort, { record: { ...source, revision: source.revision + 2, observedAt: "2026-10-04T18:02:00.000Z", data: weakerData } });
    await publicCall("weaker-current-source-counts-are-unavailable", `${fixture.root}/connections/${fixture.imported.provenance.connectionId}/sync`, 200, {});
    for (const label of ["Booked passengers", "Accepted passengers", "Boarded passengers", "Accepted bags", "Loaded bags"]) await expect(comparison.getByRole("row", { name: new RegExp("^" + label + " ") }).getByRole("cell").nth(1)).toHaveText("Unavailable");
    expect(snapshotSchema.parse(await publicCall("weaker-observation-keeps-synthetic-state", `${labRuns}/${run.runId}/snapshot`, 200))).toEqual(registered);
    const differentRun = await holdSourceReply(page, currentPath, info); held.push(differentRun);
    await refresh.click(); const departed = await differentRun.started; expect(departed.status).toBe(200);
    const runs = await publicCall("two-exact-deliberately-created-runs", `${labRuns}?workspaceId=${fixture.workspace.id}`, 200);
    expect(runs.runs.map((value: { runId: string }) => value.runId).sort()).toEqual([originalRun.runId, run.runId].sort());
    await chooseOwned(page, "Operating run", `Normal · ${originalRun.runId.slice(0, 8)} · Active`);
    await expect.poll(() => departed.request.failure()?.errorText ?? null).toBe("net::ERR_ABORTED");
    await expect(context).toContainText(originalRun.runId.slice(0, 8)); differentRun.release(); expect(await departed.request.response()).toBeNull();
    await expect(context).not.toContainText(run.runId.slice(0, 8));
    const priorPath = `${labRuns}/${originalRun.runId}/context`, withdrawal = await holdSourceReply(page, priorPath, info); held.push(withdrawal);
    await refresh.click(); const protectedReply = await withdrawal.started; expect(protectedReply.status).toBe(200);
    await publicCall("withdraw-current-facilitator-role", fixture.root + "/grants", 201, { actorId: bootstrap.identity.actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] });
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await expect.poll(() => protectedReply.request.failure()?.errorText ?? null).toBe("net::ERR_ABORTED");
    await expect(comparison).toHaveCount(0); await expect(context).toHaveCount(0); withdrawal.release(); expect(await protectedReply.request.response()).toBeNull();
    await publicCall("restore-explicit-facilitator-grant", fixture.root + "/grants", 201, { actorId: bootstrap.identity.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] });
    await page.getByRole("button", { name: "Refresh access", exact: true }).click();
    await page.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${originalRun.runId}`); await expect(comparison).toBeVisible();
    const signedOut = await holdSourceReply(page, priorPath, info); held.push(signedOut);
    await refresh.click(); const actorReply = await signedOut.started; expect(actorReply.status).toBe(200);
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Username", exact: true })).toBeVisible();
    await expect.poll(() => actorReply.request.failure()?.errorText ?? null).toBe("net::ERR_ABORTED");
    await expect(comparison).toHaveCount(0); signedOut.release(); expect(await actorReply.request.response()).toBeNull();
    const afterProvider = await providerInspection(page, providerPort); expect(afterProvider.effects).toEqual([]); expect(afterProvider.partyEffects).toEqual([]); expect(afterProvider.operations).toEqual([]);
    observations.push({ originalRun, run, beforeProvider, afterProvider });
    await page.screenshot({ path: info.outputPath("native-training-current-lease.png"), fullPage: true });
  } finally {
    for (const barrier of held) barrier.release();
    await info.attach("native-training-transition-public-facts", { body: JSON.stringify(observations), contentType: "application/json" });
    await page.close(); await flushHTTP();
  }
});
