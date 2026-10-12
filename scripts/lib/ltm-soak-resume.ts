import {createHash} from 'node:crypto';
import {constants,closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {canonicalSoakClaim} from './ltm-soak-result.ts';
import {inspectSoakLedger,openSoakLedger,type SoakLedgerHeader,type SoakLedgerAnchor,type SoakLedgerUnpublishedFile} from './ltm-soak-ledger.ts';
import {decodeDarwinHost} from './ltm-soak-host.ts';
import {sampleDarwinHostProbe,type DarwinHostPins} from './ltm-soak-host-owner.ts';
import {type createMeasurementDockerOwner,type MeasurementDockerReceipt} from './ltm-soak-docker-owner.ts';
type Owner=ReturnType<typeof createMeasurementDockerOwner>;
const hash=(bytes:string|Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const refuse=():never=>{throw Error('FRESH_OWNED_ATTEMPT_REQUIRED_AFTER_ACTUAL_WRITER_AND_SOURCE_TERMINAL');};
function privateBytes(path:string,cap=65536){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const before=fstatSync(fd);if(!before.isFile()||before.uid!==process.getuid?.()||before.nlink!==1||(before.mode&0o777)!==0o600||before.size>cap)return refuse();
 const bytes=Buffer.alloc(before.size+1);let length=0;while(length<bytes.length){const n=readSync(fd,bytes,length,bytes.length-length,length);if(!n)break;length+=n;}
 const after=fstatSync(fd);if(length!==before.size||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)return refuse();return bytes.subarray(0,length);
 }finally{closeSync(fd);}
}
function pinnedExecutable(path:string,expected:string,cap:number){
 if(realpathSync(path)!==path)return refuse();const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const before=fstatSync(fd);if(!before.isFile()||before.size>cap)return refuse();const digest=createHash('sha256'),buffer=Buffer.alloc(65536);let offset=0;
 while(offset<before.size){const n=readSync(fd,buffer,0,Math.min(buffer.length,before.size-offset),offset);if(!n)return refuse();digest.update(buffer.subarray(0,n));offset+=n;}
 const after=fstatSync(fd);if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||digest.digest('hex')!==expected)return refuse();
 }finally{closeSync(fd);}
}
function object(bytes:Buffer){const value=JSON.parse(bytes.toString('utf8'));if(!value||typeof value!=='object'||Array.isArray(value)||canonicalSoakClaim(value)+'\n'!==bytes.toString('utf8'))return refuse();return value as Record<string,unknown>;}
/** Reads actual supervisor publications. EOF alone and PID absence grant no authority. */
export function readOwnedSoakWriterProof(startPath:string,terminalPath:string,bindings:Pick<SoakLedgerHeader,'sourceFingerprint'|'requirementFingerprint'|'planDigest'>){
 const startBytes=privateBytes(startPath),terminalBytes=privateBytes(terminalPath),start=object(startBytes),terminal=object(terminalBytes);
 if(start.version!==1||terminal.version!==1||!Number.isSafeInteger(start.processId)||Number(start.processId)<=0||typeof start.ownershipId!=='string'||!/^[a-f0-9-]{36}$/.test(start.ownershipId)||terminal.processId!==start.processId||terminal.ownershipId!==start.ownershipId||terminal.startDigest!==hash(startBytes)||terminal.closed!==true||terminal.exitCode!==0||terminal.signal!==null||terminal.bothDrained!==true||terminal.executableUnchanged!==true||terminal.unexpectedOutput!==false||terminal.observerRefused!==false||terminal.timedOut!==false||terminal.productionCoverageMs!==0)return refuse();
 for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(start[key]!==bindings[key])return refuse();
 for(const key of ['commandDigest','executableSha256','environmentDigest'])if(typeof start[key]!=='string'||!/^[a-f0-9]{64}$/.test(String(start[key]))||terminal[key]!==start[key])return refuse();
 return {start,terminal,startDigest:hash(startBytes),terminalDigest:hash(terminalBytes)};
}
export interface SoakResumeCheckpoint {
 version:1;previousPreparedDigest:string;previousHostObservation:{raw:string;digest:string};
 writerStartDigest:string;writerTerminalDigest:string;
 sourceTerminal:Awaited<ReturnType<Owner['finish']>>;
 prefix:SoakLedgerAnchor;unfinished:SoakLedgerUnpublishedFile[];
}
export interface OwnedSoakResumeInput {
 directory:string;header:SoakLedgerHeader;prefix:SoakLedgerAnchor;unfinished:SoakLedgerUnpublishedFile[];
 previousPrepared:MeasurementDockerReceipt;writerStartPath:string;writerTerminalPath:string;checkpointPath:string;
 owner:Owner;hostPins:DarwinHostPins;
}
/** Graceful-only admission. The outer coordinator publishes the checkpoint after
 * actual writer/source terminal and lock release, then appends one interrupted
 * record binding it. No crash lock is reclaimed, no source starts, and no gap
 * or unsealed segment earns coverage. Lost attempts remain immutable history. */
