import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commandEnvelopeSchema,type Fixture,type OperationalState} from '@airline/contracts';
import {createInitialState,transition,prepareStoredTransition,type TransitionContext} from '../src/index.js';
const fixture:Fixture=JSON.parse(readFileSync(new URL('../../../docs/specifications/fixtures/domestic-departure-v1.json',import.meta.url),'utf8'));
function setup(){const state=createInitialState(fixture,{runId:'owned-transition-run',preset:'normal'});state.workstations.push({id:'lobby',mode:'lobby',station:'JFK',deviceIds:['lobby-pass-1','lobby-tag-1']});for(const d of state.devices)if(d.type!=='reader')d.workstationId='lobby';return state;}
function context(state:OperationalState):TransitionContext{return {runId:state.runId,actorId:'employee-1',role:'facilitator',actorKind:'employee',workstationId:'lobby',simulationTime:'2026-10-04T17:15:00Z',wallTime:'2026-10-04T16:00:00Z'};}
function faultCommand(state:OperationalState){return commandEnvelopeSchema.parse({command:'failNextOutput',operationId:'00000000-0000-4000-8000-000000000001',workstationId:'lobby',expected:{},payload:{deviceId:state.devices.find(d=>d.type!=='reader')!.id}});}

test('public malformed and agent early outcomes retain exact input reference without graph reads',()=>{
  const initial=setup(),ctx=context(initial),command=faultCommand(initial);Object.defineProperty(initial,'runId',{get(){throw new Error('must not inspect initial');},enumerable:true});
  assert.equal(transition(initial,null,ctx).state,initial);assert.equal(transition(initial,command,{...ctx,actorKind:'agent'}).state,initial);
});

test('public working clone and run/context getter order remains observable',()=>{
  const initial=setup(),ctx=context(initial),command=faultCommand(initial),trace:string[]=[],runId=initial.runId;
  Object.defineProperty(initial,'runId',{get(){trace.push('initial.runId');return runId;},enumerable:true});
  Object.defineProperty(ctx,'runId',{get(){trace.push('ctx.runId');return runId;},enumerable:true});
  assert.equal(transition(initial,command,ctx).outcome.status,'committed');assert.deepEqual(trace,['initial.runId','ctx.runId','initial.runId']);
  trace.length=0;Object.defineProperty(ctx,'runId',{get(){trace.push('ctx.error');throw new Error('owned context refused');},enumerable:true});
  assert.throws(()=>transition(initial,command,ctx),/owned context refused/);assert.deepEqual(trace,['initial.runId','ctx.error']);
});

test('public successful hold audit retains original hold alias and changes alias result entities',()=>{
  const initial=setup(),p=initial.passengerLegs.find(p=>p.hold)!,hold=p.hold;assert.ok(hold);const before=structuredClone(initial);
  const command=commandEnvelopeSchema.parse({command:'resolveHold',operationId:'00000000-0000-4000-8000-000000000002',workstationId:'lobby',expected:{passengerLegRevision:p.revision},payload:{passengerLegId:p.id,reason:'Synthetic review completed'}});
  const result=transition(initial,command,context(initial));assert.equal(result.outcome.status,'committed');assert.deepEqual(initial,before);assert.equal(result.state.audit.at(-1)!.priorHold,hold);assert.equal(result.state.passengerLegs.find(x=>x.id===p.id)!.hold,null);
  const update=result.changes.updates.find(u=>u.collection==='passengerLegs'&&u.entity.id===p.id)!;assert.equal(update.entity,result.state.passengerLegs.find(x=>x.id===p.id));
});

test('public ordinary invariant errors leave caller graph unchanged and are not rejected receipts',()=>{
  const initial=setup();initial.seed=-1;const before=structuredClone(initial);assert.throws(()=>transition(initial,faultCommand(initial),context(initial)),/^Error: Invalid fixture seed$/);assert.deepEqual(initial,before);
});

// SQL-origin comparisons use independently parsed graphs, never a caller-supplied trusted pair.
function compareStored(raw:string,input:unknown,ctx:TransitionContext){
  const initial:OperationalState=JSON.parse(raw);
  let expected;
  try{expected=transition(initial,input,ctx);}catch(error){assert.throws(()=>prepareStoredTransition(raw).evaluate(input,ctx),other=>error instanceof Error&&other instanceof Error&&other.constructor===error.constructor&&other.message===error.message);return;}
  const actual=prepareStoredTransition(raw).evaluate(input,ctx);assert.deepEqual(actual,expected);return actual;
}

test('stored factory is parse-only and native early outcomes precede malformed graph demand',()=>{
  const initial=setup(),ctx=context(initial),command=faultCommand(initial);
  for(const raw of ['null','3','"plain"','{}','{"runId":"owned-transition-run"}']){
    compareStored(raw,null,ctx);compareStored(raw,command,{...ctx,actorKind:'agent'});compareStored(raw,command,ctx);
  }
  const prepared=prepareStoredTransition('{}');assert.throws(()=>prepared.residentPolicy(),TypeError);assert.equal(prepared.evaluate(null,ctx).outcome.code,'MALFORMED_COMMAND');assert.throws(()=>prepared.evaluate(null,ctx),/Stored transition already consumed/);
});

