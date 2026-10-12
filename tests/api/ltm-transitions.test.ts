import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { gateTaskPermissions, gateTaskConstraints } from "../support/agent-gate-fixture.js";
import { awaitTask, taskMutation, taskRoot, agentTargetQuery } from "../support/agent-task-fixture.js";
import { gateReviewRequestPayloadSchema, gateReviewPayloadSchema, FULL_RUN_READ_CAPABILITIES, type AdministrationModelIntent, canonicalAgentTaskRequest, agentTaskCreateSchema } from "@airline/contracts";
import { createHash, randomUUID } from "node:crypto";
import { get as getHttp, type IncomingMessage } from "node:http";
import { customerProjectionSchema, customerSchemaEventSchema } from "@airline/contracts";
import { ltmEnvironmentFixture, operationsPath as root } from "../support/ltm-environment-fixture.js";
const rollingTimetable = { version:1, policy:"ltm-operations-v1", residentLegLimit:3, pendingWorkLimit:12000, snapshotByteLimit:16777216 };

async function waitFor<T>(read:()=>Promise<T>,matches:(value:T)=>boolean,message:string,timeout=60000){const deadline=Date.now()+timeout;let value:T;do{value=await read();if(matches(value))return value;await delay(25);}while(Date.now()<deadline);throw Error(message+JSON.stringify(value!));}

async function administrationChange(fixture: Awaited<ReturnType<typeof ltmEnvironmentFixture>>, intent: AdministrationModelIntent) {
  const administrator=await fixture.client(intent.kind==="account-lifecycle"?"operator":"administrator"), path=root+"/platform/agent-tasks", installationId=intent.kind==="account-lifecycle"?fixture.operatorInstallationId:fixture.installationId;assert.ok(installationId);
  fixture.model.enqueue({intents:[intent]});
  const planned=await administrator.client.request(path,{requestId:randomUUID(),installationId,goal:"Apply the exact requested current LTM authority change."},{headers:administrator.headers});
  assert.equal(planned.status,201,JSON.stringify(planned.body));assert.equal(planned.body.status,"awaiting-approval");
  const approved=await administrator.client.request(`${path}/${planned.body.id}/approve`,{requestId:randomUUID(),expectedRevision:planned.body.revision,planDigest:planned.body.planDigest},{headers:administrator.headers});assert.equal(approved.status,200);
  const executed=await administrator.client.request(`${path}/${planned.body.id}/execute`,{expectedRevision:approved.body.revision,planDigest:planned.body.planDigest,secrets:[]},{headers:administrator.headers});assert.equal(executed.status,200);
  const current=await waitFor(()=>administrator.client.request(`${path}/${planned.body.id}`),reply=>reply.body.status==="completed","Approved exact authority change must finish.",10000);
  return current.body;
}

