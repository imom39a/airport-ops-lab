import {RunPersistence} from './run-persistence.js';
import type { ReadonlyOperationalState, Snapshot } from '@airline/contracts';
import type { RunRecord } from './authority.js';
import { HttpError } from './auth.js';
import { Store } from './store.js';
import { currentReadiness } from '@airline/domain';

type InternalReadView = Omit<Snapshot, 'state'> & { state: ReadonlyOperationalState };
export interface ScannerCommitDecisions {
  readonly runActive: boolean;
  pairing(input: Readonly<{flightLegId: string; readerId: string; bindingRevision: number; workstationId: string}>): boolean;
}

/** Service-internal decisions only. Public snapshots retain independent mutable graphs. */
export class CurrentState {
  private retained?: {runId: string; raw: string; state: ReadonlyOperationalState};
  constructor(private readonly store: Store) {}
  private state(id: string, raw: string): ReadonlyOperationalState {
    if (this.retained?.runId === id && this.retained.raw === raw) return this.retained.state;
    this.retained = undefined;
    const state: ReadonlyOperationalState = JSON.parse(raw);
    // This is a retention ceiling, never an admission limit for existing graphs.
    if (Buffer.byteLength(raw, 'utf8') > 16 * 1024 * 1024) return state;
    const remaining: unknown[] = [state];
    try {
      while (remaining.length) {
        const value = remaining.pop();
        if (value !== null && typeof value === 'object') {
          for (const child of Object.values(value)) remaining.push(child);
          Object.freeze(value);
        }
      }
    } catch {
      // No shared alias was published; an unretained private read keeps old behavior.
      return state;
    }
    this.retained = {runId: id, raw, state};
    return state;
  }
  read(id: string): InternalReadView {
    const row = new RunPersistence(this.store).read({kind:'snapshot',id});
    if (!row) throw new HttpError(404, 'RUN_NOT_FOUND', 'This run was not found.');
    const clock = JSON.parse(row.clock);
    const state = this.state(id, row.state);
    return { schemaVersion: 1, runId: id, cursor: {runId: id, sequence: row.sequence}, clock, state,
      run: {id, preset: row.preset, kind: row.kind, status: row.status,
        ...(row.replacement ? {replacementRunId: row.replacement} : {})} };
  }
  /** A commit decision owns no mutable snapshot and cannot outlive its caller. */
  withScannerCommitDecisions(id: string, use: (decisions: ScannerCommitDecisions) => void): void {
    let view: InternalReadView | undefined = this.read(id);
    const decisions: ScannerCommitDecisions = Object.freeze({
      runActive: view.run.status === 'active',
      pairing(input: Readonly<{flightLegId: string; readerId: string; bindingRevision: number; workstationId: string}>) {
        const current = view;
        if (!current) throw new Error('Scanner commit decision scope closed.');
        const flight = current.state.flights.find(f => f.id === input.flightLegId),
          reader = current.state.devices.find(d => d.id === input.readerId);
        return !(!flight || reader?.bindingRevision !== input.bindingRevision || reader.state !== 'online' ||
          !currentReadiness(current.state, flight, input.workstationId, input.readerId));
      },
    });
    try { use(decisions); } finally { view = undefined; }
  }
}
