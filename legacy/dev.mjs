import { spawn } from 'node:child_process';

const uiPort = process.env.OPS_UI_PORT ?? '4317';
const platformPort = process.env.OPS_PLATFORM_UI_PORT ?? '4319';
const uiEnvironment = { ...process.env, OPS_UI_PORT: uiPort, OPS_PLATFORM_UI_PORT: platformPort, OPS_LEGACY_UI: '1' };
const children = [
  spawn(process.execPath, ['--import', 'tsx', 'apps/service/src/main.ts'], { stdio: 'inherit', env: { ...uiEnvironment, OPS_DATABASE_PATH: process.env.OPS_DATABASE_PATH ?? './data/airline-ops.sqlite', OPS_PORT: process.env.OPS_PORT ?? '4318', OPS_ORIGIN: process.env.OPS_ORIGIN ?? `http://127.0.0.1:${uiPort}` } }),
  spawn('pnpm', ['--filter', '@airline/legacy-workstation', 'dev', '--port', uiPort], { stdio: 'inherit', env: uiEnvironment }),
  spawn('pnpm', ['--filter', '@airline/platform-ui', 'dev', '--port', platformPort], { stdio: 'inherit', env: uiEnvironment }),
];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
for (const child of children) {
  child.on('error', error => { console.error(error.message); stop(1); });
  child.on('exit', code => { if (!stopping) stop(code ?? 1); });
}
