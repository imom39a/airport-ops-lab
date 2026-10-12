import { test, expect, type Page, type Request, type Route } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { commandEnvelopeSchema, demoBootstrapSchema, demoModuleAdmissionSchema, flightPreviewReplySchema, originalRunResultSchema, operatingContextSchema, operatingWorkstationsSchema, receiptSchema, snapshotSchema, type CommandEnvelope } from "@airline/contracts";
import { chooseOwned, nativeHomeFixture } from "./support/product-home.js";

test.use({ trace: "on" });
const demo = "/api/v1/demo/operations";

async function staffEmptyLab(page: Page) {
  const named = await nativeHomeFixture(page), configuration = JSON.parse(await readFile(named.configurationPath, "utf8"));
  await writeFile(named.configurationPath, JSON.stringify({ ...configuration, home: { available: true, enabled: true }, passengerDesk: { available: true, enabled: true }, lab: { available: true, enabled: true }, gate: { available: true, enabled: true } }));
  await page.goto("/app/demo"); await expect(page.getByRole("heading", { name: "Demo access", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click(); await page.getByLabel("Staff password", { exact: true }).fill(process.env.OPS_E2E_PASSWORD ?? "Synthetic-browser-testing-only-2026");
  const signIn = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/session/staff" && reply.request().method() === "POST");
  await page.getByRole("button", { name: "Sign in to staff lab", exact: true }).click(); expect((await signIn).status()).toBe(200); await expect(page.getByRole("combobox", { name: "Staff preset", exact: true })).toBeVisible();
  const bootstrapReply = await page.request.get("/api/v1/demo/bootstrap"); expect(bootstrapReply.status()).toBe(200); const staff = demoBootstrapSchema.parse(await bootstrapReply.json()); expect(staff.staff).toBe(true); expect(staff.identity.actorId).not.toBe(named.actorId);
  await chooseOwned(page, "Staff preset", "Empty Lab"); const created = page.waitForResponse(reply => new URL(reply.url()).pathname === demo + "/runs" && reply.request().method() === "POST");
  await page.getByRole("button", { name: "Create staff run", exact: true }).click(); const response = await created; expect(response.status()).toBe(201); expect(response.request().postDataJSON()).toEqual({ preset: "empty-lab", kind: "staff", workspaceId: "demo-workspace" });
  const run = snapshotSchema.parse(await response.json()); expect(run.run.preset).toBe("empty-lab"); expect(run.clock.state).toBe("paused"); expect(run.state.flights).toEqual([]);
  await expect(page).toHaveURL(new RegExp(`/app/demo/workspaces/demo-workspace/home\\?runId=${run.runId}$`)); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText(run.runId.slice(0, 8)); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Facilitator");
  const root = `${demo}/lab/runs/${run.runId}`, submitted: CommandEnvelope[] = [], targets: { path: string; envelope: CommandEnvelope }[] = [];
  page.on("request", request => { const path = new URL(request.url()).pathname; if (request.method() === "POST" && path.endsWith("/commands")) { const envelope = commandEnvelopeSchema.parse(request.postDataJSON()); submitted.push(envelope); targets.push({ path, envelope }); } });
  const read = async () => { const reply = await page.request.get(root + "/snapshot"); expect(reply.status()).toBe(200); return snapshotSchema.parse(await reply.json()); };
  const open = async (station: string) => {
    await page.goto(`/app/demo/workspaces/demo-workspace/lab?runId=${run.runId}`); await expect(page.getByRole("heading", { name: "Lab", level: 1, exact: true })).toBeVisible();
    const actual = (await read()).state.stations.find(row => row.code === station); if (!actual) throw Error("The selected actual Demo station is required.");
    await chooseOwned(page, "Lab workstation station", `${actual.code} · ${actual.name}`); await page.getByRole("button", { name: "Use this station", exact: true }).click();
    const context = page.getByRole("region", { name: "Lab operating context", exact: true }); await expect(context).toContainText(`${station} · lobby`); await expect(context).toContainText("Current"); await expect(context).toContainText("Facilitator");
  };
  return { run, root, actorId: staff.identity.actorId, namedActorId: named.actorId, submitted, targets, read, open };
}

test("P20-07 canonical Demo Staff Empty Lab adopts exact ORD date, services its added flight and downloads closeout", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:recovery.spec.ts:140:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const lab = await staffEmptyLab(page); expect(lab.run.state.flights).toEqual([]);
  await lab.open("ORD"); await page.getByRole("button", { name: "Add synthetic flight", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add synthetic flight", exact: true }), stationLabel = (code: string) => { const station = lab.run.state.stations.find(row => row.code === code)!; return `${station.code} · ${station.name}`; };
  await add.getByLabel("Lab flight number", { exact: true }).fill("410");
  await chooseOwned(page, "Origin station", stationLabel("ORD")); await chooseOwned(page, "Destination station", stationLabel("JFK"));
  await add.getByLabel("Local departure date", { exact: true }).fill("2026-10-05"); await add.getByLabel("Local departure time", { exact: true }).fill("14:00");
  await add.getByLabel("Initial gate", { exact: true }).fill("A8"); await add.getByLabel("Duration in minutes", { exact: true }).fill("75"); await expect(add.getByRole("combobox", { name: "Aircraft layout", exact: true })).toContainText("120 seats"); await chooseOwned(page, "Manifest profile", "Standard · 96 travellers");
  const previewReply = page.waitForResponse(response => new URL(response.url()).pathname === lab.root + "/flights/preview");
  await add.getByRole("button", { name: "Preview exact records", exact: true }).click(); const previewResponse = await previewReply; expect(previewResponse.status()).toBe(201);
  const reviewed = flightPreviewReplySchema.parse(await previewResponse.json()); expect(reviewed.input).toMatchObject({ flightNumber: "410", departureStation: "ORD", arrivalStation: "JFK", departureLocalDate: "2026-10-05", departureLocalTime: "14:00", gate: "A8", profile: "standard", layoutId: "demo-narrowbody-120" });
  await expect(add).toContainText(reviewed.departureUtc); await expect(add).toContainText(reviewed.arrivalUtc); await expect(add).toContainText(String(reviewed.seed)); await expect(add).toContainText(reviewed.expiresAt);
  for (const version of Object.values(reviewed.versions)) await expect(add).toContainText(version);
  for (const [name, count] of Object.entries(reviewed.counts)) await expect(add).toContainText(`${name}: ${count}`);
  const collections = ["flights", "reservations", "passengers", "segments", "coupons", "passengerLegs", "boardingDocuments", "bags", "seats"] as const;
  for (const collection of collections) { await add.getByRole("button", { name: "Show " + collection, exact: true }).click(); expect(JSON.parse(await add.getByRole("region", { name: "Exact " + collection, exact: true }).innerText())).toEqual(reviewed.records[collection]); }
  await add.getByRole("button", { name: "Show background schedule", exact: true }).click(); expect(JSON.parse(await add.getByRole("region", { name: "Exact background schedule", exact: true }).innerText())).toEqual(reviewed.schedule);
  const addedReply = page.waitForResponse(response => new URL(response.url()).pathname === lab.root + "/commands" && response.request().postDataJSON()?.command === "addFlight");
  await add.getByRole("button", { name: "Add previewed flight", exact: true }).click(); const addedResponse = await addedReply; expect(addedResponse.status()).toBe(200);
  const added = receiptSchema.parse(await addedResponse.json()); expect(added.outcome.status).toBe("committed");
  const first = await lab.read(); expect(first.state.flights).toHaveLength(1); for (const collection of collections) expect(first.state[collection]).toEqual(reviewed.records[collection]);
  const flight = first.state.flights[0]!; expect(flight.departureStation).toBe("ORD"); expect(flight.departureLocalDate).toBe("2026-10-05"); expect(flight.scheduledDeparture).toBe(reviewed.departureUtc);
  await add.getByRole("button", { name: "Close dialog", exact: true }).click(); await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Station", exact: true })).toContainText("ORD"); await expect(page.getByLabel("Departure date", { exact: true })).toHaveValue("2026-10-05");
  await expect(page.getByRole("row").filter({ has: page.getByText(flight.displayFlight, { exact: true }) })).toContainText("ORD → JFK");
  async function advance(label: string) {
    await lab.open("ORD"); await page.getByRole("button", { name: "Run controls", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Run controls", exact: true });
    await chooseOwned(page, "Run control flight", `${flight.displayFlight} · ORD → JFK · ${flight.departureLocalDate}`); await chooseOwned(page, "Advance to milestone", label);
    const responsePending = page.waitForResponse(response => new URL(response.url()).pathname === lab.root + "/commands" && response.request().postDataJSON()?.command === "advance");
    await dialog.getByRole("button", { name: "Advance and pause", exact: true }).click(); const response = await responsePending; expect([200, 202]).toContain(response.status());
    const envelope = commandEnvelopeSchema.parse(response.request().postDataJSON()), submitted = receiptSchema.parse(await response.json());
    expect(submitted).toMatchObject({ runId: first.runId, operationId: envelope.operationId, command: "advance", outcome: { status: response.status() === 202 ? "pending" : "committed" } });
    await expect.poll(async () => { const reply = await page.request.get(`${demo}/originals/runs/${first.runId}/operations/${envelope.operationId}`); expect(reply.status()).toBe(200); const original = originalRunResultSchema.parse(await reply.json()); expect(original.envelope).toEqual(envelope); return original.receipt.outcome.status; }).toBe("committed");
    await expect(dialog.getByRole("region", { name: "Run control feedback", exact: true })).toContainText("Clock target completed.");
    await expect(dialog.getByRole("region", { name: "Simulation clock", exact: true })).toContainText("Paused"); await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();
  }
  async function gate() {
    await page.getByRole("link", { name: "Home", exact: true }).click();
    await page.getByRole("row").filter({ has: page.getByText(flight.displayFlight, { exact: true }) }).getByRole("button", { name: "Gate", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Gate", level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Gate context", exact: true })).toContainText("ORD → JFK");
    await expect(page.getByRole("region", { name: "Gate registration", exact: true })).toContainText("ORD");
  }
  await advance("Boarding opens"); const atOpen = await lab.read(); expect(atOpen.state.passengerLegs.filter(row => row.boarded)).toEqual([]); expect(atOpen.state.flights[0]!.mode).not.toBe("closed");
  await gate();
  const beforeBind = await lab.read(), gateDesk = beforeBind.state.workstations.find(row => row.mode === "gate" && row.station === "ORD"), reader = beforeBind.state.devices.find(row => row.type === "reader" && gateDesk?.deviceIds.includes(row.id));
  if (!gateDesk || !reader) throw Error("The added ORD flight requires its actual owned Gate desk and reader.");
  const bindReply = page.waitForResponse(response => new URL(response.url()).pathname === `${demo}/runs/${first.runId}/commands` && response.request().postDataJSON()?.command === "bindReader");
  await page.getByRole("button", { name: "Bind reader to A8", exact: true }).click(); const bindResponse = await bindReply; expect(bindResponse.status()).toBe(200);
  const bindEnvelope = commandEnvelopeSchema.parse(bindResponse.request().postDataJSON()), bound = receiptSchema.parse(await bindResponse.json());
  expect(bindEnvelope).toMatchObject({ command: "bindReader", workstationId: gateDesk.id, payload: { flightLegId: flight.id, readerId: reader.id }, expected: { flightRevision: atOpen.state.flights[0]!.revision, readerBindingRevision: reader.bindingRevision ?? 1 } }); expect(bound.outcome.status).toBe("committed");
  await expect(page.getByRole("button", { name: "Bind reader to A8", exact: true })).toHaveCount(0);
  const afterBind = await lab.read(); expect(afterBind.state.devices.find(row => row.id === reader.id)).toMatchObject({ flightLegId: flight.id, gate: "A8", bindingRevision: (reader.bindingRevision ?? 1) + 1 });
  const bindOriginalReply = await page.request.get(`${demo}/originals/runs/${first.runId}/operations/${bindEnvelope.operationId}`); expect(bindOriginalReply.status()).toBe(200); const bindOriginal = originalRunResultSchema.parse(await bindOriginalReply.json()); expect(bindOriginal.envelope).toEqual(bindEnvelope); expect(bindOriginal.receipt).toEqual(bound); expect(lab.submitted.filter(row => row.command === "bindReader")).toHaveLength(1);
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, "Reader at A8 acknowledged"]) { const checkbox = page.getByRole("checkbox", { name: label, exact: true }); await checkbox.click(); await expect(checkbox).toBeChecked(); }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  await advance("Boarding closes"); const beforeClose = await lab.read(); expect(beforeClose.state.flights[0]!.mode).not.toBe("closed");
  await gate(); await page.getByRole("button", { name: "Stop boarding", exact: true }).click(); await page.getByRole("tab", { name: "Closeout", exact: true }).click(); await page.getByRole("button", { name: "Close out flight", exact: true }).click();
  await expect.poll(async () => (await lab.read()).state.flights.find(row => row.id === flight.id)!.mode).toBe("closed");
  const closed = await lab.read(); expect(closed.state.passengerLegs.filter(row => row.flightLegId === flight.id && row.accepted && row.boarded)).toHaveLength(96); expect(closed.state.bags.filter(row => row.accepted && row.loaded)).toHaveLength(48);
  await lab.open("ORD"); await page.getByRole("button", { name: "Run controls", exact: true }).click(); const final = await lab.read();
  const exportReply = page.waitForResponse(response => new URL(response.url()).pathname === lab.root + "/export"), downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download experiment", exact: true }).click(); const exportResponse = await exportReply; expect(exportResponse.status()).toBe(200); const download = await downloaded;
  const path = info.outputPath("actual-demo-added-ord-experiment.json"); await download.saveAs(path); const bytes = await readFile(path, "utf8"), exported = JSON.parse(bytes); expect(exported).toEqual(await exportResponse.json()); expect(exported).toMatchObject({ runId: first.runId, initialState: lab.run.state, finalSnapshot: final });
  const originals = [];
  for (const envelope of lab.submitted) { const response = await page.request.get(`${demo}/originals/runs/${first.runId}/operations/${envelope.operationId}`); expect(response.status()).toBe(200); const original = originalRunResultSchema.parse(await response.json()); expect(original.envelope).toEqual(envelope); expect(original.actorId).toBe(lab.actorId); expect(original.workspaceId).toBe("demo-workspace"); originals.push(original); }
  expect(lab.submitted.filter(row => row.command === "addFlight")).toHaveLength(1); expect(lab.submitted.some(row => row.command === "closeoutFlight")).toBe(true);
  expect(lab.targets.every(row => row.path.startsWith(demo + "/") && row.path.includes(first.runId))).toBe(true);
  await info.attach("actual-demo-added-ord-experiment", { path, contentType: "application/json" });
  await info.attach("native-demo-staff-ord-closeout-facts", { body: JSON.stringify({ realm: "demo", actorId: lab.actorId, namedActorId: lab.namedActorId, reviewed, first, atOpen, beforeBind, bindEnvelope, bound, afterBind, bindOriginal, beforeClose, final, added, submitted: lab.submitted, commandTargets: lab.targets, originals }), contentType: "application/json" });
});


test("P20-08 canonical Demo AddFlight refuses ambiguous autumn and nonexistent spring times before any effect and commits only an explicit unambiguous preview", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-feature", description: "AF-04" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const lab = await staffEmptyLab(page); await lab.open("JFK"); const before = await lab.read();
  await page.getByRole("button", { name: "Add synthetic flight", exact: true }).click(); const add = page.getByRole("dialog", { name: "Add synthetic flight", exact: true });
  await add.getByLabel("Lab flight number", { exact: true }).fill("520"); const origin = before.state.stations.find(row => row.code === "JFK")!, station = before.state.stations.find(row => row.code === "ORD")!; await chooseOwned(page, "Origin station", `${origin.code} · ${origin.name}`); await chooseOwned(page, "Destination station", `${station.code} · ${station.name}`);
  await add.getByLabel("Duration in minutes", { exact: true }).fill("75"); await add.getByLabel("Initial gate", { exact: true }).fill("B20"); await chooseOwned(page, "Manifest profile", "Small · 18 travellers");
  const previewPath = lab.root + "/flights/preview", attempts: { input: unknown; status: number; reply: unknown }[] = [], previewInputs: unknown[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === previewPath) previewInputs.push(request.postDataJSON()); });
  async function preview(date: string, time: string) {
    await add.getByLabel("Local departure date", { exact: true }).fill(date); await add.getByLabel("Local departure time", { exact: true }).fill(time);
    await expect(add.getByRole("heading", { name: "Immutable flight preview", exact: true })).toHaveCount(0); await expect(add.getByRole("button", { name: "Add previewed flight", exact: true })).toBeDisabled();
    const pending = page.waitForResponse(reply => new URL(reply.url()).pathname === previewPath && reply.request().method() === "POST"); await add.getByRole("button", { name: "Preview exact records", exact: true }).click(); const response = await pending, input = response.request().postDataJSON(), reply: unknown = await response.json();
    expect(input).toEqual({ operatingCarrier: "LAB", flightNumber: "520", departureStation: "JFK", arrivalStation: "ORD", departureLocalDate: date, departureLocalTime: time, durationMinutes: 75, gate: "B20", layoutId: "demo-narrowbody-120", profile: "small" }); attempts.push({ input, status: response.status(), reply }); return { response, reply };
  }
  const fold = await preview("2026-11-01", "01:30"); expect(fold.response.status()).toBe(422); expect(fold.reply).toMatchObject({ error: { code: "AMBIGUOUS_LOCAL_TIME", message: "This local time occurs twice at the departure station. Choose an unambiguous time." } });
  await expect(add).toContainText("This local time occurs twice at the departure station. Choose an unambiguous time."); await expect(add.getByRole("heading", { name: "Immutable flight preview", exact: true })).toHaveCount(0); await expect(add.getByRole("button", { name: "Add previewed flight", exact: true })).toBeDisabled();
  const afterFold = await lab.read(); expect(afterFold.state).toEqual(before.state); expect(afterFold.clock).toEqual(before.clock); expect(afterFold.cursor).toEqual(before.cursor); expect(lab.submitted).toEqual([]); expect(previewInputs).toHaveLength(1);
  const later = await preview("2026-11-01", "02:30"); expect(later.response.status()).toBe(201); const afterFoldPreview = flightPreviewReplySchema.parse(later.reply); expect(afterFoldPreview.departureLocalTime).toBe("2026-11-01T02:30"); expect(afterFoldPreview.departureUtc).toBe("2026-11-01T07:30:00.000Z"); await expect(add).toContainText(afterFoldPreview.departureUtc); await expect(add.getByRole("button", { name: "Add previewed flight", exact: true })).toBeEnabled();
  const gap = await preview("2027-03-14", "02:30"); expect(gap.response.status()).toBe(422); expect(gap.reply).toMatchObject({ error: { code: "NONEXISTENT_LOCAL_TIME", message: "This local time does not exist at the departure station. Choose a time outside the clock change." } });
  await expect(add).toContainText("This local time does not exist at the departure station. Choose a time outside the clock change."); await expect(add.getByRole("heading", { name: "Immutable flight preview", exact: true })).toHaveCount(0); await expect(add.getByRole("button", { name: "Add previewed flight", exact: true })).toBeDisabled();
  const afterGap = await lab.read(); expect(afterGap.state).toEqual(before.state); expect(afterGap.clock).toEqual(before.clock); expect(afterGap.cursor).toEqual(before.cursor); expect(lab.submitted).toEqual([]); expect(previewInputs).toHaveLength(3);
  const chosen = await preview("2027-03-14", "03:30"); expect(chosen.response.status()).toBe(201); const reviewed = flightPreviewReplySchema.parse(chosen.reply); expect(reviewed.id).not.toBe(afterFoldPreview.id); expect(reviewed.departureLocalTime).toBe("2027-03-14T03:30"); expect(reviewed.departureUtc).toBe("2027-03-14T07:30:00.000Z"); await expect(add).toContainText(reviewed.departureUtc);
  const committed = page.waitForResponse(reply => new URL(reply.url()).pathname === lab.root + "/commands" && reply.request().postDataJSON()?.command === "addFlight"); await add.getByRole("button", { name: "Add previewed flight", exact: true }).click(); const response = await committed; expect(response.status()).toBe(200); const envelope = commandEnvelopeSchema.parse(response.request().postDataJSON()), receipt = receiptSchema.parse(await response.json()); expect(envelope.payload).toEqual({ previewId: reviewed.id }); expect(receipt.outcome.status).toBe("committed");
  const final = await lab.read(); expect(final.state.flights).toEqual(reviewed.records.flights); for (const collection of ["reservations", "passengers", "segments", "coupons", "passengerLegs", "boardingDocuments", "bags", "seats"] as const) expect(final.state[collection]).toEqual(reviewed.records[collection]); expect(lab.submitted).toEqual([envelope]); expect(previewInputs).toEqual(attempts.map(row => row.input)); expect(lab.targets).toEqual([{ path: lab.root + "/commands", envelope }]);
  const originalReply = await page.request.get(`${demo}/originals/runs/${lab.run.runId}/operations/${envelope.operationId}`); expect(originalReply.status()).toBe(200); const original = originalRunResultSchema.parse(await originalReply.json()); expect(original.envelope).toEqual(envelope); expect(original.receipt).toEqual(receipt); expect(original.actorId).toBe(lab.actorId); expect(original.workspaceId).toBe("demo-workspace");
  await info.attach("native-demo-dst-preview-refusal-facts", { body: JSON.stringify({ realm: "demo", actorId: lab.actorId, namedActorId: lab.namedActorId, previewPath, before, attempts, previewInputs, afterFold, afterGap, reviewed, final, envelope, receipt, commandTargets: lab.targets, original }), contentType: "application/json" });
});

