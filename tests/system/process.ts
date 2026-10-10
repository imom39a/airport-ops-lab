import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { hashStaffPassword } from '../../apps/service/src/auth.ts';
import { testOrigin, testPassword } from '../api/helpers.ts';

async function freePort() {
  const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const address = socket.address(); if (!address || typeof address === 'string') throw new Error('No ephemeral service port.');
  await new Promise<void>(resolve => socket.close(() => resolve()));
  return address.port;
}
export async function startProcess(databasePath: string, requestedPort?: number, origin = testOrigin, extraEnv: NodeJS.ProcessEnv = {}, options: { legacyAdministrationTestMode?: boolean } = {}) {
  const port = requestedPort ?? await freePort();
  const base = `http://127.0.0.1:${port}`;
  const profileArgs = process.env.OPS_PERF_PROFILE_DIR ? ['--cpu-prof', '--cpu-prof-dir', process.env.OPS_PERF_PROFILE_DIR] : [];
  const entry = options.legacyAdministrationTestMode ? 'tests/support/legacy-administration-process.ts' : 'apps/service/src/main.ts';
  const child: ChildProcess = spawn(process.execPath, [...profileArgs, '--import', 'tsx', entry], { env: { ...process.env, OPS_PORT: String(port), OPS_DATABASE_PATH: databasePath, OPS_ORIGIN: origin, OPS_STAFF_PASSWORD_HASH: hashStaffPassword(testPassword), ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout!, child.stderr!]) stream.on('data', chunk => { output = (output + String(chunk)).slice(-12000); });
  const exit = once(child, 'exit');
  async function stop(signal: NodeJS.Signals = 'SIGTERM') {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    await exit;
  }
  try {
    for (let n = 0; n < 150; n++) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('Service process exited: ' + output);
      try { const response = await fetch(base + '/health/ready'); if (response.ok) return { child, port, base, stop, output: () => output, health: await response.json() }; } catch {}
      await delay(20);
    }
    throw new Error('Service process never became ready: ' + output);
  } catch (error) { await stop('SIGKILL'); throw error; }
}
