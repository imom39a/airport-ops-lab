import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

export interface SoakCaptureLimits {
  maxLineBytes: number;
  maxSegmentBytes: number;
  maxTotalBytes: number;
  maxSegments: number;
}
export interface SoakCaptureArtifact {
  name: string;
  bytes: number;
  digest: string;
}
export interface SoakCaptureResult {
  status: 'captured' | 'incomplete';
  reason?: 'line-limit' | 'total-limit' | 'segment-limit' | 'invalid-utf8' | 'partial-line' | 'source-loss';
  /** True when bytes were omitted or source EOF was not confirmed. */
  truncated: boolean;
  artifacts: SoakCaptureArtifact[];
}
class CaptureStorageError extends Error {
  constructor() { super('Capture storage is unavailable or changed'); }
}
function privateDirectory(directory: string, expected?: { dev: number; ino: number }) {
  try {
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o700
      || (expected && (info.dev !== expected.dev || info.ino !== expected.ino))) throw new CaptureStorageError();
    return info;
  } catch { throw new CaptureStorageError(); }
}
function publish(directory: string, name: string, bytes: Uint8Array): SoakCaptureArtifact {
  try {
    const temporary = join(directory, `.pending-${randomUUID()}`);
    const fd = openSync(temporary, 'wx', 0o600);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o600) throw new CaptureStorageError();
      writeFileSync(fd, bytes); fsyncSync(fd);
    } finally { closeSync(fd); }
    linkSync(temporary, join(directory, name));
    unlinkSync(temporary);
    const directoryFd = openSync(directory, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { fsyncSync(directoryFd); } finally { closeSync(directoryFd); }
    return { name, bytes: bytes.byteLength, digest: createHash('sha256').update(bytes).digest('hex') };
  } catch { throw new CaptureStorageError(); }
}

/** Raw transport integrity only. Captured bytes do not attest continuity or Native effects.
 * The caller owns stream cancellation, completion provenance and semantic allowlisting.
 * Raw artifacts can contain sensitive material and must stay in private evidence storage.
 * This function does not reopen or recover crash files, enforce timeouts or certify coverage.
 */
export async function captureSoakBytes(input: {
  directory: string;
  source: AsyncIterable<Uint8Array>;
  completion: Promise<'complete' | 'lost'>;
  limits: SoakCaptureLimits;
}): Promise<SoakCaptureResult> {
  const completion = input.completion.then((status) => status === 'complete' ? 'complete' : 'lost', () => 'lost');
  const limits = { ...input.limits };
  if (Object.keys(limits).sort().join(',') !== 'maxLineBytes,maxSegmentBytes,maxSegments,maxTotalBytes'
    || Object.values(limits).some((value) => !Number.isSafeInteger(value) || value < 1)
    || limits.maxLineBytes > 1_048_576 || limits.maxSegmentBytes > 16_777_216
    || limits.maxTotalBytes > 1_099_511_627_776 || limits.maxSegments > 1_000_000
    || limits.maxLineBytes > limits.maxSegmentBytes || limits.maxSegmentBytes > limits.maxTotalBytes) throw new Error('Capture limits are invalid');
  const directory = input.directory;
  const parent = dirname(directory);
  let parentIdentity: ReturnType<typeof privateDirectory>;
  let directoryIdentity: ReturnType<typeof privateDirectory>;
  try {
    if (!isAbsolute(directory) || realpathSync(parent) !== parent) throw new CaptureStorageError();
    parentIdentity = privateDirectory(parent);
    mkdirSync(directory, { mode: 0o700 });
    directoryIdentity = privateDirectory(directory);
  } catch { throw new CaptureStorageError(); }
  function guardStorage() {
    privateDirectory(parent, parentIdentity);
    privateDirectory(directory, directoryIdentity);
  }
  const artifacts: SoakCaptureArtifact[] = [];
  const line = Buffer.alloc(limits.maxLineBytes);
  const segment = Buffer.alloc(limits.maxSegmentBytes);
  let lineBytes = 0;
  let segmentBytes = 0;
  let totalBytes = 0;
  function retain(bytes: Uint8Array, suffix: 'raw' | 'unfinished') {
    if (artifacts.length === limits.maxSegments) return false;
    guardStorage();
    artifacts.push(publish(directory, `${String(artifacts.length + 1).padStart(12, '0')}.${suffix}`, bytes));
    guardStorage();
    return true;
  }
  function flush() {
    if (segmentBytes === 0) return true;
    if (!retain(segment.subarray(0, segmentBytes), 'raw')) return false;
    segmentBytes = 0;
    return true;
  }
  try { for await (const chunk of input.source) {
    if (!(chunk instanceof Uint8Array)) throw new Error('Capture source is not an original byte stream');
    let offset = 0;
    while (offset < chunk.byteLength) {
      const newline = chunk.indexOf(10, offset);
      const end = newline === -1 ? chunk.byteLength : newline + 1;
      const length = end - offset;
      const lineAvailable = line.byteLength - lineBytes;
      const totalAvailable = limits.maxTotalBytes - totalBytes;
      const available = Math.min(lineAvailable, totalAvailable);
      if (length > available) {
        line.set(chunk.subarray(offset, offset + available), lineBytes);
        lineBytes += available;
        if (!flush() || (lineBytes !== 0 && !retain(line.subarray(0, lineBytes), 'unfinished'))) return { status: 'incomplete', reason: 'segment-limit', truncated: true, artifacts };
        const reason = totalAvailable <= lineAvailable ? 'total-limit' : 'line-limit';
        lineBytes = 0;
        return { status: 'incomplete', reason, truncated: true, artifacts };
      }
      line.set(chunk.subarray(offset, end), lineBytes);
      lineBytes += length;
      totalBytes += length;
      offset = end;
      if (newline === -1) continue;
      try { new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(line.subarray(0, lineBytes)); }
      catch {
        if (!flush() || !retain(line.subarray(0, lineBytes), 'unfinished')) return { status: 'incomplete', reason: 'segment-limit', truncated: true, artifacts };
        lineBytes = 0;
        return { status: 'incomplete', reason: 'invalid-utf8', truncated: true, artifacts };
      }
      if (segmentBytes + lineBytes > segment.byteLength && !flush()) return { status: 'incomplete', reason: 'segment-limit', truncated: true, artifacts };
      if (artifacts.length === limits.maxSegments) return { status: 'incomplete', reason: 'segment-limit', truncated: true, artifacts };
      segment.set(line.subarray(0, lineBytes), segmentBytes);
      segmentBytes += lineBytes;
      lineBytes = 0;
    }
  } } catch (error) {
    if (error instanceof CaptureStorageError) throw error;
    if (!flush() || (lineBytes !== 0 && !retain(line.subarray(0, lineBytes), 'unfinished'))) return { status: 'incomplete', reason: 'segment-limit', truncated: true, artifacts };
    return { status: 'incomplete', reason: 'source-loss', truncated: true, artifacts };
  }
  if (!flush()) return { status: 'incomplete', reason: 'segment-limit', truncated: true, artifacts };
  if (lineBytes !== 0) {
    if (!retain(line.subarray(0, lineBytes), 'unfinished')) return { status: 'incomplete', reason: 'segment-limit', truncated: true, artifacts };
    return { status: 'incomplete', reason: 'partial-line', truncated: false, artifacts };
  }
  if (await completion !== 'complete') return { status: 'incomplete', reason: 'source-loss', truncated: false, artifacts };
  guardStorage();
  return { status: 'captured', truncated: false, artifacts };
}
