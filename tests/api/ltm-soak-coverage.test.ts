import test from 'node:test';
import assert from 'node:assert/strict';
import {createSoakCoverageAccumulator} from '../../scripts/lib/ltm-soak-coverage.ts';
const policy={maxSamples:200000,maxGapMs:5000,maxDriftMs:500};
function observation(at:number){
 const id='a1e88bf6-1d30-4aa2-a8cf-f1d88ed66c3a',ns=String(BigInt(at)*1000000n),boot='sha256:'+'a'.repeat(64),time=new Date(at).toISOString();
 return {sample:{emittedAtMs:at,hostMonotonicNs:ns,vmMonotonicNs:ns,processInstanceId:id,hostBootId:boot,vmBootId:boot,hadTraffic:false},source:{kind:'native-save',processInstanceId:id,emittedAt:time,monotonicNs:ns,body:{simulationTime:time,clockState:'running',clockSpeed:1,runRef:{format:'sha256',value:'b'.repeat(64)},journalCursor:at}},host:{version:1 as const,kind:'darwin-host' as const,bootRef:boot,continuousBeforeNs:ns,awakeNs:ns,realtimeNs:ns,continuousAfterNs:ns},progress:{kind:'runtime-progress',processInstanceId:id,emittedAt:time,body:{pendingRequests:0,pendingUpgrades:0,pendingScheduler:0,pendingScanner:0,pendingNativeRuns:0},connections:{state:'tracked',open:0}},observedTraffic:false};
}
test('online accumulation counts two literal intervals and one contiguous quiet span',()=>{
 const accumulator=createSoakCoverageAccumulator(policy);for(const at of [1000,2000,3000])accumulator.append(observation(at));
 assert.deepEqual(accumulator.summary(),{samples:3,coveredMs:2000,longestQuietMs:2000,currentQuietMs:2000,targetsReached:false,productionCoverageMs:0});
});

test('malformed observations break continuity without permitting already-counted time replay',()=>{
 const accumulator=createSoakCoverageAccumulator(policy);accumulator.append(observation(1000));accumulator.append(observation(2000));const malformed=observation(3000);malformed.sample.hostMonotonicNs='unknown';assert.throws(()=>accumulator.append(malformed));assert.equal(accumulator.summary().currentQuietMs,0);assert.throws(()=>accumulator.append(observation(1000)));assert.equal(accumulator.summary().coveredMs,1000);
});

