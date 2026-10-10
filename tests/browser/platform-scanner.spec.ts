import { test, expect, type WebSocketRoute } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { issuedPassSchema, scannerHistorySchema, scannerRecoveryReplySchema, scannerRosterSchema, scannerScanFrameSchema, scannerStateSchema, type ScannerScanFrame } from "@airline/contracts/scanner";
import { nativeOperating } from "./support/product-home";
import { flightId, openBoarding, readerFixture } from "./support/product-scanner";
import { decodePdf417 } from "../support/pdf417-decoder";

test("P16-01 Native pairing opens a separate paused reader document with its exact complete roster and frozen issuance", async ({ page }, info) => {
  const setup = await readerFixture(page), legacy: string[] = [];
  const opened = page.waitForEvent("popup");
  await page.evaluate(url => { window.open(url, "_blank"); }, setup.url);
  const reader = await opened;
  reader.on("request", request => { const path = new URL(request.url()).pathname; if (/^\/api\/v1\/(session|runs)\b/.test(path)) legacy.push(path); });
  try {
    await expect(reader.getByRole("heading", { level: 1, name: "Gate reader emulator", exact: true })).toBeVisible();
    await expect(reader.getByRole("navigation", { name: "Applications", exact: true })).toHaveCount(0);
    await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText(setup.launch.pairing.readerId);
    await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Paused");
    const rosterReply = await page.request.get(setup.root + `/scanner/pairings/${setup.launch.pairing.id}/roster`); expect(rosterReply.status()).toBe(200);
    const roster = scannerRosterSchema.parse(await rosterReply.json());
    expect(roster.pairing.id).toBe(setup.launch.pairing.id);
    const table = reader.getByRole("table", { name: "Paired flight roster", exact: true });
    await expect(table.getByRole("row")).toHaveCount(roster.passengers.length + 1);
    await expect(table).toContainText("No pass issued");
    const selected = roster.passengers.find(row => row.currentIssuedReference && !row.boarded && !row.holdReason)!;
    expect(selected).toBeTruthy();
    const loading = reader.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + `/scanner/pairings/${setup.launch.pairing.id}/passes/${selected.passengerLegId}`);
    await table.getByRole("button", { name: `Load pass for ${selected.passengerName}, seat ${selected.seat ?? "unassigned"}`, exact: true }).click();
    const passReply = await loading; expect(passReply.status()).toBe(200); const pass = await passReply.json();
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(pass.issuedReference);
    await expect(reader.getByLabel("Loaded seat", { exact: true })).toHaveText(pass.seat);
    await reader.getByText("Loaded decoded payload", { exact: true }).click();
    await expect(reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(pass.rawPayload);
    await expect(reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveAttribute("src", pass.barcode.dataUrl);
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    const stateReply = await page.request.get(setup.root + `/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(stateReply.status()).toBe(200);
    const state = scannerStateSchema.parse(await stateReply.json()); expect(state).toMatchObject({ armed: false, gateOnline: true, emulatorOnline: true, canScan: false });
    expect((await setup.snapshot()).state.passengerLegs.filter(row => row.boarded)).toHaveLength(0);
    expect(legacy).toEqual([]);
    await info.attach("native-reader-document-and-issuance", { body: JSON.stringify({ pairing: setup.launch.pairing, roster, pass, state, legacy }), contentType: "application/json" });
  } finally { await reader.close(); setup.socket.close(); }
});

test("P16-02 Native deliberate scans retain frozen pass bytes, reject the superseded issuance and board once from their own exact receipt", async ({ page }, info) => {
  const setup = await readerFixture(page);
  await openBoarding(setup);
  const opened = page.waitForEvent("popup");
  await page.evaluate(url => { window.open(url, "_blank"); }, setup.url);
  const reader = await opened, frames: ScannerScanFrame[] = [];
  reader.on("websocket", socket => socket.on("framesent", frame => {
    const input = JSON.parse(String(frame.payload));
    if (input.type === "scan") frames.push(scannerScanFrameSchema.parse(input));
  }));
  try {
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true })).toBeVisible();
    await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected");
    const rosterReply = await page.request.get(setup.root + `/scanner/pairings/${setup.launch.pairing.id}/roster`); expect(rosterReply.status()).toBe(200);
    const roster = scannerRosterSchema.parse(await rosterReply.json()), before = await setup.snapshot();
    const selected = roster.passengers.find(row => {
      const seat = before.state.seats.find(seat => seat.flightLegId === flightId && seat.label === row.seat);
      return row.currentIssuedReference && !row.boarded && !row.holdReason && seat && before.state.seats.some(free => free.flightLegId === flightId && free.cabin === seat.cabin && !free.passengerLegId);
    })!;
    expect(selected).toBeTruthy();
    const passPath = setup.root + `/scanner/pairings/${setup.launch.pairing.id}/passes/${selected.passengerLegId}`;
    const firstReply = reader.waitForResponse(reply => new URL(reply.url()).pathname === passPath);
    await reader.getByRole("button", { name: `Load pass for ${selected.passengerName}, seat ${selected.seat}`, exact: true }).click();
    const firstResponse = await firstReply; expect(firstResponse.status()).toBe(200);
    const first = issuedPassSchema.parse(await firstResponse.json());
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(first.issuedReference);
    await reader.getByText("Loaded decoded payload", { exact: true }).click();
    await expect(reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(first.rawPayload);
    expect(new TextDecoder().decode(await decodePdf417(Buffer.from(first.barcode!.dataUrl.split(",")[1]!, "base64")))).toBe(first.rawPayload);
    const leg = before.state.passengerLegs.find(row => row.id === selected.passengerLegId)!, oldSeat = before.state.seats.find(row => row.flightLegId === flightId && row.label === leg.seat)!;
    const free = before.state.seats.find(row => row.flightLegId === flightId && row.cabin === oldSeat.cabin && !row.passengerLegId)!;
    await setup.command("assignSeat", { passengerLegId: leg.id, seat: free.label }, { passengerLegRevision: leg.revision, targetSeatRevision: free.revision });
    await expect(reader.getByText("Newer pass available", { exact: true })).toBeVisible();
    await expect(reader.getByLabel("Loaded seat", { exact: true })).toHaveText(first.seat);
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(first.issuedReference);
    await expect(reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(first.rawPayload);
    await expect(reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveAttribute("src", first.barcode!.dataUrl);
    await expect(reader.getByText(`Live status · Accepted · Not boarded · seat ${free.label}`, { exact: true })).toBeVisible();
    const pausedReply = await page.request.get(setup.root + `/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(pausedReply.status()).toBe(200);
    const paused = scannerStateSchema.parse(await pausedReply.json());
    const armReply = await page.request.post(setup.root + "/scanner/arm", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, pairingId: setup.launch.pairing.id, armVersion: paused.armVersion } }); expect(armReply.status()).toBe(200);
    const armed = scannerStateSchema.parse(await armReply.json()); expect(armed.canScan).toBe(true);
    const result = reader.getByRole("status", { name: "Scanner result", exact: true });
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(result).toContainText("DOCUMENT_OUTDATED");
    await expect.poll(() => frames.length).toBe(1);
    expect(frames[0]).toEqual({ type: "scan", scanId: expect.stringMatching(/^[0-9a-f-]{36}$/), armId: armed.armId, rawPayload: first.rawPayload });
    await expect(result).toHaveAttribute("data-scan-id", frames[0]!.scanId);
    expect((await setup.snapshot()).state.passengerLegs.find(row => row.id === leg.id)!.boarded).toBe(false);
    const latestReply = reader.waitForResponse(reply => new URL(reply.url()).pathname === passPath);
    await reader.getByRole("button", { name: "Load latest", exact: true }).click();
    const latestResponse = await latestReply; expect(latestResponse.status()).toBe(200);
    const latest = issuedPassSchema.parse(await latestResponse.json());
    expect(latest.issuedReference).not.toBe(first.issuedReference); expect(latest.rawPayload).not.toBe(first.rawPayload);
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(latest.issuedReference);
    await expect(reader.getByLabel("Loaded seat", { exact: true })).toHaveText(free.label);
    await expect(reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(latest.rawPayload);
    expect(new TextDecoder().decode(await decodePdf417(Buffer.from(latest.barcode!.dataUrl.split(",")[1]!, "base64")))).toBe(latest.rawPayload);
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(result).toContainText("Boarded");
    await expect.poll(() => frames.length).toBe(2);
    expect(frames[1]).toEqual({ type: "scan", scanId: expect.stringMatching(/^[0-9a-f-]{36}$/), armId: armed.armId, rawPayload: latest.rawPayload });
    expect(frames[1]!.scanId).not.toBe(frames[0]!.scanId);
    await expect(result).toHaveAttribute("data-scan-id", frames[1]!.scanId);
    const historyReply = await page.request.get(setup.root + `/scanner/pairings/${setup.launch.pairing.id}/history`); expect(historyReply.status()).toBe(200);
    const history = scannerHistorySchema.parse(await historyReply.json()); expect(history.current).toHaveLength(2);
    const rejected = history.current.find(row => row.scanId === frames[0]!.scanId)!, boarded = history.current.find(row => row.scanId === frames[1]!.scanId)!;
    expect(rejected).toMatchObject({ status: "rejected", rawPayload: first.rawPayload, error: { code: "DOCUMENT_OUTDATED" }, receipt: { command: "boardPassenger", outcome: { status: "rejected", code: "DOCUMENT_OUTDATED" } } });
    const rejectedOriginalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${rejected.operationId}`); expect(rejectedOriginalReply.status()).toBe(200);
    const rejectedOriginal = await rejectedOriginalReply.json(); expect(rejectedOriginal.receipt).toEqual(rejected.receipt);
    expect(boarded).toMatchObject({ status: "boarded", rawPayload: latest.rawPayload, armId: armed.armId, pairingId: setup.launch.pairing.id, readerId: setup.grant.readerId, issuedPass: { issuedReference: latest.issuedReference }, receipt: { outcome: { status: "committed" } } });
    await expect(result).toHaveAttribute("data-operation-id", boarded.operationId!);
    const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${boarded.operationId}`); expect(originalReply.status()).toBe(200);
    const original = await originalReply.json(); expect(original.receipt).toEqual(boarded.receipt);
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1);
    expect(after.state.audit.filter(row => row.command === "boardPassenger" && row.operationId === boarded.operationId)).toHaveLength(1);
    const presentation = { pairingId: setup.launch.pairing.id, scanId: frames[1]!.scanId, armId: frames[1]!.armId, rawPayload: frames[1]!.rawPayload };
    const recoveryReply = await page.request.post(setup.root + "/scanner/recover", { headers: setup.fixture.headers, data: presentation }); expect(recoveryReply.status()).toBe(200);
    const recovery = scannerRecoveryReplySchema.parse(await recoveryReply.json()); expect(recovery).toEqual({ admission: "admitted", scan: boarded });
    expect((await setup.snapshot()).state).toEqual(after.state); expect(frames).toHaveLength(2);
    await info.attach("native-deliberate-scans-and-exact-effects", { body: JSON.stringify({ pairing: setup.launch.pairing, first, latest, frames, armed, history, rejectedOriginal, original, recovery, before, after }), contentType: "application/json" });
    await reader.screenshot({ path: info.outputPath("actual-native-reader.png"), fullPage: true });
  } finally { await reader.close(); setup.socket.close(); }
});

