import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { gateTaskPermissions, gateTaskConstraints } from "../support/agent-gate-fixture.js";
import { awaitTask, taskMutation, taskRoot } from "../support/agent-task-fixture.js";
import { gateReviewRequestPayloadSchema, gateReviewPayloadSchema, FULL_RUN_READ_CAPABILITIES, type AdministrationModelIntent } from "@airline/contracts";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { registerWorkLedgerScalar } from "../../apps/service/src/work-ledger-json.js";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ltmEnvironmentFixture, operationsPath as root } from "../support/ltm-environment-fixture.js";
import { recoveryProcess } from "../support/ltm-recovery-process.js";
import { ProductClient, identityCommand } from "../support/product-identity.js";
const rollingTimetable = { version:1, policy:"ltm-operations-v1", residentLegLimit:3, pendingWorkLimit:12000, snapshotByteLimit:16777216 };

test("failed native receipt save retains an atomically valid graph through supported restore", {timeout:120000}, async t => {
  const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:100},false,false,undefined,{rollingTimetable});
  const facilitator=await fixture.client("facilitator"), admin=await fixture.client("administrator"), environment=fixture.resources.workspaces.operations;
  const selected=await facilitator.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:facilitator.headers});assert.equal(selected.status,200);
  const path=`${root}/runs/${selected.body.runId}`;
  const registered=await facilitator.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:facilitator.headers});assert.equal(registered.status,201);
  const command=(command:string,payload={},expected={},operationId=randomUUID())=>facilitator.client.request(path+"/commands",{command,payload,expected,operationId,workstationId:registered.body.workstationId},{headers:facilitator.headers});
  assert.equal((await command("pause")).body.outcome.status,"committed");
  const before=(await facilitator.client.request(path+"/snapshot")).body;
  const person=before.state.passengerLegs.find((p:any)=>p.flightLegId==="leg-102-20261004"&&!p.accepted&&!p.hold&&p.seat&&before.state.coupons.find((c:any)=>c.id===p.couponId)?.status==="usable");assert.ok(person);
  assert.equal((await command("checkIn",{passengerLegId:person.id},{passengerLegRevision:person.revision})).body.outcome.status,"committed");
  const accepted=(await facilitator.client.request(path+"/snapshot")).body, currentPerson=accepted.state.passengerLegs.find((p:any)=>p.id===person.id), document=accepted.state.boardingDocuments.find((d:any)=>d.id===currentPerson.boardingDocumentId), printer=accepted.state.devices.find((d:any)=>d.type==="passPrinter"&&accepted.state.workstations.find((w:any)=>w.id===registered.body.workstationId).deviceIds.includes(d.id));
  assert.ok(document);assert.ok(printer);
  const operationId=randomUUID();
  // A disposable storage fault aborts the real receipt write after native transition admission.
  await fixture.lab.stop();
  const faultDDL=`CREATE TRIGGER owned_receipt_save_fault BEFORE INSERT ON receipts WHEN NEW.operation_id='${operationId}' BEGIN SELECT RAISE(ABORT,'owned receipt save failure'); END`;
  function storageFault(sql:string){const connection=new DatabaseSync(fixture.lab.databasePath);try{registerWorkLedgerScalar(connection);connection.exec(sql);}finally{connection.close();}}
  storageFault(faultDDL);
  await assert.rejects(()=>fixture.restart(),/Unsupported operational schema/,"Startup must continue refusing an unknown core trigger.");
  storageFault("DROP TRIGGER owned_receipt_save_fault");await fixture.restart();
  // Install only AFTER normal admission, so the public command reaches the real native receipt boundary.
  storageFault(faultDDL);
  const failed=await command("reprintDocument",{documentId:document.id,documentKind:"pass",deviceId:printer.id},{documentRevision:document.revision},operationId);assert.equal(failed.status,500,JSON.stringify(failed.body));
  const after=(await facilitator.client.request(path+"/snapshot")).body;
  assert.deepEqual(after.state.passengerLegs.find((p:any)=>p.id===person.id),currentPerson);assert.deepEqual(after.state.printJobs,accepted.state.printJobs);assert.ok(!after.state.audit.some((a:any)=>a.operationId===operationId));
  const history=await facilitator.client.request(path+"/history");assert.equal(history.status,200);assert.ok(!history.body.entries.some((entry:any)=>entry.operationId===operationId));
  const original=await facilitator.client.request(`${root}/originals/runs/${selected.body.runId}/operations/${operationId}`);assert.equal(original.status,404,JSON.stringify(original.body));
  await fixture.lab.stop();
  storageFault("DROP TRIGGER owned_receipt_save_fault");
  await fixture.lab.stop();assert.equal(identityCommand(fixture.lab.databasePath,"assign-operator",undefined,"ltm.administrator").status,0);
  const backup=join(fixture.lab.directory,"failed-native-supported.sqlite"),saved=spawnSync(process.execPath,["--import","tsx","scripts/backup.ts",backup],{encoding:"utf8",env:{...process.env,OPS_DATABASE_PATH:fixture.lab.databasePath}});assert.equal(saved.status,0,saved.stderr);
  const db=new DatabaseSync(backup,{readOnly:true});let bindings;try{registerWorkLedgerScalar(db);bindings=db.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();}finally{db.close();}
  const target=join(fixture.lab.directory,"failed-native-restored.sqlite"),restored=spawnSync(process.execPath,["--import","tsx","scripts/restore-ltm.ts",backup,target],{encoding:"utf8",input:JSON.stringify({actorId:admin.actorId,accountRevision:1,operatorVersion:1,bindings})});assert.equal(restored.status,0,restored.stderr);
  const child=await recoveryProcess(fixture.lab.directory,target,Date.now());t.after(()=>child.stop());const operator=new ProductClient(child.base);assert.equal((await operator.login("ltm.administrator")).status,200);
  const verified=await operator.request(`${root}/environments/${environment.environmentId}/restore/verify`,{requestId:randomUUID(),restoreId:JSON.parse(restored.stdout).restoreId,runId:selected.body.runId,bindingGeneration:selected.body.bindingGeneration},{headers:{"X-CSRF-Token":(await operator.session()).body.csrfToken}});
  t.diagnostic(JSON.stringify({nativeFailure:failed.body,originalStatus:original.status,restoreVerification:verified}));assert.equal(verified.status,200,JSON.stringify(verified.body));
  await child.stop();await fixture.restart();
  const retry=await command("reprintDocument",{documentId:document.id,documentKind:"pass",deviceId:printer.id},{documentRevision:document.revision},operationId);assert.equal(retry.status,200,JSON.stringify(retry.body));assert.equal(retry.body.outcome.status,"committed");
  const duplicate=await command("reprintDocument",{documentId:document.id,documentKind:"pass",deviceId:printer.id},{documentRevision:document.revision},operationId);assert.equal(duplicate.status,200);assert.deepEqual(duplicate.body,retry.body);
  const recovered=await facilitator.client.request(`${root}/originals/runs/${selected.body.runId}/operations/${operationId}`);assert.equal(recovered.status,200);assert.deepEqual(recovered.body.receipt,retry.body);
  const completed=await waitFor(()=>facilitator.client.request(path+"/snapshot"),r=>r.body.state.printJobs.some((j:any)=>j.id===`print-${operationId}`&&j.state!=="pending"),"Exact retried output must settle once.");assert.equal(completed.body.state.printJobs.filter((j:any)=>j.id===`print-${operationId}`).length,1);assert.equal(completed.body.state.audit.filter((a:any)=>a.operationId===operationId).length,1);
});

