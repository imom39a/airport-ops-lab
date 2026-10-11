import { WebSocket } from "ws";
import { testOrigin } from "./helpers.js";
import { randomUUID } from "node:crypto";
import { gateReviewRequestPayloadSchema, gateReviewPayloadSchema, agentTaskViewSchema, type AdministrationModelIntent } from "@airline/contracts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { gateTaskPermissions, gateTaskConstraints } from "../support/agent-gate-fixture.js";
import { awaitTask, taskMutation, taskRead } from "../support/agent-task-fixture.js";
import { ProductClient, employee } from "../support/product-identity.js";
import { ltmEnvironmentFixture, operationsPath as root } from "../support/ltm-environment-fixture.js";

test("an observer first selects a service-owned canonical shared execution and renewed desks retain its exact binding", async t => {
  const fixture = await ltmEnvironmentFixture(t);
  const environmentId = fixture.resources.workspaces.operations.environmentId;
  const observer = await fixture.client("observer");
  const listed = await observer.client.request(root + "/environments");
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.environments.length, 2);
  const selected = await observer.client.request(`${root}/environments/${environmentId}/select`, {}, { headers: observer.headers });
  assert.equal(selected.status, 200, JSON.stringify(selected.body));
  assert.equal(selected.body.role, "observer"); assert.equal(selected.body.bindingGeneration, 1);
  const runId = selected.body.runId, path = `${root}/runs/${runId}`;
  const snapshot = (await observer.client.request(path + "/snapshot")).body;
  assert.equal(snapshot.state.flights.length, 3);
  assert.deepEqual(snapshot.state.flights.map((f: any) => f.operatingCarrier), ["LTM", "LTM", "LTM"]);
  assert.equal(snapshot.state.seed, 42); assert.equal(snapshot.clock.simulationTime, fixture.manifest.referenceTime);
  assert.equal((await observer.client.request(path + "/workstations", { mode: "lobby", station: "JFK" }, { headers: observer.headers })).status, 403);
  const first = await fixture.client("facilitator"), second = await fixture.client("desk");
  for (const desk of [first, second]) {
    const selection = await desk.client.request(`${root}/environments/${environmentId}/select`, {}, { headers: desk.headers });
    assert.equal(selection.status, 200, JSON.stringify(selection.body)); assert.equal(selection.body.runId, runId);
    assert.equal(selection.body.role, desk === first ? "facilitator" : "airport-agent");
  }
  const oldCookie = first.client.cookie;
  assert.equal((await first.client.request("/api/auth/sign-out", {}, { headers: first.headers })).status, 200);
  const renewed = new ProductClient(fixture.lab.base); assert.equal((await renewed.login("ltm.facilitator", employee.password)).status, 200);
  const renewedSelection = await renewed.request(`${root}/environments/${environmentId}/select`, {}, { headers: { "X-CSRF-Token": (await renewed.session()).body.csrfToken } });
  assert.equal(renewedSelection.body.runId, runId);
  const ended = new ProductClient(fixture.lab.base); ended.cookie = oldCookie; assert.equal((await ended.request(path + "/snapshot")).status, 401);
  assert.equal((await second.client.request(path + "/snapshot")).status, 200);
});

