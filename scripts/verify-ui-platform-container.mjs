import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { hashStaffPassword } from '../apps/service/src/auth.ts';
import { evidenceStore } from './lib/acceptance-store.mjs';
import { pathToFileURL } from 'node:url';

// Public packaging, CLI and HTTP proof. It never opens an existing lab store or
// loads .env. Every Docker resource and secret belongs to this invocation.
export async function verifyUIPlatformContainer({ planPath = 'docs/agents/acceptance/ui-platform.json', receiptFile = '.scratch/ui-platform-first-slice/container/receipt.json', platformModules = false, verifyAdditional } = {}) {
const root = process.cwd();
const receiptPath = resolve(receiptFile);
const id = randomUUID();
const prefix = `airline-ui-platform-${id}`;
const imageTag = `${prefix}:current`;
const volume = `${prefix}-data`;
const serviceName = `${prefix}-service`;
const containers = new Set();
const volumes = new Set();
let activeVolume = volume;
const secrets = new Set();
const interrupted = new AbortController();
const store = evidenceStore(root);
const receipt = {
  version: 1, invocation: id, startedAt: new Date().toISOString(),
  result: 'running', source: {}, image: { tag: imageTag }, checks: [],
  cleanup: { result: 'pending', resources: [] },
};
let secretDirectory, contextProbe, environmentPath, configurationPath;
let imageId, base, currentStep = 'setup', signal;
const onSignal = value => {
  signal ??= value;
  receipt.result = 'interrupted';
  receipt.failure = { step: currentStep, message: `Execution interrupted by ${signal}.`, signal };
  process.exitCode = signal === 'SIGINT' ? 130 : 143;
  interrupted.abort();
};
const onInt = () => onSignal('SIGINT');
const onTerm = () => onSignal('SIGTERM');
process.on('SIGINT', onInt);
process.on('SIGTERM', onTerm);

function safe(value) {
  let text = String(value);
  for (const secret of secrets) if (secret) text = text.replaceAll(secret, '[redacted]');
  return text.slice(0, 4000);
}
async function save() {
  await mkdir(dirname(receiptPath), { recursive: true });
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
}
function passed(name, details = {}) {
  receipt.checks.push({ id: name, status: 'passed', ...details });
  console.info(`Passed: ${name}`);
}
function command(argv, { input, timeout = 30000, stream = false, cleanup = false } = {}) {
  return new Promise((resolveCommand, reject) => {
    const child = spawn('docker', argv, {
      cwd: root, stdio: ['pipe', 'pipe', 'pipe'],
      ...(!cleanup ? { signal: interrupted.signal } : {}),
    });
    let stdout = '', stderr = '';
    const collect = (channel, bytes) => {
      const text = bytes.toString();
      if (channel === 'stdout') stdout = (stdout + text).slice(-4 * 1024 * 1024);
      else stderr = (stderr + text).slice(-4 * 1024 * 1024);
      // Only build output streams. Builds receive no environment or credentials.
      if (stream) process[channel].write(text);
    };
    child.stdout.on('data', bytes => collect('stdout', bytes));
    child.stderr.on('data', bytes => collect('stderr', bytes));
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', (code, childSignal) => {
      clearTimeout(timer);
      resolveCommand({ code, signal: childSignal, stdout: stdout.trim(), stderr: stderr.trim() });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
async function docker(argv, options) {
  const result = await command(argv, options);
  if (result.code !== 0 || result.signal) {
    throw new Error(`Docker command failed during ${currentStep}: ${safe(result.stderr || result.stdout || result.signal)}`);
  }
  return result.stdout;
}
async function unusedPort() {
  const socket = createServer();
  await new Promise((resolvePort, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolvePort); });
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  await new Promise((resolvePort, reject) => socket.close(error => error ? reject(error) : resolvePort()));
  return port;
}
const mounts = () => ['--env-file', environmentPath, '-v', `${activeVolume}:/data`, '--mount', `type=bind,source=${dirname(configurationPath)},target=/configuration,readonly`];
async function configure(enabled) {
  const next = `${configurationPath}.next`;
  await writeFile(next, JSON.stringify({ ...(platformModules ? { workspaceAdmin: { available: true, enabled: true }, home: { available: true, enabled: true }, passengerDesk: { available: true, enabled: true }, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } } : {}), stationBoard: { available: true, enabled } }), { mode: 0o644 });
  await rename(next, configurationPath);
  if (containers.has(serviceName)) {
    // Docker Desktop can publish host file replacements asynchronously. Observe
    // the non-root container's actual file before testing fresh HTTP policy.
    for (let attempt = 0; attempt < 50; attempt++) {
      const visible = await command(['exec', serviceName, 'node', '-e',
        'try { const config=JSON.parse(require("node:fs").readFileSync("/configuration/platform.json","utf8")); process.exit(config.stationBoard.enabled===JSON.parse(process.argv[1])?0:1) } catch(error) { console.error(error.code??error.name); process.exit(1) }', JSON.stringify(enabled)]);
      if (visible.code === 0) return;
      if (attempt === 49) throw new Error(`Mounted configuration replacement did not become readable: ${safe(visible.stderr)}`);
      await delay(100, undefined, { signal: interrupted.signal });
    }
  }
}
async function identity(action, extra = [], input) {
  const name = `${prefix}-cli-${containers.size}`;
  containers.add(name);
  return command(['run', '--rm', '-i', '--name', name, ...mounts(), imageId,
    'node', '--import', 'tsx', 'scripts/product-identity.ts', action, '--username', 'station.reader', ...extra], {
    input: input === undefined ? undefined : JSON.stringify(input),
  });
}
async function offline(action, extra = [], input) {
  const result = await identity(action, extra, input);
  assert.equal(result.code, 0, `Offline ${action} must succeed: ${safe(result.stderr)}`);
  return JSON.parse(result.stdout);
}
async function ready() {
  for (let attempt = 0; attempt < 150; attempt++) {
    interrupted.signal.throwIfAborted();
    try {
      const response = await fetch(base + '/health/ready', { signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(1500)]) });
      if (response.ok) return;
    } catch { interrupted.signal.throwIfAborted(); }
    await delay(100, undefined, { signal: interrupted.signal });
  }
  throw new Error('Disposable container did not become ready.');
}
async function start() { await docker(['start', serviceName]); await ready(); }
async function stop() {
  await docker(['stop', '--time', '10', serviceName]);
  assert.equal(await docker(['inspect', '--format', '{{.State.ExitCode}}', serviceName]), '0', 'Graceful service exit must succeed.');
}
class Client {
  cookie = '';
  csrf = '';
  loginRequests = 0;
  async request(path, body, method) {
    const response = await fetch(base + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { Origin: base, Cookie: this.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]),
    });
    const jar = new Map(this.cookie.split('; ').filter(Boolean).map(pair => [pair.split('=')[0], pair]));
    for (const value of response.headers.getSetCookie()) {
      const pair = value.split(';')[0];
      jar.set(pair.split('=')[0], pair);
      secrets.add(pair); secrets.add(pair.slice(pair.indexOf('=') + 1));
    }
    this.cookie = [...jar.values()].join('; ');
    return { status: response.status, body: await response.json() };
  }
  async login(password) {
    this.loginRequests++;
    const response = await this.request('/api/auth/sign-in/username', { username: 'station.reader', password });
    assert.equal(response.status, 200, 'Named login must succeed.');
    assert.equal(response.body.success, true);
  }
}
async function document(path, expectedTitle) {
  const response = await fetch(base + path, { signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]) });
  assert.equal(response.status, 200, `${path} must serve its document.`);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  const html = await response.text();
  assert.ok(html.includes(expectedTitle), `${path} must serve the correct built entry.`);
  const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(match => match[1]);
  assert.ok(assets.some(asset => asset.endsWith('.js')) && assets.some(asset => asset.endsWith('.css')), 'Built JS and CSS must be referenced.');
  for (const asset of assets) {
    const reply = await fetch(new URL(asset, base), { signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]) });
    assert.equal(reply.status, 200, `Referenced asset ${asset} must load.`);
    const bytes = await reply.arrayBuffer();
    assert.ok(bytes.byteLength > 0);
    assert.doesNotMatch(reply.headers.get('content-type') ?? '', /text\/html/);
  }
  return assets;
}
async function session(client, account) {
  const value = await client.request('/api/v1/app/session');
  assert.equal(value.status, 200, 'Retained named cookie must remain current.');
  assert.equal(value.body.identity.actorId, account.actorId);
  assert.equal(value.body.identity.userId, account.userId);
  return value.body.identity;
}

