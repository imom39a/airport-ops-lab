import { test, expect, type Page, type WebSocketRoute } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { scannerHistorySchema, scannerRecoveryReplySchema, scannerRosterSchema, scannerStateSchema, issuedPassSchema, scannerServerFrameSchema, scannerPairingReplySchema, scannerScanFrameSchema, type ScannerScanFrame } from "@airline/contracts/scanner";
import { nativeOperating, currentNativeRun, chooseOwned, nativeHomeFixture } from "./support/product-home";
import { receiptSchema, commandEnvelopeSchema, operatingWorkstationsSchema, originalRunResultSchema, runJoinSchema, snapshotSchema, demoBootstrapSchema, demoModuleAdmissionSchema, productBootstrapSchema } from "@airline/contracts";
import { randomUUID } from "node:crypto";
import { decodePdf417 } from "../support/pdf417-decoder";
import { joinNativeReader, loadNativeIssuedPass, nativePairedReader, openNativeReader, nativeReaderLobby, openNativeLab, readyNativeGate, openReaderSetup , visibleBoardingFeedback } from "./support/native-reader-ui";
import { nameNativeReader, shareNativeReaderName } from "./support/native-reader-naming";

test("P16-07 Native independent Gate readers retain separate pause and unknown slots while shared boarding never invents another reader result", async ({ page, browser }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  let sharedName!: Awaited<ReturnType<typeof nameNativeReader>>;
  const setup = await nativePairedReader(page, "normal", undefined, async run => { sharedName = await nameNativeReader(page, run, "Shared independent Gate client"); }), peer = await joinNativeReader(page, browser, setup);
  const peerNaming = await peer.context.newPage();
  const peerName = await shareNativeReaderName(peerNaming, setup, sharedName.code, "Shared independent Gate client"); await peerNaming.close();
  expect(peerName.association.profile.id).toBe(sharedName.association.profile.id); expect(peerName.association.associationId).not.toBe(sharedName.association.associationId);
  for (const gate of [page, peer.gate]) await expect(gate.getByLabel("Current client", { exact: true }).locator("code")).toHaveText(sharedName.code);
  try {
    const { selected, pass } = await loadNativeIssuedPass(peer.reader, setup.root, peer.launch.pairing.id);
    const first = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id, selected.passengerLegId); expect(first.pass).toEqual(pass);
    for (const panel of [setup.panel, peer.panel]) await panel.getByRole("button", { name: "Arm reader", exact: true }).click();
    await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    await expect(peer.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    const pause = setup.panel.getByRole("button", { name: "Pause reader", exact: true }); await pause.focus(); await pause.press("Enter");
    await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    await expect(peer.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    const before = await setup.snapshot();
    await peer.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(peer.reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Boarded");
    await expect(peer.gate.getByRole("status", { name: "Latest reader result", exact: true })).toContainText("Boarding completed");
    await expect(setup.reader.getByText(`Live status · Accepted · Boarded · seat ${selected.seat}`, { exact: true })).toBeVisible();
    await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(pass.issuedReference);
    await setup.reader.getByText("Loaded decoded payload", { exact: true }).click(); await expect(setup.reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(pass.rawPayload);
    await expect(setup.reader.getByRole("status", { name: "Scanner result", exact: true })).toHaveCount(0);
    await expect(page.getByRole("status", { name: "Latest reader result", exact: true })).toHaveCount(0); expect(setup.frames).toEqual([]); expect(peer.frames).toHaveLength(1);
    const firstHistoryReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(firstHistoryReply.status()).toBe(200);
    const firstHistory = scannerHistorySchema.parse(await firstHistoryReply.json()); expect(firstHistory.current).toEqual([]);
    const peerHistoryReply = await peer.gate.request.get(`${setup.root}/scanner/pairings/${peer.launch.pairing.id}/history`); expect(peerHistoryReply.status()).toBe(200);
    const peerHistory = scannerHistorySchema.parse(await peerHistoryReply.json()), peerScan = peerHistory.current.find(row => row.scanId === peer.frames[0]!.scanId)!; expect(peerScan).toMatchObject({ status: "boarded", actorId: peer.actorId, receipt: { outcome: { status: "committed" } } });
    const peerOriginalReply = await peer.gate.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${peerScan.operationId}`); expect(peerOriginalReply.status()).toBe(200); const peerOriginal = await peerOriginalReply.json(); expect(peerScan.receipt).toEqual(peerOriginal.receipt);
    const afterPeer = await setup.snapshot(); expect(afterPeer.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1);

    // This reader's unresolved exact original cannot consume another reader's slot.
    const next = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id);
    await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click();
    await setup.reader.getByRole("region", { name: "Facilitator faults", exact: true }).getByRole("button", { name: "Hide next boarding reply", exact: true }).click();
    await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    const unknownFeedback = setup.reader.getByRole("status", { name: "Scanner result", exact: true }); await expect(unknownFeedback).toContainText("Outcome unknown"); await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    await expect.poll(() => setup.frames.length).toBe(1);
    const nextRosterReply = await peer.gate.request.get(`${setup.root}/scanner/pairings/${peer.launch.pairing.id}/roster`); expect(nextRosterReply.status()).toBe(200);
    const third = scannerRosterSchema.parse(await nextRosterReply.json()).passengers.find(row => row.currentIssuedReference && !row.boarded && !row.holdReason && row.passengerLegId !== next.selected.passengerLegId)!; expect(third).toBeTruthy();
    await loadNativeIssuedPass(peer.reader, setup.root, peer.launch.pairing.id, third.passengerLegId);
    await expect(peer.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await peer.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(peer.reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Boarded"); await expect.poll(() => peer.frames.length).toBe(2);
    await expect(unknownFeedback).toHaveAttribute("data-scan-id", setup.frames[0]!.scanId); await expect(unknownFeedback).toContainText("Outcome unknown");
    const stateReply = await peer.gate.request.get(`${setup.root}/scanner/state?pairingId=${peer.launch.pairing.id}`); expect(stateReply.status()).toBe(200); const peerState = scannerStateSchema.parse(await stateReply.json()); expect(peerState).toMatchObject({ armed: true, canScan: true, unresolvedScanId: null });
    const unknownHistoryReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(unknownHistoryReply.status()).toBe(200); const unknown = scannerHistorySchema.parse(await unknownHistoryReply.json()).current.find(row => row.scanId === setup.frames[0]!.scanId)!;
    expect(unknown).toMatchObject({ status: "outcome-unknown", receipt: null, rawPayload: next.pass.rawPayload });
    const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${unknown.operationId}`); expect(originalReply.status()).toBe(200); const original = await originalReply.json(); expect(original.receipt.outcome.status).toBe("committed");
    const recoveryReply = setup.reader.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/scanner/recover"); await setup.reader.getByRole("button", { name: "Recover original presentation", exact: true }).click(); const recoveredReply = await recoveryReply; expect(recoveredReply.status()).toBe(200);
    expect(recoveredReply.request().postDataJSON()).toEqual({ pairingId: unknown.pairingId, scanId: unknown.scanId, armId: unknown.armId, rawPayload: unknown.rawPayload }); const recovered = scannerRecoveryReplySchema.parse(await recoveredReply.json()); expect(recovered.admission).toBe("admitted"); if (recovered.admission !== "admitted") throw Error("The exact first-reader original was durably admitted."); expect(recovered.scan.receipt).toEqual(original.receipt);
    await expect(unknownFeedback).toContainText("Boarded");
    const finalPeerHistoryReply = await peer.gate.request.get(`${setup.root}/scanner/pairings/${peer.launch.pairing.id}/history`); expect(finalPeerHistoryReply.status()).toBe(200); const secondPeerScan = scannerHistorySchema.parse(await finalPeerHistoryReply.json()).current.find(row => row.scanId === peer.frames[1]!.scanId)!;
    expect(secondPeerScan).toMatchObject({ status: "boarded", actorId: peer.actorId, rawPayload: peer.frames[1]!.rawPayload });
    const secondPeerOriginalReply = await peer.gate.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${secondPeerScan.operationId}`); expect(secondPeerOriginalReply.status()).toBe(200); const secondPeerOriginal = await secondPeerOriginalReply.json(); expect(secondPeerScan.receipt).toEqual(secondPeerOriginal.receipt);
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 3);
    const operationIds = [peerScan.operationId, unknown.operationId, secondPeerScan.operationId]; expect(new Set(operationIds).size).toBe(3);
    for (const operationId of operationIds) expect(after.state.audit.filter(row => row.operationId === operationId)).toHaveLength(1);
    expect(setup.frames).toHaveLength(1); expect(peer.frames).toHaveLength(2);
    await info.attach("native-two-reader-pause-unknown-and-exact-effects", { body: JSON.stringify({ firstName: sharedName.safeAssociation, peerName: peerName.safeAssociation, firstPairing: setup.launch.pairing, peerPairing: peer.launch.pairing, pass, peerScan, peerOriginal, firstHistory, next, unknown, original, recovered, secondPeerScan, secondPeerOriginal, operationIds, peerState, firstFrames: setup.frames, peerFrames: peer.frames, before, afterPeer, after }), contentType: "application/json" });
  } finally { await peer.context.close(); await setup.reader.close(); }
});

test("P17-06 Native document and parent Current and Previous histories inspect and recover their exact wrong-flight and external unmatched Originals", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await nativePairedReader(page), before = await setup.snapshot();
  let fresh: Page | undefined;
  try {
    const faults = setup.reader.getByRole("region", { name: "Facilitator faults", exact: true });
    await faults.getByRole("button", { name: "Load wrong-flight pass", exact: true }).click();
    await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toBeVisible();
    await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click();
    await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(setup.reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("WRONG_FLIGHT"); await expect.poll(() => setup.frames.length).toBe(1);
    const firstHistoryReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(firstHistoryReply.status()).toBe(200);
    const wrong = scannerHistorySchema.parse(await firstHistoryReply.json()).current.find(row => row.scanId === setup.frames[0]!.scanId)!; expect(wrong).toMatchObject({ status: "rejected", error: { code: "WRONG_FLIGHT" }, receipt: { outcome: { status: "rejected", code: "WRONG_FLIGHT" } } });
    expect(wrong.issuedPass?.flight.id).not.toBe(wrong.flightLegId);
    const wrongOriginalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${wrong.operationId}`); expect(wrongOriginalReply.status()).toBe(200); const wrongOriginal = await wrongOriginalReply.json(); expect(wrong.receipt).toEqual(wrongOriginal.receipt);
    async function inspect(tab: Page, scan: typeof wrong, group: "Current" | "Previous") {
      if (tab === page) {
        await openReaderSetup(setup.panel);
        const history = tab.locator(`details[aria-label="${group} pairing scans"]`);
        if (!(await history.evaluate(element => element.hasAttribute("open")))) await history.locator(":scope > summary").click();
      }
      const row = tab.getByRole("region", { name: `Original scan ${scan.scanId}`, exact: true });
      await expect(row).toContainText(scan.flightLegId); await expect(row).toContainText(scan.runId); await expect(row).toContainText(scan.readerId); await expect(row).toContainText(scan.pairingId); await expect(row).toContainText(scan.armId);
      await expect(row).toContainText(scan.issuedPass ? `${scan.issuedPass.flight.displayFlight} · ${scan.issuedPass.flight.originDate}` : "No issued pass");
      await expect(row).toContainText(scan.operationId ?? "No boarding request"); await expect(row).toContainText(scan.error!.code);
      await row.getByText("Original decoded payload", { exact: true }).click(); expect(await row.locator("pre").first().textContent()).toBe(scan.rawPayload);
      if (scan.receipt) { await row.getByText("Original boarding receipt", { exact: true }).click(); expect(JSON.parse((await row.locator("pre").nth(1).textContent())!)).toEqual(scan.receipt); }
      const pending = tab.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/scanner/recover");
      await row.getByRole("button", { name: "Recover original scan", exact: true }).click(); const reply = await pending; expect(reply.status()).toBe(200); expect(reply.request().postDataJSON()).toEqual({ pairingId: scan.pairingId, scanId: scan.scanId, armId: scan.armId, rawPayload: scan.rawPayload });
      expect(scannerRecoveryReplySchema.parse(await reply.json())).toEqual({ admission: "admitted", scan });
    }
    await inspect(setup.reader, wrong, "Current"); await inspect(page, wrong, "Current");
    const fixture = JSON.parse(await readFile(new URL("../fixtures/scanner/bcbp-golden.json", import.meta.url), "utf8")), external: string = fixture.external.rawPayload; expect(external.endsWith("UNREGISTERED   ")).toBe(true);
    await setup.reader.route(url => url.pathname === `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/faults`, async route => {
      expect(route.request().postDataJSON()).toEqual({ fault: "malformed-payload" }); const response = await route.fetch(); expect(response.status()).toBe(200); const sample = await response.json(); expect(sample.issuedPass).toBeNull(); await route.fulfill({ response, json: { ...sample, rawPayload: external } });
    }, { times: 1 });
    await faults.getByRole("button", { name: "Load malformed payload", exact: true }).click(); await expect(setup.reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(external);
    await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(setup.reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("UNKNOWN_ISSUED_PASS"); await expect.poll(() => setup.frames.length).toBe(2);
    const historyReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(historyReply.status()).toBe(200); const unmatched = scannerHistorySchema.parse(await historyReply.json()).current.find(row => row.scanId === setup.frames[1]!.scanId)!;
    expect(unmatched).toMatchObject({ status: "rejected", rawPayload: external, issuedPass: null, operationId: null, receipt: null, error: { code: "UNKNOWN_ISSUED_PASS" } });
    const replacement = await openNativeReader(page, setup.panel, setup.root, "Replace emulator", setup.frames); fresh = replacement.reader;
    await expect(fresh.getByRole("region", { name: "Scanner history", exact: true })).toContainText("Previous pairing · 2");
    for (const scan of [wrong, unmatched]) {
      await inspect(fresh, scan, "Previous"); await inspect(page, scan, "Previous");
    }
    const after = await setup.snapshot(); expect(after.state.passengerLegs).toEqual(before.state.passengerLegs); expect(after.state.boardingDocuments).toEqual(before.state.boardingDocuments); expect(setup.frames).toHaveLength(2);
    await info.attach("native-both-tab-current-previous-wrong-unmatched-originals", { body: JSON.stringify({ wrong, wrongOriginal, unmatched, external, replacement: replacement.launch.pairing, frames: setup.frames, before, after }), contentType: "application/json" });
  } finally { await fresh?.close(); await setup.reader.close(); }
});

test("P16-08 Native paired reader keyboard management and exact PDF417 roster coexist with SIM feedback and Stop at all four frozen viewports", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await nativePairedReader(page);
  try {
    const { selected, pass } = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id);
    await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    const before = await setup.snapshot(); await setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click(); await expect(setup.reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Boarded"); await expect(page.getByRole("status", { name: "Latest reader result", exact: true })).toContainText("Boarding completed");
    const document = (await setup.snapshot()).state.boardingDocuments.find(row => row.passengerLegId === selected.passengerLegId)!; expect(document).toBeTruthy();
    const input = page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true }); await input.fill(document.token); await input.press("Enter");
    const feedback = page.getByRole("status", { name: "Latest boarding result", exact: true }); await expect(feedback).toContainText("Already boarded");
    const viewports: { width: number; height: number; inputBottom: number; stopBottom: number; feedbackBottom: number; rosterLeft: number; rosterTop: number }[] = [];
    for (const [width, height] of [[1280, 800], [1024, 800], [390, 844], [320, 700]]) {
      await page.setViewportSize({ width: width!, height: height! }); await setup.reader.setViewportSize({ width: width!, height: height! }); await page.evaluate(() => window.scrollTo(0, 0));
      const inputBox = await input.boundingBox(), stopBox = await page.getByRole("button", { name: "Stop boarding", exact: true }).boundingBox(), feedbackBox = await feedback.boundingBox(); expect(inputBox).toBeTruthy(); expect(stopBox).toBeTruthy(); expect(feedbackBox).toBeTruthy();
      const limit = height! - (width! <= 780 ? 60 : 0); expect(inputBox!.y + inputBox!.height).toBeLessThanOrEqual(limit); expect(stopBox!.y + stopBox!.height).toBeLessThanOrEqual(limit); expect(feedbackBox!.y + feedbackBox!.height).toBeLessThanOrEqual(limit);
      const businessFeedback = await visibleBoardingFeedback(feedback); expect(businessFeedback.length).toBeGreaterThanOrEqual(3); expect(businessFeedback.every(row => row.visible)).toBe(true);
      await info.attach(`native-SIM-visible-business-feedback-${width}`, { body: JSON.stringify(businessFeedback), contentType: "application/json" });
      for (const name of ["Pause reader", "Arm reader"]) {
        const button = setup.panel.getByRole("button", { name, exact: true }); await expect(button).toBeEnabled(); await button.focus(); await expect(button).toBeFocused();
        const focus = await button.evaluate(element => { const box = element.getBoundingClientRect(); return { visible: element.contains(globalThis.document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)), bottom: box.bottom }; }); expect(focus.visible).toBe(true); expect(focus.bottom).toBeLessThanOrEqual(limit);
        await button.press("Enter"); await expect(setup.reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText(name === "Pause reader" ? "Paused" : "Armed");
      }
      const roster = setup.reader.getByRole("table", { name: "Paired flight roster", exact: true }).locator(".."); await expect(roster).toHaveAttribute("role", "region"); await roster.focus(); await expect(roster).toBeFocused();
      await roster.press("PageDown"); await expect.poll(() => roster.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      if (width! <= 390) { await roster.press("ArrowRight"); await expect.poll(() => roster.evaluate(element => element.scrollLeft)).toBeGreaterThan(0); }
      const rosterLeft = await roster.evaluate(element => element.scrollLeft), rosterTop = await roster.evaluate(element => element.scrollTop);
      await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(pass.issuedReference); await expect(setup.reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveAttribute("src", pass.barcode!.dataUrl);
      const returnGate = setup.reader.getByRole("button", { name: "Return to Gate", exact: true }); await returnGate.focus(); await expect(returnGate).toBeFocused(); await returnGate.press("Enter"); await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
      await input.focus(); await expect(input).toBeFocused();
      viewports.push({ width: width!, height: height!, inputBottom: inputBox!.y + inputBox!.height, stopBottom: stopBox!.y + stopBox!.height, feedbackBottom: feedbackBox!.y + feedbackBox!.height, rosterLeft, rosterTop });
      await page.screenshot({ path: info.outputPath(`native-paired-and-sim-${width}.png`), fullPage: true }); await setup.reader.screenshot({ path: info.outputPath(`native-reader-${width}.png`), fullPage: true });
    }
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1); expect(setup.frames).toHaveLength(1);
    await info.attach("native-paired-reader-four-viewports-keyboard-and-exact-effects", { body: JSON.stringify({ pass, frames: setup.frames, viewports, before, after }), contentType: "application/json" });
  } finally { await setup.reader.close(); }
});


test("P16-09 Native real sending received and validating frames retain frozen seat A to B to A input through an older roster reply", async ({ page, context }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  let client!: WebSocketRoute, server!: WebSocketRoute, pendingSend = "";
  const sent = Promise.withResolvers<void>(), received = Promise.withResolvers<string>(), validating = Promise.withResolvers<string>(), terminal = Promise.withResolvers<string>();
  let controlled = false;
  await context.routeWebSocket(url => url.pathname.endsWith("/scanner/socket") && url.searchParams.get("role") === "emulator", socket => {
    client = socket; server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(String(message));
      if (controlled && frame.type === "scan") { pendingSend = String(message); sent.resolve(); }
      else server.send(message);
    });
    server.onMessage(message => {
      const frame = scannerServerFrameSchema.parse(JSON.parse(String(message)));
      if (controlled && frame.type === "scan") {
        const data = String(message); if (frame.scan.status === "received") received.resolve(data); else if (frame.scan.status === "validating") validating.resolve(data); else terminal.resolve(data);
      } else socket.send(message);
    });
    socket.onClose((code, reason) => server.close({ code, reason })); server.onClose((code, reason) => socket.close({ code, reason }));
  });
  let lobby!: Awaited<ReturnType<typeof nativeReaderLobby>>;
  const setup = await nativePairedReader(page, "normal", async run => { lobby = await nativeReaderLobby(page, run); });
  const releaseRoster = Promise.withResolvers<void>(), capturedRoster = Promise.withResolvers<ReturnType<typeof scannerRosterSchema.parse>>(), rosterDone = Promise.withResolvers<void>();
  try {
    const { pass: originalPass } = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id, lobby.leg.id);
    await setup.reader.route(url => url.pathname === `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/roster`, async route => {
      try { const response = await route.fetch(); expect(response.status()).toBe(200); capturedRoster.resolve(scannerRosterSchema.parse(await response.json())); await releaseRoster.promise; await route.fulfill({ response }).catch(() => {}); } finally { rosterDone.resolve(); }
    }, { times: 1 });
    await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click(); const oldRoster = await capturedRoster.promise;
    expect(oldRoster.passengers.find(row => row.passengerLegId === lobby.leg.id)).toMatchObject({ accepted: true, boarded: false, seat: "20A", currentIssuedReference: originalPass.issuedReference });
    await lobby.lobby.getByRole("tab", { name: "Seats", exact: true }).click();
    const map = lobby.lobby.getByRole("region", { name: "Seat map", exact: true });
    for (const label of ["20C", "20A"]) {
      await map.getByRole("button", { name: `Seat ${label}, free`, exact: true }).click(); const changing = lobby.lobby.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/commands" && reply.request().postDataJSON().payload.seat === label);
      await map.getByRole("button", { name: `Assign ${label}`, exact: true }).click(); expect(receiptSchema.parse(await (await changing).json()).outcome.status).toBe("committed");
      await expect(map.getByRole("status", { name: `Seat assignment for ${lobby.name}`, exact: true })).toContainText("Completed");
    }
    const currentReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${lobby.leg.id}`); expect(currentReply.status()).toBe(200); const currentPass = issuedPassSchema.parse(await currentReply.json());
    expect(currentPass.seat).toBe("20A"); expect(currentPass.documentRevision).toBe(originalPass.documentRevision + 2); expect(currentPass.issuedReference).not.toBe(originalPass.issuedReference); expect(currentPass.rawPayload.slice(0, 119)).toBe(originalPass.rawPayload.slice(0, 119));
    await expect(setup.reader.getByText("Newer pass available", { exact: true })).toBeVisible(); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(originalPass.issuedReference);
    await setup.reader.getByText("Loaded decoded payload", { exact: true }).click(); await expect(setup.reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(originalPass.rawPayload); await expect(setup.reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveAttribute("src", originalPass.barcode!.dataUrl);
    const before = await setup.snapshot(); controlled = true; await setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click(); await sent.promise;
    const feedback = setup.reader.getByRole("status", { name: "Scanner result", exact: true }); await expect(feedback).toContainText("Sending"); expect((await setup.snapshot()).state.passengerLegs).toEqual(before.state.passengerLegs);
    server.send(pendingSend); const receivedFrame = await received.promise; client.send(receivedFrame); await expect(feedback).toContainText("Received"); const validatingFrame = await validating.promise; client.send(validatingFrame); await expect(feedback).toContainText("Validating"); const terminalFrame = await terminal.promise; client.send(terminalFrame); controlled = false;
    await expect(feedback).toContainText("DOCUMENT_OUTDATED"); await expect(page.getByRole("status", { name: "Latest reader result", exact: true })).toContainText("Review required");
    expect((await setup.snapshot()).state.passengerLegs).toEqual(before.state.passengerLegs); await expect.poll(() => setup.frames.length).toBe(1);
    const firstHistoryReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(firstHistoryReply.status()).toBe(200); const rejected = scannerHistorySchema.parse(await firstHistoryReply.json()).current.find(row => row.scanId === setup.frames[0]!.scanId)!;
    expect(rejected).toMatchObject({ rawPayload: originalPass.rawPayload, issuedPass: { issuedReference: originalPass.issuedReference, documentRevision: originalPass.documentRevision, seat: "20A" }, receipt: { outcome: { code: "DOCUMENT_OUTDATED" } } });
    releaseRoster.resolve(); await rosterDone.promise; await setup.reader.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(setup.reader.getByText("Newer pass available", { exact: true })).toBeVisible(); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(originalPass.issuedReference); await expect(setup.reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(originalPass.rawPayload);
    await setup.reader.getByRole("button", { name: "Load latest", exact: true }).click(); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(currentPass.issuedReference); const image = await setup.reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true }).getAttribute("src"); expect(Buffer.from(await decodePdf417(Buffer.from(image!.split(",")[1]!, "base64"))).toString("ascii")).toBe(currentPass.rawPayload);
    await setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click(); await expect(feedback).toContainText("Boarded"); await expect(page.getByRole("status", { name: "Latest reader result", exact: true })).toContainText("Boarding completed"); await expect.poll(() => setup.frames.length).toBe(2);
    const historyReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(historyReply.status()).toBe(200); const duplicate = scannerHistorySchema.parse(await historyReply.json()).current.find(row => row.scanId === setup.frames[1]!.scanId)!; const { barcode: _renderedCurrentBarcode, ...currentIssuedFacts } = currentPass; expect(duplicate.issuedPass).toEqual(currentIssuedFacts); expect(duplicate.receipt?.outcome.status).toBe("committed");
    const boardingOriginalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${duplicate.operationId}`); expect(boardingOriginalReply.status()).toBe(200); const boardingOriginal = originalRunResultSchema.parse(await boardingOriginalReply.json()); expect(duplicate.receipt).toEqual(boardingOriginal.receipt);
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1);
    await info.attach("native-same-seat-held-roster-real-states-originals", { body: JSON.stringify({ originalPass, currentPass, oldRoster, received: JSON.parse(receivedFrame), validating: JSON.parse(validatingFrame), terminal: JSON.parse(terminalFrame), rejected, duplicate, frames: setup.frames, before, after }), contentType: "application/json" });
  } finally { controlled = false; releaseRoster.resolve(); await lobby.lobby.close(); await setup.reader.close(); }
});