import {qualifySoakInterval,qualifySoakQuietInterval} from '../../scripts/lib/ltm-soak-result.ts';
import {summarizeSoakCoverage} from '../../scripts/lib/ltm-soak-ledger.ts';
import type {SoakCoverageObservation} from '../../scripts/lib/ltm-soak-coverage.ts';
function finalSummary(observations:SoakCoverageObservation[]){
 const service=[],quiet=[];
 for(let i=1;i<observations.length;i++){
  const previous=observations[i-1],current=observations[i];
  if(qualifySoakInterval({previous:previous.sample,current:current.sample,previousSource:previous.source,currentSource:current.source,previousHost:previous.host,currentHost:current.host,maxGapMs:policy.maxGapMs,maxDriftMs:policy.maxDriftMs})){
   const interval={startMs:previous.sample.emittedAtMs,endMs:current.sample.emittedAtMs};service.push(interval);
   if(qualifySoakQuietInterval({previous:previous.sample,current:current.sample,previousProgress:previous.progress,currentProgress:current.progress,observedTraffic:current.observedTraffic}))quiet.push(interval);
  }
 }
 const final=summarizeSoakCoverage(service,quiet,[]);return {coveredMs:final.coveredMs,longestQuietMs:final.unattendedIntervals.reduce((max,interval)=>Math.max(max,interval.endMs-interval.startMs),0)};
}
test('online and final shared qualifiers agree across gaps, traffic and changed Native facts',()=>{
 const rows=[1000,2000,3000,10000,11000,12000,13000,14000,15000,16000,17000,18000].map(observation);
 rows[2].observedTraffic=true;rows[5].source.body.clockState='paused';rows[7].source.body.journalCursor=rows[6].source.body.journalCursor;
 rows[9].source.body.simulationTime=new Date(16000+750).toISOString();
 const accumulator=createSoakCoverageAccumulator(policy);for(const item of rows)accumulator.append(item);
 const summary=accumulator.summary();assert.equal(summary.coveredMs,5000);assert.equal(summary.longestQuietMs,1000);assert.deepEqual({coveredMs:summary.coveredMs,longestQuietMs:summary.longestQuietMs},finalSummary(rows));
});
for(const replacement of ['source','host','vm'] as const)test(replacement+' replacement breaks service and quiet before earning a new span',()=>{
 const rows=[1000,2000,3000,4000].map(observation);
 for(const item of rows.slice(2)){
  if(replacement==='source'){item.sample.processInstanceId='replacement';item.source.processInstanceId='replacement';item.progress.processInstanceId='replacement';}
  if(replacement==='host'){item.sample.hostBootId='sha256:'+'c'.repeat(64);item.host.bootRef=item.sample.hostBootId;}
  if(replacement==='vm')item.sample.vmBootId='sha256:'+'d'.repeat(64);
 }
 const accumulator=createSoakCoverageAccumulator(policy);for(const item of rows)accumulator.append(item);
 assert.equal(accumulator.summary().coveredMs,2000);assert.equal(accumulator.summary().longestQuietMs,1000);assert.deepEqual({coveredMs:accumulator.summary().coveredMs,longestQuietMs:accumulator.summary().longestQuietMs},finalSummary(rows));
});
test('unknown connection tracking and pending work reset only the quiet span',()=>{
 const rows=[1000,2000,3000,4000,5000,6000].map(observation);rows[2].progress.connections.state='unavailable';rows[4].progress.body.pendingScanner=1;
 const accumulator=createSoakCoverageAccumulator(policy);for(const item of rows)accumulator.append(item);
 assert.equal(accumulator.summary().coveredMs,5000);assert.equal(accumulator.summary().longestQuietMs,1000);assert.equal(accumulator.summary().currentQuietMs,0);
});
test('frozen sample cap and immutable caller facts prevent extra or rewritten coverage',()=>{
 const accumulator=createSoakCoverageAccumulator({...policy,maxSamples:2}),first=observation(1000);accumulator.append(first);first.source.body.clockState='paused';accumulator.append(observation(2000));assert.equal(accumulator.summary().coveredMs,1000);assert.throws(()=>accumulator.append(observation(3000)));assert.equal(accumulator.summary().samples,2);assert.equal(accumulator.summary().currentQuietMs,0);
 const mutablePolicy={...policy};const bounded=createSoakCoverageAccumulator(mutablePolicy);mutablePolicy.maxGapMs=500000;bounded.append(observation(1000));bounded.append(observation(10000));assert.equal(bounded.summary().coveredMs,0);
});
test('oversized and mismatched upstream observations refuse instead of creating a bridge',()=>{
 const accumulator=createSoakCoverageAccumulator(policy);accumulator.append(observation(1000));accumulator.append(observation(2000));const oversized=observation(3000);Object.assign(oversized.source,{extra:'x'.repeat(9000)});assert.throws(()=>accumulator.append(oversized));const mismatch=observation(4000);mismatch.source.processInstanceId='other';assert.throws(()=>accumulator.append(mismatch));accumulator.append(observation(5000));assert.equal(accumulator.summary().coveredMs,1000);assert.equal(accumulator.summary().currentQuietMs,0);
});
test('72-hour service and contiguous 48-hour targets remain structural fixture accounting',()=>{
 const accumulator=createSoakCoverageAccumulator(policy);for(let elapsed=0;elapsed<=72*3600000;elapsed+=5000)accumulator.append(observation(1000+elapsed));
 assert.equal(accumulator.summary().coveredMs,259200000);assert.equal(accumulator.summary().longestQuietMs,259200000);assert.equal(accumulator.summary().targetsReached,true);assert.equal(accumulator.summary().productionCoverageMs,0);
});

test('separate quiet spans cannot substitute for a contiguous 48-hour fixture interval',()=>{
 const accumulator=createSoakCoverageAccumulator(policy);for(let elapsed=0;elapsed<=72*3600000;elapsed+=5000){const current=observation(1000+elapsed);current.observedTraffic=elapsed===36*3600000;accumulator.append(current);}
 assert.equal(accumulator.summary().coveredMs,259200000);assert.equal(accumulator.summary().longestQuietMs,129600000);assert.equal(accumulator.summary().targetsReached,false);
});
