import {replaceOwnedPending} from '../support/work-ledger-storage.js';
import { test } from "node:test";
import { createHash } from "node:crypto";
import { stationBoardEnvelopeSchema, originalRunResultSchema } from "@airline/contracts";
import assert from "node:assert/strict";
import { ltmEnvironmentFixture, operationsPath as root } from "../support/ltm-environment-fixture.js";

const rollingTimetable = { version: 1, policy: "ltm-operations-v1", pendingWorkLimit: 12000, snapshotByteLimit: 16777216, residentLegLimit: 48 };

test("an explicit reviewed Operations timetable adopts the canonical three legs and completes twelve dated departures per full local day", async t => {
  const fixture = await ltmEnvironmentFixture(t, {schedulerIntervalMs: 100000,log:entry=>{if(entry.generationRejected)process.stdout.write(JSON.stringify(entry)+"\n");}}, false, false, undefined, {rollingTimetable});
  const observer = await fixture.client("observer"), environmentId = fixture.resources.workspaces.operations.environmentId;
  const selected = await observer.client.request(`${root}/environments/${environmentId}/select`, {}, {headers: observer.headers});
  assert.equal(selected.status, 200, JSON.stringify(selected.body));
  const health = await observer.client.request(`${root}/environments/${environmentId}/health?runId=${selected.body.runId}`);
  assert.equal(health.status, 200, JSON.stringify(health.body));
  assert.equal(health.body.generation.availability, "available");
  assert.equal(health.body.generation.continuousHorizonUntil, "2026-10-06T12:00:00.000Z");
  const snapshot = await observer.client.request(`${root}/runs/${selected.body.runId}/snapshot`);
  assert.equal(snapshot.status, 200, JSON.stringify(snapshot.body));
  const flights = snapshot.body.state.flights;
  assert.equal(flights.filter((f: any) => f.departureLocalDate === "2026-10-05").length, 12);
  assert.equal(flights.filter((f: any) => f.id.startsWith("leg-")).length, 3);
  independentlyCheckTimetable(snapshot.body.state, fixture.manifest.referenceTime, health.body.generation.continuousHorizonUntil);
  const generatedIds = new Set(flights.filter((f: any) => f.id.startsWith("generated-")).map((f: any) => f.id));
  assert.ok(snapshot.body.state.passengerLegs.filter((p: any) => generatedIds.has(p.flightLegId)).every((p: any) => !p.accepted && !p.boarded));
  assert.equal(new Set(flights.map((f: any) => JSON.stringify([f.operatingCarrier,f.flightNumber,f.departureLocalDate,f.departureStation]))).size, flights.length);
});

function inspectGraph(state: any) {
  const generated = state.flights.filter((f: any) => f.id.startsWith("generated-"));
  const result = [];
  for (const flight of generated) {
    const legs = state.passengerLegs.filter((p: any) => p.flightLegId === flight.id);
    assert.ok(legs.length >= 18 && legs.length <= 96);
    const parties = state.reservations.filter((r: any) => r.passengerIds.some((id: string) => legs.some((p: any) => p.passengerId === id)));
    const seats = new Set();
    for (const party of parties) {
      assert.match(party.locator, /^[A-Z0-9]{6}$/);
      assert.ok(party.passengerIds.length >= 1 && party.passengerIds.length <= 4);
      for (const id of party.passengerIds) {
        const passenger = state.passengers.find((p: any) => p.id === id);
        assert.equal(passenger.type, "adult"); assert.equal(passenger.reservationId, party.id);
        const leg = legs.find((p: any) => p.passengerId === id), segment = state.segments.find((s: any) => s.id === leg.segmentId), coupon = state.coupons.find((c: any) => c.id === leg.couponId);
        assert.equal(segment.passengerId, id); assert.equal(segment.reservationId, party.id); assert.equal(segment.flightLegId, flight.id); assert.equal(coupon.segmentId, segment.id);
        const seat = state.seats.find((s: any) => s.flightLegId === flight.id && s.label === leg.seat);
        assert.equal(seat.passengerLegId, leg.id); assert.equal(seat.cabin, coupon.cabin); assert.ok(!seats.has(seat.label)); seats.add(seat.label);
        if (coupon.status !== "usable" || leg.hold) assert.equal(leg.accepted, false);
        const bags = state.bags.filter((b: any) => b.passengerLegId === leg.id);
        assert.ok(bags.length <= 1);
        for (const bag of bags) {assert.ok(bag.weightKg > 0 && bag.weightKg <= 23); assert.equal(bag.loaded, false); assert.equal(bag.accepted, false);}
      }
    }
    result.push({number:flight.flightNumber,date:flight.departureLocalDate,origin:flight.departureStation,departure:flight.scheduledDeparture,delay:Date.parse(flight.estimatedDeparture)-Date.parse(flight.scheduledDeparture),
      parties:parties.map((r: any) => r.passengerIds.length),travellers:legs.map((p: any) => ({seat:p.seat,accepted:p.accepted,hold:p.hold,coupon:state.coupons.find((c:any)=>c.id===p.couponId).status,bag:state.bags.filter((b:any)=>b.passengerLegId===p.id).map((b:any)=>b.weightKg)}))});
  }
  return result;
}

test("equivalent reviewed seeds reproduce coherent semantics while a distinct seed changes parties, loads, cabins, bags and eligibility", async t => {
  const semantics = [];
  const selectedProfiles = [];
  for (const seed of [42,42,73]) {
    const fixture = await ltmEnvironmentFixture(t, {}, false, false, undefined, {rollingTimetable,seed});
    const observer = await fixture.client("observer"), environmentId = fixture.resources.workspaces.operations.environmentId;
    const selected = await observer.client.request(`${root}/environments/${environmentId}/select`,{}, {headers:observer.headers});
    const snapshot = await observer.client.request(`${root}/runs/${selected.body.runId}/snapshot`);
    assert.equal(snapshot.status,200,JSON.stringify(snapshot.body)); semantics.push(inspectGraph(snapshot.body.state));
    const plan=await observer.client.request(`${root}/environments/${environmentId}/generation-plan?runId=${selected.body.runId}`); assert.equal(plan.status,200,JSON.stringify(plan.body));
    const choices=plan.body.admissions.filter((a:any)=>a.source==="profile");
    for(const admission of choices) {
      const flight=snapshot.body.state.flights.find((f:any)=>f.id===admission.flightLegId), legs=snapshot.body.state.passengerLegs.filter((p:any)=>p.flightLegId===flight.id);
      assert.equal(admission.choices.booked,legs.length); assert.equal(admission.baggage.length,admission.choices.bags);
      assert.equal(new Set(admission.baggage.map((b:any)=>b.passengerLegId)).size,admission.baggage.length);
      for(const bag of admission.baggage){assert.ok(legs.some((p:any)=>p.id===bag.passengerLegId));assert.ok(bag.weightKg>0&&bag.weightKg<=23);assert.match(bag.licensePlate,/^\d{10}$/);}
      const parties=snapshot.body.state.reservations.filter((r:any)=>r.passengerIds.some((id:string)=>legs.some((p:any)=>p.passengerId===id)));
      assert.deepEqual(admission.choices.partySizes,parties.map((p:any)=>p.passengerIds.length));
      for(const party of parties){const arrivals=admission.arrivals.filter((a:any)=>legs.some((p:any)=>p.id===a.passengerLegId&&party.passengerIds.includes(p.passengerId))).map((a:any)=>Date.parse(a.dueTime));assert.equal(arrivals.length,party.passengerIds.length);assert.ok(Math.max(...arrivals)-Math.min(...arrivals)<=3000);}
    }
    selectedProfiles.push(choices.map((a:any)=>({key:a.scheduleKey,choices:a.choices,baggage:a.baggage.map((b:any)=>b.weightKg),arrivals:a.arrivals.map((b:any)=>b.dueTime)})));
    await fixture.lab.stop();
  }
  assert.deepEqual(semantics[0],semantics[1]);
  assert.deepEqual(selectedProfiles[0],selectedProfiles[1]);
  for(const key of ["booked","partySizes","premium","bags","unusable","holds"])assert.notDeepEqual(selectedProfiles[0]!.map((p:any)=>p.choices[key]),selectedProfiles[2]!.map((p:any)=>p.choices[key]));
  assert.notDeepEqual(semantics[0],semantics[2]);
  for (const key of ["parties","travellers"]) assert.notDeepEqual(semantics[0]!.map((f:any)=>f[key]),semantics[2]!.map((f:any)=>f[key]));
});

