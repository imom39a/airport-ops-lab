import {materializeLegacyOperationalFixture,materializeFormat6OperationalFixture} from '../support/legacy-operational-fixture.js';
import assert from "node:assert/strict";
import {test,type TestContext} from "node:test";
import {createHash,randomUUID} from "node:crypto";
import {constants as filesystemConstants} from 'node:fs';
import {chmod,readFile,realpath,readdir,copyFile,mkdir,writeFile,truncate} from "node:fs/promises";
import {join,basename} from "node:path";
import {DatabaseSync,backup} from "node:sqlite";
import {operationsPath} from "../support/ltm-environment-fixture.js";
import {spawnSync} from "node:child_process";
import {productLab,identityCommand,employee,ProductClient,productSecret} from "../support/product-identity.js";
import {testOrigin} from "../api/helpers.js";
import {labRolloutProvider} from "../support/product-desk-fixture.js";
import {verifySoakEffects,LTM_SOAK_EFFECT_AUDIT_LIMITS} from "../../scripts/lib/ltm-soak-effects.js";
import {encodeSoakEffectClaim,decodeSoakEffectClaim} from "../../scripts/lib/ltm-soak-result.js";

function canonical(value:unknown):string {if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";if(value&&typeof value==="object")return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+canonical((value as Record<string,unknown>)[key])).join(",")+"}";return JSON.stringify(value);}
const digest=(value:unknown)=>createHash("sha256").update(canonical(value)).digest("hex");

async function approvedFixture(t:TestContext) {
  const lab=await productLab();t.after(()=>lab.dispose());
  const definitions=[{name:"administrator",role:"administrator",tenantRole:"tenant-admin"},{name:"facilitator",role:"facilitator",tenantRole:"member",participation:"facilitator"},{name:"desk1",role:"airport-agent",tenantRole:"member",participation:"airport-agent"},{name:"desk2",role:"airport-agent",tenantRole:"member",participation:"airport-agent"},{name:"observer",role:"observer",tenantRole:"member",participation:"observer"}];
  const accounts=definitions.map(value=>{const username=`ltm.${value.name}`,result=identityCommand(lab.databasePath,"create",{...employee,username,email:`${value.name}@example.invalid`},username);assert.equal(result.status,0,"Actual identity CLI fixture failed.");return {...value,username,actorId:JSON.parse(result.stdout).actorId as string};});
  const manifest={version:1,key:"ltm-approved-baseline-fixture",carrier:"LTM",profile:"ltm-domestic-adults-v1",referenceTime:"2026-10-04T12:00:00.000Z",seed:42,
    employees:accounts.map(account=>({username:account.username,actorId:account.actorId,expectedRevision:1,tenantRole:account.tenantRole,workspaces:account.name==="administrator"?[]:["operations","scenarios"].map(environment=>({environment,role:account.role,airlines:["LTM"],stations:["JFK","BOS","ORD","ATL"],participation:account.participation}))}))};
  function provision(action:string,digest?:string){return spawnSync(process.execPath,["--import","tsx","scripts/provision-ltm.ts",action,...(digest?["--digest",digest]:[])],{encoding:"utf8",input:JSON.stringify(manifest),env:{...process.env,OPS_DATABASE_PATH:lab.databasePath,OPS_ORIGIN:testOrigin,OPS_PRODUCT_AUTH_ENABLED:"true",OPS_AUTH_SECRET:productSecret}});}
  const plan=provision("plan");assert.equal(plan.status,0,"Actual provisioning plan CLI failed.");const applied=provision("apply",JSON.parse(plan.stdout).digest);assert.equal(applied.status,0,"Actual provisioning apply CLI failed.");
  const configurationPath=join(lab.directory,"platform.json");await writeFile(configurationPath,JSON.stringify(Object.fromEntries(["home","passengerDesk","gate","lab","stationBoard","customerFields","workspaceAdmin","agentWork"].map(name=>[name,{available:true,enabled:true}]))));
  const base=await lab.start({legacyAdministrationTestMode:false,agentRuntime:{},productPlatform:{configurationPath,rolloutProvider:{...labRolloutProvider,async resolveBooleanEvaluation(key:string,value:boolean){return {value:key.startsWith("ui.")?true:value,reason:"STATIC"};}}}});
  return {lab,accounts,manifest,resources:JSON.parse(applied.stdout),async client(name:string){const account=accounts.find(value=>value.name===name)!;const client=new ProductClient(base);assert.equal((await client.login(account.username)).status,200);return {client,actorId:account.actorId,headers:{"X-CSRF-Token":(await client.session()).body.csrfToken}};}};
}

