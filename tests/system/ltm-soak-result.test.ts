import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, realpath, chmod, writeFile, readdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {verifyCompletedSoak, canonicalSoakClaim, SoakProofError} from '../../scripts/lib/ltm-soak-result.ts';
const hash = 'a'.repeat(64);
test('readonly completed verifier refuses a supplied elapsed-hours assertion and changes no file', async t => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'ltm-result-'))); await chmod(directory, 0o700);
  t.after(() => rm(directory, {recursive:true, force:true}));
  const result = join(directory, 'result.json');
  const bytes = JSON.stringify({version:1,status:'completed',hours:72,unattendedHours:48,duplicateEffects:0});
  await writeFile(result, bytes, {mode:0o600});
  await assert.rejects(verifyCompletedSoak(result, {sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash}), /Completed soak proof refused/);
  assert.deepEqual(await readdir(directory), ['result.json']); assert.equal((await readFile(result)).toString(), bytes);
});

import {createHash} from 'node:crypto';
import {encodeSoakTelemetryLine} from '../../apps/service/src/runtime-telemetry-wire.ts';
import {createSoakLedger} from '../../scripts/lib/ltm-soak-ledger.ts';
const sha = (value: string|Uint8Array) => createHash('sha256').update(value).digest('hex');
async function sealedShortFixture(t: {after(fn:()=>Promise<void>):void},terminal=true, sampleByteCap=65536, forgedHost=false, forgedStorage=false, wrongRun=false, forgedVm=false, sealed=true) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'ltm-sealed-'))); await chmod(directory,0o700);t.after(()=>rm(directory,{recursive:true,force:true}));
  const id='a0000000-0000-4000-8000-000000000001';
  const header={version:1 as const,measurementId:id,sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash,imageId:`sha256:${hash}`,configDigest:hash,datasetDigest:hash,scopeDigest:hash,actorsDigest:hash,resourcesDigest:hash,coveragePolicyDigest:hash,maxRecordBytes:4096,maxRecords:10};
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
test('an intact sealed short fixture still earns zero production acceptance',async t=>{
  const fixture=await sealedShortFixture(t);
  const before=await readFile(fixture.resultPath);
  await assert.rejects(verifyCompletedSoak(fixture.resultPath,{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash}),error=>error instanceof SoakProofError&&error.reason==='coverage');
  assert.deepEqual(await readFile(fixture.resultPath),before);
});
test('changing a sealed claim or original artifact cannot be repaired by readonly verification',async t=>{
  const fixture=await sealedShortFixture(t);await writeFile(join(fixture.directory,'telemetry.raw'),'secret invalid stdout',{mode:0o600});
  await assert.rejects(verifyCompletedSoak(fixture.resultPath,{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash}),error=>error instanceof SoakProofError&&error.reason==='artifacts');
});

test('source exhaustion without actual producer shutdown completion cannot prove a completed segment',async t=>{
 const fixture=await sealedShortFixture(t,false);
 await assert.rejects(verifyCompletedSoak(fixture.resultPath,{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash}),error=>error instanceof SoakProofError&&error.reason==='telemetry');
});

test('sample artifact exhaustion refuses before parsing or earning coverage',async t=>{
 const fixture=await sealedShortFixture(t,true,1);
 await assert.rejects(verifyCompletedSoak(fixture.resultPath,{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash}),error=>error instanceof SoakProofError&&error.reason==='artifacts');
});

test('a sample supplied host clock or boot assertion cannot replace the original passive witness',async t=>{
 const fixture=await sealedShortFixture(t,true,65536,true);
 await assert.rejects(verifyCompletedSoak(fixture.resultPath,{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash}),error=>error instanceof SoakProofError&&error.reason==='telemetry');
});

test('sample database size cannot override actual native authority file metadata',async t=>{
 const fixture=await sealedShortFixture(t,true,65536,false,true);
 await assert.rejects(verifyCompletedSoak(fixture.resultPath,{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash}),error=>error instanceof SoakProofError&&error.reason==='telemetry');
});

