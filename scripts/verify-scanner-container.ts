import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { scannerAttemptSchema, scannerHistorySchema, issuedPassSchema } from '@airline/contracts/scanner';
import { hashStaffPassword } from '../apps/service/src/auth.ts';
import { LabClient, testPassword, counts } from '../tests/api/helpers.ts';
import { pairedReader, openBoarding, availablePass, SCANNER_FLIGHT } from '../tests/support/scanner-lab.ts';
import { ScannerPeer } from '../tests/support/scanner-peer.ts';
import { decodePdf417, pdf417DecoderVersion } from '../tests/support/pdf417-decoder.ts';

const exec = promisify(execFile);
const name = `airline-scanner-${randomUUID().slice(0, 8)}`, volume = `${name}-data`;
const image = process.env.OPS_CONTAINER_IMAGE ?? 'airline-ops-lab:scanner';
const port = Number(process.env.OPS_CONTAINER_PORT ?? 4372), origin = `http://127.0.0.1:${port}`;
const evidenceDir = process.env.OPS_EVIDENCE_DIR ?? '.scratch/boarding-pass-scanner/container-scanner';
const evidence: Record<string, unknown> = { date: new Date().toISOString(), image, origin, checks: [] };
const checks = evidence.checks as string[];
const peers: ScannerPeer[] = [];
async function docker(...args: string[]) {
  return (await exec('docker', args, { maxBuffer: 4 * 1024 * 1024 })).stdout.trim();
}
async function healthy() {
  for (let n = 0; n < 100; n++) {
    try { const response = await fetch(origin + '/health/ready'); if (response.ok) return response.json(); } catch {}
    await delay(100);
  }
  throw new Error('Scanner image did not become ready: ' + await docker('logs', name));
}
try {
  await docker('volume', 'create', volume);
  await docker('run', '-d', '--name', name, '-p', `127.0.0.1:${port}:4318`,
    '-e', `OPS_ORIGIN=${origin}`, '-e', `OPS_STAFF_PASSWORD_HASH=${hashStaffPassword(testPassword)}`,
    '-e', 'OPS_SCANNER_TEST_BARRIERS=1', '-e', 'OPS_SCANNER_TEST_PHASE=admission-persisted',
    '-e', 'OPS_SCANNER_TEST_BARRIER_FILE=/data/forbidden-test-barrier.json', '-v', `${volume}:/data`, image);
  evidence.imageId = await docker('inspect', '--format', '{{.Image}}', name);
  evidence.health = await healthy();
  assert.notEqual(await docker('exec', name, 'id', '-u'), '0');
  assert.equal(await docker('exec', name, 'node', '-e', 'process.stdout.write(process.env.NODE_ENV)'), 'production');
  const gateHtml = await (await fetch(origin + '/')).text();
  assert.match(gateHtml, /<div id="root"><\/div>/);
  const emulatorHtml = await (await fetch(origin + '/scanner')).text();
  assert.equal(emulatorHtml, gateHtml);
  const asset = gateHtml.match(/src="([^"]+\.js)"/);
  assert.ok(asset); assert.equal((await fetch(origin + asset[1])).status, 200);
  checks.push('The same production origin serves Gate and emulator routes, built assets, API and cookie-authorized WebSocket; the process is non-root.');

  const client = await LabClient.create(origin, origin);
  await client.staff(); await client.createRun('normal', 'staff');
  const reader = await pairedReader(client); peers.push(reader.presence, reader.emulator);
  await openBoarding(client);
  const pass = issuedPassSchema.parse(await availablePass(client, reader.launch.pairing.id));
  assert.ok(pass.barcode);
  const png = Buffer.from(pass.barcode.dataUrl.split(',')[1]!, 'base64');
  const decoded = await decodePdf417(png);
  assert.deepEqual(Buffer.from(decoded), Buffer.from(pass.rawPayload, 'ascii'));
  evidence.barcode = { issuedReference: pass.issuedReference, rawPayload: pass.rawPayload,
    byteLength: decoded.length, payloadSha256: createHash('sha256').update(decoded).digest('hex'),
    pngSha256: createHash('sha256').update(png).digest('hex'), decoder: pdf417DecoderVersion };
  checks.push('An independent decoder reads the exact saved issuance bytes from the image served by the packaged API.');

  const malformedId = randomUUID();
  reader.emulator.send({ type: 'scan', scanId: malformedId, armId: reader.state.armId, rawPayload: 'M1broken with padding   ' });
  const malformed = scannerAttemptSchema.parse((await reader.emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === malformedId && m.scan.status === 'rejected')).scan);
  assert.equal(malformed.operationId, null); assert.equal(malformed.receipt, null);
  const before = counts(await client.snapshot()).boarded;
  const hidden = await client.request(`/runs/${client.runId}/scanner/pairings/${reader.launch.pairing.id}/faults`, { fault: 'lost-reply' });
  assert.equal(hidden.status, 200); assert.equal(hidden.body.armed, true);
  const presentation = { pairingId: reader.launch.pairing.id, scanId: randomUUID(), armId: reader.state.armId, rawPayload: pass.rawPayload };
  const disconnected = once(reader.emulator.socket, 'close');
  reader.emulator.send({ type: 'scan', scanId: presentation.scanId, armId: presentation.armId, rawPayload: presentation.rawPayload });
  await disconnected;
  const saved = scannerHistorySchema.parse((await client.request(`/runs/${client.runId}/scanner/pairings/${presentation.pairingId}/history`)).body).current.find(scan => scan.scanId === presentation.scanId)!;
  assert.equal(saved.status, 'outcome-unknown'); assert.equal(saved.receipt, null); assert.ok(saved.operationId);
  const originalReceipt = (await client.request(`/runs/${client.runId}/operations/${saved.operationId}`)).body;
  assert.equal(originalReceipt.outcome.status, 'committed');
  assert.equal(counts(await client.snapshot()).boarded, before + 1);
  assert.equal(await docker('exec', name, 'node', '-e', "process.stdout.write(String(require('node:fs').existsSync('/data/forbidden-test-barrier.json')))"), 'false');
  checks.push('Lost reply produces a genuinely unknown scanner result after one committed boarding effect. Test barriers cannot activate in the production image.');

  await docker('kill', '--signal', 'KILL', name); await docker('start', name);
  evidence.restartHealth = await healthy();
  await assert.rejects(ScannerPeer.connect(client, `role=emulator&pairingId=${presentation.pairingId}&token=${reader.launch.emulatorToken}`), /403/);
  const recovered = await client.request(`/runs/${client.runId}/scanner/recover`, presentation);
  assert.equal(recovered.status, 200); assert.equal(recovered.body.admission, 'admitted');
  const scan = scannerAttemptSchema.parse(recovered.body.scan);
  assert.equal(scan.status, 'boarded'); assert.equal(scan.operationId, saved.operationId);
  assert.deepEqual(scan.receipt, originalReceipt); assert.deepEqual(scan.issuedPass, saved.issuedPass);
  assert.equal(scan.runId, client.runId); assert.equal(scan.readerId, client.readerId);
  assert.equal(scan.workstationId, client.workstationId); assert.equal(scan.flightLegId, SCANNER_FLIGHT);
  assert.equal(scan.rawPayload, pass.rawPayload); assert.equal(counts(await client.snapshot()).boarded, before + 1);
  const retained = scannerHistorySchema.parse((await client.request(`/runs/${client.runId}/scanner/pairings/${presentation.pairingId}/history`)).body);
  assert.deepEqual(retained.current.find(item => item.scanId === malformedId), malformed);
  checks.push('SIGKILL and restart over the named volume retain malformed history, frozen issuance and the exact original boarding receipt; old socket grants remain revoked.');

  const grant = (await client.request(`/runs/${client.runId}/scanner/gates`, { workstationId: client.workstationId, gateInstanceId: randomUUID() })).body;
  const presence = await ScannerPeer.connect(client, `role=gate&contextId=${grant.gateContextId}&token=${grant.gateToken}`); peers.push(presence);
  const launch = (await client.request(`/runs/${client.runId}/scanner/pairings`, { gateContextId: grant.gateContextId, flightLegId: SCANNER_FLIGHT, replace: false })).body;
  const emulator = await ScannerPeer.connect(client, `role=emulator&pairingId=${launch.pairing.id}&token=${launch.emulatorToken}`); peers.push(emulator);
  const arm = (await client.request(`/runs/${client.runId}/scanner/arm`, { gateContextId: grant.gateContextId, pairingId: launch.pairing.id })).body;
  assert.equal(arm.canScan, true); assert.notEqual(arm.armId, presentation.armId);
  const retainedPass = issuedPassSchema.parse((await client.request(`/runs/${client.runId}/scanner/pairings/${launch.pairing.id}/passes/${pass.passengerLegId}`)).body);
  assert.equal(retainedPass.rawPayload, pass.rawPayload); assert.equal(retainedPass.issuedReference, pass.issuedReference);
  const previous = scannerHistorySchema.parse((await client.request(`/runs/${client.runId}/scanner/pairings/${launch.pairing.id}/history`)).body);
  assert.ok(previous.previousPairings.some(item => item.scanId === presentation.scanId && item.operationId === saved.operationId));
  const nextPass = await availablePass(client, launch.pairing.id), nextId = randomUUID();
  emulator.send({ type: 'scan', scanId: nextId, armId: arm.armId, rawPayload: nextPass.rawPayload });
  const next = scannerAttemptSchema.parse((await emulator.waitFor(m => m.type === 'scan' && m.scan.scanId === nextId && m.scan.status === 'boarded')).scan);
  assert.notEqual(next.operationId, scan.operationId); assert.equal(counts(await client.snapshot()).boarded, before + 2);
  assert.deepEqual((await client.request(`/runs/${client.runId}/scanner/recover`, presentation)).body.scan.receipt, originalReceipt);
  checks.push('Fresh enrollment, pairing and explicit arm enable new input on the original reader; Previous pairing recovery preserves the old receipt without another effect.');
  evidence.original = { presentation, scan, receipt: originalReceipt, beforeBoarded: before, afterRecoveryBoarded: before + 1 };
  evidence.fresh = { gateContextId: grant.gateContextId, pairingId: launch.pairing.id, scanId: nextId, operationId: next.operationId, boarded: counts(await client.snapshot()).boarded };
  evidence.result = 'passed';
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(join(evidenceDir, 'scanner-container.json'), JSON.stringify(evidence, null, 2) + '\n');
  await writeFile(join(evidenceDir, 'issued-pass.png'), png);
  await writeFile(join(evidenceDir, 'issued-pass.payload.bin'), decoded);
  console.info(JSON.stringify(evidence, null, 2));
} finally {
  for (const peer of peers) await peer.close();
  await docker('rm', '-f', name).catch(() => {});
  await docker('volume', 'rm', volume).catch(() => {});
}