for (const [budget, value, reason] of [["residentLegLimit",3,"RESIDENT_LEG_LIMIT"],["pendingWorkLimit",1,"PENDING_WORK_LIMIT"],["snapshotByteLimit",1024,"SNAPSHOT_BYTE_LIMIT"]] as const) {
  test(`the reviewed ${budget} rejects a complete candidate without advancing identity allocation or changing canonical state`,async t=>{
    const fixture=await ltmEnvironmentFixture(t,{},false,false,undefined,{rollingTimetable:{...rollingTimetable,[budget]:value}});
    const observer=await fixture.client("observer"),environmentId=fixture.resources.workspaces.operations.environmentId;
    const selected=await observer.client.request(`${root}/environments/${environmentId}/select`,{}, {headers:observer.headers});
    const snapshot=await observer.client.request(`${root}/runs/${selected.body.runId}/snapshot`);
    const health=await observer.client.request(`${root}/environments/${environmentId}/health?runId=${selected.body.runId}`);
    assert.equal(snapshot.status,200);assert.equal(snapshot.body.state.flights.length,3);assert.equal(snapshot.body.state.versions.residentPolicy,undefined);
    const db=new DatabaseSync(fixture.lab.databasePath,{readOnly:true});try{const initial=db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='initial') AS initial_state,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending FROM runs WHERE id=?").get(selected.body.runId)!;assert.deepEqual(snapshot.body.state,JSON.parse(String(initial.initial_state)));assert.ok(JSON.parse(String(initial.pending)).every((w:any)=>!JSON.stringify(w.payload).includes("generated-")));}finally{db.close();}
    const plan=await observer.client.request(`${root}/environments/${environmentId}/generation-plan?runId=${selected.body.runId}`);assert.equal(plan.status,200);assert.equal(plan.body.cursor,0);assert.equal(plan.body.admissions.length,3);assert.ok(plan.body.admissions.every((a:any)=>a.source==="canonical"&&a.namespace===null));
    assert.equal(health.body.generation.status,"degraded");assert.equal(health.body.generation.reason,reason);assert.equal(health.body.generation.cursor,0);assert.equal(health.body.generation.lastSuccess,null);assert.equal(health.body.generation.continuousHorizonUntil,null);
  });
}