test("P16-03 Native Gate withdrawal retires a held pass projection while authorized exact Original history remains recoverable", async ({ page }, info) => {
  const setup = await readerFixture(page); await openBoarding(setup);
  const opened = page.waitForEvent("popup"); await page.evaluate(url => { window.open(url, "_blank"); }, setup.url);
  const reader = await opened, frames: ScannerScanFrame[] = [];
  reader.on("websocket", socket => socket.on("framesent", frame => { const input = JSON.parse(String(frame.payload)); if (input.type === "scan") frames.push(scannerScanFrameSchema.parse(input)); }));
  const release = Promise.withResolvers<void>(), entered = Promise.withResolvers<{ status: number; body: ReturnType<typeof issuedPassSchema.parse> }>(), finished = Promise.withResolvers<void>();
  let released = false;
  try {
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true })).toBeVisible();
    await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected");
    const rosterReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/roster`); expect(rosterReply.status()).toBe(200);
    const roster = scannerRosterSchema.parse(await rosterReply.json()), candidates = roster.passengers.filter(row => row.currentIssuedReference && !row.boarded && !row.holdReason);
    expect(candidates.length).toBeGreaterThan(1); const first = candidates[0]!, second = candidates[1]!;
    await reader.getByRole("button", { name: `Load pass for ${first.passengerName}, seat ${first.seat}`, exact: true }).click();
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(first.currentIssuedReference!);
    const before = await setup.snapshot(), pausedReply = await page.request.get(`${setup.root}/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(pausedReply.status()).toBe(200);
    const paused = scannerStateSchema.parse(await pausedReply.json());
    const arm = await page.request.post(setup.root + "/scanner/arm", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, pairingId: setup.launch.pairing.id, armVersion: paused.armVersion } }); expect(arm.status()).toBe(200);
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Boarded"); await expect.poll(() => frames.length).toBe(1);
    const historyReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(historyReply.status()).toBe(200);
    const known = scannerHistorySchema.parse(await historyReply.json()).current.find(row => row.scanId === frames[0]!.scanId)!; expect(known.status).toBe("boarded");
    const original = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${known.operationId}`); expect(original.status()).toBe(200); const exactOriginal = await original.json(); expect(exactOriginal.receipt).toEqual(known.receipt);
    const path = `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${second.passengerLegId}`;
    await reader.route(url => url.pathname === path, async route => {
      const response = await route.fetch(); entered.resolve({ status: response.status(), body: issuedPassSchema.parse(await response.json()) }); await release.promise;
      try { await route.fulfill({ response }); released = true; } catch { /* The retired projection may abort this old request. */ } finally { finished.resolve(); }
    });
    await reader.getByRole("button", { name: `Load pass for ${second.passengerName}, seat ${second.seat}`, exact: true }).click();
    const held = await entered.promise; expect(held.status).toBe(200); expect(held.body.issuedReference).toBe(second.currentIssuedReference);
    const configuration = JSON.parse(await readFile(setup.fixture.configurationPath, "utf8")); await writeFile(setup.fixture.configurationPath, JSON.stringify({ ...configuration, gate: { available: true, enabled: false } }));
    const denied = await page.request.get(`${setup.root}/scanner/state?pairingId=${setup.launch.pairing.id}`); expect(denied.status()).toBe(404); expect(await denied.json()).toMatchObject({ error: { code: "MODULE_WITHDRAWN" } });
    const revalidation = reader.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/app/bootstrap");
    await reader.evaluate(() => window.dispatchEvent(new Event("focus")));
    const admission = await revalidation; expect(admission.status()).toBe(200); const refreshed = await admission.json();
    expect(refreshed.workspaces.find((workspace: { id: string }) => workspace.id === setup.fixture.workspace.id).modules.find((module: { id: string }) => module.id === "gate").status).toBe("withdrawn");
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0);
    await expect(reader.getByRole("table", { name: "Paired flight roster", exact: true }).getByRole("row")).toHaveCount(1);
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    release.resolve(); await finished.promise;
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0);
    const row = reader.getByRole("region", { name: `Original scan ${known.scanId}`, exact: true }); await expect(row).toContainText("Boarded");
    const recovering = reader.waitForResponse(response => new URL(response.url()).pathname === setup.root + "/scanner/recover" && response.request().method() === "POST");
    await row.getByRole("button", { name: "Recover original scan", exact: true }).click();
    const recovery = await recovering; expect(recovery.status()).toBe(200); const recovered = scannerRecoveryReplySchema.parse(await recovery.json()); expect(recovered).toEqual({ admission: "admitted", scan: known });
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(person => person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.boarded).length + 1);
    expect(after.state.audit.filter(entry => entry.operationId === known.operationId)).toHaveLength(1); expect(frames).toHaveLength(1);
    await info.attach("native-reader-withdrawal-held-projection-and-original", { body: JSON.stringify({ held, released, refreshed, denied: { status: denied.status(), body: await denied.json() }, known, exactOriginal, recoveryRequest: recovery.request().postDataJSON(), recovered, before, after, frames }), contentType: "application/json" });
  } finally { release.resolve(); await reader.close(); setup.socket.close(); }
});

test("P16-05 Native signout clears protected reader data and a successful held pass reply while retaining only the exact safe Original pointer", async ({ page }, info) => {
  const setup = await readerFixture(page); await openBoarding(setup);
  const opened = page.waitForEvent("popup"); await page.evaluate(url => { window.open(url, "_blank"); }, setup.url); const reader = await opened, frames: ScannerScanFrame[] = [];
  reader.on("websocket", socket => socket.on("framesent", frame => { const input = JSON.parse(String(frame.payload)); if (input.type === "scan") frames.push(scannerScanFrameSchema.parse(input)); }));
  const release = Promise.withResolvers<void>(), entered = Promise.withResolvers<ReturnType<typeof issuedPassSchema.parse>>(), finished = Promise.withResolvers<void>();
  try {
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true })).toBeVisible(); await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected");
    const rosterReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/roster`); expect(rosterReply.status()).toBe(200); const candidates = scannerRosterSchema.parse(await rosterReply.json()).passengers.filter(row => row.currentIssuedReference && !row.boarded && !row.holdReason); expect(candidates.length).toBeGreaterThan(1); const first = candidates[0]!, second = candidates[1]!;
    await reader.getByRole("button", { name: `Load pass for ${first.passengerName}, seat ${first.seat}`, exact: true }).click(); await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(first.currentIssuedReference!);
    const pausedReply = await page.request.get(`${setup.root}/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(pausedReply.status()).toBe(200); const paused = scannerStateSchema.parse(await pausedReply.json());
    const armedReply = await page.request.post(setup.root + "/scanner/arm", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, pairingId: setup.launch.pairing.id, armVersion: paused.armVersion } }); expect(armedReply.status()).toBe(200);
    const hiddenReply = await page.request.post(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/faults`, { headers: setup.fixture.headers, data: { fault: "lost-reply" } }); expect(hiddenReply.status()).toBe(200);
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click(); await expect(reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Outcome unknown"); await expect.poll(() => frames.length).toBe(1);
    const before = await setup.snapshot(), path = `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${second.passengerLegId}`;
    await reader.route(url => url.pathname === path, async route => {
      const response = await route.fetch(); expect(response.status()).toBe(200); entered.resolve(issuedPassSchema.parse(await response.json())); await release.promise;
      try { await route.fulfill({ response }); } catch { /* The now-expired read is aborted instead of installed. */ } finally { finished.resolve(); }
    });
    await reader.getByRole("button", { name: `Load pass for ${second.passengerName}, seat ${second.seat}`, exact: true }).click(); const held = await entered.promise; expect(held.issuedReference).toBe(second.currentIssuedReference);
    const revalidation = reader.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/app/bootstrap" && response.status() === 401);
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    const denied = await page.request.get("/api/v1/app/bootstrap"); expect(denied.status()).toBe(401);
    await reader.evaluate(() => window.dispatchEvent(new Event("focus"))); expect((await revalidation).status()).toBe(401);
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveCount(0);
    await expect(reader.getByRole("table", { name: "Paired flight roster", exact: true }).getByRole("row")).toHaveCount(1); await expect(reader.getByRole("region", { name: "Scanner history", exact: true })).toHaveCount(0); await expect(reader.getByRole("status", { name: "Scanner result", exact: true })).toHaveCount(0); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    const retained = await reader.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("airline-native-reader-original-v1:")).map(([key, value]) => ({ key, value: JSON.parse(value) })));
    expect(retained).toHaveLength(1); expect(retained[0]!.value).toEqual({ version: 1, pointer: { pairingId: setup.launch.pairing.id, scanId: frames[0]!.scanId, armId: frames[0]!.armId } });
    release.resolve(); await finished.promise; await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(reader.getByRole("table", { name: "Paired flight roster", exact: true }).getByRole("row")).toHaveCount(1);
    const historyReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect([401, 403]).toContain(historyReply.status()); expect(await historyReply.json()).not.toHaveProperty("current"); expect(frames).toHaveLength(1);
    await info.attach("native-signout-held-pass-and-safe-original-pointer", { body: JSON.stringify({ held, deniedStatus: denied.status(), retained, frames, committedBeforeSignout: before, historyDeniedStatus: historyReply.status() }), contentType: "application/json" });
  } finally { release.resolve(); await reader.close(); setup.socket.close(); }
});

