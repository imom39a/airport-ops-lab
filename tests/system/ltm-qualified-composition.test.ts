import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,chmod,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {verifyLtmSoakCli} from '../../scripts/verify-ltm-soak.ts';
import {canonicalSoakClaim,SoakProofError} from '../../scripts/lib/ltm-soak-result.ts';
import {encodeSoakTelemetryLine} from '../../apps/service/src/runtime-telemetry-wire.ts';
import {createSoakLedger} from '../../scripts/lib/ltm-soak-ledger.ts';
const hash='a'.repeat(64);
const sha=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
// Controlled immutable file fixture, adapted from the existing completed-verifier
// short fixture. It reaches the real coverage refusal and earns zero hours.
async function sealedShortFixture(t: {after(fn:()=>Promise<void>):void},context:{sourceFingerprint:string;requirementFingerprint:string;planDigest:string},terminal=true, sampleByteCap=65536, forgedHost=false, forgedStorage=false, wrongRun=false, forgedVm=false, sealed=true) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'ltm-sealed-'))); await chmod(directory,0o700);t.after(()=>rm(directory,{recursive:true,force:true}));
  const id='a0000000-0000-4000-8000-000000000001';
  const header={version:1 as const,measurementId:id,sourceFingerprint:context.sourceFingerprint,requirementFingerprint:context.requirementFingerprint,planDigest:context.planDigest,imageId:`sha256:${hash}`,configDigest:hash,datasetDigest:hash,scopeDigest:hash,actorsDigest:hash,resourcesDigest:hash,coveragePolicyDigest:hash,maxRecordBytes:4096,maxRecords:10};
  const runHash=sha(wrongRun?'another-run':'fixture-run');
  let sequence=0;
  const row=(kind:string,body:Record<string,unknown>,seconds:number,tracked=true)=>encodeSoakTelemetryLine({schema:'ltm-runtime-telemetry',version:1,kind,body,connections:tracked?{state:'tracked',open:0}:{state:'unattached'},emittedAt:new Date(Date.UTC(2026,9,12,12,0,seconds)).toISOString(),monotonicNs:String((seconds+1)*1000000000),processInstanceId:id,sequence:++sequence});
  const output=[row('process-start',{},0,false),row('runtime-host',{state:'available',processId:123,kernelBootRef:{format:'sha256',value:hash},processUptimeNs:'1000000000'},0,false),row('connections-initialized',{},0)];
  const source1=row('native-save',{runRef:{format:'sha256',value:runHash},operationRef:{format:'sha256',value:hash},eventType:'clock.changed',journalCursor:1,simulationTime:'2026-10-12T12:00:00.000Z',clockState:'running',clockSpeed:1},0);output.push(source1);
  const progress1=row('runtime-progress',{cycleSequence:1,pendingRequests:0,pendingUpgrades:0,pendingScheduler:0,pendingScanner:0,pendingNativeRuns:0},0);output.push(progress1);
  const storage1=row('runtime-storage',{bindingState:'same',databaseState:'present',databaseBytes:100,walState:'absent',walBytes:0,shmState:'absent',shmBytes:0},0);output.push(storage1);
  const source2=row('native-save',{runRef:{format:'sha256',value:runHash},operationRef:{format:'sha256',value:hash},eventType:'clock.changed',journalCursor:2,simulationTime:'2026-10-12T12:00:01.000Z',clockState:'running',clockSpeed:1},1);output.push(source2);
  const progress2=row('runtime-progress',{cycleSequence:2,pendingRequests:0,pendingUpgrades:0,pendingScheduler:0,pendingScanner:0,pendingNativeRuns:0},1);output.push(progress2);
  const storage2=row('runtime-storage',{bindingState:'same',databaseState:'present',databaseBytes:100,walState:'absent',walBytes:0,shmState:'absent',shmBytes:0},1);output.push(storage2);
  if(terminal)output.push(row('shutdown-complete',{},2));
  const hostLines=[0,1].map(index=>Buffer.from(JSON.stringify({version:1,kind:'darwin-host',bootRef:`sha256:${hash}`,continuousBeforeNs:String((index+1)*1000000000),awakeNs:String((index+1)*1000000000),realtimeNs:String(BigInt(Date.UTC(2026,9,12,12,0,index))*1000000n),continuousAfterNs:String((index+1)*1000000000+1000)})+'\n'));
  const samples=[source1,source2].map((source,index)=>({emittedAtMs:Date.UTC(2026,9,12,12,0,index),receivedAtMs:Date.UTC(2026,9,12,12,0,index),hostMonotonicNs:String((index+1)*1000000000),vmMonotonicNs:String((index+1)*1000000000+(forgedVm?1:0)),hostBootId:forgedHost?'forged':`sha256:${hash}`,hostLineDigest:sha(hostLines[index]!),vmBootId:`sha256:${hash}`,storageLineDigest:sha(index?storage2:storage1),sourceLineDigest:sha(source),progressLineDigest:sha(index?progress2:progress1),processInstanceId:id,hadTraffic:false,hostMemoryBytes:100,containerMemoryBytes:100,storageBytes:100,databaseBytes:forgedStorage?101:100}));
  const payloads=[{name:'host.raw',role:'host',bytes:Buffer.concat(hostLines)}, {name:'database.sqlite',role:'database',bytes:Buffer.alloc(131072)}, {name:'telemetry.raw',role:'telemetry',bytes:Buffer.concat(output)},{name:'samples.json',role:'samples',bytes:Buffer.from(JSON.stringify({version:1,measurementId:id,samples}))},...['effects','baseline-effects','functional','readiness'].map(role=>({name:role+'.json',role:role==='baseline-effects'?'effects':role,bytes:Buffer.from(role==='effects'?JSON.stringify({scope:{runIds:['fixture-run']}}):'{}')}))];
  for(const payload of payloads)await writeFile(join(directory,payload.name),payload.bytes,{mode:0o600});
  const claim={version:1,header,artifacts:payloads.map(payload=>({name:payload.name,role:payload.role,bytes:payload.bytes.length,digest:sha(payload.bytes)})),hostFile:'host.raw',samplesFile:'samples.json',effectsFile:'effects.json',baselineEffectsFile:'baseline-effects.json',functionalFile:'functional.json',readinessFile:'readiness.json',policy:{maxSampleGapMs:5000,maxClockDriftMs:500,maxDeliveryLagMs:5000,maxArtifactBytes:65536,maxSampleBytes:sampleByteCap,maxDatabaseBytes:1048576,maxTotalBytes:1048576,maxArtifacts:10,maxSamples:10,maxVerificationMs:1000},provenance:'actual-production'};
  const claimDigest=sha(canonicalSoakClaim(claim)+'\n');
  const ledger=createSoakLedger(join(directory,'ledger'),header);
  const resultPath=join(directory,'result.json');
  if(sealed){const seal=ledger.append({kind:'seal',emittedAtMs:Date.UTC(2026,9,12,12),receivedAtMs:Date.UTC(2026,9,12,12),artifactDigest:claimDigest});await writeFile(resultPath,JSON.stringify({version:1,status:'completed',claim,claimDigest,seal:{sequence:seal.sequence,digest:seal.digest}}),{mode:0o600});}
  ledger.close();
  return {directory,resultPath,claim,header};
}

