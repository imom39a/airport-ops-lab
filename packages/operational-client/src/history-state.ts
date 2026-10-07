import type { OperationalHistoryEntry } from "@airline/contracts";
export type HistoryPage = {
  entries: OperationalHistoryEntry[];
  nextBefore?: number;
};
function orderedUnique(entries: OperationalHistoryEntry[]) {
  const byOperation = new Map<number, OperationalHistoryEntry>();
  for (const entry of entries)
    if (!byOperation.has(entry.sequence))
      byOperation.set(entry.sequence, entry);
  return [...byOperation.values()].sort((a, b) => b.sequence - a.sequence);
}
export function refreshHistory(
  previous: HistoryPage,
  incoming: HistoryPage,
): HistoryPage {
  const overlap = incoming.entries.some((entry) =>
    previous.entries.some((row) => row.sequence === entry.sequence),
  );
  return {
    entries: orderedUnique([...incoming.entries, ...previous.entries]),
    nextBefore: overlap ? previous.nextBefore : incoming.nextBefore,
  };
}
export function appendHistory(
  previous: HistoryPage,
  incoming: HistoryPage,
  requestedBefore: number,
): HistoryPage {
  return {
    entries: orderedUnique([...incoming.entries, ...previous.entries]),
    nextBefore:
      previous.nextBefore === requestedBefore
        ? incoming.nextBefore
        : previous.nextBefore,
  };
}
/** A scope lifetime closes synchronously on cleanup, before any late request continuation. */
export class HistoryLifetime {
  private active = true;
  constructor(readonly scope: string) {}
  close() {
    this.active = false;
  }
  accepts(current: HistoryLifetime | null, scope = this.scope) {
    return this.active && current === this && scope === this.scope;
  }
}