async function administrationChange(fixture: Awaited<ReturnType<typeof ltmEnvironmentFixture>>, intent: AdministrationModelIntent) {
  const administrator = await fixture.client("administrator"), path = root + "/platform/agent-tasks";
  fixture.model.enqueue({ intents: [intent] });
  const planned = await administrator.client.request(path, { requestId: randomUUID(), installationId: fixture.installationId, goal: "Apply the exact requested LTM environment configuration change." }, { headers: administrator.headers });
  assert.equal(planned.status, 201, JSON.stringify(planned.body)); assert.equal(planned.body.status, "awaiting-approval", JSON.stringify(planned.body));
  const task = planned.body;
  const approved = await administrator.client.request(`${path}/${task.id}/approve`, { requestId: randomUUID(), expectedRevision: task.revision, planDigest: task.planDigest }, { headers: administrator.headers });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const executed = await administrator.client.request(`${path}/${task.id}/execute`, { expectedRevision: approved.body.revision, planDigest: task.planDigest, secrets: [] }, { headers: administrator.headers });
  assert.equal(executed.status, 200, JSON.stringify(executed.body));
  for (let count = 0; count < 100; count++) {
    const current = await administrator.client.request(`${path}/${task.id}`); assert.equal(current.status, 200, JSON.stringify(current.body));
    if (current.body.status === "completed") return current.body;
    assert.notEqual(current.body.status, "blocked", JSON.stringify(current.body));
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Approved Administration change did not complete.");
}

test("approved Administration participation withdrawal fences existing native and Station reads and regrant advances authority", async t => {
  const fixture = await ltmEnvironmentFixture(t), desk = await fixture.client("desk"), administrator = await fixture.client("administrator"), member = await fixture.client("member");
  const environment = fixture.resources.workspaces.operations, selected = await desk.client.request(`${root}/environments/${environment.environmentId}/select`, {}, { headers: desk.headers });
  assert.equal(selected.status, 200); const runId = selected.body.runId;
  const snapshot = `${root}/runs/${runId}/snapshot`, station = `/api/v1/app/workspaces/${environment.workspaceId}/station-board?runId=${runId}&station=JFK&date=2026-10-04`;
  assert.equal((await member.client.request(snapshot)).status, 403);
  const administrationSelection = await administrator.client.request(`${root}/environments/${environment.environmentId}/select`, {}, { headers: administrator.headers });
  assert.equal(administrationSelection.status, 200); assert.equal(administrationSelection.body.role, "observer");
  assert.equal((await administrator.client.request(snapshot)).status, 200);
  assert.equal((await administrator.client.request(`${root}/runs/${runId}/workstations`, { mode: "lobby", station: "JFK" }, { headers: administrator.headers })).status, 403);
  const board = await desk.client.request(station); assert.equal(board.status, 200, JSON.stringify(board.body));
  const removed = await administrationChange(fixture, { kind: "environment-participation", workspace: environment.workspaceId, account: "ltm.desk", role: "airport-agent", revoked: true });
  assert.equal(removed.receipts[0].tool, "admin.environment.participation");
  assert.equal((await desk.client.request(snapshot)).status, 403); assert.equal((await desk.client.request(station)).status, 403);
  await administrationChange(fixture, { kind: "environment-participation", workspace: environment.workspaceId, account: "ltm.desk", role: "airport-agent", revoked: false });
  const renewed = await desk.client.request(`${root}/environments/${environment.environmentId}/select`, {}, { headers: desk.headers });
  assert.equal(renewed.status, 200); assert.equal(renewed.body.runId, runId); assert.equal(renewed.body.participationVersion, 3);
});

test("participation revoke and regrant during native admission retires pending disclosure and effect witnesses", async t => {
  const fixture = await ltmEnvironmentFixture(t), desk = await fixture.client("desk"), observer = await fixture.client("observer");
  const environment = fixture.resources.workspaces.operations;
  const selected = await desk.client.request(`${root}/environments/${environment.environmentId}/select`, {}, { headers: desk.headers });
  const path = `${root}/runs/${selected.body.runId}`;
  const initial = (await desk.client.request(path + "/snapshot")).body;
  const registration = await desk.client.request(path + "/workstations", { mode: "lobby", station: "JFK" }, { headers: desk.headers }); assert.equal(registration.status, 201);
  for (const action of ["disclosure", "effect"]) {
    const passenger = initial.state.passengerLegs.find((p: any) => !p.accepted), seat = initial.state.seats.find((s: any) => s.flightLegId === passenger.flightLegId && s.cabin === "Main" && !s.passengerLegId);
    const held = fixture.hold(desk.actorId); t.after(() => held.release());
    const pending = action === "disclosure" ? desk.client.request(path + "/snapshot") : desk.client.request(path + "/commands", { command: "assignSeat", operationId: randomUUID(), workstationId: registration.body.workstationId, payload: { passengerLegId: passenger.id, seat: seat.label }, expected: {passengerLegRevision:passenger.revision,targetSeatRevision:seat.revision} }, { headers: desk.headers });
    await Promise.race([held.started, pending.then(reply => { throw new Error(`Request completed before barrier: ${JSON.stringify(reply)}`); }), new Promise((_, reject) => setTimeout(() => reject(new Error(`No admission barrier for ${action}`)), 10000))]).catch(failure => { held.release(); throw failure; });
    for (const revoked of [true, false]) await administrationChange(fixture, { kind: "environment-participation", workspace: environment.workspaceId, account: "ltm.desk", role: "airport-agent", revoked });
    held.release(); const reply = await pending;
    assert.equal(reply.status, 409, `${action}: ${JSON.stringify(reply.body.error ?? {status:reply.status})}`); assert.equal(reply.body.error.code, "VIEW_REPLACEMENT_REQUIRED");
    const current = (await observer.client.request(path + "/snapshot")).body;
    assert.equal(current.state.passengerLegs.find((p: any) => p.id === passenger.id).seat, passenger.seat);
  }
});

function seatIntent(snapshot: any, workstationId: string) {
  const passenger = snapshot.state.passengerLegs.find((passenger: any) => passenger.flightLegId === "leg-102-20261004" && !passenger.accepted && passenger.id !== "pax-003-leg-102"), seat = snapshot.state.seats.find((seat: any) => seat.flightLegId === passenger.flightLegId && seat.cabin === "Main" && !seat.passengerLegId);
  return { operationId: randomUUID(), command: "assignSeat", workstationId, payload: {passengerLegId:passenger.id,seat:seat.label}, expected: {passengerLegRevision:passenger.revision,targetSeatRevision:seat.revision} };
}

test("shared replacement retains exact employee originals and fences old commands without changing the replacement graph", async t => {
  const fixture = await ltmEnvironmentFixture(t), desk = await fixture.client("desk"), observer = await fixture.client("observer");
  const environment = fixture.resources.workspaces.operations, selected = await desk.client.request(`${root}/environments/${environment.environmentId}/select`, {}, { headers:desk.headers });
  const oldRunId = selected.body.runId, path = `${root}/runs/${oldRunId}`;
  const registration = await desk.client.request(path + "/workstations", {mode:"lobby",station:"JFK"}, {headers:desk.headers}); assert.equal(registration.status,201);
  const before = (await observer.client.request(path + "/snapshot")).body, envelope = seatIntent(before, registration.body.workstationId);
  const result = await desk.client.request(path + "/commands", envelope, {headers:desk.headers}); assert.equal(result.status,200,JSON.stringify(result.body)); assert.equal(result.body.outcome.status,"committed");
  const held = fixture.hold(desk.actorId); t.after(() => held.release());
  const pending = desk.client.request(path + "/commands", {...seatIntent((await observer.client.request(path + "/snapshot")).body,registration.body.workstationId),operationId:randomUUID()}, {headers:desk.headers});
  await held.started;
  await administrationChange(fixture,{kind:"replace-environment",workspace:environment.workspaceId});
  held.release(); const fenced = await pending; assert.equal(fenced.status,409); assert.equal(fenced.body.error.code,"RUN_REPLACED");
  const replacement = await desk.client.request(`${root}/environments/${environment.environmentId}/select`,{}, {headers:desk.headers}); assert.equal(replacement.status,200); assert.notEqual(replacement.body.runId,oldRunId); assert.equal(replacement.body.bindingGeneration,2);
  const original = await desk.client.request(`${root}/originals/runs/${oldRunId}/operations/${envelope.operationId}`); assert.equal(original.status,200); assert.deepEqual(original.body.envelope,envelope); assert.deepEqual(original.body.receipt,result.body);
  assert.deepEqual((await desk.client.request(path+"/commands",envelope,{headers:desk.headers})).body,result.body);
  const altered = await desk.client.request(path+"/commands",{...envelope,payload:{...envelope.payload,seat:"20F"}},{headers:desk.headers}); assert.equal(altered.status,409);
  const newGraph = (await observer.client.request(`${root}/runs/${replacement.body.runId}/snapshot`)).body;
  assert.deepEqual(newGraph.state.passengerLegs,before.state.passengerLegs); assert.deepEqual(newGraph.state.audit,before.state.audit);
  assert.equal((await desk.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:desk.headers})).status,409);
});

