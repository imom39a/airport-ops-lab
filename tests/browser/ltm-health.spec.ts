import { randomUUID } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { generationPlanSchema, environmentHealthSchema, environmentSelectionSchema, productBootstrapSchema, receiptSchema, snapshotSchema } from "@airline/contracts";
import { employee } from "../support/product-identity.js";
const root = "/api/v1/app/operations";

test("same rolling LTM execution repairs actual resident backpressure and mounted health after safe retirement", async ({ page }, info) => {
  test.setTimeout(480_000);
  const fixture = JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!, "utf8")), workspace = fixture.ltm.resources.workspaces.operations;
  await page.goto("/app/");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill("ltm.facilitator");
  await page.getByLabel("Password", { exact: true }).fill(employee.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Username", exact: true })).not.toBeVisible();
  const identity = productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json()), headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": identity.csrfToken };
  const selected = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${workspace.environmentId}/select`, { headers, data: {} })).json()), path = `${root}/runs/${selected.runId}`;
  const healthPath = `${root}/environments/${workspace.environmentId}/health?runId=${selected.runId}`, planPath = `${root}/environments/${workspace.environmentId}/generation-plan?runId=${selected.runId}`;
  const healthResponses: ReturnType<typeof environmentHealthSchema.parse>[] = [];
  const health = async () => { const response = await page.request.get(healthPath, { timeout: 60_000 }); expect(response.status()).toBe(200); const current = environmentHealthSchema.parse(await response.json()); healthResponses.push(current); return current; };
  try {
  const snapshot = async () => snapshotSchema.parse(await (await page.request.get(path + "/snapshot")).json());
  const initial = await health(), before = await snapshot(), initialPlan = generationPlanSchema.parse(await (await page.request.get(planPath)).json());
  expect(initial.generation.availability).toBe("available");
  if (initial.generation.availability !== "available") throw Error("Reviewed rolling timetable is required.");
  expect(initial.generation.policy.residentLegLimit).toBe(26); expect(initial.generation.status).toBe("ready"); expect(initial.generation.cursor).toBe(23);
  expect(before.state.flights).toHaveLength(26); expect(initialPlan.totalAdmissions).toBe(26);
  const initialIds = before.state.flights.map(flight => flight.id).sort();
  const registered = await page.request.post(path + "/workstations", { headers, data: { mode: "lobby", station: "JFK" } }); expect(registered.status()).toBe(201); const workstation = await registered.json();
  const receipts: ReturnType<typeof receiptSchema.parse>[] = [];
  async function command(command: string, payload: unknown = {}, expected: unknown = {}) {
    const response = await page.request.post(path + "/commands", { headers, data: { command, payload, expected, operationId: randomUUID(), workstationId: workstation.workstationId } });
    expect(response.status()).toBe(200); const receipt = receiptSchema.parse(await response.json()); expect(receipt.outcome.status).toBe("committed"); receipts.push(receipt); return receipt;
  }
  await page.goto(`/app/workspaces/${workspace.workspaceId}/home?runId=${selected.runId}`);
  const panel = page.getByRole("region", { name: "Environment health", exact: true }); await expect(panel).toContainText("Ready"); await expect(panel).toContainText("Resident leg limit");
  const clockDirectory = fixture.clock.directory, prior = JSON.parse(await readFile(join(clockDirectory, "ack.json"), "utf8")), revision = prior.revision + 1;
  const boundary = Date.parse("2026-10-04T13:31:00.000Z"), advanceMs = boundary - Date.parse(initial.clock.simulationTime);
  expect(advanceMs).toBeGreaterThan(0);
  await writeFile(join(clockDirectory, "command.tmp"), JSON.stringify({ revision, advanceMs })); await rename(join(clockDirectory, "command.tmp"), join(clockDirectory, "command.json"));
  await expect.poll(async () => JSON.parse(await readFile(join(clockDirectory, "ack.json"), "utf8")).revision).toBe(revision);
  await expect.poll(async () => Date.parse((await health()).clock.simulationTime), { timeout: 240_000 }).toBeGreaterThan(Date.parse("2026-10-04T13:30:00.000Z"));
  await expect.poll(async () => { const current = await health(); return current.generation.availability === "available" ? current.generation.reason : "unavailable"; }, { timeout: 30_000 }).toBe("RESIDENT_LEG_LIMIT");
  await command("pause");
  const degraded = await health(), degradedPlan = generationPlanSchema.parse(await (await page.request.get(planPath)).json()), bounded = await snapshot();
  expect(degraded.generation.availability).toBe("available"); if (degraded.generation.availability !== "available") throw Error("Retained rolling profile is required.");
  expect(Date.parse(degraded.clock.simulationTime)).toBeGreaterThan(Date.parse("2026-10-04T13:30:00.000Z")); expect(Date.parse(degraded.clock.simulationTime)).toBeLessThan(Date.parse("2026-10-04T14:30:00.000Z"));
  expect(degraded.generation.status).toBe("degraded"); expect(degraded.generation.cursor).toBe(23); expect(degraded.generation.policy).toEqual(initial.generation.policy);
  expect(degraded.runId).toBe(initial.runId); expect(degraded.bindingGeneration).toBe(initial.bindingGeneration); expect(degradedPlan.totalAdmissions).toBe(26); expect(bounded.state.flights.map(flight => flight.id).sort()).toEqual(initialIds);
  expect((await page.request.get("/health/ready")).status()).toBe(200);
  const refresh = panel.getByRole("button", { name: "Refresh environment health", exact: true }); await refresh.click(); await expect(panel).toContainText("Degraded"); await expect(panel).toContainText("RESIDENT_LEG_LIMIT");
  await panel.scrollIntoViewIfNeeded(); await panel.screenshot({ path: info.outputPath("actual-same-binding-degraded.png") });
  const query = page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true }), newer = "newer-query-kept-through-same-binding-health-repair";
  await query.fill(newer); await query.press("ControlOrMeta+A"); await expect(query).toBeFocused();
  const selection = await query.evaluate((input: HTMLInputElement) => ({ start: input.selectionStart, end: input.selectionEnd }));
  const retirements = ["204", "308"].map(flightNumber => {
    const candidates = bounded.state.flights.filter(flight => flight.operatingCarrier === "LTM" && flight.flightNumber === flightNumber && flight.departureStation === "JFK" && (flight.departureLocalDate ?? flight.originDate) === initial.clock.referenceTime.slice(0, 10));
    expect(candidates).toHaveLength(1); return candidates[0]!;
  });
  await info.attach("actual-degraded-native-and-admission-partition", { body: JSON.stringify({ selected, initial, initialPlan, before, degraded, degradedPlan, bounded, retirements }), contentType: "application/json" });
  const archives = [];
  for (const original of retirements) {
    const id = original.id;
    const passengerLegs = bounded.state.passengerLegs.filter(leg => leg.flightLegId === id), movementReceipts: ReturnType<typeof receiptSchema.parse>[] = [];
    for (const milestone of ["gate-departure", "takeoff", "landing", "gate-arrival"]) {
      const current = await snapshot(), flight = current.state.flights.find(row => row.id === id)!;
      movementReceipts.push(await command("observeFlightMovement", { flightLegId: id, milestone, observedAt: current.clock.simulationTime, ...(milestone === "gate-arrival" ? { station: original.arrivalStation } : {}) }, { flightRevision: flight.revision }));
    }
    await expect.poll(async () => (await page.request.get(path + "/archives/" + id)).status(), { timeout: 60_000 }).toBe(200);
    const archive = await (await page.request.get(path + "/archives/" + id)).json(); expect(archive.state.passengerLegs).toEqual(passengerLegs);
    const ids = new Set(passengerLegs.map(leg => leg.id)); expect(archive.state.bags).toEqual(bounded.state.bags.filter(bag => ids.has(bag.passengerLegId)));
    expect(movementReceipts).toHaveLength(4); for (const receipt of movementReceipts) expect(archive.state.audit.filter((audit: { operationId: string }) => audit.operationId === receipt.operationId)).toHaveLength(1);
    archives.push(archive);
  }
  await expect.poll(async () => { const current = await health(); return current.generation.availability === "available" ? [current.generation.status, current.generation.cursor] : []; }, { timeout: 90_000 }).toEqual(["ready", 25]);
  const repaired = await health(), repairedPlan = generationPlanSchema.parse(await (await page.request.get(planPath)).json()), after = await snapshot();
  if (repaired.generation.availability !== "available") throw Error("Same rolling profile must remain available.");
  expect(repaired.runId).toBe(initial.runId); expect(repaired.bindingGeneration).toBe(initial.bindingGeneration); expect(repaired.generation.policy).toEqual(initial.generation.policy); expect(repaired.generation.reason).toBeNull(); expect(repairedPlan.totalAdmissions).toBe(28);
  expect(Date.parse(repaired.generation.continuousHorizonUntil!)).toBeGreaterThanOrEqual(Date.parse(repaired.clock.simulationTime) + 48 * 3_600_000);
  expect(after.state.flights.length).toBeLessThanOrEqual(26); for (const original of retirements) expect(after.state.flights.some(flight => flight.id === original.id)).toBe(false);
  const added = repairedPlan.admissions.filter((admission: { flightLegId: string }) => !initialPlan.admissions.some((prior: { flightLegId: string }) => prior.flightLegId === admission.flightLegId)); expect(added).toHaveLength(2);
  expect(added.map((admission: { scheduleKey: string }) => JSON.parse(admission.scheduleKey)).sort()).toEqual([["LTM", "602", "2026-10-06", "ORD"], ["LTM", "603", "2026-10-06", "ATL"]].sort());
  await expect(query).toHaveValue(newer); await expect(query).toBeFocused(); expect(await query.evaluate((input: HTMLInputElement) => ({ start: input.selectionStart, end: input.selectionEnd }))).toEqual(selection);
  await refresh.click(); await expect(panel).toContainText("Ready"); await expect(panel).not.toContainText("RESIDENT_LEG_LIMIT"); await expect(panel).toContainText("Generation cursor");
  await expect(refresh).toBeEnabled(); await expect(query).toHaveValue(newer); await panel.screenshot({ path: info.outputPath("actual-same-binding-repaired.png") });
  const originals = [];
  for (const receipt of receipts) { const response = await page.request.get(`${root}/originals/runs/${selected.runId}/operations/${receipt.operationId}`); expect(response.status()).toBe(200); const body = await response.json(); expect(body.receipt).toEqual(receipt); originals.push({ operationId: receipt.operationId, status: response.status(), body }); }
  await info.attach("actual-same-binding-pressure-and-repair", { body: JSON.stringify({ selected, initial, initialPlan, before, degraded, degradedPlan, bounded, archives, receipts, originals, repaired, repairedPlan, after, added, retirements, newer, selection }), contentType: "application/json" });
  } finally { await info.attach("actual-health-observation-history", { body: JSON.stringify(healthResponses), contentType: "application/json" }); }
});