test("P16-10 Native held successful pass is discarded after explicit Replace without restoring the old reader credential", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await nativePairedReader(page), loaded = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id), before = await setup.snapshot();
  const held = Promise.withResolvers<void>(), captured = Promise.withResolvers<ReturnType<typeof issuedPassSchema.parse>>(), settled = Promise.withResolvers<void>(); let fresh: Page | undefined;
  try {
    await setup.reader.route(url => url.pathname === `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${loaded.selected.passengerLegId}`, async route => {
      try { const response = await route.fetch(); expect(response.status()).toBe(200); captured.resolve(issuedPassSchema.parse(await response.json())); await held.promise; await route.fulfill({ response }).catch(() => {}); } finally { settled.resolve(); }
    }, { times: 1 });
    await setup.reader.getByRole("button", { name: `Load pass for ${loaded.selected.passengerName}, seat ${loaded.selected.seat}`, exact: true }).click(); const oldPass = await captured.promise; expect(oldPass).toEqual(loaded.pass);
    const replacement = await openNativeReader(page, setup.panel, setup.root, "Replace emulator", setup.frames); fresh = replacement.reader;
    expect(replacement.launch.pairing.id).not.toBe(setup.launch.pairing.id); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(fresh.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Paused");
    held.resolve(); await settled.promise; await setup.reader.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(setup.reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveCount(0); await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    expect(new URL(setup.reader.url()).searchParams.get("pairingId")).toBe(setup.launch.pairing.id); expect(setup.frames).toEqual([]);
    const stateReply = await page.request.get(`${setup.root}/scanner/state?pairingId=${setup.launch.pairing.id}`); expect(stateReply.status()).toBe(200); const oldState = scannerStateSchema.parse(await stateReply.json()); expect(oldState).toMatchObject({ pairing: { status: "revoked" }, armed: false, canScan: false });
    const after = await setup.snapshot(); expect(after.state.passengerLegs).toEqual(before.state.passengerLegs);
    await info.attach("native-held-pass-explicit-replacement-fence", { body: JSON.stringify({ oldPass, oldPairing: setup.launch.pairing, replacement: replacement.launch.pairing, oldState, frames: setup.frames, after }), contentType: "application/json" });
  } finally { held.resolve(); await fresh?.close(); await setup.reader.close(); }
});


