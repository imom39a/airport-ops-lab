import { test, expect, type Page, type WebSocketRoute } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { issuedPassSchema, scannerFaultReplySchema, scannerHistorySchema, scannerPairingReplySchema, scannerRecoveryReplySchema, scannerRosterSchema, scannerScanFrameSchema, scannerServerFrameSchema, scannerStateSchema, type ScannerScanFrame, type ScannerServerFrame } from "@airline/contracts/scanner";
import { nativeOperating } from "./support/product-home";
import { flightId, openBoarding, readerFixture } from "./support/product-scanner";
import { decodePdf417 } from "../support/pdf417-decoder";

async function openReader(page: Page, url: string, frames: ScannerScanFrame[]) {
  const opened = page.waitForEvent("popup");
  await page.evaluate(url => { window.open(url, "_blank"); }, url);
  const reader = await opened;
  reader.on("websocket", socket => socket.on("framesent", frame => {
    const input = JSON.parse(String(frame.payload));
    if (input.type === "scan") frames.push(scannerScanFrameSchema.parse(input));
  }));
  await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true })).toBeVisible();
  await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected");
  return reader;
}

test("P17-01 Native lost-reply uncertainty survives Replace and Previous pairing recovers the unchanged original once", async ({ page }, info) => {
  const setup = await readerFixture(page), frames: ScannerScanFrame[] = [];
  await openBoarding(setup);
  const reader = await openReader(page, setup.url, frames);
  let replacement: Page | undefined;
  try {
    const rosterReply = await page.request.get(setup.root + `/scanner/pairings/${setup.launch.pairing.id}/roster`); expect(rosterReply.status()).toBe(200);
    const roster = scannerRosterSchema.parse(await rosterReply.json()), before = await setup.snapshot();
    const selected = roster.passengers.find(row => row.currentIssuedReference && !row.boarded && !row.holdReason)!; expect(selected).toBeTruthy();
    const loadReply = reader.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + `/scanner/pairings/${setup.launch.pairing.id}/passes/${selected.passengerLegId}`);
    await reader.getByRole("button", { name: `Load pass for ${selected.passengerName}, seat ${selected.seat}`, exact: true }).click();
    const loadedReply = await loadReply; expect(loadedReply.status()).toBe(200); const pass = issuedPassSchema.parse(await loadedReply.json());
    const stateReply = await page.request.get(setup.root + `/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(stateReply.status()).toBe(200);
    const state = scannerStateSchema.parse(await stateReply.json());
    const armReply = await page.request.post(setup.root + "/scanner/arm", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, pairingId: setup.launch.pairing.id, armVersion: state.armVersion } }); expect(armReply.status()).toBe(200);
    const armed = scannerStateSchema.parse(await armReply.json()); expect(armed.canScan).toBe(true);
    const faultReply = await page.request.post(setup.root + `/scanner/pairings/${setup.launch.pairing.id}/faults`, { headers: setup.fixture.headers, data: { fault: "lost-reply" } }); expect(faultReply.status()).toBe(200); expect(await faultReply.json()).toEqual({ fault: "lost-reply", armed: true });
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    const result = reader.getByRole("status", { name: "Scanner result", exact: true });
    await expect(result).toContainText("Outcome unknown");
    await expect(result).not.toContainText("Boarded");
    await expect.poll(() => frames.length).toBe(1);
    expect(frames[0]).toEqual({ type: "scan", scanId: expect.stringMatching(/^[0-9a-f-]{36}$/), armId: armed.armId, rawPayload: pass.rawPayload });
    await expect(result).toHaveAttribute("data-scan-id", frames[0]!.scanId);
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    const historyPath = setup.root + `/scanner/pairings/${setup.launch.pairing.id}/history`;
    await expect.poll(async () => {
      const reply = await page.request.get(historyPath); expect(reply.status()).toBe(200);
      return scannerHistorySchema.parse(await reply.json()).current.find(row => row.scanId === frames[0]!.scanId)?.status;
    }).toBe("outcome-unknown");
    const unknownReply = await page.request.get(historyPath); expect(unknownReply.status()).toBe(200);
    const unknown = scannerHistorySchema.parse(await unknownReply.json()).current.find(row => row.scanId === frames[0]!.scanId)!;
    expect(unknown).toMatchObject({ rawPayload: pass.rawPayload, pairingId: setup.launch.pairing.id, armId: armed.armId, receipt: null, issuedPass: { issuedReference: pass.issuedReference } }); expect(unknown.operationId).toBeTruthy();
    const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${unknown.operationId}`); expect(originalReply.status()).toBe(200);
    const original = await originalReply.json(); expect(original.receipt.outcome.status).toBe("committed");
    await expect(reader.getByText(`Live status · Accepted · Boarded · seat ${selected.seat}`, { exact: true })).toBeVisible();
    await expect(result).toContainText("Outcome unknown");
    const other = roster.passengers.find(row => row.passengerLegId !== selected.passengerLegId && row.currentIssuedReference && !row.holdReason)!;
    await expect(reader.getByRole("button", { name: `Load pass for ${other.passengerName}, seat ${other.seat}`, exact: true })).toBeEnabled();
    const otherReply = reader.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + `/scanner/pairings/${setup.launch.pairing.id}/passes/${other.passengerLegId}`);
    await reader.getByRole("button", { name: `Load pass for ${other.passengerName}, seat ${other.seat}`, exact: true }).click(); expect((await otherReply).status()).toBe(200);
    await expect(result).toHaveAttribute("data-scan-id", frames[0]!.scanId);
    await expect(result).toContainText("Outcome unknown"); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    const replacedReply = await page.request.post(setup.root + "/scanner/pairings", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, flightLegId: setup.launch.pairing.flightLegId, replace: true } }); expect(replacedReply.status()).toBe(201);
    const replaced = scannerPairingReplySchema.parse(await replacedReply.json()); expect(replaced.pairing.id).not.toBe(setup.launch.pairing.id);
    await expect(reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveCount(0);
    const url = `/app/scanner?${new URLSearchParams({ realm: "named", workspaceId: setup.fixture.workspace.id, runId: setup.fixture.run.runId, pairingId: replaced.pairing.id, token: replaced.emulatorToken })}`;
    replacement = await openReader(page, url, frames);
    const replacementStateReply = await page.request.get(setup.root + `/scanner/state?pairingId=${replaced.pairing.id}`); expect(replacementStateReply.status()).toBe(200);
    const replacementState = scannerStateSchema.parse(await replacementStateReply.json()); expect(replacementState).toMatchObject({ armed: false, canScan: false, unresolvedScanId: unknown.scanId });
    const history = replacement.getByRole("region", { name: "Scanner history", exact: true });
    await expect(history).toBeVisible();
    await expect(history).toContainText("Previous pairing · 1");
    const previous = history.getByRole("region", { name: `Original scan ${unknown.scanId}`, exact: true });
    await expect(previous).toContainText("Outcome unknown"); await expect(previous).toContainText(setup.grant.readerId); await expect(previous).toContainText(setup.launch.pairing.id);
    const requested = replacement.waitForRequest(request => new URL(request.url()).pathname === setup.root + "/scanner/recover" && request.method() === "POST");
    const resolved = replacement.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/scanner/recover" && reply.request().method() === "POST");
    await previous.getByRole("button", { name: "Recover original scan", exact: true }).click();
    const presentation = { pairingId: setup.launch.pairing.id, scanId: frames[0]!.scanId, armId: armed.armId, rawPayload: pass.rawPayload };
    expect((await requested).postDataJSON()).toEqual(presentation);
    const recoveredReply = await resolved; expect(recoveredReply.status()).toBe(200);
    const recovery = scannerRecoveryReplySchema.parse(await recoveredReply.json()); expect(recovery.admission).toBe("admitted");
    if (recovery.admission !== "admitted") throw Error("The public original was already durably admitted.");
    expect(recovery.scan.receipt).toEqual(original.receipt); expect(recovery.scan.operationId).toBe(unknown.operationId);
    await expect(previous).toContainText("Boarded"); await expect(previous).toContainText(unknown.operationId!);
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1);
    expect(after.state.audit.filter(row => row.command === "boardPassenger" && row.operationId === unknown.operationId)).toHaveLength(1);
    const repeatReply = await page.request.post(setup.root + "/scanner/recover", { headers: setup.fixture.headers, data: presentation }); expect(repeatReply.status()).toBe(200);
    expect(scannerRecoveryReplySchema.parse(await repeatReply.json())).toEqual(recovery); expect((await setup.snapshot()).state).toEqual(after.state); expect(frames).toHaveLength(1);
    await info.attach("native-lost-reply-previous-original-and-effects", { body: JSON.stringify({ pairing: setup.launch.pairing, replaced: replaced.pairing, pass, frames, unknown, original, presentation, recovery, before, after }), contentType: "application/json" });
  } finally { await replacement?.close(); await reader.close(); setup.socket.close(); }
});

