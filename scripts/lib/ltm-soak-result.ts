import {environmentHealthSchema} from '@airline/contracts';
import {decodeDarwinHost, awakeInterval, type DarwinHostObservation} from './ltm-soak-host.ts';
import {createHash} from 'node:crypto';
import {constants, closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {dirname, join, basename} from 'node:path';
import {decodeSoakTelemetryLine} from './ltm-soak-telemetry.ts';
import {inspectSoakLedger, summarizeSoakCoverage, type SoakLedgerHeader, type SoakCoverageInterval} from './ltm-soak-ledger.ts';
const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export function canonicalSoakClaim(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalSoakClaim).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalSoakClaim((value as Record<string, unknown>)[key])}`).join(',')}}`;
  const encoded = JSON.stringify(value); if (encoded === undefined) throw Error(); return encoded;
}
function object(value: unknown): Record<string, unknown> {if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(); return value as Record<string, unknown>;}
function exact(value: unknown, keys: string[]) {const row=object(value);if(Object.keys(row).sort().join(',')!==keys.sort().join(','))throw Error();return row;}
function integer(value: unknown, max = Number.MAX_SAFE_INTEGER) {if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>max)throw Error();return value;}
function digest(value: unknown) {if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))throw Error();return value;}
function name(value: unknown) {if(typeof value!=='string'||value.length>128||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(value)||value==='.'||value==='..')throw Error();return value;}
function privateBytes(path: string, max: number) {
  const fd=openSync(path, constants.O_RDONLY|constants.O_NOFOLLOW);
  try {const info=fstatSync(fd);if(!info.isFile()||info.nlink!==1||info.uid!==process.getuid?.()||(info.mode&0o777)!==0o600||info.size>max)throw Error();
    const bytes=Buffer.alloc(info.size);let offset=0;while(offset<bytes.length){const n=readSync(fd,bytes,offset,bytes.length-offset,offset);if(!n)throw Error();offset+=n;}
    const after=fstatSync(fd);if(after.size!==info.size||after.mtimeMs!==info.mtimeMs||after.ctimeMs!==info.ctimeMs)throw Error();return bytes;
  }finally{closeSync(fd);}
}
function privateDigest(path:string,max:number,deadline:()=>void) {
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {const before=fstatSync(fd);if(!before.isFile()||before.nlink!==1||before.uid!==process.getuid?.()||(before.mode&0o777)!==0o600||before.size>max)throw Error();
    const digest=createHash('sha256'),buffer=Buffer.alloc(65536);let offset=0;
    while(offset<before.size){deadline();const length=readSync(fd,buffer,0,Math.min(buffer.length,before.size-offset),offset);if(!length)throw Error();digest.update(buffer.subarray(0,length));offset+=length;}
    const after=fstatSync(fd);if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)throw Error();return {bytes:before.size,digest:digest.digest('hex')};
  }finally{closeSync(fd);}
}
function monotonic(value: unknown) {if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,31})$/.test(value))throw Error();return BigInt(value);}
export class SoakProofError extends Error {
  constructor(readonly reason: 'input'|'ancestry'|'artifacts'|'telemetry'|'coverage'|'readiness'|'functional'|'effects') {super('Completed soak proof refused');}
}
type SoakEffectAuditInput = import('./ltm-soak-effects.js').SoakEffectAuditInput;
export type SoakEffectClaim = {databaseFile:string;databaseDigest:string;scope:SoakEffectAuditInput['scope'];
 plannedEffects:SoakEffectAuditInput['plannedEffects'];limits:SoakEffectAuditInput['limits'];
}&({version:2;physicalFormat:2|4|5}|{version:3;physicalFormat:6}|{version:4;physicalFormat:7});
/** Producer/completion transport only. The independent auditor owns semantics. */
export function encodeSoakEffectClaim(databaseFile:string,input:SoakEffectAuditInput):SoakEffectClaim {
 const physicalFormat=input.physicalFormat;
 if(physicalFormat!==2&&physicalFormat!==4&&physicalFormat!==5&&physicalFormat!==6&&physicalFormat!==7)throw Error('Effect claim physical format refused');
 const fields={databaseFile,databaseDigest:input.databaseDigest,scope:input.scope,plannedEffects:input.plannedEffects,limits:input.limits};
 return physicalFormat===7?{version:4,physicalFormat,...fields}:physicalFormat===6?{version:3,physicalFormat,...fields}:{version:2,physicalFormat,...fields};
}
export async function decodeSoakEffectClaim(directory:string,input:unknown):Promise<SoakEffectAuditInput> {
 const version=object(input).version;
 if(version!==1&&version!==2&&version!==3&&version!==4)throw Error('Effect claim version refused');
 const claim=exact(input,['version','databaseFile','databaseDigest','scope','plannedEffects','limits',...(version!==1?['physicalFormat']:[])]);
 const physicalFormat=version!==1?claim.physicalFormat:undefined;
 if((version===2&&physicalFormat!==2&&physicalFormat!==4&&physicalFormat!==5)||(version===3&&physicalFormat!==6)||(version===4&&physicalFormat!==7))throw Error('Effect claim physical format refused');
 // Completion qualification owns these ceilings. Load their one frozen source
 // only when admitting a claim; importing this module does not load the auditor.
 const {LTM_SOAK_EFFECT_AUDIT_LIMITS:ceilings}=await import('./ltm-soak-effects.js');
 const limits={...ceilings};
 try {
  const supplied=exact(claim.limits,Object.keys(ceilings));
  for(const key of Object.keys(ceilings) as (keyof typeof ceilings)[]){
   const value=integer(supplied[key],ceilings[key]);if(value<1)throw Error();limits[key]=value;
  }
 }catch{throw Error('Effect claim audit limits refused');}
 // An exact historical v1 claim deliberately selects only the legacy OFF reader.
 // Never infer format5/6/7 from a file or retry an unknown authority with ON.
 return {...(physicalFormat!==undefined?{physicalFormat:physicalFormat as 2|4|5|6|7}:{}),databasePath:join(directory,name(claim.databaseFile)),databaseDigest:digest(claim.databaseDigest),scope:claim.scope as SoakEffectAuditInput['scope'],plannedEffects:claim.plannedEffects as SoakEffectAuditInput['plannedEffects'],limits};
}

export interface SoakExpectedInputs {sourceFingerprint:string;requirementFingerprint:string;planDigest:string}
interface Sample {storageLineDigest:string;hostLineDigest:string;emittedAtMs:number;receivedAtMs:number;hostMonotonicNs:string;vmMonotonicNs:string;hostBootId:string;vmBootId:string;sourceLineDigest:string;progressLineDigest:string;processInstanceId:string;hadTraffic:boolean;hostMemoryBytes:number;containerMemoryBytes:number;storageBytes:number;databaseBytes:number}
/** Read-only completion gate. Never starts a process, collector, HTTP request,
 * health poll, live SQL reader or measurement. No supplied elapsed/count summary
 * substitutes for source rows, immutable ancestry or complete effect audit. */

export const LTM_SOAK_PRODUCTION_PHASE_PLAN=Object.freeze({serviceCoveredBeforeInterruptMs:86400000,totalCoveredMs:259200000,quietContinuousMs:172800000,maxAttemptMs:432000000,subscriberDelayMs:5000,subscriberInstances:2});
export const LTM_SOAK_PRODUCTION_RESOURCE_LIMITS=Object.freeze({containerMemoryBytes:2147483648,nanoCpus:2000000000,storageBytes:2147483648,databaseQualificationBytes:536870912,writerRssBytes:536870912});
export const LTM_SOAK_PRODUCTION_POLICY=Object.freeze({maxSampleGapMs:5000,maxClockDriftMs:500,maxDeliveryLagMs:5000,maxArtifactBytes:67108864,maxSampleBytes:134217728,maxDatabaseBytes:536870912,maxTotalBytes:17179869184,maxArtifacts:10000,maxSamples:200000,maxVerificationMs:300000});