for (const example of [
  {referenceTime:"2026-10-31T12:00:00.000Z",date:"2026-10-31",departure:"2026-11-01T03:30:00.000Z",arrival:"2026-11-01T06:30:00.000Z",arrivalLocal:"2026-11-01T01:30",destinationStart:"2026-11-01T04:00:00.000Z",destinationEnd:"2026-11-02T05:00:00.000Z",destinationHours:25,horizon:"2026-11-02T12:00:00.000Z"},
  {referenceTime:"2027-03-13T13:00:00.000Z",date:"2027-03-13",departure:"2027-03-14T04:30:00.000Z",arrival:"2027-03-14T07:30:00.000Z",arrivalLocal:"2027-03-14T03:30",destinationStart:"2027-03-14T05:00:00.000Z",destinationEnd:"2027-03-15T04:00:00.000Z",destinationHours:23,horizon:"2027-03-15T13:00:00.000Z"},
]) test(`origin-local overnight timetable retains exact elapsed travel across DST from ${example.date}`,async t=>{
  const fixture=await ltmEnvironmentFixture(t,{},false,false,undefined,{rollingTimetable,referenceTime:example.referenceTime});
  const observer=await fixture.client("observer"),environmentId=fixture.resources.workspaces.operations.environmentId;
  const selected=await observer.client.request(`${root}/environments/${environmentId}/select`,{}, {headers:observer.headers});
  const snapshot=await observer.client.request(`${root}/runs/${selected.body.runId}/snapshot`);
  const flight=snapshot.body.state.flights.find((f:any)=>f.flightNumber==="611"&&f.departureLocalDate===example.date);
  assert.equal(flight.scheduledDeparture,example.departure);assert.equal(flight.scheduledArrival,example.arrival);assert.equal(Date.parse(flight.scheduledArrival)-Date.parse(flight.scheduledDeparture),10800000);
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(flight.scheduledArrival)).map(p=>[p.type,p.value]));
  assert.equal(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`,example.arrivalLocal);
  const health=await observer.client.request(`${root}/environments/${environmentId}/health?runId=${selected.body.runId}`);assert.equal(health.body.generation.continuousHorizonUntil,example.horizon);
  independentlyCheckTimetable(snapshot.body.state,example.referenceTime,example.horizon);
  assert.equal(flight.departureLocalDate,example.date);assert.equal(flight.originDate,example.date);
  const stationRoot="/api/v1/app/workspaces/"+fixture.resources.workspaces.operations.workspaceId+"/station-board",namespace="synthetic:"+selected.body.runId,recordId=createHash("sha256").update(JSON.stringify([fixture.resources.tenantId,namespace,"flightLeg",flight.id])).digest("hex").slice(0,32),destinationDate=example.arrivalLocal.slice(0,10);
  const local=(instant:string)=>{const date=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(instant)),time=new Intl.DateTimeFormat("en-GB",{timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(instant)),offset=new Intl.DateTimeFormat("en",{timeZone:"America/New_York",timeZoneName:"shortOffset"}).formatToParts(new Date(instant)).find(part=>part.type==="timeZoneName")!.value;return{date,time,offset};};
  async function readBoard(station:string,date:string,direction:"departures"|"arrivals") {const reply=await observer.client.request(stationRoot+"?"+new URLSearchParams({runId:selected.body.runId,station,date,direction,limit:"100"}));assert.equal(reply.status,200,JSON.stringify(reply.body));const body=stationBoardEnvelopeSchema.parse(reply.body);assert.equal(body.runId,selected.body.runId);assert.equal(body.station.timeZone,"America/New_York");assert.equal(body.collection.complete,true);return body;}
  function verifyMovement(board:ReturnType<typeof stationBoardEnvelopeSchema.parse>,native:typeof flight,direction:"departures"|"arrivals") {const matches=board.rows.filter(row=>row.reference.externalId===flight.id&&row.direction===direction);assert.equal(matches.length,1);const row=matches[0]!,departing=direction==="departures",scheduled=departing?native.scheduledDeparture:native.scheduledArrival,estimated=departing?native.estimatedDeparture:native.estimatedArrival;assert.deepEqual(row.reference,{workspaceId:fixture.resources.workspaces.operations.workspaceId,namespace,recordId,externalId:flight.id,contextId:board.contextId,runId:selected.body.runId});assert.equal(row.flight.originDate,example.date);assert.equal(row.flight.operatingCarrier,"LTM");assert.equal(row.flight.operatingFlightNumber,"611");assert.equal(row.flight.departureStation,"ATL");assert.equal(row.flight.arrivalStation,"JFK");assert.equal(row.source.revision,native.revision);assert.equal(row.movement.scheduled,scheduled);assert.equal(row.movement.estimated,estimated);assert.equal(row.movement.scheduleDate,local(scheduled).date);assert.deepEqual(row.movement.local,local(scheduled));assert.equal(row.movement.effective,estimated);assert.equal(row.movement.effectiveBasis,"estimated");assert.equal(row.movement.varianceMinutes,(Date.parse(estimated)-Date.parse(scheduled))/60000);return row;}
  const originBefore=await readBoard("ATL",example.date,"departures"),destinationBefore=await readBoard("JFK",destinationDate,"arrivals"),originMovement=verifyMovement(originBefore,flight,"departures"),destinationMovement=verifyMovement(destinationBefore,flight,"arrivals");assert.equal(destinationBefore.coverage.interval.start,example.destinationStart);assert.equal(destinationBefore.coverage.interval.end,example.destinationEnd);assert.equal((Date.parse(destinationBefore.coverage.interval.end!)-Date.parse(destinationBefore.coverage.interval.start!))/3600000,example.destinationHours);assert.equal(originMovement.reference.recordId,destinationMovement.reference.recordId);assert.notEqual(originMovement.movement.scheduleDate,destinationMovement.movement.scheduleDate);
  const adjacentDates=[-1,1].map(days=>new Date(Date.parse(destinationDate+"T12:00:00.000Z")+days*86400000).toISOString().slice(0,10)),adjacent=[];for(const date of adjacentDates){const board=await readBoard("JFK",date,"arrivals");assert.equal(board.rows.some(row=>row.reference.externalId===flight.id),false);adjacent.push(board);}
  const facilitator=await fixture.client("facilitator");await facilitator.client.request(`${root}/environments/${environmentId}/select`,{},{headers:facilitator.headers});const station=await facilitator.client.request(`${root}/runs/${selected.body.runId}/workstations`,{mode:"lobby",station:"ATL"},{headers:facilitator.headers});assert.equal(station.status,201);
  const delayed=await facilitator.client.request(`${root}/runs/${selected.body.runId}/commands`,{command:"delayFlight",operationId:randomUUID(),workstationId:station.body.workstationId,payload:{flightLegId:flight.id,delayMinutes:15},expected:{flightRevision:flight.revision}},{headers:facilitator.headers});assert.equal(delayed.body.outcome.status,"committed",JSON.stringify(delayed.body));const after=(await observer.client.request(`${root}/runs/${selected.body.runId}/snapshot`)).body.state.flights.find((f:any)=>f.id===flight.id);assert.equal(after.scheduledDeparture,example.departure);assert.equal(after.scheduledArrival,example.arrival);assert.equal(after.departureLocalDate,example.date);assert.equal(Date.parse(after.estimatedArrival)-Date.parse(flight.estimatedArrival),900000);assert.equal(Date.parse(after.estimatedDeparture)-Date.parse(flight.estimatedDeparture),900000);
  const originAfter=await readBoard("ATL",example.date,"departures"),destinationAfter=await readBoard("JFK",destinationDate,"arrivals");verifyMovement(originAfter,after,"departures");verifyMovement(destinationAfter,after,"arrivals");assert.deepEqual(destinationAfter.coverage.interval,destinationBefore.coverage.interval);assert.equal(originAfter.contextId,originBefore.contextId);assert.equal(destinationAfter.contextId,destinationBefore.contextId);const originalReply=await facilitator.client.request(root+"/originals/runs/"+selected.body.runId+"/operations/"+delayed.body.operationId);assert.equal(originalReply.status,200);const original=originalRunResultSchema.parse(originalReply.body);assert.deepEqual(original.receipt,delayed.body);const current=(await observer.client.request(root+"/runs/"+selected.body.runId+"/snapshot")).body;assert.equal(current.state.audit.filter((row:any)=>row.operationId===delayed.body.operationId).length,1);
  t.diagnostic("actual-ltm-DST-Station-calendar-composition "+JSON.stringify({example,tenantId:fixture.resources.tenantId,runId:selected.body.runId,current,flight,after,originBefore,destinationBefore,adjacent,originAfter,destinationAfter,receipt:delayed.body,original}));
  const next=new Date(Date.parse(example.date)+86400000).toISOString().slice(0,10);
  assert.equal(snapshot.body.state.flights.filter((f:any)=>f.departureLocalDate===next).length,12);
});

import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { recoveryProcess } from "../support/ltm-recovery-process.js";
import { ProductClient, identityCommand, productSecret } from "../support/product-identity.js";
import { testOrigin } from "./helpers.js";
import { setTimeout as delay } from "node:timers/promises";
import type { AdministrationModelIntent } from "@airline/contracts";

async function configure(fixture: Awaited<ReturnType<typeof ltmEnvironmentFixture>>, intent: AdministrationModelIntent) {
  const administrator=await fixture.client("administrator"),path=root+"/platform/agent-tasks";
  fixture.model.enqueue({intents:[intent]});
  const planned=await administrator.client.request(path,{requestId:randomUUID(),installationId:fixture.installationId,goal:"Apply this exact synthetic generation scope transition."},{headers:administrator.headers});assert.equal(planned.status,201,JSON.stringify(planned.body));
  const approved=await administrator.client.request(`${path}/${planned.body.id}/approve`,{requestId:randomUUID(),expectedRevision:planned.body.revision,planDigest:planned.body.planDigest},{headers:administrator.headers});assert.equal(approved.status,200,JSON.stringify(approved.body));
  const executed=await administrator.client.request(`${path}/${planned.body.id}/execute`,{expectedRevision:approved.body.revision,planDigest:planned.body.planDigest,secrets:[]},{headers:administrator.headers});assert.equal(executed.status,200,JSON.stringify(executed.body));
  for(let i=0;i<100;i++){const current=await administrator.client.request(`${path}/${planned.body.id}`);if(current.body.status==="completed")return;assert.notEqual(current.body.status,"blocked",JSON.stringify(current.body));await delay(10);}throw Error("Approved generation configuration transition did not finish.");
}

test("generation plan pending admission rejects withdrawn authority and obsolete execution without disclosure",async t=>{
  const fixture=await ltmEnvironmentFixture(t,{},false,false,undefined,{rollingTimetable:{...rollingTimetable,residentLegLimit:4}});
  const observer=await fixture.client("observer"),environment=fixture.resources.workspaces.operations;
  const selected=await observer.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:observer.headers});
  const path=`${root}/environments/${environment.environmentId}/generation-plan?runId=${selected.body.runId}`;
  const initial=await observer.client.request(path);assert.equal(initial.status,200,JSON.stringify(initial.body));
  const held=fixture.hold(observer.actorId),pending=observer.client.request(path);await held.started;
  await configure(fixture,{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.observer",role:"observer",revoked:true});held.release();
  const rejected=await pending;assert.notEqual(rejected.status,200);assert.equal(rejected.body.admissions,undefined);assert.equal(rejected.body.manifest,undefined);
  await configure(fixture,{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.observer",role:"observer",revoked:false});
  assert.equal((await observer.client.request(path)).status,200);
  const narrowing=fixture.hold(observer.actorId),heldPlan=observer.client.request(path);await narrowing.started;
  await configure(fixture,{kind:"assign-grant",workspace:environment.workspaceId,account:"ltm.observer",role:"observer",airlines:["LTM"],stations:["BOS"],capabilities:["flight.read"]});narrowing.release();
  const narrow=await heldPlan;assert.notEqual(narrow.status,200);assert.equal(narrow.body.admissions,undefined);
  assert.equal((await observer.client.request(`${root}/environments/${environment.environmentId}/health?runId=${selected.body.runId}`)).status,403);
  const station=await observer.client.request(`/api/v1/app/workspaces/${environment.workspaceId}/station-board?runId=${selected.body.runId}&station=BOS&date=2026-10-04&direction=arrivals`);assert.equal(station.status,200,JSON.stringify(station.body));assert.ok(station.body.rows.length>0);
  await configure(fixture,{kind:"assign-grant",workspace:environment.workspaceId,account:"ltm.observer",role:"observer",airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"]});
  await configure(fixture,{kind:"replace-environment",workspace:environment.workspaceId});
  assert.equal((await observer.client.request(path)).status,409);
  const current=await observer.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:observer.headers});assert.notEqual(current.body.runId,selected.body.runId);
  const newPlan=await observer.client.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${current.body.runId}`);assert.equal(newPlan.status,200);assert.deepEqual(newPlan.body.admissions.map((a:any)=>a.scheduleKey),initial.body.admissions.map((a:any)=>a.scheduleKey));
});