for (const assistance of [false,true]) test(`retired delegated ${assistance ? "hold and assistance" : "hold"} originals reject replaced current grants across actual Gate admission awaits`,{timeout:240000},async t=>{
  const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:100},true,true,undefined,{rollingTimetable},{operator:assistance});
  const admin=await fixture.client("administrator"),owner=await fixture.client("desk"),facilitator=await fixture.client("facilitator"),environment=fixture.resources.workspaces.operations;
  const selected=await owner.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:owner.headers});assert.equal(selected.status,200,JSON.stringify(selected.body));
  assert.equal((await facilitator.client.request(`${root}/environments/${environment.environmentId}/select`,{},{headers:facilitator.headers})).status,200);
  const runId=selected.body.runId,path=`${root}/runs/${runId}`;
  const workstation=await facilitator.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:facilitator.headers});assert.equal(workstation.status,201);
  const nativeEnvelopes: {command:string;payload:unknown;expected:unknown;operationId:string;workstationId:string}[]=[];
  const command=(command:string,payload={},expected={})=>{const envelope={command,payload,expected,operationId:randomUUID(),workstationId:workstation.body.workstationId};nativeEnvelopes.push(envelope);return facilitator.client.request(path+"/commands",envelope,{headers:facilitator.headers});};
  assert.equal((await command("pause")).body.outcome.status,"committed");
  const target={kind:"workspace",tenantId:fixture.resources.tenantId,workspaceId:environment.workspaceId};
  const created=await taskMutation(admin.client,"/agent-installations",{contractVersion:1,requestId:randomUUID(),authorityTarget:target,profileId:"gate-operations.v1",profileVersion:1});assert.equal(created.status,201,JSON.stringify(created.body));
  const installation=created.body;
  const enabled=await taskMutation(admin.client,`/agent-installations/${installation.id}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:installation.revision,enabled:true},"PATCH");assert.equal(enabled.status,200,JSON.stringify(enabled.body));
  const grant=await taskMutation(admin.client,`/agent-installations/${installation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:0,permissions:gateTaskPermissions,domainConstraints:gateTaskConstraints},"PUT");assert.equal(grant.status,200,JSON.stringify(grant.body));
  const before=(await owner.client.request(path+"/snapshot")).body,person=before.state.passengerLegs.find((p:any)=>p.id==="pax-003-leg-102");assert.equal(person.hold.code,"REVIEW_REQUIRED");
  const resolved=await owner.client.request(taskRoot+"/agent-tasks/scopes",{contractVersion:1,profileId:"gate-operations.v1",authorityTarget:target,payload:{workspaceId:environment.workspaceId,runId,flightLegId:person.flightLegId,passengerLegId:person.id}},{headers:owner.headers});assert.equal(resolved.status,200,JSON.stringify(resolved.body));
  const scope=resolved.body.scope??resolved.body;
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
  const requestDigest=createHash("sha256").update(canonicalAgentTaskRequest("POST",taskRoot+"/agent-tasks",agentTaskCreateSchema.parse(input))).digest("hex"), admissionOriginalUrl=`${taskRoot}/agent-tasks/creations/${input.requestId}?target=${agentTargetQuery(target)}&digest=${requestDigest}`;
  const residentAdmissionOriginal=await owner.client.request(admissionOriginalUrl);assert.equal(residentAdmissionOriginal.status,200);
  const complete=await awaitTask(owner.client,taskId,value=>value.status==="completed"),action=complete.actions[0]!;assert.equal(action.state,"committed");assert.equal(complete.actions.length,assistance?2:1);
  const local=assistance?await assignment():undefined;if(local){assert.equal(local.contributionRevision,1);assert.equal(local.fields[0].value.value.value.id,owner.actorId);}
  const outcomePath=`${taskRoot}/agent-tasks/${taskId}/actions/${action.id}/outcome`,original=await owner.client.request(outcomePath);assert.equal(original.status,200,JSON.stringify(original.body));
  const changed=(await owner.client.request(path+"/snapshot")).body.state.passengerLegs.find((p:any)=>p.id===person.id);assert.equal(changed.hold,null);assert.equal(changed.revision,person.revision+1);assert.equal(changed.accepted,false);assert.equal(changed.boarded,false);
  for(const milestone of ["gate-departure","takeoff","landing","gate-arrival"]){const current=(await facilitator.client.request(path+"/snapshot")).body,flight=current.state.flights.find((f:any)=>f.id===person.flightLegId);const observed=await command("observeFlightMovement",{flightLegId:flight.id,milestone,observedAt:current.clock.simulationTime,...(milestone==="gate-arrival"?{station:flight.arrivalStation}:{})},{flightRevision:flight.revision});assert.equal(observed.body.outcome.status,"committed",JSON.stringify(observed.body));}
  const archive=await waitFor(()=>owner.client.request(path+"/archives/"+person.flightLegId),r=>r.status===200,"Observed gate arrival must retire exact graph.");assert.deepEqual(archive.body.state.passengerLegs.find((p:any)=>p.id===person.id),changed);assert.equal(archive.body.state.audit.filter((a:any)=>a.operationId===action.operationId).length,1);
  assert.ok(!(await owner.client.request(path+"/snapshot")).body.state.flights.some((f:any)=>f.id===person.flightLegId));
  if(assistance){const localAction=complete.actions.find(a=>a.toolId==="gate.assignAssistanceOwner")!,localRecovered=await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${localAction.id}/outcome`);t.diagnostic(JSON.stringify({localReceipt:localAction.receipt,localAfterRetirement:localRecovered}));assert.equal(localRecovered.status,200,JSON.stringify(localRecovered.body));assert.deepEqual(localRecovered.body.receipt,localAction.receipt);}
  assert.equal((await owner.client.request(`${taskRoot}/agent-tasks/${taskId}`)).status,403,"Resident task access remains closed after retirement.");
  assert.equal((await owner.client.request(admissionOriginalUrl)).status,403,"Generic request-admission original does not gain retired action authority.");
  const retiredScope=await owner.client.request(taskRoot+"/agent-tasks/scopes",{contractVersion:1,profileId:"gate-operations.v1",authorityTarget:target,payload:{workspaceId:environment.workspaceId,runId,flightLegId:person.flightLegId,passengerLegId:person.id}},{headers:owner.headers});assert.equal(retiredScope.status,403);
  const independentlyAuthorized = await facilitator.client.request(path+"/archives/"+person.flightLegId);
  assert.equal(independentlyAuthorized.status,200);
  let grantRevision=grant.body.revision;
  for (const saved of complete.actions) {
    const url=`${taskRoot}/agent-tasks/${taskId}/actions/${saved.id}/outcome`;
    const prior=await owner.client.request(url);assert.equal(prior.status,200);
    const held=fixture.hold(owner.actorId),pending=owner.client.request(url);
    await Promise.race([held.started,pending.then(reply=>{throw Error(`Original completed before real admission barrier: ${reply.status}`);}),delay(10000).then(()=>{throw Error("No real Gate admission await reached.");})]).catch(error=>{held.release();throw error;});
    try {
      const narrowed=await taskMutation(admin.client,`/agent-installations/${installation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:grantRevision,permissions:gateTaskPermissions.filter(p=>p!=="ai.core.gate.read"),domainConstraints:gateTaskConstraints},"PUT");
      assert.equal(narrowed.status,200,JSON.stringify(narrowed.body));
      for(const item of complete.actions){const denied=await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${item.id}/outcome`);assert.equal(denied.status,403);assert.equal(denied.body.receipt,undefined);}
      const restored=await taskMutation(admin.client,`/agent-installations/${installation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:narrowed.body.revision,permissions:gateTaskPermissions,domainConstraints:gateTaskConstraints},"PUT");
      assert.equal(restored.status,200,JSON.stringify(restored.body));grantRevision=restored.body.revision;
    } finally { held.release(); }
    const stale=await pending;
    t.diagnostic(JSON.stringify({cut:"Gate read grant revoke and regrant",heldStatus:stale.status,error:stale.body.error,actionId:saved.id,operationId:saved.operationId}));
    assert.equal(stale.status,409,"An original admitted before a grant replacement must not disclose after its await.");
    assert.equal(stale.body.error.code,"VIEW_REPLACEMENT_REQUIRED");assert.equal(stale.body.receipt,undefined);
    const fresh=await owner.client.request(url);assert.equal(fresh.status,200);assert.deepEqual(fresh.body,prior.body);
  }
  if (assistance) {
    for (const permission of ["schema.preview",...permissions.slice(2)]) {
      const assistanceReadable=permission==="customer.assistance.write";
      for (const saved of complete.actions) {
        const url=`${taskRoot}/agent-tasks/${taskId}/actions/${saved.id}/outcome`, prior=await owner.client.request(url);assert.equal(prior.status,200);
        const held=fixture.hold(owner.actorId,{key:"ui.gate"}), pending=owner.client.request(url);
        await Promise.race([held.started,pending.then(reply=>{throw Error(`Original completed before actual Gate await: ${reply.status}`);}),delay(10000).then(()=>{throw Error("No real assistance-specific Gate await.");})]).catch(error=>{held.release();throw error;});
        try {
          const narrowed=await admin.client.request(schema("grants"),{actorId:owner.actorId,permissions:permissions.filter(id=>id!==permission),airlines:["LTM"],stations:["JFK"]},{headers:admin.headers});assert.equal(narrowed.status,201);
          for (const item of complete.actions) {
            const fresh=await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${item.id}/outcome`);
            if(item.toolId==="gate.resolveSyntheticHold"||assistanceReadable){assert.equal(fresh.status,200);assert.deepEqual(fresh.body.receipt,item.receipt);}
            else {assert.ok([403,404].includes(fresh.status),JSON.stringify(fresh.body));assert.equal(fresh.body.receipt,undefined);assert.ok(!JSON.stringify(fresh.body).includes(item.operationId));t.diagnostic(JSON.stringify({cut:permission,boundary:"fresh assistance-specific read",status:fresh.status,error:fresh.body.error}));}
          }
          const listing=await owner.client.request(`${taskRoot}/agent-tasks/originals?target=${agentTargetQuery(target)}`);assert.equal(listing.status,200);assert.equal(listing.body.entries.length,1);if(!assistanceReadable)assert.equal(listing.body.entries[0].toolId,"gate.resolveSyntheticHold");else assert.ok(complete.actions.some(item=>item.id===listing.body.entries[0].actionId));
          assert.deepEqual(Object.keys(listing.body.entries[0]).sort(),["actionId","operationId","state","taskId","toolId"].sort());
          held.release();const stale=await pending;
          if(saved.toolId==="gate.resolveSyntheticHold"||assistanceReadable){assert.equal(stale.status,409,JSON.stringify(stale.body));assert.equal(stale.body.error.code,"VIEW_REPLACEMENT_REQUIRED");}
          else assert.ok([403,404].includes(stale.status),JSON.stringify(stale.body));
          assert.equal(stale.body.receipt,undefined);assert.ok(!JSON.stringify(stale.body).includes(saved.operationId));
          t.diagnostic(JSON.stringify({cut:permission,toolId:saved.toolId,heldStatus:stale.status,error:stale.body.error,freshHoldRemainsReadable:true,assistanceReadable}));
        } finally {
          held.release();const restored=await admin.client.request(schema("grants"),{actorId:owner.actorId,permissions,airlines:["LTM"],stations:["JFK"]},{headers:admin.headers});assert.equal(restored.status,201);
        }
        const fresh=await owner.client.request(url);assert.equal(fresh.status,200);assert.deepEqual(fresh.body,prior.body);
        assert.deepEqual((await facilitator.client.request(path+"/archives/"+person.flightLegId)).body,independentlyAuthorized.body);
      }
    }
  }
  if (assistance) {
    const cuts = [
      { name:"native-passenger-read", remove:{kind:"assign-grant",workspace:environment.workspaceId,account:"ltm.desk",role:"airport-agent",airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"],capabilities:FULL_RUN_READ_CAPABILITIES.filter(permission=>permission!=="passenger.read")}, restore:{kind:"assign-grant",workspace:environment.workspaceId,account:"ltm.desk",role:"airport-agent",airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"]} },
      { name:"participation", remove:{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.desk",role:"airport-agent",revoked:true}, restore:{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.desk",role:"airport-agent",revoked:false} },
      { name:"membership", remove:{kind:"withdraw-membership",tenant:target.tenantId,account:"ltm.desk",role:"member"}, restore:{kind:"assign-membership",tenant:target.tenantId,account:"ltm.desk",role:"member"} },
    ] satisfies {name:string;remove:AdministrationModelIntent;restore:AdministrationModelIntent}[];
    for (const cut of cuts) for(const saved of complete.actions){
      const url=`${taskRoot}/agent-tasks/${taskId}/actions/${saved.id}/outcome`, prior=await owner.client.request(url);assert.equal(prior.status,200);
      const held=fixture.hold(owner.actorId,{key:"ui.gate"}),pending=owner.client.request(url);
      await Promise.race([held.started,pending.then(reply=>{throw Error(`Original completed before actual authority barrier: ${reply.status}`);}),delay(10000).then(()=>{throw Error("No actual common authority barrier.");})]).catch(error=>{held.release();throw error;});
      try {
        const removed=await administrationChange(fixture,cut.remove);t.diagnostic(JSON.stringify({cut:cut.name,phase:"withdraw",administration:removed}));
        for(const item of complete.actions){const denied=await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${item.id}/outcome`);assert.equal(denied.status,403,JSON.stringify(denied.body));assert.equal(denied.body.receipt,undefined);assert.ok(!JSON.stringify(denied.body).includes(item.operationId));}
        assert.deepEqual((await facilitator.client.request(path+"/archives/"+person.flightLegId)).body,independentlyAuthorized.body);
        const restored=await administrationChange(fixture,cut.restore);t.diagnostic(JSON.stringify({cut:cut.name,phase:"restore",administration:restored}));
        if(cut.name==="membership"){
          for(const item of complete.actions)assert.equal((await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${item.id}/outcome`)).status,403,"Restoring membership does not restore revoked workspace grants.");
          const restoredGrant=await administrationChange(fixture,cuts[0]!.restore);t.diagnostic(JSON.stringify({cut:cut.name,phase:"explicit-workspace-grant-restoration",administration:restoredGrant}));
        }
        for(const item of complete.actions){const current=await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${item.id}/outcome`);assert.equal(current.status,200);assert.deepEqual(current.body.receipt,item.receipt);t.diagnostic(JSON.stringify({cut:cut.name,phase:"independently-current-before-held-release",status:current.status,original:current.body}));}
      }finally{held.release();}
      const stale=await pending;assert.equal(stale.status,409,JSON.stringify(stale.body));assert.equal(stale.body.error.code,"VIEW_REPLACEMENT_REQUIRED");assert.equal(stale.body.receipt,undefined);
      const fresh=await owner.client.request(url);assert.equal(fresh.status,200);assert.deepEqual(fresh.body,prior.body);t.diagnostic(JSON.stringify({cut:cut.name,toolId:saved.toolId,heldStatus:stale.status,freshStatus:fresh.status,error:stale.body.error,freshOriginal:fresh.body}));
    }
    for(const saved of complete.actions){
      const url=`${taskRoot}/agent-tasks/${taskId}/actions/${saved.id}/outcome`,prior=await owner.client.request(url);assert.equal(prior.status,200);
      const held=fixture.hold(owner.actorId,{key:"ui.gate"}),pending=owner.client.request(url);
      await Promise.race([held.started,pending.then(reply=>{throw Error(`Original completed before actual rollout barrier: ${reply.status}`);}),delay(10000).then(()=>{throw Error("No actual rollout barrier.");})]).catch(error=>{held.release();throw error;});
      try {
        fixture.setRollout("ui.gate",false);
        for(const item of complete.actions){const denied=await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${item.id}/outcome`);assert.equal(denied.status,403);assert.equal(denied.body.receipt,undefined);}
        const nativeOriginals=[];
        for(const envelope of nativeEnvelopes){const original=await facilitator.client.request(`${root}/originals/runs/${runId}/operations/${envelope.operationId}`);assert.equal(original.status,200);assert.deepEqual(original.body.envelope,envelope);nativeOriginals.push(original.body);}
        t.diagnostic(JSON.stringify({cut:"actual Gate rollout withdrawal",nativeOriginals}));
        held.release();const denied=await pending;assert.equal(denied.status,403);assert.equal(denied.body.receipt,undefined);
      }finally{held.release();fixture.setRollout("ui.gate",true);}
      const fresh=await owner.client.request(url);assert.equal(fresh.status,200);assert.deepEqual(fresh.body,prior.body);
    }
    const operator=await fixture.client("operator"),accountRoot=`${root}/platform/accounts`;
    let tenantPlanningNegativeObserved=false;
    async function accountChange(action:"disable"|"enable") {
      const listed=await operator.client.request(accountRoot+"?q=ltm.desk");assert.equal(listed.status,200);const account=listed.body.accounts.find((row:{actorId:string})=>row.actorId===owner.actorId);assert.ok(account);
      const direct=await admin.client.request(`${accountRoot}/${owner.actorId}`,{action,expectedRevision:account.authorizationRevision},{headers:admin.headers});t.diagnostic(JSON.stringify({cut:"account-lifecycle",boundary:"direct-configuration-workflow",status:direct.status,error:direct.body.error}));assert.equal(direct.status,409);assert.equal(direct.body.error.code,"AGENT_WORKFLOW_REQUIRED");
      if(!tenantPlanningNegativeObserved){
        fixture.model.enqueue({intents:[{kind:"account-lifecycle",account:"ltm.desk",action}]});
        const denied=await admin.client.request(root+"/platform/agent-tasks",{requestId:randomUUID(),installationId:fixture.installationId,goal:"Apply the exact requested account lifecycle change."},{headers:admin.headers});t.diagnostic(JSON.stringify({cut:"account-lifecycle",boundary:"tenant-scoped-planning",status:denied.status,error:denied.body.error}));assert.equal(denied.status,403,JSON.stringify(denied.body));assert.equal(denied.body.error.code,"AGENT_AUTHORITY_DENIED");
        const listed=await admin.client.request(root+"/platform/agent-tasks");assert.equal(listed.status,200);const owned=listed.body.tasks.filter((task:{goal:string})=>task.goal==="Apply the exact requested account lifecycle change.");
        for(const task of owned){assert.deepEqual(task.receipts,[]);const stopped=await admin.client.request(`${root}/platform/agent-tasks/${task.id}/stop`,{requestId:randomUUID(),expectedRevision:task.revision},{headers:admin.headers});assert.equal(stopped.status,200,JSON.stringify(stopped.body));t.diagnostic(JSON.stringify({cut:"account-lifecycle",boundary:"invocation-owned-denied-planning-cleanup",task,stopped:stopped.body}));}
        tenantPlanningNegativeObserved=true;
      }
      const administration=await administrationChange(fixture,{kind:"account-lifecycle",account:"ltm.desk",action});
      const after=await operator.client.request(accountRoot+"?q=ltm.desk");assert.equal(after.status,200);const current=after.body.accounts.find((row:{actorId:string})=>row.actorId===owner.actorId);assert.equal(current.authorizationRevision,account.authorizationRevision+1);assert.equal(current.enabled,action==="enable");t.diagnostic(JSON.stringify({cut:"account-lifecycle",action,operatorActorId:operator.actorId,administration,account:current}));
    }
    const pendingReads=[];
    try {
      for(const saved of complete.actions){
        const url=`${taskRoot}/agent-tasks/${taskId}/actions/${saved.id}/outcome`,prior=await owner.client.request(url);assert.equal(prior.status,200);
        const held=fixture.hold(owner.actorId,{key:"ui.gate"}),pending=owner.client.request(url);pendingReads.push({saved,url,prior,held,pending});
        await Promise.race([held.started,pending.then(reply=>{throw Error(`Original completed before actual credential barrier: ${reply.status}`);}),delay(10000).then(()=>{throw Error("No actual credential barrier.");})]).catch(error=>{held.release();throw error;});
      }
      await accountChange("disable");
      for(const item of complete.actions)assert.equal((await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${item.id}/outcome`)).status,401);
      await accountChange("enable");
      for(const item of complete.actions)assert.equal((await owner.client.request(`${taskRoot}/agent-tasks/${taskId}/actions/${item.id}/outcome`)).status,401,"Enable cannot renew the invalidated old session.");
      for(const item of pendingReads)item.held.release();
      for(const item of pendingReads){const stale=await item.pending;assert.equal(stale.status,401);assert.equal(stale.body.receipt,undefined);t.diagnostic(JSON.stringify({cut:"disable/enable fences each simultaneously held exact action",toolId:item.saved.toolId,heldStatus:stale.status,error:stale.body.error}));}
      const login=await owner.client.login("ltm.desk");t.diagnostic(JSON.stringify({boundary:"independent renewed named session",status:login.status,error:login.body.error,retryAfter:login.headers.get("retry-after")}));assert.equal(login.status,200);owner.headers["X-CSRF-Token"]=(await owner.client.session()).body.csrfToken;
      for(const item of pendingReads){const fresh=await owner.client.request(item.url);assert.equal(fresh.status,200);assert.deepEqual(fresh.body,item.prior.body);t.diagnostic(JSON.stringify({cut:"disable/enable renewed own-target positive",toolId:item.saved.toolId,status:fresh.status,original:fresh.body}));}
    }finally{for(const item of pendingReads)item.held.release();}

  }
  const discovery=`${taskRoot}/agent-tasks/originals?target=${agentTargetQuery(target)}`;
  const beforeDiscovery=await owner.client.request(discovery);assert.equal(beforeDiscovery.status,200);assert.equal(beforeDiscovery.body.entries.length,1);
  const selectedOperation=beforeDiscovery.body.entries[0].operationId;
  const listingHeld=fixture.hold(owner.actorId),listingPending=owner.client.request(discovery);
  await Promise.race([listingHeld.started,listingPending.then(reply=>{throw Error(`Listing completed before real admission barrier: ${reply.status}`);}),delay(10000).then(()=>{throw Error("No real listing authorization await reached.");})]).catch(error=>{listingHeld.release();throw error;});
  try {
    const narrowed=await taskMutation(admin.client,`/agent-installations/${installation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:grantRevision,permissions:gateTaskPermissions.filter(p=>p!=="ai.core.gate.read"),domainConstraints:gateTaskConstraints},"PUT");assert.equal(narrowed.status,200);
    const restored=await taskMutation(admin.client,`/agent-installations/${installation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:narrowed.body.revision,permissions:gateTaskPermissions,domainConstraints:gateTaskConstraints},"PUT");assert.equal(restored.status,200);
  } finally { listingHeld.release(); }
  const retiredListing=await listingPending;assert.equal(retiredListing.status,200);assert.ok(!retiredListing.body.entries.some((entry:any)=>entry.operationId===selectedOperation),"Listing cannot disclose the candidate whose authority was replaced across its actual await.");
  const currentDiscovery=await owner.client.request(discovery);assert.equal(currentDiscovery.status,200);assert.equal(currentDiscovery.body.entries[0].operationId,selectedOperation);
  assert.deepEqual((await facilitator.client.request(path+"/archives/"+person.flightLegId)).body,independentlyAuthorized.body,"Read fencing cannot alter archived effect counts or graph.");
});