test('captured source clock from a different run cannot prove the audited pilot scope',async t=>{
 const fixture=await sealedShortFixture(t,true,65536,false,false,true);
 await assert.rejects(verifyCompletedSoak(fixture.resultPath,{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash}),error=>error instanceof SoakProofError&&error.reason==='telemetry');
});

test('sample VM clock must be the actual admitted source monotonic value',async t=>{
 const fixture=await sealedShortFixture(t,true,65536,false,false,false,true);
 await assert.rejects(verifyCompletedSoak(fixture.resultPath,{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash}),error=>error instanceof SoakProofError&&error.reason==='telemetry');
});

test('semantic refusal before sealing writes no final seal or result to a fresh actual ledger',async t=>{
 const fixture=await sealedShortFixture(t,true,65536,false,false,false,false,false);
 const {openSoakLedger,inspectSoakLedger}=await import('../../scripts/lib/ltm-soak-ledger.ts');
 const {sealCompletedSoakAttempt}=await import('../../scripts/lib/ltm-soak-attempt.ts');
 const ledger=openSoakLedger(join(fixture.directory,'ledger'),fixture.header);
 try {
  await assert.rejects(sealCompletedSoakAttempt({directory:fixture.directory,claim:fixture.claim,expected:{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},ledger,prefix:{sequence:0,digest:inspectSoakLedger(join(fixture.directory,'ledger'),fixture.header).headerDigest},unfinished:[]}),error=>error instanceof SoakProofError&&error.reason==='coverage');
  assert.equal((await readdir(fixture.directory)).includes('result.json'),false);
  assert.equal(inspectSoakLedger(join(fixture.directory,'ledger'),fixture.header).state,'prepared');
 }finally{ledger.close();}
});

test('preseal qualification refuses a missing externally retained ledger anchor',async t=>{
 const fixture=await sealedShortFixture(t,true,65536,false,false,false,false,false);
 const {openSoakLedger}=await import('../../scripts/lib/ltm-soak-ledger.ts');
 const {sealCompletedSoakAttempt}=await import('../../scripts/lib/ltm-soak-attempt.ts');
 const ledger=openSoakLedger(join(fixture.directory,'ledger'),fixture.header);
 try {await assert.rejects(sealCompletedSoakAttempt({directory:fixture.directory,claim:fixture.claim,expected:{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},ledger}),error=>error instanceof SoakProofError&&error.reason==='ancestry');}
 finally{ledger.close();}
});

test('preseal qualification refuses an unanchored discovered durable suffix',async t=>{
 const fixture=await sealedShortFixture(t,true,65536,false,false,false,false,false);
 const {openSoakLedger,inspectSoakLedger}=await import('../../scripts/lib/ltm-soak-ledger.ts');
 const {sealCompletedSoakAttempt}=await import('../../scripts/lib/ltm-soak-attempt.ts');
 const ledger=openSoakLedger(join(fixture.directory,'ledger'),fixture.header);
 const prefix={sequence:0,digest:inspectSoakLedger(join(fixture.directory,'ledger'),fixture.header).headerDigest};
 ledger.append({kind:'observation',emittedAtMs:1,receivedAtMs:1,artifactDigest:hash});
 try {await assert.rejects(sealCompletedSoakAttempt({directory:fixture.directory,claim:fixture.claim,expected:{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},ledger,prefix,unfinished:[]}),error=>error instanceof SoakProofError&&error.reason==='ancestry');}
 finally{ledger.close();}
});
test('resource admission joins exact raw stats and actual host bytes; supplied memory is insufficient',async()=>{
 const {decodeSoakResourceObservation}=await import('../../scripts/lib/ltm-soak-result.ts');
 const cid='c'.repeat(64),name='owned-source',ownershipId='12345678-1234-4234-8234-123456789abc',binary='b'.repeat(64);
 const raw=JSON.stringify({BlockIO:'0B / 0B',CPUPerc:'1%',Container:cid,ID:cid,MemPerc:'1%',MemUsage:'10MiB / 512MiB',Name:name,NetIO:'0B / 0B',PIDs:'2'})+'\n';
 const host=JSON.stringify({version:1,kind:'darwin-host',bootRef:'sha256:'+'a'.repeat(64),continuousBeforeNs:'10000000000',awakeNs:'9000000000',realtimeNs:'1000000000000000000',continuousAfterNs:'10000001000'})+'\n';
 const sha=(bytes:string)=>createHash('sha256').update(bytes).digest('hex');
 const frame={version:1,kind:'measurement-resource',ownershipId,containerId:cid,containerName:name,stats:{raw,rawDigest:sha(raw),startedAt:'2026-10-12T00:00:00.000Z',receivedAt:'2026-10-12T00:00:00.001Z',startMonotonicNs:'1',receivedMonotonicNs:'2',configuredMemoryBytes:536870912},hostBefore:{raw:host,digest:sha(host)},hostAfter:{raw:host,digest:sha(host)},helperBinaryDigest:binary,writer:{processId:123,rssBytes:1048576,observedAt:'2026-10-12T00:00:00.001Z',monotonicNs:'3'},productionCoverageMs:0};
 const expected={ownershipId,containerId:cid,containerName:name,helperBinaryDigest:binary,writerProcessId:123};
 const admitted=await decodeSoakResourceObservation(frame,expected);assert.equal(admitted.productionCoverageMs,0);assert.equal(admitted.writerRssBytes,1048576);assert.equal(admitted.memoryBasis,'docker-cli-cache-subtracted-rounded');assert.ok(admitted.containerMemoryUpperBytes>=10*1048576);
 await assert.rejects(decodeSoakResourceObservation({...frame,hostAfter:{raw:host,digest:'0'.repeat(64)}},expected));
 await assert.rejects(decodeSoakResourceObservation(frame,{...expected,writerProcessId:124}));
 await assert.rejects(decodeSoakResourceObservation({...frame,stats:{...frame.stats,rawDigest:'0'.repeat(64)}},expected));
});

