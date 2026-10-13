import {types} from 'node:util';
import type {SoakTelemetryLine} from './ltm-soak-telemetry.ts';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {captureSoakTelemetry} from './ltm-soak-telemetry-capture.ts';
import type {SoakCaptureLimits} from './ltm-soak-capture.ts';

export interface SoakProcessInput {
  command: string;
  args: string[];
  directory: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  maxDurationMs: number;
  maxSilenceMs: number;
  maxDrainMs: number;
  limits: SoakCaptureLimits;
  onStart?: (processId:number)=>void;
  onLine?: (line: SoakTelemetryLine) => void;
  stopSignal?: AbortSignal;
}
/** Owns this child only. Pulls original tagged bytes without an application queue.
 * Pipe buffers and kernel buffers remain separately bounded transport allocations.
 * A deadline/refusal kills and drains this child; no caller resource is touched.
 * Actual successful child exit plus both EOFs is required. Fixtures earn no time. */
export async function collectSoakProcess(input: SoakProcessInput) {
  const config = {...input, args: [...input.args], limits: {...input.limits}};
  for (const name of ['maxDurationMs', 'maxSilenceMs', 'maxDrainMs'] as const)
    if (!Number.isSafeInteger(config[name]) || config[name] < 1) throw Error('Process deadline invalid');
  if (config.maxDurationMs > 7 * 86400000 || config.maxSilenceMs > 60000 || config.maxDrainMs > 10000
    || config.args.length > 64 || config.args.some(arg => typeof arg !== 'string' || arg.length > 8192)) throw Error('Process bounds invalid');
  for(const callback of [config.onStart,config.onLine])if(callback!==undefined&&(typeof callback!=='function'||types.isProxy(callback)||types.isAsyncFunction(callback)))throw Error('Process observer invalid');
  const commandDigest = createHash('sha256').update(JSON.stringify([config.command, ...config.args])).digest('hex');
  const child = spawn(config.command, config.args, {cwd: config.cwd, env: config.env, stdio: ['ignore', 'pipe', 'pipe']});
  const pipes = [child.stdout, child.stderr] as const;
  let stdoutDrained = false, stderrDrained = false, exited = false, exitCode: number | null = null;
  let signal: NodeJS.Signals | null = null, lost = false, stopped = false, abandoned = false;
  let generation = 0;
  let wake: (() => void) | undefined;
  const notify = () => {generation++; wake?.(); wake = undefined;};
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const stop = (markLost = true) => {
    if (stopped || exited) return;
    stopped = true; lost ||= markLost; child.kill('SIGTERM');
    killTimer = setTimeout(() => {if (!exited) {lost = true; child.kill('SIGKILL');}}, markLost ? Math.min(config.maxDrainMs, 100) : config.maxDrainMs);
    abortTimer = setTimeout(() => {if (!exited) {abandoned = true; lost = true; for (const pipe of pipes) pipe.destroy(); notify();}}, config.maxDrainMs);
  };
  const graceful = () => {stop(false); notify();};
  config.stopSignal?.addEventListener('abort',graceful,{once:true});
  if(config.stopSignal?.aborted)graceful();
  const duration = setTimeout(() => {stop(); notify();}, config.maxDurationMs);
  let silence = setTimeout(() => {stop(); notify();}, config.maxSilenceMs);
  const resetSilence = () => {clearTimeout(silence); silence = setTimeout(() => {stop(); notify();}, config.maxSilenceMs);};
  const complete = Promise.withResolvers<'complete' | 'lost'>();
  const closed = Promise.withResolvers<void>();
  child.once('error', () => {lost = true; notify();});
  child.once('close', (code, terminated) => {
    exited = true; exitCode = code; signal = terminated; notify(); closed.resolve();
    complete.resolve(!lost && code === 0 && terminated === null && stdoutDrained && stderrDrained ? 'complete' : 'lost');
  });
  for (const [index, pipe] of pipes.entries()) {
    pipe.on('readable', notify);
    pipe.once('end', () => {if (index === 0) stdoutDrained = true; else stderrDrained = true; notify();});
    pipe.once('error', () => {lost = true; stop(); notify();});
  }
  const wait = async (seen: number) => {if (generation !== seen) return; await new Promise<void>(resolve => {wake = resolve;});};
  let nextPipe = 0;
  async function* source() {
    try {
      while (true) {
        if (abandoned) throw Error('Transport drain deadline');
        const seen = generation;
        let supplied = false;
        for (let offset = 0; offset < 2; offset++) {
          const index = (nextPipe + offset) % 2;
          const pipe = pipes[index]!;
          const size = Math.min(pipe.readableLength, 65536);
          const bytes = size ? pipe.read(size) : pipe.read(0);
          if (bytes !== null && size) {
            if (!Buffer.isBuffer(bytes) || bytes.length > 65536) {lost = true; stop(); throw Error('Transport refused');}
            resetSilence(); nextPipe = (index + 1) % 2; supplied = true;
            yield {channel: index === 0 ? 'stdout' as const : 'stderr' as const, bytes};
            break;
          }
        }
        if (supplied) continue;
        if (stdoutDrained && stderrDrained) {await closed.promise; if (lost) throw Error('Transport lost'); return;}
        if (exited) {lost = true; throw Error('Transport not drained');}
        await wait(seen);
      }
    } finally {if (!exited) stop();}
  }
  if(config.onStart&&child.pid){try{const result=config.onStart(child.pid);if(result!==undefined)throw Error();}catch{lost=true;stop();}}
  let capture;
  try {
    capture = await captureSoakTelemetry({directory: config.directory, source: source(), completion: complete.promise,
      maxChunkBytes: 65536, limits: config.limits, onLine: config.onLine});
  } finally {
    clearTimeout(duration); clearTimeout(silence); config.stopSignal?.removeEventListener('abort',graceful);
    if (!exited) {
      stop();
      // Refused material is discarded, never persisted. Drain independently of
      // the terminated capture iterator and preserve exit provenance.
      for (const pipe of pipes) {pipe.removeAllListeners('readable'); pipe.resume();}
      let drainTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([closed.promise, new Promise<void>(resolve => {drainTimer = setTimeout(() => {
        lost = true; child.kill('SIGKILL'); for (const pipe of pipes) pipe.destroy(); resolve();
      }, config.maxDrainMs);})]);
      clearTimeout(drainTimer);
    }
    clearTimeout(killTimer); clearTimeout(abortTimer);
  }
  return {capture, processId:child.pid??null,commandDigest, exitCode, signal, stdoutDrained, stderrDrained,
    transportComplete: !lost && exited && exitCode === 0 && signal === null && stdoutDrained && stderrDrained,
    productionCoverageMs: 0 as const};
}

