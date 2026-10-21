import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import type { Snapshot, CommandName } from '@airline/contracts';
import { createService } from '../../apps/service/src/server.ts';
import { hashStaffPassword } from '../../apps/service/src/auth.ts';

export const testOrigin = 'http://127.0.0.1:4317';
export const testPassword = 'Synthetic-testing-only-2026';
export async function harness(options: Record<string, unknown> = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'airline-acceptance-'));
  const databasePath = join(directory, 'operations.sqlite');
  const service = await createService({ databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), legacyAdministrationTestMode: true, ...options });
  // Concurrent test workers can delay this shared client/server event loop
  // while operations run. Keep idle HTTP connections alive through that delay.
  service.server.keepAliveTimeout = 60_000;
  service.server.listen(0, '127.0.0.1');
  await once(service.server, 'listening');
  const address = service.server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test service address.');
  const base = `http://127.0.0.1:${address.port}`;
  return { ...service, base, directory, databasePath, client: () => LabClient.create(base), dispose: async () => { await service.close(); await rm(directory, { recursive: true, force: true }); } };
}

export class LabClient {
  cookie = '';
  csrf = '';
  runId = '';
  workstationId = '';
  readerId = '';
  private constructor(readonly base: string, readonly origin = testOrigin) {}
  static async create(base: string, origin = testOrigin) {
    const client = new LabClient(base, origin);
    const { body } = await client.request('/session');
    client.csrf = body.csrfToken;
    return client;
  }
  async request(path: string, body?: unknown, extra: RequestInit = {}) {
    const response = await fetch(this.base + '/api/v1' + path, { ...extra, method: extra.method ?? (body === undefined ? 'GET' : 'POST'), headers: { Cookie: this.cookie, Origin: this.origin, 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf, ...extra.headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const cookie = response.headers.getSetCookie();
    if (cookie.length) {
      const jar = new Map(this.cookie.split(';').map(value => value.trim()).filter(Boolean).map(value => [value.slice(0, value.indexOf('=')), value]));
      for (const value of cookie) { const pair = value.split(';')[0]!; jar.set(pair.slice(0, pair.indexOf('=')), pair); }
      this.cookie = [...jar.values()].join('; ');
    }
    const data = await response.json();
    return { status: response.status, body: data };
  }
  async staff() {
    const { status, body } = await this.request('/session/staff', { password: testPassword });
    if (status !== 200) throw new Error('Test staff sign-in failed: ' + JSON.stringify(body));
    this.csrf = body.csrfToken;
  }
  async createRun(preset = 'normal', kind = 'visitor'): Promise<Snapshot> {
    const { status, body } = await this.request('/runs', { preset, kind });
    if (status !== 201 && status !== 200) throw new Error('Run creation failed: ' + JSON.stringify(body));
    this.runId = body.runId;
    return body;
  }
  async register(mode = 'lobby') {
    const { status, body } = await this.request(`/runs/${this.runId}/workstations`, { mode, station: 'JFK' });
    if (status !== 201 && status !== 200) throw new Error('Registration failed: ' + JSON.stringify(body));
    this.workstationId = body.workstationId;
    this.readerId = body.readerId ?? '';
    return body;
  }
  async snapshot(): Promise<Snapshot> {
    const { status, body } = await this.request(`/runs/${this.runId}/snapshot`);
    if (status !== 200) throw new Error('Snapshot failed: ' + JSON.stringify(body));
    return body;
  }
  async command(command: CommandName, payload: Record<string, unknown> = {}, expected: Record<string, number> = {}, operationId = randomUUID()) {
    return this.request(`/runs/${this.runId}/commands`, { operationId, command, workstationId: this.workstationId, expected, payload });
  }
  async seat(passengerLegId: string, seat: string) {
    const { state } = await this.snapshot();
    const passenger = state.passengerLegs.find(p => p.id === passengerLegId)!;
    const target = state.seats.find(s => s.flightLegId === passenger.flightLegId && s.label === seat)!;
    return this.command('assignSeat', { passengerLegId, seat }, { passengerLegRevision: passenger.revision, targetSeatRevision: target.revision });
  }
  async accept(passengerLegId: string) {
    const { state } = await this.snapshot();
    const passenger = state.passengerLegs.find(p => p.id === passengerLegId)!;
    return this.command('checkIn', { passengerLegId }, { passengerLegRevision: passenger.revision });
  }
  async advance(flightLegId: string, milestone: string) {
    const result = await this.command('advance', { flightLegId, milestone });
    let receipt = result.body;
    for (let n = 0; receipt.outcome?.status === 'pending' && n < 200; n++) {
      await new Promise(resolve => setTimeout(resolve, 10));
      receipt = (await this.request(`/runs/${this.runId}/operations/${receipt.operationId}`)).body;
    }
    return receipt;
  }
  async ready(flightLegId: string) {
    let { state } = await this.snapshot();
    let flight = state.flights.find(f => f.id === flightLegId)!;
    let reader = state.devices.find(d => d.id === this.readerId)!;
    if (reader.flightLegId !== flight.id || reader.gate !== flight.gate) {
      const result = await this.command('bindReader', { flightLegId, readerId: reader.id }, { readerBindingRevision: reader.bindingRevision ?? 1, flightRevision: flight.revision });
      if (result.body.outcome?.status !== 'committed') throw new Error('Reader binding failed: ' + JSON.stringify(result.body));
    }
    for (const task of ['gatePrepared', 'aircraftAcknowledged', 'readerAcknowledged']) {
      ({ state } = await this.snapshot());
      flight = state.flights.find(f => f.id === flightLegId)!;
      reader = state.devices.find(d => d.id === this.readerId)!;
      const result = await this.command('acknowledgeReadiness', { flightLegId, readerId: reader.id, task }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 });
      if (result.body.outcome?.status !== 'committed') throw new Error('Readiness failed: ' + JSON.stringify(result.body));
    }
  }
  async scan(flightLegId: string, token: string, operationId = randomUUID()) {
    const { state } = await this.snapshot();
    const document = state.boardingDocuments.find(d => d.id === token.split(':')[2]);
    const passenger = state.passengerLegs.find(p => p.id === document?.passengerLegId);
    const reader = state.devices.find(d => d.id === this.readerId)!;
    return this.command('boardPassenger', { flightLegId, readerId: reader.id, token }, { passengerLegRevision: passenger?.revision ?? 1, documentRevision: document?.revision ?? 1, readerBindingRevision: reader.bindingRevision ?? 1 }, operationId);
  }
}

export function counts(snapshot: Snapshot, flightLegId = 'leg-102-20261004') {
  const passengers = snapshot.state.passengerLegs.filter(p => p.flightLegId === flightLegId);
  const ids = new Set(passengers.map(p => p.id));
  const bags = snapshot.state.bags.filter(b => ids.has(b.passengerLegId));
  return { booked: passengers.length, seats: passengers.filter(p => p.seat).length, accepted: passengers.filter(p => p.accepted).length, boarded: passengers.filter(p => p.boarded).length, bags: bags.filter(b => b.accepted).length, loaded: bags.filter(b => b.loaded).length };
}

export function storedState(databasePath: string, runId: string): Snapshot['state'] {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try { return JSON.parse((database.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state FROM runs WHERE id=?").get(runId) as { state: string }).state); }
  finally { database.close(); }
}
