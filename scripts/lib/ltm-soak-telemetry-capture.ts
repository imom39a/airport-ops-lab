import {decodeSoakTelemetryLine, type SoakTelemetryLine} from './ltm-soak-telemetry.ts';
import { captureSoakBytes, type SoakCaptureLimits, type SoakCaptureResult } from './ltm-soak-capture.ts';
import { createSoakTelemetryAdmission, type SoakTelemetryAdmission } from './ltm-soak-telemetry-admission.ts';
import { types } from 'node:util';
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const arrayBuffer = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'buffer')!.get!;
const byteOffset = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteOffset')!.get!;
const byteLength = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteLength')!.get!;
function packet(value: unknown) {
  if (!value || typeof value !== 'object' || types.isProxy(value) || Array.isArray(value)) throw new Error();
  const prototype = Object.getPrototypeOf(value);
  const keys = Reflect.ownKeys(value);
  if ((prototype !== Object.prototype && prototype !== null) || keys.length !== 2
    || keys.some((key) => key !== 'channel' && key !== 'bytes')) throw new Error();
  const channel = Object.getOwnPropertyDescriptor(value, 'channel')!;
  const bytes = Object.getOwnPropertyDescriptor(value, 'bytes')!;
  if (!channel.enumerable || !bytes.enumerable || !Object.hasOwn(channel, 'value') || !Object.hasOwn(bytes, 'value')) throw new Error();
  if (channel.value !== 'stdout' && channel.value !== 'stderr') throw new Error();
  return { channel: channel.value, bytes: bytes.value };
}

export interface SoakTelemetryCaptureInput {
  directory: string;
  /** Caller-owned pull stream with exact channel tags and no decoded text. */
  source: AsyncIterable<{ channel: 'stdout' | 'stderr'; bytes: Uint8Array }>;
  /** Caller confirms both pipes drained and actual process/transport exit. */
  completion: Promise<'complete' | 'lost'>;
  limits: SoakCaptureLimits;
  maxChunkBytes: number;
  /** Optional synchronous owned observer receives independent admitted copies. */
  onLine?: (line: SoakTelemetryLine) => void;
}
export interface SoakTelemetryCaptureResult {
  status: 'captured' | 'incomplete';
  capture: SoakCaptureResult;
  /** Framer counts cover forwarded bytes/handed-off rows, not full transport or durability. */
  admission: SoakTelemetryAdmission;
  sourceExhausted: boolean;
  completion: 'complete' | 'lost' | 'not-observed';
  reason?: 'admission-refused' | 'input-limit' | 'capture-limit' | 'capture-incomplete' | 'source-loss';
}
/** Proposed-v1 semantic admission before neutral raw persistence, with no line queue.
 * Snapshot bounds permit one original chunk copy<=maxChunkBytes (1..65536), one admitted
 * row<=8192 and the existing framer/capture's declared bounded buffers. Caller-owned
 * source allocations and stream/process buffers are separate; no upstream queue is managed.
 * LF slicing hands at most one row to a synchronous undefined-returning sink. Exact
 * decoder-admitted bytes reach capture without redaction/re-encoding; line/total budgets
 * withhold whole rows before raw capture could retain a truncated row prefix.
 * Captured requires source exhaustion, caller-confirmed completion and BOTH primitives'
 * success. Earlier valid artifacts remain incomplete after any later refusal/loss/cap.
 * Early refusal invokes iterator return through for-await: caller owns prompt cancellation,
 * separate pipe drain/exit, timeouts and source next/return/completion settlement. No resource
 * is killed, polled, resumed, acquired or recovered here. Failed storage rejects with the
 * raw primitive's fixed error; valid-prefix artifacts may already exist in that case too.
 * No origin/authenticity, sequence/time/process/host continuity, effects or covered hours
 * follow from rows, EOF, counters, fixture pipes or the word captured. Refusal digests are
 * the framer's bounded<=8192-byte prefixes, not omitted bytes/full transport hashes.
 */
export async function captureSoakTelemetry(input: SoakTelemetryCaptureInput): Promise<SoakTelemetryCaptureResult> {
  const onLine=input.onLine;
  if(onLine!==undefined&&(typeof onLine!=='function'||types.isProxy(onLine)||types.isAsyncFunction(onLine)))throw Error('Telemetry observer refused');
  const maxChunkBytes = input.maxChunkBytes;
  const limits = { ...input.limits };
  if (!Number.isSafeInteger(maxChunkBytes) || maxChunkBytes < 1 || maxChunkBytes > 65536)
    throw new Error('Telemetry capture limits are invalid');
  let pending: Buffer | undefined;
  let summary: SoakTelemetryAdmission = { status: 'open', releasedLines: 0, receivedBytes: 0 };
  const admission = createSoakTelemetryAdmission((line) => { pending = line; });
  let sourceExhausted = false;
  let observed: SoakTelemetryCaptureResult['completion'] = 'not-observed';
  let reason: SoakTelemetryCaptureResult['reason'];
  let admittedBytes = 0;
  const completed = input.completion.then((value: unknown) => value, () => 'lost');
  const end = Promise.withResolvers<'complete' | 'lost'>();
  async function* admitted() {
    try {
      for await (const entry of input.source) {
        let event;
        try { event = packet(entry); }
        catch { summary = Reflect.apply(admission.push, undefined, [undefined, undefined]); return; }
        if (!types.isUint8Array(event.bytes) || types.isProxy(event.bytes)) {
          summary = Reflect.apply(admission.push, undefined, [event.channel, event.bytes]); return;
        }
        const view = new Uint8Array(arrayBuffer.call(event.bytes), byteOffset.call(event.bytes), byteLength.call(event.bytes));
        if (view.byteLength > maxChunkBytes) { reason = 'input-limit'; return; }
        const bytes = Buffer.from(view);
        let offset = 0;
        while (offset < bytes.byteLength) {
          const newline = bytes.indexOf(10, offset);
          const next = newline === -1 ? bytes.byteLength : newline + 1;
          summary = admission.push(event.channel, bytes.subarray(offset, next)); offset = next;
          if (pending) {
            const line = pending; pending = undefined;
            if (line.byteLength > limits.maxLineBytes || line.byteLength > limits.maxSegmentBytes
              || line.byteLength > limits.maxTotalBytes - admittedBytes) { reason = 'capture-limit'; return; }
            if(onLine&&onLine(decodeSoakTelemetryLine(line,'stdout'))!==undefined)throw Error('Telemetry observer refused');
            admittedBytes += line.byteLength; yield line;
          }
          if (summary.status === 'refused') return;
        }
      }
      sourceExhausted = true;
      const completion = await completed;
      observed = completion === 'complete' || completion === 'lost' ? completion : 'not-observed';
      summary = Reflect.apply(admission.finish, undefined, [completion]);
    } catch {
      reason ??= summary.status === 'refused' ? 'admission-refused' : 'source-loss';
    } finally {
      pending = undefined;
      if (summary.status === 'open') summary = admission.finish('lost');
      end.resolve(summary.status === 'complete' ? 'complete' : 'lost');
    }
  }
  const capture = await captureSoakBytes({ directory: input.directory, source: admitted(), completion: end.promise, limits });
  const status = capture.status === 'captured' && summary.status === 'complete' ? 'captured' : 'incomplete';
  if (capture.status === 'incomplete' && capture.reason !== 'source-loss') reason ??= 'capture-incomplete';
  return { status, capture, admission: summary, sourceExhausted, completion: observed,
    ...(status === 'incomplete' ? { reason: reason ?? (summary.status === 'refused' ? 'admission-refused' : 'capture-incomplete') } : {}) };
}
