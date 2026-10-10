import { test, expect } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { commandEnvelopeSchema, operatingWorkstationsSchema, originalRunResultSchema, receiptSchema, snapshotSchema } from "@airline/contracts";
import { nativeHomeFixture, openHomeRun, currentNativeRun, nativeOperating } from "./support/product-home.js";

test("P22-06 Native Gate keeps boarding disabled through reopened transport headers until the actual head and replay arrive", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:fidelity-revalidation.spec.ts:149:single" });
  await page.addInitScript(() => {
    const Native = window.EventSource;
    const state = { held: false, opens: 0, sources: [] as EventSource[], frames: [] as (() => void)[] };
    Object.defineProperty(window, "__nativeGateReplay", { value: state });
    window.EventSource = class extends Native {
      constructor(url: string | URL, options?: EventSourceInit) {
        super(url, options); state.sources.push(this);
        super.addEventListener("open", () => { state.opens++; });
        const add = this.addEventListener.bind(this);
        this.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
          if (!listener) return;
          if (!["delivery.status", "transaction"].includes(type)) { add(type, listener, options); return; }
          add(type, event => {
            const deliver = () => typeof listener === "function" ? listener.call(this, event) : listener.handleEvent(event);
            if (state.held) state.frames.push(deliver); else deliver();
          }, options);
        }) as EventSource["addEventListener"];
      }
    };
  });
  const submitted: ReturnType<typeof commandEnvelopeSchema.parse>[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/commands")) submitted.push(commandEnvelopeSchema.parse(request.postDataJSON()));
  });
  const fixture = await nativeHomeFixture(page), root = `${nativeOperating}/runs/${fixture.run.runId}`, flightId = "leg-102-20261004";
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, gate: { enabled: true, available: true }, lab: { enabled: true, available: true } }));
  await openHomeRun(page, fixture);
  const lobby = operatingWorkstationsSchema.parse(await (await page.request.get(root + "/workstations")).json()).workstations.find(row => row.mode === "lobby")!;
  const advance = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "advance", workstationId: lobby.workstationId, expected: {}, payload: { flightLegId: flightId, milestone: "boarding-open" } });
  expect([200, 202]).toContain((await page.request.post(root + "/commands", { headers: fixture.headers, data: advance })).status());
  await expect.poll(async () => originalRunResultSchema.parse(await (await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${advance.operationId}`)).json()).receipt.outcome.status).toBe("committed");
  await page.goto(`/app/workspaces/${fixture.workspace.id}/gate/flights/${flightId}/boarding?runId=${fixture.run.runId}`);
  const initial = await currentNativeRun(page, fixture.run.runId), flight = initial.state.flights.find(row => row.id === flightId)!;
  for (const label of ["Gate prepared", `Aircraft ${flight.aircraftId} acknowledged`, `Reader at ${flight.gate} acknowledged`]) {
    const box = page.getByRole("checkbox", { name: label, exact: true }); await box.click(); await expect(box).toBeChecked();
  }
  await page.getByRole("button", { name: "Start boarding", exact: true }).click();
  const scanner = page.getByRole("textbox", { name: "Scan virtual boarding token", exact: true });
  const before = await currentNativeRun(page, fixture.run.runId), token = before.state.boardingDocuments.find(row => row.passengerLegId === "pax-005-leg-102")!.token;
  await scanner.fill(token); await scanner.focus(); await expect(page.getByRole("button", { name: "Board", exact: true })).toBeEnabled();
  const opens = await page.evaluate(() => (window as unknown as { __nativeGateReplay: { opens: number } }).__nativeGateReplay.opens);
  const cookie = (await page.context().cookies()).map(row => `${row.name}=${row.value}`).join("; "), origin = new URL(page.url()).origin;
  const headers = { ...fixture.headers, Cookie: cookie, "Content-Type": "application/json" };
  await page.context().setOffline(true);
  await page.evaluate(() => {
    const state = (window as unknown as { __nativeGateReplay: { held: boolean; sources: EventSource[] } }).__nativeGateReplay; state.held = true;
    for (const stream of state.sources) if (stream.readyState !== EventSource.CLOSED) stream.dispatchEvent(new Event("error"));
  });
  await expect(page.getByText("Reconnecting", { exact: true }).first()).toBeVisible(); await expect(page.getByRole("button", { name: "Board", exact: true })).toBeDisabled();
  // The external control reads its own current authority. The disconnected UI
  // keeps its earlier head until the held real replay is deliberately delivered.
  const currentReply = await fetch(origin + root + "/snapshot", { headers }); expect(currentReply.status).toBe(200);
  const current = snapshotSchema.parse(await currentReply.json());
  const gateOwner = operatingWorkstationsSchema.parse(await (await fetch(origin + root + "/workstations", { headers })).json()).workstations.find(row => row.mode === "gate")!;
  expect(gateOwner).toBeTruthy();
  const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "changeGateAndDelay", workstationId: gateOwner.workstationId, expected: { flightRevision: current.state.flights.find(row => row.id === flightId)!.revision }, payload: { flightLegId: flightId, gate: "B18", delayMinutes: 15 } });
  const changed = await fetch(origin + root + "/commands", { method: "POST", headers, body: JSON.stringify(envelope) }); const rawChange = await changed.text();
  await info.attach("external-gate-control-result", { body: JSON.stringify({ status: changed.status, body: JSON.parse(rawChange), envelope, observedCursor: current.cursor }), contentType: "application/json" });
  expect(changed.status, rawChange).toBe(200); expect(receiptSchema.parse(JSON.parse(rawChange)).outcome.status).toBe("committed");
  await page.context().setOffline(false);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nativeGateReplay: { opens: number } }).__nativeGateReplay.opens)).toBeGreaterThan(opens);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nativeGateReplay: { frames: unknown[] } }).__nativeGateReplay.frames.length)).toBeGreaterThan(0);
  await expect(page.getByText("Reconnecting", { exact: true }).first()).toBeVisible(); await expect(page.getByRole("button", { name: "Board", exact: true })).toBeDisabled();
  await expect(scanner).toHaveValue(token); await expect(scanner).toBeFocused();
  await page.evaluate(() => { const state = (window as unknown as { __nativeGateReplay: { held: boolean; frames: (() => void)[] } }).__nativeGateReplay; state.held = false; for (const deliver of state.frames.splice(0)) deliver(); });
  await expect(page.getByText("Current", { exact: true }).first()).toBeVisible(); await expect(page.getByRole("button", { name: "Bind reader to B18", exact: true })).toBeVisible(); await expect(scanner).toHaveValue(token);
  const afterReply = await page.request.get(root + "/snapshot", { maxRetries: 1 }); expect(afterReply.status()).toBe(200); const after = snapshotSchema.parse(await afterReply.json());
  // Background boarding can settle after Start boarding. The retained token
  // must never submit a manual scan while current authority is unavailable.
  expect(submitted.filter(row => row.command === "boardPassenger")).toEqual([]);
  expect(after.state.audit.filter(row => row.command === "boardPassenger" && row.actorId === fixture.actorId)).toEqual([]);
  expect(after.state.passengerLegs.find(row => row.id === "pax-005-leg-102")).toEqual(current.state.passengerLegs.find(row => row.id === "pax-005-leg-102"));
  expect(after.state.passengerLegs.find(row => row.id === "pax-005-leg-102")!.boarded).toBe(false);
  expect(after.state.boardingDocuments).toEqual(current.state.boardingDocuments);
  expect(after.state.audit.filter(row => row.operationId === envelope.operationId)).toHaveLength(1);
  await info.attach("native-gate-reopened-headers-current-head", { body: JSON.stringify({ before: before.cursor, after: after.cursor, retainedToken: token, envelope, actualFlight: after.state.flights.find(row => row.id === flightId), submitted, observedPassengers: current.state.passengerLegs, finalPassengers: after.state.passengerLegs, backgroundBoarding: after.state.audit.filter(row => row.command === "boardPassenger" && row.actorKind === "simulator") }), contentType: "application/json" });
});
