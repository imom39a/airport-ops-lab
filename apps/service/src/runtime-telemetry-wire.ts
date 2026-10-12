/** Node-owned runtime v1. Structural admission alone never establishes production health.
 * Producer obligation: recursively sort object keys by JS string order, serialize every
 * scalar with JSON.stringify, add exactly one LF, and emit at most8192 original UTF-8 bytes.
 * UTC instants use exact Date.toISOString millisecond form. No normalization occurs here.
 * Structural admission does not establish source identity, scope, afterCOMMIT origin,
 * sequence continuity, completion, quiet state, elapsed coverage or actual effect counts.
 */
export interface SoakTelemetryLine {
  row: Record<string, unknown>;
  bytes: Buffer;
}
function object(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
}
function keys(value: unknown, required: readonly string[], optional: readonly string[] = []): asserts value is Record<string, unknown> {
  object(value);
  if (required.some((key) => !Object.hasOwn(value, key)) || Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))) throw new Error();
}
function integer(value: unknown, minimum = 0) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) throw new Error();
}
function oneOf(value: unknown, allowed: readonly (string | number)[]) {
  if (typeof value !== 'string' && typeof value !== 'number' || !allowed.includes(value)) throw new Error();
}
function uuid(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) throw new Error();
}
function instant(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw new Error();
}
function hash(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error();
}
function reference(value: unknown) {
  keys(value, ['format', 'value']);
  if (value.format === 'uuid') uuid(value.value);
  else if (value.format === 'sha256') hash(value.value);
  else throw new Error();
}
const commands = ['assignSeat', 'resolveHold', 'checkIn', 'acceptBag', 'printDocument', 'reprintDocument', 'completePrintJob',
  'bindReader', 'acknowledgeReadiness', 'startBoarding', 'pauseBoarding', 'boardPassenger', 'observeBagLoaded', 'closeoutFlight',
  'changeGate', 'observeFlightMovement', 'delayFlight', 'changeGateAndDelay', 'resolveRampWork', 'failNextOutput',
  'pause', 'resume', 'setSpeed', 'step', 'advance', 'reset', 'addFlight', 'delayLiveDelivery', 'loseNextReply', 'expireHistory'];
const generationErrors = ['RESIDENT_LEG_LIMIT', 'PENDING_WORK_LIMIT', 'SNAPSHOT_BYTE_LIMIT', 'GENERATION_SCOPE_INVALID',
  'GENERATION_DATE_INVALID', 'GENERATION_LOCATOR_COLLISION', 'GENERATION_ADMISSION_INVALID'];
const telemetryFaults = ['SOURCE_SHAPE_INVALID', 'UNKNOWN_CATEGORY', 'SCHEMA_INVALID', 'SEQUENCE_OVERFLOW',
  'CONNECTION_STATE_INVALID', 'CONNECTION_LIMIT', 'WRITE_FAILED', 'BACKPRESSURE_LIMIT', 'STDERR_OBSERVED'];