test('online interval predicate is shared and excludes host suspension and source stalls',async()=>{
 const {qualifySoakInterval}=await import('../../scripts/lib/ltm-soak-result.ts');
 const sample=(second:number)=>({emittedAtMs:second*1000,receivedAtMs:second*1000,hostMonotonicNs:String(second*1e9),vmMonotonicNs:String(second*1e9),hostBootId:'sha256:'+hash,vmBootId:'sha256:'+hash,processInstanceId:'same'});
 const source=(second:number)=>({monotonicNs:String(second*1e9),body:{simulationTime:new Date(second*1000).toISOString(),clockState:'running',clockSpeed:1,runRef:{format:'sha256',value:hash},journalCursor:second}});
 const host=(second:number)=>({version:1 as const,kind:'darwin-host' as const,bootRef:'sha256:'+hash,continuousBeforeNs:String(second*1e9),continuousAfterNs:String(second*1e9+1000),awakeNs:String(second*1e9),realtimeNs:String(second*1e9)});
 const input={previous:sample(1),current:sample(4),previousSource:source(1),currentSource:source(4),previousHost:host(1),currentHost:host(4),maxGapMs:5000,maxDriftMs:500};
 assert.equal(qualifySoakInterval(input),true);
 assert.equal(qualifySoakInterval({...input,currentHost:{...host(4),awakeNs:String(2e9)}}),false);
 assert.equal(qualifySoakInterval({...input,currentSource:{...source(4),body:{...source(4).body,journalCursor:1}}}),false);
 assert.equal(qualifySoakInterval({...input,current:{...sample(4),processInstanceId:'restarted'}}),false);
});

test('shared quiet predicate requires both pending endpoints and actual traffic absence',async()=>{
 const {qualifySoakQuietInterval}=await import('../../scripts/lib/ltm-soak-result.ts');
 const progress={body:{pendingRequests:0,pendingUpgrades:0,pendingScheduler:0,pendingScanner:0,pendingNativeRuns:0},connections:{state:'tracked',open:0}};
 const input={previousProgress:progress,currentProgress:progress,previous:{hadTraffic:false},current:{hadTraffic:false},observedTraffic:false};
 assert.equal(qualifySoakQuietInterval(input),true);
 assert.equal(qualifySoakQuietInterval({...input,currentProgress:{...progress,body:{...progress.body,pendingNativeRuns:1}}}),false);
 assert.equal(qualifySoakQuietInterval({...input,observedTraffic:true}),false);
 assert.equal(qualifySoakQuietInterval({...input,previous:{hadTraffic:true}}),false);
 assert.equal(qualifySoakQuietInterval({...input,previousProgress:{...progress,connections:{state:'unavailable'}}}),false);
});