async function nativeFieldsStream(client: { base: string; cookie: string }, path: string) {
  const frames: { frame: ReturnType<typeof customerSchemaEventSchema.parse>; bytes: number }[] = [];
  let response: IncomingMessage | undefined, pending = "", ended = false, closed = false, cancelled = false, failure: unknown;
  const ready = Promise.withResolvers<number>();
  const request = getHttp(new URL(path, client.base), { headers: { Cookie: client.cookie } }, reply => {
    response = reply; ready.resolve(reply.statusCode ?? 0); reply.setEncoding("utf8");
    reply.on("data", (chunk: string) => {
      pending += chunk;
      try {
        let boundary: number;
        while ((boundary = pending.indexOf("\n\n")) >= 0) {
          const raw = pending.slice(0, boundary); pending = pending.slice(boundary + 2);
          const lines = raw.split("\n"), event = lines.find(line => line.startsWith("event: "))?.slice(7), data = lines.find(line => line.startsWith("data: "))?.slice(6), id = lines.find(line => line.startsWith("id: "))?.slice(4);
          if (!event) continue;
          if (!data) throw Error("Actual Fields event omitted its data.");
          frames.push({ frame: customerSchemaEventSchema.parse({ event, ...(event === "context" ? {} : { id }), data: JSON.parse(data) }), bytes: Buffer.byteLength(raw) });
        }
      } catch (error) { failure = error; reply.destroy(); }
    });
    reply.on("end", () => { ended = true; }); reply.on("close", () => { closed = true; });
    reply.on("error", error => { if (!cancelled) failure = error; });
  });
  request.on("error", error => { if (!cancelled) { failure = error; ready.reject(error); } });
  const close = () => { cancelled = true; response?.destroy(); request.destroy(); };
  return { frames, status: ready.promise, ended: () => ended, closed: () => closed, failure: () => failure, pause: () => response?.pause(), resume: () => response?.resume(), close };
}

