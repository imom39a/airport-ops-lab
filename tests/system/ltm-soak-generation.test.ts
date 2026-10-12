import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalSoakClaim,reconcileSoakGenerationLineage} from '../../scripts/lib/ltm-soak-result.ts';
const sha=(value:string)=>createHash('sha256').update(value).digest('hex'),run=sha('actual-pilot-run'),fixed=sha('immutable');
function inventory(count:number){const manifest={runDigest:run,manifestDigest:fixed,configurationDigest:fixed,initialStateDigest:fixed,admissionCount:count};const prefix=createHash('sha256').update(canonicalSoakClaim({runDigest:run,manifestDigest:fixed,configurationDigest:fixed,initialStateDigest:fixed}));const admissions=Array.from({length:count},(_,index)=>{const row={runDigest:run,namespace:2+index*5,generationCursor:index+1,scheduleKeyDigest:sha('schedule'+index),flightIdDigest:sha('flight'+index),originDate:'2026-10-12',slotDigest:fixed,admissionDigest:sha('admission'+index),workDigest:sha('work'+index)};prefix.update(canonicalSoakClaim(row));return {...row,prefixDigest:prefix.copy().digest('hex')};});const body={version:1,selectedRunDigest:run,selectedClock:{state:'paused',speed:1,simulationTime:'2026-10-12T12:00:00.000Z',journalCursor:1039},manifests:[manifest],admissions};return {...body,inventoryDigest:sha(canonicalSoakClaim(body))};}
function commit(){return {kind:'generation-admission',body:{runRef:{format:'sha256',value:run},generationCursor:2,namespace:7,scheduleDigest:sha('schedule1'),flightRef:{format:'sha256',value:sha('flight1')}}};}
test('bounded generation lineage derives C from validated census rather than namespace maximum',()=>{const result=reconcileSoakGenerationLineage(inventory(1),inventory(2),[commit()]);assert.equal(result.baselineAdmissions,1);assert.equal(result.finalAdmissions,2);assert.equal(result.newlyCapturedAdmissions,1);assert.equal(result.selectedRunDigest,run);assert.equal(result.productionCoverageMs,0);});
test('a missing or duplicate committed admission cannot be explained away as a later row',()=>{assert.throws(()=>reconcileSoakGenerationLineage(inventory(1),inventory(2),[]));assert.throws(()=>reconcileSoakGenerationLineage(inventory(1),inventory(2),[commit(),commit()]));});
test('selected-run retarget and changed retained prefixes refuse lineage',()=>{const retarget=inventory(2);retarget.selectedRunDigest=sha('other');assert.throws(()=>reconcileSoakGenerationLineage(inventory(1),retarget,[commit()]));const changed=inventory(2);changed.admissions[0]!.workDigest=sha('changed');assert.throws(()=>reconcileSoakGenerationLineage(inventory(1),changed,[commit()]));const wrong=commit();wrong.body.generationCursor=7;assert.throws(()=>reconcileSoakGenerationLineage(inventory(1),inventory(2),[wrong]));});

test('stopped final selected clock joins the last original Native commit',async()=>{
 const {reconcileSoakFinalClock}=await import('../../scripts/lib/ltm-soak-result.ts');
 const clock=inventory(2).selectedClock;
 const original={kind:'native-save',body:{runRef:{format:'sha256',value:run},clockState:clock.state,clockSpeed:clock.speed,simulationTime:clock.simulationTime,journalCursor:clock.journalCursor}};
 assert.equal(reconcileSoakFinalClock(run,clock,original).productionCoverageMs,0);
 for(const change of [{journalCursor:1038},{clockState:'running'},{simulationTime:'2026-10-12T12:00:01.000Z'}])assert.throws(()=>reconcileSoakFinalClock(run,clock,{...original,body:{...original.body,...change}}));
 assert.throws(()=>reconcileSoakFinalClock(run,clock,undefined));
});