function retained(databasePath:string,runId?:string) {
  const db=new DatabaseSync(databasePath,{readOnly:true});try {
    const run=runId?db.prepare("SELECT r.*,s.value AS state,i.value AS initial_state,(SELECT CASE WHEN count(*)=r.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=r.id ORDER BY ordinal)) AS pending FROM runs r LEFT JOIN run_payloads s ON s.run_id=r.id AND s.kind='state' LEFT JOIN run_payloads i ON i.run_id=r.id AND i.kind='initial' WHERE id=?").get(runId):db.prepare("SELECT r.*,s.value AS state,i.value AS initial_state,(SELECT CASE WHEN count(*)=r.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=r.id ORDER BY ordinal)) AS pending FROM runs r LEFT JOIN run_payloads s ON s.run_id=r.id AND s.kind='state' LEFT JOIN run_payloads i ON i.run_id=r.id AND i.kind='initial' ORDER BY created LIMIT 1").get();assert.ok(run);
    const pending=JSON.parse(String(run.pending)),historicalWork=db.prepare("SELECT record FROM historical_work WHERE run_id=? ORDER BY work_id").all(run.id).map(row=>JSON.parse(String(row.record)));
    return {runId:String(run.id),state:JSON.parse(String(run.state)),clock:JSON.parse(String(run.clock)),pending,historicalWork,work:[...pending,...historicalWork],progress:db.prepare("SELECT * FROM generation_progress WHERE run_id=?").get(run.id),legs:db.prepare("SELECT * FROM generation_legs WHERE run_id=? ORDER BY schedule_key").all(run.id),baggage:db.prepare("SELECT * FROM generation_baggage WHERE run_id=? ORDER BY passenger_leg_id").all(run.id)};
  }finally{db.close();}
}

test("actual process death after committed generation retains the healthy complete48h horizon, exact choices, namespace and work identities without wall downtime catch-up",{timeout:120000},async t=>{
  let child:Awaited<ReturnType<typeof recoveryProcess>>|undefined;t.after(async()=>{await child?.stop();});
  const fixture=await ltmEnvironmentFixture(t,{},false,false,false,{rollingTimetable}),wall=Date.now();
  child=await recoveryProcess(fixture.lab.directory,fixture.lab.databasePath,wall,undefined,{stopAfterGeneration:1,stoppedBeforeReady:true,startupTimeoutMs:60000});
  const stopped=await child.stopped();assert.equal(stopped.entry.generationCursor,1);const before=retained(fixture.lab.databasePath);assert.ok(Number(before.progress!.cursor)>1);assert.equal(before.progress!.next_namespace,Number(before.progress!.cursor)+1);assert.equal(before.state.flights.length,Number(before.progress!.cursor)+3);assert.equal(before.progress!.horizon,"2026-10-06T12:00:00.000Z");assert.equal(before.progress!.error,null);assert.equal(before.clock.simulationTime,fixture.manifest.referenceTime);independentlyCheckTimetable(before.state,fixture.manifest.referenceTime,String(before.progress!.horizon));
  await child.stop("SIGKILL");
  child=await recoveryProcess(fixture.lab.directory,fixture.lab.databasePath,wall+86400000,undefined,{startupTimeoutMs:60000});
  const observer=new ProductClient(child.base);assert.equal((await observer.login("ltm.observer")).status,200);
  const selected=await observer.request(`${root}/environments/${fixture.resources.workspaces.operations.environmentId}/select`,{},{headers:{"X-CSRF-Token":(await observer.session()).body.csrfToken}});assert.equal(selected.status,200);
  const plan=await observer.request(`${root}/environments/${fixture.resources.workspaces.operations.environmentId}/generation-plan?runId=${before.runId}`);assert.equal(plan.status,200,JSON.stringify(plan.body));
  const after=retained(fixture.lab.databasePath,before.runId);assert.equal(after.progress!.cursor,before.progress!.cursor);assert.equal(after.progress!.next_namespace,before.progress!.next_namespace);assert.equal(after.progress!.horizon,before.progress!.horizon);assert.equal(after.progress!.error,null);const health=await observer.request(`${root}/environments/${fixture.resources.workspaces.operations.environmentId}/health?runId=${before.runId}`);assert.equal(health.status,200,JSON.stringify(health.body));assert.equal(health.body.generation.status,"ready");assert.equal(health.body.generation.cursor,before.progress!.cursor);assert.equal(health.body.generation.continuousHorizonUntil,before.progress!.horizon);assert.deepEqual(after.legs,before.legs);assert.deepEqual(after.baggage,before.baggage);
  assert.equal(new Set(after.work.map((w:any)=>w.id)).size,after.work.length,"Resident and cold work retain unique original identities.");
  const immutable=(w:any)=>({id:w.id,kind:w.kind,dueTime:w.dueTime,timeBasis:w.timeBasis,order:w.order,payload:w.payload});
  for(const work of before.work){const exact=after.work.find((w:any)=>w.id===work.id);assert.ok(exact,`Restart retains exact work ${work.id} across resident and cold partitions.`);assert.deepEqual(immutable(exact),immutable(work));}
  for(const job of before.state.printJobs)assert.deepEqual(after.state.printJobs.find((j:any)=>j.id===job.id)?.requestedAt,job.requestedAt);
  assert.ok(Date.parse(after.clock.simulationTime)-Date.parse(before.clock.simulationTime)<60000,"A day offline must not become a day of simulation catch-up.");
  assert.deepEqual(after.state.flights.map((f:any)=>({id:f.id,scheduledDeparture:f.scheduledDeparture,scheduledArrival:f.scheduledArrival})),before.state.flights.map((f:any)=>({id:f.id,scheduledDeparture:f.scheduledDeparture,scheduledArrival:f.scheduledArrival})));
});

