import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, opendirSync, openSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Structural integrity only. No record or sealed state attests elapsed production coverage. */
export interface SoakLedgerHeader {
  version: 1;
  measurementId: string;
  sourceFingerprint: string;
  requirementFingerprint: string;
  planDigest: string;
  imageId: string;
  configDigest: string;
  datasetDigest: string;
  scopeDigest: string;
  actorsDigest: string;
  resourcesDigest: string;
  coveragePolicyDigest: string;
  maxRecordBytes: number;
  maxRecords: number;
}
export interface SoakLedgerObservation {
  kind: 'observation' | 'interrupted' | 'failure' | 'seal';
  emittedAtMs: number;
  receivedAtMs: number;
  artifactDigest: string;
}
export interface SoakLedgerRecord extends SoakLedgerObservation {
  version: 1;
  measurementId: string;
  headerDigest: string;
  sequence: number;
  previousDigest: string;
  digest: string;
}
export type SoakLedgerState = 'prepared' | 'measuring' | 'interrupted' | 'failed' | 'sealed';
export interface SoakLedgerAnchor { sequence: number; digest: string }
export interface SoakLedgerUnpublishedFile { name: string; digest: string }

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
const digest = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
const bytesFor = (value: unknown) => `${canonical(value)}\n`;
const recordName = (sequence: number) => `${String(sequence).padStart(12, '0')}.json`;
const hashPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const headerKeys = ['version', 'measurementId', 'sourceFingerprint', 'requirementFingerprint', 'planDigest', 'imageId', 'configDigest', 'datasetDigest', 'scopeDigest', 'actorsDigest', 'resourcesDigest', 'coveragePolicyDigest', 'maxRecordBytes', 'maxRecords'];
const observationKeys = ['kind', 'emittedAtMs', 'receivedAtMs', 'artifactDigest'];
const recordKeys = [...observationKeys, 'version', 'measurementId', 'headerDigest', 'sequence', 'previousDigest', 'digest'];

function exactKeys(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) throw new Error('Ledger fields are missing or unexpected');
}
function integer(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Ledger integer is unsafe');
}
function hash(value: unknown) {
  if (typeof value !== 'string' || !hashPattern.test(value)) throw new Error('Ledger digest is invalid');
}
function validateHeader(header: SoakLedgerHeader) {
  exactKeys(header, headerKeys);
  if (header.version !== 1 || typeof header.measurementId !== 'string' || !uuidPattern.test(header.measurementId)
    || typeof header.imageId !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(header.imageId)) throw new Error('Ledger identity is invalid');
  for (const key of ['sourceFingerprint', 'requirementFingerprint', 'planDigest', 'configDigest', 'datasetDigest', 'scopeDigest', 'actorsDigest', 'resourcesDigest', 'coveragePolicyDigest'] as const) hash(header[key]);
  integer(header.maxRecordBytes); integer(header.maxRecords);
  if (header.maxRecordBytes < 1024 || header.maxRecordBytes > 1_048_576 || header.maxRecords < 1 || header.maxRecords > 1_000_000) throw new Error('Ledger bounds are invalid');
}
function validateObservation(observation: SoakLedgerObservation) {
  if (!['observation', 'interrupted', 'failure', 'seal'].includes(observation.kind)) throw new Error('Ledger record kind is invalid');
  integer(observation.emittedAtMs); integer(observation.receivedAtMs); hash(observation.artifactDigest);
  if (observation.receivedAtMs < observation.emittedAtMs) throw new Error('Ledger receive time precedes emission');
}
function privateDirectory(directory: string) {
  const info = lstatSync(directory);
  if (!info.isDirectory() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid?.()) throw new Error('Ledger directory ownership or mode differs');
  return info;
}
function privateBytes(path: string, limit: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid?.()
      || info.size > limit) throw new Error('Ledger evidence ownership, mode or bound differs');
    const buffer = Buffer.alloc(limit + 1);
    let length = 0;
    while (length <= limit) {
      const read = readSync(fd, buffer, length, buffer.length - length, null);
      if (!read) break;
      length += read;
    }
    if (length > limit || fstatSync(fd).size !== info.size || length !== info.size) throw new Error('Ledger evidence exceeds bound or changed while reading');
    // Retain a BOM as data so decoding cannot conceal changed evidence bytes.
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, length)); }
    catch { throw new Error('Ledger evidence encoding is invalid'); }
  } finally { closeSync(fd); }
}
function evidenceNames(directory: string, limit: number) {
  const handle = opendirSync(directory);
  const names: string[] = [];
  try {
    for (let entry = handle.readSync(); entry; entry = handle.readSync()) {
      if (names.length === limit) throw new Error('Ledger directory exceeds bound');
      names.push(entry.name);
    }
  } finally { handle.closeSync(); }
  return names;
}

