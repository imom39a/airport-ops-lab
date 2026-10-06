import { randomUUID } from 'node:crypto';
import { ScannerPeer } from './scanner-peer.ts';
import type { LabClient } from '../api/helpers.ts';

export const SCANNER_FLIGHT = 'leg-102-20261004';
export async function armReader(client: LabClient, gateContextId: string, pairingId: string, headers?: Record<string, string>) {
  const current = (await client.request(`/runs/${client.runId}/scanner/state?gateContextId=${gateContextId}`)).body;
  return client.request(`/runs/${client.runId}/scanner/arm`, { gateContextId, pairingId, armVersion: current.armVersion }, { headers });
}
export async function pairedReader(client: LabClient) {
  await client.register('gate'); await client.ready(SCANNER_FLIGHT);
  const grant = (await client.request(`/runs/${client.runId}/scanner/gates`, { workstationId: client.workstationId, gateInstanceId: randomUUID() })).body;
  const presence = await ScannerPeer.connect(client, `role=gate&contextId=${grant.gateContextId}&token=${grant.gateToken}`);
  const launch = (await client.request(`/runs/${client.runId}/scanner/pairings`, { gateContextId: grant.gateContextId, flightLegId: SCANNER_FLIGHT, replace: false })).body;
  const emulator = await ScannerPeer.connect(client, `role=emulator&pairingId=${launch.pairing.id}&token=${launch.emulatorToken}`);
  const state = (await armReader(client, grant.gateContextId, launch.pairing.id)).body;
  return { grant, launch, presence, emulator, state, close: async () => { await presence.close(); await emulator.close(); } };
}
export async function openBoarding(client: LabClient) {
  await client.advance(SCANNER_FLIGHT, 'boarding-open'); await client.ready(SCANNER_FLIGHT);
  const flight = (await client.snapshot()).state.flights.find(f => f.id === SCANNER_FLIGHT)!;
  const result = await client.command('startBoarding', { flightLegId: flight.id, readerId: client.readerId }, { flightRevision: flight.revision });
  if (result.body.outcome?.status !== 'committed') throw new Error('Boarding setup failed: ' + JSON.stringify(result.body));
}
export async function availablePass(client: LabClient, pairingId: string) {
  const roster = (await client.request(`/runs/${client.runId}/scanner/pairings/${pairingId}/roster`)).body;
  const selected = roster.passengers.find((p: any) => p.currentIssuedReference && !p.boarded && !p.holdReason);
  if (!selected) throw new Error('The synthetic roster has no available issued pass.');
  const result = await client.request(`/runs/${client.runId}/scanner/pairings/${pairingId}/passes/${selected.passengerLegId}`);
  if (result.status !== 200) throw new Error('Pass setup failed: ' + JSON.stringify(result.body));
  return result.body;
}