interface OwnedSoakContainer {
 attachCommand():{command:string;args:readonly string[];environmentOverrides:Readonly<NodeJS.ProcessEnv>};
 stop():Promise<unknown>;
 finish(transport:{commandDigest:string;processId:number;exitCode:number|null;signal:NodeJS.Signals|null;stdoutDrained:boolean;stderrDrained:boolean;transportComplete:boolean;shutdownCompleteDigest:string}):Promise<unknown>;
}
/** Compose original attach transport with independent owned container shutdown.
 * A refused/killed attach CLI never substitutes for stopping the source writer.
 * This terminal receipt remains zero coverage until immutable qualification. */
export async function collectOwnedSoakContainer(input:Omit<SoakProcessInput,'command'|'args'|'stopSignal'> & {owner:OwnedSoakContainer;stopAfterMs:number;interruptSignal?:AbortSignal}){
 const refused=()=>new Error('Owned source segment refused');
 if(!Number.isSafeInteger(input.stopAfterMs)||input.stopAfterMs<1||input.stopAfterMs>=input.maxDurationMs)throw refused();
 if(input.interruptSignal?.aborted)throw refused();
 process.umask(0o077);
 const attached=input.owner.attachCommand();let shutdownDigest='',processId='',sequence=0,stopping:Promise<unknown>|undefined,stopFailed=false,finished=false;
 const stop=()=>{if(!stopping)stopping=input.owner.stop().catch(()=>{stopFailed=true;});};
 const timer=setTimeout(stop,input.stopAfterMs);input.interruptSignal?.addEventListener('abort',stop,{once:true});
 if(input.interruptSignal?.aborted)stop();
 try{
  const result=await collectSoakProcess({...input,command:attached.command,args:[...attached.args],env:{...(input.env??process.env),...attached.environmentOverrides},
   onLine:line=>{
    const row=line.row;
    if(!processId){if(row.kind!=='process-start'||row.sequence!==1)throw refused();processId=String(row.processInstanceId);}
    if(row.processInstanceId!==processId||row.sequence!==++sequence||shutdownDigest)throw refused();
    if(row.kind==='shutdown-complete')shutdownDigest=createHash('sha256').update(line.bytes).digest('hex');
    if(input.onLine&&input.onLine(line)!==undefined)throw refused();
   }});
  if(stopping)await stopping;
  if(stopFailed||!shutdownDigest||!result.processId||result.capture.status!=='captured'||!result.transportComplete)throw refused();
  const terminal=await input.owner.finish({...result,processId:result.processId,shutdownCompleteDigest:shutdownDigest});finished=true;
  return {transport:result,terminal,sourceProcessInstanceId:processId,shutdownCompleteDigest:shutdownDigest,productionCoverageMs:0 as const};
 }catch{throw refused();}
 finally{
  clearTimeout(timer);input.interruptSignal?.removeEventListener('abort',stop);
  if(!finished){stop();if(stopping)await stopping;if(stopFailed){try{await input.owner.stop();}catch{}}}
 }
}