test("P20-09 canonical Demo Staff retires a held outdated preview and recovers its exact lost AddFlight Original through reload with one flight effect", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-feature", description: "AF-05" }, { type: "baseline-story", description: "browser:fidelity-revalidation.spec.ts:206:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const lab = await staffEmptyLab(page), legacy: string[] = [];
  page.on("request", request => { const path = new URL(request.url()).pathname; if (/^\/api\/v1\/(runs|platform|session)(\/|$)/.test(path)) legacy.push(path); });
  await lab.open("ORD"); await page.getByRole("button", { name: "Add synthetic flight", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add synthetic flight", exact: true }), stationLabel = (code: string) => { const station = lab.run.state.stations.find(row => row.code === code)!; return `${station.code} · ${station.name}`; };
  await dialog.getByLabel("Lab flight number", { exact: true }).fill("410"); await chooseOwned(page, "Origin station", stationLabel("ORD")); await chooseOwned(page, "Destination station", stationLabel("JFK"));
  await dialog.getByLabel("Local departure date", { exact: true }).fill("2026-10-05"); await dialog.getByLabel("Local departure time", { exact: true }).fill("15:00");
  let release!: () => void, reached!: () => void, failCapture!: (failure: unknown) => void, delivered!: () => void, failDelivery!: (failure: unknown) => void;
  const barrier = new Promise<void>(resolve => { release = resolve; }), held = new Promise<void>((resolve, reject) => { reached = resolve; failCapture = reject; }), delivery = new Promise<void>((resolve, reject) => { delivered = resolve; failDelivery = reject; }); void held.catch(() => {}); void delivery.catch(() => {});
  let oldPreview: ReturnType<typeof flightPreviewReplySchema.parse> | undefined, captured: Request | undefined, released = false, premature = false;
  const previewRoute = (url: URL) => url.pathname === lab.root + "/flights/preview", previewEvents: { event: string; at: number; status?: number }[] = [];
  const observe = (response: import("@playwright/test").Response) => { if (response.request() !== captured) return; premature ||= !released; previewEvents.push({ event: "exact-browser-response", at: Date.now(), status: response.status() }); };
  const handler = async (route: Route) => {
    captured = route.request();
    try {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }), bytes = await response.body(); expect(response.status()).toBe(201);
      oldPreview = flightPreviewReplySchema.parse(JSON.parse(bytes.toString())); expect(oldPreview.input.flightNumber).toBe("410"); previewEvents.push({ event: "canonical-demo-preview201-fetched", at: Date.now(), status: response.status() }); reached();
      await barrier; await route.fulfill({ response, body: bytes }); const received = await captured.response(); expect(received).not.toBeNull(); expect(received!.status()).toBe(201); expect(await received!.finished()).toBeNull(); expect(premature).toBe(false); delivered();
    } catch (failure) { failCapture(failure); failDelivery(failure); await route.abort("failed").catch(() => {}); }
    finally { await page.unroute(previewRoute, handler); page.off("response", observe); previewEvents.push({ event: "owned-preview-barrier-disposed", at: Date.now() }); }
  };
  page.on("response", observe); await page.route(previewRoute, handler, { times: 1 });
  try {
    await dialog.getByRole("button", { name: "Preview exact records", exact: true }).click(); await held;
    await dialog.getByLabel("Lab flight number", { exact: true }).fill("411"); released = true; previewEvents.push({ event: "newer-input-before-release", at: Date.now() }); release(); await delivery;
    await expect(dialog.getByRole("heading", { name: "Immutable flight preview", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Add previewed flight", exact: true })).toBeDisabled(); await expect(dialog.getByRole("button", { name: "Preview exact records", exact: true })).toBeEnabled();
    expect((await lab.read()).state.flights).toEqual([]); expect(lab.submitted).toEqual([]);
  } finally { released = true; release(); if (captured) await delivery; await page.unroute(previewRoute, handler); page.off("response", observe); }
  await chooseOwned(page, "Manifest profile", "Standard · 96 travellers");
  const previewReply = page.waitForResponse(reply => new URL(reply.url()).pathname === lab.root + "/flights/preview"); await dialog.getByRole("button", { name: "Preview exact records", exact: true }).click();
  const reviewedResponse = await previewReply; expect(reviewedResponse.status()).toBe(201); const reviewed = flightPreviewReplySchema.parse(await reviewedResponse.json());
  expect(reviewed.input).toMatchObject({ flightNumber: "411", profile: "standard", departureStation: "ORD", arrivalStation: "JFK", departureLocalDate: "2026-10-05", departureLocalTime: "15:00" }); expect(reviewed.id).not.toBe(oldPreview!.id);
  await expect(dialog.getByRole("heading", { name: "Immutable flight preview", exact: true })).toBeVisible(); await expect(dialog).toContainText("America/Chicago"); await expect(dialog).toContainText("America/New_York"); await expect(dialog).toContainText(reviewed.departureUtc); await expect(dialog).toContainText(reviewed.arrivalUtc);
  const collections = ["flights", "reservations", "passengers", "segments", "coupons", "passengerLegs", "boardingDocuments", "bags", "seats"] as const;
  for (const collection of collections) { await dialog.getByRole("button", { name: "Show " + collection, exact: true }).click(); expect(JSON.parse(await dialog.getByRole("region", { name: "Exact " + collection, exact: true }).innerText())).toEqual(reviewed.records[collection]); }
  await dialog.getByRole("button", { name: "Show background schedule", exact: true }).click(); expect(JSON.parse(await dialog.getByRole("region", { name: "Exact background schedule", exact: true }).innerText())).toEqual(reviewed.schedule);
  const registered = (await lab.read()).state.workstations.find(row => row.station === "ORD" && row.mode === "lobby"); if (!registered) throw Error("The current Demo ORD registration is required.");
  const ownedResponse = await page.request.get(lab.root + "/workstations"); expect(ownedResponse.status()).toBe(200); const owned = operatingWorkstationsSchema.parse(await ownedResponse.json()); expect(owned.workstations.some(row => row.workstationId === registered.id)).toBe(true);
  const bootstrapReply = await page.request.get("/api/v1/demo/bootstrap"); expect(bootstrapReply.status()).toBe(200); const currentStaff = demoBootstrapSchema.parse(await bootstrapReply.json()); expect(currentStaff.staff).toBe(true); expect(currentStaff.identity.actorId).toBe(lab.actorId);
  const faultEnvelope = commandEnvelopeSchema.parse({ operationId: crypto.randomUUID(), command: "loseNextReply", workstationId: registered.id, expected: {}, payload: { workstationId: registered.id } });
  const armed = await page.request.post(lab.root + "/commands", { headers: { Origin: new URL(page.url()).origin, "X-CSRF-Token": currentStaff.csrfToken }, data: faultEnvelope }); expect(armed.status()).toBe(200); const armedReceipt = receiptSchema.parse(await armed.json()); expect(armedReceipt.outcome.status).toBe("committed");
  const lostRequest = page.waitForEvent("requestfailed", { predicate: request => request.method() === "POST" && new URL(request.url()).pathname === lab.root + "/commands" && request.postDataJSON()?.command === "addFlight" });
  await dialog.getByRole("button", { name: "Add previewed flight", exact: true }).click(); const failedRequest = await lostRequest;
  await expect(dialog.getByRole("region", { name: "Add Flight feedback", exact: true })).toContainText("Result not confirmed");
  await expect(dialog).toContainText("Resolve the exact Original Operations record before another run command."); await expect(dialog.getByRole("button", { name: "Add previewed flight", exact: true })).toBeDisabled();
  const added = lab.submitted.filter(row => row.command === "addFlight"); expect(added).toHaveLength(1); const envelope = added[0]!; expect(envelope.payload).toEqual({ previewId: reviewed.id }); expect(commandEnvelopeSchema.parse(failedRequest.postDataJSON())).toEqual(envelope);
  await dialog.getByLabel("Lab flight number", { exact: true }).fill("412"); await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page.getByRole("link", { name: "Home", exact: true }).click(); await expect(page.getByRole("heading", { name: "Home", level: 1, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Lab", exact: true }).click(); await expect(page.getByRole("heading", { name: "Lab", level: 1, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add synthetic flight", exact: true }).click(); await expect(page.getByLabel("Lab flight number", { exact: true })).toHaveValue("412"); await expect(page.getByRole("button", { name: "Add previewed flight", exact: true })).toBeDisabled(); await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  const committed = await lab.read(); expect(committed.state.flights).toHaveLength(1); for (const collection of collections) expect(committed.state[collection]).toEqual(reviewed.records[collection]);
  await page.goto("/app/demo/originals"); await page.reload(); const original = page.getByRole("region", { name: "Original " + envelope.operationId, exact: true });
  await expect(original).toContainText("addFlight"); await expect(original).toContainText("demo"); await expect(original).toContainText(lab.actorId); await expect(original.getByRole("button", { name: "Resolve original", exact: true })).toBeEnabled();
  await original.getByRole("button", { name: "Resolve original", exact: true }).click(); await expect(original).toContainText("Completed");
  const originalPath = `${demo}/originals/runs/${lab.run.runId}/operations/${envelope.operationId}`, recovered = await page.request.get(originalPath); expect(recovered.status()).toBe(200); const currentOriginal = originalRunResultSchema.parse(await recovered.json());
  expect(currentOriginal.envelope).toEqual(envelope); expect(currentOriginal.actorId).toBe(lab.actorId); expect(currentOriginal.workspaceId).toBe("demo-workspace"); expect(currentOriginal.receipt.outcome.status).toBe("committed"); expect(currentOriginal.receipt.command).toBe("addFlight");
  const again = await page.request.get(originalPath); expect(again.status()).toBe(200); expect(originalRunResultSchema.parse(await again.json())).toEqual(currentOriginal);
  const final = await lab.read(); expect(final.state.flights).toHaveLength(1); for (const collection of collections) expect(final.state[collection]).toEqual(reviewed.records[collection]); expect(lab.submitted).toEqual([envelope]); expect(lab.targets).toEqual([{ path: lab.root + "/commands", envelope }]); expect(legacy).toEqual([]);
  await info.attach("native-demo-lost-addflight-original-facts", { body: JSON.stringify({ realm: "demo", actorId: lab.actorId, namedActorId: lab.namedActorId, runId: lab.run.runId, firstHeldPreview: oldPreview, previewEvents, reviewed, registeredWorkstationId: registered.id, faultEnvelope, armedReceipt, failedCommand: { path: new URL(failedRequest.url()).pathname, failure: failedRequest.failure(), envelope }, committed, submitted: envelope, currentOriginal, final, commandTargets: lab.targets, commandCount: added.length, legacyRequests: legacy }), contentType: "application/json" });
});

test("P20-10 canonical private Demo Visitor assigns Maya seat 20A and checks in through Native Desk with exact Originals and one issued pass", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-feature", description: "EN-01" }, { type: "baseline-story", description: "browser:workstation.spec.ts:38:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const named = await nativeHomeFixture(page), configuration = JSON.parse(await readFile(named.configurationPath, "utf8"));
  await writeFile(named.configurationPath, JSON.stringify({ ...configuration, home: { available: true, enabled: true }, passengerDesk: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  await page.goto("/app/demo"); await expect(page.getByRole("heading", { name: "Demo access", exact: true })).toBeVisible(); await chooseOwned(page, "Demo scenario", "Normal departure");
  const createdReply = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === demo + "/runs");
  await page.getByRole("button", { name: "Start private demo", exact: true }).click(); const created = await createdReply; expect(created.status()).toBe(201); const run = snapshotSchema.parse(await created.json());
  expect(created.request().postDataJSON()).toEqual({ workspaceId: "demo-workspace", preset: "normal", kind: "visitor" }); expect(run.run).toMatchObject({ kind: "visitor", preset: "normal", status: "active" }); expect(run.clock.state).toBe("paused"); expect(run.runId).not.toBe(named.run.runId);
  await expect(page).toHaveURL(new RegExp(`/app/demo/workspaces/demo-workspace/home\\?runId=${run.runId}$`)); await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Visitor airport agent");
  const bootstrapReply = await page.request.get("/api/v1/demo/bootstrap"); expect(bootstrapReply.status()).toBe(200); const visitor = demoBootstrapSchema.parse(await bootstrapReply.json()); expect(visitor.staff).toBe(false); expect(visitor.identity.actorId).not.toBe(named.actorId);
  const admissionReply = await page.request.get("/api/v1/demo/workspaces/demo-workspace/modules/passenger-desk"); expect(admissionReply.status()).toBe(200); const admission = demoModuleAdmissionSchema.parse(await admissionReply.json()); expect(admission.module.status).toBe("ready"); expect(admission.workspace.role).toBe("visitor-agent");
  const root = `${demo}/runs/${run.runId}`, read = async () => { const response = await page.request.get(root + "/snapshot"); expect(response.status()).toBe(200); return snapshotSchema.parse(await response.json()); };
  const contextReply = await page.request.get(root + "/context"); expect(contextReply.status()).toBe(200); const context = operatingContextSchema.parse(await contextReply.json()); expect(context).toMatchObject({ workspaceId: "demo-workspace", mode: "demo", runRole: "visitor-agent", canOperate: true });
  const maya = run.state.passengers.find(row => row.givenName === "Maya" && row.familyName === "Rios"), flight = run.state.flights.find(row => row.displayFlight === "LAB102");
  if (!maya || !flight) throw Error("The actual private Normal Maya and LAB102 flight are required.");
  const reservation = run.state.reservations.find(row => row.id === maya.reservationId), initialLeg = run.state.passengerLegs.find(row => row.passengerId === maya.id && row.flightLegId === flight.id);
  if (!reservation || !initialLeg) throw Error("Maya's exact current dated reservation and leg are required.");
  const submitted: CommandEnvelope[] = [], targets: string[] = [], legacy: string[] = [];
  page.on("request", request => { const path = new URL(request.url()).pathname; if (request.method() === "POST" && path.endsWith("/commands")) { submitted.push(commandEnvelopeSchema.parse(request.postDataJSON())); targets.push(path); } if (/^\/api\/v1\/(runs|platform|session)(\/|$)/.test(path)) legacy.push(path); });
  await page.getByRole("button", { name: "Open PNR " + reservation.locator, exact: true }).click(); await page.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Passenger Desk", level: 1, exact: true })).toBeVisible(); const displayed = page.getByRole("region", { name: "Operating context", exact: true }); await expect(displayed).toContainText(run.runId.slice(0, 8)); await expect(displayed).toContainText("visitor-agent"); await expect(displayed).toContainText("Current");
  const before = await read(), leg = before.state.passengerLegs.find(row => row.id === initialLeg.id)!, seat = before.state.seats.find(row => row.flightLegId === flight.id && row.label === "20A")!;
  expect(leg).toMatchObject({ accepted: false, boarded: false, seat: null, hold: null }); expect(seat.passengerLegId).toBeNull(); expect(seat.cabin).toBe(before.state.coupons.find(row => row.id === leg.couponId)!.cabin);
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200); const owned = operatingWorkstationsSchema.parse(await ownedReply.json()), workstation = owned.workstations.find(row => row.mode === "lobby"); if (!workstation) throw Error("The current private Visitor's own Lobby registration is required.");
  await info.attach("native-demo-visitor-desk-admission", { body: JSON.stringify({ realm: "demo", actorId: visitor.identity.actorId, namedActorId: named.actorId, runId: run.runId, admission, context, before, targetLegId: leg.id, targetSeat: seat, workstation }), contentType: "application/json" });
  await page.getByRole("tab", { name: "Seats", exact: true }).click(); await chooseOwned(page, "Seat traveller", "Maya Rios"); const map = page.getByRole("region", { name: "Seat map", exact: true });
  const chooseSeat = map.getByRole("button", { name: "Seat 20A, free", exact: true }); await expect(chooseSeat).toBeEnabled(); await chooseSeat.click();
  const assign = map.getByRole("button", { name: "Assign 20A", exact: true }); await expect(assign).toBeEnabled(); const assignedReply = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/commands" && reply.request().postDataJSON()?.command === "assignSeat"); await assign.click();
  const assigned = await assignedReply; expect(assigned.status()).toBe(200); const seatEnvelope = commandEnvelopeSchema.parse(assigned.request().postDataJSON()), seatReceipt = receiptSchema.parse(await assigned.json()); expect(seatEnvelope).toEqual({ operationId: seatReceipt.operationId, command: "assignSeat", workstationId: workstation.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: "20A" } }); expect(seatReceipt.outcome.status).toBe("committed");
  await expect(map.getByRole("status", { name: "Seat assignment for Maya Rios", exact: true })).toContainText("Completed"); const seated = await read(), seatedLeg = seated.state.passengerLegs.find(row => row.id === leg.id)!; expect(seatedLeg).toMatchObject({ seat: "20A", accepted: false, boarded: false, boardingDocumentId: null });
  await page.getByRole("tab", { name: "Overview", exact: true }).click(); const roster = page.getByRole("region", { name: "Passenger roster", exact: true });
  for (const siblingLeg of seated.state.passengerLegs.filter(row => row.flightLegId === flight.id && row.id !== leg.id && reservation.passengerIds.includes(row.passengerId))) { const sibling = seated.state.passengers.find(row => row.id === siblingLeg.passengerId)!; await roster.getByRole("checkbox", { name: `Select ${sibling.givenName} ${sibling.familyName}`, exact: true }).uncheck(); }
  await roster.getByRole("button", { name: "Maya Rios", exact: true }).click(); await roster.getByRole("checkbox", { name: "Select Maya Rios", exact: true }).check();
  const checkIn = page.getByRole("button", { name: "Check in 1 selected traveller", exact: true }); await expect(checkIn).toBeEnabled(); const checkedReply = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/commands" && reply.request().postDataJSON()?.command === "checkIn"); await checkIn.click();
  const checked = await checkedReply; expect(checked.status()).toBe(200); const checkInEnvelope = commandEnvelopeSchema.parse(checked.request().postDataJSON()), checkInReceipt = receiptSchema.parse(await checked.json()); expect(checkInEnvelope).toEqual({ operationId: checkInReceipt.operationId, command: "checkIn", workstationId: workstation.workstationId, expected: { passengerLegRevision: seatedLeg.revision }, payload: { passengerLegId: leg.id } }); expect(checkInReceipt.outcome.status).toBe("committed");
  await expect(page.getByRole("status", { name: "Party check-in results", exact: true }).getByRole("group", { name: "Check-in result for Maya Rios", exact: true })).toContainText("Completed");
  const issued = await read(), accepted = issued.state.passengerLegs.find(row => row.id === leg.id)!, document = issued.state.boardingDocuments.find(row => row.id === accepted.boardingDocumentId)!; expect(accepted).toMatchObject({ accepted: true, boarded: false, seat: "20A" }); expect(document).toMatchObject({ passengerLegId: leg.id, seat: "20A", revision: 1, outputState: "issued", synthetic: true }); expect(issued.state.boardingDocuments.filter(row => row.passengerLegId === leg.id)).toHaveLength(1); expect(issued.state.printJobs.filter(row => row.documentId === document.id)).toHaveLength(0);
  const inspector = page.getByRole("region", { name: "Active traveller", exact: true }); await expect(inspector.getByRole("heading", { name: "Virtual boarding pass", exact: true })).toBeVisible(); await expect(inspector.getByRole("textbox", { name: "Virtual boarding pass token", exact: true })).toHaveValue(document.token); await expect(inspector).toContainText("Seat 20A · revision 1");
  const originals = [];
  for (const [envelope, receipt] of [[seatEnvelope, seatReceipt], [checkInEnvelope, checkInReceipt]] as const) { const reply = await page.request.get(`${demo}/originals/runs/${run.runId}/operations/${envelope.operationId}`); expect(reply.status()).toBe(200); const original = originalRunResultSchema.parse(await reply.json()); expect(original).toMatchObject({ actorId: visitor.identity.actorId, workspaceId: "demo-workspace", runId: run.runId }); expect(original.envelope).toEqual(envelope); expect(original.receipt).toEqual(receipt); originals.push(original); }
  expect(submitted).toEqual([seatEnvelope, checkInEnvelope]); expect(targets).toEqual([root + "/commands", root + "/commands"]); expect(legacy).toEqual([]);
  expect((await page.request.get(`/api/v1/app/operations/originals/runs/${run.runId}/operations/${checkInEnvelope.operationId}`)).status()).toBe(403);
  await info.attach("native-demo-visitor-seat-checkin-original-facts", { body: JSON.stringify({ realm: "demo", actorId: visitor.identity.actorId, namedActorId: named.actorId, runId: run.runId, admission, context, before, seated, issued, document, submitted, seatReceipt, checkInReceipt, originals, commandTargets: targets, legacyRequests: legacy, passDocumentCount: issued.state.boardingDocuments.filter(row => row.passengerLegId === leg.id).length }), contentType: "application/json" });
});