export interface SoakQuietIntervalInput {previous:{hadTraffic:boolean};current:{hadTraffic:boolean};previousProgress:Record<string,unknown>;currentProgress:Record<string,unknown>;observedTraffic:boolean}
export function qualifySoakQuietInterval(input:SoakQuietIntervalInput):boolean {
 try {
 const pending=object(input.currentProgress.body),priorPending=object(input.previousProgress.body),connections=object(input.currentProgress.connections),priorConnections=object(input.previousProgress.connections);
 return input.observedTraffic===false&&input.current.hadTraffic===false&&input.previous.hadTraffic===false&&connections.state==='tracked'&&connections.open===0&&priorConnections.state==='tracked'&&priorConnections.open===0&&['pendingRequests','pendingUpgrades','pendingScheduler','pendingScanner','pendingNativeRuns'].every(key=>pending[key]===0&&priorPending[key]===0);
 }catch{return false;}
}

export interface SoakIntervalInput {
 previous: Pick<Sample,'emittedAtMs'|'hostMonotonicNs'|'vmMonotonicNs'|'processInstanceId'|'hostBootId'|'vmBootId'>;
 current: SoakIntervalInput['previous']; previousSource:Record<string,unknown>;currentSource:Record<string,unknown>;
 previousHost:DarwinHostObservation;currentHost:DarwinHostObservation;maxGapMs:number;maxDriftMs:number;
}
/** Structural interval qualification only. Admission, provenance, terminal and
 * alltime effect joins remain mandatory before production acceptance. */
export function qualifySoakInterval(input:SoakIntervalInput):boolean {
 try {
 const {previous,current:sample,previousSource,currentSource:source,previousHost,currentHost}=input;
 const gap=integer(input.maxGapMs,5000),drift=integer(input.maxDriftMs,500);if(!gap)return false;
 const body=object(source.body),before=object(previousSource.body);
 const elapsed=sample.emittedAtMs-previous.emittedAtMs,sourceNs=monotonic(source.monotonicNs)-monotonic(previousSource.monotonicNs),hostNs=monotonic(sample.hostMonotonicNs)-monotonic(previous.hostMonotonicNs),vmNs=monotonic(sample.vmMonotonicNs)-monotonic(previous.vmMonotonicNs);
 const simulation=Date.parse(String(body.simulationTime))-Date.parse(String(before.simulationTime));
 const awakeMs=awakeInterval(previousHost,currentHost,gap);
 return Boolean(awakeMs>0&&Math.abs(awakeMs-elapsed)<=drift&&elapsed>0&&elapsed<=gap&&sourceNs>0n&&hostNs>0n&&vmNs>0n&&sample.processInstanceId===previous.processInstanceId&&sample.hostBootId===previous.hostBootId&&sample.vmBootId===previous.vmBootId
          &&Math.abs(Number(sourceNs)/1e6-elapsed)<=drift&&Math.abs(Number(hostNs)/1e6-elapsed)<=drift&&Math.abs(Number(vmNs)/1e6-elapsed)<=drift&&Math.abs(simulation-elapsed)<=drift
          &&body.clockState==='running'&&before.clockState==='running'&&body.clockSpeed===1&&before.clockSpeed===1&&body.runRef&&canonicalSoakClaim(body.runRef)===canonicalSoakClaim(before.runRef)&&Number(body.journalCursor)>Number(before.journalCursor));
 }catch{return false;}
}