test("baseline freezes actual sealed CLI setup without approving unknown human originals",{timeout:30000},async t=>{
  const fixture=await approvedFixture(t);
  const actor=await fixture.client("facilitator"),environment=fixture.resources.workspaces.operations;
  const selection=await actor.client.request(`${operationsPath}/environments/${environment.environmentId}/select`,{},{headers:actor.headers});assert.equal(selection.status,200);
  const runId=String(selection.body.runId),registration=await actor.client.request(`${operationsPath}/runs/${runId}/workstations`,{mode:"gate",station:"JFK"},{headers:actor.headers});assert.equal(registration.status,201);
  const envelope={command:"pause",operationId:randomUUID(),workstationId:registration.body.workstationId,payload:{},expected:{}};
  const receipt=await actor.client.request(`${operationsPath}/runs/${runId}/commands`,envelope,{headers:actor.headers});assert.equal(receipt.status,200);assert.equal(receipt.body.outcome.status,"committed");
  await fixture.lab.stop();await chmod(fixture.lab.directory,0o700);
  const path=join(fixture.lab.directory,"baseline.sqlite"),source=new DatabaseSync(fixture.lab.databasePath,{readOnly:true});try{await backup(source,path);}finally{source.close();}
  const prepared=new DatabaseSync(path);prepared.exec("PRAGMA journal_mode=DELETE");prepared.close();await chmod(path,0o600);
  const bytes=await readFile(path),files=await readdir(fixture.lab.directory);
  const modulePath="../../scripts/lib/ltm-soak-baseline.js";const {freezeLtmSoakBaseline}=await import(modulePath);
  const input={physicalFormat:7 as const,databasePath:await realpath(path),databaseDigest:createHash("sha256").update(bytes).digest("hex"),provisioning:fixture.resources,manifestJson:JSON.stringify(fixture.manifest),accounts:fixture.accounts,selected:selection.body,plannedOriginals:[{domain:"native",actorId:actor.actorId,runId,operationId:envelope.operationId,envelopeDigest:digest(envelope),receiptDigest:digest(receipt.body),expectedStatus:"committed",expectedCode:"COMPLETED",effectBindings:[]}]};
  if(process.env.LTM_BASELINE_FIXTURE_EVIDENCE){const directory=process.env.LTM_BASELINE_FIXTURE_EVIDENCE;await mkdir(directory,{recursive:true,mode:0o700});await chmod(directory,0o700);const retained=join(directory,"sealed.sqlite");await copyFile(path,retained,filesystemConstants.COPYFILE_EXCL);await chmod(retained,0o600);await writeFile(join(directory,"input.json"),JSON.stringify({...input,databasePath:await realpath(retained)}),{flag:'wx',mode:0o600});}
  const baseline=await freezeLtmSoakBaseline(input);assert.deepEqual(baseline.limits,LTM_SOAK_EFFECT_AUDIT_LIMITS);
  assert.equal(baseline.scope.environmentId,environment.environmentId);assert.equal(baseline.scope.actors.length,4);assert.equal(baseline.scope.actors.some((value:{actorId:string})=>value.actorId===fixture.accounts[0]!.actorId),false);assert.ok(baseline.plannedEffects.setup.length>0);
  assert.equal((await verifySoakEffects(baseline)).complete,true);
  assert.deepEqual(await readFile(path),bytes);assert.deepEqual(await readdir(fixture.lab.directory),files);
  const sealedDirectory=await realpath(fixture.lab.directory);
  await t.test("baseline, final and interruption claims carry explicit format7/version4 through completion into the independent audit",async()=>{
    for(const databaseFile of ['baseline.sqlite','final.sqlite','interruption.sqlite']){
      const database=join(fixture.lab.directory,databaseFile);
      if(database!==path){await copyFile(path,database,filesystemConstants.COPYFILE_EXCL);await chmod(database,0o600);}
      const claim=encodeSoakEffectClaim(databaseFile,baseline);assert.equal(claim.version,4);assert.equal(claim.physicalFormat,7);
      const decoded=await decodeSoakEffectClaim(sealedDirectory,JSON.parse(JSON.stringify(claim)));
      assert.equal((await verifySoakEffects(decoded)).complete,true);
      assert.deepEqual(await readFile(database),bytes);
      for(const key of Object.keys(LTM_SOAK_EFFECT_AUDIT_LIMITS) as (keyof typeof LTM_SOAK_EFFECT_AUDIT_LIMITS)[]){
        const oversized={...claim,limits:{...claim.limits,[key]:LTM_SOAK_EFFECT_AUDIT_LIMITS[key]+1}};
        await assert.rejects(decodeSoakEffectClaim(sealedDirectory,JSON.parse(JSON.stringify(oversized))),{message:'Effect claim audit limits refused'});
      }
      const stricter={...claim,limits:Object.fromEntries(Object.entries(claim.limits).map(([key,value])=>[key,value-1]))};
      const bounded=await decodeSoakEffectClaim(sealedDirectory,JSON.parse(JSON.stringify(stricter)));
      assert.deepEqual(bounded.limits,stricter.limits);assert.equal((await verifySoakEffects(bounded)).complete,true);
      assert.deepEqual(await readFile(database),bytes);
    }
    const claim=encodeSoakEffectClaim('baseline.sqlite',baseline);
    await assert.rejects(verifySoakEffects(await decodeSoakEffectClaim(sealedDirectory,{...claim,version:3,physicalFormat:6})));
    for(const physicalFormat of [2,4,5] as const)await assert.rejects(verifySoakEffects(await decodeSoakEffectClaim(sealedDirectory,{...claim,version:2,physicalFormat})));
    const legacy={version:1,databaseFile:'baseline.sqlite',databaseDigest:baseline.databaseDigest,scope:baseline.scope,plannedEffects:baseline.plannedEffects,limits:baseline.limits};
    await assert.rejects(verifySoakEffects(await decodeSoakEffectClaim(sealedDirectory,legacy)),{message:'LTM_SOAK_EFFECT_AUDIT_UNKNOWN_AUTHORITY'});
    assert.deepEqual(await readFile(path),bytes);
  });
  await t.test('format7 allocation sequence may advance while logical work and exact original authority remain unchanged',async()=>{
    const copy=join(fixture.lab.directory,'new-occurrence-same-work.sqlite');await copyFile(path,copy,filesystemConstants.COPYFILE_EXCL);await chmod(copy,0o600);
    const database=new DatabaseSync(copy);try{
      const {registerWorkLedgerScalar}=await import('../../apps/service/src/work-ledger-json.js');registerWorkLedgerScalar(database);database.exec('PRAGMA foreign_keys=ON');
      const old=database.prepare('SELECT o.ordinal,o.occurrence,v.value FROM run_work_order o JOIN run_work_values v ON v.occurrence=o.occurrence WHERE o.run_id=? ORDER BY ordinal LIMIT 1').get(runId)!;
      database.exec('BEGIN');database.prepare('DELETE FROM run_work_order WHERE run_id=? AND ordinal=?').run(runId,old.ordinal!);database.prepare('INSERT INTO run_work_order(run_id,ordinal,encoded_input) VALUES(?,?,?)').run(runId,old.ordinal!,old.value!);database.exec('COMMIT');
      assert.notEqual(database.prepare('SELECT occurrence FROM run_work_order WHERE run_id=? AND ordinal=?').get(runId,old.ordinal!)!.occurrence,old.occurrence);
    }finally{database.close();}
    const changedBytes=await readFile(copy);assert.equal((await verifySoakEffects({...baseline,databasePath:await realpath(copy),databaseDigest:createHash('sha256').update(changedBytes).digest('hex')})).complete,true);assert.deepEqual(await readFile(path),bytes);
  });
  for(const corruption of ['unmapped-value','missing-value','input-residue','unknown-view'] as const)await t.test(`expected7 full census refuses ${corruption} in a separate sealed copy`,async()=>{
    const copy=join(fixture.lab.directory,`corrupt-${corruption}.sqlite`);await copyFile(path,copy,filesystemConstants.COPYFILE_EXCL);await chmod(copy,0o600);
    const database=new DatabaseSync(copy);try{
      const {registerWorkLedgerScalar}=await import('../../apps/service/src/work-ledger-json.js');registerWorkLedgerScalar(database);database.exec('PRAGMA foreign_keys=OFF');
      if(corruption==='unmapped-value')database.prepare('INSERT INTO run_work_values(run_id,value) VALUES(?,?)').run(runId,'null');
      else if(corruption==='missing-value')database.prepare('DELETE FROM run_work_values WHERE occurrence=(SELECT occurrence FROM run_work_order WHERE run_id=? ORDER BY ordinal LIMIT 1)').run(runId);
      else if(corruption==='input-residue'){
        const trigger=database.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='run_work_order_replace'").get()!.sql;
        database.exec('DROP TRIGGER run_work_order_replace');database.prepare('UPDATE run_work_order SET encoded_input=? WHERE run_id=? AND ordinal=0').run('null',runId);database.exec(String(trigger));
      }else database.exec('CREATE VIEW owned_unrecognized AS SELECT value FROM run_work_values');
    }finally{database.close();}
    const corruptBytes=await readFile(copy),changed={...baseline,databasePath:await realpath(copy),databaseDigest:createHash('sha256').update(corruptBytes).digest('hex')};
    await assert.rejects(verifySoakEffects(changed));assert.deepEqual(await readFile(copy),corruptBytes);assert.deepEqual(await readFile(path),bytes);
  });
  for(const legacyVersion of [2,4,5,6] as const)await t.test(`historical schema${legacyVersion} raw census preserves the same public original authority`,async()=>{
    const legacy=join(fixture.lab.directory,`historical${legacyVersion}.sqlite`);if(legacyVersion===6)materializeFormat6OperationalFixture(path,legacy);else materializeLegacyOperationalFixture(path,legacy,legacyVersion===2?'2':legacyVersion===4?'4':'5');await chmod(legacy,0o600);
    const oldInput={...input,physicalFormat:legacyVersion,databasePath:await realpath(legacy),databaseDigest:createHash('sha256').update(await readFile(legacy)).digest('hex')};
    const oldBaseline=await freezeLtmSoakBaseline(oldInput);assert.equal((await verifySoakEffects(oldBaseline)).complete,true);assert.deepEqual(oldBaseline.plannedEffects.originals,baseline.plannedEffects.originals);
    const legacyBytes=await readFile(legacy),claim=encodeSoakEffectClaim(basename(legacy),oldBaseline);
    assert.equal((await verifySoakEffects(await decodeSoakEffectClaim(sealedDirectory,claim))).complete,true);
    const historical={version:1,databaseFile:basename(legacy),databaseDigest:oldBaseline.databaseDigest,scope:oldBaseline.scope,plannedEffects:oldBaseline.plannedEffects,limits:oldBaseline.limits};
    if(legacyVersion===5||legacyVersion===6)await assert.rejects(verifySoakEffects(await decodeSoakEffectClaim(sealedDirectory,historical)),{message:'LTM_SOAK_EFFECT_AUDIT_UNKNOWN_AUTHORITY'});else assert.equal((await verifySoakEffects(await decodeSoakEffectClaim(sealedDirectory,historical))).complete,true);
    if(legacyVersion!==6)await assert.rejects(verifySoakEffects(await decodeSoakEffectClaim(sealedDirectory,{...claim,version:3,physicalFormat:6})));
    else {assert.equal(claim.version,3);assert.equal(claim.physicalFormat,6);}
    await assert.rejects(verifySoakEffects(await decodeSoakEffectClaim(sealedDirectory,{...claim,version:4,physicalFormat:7})));
    assert.deepEqual(await readFile(legacy),legacyBytes);
  });
  await t.test("baseline rejects a different declared actor",async()=>{const altered=structuredClone(input);altered.accounts[0]!.actorId="00000000-0000-4000-8000-000000000001";await assert.rejects(freezeLtmSoakBaseline(altered));});
  await t.test("baseline rejects a different selected scope",async()=>{const altered=structuredClone(input);altered.selected.environmentId="00000000-0000-4000-8000-000000000001";await assert.rejects(freezeLtmSoakBaseline(altered));});
  await t.test("baseline rejects a different immutable digest",async()=>{await assert.rejects(freezeLtmSoakBaseline({...input,databaseDigest:"0".repeat(64)}));});
  await t.test("baseline cannot approve an omitted actual human original",async()=>{await assert.rejects(freezeLtmSoakBaseline({...input,plannedOriginals:[]}));});
  await t.test("baseline enforces the fixed database byte ceiling before hashing",async()=>{const oversized=join(fixture.lab.directory,"oversized.sqlite");await copyFile(path,oversized);await chmod(oversized,0o600);await truncate(oversized,LTM_SOAK_EFFECT_AUDIT_LIMITS.maxDatabaseBytes+1);await assert.rejects(freezeLtmSoakBaseline({...input,databasePath:await realpath(oversized)}));});
  await t.test("baseline rejects an oversized actual cell before record materialization",async()=>{const oversized=join(fixture.lab.directory,"oversized-cell.sqlite");await copyFile(path,oversized);await chmod(oversized,0o600);const changed=new DatabaseSync(oversized);try{changed.prepare('UPDATE product_auth_user SET displayUsername=zeroblob(?) WHERE rowid=(SELECT MIN(rowid) FROM product_auth_user)').run(LTM_SOAK_EFFECT_AUDIT_LIMITS.maxCellBytes+1);}finally{changed.close();}await assert.rejects(freezeLtmSoakBaseline({...input,databasePath:await realpath(oversized),databaseDigest:createHash("sha256").update(await readFile(oversized)).digest("hex")}));});
});


