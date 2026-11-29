import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { commandEnvelopeSchema, operatingWorkstationsSchema, originalRunResultSchema, productModuleAdmissionSchema, receiptSchema, snapshotSchema, workstationReplySchema } from "@airline/contracts";
import { clientAttributionSchema } from "../../packages/contracts/src/operational-attribution.js";
import { chooseOwned, nativeHomeFixture, nativeOperating } from "./support/product-home.js";
import { registerNativePortable, associateNativeProfile } from "./support/product-naming.js";

async function openLab(page: Page, info: TestInfo) {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, lab: { available: true, enabled: true } }));
  const admission = await page.request.get(`/api/v1/app/workspaces/${fixture.workspace.id}/modules/lab`);
  expect(admission.status()).toBe(200);
  expect(productModuleAdmissionSchema.parse(await admission.json()).module.status).toBe("ready");
  const root = `${nativeOperating}/lab/runs/${fixture.run.runId}`;
  const submitted: ReturnType<typeof commandEnvelopeSchema.parse>[] = [], legacy: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path === root + "/commands") submitted.push(commandEnvelopeSchema.parse(request.postDataJSON()));
    if (/^\/api\/v1\/(runs|platform|session)(\/|$)/.test(path)) legacy.push(path);
  });
  await page.goto(`/app/workspaces/${fixture.workspace.id}/lab?runId=${fixture.run.runId}`);
  await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
  await page.getByRole("button", { name: "Run controls", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Run controls", exact: true });
  await expect(dialog).toBeVisible();
  const read = async () => {
    const response = await page.request.get(root + "/snapshot");
    expect(response.status()).toBe(200);
    return snapshotSchema.parse(await response.json());
  };
  const original = async (envelope: ReturnType<typeof commandEnvelopeSchema.parse>) => {
    const response = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${envelope.operationId}`);
    expect(response.status()).toBe(200);
    const result = originalRunResultSchema.parse(await response.json());
    expect(result.envelope).toEqual(envelope);
    expect(result.receipt.outcome.status).toBe("committed");
    return result;
  };
  return { fixture, root, dialog, submitted, legacy, read, original };
}

test("Native Lab advances and pauses at all four exact milestones without performing employee boarding or closeout", async ({ page }, info) => {
  const lab = await openLab(page, info), initial = await lab.read();
  const flight = initial.state.flights.find(row => row.id === "leg-102-20261004")!;
  expect(flight).toBeTruthy();
  await chooseOwned(page, "Run control flight", `${flight.displayFlight} · ${flight.departureStation} → ${flight.arrivalStation} · ${flight.departureLocalDate ?? flight.originDate}`);
  const milestones = [
    ["Boarding opens", "boarding-open", "2026-10-04T17:30:00.000Z"],
    ["Check-in closes", "check-in-close", "2026-10-04T17:30:00.000Z"],
    ["Boarding closes", "boarding-close", "2026-10-04T17:55:00.000Z"],
    ["Closeout time", "closeout", "2026-10-04T17:55:00.000Z"],
  ];
  const results = [];
  for (const [label, milestone, target] of milestones) {
    await chooseOwned(page, "Advance to milestone", label!);
    const index = lab.submitted.length;
    await lab.dialog.getByRole("button", { name: "Advance and pause", exact: true }).click();
    await expect.poll(() => lab.submitted.length).toBe(index + 1);
    await expect(lab.dialog.getByRole("button", { name: "Advance and pause", exact: true })).toBeEnabled();
    const envelope = lab.submitted[index]!;
    expect(envelope).toMatchObject({ command: "advance", expected: {}, payload: { flightLegId: flight.id, milestone } });
    const original = await lab.original(envelope), snapshot = await lab.read();
    expect(original.receipt.outcome.details?.target).toBe(target);
    expect(snapshot.clock).toMatchObject({ state: "paused", simulationTime: target });
    expect(snapshot.state.passengerLegs.filter(row => row.flightLegId === flight.id && row.boarded)).toEqual([]);
    expect(snapshot.state.flights.find(row => row.id === flight.id)?.mode).not.toBe("closed");
    results.push({ envelope, original, snapshot });
  }
  expect(lab.submitted).toHaveLength(4);
  expect(new Set(lab.submitted.map(row => row.operationId)).size).toBe(4);
  expect(lab.legacy).toEqual([]);
  await info.attach("native-ui-exact-milestones", { body: JSON.stringify({ initial, results, employeeBoardingOrCloseout: false }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("native-ui-milestones.png"), fullPage: true });
});

test("Native Lab gate and bounded delay submit the current flight revision and preserve newer input across a held reply", async ({ page }, info) => {
  const lab = await openLab(page, info), before = await lab.read();
  const flight = before.state.flights.find(row => row.id === "leg-102-20261004")!;
  await chooseOwned(page, "Run control flight", `${flight.displayFlight} · ${flight.departureStation} → ${flight.arrivalStation} · ${flight.departureLocalDate ?? flight.originDate}`);
  const form = lab.dialog.getByRole("form", { name: "Change flight gate and delay", exact: true });
  await expect(form).toBeVisible();
  await form.getByLabel("New gate", { exact: true }).fill("B18");
  const delay = form.getByLabel("Delay (minutes)", { exact: true });
  for (const invalid of ["0", "181"]) {
    await delay.fill(invalid);
    await form.getByRole("button", { name: "Change gate and delay", exact: true }).click();
    expect(await delay.evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(false);
    expect(lab.submitted).toEqual([]);
    expect(await lab.read()).toEqual(before);
  }
  await delay.fill("15");
  let release!: () => void, reached!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; }), held = new Promise<void>(resolve => { reached = resolve; });
  const match = (url: URL) => url.pathname === lab.root + "/commands";
  const handler = async (route: import("@playwright/test").Route) => {
    const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
    expect(response.status()).toBe(200);
    reached();
    await barrier;
    await route.fulfill({ response });
  };
  await page.route(match, handler, { times: 1 });
  try {
    await form.getByRole("button", { name: "Change gate and delay", exact: true }).click();
    await held;
    await expect(form.getByRole("button", { name: "Change gate and delay", exact: true })).toBeDisabled();
    await expect(form.getByLabel("New gate", { exact: true })).toBeEnabled();
    await expect(form.getByLabel("Delay (minutes)", { exact: true })).toBeEnabled();
    await form.getByLabel("New gate", { exact: true }).fill("B19");
    await form.getByLabel("Delay (minutes)", { exact: true }).fill("16");
    await form.getByLabel("New gate", { exact: true }).press("Enter");
    expect(lab.submitted).toHaveLength(1);
    release();
    await expect(form.getByRole("button", { name: "Change gate and delay", exact: true })).toBeEnabled();
  } finally { release(); await page.unroute(match, handler); }
  expect(lab.submitted).toHaveLength(1);
  const envelope = lab.submitted[0]!;
  expect(envelope).toMatchObject({ command: "changeGateAndDelay", expected: { flightRevision: flight.revision }, payload: { flightLegId: flight.id, gate: "B18", delayMinutes: 15 } });
  const original = await lab.original(envelope), after = await lab.read();
  expect(after.state.flights.find(row => row.id === flight.id)).toMatchObject({ gate: "B18", estimatedDeparture: "2026-10-04T18:15:00.000Z", revision: flight.revision + 1, readiness: { readerAcknowledged: false, aircraftAcknowledged: false } });
  expect(after.state.flights.filter(row => row.id !== flight.id)).toEqual(before.state.flights.filter(row => row.id !== flight.id));
  await expect(form.getByLabel("New gate", { exact: true })).toHaveValue("B19");
  await expect(form.getByLabel("Delay (minutes)", { exact: true })).toHaveValue("16");
  expect(lab.legacy).toEqual([]);
  await info.attach("native-ui-gate-delay-original", { body: JSON.stringify({ before, envelope, original, after, invalidBoundsHadNoEffect: true, newerUnsavedGate: "B19" }), contentType: "application/json" });
});

test("Native Lab faults the selected pass and bag printers once while separate output recovery preserves acceptance", async ({ page }, info) => {
  const lab = await openLab(page, info), before = await lab.read();
  const ownedReply = await page.request.get(lab.root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned = operatingWorkstationsSchema.parse(await ownedReply.json()), registered = owned.workstations.find(row => row.mode === "lobby")!;
  const workstation = before.state.workstations.find(row => row.id === registered.workstationId)!;
  expect(workstation.station).toBe("JFK");
  const accepted = before.state.passengerLegs.find(row => row.flightLegId === "leg-102-20261004" && row.accepted && row.boardingDocumentId)!;
  const pass = before.state.boardingDocuments.find(row => row.id === accepted.boardingDocumentId)!;
  const bag = before.state.bags.find(row => row.accepted && before.state.passengerLegs.some(leg => leg.id === row.passengerLegId && leg.flightLegId === accepted.flightLegId))!;
  expect(pass).toBeTruthy(); expect(bag).toBeTruthy();
  const results = [];
  for (const kind of ["pass", "bag"] as const) {
    const beforeFault = await lab.read();
    const device = before.state.devices.find(row => row.type === (kind === "pass" ? "passPrinter" : "bagTagPrinter") && workstation.deviceIds.includes(row.id))!;
    const document = kind === "pass" ? pass : bag;
    await chooseOwned(page, "Output fault device", `${kind === "pass" ? "Pass printer" : "Bag tag printer"} · ${device.id}`);
    await lab.dialog.getByRole("button", { name: "Fail next virtual output", exact: true }).click();
    await expect(lab.dialog.getByRole("button", { name: "Fail next virtual output", exact: true })).toBeEnabled();
    const fault = lab.submitted.at(-1)!;
    expect(fault).toMatchObject({ command: "failNextOutput", workstationId: workstation.id, expected: {}, payload: { deviceId: device.id } });
    const original = await lab.original(fault), armed = await lab.read();
    expect(armed.state.devices.find(row => row.id === device.id)?.failNext).toBe(true);
    expect(armed.state.devices.filter(row => row.id !== device.id)).toEqual(beforeFault.state.devices.filter(row => row.id !== device.id));
    expect(armed.state.passengerLegs).toEqual(before.state.passengerLegs); expect(armed.clock).toEqual(before.clock);
    async function output(command: "printDocument" | "reprintDocument") {
      const snapshot = await lab.read(), current = (kind === "pass" ? snapshot.state.boardingDocuments : snapshot.state.bags).find(row => row.id === document.id)!;
      const envelope = { operationId: crypto.randomUUID(), command, workstationId: workstation.id, expected: { documentRevision: current.revision }, payload: { documentId: document.id, documentKind: kind, deviceId: device.id } };
      const response = await page.request.post(`${nativeOperating}/runs/${before.runId}/commands`, { headers: lab.fixture.headers, data: envelope });
      expect(response.status()).toBe(200);
      const receipt = receiptSchema.parse(await response.json()); expect(receipt.outcome.status).toBe("committed");
      const job = receipt.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : [])[0]!;
      return { envelope, receipt, job };
    }
    const failed = await output("printDocument"); expect(failed.job.failurePlanned).toBe(true);
    await expect.poll(async () => (await lab.read()).state.printJobs.find(row => row.id === failed.job.id)?.state).toBe("failed");
    const recovered = await output("reprintDocument"); expect(recovered.job.failurePlanned).toBe(false);
    await expect.poll(async () => (await lab.read()).state.printJobs.find(row => row.id === recovered.job.id)?.state).toBe("succeeded");
    const final = await lab.read();
    expect(final.state.devices.find(row => row.id === device.id)?.failNext).toBe(false);
    expect(final.state.passengerLegs).toEqual(before.state.passengerLegs); expect(final.clock).toEqual(before.clock);
    expect(final.state.bags.map(row => [row.id, row.accepted])).toEqual(before.state.bags.map(row => [row.id, row.accepted]));
    results.push({ kind, fault, original, failed, recovered, final });
  }
  expect(lab.submitted).toHaveLength(2); expect(lab.legacy).toEqual([]);
  await info.attach("native-ui-selected-output-faults", { body: JSON.stringify({ before, results, labFaultOriginals: 2 }), contentType: "application/json" });
});

test("Native Lab delivery diagnostics target an actual selected workstation and recover a lost clock reply and expired history", async ({ page }, info) => {
  const lab = await openLab(page, info);
  const configuration = JSON.parse(await readFile(lab.fixture.configurationPath, "utf8"));
  await writeFile(lab.fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: true } }));
  const peerReply = await page.request.post(lab.root + "/workstations", { headers: lab.fixture.headers, data: { mode: "gate", station: "JFK" } });
  expect(peerReply.status()).toBe(201);
  const peer = workstationReplySchema.parse(await peerReply.json());
  await page.reload();
  await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
  await page.getByRole("button", { name: "Run controls", exact: true }).click();
  const before = await lab.read(), ownedReply = await page.request.get(lab.root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const self = operatingWorkstationsSchema.parse(await ownedReply.json()).workstations.find(row => row.mode === "lobby")!;
  expect(self.workstationId).not.toBe(peer.workstationId);
  await chooseOwned(page, "Delivery test workstation", `Gate desk · ${peer.workstationId.slice(0, 8)}`);
  async function stream(workstationId: string, after: number, marker: string) {
    return page.evaluate(async ({ url, marker }) => {
      const controller = new AbortController(), response = await fetch(url, { credentials: "include", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
      if (!response.ok || !response.body) throw Error(`Stream returned ${response.status}`);
      const reader = response.body.getReader(), decoder = new TextDecoder(); let text = "";
      try {
        while (!text.includes(marker)) {
          const part = await reader.read();
          if (part.done) throw Error("Stream closed before its actual diagnostic.");
          text += decoder.decode(part.value, { stream: true });
        }
        return { status: response.status, text };
      } finally { controller.abort(); await reader.cancel().catch(() => undefined); }
    }, { url: lab.root + `/events?after=${after}&workstationId=${workstationId}`, marker });
  }
  await lab.dialog.getByRole("button", { name: "Delay live delivery 5 seconds", exact: true }).click();
  await expect(lab.dialog.getByRole("button", { name: "Delay live delivery 5 seconds", exact: true })).toBeEnabled();
  const delayed = await stream(peer.workstationId, (await lab.read()).cursor.sequence, '"delayMs":5000');
  expect(delayed.text).toContain("event: delivery.status");
  await lab.dialog.getByRole("button", { name: "Restore normal delivery", exact: true }).click();
  await expect(lab.dialog.getByRole("button", { name: "Restore normal delivery", exact: true })).toBeEnabled();
  const restored = await stream(peer.workstationId, (await lab.read()).cursor.sequence, '"delayMs":0');
  expect(restored.text).toContain("event: delivery.status");
  expect(lab.submitted.slice(0, 2)).toMatchObject([
    { command: "delayLiveDelivery", workstationId: self.workstationId, payload: { workstationId: peer.workstationId, delayMs: 5000 } },
    { command: "delayLiveDelivery", workstationId: self.workstationId, payload: { workstationId: peer.workstationId, delayMs: 0 } },
  ]);
  await chooseOwned(page, "Delivery test workstation", `Lobby desk · ${self.workstationId.slice(0, 8)}`);
  const failedReplies: { operationId: string; failure: string | null; status: number | null }[] = [];
  page.on("requestfailed", request => {
    if (new URL(request.url()).pathname !== lab.root + "/commands") return;
    const envelope = commandEnvelopeSchema.parse(request.postDataJSON());
    void request.response().then(response => failedReplies.push({ operationId: envelope.operationId, failure: request.failure()?.errorText ?? null, status: response?.status() ?? null }));
  });
  await lab.dialog.getByRole("button", { name: "Lose next successful reply", exact: true }).click();
  await expect(lab.dialog.getByRole("button", { name: "Lose next successful reply", exact: true })).toBeEnabled();
  expect(before.clock.speed).not.toBe(8);
  await chooseOwned(page, "Speed", "8×");
  await expect.poll(() => failedReplies.length).toBe(1);
  await expect(lab.dialog.getByRole("combobox", { name: "Speed", exact: true })).toBeEnabled();
  const speed = lab.submitted.find(row => row.command === "setSpeed")!;
  expect(failedReplies[0]).toMatchObject({ operationId: speed.operationId, status: 200, failure: expect.any(String) });
  const recovered = await lab.original(speed);
  expect((await lab.read()).clock.speed).toBe(8);
  expect(lab.submitted.filter(row => row.command === "setSpeed")).toHaveLength(1);
  await lab.dialog.getByRole("button", { name: "Exercise history recovery", exact: true }).click();
  await expect(lab.dialog.getByRole("button", { name: "Exercise history recovery", exact: true })).toBeEnabled();
  const history = await stream(self.workstationId, 0, "event: resync.required");
  expect(history.text).toContain(before.runId);
  const originals = [];
  for (const envelope of lab.submitted) originals.push(await lab.original(envelope));
  expect(lab.submitted.map(row => row.command)).toEqual(["delayLiveDelivery", "delayLiveDelivery", "loseNextReply", "setSpeed", "expireHistory"]);
  expect(lab.submitted[2]).toMatchObject({ payload: { workstationId: self.workstationId } });
  expect(lab.submitted[4]).toMatchObject({ expected: {}, payload: {} });
  const after = await lab.read(); expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.flights).toEqual(before.state.flights);
  expect(lab.legacy).toEqual([]);
  await info.attach("native-ui-delivery-and-original-recovery", { body: JSON.stringify({ before, self, peer, submitted: lab.submitted, delayed, restored, failedReplies, recovered, history, originals, after }), contentType: "application/json" });
});

test("Native Lab downloads the exact redacted experiment with retained attribution and suppresses a departed export reply", async ({ page }, info) => {
  const lab = await openLab(page, info);
  const configuration = JSON.parse(await readFile(lab.fixture.configurationPath, "utf8"));
  await writeFile(lab.fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { available: true, enabled: true } }));
  const namingPath = `/api/v1/app/operations/platform/workspaces/${lab.fixture.workspace.id}/client-naming`;
  const namingGrant = await page.request.post(`/api/v1/app/operations/platform/workspaces/${lab.fixture.workspace.id}/grants`, { headers: lab.fixture.headers,
    data: { actorId: lab.fixture.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD"] } });
  expect(namingGrant.status()).toBe(201);
  await page.goto(`/app/workspaces/${lab.fixture.workspace.id}/client-naming`);
  const code = await registerNativePortable(page, "Synthetic Lab export desk");
  await associateNativeProfile(page);
  const privateReferenceReply = await page.request.get(namingPath + "/browser-reference"); expect(privateReferenceReply.status()).toBe(200);
  const privateReference = await privateReferenceReply.json();
  await page.goto(`/app/workspaces/${lab.fixture.workspace.id}/lab?runId=${lab.fixture.run.runId}`);
  await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
  await page.getByRole("button", { name: "Run controls", exact: true }).click();
  const before = await lab.read();
  expect(before.clock.speed).not.toBe(8);
  await chooseOwned(page, "Speed", "8×");
  await expect(lab.dialog.getByRole("combobox", { name: "Speed", exact: true })).toBeEnabled();
  await lab.dialog.getByRole("button", { name: "Step next activity", exact: true }).click();
  await expect(lab.dialog.getByRole("button", { name: "Step next activity", exact: true })).toBeEnabled();
  expect(lab.submitted.map(row => row.command)).toEqual(["setSpeed", "step"]);
  const originals = [];
  for (const envelope of lab.submitted) originals.push(await lab.original(envelope));
  expect(originals.every(row => row.clientAttribution !== null)).toBe(true);
  const final = await lab.read(), downloads: import("@playwright/test").Download[] = [];
  page.on("download", download => downloads.push(download));
  const responsePending = page.waitForResponse(reply => new URL(reply.url()).pathname === lab.root + "/export");
  const downloaded = page.waitForEvent("download");
  await lab.dialog.getByRole("button", { name: "Download experiment", exact: true }).click();
  const response = await responsePending; expect(response.status()).toBe(200);
  const download = await downloaded; expect(download.suggestedFilename()).toBe("airline-run-export.json");
  const downloadPath = info.outputPath("actual-native-experiment.json"); await download.saveAs(downloadPath);
  const bytes = await readFile(downloadPath, "utf8"), exported = JSON.parse(bytes);
  expect(exported).toEqual(await response.json());
  expect(exported).toMatchObject({ schemaVersion: 1, runId: before.runId, versions: before.state.versions, initialState: lab.fixture.run.state, finalSnapshot: final });
  const submittedIds = new Set(lab.submitted.map(row => row.operationId));
  expect(exported.commands.filter((row: { input: { operationId: string } }) => submittedIds.has(row.input.operationId))).toHaveLength(2);
  const background = exported.commands.filter((row: { input: { operationId: string } }) => !submittedIds.has(row.input.operationId));
  expect(background).toHaveLength(1);
  expect(background[0]).toMatchObject({ input: { command: "checkIn", workstationId: "simulator" }, outcome: { outcome: { status: "committed" }, simulationTime: final.clock.simulationTime } });
  expect(final.state.passengerLegs.find(row => row.id === background[0].input.payload.passengerLegId)).toMatchObject({ accepted: true });
  for (const original of originals) {
    const retained = exported.commands.find((row: { input: { operationId: string } }) => row.input.operationId === original.envelope.operationId);
    expect(retained.input).toEqual(original.envelope); expect(retained.outcome).toEqual(original.receipt);
    const attribution = clientAttributionSchema.parse(original.clientAttribution);
    expect(retained.clientAttribution).toEqual(attribution);
    expect(retained.clientAttribution).toMatchObject({ code, friendlyLabel: "Synthetic Lab export desk" });
  }
  expect(originals[1].receipt.outcome.details).toMatchObject({ target: final.clock.simulationTime, beats: [{ status: "executed" }] });
  expect(exported.clockControls).toEqual([]);
  expect(Array.isArray(exported.pendingWork)).toBe(true);
  const cookies = await page.context().cookies();
  for (const cookie of cookies) expect(bytes).not.toContain(cookie.value);
  for (const key of ["captureReference", "browserReferenceId", "csrfToken", "credentialReference", "session_token"]) expect(bytes).not.toContain(`"${key}"`);
  expect(bytes).not.toContain(privateReference.browserReferenceId);
  let release!: () => void, reached!: () => void, finished!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; }), held = new Promise<void>(resolve => { reached = resolve; }), delivery = new Promise<void>(resolve => { finished = resolve; });
  const match = (url: URL) => url.pathname === lab.root + "/export";
  const handler = async (route: import("@playwright/test").Route) => {
    try { const reply = await route.fetch({ maxRedirects: 0, maxRetries: 0 }); expect(reply.status()).toBe(200); reached(); await barrier; await route.fulfill({ response: reply }).catch(() => undefined); }
    finally { finished(); }
  };
  await page.route(match, handler, { times: 1 });
  try {
    await lab.dialog.getByRole("button", { name: "Download experiment", exact: true }).click(); await held;
    const departedRequest = page.waitForEvent("requestfailed", { predicate: request => new URL(request.url()).pathname === lab.root + "/export" });
    await page.keyboard.press("Escape"); await page.getByRole("link", { name: "Lobby", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Find a passenger", exact: true, level: 1 })).toBeVisible();
    expect((await departedRequest).failure()?.errorText).toBe("net::ERR_ABORTED");
    release(); await delivery;
    expect(downloads).toHaveLength(1); expect(await lab.read()).toEqual(final);
  } finally { release(); await delivery; await page.unroute(match, handler); }
  expect(lab.submitted).toHaveLength(2); expect(lab.legacy).toEqual([]);
  await info.attach("actual-native-redacted-experiment", { path: downloadPath, contentType: "application/json" });
  await info.attach("native-ui-experiment-effects", { body: JSON.stringify({ before, originals, final, background, exactDownload: true, credentialsAndPrivateAssociationRedacted: true, departedHeldReplyDownloaded: false, manualCommandCount: 2, backgroundCommandCount: 1 }), contentType: "application/json" });
});