for(const corruption of ["operation","canonical","allocation","locator","cursor","output","schedule","horizon","boundary","fixture"] as const)test(`supported backup and public maintenance verify reject corrupted retained generation ${corruption}`,{timeout:60000},async t=>{
  let child:Awaited<ReturnType<typeof recoveryProcess>>|undefined;t.after(async()=>{await child?.stop();});
  const fixture=await ltmEnvironmentFixture(t,{},false,false,undefined,{rollingTimetable:{...rollingTimetable,residentLegLimit:4}}),admin=await fixture.client("administrator"),environment=fixture.resources.workspaces.operations;
  const selected=await admin.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:admin.headers});assert.equal(selected.status,200);
  await fixture.lab.stop();assert.equal(identityCommand(fixture.lab.databasePath,"assign-operator",undefined,"ltm.administrator").status,0);
  const frozen=join(fixture.lab.directory,"supported.sqlite"),saved=spawnSync(process.execPath,["--import","tsx","scripts/backup.ts",frozen],{encoding:"utf8",env:{...process.env,OPS_DATABASE_PATH:fixture.lab.databasePath}});assert.equal(saved.status,0,saved.stderr);
  const source=new DatabaseSync(frozen,{readOnly:true}),bindings=source.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();source.close();
  const target=join(fixture.lab.directory,"restored.sqlite"),restored=spawnSync(process.execPath,["--import","tsx","scripts/restore-ltm.ts",frozen,target],{encoding:"utf8",input:JSON.stringify({actorId:admin.actorId,accountRevision:1,operatorVersion:1,bindings})});assert.equal(restored.status,0,restored.stderr);
  const db=new DatabaseSync(target);try{
    if(corruption==="operation"){const row=db.prepare("SELECT (SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending FROM runs WHERE id=?").get(selected.body.runId)!,work=JSON.parse(String(row.pending));work.find((w:any)=>w.kind==="bag-accept").operationId=randomUUID();replaceOwnedPending(db,selected.body.runId,JSON.stringify(work));}
    if(corruption==="canonical"){const row=db.prepare("SELECT manifest FROM generation_progress WHERE run_id=?").get(selected.body.runId)!,manifest=JSON.parse(String(row.manifest));manifest.adopted[0].id="other-canonical";db.prepare("UPDATE generation_progress SET manifest=? WHERE run_id=?").run(JSON.stringify(manifest),selected.body.runId);}
    if(corruption==="fixture"){const row=db.prepare("SELECT manifest FROM generation_progress WHERE run_id=?").get(selected.body.runId)!,manifest=JSON.parse(String(row.manifest));manifest.fixture="unsupported-canonical-fixture";db.prepare("UPDATE generation_progress SET manifest=? WHERE run_id=?").run(JSON.stringify(manifest),selected.body.runId);}
    if(corruption==="allocation")db.prepare("DELETE FROM generation_baggage WHERE run_id=? AND passenger_leg_id=(SELECT passenger_leg_id FROM generation_baggage WHERE run_id=? LIMIT 1)").run(selected.body.runId,selected.body.runId);
    if(corruption==="locator")db.prepare("INSERT INTO generation_locators VALUES(?,?,?)").run(selected.body.runId,"ZZZZZZ","unknown-reservation");
    if(corruption==="output"||corruption==="schedule"){const row=db.prepare("SELECT schedule_key,admission FROM generation_legs WHERE run_id=? AND namespace=1").get(selected.body.runId)!,admission=JSON.parse(String(row.admission));if(corruption==="output")admission.records.reservations[0].locator="TOOLONG";else admission.records.flights[0].scheduledDeparture=new Date(Date.parse(admission.records.flights[0].scheduledDeparture)+60000).toISOString();db.prepare("UPDATE generation_legs SET admission=? WHERE run_id=? AND schedule_key=?").run(JSON.stringify(admission),selected.body.runId,row.schedule_key);}
    if(corruption==="horizon")db.prepare("UPDATE generation_progress SET horizon=? WHERE run_id=?").run("2026-10-06T12:00:00.000Z",selected.body.runId);
    if(corruption==="boundary")db.prepare("UPDATE generation_progress SET next_due=? WHERE run_id=?").run("2026-10-06T12:00:00.000Z",selected.body.runId);
    if(corruption==="cursor")db.prepare("UPDATE generation_progress SET next_namespace=999 WHERE run_id=?").run(selected.body.runId);
  }finally{db.close();}
  const before=retained(target,selected.body.runId);child=await recoveryProcess(fixture.lab.directory,target,Date.now());admin.client.base=child.base;
  const verified=await admin.client.request(`${root}/environments/${environment.environmentId}/restore/verify`,{requestId:randomUUID(),restoreId:JSON.parse(restored.stdout).restoreId,runId:selected.body.runId,bindingGeneration:selected.body.bindingGeneration},{headers:admin.headers});assert.equal(verified.status,409,JSON.stringify(verified.body));assert.equal(verified.body.error.code,"RESTORE_DATA_INVALID");assert.deepEqual(retained(target,selected.body.runId),before);
});