export async function verifyPreparedSoakClaim(directory:string,inputClaim:unknown,expected:SoakExpectedInputs) {
  let refusal:SoakProofError['reason']='input';
  try {
    const info=lstatSync(directory);if(realpathSync(directory)!==directory||!info.isDirectory()||info.uid!==process.getuid?.()||(info.mode&0o777)!==0o700)throw Error();
    const claimBytes=canonicalSoakClaim(inputClaim)+'\n';if(Buffer.byteLength(claimBytes)>2*1024*1024)throw Error();
    const claim=exact(JSON.parse(claimBytes),['version','header','artifacts','hostFile','samplesFile','effectsFile','baselineEffectsFile','functionalFile','readinessFile','policy','provenance']);
    if(claim.version!==1||claim.provenance!=='actual-production')throw Error();
    const header=object(claim.header) as unknown as SoakLedgerHeader;
    for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(header[key]!==digest(expected[key]))throw Error();
    const policy=exact(claim.policy,['maxSampleGapMs','maxClockDriftMs','maxDeliveryLagMs','maxArtifactBytes','maxSampleBytes','maxDatabaseBytes','maxTotalBytes','maxArtifacts','maxSamples','maxVerificationMs']);
    const verificationMs=integer(policy.maxVerificationMs,300000),verificationStart=process.hrtime.bigint();if(!verificationMs)throw Error();
    const deadline=()=>{if(Number(process.hrtime.bigint()-verificationStart)/1e6>verificationMs)throw Error();};
    const gap=integer(policy.maxSampleGapMs,5000), drift=integer(policy.maxClockDriftMs,500), lag=integer(policy.maxDeliveryLagMs,5000);
    const sampleFileCap=integer(policy.maxSampleBytes,128*1024*1024),databaseCap=integer(policy.maxDatabaseBytes,512*1024*1024);
    const artifactCap=integer(policy.maxArtifactBytes,64*1024*1024), totalCap=integer(policy.maxTotalBytes,16*1024*1024*1024), artifactCount=integer(policy.maxArtifacts,10000), sampleCap=integer(policy.maxSamples,200000);
    if(!sampleFileCap||!databaseCap||!gap||!drift||!lag||!artifactCap||!totalCap||!artifactCount||!sampleCap)throw Error();
    refusal='artifacts';
    if(!Array.isArray(claim.artifacts)||claim.artifacts.length<4||claim.artifacts.length>artifactCount)throw Error();
    const artifacts=new Map<string,{bytes:number;digest:string;role:string}>();let total=0;
    for(const value of claim.artifacts){const entry=exact(value,['name','bytes','digest','role']);const file=name(entry.name),size=integer(entry.bytes,entry.role==='database'?databaseCap:entry.role==='samples'?sampleFileCap:artifactCap);deadline();total+=size;if(total>totalCap)throw Error();if(artifacts.has(file)||typeof entry.role!=='string'||!['telemetry','samples','effects','functional','readiness','database','host','resources','segments','host-pins','writer-start','writer-terminal','source-copy'].includes(entry.role))throw Error();
      const contents=privateDigest(join(directory,file),entry.role==='database'?databaseCap:entry.role==='samples'?sampleFileCap:artifactCap,deadline);if(contents.bytes!==size||contents.digest!==digest(entry.digest))throw Error();artifacts.set(file,{bytes:size,digest:String(entry.digest),role:entry.role});}
    const required=(field:string,role:string)=>{const file=name(claim[field]);if(artifacts.get(file)?.role!==role)throw Error();return file;};
    const hostFile=required('hostFile','host'),samplesFile=required('samplesFile','samples'),effectsFile=required('effectsFile','effects'),baselineEffectsFile=required('baselineEffectsFile','effects'),functionalFile=required('functionalFile','functional'),readinessFile=required('readinessFile','readiness');
    const samplesEnvelope=exact(JSON.parse(privateBytes(join(directory,samplesFile),sampleFileCap).toString()),['version','measurementId','samples']);
    if(samplesEnvelope.version!==1||samplesEnvelope.measurementId!==header.measurementId||!Array.isArray(samplesEnvelope.samples)||samplesEnvelope.samples.length<2||samplesEnvelope.samples.length>sampleCap)throw Error();
    const samples:Sample[]=samplesEnvelope.samples.map(value=>{
      const row=exact(value,['storageLineDigest','hostLineDigest','emittedAtMs','receivedAtMs','hostMonotonicNs','vmMonotonicNs','hostBootId','vmBootId','sourceLineDigest','progressLineDigest','processInstanceId','hadTraffic','hostMemoryBytes','containerMemoryBytes','storageBytes','databaseBytes']);
      for(const key of ['emittedAtMs','receivedAtMs','hostMemoryBytes','containerMemoryBytes','storageBytes','databaseBytes'])integer(row[key]);
      for(const key of ['storageLineDigest','hostLineDigest','sourceLineDigest','progressLineDigest'])digest(row[key]);for(const key of ['hostMonotonicNs','vmMonotonicNs'])monotonic(row[key]);
      for(const key of ['hostBootId','vmBootId','processInstanceId'])if(typeof row[key]!=='string'||String(row[key]).length>128||!row[key])throw Error();if(typeof row.hadTraffic!=='boolean')throw Error();
      return row as unknown as Sample;
    });
    refusal='telemetry';
    const hostObservations=new Map<string,DarwinHostObservation>();
    const hostWanted=new Set(samples.map(sample=>sample.hostLineDigest));
    const hostRaw=privateBytes(join(directory,hostFile),artifactCap);let hostStart=0,hostCount=0;
    for(let offset=0;offset<hostRaw.length;offset++){if(offset%512===0)deadline();if(offset-hostStart>=512)throw Error();if(hostRaw[offset]!==10)continue;
      if(++hostCount>sampleCap)throw Error();const raw=hostRaw.subarray(hostStart,offset+1);hostStart=offset+1;
      const observation=decodeDarwinHost(raw),key=hash(raw);if(hostWanted.has(key)){if(hostObservations.has(key))throw Error();hostObservations.set(key,observation);}
    }if(hostStart!==hostRaw.length||hostObservations.size!==hostWanted.size)throw Error();
    for(const sample of samples){const observation=hostObservations.get(sample.hostLineDigest)!;if(sample.hostBootId!==observation.bootRef||sample.hostMonotonicNs!==observation.continuousBeforeNs||Math.abs(Number(BigInt(observation.realtimeNs)/1000000n)-sample.receivedAtMs)>lag)throw Error();}
    const effectScope=object(object(JSON.parse(privateBytes(join(directory,effectsFile),artifactCap).toString())).scope);
    if(!Array.isArray(effectScope.runIds)||!effectScope.runIds.length||effectScope.runIds.length>128||effectScope.runIds.some(id=>typeof id!=='string'||!id||id.length>512))throw Error();
    const scopedRuns=new Set(effectScope.runIds.map(id=>hash(String(id))));
    const traffic:{at:number;processId:string}[]=[];
    const wanted=new Set(samples.flatMap(sample=>[sample.sourceLineDigest,sample.progressLineDigest,sample.storageLineDigest]));
    const hosts=new Map<string,Record<string,unknown>>(),completed=new Set<string>(),shutdownDigests=new Map<string,string>();
    const finalNative=new Map<string,Record<string,unknown>>();
    const rows=new Map<string,Record<string,unknown>>(),generationCommits:Record<string,unknown>[]=[];let currentId='', sequence=0;
    for(const [file,artifact] of artifacts)if(artifact.role==='telemetry'){
      const contents=privateBytes(join(directory,file),artifactCap);let start=0;
      for(let offset=0;offset<contents.length;offset++){if(offset%8192===0)deadline();if(offset-start>=8192)throw Error();if(contents[offset]!==10)continue;
        const original=contents.subarray(start,offset+1),row=decodeSoakTelemetryLine(original,'stdout').row;start=offset+1;
        if(row.processInstanceId!==currentId){if((currentId&&!completed.has(currentId))||completed.has(String(row.processInstanceId))||row.kind!=='process-start'||row.sequence!==1)throw Error();currentId=String(row.processInstanceId);sequence=0;}
        if(completed.has(currentId)||row.sequence!==++sequence)throw Error();
        if(row.kind==='native-save'){const run=String(object(object(row.body).runRef).value);if(scopedRuns.has(run))finalNative.set(run,row);}
        if(row.kind==='shutdown-complete'){if(!hosts.has(currentId)||object(row.connections).state!=='tracked'||object(row.connections).open!==0)throw Error();completed.add(currentId);shutdownDigests.set(currentId,hash(original));}if(['telemetry-fault','process-failure','request-handler-failed','commit-notification-failed','generation-error-persistence-unavailable','generation-rejection-diagnostic','generation-error-persisted','scheduler-cycle-failed'].includes(String(row.kind)))throw Error();
        if(['connection-open','http-request','http-upgrade'].includes(String(row.kind))){if(traffic.length>=sampleCap)throw Error();traffic.push({at:Date.parse(String(row.emittedAt)),processId:String(row.processInstanceId)});}
        if(row.kind==='runtime-host'){if(object(row.body).state!=='available'||hosts.has(currentId))throw Error();hosts.set(currentId,object(row.body));}
        if(row.kind==='generation-admission'){if(generationCommits.length>=12000)throw Error();generationCommits.push(row);}
        const key=hash(original);if(wanted.has(key))rows.set(key,row);
      }if(start!==contents.length)throw Error();
    }
    if(rows.size!==wanted.size||!currentId||!completed.has(currentId))throw Error();
    refusal='telemetry';
    const trafficByProcess=new Map<string,number[]>();for(const event of traffic){const times=trafficByProcess.get(event.processId)??[];times.push(event.at);trafficByProcess.set(event.processId,times);}for(const times of trafficByProcess.values())times.sort((a,b)=>a-b);
    const hasTraffic=(id:string,start:number,end:number)=>{const times=trafficByProcess.get(id)??[];let lo=0,hi=times.length;while(lo<hi){const middle=Math.floor((lo+hi)/2);if(times[middle]!<start)lo=middle+1;else hi=middle;}return lo<times.length&&times[lo]!<=end;};
    const service:SoakCoverageInterval[]=[],quiet:SoakCoverageInterval[]=[],serviceByProcess=new Map<string,number>(),quietByProcess=new Map<string,SoakCoverageInterval[]>();let previous:Sample|undefined, previousSource:Record<string,unknown>|undefined;
    for(const sample of samples){deadline();
      const source=rows.get(sample.sourceLineDigest)!,progress=rows.get(sample.progressLineDigest)!,storage=rows.get(sample.storageLineDigest)!;
      const storageBody=object(storage.body);
      if(storage.kind!=='runtime-storage'||storage.processInstanceId!==sample.processInstanceId||Math.abs(Date.parse(String(storage.emittedAt))-sample.emittedAtMs)>gap||storageBody.bindingState!=='same'||storageBody.databaseState!=='present'||!sample.databaseBytes||!sample.hostMemoryBytes||!sample.containerMemoryBytes||storageBody.databaseBytes!==sample.databaseBytes||!['present','absent'].includes(String(storageBody.walState))||!['present','absent'].includes(String(storageBody.shmState))||sample.storageBytes!==sample.databaseBytes+Number(storageBody.walBytes)+Number(storageBody.shmBytes))throw Error();
      if(sample.vmMonotonicNs!==source.monotonicNs||source.kind!=='native-save'||progress.kind!=='runtime-progress'||source.processInstanceId!==sample.processInstanceId||progress.processInstanceId!==sample.processInstanceId||Date.parse(String(source.emittedAt))!==sample.emittedAtMs)throw Error();
      const host=hosts.get(sample.processInstanceId);if(!host||sample.vmBootId!==`sha256:${object(host.kernelBootRef).value}`||!completed.has(sample.processInstanceId))throw Error();
      const body=object(source.body),pending=object(progress.body),connections=object(progress.connections);
      if(object(body.runRef).format!=='sha256'||!scopedRuns.has(String(object(body.runRef).value)))throw Error();
      const delay=sample.receivedAtMs-sample.emittedAtMs;if(delay<0||delay>lag)throw Error();
      if(Math.abs(Date.parse(String(progress.emittedAt))-sample.emittedAtMs)>gap)throw Error();
      if(previous&&previousSource){
        const qualified=qualifySoakInterval({previous,current:sample,previousSource,currentSource:source,previousHost:hostObservations.get(previous.hostLineDigest)!,currentHost:hostObservations.get(sample.hostLineDigest)!,maxGapMs:gap,maxDriftMs:drift});
        if(qualified){const interval={startMs:previous.emittedAtMs,endMs:sample.emittedAtMs};service.push(interval);serviceByProcess.set(sample.processInstanceId,(serviceByProcess.get(sample.processInstanceId)??0)+interval.endMs-interval.startMs);
          const priorProgress=rows.get(previous.progressLineDigest)!;
          const observedTraffic=hasTraffic(sample.processInstanceId,interval.startMs,interval.endMs);
          if(qualifySoakQuietInterval({previous,current:sample,previousProgress:priorProgress,currentProgress:progress,observedTraffic})){quiet.push(interval);const intervals=quietByProcess.get(sample.processInstanceId)??[];intervals.push(interval);quietByProcess.set(sample.processInstanceId,intervals);}
        }
      }previous=sample;previousSource=source;
    }
    refusal='coverage';
    const coverage=summarizeSoakCoverage(service,quiet,[]);
    const longestQuiet=coverage.unattendedIntervals.reduce((maximum,interval)=>Math.max(maximum,interval.endMs-interval.startMs),0);
    if(coverage.coveredMs<72*3600000||longestQuiet<48*3600000)throw Error();
    refusal='readiness';
    const readiness=exact(JSON.parse(privateBytes(join(directory,readinessFile),artifactCap).toString()),['version','approved','sourceFingerprint','requirementFingerprint','planDigest','imageId','measurementId','functionalDigest','functionalConfigurationHash','effectsScopeDigest','pilotRunDigest','resourceLimits','witnesses']);
    if(readiness.version!==1||readiness.approved!==true||readiness.measurementId!==header.measurementId||readiness.imageId!==header.imageId||readiness.functionalDigest!==artifacts.get(functionalFile)!.digest)throw Error();
    for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(readiness[key]!==header[key])throw Error();
    const resourceLimits=exact(readiness.resourceLimits,['containerMemoryBytes','nanoCpus','storageBytes','databaseQualificationBytes','writerRssBytes']);
    if(resourceLimits.containerMemoryBytes!==2147483648||resourceLimits.nanoCpus!==2000000000||resourceLimits.storageBytes!==2147483648||resourceLimits.databaseQualificationBytes!==536870912||resourceLimits.writerRssBytes!==536870912||hash(canonicalSoakClaim(resourceLimits))!==header.resourcesDigest)throw Error();
    const witnessNames=exact(readiness.witnesses,['resourcesFiles','segmentsFile','hostPinsFile','writerStartFile','writerTerminalFile','sourceCopies','pilotPhasesFile']);
    function witnessFile(key:string,role:string){const file=name(witnessNames[key]);if(artifacts.get(file)?.role!==role)throw Error();return JSON.parse(privateBytes(join(directory,file),artifactCap).toString());}
    const pins=exact(witnessFile('hostPinsFile','host-pins'),['version','sourcePath','sourceSha256','compilerPath','compilerSha256','sdkPath','flags','binaryPath','binarySha256']);
    if(pins.version!==1||!Array.isArray(pins.flags)||pins.flags.length!==7||typeof pins.sdkPath!=='string'||canonicalSoakClaim(pins.flags)!==canonicalSoakClaim(['-isysroot',pins.sdkPath,'-O2','-Wall','-Wextra','-Werror','-Wno-deprecated-declarations']))throw Error();
    for(const [pathKey,digestKey,cap,mode] of [['sourcePath','sourceSha256',65536,undefined],['compilerPath','compilerSha256',512*1024*1024,undefined],['binaryPath','binarySha256',1048576,0o700]] as const){if(typeof pins[pathKey]!=='string'||resourceInputDigest(pins[pathKey] as string,cap,mode,deadline)!==digest(pins[digestKey]))throw Error();}
    const writerStart=object(witnessFile('writerStartFile','writer-start')),writerTerminal=object(witnessFile('writerTerminalFile','writer-terminal'));
    const writerPid=integer(writerStart.processId);if(!writerPid||writerStart.version!==1||writerTerminal.version!==1||writerTerminal.processId!==writerPid||writerTerminal.ownershipId!==writerStart.ownershipId||writerTerminal.startDigest!==hash(canonicalSoakClaim(writerStart)+'\n')||writerTerminal.closed!==true||writerTerminal.exitCode!==0||writerTerminal.signal!==null||writerTerminal.bothDrained!==true||writerTerminal.executableUnchanged!==true||writerTerminal.unexpectedOutput!==false||writerTerminal.observerRefused!==false||writerTerminal.timedOut!==false)throw Error();
    for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(writerStart[key]!==header[key])throw Error();
    for(const key of ['commandDigest','executableSha256','environmentDigest'])if(digest(writerStart[key])!==digest(writerTerminal[key]))throw Error();
    const segmentsEnvelope=exact(witnessFile('segmentsFile','segments'),['version','segments']);if(segmentsEnvelope.version!==1||!Array.isArray(segmentsEnvelope.segments)||!segmentsEnvelope.segments.length||segmentsEnvelope.segments.length>128)throw Error();
    const segments=new Map<string,Record<string,unknown>>(),segmentTerminals=new Map<string,Record<string,unknown>>();
    for(const value of segmentsEnvelope.segments){const segment=exact(value,['processInstanceId','prepared','terminal','transport']),prepared=object(segment.prepared),terminal=object(segment.terminal),transport=object(segment.transport),processId=String(segment.processInstanceId);if(segments.has(processId)||!completed.has(processId)||terminal.shutdownCompleteDigest!==shutdownDigests.get(processId))throw Error();
     for(const key of ['ownershipId','containerId','containerName','imageId','configurationHash','sourceFingerprint','requirementFingerprint','planDigest','environmentDigest','immutableInspectionDigest'])if(prepared[key]!==terminal[key])throw Error();
     if(prepared.memoryBytes!==resourceLimits.containerMemoryBytes||prepared.nanoCpus!==resourceLimits.nanoCpus)throw Error();
     if(prepared.imageId!==header.imageId||prepared.configurationHash!==header.configDigest||prepared.healthcheck!=='disabled'||prepared.logging!=='none'||object(prepared.dockerEndpoint).contextDisabled!==true||typeof object(prepared.dockerEndpoint).host!=='string'||!String(object(prepared.dockerEndpoint).host).startsWith('unix:///'))throw Error();
     for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(prepared[key]!==header[key])throw Error();
     if(terminal.state!=='exited'||terminal.containerExitCode!==0||terminal.oomKilled!==false||terminal.transportComplete!==true||transport.transportComplete!==true||transport.stdoutDrained!==true||transport.stderrDrained!==true||transport.exitCode!==0||transport.signal!==null||terminal.commandDigest!==transport.commandDigest||terminal.transportProcessId!==transport.processId)throw Error();segments.set(processId,prepared);segmentTerminals.set(processId,terminal);
    }
    if(segments.size!==completed.size)throw Error();
    if(!Array.isArray(witnessNames.resourcesFiles)||!witnessNames.resourcesFiles.length||witnessNames.resourcesFiles.length>1000)throw Error();
    const resourceFiles=new Set<string>(),observedResources=new Set<string>();let observedCount=0;
    for(const resourceName of witnessNames.resourcesFiles){const file=name(resourceName);if(resourceFiles.has(file)||artifacts.get(file)?.role!=='resources')throw Error();resourceFiles.add(file);deadline();const resourcesEnvelope=exact(JSON.parse(privateBytes(join(directory,file),artifactCap).toString()),['version','observations']);if(resourcesEnvelope.version!==1||!Array.isArray(resourcesEnvelope.observations)||!resourcesEnvelope.observations.length||resourcesEnvelope.observations.length>sampleCap-observedCount)throw Error();
     for(const value of resourcesEnvelope.observations){deadline();const sample=samples[observedCount++]!,prepared=segments.get(sample.processInstanceId);if(!prepared)throw Error();const observed=await decodeSoakResourceObservation(value,{ownershipId:String(prepared.ownershipId),containerId:String(prepared.containerId),containerName:String(prepared.containerName),helperBinaryDigest:digest(pins.binarySha256),writerProcessId:writerPid});if(sample.containerMemoryBytes>Number(resourceLimits.containerMemoryBytes)||sample.hostMemoryBytes>Number(resourceLimits.writerRssBytes)||sample.storageBytes>Number(resourceLimits.storageBytes)||sample.databaseBytes>Number(resourceLimits.databaseQualificationBytes))throw Error();if(observed.hostLineDigest!==sample.hostLineDigest||observed.writerRssBytes!==sample.hostMemoryBytes||observed.containerMemoryUpperBytes!==sample.containerMemoryBytes||observed.host.continuousBeforeNs!==sample.hostMonotonicNs||observed.host.bootRef!==sample.hostBootId||observedResources.has(sample.hostLineDigest))throw Error();observedResources.add(sample.hostLineDigest);}}
    if(observedCount!==samples.length)throw Error();

    const phases=exact(witnessFile('pilotPhasesFile','segments'),['version','phasePlan','firstProcessInstanceId','unattendedProcessInstanceId','subscriberReceipts','recoveredHealthFile','interruption']);
    if(phases.version!==1||canonicalSoakClaim(phases.phasePlan)!==canonicalSoakClaim(LTM_SOAK_PRODUCTION_PHASE_PLAN)||typeof phases.firstProcessInstanceId!=='string'||typeof phases.unattendedProcessInstanceId!=='string'||phases.firstProcessInstanceId===phases.unattendedProcessInstanceId||!segments.has(phases.firstProcessInstanceId)||!segments.has(phases.unattendedProcessInstanceId)||(serviceByProcess.get(phases.firstProcessInstanceId)??0)<LTM_SOAK_PRODUCTION_PHASE_PLAN.serviceCoveredBeforeInterruptMs)throw Error();
    const unattended=summarizeSoakCoverage([],quietByProcess.get(phases.unattendedProcessInstanceId)??[],[]);if(unattended.unattendedIntervals.reduce((max,interval)=>Math.max(max,interval.endMs-interval.startMs),0)<LTM_SOAK_PRODUCTION_PHASE_PLAN.quietContinuousMs)throw Error();
    let firstQuietSampleMs=Infinity;for(const sample of samples)if(sample.processInstanceId===phases.unattendedProcessInstanceId)firstQuietSampleMs=Math.min(firstQuietSampleMs,sample.emittedAtMs);
    const recoveredFile=name(phases.recoveredHealthFile);if(artifacts.get(recoveredFile)?.role!=='segments')throw Error();const recovery=exact(JSON.parse(privateBytes(join(directory,recoveredFile),artifactCap).toString()),['version','health','responseLatencyMs','processInstanceId','observedAt','productionCoverageMs']),recoveredHealth=environmentHealthSchema.parse(recovery.health);
    if(recovery.version!==1||recovery.productionCoverageMs!==0||recovery.processInstanceId!==phases.unattendedProcessInstanceId||hash(recoveredHealth.runId)!==readiness.pilotRunDigest||recoveredHealth.environmentId!==effectScope.environmentId||recoveredHealth.workspaceId!==effectScope.workspaceId||recoveredHealth.scheduler.faulted||recoveredHealth.maintenance.active||recoveredHealth.clock.effectiveState!=='running'||recoveredHealth.clock.speed!==1||recoveredHealth.generation.availability!=='available'||recoveredHealth.generation.status!=='ready'||!recoveredHealth.generation.continuousHorizonUntil||typeof recovery.responseLatencyMs!=='number'||!Number.isFinite(recovery.responseLatencyMs)||recovery.responseLatencyMs<0||recovery.responseLatencyMs>30000)throw Error();
    const recoveryWall=Date.parse(String(recovery.observedAt)),quietTerminal=segmentTerminals.get(String(phases.unattendedProcessInstanceId))!;if(!Number.isFinite(recoveryWall)||recoveryWall<Date.parse(String(quietTerminal.startedAt))||recoveryWall>=firstQuietSampleMs)throw Error();
    if(!Array.isArray(phases.subscriberReceipts)||phases.subscriberReceipts.length!==2)throw Error();
    for(const [index,input] of phases.subscriberReceipts.entries()){const receipt=exact(input,['version','ownershipId','runDigest','afterCursor','lastCursor','slowDelayMs','startedAt','disconnectedAt','elapsedMs','maximumDeliveryLagMs','frames','bytes','frameChainDigest','subscriberDisconnected','productionCoverageMs']),prepared=segments.get(phases.firstProcessInstanceId)!,terminal=segmentTerminals.get(phases.firstProcessInstanceId)!;
     if(receipt.version!==1||receipt.ownershipId!==prepared.ownershipId||receipt.runDigest!==readiness.pilotRunDigest||receipt.subscriberDisconnected!==true||receipt.productionCoverageMs!==0||receipt.slowDelayMs!==(index?5000:0)||integer(receipt.lastCursor)!==integer(receipt.afterCursor)+1||!integer(receipt.frames,256)||!integer(receipt.bytes,16777216)||typeof receipt.elapsedMs!=='number'||receipt.elapsedMs<Number(receipt.slowDelayMs)||receipt.elapsedMs>30000||integer(receipt.maximumDeliveryLagMs,30000)<0)throw Error();digest(receipt.frameChainDigest);
     const start=Date.parse(String(receipt.startedAt)),end=Date.parse(String(receipt.disconnectedAt));if(!Number.isFinite(start)||!Number.isFinite(end)||start<Date.parse(String(terminal.startedAt))||end> Date.parse(String(terminal.finishedAt))||end<start)throw Error();
    }

    refusal='functional';
    const functionalModule=await import(new URL('../verify-ltm-portable.ts',import.meta.url).href);
    if(typeof functionalModule.verifyLtmPortableReference!=='function')throw Error();
    const functionalReference=object(JSON.parse(privateBytes(join(directory,functionalFile),artifactCap).toString()));
    await functionalModule.verifyLtmPortableReference(functionalReference,{sourceFingerprint:header.sourceFingerprint,requirementFingerprint:header.requirementFingerprint,planDigest:header.planDigest,imageId:header.imageId,configurationHash:digest(readiness.functionalConfigurationHash)});
    refusal='effects';
    const effects=await decodeSoakEffectClaim(directory,JSON.parse(privateBytes(join(directory,effectsFile),artifactCap).toString()));
    const databaseFile=basename(effects.databasePath);if(artifacts.get(databaseFile)?.role!=='database'||artifacts.get(databaseFile)!.digest!==effects.databaseDigest)throw Error();
    const effectsModule=await import(new URL('./ltm-soak-effects.ts',import.meta.url).href);
    if(typeof effectsModule.verifySoakEffects!=='function')throw Error();
    const auditLimits=(input:unknown)=>{deadline();const limits=object(input),remaining=Math.floor(verificationMs-Number(process.hrtime.bigint()-verificationStart)/1e6);if(remaining<1)throw Error();return {...limits,maxDurationMs:Math.min(integer(limits.maxDurationMs,120000),remaining)};};
    const audited=await effectsModule.verifySoakEffects({...effects,limits:auditLimits(effects.limits)});deadline();
    if(!audited.complete||audited.scopeDigest!==header.scopeDigest||audited.scopeDigest!==readiness.effectsScopeDigest||audited.duplicateEffects!==0||audited.invariantViolations!==0||audited.forbiddenEmployeeEffects!==0||audited.unsettledOriginals!==0||audited.unclassifiedRows!==0)throw Error();
    const baseline=await decodeSoakEffectClaim(directory,JSON.parse(privateBytes(join(directory,baselineEffectsFile),artifactCap).toString()));if(canonicalSoakClaim(baseline.scope)!==canonicalSoakClaim(effects.scope)||canonicalSoakClaim(baseline.plannedEffects)!==canonicalSoakClaim(effects.plannedEffects))throw Error();
    const baselineDatabase=basename(baseline.databasePath);if(artifacts.get(baselineDatabase)?.role!=='database'||artifacts.get(baselineDatabase)!.digest!==baseline.databaseDigest)throw Error();
    const beforeAudit=await effectsModule.verifySoakEffects({...baseline,limits:auditLimits(baseline.limits)});deadline();
    if(!beforeAudit.complete||beforeAudit.scopeDigest!==header.scopeDigest||beforeAudit.duplicateEffects!==0||beforeAudit.invariantViolations!==0||beforeAudit.forbiddenEmployeeEffects!==0||beforeAudit.unsettledOriginals!==0||beforeAudit.unclassifiedRows!==0)throw Error();
    if(!Array.isArray(witnessNames.sourceCopies)||witnessNames.sourceCopies.length!==2)throw Error();
    const copyFiles=new Set<string>();
    for(const [index,input] of witnessNames.sourceCopies.entries()){
     const binding=exact(input,['file','databaseFile','processInstanceId']),file=name(binding.file),database=name(binding.databaseFile),processId=String(binding.processInstanceId);
     if(copyFiles.has(file)||artifacts.get(file)?.role!=='source-copy'||database!==[baselineDatabase,databaseFile][index]||!segments.has(processId))throw Error();copyFiles.add(file);
     const copy=JSON.parse(privateBytes(join(directory,file),artifactCap).toString());verifySoakSourceCopyWitness(copy,{prepared:segments.get(processId)!,terminal:segmentTerminals.get(processId)!,databaseDigest:artifacts.get(database)!.digest,databaseBytes:artifacts.get(database)!.bytes});
    }
    const interruption=exact(phases.interruption,['copyFile','databaseFile','effectsFile']),interruptionCopy=name(interruption.copyFile),interruptionDatabase=name(interruption.databaseFile),interruptionEffects=name(interruption.effectsFile);
    if(artifacts.get(interruptionCopy)?.role!=='source-copy'||artifacts.get(interruptionDatabase)?.role!=='database'||artifacts.get(interruptionEffects)?.role!=='effects')throw Error();
    verifySoakSourceCopyWitness(JSON.parse(privateBytes(join(directory,interruptionCopy),artifactCap).toString()),{prepared:segments.get(String(phases.firstProcessInstanceId))!,terminal:segmentTerminals.get(String(phases.firstProcessInstanceId))!,databaseDigest:artifacts.get(interruptionDatabase)!.digest,databaseBytes:artifacts.get(interruptionDatabase)!.bytes});
    const interrupted=await decodeSoakEffectClaim(directory,JSON.parse(privateBytes(join(directory,interruptionEffects),artifactCap).toString()));if(basename(interrupted.databasePath)!==interruptionDatabase||interrupted.databaseDigest!==artifacts.get(interruptionDatabase)!.digest||canonicalSoakClaim(interrupted.scope)!==canonicalSoakClaim(effects.scope)||canonicalSoakClaim(interrupted.plannedEffects)!==canonicalSoakClaim(effects.plannedEffects))throw Error();
    const interruptedAudit=await effectsModule.verifySoakEffects({...interrupted,limits:auditLimits(interrupted.limits)});deadline();if(!interruptedAudit.complete||interruptedAudit.scopeDigest!==header.scopeDigest)throw Error();
    const firstPrepared=segments.get(String(phases.firstProcessInstanceId))!,quietPrepared=segments.get(String(phases.unattendedProcessInstanceId))!;
    for(const key of ['containerId','volumeName','ownershipId','imageId','configurationHash','environmentDigest','sourceFingerprint','requirementFingerprint','planDigest'])if(firstPrepared[key]!==quietPrepared[key])throw Error();
    if(Date.parse(String(segmentTerminals.get(String(phases.unattendedProcessInstanceId))!.startedAt))<=Date.parse(String(segmentTerminals.get(String(phases.firstProcessInstanceId))!.finishedAt)))throw Error();
    const lineage=reconcileSoakGenerationLineage(beforeAudit.generationInventory,audited.generationInventory,generationCommits);
    if(lineage.selectedRunDigest!==digest(readiness.pilotRunDigest)||samples.some(sample=>object(object(rows.get(sample.sourceLineDigest)!.body).runRef).value!==lineage.selectedRunDigest))throw Error();
    reconcileSoakFinalClock(lineage.selectedRunDigest,lineage.selectedClock,finalNative.get(lineage.selectedRunDigest));
    // Files must remain exact through semantic checks. Final result excludes its own digest.
    for(const [file,artifact] of artifacts){deadline();if(privateDigest(join(directory,file),artifact.role==='database'?databaseCap:artifact.role==='samples'?sampleFileCap:artifactCap,deadline).digest!==artifact.digest)throw Error();}
    return {measurementId:header.measurementId,claimDigest:hash(claimBytes),coveredMs:coverage.coveredMs,unattendedMs:longestQuiet,report:{recoveredBacklog:recoveredHealth.work,recoveredHorizonUntil:recoveredHealth.generation.availability==='available'?recoveredHealth.generation.continuousHorizonUntil:null,responseLatencyMs:recovery.responseLatencyMs,eventDeliveryLatencyMaxMs:samples.reduce((maximum,sample)=>Math.max(maximum,sample.receivedAtMs-sample.emittedAtMs),0),effectCounts:{duplicateEffects:audited.duplicateEffects,invariantViolations:audited.invariantViolations,forbiddenEmployeeEffects:audited.forbiddenEmployeeEffects},memoryGrowthBytes:samples.at(-1)!.containerMemoryBytes-samples[0]!.containerMemoryBytes,storageGrowthBytes:samples.at(-1)!.storageBytes-samples[0]!.storageBytes}};
  }catch(error){if(error instanceof SoakProofError)throw error;throw new SoakProofError(refusal);}
}