test("P17-02 Native reader reload retains an unsent exact presentation and Not received fences its delayed ingress without automatic resend", async ({ page }, info) => {
  const setup = await readerFixture(page); await openBoarding(setup);
  const presented: ScannerScanFrame[] = [], replies: ScannerServerFrame[] = [], firstFrame = Promise.withResolvers<ScannerScanFrame>();
  let server: WebSocketRoute | undefined, connections = 0;
  await page.context().routeWebSocket(url => url.pathname === setup.root + "/scanner/socket" && url.searchParams.get("role") === "emulator", route => {
    server = route.connectToServer(); connections++;
    const peer = server;
    peer.onMessage(message => { replies.push(scannerServerFrameSchema.parse(JSON.parse(String(message)))); route.send(message); });
    route.onMessage(message => {
      const frame = scannerScanFrameSchema.parse(JSON.parse(String(message))); presented.push(frame);
      if (presented.length === 1) firstFrame.resolve(frame);
      else peer.send(message);
    });
  });
  const reader = await openReader(page, setup.url, []);
  try {
    const rosterReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/roster`); expect(rosterReply.status()).toBe(200);
    const selected = scannerRosterSchema.parse(await rosterReply.json()).passengers.find(row => row.currentIssuedReference && !row.boarded && !row.holdReason)!; expect(selected).toBeTruthy();
    const loading = reader.waitForResponse(reply => new URL(reply.url()).pathname === `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${selected.passengerLegId}`);
    await reader.getByRole("button", { name: `Load pass for ${selected.passengerName}, seat ${selected.seat}`, exact: true }).click();
    const response = await loading; expect(response.status()).toBe(200); const pass = issuedPassSchema.parse(await response.json());
    const pausedReply = await page.request.get(`${setup.root}/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(pausedReply.status()).toBe(200); const paused = scannerStateSchema.parse(await pausedReply.json());
    const armedReply = await page.request.post(setup.root + "/scanner/arm", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, pairingId: setup.launch.pairing.id, armVersion: paused.armVersion } }); expect(armedReply.status()).toBe(200); const armed = scannerStateSchema.parse(await armedReply.json());
    const before = await setup.snapshot();
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    const frame = await firstFrame.promise, presentation = { pairingId: setup.launch.pairing.id, scanId: frame.scanId, armId: frame.armId, rawPayload: frame.rawPayload };
    expect(frame.rawPayload).toBe(pass.rawPayload); expect(frame.armId).toBe(armed.armId);
    await expect(reader.getByRole("status", { name: "Scanner result", exact: true })).toHaveAttribute("data-scan-id", frame.scanId);
    const historyPath = `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`, untouched = await page.request.get(historyPath); expect(untouched.status()).toBe(200); expect(scannerHistorySchema.parse(await untouched.json()).current).toEqual([]);
    expect((await setup.snapshot()).state).toEqual(before.state);
    await reader.reload();
    await expect(reader.getByRole("heading", { name: "Gate reader emulator", exact: true })).toBeVisible(); await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected");
    const feedback = reader.getByRole("status", { name: "Scanner result", exact: true });
    await expect(feedback).toHaveAttribute("data-scan-id", frame.scanId); await expect(feedback).toContainText("Outcome unknown");
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled(); expect(presented).toEqual([frame]); expect(connections).toBeGreaterThanOrEqual(2);
    const resolved = reader.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/scanner/recover" && reply.request().method() === "POST");
    await reader.getByRole("button", { name: "Recover original presentation", exact: true }).click();
    const recoveredReply = await resolved; expect(recoveredReply.status()).toBe(200); expect(recoveredReply.request().postDataJSON()).toEqual(presentation);
    const recovered = scannerRecoveryReplySchema.parse(await recoveredReply.json()); expect(recovered).toEqual({ admission: "not-received", scanId: frame.scanId, fenced: true });
    await expect(feedback).toContainText("Not received");
    const pausedAfterReply = await page.request.get(`${setup.root}/scanner/state?pairingId=${setup.launch.pairing.id}`); expect(pausedAfterReply.status()).toBe(200); const pausedAfter = scannerStateSchema.parse(await pausedAfterReply.json()); expect(pausedAfter).toMatchObject({ armed: false, canScan: false, unresolvedScanId: null });
    expect(server).toBeTruthy(); server!.send(JSON.stringify(frame));
    await expect.poll(() => replies.filter(reply => reply.type === "error" && reply.scanId === frame.scanId).length).toBe(1);
    expect(replies.find(reply => reply.type === "error" && reply.scanId === frame.scanId)).toMatchObject({ type: "error", scanId: frame.scanId, error: { code: "SCAN_ADMISSION_FENCED" } });
    const afterHistory = await page.request.get(historyPath); expect(afterHistory.status()).toBe(200); expect(scannerHistorySchema.parse(await afterHistory.json()).current).toEqual([]);
    const after = await setup.snapshot(); expect(after.state).toEqual(before.state); expect(presented).toEqual([frame]); await expect(feedback).toContainText("Not received");
    await info.attach("native-reload-pending-and-delayed-ingress-fence", { body: JSON.stringify({ presentation, pass, presented, connections, recovered, pausedAfter, replies, before, after, interpretation: "The first real document scan was held before service ingress. Reload reused the valid pairing and manually recovered the exact local intent; its immutable Not received fence rejected that original frame when later delivered over the current same-pairing public socket." }), contentType: "application/json" });
  } finally { await reader.close(); setup.socket.close(); }
});