function independentlyCheckTimetable(state:any,reference:string,horizon:string,current=reference) {
  const slots=[
    ["600","JFK","06:30"],["601","BOS","07:30"],["602","ORD","08:30"],["603","ATL","09:30"],
    ["604","JFK","10:30"],["605","BOS","11:30"],["606","ORD","12:30"],["607","ATL","13:30"],
    ["608","JFK","14:30"],["609","BOS","15:30"],["610","ORD","16:30"],["611","ATL","23:30"],
  ];
  const canonical=state.flights.filter((f:any)=>!f.id.startsWith("generated-")),expected=canonical.map((f:any)=>JSON.stringify(["LTM",f.flightNumber,f.departureLocalDate,f.departureStation]));
  // This oracle searches UTC minutes and formats through IANA data. It does not
  // call the domain's local-time resolver, generator or admission validation.
  for(let day=Date.parse(reference.slice(0,10))-86400000;day<=Date.parse(horizon)+86400000;day+=86400000){
    const date=new Date(day).toISOString().slice(0,10),adopted=canonical.filter((f:any)=>f.departureLocalDate===date).length;
    for(const [index,[number,origin,time]] of slots.entries()){
      if(index<adopted)continue;
      const zone=origin==="ORD"?"America/Chicago":"America/New_York",formatter=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
      let found:number|undefined;
      for(let offset=0;offset<30*60;offset+=30){const instant=day+offset*60000,parts=Object.fromEntries(formatter.formatToParts(instant).map(p=>[p.type,p.value]));if(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`===`${date}T${time}`){assert.equal(found,undefined,"A versioned slot must resolve unambiguously.");found=instant;}}
      assert.notEqual(found,undefined);
      if(found!>=Date.parse(reference)&&found!<Date.parse(horizon))expected.push(JSON.stringify(["LTM",number,date,origin]));
    }
  }
  assert.deepEqual(state.flights.map((f:any)=>JSON.stringify([f.operatingCarrier,f.flightNumber,f.departureLocalDate,f.departureStation])).sort(),expected.sort(),"A late maximum departure must not conceal missing expected keys.");
  assert.equal(Date.parse(horizon)-Date.parse(current),48*3600000);
}

test("later normal Operations replenishment appends the next dated grid while retaining an employee seat and original receipt",{timeout:360000},async t=>{
  let wall=Date.now();t.mock.timers.enable({apis:["Date"],now:wall});
  const fixture=await ltmEnvironmentFixture(t,{now:()=>wall,schedulerIntervalMs:20},false,false,undefined,{rollingTimetable}),desk=await fixture.client("desk"),environment=fixture.resources.workspaces.operations;
  const selected=await desk.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:desk.headers});assert.equal(selected.status,200);const path=`${root}/runs/${selected.body.runId}`;
  const registration=await desk.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:desk.headers});assert.equal(registration.status,201);
  let snapshot=(await desk.client.request(path+"/snapshot")).body;const passenger=snapshot.state.passengerLegs.find((p:any)=>p.flightLegId==="leg-102-20261004"&&!p.accepted&&!p.hold),seat=snapshot.state.seats.find((s:any)=>s.flightLegId===passenger.flightLegId&&!s.passengerLegId&&s.cabin===snapshot.state.coupons.find((c:any)=>c.id===passenger.couponId).cabin);assert.ok(passenger&&seat);
  const envelope={command:"assignSeat",operationId:randomUUID(),workstationId:registration.body.workstationId,payload:{passengerLegId:passenger.id,seat:seat.label},expected:{passengerLegRevision:passenger.revision,targetSeatRevision:seat.revision}};
  const receipt=await desk.client.request(path+"/commands",envelope,{headers:desk.headers});assert.equal(receipt.body.outcome.status,"committed",JSON.stringify(receipt.body));
  snapshot=(await desk.client.request(path+"/snapshot")).body;const before=snapshot,planBefore=await desk.client.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${selected.body.runId}`),retainedBefore=retained(fixture.lab.databasePath,selected.body.runId);assert.equal(planBefore.status,200);assert.equal(retainedBefore.progress!.error,null);
  const boundary=Date.parse(String(retainedBefore.progress!.next_due)),advance=boundary-Date.parse(before.clock.simulationTime)+1000;assert.ok(advance>0&&advance<24*3600000);wall+=advance;t.mock.timers.setTime(wall);
  const startedAt=performance.now(),deadline=startedAt+240000;let plan:any,health:any,progressAt=startedAt;
  for(;;){plan=await desk.client.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${selected.body.runId}`);health=await desk.client.request(`${root}/environments/${environment.environmentId}/health?runId=${selected.body.runId}`);assert.equal(plan.status,200,JSON.stringify(plan.body));assert.equal(health.status,200,JSON.stringify(health.body));if(performance.now()-progressAt>=15000){process.stdout.write(JSON.stringify({probe:"append-real-scheduler",elapsedMs:Math.round(performance.now()-startedAt),cursor:plan.body.cursor,generation:health.body.generation})+"\n");progressAt=performance.now();}if(plan.body.cursor>planBefore.body.cursor&&plan.body.cursor===health.body.generation.cursor&&health.body.generation.status==="ready")break;assert.ok(performance.now()<deadline,"Real scheduler must replenish after the persisted next admission boundary.");await delay(500);}
  snapshot=(await desk.client.request(path+"/snapshot")).body;
  assert.equal(health.body.generation.status,"ready");assert.equal(health.body.generation.cursor,plan.body.cursor);
  const archiveIndex=await desk.client.request(path+"/archives");assert.equal(archiveIndex.status,200);const archives:any[]=[];
  for(const entry of archiveIndex.body.entries){const detail=await desk.client.request(path+`/archives/${entry.flightLegId}`);assert.equal(detail.status,200);archives.push(detail.body);}
  const allState=Object.fromEntries(Object.keys(snapshot.state).map(key=>[key,Array.isArray(snapshot.state[key])?Array.from(new Map([...snapshot.state[key],...archives.flatMap(archive=>archive.state[key])].map((record:any)=>[record.id,record])).values()):snapshot.state[key]]));
  independentlyCheckTimetable(allState,fixture.manifest.referenceTime,health.body.generation.continuousHorizonUntil,snapshot.clock.simulationTime);
  const priorKeys=new Set(planBefore.body.admissions.map((a:any)=>a.scheduleKey)),newAdmissions=plan.body.admissions.filter((a:any)=>!priorKeys.has(a.scheduleKey));assert.ok(newAdmissions.length>0);assert.equal(plan.body.cursor-planBefore.body.cursor,newAdmissions.length);assert.equal(new Set(plan.body.admissions.map((a:any)=>a.scheduleKey)).size,plan.body.admissions.length);
  for(const admission of planBefore.body.admissions)assert.deepEqual(plan.body.admissions.find((a:any)=>a.scheduleKey===admission.scheduleKey),admission);
  for(const collection of ["flights","passengers","reservations","segments","coupons","passengerLegs","seats","bags","boardingDocuments","workstations","devices"]){const ids=new Set(allState[collection].map((r:any)=>r.id));assert.ok(before.state[collection].every((r:any)=>ids.has(r.id)),`Later append preserves resident or archived ${collection} identities.`);}
  assert.equal(allState.passengerLegs.find((p:any)=>p.id===passenger.id).seat,seat.label);assert.equal(allState.seats.find((s:any)=>s.id===seat.id).passengerLegId,passenger.id);assert.deepEqual((await desk.client.request(path+"/commands",envelope,{headers:desk.headers})).body,receipt.body);
  const after=retained(fixture.lab.databasePath,selected.body.runId);assert.equal(after.progress!.next_namespace,Number(after.progress!.cursor)+1);
  assert.equal(new Set(after.work.map((w:any)=>w.id)).size,after.work.length);
  const immutableWork=(w:any)=>({id:w.id,kind:w.kind,dueTime:w.dueTime,timeBasis:w.timeBasis,order:w.order,payload:w.payload});for(const work of retainedBefore.work){const exact=after.work.find((w:any)=>w.id===work.id);assert.ok(exact,`Later append retains exact work ${work.id} across resident and cold partitions.`);assert.deepEqual(immutableWork(exact),immutableWork(work));}
});

test("ordinary generated servicing honors delayed eligibility and preserves an employee's exact bag weight and reserved plate",{timeout:90000},async t=>{
  let wall=Date.now();
  const fixture=await ltmEnvironmentFixture(t,{now:()=>wall,schedulerIntervalMs:20},false,false,undefined,{rollingTimetable:{...rollingTimetable,residentLegLimit:4}}),desk=await fixture.client("desk"),facilitator=await fixture.client("facilitator"),environment=fixture.resources.workspaces.operations;
  const selected=await desk.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:desk.headers}),path=`${root}/runs/${selected.body.runId}`;
  const plan=await desk.client.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${selected.body.runId}`);assert.equal(plan.status,200,JSON.stringify(plan.body));const admission=plan.body.admissions.find((a:any)=>a.source==="profile");assert.ok(admission);
  let snapshot=(await desk.client.request(path+"/snapshot")).body;
  const flight=snapshot.state.flights.find((f:any)=>f.id===admission.flightLegId),registration=await desk.client.request(path+"/workstations",{mode:"lobby",station:flight.departureStation},{headers:desk.headers});assert.equal(registration.status,201,JSON.stringify(registration.body));
  await facilitator.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:facilitator.headers});const facilitatorStation=await facilitator.client.request(path+"/workstations",{mode:"lobby",station:flight.departureStation},{headers:facilitator.headers});assert.equal(facilitatorStation.status,201);
  const command=async (actor:typeof desk,station:string,command:string,payload:any,expected:any={},operationId=randomUUID())=>actor.client.request(path+"/commands",{operationId,workstationId:station,command,payload,expected},{headers:actor.headers});
  const zeroBag=admission.bagAllocations.find((a:any)=>!admission.baggage.some((b:any)=>b.passengerLegId===a.passengerLegId)&&snapshot.state.passengerLegs.some((p:any)=>p.id===a.passengerLegId&&!p.hold&&snapshot.state.coupons.find((c:any)=>c.id===p.couponId).status==="usable"));assert.ok(zeroBag);
  let passenger=snapshot.state.passengerLegs.find((p:any)=>p.id===zeroBag.passengerLegId);
  if(!passenger.accepted){const accepted=await command(desk,registration.body.workstationId,"checkIn",{passengerLegId:passenger.id},{passengerLegRevision:passenger.revision});assert.equal(accepted.body.outcome.status,"committed",JSON.stringify(accepted.body));}
  snapshot=(await desk.client.request(path+"/snapshot")).body;passenger=snapshot.state.passengerLegs.find((p:any)=>p.id===zeroBag.passengerLegId);
  const printer=snapshot.state.devices.find((d:any)=>d.type==="bagTagPrinter"&&!d.workstationId),operationId=randomUUID(),envelope={operationId,workstationId:registration.body.workstationId,command:"acceptBag",payload:{passengerLegId:passenger.id,weightKg:20.25,deviceId:printer.id},expected:{passengerLegRevision:passenger.revision}};
  const accepted=await desk.client.request(path+"/commands",envelope,{headers:desk.headers});assert.equal(accepted.body.outcome.status,"committed",JSON.stringify(accepted.body));assert.deepEqual((await desk.client.request(path+"/commands",envelope,{headers:desk.headers})).body,accepted.body);
  const currentFlight=(await desk.client.request(path+"/snapshot")).body.state.flights.find((f:any)=>f.id===flight.id);
  const delayed=await command(facilitator,facilitatorStation.body.workstationId,"delayFlight",{flightLegId:flight.id,delayMinutes:180},{flightRevision:currentFlight.revision});assert.equal(delayed.body.outcome.status,"committed",JSON.stringify(delayed.body));
  wall+=3*3600000;
  const deadline=Date.now()+10000;
  for(;;){snapshot=(await desk.client.request(path+"/snapshot")).body;const eligible=snapshot.state.passengerLegs.filter((p:any)=>p.flightLegId===flight.id&&!p.hold&&snapshot.state.coupons.find((c:any)=>c.id===p.couponId).status==="usable");if(eligible.every((p:any)=>p.accepted)&&admission.baggage.filter((b:any)=>eligible.some((p:any)=>p.id===b.passengerLegId)).every((choice:any)=>snapshot.state.bags.some((b:any)=>b.passengerLegId===choice.passengerLegId&&b.accepted)))break;if(Date.now()>=deadline){const facts=retained(fixture.lab.databasePath,selected.body.runId),db=new DatabaseSync(fixture.lab.databasePath,{readOnly:true});try{process.stdout.write(JSON.stringify({clock:facts.clock,passengers:facts.state.passengerLegs.filter((p:any)=>p.flightLegId===flight.id).map((p:any)=>({id:p.id,accepted:p.accepted,hold:p.hold,coupon:facts.state.coupons.find((c:any)=>c.id===p.couponId).status,bag:facts.state.bags.find((b:any)=>b.passengerLegId===p.id)})),work:facts.pending.filter((w:any)=>["bag-accept","check-in","pass-output"].includes(w.kind)&&String(w.payload.passengerLegId).startsWith("generated-")).map((w:any)=>({kind:w.kind,status:w.status,payload:w.payload,retryAt:w.retryAt})),receipts:db.prepare("SELECT receipt FROM receipts WHERE run_id=? AND json_extract(envelope,'$.command')='acceptBag' ORDER BY rowid DESC LIMIT 12").all(selected.body.runId).map(r=>JSON.parse(String(r.receipt)))})+"\n");}finally{db.close();}}assert.ok(Date.now()<deadline,"A real pulse must recheck delayed ordinary check-in and baggage eligibility.");await delay(20);}
  wall+=1000;
  for(let i=0;i<100;i++){snapshot=(await desk.client.request(path+"/snapshot")).body;if(snapshot.state.bags.filter((b:any)=>snapshot.state.passengerLegs.some((p:any)=>p.id===b.passengerLegId&&p.flightLegId===flight.id)).every((b:any)=>b.tagOutputState==="succeeded"))break;await delay(20);}
  const native=snapshot.state.bags.filter((b:any)=>snapshot.state.passengerLegs.some((p:any)=>p.id===b.passengerLegId&&p.flightLegId===flight.id));
  const employeeBag=native.find((b:any)=>b.passengerLegId===passenger.id);assert.equal(employeeBag.weightKg,20.25);assert.equal(employeeBag.licensePlate,zeroBag.licensePlate);
  for(const bag of native){const choice=admission.baggage.find((b:any)=>b.passengerLegId===bag.passengerLegId);if(choice){assert.equal(bag.weightKg,choice.weightKg);assert.equal(bag.licensePlate,choice.licensePlate);}assert.equal(bag.accepted,true);assert.equal(bag.loaded,false);assert.equal(bag.tagOutputState,"succeeded");}
  assert.ok(snapshot.state.passengerLegs.filter((p:any)=>p.flightLegId===flight.id&&(p.hold||snapshot.state.coupons.find((c:any)=>c.id===p.couponId).status!=="usable")).every((p:any)=>!p.accepted));
  assert.ok(snapshot.state.passengerLegs.filter((p:any)=>p.flightLegId===flight.id).every((p:any)=>!p.boarded));assert.equal(snapshot.state.flights.find((f:any)=>f.id===flight.id).mode,"preparation");assert.ok(!snapshot.state.readiness.some((r:any)=>r.flightLegId===flight.id));
  assert.equal(new Set(native.map((b:any)=>b.licensePlate)).size,native.length);assert.equal(native.filter((b:any)=>b.passengerLegId===passenger.id).length,1);  const gate=await facilitator.client.request(path+"/workstations",{mode:"gate",station:flight.departureStation},{headers:facilitator.headers});assert.equal(gate.status,201);
  snapshot=(await facilitator.client.request(path+"/snapshot")).body;let gateFlight=snapshot.state.flights.find((f:any)=>f.id===flight.id),reader=snapshot.state.devices.find((d:any)=>d.id===gate.body.readerId);
  const bound=await command(facilitator,gate.body.workstationId,"bindReader",{flightLegId:flight.id,readerId:reader.id},{flightRevision:gateFlight.revision,readerBindingRevision:reader.bindingRevision??1});assert.equal(bound.body.outcome.status,"committed",JSON.stringify(bound.body));
  for(const task of ["gatePrepared","aircraftAcknowledged","readerAcknowledged"]){snapshot=(await facilitator.client.request(path+"/snapshot")).body;gateFlight=snapshot.state.flights.find((f:any)=>f.id===flight.id);reader=snapshot.state.devices.find((d:any)=>d.id===reader.id);const ready=await command(facilitator,gate.body.workstationId,"acknowledgeReadiness",{flightLegId:flight.id,readerId:reader.id,task},{flightRevision:gateFlight.revision,readerBindingRevision:reader.bindingRevision});assert.equal(ready.body.outcome.status,"committed",JSON.stringify(ready.body));}
  wall+=65*60000;
  const boardingDeadline=Date.now()+15000;let blocked:any;
  for(;;){blocked=retained(fixture.lab.databasePath,selected.body.runId).pending.find((w:any)=>w.kind==="boarding"&&w.payload.flightLegId===flight.id&&w.status==="blocked");if(blocked)break;assert.ok(Date.now()<boardingDeadline,"Ready gates still require an employee boarding start.");await delay(20);}
  assert.equal(blocked.status,"blocked");assert.equal(blocked.workstationId,"simulator");
  snapshot=(await facilitator.client.request(path+"/snapshot")).body;gateFlight=snapshot.state.flights.find((f:any)=>f.id===flight.id);
  const started=await command(facilitator,gate.body.workstationId,"startBoarding",{flightLegId:flight.id,readerId:reader.id},{flightRevision:gateFlight.revision});assert.equal(started.body.outcome.status,"committed",JSON.stringify(started.body));
  const startedDeadline=Date.now()+15000;let boarded:any;
  for(;;){snapshot=(await desk.client.request(path+"/snapshot")).body;boarded=snapshot.state.passengerLegs.find((p:any)=>p.flightLegId===flight.id&&p.boarded);if(boarded)break;assert.ok(Date.now()<startedDeadline,"Current employee start must unblock the retained native boarding attempt.");await delay(20);}
  const completedWork=retained(fixture.lab.databasePath,selected.body.runId).work.find((w:any)=>w.id===blocked.id);assert.ok(completedWork,"Exact completed boarding work remains in the retained partitions.");assert.equal(completedWork.status,"done");assert.equal(completedWork.workstationId,gate.body.workstationId);
  const acceptedBag=snapshot.state.bags.find((b:any)=>b.passengerLegId===boarded.id);if(acceptedBag){assert.equal(acceptedBag.loaded,false);wall+=31000;for(;;){snapshot=(await desk.client.request(path+"/snapshot")).body;if(snapshot.state.bags.find((b:any)=>b.id===acceptedBag.id).loaded)break;assert.ok(Date.now()<startedDeadline,"Separate ramp work follows valid boarding.");await delay(20);}}
  await verifyServicedBackup(t,fixture,selected.body,wall);
});