test("P16-11 Native named run reset discards a held pass and requires explicit replacement join pairing and arm", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await nativePairedReader(page), loaded = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id), lab = await openNativeLab(page, setup);
  const held = Promise.withResolvers<void>(), captured = Promise.withResolvers<ReturnType<typeof issuedPassSchema.parse>>(), settled = Promise.withResolvers<void>(); let fresh: Page | undefined;
  const joins: string[] = []; lab.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/rejoin")) joins.push(new URL(request.url()).pathname); });
  try {
    await setup.reader.route(url => url.pathname === `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${loaded.selected.passengerLegId}`, async route => {
      try { const response = await route.fetch(); expect(response.status()).toBe(200); captured.resolve(issuedPassSchema.parse(await response.json())); await held.promise; await route.fulfill({ response }).catch(() => {}); } finally { settled.resolve(); }
    }, { times: 1 });
    await setup.reader.getByRole("button", { name: `Load pass for ${loaded.selected.passengerName}, seat ${loaded.selected.seat}`, exact: true }).click(); const oldPass = await captured.promise; expect(oldPass).toEqual(loaded.pass);
    await lab.getByRole("button", { name: "Run controls", exact: true }).click(); const dialog = lab.getByRole("dialog", { name: "Run controls", exact: true }); await dialog.getByRole("button", { name: "Reset this demo", exact: true }).click();
    const resetting = lab.waitForResponse(reply => new URL(reply.url()).pathname === `${nativeOperating}/lab/runs/${setup.fixture.run.runId}/commands` && reply.request().postDataJSON().command === "reset"); await dialog.getByRole("button", { name: "Confirm reset", exact: true }).click(); const resetReply = await resetting; expect(resetReply.status()).toBe(200); const reset = receiptSchema.parse(await resetReply.json()); expect(reset.outcome.status).toBe("committed"); const envelope = commandEnvelopeSchema.parse(resetReply.request().postDataJSON());
    const replacementRunId = reset.outcome.details?.replacementRunId; expect(typeof replacementRunId).toBe("string"); if (typeof replacementRunId !== "string") throw Error("An exact replacement run is required."); expect(replacementRunId).not.toBe(setup.fixture.run.runId);
    await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled(); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(lab.getByRole("button", { name: "Join replacement", exact: true })).toBeVisible(); expect(joins).toEqual([]);
    held.resolve(); await settled.promise; await setup.reader.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(setup.reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveCount(0); expect(new URL(setup.reader.url()).searchParams.get("runId")).toBe(setup.fixture.run.runId);
    const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${envelope.operationId}`); expect(originalReply.status()).toBe(200); const original = originalRunResultSchema.parse(await originalReply.json()); expect(original).toMatchObject({ envelope, receipt: reset });
    const joining = lab.waitForResponse(reply => new URL(reply.url()).pathname.endsWith("/rejoin")); await lab.getByRole("button", { name: "Join replacement", exact: true }).click(); const joinReply = await joining; expect(joinReply.status()).toBe(200); expect(runJoinSchema.parse(await joinReply.json()).runId).toBe(replacementRunId); expect(joins).toHaveLength(1);
    await chooseOwned(lab, "Lab workstation station", "JFK · New York John F. Kennedy"); await lab.getByRole("button", { name: "Use this station", exact: true }).click(); await expect(lab.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current");
    const replacement = await currentNativeRun(lab, replacementRunId); expect(replacement.clock.state).toBe("paused"); expect(replacement.state.passengerLegs.filter(row => row.boarded)).toHaveLength(0);
    const registrationsReply = await lab.request.get(`${nativeOperating}/runs/${replacementRunId}/workstations`); expect(registrationsReply.status()).toBe(200); const desk = operatingWorkstationsSchema.parse(await registrationsReply.json()).workstations.find(row => row.mode === "lobby")!;
    const advance = { operationId: randomUUID(), command: "advance", workstationId: desk.workstationId, expected: {}, payload: { flightLegId: setup.flight.id, milestone: "boarding-open" } }; const advanced = await lab.request.post(`${nativeOperating}/runs/${replacementRunId}/commands`, { headers: setup.fixture.headers, data: advance }); expect([200, 202]).toContain(advanced.status());
    await expect.poll(async () => { const reply = await lab.request.get(`${nativeOperating}/originals/runs/${replacementRunId}/operations/${advance.operationId}`); expect(reply.status()).toBe(200); return originalRunResultSchema.parse(await reply.json()).receipt.outcome.status; }).toBe("committed");
    const panel = await readyNativeGate(lab, setup, replacementRunId); await lab.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(lab.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled(); const opened = await openNativeReader(lab, panel, `${nativeOperating}/runs/${replacementRunId}`, "Open emulator", []); fresh = opened.reader;
    expect(opened.launch.pairing.runId).toBe(replacementRunId); expect(opened.launch.pairing.id).not.toBe(setup.launch.pairing.id); await expect(fresh.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Paused"); await expect(fresh.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(fresh.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Armed");
    await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled(); expect(setup.frames).toEqual([]);
    await info.attach("native-reset-held-pass-explicit-join-pair-arm", { body: JSON.stringify({ oldPass, oldPairing: setup.launch.pairing, reset: { envelope, receipt: reset }, original, replacementRunId, joins, freshPairing: opened.launch.pairing, replacement, frames: setup.frames }), contentType: "application/json" });
  } finally { held.resolve(); await fresh?.close(); await lab.close(); await setup.reader.close(); }
});


test("P16-12 Native run member revocation discards held protected pass history and roster bytes", async ({ page, browser }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await nativePairedReader(page), peer = await joinNativeReader(page, browser, setup), loaded = await loadNativeIssuedPass(peer.reader, setup.root, peer.launch.pairing.id), lab = await openNativeLab(page, setup);
  const held = Promise.withResolvers<void>(), captured = Promise.withResolvers<ReturnType<typeof issuedPassSchema.parse>>(), settled = Promise.withResolvers<void>();
  try {
    await peer.reader.route(url => url.pathname === `${setup.root}/scanner/pairings/${peer.launch.pairing.id}/passes/${loaded.selected.passengerLegId}`, async route => {
      try { const response = await route.fetch(); expect(response.status()).toBe(200); captured.resolve(issuedPassSchema.parse(await response.json())); await held.promise; await route.fulfill({ response }).catch(() => {}); } finally { settled.resolve(); }
    }, { times: 1 });
    await peer.reader.getByRole("button", { name: `Load pass for ${loaded.selected.passengerName}, seat ${loaded.selected.seat}`, exact: true }).click(); const oldPass = await captured.promise; expect(oldPass).toEqual(loaded.pass);
    await lab.getByRole("button", { name: "Refresh run members", exact: true }).click(); const member = lab.getByRole("region", { name: "Run member " + peer.actorId, exact: true }); await expect(member).toContainText("Airport agent");
    const revoking = lab.waitForResponse(reply => new URL(reply.url()).pathname === `${nativeOperating}/lab/runs/${setup.fixture.run.runId}/memberships/${peer.actorId}` && reply.request().method() === "DELETE"); await member.getByRole("button", { name: "Revoke run member", exact: true }).click(); expect((await revoking).status()).toBe(200); await expect(member).toContainText("Revoked");
    await expect(peer.reader.getByRole("region", { name: "Paired reader context", exact: true })).not.toContainText("Connected"); held.resolve(); await settled.promise; await peer.reader.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(peer.reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(peer.reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveCount(0); await expect(peer.reader.getByRole("table", { name: "Paired flight roster", exact: true }).getByRole("row")).toHaveCount(1); await expect(peer.reader.getByRole("region", { name: "Scanner history", exact: true })).toHaveCount(0); await expect(peer.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    const denied = await peer.reader.request.get(`${setup.root}/scanner/pairings/${peer.launch.pairing.id}/history`); expect(denied.status()).toBe(403); expect(await denied.json()).not.toHaveProperty("current"); expect(peer.frames).toEqual([]); const after = await setup.snapshot();
    await info.attach("native-run-grant-loss-held-success-redaction", { body: JSON.stringify({ actorId: peer.actorId, pairing: peer.launch.pairing, oldPass, deniedStatus: denied.status(), frames: peer.frames, after }), contentType: "application/json" });
  } finally { held.resolve(); await lab.close(); await peer.context.close(); await setup.reader.close(); }
});


test("P16-13 Native closing Gate pauses input and fresh enrollment followed by signout redacts both reader documents", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await nativePairedReader(page), loaded = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id); let returned: Page | undefined, fresh: Page | undefined;
  try {
    await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    await page.close(); await expect(setup.reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Gate offline"); await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    returned = await setup.reader.context().newPage(); const panel = await readyNativeGate(returned, setup), opened = await openNativeReader(returned, panel, setup.root, "Open emulator", []); fresh = opened.reader;
    expect(opened.launch.pairing.id).not.toBe(setup.launch.pairing.id); await expect(fresh.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Paused"); await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await loadNativeIssuedPass(fresh, setup.root, opened.launch.pairing.id, loaded.selected.passengerLegId);
    await returned.getByRole("button", { name: "Sign out", exact: true }).click();
    for (const reader of [setup.reader, fresh]) { await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveCount(0); await expect(reader.getByRole("table", { name: "Paired flight roster", exact: true }).getByRole("row")).toHaveCount(1); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled(); }
    const denied = await fresh.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(denied.status()).toBe(401); expect(await denied.json()).not.toHaveProperty("current");
    await info.attach("native-gate-close-fresh-enrollment-two-document-signout", { body: JSON.stringify({ oldPairing: setup.launch.pairing, newPairing: opened.launch.pairing, originalPass: loaded.pass, deniedStatus: denied.status(), frames: setup.frames }), contentType: "application/json" });
  } finally { await fresh?.close(); await returned?.close(); await setup.reader.close(); }
});


test("P16-14 Native failed employee pass output and reprint preserve exact Reader PDF417 issuance Original and one boarding effect", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  let lobby!: Awaited<ReturnType<typeof nativeReaderLobby>>; const setup = await nativePairedReader(page, "core-recovery", async run => { lobby = await nativeReaderLobby(page, run); }), lab = await openNativeLab(page, setup);
  try {
    const before = await setup.snapshot(), lobbyWorkstationsReply = await lobby.lobby.request.get(setup.root + "/workstations"); expect(lobbyWorkstationsReply.status()).toBe(200); const desk = operatingWorkstationsSchema.parse(await lobbyWorkstationsReply.json()).workstations.find(row => row.mode === "lobby")!; expect(desk).toBeTruthy();
    const workstation = before.state.workstations.find(row => row.id === desk.workstationId)!, printer = before.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!; expect(printer).toBeTruthy();
    const passReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${lobby.leg.id}`); expect(passReply.status()).toBe(200); const originalPass = issuedPassSchema.parse(await passReply.json());
    await lab.getByRole("button", { name: "Run controls", exact: true }).click(); const dialog = lab.getByRole("dialog", { name: "Run controls", exact: true }); await chooseOwned(lab, "Output fault device", "Pass printer · " + printer.id); const faulting = lab.waitForResponse(reply => new URL(reply.url()).pathname.endsWith("/commands") && reply.request().postDataJSON().command === "failNextOutput"); await dialog.getByRole("button", { name: "Fail next virtual output", exact: true }).click(); expect(receiptSchema.parse(await (await faulting).json()).outcome.status).toBe("committed");
    const inspector = lobby.lobby.getByRole("region", { name: "Active traveller", exact: true }); await expect(inspector.getByRole("textbox", { name: "Virtual boarding pass token", exact: true })).toHaveValue(lobby.document.token);
    const printing = lobby.lobby.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/commands" && reply.request().postDataJSON().command === "printDocument"); await inspector.getByRole("button", { name: "Output pass", exact: true }).click(); const printReply = await printing; expect(printReply.status()).toBe(200); const printReceipt = receiptSchema.parse(await printReply.json());
    await expect(inspector.getByText("Output failed", { exact: true }).first()).toBeVisible(); await expect.poll(async () => (await setup.snapshot()).state.printJobs.filter(row => row.documentId === lobby.document.id).map(row => row.state)).toEqual(["failed"]);
    const loaded = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id, lobby.leg.id); expect(loaded.pass).toEqual(originalPass); expect(Buffer.from(await decodePdf417(Buffer.from(originalPass.barcode!.dataUrl.split(",")[1]!, "base64"))).toString("ascii")).toBe(originalPass.rawPayload);
    await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click(); await expect(setup.reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Boarded"); await expect(page.getByRole("status", { name: "Latest reader result", exact: true })).toContainText("Boarding completed"); await expect.poll(() => setup.frames.length).toBe(1);
    const historyReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(historyReply.status()).toBe(200); const boarded = scannerHistorySchema.parse(await historyReply.json()).current.find(row => row.scanId === setup.frames[0]!.scanId)!; const { barcode: _renderedOriginalBarcode, ...originalIssuedFacts } = originalPass; expect(boarded.issuedPass).toEqual(originalIssuedFacts); const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${boarded.operationId}`); expect(originalReply.status()).toBe(200); const original = originalRunResultSchema.parse(await originalReply.json()); expect(boarded.receipt).toEqual(original.receipt);
    const reprinting = lobby.lobby.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/commands" && reply.request().postDataJSON().command === "reprintDocument"); await inspector.getByRole("button", { name: "Reprint pass", exact: true }).click(); expect(receiptSchema.parse(await (await reprinting).json()).outcome.status).toBe("committed"); await expect.poll(async () => (await setup.snapshot()).state.printJobs.filter(row => row.documentId === lobby.document.id).map(row => row.state)).toEqual(["failed", "succeeded"]);
    const reprintedReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${lobby.leg.id}`); expect(reprintedReply.status()).toBe(200); expect(issuedPassSchema.parse(await reprintedReply.json())).toEqual(originalPass);
    await setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click(); await expect(setup.reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("ALREADY_BOARDED"); await expect.poll(() => setup.frames.length).toBe(2); const finalOriginalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${boarded.operationId}`); expect(finalOriginalReply.status()).toBe(200); expect(originalRunResultSchema.parse(await finalOriginalReply.json())).toEqual(original);
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1); expect(after.state.boardingDocuments.find(row => row.id === lobby.document.id)).toEqual({ ...lobby.document, outputState: "succeeded" }); expect(after.state.boardingDocuments.filter(row => row.passengerLegId === lobby.leg.id)).toHaveLength(1); expect(after.state.printJobs.filter(row => row.documentId === lobby.document.id)).toHaveLength(2); expect(after.state.audit.filter(row => row.operationId === boarded.operationId)).toHaveLength(1);
    await info.attach("native-failed-output-reprint-reader-original-and-single-effect", { body: JSON.stringify({ document: lobby.document, originalPass, printReceipt, boarded, original, frames: setup.frames, jobs: after.state.printJobs.filter(row => row.documentId === lobby.document.id), before, after }), contentType: "application/json" });
  } finally { await lab.close(); await lobby.lobby.close(); await setup.reader.close(); }
});


test("P16-15 Native older roster cannot erase new issuance or manual shared boarding while the original loaded pass and barcode stay frozen", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  let lobby!: Awaited<ReturnType<typeof nativeReaderLobby>>; const setup = await nativePairedReader(page, "normal", async run => { lobby = await nativeReaderLobby(page, run); });
  const held = Promise.withResolvers<void>(), captured = Promise.withResolvers<ReturnType<typeof scannerRosterSchema.parse>>(), settled = Promise.withResolvers<void>();
  try {
    const { pass } = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id, lobby.leg.id);
    await setup.reader.route(url => url.pathname === `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/roster`, async route => {
      try { const response = await route.fetch(); expect(response.status()).toBe(200); captured.resolve(scannerRosterSchema.parse(await response.json())); await held.promise; await route.fulfill({ response }).catch(() => {}); } finally { settled.resolve(); }
    }, { times: 1 });
    await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click(); const oldRoster = await captured.promise; expect(oldRoster.passengers.find(row => row.passengerLegId === lobby.leg.id)).toMatchObject({ seat: "20A", accepted: true, boarded: false, currentIssuedReference: pass.issuedReference });
    await lobby.lobby.getByRole("tab", { name: "Seats", exact: true }).click(); const map = lobby.lobby.getByRole("region", { name: "Seat map", exact: true }); await map.getByRole("button", { name: "Seat 20C, free", exact: true }).click(); const movedReply = lobby.lobby.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/commands" && reply.request().postDataJSON().payload.seat === "20C"); await map.getByRole("button", { name: "Assign 20C", exact: true }).click(); expect(receiptSchema.parse(await (await movedReply).json()).outcome.status).toBe("committed"); await expect(map.getByRole("status", { name: `Seat assignment for ${lobby.name}`, exact: true })).toContainText("Completed");
    await expect(setup.reader.getByRole("button", { name: `Load pass for ${lobby.name}, seat 20C`, exact: true })).toBeVisible(); await expect(setup.reader.getByText("Newer pass available", { exact: true })).toBeVisible();
    const before = await setup.snapshot(), document = before.state.boardingDocuments.find(row => row.passengerLegId === lobby.leg.id)!; expect(document.seat).toBe("20C"); const input = page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true }); await input.fill(document.token); await input.press("Enter"); await expect(page.getByRole("status", { name: "Latest boarding result", exact: true })).toContainText("Boarding completed");
    await expect(setup.reader.getByText("Live status · Accepted · Boarded · seat 20C", { exact: true })).toBeVisible();
    const currentReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${lobby.leg.id}`); expect(currentReply.status()).toBe(200); const currentPass = issuedPassSchema.parse(await currentReply.json()); expect(currentPass.issuedReference).not.toBe(pass.issuedReference); expect(currentPass.seat).toBe("20C");
    held.resolve(); await settled.promise; await setup.reader.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(setup.reader.getByText("Live status · Accepted · Boarded · seat 20C", { exact: true })).toBeVisible(); await expect(setup.reader.getByText("Newer pass available", { exact: true })).toBeVisible(); await expect(setup.reader.getByLabel("Loaded seat", { exact: true })).toHaveText("20A"); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(pass.issuedReference); await setup.reader.getByText("Loaded decoded payload", { exact: true }).click(); await expect(setup.reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(pass.rawPayload); await expect(setup.reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveAttribute("src", pass.barcode!.dataUrl);
    const row = setup.reader.getByRole("row").filter({ has: setup.reader.getByRole("cell", { name: lobby.name, exact: true }) }); await expect(row.getByRole("cell", { name: "20C", exact: true })).toBeVisible(); await expect(row.getByRole("cell", { name: "Boarded", exact: true })).toBeVisible();
    await setup.reader.getByRole("button", { name: "Load latest", exact: true }).click(); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(currentPass.issuedReference); await expect(setup.reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(currentPass.rawPayload); await expect(setup.reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveAttribute("src", currentPass.barcode!.dataUrl);
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1); expect(setup.frames).toEqual([]); await expect(setup.reader.getByRole("status", { name: "Scanner result", exact: true })).toHaveCount(0); await expect(page.getByRole("status", { name: "Latest reader result", exact: true })).toHaveCount(0);
    await info.attach("native-held-roster-new-issuance-shared-boarding-frozen-pass", { body: JSON.stringify({ oldRoster, originalPass: pass, currentPass, document, before, after, frames: setup.frames }), contentType: "application/json" });
  } finally { held.resolve(); await lobby.lobby.close(); await setup.reader.close(); }
});