async function waitFor<T>(read:()=>Promise<T>,matches:(value:T)=>boolean,message:string,timeout=60000){const deadline=Date.now()+timeout;let value:T;do{value=await read();if(matches(value))return value;await delay(25);}while(Date.now()<deadline);throw Error(message+JSON.stringify(value!));}

for(const assistance of [false,true]) test(`committed delegated ${assistance ? "hold and local assistance" : "hold"} originals remain exact after actual movement retirement`, {timeout:120000},async t=>{
  const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:100},true,true,undefined,{rollingTimetable});
  const admin=await fixture.client("administrator"),owner=await fixture.client("desk"),facilitator=await fixture.client("facilitator"),environment=fixture.resources.workspaces.operations;
  const selected=await owner.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:owner.headers});assert.equal(selected.status,200,JSON.stringify(selected.body));
  assert.equal((await facilitator.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:facilitator.headers})).status,200);
  const runId=selected.body.runId,path=`${root}/runs/${runId}`;
  const workstation=await facilitator.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:facilitator.headers});assert.equal(workstation.status,201);
  const command=(command:string,payload={},expected={})=>facilitator.client.request(path+"/commands",{command,payload,expected,operationId:randomUUID(),workstationId:workstation.body.workstationId},{headers:facilitator.headers});
  assert.equal((await command("pause")).body.outcome.status,"committed");
  const target={kind:"workspace",tenantId:fixture.resources.tenantId,workspaceId:environment.workspaceId};
  const created=await taskMutation(admin.client,"/agent-installations",{contractVersion:1,requestId:randomUUID(),authorityTarget:target,profileId:"gate-operations.v1",profileVersion:1});assert.equal(created.status,201,JSON.stringify(created.body));
  const installation=created.body;
  const enabled=await taskMutation(admin.client,`/agent-installations/${installation.id}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:installation.revision,enabled:true},"PATCH");assert.equal(enabled.status,200,JSON.stringify(enabled.body));
  const grant=await taskMutation(admin.client,`/agent-installations/${installation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:0,permissions:gateTaskPermissions,domainConstraints:gateTaskConstraints},"PUT");assert.equal(grant.status,200,JSON.stringify(grant.body));
  const before=(await owner.client.request(path+"/snapshot")).body,person=before.state.passengerLegs.find((p:any)=>p.id==="pax-003-leg-102");assert.equal(person.hold.code,"REVIEW_REQUIRED");
  const resolved=await owner.client.request(taskRoot+"/agent-tasks/scopes",{contractVersion:1,profileId:"gate-operations.v1",authorityTarget:target,payload:{workspaceId:environment.workspaceId,runId,flightLegId:person.flightLegId,passengerLegId:person.id}},{headers:owner.headers});assert.equal(resolved.status,200,JSON.stringify(resolved.body));
  const scope=resolved.body.scope??resolved.body;
  for(const changed of [{sourceGeneration:scope.payload.sourceGeneration+1},{originDate:"2026-10-05"},{passengerLeg:{...scope.payload.passengerLeg,id:person.id}},{installation:{...scope.payload.installation,environment:"controlled"}}]){
    const rejected=await taskMutation(owner.client,"/agent-tasks",{contractVersion:1,requestId:randomUUID(),installationId:installation.id,authorityTarget:target,profileId:"gate-operations.v1",scope:{...scope,payload:{...scope.payload,...changed}},goal:"Forged identity must reject.",recipeId:"gate.single-exception.v1",recipeVersion:1,recipeInput:{requestedRemedies:["resolveSyntheticHold"]},mode:"resolve",mandate:{durationSeconds:1800,allowedEffects:["gate.resolveSyntheticHold"]}});assert.ok(rejected.status>=400&&rejected.status<500,JSON.stringify(rejected.body));
  }
  const schemaRoot=`${root}/platform/workspaces/${environment.workspaceId}/customer-schema`,params=new URLSearchParams({namespace:`synthetic:${runId}`,runId}),schema=(route:string)=>`${schemaRoot}/${route}?${params}`;
  const fieldId=`custom.${target.tenantId}.passengerLeg.assistance-owner`,permissions=["schema.preview","staff.reference.read","customer.assistance.read","customer.assistance.write","customer.assistance.ai"];
  if(assistance){
    for(const id of permissions.slice(2)){const registered=await admin.client.request(schema("registry"),{id,label:id},{headers:admin.headers});assert.equal(registered.status,201,JSON.stringify(registered.body));}
    const namespace=`custom.${target.tenantId}`,field={fieldId,namespace,tenantId:target.tenantId,entityKind:"passengerLeg",definitionRevision:1,label:"Assistance owner",meaning:"Synthetic local coordination. Physical assistance is not established.",owner:"local",localScope:"tenant",type:{kind:"reference",targetKinds:["staffActor"],namespace:"tenant-staff",cardinality:"one",lifecycle:"unavailable-on-missing"},nullable:true,applicability:{airlines:["LTM"],stations:["JFK"],workspaceIds:[]},permissions:{read:[permissions[2]],write:[permissions[3]],search:[],export:[],ai:[permissions[4]]},dependencies:[],lifecycle:"active"};
    const published=await admin.client.request(schema("publish"),{expectedActiveRevision:0,bundle:{contractVersion:1,tenantId:target.tenantId,bundleId:"ltm-gate-assistance",revision:1,fields:[field],forms:[],layouts:[],packs:[],mappings:[]}},{headers:admin.headers});assert.equal(published.status,201,JSON.stringify(published.body));
    for(const actorId of [admin.actorId,owner.actorId]){const saved=await admin.client.request(schema("grants"),{actorId,permissions,airlines:["LTM"],stations:["JFK"]},{headers:admin.headers});assert.equal(saved.status,201,JSON.stringify(saved.body));}
  }
  const assignment=async()=>{const reply=await admin.client.request(schema("query"),{contractVersion:1,kind:"passengerLeg",fields:{required:[fieldId],optional:[]},filters:[],sorts:[],limit:100,reader:{versions:[1],features:[]}},{headers:admin.headers});assert.equal(reply.status,200,JSON.stringify(reply.body));return reply.body.records.find((r:any)=>r.record.id===scope.payload.passengerLeg.id);};
  const input={contractVersion:1,requestId:randomUUID(),installationId:installation.id,authorityTarget:target,profileId:"gate-operations.v1",scope,goal:"Resolve the exact synthetic review hold.",recipeId:"gate.single-exception.v1",recipeVersion:1,recipeInput:{requestedRemedies:assistance?["resolveSyntheticHold","assignAssistanceOwner"]:["resolveSyntheticHold"]},mode:"resolve",mandate:{durationSeconds:1800,allowedEffects:assistance?["gate.resolveSyntheticHold","gate.assignAssistanceOwner"]:["gate.resolveSyntheticHold"]}};
  const started=await taskMutation(owner.client,"/agent-tasks",input);assert.equal(started.status,201,JSON.stringify(started.body));const taskId=started.body.taskId;
  const waiting=await awaitTask(owner.client,taskId,value=>value.reviewRequests.length===1),review=waiting.reviewRequests[0]!,metadata=gateReviewRequestPayloadSchema.parse(review.payload);
  const submitted=await taskMutation(owner.client,`/agent-tasks/${taskId}/reviews`,{contractVersion:1,requestId:randomUUID(),expectedRevision:waiting.revision,reviewRequestId:review.id,reviewTypeId:review.reviewTypeId,reviewVersion:review.reviewVersion,payload:gateReviewPayloadSchema.parse({passengerLegRevision:metadata.passengerLegRevision,holdFingerprint:metadata.holdFingerprint,procedureId:metadata.procedureId,procedureVersion:metadata.procedureVersion,evidenceReferenceIds:metadata.evidenceReferenceIds,decision:"cleared",note:"Staff completed this exact synthetic eligibility review."})});assert.equal(submitted.status,201,JSON.stringify(submitted.body));
  const prepared=await awaitTask(owner.client,taskId,value=>value.status==="waiting_approval"),proposal=prepared.proposals.find(p=>p.state==="prepared")!;
  const approved=await taskMutation(owner.client,`/agent-tasks/${taskId}/decisions`,{contractVersion:1,requestId:randomUUID(),expectedRevision:prepared.revision,proposalId:proposal.id,proposalRevision:proposal.revision,proposalDigest:proposal.digest,mandateId:proposal.mandateId,mandateRevision:proposal.mandateRevision,decision:"approve"});assert.equal(approved.status,201,JSON.stringify(approved.body));
  if(assistance){const pending=await awaitTask(owner.client,taskId,value=>value.status==="waiting_approval"&&value.proposals.some(p=>p.toolId==="gate.assignAssistanceOwner"&&p.state==="prepared")),proposal=pending.proposals.find(p=>p.toolId==="gate.assignAssistanceOwner"&&p.state==="prepared")!;const second=await taskMutation(owner.client,`/agent-tasks/${taskId}/decisions`,{contractVersion:1,requestId:randomUUID(),expectedRevision:pending.revision,proposalId:proposal.id,proposalRevision:proposal.revision,proposalDigest:proposal.digest,mandateId:proposal.mandateId,mandateRevision:proposal.mandateRevision,decision:"approve"});assert.equal(second.status,201,JSON.stringify(second.body));}
  const complete=await awaitTask(owner.client,taskId,value=>value.status==="completed"),action=complete.actions[0]!;assert.equal(action.state,"committed");assert.equal(complete.actions.length,assistance?2:1);
  const local=assistance?await assignment():undefined;if(local){assert.equal(local.contributionRevision,1);assert.equal(local.fields[0].value.value.value.id,owner.actorId);}
  const outcomePath=`${taskRoot}/agent-tasks/${taskId}/actions/${action.id}/outcome`,original=await owner.client.request(outcomePath);assert.equal(original.status,200,JSON.stringify(original.body));
  const changed=(await owner.client.request(path+"/snapshot")).body.state.passengerLegs.find((p:any)=>p.id===person.id);assert.equal(changed.hold,null);assert.equal(changed.revision,person.revision+1);assert.equal(changed.accepted,false);assert.equal(changed.boarded,false);
  for(const milestone of ["gate-departure","takeoff","landing","gate-arrival"]){const current=(await facilitator.client.request(path+"/snapshot")).body,flight=current.state.flights.find((f:any)=>f.id===person.flightLegId);const observed=await command("observeFlightMovement",{flightLegId:flight.id,milestone,observedAt:current.clock.simulationTime,...(milestone==="gate-arrival"?{station:flight.arrivalStation}:{})},{flightRevision:flight.revision});assert.equal(observed.body.outcome.status,"committed",JSON.stringify(observed.body));}
  const archive=await waitFor(()=>owner.client.request(path+"/archives/"+person.flightLegId),r=>r.status===200,"Observed gate arrival must retire exact graph.");assert.deepEqual(archive.body.state.passengerLegs.find((p:any)=>p.id===person.id),changed);assert.equal(archive.body.state.audit.filter((a:any)=>a.operationId===action.operationId).length,1);
  assert.ok(!(await owner.client.request(path+"/snapshot")).body.state.flights.some((f:any)=>f.id===person.flightLegId));
  if(assistance){const localAction=complete.actions.find(a=>a.toolId==="gate.assignAssistanceOwner")!,localRecovered=await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${localAction.id}/outcome`);t.diagnostic(JSON.stringify({localReceipt:localAction.receipt,localAfterRetirement:localRecovered}));assert.equal(localRecovered.status,200,JSON.stringify(localRecovered.body));assert.deepEqual(localRecovered.body.receipt,localAction.receipt);}
  const recovered=await owner.client.request(outcomePath);t.diagnostic(JSON.stringify({beforeRetirementStatus:original.status,archivedStatus:archive.status,afterRetirement:recovered}));assert.equal(recovered.status,200,JSON.stringify(recovered.body));assert.deepEqual(recovered.body,original.body);
  const exact=async()=>{for(const saved of complete.actions){const read=await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${saved.id}/outcome`);assert.equal(read.status,200,JSON.stringify(read.body));assert.deepEqual(read.body,{taskId,actionId:saved.id,operationId:saved.operationId,state:"committed",receipt:saved.receipt});}};
  await exact();
  const denied=async(client:ProductClient,url=outcomePath)=>{const reply=await client.request(url);assert.ok(reply.status>=400&&reply.status<500,JSON.stringify(reply.body));for(const saved of complete.actions)assert.equal(JSON.stringify(reply.body).includes(saved.operationId),false);assert.equal(JSON.stringify(reply.body).includes(person.id),false);assert.equal(reply.body.receipt,undefined);return reply;};
  const deniedAll=async(client:ProductClient,status=403)=>{for(const saved of complete.actions){const reply=await denied(client,`${taskRoot}/agent-tasks/${taskId}/actions/${saved.id}/outcome`);assert.equal(reply.status,status,JSON.stringify(reply.body));}};
  const foreign=await fixture.client("foreign");await deniedAll(foreign.client);await deniedAll(facilitator.client);
  assert.equal((await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${randomUUID()}/outcome`)).status,404);
  await denied(owner.client,`${taskRoot}/agent-tasks/${taskId}`);
  const fresh=await taskMutation(owner.client,"/agent-tasks",{...input,requestId:randomUUID()});assert.equal(fresh.status,403,JSON.stringify(fresh.body));assert.equal(fresh.body.error.code,"AGENT_AUTHORITY_DENIED");
  const human=await owner.client.request(`${root}/originals/runs/${runId}/operations/${action.operationId}`);assert.notEqual(human.status,200);
  const changeNative=async(capabilities?:string[],stations=["JFK","BOS","ORD","ATL"])=>{
    const intent:AdministrationModelIntent={kind:"assign-grant",workspace:environment.workspaceId,account:"ltm.desk",role:"airport-agent",airlines:["LTM"],stations,...(capabilities?{capabilities}:{})};fixture.model.enqueue({intents:[intent]});const tasks=root+"/platform/agent-tasks",planned=await admin.client.request(tasks,{requestId:randomUUID(),installationId:fixture.installationId,goal:"Apply exact current native read authority."},{headers:admin.headers});assert.equal(planned.status,201,JSON.stringify(planned.body));const approved=await admin.client.request(`${tasks}/${planned.body.id}/approve`,{requestId:randomUUID(),expectedRevision:planned.body.revision,planDigest:planned.body.planDigest},{headers:admin.headers});assert.equal(approved.status,200,JSON.stringify(approved.body));const executed=await admin.client.request(`${tasks}/${planned.body.id}/execute`,{expectedRevision:approved.body.revision,planDigest:planned.body.planDigest,secrets:[]},{headers:admin.headers});assert.equal(executed.status,200,JSON.stringify(executed.body));await waitFor(()=>admin.client.request(`${tasks}/${planned.body.id}`),r=>r.body.status==="completed","Current native grant must finish.");
  };
  await changeNative(FULL_RUN_READ_CAPABILITIES.filter(p=>p!=="passenger.read"));await deniedAll(owner.client);await changeNative();await exact();
  if(assistance){
    // Retire every resident JFK origin through actual movement; narrowing then isolates the archived subject.
    const residentDeadline=performance.now()+60000;
    for(let attempt=0;;attempt++){
      const live=(await facilitator.client.request(path+"/snapshot")).body,flight=live.state.flights.find((f:any)=>f.departureStation==="JFK");
      if(live.state.flights.length===3&&!flight)break;
      assert.ok(performance.now()<residentDeadline,"Paused replenishment must expose three non-JFK resident origins: "+JSON.stringify(live.state.flights.map((f:any)=>({id:f.id,origin:f.departureStation}))));
      if(!flight){await delay(50);continue;}
      for(const [milestone,field] of [["gate-departure","actualDeparture"],["takeoff","actualTakeoff"],["landing","actualLanding"],["gate-arrival","actualArrival"]]){
        const snapshot=(await facilitator.client.request(path+"/snapshot")).body,current=snapshot.state.flights.find((f:any)=>f.id===flight.id);if(!current||current[field!])continue;
        const receipt=await command("observeFlightMovement",{flightLegId:flight.id,milestone,observedAt:snapshot.clock.simulationTime,...(milestone==="gate-arrival"?{station:flight.arrivalStation}:{})},{flightRevision:current.revision});assert.equal(receipt.body.outcome.status,"committed",JSON.stringify(receipt.body));
      }
      await waitFor(()=>facilitator.client.request(path+"/archives/"+flight.id),r=>r.status===200,"Observed extra JFK graph must retire.");
    }
    await changeNative(undefined,["BOS","ORD","ATL"]);
    assert.equal((await owner.client.request(path+"/snapshot")).status,200,"Current native scope still covers every resident origin.");await deniedAll(owner.client);await changeNative();await exact();
  }
  const narrowed=await taskMutation(admin.client,`/agent-installations/${installation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:grant.body.revision,permissions:gateTaskPermissions.filter(p=>p!=="ai.core.gate.read"),domainConstraints:gateTaskConstraints},"PUT");assert.equal(narrowed.status,200,JSON.stringify(narrowed.body));await deniedAll(owner.client);
  const restored=await taskMutation(admin.client,`/agent-installations/${installation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:narrowed.body.revision,permissions:gateTaskPermissions,domainConstraints:gateTaskConstraints},"PUT");assert.equal(restored.status,200,JSON.stringify(restored.body));await exact();
  if(assistance){const localAction=complete.actions.find(a=>a.toolId==="gate.assignAssistanceOwner")!,url=`${taskRoot}/agent-tasks/${taskId}/actions/${localAction.id}/outcome`;
    for(const permission of ["schema.preview","customer.assistance.read","customer.assistance.ai"]){const removed=await admin.client.request(schema("grants"),{actorId:owner.actorId,permissions:permissions.filter(p=>p!==permission),airlines:["LTM"],stations:["JFK"]},{headers:admin.headers});assert.equal(removed.status,201,JSON.stringify(removed.body));await denied(owner.client,url);assert.equal((await owner.client.request(outcomePath)).status,200,"A selected local field denial cannot hide another authorized hold original.");const restored=await admin.client.request(schema("grants"),{actorId:owner.actorId,permissions,airlines:["LTM"],stations:["JFK"]},{headers:admin.headers});assert.equal(restored.status,201);await exact();}
  }
  const stable=(await owner.client.request(path+"/archives/"+person.flightLegId)).body;assert.deepEqual(stable,archive.body);
  if(assistance){const live=await admin.client.request(schema("query"),{contractVersion:1,kind:"passengerLeg",fields:{required:[fieldId],optional:[]},filters:[],sorts:[],limit:100,reader:{versions:[1],features:[]}},{headers:admin.headers});assert.equal(live.status,200);assert.ok(!live.body.records.some((r:any)=>r.record.id===scope.payload.passengerLeg.id));}
  await fixture.lab.stop();const wall=Date.now(),child=await recoveryProcess(fixture.lab.directory,fixture.lab.databasePath,wall,undefined,{gate:true,model:fixture.model});t.after(()=>child.stop());owner.client.base=child.base;admin.client.base=child.base;await exact();assert.deepEqual((await owner.client.request(path+"/archives/"+person.flightLegId)).body,archive.body);
  await child.wall(wall+31*86400000);assert.equal((await owner.client.login("ltm.desk")).status,200);assert.equal((await owner.client.request(path+"/archives/"+person.flightLegId)).status,410);await exact();
  const renewed=await taskMutation(owner.client,`/agent-authorizations/${taskId}/renew`,{contractVersion:1,requestId:randomUUID(),expectedRevision:1,mode:"resolve",durationSeconds:1800,allowedEffects:input.mandate.allowedEffects});assert.equal(renewed.status,403,JSON.stringify(renewed.body));assert.equal(renewed.body.error.code,"AGENT_AUTHORITY_DENIED");
  assert.deepEqual((await owner.client.request(outcomePath)).body,original.body);
  assert.equal((await owner.client.request("/api/auth/sign-out",{})).status,200);await deniedAll(owner.client,401);assert.equal((await owner.client.login("ltm.desk")).status,200);await exact();

});
