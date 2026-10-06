import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { terminateProcessTree } from '../process-tree.mjs';

export function commandRunner({ verbose = false } = {}) {
  let activeChild;
  let interruptedSignal;
  let termination;
  function cancel(signal) {
    interruptedSignal ??= signal;
    if (activeChild?.pid && !termination) termination = terminateProcessTree(activeChild, signal);
  }
  const handlers = new Map(['SIGINT', 'SIGTERM'].map(signal => [signal, () => cancel(signal)]));
  for (const [signal, handler] of handlers) process.on(signal, handler);
  async function run({ id, argv, cwd, logPath, env = process.env }) {
    if (interruptedSignal) throw new Error(`Checks interrupted by ${interruptedSignal}.`);
    const startedAt = new Date().toISOString();
    const hash = createHash('sha256');
    const log = createWriteStream(logPath);
    let logError;
    const saved = new Promise(settle => {
      log.on('finish', settle);
      log.on('error', error => {
        logError = error;
        if (activeChild?.pid && !termination) termination = terminateProcessTree(activeChild, 'SIGTERM');
        settle();
      });
    });
    // Retain only bounded failure detail in memory. The log receives every byte.
    let tail = '';
    const append = (chunk, stream) => {
      hash.update(chunk); if (!logError) log.write(chunk);
      tail = (tail + chunk.toString()).slice(-6000);
      if (verbose) stream.write(chunk);
    };
    process.stdout.write(`Running ${id}\n`);
    const result = await new Promise(settle => {
      const child = spawn(argv[0], argv.slice(1), { cwd, env, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
      activeChild = child;
      if (interruptedSignal) cancel(interruptedSignal);
      child.stdout.on('data', chunk => append(chunk, process.stdout));
      child.stderr.on('data', chunk => append(chunk, process.stderr));
      let error;
      child.on('error', value => { error = value.message; append(Buffer.from(`${error}\n`), process.stderr); });
      child.on('close', (exitCode, signal) => { activeChild = undefined; settle({ exitCode, signal, ...(error ? { error } : {}) }); });
    });
    if (termination) await termination;
    log.end();
    await saved;
    if (logError) throw new Error(`Cannot retain check log ${logPath}: ${logError.message}`);
    const passed = result.exitCode === 0 && !result.signal && !result.error && !interruptedSignal;
    process.stdout.write(`${id}: ${passed ? 'passed' : 'failed'} · ${logPath}\n`);
    if (!passed && !verbose && tail) process.stdout.write(tail.trimEnd().split('\n').slice(-20).join('\n') + '\n');
    return { ...result, startedAt, finishedAt: new Date().toISOString(), logDigest: hash.digest('hex') };
  }
  async function dispose() {
    if (termination) await termination;
    for (const [signal, handler] of handlers) process.off(signal, handler);
  }
  return { run, dispose, get interruptedSignal() { return interruptedSignal; } };
}