export async function verifyCompletedSoak(resultPath:string,expected:SoakExpectedInputs) {
  let refusal:SoakProofError['reason']='input';
  try {
    const directory=dirname(resultPath),info=lstatSync(directory);
    if(realpathSync(directory)!==directory||!info.isDirectory()||info.uid!==process.getuid?.()||(info.mode&0o777)!==0o700||basename(resultPath)!=='result.json')throw Error();
    const bytes=privateBytes(resultPath,2*1024*1024),result=exact(JSON.parse(bytes.toString()),['version','status','claim','claimDigest','seal']);
    if(result.version!==1||result.status!=='completed'||hash(canonicalSoakClaim(result.claim)+'\n')!==digest(result.claimDigest))throw Error();
    const header=object(object(result.claim).header) as unknown as SoakLedgerHeader;
    refusal='ancestry';const seal=exact(result.seal,['sequence','digest']);
    const ledger=inspectSoakLedger(join(directory,'ledger'),header,{sequence:integer(seal.sequence),digest:digest(seal.digest)},[]);
    const terminal=ledger.records.at(-1);
    if(ledger.state!=='sealed'||ledger.unpublished.length||!terminal||terminal.kind!=='seal'||terminal.digest!==seal.digest||terminal.artifactDigest!==result.claimDigest||terminal.sequence!==seal.sequence)throw Error();
    const qualified=await verifyPreparedSoakClaim(directory,result.claim,expected);
    if(qualified.claimDigest!==result.claimDigest||hash(privateBytes(resultPath,2*1024*1024))!==hash(bytes))throw Error();
    return {status:'completed' as const,...qualified,sealDigest:seal.digest,resultDigest:hash(bytes)};
  }catch(error){if(error instanceof SoakProofError)throw error;throw new SoakProofError(refusal);}
}