test("P17-07 Native older Current and Previous history replies cannot remove newer exact Originals from either paired tab", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await nativePairedReader(page); let fresh: Page | undefined;
  const releases: (() => void)[] = [], observations: unknown[] = [];
  async function holdHistory(tab: Page, pairingId: string) {
    const held = Promise.withResolvers<void>(), captured = Promise.withResolvers<ReturnType<typeof scannerHistorySchema.parse>>(), settled = Promise.withResolvers<void>(); releases.push(held.resolve);
    await tab.route(url => url.pathname === `${setup.root}/scanner/pairings/${pairingId}/history`, async route => {
      try { const response = await route.fetch(); expect(response.status()).toBe(200); captured.resolve(scannerHistorySchema.parse(await response.json())); await held.promise; await route.fulfill({ response }).catch(() => {}); } finally { settled.resolve(); }
    }, { times: 1 });
    return { captured: captured.promise, release: held.resolve, settled: settled.promise };
  }
  try {
    const before = await setup.snapshot();
    for (const group of ["Current", "Previous"] as const) {
      const reader = fresh ?? setup.reader, pairingId = new URL(reader.url()).searchParams.get("pairingId")!; await expect(reader.getByRole("region", { name: "Scanner history", exact: true })).toBeVisible();
      const { pass } = await loadNativeIssuedPass(reader, setup.root, pairingId), heldReader = await holdHistory(reader, pairingId), heldGate = await holdHistory(page, pairingId);
      await reader.getByRole("button", { name: "Refresh scanner history", exact: true }).click(); await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click();
      const oldReaderHistory = await heldReader.captured, oldGateHistory = await heldGate.captured; expect(oldReaderHistory.current).toEqual([]); expect(oldGateHistory.current).toEqual([]); expect(oldReaderHistory.previousPairings).toHaveLength(group === "Current" ? 0 : 1); expect(oldGateHistory.previousPairings).toHaveLength(group === "Current" ? 0 : 1);
      await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click(); await expect(reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Boarded"); await expect(page.getByRole("status", { name: "Latest reader result", exact: true })).toContainText("Boarding completed");
      await expect.poll(() => setup.frames.length).toBe(group === "Current" ? 1 : 2); const frame = setup.frames.at(-1)!;
      const currentReply = await page.request.get(`${setup.root}/scanner/pairings/${pairingId}/history`); expect(currentReply.status()).toBe(200); const currentHistory = scannerHistorySchema.parse(await currentReply.json()), scan = currentHistory.current.find(row => row.scanId === frame.scanId)!; expect(scan).toMatchObject({ status: "boarded", rawPayload: pass.rawPayload, issuedPass: { issuedReference: pass.issuedReference } }); const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${scan.operationId}`); expect(originalReply.status()).toBe(200); const original = originalRunResultSchema.parse(await originalReply.json()); expect(scan.receipt).toEqual(original.receipt);
      for (const held of [heldGate, heldReader]) { held.release(); await held.settled; }
      for (const tab of [page, reader]) { await tab.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))); const row = tab.getByRole("region", { name: `Original scan ${scan.scanId}`, exact: true }); if (tab === page) { await openReaderSetup(setup.panel); const history = tab.locator('details[aria-label="Current pairing scans"]'); if (!(await history.evaluate(element => element.hasAttribute("open")))) await history.locator(":scope > summary").click(); } await expect(row).toContainText(scan.operationId!); await expect(row).toContainText(scan.rawPayload.length ? scan.flightLegId : "No issued pass"); await expect(tab.getByRole("status", { name: tab === page ? "Latest reader result" : "Scanner result", exact: true })).toContainText(tab === page ? "Boarding completed" : "Boarded"); }
      observations.push({ group, pairingId, oldReaderHistory, oldGateHistory, currentHistory, scan, original });
      if (group === "Current") { const replacement = await openNativeReader(page, setup.panel, setup.root, "Replace emulator", setup.frames); fresh = replacement.reader; await expect(fresh.getByRole("region", { name: "Scanner history", exact: true })).toContainText("Previous pairing · 1"); }
    }
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 2); expect(setup.frames).toHaveLength(2);
    await info.attach("native-both-tab-held-current-previous-history-originals", { body: JSON.stringify({ observations, frames: setup.frames, before, after }), contentType: "application/json" });
  } finally { for (const release of releases) release(); await fresh?.close(); await setup.reader.close(); }
});


test("P16-16 explicit modern Demo Gate launches a bootstrap-only reader using its canonical Demo HTTP socket and Original despite a named cookie", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const named = await nativeHomeFixture(page), configuration = JSON.parse(await readFile(named.configurationPath, "utf8")); await writeFile(named.configurationPath, JSON.stringify({ ...configuration, gate: { enabled: true, available: true }, lab: { enabled: true, available: true }, clientNaming: { enabled: true, available: true } }));
  await page.goto("/app/demo"); await expect(page.getByRole("heading", { name: "Demo access", exact: true })).toBeVisible(); await chooseOwned(page, "Demo scenario", "Normal departure");
  const created = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/demo/operations/runs" && reply.request().method() === "POST"); await page.getByRole("button", { name: "Start private demo", exact: true }).click(); const createdReply = await created; expect(createdReply.status()).toBe(201); const run = snapshotSchema.parse(await createdReply.json()); expect(run.run.kind).toBe("visitor"); expect(run.runId).not.toBe(named.run.runId);
  const bootstrapReply = await page.request.get("/api/v1/demo/bootstrap"); expect(bootstrapReply.status()).toBe(200); const demo = demoBootstrapSchema.parse(await bootstrapReply.json()); expect(demo.identity.actorId).not.toBe(named.actorId); expect(demo.staff).toBe(false);
  const moduleReply = await page.request.get("/api/v1/demo/workspaces/demo-workspace/modules/gate"); expect(moduleReply.status()).toBe(200); expect(demoModuleAdmissionSchema.parse(await moduleReply.json()).module.status).toBe("ready");
  const root = `/api/v1/demo/operations/runs/${run.runId}`, flight = run.state.flights.find(row => row.id === "leg-102-20261004")!; expect(flight).toBeTruthy();
  await page.getByRole("link", { name: "Lab", exact: true }).click(); await chooseOwned(page, "Lab workstation station", "JFK · New York John F. Kennedy"); await page.getByRole("button", { name: "Use this station", exact: true }).click(); await expect(page.getByRole("region", { name: "Lab operating context", exact: true })).toContainText("Current"); await page.getByRole("button", { name: "Run controls", exact: true }).click();
  await chooseOwned(page, "Run control flight", `${flight.displayFlight} · ${flight.departureStation} → ${flight.arrivalStation} · ${flight.departureLocalDate ?? flight.originDate}`); await chooseOwned(page, "Advance to milestone", "Boarding opens");
  const advancing = page.waitForResponse(reply => new URL(reply.url()).pathname === `/api/v1/demo/operations/lab/runs/${run.runId}/commands` && reply.request().postDataJSON().command === "advance"); await page.getByRole("dialog", { name: "Run controls", exact: true }).getByRole("button", { name: "Advance and pause", exact: true }).click(); const advanced = await advancing; expect([200, 202]).toContain(advanced.status()); const envelope = commandEnvelopeSchema.parse(advanced.request().postDataJSON()); await expect.poll(async () => { const reply = await page.request.get(`/api/v1/demo/operations/originals/runs/${run.runId}/operations/${envelope.operationId}`); expect(reply.status()).toBe(200); return originalRunResultSchema.parse(await reply.json()).receipt.outcome.status; }).toBe("committed");
  await page.goto(`/app/demo/workspaces/demo-workspace/gate/flights/${flight.id}/boarding?runId=${run.runId}`); await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible();
  const bind = page.getByRole("button", { name: `Bind reader to ${flight.gate}`, exact: true }); if (await bind.count()) { await bind.click(); await expect(bind).toHaveCount(0); }
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) { const box = page.getByRole("checkbox", { name: label, exact: true }); if (!(await box.isChecked())) await box.click(); await expect(box).toBeChecked(); }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled();
  const panel = page.getByRole("region", { name: "Paired boarding pass reader", exact: true }); await openReaderSetup(panel); const popping = page.waitForEvent("popup"), pairing = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/scanner/pairings" && reply.request().method() === "POST"); await panel.getByRole("button", { name: "Open emulator", exact: true }).click(); const reader = await popping;
  const requests: string[] = [], sockets: { path: string; role: string | null }[] = [], frames: ScannerScanFrame[] = [];
  reader.on("request", request => { const path = new URL(request.url()).pathname; if (path.startsWith("/api/")) requests.push(path); }); reader.on("websocket", socket => { const url = new URL(socket.url()); sockets.push({ path: url.pathname, role: url.searchParams.get("role") }); socket.on("framesent", event => { const frame = JSON.parse(String(event.payload)); if (frame.type === "scan") frames.push(scannerScanFrameSchema.parse(frame)); }); });
  try {
    const pairedReply = await pairing; expect(pairedReply.status()).toBe(201); const launch = scannerPairingReplySchema.parse(await pairedReply.json()); expect(launch.pairing).toMatchObject({ runId: run.runId, actorId: demo.identity.actorId, workspaceId: "demo-workspace" }); await expect(reader).toHaveURL(url => url.pathname === "/app/scanner" && url.searchParams.get("realm") === "demo");
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true, level: 1 })).toBeVisible(); await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected"); await expect(panel).toContainText("Emulator connected"); await expect(reader.getByRole("region", { name: "Facilitator faults", exact: true })).toHaveCount(0);
    await reader.reload(); await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected"); expect(requests).toContain("/api/v1/demo/bootstrap"); expect(requests).toContain("/api/v1/demo/workspaces/demo-workspace/modules/gate"); expect(requests.some(path => /^\/api\/v1\/session(\/|$)/.test(path))).toBe(false); expect(requests.some(path => path.startsWith("/api/v1/app/"))).toBe(false); expect(sockets.some(socket => socket.path === root + "/scanner/socket" && socket.role === "emulator")).toBe(true);
    const loaded = await loadNativeIssuedPass(reader, root, launch.pairing.id), beforeReply = await page.request.get(root + "/snapshot"); expect(beforeReply.status()).toBe(200); const before = snapshotSchema.parse(await beforeReply.json()); await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click(); await expect(reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Boarded"); await expect(page.getByRole("status", { name: "Latest reader result", exact: true })).toContainText("Boarding completed"); await expect.poll(() => frames.length).toBe(1);
    const historyReply = await page.request.get(`${root}/scanner/pairings/${launch.pairing.id}/history`); expect(historyReply.status()).toBe(200); const scan = scannerHistorySchema.parse(await historyReply.json()).current.find(row => row.scanId === frames[0]!.scanId)!; expect(scan).toMatchObject({ actorId: demo.identity.actorId, rawPayload: loaded.pass.rawPayload, issuedPass: { issuedReference: loaded.pass.issuedReference }, status: "boarded" }); const originalReply = await page.request.get(`/api/v1/demo/operations/originals/runs/${run.runId}/operations/${scan.operationId}`); expect(originalReply.status()).toBe(200); const original = originalRunResultSchema.parse(await originalReply.json()); expect(scan.receipt).toEqual(original.receipt);
    const afterReply = await page.request.get(root + "/snapshot"); expect(afterReply.status()).toBe(200); const after = snapshotSchema.parse(await afterReply.json()); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1); expect(after.state.audit.filter(row => row.operationId === scan.operationId)).toHaveLength(1);
    await page.getByRole("button", { name: "Sign out", exact: true }).click(); await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled(); const namedAfterReply = await page.request.get("/api/v1/app/bootstrap"); expect(namedAfterReply.status()).toBe(200); expect(productBootstrapSchema.parse(await namedAfterReply.json()).identity.actorId).toBe(named.actorId);
    await info.attach("native-explicit-demo-reader-http-socket-original-and-one-effect", { body: JSON.stringify({ namedActorId: named.actorId, demoActorId: demo.identity.actorId, pairing: launch.pairing, pass: loaded.pass, scan, original, requests, sockets, frames, before, after }), contentType: "application/json" });
  } finally { await reader.close(); }
});

test("P16-18 Native dated-flight selection retains the old loaded pass context until deliberate binding readiness and replacement", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await nativePairedReader(page), loaded = await loadNativeIssuedPass(setup.reader, setup.root, setup.launch.pairing.id); let fresh: Page | undefined;
  try {
    await setup.panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(setup.reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Armed"); await expect(setup.panel.getByRole("button", { name: "Pause reader", exact: true })).toBeEnabled(); const before = await setup.snapshot(), other = before.state.flights.find(row => row.id === "leg-204-20261004")!; expect(other).toBeTruthy();
    const departure = before.state.stations.find(row => row.code === other.departureStation)!;
    await page.getByRole("button", { name: "Back to Home", exact: true }).click(); await expect(page.getByRole("heading", { name: "Home", exact: true, level: 1 })).toBeVisible(); await chooseOwned(page, "Result type", "Flights"); await chooseOwned(page, "Station", departure.code); await page.getByLabel("Departure date", { exact: true }).fill(other.departureLocalDate ?? other.originDate);
    const searched = page.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/search" && new URL(reply.url()).searchParams.get("q") === other.displayFlight); const query = page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true }); await query.fill(other.displayFlight); await query.press("Enter"); expect((await searched).status()).toBe(200);
    await page.getByRole("row").filter({ has: page.getByText(other.displayFlight, { exact: true }) }).getByRole("button", { name: "Gate", exact: true }).click(); await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible(); const panel = page.getByRole("region", { name: "Paired boarding pass reader", exact: true });
    await expect(page.getByRole("region", { name: "Gate context", exact: true })).toContainText(other.displayFlight); await expect(panel.getByRole("button", { name: "Arm reader", exact: true })).toBeDisabled(); await expect(setup.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    await expect(setup.reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText(setup.flight.displayFlight); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(loaded.pass.issuedReference); await setup.reader.getByText("Loaded decoded payload", { exact: true }).click(); await expect(setup.reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(loaded.pass.rawPayload); await expect(setup.reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveAttribute("src", loaded.pass.barcode!.dataUrl);
    const bind = page.getByRole("button", { name: `Bind reader to ${other.gate}`, exact: true }); await expect(bind).toBeEnabled(); await bind.click(); await expect(bind).toHaveCount(0);
    const ownedReply = await page.request.get(setup.root + "/workstations"); expect(ownedReply.status()).toBe(200); const currentGateState = await setup.snapshot(), workstation = operatingWorkstationsSchema.parse(await ownedReply.json()).workstations.find(row => row.mode === "gate" && currentGateState.state.workstations.find(desk => desk.id === row.workstationId)?.station === other.departureStation)!; expect(workstation).toBeTruthy();
    const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: workstation.workstationId, expected: {}, payload: { flightLegId: other.id, milestone: "boarding-open" } }); const advanceReply = await page.request.post(setup.root + "/commands", { headers: setup.fixture.headers, data: advance }); expect([200, 202]).toContain(advanceReply.status()); await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${before.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
    for (const label of ["Gate prepared", `Aircraft ${other.aircraftId} acknowledged`, `Reader at ${other.gate} acknowledged`]) { const box = page.getByRole("checkbox", { name: label, exact: true }); await box.click(); await expect(box).toBeChecked(); }
    await page.getByRole("button", { name: "Start boarding", exact: true }).click(); await expect(page.getByRole("button", { name: "Stop boarding", exact: true })).toBeEnabled(); await expect(panel.getByRole("button", { name: "Arm reader", exact: true })).toBeDisabled();
    const replacement = await openNativeReader(page, panel, setup.root, "Replace emulator", []); fresh = replacement.reader; expect(replacement.launch.pairing.id).not.toBe(setup.launch.pairing.id); expect(replacement.launch.pairing.flightLegId).toBe(other.id); await expect(fresh.getByRole("region", { name: "Paired reader context", exact: true })).toContainText(other.displayFlight); await expect(fresh.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Paused"); await expect(fresh.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0);
    await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(fresh.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Armed"); await expect(setup.reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0);
    const oldReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(oldReply.status()).toBe(200); const old = scannerHistorySchema.parse(await oldReply.json()); expect(old.current).toEqual([]); expect(setup.frames).toEqual([]);
    await info.attach("native-explicit-dated-flight-retained-input-and-replacement", { body: JSON.stringify({ originalPairing: setup.launch.pairing, loadedPass: loaded.pass, other, replacementPairing: replacement.launch.pairing, old, frames: setup.frames }), contentType: "application/json" });
  } finally { await fresh?.close(); await setup.reader.close(); }
});