for (const mode of ["unchanged", "withdrawn", "abandoned", "slow"] as const) test(`large native LTM Fields stream rechecks ${mode} current authority at actual post-drain SDK revalidation`, { timeout: 240_000 }, async t => {
  const fixture = await ltmEnvironmentFixture(t, { schedulerIntervalMs: 100 }, false, false, undefined, { rollingTimetable: { ...rollingTimetable, residentLegLimit: 48 } });
  const owner = await fixture.client("desk"), admin = await fixture.client("administrator"), facilitator = await fixture.client("facilitator"), workspace = fixture.resources.workspaces.operations;
  const selected = await owner.client.request(`${root}/environments/${workspace.environmentId}/select`, {}, { headers: owner.headers }); assert.equal(selected.status, 200);
  await facilitator.client.request(`${root}/environments/${workspace.environmentId}/select`, {}, { headers: facilitator.headers });
  const path = `${root}/runs/${selected.body.runId}`, registered = await facilitator.client.request(path + "/workstations", { mode: "lobby", station: "JFK" }, { headers: facilitator.headers }); assert.equal(registered.status, 201);
  const command = (command: string, payload = {}, expected = {}) => facilitator.client.request(path + "/commands", { command, payload, expected, operationId: randomUUID(), workstationId: registered.body.workstationId }, { headers: facilitator.headers });
  assert.equal((await command("pause")).body.outcome.status, "committed");
  const before = (await owner.client.request(path + "/snapshot")).body;
  const fieldsRoot = `${root}/platform/workspaces/${workspace.workspaceId}/customer-schema`, params = new URLSearchParams({ namespace: `synthetic:${selected.body.runId}`, runId: selected.body.runId });
  for (const actorId of [owner.actorId, facilitator.actorId]) assert.equal((await admin.client.request(fieldsRoot + "/grants?namespace=synthetic:catalog", { actorId, permissions: ["schema.preview"], airlines: ["LTM"], stations: ["JFK", "BOS", "ORD", "ATL"] }, { headers: admin.headers })).status, 201);
  const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 100, reader: { versions: [1], features: [] } };
  const prior = await owner.client.request(`${fieldsRoot}/query?${params}`, query, { headers: owner.headers }); assert.equal(prior.status, 200); assert.equal(prior.body.records.length, before.state.flights.length); assert.ok(prior.body.records.length > 25);
  const evaluationStart = fixture.evaluations.length;
  // Admission, route witness and three pre-frame checks precede the drain witness.
  const held = fixture.hold(owner.actorId, { key: "ui.customer-fields", skip: 5 });
  const stream = await nativeFieldsStream(owner.client, `${fieldsRoot}/events?${params}&reader=${encodeURIComponent(JSON.stringify(query.reader))}`);
  t.after(async () => { held.release(); stream.close(); });
  try {
    await Promise.race([held.started, delay(10_000).then(() => { throw Error("No actual post-drain SDK await reached."); })]);
    assert.equal(await Promise.race([stream.status, delay(10_000).then(() => { throw Error("No already-admitted stream headers before barrier."); })]), 200);
    await waitFor(async () => stream.frames, frames => frames.some(item => item.frame.event === "snapshot"), "No already-admitted actual snapshot before post-drain barrier.", 10_000);
    const first = stream.frames[0]!; assert.equal(first.frame.event, "snapshot"); assert.equal(first.frame.data.records.length, 100); assert.ok(first.bytes > 65_536); const firstFrameId = first.frame.id;
    const evaluations = fixture.evaluations.slice(evaluationStart).filter(row => row.actorId === owner.actorId && row.key === "ui.customer-fields");
    assert.equal(evaluations.length, 6); assert.equal(evaluations[5]!.blocked, true); assert.equal(stream.ended(), false);
    t.diagnostic(JSON.stringify({ boundary: "initial authorized frame already received; held real post-drain SDK revalidation", firstFrameBytes: first.bytes, records: first.frame.data.records.length, evaluations }));
    if (mode === "slow") {
      stream.pause(); held.release();
      const receipts: { operationId: string; outcome: { status: string } }[] = [];
      let flight = before.state.flights.find((row: { departureStation: string }) => row.departureStation === "JFK"), quiet = 0, blockedAt = 0;
      const ownerEvaluations = () => fixture.evaluations.filter(row => row.actorId === owner.actorId && row.key === "ui.customer-fields").length;
      let count = ownerEvaluations();
      // Real dated-flight revisions produce real frames; no response/write hook is replaced.
      for (let index = 0; index < 128 && !blockedAt; index++) {
        const changed = await command("changeGate", { flightLegId: flight.id, gate: `S${String(index % 90 + 10)}` }, { flightRevision: flight.revision });
        assert.equal(changed.body.outcome.status, "committed"); receipts.push(changed.body); flight = { ...flight, revision: flight.revision + 1 };
        await delay(350); const next = ownerEvaluations(); quiet = next === count ? quiet + 1 : 0; count = next;
        if (quiet >= 4) blockedAt = Date.now();
      }
      assert.ok(blockedAt, "Actual paused reader must fill delivery before claiming a drain timeout.");
      const blockedCount = ownerEvaluations();
      // Timer sends coalesce while that admitted bounded page is waiting on real drain.
      await delay(31_000); assert.equal(ownerEvaluations(), blockedCount, "No additional protected projection can be admitted while the paused write waits or after timeout.");
      stream.resume();
      await waitFor(async () => stream.ended(), value => value, "Bounded real drain timeout must end after buffered admitted bytes are consumed.", 15_000);
      assert.equal(stream.failure(), undefined);
      const snapshot = (await facilitator.client.request(path + "/snapshot")).body;
      for (const receipt of receipts) assert.equal(snapshot.state.audit.filter((row: { operationId: string }) => row.operationId === receipt.operationId).length, 1);
      const last = receipts.at(-1)!; const original = await facilitator.client.request(`${root}/originals/runs/${selected.body.runId}/operations/${last.operationId}`); assert.equal(original.status, 200); assert.deepEqual(original.body.receipt, last);
      const fresh = await nativeFieldsStream(owner.client, `${fieldsRoot}/events?${params}&reader=${encodeURIComponent(JSON.stringify(query.reader))}`); t.after(() => fresh.close());
      assert.equal(await fresh.status, 200); await waitFor(async () => fresh.frames, frames => frames.some(item => item.frame.event === "snapshot"), "Fresh current reader must remain independently available after slow-reader timeout.", 10_000);
      const currentTyped = await owner.client.request(`${fieldsRoot}/snapshot?${params}&reader=${encodeURIComponent(JSON.stringify(query.reader))}`); assert.equal(currentTyped.status, 200);
      const currentProjection = customerProjectionSchema.parse(currentTyped.body), freshFrame = fresh.frames[0]!.frame;
      assert.equal(freshFrame.event, "snapshot"); assert.equal(freshFrame.id, currentProjection.cursor); assert.deepEqual(freshFrame.data.records, currentProjection.records);
      const flights = await owner.client.request(`${fieldsRoot}/query?${params}`, query, { headers: owner.headers }); assert.equal(flights.status, 200);
      const nativeFlight = snapshot.state.flights.find((row: { id: string }) => row.id === flight.id);
      const expectedId = createHash("sha256").update(JSON.stringify([fixture.resources.tenantId, `synthetic:${selected.body.runId}`, "flightLeg", nativeFlight.id])).digest("hex").slice(0, 32);
      const currentFlight = customerProjectionSchema.parse(flights.body).records.find(row => row.record.id === expectedId); assert.ok(currentFlight); assert.equal(currentFlight.record.kind, "flightLeg");
      if (currentFlight.record.kind !== "flightLeg") throw Error("Current exact flight query changed kind.");
      assert.equal(currentFlight.record.data.gate, nativeFlight.gate); assert.equal(nativeFlight.gate, `S${String((receipts.length - 1) % 90 + 10)}`);
      assert.equal(fresh.failure(), undefined); assert.equal(fresh.ended(), false); fresh.close();
      t.diagnostic(JSON.stringify({ boundary: "actual network-paused reader, bounded native revisions and real drain timeout", committedRevisions: receipts.length, blockedEvaluationCount: blockedCount, quietMilliseconds: Date.now() - blockedAt, admittedFrames: stream.frames.length, admittedBytes: stream.frames.reduce((total, item) => total + item.bytes, 0), ended: stream.ended() }));
    } else if (mode === "abandoned") {
      stream.close();
      await waitFor(async () => stream.closed(), value => value, "Abandoned actual reader must close its response.", 10_000);
      held.release();
      const fresh = await nativeFieldsStream(owner.client, `${fieldsRoot}/events?${params}&reader=${encodeURIComponent(JSON.stringify(query.reader))}`);
      t.after(() => fresh.close());
      assert.equal(await fresh.status, 200);
      await waitFor(async () => fresh.frames, frames => frames.some(item => item.frame.event === "snapshot"), "Fresh independently admitted reader must receive its own actual snapshot.", 10_000);
      const first = fresh.frames[0]!.frame; assert.equal(first.event, "snapshot"); const freshFrameId = first.id;
      assert.deepEqual((await facilitator.client.request(path + "/snapshot")).body.state, before.state, "Abandonment and replacement reads cannot create native effects.");
      const flight = before.state.flights.find((row: { departureStation: string }) => row.departureStation === "JFK");
      const changed = await command("changeGate", { flightLegId: flight.id, gate: "N10" }, { flightRevision: flight.revision }); assert.equal(changed.body.outcome.status, "committed");
      await waitFor(async () => fresh.frames, frames => frames.some(item => item.frame.event === "replacement" && item.frame.id !== freshFrameId), "Replacement reader must receive a real subsequent native change.", 10_000);
      assert.equal(stream.frames.length, 1, "Destroyed earlier response cannot deliver a later protected frame.");
      assert.equal(fresh.ended(), false); assert.equal(fresh.failure(), undefined);
      const original = await facilitator.client.request(`${root}/originals/runs/${selected.body.runId}/operations/${changed.body.operationId}`); assert.equal(original.status, 200); assert.deepEqual(original.body.receipt, changed.body);
      assert.equal((await facilitator.client.request(path + "/snapshot")).body.state.audit.filter((row: { operationId: string }) => row.operationId === changed.body.operationId).length, 1);
      t.diagnostic(JSON.stringify({ boundary: "actual reader destroyed while post-drain SDK await is held; fresh source remains live", closed: stream.closed(), abandonedFrames: stream.frames.length, freshFrames: fresh.frames.map(item => ({ event: item.frame.event, bytes: item.bytes })) }));
      fresh.close();
    } else if (mode === "withdrawn") {
      const cut = await admin.client.request(`${fieldsRoot}/grants/${owner.actorId}?namespace=synthetic:catalog`, undefined, { method: "DELETE", headers: admin.headers }); assert.equal(cut.status, 200);
      const denied = await owner.client.request(`${fieldsRoot}/query?${params}`, query, { headers: owner.headers }); assert.equal(denied.status, 403); assert.equal(denied.body.records, undefined);
      const allowed = await facilitator.client.request(`${fieldsRoot}/query?${params}`, query, { headers: facilitator.headers }); assert.equal(allowed.status, 200); assert.deepEqual(allowed.body.records.map((row: { record: { id: string } }) => row.record.id), prior.body.records.map((row: { record: { id: string } }) => row.record.id));
      held.release();
      await waitFor(async () => stream.ended(), value => value, "Current withdrawal must terminate stream after its context notice.", 10_000);
      assert.deepEqual(stream.frames.map(item => item.frame.event), ["snapshot", "context"]);
      const notice = stream.frames[1]!.frame; assert.equal(notice.event, "context");
      if (notice.event !== "context") throw Error("Withdrawn stream omitted its current-context notice.");
      assert.equal(notice.data.code, "VIEW_REPLACEMENT_REQUIRED");
      assert.deepEqual((await facilitator.client.request(path + "/snapshot")).body.state, before.state, "Read authority fencing cannot create native effects.");
    } else {
      held.release();
      const flight = before.state.flights.find((row: { departureStation: string }) => row.departureStation === "JFK");
      const changed = await command("changeGate", { flightLegId: flight.id, gate: "N09" }, { flightRevision: flight.revision }); assert.equal(changed.body.outcome.status, "committed");
      await waitFor(async () => stream.frames, frames => frames.some(item => item.frame.event === "replacement" && item.frame.id !== firstFrameId), "Current unchanged reader must receive actual subsequent replacement.", 10_000);
      const current = await owner.client.request(`${fieldsRoot}/query?${params}`, query, { headers: owner.headers }); assert.equal(current.status, 200);
      const projected = customerProjectionSchema.parse(current.body).records.find(row => row.record.kind === "flightLeg" && row.record.data.operatingCarrier === flight.operatingCarrier && row.record.data.operatingFlightNumber === flight.flightNumber && row.record.data.originDate === flight.originDate && row.record.data.departureStation === flight.departureStation)!;
      assert.equal(projected.record.kind, "flightLeg"); if (projected.record.kind !== "flightLeg") throw Error("Current typed flight identity changed kind."); assert.equal(projected.record.data.gate, "N09");
      assert.equal(stream.ended(), false);
      const original = await facilitator.client.request(`${root}/originals/runs/${selected.body.runId}/operations/${changed.body.operationId}`); assert.equal(original.status, 200); assert.deepEqual(original.body.receipt, changed.body);
      assert.equal((await facilitator.client.request(path + "/snapshot")).body.state.audit.filter((row: { operationId: string }) => row.operationId === changed.body.operationId).length, 1);
    }
    assert.equal(stream.failure(), undefined);
    t.diagnostic(JSON.stringify({ mode, events: stream.frames.map(item => ({ event: item.frame.event, id: item.frame.event === "context" ? undefined : item.frame.id, bytes: item.bytes })), ended: stream.ended() }));
  } finally { held.release(); stream.close(); }
});