test("two isolated Scenarios retain exact independent bindings through reset and deliberate rejoin, with public Demo unchanged", async t => {
  const fixture = await ltmEnvironmentFixture(t), facilitator = await fixture.client("facilitator"), desk = await fixture.client("desk");
  const scenario = fixture.resources.workspaces.scenarios, operations = fixture.resources.workspaces.operations;
  const shared = await facilitator.client.request(`${root}/environments/${operations.environmentId}/select`,{}, {headers:facilitator.headers});
  const create = () => facilitator.client.request(root+"/runs",{workspaceId:scenario.workspaceId,kind:"staff",preset:"normal"},{headers:facilitator.headers});
  const first = await create(), second = await create(); assert.equal(first.status,201); assert.equal(second.status,201); assert.notEqual(first.body.runId,second.body.runId);
  const secondContext = (await facilitator.client.request(`${root}/runs/${second.body.runId}/context`)).body;
  assert.equal(secondContext.environment.bindingGeneration,2);
  assert.equal(second.body.clock.state,"paused");
  const firstSelected = await desk.client.request(`${root}/environments/${scenario.environmentId}/select`,{runId:first.body.runId},{headers:desk.headers}); assert.equal(firstSelected.status,200);
  const firstRegistration = await facilitator.client.request(`${root}/runs/${first.body.runId}/workstations`,{mode:"lobby",station:"JFK"},{headers:facilitator.headers}); assert.equal(firstRegistration.status,201);
  const envelope={operationId:randomUUID(),command:"reset",workstationId:firstRegistration.body.workstationId,payload:{},expected:{}};
  const reset=await facilitator.client.request(`${root}/runs/${first.body.runId}/commands`,envelope,{headers:facilitator.headers}); assert.equal(reset.status,200,JSON.stringify(reset.body));
  const nextId=reset.body.outcome.details.replacementRunId; assert.notEqual(nextId,first.body.runId);
  assert.deepEqual((await facilitator.client.request(`${root}/runs/${second.body.runId}/context`)).body,secondContext,"Another Scenario creation/reset cannot change this binding witness.");
  assert.deepEqual((await facilitator.client.request(`${root}/runs/${second.body.runId}/snapshot`)).body,second.body);
  assert.equal((await desk.client.request(`${root}/runs/${nextId}/snapshot`)).status,403,"Replacement requires a deliberate exact join.");
  const rejoined=await desk.client.request(`${root}/runs/${first.body.runId}/rejoin`,{},{headers:desk.headers}); assert.equal(rejoined.status,200); assert.equal(rejoined.body.runId,nextId);
  assert.equal((await facilitator.client.request(`${root}/environments/${operations.environmentId}/select`,{},{headers:facilitator.headers})).body.runId,shared.body.runId);
  const { LabClient }=await import("./helpers.js"), demo=await LabClient.create(fixture.lab.base); await demo.createRun();
  const demoBefore=await demo.snapshot(); assert.equal(demoBefore.state.flights[0]!.operatingCarrier,"LAB"); assert.equal(demoBefore.run.kind,"visitor");
  const created=await create(); assert.equal(created.status,201); assert.deepEqual(await demo.snapshot(),demoBefore);
});

