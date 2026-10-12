import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { agentActionOriginalSchema, agentOriginalPublicationWitnessSchema, localEditReceiptSchema, snapshotSchema, customerProjectionSchema, journalEventSchema, type JournalEvent, type AgentTaskView } from "@airline/contracts";
import { gateTaskPermissions, gateTaskConstraints } from "../support/agent-gate-fixture.js";
import { awaitTask, taskMutation, taskRoot, agentTargetQuery } from "../support/agent-task-fixture.js";
import { ltmEnvironmentFixture, operationsPath as root } from "../support/ltm-environment-fixture.js";
const rollingTimetable = { version:1, policy:"ltm-operations-v1", residentLegLimit:3, pendingWorkLimit:12000, snapshotByteLimit:16777216 };
test("26 exact original publication witnesses cross real HTTP and reject forged, mismatched, over-cap, actor, target and field ABA reuse", {timeout:240000}, async t => {
  const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:100},true,true,undefined,{rollingTimetable},{});
  const admin=await fixture.client("administrator"),owner=await fixture.client("desk"),facilitator=await fixture.client("facilitator"),environment=fixture.resources.workspaces.operations;
  const selected=await owner.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:owner.headers});assert.equal(selected.status,200,JSON.stringify(selected.body));
  assert.equal((await facilitator.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:facilitator.headers})).status,200);
  const runId=selected.body.runId,path=`${root}/runs/${runId}`;
  const workstation=await facilitator.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:facilitator.headers});assert.equal(workstation.status,201);
  const nativeEnvelopes: {command:string;payload:unknown;expected:unknown;operationId:string;workstationId:string}[]=[];
  const command=(command:string,payload={},expected={})=>{const envelope={command,payload,expected,operationId:randomUUID(),workstationId:workstation.body.workstationId};nativeEnvelopes.push(envelope);return facilitator.client.request(path+"/commands",envelope,{headers:facilitator.headers});};
  const nativePause=await command("pause");assert.equal(nativePause.body.outcome.status,"committed");
  const target={kind:"workspace",tenantId:fixture.resources.tenantId,workspaceId:environment.workspaceId};
  const created=await taskMutation(admin.client,"/agent-installations",{contractVersion:1,requestId:randomUUID(),authorityTarget:target,profileId:"gate-operations.v1",profileVersion:1});assert.equal(created.status,201,JSON.stringify(created.body));
  const installation=created.body;
  const enabled=await taskMutation(admin.client,`/agent-installations/${installation.id}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:installation.revision,enabled:true},"PATCH");assert.equal(enabled.status,200,JSON.stringify(enabled.body));
  const grant=await taskMutation(admin.client,`/agent-installations/${installation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:0,permissions:gateTaskPermissions,domainConstraints:gateTaskConstraints},"PUT");assert.equal(grant.status,200,JSON.stringify(grant.body));
  const before=snapshotSchema.parse((await owner.client.request(path+"/snapshot")).body),person=before.state.passengerLegs.find(p=>p.id==="pax-003-leg-102");assert.ok(person);assert.equal(person.hold?.code,"REVIEW_REQUIRED");
  const resolved=await owner.client.request(taskRoot+"/agent-tasks/scopes",{contractVersion:1,profileId:"gate-operations.v1",authorityTarget:target,payload:{workspaceId:environment.workspaceId,runId,flightLegId:person.flightLegId,passengerLegId:person.id}},{headers:owner.headers});assert.equal(resolved.status,200,JSON.stringify(resolved.body));
  const scope=resolved.body.scope??resolved.body;
  const schemaRoot=`${root}/platform/workspaces/${environment.workspaceId}/customer-schema`,params=new URLSearchParams({namespace:`synthetic:${runId}`,runId}),schema=(route:string)=>`${schemaRoot}/${route}?${params}`;
  const fieldId=`custom.${target.tenantId}.passengerLeg.assistance-owner`,permissions=["schema.preview","staff.reference.read","customer.assistance.read","customer.assistance.write","customer.assistance.ai"];
  {
    for(const id of permissions.slice(2)){const registered=await admin.client.request(schema("registry"),{id,label:id},{headers:admin.headers});assert.equal(registered.status,201,JSON.stringify(registered.body));}
    const namespace=`custom.${target.tenantId}`,field={fieldId,namespace,tenantId:target.tenantId,entityKind:"passengerLeg",definitionRevision:1,label:"Assistance owner",meaning:"Synthetic local coordination. Physical assistance is not established.",owner:"local",localScope:"tenant",type:{kind:"reference",targetKinds:["staffActor"],namespace:"tenant-staff",cardinality:"one",lifecycle:"unavailable-on-missing"},nullable:true,applicability:{airlines:["LTM"],stations:["JFK"],workspaceIds:[]},permissions:{read:[permissions[2]],write:[permissions[3]],search:[],export:[],ai:[permissions[4]]},dependencies:[],lifecycle:"active"};
    const published=await admin.client.request(schema("publish"),{expectedActiveRevision:0,bundle:{contractVersion:1,tenantId:target.tenantId,bundleId:"ltm-gate-assistance",revision:1,fields:[field],forms:[],layouts:[],packs:[],mappings:[]}},{headers:admin.headers});assert.equal(published.status,201,JSON.stringify(published.body));
    for(const actorId of [admin.actorId,owner.actorId]){const saved=await admin.client.request(schema("grants"),{actorId,permissions,airlines:["LTM"],stations:["JFK"]},{headers:admin.headers});assert.equal(saved.status,201,JSON.stringify(saved.body));}
  }

  const evidenceRoot=process.env.OPS_LTM_PUBLICATION_ARTIFACT_DIR??join(process.env.AIRLINE_CHECK_LOG_DIR??".scratch/tests","ltm-original-publication");
  await mkdir(evidenceRoot,{recursive:true,mode:0o700});
  async function proof(label:string,value:unknown){const body=JSON.stringify(value),file=join(evidenceRoot,runId+"-"+label+"-"+randomUUID()+".json");await writeFile(file,body,{flag:"wx",mode:0o600});t.diagnostic(JSON.stringify({proof:file,bytes:Buffer.byteLength(body),sha256:createHash("sha256").update(body).digest("hex")}));}
  const baseline=snapshotSchema.parse((await owner.client.request(path+"/snapshot")).body);
  const targets=baseline.state.passengerLegs.filter(leg=>leg.flightLegId===person.flightLegId).slice(0,26);
  assert.equal(targets.length,26);
  const completed: {legId:string;submitted:unknown;approval:unknown;task:AgentTaskView;receipt:ReturnType<typeof localEditReceiptSchema.parse>}[]=[];
  for(const leg of targets){
    const scoped=await owner.client.request(taskRoot+"/agent-tasks/scopes",{contractVersion:1,profileId:"gate-operations.v1",authorityTarget:target,payload:{workspaceId:environment.workspaceId,runId,flightLegId:leg.flightLegId,passengerLegId:leg.id}},{headers:owner.headers});assert.equal(scoped.status,200,JSON.stringify(scoped.body));
    const submitted={contractVersion:1,requestId:randomUUID(),installationId:installation.id,authorityTarget:target,profileId:"gate-operations.v1",scope:scoped.body.scope,goal:"Assign the exact fictional passenger's local assistance owner.",recipeId:"gate.single-exception.v1",recipeVersion:1,recipeInput:{requestedRemedies:["assignAssistanceOwner"]},mode:"resolve",mandate:{durationSeconds:1800,allowedEffects:["gate.assignAssistanceOwner"]}};
    const admitted=await taskMutation(owner.client,"/agent-tasks",submitted);assert.equal(admitted.status,201,JSON.stringify(admitted.body));
    const waiting=await awaitTask(owner.client,admitted.body.taskId,value=>value.status==="waiting_approval"),proposal=waiting.proposals.find(value=>value.toolId==="gate.assignAssistanceOwner"&&value.state==="prepared")!;assert.ok(proposal);
    const approval={contractVersion:1,requestId:randomUUID(),expectedRevision:waiting.revision,proposalId:proposal.id,proposalRevision:proposal.revision,proposalDigest:proposal.digest,mandateId:proposal.mandateId,mandateRevision:proposal.mandateRevision,decision:"approve"};
    assert.equal((await taskMutation(owner.client,`/agent-tasks/${admitted.body.taskId}/decisions`,approval)).status,201);
    const task=await awaitTask(owner.client,admitted.body.taskId,value=>value.status==="completed");assert.equal(task.actions.length,1);const action=task.actions[0]!;assert.equal(action.state,"committed");assert.equal(action.toolId,"gate.assignAssistanceOwner");
    const receipt=localEditReceiptSchema.parse(action.receipt!.payload.receipt);assert.equal(receipt.operationId,action.operationId);assert.equal(receipt.changes.length,1);assert.equal(receipt.contributionRevision,1);
    completed.push({legId:leg.id,submitted,approval,task,receipt});
  }
  const beforeReads=snapshotSchema.parse((await owner.client.request(path+"/snapshot")).body);assert.deepEqual(beforeReads,baseline,"Local assistance capture must not alter any Native operational fact.");
  async function originals(){
    const values=[];
    for(const item of completed){const action=item.task.actions[0]!,reply=await owner.client.request(`${taskRoot}/agent-tasks/${item.task.taskId}/actions/${action.id}/outcome`);assert.equal(reply.status,200,JSON.stringify(reply.body));const body=agentActionOriginalSchema.parse(reply.body);assert.deepEqual(body.receipt,action.receipt);assert.equal(body.operationId,action.operationId);const witness=agentOriginalPublicationWitnessSchema.parse(JSON.parse(reply.headers.get("x-agent-original-publication")!));assert.equal(witness.taskId,body.taskId);assert.equal(witness.actionId,body.actionId);values.push({body,witness,headerBytes:Buffer.byteLength(reply.headers.get("x-agent-original-publication")!)});}return values;
  }
  const saved=await originals(),witnesses=saved.map(value=>value.witness);assert.equal(new Set(witnesses.map(value=>value.taskId+":"+value.actionId)).size,26);
  const url=(value:unknown,selectedTarget=target)=>`${taskRoot}/agent-tasks/originals?target=${agentTargetQuery(selectedTarget)}&publication=${encodeURIComponent(JSON.stringify(value))}`;
  const maxUrl=url(witnesses),positive=await owner.client.request(maxUrl);assert.equal(positive.status,200,JSON.stringify(positive.body));assert.deepEqual(positive.body,{current:true});assert.ok(Buffer.byteLength(maxUrl)<16384);
  const flip=(token:string)=>(token[0]==="0"?"1":"0")+token.slice(1);
  const forged=await owner.client.request(url([{...witnesses[0]!,token:flip(witnesses[0]!.token)}]));assert.equal(forged.status,409);assert.equal(forged.body.error.code,"VIEW_REPLACEMENT_REQUIRED");
  const mismatch=await owner.client.request(url([{...witnesses[0]!,actionId:witnesses[1]!.actionId}]));assert.equal(mismatch.status,404);
  const mismatchedToken=await owner.client.request(url([{...witnesses[0]!,token:witnesses[1]!.token}]));assert.equal(mismatchedToken.status,409);
  const overCap=await owner.client.request(url([...witnesses,witnesses[0]!]));assert.equal(overCap.status,400);
  const duplicate=await owner.client.request(url([witnesses[0],witnesses[0]]));assert.equal(duplicate.status,400);
  const wrongTarget=await owner.client.request(url(witnesses,{...target,workspaceId:fixture.resources.workspaces.scenarios.workspaceId}));assert.equal(wrongTarget.status,403);
  const wrongActor=await facilitator.client.request(maxUrl);assert.equal(wrongActor.status,403);
  const cutInput={actorId:owner.actorId,permissions:permissions.filter(value=>value!=="customer.assistance.ai"),airlines:["LTM"],stations:["JFK"]};
  const cut=await admin.client.request(schema("grants"),cutInput,{headers:admin.headers});assert.equal(cut.status,201);
  const deniedOriginal=await owner.client.request(`${taskRoot}/agent-tasks/${saved[0]!.body.taskId}/actions/${saved[0]!.body.actionId}/outcome`);assert.equal(deniedOriginal.status,403);assert.equal(deniedOriginal.body.receipt,undefined);
  const deniedPublication=await owner.client.request(maxUrl);assert.equal(deniedPublication.status,409);
  const restored=await admin.client.request(schema("grants"),{actorId:owner.actorId,permissions,airlines:["LTM"],stations:["JFK"]},{headers:admin.headers});assert.equal(restored.status,201);
  const aba=await owner.client.request(maxUrl);assert.equal(aba.status,409);
  const renewed=await originals();assert.deepEqual(renewed.map(value=>value.body),saved.map(value=>value.body));const current=await owner.client.request(url(renewed.map(value=>value.witness)));assert.equal(current.status,200);assert.deepEqual(current.body,{current:true});
  const gateCutInput={key:"ui.gate",value:false},gateRestoreInput={key:"ui.gate",value:true};
  const gateEvaluationStart=fixture.evaluations.length;
  fixture.setRollout(gateCutInput.key,gateCutInput.value);
  try {
    // No intervening exact read has observed this cut. Verification must itself
    // reach the actual compiled Gate SDK boundary and reject the first original.
    const gatePublication=await owner.client.request(url(renewed.map(value=>value.witness)));
    const gateOriginal=await owner.client.request(`${taskRoot}/agent-tasks/${renewed[0]!.body.taskId}/actions/${renewed[0]!.body.actionId}/outcome`);
    const knownCut=await owner.client.request(url(renewed.map(value=>value.witness)));
    const nativeOriginal=await facilitator.client.request(`${root}/originals/runs/${runId}/operations/${nativeEnvelopes[0]!.operationId}`);
    await proof("gate-rollout-withdrawn",{gateCutInput,control:"invocation-owned SDK provider input; no HTTP mutation",evaluations:fixture.evaluations.slice(gateEvaluationStart),renewed,gateOriginal:{status:gateOriginal.status,body:gateOriginal.body},nativePause:{submitted:nativeEnvelopes[0],status:nativePause.status,body:nativePause.body},nativeOriginal:{status:nativeOriginal.status,body:nativeOriginal.body},gatePublication:{status:gatePublication.status,body:gatePublication.body},knownCut:{status:knownCut.status,body:knownCut.body},nativeBefore:beforeReads,nativeCurrent:snapshotSchema.parse((await facilitator.client.request(path+"/snapshot")).body)});
    assert.equal(gatePublication.status,403);assert.equal(gatePublication.body.receipt,undefined);
    assert.equal(gateOriginal.status,403);assert.equal(gateOriginal.body.receipt,undefined);
    assert.equal(knownCut.status,409);assert.equal(knownCut.body.error.code,"VIEW_REPLACEMENT_REQUIRED");
    assert.equal(nativeOriginal.status,200);assert.deepEqual(nativeOriginal.body.envelope,nativeEnvelopes[0]);assert.deepEqual(nativeOriginal.body.receipt,nativePause.body);
  } finally {fixture.setRollout(gateRestoreInput.key,gateRestoreInput.value);}
  const gateRestored=await originals(),gateRestoredCurrent=await owner.client.request(url(gateRestored.map(value=>value.witness)));assert.equal(gateRestoredCurrent.status,200);assert.deepEqual(gateRestored.map(value=>value.body),saved.map(value=>value.body));
  const gateAba=await owner.client.request(url(renewed.map(value=>value.witness)));assert.equal(gateAba.status,409);
  // The last of 26 actual compiled SDK reads is held. An independently observed
  // withdrawal and restoration cannot let that old positive republish earlier rows.
  const lastEvaluationStart=fixture.evaluations.length,held=fixture.hold(owner.actorId,{key:"ui.gate",skip:25});
  const pendingPublication=owner.client.request(url(gateRestored.map(value=>value.witness)));
  await held.started;
  let lastCut,lastRestored,lastPublication;
  try {
    fixture.setRollout(gateCutInput.key,gateCutInput.value);
    lastCut=await owner.client.request(`${taskRoot}/agent-tasks/${saved[0]!.body.taskId}/actions/${saved[0]!.body.actionId}/outcome`);assert.equal(lastCut.status,403);
    fixture.setRollout(gateRestoreInput.key,gateRestoreInput.value);
    lastRestored=await originals();assert.deepEqual(lastRestored.map(value=>value.body),saved.map(value=>value.body));
  } finally {fixture.setRollout(gateRestoreInput.key,gateRestoreInput.value);held.release();}
  lastPublication=await pendingPublication;
  const lastCurrent=await owner.client.request(url(lastRestored!.map(value=>value.witness)));
  await proof("last-compiled-await-gate-ABA",{gateCutInput,gateRestoreInput,lastEvaluationStart,evaluations:fixture.evaluations.slice(lastEvaluationStart),gateRestored,gateAba:{status:gateAba.status,body:gateAba.body},lastCut:{status:lastCut!.status,body:lastCut!.body},lastRestored,lastPublication:{status:lastPublication.status,body:lastPublication.body},lastCurrent:{status:lastCurrent.status,body:lastCurrent.body},nativeBefore:beforeReads,nativeCurrent:snapshotSchema.parse((await owner.client.request(path+"/snapshot")).body)});
  assert.equal(lastPublication.status,409);assert.equal(lastPublication.body.error.code,"VIEW_REPLACEMENT_REQUIRED");assert.equal(lastCurrent.status,200);assert.deepEqual(lastCurrent.body,{current:true});
  assert.equal(fixture.evaluations.slice(lastEvaluationStart).filter(value=>value.key==="ui.gate"&&value.actorId===owner.actorId&&value.blocked).length,1);
  const beforeRestart=snapshotSchema.parse((await owner.client.request(path+"/snapshot")).body);
  await proof("pre-restart",{completed,saved,renewed,baseline,beforeReads,beforeRestart,positive:{status:positive.status,body:positive.body},negative:{forged:{status:forged.status,body:forged.body},mismatch:{status:mismatch.status,body:mismatch.body},mismatchedToken:{status:mismatchedToken.status,body:mismatchedToken.body},overCap:{status:overCap.status,body:overCap.body},duplicate:{status:duplicate.status,body:duplicate.body},wrongTarget:{status:wrongTarget.status,body:wrongTarget.body},wrongActor:{status:wrongActor.status,body:wrongActor.body}},cut:{submitted:cutInput,status:cut.status,body:cut.body},deniedOriginal:{status:deniedOriginal.status,body:deniedOriginal.body},deniedPublication:{status:deniedPublication.status,body:deniedPublication.body},restored:{status:restored.status,body:restored.body},aba:{status:aba.status,body:aba.body},current:{status:current.status,body:current.body},encodedUrlBytes:Buffer.byteLength(maxUrl)});
  assert.deepEqual(beforeRestart,beforeReads);
  await fixture.restart();
  const restartCheckpoint=snapshotSchema.parse((await owner.client.request(path+"/snapshot")).body);
  const staleRestart=await owner.client.request(url(renewed.map(value=>value.witness)));assert.equal(staleRestart.status,409);
  const restarted=await originals();assert.deepEqual(restarted.map(value=>value.body),saved.map(value=>value.body));
  const restartedCurrent=await owner.client.request(url(restarted.map(value=>value.witness)));assert.equal(restartedCurrent.status,200);assert.deepEqual(restartedCurrent.body,{current:true});
  const fieldPages=[];let cursor:string|null=null;const seen=new Set<string>();
  for(let pageNumber=0;pageNumber<3;pageNumber++){
    const reply=await owner.client.request(schema("query"),{contractVersion:1,kind:"passengerLeg",fields:{required:[fieldId],optional:[]},filters:[],sorts:[],limit:100,reader:{versions:[1],features:[]},...(cursor?{cursor}:{})},{headers:owner.headers});assert.equal(reply.status,200,JSON.stringify(reply.body));
    const projection=customerProjectionSchema.parse(reply.body);fieldPages.push(projection);cursor=projection.nextCursor;if(!cursor)break;assert.ok(!seen.has(cursor));seen.add(cursor);
  }
  assert.equal(cursor,null);
  const localRows=fieldPages.flatMap(page=>page.records).filter(row=>row.contributionRevision===1);assert.equal(localRows.length,26);
  const expectedIds=targets.map(leg=>createHash("sha256").update(JSON.stringify([target.tenantId,"synthetic:"+runId,"passengerLeg",leg.id])).digest("hex").slice(0,32)).sort();
  assert.deepEqual(localRows.map(row=>row.record.id).sort(),expectedIds);
  for(const row of localRows){assert.equal(row.fields.length,1);assert.equal(row.fields[0]!.fieldId,fieldId);assert.deepEqual(row.fields[0]!.value,{state:"known",value:{type:"reference",value:{id:owner.actorId,tenantId:target.tenantId,namespace:"tenant-staff",kind:"staffActor"}}});}
  const restartEvents:JournalEvent[]=[],controller=new AbortController(),deadline=setTimeout(()=>controller.abort(Error("Current restart journal checkpoint was not delivered.")),10000);
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  try {
    const stream=await fetch(new URL(path+"/events?after="+beforeRestart.cursor.sequence,owner.client.base),{headers:{Cookie:owner.client.cookie},signal:controller.signal});assert.equal(stream.status,200);assert.ok(stream.body);reader=stream.body.getReader();
    const decoder=new TextDecoder();let buffered="",bytes=0;
    while((restartEvents.at(-1)?.sequence??beforeRestart.cursor.sequence)<restartCheckpoint.cursor.sequence){
      const next=await reader.read();assert.equal(next.done,false);bytes+=next.value!.byteLength;assert.ok(bytes<=131072,"Restart journal observation is bounded.");buffered+=decoder.decode(next.value,{stream:true});
      let separator:number;
      while((separator=buffered.indexOf("\n\n"))>=0){const frame=buffered.slice(0,separator);buffered=buffered.slice(separator+2);if(!frame.includes("event: transaction\n"))continue;const data=frame.split("\n").find(line=>line.startsWith("data: "));assert.ok(data);restartEvents.push(journalEventSchema.parse(JSON.parse(data.slice(6))));assert.ok(restartEvents.length<=16);}
    }
  } finally {clearTimeout(deadline);await reader?.cancel();controller.abort();}
  const afterReads=snapshotSchema.parse((await owner.client.request(path+"/snapshot")).body);
  await proof("post-restart",{target,actorId:owner.actorId,encodedUrlBytes:Buffer.byteLength(maxUrl),saved,renewed,staleRestart:{status:staleRestart.status,body:staleRestart.body},restarted,restartedCurrent:{status:restartedCurrent.status,body:restartedCurrent.body},fieldPages,expectedIds,baseline,beforeReads,beforeRestart,restartCheckpoint,restartEvents,afterReads});
  assert.deepEqual(restartCheckpoint.state,beforeRestart.state);assert.deepEqual(restartCheckpoint.clock,beforeRestart.clock);assert.deepEqual(restartCheckpoint.run,beforeRestart.run);assert.equal(restartCheckpoint.runId,beforeRestart.runId);
  assert.deepEqual(restartEvents.map(value=>value.sequence),Array.from({length:restartCheckpoint.cursor.sequence-beforeRestart.cursor.sequence},(_,index)=>beforeRestart.cursor.sequence+index+1));
  assert.equal(restartEvents.filter(value=>value.type==="run.recovered").length,1);
  for(const event of restartEvents){assert.equal(event.runId,runId);assert.ok(event.type==="run.recovered"||event.type==="clock.changed");assert.deepEqual(event.changes,{updates:[],tombstones:[]});assert.equal(event.simulationTime,beforeRestart.clock.simulationTime);}
  assert.deepEqual(afterReads,restartCheckpoint,"All post-restart original/verification/query/stream reads preserve exact Native checkpoint, including cursor.");
  t.diagnostic(JSON.stringify({boundary:"26 actual exact-original witnesses over real HTTP",encodedUrlBytes:Buffer.byteLength(maxUrl),max:26,fieldRows:localRows.length,recoveryEvents:restartEvents.map(value=>({sequence:value.sequence,type:value.type,operationId:value.operationId})),current:current.status,restartedCurrent:restartedCurrent.status}));
});