// Protocol refusal stays selfcontained. Real schema2/4/5 audit compatibility is
// exercised by the sanctioned sealed baseline fixture, not an hours specimen.
test('effect claim transport refuses missing or unsupported markers, versions and metadata',async()=>{
 const {encodeSoakEffectClaim,decodeSoakEffectClaim}=await import('../../scripts/lib/ltm-soak-result.ts');
 const input={physicalFormat:5 as const,databasePath:'/unused/sealed.sqlite',databaseDigest:hash,
  scope:{tenantId:'tenant',workspaceId:'workspace',environmentId:'environment',runIds:['run'],provisioningKey:'fixture',provisioningDigest:hash,carrier:'LTM' as const,actors:[{actorId:'observer',role:'observer' as const}]},
  plannedEffects:{version:1 as const,originals:[],setup:[]},limits:{maxDatabaseBytes:1048576,maxTables:100,maxRowsPerTable:100,maxTotalRows:1000,maxCellBytes:65536,maxDecodedRecordBytes:65536,maxDecodedTotalBytes:1048576,maxRunIds:8,maxDurationMs:1000}};
 const claim=encodeSoakEffectClaim('sealed.sqlite',input),{physicalFormat:ignored,...missing}=claim;
 for(const value of [undefined,null,3,8,'5']){
  assert.throws(()=>encodeSoakEffectClaim('sealed.sqlite',JSON.parse(JSON.stringify({...input,physicalFormat:value}))));
  await assert.rejects(decodeSoakEffectClaim('/private',{...claim,physicalFormat:value}));
 }
 for(const invalid of [missing,{...claim,version:1},{...claim,version:3},{...claim,version:'2'},{...claim,unexpected:true},{...claim,databaseFile:'../authority.sqlite'},{...claim,databaseDigest:'unbound'}])await assert.rejects(decodeSoakEffectClaim('/private',invalid));
});


test('completion claim admission freezes every audit ceiling and preserves stricter positive limits',async()=>{
 const {encodeSoakEffectClaim,decodeSoakEffectClaim}=await import('../../scripts/lib/ltm-soak-result.ts');
 const {LTM_SOAK_EFFECT_AUDIT_LIMITS:ceilings}=await import('../../scripts/lib/ltm-soak-effects.ts');
 const input={physicalFormat:5 as const,databasePath:'/unused/sealed.sqlite',databaseDigest:hash,
  scope:{tenantId:'tenant',workspaceId:'workspace',environmentId:'environment',runIds:['run'],provisioningKey:'fixture',provisioningDigest:hash,carrier:'LTM' as const,actors:[{actorId:'observer',role:'observer' as const}]},
  plannedEffects:{version:1 as const,originals:[],setup:[]},limits:{...ceilings}};
 const claim=encodeSoakEffectClaim('sealed.sqlite',input);
 const admit=(limits:unknown)=>decodeSoakEffectClaim('/private',{...claim,limits});
 assert.deepEqual((await admit(claim.limits)).limits,ceilings);
 const stricter=Object.fromEntries(Object.entries(ceilings).map(([key,value])=>[key,value-1]));
 assert.deepEqual((await admit(stricter)).limits,stricter);
 for(const key of Object.keys(ceilings) as (keyof typeof ceilings)[]){
  const { [key]:ignored,...missing}=claim.limits;
  await assert.rejects(admit(missing),{message:'Effect claim audit limits refused'});
  for(const value of [ceilings[key]+1,0,-1,1.5,'1',null,undefined,Number.NaN,Number.POSITIVE_INFINITY]){
   await assert.rejects(admit({...claim.limits,[key]:value}),{message:'Effect claim audit limits refused'});
  }
  assert.equal((await admit({...claim.limits,[key]:1})).limits[key],1);
 }
 for(const invalid of [null,[],{},'limits',{...claim.limits,unexpected:1}])await assert.rejects(admit(invalid),{message:'Effect claim audit limits refused'});
 const supplied={...claim.limits},decoded=await admit(supplied);supplied.maxDatabaseBytes++;
 assert.notStrictEqual(decoded.limits,supplied);assert.equal(decoded.limits.maxDatabaseBytes,ceilings.maxDatabaseBytes);
 const {physicalFormat:ignored,...legacy}=claim;
 await assert.rejects(decodeSoakEffectClaim('/private',{...legacy,version:1,limits:{...claim.limits,maxTables:ceilings.maxTables+1}}),{message:'Effect claim audit limits refused'});
 // The decoder preserves a stricter duration; completion's existing immediate
 // monotonic remaining-budget clamp still runs before each actual audit call.
 assert.equal((await admit({...claim.limits,maxDurationMs:1})).limits.maxDurationMs,1);
});

