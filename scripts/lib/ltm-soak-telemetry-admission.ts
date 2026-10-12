import { decodeSoakTelemetryLine } from './ltm-soak-telemetry.ts';
import { createHash } from 'node:crypto';
import { types } from 'node:util';

const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const arrayBuffer = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'buffer')!.get!;
const byteOffset = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteOffset')!.get!;
const byteLength = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteLength')!.get!;

export type SoakTelemetryRefusalReason = 'stderr' | 'line-refused' | 'line-limit' | 'partial-line' | 'transport-loss'
  | 'invalid-input' | 'invalid-completion' | 'counter-limit' | 'sink-failure' | 'reentrant' | 'after-completion';
export interface SoakTelemetryRefusal {
  reason: SoakTelemetryRefusalReason;
  observedBytes: number | null;
  prefixBytes: number;
  digest: string | null;
  truncated: boolean;
  unobservedLoss: boolean;
}
export interface SoakTelemetryAdmission {
  status: 'open' | 'complete' | 'refused';
  releasedLines: number;
  receivedBytes: number | null;
  refusal?: SoakTelemetryRefusal;
}

/** Fixed proposed-v1 LF framer before raw persistence, not a collector or coverage oracle.
 * The caller supplies true original stdout/stderr channel provenance and actual final
 * transport completion. Only a complete unchanged row admitted by the semantic decoder
 * reaches the synchronous, bounded, void-returning sink. Released means handed to the
 * sink, not durable storage. Sink side effects/latency remain caller responsibilities.
 * Pending raw storage is8192bytes; refused raw data is cleared after a bounded prefix
 * hash. Diagnostics retain only fixed reasons, factual counts and prefix digests.
 * Null counts/digests denote unavailable original bytes, never zero discrepancies.
 * Unknown source origin, process identity, sequence gaps and elapsed time stay unproved.
 */
export function createSoakTelemetryAdmission(sink: (line: Buffer) => void) {
  if (typeof sink !== 'function' || types.isProxy(sink) || types.isAsyncFunction(sink)) throw new Error('Telemetry sink refused');
  const pending = Buffer.alloc(8192);
  let pendingBytes = 0;
  let releasedLines = 0;
  let receivedBytes = 0;
  let receivedKnown = true;
  let refusal: SoakTelemetryRefusal | undefined;
  let busy = false;
  let completed = false;
  function snapshot(status: 'open' | 'complete' = 'open'): SoakTelemetryAdmission {
    return Object.freeze({ status: refusal ? 'refused' : status, releasedLines, receivedBytes: receivedKnown ? receivedBytes : null,
      ...(refusal ? { refusal: Object.freeze({ ...refusal }) } : {}) });
  }
  function refuse(reason: SoakTelemetryRefusalReason, bytes?: Uint8Array, observedBytes = bytes?.byteLength ?? null) {
    if (refusal) return;
    const prefix = bytes?.subarray(0, 8192);
    refusal = { reason, observedBytes, prefixBytes: prefix?.byteLength ?? 0,
      digest: prefix ? createHash('sha256').update(prefix).digest('hex') : null,
      truncated: observedBytes !== null && observedBytes > (prefix?.byteLength ?? 0), unobservedLoss: bytes === undefined };
    pending.fill(0); pendingBytes = 0;
  }
  return {
    push(channel: 'stdout' | 'stderr', bytes: Uint8Array): SoakTelemetryAdmission {
      if (refusal) return snapshot();
      if (busy) { refuse('reentrant'); return snapshot(); }
      if (completed) { refuse('after-completion'); return snapshot(); }
      if (types.isProxy(bytes) || !types.isUint8Array(bytes)) { receivedKnown = false; refuse('invalid-input'); return snapshot(); }
      try { bytes = new Uint8Array(arrayBuffer.call(bytes), byteOffset.call(bytes), byteLength.call(bytes)); }
      catch { receivedKnown = false; refuse('invalid-input'); return snapshot(); }
      if (!Number.isSafeInteger(receivedBytes + bytes.byteLength)) { receivedKnown = false; refuse('counter-limit', bytes); return snapshot(); }
      receivedBytes += bytes.byteLength;
      if (channel !== 'stdout' && channel !== 'stderr') { refuse('invalid-input', bytes); return snapshot(); }
      if (channel === 'stderr' && bytes.byteLength) { refuse('stderr', bytes); return snapshot(); }
      busy = true;
      try {
        let offset = 0;
        while (offset < bytes.byteLength) {
          const available = pending.byteLength - pendingBytes;
          const window = bytes.subarray(offset, Math.min(bytes.byteLength, offset + available + 1));
          const newline = window.indexOf(10);
          const length = newline === -1 ? window.byteLength : newline + 1;
          if (length > available) {
            pending.set(window.subarray(0, available), pendingBytes);
            refuse('line-limit', pending, pendingBytes + length); return snapshot();
          }
          pending.set(window.subarray(0, length), pendingBytes); pendingBytes += length; offset += length;
          if (newline === -1) continue;
          let decoded;
          try { decoded = decodeSoakTelemetryLine(pending.subarray(0, pendingBytes), 'stdout'); }
          catch { refuse('line-refused', pending.subarray(0, pendingBytes)); return snapshot(); }
          pending.fill(0, 0, pendingBytes); pendingBytes = 0;
          if (!Number.isSafeInteger(releasedLines + 1)) { refuse('counter-limit', decoded.bytes); return snapshot(); }
          releasedLines++;
          try {
            const result: unknown = sink(decoded.bytes);
            if (result !== undefined) {
              if (types.isPromise(result)) void Promise.prototype.then.call(result, () => {}, () => {});
              refuse('sink-failure', decoded.bytes); return snapshot();
            }
          } catch { refuse('sink-failure', decoded.bytes); return snapshot(); }
          if (refusal) return snapshot();
        }
        return snapshot();
      } finally { busy = false; }
    },
    finish(completion: 'complete' | 'lost'): SoakTelemetryAdmission {
      if (busy) { refuse('reentrant'); return snapshot(); }
      if (completed) { refuse('after-completion'); return snapshot(); }
      if (completion !== 'complete' && completion !== 'lost') refuse('invalid-completion');
      else if (completion === 'lost') {
        refuse('transport-loss', pending.subarray(0, pendingBytes));
        if (refusal) refusal.unobservedLoss = true;
      } else if (pendingBytes) refuse('partial-line', pending.subarray(0, pendingBytes));
      if (!refusal) completed = true;
      return snapshot('complete');
    },
  };
}
