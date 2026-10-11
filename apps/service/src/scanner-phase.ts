import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

export type ScannerPhase = 'admission-persisted' | 'before-command-dispatch' | 'after-command-commit' | 'before-http-response' | 'after-pass-render';

/** Process-only fault seam. It pauses a real durable boundary; it grants no authority. */
export function scannerPhaseBarrier(): (phase: ScannerPhase, scanId: string) => Promise<void> {
  if (process.env.NODE_ENV !== 'test' || process.env.OPS_SCANNER_TEST_BARRIERS !== '1') return async () => {};
  const selected = process.env.OPS_SCANNER_TEST_PHASE, path = process.env.OPS_SCANNER_TEST_BARRIER_FILE;
  if (!path || !['admission-persisted', 'before-command-dispatch', 'after-command-commit', 'before-http-response', 'after-pass-render'].includes(selected ?? ''))
    throw new Error('A scanner test barrier needs an explicit supported phase and marker file.');
  return async (phase, scanId) => {
    if (phase !== selected) return;
    writeFileSync(path, JSON.stringify({ phase, scanId }));
    while (!existsSync(`${path}.release`)) await delay(20);
  };
}