test('stored evaluation preserves rejection context and pristine-before independently of restored audit',()=>{
  const initial=setup(),ctx=context(initial),command=faultCommand(initial);const raw=JSON.stringify(initial);
  const rejected=compareStored(raw,command,{...ctx,role:'observer'})!;assert.equal(rejected.outcome.status,'rejected');
  assert.equal(rejected.changes.updates.length,1);assert.equal(rejected.changes.updates[0]!.collection,'audit');assert.equal(rejected.state.audit.length,initial.audit.length+1);
  const p=initial.passengerLegs.find(p=>!p.accepted&&!p.hold)!,seat=initial.seats.find(s=>s.flightLegId===p.flightLegId)!,stale=commandEnvelopeSchema.parse({command:'assignSeat',operationId:'00000000-0000-4000-8000-000000000003',workstationId:'lobby',expected:{passengerLegRevision:p.revision+10,targetSeatRevision:seat.revision},payload:{passengerLegId:p.id,seat:seat.label}});
  const result=compareStored(raw,stale,ctx)!;assert.equal(result.outcome.code,'STALE_CONTEXT');
  const attempted=result.outcome.context?.passengerLegs?.[0];assert.ok(attempted);assert.notEqual(attempted,result.state.passengerLegs.find(x=>x.id===p.id));
});

test('stored prior hold and ordered audit changes match public values without mutating input bytes',()=>{
  const initial=setup(),p=initial.passengerLegs.find(p=>p.hold)!,raw=JSON.stringify(initial);
  initial.audit=Array.from({length:200},(_,i)=>({id:`old-${i}`,operationId:`old-${i}`,command:'resolveHold',actorId:'employee-1',actorKind:'employee',simulationTime:'2026-10-04T17:00:00Z',wallTime:'2026-10-04T16:00:00Z',outcome:{status:'committed',code:'OK',message:'old'}}));
  const command=commandEnvelopeSchema.parse({command:'resolveHold',operationId:'00000000-0000-4000-8000-000000000004',workstationId:'lobby',expected:{passengerLegRevision:p.revision},payload:{passengerLegId:p.id,reason:'Synthetic review'}});
  const result=compareStored(JSON.stringify(initial),command,context(initial))!;assert.equal(result.state.audit.length,200);assert.deepEqual(result.state.audit.at(-1)!.priorHold,p.hold);assert.equal(result.changes.tombstones.at(-1)!.id,'old-0');assert.equal(JSON.parse(raw).passengerLegs.find((x:typeof p)=>x.id===p.id).hold.code,p.hold!.code);
});

test('stored malformed typed graphs preserve ordinary errors and single-use failures',()=>{
  const initial=setup(),ctx=context(initial),command=faultCommand(initial);
  for(const mutate of [(s:OperationalState)=>{s.seed=-1;},(s:OperationalState)=>{s.passengerLegs.push({...s.passengerLegs[0]!});},(s:OperationalState)=>{Reflect.deleteProperty(s,'seats');},(s:OperationalState)=>{Reflect.deleteProperty(s,'audit');}]){
    const state=setup();mutate(state);compareStored(JSON.stringify(state),command,ctx);
  }
  const state=setup();state.seed=-1;const prepared=prepareStoredTransition(JSON.stringify(state));assert.throws(()=>prepared.evaluate(command,ctx),/Invalid fixture seed/);assert.throws(()=>prepared.residentPolicy(),/already consumed/);assert.throws(()=>prepared.evaluate(command,ctx),/already consumed/);
});

test('stored rejected audit preserves duplicate before tombstone order without early validation',()=>{
  const initial=setup(),old={id:'duplicate-before',operationId:'old',command:'resolveHold' as const,actorId:'employee-1',actorKind:'employee' as const,simulationTime:'2026-10-04T17:00:00Z',wallTime:'2026-10-04T16:00:00Z',outcome:{status:'committed' as const,code:'OK',message:'old'}};
  initial.audit=[old,{...old},...Array.from({length:199},(_,i)=>({...old,id:`keep-${i}`}))];
  const result=compareStored(JSON.stringify(initial),faultCommand(initial),{...context(initial),role:'observer'})!;
  assert.deepEqual(result.changes.tombstones.filter(t=>t.collection==='audit').map(t=>t.id),['duplicate-before','duplicate-before']);
});

test('public clone errors precede context access while malformed input still returns original',()=>{
  const initial=Object.assign(setup(),{unsupportedFunction(){return 'not cloneable';}}),ctx=context(initial),command=faultCommand(initial);
  Object.defineProperty(ctx,'runId',{get(){throw new Error('context must follow clone');},enumerable:true});
  assert.equal(transition(initial,null,ctx).state,initial);
  assert.throws(()=>transition(initial,command,ctx),error=>error instanceof Error&&error.name==='DataCloneError');
});

test('stored restoration discards partial bag creation when output admission rejects',()=>{
  const initial=setup(),p=initial.passengerLegs.find(p=>p.accepted&&!p.hold&&!initial.bags.some(b=>b.passengerLegId===p.id&&b.accepted))!;assert.ok(p);
  const command=commandEnvelopeSchema.parse({operationId:'00000000-0000-4000-8000-000000000005',command:'acceptBag',workstationId:'lobby',payload:{passengerLegId:p.id,weightKg:12,deviceId:'missing-output'},expected:{passengerLegRevision:p.revision}});
  const result=compareStored(JSON.stringify(initial),command,context(initial))!;assert.equal(result.outcome.code,'DEVICE_NOT_FOUND');assert.deepEqual(result.state.bags,initial.bags);assert.deepEqual(result.state.passengerLegs,initial.passengerLegs);assert.deepEqual(result.workIntents,[]);
});

test('stored after graph retains ordinary stringify errors from nonJSON context at diff demand',()=>{
  const initial=setup(),ctx=context(initial),command=faultCommand(initial);let auditReads=0;
  Object.defineProperty(ctx,'actorId',{get(){auditReads++;return 1n;},enumerable:true});
  compareStored(JSON.stringify(initial),command,ctx);assert.equal(auditReads,2);
});