test("P17-03 Native facilitator faults retain real wrong and outdated issuances, malformed no-command evidence and hidden committed Original recovery", async ({ page }, info) => {
  const setup = await readerFixture(page); await openBoarding(setup); const frames: ScannerScanFrame[] = [], reader = await openReader(page, setup.url, frames);
  const faults: unknown[] = [];
  try {
    const rosterReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/roster`); expect(rosterReply.status()).toBe(200);
    const roster = scannerRosterSchema.parse(await rosterReply.json()), before = await setup.snapshot();
    const selected = roster.passengers.find(person => {
      const seat = before.state.seats.find(seat => seat.flightLegId === flightId && seat.label === person.seat);
      return person.currentIssuedReference && !person.boarded && !person.holdReason && seat && before.state.seats.some(free => free.flightLegId === flightId && free.cabin === seat.cabin && !free.passengerLegId);
    })!; expect(selected).toBeTruthy();
    const passPath = `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${selected.passengerLegId}`;
    const loaded = reader.waitForResponse(reply => new URL(reply.url()).pathname === passPath);
    await reader.getByRole("button", { name: `Load pass for ${selected.passengerName}, seat ${selected.seat}`, exact: true }).click(); const passResponse = await loaded; expect(passResponse.status()).toBe(200); const first = issuedPassSchema.parse(await passResponse.json());
    await reader.getByText("Loaded decoded payload", { exact: true }).click(); await expect(reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(first.rawPayload);
    const panel = reader.getByRole("region", { name: "Facilitator faults", exact: true }); await expect(panel).toBeVisible();
    for (const label of ["Load wrong-flight pass", "Load outdated pass", "Load malformed payload", "Hide next boarding reply"]) await expect(panel.getByRole("button", { name: label, exact: true })).toBeVisible();
    async function fault(kind: string, label: string, status = 200) {
      const requested = reader.waitForResponse(reply => new URL(reply.url()).pathname.endsWith("/faults") && reply.request().postDataJSON().fault === kind);
      await panel.getByRole("button", { name: label, exact: true }).click(); const response = await requested; expect(response.status()).toBe(status); const body = await response.json(); faults.push({ kind, status, body }); return body;
    }
    expect(await fault("outdated-pass", "Load outdated pass", 422)).toMatchObject({ error: { code: "FAULT_PASS_UNAVAILABLE" } }); await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(first.issuedReference);
    const leg = before.state.passengerLegs.find(row => row.id === selected.passengerLegId)!, originalSeat = before.state.seats.find(row => row.flightLegId === flightId && row.label === leg.seat)!, free = before.state.seats.find(row => row.flightLegId === flightId && row.cabin === originalSeat.cabin && !row.passengerLegId)!;
    await setup.command("assignSeat", { passengerLegId: leg.id, seat: free.label }, { passengerLegRevision: leg.revision, targetSeatRevision: free.revision });
    const atB = await setup.snapshot(), changedLeg = atB.state.passengerLegs.find(row => row.id === leg.id)!, vacated = atB.state.seats.find(row => row.flightLegId === flightId && row.label === originalSeat.label)!;
    await setup.command("assignSeat", { passengerLegId: leg.id, seat: originalSeat.label }, { passengerLegRevision: changedLeg.revision, targetSeatRevision: vacated.revision });
    await expect(reader.getByText("Newer pass available", { exact: true })).toBeVisible(); await expect(reader.getByLabel("Loaded seat", { exact: true })).toHaveText(first.seat); await expect(reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText(first.rawPayload);
    const pausedReply = await page.request.get(`${setup.root}/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(pausedReply.status()).toBe(200); const paused = scannerStateSchema.parse(await pausedReply.json());
    const armedReply = await page.request.post(setup.root + "/scanner/arm", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, pairingId: setup.launch.pairing.id, armVersion: paused.armVersion } }); expect(armedReply.status()).toBe(200); const armed = scannerStateSchema.parse(await armedReply.json());
    expect(scannerFaultReplySchema.parse(await fault("lost-reply", "Hide next boarding reply"))).toEqual({ fault: "lost-reply", armed: true });
    const result = reader.getByRole("status", { name: "Scanner result", exact: true });
    async function scan(rawPayload: string, code: string, count: number) {
      await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
      await expect.poll(() => frames.length).toBe(count); expect(frames[count - 1]).toMatchObject({ type: "scan", armId: armed.armId, rawPayload }); await expect(result).toHaveAttribute("data-scan-id", frames[count - 1]!.scanId); await expect(result).toContainText(code);
    }
    await scan(first.rawPayload, "DOCUMENT_OUTDATED", 1);
    const wrong = scannerFaultReplySchema.parse(await fault("wrong-flight", "Load wrong-flight pass")); expect("rawPayload" in wrong).toBe(true); if (!("rawPayload" in wrong) || !wrong.issuedPass) throw Error("The wrong-flight sample must retain a real issued pass.");
    expect(wrong.issuedPass.flight.id).not.toBe(flightId); expect(new TextDecoder().decode(await decodePdf417(Buffer.from(wrong.issuedPass.barcode!.dataUrl.split(",")[1]!, "base64")))).toBe(wrong.rawPayload);
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(wrong.issuedPass.issuedReference); await scan(wrong.rawPayload, "WRONG_FLIGHT", 2);
    const malformed = scannerFaultReplySchema.parse(await fault("malformed-payload", "Load malformed payload")); expect(malformed).toEqual({ fault: "malformed-payload", issuedPass: null, rawPayload: "M1MALFORMED" });
    await expect(reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveCount(0); await expect(reader.getByLabel("Loaded decoded payload", { exact: true })).toHaveText("M1MALFORMED"); await scan("M1MALFORMED", "BCBP_MALFORMED", 3);
    await expect(result).toContainText("No issued pass"); await expect(result).toContainText("No boarding request");
    const old = scannerFaultReplySchema.parse(await fault("outdated-pass", "Load outdated pass")); if (!("rawPayload" in old) || !old.issuedPass) throw Error("The outdated sample must be a retained issuance."); expect(old.issuedPass.documentRevision).toBeGreaterThan(first.documentRevision); expect(old.issuedPass.seat).toBe(free.label);
    expect(new TextDecoder().decode(await decodePdf417(Buffer.from(old.issuedPass.barcode!.dataUrl.split(",")[1]!, "base64")))).toBe(old.rawPayload); await scan(old.rawPayload, "DOCUMENT_OUTDATED", 4);
    expect((await setup.snapshot()).state.passengerLegs.filter(person => person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.boarded).length);
    const latest = reader.waitForResponse(reply => new URL(reply.url()).pathname === passPath); await reader.getByRole("button", { name: "Load latest", exact: true }).click(); const latestReply = await latest; expect(latestReply.status()).toBe(200); const current = issuedPassSchema.parse(await latestReply.json());
    expect(current.seat).toBe(first.seat); expect(current.issuedReference).not.toBe(first.issuedReference); expect(current.rawPayload.slice(0, 119)).toBe(first.rawPayload.slice(0, 119));
    await scan(current.rawPayload, "Outcome unknown", 5); await expect(result).not.toContainText("Boarded"); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    const historyReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(historyReply.status()).toBe(200); const history = scannerHistorySchema.parse(await historyReply.json()); expect(history.current).toHaveLength(5);
    const malformedRecord = history.current.find(row => row.scanId === frames[2]!.scanId)!; expect(malformedRecord).toMatchObject({ rawPayload: "M1MALFORMED", issuedPass: null, operationId: null, receipt: null, error: { code: "BCBP_MALFORMED" } });
    const unknown = history.current.find(row => row.scanId === frames[4]!.scanId)!; expect(unknown).toMatchObject({ status: "outcome-unknown", rawPayload: current.rawPayload, receipt: null, issuedPass: { issuedReference: current.issuedReference } });
    for (const frame of frames.slice(0, 4).filter(frame => frame.scanId !== malformedRecord.scanId)) {
      const original = history.current.find(row => row.scanId === frame.scanId)!; expect(original.receipt?.outcome.status).toBe("rejected"); const exact = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${original.operationId}`); expect(exact.status()).toBe(200); expect((await exact.json()).receipt).toEqual(original.receipt);
    }
    const exact = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${unknown.operationId}`); expect(exact.status()).toBe(200); const original = await exact.json(); expect(original.receipt.outcome.status).toBe("committed");
    const resolved = reader.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/scanner/recover"); await reader.getByRole("button", { name: "Recover original presentation", exact: true }).click(); const recoveredReply = await resolved; expect(recoveredReply.status()).toBe(200); expect(recoveredReply.request().postDataJSON()).toEqual({ pairingId: setup.launch.pairing.id, scanId: frames[4]!.scanId, armId: armed.armId, rawPayload: current.rawPayload });
    const recovered = scannerRecoveryReplySchema.parse(await recoveredReply.json()); expect(recovered.admission).toBe("admitted"); if (recovered.admission !== "admitted") throw Error("The committed original must be retained."); expect(recovered.scan.receipt).toEqual(original.receipt); await expect(result).toContainText("Boarded");
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(person => person.boarded)).toHaveLength(before.state.passengerLegs.filter(person => person.boarded).length + 1); expect(after.state.audit.filter(row => row.operationId === unknown.operationId)).toHaveLength(1); expect(new Set(frames.map(frame => frame.scanId)).size).toBe(5);
    await info.attach("native-four-faults-supersession-and-original-effects", { body: JSON.stringify({ first, wrong, malformed, old, current, faults, frames, history, original, recovered, before, after }), contentType: "application/json" });
  } finally { await reader.close(); setup.socket.close(); }
});