/** Approved passive observation only. RSS belongs to this physical-host ledger
 * writer, not the whole host. Docker memory is the CLI's qualified estimate. */
export async function observeOwnedSoakResources(owner:{observeStats():Promise<{version:1;ownershipId:string;containerId:string;containerName:string;raw:string;rawDigest:string;startedAt:string;receivedAt:string;startMonotonicNs:string;receivedMonotonicNs:string;configuredMemoryBytes:number}>},hostPins:import('./ltm-soak-host-owner.ts').DarwinHostPins,awaitCommittedSource?:()=>Promise<void>,onStage?:(stage:'host-before'|'docker-stats'|'fresh-native'|'host-after'|'stats-decode'|'resource-envelope')=>void){
 const notifyStage=(stage:'host-before'|'docker-stats'|'fresh-native'|'host-after'|'stats-decode'|'resource-envelope')=>{try{onStage?.(stage);}catch{}};
 const {sampleDarwinHostProbe}=await import('./ltm-soak-host-owner.ts');
 const {decodeMeasurementDockerStats}=await import('./ltm-soak-docker-owner.ts');
 notifyStage('host-before');const before=sampleDarwinHostProbe(hostPins);notifyStage('docker-stats');const stats=await owner.observeStats();
 if(awaitCommittedSource){notifyStage('fresh-native');await awaitCommittedSource();}
 notifyStage('host-after');const after=sampleDarwinHostProbe(hostPins);
 notifyStage('stats-decode');const decoded=decodeMeasurementDockerStats(stats.raw,stats.containerId,stats.containerName,stats.configuredMemoryBytes);
 notifyStage('resource-envelope');if(decoded.rawDigest!==stats.rawDigest||before.observation.bootRef!==after.observation.bootRef)throw Error('Resource observation refused');
 const rssBytes=process.memoryUsage().rss;
 if(!Number.isSafeInteger(rssBytes)||rssBytes<=0)throw Error('Resource observation refused');
 return {version:1,kind:'measurement-resource' as const,ownershipId:stats.ownershipId,containerId:stats.containerId,containerName:stats.containerName,
  stats:{raw:stats.raw,rawDigest:stats.rawDigest,startedAt:stats.startedAt,receivedAt:stats.receivedAt,startMonotonicNs:stats.startMonotonicNs,receivedMonotonicNs:stats.receivedMonotonicNs,configuredMemoryBytes:stats.configuredMemoryBytes},
  hostBefore:{raw:before.raw.toString('utf8'),digest:before.rawSha256},hostAfter:{raw:after.raw.toString('utf8'),digest:after.rawSha256},
  helperBinaryDigest:hostPins.binarySha256,writer:{processId:process.pid,rssBytes,observedAt:new Date().toISOString(),monotonicNs:process.hrtime.bigint().toString()},productionCoverageMs:0 as const};
}