try {
  await save();
  const { plan, planDigest } = await store.loadPlan(planPath);
  const before = await store.fingerprint(plan.sourceInputs);
  const requirements = await store.fingerprint(plan.requirementInputs);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  assert.equal(head.status, 0);
  receipt.source = { head: head.stdout.trim(), fingerprint: before.fingerprint, requirementFingerprint: requirements.fingerprint, planDigest };
  // An owned stale generated catalog proves Docker's context exclusion. The
  // source collector already excludes storybook-static directories.
  contextProbe = join(root, 'packages/ui', `.container-context-${id}`);
  await mkdir(join(contextProbe, 'storybook-static'), { recursive: true });
  await writeFile(join(contextProbe, 'storybook-static/context-marker.txt'), 'Stale synthetic catalog context marker\n');
  currentStep = 'build-current-image';
  console.info('Building one current-source image under a disposable UUID tag.');
  await docker(['build', '--tag', imageTag, '.'], { timeout: 600000, stream: true });
  imageId = await docker(['image', 'inspect', '--format', '{{.Id}}', imageTag]);
  assert.match(imageId, /^sha256:[a-f0-9]{64}$/);
  receipt.image.id = imageId;
  assert.equal((await store.fingerprint(plan.sourceInputs)).fingerprint, before.fingerprint, 'Source changed during the image build.');
  assert.equal((await store.fingerprint(plan.requirementInputs)).fingerprint, requirements.fingerprint, 'Requirements changed during the image build.');
  passed('current-source-image', { imageId });

  currentStep = 'packaging-context';
  const auditName = `${prefix}-context`;
  containers.add(auditName);
  const marker = `/app/packages/ui/.container-context-${id}/storybook-static/context-marker.txt`;
  const audit = await command(['run', '--rm', '--name', auditName, imageId, 'node', '-e',
    'const fs=require("node:fs"); if(fs.existsSync(process.argv[1])){console.error("Stale generated catalog entered the image context");process.exit(1)} if(fs.existsSync("/app/docs/next-feature-priorities.md")){console.error("Unrelated local draft entered the image context");process.exit(1)} if(!fs.existsSync("/app/packages/ui/storybook-static/index.html")){console.error("Fresh image catalog was not built");process.exit(1)}', marker]);
  assert.equal(audit.code, 0, `Packaging context must exclude local artifacts: ${safe(audit.stderr)}`);
  passed('packaging-context', { staleCatalogExcluded: true, localDraftAbsent: true, freshCatalogBuilt: true });

  currentStep = 'disposable-configuration';
  secretDirectory = await mkdtemp(join(tmpdir(), `${prefix}-`));
  environmentPath = join(secretDirectory, 'container.env');
  const configurationDirectory = join(secretDirectory, 'configuration');
  await mkdir(configurationDirectory, { mode: 0o755 });
  configurationPath = join(configurationDirectory, 'platform.json');
  const port = await unusedPort(); base = `http://127.0.0.1:${port}`;
  receipt.origin = base;
  const password = randomBytes(24).toString('hex');
  const replacementPassword = randomBytes(24).toString('hex');
  const staffPassword = randomBytes(24).toString('hex');
  const authSecret = randomBytes(48).toString('hex');
  const staffHash = hashStaffPassword(staffPassword);
  for (const value of [password, replacementPassword, staffPassword, authSecret, staffHash]) secrets.add(value);
  await writeFile(environmentPath, [
    `OPS_ORIGIN=${base}`, 'OPS_PRODUCT_AUTH_ENABLED=true', `OPS_AUTH_SECRET=${authSecret}`,
    `OPS_STAFF_PASSWORD_HASH=${staffHash}`, 'OPS_DATABASE_PATH=/data/airline-ops.sqlite',
    'OPS_PRODUCT_PLATFORM_CONFIG_PATH=/configuration/platform.json',
  ].join('\n') + '\n', { mode: 0o600 });
  await configure(true);
  volumes.add(volume); await docker(['volume', 'create', volume]);
  const account = await offline('create', [], { name: 'Container Station Reader', email: 'station.reader@example.invalid', password });
  receipt.identity = { userId: account.userId, actorId: account.actorId, username: account.username };
  if (platformModules) assert.equal((await offline('assign-operator')).actorId, account.actorId);
  containers.add(serviceName);
  await docker(['run', '-d', '--name', serviceName, '-p', `127.0.0.1:${port}:4318`, ...mounts(), imageId]);
  await ready();
  assert.equal(await docker(['inspect', '--format', '{{.Image}}', serviceName]), imageId);
  assert.notEqual(await docker(['exec', serviceName, 'id', '-u']), '0', 'Application must run as a non-root user.');
  passed('offline-create-and-non-root');

  currentStep = 'built-entries';
  const rootResponse = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(rootResponse.status, 302);
  assert.equal(rootResponse.headers.get('location'), '/app/');
  await document('/', 'Airline Ops · Platform');
  assert.equal((await fetch(base + '/scanner')).status, 404);
  await document('/app/scanner', 'Airline Ops · Platform');
  const platformAssets = await document('/app', 'Airline Ops · Platform');
  await document('/app/', 'Airline Ops · Platform');
  await document('/app/workspaces/example/station-board', 'Airline Ops · Platform');
  assert.ok(platformAssets.every(asset => asset.startsWith('/app/assets/')));
  assert.equal(await docker(['exec', serviceName, 'test', '!', '-e', '/app/legacy/workstation']), '', 'Legacy source must stay outside the production image.');
  for (const path of ['/app/assets', '/app/assets/missing', '/app/assets/missing.js', '/app/missing.css', '/assets/missing.css']) {
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(base + path, { method, signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]) });
      assert.equal(response.status, 404, `Missing ${path} must return 404.`);
      assert.doesNotMatch(response.headers.get('content-type') ?? '', /text\/html/);
    }
  }
  passed('built-entries', { rootDestination: rootResponse.headers.get('location'), platformAssets, missingAssets: 'GET and HEAD 404, non-HTML' });

  currentStep = 'explicit-public-scope';
  const employee = new Client(); await employee.login(password); await session(employee, account);
  const empty = await employee.request('/api/v1/app/bootstrap');
  assert.equal(empty.status, 200); assert.equal(empty.body.workspaces.length, 0); assert.equal(empty.body.tenants.length, 0);
  assert.equal((await employee.request('/api/v1/platform/context')).status, 401, 'Product cookies must not authenticate the legacy realm.');
  const operator = new Client();
  const anonymous = await operator.request('/api/v1/session'); assert.equal(anonymous.status, 200); operator.csrf = anonymous.body.csrfToken;
  assert.equal((await operator.request('/api/v1/app/session')).status, 401, 'Legacy cookies must not authenticate the product realm.');
  const staff = await operator.request('/api/v1/session/staff', { password: staffPassword }); assert.equal(staff.status, 200); operator.csrf = staff.body.csrfToken;
  const tenant = await operator.request('/api/v1/platform/tenants', { name: 'Synthetic Container Airline' }); assert.equal(tenant.status, 201);
  assert.equal((await operator.request(`/api/v1/platform/tenants/${tenant.body.id}/memberships`, { actorId: account.actorId, role: 'member' })).status, 201);
  const workspace = await operator.request(`/api/v1/platform/tenants/${tenant.body.id}/workspaces`, { name: 'Container Station Desk', mode: 'demo', airlines: ['LAB'], stations: ['JFK', 'BOS', 'ATL', 'ORD'] }); assert.equal(workspace.status, 201);
  const grantPath = `/api/v1/platform/workspaces/${workspace.body.id}/grants`;
  assert.equal((await operator.request(grantPath, { actorId: anonymous.body.actorId, role: 'facilitator', airlines: ['LAB'], stations: ['JFK', 'BOS', 'ATL', 'ORD'] })).status, 201);
  const employeeGrant = { actorId: account.actorId, role: 'observer', airlines: ['LAB'], stations: ['JFK'], capabilities: ['flight.read'] };
  assert.equal((await operator.request(grantPath, employeeGrant)).status, 201);
  const run = await operator.request('/api/v1/runs', { workspaceId: workspace.body.id, kind: 'staff', preset: 'station-operations' }); assert.equal(run.status, 201);
  const stationRoot = `/api/v1/app/workspaces/${workspace.body.id}/station-board`;
  const boardPath = `${stationRoot}?station=JFK&date=2026-10-04&runId=${run.body.runId}`;
  assert.equal((await employee.request(boardPath)).status, 403, 'Workspace access alone must not imply run membership.');
  assert.equal((await employee.request(`${stationRoot}/runs`)).body.runs.length, 0);
  receipt.context = { tenantId: tenant.body.id, workspaceId: workspace.body.id, runId: run.body.runId };
  passed('explicit-public-scope');

  currentStep = 'writer-exclusion';
  const cliRejected = await identity('disable');
  assert.notEqual(cliRejected.code, 0); assert.match(cliRejected.stderr, /Another authority process owns/);
  const duplicateName = `${prefix}-second-writer`; containers.add(duplicateName);
  const duplicate = await command(['run', '--rm', '--name', duplicateName, ...mounts(), imageId], { timeout: 10000 });
  assert.notEqual(duplicate.code, 0); assert.match(duplicate.stderr, /Another authority process owns/);
  await session(employee, account);
  passed('writer-exclusion', { offlineCliRejected: true, secondApplicationRejected: true });
  await stop();
  const observer = await offline('assign-observer', ['--run-id', run.body.runId]);
  assert.equal(observer.actorId, account.actorId); assert.equal(observer.runId, run.body.runId); assert.equal(observer.role, 'observer');
  await start();

  async function station() {
    await session(employee, account);
    const bootstrap = await employee.request('/api/v1/app/bootstrap'); assert.equal(bootstrap.status, 200);
    assert.ok(bootstrap.body.workspaces.some(value => value.id === workspace.body.id));
    const runs = await employee.request(`${stationRoot}/runs`); assert.equal(runs.status, 200); assert.equal(runs.body.runs.length, 1); assert.equal(runs.body.runs[0].runId, run.body.runId);
    const board = await employee.request(boardPath); assert.equal(board.status, 200);
    assert.equal(board.body.clock.basis, 'simulation'); assert.equal(board.body.clock.state, 'paused');
    assert.equal(board.body.station.timeZone, 'America/New_York');
    const flight = board.body.rows.find(row => row.reference.externalId === 'leg-610-20261004');
    assert.ok(flight, 'The known retained inbound dated flight must be visible.');
    assert.equal(flight.flight.displayFlight, 'LAB610'); assert.equal(flight.flight.aircraftId, 'DEMO-610'); assert.equal(flight.movement.gate, 'B6');
    assert.equal(flight.reference.runId, run.body.runId); assert.equal(flight.workflows.gate, false); assert.equal(flight.workflows.lobby, false);
    const reference = flight.reference;
    const query = new URLSearchParams({ station: 'JFK', namespace: reference.namespace, contextId: reference.contextId, runId: run.body.runId });
    const detail = await employee.request(`${stationRoot}/flights/${encodeURIComponent(reference.recordId)}?${query}`); assert.equal(detail.status, 200);
    assert.equal(detail.body.movement.reference.recordId, reference.recordId); assert.equal(detail.body.movement.flight.departureStation, 'BOS');
    const contextQuery = new URLSearchParams({ station: 'JFK', contextId: reference.contextId, runId: run.body.runId });
    const context = await employee.request(`${stationRoot}/context?${contextQuery}`); assert.equal(context.status, 200);
    return { reference, flight: flight.flight, clock: board.body.clock.time };
  }
  currentStep = 'authorized-station';
  const retained = await station(); receipt.flight = retained;
  const deepLink = `/app/workspaces/${workspace.body.id}/station-board`;
  await document(deepLink, 'Airline Ops · Platform');
  receipt.context.deepLink = deepLink;
  passed('offline-observer-and-station');
  currentStep = 'forced-restart';
  await docker(['kill', '--signal', 'KILL', serviceName]); await start();
  assert.deepEqual(await station(), retained, 'Forced restart must preserve the named session and exact dated flight.');
  passed('forced-restart', { sameNamedCookie: true, sameDatedFlight: true });
  currentStep = 'graceful-restart';
  await stop(); await start();
  assert.deepEqual(await station(), retained, 'Graceful restart must preserve the named session and exact dated flight.');
  passed('graceful-restart', { sameNamedCookie: true, sameDatedFlight: true, exitCode: 0 });

  currentStep = 'rollout-and-permission';
  await configure(false);
  const withdrawn = await employee.request(boardPath);
  assert.equal(withdrawn.status, 404, `Withdrawn module must reject with 404: ${withdrawn.body.error?.code}`);
  await configure(true);
  assert.equal((await operator.request(grantPath, { ...employeeGrant, capabilities: [] })).status, 201);
  assert.equal((await employee.request(boardPath)).status, 403, 'An enabled rollout must not grant flight.read.');
  assert.equal((await operator.request(grantPath, employeeGrant)).status, 201);
  assert.equal((await employee.request(boardPath)).status, 200);
  passed('rollout-and-permission');

  currentStep = 'offline-account-recovery';
  await stop();
  const reset = await offline('reset', [], { password: replacementPassword }); assert.equal(reset.actorId, account.actorId);
  await start(); assert.equal((await employee.request('/api/v1/app/session')).status, 401);
  await employee.login(replacementPassword); await station();
  await stop(); assert.equal((await offline('disable')).actorId, account.actorId);
  await start(); assert.equal((await employee.request('/api/v1/app/session')).status, 401);
  await stop(); assert.equal((await offline('enable')).actorId, account.actorId);
  await start(); assert.equal((await employee.request('/api/v1/app/session')).status, 401, 'Enable must not restore revoked cookies.');
  await employee.login(replacementPassword); await station();
  await stop(); assert.equal((await offline('revoke')).actorId, account.actorId);
  await start(); assert.equal((await employee.request('/api/v1/app/session')).status, 401);
  await employee.login(replacementPassword); await station();
  passed('offline-account-recovery', { stableActor: true, resetDisableRevokeDeleteSessions: true, enableNeedsFreshLogin: true, loginRequests: employee.loginRequests });
  if (verifyAdditional) {
    currentStep = 'migrated-operational-recovery';
    async function backupAndRestore(inspect) {
      const backupPath = '/data/migration-backup.sqlite';
      await docker(['exec', serviceName, 'node', '--import', 'tsx', 'scripts/backup.ts', backupPath]);
      const overwrite = await command(['exec', serviceName, 'node', '--import', 'tsx', 'scripts/backup.ts', backupPath]);
      assert.notEqual(overwrite.code, 0); assert.match(overwrite.stderr, /existing backups are preserved/);
      await docker(['kill', '--signal', 'KILL', serviceName]); await start(); await inspect('forced-restart');
      await stop(); await start(); await inspect('graceful-restart');
      await stop(); await docker(['rm', serviceName]);
      const restoredVolume = `${prefix}-restored`; volumes.add(restoredVolume); await docker(['volume', 'create', restoredVolume]);
      const restoreName = `${prefix}-restore`; containers.add(restoreName);
      await docker(['run', '--rm', '--name', restoreName, '-v', `${volume}:/backup:ro`, '-v', `${restoredVolume}:/data`, imageId, 'node', '-e',
        'require("node:fs").copyFileSync("/backup/migration-backup.sqlite","/data/airline-ops.sqlite")']);
      activeVolume = restoredVolume;
      await docker(['run', '-d', '--name', serviceName, '-p', `127.0.0.1:${port}:4318`, ...mounts(), imageId]); await ready();
      assert.equal(await docker(['inspect', '--format', '{{.Image}}', serviceName]), imageId);
      assert.notEqual(await docker(['exec', serviceName, 'id', '-u']), '0');
      await inspect('isolated-backup-restore');
      await stop(); await start(); await inspect('restored-second-upgrade');
      passed('supported-online-backup-and-restore', { backupPreserved: true, sameImage: true, distinctVolume: true, upgrades: 2 });
    }
    const additional = await verifyAdditional({ employee, operator, account, Client, base, document, passed, backupAndRestore, protectSecret: value => secrets.add(value), signal: interrupted.signal });
    receipt.migrated = additional;
  }
  assert.equal((await store.fingerprint(plan.sourceInputs)).fingerprint, before.fingerprint, 'Source changed during packaging verification.');
  assert.equal((await store.fingerprint(plan.requirementInputs)).fingerprint, requirements.fingerprint, 'Requirements changed during packaging verification.');
  interrupted.signal.throwIfAborted();
  receipt.result = 'passed';
} catch (error) {
  receipt.result = signal ? 'interrupted' : 'failed';
  receipt.failure = { step: currentStep, message: safe(error instanceof Error ? error.message : error), ...(signal ? { signal } : {}) };
  console.error(`Container verification ${receipt.result} during ${currentStep}: ${receipt.failure.message}`);
  process.exitCode = signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1;
} finally {
  currentStep = 'cleanup';
  const cleanup = [];
  for (const name of containers) {
    const result = await command(['rm', '-f', name], { cleanup: true }).catch(error => ({ code: -1, stderr: safe(error.message) }));
    cleanup.push({ resource: name, removed: result.code === 0 || /No such container/.test(result.stderr) });
  }
  for (const ownedVolume of volumes) {
    const result = await command(['volume', 'rm', ownedVolume], { cleanup: true }).catch(() => ({ code: -1 }));
    cleanup.push({ resource: ownedVolume, removed: result.code === 0 || /no such volume/i.test(result.stderr ?? '') });
  }
  // Remove only our tag. The underlying image ID may have other owners.
  const imageRemoval = await command(['image', 'rm', imageTag], { cleanup: true }).catch(error => ({ code: -1, stderr: safe(error.message) }));
  cleanup.push({ resource: imageTag, removed: imageRemoval.code === 0 || /No such image/.test(imageRemoval.stderr) });
  for (const path of [secretDirectory, contextProbe].filter(Boolean)) {
    try { await rm(path, { recursive: true, force: true }); cleanup.push({ resource: path === secretDirectory ? 'temporary-secret-directory' : 'owned-context-probe', removed: true }); }
    catch { cleanup.push({ resource: path === secretDirectory ? 'temporary-secret-directory' : 'owned-context-probe', removed: false }); }
  }
  receipt.cleanup = { result: cleanup.every(item => item.removed) ? 'passed' : 'failed', resources: cleanup };
  if (receipt.cleanup.result !== 'passed') { receipt.result = 'failed'; process.exitCode = 1; }
  receipt.finishedAt = new Date().toISOString();
  await save();
  process.off('SIGINT', onInt); process.off('SIGTERM', onTerm);
  console.info(`Container verification: ${receipt.result}; cleanup: ${receipt.cleanup.result}; receipt: ${receiptPath}`);
}

return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--receipt' || !args[1])) throw new Error('Usage: verify-ui-platform-container.mjs [--receipt PATH]');
  await verifyUIPlatformContainer({ receiptFile: args[1] });
}