export async function resumeOwnedSoakAttempt(input:OwnedSoakResumeInput){
 const {directory,header}=input;
 const before=lstatSync(directory);if(realpathSync(directory)!==directory||!before.isDirectory()||before.uid!==process.getuid?.()||(before.mode&0o777)!==0o700)return refuse();
 for(const path of [input.writerStartPath,input.writerTerminalPath,input.checkpointPath])if(dirname(path)!==directory||realpathSync(path)!==path)return refuse();
 const writer=readOwnedSoakWriterProof(input.writerStartPath,input.writerTerminalPath,header);
 pinnedExecutable(realpathSync(process.execPath),String(writer.start.executableSha256),512*1024*1024);
 pinnedExecutable(input.hostPins.sourcePath,input.hostPins.sourceSha256,65536);
 pinnedExecutable(input.hostPins.compilerPath,input.hostPins.compilerSha256,512*1024*1024);
 const checkpointBytes=privateBytes(input.checkpointPath),row=object(checkpointBytes);
 const keys=['version','previousPreparedDigest','previousHostObservation','writerStartDigest','writerTerminalDigest','sourceTerminal','prefix','unfinished'];
 if(Object.keys(row).sort().join(',')!==keys.sort().join(',')||row.version!==1)return refuse();
 const checkpoint=row as unknown as SoakResumeCheckpoint;
 if(checkpoint.previousPreparedDigest!==hash(canonicalSoakClaim(input.previousPrepared)+'\n')||checkpoint.writerStartDigest!==writer.startDigest||checkpoint.writerTerminalDigest!==writer.terminalDigest||!Array.isArray(checkpoint.unfinished)||checkpoint.unfinished.length||!Array.isArray(input.unfinished)||input.unfinished.length)return refuse();
 const saved=inspectSoakLedger(join(directory,'ledger'),header,input.prefix,input.unfinished),boundary=saved.records.at(-1);
 if(saved.state!=='interrupted'||saved.records.length!==input.prefix.sequence||!boundary||boundary.kind!=='interrupted'||boundary.artifactDigest!==hash(checkpointBytes)||boundary.sequence!==checkpoint.prefix.sequence+1||boundary.previousDigest!==checkpoint.prefix.digest)return refuse();
 inspectSoakLedger(join(directory,'ledger'),header,checkpoint.prefix,checkpoint.unfinished);
 const prepared=input.previousPrepared;
 for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(prepared[key]!==header[key])return refuse();
 if(prepared.imageId!==header.imageId||prepared.configurationHash!==header.configDigest)return refuse();
 const previousHost=checkpoint.previousHostObservation;
 if(!previousHost||typeof previousHost.raw!=='string'||previousHost.digest!==hash(previousHost.raw))return refuse();
 const prior=decodeDarwinHost(Buffer.from(previousHost.raw));
 const priorAtMs=Number(BigInt(prior.realtimeNs)/1000000n);
 if(priorAtMs<Number(writer.start.startedAtMs)||priorAtMs>Number(writer.terminal.observedAtMs))return refuse();
 const current=sampleDarwinHostProbe(input.hostPins);
 if(current.observation.bootRef!==prior.bootRef||BigInt(current.observation.continuousBeforeNs)<BigInt(prior.continuousAfterNs))return refuse();
 const original=checkpoint.sourceTerminal;
 if(!original||original.state!=='exited'||original.containerExitCode!==0||original.oomKilled!==false||original.transportComplete!==true||!Number.isSafeInteger(original.transportProcessId)||original.transportProcessId<=0||!/^[a-f0-9]{64}$/.test(original.commandDigest)||!/^[a-f0-9]{64}$/.test(original.shutdownCompleteDigest))return refuse();
 for(const key of Object.keys(prepared) as (keyof MeasurementDockerReceipt)[])if(canonicalSoakClaim(original[key])!==canonicalSoakClaim(prepared[key]))return refuse();
 await input.owner.recover(prepared);
 const terminal=await input.owner.terminalReceipt();
 for(const key of [...Object.keys(prepared),'state','containerExitCode','oomKilled','startedAt','finishedAt','terminalInspectionDigest'] as (keyof typeof terminal)[])if(canonicalSoakClaim(terminal[key])!==canonicalSoakClaim(original[key as keyof typeof original]))return refuse();
 const after=lstatSync(directory);if(after.dev!==before.dev||after.ino!==before.ino||hash(privateBytes(input.checkpointPath))!==hash(checkpointBytes))return refuse();
 readOwnedSoakWriterProof(input.writerStartPath,input.writerTerminalPath,header);
 // openSoakLedger refuses every unknown lock, including dead PID claims.
 const ledger=openSoakLedger(join(directory,'ledger'),header,input.prefix,input.unfinished);
 return {ledger,terminal,host:current,productionCoverageMs:0 as const};
}
