import { expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { snapshotSchema, workstationReplySchema, type CommandName } from "@airline/contracts";
import { scannerGateEnrollmentReplySchema, scannerPairingReplySchema } from "@airline/contracts/scanner";
import { nativeHomeFixture, nativeOperating } from "./product-home";

export const flightId = "leg-102-20261004";

/** All setup uses Native public authority. The reader is a separate document. */
export async function readerFixture(page: Page) {
  const fixture = await nativeHomeFixture(page);
  const config = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...config, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  const root = `${nativeOperating}/runs/${fixture.run.runId}`;
  const registration = await page.request.post(root + "/workstations", { headers: fixture.headers, data: { mode: "gate", station: "JFK" } });
  expect(registration.status()).toBe(201);
  const desk = workstationReplySchema.parse(await registration.json());
  const snapshot = async () => {
    const reply = await page.request.get(root + "/snapshot"); expect(reply.status()).toBe(200);
    return snapshotSchema.parse(await reply.json());
  };
  async function command(command: CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const reply = await page.request.post(root + "/commands", { headers: fixture.headers, data: { operationId: randomUUID(), command, workstationId: desk.workstationId, payload, expected } });
    expect([200, 202]).toContain(reply.status());
    const receipt = await reply.json();
    await expect.poll(async () => {
      const original = await page.request.get(`${nativeOperating}/originals/runs/${fixture.run.runId}/operations/${receipt.operationId}`);
      expect(original.status()).toBe(200); return (await original.json()).receipt.outcome.status;
    }).toBe("committed");
    return receipt;
  }
  let current = await snapshot(), flight = current.state.flights.find(row => row.id === flightId)!, reader = current.state.devices.find(row => row.id === desk.readerId)!;
  await command("bindReader", { flightLegId: flightId, readerId: desk.readerId }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 });
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) {
    current = await snapshot(); flight = current.state.flights.find(row => row.id === flightId)!; reader = current.state.devices.find(row => row.id === desk.readerId)!;
    await command("acknowledgeReadiness", { flightLegId: flightId, readerId: desk.readerId, task }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 });
  }
  const enrollment = await page.request.post(root + "/scanner/gates", { headers: fixture.headers, data: { workstationId: desk.workstationId, gateInstanceId: randomUUID() } });
  expect(enrollment.status()).toBe(201);
  const grant = scannerGateEnrollmentReplySchema.parse(await enrollment.json());
  const cookies = await page.context().cookies(), cookie = cookies.map(row => `${row.name}=${row.value}`).join("; ");
  const socket = new WebSocket(new URL(root + `/scanner/socket?${new URLSearchParams({ role: "gate", contextId: grant.gateContextId, token: grant.gateToken })}`, page.url()).href.replace(/^http/, "ws"), { headers: { Cookie: cookie, Origin: fixture.headers.Origin } });
  socket.on("error", () => {});
  await new Promise<void>((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); socket.once("unexpected-response", (_request, reply) => { socket.terminate(); reject(Error(`Native Gate socket returned ${reply.statusCode}`)); }); });
  const pairReply = await page.request.post(root + "/scanner/pairings", { headers: fixture.headers, data: { gateContextId: grant.gateContextId, flightLegId: flightId, replace: false } });
  expect(pairReply.status()).toBe(201);
  const launch = scannerPairingReplySchema.parse(await pairReply.json());
  expect(launch.pairing).toMatchObject({ actorId: fixture.actorId, runId: fixture.run.runId, workspaceId: fixture.workspace.id, workstationId: desk.workstationId, readerId: desk.readerId, flightLegId: flightId, status: "active" });
  const url = `/app/scanner?${new URLSearchParams({ realm: "named", workspaceId: fixture.workspace.id, runId: fixture.run.runId, pairingId: launch.pairing.id, token: launch.emulatorToken })}`;
  return { fixture, root, grant, launch, url, socket, snapshot, command };
}

export async function openBoarding(setup: Awaited<ReturnType<typeof readerFixture>>) {
  await setup.command("advance", { flightLegId: flightId, milestone: "boarding-open" });
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) {
    const current = await setup.snapshot(), flight = current.state.flights.find(row => row.id === flightId)!, device = current.state.devices.find(row => row.id === setup.grant.readerId)!;
    await setup.command("acknowledgeReadiness", { flightLegId: flightId, readerId: device.id, task }, { flightRevision: flight.revision, readerBindingRevision: device.bindingRevision ?? 1 });
  }
  const flight = (await setup.snapshot()).state.flights.find(row => row.id === flightId)!;
  await setup.command("startBoarding", { flightLegId: flightId, readerId: setup.grant.readerId }, { flightRevision: flight.revision });
}