test("P16-04 Native reader disconnect immediately fences new input while a fresh disconnected state read is held and valid reconnect never queues that input", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await readerFixture(page); await openBoarding(setup);
  let emulator: WebSocketRoute | undefined, server: WebSocketRoute | undefined, disconnected = false;
  const frames: ScannerScanFrame[] = [], release = Promise.withResolvers<void>(), entered = Promise.withResolvers<ReturnType<typeof scannerStateSchema.parse>>(), peerClosed = Promise.withResolvers<{ code: number | undefined; reason: string | undefined }>();
  await page.context().routeWebSocket(url => url.pathname === setup.root + "/scanner/socket" && url.searchParams.get("role") === "emulator", route => {
    if (disconnected) { void route.close({ code: 4000, reason: "Deliberate disconnected reader boundary" }); return; }
    emulator = route; server = route.connectToServer(); const peer = server;
    peer.onMessage(message => route.send(message));
    peer.onClose((code, reason) => { peerClosed.resolve({ code, reason }); void route.close({ code: code ?? 4000, reason }); });
    route.onMessage(message => { frames.push(scannerScanFrameSchema.parse(JSON.parse(String(message)))); peer.send(message); });
  });
  const opened = page.waitForEvent("popup"); await page.evaluate(url => { window.open(url, "_blank"); }, setup.url); const reader = await opened;
  try {
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true })).toBeVisible();
    await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected");
    const rosterReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/roster`); expect(rosterReply.status()).toBe(200);
    const selected = scannerRosterSchema.parse(await rosterReply.json()).passengers.find(row => row.currentIssuedReference && !row.boarded && !row.holdReason)!; expect(selected).toBeTruthy();
    const loading = reader.waitForResponse(response => new URL(response.url()).pathname === `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${selected.passengerLegId}`);
    await reader.getByRole("button", { name: `Load pass for ${selected.passengerName}, seat ${selected.seat}`, exact: true }).click(); const loadedReply = await loading; expect(loadedReply.status()).toBe(200); const pass = issuedPassSchema.parse(await loadedReply.json());
    const stateReply = await page.request.get(`${setup.root}/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(stateReply.status()).toBe(200); const paused = scannerStateSchema.parse(await stateReply.json());
    const armedReply = await page.request.post(setup.root + "/scanner/arm", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, pairingId: setup.launch.pairing.id, armVersion: paused.armVersion } }); expect(armedReply.status()).toBe(200); const armed = scannerStateSchema.parse(await armedReply.json()); expect(armed.canScan).toBe(true);
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    const before = await setup.snapshot(), retainedBefore = await reader.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("airline-native-reader-original-v1:")));
    await reader.route(url => url.pathname === setup.root + "/scanner/state", async route => {
      let response = await route.fetch(); expect(response.status()).toBe(200);
      // Closing the browser proxy is not the service's peer-close boundary.
      // Hold an actual fresh reply only after public state witnesses that close.
      await expect.poll(async () => {
        const state = scannerStateSchema.parse(await response.json());
        if (!state.emulatorOnline) return state.emulatorOnline;
        response = await route.fetch(); expect(response.status()).toBe(200); return scannerStateSchema.parse(await response.json()).emulatorOnline;
      }).toBe(false);
      entered.resolve(scannerStateSchema.parse(await response.json())); await release.promise;
      try { await route.fulfill({ response }); } catch { /* The document may close a held read during teardown. */ }
    });
    expect(emulator).toBeTruthy(); expect(server).toBeTruthy(); disconnected = true;
    // Playwright's server relay uses native WebSocket.close, whose explicit
    // application code is 4000. Wait for its real peer-close event as well.
    await server!.close({ code: 4000, reason: "Deliberate disconnected reader boundary" }); const closedPeer = await peerClosed.promise;
    expect(closedPeer.code).toBe(4000); await emulator!.close({ code: 4000, reason: "Deliberate disconnected reader boundary" });
    const fresh = await entered.promise; expect(fresh).toMatchObject({ armed: true, armId: armed.armId, canScan: false, emulatorOnline: false });
    await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Reconnecting");
    const scan = reader.getByRole("button", { name: "Scan loaded pass", exact: true }); await expect(scan).toBeDisabled();
    await scan.focus(); await reader.keyboard.press("Enter");
    expect(frames).toEqual([]); await expect(reader.getByRole("status", { name: "Scanner result", exact: true })).toHaveCount(0);
    expect(await reader.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("airline-native-reader-original-v1:")))).toEqual(retainedBefore);
    release.resolve(); await reader.unrouteAll({ behavior: "wait" }); disconnected = false;
    await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected");
    await expect(scan).toBeEnabled(); await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(pass.issuedReference);
    const historyReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(historyReply.status()).toBe(200); const history = scannerHistorySchema.parse(await historyReply.json()); expect(history.current).toEqual([]);
    const after = await setup.snapshot(); expect(after.state).toEqual(before.state); expect(frames).toEqual([]);
    await info.attach("native-disconnected-reader-no-offline-intent-or-effect", { body: JSON.stringify({ closedPeer, armed, fresh, pass, frames, retainedBefore, history, before, after }), contentType: "application/json" });
  } finally { release.resolve(); await reader.close(); setup.socket.close(); }
});
