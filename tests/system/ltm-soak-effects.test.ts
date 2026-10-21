import { test } from "node:test";
import assert from "node:assert/strict";
import { verifySoakEffects, type SoakEffectAuditInput } from "../../scripts/lib/ltm-soak-effects.js";

test("public all-time audit rejects missing predeclared limits with a fixed sanitized error", async () => {
  await assert.rejects(verifySoakEffects({} as never), { message: "LTM_SOAK_EFFECT_AUDIT_INVALID_INPUT" });
});

import { createHash, randomUUID } from "node:crypto";
import { readFile, chmod, readdir, realpath, writeFile, mkdir, copyFile } from "node:fs/promises";
import { ltmEnvironmentFixture, operationsPath } from "../support/ltm-environment-fixture.js";

const limits = { maxDatabaseBytes: 67108864, maxTables: 200, maxRowsPerTable: 100000, maxTotalRows: 200000,
  maxCellBytes: 16777216, maxDecodedRecordBytes: 16777216, maxDecodedTotalBytes: 134217728, maxRunIds: 8, maxDurationMs: 20000 };

test("audit refuses a real provisioned WAL image before SQLite opens and preserves all bytes and files", {timeout:30000}, async t => {
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false);
  await chmod(fixture.lab.directory, 0o700); await chmod(fixture.lab.databasePath, 0o600);
  const before = await readFile(fixture.lab.databasePath), files = await readdir(fixture.lab.directory);
  const selected = fixture.resources.workspaces.operations;
  await assert.rejects(verifySoakEffects({ databasePath:await realpath(fixture.lab.databasePath),
    databaseDigest:createHash("sha256").update(before).digest("hex"), scope:{tenantId:fixture.resources.tenantId,
      workspaceId:selected.workspaceId, environmentId:selected.environmentId, runIds:[], provisioningKey:fixture.manifest.key,
      provisioningDigest:fixture.planDigest, carrier:"LTM", actors:fixture.accounts.map(a=>({actorId:a.actorId,role:a.role as SoakEffectAuditInput["scope"]["actors"][number]["role"],...(a.participation?{participation:a.participation as SoakEffectAuditInput["scope"]["actors"][number]["participation"]}:{})}))},
    plannedEffects:{version:1,originals:[],setup:[]}, limits }), {message:"LTM_SOAK_EFFECT_AUDIT_UNSAFE_BACKUP"});
  assert.deepEqual(await readFile(fixture.lab.databasePath), before);
  assert.deepEqual(await readdir(fixture.lab.directory), files);
});

import WebSocket from "ws";
import { once } from "node:events";
import { testOrigin } from "../api/helpers.js";
import { gateTaskPermissions, gateTaskConstraints } from "../support/agent-gate-fixture.js";
import { gateReviewRequestPayloadSchema, gateReviewPayloadSchema } from "@airline/contracts";
import { awaitTask, taskMutation, taskRoot } from "../support/agent-task-fixture.js";
import { DatabaseSync, backup } from "node:sqlite";
import { registerWorkLedgerScalar } from "../../apps/service/src/work-ledger-json.js";
import { join } from "node:path";
import { recoveryProcess } from "../support/ltm-recovery-process.js";
import { ProductClient } from "../support/product-identity.js";
import { setTimeout as delay } from "node:timers/promises";

function canonical(value:unknown):string {
  if(Array.isArray(value))return `[${value.map(canonical).join(",")}]`;
  if(value&&typeof value==="object")return `{${Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical((value as Record<string,unknown>)[k])).join(",")}}`;
  return JSON.stringify(value)??"null";
}
const digest=(value:unknown)=>createHash("sha256").update(canonical(value)).digest("hex");