function body(row: Record<string, unknown>) {
  const value = row.body;
  if (row.kind === 'generation-rejection-diagnostic' || row.kind === 'generation-error-persisted' || row.kind === 'generation-error-persistence-unavailable') {
    keys(value, ['code', 'runRef']); oneOf(value.code, generationErrors); reference(value.runRef); return;
  }
  if (row.kind === 'scheduler-cycle-failed' || row.kind === 'scheduler-failure-cleared') { keys(value, ['runRef']); reference(value.runRef); return; }
  if (row.kind === 'commit-notification-failed') { keys(value, ['source']); oneOf(value.source, ['afterCommit', 'commitListener']); return; }
  if (row.kind === 'request-handler-failed') { keys(value, []); return; }
  if (row.kind === 'telemetry-fault') { keys(value, ['code']); oneOf(value.code, telemetryFaults); return; }
  if (row.kind === 'connection-open' || row.kind === 'connection-close' || row.kind === 'http-request' || row.kind === 'http-upgrade') {
    const extra = row.kind === 'connection-close' ? ['hadError'] : row.kind === 'http-request' ? ['methodClass'] : [];
    keys(value, ['connectionSequence', ...extra]); integer(value.connectionSequence, 1);
    object(row.connections);
    if (row.connections.state !== 'tracked') throw new Error();
    integer(row.connections.open, row.kind === 'connection-close' ? 0 : 1);
    if (row.kind === 'connection-close' && typeof value.hadError !== 'boolean') throw new Error();
    if (row.kind === 'http-request') oneOf(value.methodClass, ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'OTHER']);
    return;
  }
  if (['process-start', 'connections-initialized', 'listening', 'listener-closed', 'shutdown-complete'].includes(String(row.kind))) {
    keys(value, []); object(row.connections);
    if (row.kind === 'process-start' && row.connections.state !== 'unattached') throw new Error();
    if ((row.kind === 'connections-initialized' || row.kind === 'shutdown-complete')
      && (row.connections.state !== 'tracked' || row.connections.open !== 0)) throw new Error();
    return;
  }
  if (row.kind === 'shutdown-begin') { keys(value, ['reason']); oneOf(value.reason, ['SIGINT', 'SIGTERM']); return; }
  if (row.kind === 'process-failure') { keys(value, ['origin']); oneOf(value.origin, ['startup', 'listen', 'shutdown', 'uncaughtException', 'unhandledRejection']); return; }
  if (row.kind === 'runtime-storage') {
    keys(value,['bindingState','databaseState','walState','shmState'],['databaseBytes','walBytes','shmBytes']);oneOf(value.bindingState,['same','changed','unavailable']);
    for(const prefix of ['database','wal','shm']){oneOf(value[prefix+'State'],['present','absent','unavailable']);if(value[prefix+'State']==='unavailable'){if(Object.hasOwn(value,prefix+'Bytes'))throw Error();}else{integer(value[prefix+'Bytes']);if(value[prefix+'State']==='absent'&&value[prefix+'Bytes']!==0)throw Error();}}
    return;
  }
  if (row.kind === 'runtime-host') {
    object(value);
    if(value.state==='available'){keys(value,['state','processId','kernelBootRef','processUptimeNs']);integer(value.processId,1);reference(value.kernelBootRef);object(value.kernelBootRef);if(value.kernelBootRef.format!=='sha256'||typeof value.processUptimeNs!=='string'||!/^(0|[1-9][0-9]{0,31})$/.test(value.processUptimeNs))throw Error();}
    else {keys(value,['state','code']);if(value.state!=='unavailable'||value.code!=='KERNEL_BOOT_UNAVAILABLE')throw Error();}
    return;
  }
  if (row.kind === 'runtime-progress') {
    keys(value, ['cycleSequence', 'pendingRequests', 'pendingUpgrades', 'pendingScheduler', 'pendingScanner', 'pendingNativeRuns']);
    for (const item of Object.values(value)) integer(item);
    return;
  }
  if (row.kind === 'generation-admission') {
    keys(value, ['flightRef', 'generationCursor', 'namespace', 'runRef', 'scheduleDigest']);
    reference(value.flightRef); object(value.flightRef);
    if (value.flightRef.format !== 'sha256') throw new Error();
    reference(value.runRef); integer(value.generationCursor, 1); integer(value.namespace, 1); hash(value.scheduleDigest);
    return;
  }
  if (row.kind === 'work-beat') {
    keys(value, ['attempt', 'beatResult', 'journalCursor', 'runRef', 'simulationTime', 'workRef']);
    integer(value.attempt); integer(value.journalCursor); oneOf(value.beatResult, ['blocked', 'executed', 'skipped']);
    reference(value.runRef); reference(value.workRef); instant(value.simulationTime);
    return;
  }
  if (row.kind === 'native-operation') {
    keys(value, ['actorKind', 'command', 'journalCursor', 'operationRef', 'outcomeCodeDigest', 'runRef', 'simulationTime'], ['attempt', 'workRef']);
    oneOf(value.actorKind, ['employee', 'simulator', 'device', 'ramp']); oneOf(value.command, commands);
    integer(value.journalCursor, 1); reference(value.runRef); reference(value.operationRef); hash(value.outcomeCodeDigest); instant(value.simulationTime);
    if (Object.hasOwn(value, 'attempt') !== Object.hasOwn(value, 'workRef')) throw new Error();
    if (Object.hasOwn(value, 'attempt')) { integer(value.attempt); reference(value.workRef); }
    return;
  }
  keys(value, ['clockSpeed', 'clockState', 'eventType', 'journalCursor', 'operationRef', 'runRef', 'simulationTime'], ['outcomeCodeDigest']);
  if (row.kind !== 'native-save') throw new Error();
  oneOf(value.clockState, ['running', 'paused']); oneOf(value.clockSpeed, [1, 4, 8, 16]);
  oneOf(value.eventType, ['operation.committed', 'operation.rejected', 'clock.changed', 'run.replaced', 'run.recovered', 'workstation.registered']);
  integer(value.journalCursor, 1); reference(value.runRef); reference(value.operationRef); instant(value.simulationTime);
  if (Object.hasOwn(value, 'outcomeCodeDigest')) hash(value.outcomeCodeDigest);
}
function envelope(row: unknown): asserts row is Record<string, unknown> {
  keys(row, ['body', 'connections', 'emittedAt', 'kind', 'monotonicNs', 'processInstanceId', 'schema', 'sequence', 'version']);
  if (row.schema !== 'ltm-runtime-telemetry' || row.version !== 1) throw new Error();
  if (typeof row.kind !== 'string') throw new Error();
  uuid(row.processInstanceId); integer(row.sequence, 1); instant(row.emittedAt);
  if (typeof row.monotonicNs !== 'string' || !/^(0|[1-9][0-9]{0,31})$/.test(row.monotonicNs)) throw new Error();
  object(row.body); object(row.connections);
  oneOf(row.connections.state, ['tracked', 'unattached', 'unavailable']);
  if (row.connections.state === 'tracked') { keys(row.connections, ['open', 'state']); integer(row.connections.open); }
  else keys(row.connections, ['state']);
}
function canonical(value: unknown): string {
  if (value && typeof value === 'object') {
    object(value);
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw new Error();
  return encoded;
}
/** Returns independent copies of an admitted row and its exact source bytes.
 * This is a single-line decoder: chunk framing, EOF/loss, channel provenance, raw
 * artifact privacy and hash qualification remain caller responsibilities. Fault rows
 * and unavailable tracking can be structurally valid and never imply healthy coverage.
 * All refusals use fixed text without raw contents or a nested exception cause.
 */
export function decodeSoakTelemetryLine(bytes: Uint8Array, channel: 'stdout' | 'stderr'): SoakTelemetryLine {
  try {
    if (channel !== 'stdout' || !(bytes instanceof Uint8Array) || bytes.byteLength < 3 || bytes.byteLength > 8192) throw new Error();
    const copy = Buffer.from(bytes);
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(copy);
    const row: unknown = JSON.parse(text);
    envelope(row);
    body(row);
    if (text !== canonical(row) + '\n') throw new Error();
    return { row, bytes: copy };
  } catch { throw new Error('Telemetry line refused'); }
}

import { types } from 'node:util';

const envelopeFields = ['body', 'connections', 'emittedAt', 'kind', 'monotonicNs', 'processInstanceId', 'schema', 'sequence', 'version'];
const bodyFields = ['bindingState','databaseState','databaseBytes','walState','walBytes','shmState','shmBytes', 'processId', 'kernelBootRef', 'processUptimeNs', 'state', 'cycleSequence', 'pendingRequests', 'pendingUpgrades', 'pendingScheduler', 'pendingScanner', 'pendingNativeRuns', 'actorKind', 'attempt', 'beatResult', 'clockSpeed', 'clockState', 'code', 'command', 'connectionSequence', 'eventType',
  'flightRef', 'generationCursor', 'hadError', 'journalCursor', 'methodClass', 'namespace', 'operationRef', 'origin', 'outcomeCodeDigest',
  'reason', 'runRef', 'scheduleDigest', 'simulationTime', 'source', 'workRef'];
const referenceFields = ['format', 'value'];
const referenceNames = ['kernelBootRef', 'flightRef', 'operationRef', 'runRef', 'workRef'];

function data(value: unknown, allowed: readonly string[], maximum: number) {
  if (!value || typeof value !== 'object' || types.isProxy(value) || Array.isArray(value)) throw new Error();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new Error();
  const names = Reflect.ownKeys(value);
  if (names.length > maximum || names.some((name) => typeof name !== 'string' || !allowed.includes(name))) throw new Error();
  const result: Record<string, unknown> = Object.create(null);
  for (const name of (names as string[]).sort()) {
    const property = Object.getOwnPropertyDescriptor(value, name)!;
    if (!property.enumerable || !Object.hasOwn(property, 'value')) throw new Error();
    result[name] = property.value;
  }
  return result;
}
function scalars(value: Record<string, unknown>, objects: readonly string[] = []) {
  for (const [name, item] of Object.entries(value)) {
    if (objects.includes(name)) continue;
    if (typeof item === 'string' && item.length <= 160 && Buffer.byteLength(item) <= 640) continue;
    if (typeof item === 'number' && Number.isSafeInteger(item) && item >= 0 && !Object.is(item, -0)) continue;
    if (typeof item === 'boolean') continue;
    throw new Error();
  }
}

/** Canonical encoding for the decoder's existing proposed v1 contract only.
 * Snapshots fixed plain-data envelope/body/connection/reference fields without caller
 * getters, proxies, custom prototypes, hidden fields or serialization hooks. Does not
 * walk arbitrary nested objects. Each scalar is bounded before serialization, and the
 * unchanged decoder remains the authority for category, identity and value validation.
 * No missing field/default counter, timestamp, sequence or scope is invented here.
 * Caller objects are untouched. Output is canonical UTF-8 plus one LF, at most8192bytes.
 * Encoding proves no source origin, afterCOMMIT timing, transport delivery or coverage.
 */
export function encodeSoakTelemetryLine(row: unknown): Buffer {
  try {
    const input = data(row, envelopeFields, 9);
    const body = data(input.body, bodyFields, 9);
    scalars(input, ['body', 'connections']); scalars(body, referenceNames);
    for (const name of referenceNames) if (Object.hasOwn(body, name)) {
      const reference = data(body[name], referenceFields, 2); scalars(reference); body[name] = reference;
    }
    input.body = body;
    const connections = data(input.connections, ['open', 'state'], 2);
    scalars(connections); input.connections = connections;
    const text = JSON.stringify(input) + '\n';
    if (Buffer.byteLength(text) > 8192) throw new Error();
    const encoded = Buffer.from(text);
    return decodeSoakTelemetryLine(encoded, 'stdout').bytes;
  } catch { throw new Error('Telemetry row refused'); }
}