/** Reconciles only inventories already returned by complete consistent-copy
 * audits. Structural reconciliation alone earns no actual production time.
 * The final copy must remain under the stopped source boundary; unknown later
 * admissions are refused instead of inferred absent from captured output. */
export function reconcileSoakGenerationLineage(prequiet:unknown,final:unknown,committed:unknown){
 try{
  function inventory(input:unknown){
   const value=exact(input,['version','selectedRunDigest','selectedClock','manifests','admissions','inventoryDigest']);if(value.version!==1||!Array.isArray(value.manifests)||!value.manifests.length||value.manifests.length>128||!Array.isArray(value.admissions)||value.admissions.length>12000)throw Error();digest(value.selectedRunDigest);
   const clock=exact(value.selectedClock,['state','speed','simulationTime','journalCursor']);if(!['running','paused'].includes(String(clock.state))||![1,4,8,16].includes(Number(clock.speed))||typeof clock.simulationTime!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(clock.simulationTime)||!Number.isFinite(Date.parse(clock.simulationTime)))throw Error();integer(clock.journalCursor);
   const manifests=new Map<string,Record<string,unknown>>(),counts=new Map<string,number>(),prefixes=new Map<string,ReturnType<typeof createHash>>();
   for(const supplied of value.manifests){const row=exact(supplied,['runDigest','manifestDigest','configurationDigest','initialStateDigest','admissionCount']),run=digest(row.runDigest);for(const key of ['manifestDigest','configurationDigest','initialStateDigest'])digest(row[key]);integer(row.admissionCount,12000);if(manifests.has(run))throw Error();manifests.set(run,row);counts.set(run,0);const {admissionCount:_count,...lineage}=row;prefixes.set(run,createHash('sha256').update(canonicalSoakClaim(lineage)));}
   if(!manifests.has(String(value.selectedRunDigest)))throw Error();
   const admissions=new Map<string,Record<string,unknown>>(),namespaces=new Set<string>();
   for(const supplied of value.admissions){const row=exact(supplied,['runDigest','namespace','generationCursor','scheduleKeyDigest','flightIdDigest','originDate','slotDigest','admissionDigest','workDigest','prefixDigest']),run=digest(row.runDigest);if(!manifests.has(run))throw Error();for(const key of ['scheduleKeyDigest','flightIdDigest','slotDigest','admissionDigest','workDigest','prefixDigest'])digest(row[key]);if(!integer(row.namespace)||integer(row.generationCursor,12000)!==counts.get(run)!+1||typeof row.originDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.originDate))throw Error();const namespace=`${run}:${row.namespace}`;if(namespaces.has(namespace))throw Error();namespaces.add(namespace);counts.set(run,Number(row.generationCursor));const {prefixDigest:_prefix,...original}=row;const prefix=prefixes.get(run)!;prefix.update(canonicalSoakClaim(original));if(prefix.copy().digest('hex')!==row.prefixDigest)throw Error();admissions.set(`${run}:${row.generationCursor}`,row);}
   for(const [run,manifest]of manifests)if(manifest.admissionCount!==counts.get(run))throw Error();
   const {inventoryDigest:claimed,...body}=value;if(hash(canonicalSoakClaim(body))!==digest(claimed))throw Error();return {value,manifests,admissions};
  }
  const before=inventory(prequiet),after=inventory(final);if(before.value.selectedRunDigest!==after.value.selectedRunDigest||before.manifests.size!==after.manifests.size)throw Error();
  for(const [run,manifest]of before.manifests){const current=after.manifests.get(run);if(!current||Number(current.admissionCount)<Number(manifest.admissionCount))throw Error();for(const key of ['manifestDigest','configurationDigest','initialStateDigest'])if(current[key]!==manifest[key])throw Error();}
  for(const [key,row]of before.admissions)if(canonicalSoakClaim(after.admissions.get(key))!==canonicalSoakClaim(row))throw Error();
  if(!Array.isArray(committed)||committed.length>12000)throw Error();const observed=new Set<string>();
  for(const input of committed){const row=object(input);if(row.kind!=='generation-admission')throw Error();const body=object(row.body),run=digest(object(body.runRef).value),cursor=integer(body.generationCursor,12000),key=`${run}:${cursor}`,admission=after.admissions.get(key);if(!admission||object(body.runRef).format!=='sha256'||object(body.flightRef).format!=='sha256'||admission.namespace!==body.namespace||admission.scheduleKeyDigest!==body.scheduleDigest||admission.flightIdDigest!==object(body.flightRef).value||observed.has(key))throw Error();observed.add(key);}
  let newlyCapturedAdmissions=0;for(const key of after.admissions.keys())if(!before.admissions.has(key)){if(!observed.has(key))throw Error();newlyCapturedAdmissions++;}
  return {version:1,selectedRunDigest:String(after.value.selectedRunDigest),selectedClock:object(after.value.selectedClock),baselineAdmissions:before.admissions.size,finalAdmissions:after.admissions.size,newlyCapturedAdmissions,productionCoverageMs:0 as const};
 }catch{throw new SoakProofError('effects');}
}