test("environment selection and listing retire pending authority witnesses rather than retargeting a renewed grant", async t => {
  const fixture = await ltmEnvironmentFixture(t), desk = await fixture.client("desk");
  const environment = fixture.resources.workspaces.operations;
  for (const endpoint of ["selection", "list"]) {
    const held = fixture.hold(desk.actorId);
    const pending = endpoint === "selection" ? desk.client.request(`${root}/environments/${environment.environmentId}/select`, {}, {headers:desk.headers}) : desk.client.request(`${root}/environments?workspaceId=${environment.workspaceId}`);
    await held.started;
    for (const revoked of [true,false]) await administrationChange(fixture,{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.desk",role:"airport-agent",revoked});
    held.release(); const result=await pending;
    assert.equal(result.status,409,`${endpoint}: ${JSON.stringify(result.body.error ?? {status:result.status})}`); assert.equal(result.body.error.code,"VIEW_REPLACEMENT_REQUIRED");
  }
});

test("typed customer and Station disclosures retain participation witnesses across their own public module admissions",async t=>{
  const fixture=await ltmEnvironmentFixture(t),desk=await fixture.client("desk"),environment=fixture.resources.workspaces.operations;
  const selected=await desk.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:desk.headers}),runId=selected.body.runId;
  const paths=[`${root}/platform/workspaces/${environment.workspaceId}/customer-schema/context?runId=${runId}`,`/api/v1/app/workspaces/${environment.workspaceId}/station-board?runId=${runId}&station=JFK&date=2026-10-04`];
  for(const path of paths){
    assert.equal((await desk.client.request(path)).status,200);
    const held=fixture.hold(desk.actorId),pending=desk.client.request(path);await held.started;
    for(const revoked of [true,false])await administrationChange(fixture,{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.desk",role:"airport-agent",revoked});
    held.release();const response=await pending;assert.equal(response.status,409,JSON.stringify(response.body));assert.equal(response.body.error.code,"VIEW_REPLACEMENT_REQUIRED");
  }
});

test("replacement closes an old native subscription and retires paired reader contexts without opening the new execution",async t=>{
  const fixture=await ltmEnvironmentFixture(t),desk=await fixture.client("desk"),environment=fixture.resources.workspaces.operations;
  const selected=await desk.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:desk.headers}),runId=selected.body.runId,path=`${root}/runs/${runId}`;
  const registered=await desk.client.request(path+"/workstations",{mode:"gate",station:"JFK"},{headers:desk.headers});assert.equal(registered.status,201);
  const current=(await desk.client.request(path+"/snapshot")).body,flight=current.state.flights.find((flight:any)=>flight.id==="leg-102-20261004"),reader=current.state.devices.find((reader:any)=>reader.id===registered.body.readerId);
  const bound=await desk.client.request(path+"/commands",{command:"bindReader",operationId:randomUUID(),workstationId:registered.body.workstationId,payload:{flightLegId:flight.id,readerId:reader.id},expected:{flightRevision:flight.revision,readerBindingRevision:reader.bindingRevision??1}},{headers:desk.headers});assert.equal(bound.status,200);
  const enrolled=await desk.client.request(path+"/scanner/gates",{workstationId:registered.body.workstationId,gateInstanceId:randomUUID()},{headers:desk.headers});assert.equal(enrolled.status,201,JSON.stringify(enrolled.body));
  const connect = async (query: Record<string,string>) => {
    const socket=new WebSocket(fixture.lab.base.replace(/^http/,"ws")+path+"/scanner/socket?"+new URLSearchParams(query),{headers:{Cookie:desk.client.cookie,Origin:testOrigin}});
    socket.on("error",()=>{});await new Promise<void>((resolve,reject)=>{socket.once("open",resolve);socket.once("error",reject);});return socket;
  };
  const gate=await connect({role:"gate",contextId:enrolled.body.gateContextId,token:enrolled.body.gateToken});
  const pairing=await desk.client.request(path+"/scanner/pairings",{gateContextId:enrolled.body.gateContextId,flightLegId:flight.id,replace:false},{headers:desk.headers});assert.equal(pairing.status,201,JSON.stringify(pairing.body));
  const emulator=await connect({role:"emulator",pairingId:pairing.body.pairing.id,token:pairing.body.emulatorToken});
  const abort=new AbortController();
  try{
    const stream=await fetch(fixture.lab.base+path+`/events?after=${bound.body.committedCursor.sequence}`,{headers:{Cookie:desk.client.cookie},signal:abort.signal});assert.equal(stream.status,200);
    const text=stream.text();
    await administrationChange(fixture,{kind:"replace-environment",workspace:environment.workspaceId});
    const ended=await Promise.race([text,new Promise<never>((_,reject)=>setTimeout(()=>reject(Error("Old stream did not close after replacement")),5000))]);
    assert.match(ended,/run.replaced/);assert.match(ended,new RegExp(runId));
    const oldReader=await desk.client.request(path+`/scanner/state?gateContextId=${enrolled.body.gateContextId}`);assert.equal(oldReader.status,200,JSON.stringify(oldReader.body));assert.equal(oldReader.body.pairing.status,"revoked");assert.equal(oldReader.body.canScan,false);assert.equal(oldReader.body.gateOnline,false);assert.equal(oldReader.body.emulatorOnline,false);
    const next=await desk.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:desk.headers});assert.notEqual(next.body.runId,runId);
    assert.equal((await desk.client.request(`${root}/runs/${next.body.runId}/scanner/state?gateContextId=${enrolled.body.gateContextId}`)).status,404);
  }finally{abort.abort();gate.terminate();emulator.terminate();}
});