test("reviewed timetable configuration rejects invalid input and matching reruns preserve admitted employee state",async t=>{
  const fixture=await ltmEnvironmentFixture(t,{},false,false,undefined,{rollingTimetable:{...rollingTimetable,residentLegLimit:4}}),desk=await fixture.client("desk"),environment=fixture.resources.workspaces.operations;
  const selected=await desk.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:desk.headers}),path=`${root}/runs/${selected.body.runId}`;
  const registered=await desk.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:desk.headers});assert.equal(registered.status,201);
  const current=(await desk.client.request(path+"/snapshot")).body,passenger=current.state.passengerLegs.find((p:any)=>p.flightLegId==="leg-102-20261004"&&!p.accepted&&!p.hold),seat=current.state.seats.find((s:any)=>s.flightLegId===passenger.flightLegId&&!s.passengerLegId&&s.cabin===current.state.coupons.find((c:any)=>c.id===passenger.couponId).cabin);
  const edit=await desk.client.request(path+"/commands",{command:"assignSeat",operationId:randomUUID(),workstationId:registered.body.workstationId,payload:{passengerLegId:passenger.id,seat:seat.label},expected:{passengerLegRevision:passenger.revision,targetSeatRevision:seat.revision}},{headers:desk.headers});assert.equal(edit.body.outcome.status,"committed",JSON.stringify(edit.body));
  await fixture.lab.stop();const before=retained(fixture.lab.databasePath,selected.body.runId);
  for(const changed of [{...fixture.manifest,rollingTimetable:{...rollingTimetable,residentLegLimit:49}},{...fixture.manifest,rollingTimetable:{...rollingTimetable,policy:"unsupported"}},{...fixture.manifest,referenceTime:"not-an-instant"},{...fixture.manifest,profile:"unreviewed-profile"}]){const rejected=fixture.provision("plan",undefined,changed);assert.notEqual(rejected.status,0);assert.deepEqual(retained(fixture.lab.databasePath,selected.body.runId),before);}
  const rerun=fixture.provision("apply",fixture.planDigest);assert.equal(rerun.status,0,rerun.stderr);assert.deepEqual(JSON.parse(rerun.stdout),fixture.resources);assert.deepEqual(retained(fixture.lab.databasePath,selected.body.runId),before);
  const changed=fixture.provision("plan",undefined,{...fixture.manifest,rollingTimetable:{...rollingTimetable,residentLegLimit:5}});assert.notEqual(changed.status,0);assert.deepEqual(retained(fixture.lab.databasePath,selected.body.runId),before);
});

