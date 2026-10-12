import {openSync, closeSync, readSync, fstatSync, lstatSync, constants} from 'node:fs';
import type { Server } from 'node:http';
import type { Socket } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { encodeSoakTelemetryLine } from './runtime-telemetry-wire.js';

export interface RuntimeTelemetryOutput { write(bytes: Uint8Array): boolean }
type Connections = { state: 'unattached' | 'unavailable' } | { state: 'tracked'; open: number };
const safeText = (value: unknown, maximum = 160) => {if (typeof value !== 'string' || value.length > maximum || Buffer.byteLength(value) > 640) throw Error(); return value;};
const simulationInstant = (value: unknown) => new Date(safeText(value,64)).toISOString();
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const ref = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 512) throw Error();
  return {format: 'sha256', value: digest(value)};
};
/** Bounded output never changes a committed domain outcome. No application values
 * or exception text enter diagnostics. A failed write permanently fences health. */
export class RuntimeTelemetry {
  readonly processInstanceId = randomUUID();
  private sequence = 0;
  private connections: Connections = {state: 'unattached'};
  private failed = false;
  private attached = false;
  private closeWake?: () => void;
  async waitForConnectionsClosed(maxMs = 5000) {
    if (!Number.isSafeInteger(maxMs) || maxMs < 1 || maxMs > 10000) return false;
    if (this.connections.state !== "tracked") return false;
    if (this.connections.open === 0) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const closed = new Promise<void>(resolve => {this.closeWake = resolve;});
    await Promise.race([closed, new Promise<void>(resolve => {timer = setTimeout(resolve, maxMs);})]);
    clearTimeout(timer); this.closeWake = undefined;
    return this.connections.state === "tracked" && this.connections.open === 0;
  }
  private socketSequence = 0;
  private readonly sockets = new WeakMap<Socket, number>();
  private readonly pending = {pendingRequests: 0, pendingUpgrades: 0, pendingScheduler: 0, pendingScanner: 0};
  begin(kind: keyof RuntimeTelemetry['pending']) {
    if (this.pending[kind] >= 100000) { this.failed = true; return () => {}; }
    this.pending[kind]++;
    let ended = false;
    return () => { if (!ended) {ended = true; this.pending[kind]--; } };
  }
  progress(cycleSequence: number, pendingNativeRuns: number) {
    this.emit('runtime-progress', {...this.pending, cycleSequence, pendingNativeRuns});
  }
  attach(server: Server) {
    if (this.attached || server.listening) { this.failed = true; return; }
    this.attached = true;
    this.connections = {state: 'tracked', open: 0};
    this.emit('connections-initialized', {});
    server.prependListener('connection', (socket: Socket) => {
      if (this.connections.state !== 'tracked') return;
      if (this.connections.open >= 10000 || this.socketSequence >= Number.MAX_SAFE_INTEGER) {
        this.connections = {state: 'unavailable'}; this.emit('telemetry-fault', {code: 'CONNECTION_LIMIT'}); this.failed = true; return;
      }
      const connectionSequence = ++this.socketSequence;
      this.sockets.set(socket, connectionSequence); this.connections.open++;
      this.emit('connection-open', {connectionSequence});
      socket.once('close', (hadError: boolean) => {
        if (this.connections.state !== 'tracked') return;
        this.connections.open--; this.emit('connection-close', {connectionSequence, hadError});
        if (this.connections.open === 0) this.closeWake?.();
      });
    });
    server.prependListener('request', req => {
      const connectionSequence = this.sockets.get(req.socket);
      if (!connectionSequence) {this.failed = true; return;}
      const methodClass = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(req.method ?? '') ? req.method : 'OTHER';
      this.emit('http-request', {connectionSequence, methodClass});
    });
    server.prependListener('upgrade', req => {
      const connectionSequence = this.sockets.get(req.socket);
      if (!connectionSequence) {this.failed = true; return;}
      this.emit('http-upgrade', {connectionSequence});
    });
    server.on('listening', () => this.emit('listening', {}));
    server.on('close', () => this.emit('listener-closed', {}));
  }
  constructor(private readonly output: RuntimeTelemetryOutput) { this.emit('process-start', {}); }
  private storagePath?: string;
  private storageIdentity?: {dev:number;ino:number};
  private storageBound=false;
  bindStorage(actualAuthorityLocation:string|null) {
    if(this.storageBound)return;
    this.storageBound=true;
    if(!actualAuthorityLocation)return;
    try {
      const info=lstatSync(actualAuthorityLocation);if(!info.isFile())return;this.storagePath=actualAuthorityLocation;this.storageIdentity={dev:info.dev,ino:info.ino};
    }catch{}
  }
  observeStorage() {
    let bindingState:'same'|'changed'|'unavailable'='unavailable';
    const facts:Record<string,unknown>={databaseState:'unavailable',walState:'unavailable',shmState:'unavailable'};
    const path=this.storagePath;
    if(path){
      for(const [prefix,suffix] of [['database',''],['wal','-wal'],['shm','-shm']] as const){
        try{
          // Closing an unrelated descriptor on a SQLite inode can release its
          // process advisory locks. Metadata sampling must never open it.
          const before=lstatSync(path+suffix),current=lstatSync(path+suffix),after=lstatSync(path+suffix);
            if(!before.isFile()||!current.isFile()||!after.isFile()||before.dev!==current.dev||before.ino!==current.ino||before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||!Number.isSafeInteger(before.size)||before.size<0)throw Error();
            if(prefix==='database'){
              if(before.dev!==this.storageIdentity?.dev||before.ino!==this.storageIdentity?.ino){bindingState='changed';continue;}
              bindingState='same';
            }
            facts[prefix+'State']='present';facts[prefix+'Bytes']=before.size;
        }catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='ENOENT'){facts[prefix+'State']='absent';facts[prefix+'Bytes']=0;}}
      }
    }
    this.emit('runtime-storage',{bindingState,...facts});
  }
  observeHost() {
    // Linux boot identity belongs to the Docker VM/kernel. Uptime comes from
    // sampled JS seconds converted to integer ns; this claims no ns precision.
    try {
      if(process.platform!=='linux')throw Error();
      const fd=openSync('/proc/sys/kernel/random/boot_id',constants.O_RDONLY|constants.O_NOFOLLOW);
      let boot:string;
      try {const bytes=Buffer.alloc(64),length=readSync(fd,bytes,0,64,0);if(length===64)throw Error();boot=bytes.subarray(0,length).toString('ascii').trim();}finally{closeSync(fd);}
      if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(boot))throw Error();
      const uptime=Math.floor(process.uptime()*1e9);if(!Number.isSafeInteger(uptime)||uptime<0)throw Error();
      this.emit('runtime-host',{state:'available',processId:process.pid,kernelBootRef:{format:'sha256',value:digest(boot)},processUptimeNs:String(uptime)});
    }catch{this.emit('runtime-host',{state:'unavailable',code:'KERNEL_BOOT_UNAVAILABLE'});}
  }
  transportFailed() { this.failed = true; }
  reference(value: string) { return ref(value); }
  get outputAvailable() { return !this.failed; }
  emit(kind: string, body: Record<string, unknown>) {
    if (this.failed) return;
    try {
      const bytes = encodeSoakTelemetryLine({schema: 'ltm-runtime-telemetry', version: 1, kind, body,
        connections: {...this.connections}, emittedAt: new Date().toISOString(),
        monotonicNs: process.hrtime.bigint().toString(), processInstanceId: this.processInstanceId, sequence: ++this.sequence});
      if (!this.output.write(bytes) || kind === 'telemetry-fault') this.failed = true;
    } catch { this.failed = true; }
  }
  log(entry: Record<string, unknown>) {
    if (this.failed) return;
    try {
      const runRef = ref(entry.runId);
      if (entry.type !== undefined) {
        const witness=entry.committedClockWitness;
        if(Object.hasOwn(entry,'committedClockWitness')&&(!witness||typeof witness!=='object'||Array.isArray(witness)))throw Error();
        const clock=witness as Record<string,unknown>|undefined;
        this.emit('native-save', {runRef, operationRef: ref(entry.operationId), eventType: entry.type,
          journalCursor: entry.cursor, simulationTime: simulationInstant(clock?clock.simulationTime:entry.simulationTime), clockState: clock?clock.state:entry.clockState,
          clockSpeed: clock?clock.speed:entry.clockSpeed, ...(entry.outcome === undefined ? {} : {outcomeCodeDigest: digest(safeText(entry.outcome))})});
      } else if (entry.command !== undefined) {
        this.emit('native-operation', {runRef, operationRef: ref(entry.operationId), actorKind: entry.actorKind,
          command: entry.command, journalCursor: entry.cursor, simulationTime: simulationInstant(entry.simulationTime),
          outcomeCodeDigest: digest(safeText(entry.outcome)), ...(entry.workId === undefined ? {} : {workRef: ref(entry.workId), attempt: entry.attempt})});
      } else if (entry.generationCursor !== undefined) {
        this.emit('generation-admission', {runRef, generationCursor: entry.generationCursor,
          flightRef: ref(entry.flightLegId), scheduleDigest: digest(safeText(entry.scheduleKey,512)), namespace: entry.namespace});
      } else if (entry.generationErrorPersisted !== undefined) {
        this.emit('generation-error-persisted', {runRef, code: entry.generationErrorPersisted});
      } else if (entry.generationPersistenceUnavailable !== undefined) {
        this.emit('generation-error-persistence-unavailable', {runRef, code: entry.generationPersistenceUnavailable});
      } else if (entry.generationRejected !== undefined) {
        this.emit('generation-rejection-diagnostic', {runRef, code: ['RESIDENT_LEG_LIMIT', 'PENDING_WORK_LIMIT', 'SNAPSHOT_BYTE_LIMIT', 'GENERATION_SCOPE_INVALID', 'GENERATION_DATE_INVALID', 'GENERATION_LOCATOR_COLLISION'].includes(typeof entry.generationRejected === 'string' ? entry.generationRejected : '') ? entry.generationRejected : 'GENERATION_ADMISSION_INVALID'});
      } else if (entry.workId !== undefined) {
        this.emit('work-beat', {runRef, workRef: ref(entry.workId), attempt: entry.attempt,
          beatResult: entry.status, journalCursor: entry.cursor, simulationTime: simulationInstant(entry.simulationTime)});
      } else this.emit('telemetry-fault', {code: 'UNKNOWN_CATEGORY'});
    } catch { this.emit('telemetry-fault', {code: 'SOURCE_SHAPE_INVALID'}); }
  }
}