test("a sealed real CLI bootstrap verifies exact prequiet rows, then rejects a new unplanned authority row", {timeout:30000}, async t=>{
  const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:50},true);
  const owner=await fixture.client("desk"),selectedEnvironment=fixture.resources.workspaces.operations;
  const selectedRun=await owner.client.request(`${operationsPath}/environments/${selectedEnvironment.environmentId}/select`,{},{headers:owner.headers});assert.equal(selectedRun.status,200);
  const runId=String(selectedRun.body.runId),path=`${operationsPath}/runs/${runId}`;
  const registration=await owner.client.request(path+"/workstations",{mode:"lobby",station:"JFK"},{headers:owner.headers});assert.equal(registration.status,201);
  const snapshot=(await owner.client.request(path+"/snapshot")).body;
  const passenger=snapshot.state.passengerLegs.find((p:any)=>!p.boarded),coupon=snapshot.state.coupons.find((c:any)=>c.id===passenger.couponId);
  const seat=snapshot.state.seats.find((s:any)=>s.flightLegId===passenger.flightLegId&&s.cabin===coupon.cabin&&!s.passengerLegId);
  const envelope={operationId:randomUUID(),workstationId:registration.body.workstationId,command:"assignSeat",payload:{passengerLegId:passenger.id,seat:seat.label},expected:{passengerLegRevision:passenger.revision,targetSeatRevision:seat.revision}};
  const operated=await owner.client.request(path+"/commands",envelope,{headers:owner.headers});assert.equal(operated.status,200);assert.equal(operated.body.outcome.status,"committed");assert.equal(operated.body.outcome.code,"OK");
  const outputState=(await owner.client.request(path+"/snapshot")).body.state,outputLeg=outputState.passengerLegs.find((p:any)=>p.accepted&&p.boardingDocumentId),outputDocument=outputState.boardingDocuments.find((d:any)=>d.id===outputLeg.boardingDocumentId),outputWorkstation=outputState.workstations.find((w:any)=>w.id===registration.body.workstationId),outputPrinter=outputState.devices.find((d:any)=>d.type==="passPrinter"&&outputWorkstation.deviceIds.includes(d.id));
  assert.ok(outputPrinter);
  const outputEnvelope={operationId:randomUUID(),command:"printDocument",workstationId:registration.body.workstationId,expected:{documentRevision:outputDocument.revision},payload:{documentId:outputDocument.id,documentKind:"pass",deviceId:outputPrinter.id}};
  const output=await owner.client.request(path+"/commands",outputEnvelope,{headers:owner.headers});assert.equal(output.status,200);assert.equal(output.body.outcome.status,"committed");
  const outputJob=output.body.changes.updates.find((u:any)=>u.collection==="printJobs").entity;
  const deadline=Date.now()+5000;let outputResult;
  do {outputResult=(await owner.client.request(path+"/snapshot")).body.state.printJobs.find((j:any)=>j.id===outputJob.id);if(outputResult?.state!=="pending")break;await new Promise(resolve=>setTimeout(resolve,20));}while(Date.now()<deadline);
  assert.equal(outputResult?.state,"succeeded");
  const admin=await fixture.client("administrator"),schemaRoot=`${operationsPath}/platform/workspaces/${selectedEnvironment.workspaceId}/customer-schema`,params=new URLSearchParams({namespace:`synthetic:${runId}`,runId}),schema=(route:string)=>`${schemaRoot}/${route}?${params}`;
  const fieldId=`custom.${fixture.resources.tenantId}.audit-note`,rights=["customer.audit-note.read","customer.audit-note.write"];
  for(const id of rights)assert.equal((await admin.client.request(schema("registry"),{id,label:id},{headers:admin.headers})).status,201);
  const field={fieldId,namespace:`custom.${fixture.resources.tenantId}`,tenantId:fixture.resources.tenantId,entityKind:"passengerLeg",definitionRevision:1,label:"Audit note",meaning:"Synthetic audit fixture",owner:"local",localScope:"tenant",type:{kind:"text",minLength:0,maxLength:80},nullable:true,applicability:{airlines:["LTM"],stations:["JFK"],workspaceIds:[]},permissions:{read:[rights[0]],write:[rights[1]],search:[],export:[],ai:[]},dependencies:[],lifecycle:"active"};
  assert.equal((await admin.client.request(schema("publish"),{expectedActiveRevision:0,bundle:{contractVersion:1,tenantId:fixture.resources.tenantId,bundleId:"audit-note-fixture",revision:1,fields:[field],forms:[],layouts:[],packs:[],mappings:[]}},{headers:admin.headers})).status,201);
  assert.equal((await admin.client.request(schema("grants"),{actorId:owner.actorId,permissions:["schema.preview",...rights],airlines:["LTM"],stations:["JFK"]},{headers:admin.headers})).status,201);
  const queried=await owner.client.request(schema("query"),{contractVersion:1,kind:"passengerLeg",fields:{required:[fieldId],optional:[]},filters:[],sorts:[],limit:100,reader:{versions:[1],features:[]}},{headers:owner.headers});assert.equal(queried.status,200);
  const record=queried.body.records[0].record,context=(await owner.client.request(schema("context"))).body;
  const fieldEnvelope={operationId:randomUUID(),entity:{tenantId:fixture.resources.tenantId,namespace:record.namespace,kind:record.kind,id:record.id},scope:{tenantId:fixture.resources.tenantId,installationId:context.installation.id,environment:context.installation.environment,...context.synthetic},schemaRevision:1,expectedContributionRevision:0,changes:[{fieldId,definitionRevision:1,op:"set",value:{state:"known",value:{type:"text",value:"synthetic-audit-note"}}}]};
  const edited=await owner.client.request(schema("edits"),fieldEnvelope,{headers:owner.headers});assert.equal(edited.status,201);assert.equal(edited.body.status,"committed");assert.equal(edited.body.contributionRevision,1);
  const gateRegistration=await owner.client.request(path+"/workstations",{mode:"gate",station:"JFK"},{headers:owner.headers});assert.equal(gateRegistration.status,201);
  const current=(await owner.client.request(path+"/snapshot")).body,receiving=current.state.flights.find((f:any)=>f.departureStation==="JFK"&&f.mode!=="closed"),reader=current.state.devices.find((d:any)=>d.id===gateRegistration.body.readerId);
  const bindEnvelope={operationId:randomUUID(),command:"bindReader",workstationId:gateRegistration.body.workstationId,payload:{flightLegId:receiving.id,readerId:reader.id},expected:{flightRevision:receiving.revision,readerBindingRevision:reader.bindingRevision??1}};
  const bound=await owner.client.request(path+"/commands",bindEnvelope,{headers:owner.headers});assert.equal(bound.status,200,bound.body.error?.code??bound.body.outcome?.code);assert.equal(bound.body.outcome.status,"committed");
  const readinessEnvelopes=[];
  for(const task of ["gatePrepared","aircraftAcknowledged","readerAcknowledged"]) {
    const state=(await owner.client.request(path+"/snapshot")).body.state,flight=state.flights.find((f:any)=>f.id===receiving.id),device=state.devices.find((d:any)=>d.id===reader.id);
    const readyEnvelope={operationId:randomUUID(),command:"acknowledgeReadiness",workstationId:gateRegistration.body.workstationId,payload:{flightLegId:receiving.id,readerId:reader.id,task},expected:{flightRevision:flight.revision,readerBindingRevision:device.bindingRevision??1}};
    const ready=await owner.client.request(path+"/commands",readyEnvelope,{headers:owner.headers});assert.equal(ready.status,200);assert.equal(ready.body.outcome.status,"committed");readinessEnvelopes.push({envelope:readyEnvelope,receipt:ready.body});
  }
  const enrolled=await owner.client.request(path+"/scanner/gates",{workstationId:gateRegistration.body.workstationId,gateInstanceId:randomUUID()},{headers:owner.headers});assert.equal(enrolled.status,201);
  async function peer(parameters:Record<string,string>) {
    const socket=new WebSocket(owner.client.base.replace(/^http/,"ws")+path+"/scanner/socket?"+new URLSearchParams(parameters),{headers:{Cookie:owner.client.cookie,Origin:testOrigin},maxPayload:65536});
    socket.on("error",()=>{});await once(socket,"open",{signal:AbortSignal.timeout(5000)});return socket;
  }
  const gatePeer=await peer({role:"gate",contextId:enrolled.body.gateContextId,token:enrolled.body.gateToken});t.after(()=>gatePeer.terminate());
  const paired=await owner.client.request(path+"/scanner/pairings",{gateContextId:enrolled.body.gateContextId,flightLegId:receiving.id,replace:false},{headers:owner.headers});assert.equal(paired.status,201);
  const passLeg=current.state.passengerLegs.find((p:any)=>p.flightLegId===receiving.id&&p.accepted&&p.boardingDocumentId);assert.ok(passLeg);
  const rendered=await owner.client.request(path+`/scanner/pairings/${paired.body.pairing.id}/passes/${passLeg.id}`);assert.equal(rendered.status,200);assert.equal(rendered.body.barcode.mediaType,"image/png");assert.equal(rendered.body.profile,"ltm-bcbp-v1");
  const emulator=await peer({role:"emulator",pairingId:paired.body.pairing.id,token:paired.body.emulatorToken});t.after(()=>emulator.terminate());
  const scannerState=(await owner.client.request(path+"/scanner/state?gateContextId="+enrolled.body.gateContextId)).body;
  const armed=await owner.client.request(path+"/scanner/arm",{gateContextId:enrolled.body.gateContextId,pairingId:paired.body.pairing.id,armVersion:scannerState.armVersion},{headers:owner.headers});assert.equal(armed.status,200,armed.body.error?.code);assert.equal(armed.body.canScan,true);
  const scanId=randomUUID(),rawPayload="malformed-synthetic-audit-fixture";
  const scanned=new Promise<any>((accept,reject)=>{const timer=setTimeout(()=>reject(Error("Synthetic scanner outcome timed out")),5000);emulator.on("message",data=>{const frame=JSON.parse(String(data));if(frame.type==="scan"&&frame.scan.scanId===scanId&&frame.scan.status==="rejected"){clearTimeout(timer);accept(frame.scan);}});});
  emulator.send(JSON.stringify({type:"scan",scanId,armId:armed.body.armId,rawPayload}));const scanReceipt=await scanned;assert.equal(scanReceipt.status,"rejected");assert.equal(scanReceipt.receipt,null);assert.equal(scanReceipt.operationId,null);
  emulator.terminate();gatePeer.terminate();
  const target={kind:"workspace",tenantId:fixture.resources.tenantId,workspaceId:selectedEnvironment.workspaceId};
  const gateInstalled=await taskMutation(admin.client,"/agent-installations",{contractVersion:1,requestId:randomUUID(),authorityTarget:target,profileId:"gate-operations.v1",profileVersion:1});assert.equal(gateInstalled.status,201);
  const gateInstallation=gateInstalled.body;
  assert.equal((await taskMutation(admin.client,`/agent-installations/${gateInstallation.id}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:gateInstallation.revision,enabled:true},"PATCH")).status,200);
  assert.equal((await taskMutation(admin.client,`/agent-installations/${gateInstallation.id}/grants/${owner.actorId}`,{contractVersion:1,requestId:randomUUID(),expectedRevision:0,permissions:gateTaskPermissions,domainConstraints:gateTaskConstraints},"PUT")).status,200);
  const held=(await owner.client.request(path+"/snapshot")).body.state.passengerLegs.find((p:any)=>p.hold?.code==="REVIEW_REQUIRED");assert.ok(held);
  const resolvedScope=await owner.client.request(taskRoot+"/agent-tasks/scopes",{contractVersion:1,profileId:"gate-operations.v1",authorityTarget:target,payload:{workspaceId:selectedEnvironment.workspaceId,runId,flightLegId:held.flightLegId,passengerLegId:held.id}},{headers:owner.headers});assert.equal(resolvedScope.status,200);
  const gateStarted=await taskMutation(owner.client,"/agent-tasks",{contractVersion:1,requestId:randomUUID(),installationId:gateInstallation.id,authorityTarget:target,profileId:"gate-operations.v1",scope:resolvedScope.body.scope??resolvedScope.body,goal:"Resolve the exact synthetic hold.",recipeId:"gate.single-exception.v1",recipeVersion:1,recipeInput:{requestedRemedies:["resolveSyntheticHold"]},mode:"resolve",mandate:{durationSeconds:1800,allowedEffects:["gate.resolveSyntheticHold"]}});assert.equal(gateStarted.status,201);
  const waiting=await awaitTask(owner.client,gateStarted.body.taskId,v=>v.reviewRequests.length===1),review=waiting.reviewRequests[0]!,metadata=gateReviewRequestPayloadSchema.parse(review.payload);
  const submitted=await taskMutation(owner.client,`/agent-tasks/${waiting.taskId}/reviews`,{contractVersion:1,requestId:randomUUID(),expectedRevision:waiting.revision,reviewRequestId:review.id,reviewTypeId:review.reviewTypeId,reviewVersion:review.reviewVersion,payload:gateReviewPayloadSchema.parse({passengerLegRevision:metadata.passengerLegRevision,holdFingerprint:metadata.holdFingerprint,procedureId:metadata.procedureId,procedureVersion:metadata.procedureVersion,evidenceReferenceIds:metadata.evidenceReferenceIds,decision:"cleared",note:"Synthetic review evidence recorded."})});assert.equal(submitted.status,201);
  const preparedGate=await awaitTask(owner.client,waiting.taskId,v=>v.status==="waiting_approval"),proposal=preparedGate.proposals.find(p=>p.state==="prepared")!;
  assert.equal((await taskMutation(owner.client,`/agent-tasks/${waiting.taskId}/decisions`,{contractVersion:1,requestId:randomUUID(),expectedRevision:preparedGate.revision,proposalId:proposal.id,proposalRevision:proposal.revision,proposalDigest:proposal.digest,mandateId:proposal.mandateId,mandateRevision:proposal.mandateRevision,decision:"approve"})).status,201);
  const gateCompleted=await awaitTask(owner.client,waiting.taskId,v=>v.status==="completed"),gateAction=gateCompleted.actions[0]!;assert.equal(gateAction.state,"committed");
  fixture.model.enqueue({intents:[{kind:"assign-grant",workspace:selectedEnvironment.workspaceId,account:"ltm.member",role:"airport-agent",airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"]}]});
  const administrationPath=operationsPath+"/platform/agent-tasks";
  const planned=await admin.client.request(administrationPath,{requestId:randomUUID(),installationId:fixture.installationId,goal:"Reaffirm the exact existing synthetic member grant."},{headers:admin.headers});assert.equal(planned.status,201);assert.equal(planned.body.status,"awaiting-approval");
  const approved=await admin.client.request(`${administrationPath}/${planned.body.id}/approve`,{requestId:randomUUID(),expectedRevision:planned.body.revision,planDigest:planned.body.planDigest},{headers:admin.headers});assert.equal(approved.status,200);
  const executed=await admin.client.request(`${administrationPath}/${planned.body.id}/execute`,{expectedRevision:approved.body.revision,planDigest:planned.body.planDigest,secrets:[]},{headers:admin.headers});assert.equal(executed.status,200);
  const completedWorkflow=(await admin.client.request(`${administrationPath}/${planned.body.id}`)).body;
  const adminTask=await awaitTask(admin.client,completedWorkflow.receipts[0].authorizationId,v=>v.status==="completed"),adminAction=adminTask.actions[0]!;
  assert.equal(adminAction.state,"committed");assert.equal(adminAction.toolId,"admin.grant.assign");
  await fixture.lab.stop();await chmod(fixture.lab.directory,0o700);
  const destination=join(fixture.lab.directory,"sealed.sqlite"), source=new DatabaseSync(fixture.lab.databasePath,{readOnly:true});
  try {await backup(source,destination);} finally {source.close();}
  // Backup preparation owns normalization before sealing. The auditor never does it.
  const prepared=new DatabaseSync(destination);prepared.exec("PRAGMA journal_mode=DELETE");
  const input=frozenFixtureInput(prepared,fixture,runId,adminAction);input.databasePath=await realpath(destination);
  prepared.close();await chmod(destination,0o600);
  const before=await readFile(destination);input.databaseDigest=createHash("sha256").update(before).digest("hex");
  const files=await readdir(fixture.lab.directory);
  await assert.rejects(verifySoakEffects(input),{message:"LTM_SOAK_EFFECT_AUDIT_UNKNOWN_AUTHORITY"});
  input.plannedEffects.originals.push({domain:"native",actorId:owner.actorId,operationId:envelope.operationId,runId,
    envelopeDigest:digest(envelope),receiptDigest:digest(operated.body),expectedStatus:"committed",expectedCode:"OK",effectBindings:[]});
  input.plannedEffects.originals.push({domain:"native",actorId:owner.actorId,operationId:outputEnvelope.operationId,runId,envelopeDigest:digest(outputEnvelope),receiptDigest:digest(output.body),expectedStatus:"committed",effectBindings:[]});
  input.plannedEffects.originals.push({domain:"agent",actorId:gateAction.execution.agentActorId,operationId:gateAction.operationId,installationId:gateAction.execution.agentInstallationId,envelopeDigest:digest(gateAction.intent),receiptDigest:digest({state:gateAction.state,...gateAction.receipt}),expectedStatus:"committed",effectBindings:[]});
  const originalCopy=new DatabaseSync(destination,{readOnly:true});let gateNative;try {gateNative=JSON.parse(String(originalCopy.prepare("SELECT envelope FROM receipts WHERE run_id=? AND operation_id=?").get(runId,gateAction.operationId)!.envelope));}finally{originalCopy.close();}
  input.plannedEffects.originals.push({domain:"native",actorId:gateAction.execution.agentActorId,operationId:gateAction.operationId,runId,envelopeDigest:digest(gateNative),receiptDigest:digest(gateAction.receipt!.payload.receipt),expectedStatus:"committed",effectBindings:[]});
  input.plannedEffects.originals.push({domain:"fields",actorId:owner.actorId,operationId:fieldEnvelope.operationId,runId,
    installationId:fieldEnvelope.scope.installationId,envelopeDigest:digest(fieldEnvelope),receiptDigest:digest(edited.body),expectedStatus:"committed",effectBindings:[]});
  input.plannedEffects.originals.push({domain:"native",actorId:owner.actorId,operationId:bindEnvelope.operationId,runId,
    envelopeDigest:digest(bindEnvelope),receiptDigest:digest(bound.body),expectedStatus:"committed",effectBindings:[]});
  for(const ready of readinessEnvelopes) input.plannedEffects.originals.push({domain:"native",actorId:owner.actorId,operationId:ready.envelope.operationId,runId,envelopeDigest:digest(ready.envelope),receiptDigest:digest(ready.receipt),expectedStatus:"committed",effectBindings:[]});
  input.plannedEffects.originals.push({domain:"scanner",actorId:owner.actorId,operationId:scanId,runId,
    envelopeDigest:digest({scanId,pairingId:paired.body.pairing.id,armId:armed.body.armId,rawPayload}),receiptDigest:digest(scanReceipt),expectedStatus:"rejected",expectedCode:scanReceipt.error.code,effectBindings:[]});
  const receipt=await verifySoakEffects(input);
  assert.equal(receipt.complete,true);assert.equal(receipt.scopeDigest,digest(input.scope));assert.ok(receipt.examinedRows>70);
  assert.deepEqual(receipt.generationInventory.admissions,[]);assert.deepEqual(receipt.generationInventory.manifests,[]);
  assert.equal(Reflect.get(receipt.generationInventory,"selectedRunDigest"),createHash("sha256").update(runId).digest("hex"));
  assert.equal(receipt.forbiddenEmployeeEffects,0);assert.deepEqual(await readFile(destination),before);assert.deepEqual(await readdir(fixture.lab.directory),files);
  await t.test("every format5 physical payload and work row is included in the independent census",async()=>{
    const db=new DatabaseSync(destination,{readOnly:true});try{const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();let count=0;for(const row of tables){assert.match(String(row.name),/^[a-z_]+$/);count+=Number(db.prepare(`SELECT count(*) AS n FROM "${row.name}"`).get()!.n);}assert.equal(receipt.examinedRows,count);assert.equal(Number(db.prepare('SELECT count(*) AS n FROM run_payloads').get()!.n),2*Number(db.prepare('SELECT count(*) AS n FROM runs').get()!.n));assert.ok(Number(db.prepare('SELECT count(*) AS n FROM run_work_read').get()!.n)>0);}finally{db.close();}
  });
  await t.test("format5 missing last work never becomes empty work",async()=>{await damage("DELETE FROM run_work_order WHERE rowid=(SELECT rowid FROM run_work_order ORDER BY ordinal DESC LIMIT 1)","LTM_SOAK_EFFECT_AUDIT_CONTRADICTION");});
  await t.test("format5 deleting all work cannot conceal unchanged parent count",async()=>{await damage("DELETE FROM run_work_order","LTM_SOAK_EFFECT_AUDIT_CONTRADICTION");});
  await t.test("format5 orphan payload cannot hide outside selected run",async()=>{await damage("PRAGMA foreign_keys=OFF;INSERT INTO run_payloads VALUES('unknown','state','{}')","LTM_SOAK_EFFECT_AUDIT_CONTRADICTION");});
  await t.test("format5 extra kind cannot be accepted as unused metadata",async()=>{await damage("PRAGMA ignore_check_constraints=ON;INSERT INTO run_payloads SELECT id,'extra','{}' FROM runs LIMIT 1","LTM_SOAK_EFFECT_AUDIT_CONTRADICTION");});
  await t.test("format5 nontext payload refuses without a logical default",async()=>{await damage("UPDATE run_payloads SET value=zeroblob(2) WHERE kind='state'","LTM_SOAK_EFFECT_AUDIT_CONTRADICTION");});
  await t.test("actual immutable SQLite open reads a sealed copy without acquiring a competing lock",async()=>{
    const blocker=new DatabaseSync(destination);blocker.exec("BEGIN EXCLUSIVE");
    try {assert.equal((await verifySoakEffects(input)).complete,true);}finally{blocker.exec("ROLLBACK");blocker.close();}
    assert.deepEqual(await readFile(destination),before);assert.deepEqual(await readdir(fixture.lab.directory),files);
  });
  await t.test("forensic 10000-row journal census stays within the declared deadline without writes",async()=>{
    // This disposable mutation measures bounded traversal only. It earns no source progress or soak coverage.
    const writable=new DatabaseSync(destination),run=writable.prepare("SELECT sequence,clock FROM runs WHERE id=?").get(runId)!,clock=JSON.parse(String(run.clock));
    const insert=writable.prepare("INSERT INTO journal(run_id,sequence,created,event) VALUES(?,?,?,?)");
    writable.exec("BEGIN");
    for(let index=1;index<=10000;index++) {const sequence=Number(run.sequence)+index;insert.run(runId,sequence,index,JSON.stringify({schemaVersion:1,runId,sequence,simulationTime:clock.simulationTime,wallTime:clock.simulationTime,operationId:`forensic-clock-${index}`,type:"clock.changed",changes:{updates:[],tombstones:[]}}));}
    writable.prepare("UPDATE runs SET sequence=? WHERE id=?").run(Number(run.sequence)+10000,runId);writable.exec("COMMIT");writable.close();
    const censusBytes=await readFile(destination),altered={...input,databaseDigest:createHash("sha256").update(censusBytes).digest("hex")},started=performance.now();
    try {const result=await verifySoakEffects(altered);assert.equal(result.examinedRows,receipt.examinedRows+10000);assert.ok(performance.now()-started<limits.maxDurationMs);assert.deepEqual(await readFile(destination),censusBytes);} finally {await writeFile(destination,before,{mode:0o600});}
  });
  for(const field of ["maxDatabaseBytes","maxTables","maxRowsPerTable","maxTotalRows","maxCellBytes","maxDecodedRecordBytes","maxDecodedTotalBytes","maxDurationMs"] as const) {
    await t.test(`required ${field} bounds real immutable work`,async()=>{
      await assert.rejects(verifySoakEffects({...input,limits:{...limits,[field]:1}}),{message:field==="maxTotalRows"?"LTM_SOAK_EFFECT_AUDIT_INVALID_INPUT":"LTM_SOAK_EFFECT_AUDIT_LIMIT"});
      assert.deepEqual(await readFile(destination),before);assert.deepEqual(await readdir(fixture.lab.directory),files);
    });
  }
  await t.test("stale digest and wrong original actor fail without disclosure",async()=>{
    await assert.rejects(verifySoakEffects({...input,databaseDigest:"0".repeat(64)}),{message:"LTM_SOAK_EFFECT_AUDIT_UNSAFE_BACKUP"});
    const altered=structuredClone(input);altered.plannedEffects.originals.find(o=>o.domain==="native")!.actorId=fixture.accounts[3]!.actorId;
    await assert.rejects(verifySoakEffects(altered),{message:"LTM_SOAK_EFFECT_AUDIT_UNKNOWN_AUTHORITY"});
    const installationChanged=structuredClone(input);installationChanged.plannedEffects.originals.find(o=>o.domain==="agent")!.installationId=fixture.installationId;
    await assert.rejects(verifySoakEffects(installationChanged),{message:"LTM_SOAK_EFFECT_AUDIT_CONTRADICTION"});
  });
  async function damage(sql:string, expected:string) {
    const writable=new DatabaseSync(destination);writable.exec("PRAGMA foreign_keys=OFF");writable.exec(sql);writable.close();
    const damaged=await readFile(destination),damagedFiles=await readdir(fixture.lab.directory);
    try {
      await assert.rejects(verifySoakEffects({...input,databaseDigest:createHash("sha256").update(damaged).digest("hex")}),{message:expected});
      assert.deepEqual(await readFile(destination),damaged);assert.deepEqual(await readdir(fixture.lab.directory),damagedFiles);
    } finally {await writeFile(destination,before,{mode:0o600});}
  }
  await t.test("missing authority table and omitted original cannot certify zero",async()=>{
    await damage("DROP TABLE scanner_attempts","LTM_SOAK_EFFECT_AUDIT_INCOMPLETE");
    await damage("DROP TABLE source_quarantine","LTM_SOAK_EFFECT_AUDIT_INCOMPLETE");
    await damage("UPDATE scanner_attempts SET terminal=0","LTM_SOAK_EFFECT_AUDIT_INCOMPLETE");
    await damage("INSERT INTO agent_journal_quarantines SELECT 'forensic-quarantine',target_key,id,'{}',1 FROM agent_tasks LIMIT 1","LTM_SOAK_EFFECT_AUDIT_INCOMPLETE");
    await damage("DELETE FROM customer_edit_receipts","LTM_SOAK_EFFECT_AUDIT_INCOMPLETE");
    await damage("DELETE FROM agent_actions","LTM_SOAK_EFFECT_AUDIT_CONTRADICTION");
    await damage(`DELETE FROM receipts WHERE operation_id='${gateAction.operationId}'`,"LTM_SOAK_EFFECT_AUDIT_INCOMPLETE");
    await damage("DELETE FROM receipts","LTM_SOAK_EFFECT_AUDIT_INCOMPLETE");
  });
  await t.test("immutable Native source configuration cannot change behind the receipt ledger",async()=>{
    await damage("UPDATE run_payloads SET value=json_set(value,'$.seed',CAST(json_extract(value,'$.seed') AS INTEGER)+1) WHERE kind='state'","LTM_SOAK_EFFECT_AUDIT_CONTRADICTION");
  });
  await t.test("frozen issued pass passenger identity must join its Native document origin",async()=>{
    await damage("UPDATE scanner_issuances SET facts=json_set(facts,'$.passenger.id','forensic-wrong-passenger') WHERE reference=(SELECT reference FROM scanner_issuances ORDER BY reference LIMIT 1)","LTM_SOAK_EFFECT_AUDIT_CONTRADICTION");
  });
  await t.test("one accepted output cannot acquire a second committed internal completion",async()=>{
    const writable=new DatabaseSync(destination),original=writable.prepare("SELECT * FROM receipts WHERE run_id=? AND json_extract(envelope,'$.command')='completePrintJob' AND json_extract(envelope,'$.payload.printJobId')=?").get(runId,outputJob.id)!;assert.ok(original);
    const pending=writable.prepare("SELECT value FROM run_work_read WHERE run_id=? ORDER BY ordinal").all(runId).map(row=>JSON.parse(String(row.value))),work=pending.find((w:any)=>w.payload.printJobId===outputJob.id),sequence=Number(writable.prepare("SELECT sequence FROM runs WHERE id=?").get(runId)!.sequence)+1,operationId=randomUUID();
    const copiedEnvelope=JSON.parse(String(original.envelope)),copiedReceipt=JSON.parse(String(original.receipt));copiedEnvelope.operationId=operationId;copiedReceipt.operationId=operationId;copiedReceipt.committedCursor.sequence=sequence;
    writable.prepare("INSERT INTO receipts VALUES(?,?,?,?,?,?)").run(runId,`internal:${work.id}:${work.attempt}`,operationId,JSON.stringify(copiedEnvelope),JSON.stringify(copiedReceipt),1);
    writable.prepare("INSERT INTO journal VALUES(?,?,?,?)").run(runId,sequence,1,JSON.stringify({schemaVersion:1,runId,sequence,simulationTime:copiedReceipt.simulationTime,wallTime:copiedReceipt.wallTime,operationId,type:"operation.committed",changes:copiedReceipt.changes,outcome:copiedReceipt.outcome}));
    writable.prepare("UPDATE runs SET sequence=? WHERE id=?").run(sequence,runId);writable.close();
    const altered={...input,databaseDigest:createHash("sha256").update(await readFile(destination)).digest("hex")};
    try{await assert.rejects(verifySoakEffects(altered),{message:"LTM_SOAK_EFFECT_AUDIT_CONTRADICTION"});}finally{await writeFile(destination,before,{mode:0o600});}
  });
  await t.test("successful accepted output cannot carry a cancellation terminal timestamp",async()=>{
    const writable=new DatabaseSync(destination),pending=writable.prepare("SELECT value FROM run_work_read WHERE run_id=? ORDER BY ordinal").all(runId).map(row=>JSON.parse(String(row.value))),work=pending.find((w:any)=>w.payload.printJobId===outputJob.id);
    assert.ok(work);assert.equal(work.status,"done");work.terminalAt="2026-10-12T00:00:00.000Z";
    registerWorkLedgerScalar(writable);writable.prepare("UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=?").run(JSON.stringify(work),runId,pending.indexOf(work));writable.close();
    const altered={...input,databaseDigest:createHash("sha256").update(await readFile(destination)).digest("hex")};
    try{await assert.rejects(verifySoakEffects(altered),{message:"LTM_SOAK_EFFECT_AUDIT_CONTRADICTION"});}finally{await writeFile(destination,before,{mode:0o600});}
  });
  await t.test("accepted print due time remains joined to the original requested output",async()=>{
    const writable=new DatabaseSync(destination),pending=writable.prepare("SELECT value FROM run_work_read WHERE run_id=? ORDER BY ordinal").all(runId).map(row=>JSON.parse(String(row.value))),work=pending.find((w:any)=>w.payload.printJobId===outputJob.id);
    assert.ok(work);work.dueTime=new Date(Date.parse(work.dueTime)+1).toISOString();
    registerWorkLedgerScalar(writable);writable.prepare("UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=?").run(JSON.stringify(work),runId,pending.indexOf(work));
    writable.prepare("UPDATE accepted_work_dependencies SET interpretation=? WHERE run_id=? AND work_id=?").run(JSON.stringify({id:work.id,kind:work.kind,dueTime:work.dueTime,timeBasis:work.timeBasis,order:work.order,payload:work.payload,workstationId:work.workstationId}),runId,work.id);writable.close();
    const altered={...input,databaseDigest:createHash("sha256").update(await readFile(destination)).digest("hex")};
    try {await assert.rejects(verifySoakEffects(altered),{message:"LTM_SOAK_EFFECT_AUDIT_CONTRADICTION"});}finally{await writeFile(destination,before,{mode:0o600});}
  });
  await t.test("a scanner original cannot authorize a different tenant even with an exact supplied receipt digest",async()=>{
    const writable=new DatabaseSync(destination),row=writable.prepare("SELECT record FROM scanner_attempts WHERE scan_id=?").get(scanId)!;
    const changedRecord=JSON.parse(String(row.record));changedRecord.tenantId="wrong-synthetic-tenant";
    writable.prepare("UPDATE scanner_attempts SET record=? WHERE scan_id=?").run(JSON.stringify(changedRecord),scanId);writable.close();
    const altered=structuredClone(input);altered.databaseDigest=createHash("sha256").update(await readFile(destination)).digest("hex");altered.plannedEffects.originals.find(o=>o.domain==="scanner")!.receiptDigest=digest(changedRecord);
    try {await assert.rejects(verifySoakEffects(altered),{message:"LTM_SOAK_EFFECT_AUDIT_CONTRADICTION"});} finally {await writeFile(destination,before,{mode:0o600});}
  });
  await t.test("an unknown authority table cannot certify zero",async()=>{
    await damage("CREATE TABLE unknown_employee_effect(id TEXT)","LTM_SOAK_EFFECT_AUDIT_UNKNOWN_AUTHORITY");
    await damage("CREATE VIEW unknown_employee_view AS SELECT id FROM tenants","LTM_SOAK_EFFECT_AUDIT_UNKNOWN_AUTHORITY");
    await damage("DROP TRIGGER agent_plan_immutable; CREATE TRIGGER agent_plan_immutable BEFORE INSERT ON tenant_audit BEGIN SELECT 1; END","LTM_SOAK_EFFECT_AUDIT_UNKNOWN_AUTHORITY");
  });
  const changed=new DatabaseSync(destination);changed.prepare("INSERT INTO tenant_audit VALUES(?,?,?,?,?,?,?)").run("unplanned-original",input.scope.tenantId,input.scope.workspaceId,fixture.accounts[2]!.actorId,"workspace.changed","late-unplanned",1);changed.close();
  input.databaseDigest=createHash("sha256").update(await readFile(destination)).digest("hex");
  await assert.rejects(verifySoakEffects(input),{message:"LTM_SOAK_EFFECT_AUDIT_UNKNOWN_AUTHORITY"});
});

function frozenFixtureInput(prepared:DatabaseSync,fixture:Awaited<ReturnType<typeof ltmEnvironmentFixture>>,runId:string,adminAction?:import("@airline/contracts").AgentTaskAction):SoakEffectAuditInput {
  const selected=fixture.resources.workspaces.operations,selectedEnvironment=selected;
  const input:SoakEffectAuditInput={physicalFormat:7,databasePath:prepared.location()!,databaseDigest:"0".repeat(64),
    scope:{tenantId:fixture.resources.tenantId,workspaceId:selected.workspaceId,environmentId:selected.environmentId,runIds:prepared.prepare("SELECT current_run_id FROM synthetic_environments WHERE id=?").get(selected.environmentId)!.current_run_id ? [String(prepared.prepare("SELECT current_run_id FROM synthetic_environments WHERE id=?").get(selected.environmentId)!.current_run_id)] : [],
      provisioningKey:fixture.manifest.key,provisioningDigest:fixture.planDigest,carrier:"LTM",
      actors:fixture.accounts.map(a=>({actorId:a.actorId,role:a.role as SoakEffectAuditInput["scope"]["actors"][number]["role"],
        ...(a.participation?{participation:a.participation as SoakEffectAuditInput["scope"]["actors"][number]["participation"]}:{})}))},
    plannedEffects:{version:1,originals:[],setup:[]},limits};
  const generatedIds=new Set(prepared.prepare("SELECT admission FROM generation_legs WHERE run_id=? AND namespace IS NOT NULL").all(runId).flatMap(row=>JSON.parse(String(row.admission)).work.map((w:any)=>w.id)));
  for(const row of prepared.prepare("SELECT program FROM flight_movement_programs WHERE run_id=?").all(runId))for(const declaration of JSON.parse(String(row.program)).declarations)generatedIds.add(declaration.workId);
  input.plannedEffects.seedWork=prepared.prepare('SELECT value FROM run_work_read WHERE run_id=? ORDER BY ordinal').all(runId).map(row=>JSON.parse(String(row.value))).filter((w:any)=>!generatedIds.has(w.id)&&!prepared.prepare("SELECT 1 FROM accepted_work_dependencies WHERE run_id=? AND work_id=?").get(runId,w.id)).map((w:any)=>({runId,workId:w.id,operationId:w.operationId,kind:w.kind,dueTime:w.dueTime,timeBasis:w.timeBasis,order:w.order,payloadDigest:digest(w.payload),workstationId:w.workstationId}));
  for(const {name} of prepared.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()) {
    assert.equal(typeof name,"string");
    const columns=prepared.prepare(`PRAGMA table_info("${name}")`).all(), primary=columns.filter(c=>Number(c.pk)>0).sort((a,b)=>Number(a.pk)-Number(b.pk));
    for(const row of prepared.prepare(`SELECT rowid AS private_rowid,* FROM "${name}" ORDER BY rowid`).all()) {
      const {private_rowid,...record}=row;
      if(name==="sqlite_sequence"&&record.name==="run_work_values")continue;
      const key=Object.fromEntries((primary.length?primary.map(c=>String(c.name)):["rowid"]).map(k=>[k,k==="rowid"?private_rowid:record[k]]));
      if(["run_work_values","run_work_order","run_payloads","accepted_work_dependencies","historical_work","generation_legs","generation_progress","generation_work_execution","generation_locators","generation_baggage","flight_movement_programs","runs","run_scopes","scanner_issuances","seat_occupancy","receipts","journal","customer_edit_receipts","customer_contributions","scanner_attempts","agent_tasks","agent_actions","agent_proposals","agent_plans","agent_decisions","agent_reviews","agent_artifacts","agent_activity","agent_attempts","agent_outbox","agent_requests","administration_workflows","administration_plan_requests"].includes(String(name))) {
        if(name==="runs") {record.initial_state=prepared.prepare("SELECT value FROM run_payloads WHERE run_id=? AND kind='initial'").get(record.id)!.value;const columns=["id","initial_state","preset","kind","created"];input.plannedEffects.setup.push({domain:"provisioning",originalId:fixture.manifest.key,table:"runs",key:{id:String(record.id)},columns,recordDigest:digest(Object.fromEntries(columns.map(k=>[k,record[k]])))});}
        continue;
      }
      if(adminAction&&(name==="workspace_grants"&&record.actor_id===fixture.accounts.find(a=>a.name==="member")!.actorId&&record.workspace_id===selectedEnvironment.workspaceId || name==="tenant_audit"&&record.actor_id===adminAction.execution.agentActorId || name==="agent_native_authority_epochs"&&record.resource_id===selectedEnvironment.workspaceId&&record.actor_id===fixture.accounts.find(a=>a.name==="member")!.actorId)) {
        let original=input.plannedEffects.originals.find(o=>o.domain==="administration");
        if(!original){original={domain:"administration",actorId:adminAction.execution.agentActorId,operationId:adminAction.operationId,
          installationId:adminAction.execution.agentInstallationId,envelopeDigest:digest(adminAction.intent),receiptDigest:digest({state:adminAction.state,...adminAction.receipt}),expectedStatus:"committed",effectBindings:[]};input.plannedEffects.originals.push(original);}
        original.effectBindings.push({table:String(name),key:key as Record<string,string|number|null>,recordDigest:digest(record)});continue;
      }
      let domain:SoakEffectAuditInput["plannedEffects"]["setup"][number]["domain"]="provisioning",originalId=fixture.manifest.key;
      if(String(name).startsWith("product_")) {
        domain="identity";
        const actor=record.actor_id??prepared.prepare("SELECT actor_id FROM product_actor_directory WHERE user_id=?").get(String(record.user_id??record.id))?.actor_id;
        originalId=name==="product_account_audit"||name==="product_auth_session"||name==="product_auth_rate_limit"?String(record.id):String(prepared.prepare("SELECT id FROM product_account_audit WHERE subject_actor_id=? ORDER BY created,id LIMIT 1").get(String(actor))!.id);
      } else if(String(name).startsWith("agent_")&&name!=="agent_profile_authority_epochs") {
        domain="authorization";
        const original=name==="agent_authorization_audit"?{id:record.id}:record.target!==undefined?prepared.prepare("SELECT id FROM agent_authorization_audit WHERE subject_id=? AND target=? ORDER BY created DESC,id DESC LIMIT 1").get(String(record.result_id??record.actor_id??record.id),record.target):prepared.prepare("SELECT id FROM agent_authorization_audit WHERE subject_id=? ORDER BY created DESC,id DESC LIMIT 1").get(String(record.result_id??record.actor_id??record.id));assert.ok(original,"retained exact authorization original for "+String(name));originalId=String(original.id);
      } else if(String(name).startsWith("customer_")) {
        domain="fields";originalId=name==="customer_schema_audit"?String(record.id):String(prepared.prepare("SELECT id FROM customer_schema_audit ORDER BY created,id LIMIT 1").get()!.id);
      } else if(String(name).startsWith("scanner_")) {
        domain="scanner";originalId=String(record.id??record.arm_id??record.scan_id);
      } else if(name==="workstations") {
        domain="native";originalId=String(record.id);
      }
      input.plannedEffects.setup.push({domain,originalId,table:String(name),key:key as Record<string,string|number|null>,recordDigest:digest(record),...(name==="workstations"?{nativeRecordDigest:digest(JSON.parse(String(prepared.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state FROM runs WHERE id=?").get(record.run_id)!.state)).workstations.find((workstation:any)=>workstation.id===record.id))}:{})});
    }
  }
  return input;
}

test("the approved rolling source snapshot independently joins actual admissions and future work",{timeout:160000},async t=>{
  const phaseStarted=performance.now();
  const phase=(name:string)=>console.log(JSON.stringify({auditFixturePhase:name,elapsedMs:Math.round(performance.now()-phaseStarted)}));
  phase("bootstrap-start");
  const fixture=await ltmEnvironmentFixture(t,{schedulerIntervalMs:100000},true,false,undefined,{rollingTimetable:{version:1,policy:"ltm-operations-v1",residentLegLimit:48,pendingWorkLimit:12000,snapshotByteLimit:16777216}});
  phase("bootstrap-complete");
  const owner=await fixture.client("desk"),selected=fixture.resources.workspaces.operations;
  const selection=await owner.client.request(`${operationsPath}/environments/${selected.environmentId}/select`,{},{headers:owner.headers});assert.equal(selection.status,200);
  const runId=String(selection.body.runId);phase("selection-complete");
  await fixture.lab.stop();await chmod(fixture.lab.directory,0o700);
  const destination=join(fixture.lab.directory,"sealed-rolling.sqlite"),source=new DatabaseSync(fixture.lab.databasePath,{readOnly:true});try{await backup(source,destination);}finally{source.close();}
  const prepared=new DatabaseSync(destination);prepared.exec("PRAGMA journal_mode=DELETE");
  const actualAdmissions=Number(prepared.prepare("SELECT COUNT(*) AS n FROM generation_legs WHERE run_id=? AND namespace IS NOT NULL").get(runId)!.n);assert.ok(actualAdmissions>1);
  assert.equal(prepared.prepare("SELECT error FROM generation_progress WHERE run_id=?").get(runId)!.error,null);
  const input=frozenFixtureInput(prepared,fixture,runId);prepared.close();await chmod(destination,0o600);input.databasePath=await realpath(destination);
  const before=await readFile(destination),files=await readdir(fixture.lab.directory);input.databaseDigest=createHash("sha256").update(before).digest("hex");
  phase("initial-stop-copy-complete");
  const result=await verifySoakEffects(input);assert.equal(result.complete,true);assert.ok(result.examinedRows>actualAdmissions);phase("initial-audit-complete");
  assert.equal(result.generationInventory.manifests.length,1);assert.equal(result.generationInventory.manifests[0]!.admissionCount,actualAdmissions);
  assert.equal(result.generationInventory.admissions.length,actualAdmissions);
  assert.deepEqual(result.generationInventory.admissions.map(row=>row.generationCursor),Array.from({length:actualAdmissions},(_,index)=>index+1));
  assert.ok(result.generationInventory.admissions.every(row=>/^[a-f0-9]{64}$/.test(row.workDigest)&&/^[a-f0-9]{64}$/.test(row.prefixDigest)));assert.deepEqual(await readFile(destination),before);assert.deepEqual(await readdir(fixture.lab.directory),files);
  await t.test("generation manifest seed must retain the authoritative environment source",async()=>{
    const writable=new DatabaseSync(destination);writable.exec("UPDATE generation_progress SET manifest=json_set(manifest,'$.seed',CAST(json_extract(manifest,'$.seed') AS INTEGER)+1)");writable.close();
    const altered={...input,databaseDigest:createHash("sha256").update(await readFile(destination)).digest("hex")};
    try{await assert.rejects(verifySoakEffects(altered),{message:"LTM_SOAK_EFFECT_AUDIT_CONTRADICTION"});}finally{await writeFile(destination,before,{mode:0o600});}
  });
  await t.test("actual facilitator movement and explicit ramp resolution preserve cold originals",async coldT=>{
    phase("recovery-start");
    let wall=Date.now();const child=await recoveryProcess(fixture.lab.directory,fixture.lab.databasePath,wall);coldT.after(()=>child.stop());
    phase("recovery-ready");
    const actor=new ProductClient(child.base);assert.equal((await actor.login("ltm.facilitator")).status,200);
    const headers={"X-CSRF-Token":(await actor.session()).body.csrfToken},path=`${operationsPath}/runs/${runId}`;
    assert.equal((await actor.request(`${operationsPath}/environments/${selected.environmentId}/select`,{},{headers})).status,200);
    const originals:SoakEffectAuditInput["plannedEffects"]["originals"]=[];
    const registration=await actor.request(path+"/workstations",{mode:"gate",station:"JFK"},{headers});assert.equal(registration.status,201);
    const workstationId=registration.body.workstationId,readerId=registration.body.readerId;
    async function command(name:string,payload:unknown={},expected:unknown={}){
      const envelope={command:name,operationId:randomUUID(),workstationId,payload,expected};
      const response=await actor.request(path+"/commands",envelope,{headers});assert.equal(response.status,200,/^[A-Z][A-Z0-9_]{1,100}$/.test(response.body.outcome?.code??"")?response.body.outcome.code:"FIXTURE_COMMAND_REJECTED");assert.equal(response.body.outcome.status,"committed");
      originals.push({domain:"native",actorId:fixture.accounts.find(actor=>actor.name==="facilitator")!.actorId,runId,operationId:envelope.operationId,envelopeDigest:digest(envelope),receiptDigest:digest(response.body),expectedStatus:"committed",expectedCode:["pause","resume"].includes(name)?"COMPLETED":name==="resolveRampWork"?"RAMP_FAILURE_RESOLVED":"OK",effectBindings:[]});return response.body;
    }
    const snapshot=()=>actor.request(path+"/snapshot");
    await command("pause");wall+=1000;await child.wall(wall);await command("pause");
    await command("resume");wall+=15*60000;await child.wall(wall);await command("pause");wall+=1000;await child.wall(wall);await command("pause");
    phase("clock-controls-complete");
    let state=(await snapshot()).body.state;const flightId=state.flights.find((flight:any)=>flight.flightNumber==="102"&&flight.departureStation==="JFK").id;
    async function current(){const response=await snapshot();assert.equal(response.status,200);return response.body;}
    let view=await current(),flight=view.state.flights.find((flight:any)=>flight.id===flightId),reader=view.state.devices.find((device:any)=>device.id===readerId);
    await command("bindReader",{flightLegId:flightId,readerId},{flightRevision:flight.revision,readerBindingRevision:reader.bindingRevision??1});
    for(const task of ["gatePrepared","aircraftAcknowledged","readerAcknowledged"]){view=await current();flight=view.state.flights.find((flight:any)=>flight.id===flightId);reader=view.state.devices.find((device:any)=>device.id===readerId);await command("acknowledgeReadiness",{flightLegId:flightId,readerId,task},{flightRevision:flight.revision,readerBindingRevision:reader.bindingRevision??1});}
    view=await current();flight=view.state.flights.find((flight:any)=>flight.id===flightId);reader=view.state.devices.find((device:any)=>device.id===readerId);await command("startBoarding",{flightLegId:flightId,readerId},{flightRevision:flight.revision});
    view=await current();const bag=view.state.bags.find((bag:any)=>bag.accepted&&!bag.loaded&&view.state.passengerLegs.some((leg:any)=>leg.id===bag.passengerLegId&&leg.flightLegId===flightId&&!leg.boarded&&!leg.hold));assert.ok(bag);
    const leg=view.state.passengerLegs.find((leg:any)=>leg.id===bag.passengerLegId),document=view.state.boardingDocuments.find((document:any)=>document.id===leg.boardingDocumentId);reader=view.state.devices.find((device:any)=>device.id===readerId);
    const prePath=join(fixture.lab.directory,"sealed-before-ramp.sqlite"),preSource=new DatabaseSync(fixture.lab.databasePath,{readOnly:true});try{await backup(preSource,prePath);}finally{preSource.close();}
    const prePrepared=new DatabaseSync(prePath);prePrepared.exec("PRAGMA journal_mode=DELETE");const frozen=frozenFixtureInput(prePrepared,fixture,runId);frozen.plannedEffects.seedWork=[...new Map([...(input.plannedEffects.seedWork??[]),...(frozen.plannedEffects.seedWork??[])].map(work=>[work.workId,work])).values()];prePrepared.close();await chmod(prePath,0o600);
    await command("boardPassenger",{flightLegId:flightId,readerId,token:document.token},{passengerLegRevision:leg.revision,documentRevision:document.revision,readerBindingRevision:reader.bindingRevision??1});
    phase("readiness-board-complete");
    const observedAt=(await current()).clock.simulationTime;
    for(const milestone of ["gate-departure","takeoff","landing","gate-arrival"]){flight=(await current()).state.flights.find((flight:any)=>flight.id===flightId);await command("observeFlightMovement",{flightLegId:flightId,milestone,observedAt,...(milestone==="gate-arrival"?{station:flight.arrivalStation}:{})},{flightRevision:flight.revision});}
    phase("movement-complete");
    assert.equal((await actor.request(path+`/archives/${flightId}`)).status,404,"accepted ramp intent must fence actual gate arrival");
    await command("resume");wall+=31000;await child.wall(wall);await command("pause");
    let dependency:any;const rampDeadline=Date.now()+10000;
    do{const diagnostics=await actor.request(path+`/ramp-work?flightLegId=${flightId}`);assert.equal(diagnostics.status,200);dependency=diagnostics.body.entries.find((entry:any)=>entry.work.payload.bagId===bag.id);if(dependency?.work.status==="blocked"&&dependency.rejection?.receipt.outcome.code==="MOVEMENT_COMPLETE")break;await delay(100);}while(Date.now()<rampDeadline);
    assert.equal(dependency?.work.status,"blocked");assert.equal(dependency.rejection.receipt.outcome.code,"MOVEMENT_COMPLETE");
    view=await current();flight=view.state.flights.find((flight:any)=>flight.id===flightId);const currentBag=view.state.bags.find((entry:any)=>entry.id===bag.id);
    await command("resolveRampWork",{flightLegId:flightId,bagId:bag.id,workId:dependency.work.id,attempt:dependency.work.attempt,workOperationId:dependency.work.operationId,rejectedOperationId:dependency.rejection.receipt.operationId,reason:"Retain the known unloaded synthetic bag."},{flightRevision:flight.revision,bagRevision:currentBag.revision});
    phase("ramp-resolution-complete");
    wall+=1000;await child.wall(wall);await command("pause");
    let archived:any;const archiveDeadline=Date.now()+10000;
    do{const response=await actor.request(path+`/archives/${flightId}`);if(response.status===200){archived=response.body;break;}assert.equal(response.status,404);await delay(100);}while(Date.now()<archiveDeadline);
    assert.ok(archived,"explicit known rejected ramp resolution must release actual cold history");assert.equal(archived.state.bags.find((entry:any)=>entry.id===bag.id).loaded,false);
    assert.ok(archived.work.some((work:any)=>work.status==="failed"&&work.terminalReason==="RAMP_LOADING_REJECTED"));assert.ok(archived.work.some((work:any)=>work.status==="cancelled"&&work.terminalReason==="ORIGIN_SERVICING_ENDED"));
    phase("archive-complete");
    await child.stop();phase("recovery-stop-complete");const finalPath=join(fixture.lab.directory,"sealed-archive.sqlite"),finalSource=new DatabaseSync(fixture.lab.databasePath,{readOnly:true});try{await backup(finalSource,finalPath);}finally{finalSource.close();}
    const finalPrepared=new DatabaseSync(finalPath);finalPrepared.exec("PRAGMA journal_mode=DELETE");assert.equal(finalPrepared.prepare("SELECT error FROM generation_progress WHERE run_id=?").get(runId)!.error,null);finalPrepared.close();await chmod(finalPath,0o600);
    const finalBytes=await readFile(finalPath),finalInput={...frozen,databasePath:await realpath(finalPath),databaseDigest:createHash("sha256").update(finalBytes).digest("hex"),plannedEffects:{...frozen.plannedEffects,originals}};
    if(process.env.LTM_AUDIT_FIXTURE_EVIDENCE){const directory=process.env.LTM_AUDIT_FIXTURE_EVIDENCE;await mkdir(directory,{recursive:true,mode:0o700});await chmod(directory,0o700);const retained=join(directory,"sealed-actual.sqlite");await copyFile(finalPath,retained);await chmod(retained,0o600);await writeFile(join(directory,"input.json"),JSON.stringify({...finalInput,databasePath:await realpath(retained)}),{mode:0o600});}
    phase("final-stop-copy-complete");
    const finalResult=await verifySoakEffects(finalInput);phase("final-audit-complete");assert.equal(finalResult.complete,true);assert.ok(finalResult.generationInventory.admissions.length>=actualAdmissions);assert.deepEqual(await readFile(finalPath),finalBytes);
    for(const status of ["cancelled","failed"])await coldT.test(`${status} cold work requires exact terminal chronology`,async()=>{
      const damagedPath=join(fixture.lab.directory,`damaged-${status}.sqlite`);await copyFile(finalPath,damagedPath);await chmod(damagedPath,0o600);
      const damaged=new DatabaseSync(damagedPath);try{registerWorkLedgerScalar(damaged);const row=damaged.prepare("SELECT rowid,record FROM historical_work WHERE json_extract(record,'$.status')=? LIMIT 1").get(status)!;
        const record=JSON.parse(String(row.record));record.terminalAt="2000-01-01T00:00:00.000Z";
        damaged.prepare("UPDATE historical_work SET record=? WHERE rowid=?").run(JSON.stringify(record),row.rowid!);damaged.exec("VACUUM");}finally{damaged.close();}
      await assert.rejects(verifySoakEffects({...finalInput,databasePath:await realpath(damagedPath),databaseDigest:createHash("sha256").update(await readFile(damagedPath)).digest("hex")}));
    });
  });
});