function syncDirectory(directory: string) {
  const fd = openSync(directory, constants.O_RDONLY);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
function publish(directory: string, name: string, bytes: string) {
  const temporary = join(directory, `.pending-${randomUUID()}`);
  const fd = openSync(temporary, 'wx', 0o600);
  try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
  // link refuses replacement; the complete file is synced before publication.
  linkSync(temporary, join(directory, name));
  unlinkSync(temporary);
  syncDirectory(directory);
}

/** Resume admission needs an externally retained prefix and exact unfinished-file inventory.
 * Unanchored inspection establishes structure only. Newly discovered crash files require separate recovery assessment.
 */
export function inspectSoakLedger(directory: string, expectedHeader: SoakLedgerHeader, expectedPrefix?: SoakLedgerAnchor,
  expectedUnpublished?: SoakLedgerUnpublishedFile[]) {
  validateHeader(expectedHeader);
  if (expectedUnpublished !== undefined) {
    if (expectedPrefix === undefined || !Array.isArray(expectedUnpublished)
      || expectedUnpublished.length > expectedHeader.maxRecords + 100) throw new Error('Ledger resume requires a prefix and bounded unfinished-file inventory');
    const seen = new Set<string>();
    for (const entry of expectedUnpublished) {
      exactKeys(entry, ['name', 'digest']);
      if (typeof entry.name !== 'string' || !entry.name.startsWith('.pending-')
        || !uuidPattern.test(entry.name.slice(9)) || seen.has(entry.name)) throw new Error('Ledger unfinished-file inventory is invalid');
      hash(entry.digest);
      seen.add(entry.name);
    }
  }
  privateDirectory(directory);
  const headerBytes = privateBytes(join(directory, 'header.json'), 4096);
  if (headerBytes !== bytesFor(expectedHeader)) throw new Error('Ledger header ancestry differs');
  const headerDigest = digest(headerBytes);
  const records: SoakLedgerRecord[] = [];
  let previousDigest = headerDigest;
  let state: SoakLedgerState = 'prepared';
  const entries = evidenceNames(directory, expectedHeader.maxRecords + 102);
  for (const name of entries) {
    if (!/^\d{12}\.json$/.test(name) && name !== 'header.json' && name !== 'writer.lock'
      && !(name.startsWith('.pending-') && uuidPattern.test(name.slice(9)))) throw new Error('Ledger evidence name is unexpected');
  }
  if (entries.includes('writer.lock')) privateBytes(join(directory, 'writer.lock'), 1024);
  const names = entries.filter((name) => /^\d{12}\.json$/.test(name)).sort();
  if (names.length > expectedHeader.maxRecords) throw new Error('Ledger record count exceeds bound');
  for (const name of names) {
    if (state === 'failed' || state === 'sealed') throw new Error('Ledger has records after terminal state');
    const sequence = records.length + 1;
    if (name !== recordName(sequence)) throw new Error('Ledger durable prefix has a sequence gap');
    const bytes = privateBytes(join(directory, name), expectedHeader.maxRecordBytes);
    let record: SoakLedgerRecord;
    try { record = JSON.parse(bytes); } catch { throw new Error('Ledger record JSON is invalid'); }
    exactKeys(record, recordKeys);
    validateObservation(record); integer(record.sequence);
    hash(record.digest); hash(record.previousDigest); hash(record.headerDigest);
    const { digest: storedDigest, ...content } = record;
    if (record.version !== 1 || bytes !== bytesFor(record) || storedDigest !== digest(bytesFor(content)) || record.sequence !== sequence
      || record.previousDigest !== previousDigest || record.headerDigest !== headerDigest || record.measurementId !== expectedHeader.measurementId) {
      throw new Error('Ledger record ancestry or digest differs');
    }
    state = record.kind === 'failure' ? 'failed' : record.kind === 'seal' ? 'sealed' : record.kind === 'interrupted' ? 'interrupted' : 'measuring';
    records.push(record);
    previousDigest = storedDigest;
  }
  const unpublished = entries.filter((name) => name.startsWith('.pending-')).sort().map((name) => ({
    name, digest: digest(privateBytes(join(directory, name), expectedHeader.maxRecordBytes)),
  }));
  if (expectedUnpublished !== undefined && bytesFor(unpublished) !== bytesFor([...expectedUnpublished].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    throw new Error('Ledger retained unfinished-file inventory differs');
  }
  if (expectedPrefix !== undefined) {
    exactKeys(expectedPrefix, ['sequence', 'digest']); integer(expectedPrefix.sequence); hash(expectedPrefix.digest);
    const actual = expectedPrefix.sequence === 0 ? headerDigest : records[expectedPrefix.sequence - 1]?.digest;
    if (actual !== expectedPrefix.digest) throw new Error('Ledger retained prefix anchor differs');
  }
  return { header: JSON.parse(bytesFor(expectedHeader)) as SoakLedgerHeader, headerDigest, records, state, terminalDigest: previousDigest,
    unpublished, unpublishedDigest: digest(bytesFor(unpublished)) };
}

export function createSoakLedger(directory: string, header: SoakLedgerHeader) {
  validateHeader(header);
  mkdirSync(directory, { mode: 0o700 });
  publish(directory, 'header.json', bytesFor(header));
  return openSoakLedger(directory, header);
}

/** Crash locks are never reclaimed from PID existence; a separately verified recovery protocol is required. */
export function openSoakLedger(directory: string, expectedHeader: SoakLedgerHeader, expectedPrefix?: SoakLedgerAnchor,
  expectedUnpublished?: SoakLedgerUnpublishedFile[]) {
  validateHeader(expectedHeader);
  const directoryIdentity = privateDirectory(directory);
  expectedHeader = JSON.parse(bytesFor(expectedHeader));
  const lockPath = join(directory, 'writer.lock');
  const lockBytes = bytesFor({ pid: process.pid, nonce: randomUUID() });
  let lock: number;
  try { lock = openSync(lockPath, 'wx', 0o600); }
  catch { throw new Error('Ledger writer already owned or ownership unavailable'); }
  try { writeFileSync(lock, lockBytes); fsyncSync(lock); } finally { closeSync(lock); }
  syncDirectory(directory);
  function release() {
    const identity = privateDirectory(directory);
    if (identity.dev !== directoryIdentity.dev || identity.ino !== directoryIdentity.ino || privateBytes(lockPath, 1024) !== lockBytes) throw new Error('Ledger writer ownership changed');
    unlinkSync(lockPath);
    syncDirectory(directory);
  }
  let current: ReturnType<typeof inspectSoakLedger>;
  try { current = inspectSoakLedger(directory, expectedHeader, expectedPrefix, expectedUnpublished); }
  catch (error) { release(); throw error; }
  function refresh(expected = { sequence: current.records.length, digest: current.terminalDigest }) {
    const next = inspectSoakLedger(directory, expectedHeader, expected);
    const retained = new Map(next.unpublished.map((entry) => [entry.name, entry.digest]));
    for (const known of current.unpublished) {
      if (retained.get(known.name) !== known.digest) throw new Error('Known unpublished tail disappeared or changed');
    }
    current = next;
  }
  let closed = false;
  return {
    append(observation: SoakLedgerObservation) {
      if (closed) throw new Error('Ledger writer is closed');
      exactKeys(observation, observationKeys);
      validateObservation(observation);
      const identity = privateDirectory(directory);
      if (identity.dev !== directoryIdentity.dev || identity.ino !== directoryIdentity.ino || privateBytes(lockPath, 1024) !== lockBytes) throw new Error('Ledger writer ownership changed');
      refresh();
      if (current.state === 'failed' || current.state === 'sealed') throw new Error('Ledger is terminal');
      if (current.unpublished.length && !current.records.some((record) => record.kind === 'interrupted' && record.artifactDigest === current.unpublishedDigest)
        && !(observation.kind === 'interrupted' && observation.artifactDigest === current.unpublishedDigest)) {
        throw new Error('Unpublished tail requires an interrupted boundary');
      }
      if (current.records.length >= expectedHeader.maxRecords) throw new Error('Ledger record count exceeds bound');
      const content = {
        ...observation, version: 1 as const, measurementId: expectedHeader.measurementId,
        headerDigest: current.headerDigest, sequence: current.records.length + 1, previousDigest: current.terminalDigest,
      };
      const record = { ...content, digest: digest(bytesFor(content)) };
      if (Buffer.byteLength(bytesFor(record)) > expectedHeader.maxRecordBytes) throw new Error('Ledger record exceeds bound');
      publish(directory, recordName(record.sequence), bytesFor(record));
      refresh({ sequence: record.sequence, digest: record.digest });
      return record;
    },
    close() { if (!closed) { release(); closed = true; } },
  };
}

export interface SoakCoverageInterval { startMs: number; endMs: number }

function unionIntervals(intervals: SoakCoverageInterval[]) {
  if (!Array.isArray(intervals)) throw new Error('Coverage interval arrays are required');
  const sorted = intervals.map((interval) => {
    exactKeys(interval, ['startMs', 'endMs']);
    integer(interval.startMs); integer(interval.endMs);
    if (interval.endMs <= interval.startMs) throw new Error('Coverage intervals must have positive duration');
    return { ...interval };
  }).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const result: SoakCoverageInterval[] = [];
  for (const interval of sorted) {
    const previous = result.at(-1);
    if (previous && interval.startMs <= previous.endMs) previous.endMs = Math.max(previous.endMs, interval.endMs);
    else result.push(interval);
  }
  return result;
}
function subtractIntervals(intervals: SoakCoverageInterval[], exclusions: SoakCoverageInterval[]) {
  const result: SoakCoverageInterval[] = [];
  for (const interval of intervals) {
    let startMs = interval.startMs;
    for (const exclusion of exclusions) {
      if (exclusion.endMs <= startMs) continue;
      if (exclusion.startMs >= interval.endMs) break;
      if (exclusion.startMs > startMs) result.push({ startMs, endMs: exclusion.startMs });
      startMs = Math.max(startMs, Math.min(interval.endMs, exclusion.endMs));
    }
    if (startMs < interval.endMs) result.push({ startMs, endMs: interval.endMs });
  }
  return result;
}
function duration(intervals: SoakCoverageInterval[]) {
  let total = 0;
  for (const interval of intervals) { total += interval.endMs - interval.startMs; integer(total); }
  return total;
}

/** Arithmetic for independently established intervals; cannot establish any interval's real-world provenance. */
export function summarizeSoakCoverage(service: SoakCoverageInterval[], unattended: SoakCoverageInterval[], exclusions: SoakCoverageInterval[]) {
  const serviceUnion = unionIntervals(service);
  const unattendedUnion = unionIntervals(unattended);
  const excludedUnion = unionIntervals(exclusions);
  if (subtractIntervals(unattendedUnion, serviceUnion).length) throw new Error('Unattended interval is outside service coverage');
  const coveredIntervals = subtractIntervals(serviceUnion, excludedUnion);
  const unattendedIntervals = subtractIntervals(unattendedUnion, excludedUnion);
  const coveredMs = duration(coveredIntervals);
  return { coveredMs, unattendedMs: duration(unattendedIntervals), excludedMs: duration(serviceUnion) - coveredMs, coveredIntervals, unattendedIntervals };
}