test("P17-04 Native external decoded input preserves exact unmatched Current and Previous Originals without an issuance, command or boarding effect", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await readerFixture(page); await openBoarding(setup);
  const frames: ScannerScanFrame[] = [], reader = await openReader(page, setup.url, frames);
  const fixture = JSON.parse(await readFile(new URL("../fixtures/scanner/bcbp-golden.json", import.meta.url), "utf8"));
  const rawPayload: string = fixture.external.rawPayload; expect(rawPayload.endsWith("UNREGISTERED   ")).toBe(true);
  let fresh: Page | undefined;
  try {
    // The frozen decoded-input boundary supplies only external input bytes.
    // Admission, matching, history, recovery and effects use the real service.
    await reader.route(url => url.pathname === `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/faults`, async route => {
      expect(route.request().postDataJSON()).toEqual({ fault: "malformed-payload" });
      const response = await route.fetch(); expect(response.status()).toBe(200); const sample = await response.json(); expect(sample.issuedPass).toBeNull();
      await route.fulfill({ response, json: { ...sample, rawPayload } });
    }, { times: 1 });
    await reader.getByRole("region", { name: "Facilitator faults", exact: true }).getByRole("button", { name: "Load malformed payload", exact: true }).click();
    expect(await reader.getByLabel("Loaded decoded payload", { exact: true }).textContent()).toBe(rawPayload);
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveCount(0);
    const pausedReply = await page.request.get(`${setup.root}/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(pausedReply.status()).toBe(200); const paused = scannerStateSchema.parse(await pausedReply.json());
    const armReply = await page.request.post(setup.root + "/scanner/arm", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, pairingId: setup.launch.pairing.id, armVersion: paused.armVersion } }); expect(armReply.status()).toBe(200); const armed = scannerStateSchema.parse(await armReply.json()), before = await setup.snapshot();
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    const feedback = reader.getByRole("status", { name: "Scanner result", exact: true }); await expect(feedback).toContainText("UNKNOWN_ISSUED_PASS"); await expect.poll(() => frames.length).toBe(1); expect(frames[0]).toMatchObject({ type: "scan", rawPayload, armId: armed.armId });
    const historyReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`); expect(historyReply.status()).toBe(200);
    const original = scannerHistorySchema.parse(await historyReply.json()).current.find(row => row.scanId === frames[0]!.scanId)!;
    expect(original).toMatchObject({ status: "rejected", rawPayload, issuedPass: null, operationId: null, receipt: null, flightLegId: flightId, error: { code: "UNKNOWN_ISSUED_PASS" } });
    const presentation = { pairingId: original.pairingId, scanId: original.scanId, armId: original.armId, rawPayload };
    async function inspectAndRecover(tab: Page) {
      const row = tab.getByRole("region", { name: `Original scan ${original.scanId}`, exact: true });
      await expect(row).toContainText("No issued pass"); await expect(row).toContainText("No boarding request"); await expect(row).toContainText(flightId);
      await row.getByText("Original decoded payload", { exact: true }).click(); expect(await row.locator("pre").textContent()).toBe(rawPayload);
      const resolved = tab.waitForResponse(reply => new URL(reply.url()).pathname === setup.root + "/scanner/recover" && reply.request().method() === "POST");
      await row.getByRole("button", { name: "Recover original scan", exact: true }).click(); const reply = await resolved; expect(reply.status()).toBe(200); expect(reply.request().postDataJSON()).toEqual(presentation);
      expect(scannerRecoveryReplySchema.parse(await reply.json())).toEqual({ admission: "admitted", scan: original });
      await expect(tab.getByRole("status", { name: "Scanner result", exact: true })).toHaveAttribute("data-scan-id", original.scanId);
      await expect(tab.getByRole("status", { name: "Scanner result", exact: true })).toContainText("UNKNOWN_ISSUED_PASS");
    }
    await inspectAndRecover(reader);
    const replacedReply = await page.request.post(setup.root + "/scanner/pairings", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, flightLegId: flightId, replace: true } }); expect(replacedReply.status()).toBe(201); const replaced = scannerPairingReplySchema.parse(await replacedReply.json());
    const url = `/app/scanner?${new URLSearchParams({ realm: "named", workspaceId: setup.fixture.workspace.id, runId: setup.fixture.run.runId, pairingId: replaced.pairing.id, token: replaced.emulatorToken })}`;
    fresh = await openReader(page, url, frames); await expect(fresh.getByRole("region", { name: "Scanner history", exact: true })).toContainText("Previous pairing · 1"); await inspectAndRecover(fresh);
    const after = await setup.snapshot(); expect(after.state).toEqual(before.state); expect(frames).toHaveLength(1);
    await info.attach("native-external-unmatched-current-previous-no-command", { body: JSON.stringify({ original, presentation, replaced: replaced.pairing, frames, before, after }), contentType: "application/json" });
  } finally { await fresh?.close(); await reader.close(); setup.socket.close(); }
});

