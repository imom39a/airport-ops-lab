import type { Work } from './authority.js';

const statuses = new Set(['pending','blocked','done','cancelled','failed']);
const kinds = new Set(['check-in','pass-output','bag-accept','boarding','gate-change','flight-movement','print','bag-load']);
function validateRetainedWork(work: Work): void {
  if (!work || typeof work !== 'object' || Array.isArray(work) || (typeof work.id !== 'string' || !work.id.length)
    || !kinds.has(work.kind) || !statuses.has(work.status)
    || typeof work.dueTime !== 'string' || !Number.isFinite(Date.parse(work.dueTime))
    || !['wall','simulation'].includes(work.timeBasis) || !Number.isSafeInteger(work.order)
    || !Number.isSafeInteger(work.attempt) || work.attempt < 0 || (typeof work.operationId !== 'string' || !work.operationId.length)
    || (typeof work.workstationId !== 'string' || !work.workstationId.length) || !work.payload || typeof work.payload !== 'object' || Array.isArray(work.payload)
    || work.retryAt !== undefined && (typeof work.retryAt !== 'string' || !Number.isFinite(Date.parse(work.retryAt)))
    || work.blockedContext !== undefined && typeof work.blockedContext !== 'string') throw new Error('Invalid retained work.');
}
export function decodeRetainedPending(raw: string): Work[] {
  const work: unknown = JSON.parse(raw);
  if (!Array.isArray(work)) throw new Error('Invalid retained work.');
  const ids = new Set<string>();
  for (const item of work) {
    validateRetainedWork(item);
    if (ids.has(item.id)) throw new Error('Duplicate retained work identity.');
    ids.add(item.id);
  }
  return work;
}
export function decodeRetainedWork(record: string): Work { const work: Work = JSON.parse(record); validateRetainedWork(work); return work; }