test("controller baseline consumes readonly administrator selection without enrollment or Native effects",{timeout:30000},async t=>{
 const fixture=await approvedFixture(t),facilitator=await fixture.client("facilitator"),environment=fixture.resources.workspaces.operations;
 const {environmentSelectionSchema}=await import("@airline/contracts");
 const selected=environmentSelectionSchema.parse((await facilitator.client.request(`${operationsPath}/environments/${environment.environmentId}/select`,{},{headers:facilitator.headers})).body);
 const administrator=fixture.accounts.find(account=>account.name==="administrator")!;
 const {createLtmPrequietPublicClient}=await import("../../scripts/lib/ltm-soak-prequiet.js");
 const client=createLtmPrequietPublicClient({ownershipId:randomUUID(),port:Number(new URL(fixture.lab.base).port)},
  {maxRequests:20,maxResponseBytes:16777216,maxTotalResponseBytes:134217728,maxRequestBytes:65536,maxParsedNodes:1000000,requestMs:30000,origin:testOrigin});
 await client.request(administrator.actorId,"/api/auth/sign-in/username",{method:"POST",body:{username:administrator.username,password:employee.password}},value=>{assert.deepEqual(value,{success:true});return value;});
 const session=await client.request(administrator.actorId,"/api/v1/app/session",{method:"GET"},value=>value as {csrfToken:string});
 const records=new DatabaseSync(fixture.lab.databasePath,{readOnly:true});const {registerWorkLedgerScalar}=await import("../../apps/service/src/work-ledger-json.js");registerWorkLedgerScalar(records);t.after(()=>records.close());
 const census=()=>({grants:records.prepare("SELECT count(*) AS count FROM workspace_grants WHERE actor_id=?").get(administrator.actorId)!.count,
  participation:records.prepare("SELECT count(*) AS count FROM environment_participations WHERE actor_id=?").get(administrator.actorId)!.count,
  operators:records.prepare("SELECT count(*) AS count FROM deployment_operators WHERE actor_id=? AND revoked=0").get(administrator.actorId)!.count,
  memberships:records.prepare("SELECT count(*) AS count FROM memberships WHERE actor_id=?").get(administrator.actorId)!.count,
  native:digest({runs:records.prepare("SELECT id,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs ORDER BY id").all(),orders:records.prepare("SELECT * FROM run_work_order ORDER BY run_id,ordinal").all(),values:records.prepare("SELECT * FROM run_work_values ORDER BY occurrence").all(),receipts:records.prepare("SELECT * FROM receipts ORDER BY rowid").all(),journal:records.prepare("SELECT * FROM journal ORDER BY rowid").all(),intents:records.prepare("SELECT * FROM intents ORDER BY rowid").all()})});
 const before=census();assert.equal(before.grants,0);assert.equal(before.participation,0);assert.equal(before.operators,0);assert.equal(before.memberships,0);
 const {readLtmSoakAdministratorSelection}=await import("../../scripts/measure-ltm-soak.ts");
 const readonly=environmentSelectionSchema.parse(await readLtmSoakAdministratorSelection(client,administrator.actorId,session.csrfToken,selected));
 assert.deepEqual(readonly,{...selected,role:"observer",participationVersion:0});
 await assert.rejects(()=>readLtmSoakAdministratorSelection(client,administrator.actorId,session.csrfToken,{...selected,runId:randomUUID()}));
 await assert.rejects(()=>readLtmSoakAdministratorSelection(client,administrator.actorId,session.csrfToken,{...selected,bindingGeneration:selected.bindingGeneration+1}));
 const facilitatorAccount=fixture.accounts.find(account=>account.name==="facilitator")!;
 await client.request(facilitatorAccount.actorId,"/api/auth/sign-in/username",{method:"POST",body:{username:facilitatorAccount.username,password:employee.password}},value=>value);
 const facilitatorSession=await client.request(facilitatorAccount.actorId,"/api/v1/app/session",{method:"GET"},value=>value as {csrfToken:string});
 await assert.rejects(()=>readLtmSoakAdministratorSelection(client,facilitatorAccount.actorId,facilitatorSession.csrfToken,selected));
 await client.request(administrator.actorId,`${operationsPath}/runs/${selected.runId}/workstations`,{method:"POST",body:{mode:"lobby",station:"JFK"},csrf:session.csrfToken,expectedStatuses:[403]},value=>value);
 assert.deepEqual(census(),before);
 t.diagnostic(JSON.stringify({readonlySelectionRole:readonly.role,participationVersion:readonly.participationVersion,adminGrants:0,adminParticipation:0,adminOperators:0,adminMemberships:0,independentNativeEffectsUnchanged:true,productionCoverageMs:0}));
});