/** Exact stopped-copy frontier, independent of the last running time sample. */
export function reconcileSoakFinalClock(runDigest:unknown,selectedClock:unknown,lastOriginal:unknown){try{
 const run=digest(runDigest),clock=exact(selectedClock,['state','speed','simulationTime','journalCursor']),row=object(lastOriginal),body=object(row.body),ref=object(body.runRef);
 if(row.kind!=='native-save'||ref.format!=='sha256'||ref.value!==run||clock.state!=='paused'||clock.speed!==1||body.clockState!==clock.state||body.clockSpeed!==clock.speed||body.simulationTime!==clock.simulationTime||body.journalCursor!==clock.journalCursor)throw Error();
 integer(clock.journalCursor);if(typeof clock.simulationTime!=='string'||!Number.isFinite(Date.parse(clock.simulationTime)))throw Error();
 return {version:1,productionCoverageMs:0 as const};
 }catch{throw new SoakProofError('effects');}}

/** Reconciles the original stopped-copy receipt with a completed source segment
 * and the immutable normalized database artifact. Structural proof earns no time. */
export function verifySoakSourceCopyWitness(value:unknown,expected:{prepared:Record<string,unknown>;terminal:Record<string,unknown>;databaseDigest:string;databaseBytes:number}) {
 try {
 const copy=exact(value,['normalizedPath','normalizedDigest','sourceInventory','sourceReceipt','terminal','productionCoverageMs']),p=expected.prepared,t=expected.terminal;
 if(copy.productionCoverageMs!==0||digest(copy.normalizedDigest)!==digest(expected.databaseDigest)||typeof copy.normalizedPath!=='string'||!copy.normalizedPath.startsWith('/'))throw Error();
 const receipt=exact(copy.sourceReceipt,['version','stage','containerId','containerName','volumeName','imageId','ownershipId','sourceFingerprint','requirementFingerprint','planDigest','configurationHash','environmentDigest','initialInspection','finalInspection','before','after','sourceInventoryDigest','commands','normalizer','productionCoverageMs']);
 if(receipt.version!==1||receipt.stage!=='after-stop'||receipt.productionCoverageMs!==0)throw Error();
 for(const key of ['containerId','containerName','volumeName','imageId','ownershipId','sourceFingerprint','requirementFingerprint','planDigest','configurationHash','environmentDigest'])if(receipt[key]!==p[key]||p[key]!==t[key])throw Error();
 for(const key of ['initialInspection','finalInspection','sourceInventoryDigest'])digest(receipt[key]);
 const boundary=exact(copy.terminal,['sourceTerminal','observed']),observed=object(boundary.observed);
 if(canonicalSoakClaim(boundary.sourceTerminal)!==canonicalSoakClaim(t)||t.state!=='exited'||t.containerExitCode!==0||t.oomKilled!==false||t.transportComplete!==true)throw Error();
 for(const key of ['containerId','containerName','imageId','ownershipId','immutableInspectionDigest','terminalInspectionDigest','startedAt','finishedAt'])if(observed[key]!==t[key])throw Error();
 if(observed.state!=='exited'||observed.containerExitCode!==0||observed.oomKilled!==false)throw Error();
 if(!Array.isArray(copy.sourceInventory)||copy.sourceInventory.length!==3||hash(canonicalSoakClaim(copy.sourceInventory))!==receipt.sourceInventoryDigest)throw Error();
 for(const [index,input] of copy.sourceInventory.entries()){const row=object(input);if(row.name!==['airline-ops.sqlite','airline-ops.sqlite-wal','airline-ops.sqlite-shm'][index])throw Error();integer(row.bytes,2147483648);if(row.state==='present'){exact(row,['name','state','bytes','digest']);digest(row.digest);if(!row.bytes)throw Error();}else if(row.state==='absent'){exact(row,['name','state','bytes']);if(row.bytes!==0||index===0)throw Error();}else throw Error();}
 for(const side of ['before','after']){const helper=exact(receipt[side],['containerId','containerName','imageId','ownershipId','inspectionDigest','commandDigest','mounts','state','stdoutDigest']);
 if(helper.imageId!==p.imageId||helper.ownershipId!==p.ownershipId||typeof helper.containerId!=='string'||!/^[a-f0-9]{64}$/.test(helper.containerId)||helper.containerId===p.containerId)throw Error();
 for(const key of ['inspectionDigest','commandDigest','stdoutDigest'])digest(helper[key]);
 const state=exact(helper.state,['status','running','pid','exitCode','oomKilled']);if(state.status!=='exited'||state.running!==false||state.pid!==0||state.exitCode!==0||state.oomKilled!==false)throw Error();
 if(!Array.isArray(helper.mounts)||helper.mounts.length!==1)throw Error();const mount=object(helper.mounts[0]);if(mount.Type!=='volume'||mount.Name!==p.volumeName||mount.Destination!=='/data'||mount.RW!==false)throw Error();}
 if(!Array.isArray(receipt.commands)||!receipt.commands.length||receipt.commands.length>100)throw Error();for(const input of receipt.commands){const command=exact(input,['commandDigest','stdoutDigest','productionCoverageMs']);digest(command.commandDigest);digest(command.stdoutDigest);if(command.productionCoverageMs!==0)throw Error();}
 const normalizer=exact(receipt.normalizer,['version','kind','sourceInventoryDigest','normalized','foreignKeyViolations','quickCheckProblems','rawCopyUnchanged','worker','productionCoverageMs']),normalized=exact(normalizer.normalized,['name','bytes','digest']),worker=exact(normalizer.worker,['processId','exitCode','bothDrained','commandDigest']);
 if(normalizer.version!==1||normalizer.kind!=='stopped-raw-set'||normalizer.sourceInventoryDigest!==receipt.sourceInventoryDigest||normalizer.foreignKeyViolations!==0||normalizer.quickCheckProblems!==0||normalizer.rawCopyUnchanged!==true||normalizer.productionCoverageMs!==0||normalized.digest!==expected.databaseDigest||normalized.bytes!==integer(expected.databaseBytes,536870912)||worker.exitCode!==0||worker.bothDrained!==true||!integer(worker.processId))throw Error();digest(worker.commandDigest);
 return {version:1,productionCoverageMs:0 as const};
 }catch{throw new SoakProofError('effects');}
}