async function currentContext(){
 const path=resolve('docs/agents/acceptance/ltm-airlines.json'),bytes=await readFile(path),plan=JSON.parse(bytes.toString());
 const storeModule='../../scripts/lib/acceptance-store.mjs';
 const {evidenceStore}=await import(storeModule);const store=evidenceStore(process.cwd());
 return {sourceFingerprint:(await store.fingerprint(plan.sourceInputs)).fingerprint,requirementFingerprint:(await store.fingerprint(plan.requirementInputs)).fingerprint,planDigest:sha(bytes)};
}
async function bindOwnership(resultPath:string,context:{sourceFingerprint:string;requirementFingerprint:string;planDigest:string}){
 const dir=resolve(resultPath,'..'),invocationId='e518f4fc-bb4a-4e0c-a68c-46adecf3b7d1',releaseDigest=hash;
 const paths={capsule:resultPath,sidecar:join(dir,'ownership-sidecar.json'),toolTerminal:join(dir,'guardian-tool-terminal.json'),observerTerminal:join(dir,'actual-dispatcher-tool-terminal.json')};
 const put=async(path:string,value:unknown)=>{const bytes=Buffer.from(JSON.stringify(value));await writeFile(path,bytes,{mode:0o600,flag:'wx'});return sha(bytes);};
 const captureDigest=await put(join(dir,'final-census.json'),{command:['/bin/ps','-axo','pid=,pgid=,ppid=,stat='],processId:104,exitCode:0,actualWait:true,stdoutEOF:true,stderrEOF:true,admitted:true,unknown:false,parseError:null,errors:[],elapsedMs:1,bytes:28,bothEOF:true,stderr:'',leaderUnreapedAtCapture:true,spawnAdmissionClosed:true,stdout:'102 102 101 S\n104 100 101 S\n'});
 const capsuleDigest=sha(await readFile(resultPath));
 const sidecarDigest=await put(paths.sidecar,{version:1,kind:'external-reserved-soak-ownership',processOwnership:'reserved-supervisor',outerBudgetMs:433821000,invocationId,entry:'production',...context,capsuleDigest,releaseDigest,guardianStart:{guardianPid:101,reservedLeaderPid:102,reservedGroupId:102,leaderUnreaped:true},workerTerminal:{processId:102,exitCode:0,signal:null,bothEOF:true,actualWait:true},nodeTerminal:{processId:103,exitCode:0,signal:null,bothEOF:true,stdoutEOF:true,stderrEOF:true,actualWait:true,argvDigest:hash},finalCensus:{leaderUnreaped:true,spawnAdmissionClosed:true,unknown:false,unexpectedMembers:[],nativeCaptureComplete:true,captureDigest}});
 const toolTerminalDigest=await put(paths.toolTerminal,{version:1,kind:'independent-guardian-tool-terminal',invocationId,sidecarDigest,releaseDigest,processId:101,observerProcessId:100,exitCode:0,signal:null,bothEOF:true,actualWait:true,forced:false,unknown:false});
 const observerTerminalDigest=await put(paths.observerTerminal,{version:1,kind:'independent-dispatcher-tool-terminal',invocationId,processId:100,exitCode:0,signal:null,bothEOF:true,actualWait:true,forced:false,unknown:false,ownerBudgetMs:433821000,elapsedMs:1000,guardianToolTerminalDigest:toolTerminalDigest,releaseDigest});
 const binding=join(dir,'binding.json');await put(binding,{paths,expected:{invocationId,entry:'production',...context,capsuleDigest,sidecarDigest,toolTerminalDigest,observerTerminalDigest,releaseDigest}});return binding;
}
for(const field of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)test(`qualified CLI composition rejects mixed ownership ${field} for the same capsule`,async t=>{
 const context=await currentContext(),fixture=await sealedShortFixture(t,context);
 const binding=await bindOwnership(fixture.resultPath,{...context,[field]:'f'.repeat(64)});
 await assert.rejects(verifyLtmSoakCli(['--qualified-binding',binding]),/Qualified ownership context refused/);
});
test('matched qualified CLI composition still runs the real semantic coverage verifier',async t=>{
 const context=await currentContext(),fixture=await sealedShortFixture(t,context),binding=await bindOwnership(fixture.resultPath,context);
 await assert.rejects(verifyLtmSoakCli(['--qualified-binding',binding]),error=>error instanceof SoakProofError&&error.reason==='coverage');
});