test("delegated Gate participation revoke and regrant retires a prepared staff review and cannot reuse the old passenger authority",async t=>{
  const fixture=await ltmEnvironmentFixture(t,{},true),facilitator=await fixture.client("facilitator"),observer=await fixture.client("observer"),environment=fixture.resources.workspaces.operations;
  const selected=await facilitator.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:facilitator.headers}),runId=selected.body.runId;
  const target={kind:"workspace",tenantId:fixture.resources.tenantId,workspaceId:environment.workspaceId},selection={workspaceId:environment.workspaceId,runId,flightLegId:"leg-102-20261004",passengerLegId:"pax-003-leg-102"};
  const administrator=await fixture.client("administrator");
  const installation=await taskMutation(administrator.client,"/agent-installations",{contractVersion:1,requestId:randomUUID(),authorityTarget:target,profileId:"gate-operations.v1",profileVersion:1});assert.equal(installation.status,201,JSON.stringify(installation.body));
  const enabled=await taskMutation(administrator.client,`/agent-installations/${installation.body.id}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:installation.body.revision,enabled:true},"PATCH");assert.equal(enabled.status,200,JSON.stringify(enabled.body));
  const granted=await taskMutation(administrator.client,`/agent-installations/${installation.body.id}/grants/${facilitator.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:0,permissions:gateTaskPermissions,domainConstraints:gateTaskConstraints},"PUT");assert.equal(granted.status,200,JSON.stringify(granted.body));
  const scope=await facilitator.client.request("/api/v1/app/agent-tasks/scopes",{contractVersion:1,profileId:"gate-operations.v1",authorityTarget:target,payload:selection},{headers:facilitator.headers});assert.equal(scope.status,200,JSON.stringify(scope.body));
  const created=await taskMutation(facilitator.client,"/agent-tasks",{contractVersion:1,requestId:randomUUID(),installationId:installation.body.id,authorityTarget:target,profileId:"gate-operations.v1",scope:scope.body.scope??scope.body,goal:"Review the selected synthetic passenger hold.",recipeId:"gate.single-exception.v1",recipeVersion:1,recipeInput:{requestedRemedies:["resolveSyntheticHold"]},mode:"resolve",mandate:{durationSeconds:1800,allowedEffects:["gate.resolveSyntheticHold"]}});assert.equal(created.status,201,JSON.stringify(created.body));const task=agentTaskViewSchema.parse(created.body);
  const waiting=await awaitTask(facilitator.client,task.taskId,value=>value.reviewRequests.length===1),request=waiting.reviewRequests[0]!,metadata=gateReviewRequestPayloadSchema.parse(request.payload);
  const payload=gateReviewPayloadSchema.parse({passengerLegRevision:metadata.passengerLegRevision,holdFingerprint:metadata.holdFingerprint,procedureId:metadata.procedureId,procedureVersion:metadata.procedureVersion,decision:"cleared",note:"Staff reviewed the current synthetic eligibility hold.",evidenceReferenceIds:metadata.evidenceReferenceIds});
  const reviewed=await taskMutation(facilitator.client,`/agent-tasks/${task.taskId}/reviews`,{contractVersion:1,requestId:randomUUID(),expectedRevision:waiting.revision,reviewRequestId:request.id,reviewTypeId:request.reviewTypeId,reviewVersion:request.reviewVersion,payload});assert.equal(reviewed.status,201,JSON.stringify(reviewed.body));
  const prepared=await awaitTask(facilitator.client,task.taskId,value=>value.status==="waiting_approval"),proposal=prepared.proposals.find(value=>value.state==="prepared")!;
  const original=(await observer.client.request(`${root}/runs/${runId}/snapshot`)).body;
  await administrationChange(fixture,{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.facilitator",role:"facilitator",revoked:true});
  assert.equal((await facilitator.client.request(`/api/v1/app/agent-tasks/${task.taskId}`)).status,403);
  await administrationChange(fixture,{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.facilitator",role:"facilitator",revoked:false});
  const approval=await taskMutation(facilitator.client,`/agent-tasks/${task.taskId}/decisions`,{contractVersion:1,requestId:randomUUID(),expectedRevision:prepared.revision,proposalId:proposal.id,proposalRevision:proposal.revision,proposalDigest:proposal.digest,mandateId:proposal.mandateId,mandateRevision:proposal.mandateRevision,decision:"approve"});
  assert.notEqual(approval.status,201,JSON.stringify(approval.body));
  const retired=await taskRead(facilitator.client,task.taskId);assert.equal(retired.status,"suspended");assert.equal(retired.actions.length,0);assert.equal(retired.proposals.length,0);
  assert.deepEqual((await observer.client.request(`${root}/runs/${runId}/snapshot`)).body.state.passengerLegs,original.state.passengerLegs);
  const freshScope=await facilitator.client.request("/api/v1/app/agent-tasks/scopes",{contractVersion:1,profileId:"gate-operations.v1",authorityTarget:target,payload:selection},{headers:facilitator.headers});assert.equal(freshScope.status,200);
  const fresh=await taskMutation(facilitator.client,"/agent-tasks",{contractVersion:1,requestId:randomUUID(),installationId:installation.body.id,authorityTarget:target,profileId:"gate-operations.v1",scope:freshScope.body.scope??freshScope.body,goal:"Resolve the freshly reviewed synthetic passenger hold.",recipeId:"gate.single-exception.v1",recipeVersion:1,recipeInput:{requestedRemedies:["resolveSyntheticHold"]},mode:"resolve",mandate:{durationSeconds:1800,allowedEffects:["gate.resolveSyntheticHold"]}});assert.equal(fresh.status,201,JSON.stringify(fresh.body));
  const freshTask=agentTaskViewSchema.parse(fresh.body),freshWaiting=await awaitTask(facilitator.client,freshTask.taskId,value=>value.reviewRequests.length===1),freshRequest=freshWaiting.reviewRequests[0]!,freshMetadata=gateReviewRequestPayloadSchema.parse(freshRequest.payload);
  const freshReview=await taskMutation(facilitator.client,`/agent-tasks/${freshTask.taskId}/reviews`,{contractVersion:1,requestId:randomUUID(),expectedRevision:freshWaiting.revision,reviewRequestId:freshRequest.id,reviewTypeId:freshRequest.reviewTypeId,reviewVersion:freshRequest.reviewVersion,payload:gateReviewPayloadSchema.parse({...payload,passengerLegRevision:freshMetadata.passengerLegRevision,holdFingerprint:freshMetadata.holdFingerprint,evidenceReferenceIds:freshMetadata.evidenceReferenceIds})});assert.equal(freshReview.status,201,JSON.stringify(freshReview.body));
  const freshPrepared=await awaitTask(facilitator.client,freshTask.taskId,value=>value.status==="waiting_approval"),freshProposal=freshPrepared.proposals.find(value=>value.state==="prepared")!;
  const freshApproved=await taskMutation(facilitator.client,`/agent-tasks/${freshTask.taskId}/decisions`,{contractVersion:1,requestId:randomUUID(),expectedRevision:freshPrepared.revision,proposalId:freshProposal.id,proposalRevision:freshProposal.revision,proposalDigest:freshProposal.digest,mandateId:freshProposal.mandateId,mandateRevision:freshProposal.mandateRevision,decision:"approve"});assert.equal(freshApproved.status,201,JSON.stringify(freshApproved.body));
  const complete=await awaitTask(facilitator.client,freshTask.taskId,value=>value.status==="completed"),action=complete.actions[0]!;assert.equal(action.state,"committed");
  const outcomePath=`/api/v1/app/agent-tasks/${freshTask.taskId}/actions/${action.id}/outcome`,outcome=await facilitator.client.request(outcomePath);assert.equal(outcome.status,200,JSON.stringify(outcome.body));
  await administrationChange(fixture,{kind:"replace-environment",workspace:environment.workspaceId});
  const replacement=await facilitator.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:facilitator.headers});assert.notEqual(replacement.body.runId,runId);
  const obsoleteScope=await facilitator.client.request("/api/v1/app/agent-tasks/scopes",{contractVersion:1,profileId:"gate-operations.v1",authorityTarget:target,payload:selection},{headers:facilitator.headers});assert.equal(obsoleteScope.status,409);
  const oldBeforeRecovery=await observer.client.request(`${root}/runs/${runId}/snapshot`),newBeforeRecovery=await observer.client.request(`${root}/runs/${replacement.body.runId}/snapshot`);
  const replacedHistory=await taskRead(facilitator.client,freshTask.taskId);assert.equal(replacedHistory.mandate.state,"revoked");assert.equal(replacedHistory.actions.length,0);assert.deepEqual(replacedHistory.allowedActions,[]);
  const recovered=await facilitator.client.request(outcomePath);assert.equal(recovered.status,200,JSON.stringify(recovered.body));assert.deepEqual(recovered.body,outcome.body);
  assert.deepEqual((await observer.client.request(`${root}/runs/${runId}/snapshot`)).body,oldBeforeRecovery.body);assert.deepEqual((await observer.client.request(`${root}/runs/${replacement.body.runId}/snapshot`)).body,newBeforeRecovery.body);
  const newSnapshot=await observer.client.request(`${root}/runs/${replacement.body.runId}/snapshot`);assert.deepEqual(newSnapshot.body.state.passengerLegs,original.state.passengerLegs);
  await administrationChange(fixture,{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.facilitator",role:"facilitator",revoked:true});assert.equal((await facilitator.client.request(outcomePath)).status,403);
  await administrationChange(fixture,{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.facilitator",role:"facilitator",revoked:false});
  const renewedOriginal=await facilitator.client.request(outcomePath);assert.equal(renewedOriginal.status,200,JSON.stringify(renewedOriginal.body));assert.deepEqual(renewedOriginal.body,outcome.body);
  assert.deepEqual((await observer.client.request(`${root}/runs/${runId}/snapshot`)).body,oldBeforeRecovery.body);assert.deepEqual((await observer.client.request(`${root}/runs/${replacement.body.runId}/snapshot`)).body,newBeforeRecovery.body);
  const retainedTask=await taskRead(facilitator.client,freshTask.taskId);assert.equal(retainedTask.mandate.state,"revoked");assert.equal(retainedTask.proposals.length,0);assert.deepEqual(retainedTask.allowedActions,[]);
});


test("known shared execution, pass, original, stream, typed and Station identities disclose nothing to anonymous or another tenant",async t=>{
  const fixture=await ltmEnvironmentFixture(t,{},false,true),desk=await fixture.client("desk"),foreign=await fixture.client("foreign"),anonymous=new ProductClient(fixture.lab.base),environment=fixture.resources.workspaces.operations;
  const selected=await desk.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:desk.headers}),runId=selected.body.runId,path=`${root}/runs/${runId}`;
  const registration=await desk.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:desk.headers});assert.equal(registration.status,201);
  const snapshot=(await desk.client.request(path+"/snapshot")).body,envelope=seatIntent(snapshot,registration.body.workstationId),committed=await desk.client.request(path+"/commands",envelope,{headers:desk.headers});assert.equal(committed.status,200);
  const gateRegistration=await desk.client.request(path+"/workstations",{mode:"gate",station:"JFK"},{headers:desk.headers});assert.equal(gateRegistration.status,201);
  const gateSnapshot=(await desk.client.request(path+"/snapshot")).body,flight=gateSnapshot.state.flights.find((flight:any)=>flight.id==="leg-102-20261004"),device=gateSnapshot.state.devices.find((device:any)=>device.id===gateRegistration.body.readerId);
  assert.equal((await desk.client.request(path+"/commands",{command:"bindReader",operationId:randomUUID(),workstationId:gateRegistration.body.workstationId,payload:{flightLegId:flight.id,readerId:device.id},expected:{flightRevision:flight.revision,readerBindingRevision:device.bindingRevision??1}},{headers:desk.headers})).status,200);
  const enrolled=await desk.client.request(path+"/scanner/gates",{workstationId:gateRegistration.body.workstationId,gateInstanceId:randomUUID()},{headers:desk.headers});assert.equal(enrolled.status,201);
  const gate=new WebSocket(fixture.lab.base.replace(/^http/,"ws")+path+"/scanner/socket?"+new URLSearchParams({role:"gate",contextId:enrolled.body.gateContextId,token:enrolled.body.gateToken}),{headers:{Cookie:desk.client.cookie,Origin:testOrigin}});gate.on("error",()=>{});t.after(async()=>{gate.terminate();});await new Promise<void>((resolve,reject)=>{gate.once("open",resolve);gate.once("error",reject);});
  const paired=await desk.client.request(path+"/scanner/pairings",{gateContextId:enrolled.body.gateContextId,flightLegId:flight.id,replace:false},{headers:desk.headers});assert.equal(paired.status,201,JSON.stringify(paired.body));
  const roster=await desk.client.request(`${path}/scanner/pairings/${paired.body.pairing.id}/roster`);assert.equal(roster.status,200,JSON.stringify(roster.body));
  const traveller=roster.body.passengers.find((traveller:any)=>traveller.currentIssuedReference);assert.ok(traveller);
  const passPath=`${path}/scanner/pairings/${paired.body.pairing.id}/passes/${traveller.passengerLegId}`;assert.equal((await desk.client.request(passPath)).status,200);
  const beforeDenials=(await desk.client.request(path+"/snapshot")).body;
  const urls=[path+"/context",path+"/snapshot",path+"/events?after=0",`${root}/originals/runs/${runId}/operations/${envelope.operationId}`,passPath,`${root}/platform/workspaces/${environment.workspaceId}/customer-schema/context?runId=${runId}`,`${root}/platform/workspaces/${environment.workspaceId}/customer-schema/snapshot?runId=${runId}&namespace=synthetic:${runId}`,`/api/v1/app/workspaces/${environment.workspaceId}/station-board?runId=${runId}&station=JFK&date=2026-10-04`];
  for(const [client,status] of [[anonymous,401],[foreign.client,403]] as const){
    for(const url of urls){const reply=await client.request(url);assert.equal(reply.status,status,`${url}: ${JSON.stringify(reply.body)}`);assert.equal(JSON.stringify(reply.body).includes("Patel"),false);}
    const selection=await client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:foreign.headers});assert.equal(selection.status,status);
  }
  assert.deepEqual((await desk.client.request(path+"/snapshot")).body,beforeDenials);
});


