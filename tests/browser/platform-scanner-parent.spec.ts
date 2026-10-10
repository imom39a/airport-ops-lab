import { test, expect } from "@playwright/test";
import { scannerHistorySchema, scannerStateSchema } from "@airline/contracts/scanner";
import { nativeOperating } from "./support/product-home";
import { loadNativeIssuedPass, nativePairedReader, openNativeReader, openReaderSetup } from "./support/native-reader-ui";

test("P16-06 Native background Gate stays armed while task return, valid reader reconnect and fresh Gate reload retain distinct pairing lifetimes", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const connections: string[] = []; let disconnect: (() => Promise<void>) | undefined;
  await page.context().routeWebSocket(url => url.pathname.endsWith("/scanner/socket") && url.searchParams.get("role") === "emulator", route => {
    const server = route.connectToServer(); connections.push(route.url());
    disconnect = async () => { await server.close({ code: 4000, reason: "Controlled transport interruption" }); await route.close({ code: 4000 }); };
  });
  const setup = await nativePairedReader(page), { reader, panel, root, launch, frames } = setup;
  let fresh: Awaited<ReturnType<typeof openNativeReader>> | undefined;
  try {
    const { selected, pass } = await loadNativeIssuedPass(reader, root, launch.pairing.id);
    const state = async (pairingId = launch.pairing.id) => {
      const reply = await page.request.get(`${root}/scanner/state?pairingId=${pairingId}`); expect(reply.status()).toBe(200); return scannerStateSchema.parse(await reply.json());
    };
    await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(panel).toContainText("Armed");
    const armed = await state(), before = await setup.snapshot(); expect(armed).toMatchObject({ armed: true, canScan: true, emulatorOnline: true, gateOnline: true });
    const lifecycle = await page.context().newCDPSession(page); await reader.bringToFront(); await lifecycle.send("Page.setWebLifecycleState", { state: "frozen" });
    try {
      await reader.getByRole("button", { name: "Scan loaded pass", exact: true }).click(); await expect(reader.getByRole("status", { name: "Scanner result", exact: true })).toContainText("Boarded");
    } finally { await lifecycle.send("Page.setWebLifecycleState", { state: "active" }); }
    await expect(panel.getByRole("status", { name: "Latest reader result", exact: true })).toContainText("Boarding completed"); expect(frames).toHaveLength(1); expect(frames[0]!.rawPayload).toBe(pass.rawPayload); expect(frames[0]!.armId).toBe(armed.armId);
    const historyReply = await page.request.get(`${root}/scanner/pairings/${launch.pairing.id}/history`); expect(historyReply.status()).toBe(200); const original = scannerHistorySchema.parse(await historyReply.json()).current.find(row => row.scanId === frames[0]!.scanId)!;
    expect(original).toMatchObject({ status: "boarded", pairingId: launch.pairing.id, rawPayload: pass.rawPayload, issuedPass: { issuedReference: pass.issuedReference } }); expect(original.operationId).toBeTruthy();
    const canonicalReply = await page.request.get(`${nativeOperating}/originals/runs/${setup.fixture.run.runId}/operations/${original.operationId}`); expect(canonicalReply.status()).toBe(200); const canonical = await canonicalReply.json(); expect(original.receipt).toEqual(canonical.receipt);
    await openReaderSetup(panel);
    const duplicatePopup = page.waitForEvent("popup"), duplicateResponse = page.waitForResponse(reply => new URL(reply.url()).pathname === root + "/scanner/pairings" && reply.request().method() === "POST");
    await panel.getByRole("button", { name: "Open emulator", exact: true }).click(); const rejected = await duplicatePopup, duplicate = await duplicateResponse; expect(duplicate.status()).toBe(409); expect(await duplicate.json()).toMatchObject({ error: { code: "PAIRING_EXISTS" } }); await expect.poll(() => rejected.isClosed()).toBe(true); expect(new URL(reader.url()).searchParams.get("pairingId")).toBe(launch.pairing.id);
    await page.getByRole("tab", { name: "Manifest", exact: true }).click(); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled(); expect(await state()).toMatchObject({ armed: false, canScan: false });
    await page.getByRole("tab", { name: "Boarding", exact: true }).click(); await expect(panel).toContainText("Paused"); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    const rearmed = await state(); expect(disconnect).toBeTruthy(); await disconnect!(); await expect.poll(() => connections.length).toBeGreaterThanOrEqual(2);
    await expect(reader.getByRole("region", { name: "Paired reader context", exact: true })).toContainText("Connected"); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    expect(new Set(connections).size).toBe(1); expect(new URL(reader.url()).searchParams.get("pairingId")).toBe(launch.pairing.id); await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveText(pass.issuedReference); expect(await state()).toMatchObject({ armed: true, armId: rearmed.armId, canScan: true });
    await page.reload(); await expect(page.getByRole("heading", { name: "Gate", exact: true, level: 1 })).toBeVisible(); await expect(panel).toContainText("Gate connected");
    await expect(reader.getByLabel("Loaded issuance", { exact: true })).toHaveCount(0); await expect(reader.getByRole("img", { name: "PDF417 for loaded boarding pass", exact: true })).toHaveCount(0); await expect(reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    const retired = await state(); expect(retired).toMatchObject({ pairing: { id: launch.pairing.id, status: "revoked" }, armed: false, canScan: false });
    fresh = await openNativeReader(page, panel, root, "Open emulator", []); expect(fresh.launch.pairing.id).not.toBe(launch.pairing.id); expect(fresh.launch.pairing.gateContextId).not.toBe(launch.pairing.gateContextId); expect(fresh.launch.pairing.readerId).toBe(launch.pairing.readerId); expect(fresh.launch.pairing.workstationId).toBe(launch.pairing.workstationId);
    const refreshed = await state(fresh.launch.pairing.id); expect(refreshed).toMatchObject({ armed: false, canScan: false }); await loadNativeIssuedPass(fresh.reader, root, fresh.launch.pairing.id, selected.passengerLegId); await expect(fresh.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeDisabled();
    await panel.getByRole("button", { name: "Arm reader", exact: true }).click(); await expect(fresh.reader.getByRole("button", { name: "Scan loaded pass", exact: true })).toBeEnabled();
    const after = await setup.snapshot(); expect(after.state.passengerLegs.filter(row => row.boarded)).toHaveLength(before.state.passengerLegs.filter(row => row.boarded).length + 1); expect(after.state.audit.filter(row => row.operationId === original.operationId)).toHaveLength(1); expect(frames).toHaveLength(1);
    await info.attach("native-background-task-reconnect-reload-original", { body: JSON.stringify({ pass, armed, original, canonical, rearmed, retired, refreshed, freshPairing: fresh.launch.pairing, connections, frames, before, after }), contentType: "application/json" });
  } finally { await fresh?.reader.close(); await reader.close(); }
});