test("P17-05 Native held older recovery and history preserve the newer unknown intent and its independent recovery loading", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const setup = await readerFixture(page); await openBoarding(setup);
  let unknownId = "", holdNewerNotification = false;
  const heldNotifications: string[] = [], peers: { send(message: string): void }[] = [];
  await page.context().routeWebSocket(url => url.pathname === setup.root + "/scanner/socket" && url.searchParams.get("role") === "emulator", route => {
    const peer = route.connectToServer(); peers.push(route);
    peer.onMessage(message => {
      const frame = scannerServerFrameSchema.parse(JSON.parse(String(message)));
      if (holdNewerNotification && frame.type === "scan" && frame.scan.scanId === unknownId) heldNotifications.push(String(message));
      else route.send(message);
    });
  });
  const frames: ScannerScanFrame[] = [], reader = await openReader(page, setup.url, frames);
  const oldRelease = Promise.withResolvers<void>(), historyRelease = Promise.withResolvers<void>(), newRelease = Promise.withResolvers<void>();
  const oldEntered = Promise.withResolvers<ReturnType<typeof scannerRecoveryReplySchema.parse>>(), historyEntered = Promise.withResolvers<ReturnType<typeof scannerHistorySchema.parse>>(), newEntered = Promise.withResolvers<ReturnType<typeof scannerRecoveryReplySchema.parse>>();
  try {
    const rosterReply = await page.request.get(`${setup.root}/scanner/pairings/${setup.launch.pairing.id}/roster`); expect(rosterReply.status()).toBe(200);
    const selected = scannerRosterSchema.parse(await rosterReply.json()).passengers.find(row => row.currentIssuedReference && !row.boarded && !row.holdReason)!; expect(selected).toBeTruthy();
    const before = await setup.snapshot(), faults = reader.getByRole("region", { name: "Facilitator faults", exact: true });
    await faults.getByRole("button", { name: "Load wrong-flight pass", exact: true }).click();
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toBeVisible();
    const stateReply = await page.request.get(`${setup.root}/scanner/state?gateContextId=${setup.grant.gateContextId}`); expect(stateReply.status()).toBe(200);
    const paused = scannerStateSchema.parse(await stateReply.json()), armReply = await page.request.post(setup.root + "/scanner/arm", { headers: setup.fixture.headers, data: { gateContextId: setup.grant.gateContextId, pairingId: setup.launch.pairing.id, armVersion: paused.armVersion } }); expect(armReply.status()).toBe(200);
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    const feedback = reader.getByRole("status", { name: "Scanner result", exact: true }); await expect(feedback).toContainText("WRONG_FLIGHT");
    const historyPath = `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/history`, firstHistory = await page.request.get(historyPath); expect(firstHistory.status()).toBe(200);
    const older = scannerHistorySchema.parse(await firstHistory.json()).current.find(row => row.scanId === frames[0]!.scanId)!; expect(older).toMatchObject({ status: "rejected", error: { code: "WRONG_FLIGHT" }, receipt: { outcome: { status: "rejected", code: "WRONG_FLIGHT" } } }); expect(older.operationId).toBeTruthy();
    const rejectedOriginalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${older.operationId}`); expect(rejectedOriginalReply.status()).toBe(200); const rejectedOriginal = await rejectedOriginalReply.json(); expect(older.receipt).toEqual(rejectedOriginal.receipt); expect((await setup.snapshot()).state.passengerLegs).toEqual(before.state.passengerLegs);
    const olderPresentation = { pairingId: older.pairingId, scanId: older.scanId, armId: older.armId, rawPayload: older.rawPayload };
    const oldRow = reader.getByRole("region", { name: `Original scan ${older.scanId}`, exact: true }), oldButton = oldRow.getByRole("button", { name: "Recover original scan", exact: true });
    await reader.route(url => url.pathname === setup.root + "/scanner/recover", async route => {
      const presentation = route.request().postDataJSON(), response = await route.fetch(); expect(response.status()).toBe(200);
      const recovered = scannerRecoveryReplySchema.parse(await response.json()); expect(recovered.admission).toBe("admitted");
      if (presentation.scanId === older.scanId) {
        expect(presentation).toEqual(olderPresentation); oldEntered.resolve(recovered); await oldRelease.promise;
      } else {
        expect(presentation.scanId).toBe(unknownId); newEntered.resolve(recovered); await newRelease.promise;
      }
      try { await route.fulfill({ response }); } catch { /* Teardown closes held reads without installing them. */ }
    });
    await reader.route(url => url.pathname === historyPath, async route => {
      const response = await route.fetch(); expect(response.status()).toBe(200); const history = scannerHistorySchema.parse(await response.json());
      expect(history.current).toEqual([older]); historyEntered.resolve(history); await historyRelease.promise;
      try { await route.fulfill({ response }); } catch { /* Teardown closes held reads without installing them. */ }
    }, { times: 1 });
    await oldButton.click(); const heldOlder = await oldEntered.promise; await expect(oldButton).toBeDisabled();
    await reader.getByRole("button", { name: "Refresh scanner history", exact: true }).click(); const heldHistory = await historyEntered.promise;
    const loading = reader.waitForResponse(response => new URL(response.url()).pathname === `${setup.root}/scanner/pairings/${setup.launch.pairing.id}/passes/${selected.passengerLegId}`);
    await reader.getByRole("button", { name: `Load pass for ${selected.passengerName}, seat ${selected.seat}`, exact: true }).click(); const loadedReply = await loading; expect(loadedReply.status()).toBe(200); const pass = issuedPassSchema.parse(await loadedReply.json()); expect(pass.rawPayload).not.toBe(older.rawPayload);
    await faults.getByRole("button", { name: "Hide next boarding reply", exact: true }).click();
    await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled(); await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click();
    await expect(feedback).toContainText("Outcome unknown"); await expect.poll(() => frames.length).toBe(2); unknownId = frames[1]!.scanId;
    await expect(feedback).toHaveAttribute("data-scan-id", unknownId); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    const latestReply = await page.request.get(historyPath); expect(latestReply.status()).toBe(200); const unknown = scannerHistorySchema.parse(await latestReply.json()).current.find(row => row.scanId === unknownId)!;
    expect(unknown).toMatchObject({ status: "outcome-unknown", receipt: null, rawPayload: pass.rawPayload, issuedPass: { issuedReference: pass.issuedReference } }); expect(unknown.operationId).toBeTruthy();
    const originalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${unknown.operationId}`); expect(originalReply.status()).toBe(200); const original = await originalReply.json(); expect(original.receipt.outcome.status).toBe("committed");
    await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected");
    const currentHistory = reader.waitForResponse(response => new URL(response.url()).pathname === historyPath);
    await reader.getByRole("button", { name: "Refresh scanner history", exact: true }).click(); expect((await currentHistory).status()).toBe(200);
    await expect(reader.getByRole("region", { name: `Original scan ${unknown.scanId}`, exact: true })).toContainText("Outcome unknown");
    holdNewerNotification = true;
    const newButton = reader.getByRole("button", { name: "Recover original presentation", exact: true }); await newButton.click(); const heldNewer = await newEntered.promise; await expect(newButton).toBeDisabled();
    const oldDelivered = reader.waitForResponse(response => new URL(response.url()).pathname === setup.root + "/scanner/recover" && response.request().postDataJSON()?.scanId === older.scanId), historyDelivered = reader.waitForResponse(response => new URL(response.url()).pathname === historyPath);
    oldRelease.resolve(); historyRelease.resolve(); await (await oldDelivered).finished(); await (await historyDelivered).finished();
    await expect(oldButton).toBeEnabled(); await expect(newButton).toBeDisabled();
    await expect(feedback).toHaveAttribute("data-scan-id", unknown.scanId); await expect(feedback).toContainText("Outcome unknown"); await expect(feedback).not.toContainText("WRONG_FLIGHT");
    await expect(reader.getByRole("region", { name: `Original scan ${unknown.scanId}`, exact: true })).toContainText("Outcome unknown");
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(pass.issuedReference);
    const recoveredDelivery = reader.waitForResponse(response => new URL(response.url()).pathname === setup.root + "/scanner/recover" && response.request().postDataJSON()?.scanId === unknown.scanId); newRelease.resolve(); const recoveredReply = await recoveredDelivery; expect(recoveredReply.status()).toBe(200);
    expect(recoveredReply.request().postDataJSON()).toEqual({ pairingId: unknown.pairingId, scanId: unknown.scanId, armId: unknown.armId, rawPayload: pass.rawPayload });
    const recovered = scannerRecoveryReplySchema.parse(await recoveredReply.json()); expect(recovered.admission).toBe("admitted"); if (recovered.admission !== "admitted") throw Error("The newer Original was independently committed."); expect(recovered.scan.receipt).toEqual(original.receipt);
    expect(heldNotifications.map(message => scannerServerFrameSchema.parse(JSON.parse(message)))).toContainEqual({ type: "scan", scan: recovered.scan });
    holdNewerNotification = false; for (const message of heldNotifications) peers.at(-1)!.send(message);
    await expect(feedback).toHaveAttribute("data-scan-id", unknown.scanId); await expect(feedback).toContainText("Boarded");
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1); expect(after.state.audit.filter(row => row.operationId === unknown.operationId)).toHaveLength(1); expect(frames).toHaveLength(2);
    await info.attach("native-held-older-history-recovery-and-newer-original", { body: JSON.stringify({ older, rejectedOriginal, olderPresentation, heldOlder, heldHistory, pass, unknown, heldNewer, heldNotifications: heldNotifications.map(message => scannerServerFrameSchema.parse(JSON.parse(message))), original, recovered, frames, before, after }), contentType: "application/json" });
  } finally { oldRelease.resolve(); historyRelease.resolve(); newRelease.resolve(); await reader.close(); setup.socket.close(); }
});