test("valid complete48h retained generation verifies and resumes while a changed checkpoint invalidates its exact verification",{timeout:120000},async t=>{
  let child:Awaited<ReturnType<typeof recoveryProcess>>|undefined;t.after(async()=>{await child?.stop();});
  const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:250},false,false,undefined,{rollingTimetable}),admin=await fixture.client("administrator"),environment=fixture.resources.workspaces.operations;
  const selected=await admin.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:admin.headers});assert.equal(selected.status,200);
  const initialHealth=await admin.client.request(`${root}/environments/${environment.environmentId}/health?runId=${selected.body.runId}`);assert.equal(initialHealth.status,200);
  process.stdout.write(JSON.stringify({probe:"cold-before-authorized-resume",runDigest:createHash("sha256").update(selected.body.runId).digest("hex"),clock:initialHealth.body.clock,generation:{cursor:initialHealth.body.generation.cursor,status:initialHealth.body.generation.status}})+"\n");
  const facilitator=await fixture.client("facilitator"),runPath=`${root}/runs/${selected.body.runId}`;
  assert.equal((await facilitator.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:facilitator.headers})).body.runId,selected.body.runId);
  const workstation=await facilitator.client.request(runPath+"/workstations",{mode:"lobby",station:"JFK"},{headers:facilitator.headers});assert.equal(workstation.status,201);
  const resumed=await facilitator.client.request(runPath+"/commands",{command:"resume",operationId:randomUUID(),workstationId:workstation.body.workstationId,expected:{},payload:{}},{headers:facilitator.headers});assert.equal(resumed.body.outcome.status,"committed");
  const readyPath=runPath+"/snapshot",readyUntil=Date.now()+20000;
  for(;;){const snapshot=await admin.client.request(readyPath);assert.equal(snapshot.status,200);if(Date.parse(snapshot.body.clock.simulationTime)>=Date.parse(fixture.manifest.referenceTime)+1000){assert.equal(snapshot.body.clock.state,"running");assert.equal(snapshot.body.clock.speed,1);process.stdout.write(JSON.stringify({probe:"cold-after-authorized-resume",clock:snapshot.body.clock,operationDigest:createHash("sha256").update(resumed.body.operationId).digest("hex")})+"\n");break;}assert.ok(Date.now()<readyUntil,"Actual autonomous beats must establish completed cold work before backup.");await new Promise(resolve=>setTimeout(resolve,25));}
  await fixture.lab.stop();const retainedBefore=retained(fixture.lab.databasePath,selected.body.runId);assert.ok(Number(retainedBefore.progress!.cursor)>1);assert.equal(retainedBefore.progress!.error,null);assert.ok(retainedBefore.historicalWork.some((w:any)=>w.status==="done"),"Valid generated resident graph includes completed cold work.");assert.equal(identityCommand(fixture.lab.databasePath,"assign-operator",undefined,"ltm.administrator").status,0);
  const frozen=join(fixture.lab.directory,"supported-positive.sqlite"),saved=spawnSync(process.execPath,["--import","tsx","scripts/backup.ts",frozen],{encoding:"utf8",env:{...process.env,OPS_DATABASE_PATH:fixture.lab.databasePath}});assert.equal(saved.status,0,saved.stderr);
  const db=new DatabaseSync(frozen,{readOnly:true}),bindings=db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();db.close();
  const target=join(fixture.lab.directory,"restored-positive.sqlite"),restored=spawnSync(process.execPath,["--import","tsx","scripts/restore-ltm.ts",frozen,target],{encoding:"utf8",input:JSON.stringify({actorId:admin.actorId,accountRevision:1,operatorVersion:1,bindings})});assert.equal(restored.status,0,restored.stderr);
  const scope={restoreId:JSON.parse(restored.stdout).restoreId,runId:selected.body.runId,bindingGeneration:selected.body.bindingGeneration},path=`${root}/environments/${environment.environmentId}/restore`,wall=Date.now();
  child=await recoveryProcess(fixture.lab.directory,target,wall);admin.client.base=child.base;
  const verified=await admin.client.request(path+"/verify",{requestId:randomUUID(),...scope},{headers:admin.headers});assert.equal(verified.status,200,JSON.stringify(verified.body));assert.equal(verified.body.generation.status,"ready");assert.ok(verified.body.generation.continuousHorizonUntil);
  await child.stop();const altered=new DatabaseSync(target);altered.prepare("UPDATE generation_progress SET error='PENDING_WORK_LIMIT' WHERE run_id=?").run(scope.runId);altered.close();
  child=await recoveryProcess(fixture.lab.directory,target,wall);admin.client.base=child.base;
  const resume={requestId:randomUUID(),...scope,verificationId:verified.body.verificationId},stale=await admin.client.request(path+"/resume",resume,{headers:admin.headers});assert.equal(stale.status,409,JSON.stringify(stale.body));assert.equal(stale.body.error.code,"RESTORE_VERIFICATION_REQUIRED");
  const fresh=await admin.client.request(path+"/verify",{requestId:randomUUID(),...scope},{headers:admin.headers});assert.equal(fresh.status,200,JSON.stringify(fresh.body));
  const enabled=await admin.client.request(path+"/resume",{...resume,requestId:randomUUID(),verificationId:fresh.body.verificationId},{headers:admin.headers});assert.equal(enabled.status,200,JSON.stringify(enabled.body));assert.equal(enabled.body.desiredState,"running");
  const plan=await admin.client.request(`${root}/environments/${environment.environmentId}/generation-plan?runId=${scope.runId}`);assert.equal(plan.status,200);assert.equal(plan.body.cursor,retainedBefore.progress!.cursor);assert.equal(plan.body.admissions.length,retainedBefore.legs.length);
});


async function verifyServicedBackup(t:{after(callback:()=>Promise<void>):void},fixture:Awaited<ReturnType<typeof ltmEnvironmentFixture>>,selected:any,wall:number){
  const admin=await fixture.client("administrator"),environment=fixture.resources.workspaces.operations;await fixture.lab.stop();assert.equal(identityCommand(fixture.lab.databasePath,"assign-operator",undefined,"ltm.administrator").status,0);
  const frozen=join(fixture.lab.directory,"serviced-supported.sqlite"),saved=spawnSync(process.execPath,["--import","tsx","scripts/backup.ts",frozen],{encoding:"utf8",env:{...process.env,OPS_DATABASE_PATH:fixture.lab.databasePath}});assert.equal(saved.status,0,saved.stderr);
  const db=new DatabaseSync(frozen,{readOnly:true}),bindings=db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();db.close();
  const target=join(fixture.lab.directory,"serviced-restored.sqlite"),restored=spawnSync(process.execPath,["--import","tsx","scripts/restore-ltm.ts",frozen,target],{encoding:"utf8",input:JSON.stringify({actorId:admin.actorId,accountRevision:1,operatorVersion:1,bindings})});assert.equal(restored.status,0,restored.stderr);
  const child=await recoveryProcess(fixture.lab.directory,target,wall);t.after(()=>child.stop());const operator=new ProductClient(child.base);assert.equal((await operator.login("ltm.administrator")).status,200);
  const verified=await operator.request(`${root}/environments/${environment.environmentId}/restore/verify`,{requestId:randomUUID(),restoreId:JSON.parse(restored.stdout).restoreId,runId:selected.runId,bindingGeneration:selected.bindingGeneration},{headers:{"X-CSRF-Token":(await operator.session()).body.csrfToken}});assert.equal(verified.status,200,JSON.stringify(verified.body));
  await child.stop();
}
