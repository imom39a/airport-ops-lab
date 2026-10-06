import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createConnection } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startProcess } from './process.ts';
import { LabClient, counts } from '../api/helpers.ts';
import { pairedReader } from '../support/scanner-lab.ts';

async function resetRejectedUpgrade(port: number, client: LabClient, query: string) {
  return new Promise<string>((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    let response = '';
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('Rejected upgrade did not return its HTTP response.')); }, 5000);
    socket.once('error', reject);
    socket.on('data', data => {
      response += data.toString('ascii');
      if (response.includes('\r\n\r\n')) socket.resetAndDestroy();
    });
    socket.once('close', () => { clearTimeout(timer); resolve(response); });
    socket.once('connect', () => socket.write([
      `GET /api/v1/runs/${client.runId}/scanner/socket?${query} HTTP/1.1`,
      `Host: 127.0.0.1:${port}`, 'Connection: Upgrade', 'Upgrade: websocket',
      'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      `Origin: ${client.origin}`, `Cookie: ${client.cookie}`, '', '',
    ].join('\r\n')));
  });
}

test('a TCP reset after a revoked WebSocket upgrade leaves the service and another authorized peer healthy without effects', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'airline-scanner-upgrade-'));
  const service = await startProcess(join(directory, 'operations.sqlite'));
  t.after(async () => { await service.stop('SIGKILL'); await rm(directory, { recursive: true, force: true }); });
  const client = await LabClient.create(service.base); await client.createRun();
  const revoked = await pairedReader(client);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/close`, { gateContextId: revoked.grant.gateContextId })).status, 200);
  const active = await pairedReader(client); t.after(() => active.close());
  const before = counts(await client.snapshot()).boarded;
  const reply = await resetRejectedUpgrade(service.port, client, `role=gate&contextId=${revoked.grant.gateContextId}&token=${revoked.grant.gateToken}`);
  assert.match(reply, /^HTTP\/1.1 403 Rejected\r\n/);
  // Wait for the actual transport failure, not an arbitrary quiet interval.
  for (let n = 0; n < 150 && !service.output().includes('ECONNRESET') && service.child.exitCode === null; n++) await delay(20);
  t.diagnostic(service.output());
  assert.match(service.output(), /ECONNRESET/, 'The public peer must actually reset the rejected TCP connection.');
  assert.equal(service.child.exitCode, null, 'A broken upgrade must not terminate the service: ' + service.output());
  assert.equal((await fetch(service.base + '/health/ready')).status, 200);
  const state = (await client.request(`/runs/${client.runId}/scanner/state?pairingId=${active.launch.pairing.id}`)).body;
  assert.equal(state.gateOnline, true); assert.equal(state.emulatorOnline, true); assert.equal(state.canScan, true);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${revoked.launch.pairing.id}/history`)).body.current.length, 0);
  assert.equal((await client.request(`/runs/${client.runId}/scanner/pairings/${active.launch.pairing.id}/history`)).body.current.length, 0);
  assert.equal(counts(await client.snapshot()).boarded, before);
});