test('format6 effect claim carries explicit authority through version3 JSON completion',async()=>{
 const {encodeSoakEffectClaim,decodeSoakEffectClaim}=await import('../../scripts/lib/ltm-soak-result.ts');
 const input={physicalFormat:6 as const,databasePath:'/unused/sealed.sqlite',databaseDigest:hash,scope:{tenantId:'tenant',workspaceId:'workspace',environmentId:'environment',runIds:['run'],provisioningKey:'fixture',provisioningDigest:hash,carrier:'LTM' as const,actors:[{actorId:'observer',role:'observer' as const}]},plannedEffects:{version:1 as const,originals:[],setup:[]},limits:{maxDatabaseBytes:1048576,maxTables:100,maxRowsPerTable:100,maxTotalRows:1000,maxCellBytes:65536,maxDecodedRecordBytes:65536,maxDecodedTotalBytes:1048576,maxRunIds:8,maxDurationMs:1000}};
 const claim=encodeSoakEffectClaim('sealed.sqlite',input);assert.equal(claim.version,3);assert.equal(claim.physicalFormat,6);
 const decoded=await decodeSoakEffectClaim('/private',JSON.parse(JSON.stringify(claim)));assert.equal(decoded.physicalFormat,6);assert.deepEqual(decoded.limits,input.limits);
 for(const wrong of [{...claim,version:2},{...claim,version:1},{...claim,physicalFormat:5},{...claim,physicalFormat:undefined},{...claim,extra:true}])await assert.rejects(decodeSoakEffectClaim('/private',wrong));
});

test('format7 effect claim requires explicit version4 and does not reinterpret historical version3',async()=>{
 const {encodeSoakEffectClaim,decodeSoakEffectClaim}=await import('../../scripts/lib/ltm-soak-result.ts');
 const input={physicalFormat:7 as const,databasePath:'/unused/sealed.sqlite',databaseDigest:hash,scope:{tenantId:'tenant',workspaceId:'workspace',environmentId:'environment',runIds:['run'],provisioningKey:'fixture',provisioningDigest:hash,carrier:'LTM' as const,actors:[{actorId:'observer',role:'observer' as const}]},plannedEffects:{version:1 as const,originals:[],setup:[]},limits:{maxDatabaseBytes:1048576,maxTables:100,maxRowsPerTable:100,maxTotalRows:1000,maxCellBytes:65536,maxDecodedRecordBytes:65536,maxDecodedTotalBytes:1048576,maxRunIds:8,maxDurationMs:1000}};
 const claim=encodeSoakEffectClaim('sealed.sqlite',input);assert.equal(claim.version,4);assert.equal(claim.physicalFormat,7);
 const decoded=await decodeSoakEffectClaim('/private',JSON.parse(JSON.stringify(claim)));assert.equal(decoded.physicalFormat,7);assert.deepEqual(decoded.limits,input.limits);
 for(const wrong of [{...claim,version:3},{...claim,version:2},{...claim,version:1},{...claim,physicalFormat:6},{...claim,physicalFormat:undefined},{...claim,extra:true}])await assert.rejects(decodeSoakEffectClaim('/private',wrong));
 const historical=encodeSoakEffectClaim('sealed6.sqlite',{...input,physicalFormat:6});assert.equal(historical.version,3);assert.equal(historical.physicalFormat,6);assert.equal((await decodeSoakEffectClaim('/private',historical)).physicalFormat,6);
});
