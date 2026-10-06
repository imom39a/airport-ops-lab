import type { OperationalState } from '@airline/contracts';

/** A controlled creation fixture, never a reissue action on an existing run. */
export function scannerFixtureSetup() {
  const enabled = process.env.NODE_ENV === 'test' && process.env.OPS_SCANNER_TEST_FIXTURE === 'same-seat-supersession';
  const originals = new Map<string, OperationalState>();
  return {
    enabled,
    prepare(state: OperationalState) {
      const leg = state.passengerLegs.find(p => p.id === 'pax-005-leg-102');
      const document = state.boardingDocuments.find(d => d.id === 'pass-005');
      if (!enabled) return state;
      if (!leg?.accepted || !document || document.revision !== 1)
        throw new Error('The named same-seat creation fixture requires its original accepted revision-one pass.');
      originals.set(state.runId, structuredClone(state));
      document.revision = 2;
      document.token = `SIM:${state.runId}:${document.id}:2`;
      leg.revision++;
      return state;
    },
    takeOriginal(runId: string) {
      const original = originals.get(runId); originals.delete(runId); return original;
    },
  };
}