test("Scenario invitation redemption and replacement rejoin require current explicit participation",async t=>{
  const fixture=await ltmEnvironmentFixture(t),facilitator=await fixture.client("facilitator"),desk=await fixture.client("desk"),member=await fixture.client("member"),scenario=fixture.resources.workspaces.scenarios;
  const created=await facilitator.client.request(root+"/runs",{workspaceId:scenario.workspaceId,kind:"staff",preset:"normal"},{headers:facilitator.headers});assert.equal(created.status,201);const path=`${root}/runs/${created.body.runId}`;
  const invitation=await facilitator.client.request(path+"/invitations",{role:"airport-agent"},{headers:facilitator.headers});assert.equal(invitation.status,201,JSON.stringify(invitation.body));
  assert.equal((await member.client.request(root+"/invitations/redeem",{token:invitation.body.token},{headers:member.headers})).status,403);
  assert.equal((await member.client.request(`${root}/environments/${scenario.environmentId}/select`,{runId:created.body.runId},{headers:member.headers})).status,403);
  const joined=await desk.client.request(root+"/invitations/redeem",{token:invitation.body.token},{headers:desk.headers});assert.equal(joined.status,200,JSON.stringify(joined.body));
  const station=await facilitator.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:facilitator.headers});assert.equal(station.status,201);
  const reset=await facilitator.client.request(path+"/commands",{operationId:randomUUID(),command:"reset",workstationId:station.body.workstationId,payload:{},expected:{}},{headers:facilitator.headers});assert.equal(reset.status,200);
  await administrationChange(fixture,{kind:"environment-participation",workspace:scenario.workspaceId,account:"ltm.desk",role:"airport-agent",revoked:true});
  assert.equal((await desk.client.request(path+"/rejoin",{},{headers:desk.headers})).status,403);
  assert.equal((await member.client.request(path+"/rejoin",{},{headers:member.headers})).status,403);
  await administrationChange(fixture,{kind:"environment-participation",workspace:scenario.workspaceId,account:"ltm.desk",role:"airport-agent",revoked:false});
  const rejoined=await desk.client.request(path+"/rejoin",{},{headers:desk.headers});assert.equal(rejoined.status,200,JSON.stringify(rejoined.body));assert.equal(rejoined.body.runId,reset.body.outcome.details.replacementRunId);
});
