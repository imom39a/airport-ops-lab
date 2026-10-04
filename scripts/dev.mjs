import { spawn } from 'node:child_process';

const children = [
  spawn(process.execPath, ['--import', 'tsx', 'apps/service/src/main.ts'], { stdio: 'inherit', env: { ...process.env, OPS_DATABASE_PATH: process.env.OPS_DATABASE_PATH ?? './data/airline-ops.sqlite', OPS_PORT: process.env.OPS_PORT ?? '4318', OPS_ORIGIN: process.env.OPS_ORIGIN ?? 'http://127.0.0.1:4317' } }),
  spawn('pnpm', ['--filter', '@airline/workstation', 'dev', '--host', '127.0.0.1'], { stdio: 'inherit' }),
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
