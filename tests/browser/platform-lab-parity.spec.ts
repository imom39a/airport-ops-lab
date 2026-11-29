import { test, expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { commandEnvelopeSchema, flightPreviewReplySchema, originalRunResultSchema, receiptSchema, snapshotSchema, type CommandEnvelope } from "@airline/contracts";
import { chooseOwned, nativeHomeFixture, nativeOperating } from "./support/product-home.js";

test.use({ trace: "on" });

async function labFixture(page: Page, preset: "normal" | "empty-lab") {
  const fixture = await nativeHomeFixture(page, preset), configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: true }, gate: { available: true, enabled: true } }));
  const root = `${nativeOperating}/lab/runs/${fixture.run.runId}`, submitted: CommandEnvelope[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/commands")) submitted.push(commandEnvelopeSchema.parse(request.postDataJSON())); });
  const read = async () => { const response = await page.request.get(root + "/snapshot"); expect(response.status()).toBe(200); return snapshotSchema.parse(await response.json()); };
  const open = async (station: string) => {
    await page.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${fixture.run.runId}`);
    await expect(page.getByRole("heading", { name: "Lab", level: 1, exact: true })).toBeVisible();
    const current = await read(), actual = current.state.stations.find(row => row.code === station)!;
    await chooseOwned(page, "Lab workstation station", `${actual.code} · ${actual.name}`);
    await page.getByRole("button", { name: "Use this station", exact: true }).click();
    await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText(`${station} · lobby`);
  };
  return { fixture, root, submitted, read, open };
}

test("P08-10 Native Empty Lab adopts its exact ORD departure date in Home and operates, closes and downloads that added flight", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:recovery.spec.ts:140:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const lab = await labFixture(page, "empty-lab"); expect(lab.fixture.run.state.flights).toEqual([]);
  await lab.open("ORD"); await page.getByRole("button", { name: "Add synthetic flight", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add synthetic flight", exact: true }), stationLabel = (code: string) => { const station = lab.fixture.run.state.stations.find(row => row.code === code)!; return `${station.code} · ${station.name}`; };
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
  await add.getByRole("button", { name: "Close dialog", exact: true }).click(); await page.getByRole("link", { name: "Lobby", exact: true }).click();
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
    await expect.poll(async () => { const reply = await page.request.get(`${nativeOperating}/originals/runs/${first.runId}/operations/${envelope.operationId}`); expect(reply.status()).toBe(200); const original = originalRunResultSchema.parse(await reply.json()); expect(original.envelope).toEqual(envelope); return original.receipt.outcome.status; }).toBe("committed");
    await expect(dialog.getByRole("region", { name: "Run control feedback", exact: true })).toContainText("Clock target completed.");
    await expect(dialog.getByRole("region", { name: "Simulation clock", exact: true })).toContainText("Paused"); await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();
  }
  async function gate() {
    await page.getByRole("link", { name: "Lobby", exact: true }).click();
    await page.getByRole("row").filter({ has: page.getByText(flight.displayFlight, { exact: true }) }).getByRole("button", { name: "Gate", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Gate", level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Gate context", exact: true })).toContainText("ORD → JFK");
    await expect(page.getByRole("region", { name: "Gate registration", exact: true })).toContainText("ORD");
  }
  await advance("Boarding opens"); const atOpen = await lab.read(); expect(atOpen.state.passengerLegs.filter(row => row.boarded)).toEqual([]); expect(atOpen.state.flights[0]!.mode).not.toBe("closed");
  await gate();
  const beforeBind = await lab.read(), gateDesk = beforeBind.state.workstations.find(row => row.mode === "gate" && row.station === "ORD"), reader = beforeBind.state.devices.find(row => row.type === "reader" && gateDesk?.deviceIds.includes(row.id));
  if (!gateDesk || !reader) throw Error("The added ORD flight requires its actual owned Gate desk and reader.");
  const bindReply = page.waitForResponse(response => new URL(response.url()).pathname === `${nativeOperating}/runs/${first.runId}/commands` && response.request().postDataJSON()?.command === "bindReader");
  await page.getByRole("button", { name: "Bind reader to A8", exact: true }).click(); const bindResponse = await bindReply; expect(bindResponse.status()).toBe(200);
  const bindEnvelope = commandEnvelopeSchema.parse(bindResponse.request().postDataJSON()), bound = receiptSchema.parse(await bindResponse.json());
  expect(bindEnvelope).toMatchObject({ command: "bindReader", workstationId: gateDesk.id, payload: { flightLegId: flight.id, readerId: reader.id }, expected: { flightRevision: atOpen.state.flights[0]!.revision, readerBindingRevision: reader.bindingRevision ?? 1 } }); expect(bound.outcome.status).toBe("committed");
  await expect(page.getByRole("button", { name: "Bind reader to A8", exact: true })).toHaveCount(0);
  const afterBind = await lab.read(); expect(afterBind.state.devices.find(row => row.id === reader.id)).toMatchObject({ flightLegId: flight.id, gate: "A8", bindingRevision: (reader.bindingRevision ?? 1) + 1 });
  const bindOriginalReply = await page.request.get(`${nativeOperating}/originals/runs/${first.runId}/operations/${bindEnvelope.operationId}`); expect(bindOriginalReply.status()).toBe(200); const bindOriginal = originalRunResultSchema.parse(await bindOriginalReply.json()); expect(bindOriginal.envelope).toEqual(bindEnvelope); expect(bindOriginal.receipt).toEqual(bound); expect(lab.submitted.filter(row => row.command === "bindReader")).toHaveLength(1);
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, "Reader at A8 acknowledged"]) { const checkbox = page.getByRole("checkbox", { name: label, exact: true }); await checkbox.click(); await expect(checkbox).toBeChecked(); }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(page.getByRole("button", { name: "Pause boarding", exact: true })).toBeEnabled();
  await advance("Boarding closes"); const beforeClose = await lab.read(); expect(beforeClose.state.flights[0]!.mode).not.toBe("closed");
  await gate(); await page.getByRole("button", { name: "Pause boarding", exact: true }).click(); await page.getByRole("tab", { name: "Closeout", exact: true }).click(); await page.getByRole("button", { name: "Close out flight", exact: true }).click();
  await expect.poll(async () => (await lab.read()).state.flights.find(row => row.id === flight.id)!.mode).toBe("closed");
  const closed = await lab.read(); expect(closed.state.passengerLegs.filter(row => row.flightLegId === flight.id && row.accepted && row.boarded)).toHaveLength(96); expect(closed.state.bags.filter(row => row.accepted && row.loaded)).toHaveLength(48);
  await lab.open("ORD"); await page.getByRole("button", { name: "Run controls", exact: true }).click(); const final = await lab.read();
  const exportReply = page.waitForResponse(response => new URL(response.url()).pathname === lab.root + "/export"), downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download experiment", exact: true }).click(); const exportResponse = await exportReply; expect(exportResponse.status()).toBe(200); const download = await downloaded;
  const path = info.outputPath("actual-native-added-ord-experiment.json"); await download.saveAs(path); const bytes = await readFile(path, "utf8"), exported = JSON.parse(bytes); expect(exported).toEqual(await exportResponse.json()); expect(exported).toMatchObject({ runId: first.runId, initialState: lab.fixture.run.state, finalSnapshot: final });
  const originals = [];
  for (const envelope of lab.submitted) { const response = await page.request.get(`${nativeOperating}/originals/runs/${first.runId}/operations/${envelope.operationId}`); expect(response.status()).toBe(200); const original = originalRunResultSchema.parse(await response.json()); expect(original.envelope).toEqual(envelope); originals.push(original); }
  expect(lab.submitted.filter(row => row.command === "addFlight")).toHaveLength(1); expect(lab.submitted.some(row => row.command === "closeoutFlight")).toBe(true);
  await info.attach("actual-native-added-ord-experiment", { path, contentType: "application/json" });
  await info.attach("native-empty-lab-ord-closeout-facts", { body: JSON.stringify({ reviewed, first, atOpen, beforeBind, bindEnvelope, bound, afterBind, bindOriginal, beforeClose, final, added, submitted: lab.submitted, originals }), contentType: "application/json" });
});

test("P08-11 Native Run controls show a real flight-revision refusal and exact lost Original while scrolled feedback leaves Close reachable", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:ux-updates.spec.ts:388:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const lab = await labFixture(page, "normal"); await lab.open("JFK"); const before = await lab.read(), flight = before.state.flights.find(row => row.id === "leg-102-20261004")!;
  await page.setViewportSize({ width: 320, height: 700 }); await page.getByRole("button", { name: "Run controls", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Run controls", exact: true }), feedback = dialog.getByRole("region", { name: "Run control feedback", exact: true });
  await chooseOwned(page, "Run control flight", `${flight.displayFlight} · JFK → ${flight.arrivalStation} · ${flight.departureLocalDate ?? flight.originDate}`);
  const form = dialog.getByRole("form", { name: "Change flight gate and delay", exact: true }); await form.getByLabel("New gate", { exact: true }).fill("B19");
  let concurrent: ReturnType<typeof receiptSchema.parse> | undefined;
  const match = (url: URL) => url.pathname === lab.root + "/commands";
  const handler = async (route: import("@playwright/test").Route) => {
    const envelope = commandEnvelopeSchema.parse(route.request().postDataJSON());
    if (envelope.command === "changeGateAndDelay" && !concurrent) { const response = await page.request.post(lab.root + "/commands", { headers: lab.fixture.headers, data: { ...envelope, operationId: crypto.randomUUID(), payload: { flightLegId: flight.id, gate: "B17", delayMinutes: 1 } } }); expect(response.status()).toBe(200); concurrent = receiptSchema.parse(await response.json()); expect(concurrent.outcome.status).toBe("committed"); }
    await route.continue();
  };
  await page.route(match, handler);
  const refusalPending = page.waitForResponse(response => new URL(response.url()).pathname === lab.root + "/commands" && response.request().postDataJSON()?.command === "changeGateAndDelay");
  await form.getByRole("button", { name: "Change gate and delay", exact: true }).click(); const refusalResponse = await refusalPending; expect(refusalResponse.status()).toBe(409); const refusedEnvelope = commandEnvelopeSchema.parse(refusalResponse.request().postDataJSON()), refused = receiptSchema.parse(await refusalResponse.json()); expect(refused.outcome).toMatchObject({ status: "rejected", code: "STALE_CONTEXT" }); expect(refusedEnvelope).toMatchObject({ expected: { flightRevision: flight.revision } }); expect(refused.changes.updates.map(row => row.collection)).toEqual(["audit"]); expect(refused.changes.tombstones).toEqual([]);
  await page.unroute(match, handler); await expect(feedback).toContainText(refused.outcome.message); await feedback.scrollIntoViewIfNeeded(); await expect(feedback).toBeInViewport(); await expect(dialog.getByRole("button", { name: "Close dialog", exact: true })).toBeInViewport();
  await page.mouse.click(1, 1); await expect(dialog).toHaveCount(0); await expect(page.getByRole("button", { name: "Run controls", exact: true })).toBeFocused(); await page.getByRole("button", { name: "Run controls", exact: true }).click(); await expect(feedback).toContainText(refused.outcome.message);
  const afterRefusal = await lab.read(), revised = afterRefusal.state.flights.find(row => row.id === flight.id)!; expect(revised.gate).toBe("B17"); expect(revised.revision).toBe(flight.revision + 1); expect(revised.estimatedDeparture).toBe(new Date(Date.parse(flight.estimatedDeparture) + 60000).toISOString()); expect(refused.outcome.context?.flights).toEqual([revised]);
  const refusedOriginalResponse = await page.request.get(`${nativeOperating}/originals/runs/${before.runId}/operations/${refusedEnvelope.operationId}`); expect(refusedOriginalResponse.status()).toBe(200); const refusedOriginal = originalRunResultSchema.parse(await refusedOriginalResponse.json()); expect(refusedOriginal.envelope).toEqual(refusedEnvelope); expect(refusedOriginal.receipt).toEqual(refused);
  await dialog.getByRole("button", { name: "Lose next successful reply", exact: true }).click(); await expect(dialog.getByRole("button", { name: "Lose next successful reply", exact: true })).toBeEnabled();
  let release!: () => void, reached!: () => void, finished!: () => void; const barrier = new Promise<void>(resolve => { release = resolve; }), held = new Promise<void>(resolve => { reached = resolve; }), delivered = new Promise<void>(resolve => { finished = resolve; });
  let heldOriginal: ReturnType<typeof originalRunResultSchema.parse> | undefined;
  const originalMatch = (url: URL) => url.pathname.startsWith(`${nativeOperating}/originals/runs/${before.runId}/operations/`);
  const originalHandler = async (route: import("@playwright/test").Route) => { try { const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 }); expect(response.status()).toBe(200); heldOriginal = originalRunResultSchema.parse(await response.json()); reached(); await barrier; await route.fulfill({ response }).catch(() => undefined); } finally { finished(); } };
  await page.route(originalMatch, originalHandler, { times: 1 });
  try {
    await form.getByLabel("New gate", { exact: true }).fill("B19"); await form.getByRole("button", { name: "Change gate and delay", exact: true }).click(); await held;
    await expect(feedback).toContainText("Result not confirmed"); await feedback.scrollIntoViewIfNeeded(); await expect(feedback).toBeInViewport(); await expect(dialog.getByRole("button", { name: "Close dialog", exact: true })).toBeInViewport();
    const lost = lab.submitted.filter(row => row.command === "changeGateAndDelay"); expect(lost).toHaveLength(2); expect(lost[1]!.payload.gate).toBe("B19"); expect(heldOriginal!.envelope).toEqual(lost[1]); expect(heldOriginal!.receipt.outcome.status).toBe("committed");
    await dialog.getByRole("button", { name: "Close dialog", exact: true }).click(); await expect(dialog).toHaveCount(0); await expect(page.getByRole("button", { name: "Run controls", exact: true })).toBeFocused();
    await page.getByText("Workspace and account", { exact: true }).click();
    await page.getByRole("link", { name: "Original operations", exact: true }).click(); release(); await delivered;
  } finally { release(); await delivered; await page.unroute(originalMatch, originalHandler); }
  await page.reload(); const original = page.getByRole("region", { name: "Original " + heldOriginal!.envelope.operationId, exact: true }); await original.getByRole("button", { name: "Resolve original", exact: true }).click(); await expect(original).toContainText("Completed");
  const recoveredResponse = await page.request.get(`${nativeOperating}/originals/runs/${before.runId}/operations/${heldOriginal!.envelope.operationId}`); expect(recoveredResponse.status()).toBe(200); const recovered = originalRunResultSchema.parse(await recoveredResponse.json()); expect(recovered).toEqual(heldOriginal); expect(lab.submitted.filter(row => row.command === "changeGateAndDelay")).toHaveLength(2);
  const final = await lab.read(); expect(final.state.flights.find(row => row.id === flight.id)!.gate).toBe("B19"); expect(final.state.flights.find(row => row.id === flight.id)!.revision).toBe(flight.revision + 2);
  await info.attach("native-run-controls-refusal-close-original-facts", { body: JSON.stringify({ before, concurrent, refusedEnvelope, refused, refusedOriginal, afterRefusal, heldOriginal, recovered, final, submitted: lab.submitted }), contentType: "application/json" });
});