/** Admit original passive resource bytes through the same Docker and Darwin
 * parsers as collection. This validates structure and joins, never elapsed time. */
export async function decodeSoakResourceObservation(value:unknown,expected:{ownershipId:string;containerId:string;containerName:string;helperBinaryDigest:string;writerProcessId:number}){
 try{
  const text=canonicalSoakClaim(value);if(Buffer.byteLength(text)>8192)throw Error();
  const row=exact(JSON.parse(text),['version','kind','ownershipId','containerId','containerName','stats','hostBefore','hostAfter','helperBinaryDigest','writer','productionCoverageMs']);
  if(row.version!==1||row.kind!=='measurement-resource'||row.productionCoverageMs!==0||row.ownershipId!==expected.ownershipId||row.containerId!==expected.containerId||row.containerName!==expected.containerName||digest(row.helperBinaryDigest)!==digest(expected.helperBinaryDigest))throw Error();
  const stats=exact(row.stats,['raw','rawDigest','startedAt','receivedAt','startMonotonicNs','receivedMonotonicNs','configuredMemoryBytes']);
  if(typeof stats.raw!=='string'||hash(stats.raw)!==digest(stats.rawDigest))throw Error();
  const {decodeMeasurementDockerStats}=await import('./ltm-soak-docker-owner.ts');
  const admitted=decodeMeasurementDockerStats(stats.raw,expected.containerId,expected.containerName,integer(stats.configuredMemoryBytes));
  for(const key of ['startedAt','receivedAt'])if(typeof stats[key]!=='string'||new Date(Date.parse(stats[key] as string)).toISOString()!==stats[key])throw Error();
  if(Date.parse(String(stats.receivedAt))<Date.parse(String(stats.startedAt))||monotonic(stats.receivedMonotonicNs)<monotonic(stats.startMonotonicNs))throw Error();
  const witnesses=[row.hostBefore,row.hostAfter].map(value=>{const witness=exact(value,['raw','digest']);if(typeof witness.raw!=='string'||hash(witness.raw)!==digest(witness.digest))throw Error();return decodeDarwinHost(Buffer.from(witness.raw));});
  if(witnesses[0]!.bootRef!==witnesses[1]!.bootRef||BigInt(witnesses[1]!.continuousBeforeNs)<BigInt(witnesses[0]!.continuousBeforeNs))throw Error();
  const writer=exact(row.writer,['processId','rssBytes','observedAt','monotonicNs']);if(integer(writer.processId)!==expected.writerProcessId||!integer(writer.rssBytes)||typeof writer.observedAt!=='string'||new Date(Date.parse(writer.observedAt)).toISOString()!==writer.observedAt)throw Error();monotonic(writer.monotonicNs);
  return {containerMemoryUpperBytes:admitted.memory.upperBytes,containerMemoryLowerBytes:admitted.memory.lowerBytes,memoryBasis:admitted.memory.basis,writerRssBytes:writer.rssBytes as number,host:witnesses[1]!,hostLineDigest:digest(object(row.hostAfter).digest),productionCoverageMs:0 as const};
 }catch{throw new SoakProofError('readiness');}
}

function resourceInputDigest(path:string,cap:number,mode:number|undefined,deadline:()=>void){
 if(realpathSync(path)!==path)throw Error();const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const before=fstatSync(fd);if(!before.isFile()||before.size>cap||mode!==undefined&&(before.uid!==process.getuid?.()||(before.mode&0o777)!==mode||before.nlink!==1))throw Error();const hashed=createHash('sha256'),buffer=Buffer.alloc(65536);let offset=0;while(offset<before.size){deadline();const length=readSync(fd,buffer,0,Math.min(buffer.length,before.size-offset),offset);if(!length)throw Error();hashed.update(buffer.subarray(0,length));offset+=length;}const after=fstatSync(fd);if(before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)throw Error();return hashed.digest('hex');}finally{closeSync(fd);}
}
