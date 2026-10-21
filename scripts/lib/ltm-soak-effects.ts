import {openFormat7Audit,format7AuditPolicy} from './ltm-soak-format7.js';
import {openFormat6Audit,format6AuditPolicy} from './ltm-soak-format6.js';
import {independentWorkProjection} from './ltm-soak-work-projection.js';
import {openFormat5Audit} from './ltm-soak-format5.js';
import {WorkAuditRefusal} from './ltm-soak-work-audit-catalogue.js';
import { spawn } from "node:child_process";
import scenarioProgram from "../../docs/specifications/fixtures/departure-program-v1.json" with {type:"json"};
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { operationalStateSchema, receiptSchema, originalLocalEditResultSchema, agentTaskActionSchema, agentTaskViewSchema, commandEnvelopeSchema, generationManifestSchema, rollingTimetableSchema, journalEventSchema, clockSchema, agentInstallationSchema, agentAuthorizationSchema, administrationTaskSchema, archivedWorkSchema, boardingDocumentSchema, passengerLegSchema, passengerSchema, reservationSchema, flightSchema, encodeLtmBcbp, nativeOperatingCarrier } from "@airline/contracts";
import { scannerAttemptSchema, issuedPassSchema } from "../../packages/contracts/src/scanner.js";
import { assertInvariants, generateAdultLeg, LTM_TIMETABLE_V1, scheduleKey } from "../../packages/domain/src/index.js";

type Scalar=string|number|null;
export interface SoakEffectBinding {table:string;key:Record<string,Scalar>;recordDigest:string;columns?:string[]}
export interface SoakPlannedOriginal {
  domain:"native"|"fields"|"agent"|"administration"|"scanner";actorId:string;operationId:string;runId?:string;installationId?:string;
  envelopeDigest:string;receiptDigest:string;expectedStatus:"committed"|"rejected"|"boarded";expectedCode?:string;effectBindings:SoakEffectBinding[];
}
export interface SoakSeedWorkOriginal {runId:string;workId:string;operationId:string;kind:string;dueTime:string;timeBasis:"wall"|"simulation";order:number;payloadDigest:string;workstationId:string}
export interface SoakEffectAuditInput {
  databasePath:string;databaseDigest:string;physicalFormat?:2|4|5|6|7;
  scope:{tenantId:string;workspaceId:string;environmentId:string;runIds:string[];provisioningKey:string;provisioningDigest:string;carrier:"LTM";
    actors:{actorId:string;role:"administrator"|"facilitator"|"airport-agent"|"observer";participation?:"facilitator"|"airport-agent"|"observer"}[]};
  plannedEffects:{version:1;originals:SoakPlannedOriginal[];seedWork?:SoakSeedWorkOriginal[];setup:(SoakEffectBinding&{originalId:string;
    domain:"provisioning"|"identity"|"authorization"|"fields"|"administration"|"native"|"scanner";actorId?:string;revision?:number;nativeRecordDigest?:string})[]};
  limits:{maxDatabaseBytes:number;maxTables:number;maxRowsPerTable:number;maxTotalRows:number;maxCellBytes:number;
    maxDecodedRecordBytes:number;maxDecodedTotalBytes:number;maxRunIds:number;maxDurationMs:number};
}
export interface SoakGenerationInventory {
  version:1;selectedRunDigest:string;
  selectedClock:{state:"running"|"paused";speed:number;simulationTime:string;journalCursor:number};
  manifests:{runDigest:string;manifestDigest:string;configurationDigest:string;initialStateDigest:string;admissionCount:number}[];
  admissions:{runDigest:string;namespace:number;generationCursor:number;scheduleKeyDigest:string;flightIdDigest:string;originDate:string;slotDigest:string;admissionDigest:string;workDigest:string;prefixDigest:string}[];
  inventoryDigest:string;
}
export interface SoakEffectAuditResult {
  version:1; complete:true; databaseDigest:string; scopeDigest:string; inventoryDigest:string; examinedRows:number;
  duplicateEffects:0; invariantViolations:0; forbiddenEmployeeEffects:0; unsettledOriginals:0; unclassifiedRows:0; generationInventory:SoakGenerationInventory;
}
// Freeze these planning ceilings before capture. Actual census and deadline are qualification gates.
// Serialized decoded/indexed bytes do not claim a physical RSS bound.
export const LTM_SOAK_EFFECT_AUDIT_LIMITS:Readonly<SoakEffectAuditInput["limits"]>=Object.freeze({
  maxDatabaseBytes:512*1024*1024,maxTables:200,maxRowsPerTable:250000,maxTotalRows:1000000,
  maxCellBytes:32*1024*1024,maxDecodedRecordBytes:32*1024*1024,maxDecodedTotalBytes:512*1024*1024,
  maxRunIds:8,maxDurationMs:120000,
});
const MAX_INVENTORY_BYTES=16*1024*1024;
const MAX_STDOUT_BYTES=MAX_INVENTORY_BYTES+8192;
const errors = ["INVALID_INPUT","UNSAFE_BACKUP","LIMIT","INCOMPLETE","CONTRADICTION","UNKNOWN_AUTHORITY"] as const;
type Failure = typeof errors[number];
function fail(code:Failure):never { throw new Error(`LTM_SOAK_EFFECT_AUDIT_${code}`); }
function canonical(value:unknown):string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical((value as Record<string,unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function digest(value:unknown) { return createHash("sha256").update(canonical(value)).digest("hex"); }
function checkedInput(input:unknown) {
  // Bound the supplied plan before cloning or schema traversal. This also rejects cycles.
  let bytes=0, nodes=0; const ancestors=new Set<object>();
  function visit(value:unknown, depth:number) {
    if(depth>32 || ++nodes>2000000) fail("INVALID_INPUT");
    if(typeof value === "string") bytes+=Buffer.byteLength(value);
    else if(value && typeof value === "object") {
      if(ancestors.has(value) || (!Array.isArray(value) && Object.getPrototypeOf(value)!==Object.prototype)) fail("INVALID_INPUT");
      ancestors.add(value);
      for(const [name,entry] of Object.entries(value)) {bytes+=Buffer.byteLength(name);visit(entry,depth+1);}
      ancestors.delete(value);
    } else if(value!==null && !["number","boolean"].includes(typeof value)) fail("INVALID_INPUT");
    if(bytes>16777216) fail("INVALID_INPUT");
  }
  visit(input,0);
  function object(value:unknown,required:string[],optional:string[]=[]):Record<string,any> {
    if(!value || typeof value!=="object" || Array.isArray(value))fail("INVALID_INPUT");
    const item=value as Record<string,any>;
    if(required.some(k=>!(k in item)) || Object.keys(item).some(k=>![...required,...optional].includes(k)))fail("INVALID_INPUT");return item;
  }
  function text(value:unknown,maximum=160):void {if(typeof value!=="string" || !value.length || value.length>maximum)fail("INVALID_INPUT");}
  function hash(value:unknown):void {if(typeof value!=="string" || !/^[a-f0-9]{64}$/.test(value))fail("INVALID_INPUT");}
  function positive(value:unknown,maximum=Number.MAX_SAFE_INTEGER):void {if(typeof value!=="number" || !Number.isSafeInteger(value) || value<1 || value>maximum)fail("INVALID_INPUT");}
  function array(value:unknown,maximum:number):any[] {if(!Array.isArray(value)||value.length>maximum)fail("INVALID_INPUT");return value;}
  function binding(value:unknown,setup=false) {
    const entry=object(value,["table","key","recordDigest",...(setup?["originalId","domain"]:[])],setup?["actorId","revision","columns","nativeRecordDigest"]:["columns"]);
    text(entry.table);hash(entry.recordDigest);
    if(!entry.key || typeof entry.key!=="object" || Array.isArray(entry.key) || Object.keys(entry.key).length<1 || Object.keys(entry.key).length>8)fail("INVALID_INPUT");
    for(const [column,value] of Object.entries(entry.key)) {
      if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(column) || value!==null && typeof value!=="string" && (typeof value!=="number" || !Number.isSafeInteger(value)))fail("INVALID_INPUT");
      if(typeof value==="string")text(value);
    }
    if(entry.columns!==undefined) {const columns=array(entry.columns,64);if(!columns.length || new Set(columns).size!==columns.length || columns.some(c=>typeof c!=="string"||!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(c)))fail("INVALID_INPUT");}
    if(setup) {text(entry.originalId);if(!["provisioning","identity","authorization","fields","administration","native","scanner"].includes(entry.domain))fail("INVALID_INPUT");
      if(entry.actorId!==undefined)text(entry.actorId);if(entry.revision!==undefined)positive(entry.revision);
      if(entry.nativeRecordDigest!==undefined) {hash(entry.nativeRecordDigest);if(entry.domain!=="native"||entry.table!=="workstations")fail("INVALID_INPUT");}}
  }
  const raw=object(input,["databasePath","databaseDigest","scope","plannedEffects","limits"],["physicalFormat"]);
  if(raw.physicalFormat!==undefined&&raw.physicalFormat!==2&&raw.physicalFormat!==4&&raw.physicalFormat!==5&&raw.physicalFormat!==6&&raw.physicalFormat!==7)fail("INVALID_INPUT");
  text(raw.databasePath,4096);hash(raw.databaseDigest);
  const caps=object(raw.limits,["maxDatabaseBytes","maxTables","maxRowsPerTable","maxTotalRows","maxCellBytes","maxDecodedRecordBytes","maxDecodedTotalBytes","maxRunIds","maxDurationMs"]);
  for(const [key,value] of Object.entries(caps))positive(value,key==="maxTables"||key==="maxRunIds"?256:key==="maxDurationMs"?300000:Number.MAX_SAFE_INTEGER);
  const selected=object(raw.scope,["tenantId","workspaceId","environmentId","runIds","provisioningKey","provisioningDigest","carrier","actors"]);
  for(const key of ["tenantId","workspaceId","environmentId","provisioningKey"])text(selected[key]);hash(selected.provisioningDigest);
  if(selected.carrier!=="LTM")fail("INVALID_INPUT");for(const run of array(selected.runIds,256))text(run);
  const actors=array(selected.actors,32);if(actors.length===0)fail("INVALID_INPUT");
  for(const actor of actors){const entry=object(actor,["actorId","role"],["participation"]);text(entry.actorId);
    if(!["administrator","facilitator","airport-agent","observer"].includes(entry.role) || entry.participation!==undefined&&!['facilitator','airport-agent','observer'].includes(entry.participation))fail("INVALID_INPUT");}
  const plan=object(raw.plannedEffects,["version","originals","setup"],["seedWork"]);if(plan.version!==1)fail("INVALID_INPUT");
  for(const value of array(plan.seedWork??[],12000)) {
    const entry=object(value,["runId","workId","operationId","kind","dueTime","timeBasis","order","payloadDigest","workstationId"]);
    for(const k of ["runId","workId","operationId","kind","dueTime","workstationId"])text(entry[k]);hash(entry.payloadDigest);
    if(!["wall","simulation"].includes(entry.timeBasis)||!Number.isSafeInteger(entry.order)||entry.order<0||!Number.isFinite(Date.parse(entry.dueTime)))fail("INVALID_INPUT");
  }
  for(const value of array(plan.setup,100000))binding(value,true);
  for(const value of array(plan.originals,100000)) {
    const entry=object(value,["domain","actorId","operationId","envelopeDigest","receiptDigest","expectedStatus","effectBindings"],["runId","installationId","expectedCode"]);
    if(!["native","fields","agent","administration","scanner"].includes(entry.domain)||!["committed","rejected","boarded"].includes(entry.expectedStatus))fail("INVALID_INPUT");
    for(const key of ["actorId","operationId","runId","installationId","expectedCode"])if(entry[key]!==undefined)text(entry[key]);
    hash(entry.envelopeDigest);hash(entry.receiptDigest);for(const value of array(entry.effectBindings,128))binding(value);
  }
  const value=structuredClone(raw) as SoakEffectAuditInput, {limits,scope}=value;
  if(!isAbsolute(value.databasePath) || resolve(value.databasePath)!==value.databasePath
    || scope.runIds.length>limits.maxRunIds || new Set(scope.runIds).size!==scope.runIds.length
    || new Set(scope.actors.map(a=>a.actorId)).size!==scope.actors.length
    || value.plannedEffects.originals.length+value.plannedEffects.setup.length>limits.maxTotalRows) fail("INVALID_INPUT");
  return value;
}

/** Inspect only a sealed database-consistent copy. The process deadline includes blocked SQLite calls. */
export async function verifySoakEffects(input:SoakEffectAuditInput):Promise<SoakEffectAuditResult> {
  let snapshot:SoakEffectAuditInput;
  try {snapshot=checkedInput(input);}catch {fail("INVALID_INPUT");}
  return new Promise((accept,reject)=>{
    const child=spawn(process.execPath,["--import","tsx",fileURLToPath(import.meta.url),"--ltm-soak-effects-worker"],
      {cwd:resolve(dirname(fileURLToPath(import.meta.url)),"../.."),stdio:["pipe","pipe","ignore"],env:{PATH:process.env.PATH,NODE_NO_WARNINGS:"1"}});
    let output="", settled=false;
    function stop(code:Failure) {if(settled)return;settled=true;child.kill("SIGKILL");clearTimeout(timer);reject(new Error(`LTM_SOAK_EFFECT_AUDIT_${code}`));}
    const timer=setTimeout(()=>stop("LIMIT"),snapshot.limits.maxDurationMs);
    child.on("error",()=>stop("INCOMPLETE"));child.stdin.on("error",()=>stop("INCOMPLETE"));
    child.stdout.on("data",chunk=>{output+=String(chunk);if(Buffer.byteLength(output)>MAX_STDOUT_BYTES)stop("LIMIT");});
    child.on("close",code=>{
      if(settled)return;settled=true;clearTimeout(timer);
      try {
        const value=JSON.parse(output);
        if(code!==0 || value.error) {
          const reason=errors.find(e=>value.error===`LTM_SOAK_EFFECT_AUDIT_${e}`) ?? "INCOMPLETE";
          reject(new Error(`LTM_SOAK_EFFECT_AUDIT_${reason}`));return;
        }
        if(value.version!==1 || value.complete!==true || value.databaseDigest!==snapshot.databaseDigest
          || value.scopeDigest!==digest(snapshot.scope) || !/^[a-f0-9]{64}$/.test(value.inventoryDigest)
          || !Number.isSafeInteger(value.examinedRows) || value.examinedRows<1
          || ["duplicateEffects","invariantViolations","forbiddenEmployeeEffects","unsettledOriginals","unclassifiedRows"].some(k=>value[k]!==0)) fail("INCOMPLETE");
        accept(value);
      }catch {reject(new Error("LTM_SOAK_EFFECT_AUDIT_INCOMPLETE"));}
    });
    child.stdin.end(JSON.stringify(snapshot));
  });
}

async function sealedFile(input:SoakEffectAuditInput) {
  const path=input.databasePath, parent=dirname(path), uid=process.getuid?.();
  // realpath catches symlinks at every ancestor, not only the last component.
  if(await realpath(path)!==path || await realpath(parent)!==parent) fail("UNSAFE_BACKUP");
  const file=await lstat(path), directory=await lstat(parent);
  if(!file.isFile() || file.isSymbolicLink() || file.nlink!==1 || (file.mode&0o777)!==0o600
    || !directory.isDirectory() || (directory.mode&0o777)!==0o700
    || uid===undefined || file.uid!==uid || directory.uid!==uid) fail("UNSAFE_BACKUP");
  if(file.size>input.limits.maxDatabaseBytes || file.size<512) fail("LIMIT");
  for(const suffix of ["-wal","-shm","-journal"]) {
    try {await lstat(path+suffix);fail("UNSAFE_BACKUP");} catch(error) {if((error as NodeJS.ErrnoException).code!=="ENOENT") throw error;}
  }
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const header=Buffer.alloc(100);if((await handle.read(header,0,100,0)).bytesRead!==100) fail("UNSAFE_BACKUP");
    const pageSize=header.readUInt16BE(16)===1 ? 65536 : header.readUInt16BE(16);
    if(header.subarray(0,16).toString("binary")!=="SQLite format 3\0" || header[18]!==1 || header[19]!==1
      || pageSize<512 || (pageSize&(pageSize-1))!==0 || header.readUInt32BE(28)*pageSize!==file.size
      || header.readUInt32BE(24)!==header.readUInt32BE(92)) fail("UNSAFE_BACKUP");
    const hash=createHash("sha256");for await(const chunk of createReadStream(path,{fd:handle.fd,autoClose:false,start:0})) hash.update(chunk);
    if(hash.digest("hex")!==input.databaseDigest) fail("UNSAFE_BACKUP");
    const after=await handle.stat();if(after.dev!==file.dev || after.ino!==file.ino || after.size!==file.size
      || after.mtimeMs!==file.mtimeMs || after.ctimeMs!==file.ctimeMs) fail("UNSAFE_BACKUP");
    return {dev:file.dev,ino:file.ino,size:file.size,mtimeMs:file.mtimeMs,ctimeMs:file.ctimeMs};
  }finally {await handle.close();}
}

type Row=Record<string,SQLOutputValue>;
const knownTables=new Set(`accepted_work_dependencies administration_plan_requests administration_workflows admissions agent_actions agent_activity agent_artifacts agent_attempts agent_authorization_audit agent_authorization_requests agent_authorizations agent_decisions agent_execution_grants agent_installations agent_journal_quarantines agent_native_authority_epochs agent_outbox agent_plans agent_profile_authority_epochs agent_proposals agent_requests agent_reviews agent_setup_grants agent_tasks archived_entities archived_typed_entities customer_contributions customer_edit_receipts customer_permissions customer_query_pages customer_schema_active customer_schema_audit customer_schema_drafts customer_schema_grants customer_schema_installation_grants customer_schema_releases deployment_operator_audit deployment_operators environment_bindings environment_lifecycle_policy environment_participations environment_restore_actions environment_restore_markers environment_timetables external_operations flight_archives flight_movement_programs gate_agent_authority_epochs generation_baggage generation_legs generation_locators generation_progress generation_work_execution historical_work intents invitations journal login_attempts ltm_provisioning ltm_provisioning_pending_access ltm_provisioning_steps memberships metadata naming_associations naming_browser_bindings naming_codes naming_forgets naming_locations naming_mutations naming_positions naming_profiles naming_terminals operational_client_attribution operational_workspaces party_groups party_items party_operations previews product_account_audit product_actor_directory product_auth_user product_auth_rate_limit product_auth_session product_auth_account product_auth_verification receipts run_scopes runs scanner_attempts scanner_client_contexts scanner_fences scanner_gates scanner_issuances scanner_pairings scanner_slots seat_occupancy sessions source_audit source_bindings source_callback_replay source_connections source_current source_inventory_publications source_namespaces source_operation_state source_operation_transitions source_party_approvals source_private_attributes source_quarantine source_record_routes source_records source_retention source_tenant_usage_windows source_usage_windows source_views source_workspaces sqlite_sequence station_query_pages synthetic_environments tenant_audit tenant_memberships tenants training_apply_requests training_imports workspace_grants workspace_invitations workstations`.split(" "));
// Pinned schema-v2 authority census from the real CLI-provisioned service at e6befee.
// Empty authorities remain mandatory: absence cannot mean an effect count of zero.
const requiredTables=[...knownTables];
const requiredStructuralSchema:Record<string,string>={"index:administration_workflows_owner":"0ca5fef7a5f35a9d3bd0601bb55909b49a1db5e4e2fe3e39db3c61b54c73f4a9","index:admissions_key":"20d5bdc848dcff99b1ee2ee72c359fde73ff6027460f714a8a03d9a52309af0f","index:agent_installations_target":"09f3d554dde97f91005fb3fb419f0c9a8ddfab47de511b14654828d14c19ec7b","index:agent_one_attempt":"3340ffcfb56a5cb02348d3788418ed8c8c7919dbc2c13fd0b68dea69625bff0f","index:agent_tasks_owner":"be899d1579f8fb6385b0a60230e2e6cbe64782009f76bc6169d73fe7a8b4b14b","index:historical_work_flight":"1419624bb7dede4fa1ee5f51ad8392d4ad19f5538dd19fc44bd57c82d6aa8cbe","index:product_auth_account_user_id_idx":"1adb0d2a614eafded8f21b7a03f54248e1c07d905ff9a11619e91cb422559430","index:product_auth_session_user_id_idx":"45940693152106b0abb60657b3d28b5d505c00d5839c6d041f914574694dcdf9","index:product_auth_verification_identifier_idx":"ebbe9e2e560c7600dd63573e6d83540521199f173e6724d29f6a226285a20353","index:scanner_active_gate":"3564bc6b737d63345682b117af2577162d530e40d9c1bcda8ee628b34606e447","index:scanner_active_pairing":"5375eabf746118124f2098f823a7df23e3bfb82a02874541b3b726e3a54224c5","table:accepted_work_dependencies":"c317ade24732082fa97149e73b1aa48431330f37acc0d6c2e443bd2bfe66aeb0","table:administration_plan_requests":"0ee75a78de4ded080fc177ac05d6ccb5de799ee5ac9d039bb0426b6d5875c720","table:administration_workflows":"b908a3300bb6029fc7e2855dd2b4bc0acbef7861d7a4a002fc03c46913f9972c","table:admissions":"8070b94240e82fad2306639cbc9fe87abf684890cce70613f8667545580b77e5","table:agent_actions":"030c5075428a813cd7657fca5bd4eddb967e6ab255a2173f1fd945d5f9019610","table:agent_activity":"230e0d7aefabd19b0568a5f0ea0af0a8df2204b83cabf4037a50e31ca0e24606","table:agent_artifacts":"f282410914f69a7bde0bddb1a39cc8fe7b878503f5e7e2b41cd0878c5779ce3b","table:agent_attempts":"f7be535d54f1ddb599026aedf775404367e3f51d0c29d0ece432575dc870807d","table:agent_authorization_audit":"59cf8b5e396e51dcc7df8896e86ed29c2aed5f72c219207cde800f1f8f44ffaf","table:agent_authorization_requests":"9480969dc51dc38cb4986e100c967acc1aeb780bbf36b4c256f503649a01e3fa","table:agent_authorizations":"65aa34071aca1fcb7f4852f9edffcd968ead117892eb0e095dcffae48012f80b","table:agent_decisions":"80dbbddc6641aff0f3ff877037cc4d99175e8c0507e6175d57e21b7fcc3fdb6e","table:agent_execution_grants":"4c90afa04e5a03f48b27e8642d0db62ba74e7f5feeb943fd8bd4c2b7f772552a","table:agent_installations":"4725f5a43a9b0ba366a45f255f33cf2cd7facd6886d402e7d473f9ab9c07ba6b","table:agent_journal_quarantines":"30a1ef17a061b86b5a189422424964df6e9fee20e5d00d26a49dff3af98dc747","table:agent_native_authority_epochs":"3d2e0719067fd8ef829284bf2815bee341690fe5900e9e33a82abcd95a66b8ab","table:agent_outbox":"d092fd3696115c1415e75d4397e358c2080f622046624521318a816dcc3702d3","table:agent_plans":"9649b5a19f908baf212cb38dc1389b2d0f7310fd2c5754f29f632dfb5f8e3dd3","table:agent_profile_authority_epochs":"a59963b22da566d0f7f7919da6cc6f3072e195811da1631ed5102fce1fddbbb5","table:agent_proposals":"4a358b7bac4011a6723cf48b4d5e3c65a4dbb70c10081687159f184dc817bbca","table:agent_requests":"a26e81cad14d17cb7fca2e07153194decc3847e03b8a3d1239c580d5f52f789a","table:agent_reviews":"1f594107ff72abf71b44a4ad9eeae474110549666954d98a071faf6d9c5c9e88","table:agent_setup_grants":"03e94912fc3f1695dcf6d945dfcb7bdaf6489e0c5481c90e7671c3c0ce59ae0e","table:agent_tasks":"81a3c6ffe8f5d9c0286416901e1985d1dfb4e55c3333d6eb0c0045c0dcabb25a","table:archived_entities":"dfdb6b4319e30b1da589a6e366fe103df134f5577c17ceb5e4be6740941ee414","table:archived_typed_entities":"5806f42c0d711d6b879028c41833e84ea596eb42fed7575ad0d405d2f98a9d70","table:customer_contributions":"0dc4b31476aee9155f6f6f1ac7e6495cde2041496e975cc9f3894a45242fe397","table:customer_edit_receipts":"045b15dfff68171e52faa67923123e0517423baa022320bd519bb2933d536457","table:customer_permissions":"ac1a1ea20da64ba0cb9ab3c441a8f47bbd9b8ae6fb4fcbd9ce189a3f2f798074","table:customer_query_pages":"bd868f0a7dc37cf116e4795b31a25d8fc2c748d86287c8bdf1a0cd1893bf586e","table:customer_schema_active":"c273b99006c8c593acd888b5d88f1f150ee5aa1ef4533e9d907f0007176c2eab","table:customer_schema_audit":"e67f4f8e818af8848619d0c7d39f406db4e74cc68a05f52cd7fc8bb8bb7d30ef","table:customer_schema_drafts":"73d97be13eff72f353419b9d5ee0c05165b3f10d4c2a1a37210f2d03c2e131c1","table:customer_schema_grants":"723839bcb716b074102f328b1d87063a22012a103861cf98965c69befe4cf1cd","table:customer_schema_installation_grants":"40bbca35b0eef05ec5287f4aff52b7a5963c06ecad5f9c696c8296837db075f5","table:customer_schema_releases":"9f98530e1a14a5f81bc9d06c2d31532e80340de345ecd74ebc89ea345f1b5d0e","table:deployment_operator_audit":"cb548c2b8bb3903bb7c75e84ad9c30435c76efaba5eb7203fc901866d3ad8c81","table:deployment_operators":"5b07cf67826b4bca60448569b151bbe7cb900ff3d616f8a32e9224ad28c991cc","table:environment_bindings":"c2ae6729aeaf3d8ccb8a4ba7a0ac30ea9b229df70a32cfac67f3d71ef194dd1c","table:environment_lifecycle_policy":"3572e3940e814cf415ba046cad7040eef6ef93727ac11c5351f65a39874f6db0","table:environment_participations":"9707fed66af700853297fed254f63ec0d0406511e3be69564249a192a4d5c7ff","table:environment_restore_actions":"3aef2955ac588a30c3128bdc0e84f914d19fda863466b077f0152321ba30822e","table:environment_restore_markers":"a8f2c135c206d0959e53818f55f2a987a830e51c75ea6a367789f7dee358072b","table:environment_timetables":"f5fc3a6bf5cc5ce0bf13ede88eb0f6dfb3430963736070c906267e119bd95bb0","table:external_operations":"8e3079f3e0dd3e29241c028c18ae79a95d791001b10918012d2be6a191a3e8a7","table:flight_archives":"6281b91a9d8c8bbde42ced91a9012103dda51420bd2fe1a0af771e3da75b481b","table:flight_movement_programs":"727c36d0e1156ab89d90bbc5a268e438f0834490602bdea15f0b7e71ce9310a1","table:gate_agent_authority_epochs":"726a5fd152d1baee7014a7cc4d6c7e9d0a3a3475b04cbfb2032202ea4e00e036","table:generation_baggage":"664fe4f73463df9c692278c657a647dc8b541594caefb85815902afec1ebfc18","table:generation_legs":"2ab82373b02e5fec30c54b5d4e6b7f6db8767f03e0bad695476df38662a8af45","table:generation_locators":"3dd2058867b29185916a74d9376633ab8c3237b4a35774c304c9d850387e0f81","table:generation_progress":"6f52aa244fd228b4936a88d2cddbdc7f214a12968486f35527a122d056eb2f2e","table:generation_work_execution":"b5b59f463dee4dd846da14c9aea9b3048f75633726d17bb33e3bdf87090672ee","table:historical_work":"57d28b86c4955164a09387422f77c65e82ab9548f6f8dab19420815947e0d32f","table:intents":"e4bc54d1c7c3c13027afc3ceedd2ce9c06c0312a681185a1ed49844f7a2630da","table:invitations":"eda84112fa364851fd44810e251b2801aae38e6f795320c82592f6bda612d0fb","table:journal":"60bf10d4ebe7a73dcebee1c226755f76a25419b62711218847b6ff80c9fbb823","table:login_attempts":"08fedd71cb1190dbb0b921ad7204d8af5b07c5277a523c3027a3f1309412658a","table:ltm_provisioning":"c564e27eef55e77e8230a2cf601ceecb20b978816423b463d4aeccc480d5e721","table:ltm_provisioning_pending_access":"4b2a1d4c6e7c8478cfb41b0a7388a2ce17c7f935dc6186c19347ff1a55faa26e","table:ltm_provisioning_steps":"afe04137435930019b495392164cda1a387660d7fe9dae80fabc25c035c12685","table:memberships":"88bdd62f7f69a97e06c65cae78ad82c34614627b773bb128fab181fb567ee4d1","table:metadata":"6dedfaa7a8b9825fbae0e91a0f3290d6dd188505a835b71e681358d93a85189e","table:naming_associations":"d4a911d1ed9b8a7cc66cbcdd6e8125282e9ae420439e708d0930eb9f396f2f57","table:naming_browser_bindings":"3c7f66048f7f8fcc731d9756943e248c3ab51c41abd325655971559fc67a0286","table:naming_codes":"6f965ff2186b02cba30c4178599aaeaf5d23856f9c65787fdc6bc22d5395cf28","table:naming_forgets":"a43ab155a44fc0e6155355e3bfbd20531ea9c8b33f963bb3753fe4752f7dfa43","table:naming_locations":"0d50afb3a71e07976ebf12a827a6bf0c8b63ae510d752a740d3aed21f4c82c55","table:naming_mutations":"a310df79dec0ea06017056eea4a8d993cd50e186092cfac30c1ce3c7e584db72","table:naming_positions":"9d41fd8c05d8b5e1e23cebd46be46fe2d92b9d75ea8b87095549d1fc76bd0a2f","table:naming_profiles":"c4c2c1b9fefdd945cf3f976024776fcb75c74b2af2ba766324a7cc24437b590c","table:naming_terminals":"12630314e95f86d3732254d36cf3395725fe4fef8c1b0de86baca5f87773e3bb","table:operational_client_attribution":"d0d7bb88a433f9469cb27f454579b8aea8c17bb10accb06cfcc3cd42426563fd","table:operational_workspaces":"d9e4f2e3167f3553b306704e5571a4276d2fd85781db4ab080c0585584620f93","table:party_groups":"e7feaf0b7cba5a6315bd5c883e3ff1cd95284cc9c5631daed84a81949bbe5fa6","table:party_items":"c741b9fbd360d681c89c13683b0293491e963a416c792588fba8a4628ff2e1b6","table:party_operations":"15ee5df2a56eeeed6eeb4fc32b21577cf8b9bc43cecfb92a43e197f6be0b5816","table:previews":"496bbdfc304bd7a68f738da423c24dbcbfe6b50db7ea50229d133d7a0a7fbed5","table:product_account_audit":"c41bc7812d6c4efb376e27d853d84e9f15752543e60f587688723fe129416fde","table:product_actor_directory":"2ec050ec279a565ce72e7b8e70832f74200c5c39475bcfa12bdd49209cd0a979","table:product_auth_account":"fe24bc64615d3e258f999f802b6cad520ca484cb014ee77ad64fffb4302d1849","table:product_auth_rate_limit":"ac72241c9c030809b1254da2a645f066203716fb9093de2b91d9ab9efc9337a0","table:product_auth_session":"e55a68a833c3fa6affd2bf5bae788944c3b42f4e6fd786d075cc0cfbbb78a1f4","table:product_auth_user":"cc4e6197d8b5f2b784ba7d483a51dc378476051119e8f7f480020afd105d622e","table:product_auth_verification":"f9c277e99e017ac40b7eeffd983d1909810cb4b592187cc8f57408cbfa56d058","table:receipts":"3b8e0f392bcac2fb657fbe49f02770c0d8be31a1a2c0d652731812e58c2de6a1","table:run_scopes":"a10b0909f61cac09a7f928f21651e86aedd3e8e094235ff0e92c695ca5f8c67d","table:runs":"bf3f501d4b321098e5ea9ce844ff5bbb0ef737f2be67d160d6efa4d8e53bd2a8","table:scanner_attempts":"5efe78677d19b9f6365e09e291a981efa9a2ea4aec48d52215ac913cbadf7963","table:scanner_client_contexts":"618b8ef6c1d30b0c06067f22a59cb5c60aeae7d70b0db87ee522ccf146ae5238","table:scanner_fences":"6657b0ae41ea6c8ed57d1322cabc2309aab9fefa0a3d4016a7d9e99fca82620c","table:scanner_gates":"943bf4aaa3141d6bbbd498d3cab07dfcb85f756594f2375d4c267cbdbcb40e62","table:scanner_issuances":"e563b44d09ab8cc2de1a2232a6417288aee84be12bfd9fcbc14b4cc15c7ba1c3","table:scanner_pairings":"341586474309d8de012b9df782eccd90993d51e80d7451809ad337f5f247df08","table:scanner_slots":"c6c1d2e68feaf42ff0675ac945acdd4e29913c88a58ea3c783d112d8eb882234","table:seat_occupancy":"066fbc259cf5b2887493370d9ac9446661a047c488c8446e8016049c0b46b18d","table:sessions":"9bae699335db27681a812bb5143796db8ec069e68f1ba1fd8fe24abf444834c0","table:source_audit":"3f907416b26d3813983387918a37dec3ad273d88d145bfb329d7b32ee3bc28a8","table:source_bindings":"9a7f412ac407232a99dce5e816605205e6002730922e33471551aaf14a5018f1","table:source_callback_replay":"fbf74e41660f1068d958cfd6deb082be9955b242d5c388f46572ce900389a290","table:source_connections":"689841f5db1da188c8382e4cdf984ccb4ef1ba78ad1bfb20843deb02e75dc328","table:source_current":"693de996cc2323614ca4cee7be1253f4bd9955354ae30bec8545bf29b700565e","table:source_inventory_publications":"abe62308f87e5f337636d21e791928294b492a0f8a4a2680575f5cc6d0db0646","table:source_namespaces":"574ca626cdf9cda60fbb9082569240ac2a64884a21a61cba3e650b76a5374d6e","table:source_operation_state":"6efed7a75cc41b8ca2ffbb5121decfdf20f5a39bdb8f27de52d6017572660272","table:source_operation_transitions":"04112fee3b884f15ae8041423d8476611e739b4c1248cb51471b2096a70820b7","table:source_party_approvals":"4a25ac23eedb207669b712dfae63b572f41afe85508e4b229c4ffcdc97102884","table:source_private_attributes":"62c3ca5a2e14ec56f14946ab4a4248b252674a3f42e7e724256fde39f2ca5fe2","table:source_quarantine":"b9167c1c7348d0228921cef43d205c8b947cc44ead7d607354516137607898e6","table:source_record_routes":"4248b6a6ce2e4891c47264dd080b188326ef405a208cdfdddb931b5f9ad7d348","table:source_records":"5830874f5d41266fff4309b37bb5d83553b798b47cc9b530b8966ae77ea0529a","table:source_retention":"cbe6f01462e1df9e91325cbc8733e4b6ef623a039d5adec7d39d1e2ddb867629","table:source_tenant_usage_windows":"3d1a7f0e2b1fb818b68a6e495fbea02a631452d0eb18eb39bc5842439f5e04d6","table:source_usage_windows":"00cecfca2f4994e87fca4742aae00b1807947f85307fe6c68d512835369cdde8","table:source_views":"6ae883f221f2d975f896a96e6d8a06cf60419cab105e9a66f671bad9e6f7eba7","table:source_workspaces":"15f7b1f133033314e542bc790420cd155fc847e3e872b72d6aef1677ad29d324","table:sqlite_sequence":"4cb1eaf14467f226196148cb5688569660cb290d414bae4c1c450b149b62befd","table:station_query_pages":"bac2ba4d48383a836c4b3204e2a195bd324c2bf7a312ae061f63b795821918fb","table:synthetic_environments":"19a105c41fff674fcafabdf428e105615feaaed81bb5faa5050972707b331888","table:tenant_audit":"6e08a0285b7cb1eb7ce479f431b7293658f97fff76834c7a31ce7013072970f9","table:tenant_memberships":"9b708ced46979143c5ba58d338a6ff4b9ef5da82aa986c2ddde5a740a4ff2128","table:tenants":"e9697da49c36f46cc4e4819bbfc5ea9c29d8f05c7a78d91e870af8ed7fd87daf","table:training_apply_requests":"b43334227b49674e6df776beb467c8b584bf65a541cc936bfbfb81c1faf9a566","table:training_imports":"18af6a7f1f702d2158b7b693626e0035d2d69d706a02fefba6e6bc24a720367a","table:workspace_grants":"eaedf8695ab579220edfb230f77111873383d494ab470927836cd3d0074dfcda","table:workspace_invitations":"3520015602c20d9b49ef6cb851df829f6ba934e573b939855502d3c2324002a0","table:workstations":"c14d750826c266f603473edbbc5210ea8dd4da5517990abbb1872f4b37f1f55e","trigger:agent_action_immutable":"0995e6cde95bd1d879fd6494a1278ba5d01492b779472ec6f7eeb780bc81ffae","trigger:agent_artifact_immutable":"e40092de371a98ea4ef0fa410251f1847c2bf0e6344faa600413acddf5842b34","trigger:agent_decision_immutable":"9c8ebdc1b5256c507713cd6785d32be8865e4f6d74ab18126178574328c72a3a","trigger:agent_epoch_deployment_operators_delete":"201524ea011a061ad76539b4bc6e8789e103663cacf5003ffb2102119b4c347b","trigger:agent_epoch_deployment_operators_insert":"783d924fba3c6e325458bd06eeb4089ca649314927c5c15a7bb4aa03b6e9e4c9","trigger:agent_epoch_deployment_operators_update":"1e49ddc035cc92024f8c8523a094b06e390d93d7ffc54d8942b2472f52cb84f6","trigger:agent_epoch_product_actor_directory_delete":"7b7aa52f4a0a85c5c9bb5020c885fc4be7706f6089537e1717e76df4495dfa4e","trigger:agent_epoch_product_actor_directory_insert":"1f7d8491b4f31efdf9a47f713e1ff5c04762b3d486e74fe0595406a6af67864e","trigger:agent_epoch_product_actor_directory_update":"9cde576cde90ba3b5bc8b8f4771cbf70f0f876490f616b23cc1571ccdaa60daf","trigger:agent_epoch_tenant_memberships_delete":"f9876e9413a167930714fe6098f2c8f0a1e25d693e8427795e4333665a017c8c","trigger:agent_epoch_tenant_memberships_insert":"5a199541f0f18a5ab7c5a361a5fd7526d02d6d3f3fdd14f952fd45f21284f82e","trigger:agent_epoch_tenant_memberships_update":"96219fdb2ea6f0c15a3a8f491fe59360ce9f06f922de53280e0fa235f063c28e","trigger:agent_epoch_workspace_grants_delete":"1b59aa47ac2343306d1e843115f284d01a69269c1033466aa385f7704aaa008d","trigger:agent_epoch_workspace_grants_insert":"d9c2e70149a739f34bbd02b2753cddc51063d070ef2b77eed68e0d1206de1605","trigger:agent_epoch_workspace_grants_update":"df51f0c4e407a5be513b47438fc42134afa74c44684bf47ea40c34c40946849c","trigger:agent_plan_immutable":"8553172c548a96b66ac82323a4178fc13b247f6a7690a73ee48bef2a7e1ba851","trigger:agent_proposal_immutable":"e8cbafbcc7bcb0ee86c4cf56f95fd8900f5fb82eb30b6f38cd089bc222097c7b","trigger:agent_receipt_immutable":"4d6f955bdc3d59ddff3013486431e7c42ae5a5ad065d26278e3b14f0736dd943","trigger:agent_review_immutable":"5d436f20ec6d025889b2bb49d5f63a041c63ec7f722e4add59254a149adfe031","trigger:agent_task_identity_immutable":"ac8e8854257d941b7e0dee6c7ec7c988797c692f1a431bdd3b8189472e72861f","trigger:gate_agent_field_delete":"089482a3d88111ea915e813bcd7a0763b170907556abe8ae7ee69f7f29c5a45e","trigger:gate_agent_field_insert":"1d002d73b49c996d38010245c105ad0e1292a39f31e974dc87ae642d6d0a65aa","trigger:gate_agent_field_update":"0bd436812bb34ffd1f2c08065c49e4e3cee99477a34fb27fbe7ddab975c50820","trigger:gate_agent_run_delete":"4eb461cf148f03f56c54c45fbd5ac4ce2d4770cebd4261a468c0defd354422c1","trigger:gate_agent_run_insert":"06bdad5b9cb69326783b786bd1a7691a03a1b6589f739d56e9b26b97b77fddc1","trigger:gate_agent_run_update":"273bb33355405cd6078864167f17483fbcfe86ed3a827dc6ce216a8d4c278d4b"};
const requiredColumns:Record<string,string[]>={
  "accepted_work_dependencies":["run_id","work_id","origin_actor_id","origin_operation_id","interpretation"],
  "administration_plan_requests":["actor_id","family","request_id","intent_digest","workflow_id"],
  "administration_workflows":["id","owner_actor_id","installation_id","record"],
  "admissions":["admission_key","created"],
  "agent_actions":["id","target_key","task_id","proposal_id","operation_id","agent_actor_id","record"],
  "agent_activity":["target_key","task_id","sequence","record"],
  "agent_artifacts":["id","target_key","task_id","record"],
  "agent_attempts":["id","target_key","task_id","task_generation","lease_generation","owner","leased_until","status"],
  "agent_authorization_audit":["id","actor_realm","actor_id","target","action","subject_id","created"],
  "agent_authorization_requests":["actor_id","family","request_id","digest","result_id"],
  "agent_authorizations":["id","installation_id","owner_actor_id","record","authority_digest"],
  "agent_decisions":["id","target_key","task_id","proposal_id","record"],
  "agent_execution_grants":["installation_id","actor_id","record"],
  "agent_installations":["id","target","record"],
  "agent_journal_quarantines":["id","target_key","task_id","aggregate_record","created"],
  "agent_native_authority_epochs":["kind","resource_id","actor_id","epoch"],
  "agent_outbox":["id","target_key","task_id","deduplication_key","available","state"],
  "agent_plans":["id","target_key","task_id","record"],
  "agent_profile_authority_epochs":["profile_id","descriptor_digest","epoch"],
  "agent_proposals":["id","target_key","task_id","operation_id","record"],
  "agent_requests":["actor_id","target_key","family","request_id","request_digest","state","task_id","outcome","created"],
  "agent_reviews":["id","target_key","task_id","request_id","record"],
  "agent_setup_grants":["target","actor_id","record"],
  "agent_tasks":["id","target_key","target_kind","tenant_id","workspace_id","owner_actor_id","installation_id","record"],
  "archived_entities":["run_id","collection","entity_id","flight_id"],
  "archived_typed_entities":["run_id","kind","entity_id","flight_id"],
  "customer_contributions":["tenant_id","scope_key","entity_id","revision","value"],
  "customer_edit_receipts":["tenant_id","actor_id","operation_id","installation_id","environment","envelope","receipt","created"],
  "customer_permissions":["tenant_id","id","label"],
  "customer_query_pages":["id","tenant_id","view_hash","query_hash","value","expires"],
  "customer_schema_active":["tenant_id","installation_id","environment","revision","generation"],
  "customer_schema_audit":["id","tenant_id","installation_id","actor_id","action","created"],
  "customer_schema_drafts":["tenant_id","bundle_id","revision","value"],
  "customer_schema_grants":["tenant_id","workspace_id","actor_id","value"],
  "customer_schema_installation_grants":["tenant_id","workspace_id","actor_id","installation_id","environment","value"],
  "customer_schema_releases":["tenant_id","installation_id","environment","revision","value","created"],
  "deployment_operator_audit":["id","action","subject_actor_id","created"],
  "deployment_operators":["actor_id","revoked","version","updated"],
  "environment_bindings":["environment_id","generation","run_id","created"],
  "environment_lifecycle_policy":["environment_id","run_id","binding_generation","revision","source_operation_id","source_sequence","diagnostic","adopted"],
  "environment_participations":["environment_id","actor_id","role","revoked","version"],
  "environment_restore_actions":["environment_id","actor_id","request_id","action","envelope","receipt"],
  "environment_restore_markers":["environment_id","restore_id","bindings","created","verified_id"],
  "environment_timetables":["environment_id","configuration"],
  "external_operations":["tenant_id","operation_id","workspace_id","actor_id","connection_id","envelope","receipt","destination"],
  "flight_archives":["run_id","flight_id","retired_at","history_until","graph","digest"],
  "flight_movement_programs":["run_id","flight_id","version","program"],
  "gate_agent_authority_epochs":["kind","resource_id","actor_id","epoch"],
  "generation_baggage":["run_id","passenger_leg_id","license_plate","choice"],
  "generation_legs":["run_id","schedule_key","flight_id","namespace","admission"],
  "generation_locators":["run_id","locator","reservation_id"],
  "generation_progress":["run_id","manifest","next_namespace","cursor","horizon","last_success","error","next_due"],
  "generation_work_execution":["run_id","work_id","interpretation"],
  "historical_work":["run_id","work_id","flight_id","record"],
  "intents":["run_id","actor_id","operation_id","envelope","target","result"],
  "invitations":["token_hash","run_id","role","expires","used"],
  "journal":["run_id","sequence","created","event"],
  "login_attempts":["admission_key","created"],
  "ltm_provisioning":["key","digest","manifest","result"],
  "ltm_provisioning_pending_access":["key","actor_id","precondition"],
  "ltm_provisioning_steps":["key","step","receipt"],
  "memberships":["run_id","actor_id","role","revoked"],
  "metadata":["key","value"],
  "naming_associations":["id","tenant_id","workspace_id","owner_actor","value"],
  "naming_browser_bindings":["id","tenant_id","workspace_id","bootstrap_key","value"],
  "naming_codes":["tenant_id","code","profile_id"],
  "naming_forgets":["tenant_id","actor_id","workspace_id","operation_id","association_id","revision"],
  "naming_locations":["tenant_id","station","terminal_id","id","alias","value"],
  "naming_mutations":["tenant_id","actor_id","operation_id","workspace_id","action","envelope","receipt"],
  "naming_positions":["id","tenant_id","code","value"],
  "naming_profiles":["id","tenant_id","owner_actor","demo","epoch","value"],
  "naming_terminals":["tenant_id","station","id","alias","value"],
  "operational_client_attribution":["kind","scope_id","actor_id","operation_id","value"],
  "operational_workspaces":["id","tenant_id","name","mode","airlines","stations","created"],
  "party_groups":["tenant_id","operation_id","group_id","connection_id","value"],
  "party_items":["tenant_id","operation_id","item_id","value"],
  "party_operations":["tenant_id","operation_id","workspace_id","actor_id","envelope","value"],
  "previews":["id","run_id","actor_id","expires","preview"],
  "product_account_audit":["id","actor_id","subject_actor_id","action","source","created"],
  "product_actor_directory":["user_id","actor_id","enabled","created","authorization_revision"],
  "product_auth_account":["id","accountId","provider_id","user_id","accessToken","refreshToken","idToken","accessTokenExpiresAt","refreshTokenExpiresAt","scope","password","createdAt","updated_at"],
  "product_auth_rate_limit":["id","key","count","lastRequest"],
  "product_auth_session":["id","expires_at","token","created_at","updated_at","ip_address","user_agent","user_id"],
  "product_auth_user":["id","name","email","emailVerified","image","createdAt","updatedAt","username","displayUsername"],
  "product_auth_verification":["id","identifier","value","expiresAt","createdAt","updatedAt"],
  "receipts":["run_id","actor_id","operation_id","envelope","receipt","created"],
  "run_scopes":["run_id","tenant_id","workspace_id"],
  "runs":["id","preset","kind","status","replacement","created","activity","retained_until","sequence","state","initial_state","clock","pending"],
  "scanner_attempts":["run_id","actor_id","scan_id","pairing_id","session_hash","record","operation_envelope","terminal","created","hide_reply","credential_realm"],
  "scanner_client_contexts":["arm_id","pairing_id","value"],
  "scanner_fences":["run_id","actor_id","scan_id","request","created"],
  "scanner_gates":["id","run_id","actor_id","session_hash","tenant_id","workspace_id","workstation_id","reader_id","instance_id","token_hash","revoked","created","arm_version","credential_realm"],
  "scanner_issuances":["reference","run_id","document_id","document_revision","token","facts","encoding_error"],
  "scanner_pairings":["id","gate_context_id","run_id","actor_id","tenant_id","workspace_id","workstation_id","reader_id","reader_binding_revision","flight_leg_id","flight","token_hash","revoked","arm_id","created","lose_reply"],
  "scanner_slots":["run_id","reader_id","actor_id","scan_id"],
  "seat_occupancy":["run_id","flight_leg_id","seat","passenger_leg_id"],
  "sessions":["token_hash","actor_id","csrf","staff","created","expires"],
  "source_audit":["id","workspace_id","connection_id","created","code","actor_id","subject","details"],
  "source_bindings":["workspace_id","capability","airline","station","connection_id"],
  "source_callback_replay":["connection_id","event_id","created"],
  "source_connections":["id","workspace_id","tenant_id","value"],
  "source_current":["tenant_id","namespace","id","revision","value","deleted"],
  "source_inventory_publications":["tenant_id","namespace","revision"],
  "source_namespaces":["tenant_id","namespace","epoch","cursor"],
  "source_operation_state":["tenant_id","operation_id","value"],
  "source_operation_transitions":["id","tenant_id","operation_id","actor_id","created","status","code","attempt","evidence"],
  "source_party_approvals":["connection_id","capability","airline","station","fingerprint","actor_id"],
  "source_private_attributes":["connection_id","id","value"],
  "source_quarantine":["id","workspace_id","connection_id","created","code"],
  "source_record_routes":["tenant_id","namespace","id","external_id"],
  "source_records":["connection_id","id","revision","value","deleted"],
  "source_retention":["workspace_id","value"],
  "source_tenant_usage_windows":["tenant_id","started","count"],
  "source_usage_windows":["connection_id","started","count"],
  "source_views":["workspace_id","view_id","fingerprint","sequence","updated"],
  "source_workspaces":["workspace_id","generation","connection_id","sequence"],
  "sqlite_sequence":["name","seq"],
  "station_query_pages":["id","tenant_id","signature","query_hash","value","expires"],
  "synthetic_environments":["id","tenant_id","workspace_id","name","lifecycle","carrier","profile","seed","reference_time","current_run_id","generation","desired_clock_state","maintenance","created"],
  "tenant_audit":["id","tenant_id","workspace_id","actor_id","action","subject","created"],
  "tenant_memberships":["tenant_id","actor_id","role","revoked"],
  "tenants":["id","name","created"],
  "training_apply_requests":["run_id","actor_id","operation_id","request","envelope"],
  "training_imports":["run_id","value"],
  "workspace_grants":["workspace_id","actor_id","role","airlines","stations","version","revoked","capabilities"],
  "workspace_invitations":["token_hash","tenant_id","workspace_id","issuer_id","role","airlines","stations","expires","used","capabilities"],
  "workstations":["id","run_id","actor_id","mode","reader_id","fault_delay","lose_reply"],
};
export const FORMAT5_AUDIT_POLICY={associations:{"index:administration_workflows_owner":"administration_workflows","index:admissions_key":"admissions","index:agent_installations_target":"agent_installations","index:agent_one_attempt":"agent_attempts","index:agent_tasks_owner":"agent_tasks","index:historical_work_flight":"historical_work","index:product_auth_account_user_id_idx":"product_auth_account","index:product_auth_session_user_id_idx":"product_auth_session","index:product_auth_verification_identifier_idx":"product_auth_verification","index:run_work_identity":"run_work","index:run_work_schedule":"run_work","index:run_work_shape":"run_work","index:scanner_active_gate":"scanner_gates","index:scanner_active_pairing":"scanner_pairings","table:accepted_work_dependencies":"accepted_work_dependencies","table:administration_plan_requests":"administration_plan_requests","table:administration_workflows":"administration_workflows","table:admissions":"admissions","table:agent_actions":"agent_actions","table:agent_activity":"agent_activity","table:agent_artifacts":"agent_artifacts","table:agent_attempts":"agent_attempts","table:agent_authorization_audit":"agent_authorization_audit","table:agent_authorization_requests":"agent_authorization_requests","table:agent_authorizations":"agent_authorizations","table:agent_decisions":"agent_decisions","table:agent_execution_grants":"agent_execution_grants","table:agent_installations":"agent_installations","table:agent_journal_quarantines":"agent_journal_quarantines","table:agent_native_authority_epochs":"agent_native_authority_epochs","table:agent_outbox":"agent_outbox","table:agent_plans":"agent_plans","table:agent_profile_authority_epochs":"agent_profile_authority_epochs","table:agent_proposals":"agent_proposals","table:agent_requests":"agent_requests","table:agent_reviews":"agent_reviews","table:agent_setup_grants":"agent_setup_grants","table:agent_tasks":"agent_tasks","table:archived_entities":"archived_entities","table:archived_typed_entities":"archived_typed_entities","table:customer_contributions":"customer_contributions","table:customer_edit_receipts":"customer_edit_receipts","table:customer_permissions":"customer_permissions","table:customer_query_pages":"customer_query_pages","table:customer_schema_active":"customer_schema_active","table:customer_schema_audit":"customer_schema_audit","table:customer_schema_drafts":"customer_schema_drafts","table:customer_schema_grants":"customer_schema_grants","table:customer_schema_installation_grants":"customer_schema_installation_grants","table:customer_schema_releases":"customer_schema_releases","table:deployment_operator_audit":"deployment_operator_audit","table:deployment_operators":"deployment_operators","table:environment_bindings":"environment_bindings","table:environment_lifecycle_policy":"environment_lifecycle_policy","table:environment_participations":"environment_participations","table:environment_restore_actions":"environment_restore_actions","table:environment_restore_markers":"environment_restore_markers","table:environment_timetables":"environment_timetables","table:external_operations":"external_operations","table:flight_archives":"flight_archives","table:flight_movement_programs":"flight_movement_programs","table:gate_agent_authority_epochs":"gate_agent_authority_epochs","table:generation_baggage":"generation_baggage","table:generation_legs":"generation_legs","table:generation_locators":"generation_locators","table:generation_progress":"generation_progress","table:generation_work_execution":"generation_work_execution","table:historical_work":"historical_work","table:intents":"intents","table:invitations":"invitations","table:journal":"journal","table:login_attempts":"login_attempts","table:ltm_provisioning":"ltm_provisioning","table:ltm_provisioning_pending_access":"ltm_provisioning_pending_access","table:ltm_provisioning_steps":"ltm_provisioning_steps","table:memberships":"memberships","table:metadata":"metadata","table:naming_associations":"naming_associations","table:naming_browser_bindings":"naming_browser_bindings","table:naming_codes":"naming_codes","table:naming_forgets":"naming_forgets","table:naming_locations":"naming_locations","table:naming_mutations":"naming_mutations","table:naming_positions":"naming_positions","table:naming_profiles":"naming_profiles","table:naming_terminals":"naming_terminals","table:operational_client_attribution":"operational_client_attribution","table:operational_workspaces":"operational_workspaces","table:party_groups":"party_groups","table:party_items":"party_items","table:party_operations":"party_operations","table:previews":"previews","table:product_account_audit":"product_account_audit","table:product_actor_directory":"product_actor_directory","table:product_auth_account":"product_auth_account","table:product_auth_rate_limit":"product_auth_rate_limit","table:product_auth_session":"product_auth_session","table:product_auth_user":"product_auth_user","table:product_auth_verification":"product_auth_verification","table:receipts":"receipts","table:run_payloads":"run_payloads","table:run_scopes":"run_scopes","table:run_work":"run_work","table:runs":"runs","table:scanner_attempts":"scanner_attempts","table:scanner_client_contexts":"scanner_client_contexts","table:scanner_fences":"scanner_fences","table:scanner_gates":"scanner_gates","table:scanner_issuances":"scanner_issuances","table:scanner_pairings":"scanner_pairings","table:scanner_slots":"scanner_slots","table:seat_occupancy":"seat_occupancy","table:sessions":"sessions","table:source_audit":"source_audit","table:source_bindings":"source_bindings","table:source_callback_replay":"source_callback_replay","table:source_connections":"source_connections","table:source_current":"source_current","table:source_inventory_publications":"source_inventory_publications","table:source_namespaces":"source_namespaces","table:source_operation_state":"source_operation_state","table:source_operation_transitions":"source_operation_transitions","table:source_party_approvals":"source_party_approvals","table:source_private_attributes":"source_private_attributes","table:source_quarantine":"source_quarantine","table:source_record_routes":"source_record_routes","table:source_records":"source_records","table:source_retention":"source_retention","table:source_tenant_usage_windows":"source_tenant_usage_windows","table:source_usage_windows":"source_usage_windows","table:source_views":"source_views","table:source_workspaces":"source_workspaces","table:sqlite_sequence":"sqlite_sequence","table:station_query_pages":"station_query_pages","table:synthetic_environments":"synthetic_environments","table:tenant_audit":"tenant_audit","table:tenant_memberships":"tenant_memberships","table:tenants":"tenants","table:training_apply_requests":"training_apply_requests","table:training_imports":"training_imports","table:workspace_grants":"workspace_grants","table:workspace_invitations":"workspace_invitations","table:workstations":"workstations","trigger:agent_action_immutable":"agent_actions","trigger:agent_artifact_immutable":"agent_artifacts","trigger:agent_decision_immutable":"agent_decisions","trigger:agent_epoch_deployment_operators_delete":"deployment_operators","trigger:agent_epoch_deployment_operators_insert":"deployment_operators","trigger:agent_epoch_deployment_operators_update":"deployment_operators","trigger:agent_epoch_product_actor_directory_delete":"product_actor_directory","trigger:agent_epoch_product_actor_directory_insert":"product_actor_directory","trigger:agent_epoch_product_actor_directory_update":"product_actor_directory","trigger:agent_epoch_tenant_memberships_delete":"tenant_memberships","trigger:agent_epoch_tenant_memberships_insert":"tenant_memberships","trigger:agent_epoch_tenant_memberships_update":"tenant_memberships","trigger:agent_epoch_workspace_grants_delete":"workspace_grants","trigger:agent_epoch_workspace_grants_insert":"workspace_grants","trigger:agent_epoch_workspace_grants_update":"workspace_grants","trigger:agent_plan_immutable":"agent_plans","trigger:agent_proposal_immutable":"agent_proposals","trigger:agent_receipt_immutable":"agent_actions","trigger:agent_review_immutable":"agent_reviews","trigger:agent_task_identity_immutable":"agent_tasks","trigger:gate_agent_field_delete":"customer_schema_installation_grants","trigger:gate_agent_field_insert":"customer_schema_installation_grants","trigger:gate_agent_field_update":"customer_schema_installation_grants","trigger:gate_agent_run_delete":"memberships","trigger:gate_agent_run_insert":"memberships","trigger:gate_agent_run_update":"memberships"},structural:{...requiredStructuralSchema,...{"index:run_work_identity":"425ac6e1e91f28631bb4749715bce285a4a4d1f8ec4208b2cbb91c9e1cae8da7","index:run_work_schedule":"c4920693f551daffe78ba1583862112d16d2074f84eb85b373b5c3b63ca0453e","index:run_work_shape":"e7242e64ae7e219ecbb4e6eacf04590f383bf84c1d0cd5230fc7c857409d78a8","table:run_payloads":"589a517b959ce6fb6e7ddeaef3c57044c95bc1418dccf30f3e093c4403d88a6b","table:run_work":"4c3df4b0dcd06dabe378414e11a267bc28e36768b1eec39da1cf44852dda9f5b","table:runs":"289bdd6a6657b43341f412b99a9bac527293c7d83a7cecc2aa28bc0ff0f5df28"}},columns:{...requiredColumns,runs:['id','preset','kind','status','replacement','created','activity','retained_until','sequence','clock','work_count'],run_payloads:['run_id','kind','value'],run_work:['run_id','ordinal','value','roundtrip_safe','fast_shape','work_id','status','time_basis','due_time','retry_at','work_order']},autoindexes:[{"name":"sqlite_autoindex_accepted_work_dependencies_1","table":"accepted_work_dependencies"},{"name":"sqlite_autoindex_administration_plan_requests_1","table":"administration_plan_requests"},{"name":"sqlite_autoindex_administration_workflows_1","table":"administration_workflows"},{"name":"sqlite_autoindex_agent_actions_1","table":"agent_actions"},{"name":"sqlite_autoindex_agent_actions_2","table":"agent_actions"},{"name":"sqlite_autoindex_agent_actions_3","table":"agent_actions"},{"name":"sqlite_autoindex_agent_activity_1","table":"agent_activity"},{"name":"sqlite_autoindex_agent_artifacts_1","table":"agent_artifacts"},{"name":"sqlite_autoindex_agent_attempts_1","table":"agent_attempts"},{"name":"sqlite_autoindex_agent_authorization_audit_1","table":"agent_authorization_audit"},{"name":"sqlite_autoindex_agent_authorization_requests_1","table":"agent_authorization_requests"},{"name":"sqlite_autoindex_agent_authorizations_1","table":"agent_authorizations"},{"name":"sqlite_autoindex_agent_decisions_1","table":"agent_decisions"},{"name":"sqlite_autoindex_agent_decisions_2","table":"agent_decisions"},{"name":"sqlite_autoindex_agent_execution_grants_1","table":"agent_execution_grants"},{"name":"sqlite_autoindex_agent_installations_1","table":"agent_installations"},{"name":"sqlite_autoindex_agent_installations_2","table":"agent_installations"},{"name":"sqlite_autoindex_agent_journal_quarantines_1","table":"agent_journal_quarantines"},{"name":"sqlite_autoindex_agent_native_authority_epochs_1","table":"agent_native_authority_epochs"},{"name":"sqlite_autoindex_agent_outbox_1","table":"agent_outbox"},{"name":"sqlite_autoindex_agent_outbox_2","table":"agent_outbox"},{"name":"sqlite_autoindex_agent_plans_1","table":"agent_plans"},{"name":"sqlite_autoindex_agent_profile_authority_epochs_1","table":"agent_profile_authority_epochs"},{"name":"sqlite_autoindex_agent_proposals_1","table":"agent_proposals"},{"name":"sqlite_autoindex_agent_proposals_2","table":"agent_proposals"},{"name":"sqlite_autoindex_agent_proposals_3","table":"agent_proposals"},{"name":"sqlite_autoindex_agent_requests_1","table":"agent_requests"},{"name":"sqlite_autoindex_agent_reviews_1","table":"agent_reviews"},{"name":"sqlite_autoindex_agent_reviews_2","table":"agent_reviews"},{"name":"sqlite_autoindex_agent_reviews_3","table":"agent_reviews"},{"name":"sqlite_autoindex_agent_setup_grants_1","table":"agent_setup_grants"},{"name":"sqlite_autoindex_agent_tasks_1","table":"agent_tasks"},{"name":"sqlite_autoindex_agent_tasks_2","table":"agent_tasks"},{"name":"sqlite_autoindex_archived_entities_1","table":"archived_entities"},{"name":"sqlite_autoindex_archived_typed_entities_1","table":"archived_typed_entities"},{"name":"sqlite_autoindex_customer_contributions_1","table":"customer_contributions"},{"name":"sqlite_autoindex_customer_edit_receipts_1","table":"customer_edit_receipts"},{"name":"sqlite_autoindex_customer_permissions_1","table":"customer_permissions"},{"name":"sqlite_autoindex_customer_query_pages_1","table":"customer_query_pages"},{"name":"sqlite_autoindex_customer_schema_active_1","table":"customer_schema_active"},{"name":"sqlite_autoindex_customer_schema_audit_1","table":"customer_schema_audit"},{"name":"sqlite_autoindex_customer_schema_drafts_1","table":"customer_schema_drafts"},{"name":"sqlite_autoindex_customer_schema_grants_1","table":"customer_schema_grants"},{"name":"sqlite_autoindex_customer_schema_installation_grants_1","table":"customer_schema_installation_grants"},{"name":"sqlite_autoindex_customer_schema_releases_1","table":"customer_schema_releases"},{"name":"sqlite_autoindex_deployment_operator_audit_1","table":"deployment_operator_audit"},{"name":"sqlite_autoindex_deployment_operators_1","table":"deployment_operators"},{"name":"sqlite_autoindex_environment_bindings_1","table":"environment_bindings"},{"name":"sqlite_autoindex_environment_bindings_2","table":"environment_bindings"},{"name":"sqlite_autoindex_environment_lifecycle_policy_1","table":"environment_lifecycle_policy"},{"name":"sqlite_autoindex_environment_participations_1","table":"environment_participations"},{"name":"sqlite_autoindex_environment_restore_actions_1","table":"environment_restore_actions"},{"name":"sqlite_autoindex_environment_restore_markers_1","table":"environment_restore_markers"},{"name":"sqlite_autoindex_environment_timetables_1","table":"environment_timetables"},{"name":"sqlite_autoindex_external_operations_1","table":"external_operations"},{"name":"sqlite_autoindex_flight_archives_1","table":"flight_archives"},{"name":"sqlite_autoindex_flight_movement_programs_1","table":"flight_movement_programs"},{"name":"sqlite_autoindex_gate_agent_authority_epochs_1","table":"gate_agent_authority_epochs"},{"name":"sqlite_autoindex_generation_baggage_1","table":"generation_baggage"},{"name":"sqlite_autoindex_generation_baggage_2","table":"generation_baggage"},{"name":"sqlite_autoindex_generation_legs_1","table":"generation_legs"},{"name":"sqlite_autoindex_generation_legs_2","table":"generation_legs"},{"name":"sqlite_autoindex_generation_locators_1","table":"generation_locators"},{"name":"sqlite_autoindex_generation_progress_1","table":"generation_progress"},{"name":"sqlite_autoindex_generation_work_execution_1","table":"generation_work_execution"},{"name":"sqlite_autoindex_historical_work_1","table":"historical_work"},{"name":"sqlite_autoindex_intents_1","table":"intents"},{"name":"sqlite_autoindex_invitations_1","table":"invitations"},{"name":"sqlite_autoindex_journal_1","table":"journal"},{"name":"sqlite_autoindex_ltm_provisioning_1","table":"ltm_provisioning"},{"name":"sqlite_autoindex_ltm_provisioning_pending_access_1","table":"ltm_provisioning_pending_access"},{"name":"sqlite_autoindex_ltm_provisioning_steps_1","table":"ltm_provisioning_steps"},{"name":"sqlite_autoindex_memberships_1","table":"memberships"},{"name":"sqlite_autoindex_metadata_1","table":"metadata"},{"name":"sqlite_autoindex_naming_associations_1","table":"naming_associations"},{"name":"sqlite_autoindex_naming_browser_bindings_1","table":"naming_browser_bindings"},{"name":"sqlite_autoindex_naming_browser_bindings_2","table":"naming_browser_bindings"},{"name":"sqlite_autoindex_naming_codes_1","table":"naming_codes"},{"name":"sqlite_autoindex_naming_forgets_1","table":"naming_forgets"},{"name":"sqlite_autoindex_naming_locations_1","table":"naming_locations"},{"name":"sqlite_autoindex_naming_locations_2","table":"naming_locations"},{"name":"sqlite_autoindex_naming_mutations_1","table":"naming_mutations"},{"name":"sqlite_autoindex_naming_positions_1","table":"naming_positions"},{"name":"sqlite_autoindex_naming_positions_2","table":"naming_positions"},{"name":"sqlite_autoindex_naming_profiles_1","table":"naming_profiles"},{"name":"sqlite_autoindex_naming_terminals_1","table":"naming_terminals"},{"name":"sqlite_autoindex_naming_terminals_2","table":"naming_terminals"},{"name":"sqlite_autoindex_operational_client_attribution_1","table":"operational_client_attribution"},{"name":"sqlite_autoindex_operational_workspaces_1","table":"operational_workspaces"},{"name":"sqlite_autoindex_party_groups_1","table":"party_groups"},{"name":"sqlite_autoindex_party_items_1","table":"party_items"},{"name":"sqlite_autoindex_party_operations_1","table":"party_operations"},{"name":"sqlite_autoindex_previews_1","table":"previews"},{"name":"sqlite_autoindex_product_account_audit_1","table":"product_account_audit"},{"name":"sqlite_autoindex_product_actor_directory_1","table":"product_actor_directory"},{"name":"sqlite_autoindex_product_actor_directory_2","table":"product_actor_directory"},{"name":"sqlite_autoindex_product_auth_account_1","table":"product_auth_account"},{"name":"sqlite_autoindex_product_auth_rate_limit_1","table":"product_auth_rate_limit"},{"name":"sqlite_autoindex_product_auth_rate_limit_2","table":"product_auth_rate_limit"},{"name":"sqlite_autoindex_product_auth_session_1","table":"product_auth_session"},{"name":"sqlite_autoindex_product_auth_session_2","table":"product_auth_session"},{"name":"sqlite_autoindex_product_auth_user_1","table":"product_auth_user"},{"name":"sqlite_autoindex_product_auth_user_2","table":"product_auth_user"},{"name":"sqlite_autoindex_product_auth_user_3","table":"product_auth_user"},{"name":"sqlite_autoindex_product_auth_verification_1","table":"product_auth_verification"},{"name":"sqlite_autoindex_receipts_1","table":"receipts"},{"name":"sqlite_autoindex_run_payloads_1","table":"run_payloads"},{"name":"sqlite_autoindex_run_scopes_1","table":"run_scopes"},{"name":"sqlite_autoindex_run_work_1","table":"run_work"},{"name":"sqlite_autoindex_runs_1","table":"runs"},{"name":"sqlite_autoindex_scanner_attempts_1","table":"scanner_attempts"},{"name":"sqlite_autoindex_scanner_client_contexts_1","table":"scanner_client_contexts"},{"name":"sqlite_autoindex_scanner_fences_1","table":"scanner_fences"},{"name":"sqlite_autoindex_scanner_gates_1","table":"scanner_gates"},{"name":"sqlite_autoindex_scanner_issuances_1","table":"scanner_issuances"},{"name":"sqlite_autoindex_scanner_issuances_2","table":"scanner_issuances"},{"name":"sqlite_autoindex_scanner_pairings_1","table":"scanner_pairings"},{"name":"sqlite_autoindex_scanner_slots_1","table":"scanner_slots"},{"name":"sqlite_autoindex_seat_occupancy_1","table":"seat_occupancy"},{"name":"sqlite_autoindex_seat_occupancy_2","table":"seat_occupancy"},{"name":"sqlite_autoindex_sessions_1","table":"sessions"},{"name":"sqlite_autoindex_sessions_2","table":"sessions"},{"name":"sqlite_autoindex_source_bindings_1","table":"source_bindings"},{"name":"sqlite_autoindex_source_callback_replay_1","table":"source_callback_replay"},{"name":"sqlite_autoindex_source_connections_1","table":"source_connections"},{"name":"sqlite_autoindex_source_current_1","table":"source_current"},{"name":"sqlite_autoindex_source_inventory_publications_1","table":"source_inventory_publications"},{"name":"sqlite_autoindex_source_namespaces_1","table":"source_namespaces"},{"name":"sqlite_autoindex_source_operation_state_1","table":"source_operation_state"},{"name":"sqlite_autoindex_source_party_approvals_1","table":"source_party_approvals"},{"name":"sqlite_autoindex_source_private_attributes_1","table":"source_private_attributes"},{"name":"sqlite_autoindex_source_record_routes_1","table":"source_record_routes"},{"name":"sqlite_autoindex_source_records_1","table":"source_records"},{"name":"sqlite_autoindex_source_retention_1","table":"source_retention"},{"name":"sqlite_autoindex_source_tenant_usage_windows_1","table":"source_tenant_usage_windows"},{"name":"sqlite_autoindex_source_usage_windows_1","table":"source_usage_windows"},{"name":"sqlite_autoindex_source_views_1","table":"source_views"},{"name":"sqlite_autoindex_source_workspaces_1","table":"source_workspaces"},{"name":"sqlite_autoindex_station_query_pages_1","table":"station_query_pages"},{"name":"sqlite_autoindex_synthetic_environments_1","table":"synthetic_environments"},{"name":"sqlite_autoindex_synthetic_environments_2","table":"synthetic_environments"},{"name":"sqlite_autoindex_tenant_audit_1","table":"tenant_audit"},{"name":"sqlite_autoindex_tenant_memberships_1","table":"tenant_memberships"},{"name":"sqlite_autoindex_tenants_1","table":"tenants"},{"name":"sqlite_autoindex_training_apply_requests_1","table":"training_apply_requests"},{"name":"sqlite_autoindex_training_imports_1","table":"training_imports"},{"name":"sqlite_autoindex_workspace_grants_1","table":"workspace_grants"},{"name":"sqlite_autoindex_workspace_invitations_1","table":"workspace_invitations"},{"name":"sqlite_autoindex_workstations_1","table":"workstations"}]};
const quote=(name:string)=>`"${name.replaceAll('"','""')}"`;

async function audit(input:ReturnType<typeof checkedInput>):Promise<SoakEffectAuditResult> {
  const initial=await sealedFile(input),expected5=input.physicalFormat===5,expected6=input.physicalFormat===6,expected7=input.physicalFormat===7,expectedLedger=expected5||expected6||expected7;
  const opened=expected7?openFormat7Audit(input.databasePath,input.limits,format7AuditPolicy(FORMAT5_AUDIT_POLICY),{sqlLength:65536,column:64,compoundSelect:16}):expected6?openFormat6Audit(input.databasePath,input.limits,format6AuditPolicy(FORMAT5_AUDIT_POLICY),{sqlLength:65536,column:64,compoundSelect:16}):expected5?openFormat5Audit(input.databasePath,input.limits,FORMAT5_AUDIT_POLICY,{sqlLength:65536,column:64,compoundSelect:16}):undefined;
  const database=opened?.database??new DatabaseSync(pathToFileURL(input.databasePath).href+"?immutable=1&mode=ro",{
    readOnly:true,timeout:0,allowExtension:false,defensive:true,enableDoubleQuotedStringLiterals:false,
    limits:{length:Math.min(2147483647,Math.max(65536,input.limits.maxDecodedRecordBytes+65536)),sqlLength:65536,column:64,
      exprDepth:64,compoundSelect:16,attach:0,variableNumber:32,triggerDepth:0},
  });
  const lookups=new Map<string,Map<string,Row[]>>();let indexedBytes=0;
  const normalizedWork=new Map<string,any[]>();
  function currentWork(run:Row):any[]{if(!expectedLedger)return decode(run.pending);const result=normalizedWork.get(String(run.id));if(!result)fail("INCOMPLETE");return result;}
  const parsedReceipts=new WeakMap<Row,ReturnType<typeof receiptSchema.parse>>();
  const nativeBySequence=new Map<string,Row>(),nativeByWork=new Map<string,Row[]>(),nativeByRun=new Map<string,Row[]>();
  const tables=new Map<string,Row[]>(), rowids=new WeakMap<Row,number>(), classified=new Set<Row>();let examinedRows=0, decodedBytes=opened?.catalogueBytes??0;
  const inventory=createHash("sha256"), decoded=new Map<string,unknown>(), {limits,scope,plannedEffects:plan}=input;
  function decode(value:SQLOutputValue|undefined):any {
    if(typeof value!=="string") fail("CONTRADICTION");
    if(decoded.has(value))return decoded.get(value);
    const bytes=Buffer.byteLength(value);decodedBytes+=bytes;
    if(bytes>limits.maxDecodedRecordBytes || decodedBytes+indexedBytes>limits.maxDecodedTotalBytes) fail("LIMIT");
    // Bound nesting before JSON.parse creates its object graph.
    let depth=0,inString=false,escape=false;
    for(const character of value) {
      if(inString){if(escape)escape=false;else if(character==="\\")escape=true;else if(character==='"')inString=false;}
      else if(character==='"')inString=true;else if(character==="{"||character==="["){if(++depth>64)fail("LIMIT");}
      else if(character==="}"||character==="]")depth--;
    }
    try{const result=JSON.parse(value);decoded.set(value,result);return result;}catch{fail("CONTRADICTION");}
  }
  function rows(table:string) {const result=tables.get(table);if(!result)fail("INCOMPLETE");return result;}
  function match(table:string, values:Record<string,unknown>) {
    const keys=Object.keys(values).sort(),signature=table+":"+keys.join(",");let index=lookups.get(signature);
    if(!index) {
      index=new Map<string,Row[]>();
      for(const row of rows(table)) {
        const tuple=keys.map(k=>k==="rowid"?rowids.get(row):row[k]);
        if(tuple.some(v=>v!==null&&(typeof v!=="number"||!Number.isSafeInteger(v))&&(typeof v!=="string"||v.length>160)))continue;
        const identity=canonical(tuple);indexedBytes+=Buffer.byteLength(identity)+64;
        if(decodedBytes+indexedBytes>limits.maxDecodedTotalBytes)fail("LIMIT");
        const bucket=index.get(identity);if(bucket)bucket.push(row);else index.set(identity,[row]);
      }
      lookups.set(signature,index);
    }
    const selected=index.get(canonical(keys.map(k=>values[k])))??[];
    if(selected.length!==1) fail("INCOMPLETE");return selected[0]!;
  }
  function nativeReceipt(row:Row) {
    let receipt=parsedReceipts.get(row);if(!receipt){receipt=receiptSchema.parse(decode(row.receipt));parsedReceipts.set(row,receipt);}return receipt;
  }
  function mark(table:string, values:Record<string,unknown>) {const row=match(table,values);classified.add(row);return row;}
  function exactBinding(value:SoakEffectBinding) {
    const row=match(value.table,value.key);const record=value.columns?Object.fromEntries(value.columns.map(k=>{if(!(k in row))fail("CONTRADICTION");return [k,row[k]];})):row;
    if(digest(record)!==value.recordDigest) {
      if(value.table!=="environment_lifecycle_policy"||value.columns||row.environment_id!==scope.environmentId||row.diagnostic!==null
        ||!Number.isSafeInteger(row.revision)||Number(row.revision)<1)fail("CONTRADICTION");
      const binding=match("environment_bindings",{environment_id:row.environment_id,generation:row.binding_generation});
      if(binding.run_id!==row.run_id)fail("CONTRADICTION");
      const controls=(nativeByRun.get(String(row.run_id))??[]).filter(record=>["pause","resume","step","advance"].includes(nativeReceipt(record).command)&&nativeReceipt(record).outcome.status==="committed")
        .toSorted((a,b)=>nativeReceipt(a).committedCursor.sequence-nativeReceipt(b).committedCursor.sequence);
      for(const control of controls)if(!scope.actors.some(actor=>actor.actorId===control.actor_id&&actor.role==="facilitator"))fail("UNKNOWN_AUTHORITY");
      const latest=controls.at(-1);if(!latest||row.source_operation_id!==latest.operation_id||row.source_sequence!==nativeReceipt(latest).committedCursor.sequence)fail("CONTRADICTION");
      // Reconstruct the exact frozen full record, then join every later admitted control.
      // The baseline digest remains mandatory; a mutable counter is never waived.
      let anchors=0;
      for(let index=-1;index<controls.length;index++) {
        const original=index<0?undefined:controls[index]!,receipt=original?nativeReceipt(original):undefined;
        const baseline={...row,revision:Number(row.revision)-(controls.length-index-1),source_operation_id:original?.operation_id??null,source_sequence:receipt?.committedCursor.sequence??null};
        if(Number(baseline.revision)>=1&&digest(baseline)===value.recordDigest)anchors++;
      }
      if(anchors!==1)fail("CONTRADICTION");
    }
    classified.add(row);return row;
  }
  function safeRecord(row:Row,column:string) {return decode(row[column]);}
  try {
    if(!expectedLedger)database.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0;");
    const versions=database.prepare("SELECT value FROM metadata WHERE key='schema' LIMIT 2").all();
    if(versions.length!==1||(expectedLedger?versions[0]!.value!==String(input.physicalFormat):versions[0]!.value!=='2'&&versions[0]!.value!=='4')||(input.physicalFormat!==undefined&&String(input.physicalFormat)!==versions[0]!.value))fail('UNKNOWN_AUTHORITY');
    const physical4=versions[0]!.value==='4',physical5=expected5,physical6=expected6,physical7=expected7,splitLedger=physical6||physical7,supportedTables=new Set(knownTables), structural={...requiredStructuralSchema}, physicalColumns={...requiredColumns};
    if(physical4){supportedTables.add('run_payloads');structural['table:runs']='b87b634f3dab892bb5c172b1c35259ae98ed4ad6e9c7f97664778fc34430db41';structural['table:run_payloads']='1e2d232f9a6791233b908b88bd4c65deb4e554744ded34e725b7c35d87eda8f3';physicalColumns.runs=['id','preset','kind','status','replacement','created','activity','retained_until','sequence','clock'];physicalColumns.run_payloads=['run_id','kind','value'];}
    if(physical5){supportedTables.add('run_payloads');supportedTables.add('run_work');Object.assign(structural,FORMAT5_AUDIT_POLICY.structural);Object.assign(physicalColumns,FORMAT5_AUDIT_POLICY.columns);}
    if(splitLedger){const policy=physical7?format7AuditPolicy(FORMAT5_AUDIT_POLICY):format6AuditPolicy(FORMAT5_AUDIT_POLICY);supportedTables.add('run_payloads');supportedTables.add('run_work_values');supportedTables.add('run_work_order');Object.assign(structural,policy.structural);Object.assign(physicalColumns,policy.columns);}
    const structureCount=database.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE sql IS NOT NULL").get()!.n;
    if(structureCount!==Object.keys(structural).length)fail(typeof structureCount==="number"&&structureCount<Object.keys(structural).length?"INCOMPLETE":"UNKNOWN_AUTHORITY");
    const structureLengths=database.prepare("SELECT rowid AS id,length(CAST(name AS BLOB)) AS name_bytes,length(CAST(type AS BLOB)) AS type_bytes,length(CAST(sql AS BLOB)) AS sql_bytes FROM sqlite_master WHERE sql IS NOT NULL").all();
    const structuralRow=database.prepare("SELECT name,type,sql FROM sqlite_master WHERE rowid=?");
    for(const entry of structureLengths) {
      const bytes=Number(entry.name_bytes)+Number(entry.type_bytes)+Number(entry.sql_bytes);
      if([entry.name_bytes,entry.type_bytes,entry.sql_bytes].some(value=>typeof value!=="number"||value>limits.maxCellBytes)
        ||bytes>limits.maxDecodedRecordBytes||decodedBytes+bytes>limits.maxDecodedTotalBytes)fail("LIMIT");
      const structure=structuralRow.get(entry.id!);if(!structure||typeof structure.sql!=="string")fail("UNKNOWN_AUTHORITY");
      decodedBytes+=bytes;
      if(createHash("sha256").update(structure.sql).digest("hex")!==structural[String(structure.type)+":"+structure.name])fail("UNKNOWN_AUTHORITY");
    }
    const tableCount=database.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get()!.n;
    if(typeof tableCount!=="number" || tableCount>limits.maxTables)fail("LIMIT");
    const schema=database.prepare("SELECT name,length(CAST(sql AS BLOB)) AS bytes FROM sqlite_master WHERE type='table' ORDER BY name").all();
    for(const entry of schema) {
      if(typeof entry.name!=="string" || !supportedTables.has(entry.name))fail("UNKNOWN_AUTHORITY");
      if(typeof entry.bytes!=="number" || entry.bytes>limits.maxCellBytes || entry.bytes>limits.maxDecodedRecordBytes
        || decodedBytes+entry.bytes>limits.maxDecodedTotalBytes)fail("LIMIT");decodedBytes+=entry.bytes;
      const table=entry.name, columns=database.prepare(`PRAGMA ${(physical5&&table==='run_work'||splitLedger&&table==='run_work_values')?'table_xinfo':'table_info'}(${quote(table)})`).all();
      if(columns.length===0 || columns.length>64)fail("UNKNOWN_AUTHORITY");
      const names=columns.map(c=>String(c.name));
      if(physicalColumns[table] && canonical([...names].sort())!==canonical([...physicalColumns[table]!].sort()))fail("UNKNOWN_AUTHORITY");
      const count=database.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM ${quote(table)} LIMIT ?)`).get(limits.maxRowsPerTable+1)!.n;
      if(typeof count!=="number" || count>limits.maxRowsPerTable || examinedRows+count>limits.maxTotalRows)fail("LIMIT");
      const records:Row[]=[];let cursor:number|null=null;
      const lengths=names.map(n=>`length(CAST(${quote(n)} AS BLOB)) AS ${quote(n)}`).join(",");
      const first=database.prepare(`SELECT rowid AS audit_rowid,${lengths} FROM ${quote(table)} ORDER BY rowid LIMIT 1`);
      const advancing=database.prepare(`SELECT rowid AS audit_rowid,${lengths} FROM ${quote(table)} WHERE rowid>? ORDER BY rowid LIMIT 1`);
      const boundedRecord=database.prepare(`SELECT ${names.map(quote).join(",")} FROM ${quote(table)} WHERE rowid=?`);
      for(let index=0;index<count;index++) {
        // A separate length-only projection precedes every potentially large cell read.
        const next:Row|undefined=cursor===null?first.get():advancing.get(cursor);
        if(!next || typeof next.audit_rowid!=="number" || !Number.isSafeInteger(next.audit_rowid) || cursor!==null&&next.audit_rowid<=cursor)fail("CONTRADICTION");
        if(names.some(n=>next[n]!==null && (typeof next[n]!=="number" || Number(next[n])>limits.maxCellBytes)))fail("LIMIT");
        const rowBytes=names.reduce((total,n)=>total+Number(next[n]??0),0);
        if(rowBytes>limits.maxDecodedRecordBytes || decodedBytes+rowBytes>limits.maxDecodedTotalBytes)fail("LIMIT");
        const record=boundedRecord.get(next.audit_rowid);
        if(!record)fail("CONTRADICTION");
        decodedBytes+=rowBytes;rowids.set(record,next.audit_rowid);records.push(record);inventory.update(canonical({table,row:record}));cursor=next.audit_rowid;examinedRows++;
      }
      tables.set(table,records);
    }
    for(const name of supportedTables)if(!tables.has(name))fail("INCOMPLETE");
    if(database.prepare("PRAGMA integrity_check(1)").get()?.integrity_check!=="ok"
      || database.prepare("PRAGMA foreign_key_check").get())fail("CONTRADICTION");
    if(physical4){
      for(const payload of rows('run_payloads')){
        if(typeof payload.run_id!=='string'||!['state','initial','pending'].includes(String(payload.kind))||typeof payload.value!=='string')fail('CONTRADICTION');
        match('runs',{id:payload.run_id});classified.add(payload);
      }
      for(const run of rows('runs')){
        const records=rows('run_payloads').filter(row=>row.run_id===run.id);
        if(records.length!==3)fail('INCOMPLETE');
        indexedBytes+=192;if(decodedBytes+indexedBytes>limits.maxDecodedTotalBytes)fail('LIMIT');
        run.state=match('run_payloads',{run_id:run.id,kind:'state'}).value;
        run.initial_state=match('run_payloads',{run_id:run.id,kind:'initial'}).value;
        run.pending=match('run_payloads',{run_id:run.id,kind:'pending'}).value;
      }
    }
    if(physical5||splitLedger){
      for(const payload of rows('run_payloads')){
        if(typeof payload.run_id!=='string'||!['state','initial'].includes(String(payload.kind))||typeof payload.value!=='string')fail('CONTRADICTION');
        match('runs',{id:payload.run_id});classified.add(payload);
      }
      const grouped=new Map<string,Row[]>();
      const add=(row:Row)=>{let group=grouped.get(String(row.run_id));if(!group){indexedBytes+=Buffer.byteLength(String(row.run_id))+64;group=[];grouped.set(String(row.run_id),group);}indexedBytes+=32;if(decodedBytes+indexedBytes>limits.maxDecodedTotalBytes)fail('LIMIT');group.push(row);};
      const checkValue=(row:Row,table:'run_work'|'run_work_values')=>{
        if(typeof row.run_id!=='string'||typeof row.value!=='string')fail('CONTRADICTION');
        match('runs',{id:row.run_id});const parsed=decode(row.value);
        const valid=database.prepare('SELECT json_valid(value) AS valid FROM '+table+' WHERE rowid=?').get(rowids.get(row)!)!.valid;
        const expected=independentWorkProjection(row.value,parsed,valid,bytes=>{indexedBytes+=bytes;if(decodedBytes+indexedBytes>limits.maxDecodedTotalBytes)fail('LIMIT');});
        for(const [key,value]of Object.entries(expected))if(row[key]!==value)fail('CONTRADICTION');
      };
      if(physical5)for(const row of rows('run_work')){
        if(typeof row.ordinal!=='number'||!Number.isSafeInteger(row.ordinal)||row.ordinal<0)fail('CONTRADICTION');
        checkValue(row,'run_work');add(row);classified.add(row);
      }
      else {
        const values=new Map<number,{row:Row;mapped:boolean}>();let maxOccurrence=0;
        for(const row of rows('run_work_values')){
          if(typeof row.occurrence!=='number'||!Number.isSafeInteger(row.occurrence)||row.occurrence<=0||values.has(row.occurrence))fail('CONTRADICTION');
          checkValue(row,'run_work_values');indexedBytes+=64;if(decodedBytes+indexedBytes>limits.maxDecodedTotalBytes)fail('LIMIT');
          values.set(row.occurrence,{row,mapped:false});maxOccurrence=Math.max(maxOccurrence,row.occurrence);classified.add(row);
        }
        for(const row of rows('run_work_order')){
          if(typeof row.run_id!=='string'||typeof row.ordinal!=='number'||!Number.isSafeInteger(row.ordinal)||row.ordinal<0||typeof row.occurrence!=='number'||!Number.isSafeInteger(row.occurrence)||row.occurrence<=0||row.encoded_input!==null)fail('CONTRADICTION');
          const value=values.get(row.occurrence);if(!value||value.mapped||value.row.run_id!==row.run_id)fail('CONTRADICTION');value.mapped=true;
          indexedBytes+=128;if(decodedBytes+indexedBytes>limits.maxDecodedTotalBytes)fail('LIMIT');add({...value.row,ordinal:row.ordinal});classified.add(row);
        }
        if([...values.values()].some(value=>!value.mapped))fail('CONTRADICTION');
        const sequences=rows('sqlite_sequence').filter(row=>row.name==='run_work_values');
        if(sequences.length>1||maxOccurrence>0&&sequences.length!==1)fail('CONTRADICTION');
        for(const row of sequences){if(typeof row.seq!=='number'||!Number.isSafeInteger(row.seq)||row.seq<maxOccurrence||row.seq<0)fail('CONTRADICTION');classified.add(row);}
      }
      for(const run of rows('runs')){
        if(rows('run_payloads').filter(row=>row.run_id===run.id).length!==2||typeof run.work_count!=='number'||!Number.isSafeInteger(run.work_count)||run.work_count<0)fail('CONTRADICTION');
        indexedBytes+=192+Buffer.byteLength(String(run.id))+64;if(decodedBytes+indexedBytes>limits.maxDecodedTotalBytes)fail('LIMIT');
        run.state=match('run_payloads',{run_id:run.id,kind:'state'}).value;run.initial_state=match('run_payloads',{run_id:run.id,kind:'initial'}).value;
        const records=grouped.get(String(run.id))??[];records.sort((a,b)=>Number(a.ordinal)-Number(b.ordinal));if(records.length!==run.work_count)fail('CONTRADICTION');
        const work:any[]=[];for(let ordinal=0;ordinal<records.length;ordinal++){if(records[ordinal]!.ordinal!==ordinal)fail('CONTRADICTION');indexedBytes+=32;if(decodedBytes+indexedBytes>limits.maxDecodedTotalBytes)fail('LIMIT');work.push(decode(records[ordinal]!.value));}normalizedWork.set(String(run.id),work);
      }
    }
    for(const row of rows("receipts")) {
      const receipt=nativeReceipt(row),sequence=String(row.run_id)+":"+receipt.committedCursor.sequence;
      if(nativeBySequence.has(sequence))fail("CONTRADICTION");nativeBySequence.set(sequence,row);
      const run=String(row.run_id),group=nativeByRun.get(run);if(group)group.push(row);else nativeByRun.set(run,[row]);
      const internal=String(row.actor_id).match(/^internal:(.*):(\d+)$/);
      if(internal){const key=run+":"+internal[1],group=nativeByWork.get(key);if(group)group.push(row);else nativeByWork.set(key,[row]);}
    }
    if(rows("metadata").filter(r=>r.key==="schema").length!==1)fail("UNKNOWN_AUTHORITY");
    const provisioning=match("ltm_provisioning",{key:scope.provisioningKey});
    const result=decode(provisioning.result), manifest=decode(provisioning.manifest);
    if(provisioning.digest!==scope.provisioningDigest || result.status!=="complete" || result.tenantId!==scope.tenantId
      || manifest.carrier!==scope.carrier || createHash("sha256").update(String(provisioning.manifest)).digest("hex")!==scope.provisioningDigest
      || !Object.values(result.workspaces as Record<string,{workspaceId:string;environmentId:string}>).some(v=>v.workspaceId===scope.workspaceId&&v.environmentId===scope.environmentId))fail("CONTRADICTION");
    const environment=match("synthetic_environments",{id:scope.environmentId});
    if(environment.tenant_id!==scope.tenantId || environment.workspace_id!==scope.workspaceId || environment.carrier!==scope.carrier)fail("CONTRADICTION");
    if(typeof environment.current_run_id!=="string"||!scope.runIds.includes(environment.current_run_id))fail("INCOMPLETE");
    const selectedBinding=match("environment_bindings",{environment_id:scope.environmentId,generation:environment.generation});
    if(selectedBinding.run_id!==environment.current_run_id)fail("CONTRADICTION");
    for(const actor of scope.actors) {
      const directory=match("product_actor_directory",{actor_id:actor.actorId});
      if(directory.enabled!==1)fail("CONTRADICTION");
      const grant=match("workspace_grants",{workspace_id:scope.workspaceId,actor_id:actor.actorId});
      if(grant.role!==actor.role || grant.revoked!==0)fail("CONTRADICTION");
      if(actor.participation) {
        const participation=match("environment_participations",{environment_id:scope.environmentId,actor_id:actor.actorId});
        if(participation.role!==actor.participation || participation.revoked!==0)fail("CONTRADICTION");
      }
    }
    for(const binding of plan.setup) {
      if(binding.columns && (binding.table!=="runs" || ["id","initial_state","preset","kind","created"].some(k=>!binding.columns!.includes(k))))fail("INVALID_INPUT");
      const row=exactBinding(binding);
      if(["receipts","customer_edit_receipts","agent_actions","agent_tasks","accepted_work_dependencies","historical_work","scanner_attempts","generation_legs","generation_progress","generation_work_execution","customer_contributions"].includes(binding.table))fail("INVALID_INPUT");
      const family=binding.table.startsWith("scanner_")?"scanner":binding.table.startsWith("product_")||binding.table.startsWith("deployment_operator")?"identity"
        : binding.table.startsWith("customer_")?"fields"
        : binding.table.startsWith("agent_")&&binding.table!=="agent_profile_authority_epochs"?"authorization"
        : binding.table==="workstations"?"native":undefined;
      if(family && binding.domain!==family && binding.domain!=="administration")fail("CONTRADICTION");
      if(["product_account_audit","agent_authorization_audit","customer_schema_audit"].includes(binding.table)&&binding.originalId!==row.id)fail("CONTRADICTION");
      if(binding.domain==="scanner") {
        if(binding.table==="scanner_gates"||binding.table==="scanner_pairings") {if(binding.originalId!==row.id)fail("CONTRADICTION");}
        else if(binding.table==="scanner_client_contexts") {if(binding.originalId!==row.arm_id)fail("CONTRADICTION");}
        else if(binding.table==="scanner_fences"||binding.table==="scanner_slots") {if(binding.originalId!==row.scan_id)fail("CONTRADICTION");}
        else fail("INVALID_INPUT");
      }
      if(binding.domain==="native") {
        if(binding.table==="workstations") {
          if(!binding.nativeRecordDigest)fail("INCOMPLETE");
          const native=decode(match("runs",{id:row.run_id}).state).workstations.filter((record:any)=>record.id===row.id);
          if(native.length!==1||native[0].mode!==row.mode||digest(native[0])!==binding.nativeRecordDigest)fail("CONTRADICTION");
        }
        if(binding.table==="workstations"&&binding.originalId===row.id) {
          if(!scope.runIds.includes(String(row.run_id))||!scope.actors.some(a=>a.actorId===row.actor_id&&a.role!=="observer"))fail("CONTRADICTION");
        } else {
        const journal=rows("journal").find(r=>decode(r.event).operationId===binding.originalId);
        if(!journal || binding.table!=="journal"&&binding.table!=="workstations")fail("INCOMPLETE");
        const event=journalEventSchema.parse(decode(journal.event));
        if(binding.table==="workstations" && (row.run_id!==event.runId || !event.changes.updates.some(u=>u.collection==="workstations"&&u.entity.id===row.id)))fail("CONTRADICTION");
        }
      }
      if(binding.actorId && !scope.actors.some(a=>a.actorId===binding.actorId))fail("CONTRADICTION");
      if(binding.revision!==undefined && ![row.revision,row.version,row.authorization_revision].includes(binding.revision))fail("CONTRADICTION");
      if(binding.domain==="provisioning" && binding.originalId!==scope.provisioningKey
        && !rows("ltm_provisioning_steps").some(r=>r.key===scope.provisioningKey&&r.step===binding.originalId))fail("CONTRADICTION");
      if(binding.domain==="identity") {
        const audit=rows("product_account_audit").find(r=>r.id===binding.originalId);
        if(!audit && !(["product_auth_session","product_auth_rate_limit"].includes(binding.table)&&binding.originalId===row.id))fail("INCOMPLETE");
        if(audit && !["product_account_audit","deployment_operators","deployment_operator_audit"].includes(binding.table)) {
          const userId=row.user_id??(binding.table==="product_auth_user"?row.id:undefined),directory=rows("product_actor_directory").find(r=>r.actor_id===row.actor_id||userId!==undefined&&r.user_id===userId);
          if(!directory || directory.actor_id!==audit.subject_actor_id)fail("CONTRADICTION");
        }
      }
      if(binding.domain==="authorization") {
        const original=rows("agent_authorization_audit").find(r=>r.id===binding.originalId);if(!original)fail("INCOMPLETE");
        if(binding.table!=="agent_authorization_audit" && (row.target!==undefined&&row.target!==original.target
          || ["agent_installations","agent_authorizations"].includes(binding.table)&&row.id!==original.subject_id
          || ["agent_setup_grants","agent_execution_grants"].includes(binding.table)&&row.actor_id!==original.subject_id))fail("CONTRADICTION");
      }
      if(binding.domain==="fields") {
        const original=rows("customer_schema_audit").find(r=>r.id===binding.originalId);if(!original)fail("INCOMPLETE");
        if(row.tenant_id!==original.tenant_id || row.installation_id!==undefined&&row.installation_id!==original.installation_id)fail("CONTRADICTION");
      }
      if(binding.domain==="administration" && !rows("tenant_audit").some(r=>r.id===binding.originalId)
        && !rows("agent_actions").some(r=>r.operation_id===binding.originalId))fail("INCOMPLETE");
    }
    for(const name of ["agent_journal_quarantines","source_quarantine"])
      if(tables.has(name)&&rows(name).length)fail("INCOMPLETE");
    const graphs=new Map<string,ReturnType<typeof operationalStateSchema.parse>>();
    for(const row of rows("runs")) {
      if(!scope.runIds.includes(String(row.id)))fail("UNKNOWN_AUTHORITY");
      const run=String(row.id), partition=mark("run_scopes",{run_id:run});
      if(partition.tenant_id!==scope.tenantId || partition.workspace_id!==scope.workspaceId)fail("CONTRADICTION");
      if(!plan.setup.some(b=>b.table==="runs"&&b.key.id===run&&b.columns?.includes("initial_state")))fail("INCOMPLETE");
      clockSchema.parse(decode(row.clock));
      if(!["active","replaced","expired"].includes(String(row.status)) || row.replacement!==null&&!scope.runIds.includes(String(row.replacement)) || !Number.isSafeInteger(row.sequence))fail("INCOMPLETE");
      const state=operationalStateSchema.parse(decode(row.state));assertInvariants(state);graphs.set(run,state);classified.add(row);
      for(const raw of currentWork(row)) {
        const work=archivedWorkSchema.parse(raw);
        if(work.status==="failed"&&!work.terminalReason || work.status==="blocked"&&!work.blockedContext)fail("INCOMPLETE");
        if(!["pending","blocked","done","cancelled","failed"].includes(work.status))fail("INCOMPLETE");
      }
    }
    for(const run of scope.runIds)if(!graphs.has(run))fail("INCOMPLETE");
    for(const row of rows("flight_archives")) {
      if(!scope.runIds.includes(String(row.run_id)))fail("CONTRADICTION");
      const graph=operationalStateSchema.parse(decode(row.graph));assertInvariants(graph);
      if(createHash("sha256").update(String(row.graph)).digest("hex")!==row.digest || graph.flights.length!==1
        || graph.flights[0]!.id!==row.flight_id || graphs.get(String(row.run_id))!.flights.some(f=>f.id===row.flight_id))fail("CONTRADICTION");
      graphs.set(`${row.run_id}:${row.flight_id}`,graph);classified.add(row);
    }
    for(const archive of rows("flight_archives")) {
      const graph=graphs.get(`${archive.run_id}:${archive.flight_id}`)!;
      const indexed=["flights","passengerLegs","passengers","reservations","segments","coupons","seats","boardingDocuments","bags","printJobs","readiness","audit"] as const;
      const expected=indexed.reduce((n,c)=>n+graph[c].length,0),native=rows("archived_entities").filter(r=>r.run_id===archive.run_id&&r.flight_id===archive.flight_id);
      if(native.length!==expected)fail("INCOMPLETE");
      for(const collection of indexed)for(const entity of graph[collection])mark("archived_entities",{run_id:archive.run_id,flight_id:archive.flight_id,collection,entity_id:entity.id});
      const typed=new Map<string,{kind:string;entity_id:string}>();
      const add=(kind:string,externalId:string)=>{const entity_id=createHash("sha256").update(JSON.stringify([scope.tenantId,`synthetic:${archive.run_id}`,kind,externalId])).digest("hex").slice(0,32);typed.set(kind+":"+entity_id,{kind,entity_id});};
      for(const f of graph.flights){add("flightLeg",f.id);add("closeout",`closeout:${f.id}`);}
      for(const p of graph.passengers){add("passenger",p.id);add("reservationMembership",`${p.reservationId}:${p.id}`);}
      for(const r of graph.reservations)add("reservation",r.id);for(const r of graph.segments)add("itinerarySegment",r.id);for(const r of graph.coupons)add("entitlement",r.id);
      for(const p of graph.passengerLegs){add("passengerLeg",p.id);add("acceptance",`acceptance:${p.id}`);add("boarding",`boarding:${p.id}`);}
      for(const r of graph.seats)add("seat",r.id);for(const r of graph.boardingDocuments)add("document",r.id);
      for(const bag of graph.bags){add("bag",bag.id);add("loading",`loading:${bag.id}`);if(graph.printJobs.some(j=>j.documentKind==="bag"&&j.documentId===bag.id))add("document",`bag-tag:${bag.id}`);}
      for(const job of graph.printJobs)add("output",job.id);
      const actual=rows("archived_typed_entities").filter(r=>r.run_id===archive.run_id&&r.flight_id===archive.flight_id);
      if(actual.length!==typed.size)fail("INCOMPLETE");for(const value of typed.values())mark("archived_typed_entities",{run_id:archive.run_id,flight_id:archive.flight_id,...value});
    }
    const originals=new Map<string,SoakPlannedOriginal>();
    for(const original of plan.originals) {
      const identity=canonical([original.domain,original.actorId,original.runId??null,original.operationId]);
      if(originals.has(identity))fail("CONTRADICTION");originals.set(identity,original);
      for(const binding of original.effectBindings)exactBinding(binding);
    }
    const seen=new Set<string>();
    function expected(domain:"native"|"fields"|"agent"|"administration"|"scanner",actorId:string,operationId:string,runId:string|undefined,envelope:unknown,receipt:any,installationId?:string) {
      const identity=canonical([domain,actorId,runId??null,operationId]), original=originals.get(identity);
      if(!original)fail("UNKNOWN_AUTHORITY");if(seen.has(identity))fail("CONTRADICTION");seen.add(identity);
      if(original.envelopeDigest!==digest(envelope)||original.receiptDigest!==digest(receipt)
        || original.expectedStatus!==(receipt.outcome?.status??receipt.status??receipt.state)
        || original.expectedCode!==undefined&&original.expectedCode!==(receipt.outcome?.code??receipt.code??receipt.error?.code)
        || original.installationId!==installationId)fail("CONTRADICTION");
    }
    for(const row of rows("receipts")) {
      const envelope=decode(row.envelope), receipt=nativeReceipt(row);
      if(!envelope.executionContext)commandEnvelopeSchema.parse(envelope);
      if(receipt.runId!==row.run_id || receipt.operationId!==row.operation_id || envelope.operationId!==row.operation_id
        || receipt.command!==envelope.command || !scope.runIds.includes(receipt.runId))fail("CONTRADICTION");
      if(!String(row.actor_id).startsWith("internal:"))expected("native",String(row.actor_id),receipt.operationId,receipt.runId,envelope,receipt);
      else if(![...currentWork(match("runs",{id:row.run_id})),...rows("historical_work").filter(r=>r.run_id===row.run_id).map(r=>decode(r.record))].some(w=>String(row.actor_id).startsWith(`internal:${w.id}:`))
        && !rows("generation_work_execution").some(r=>r.run_id===row.run_id&&String(row.actor_id).startsWith(`internal:${r.work_id}:`))
        && !rows("accepted_work_dependencies").some(r=>r.run_id===row.run_id&&String(row.actor_id).startsWith(`internal:${r.work_id}:`)))fail("UNKNOWN_AUTHORITY");
      classified.add(row);
    }
    for(const [identity,graph] of graphs) {
      const run=scope.runIds.find(r=>identity===r||identity.startsWith(r+":"));if(!run)fail("CONTRADICTION");
      const frozen=operationalStateSchema.parse(decode(match("runs",{id:run}).initial_state));
      for(const field of ["runId","seed","stations","layouts"] as const)if(canonical(graph[field])!==canonical(frozen[field]))fail("CONTRADICTION");
      // admitGeneratedLeg adds exactly this policy version when a profile leg commits.
      const versions=rows("generation_legs").some(row=>row.run_id===run&&row.namespace!==null)?{...frozen.versions,residentPolicy:"ltm-operations-v1"}:frozen.versions;
      if(canonical(graph.versions)!==canonical(versions))fail("CONTRADICTION");
      for(const event of graph.audit) {
        const original=match("receipts",{run_id:run,actor_id:event.actorId,operation_id:event.operationId});
        const receipt=nativeReceipt(original);
        if(!receipt.changes.updates.some(u=>u.collection==="audit"&&canonical(u.entity)===canonical(event)))fail("CONTRADICTION");
      }
      if(graph.printJobs.some(p=>p.state==="pending"))fail("INCOMPLETE");
    }
    for(const row of rows("journal")) {
      const event=journalEventSchema.parse(decode(row.event)),run=match("runs",{id:row.run_id});
      if(event.runId!==row.run_id || event.sequence!==row.sequence || event.sequence>Number(run.sequence))fail("CONTRADICTION");
      if(classified.has(row))continue;
      const saved=nativeBySequence.get(String(row.run_id)+":"+event.sequence),receipt=saved?nativeReceipt(saved):undefined;
      if(receipt&&receipt.operationId!==event.operationId)fail("CONTRADICTION");
      if(receipt) {
        if(canonical(receipt.changes)!==canonical(event.changes)||canonical(receipt.outcome)!==canonical(event.outcome))fail("CONTRADICTION");
      } else if(event.type==="clock.changed") {
        if(event.changes.updates.length||event.changes.tombstones.length||event.outcome)fail("CONTRADICTION");
      } else if(event.type==="run.recovered") {
        if(event.changes.updates.length||event.changes.tombstones.length||event.outcome||event.run
          ||event.clock?.state!=="paused"||event.clock.reason!=="Paused after restart")fail("CONTRADICTION");
        match("runs",{id:row.run_id});
      } else if(event.outcome?.code==="GENERATION_ADMITTED") {
        const additions=rows("generation_legs").filter(r=>r.run_id===row.run_id&&r.namespace!==null).map(r=>decode(r.admission));
        const exact=additions.some(a=>canonical(Object.entries(a.records).flatMap(([collection,entities])=>(entities as any[]).map(entity=>({collection,entity}))))===canonical(event.changes.updates));
        if(event.type!=="operation.committed"||!exact||event.changes.tombstones.length)fail("CONTRADICTION");
      } else if(event.outcome?.code==="HISTORY_RETAINED") {
        if(event.type!=="operation.committed"||event.outcome.status!=="committed"
          ||event.changes.tombstones.some(t=>!rows("archived_entities").some(r=>r.run_id===row.run_id&&r.collection===t.collection&&r.entity_id===t.id)))fail("CONTRADICTION");
        for(const update of event.changes.updates) {
          if(update.collection!=="devices")fail("CONTRADICTION");
          const prior=(nativeByRun.get(String(row.run_id))??[]).filter(original=>nativeReceipt(original).committedCursor.sequence<event.sequence)
            .toSorted((a,b)=>nativeReceipt(b).committedCursor.sequence-nativeReceipt(a).committedCursor.sequence)
            .flatMap(original=>nativeReceipt(original).changes.updates).find(change=>change.collection==="devices"&&change.entity.id===update.entity.id);
          let matches=0;
          for(const archive of rows("flight_archives").filter(archive=>archive.run_id===row.run_id)) {
            const device=graphs.get(`${archive.run_id}:${archive.flight_id}`)!.devices.find(device=>device.id===update.entity.id&&device.flightLegId===archive.flight_id);
            if(!device||!event.changes.tombstones.some(t=>t.collection==="flights"&&t.id===archive.flight_id))continue;
            const unbound={...device,bindingRevision:(device.bindingRevision??0)+1};delete unbound.flightLegId;
            if(canonical(unbound)===canonical(update.entity)&&prior?.collection==="devices"&&canonical(prior.entity)===canonical(device))matches++;
          }
          if(matches!==1)fail("CONTRADICTION");
        }
      } else if(event.type==="workstation.registered") {
        if(event.changes.tombstones.length||event.changes.updates.some(u=>u.collection!=="workstations"&&u.collection!=="devices")
          ||event.changes.updates.filter(u=>u.collection==="workstations").some(u=>!rows("workstations").some(r=>r.run_id===row.run_id&&r.id===u.entity.id&&classified.has(r))))fail("UNKNOWN_AUTHORITY");
      } else fail("UNKNOWN_AUTHORITY");
      classified.add(row);
    }
    for(const runId of scope.runIds) {
      const events=rows("journal").filter(r=>r.run_id===runId).sort((a,b)=>Number(a.sequence)-Number(b.sequence));
      const run=match("runs",{id:runId});
      if(events.length&& (events.at(-1)!.sequence!==run.sequence || events.some((r,index)=>index>0&&r.sequence!==Number(events[index-1]!.sequence)+1)))fail("CONTRADICTION");
    }
    type IssuanceOrigin={document:ReturnType<typeof boardingDocumentSchema.parse>;leg:ReturnType<typeof passengerLegSchema.parse>;passenger:ReturnType<typeof passengerSchema.parse>;reservation:ReturnType<typeof reservationSchema.parse>;flight:ReturnType<typeof flightSchema.parse>;cabin:string;sequence:number;issuedAt?:string};
    const issuanceOrigins=new Map<string,IssuanceOrigin>();
    const retainedBirthTimes=new Map<string,string>();
    for(const row of rows("journal")) {const event=journalEventSchema.parse(decode(row.event));if(event.outcome?.code==="GENERATION_ADMITTED")for(const update of event.changes.updates)if(update.collection==="boardingDocuments")retainedBirthTimes.set(String(row.run_id)+":"+update.entity.id+":"+update.entity.revision,event.simulationTime);}
    for(const run of scope.runIds) {
      const record=match("runs",{id:run}), initial=operationalStateSchema.parse(decode(record.initial_state));
      const core=["flights","passengerLegs","passengers","reservations","segments","coupons","seats","boardingDocuments","bags","printJobs","readiness"] as const;
      const expected=new Map<string,unknown>();
      function retainIssuanceOrigin(raw:unknown,issuedAt?:string) {
        const document=boardingDocumentSchema.parse(raw),key=run+":"+document.id+":"+document.revision,prior=issuanceOrigins.get(key);
        if(prior) {if(prior.document.token!==document.token||prior.document.passengerLegId!==document.passengerLegId||prior.document.seat!==document.seat)fail("CONTRADICTION");return;}
        const leg=passengerLegSchema.parse(expected.get("passengerLegs:"+document.passengerLegId)),passenger=passengerSchema.parse(expected.get("passengers:"+leg.passengerId));
        const flight=flightSchema.parse(expected.get("flights:"+leg.flightLegId)),reservation=reservationSchema.parse(expected.get("reservations:"+passenger.reservationId));
        const coupon=expected.get("coupons:"+leg.couponId) as ReturnType<typeof operationalStateSchema.parse>["coupons"][number]|undefined;
        if(!coupon||!["Premium","Main"].includes(coupon.cabin))fail("CONTRADICTION");
        const ordered=[...expected].filter(([key,value])=>key.startsWith("passengerLegs:")&&(value as {flightLegId?:string}).flightLegId===flight.id).map(([,value])=>value as {id:string});
        const origin={document,leg,passenger,reservation,flight,cabin:coupon.cabin,sequence:ordered.findIndex(item=>item.id===leg.id)+1,...(issuedAt?{issuedAt}:{})};
        const bytes=Buffer.byteLength(canonical(origin));if(decodedBytes+indexedBytes+bytes>limits.maxDecodedTotalBytes)fail("LIMIT");indexedBytes+=bytes;
        if(origin.sequence<1)fail("CONTRADICTION");issuanceOrigins.set(key,origin);
      }
      for(const collection of core)for(const entity of initial[collection])expected.set(collection+":"+entity.id,entity);
      for(const document of initial.boardingDocuments)retainIssuanceOrigin(document,String(environment.reference_time));
      for(const row of rows("generation_legs").filter(r=>r.run_id===run&&r.namespace!==null)) {
        const admission=decode(row.admission);for(const collection of core)for(const entity of admission.records[collection]??[])expected.set(collection+":"+entity.id,entity);
        for(const document of admission.records.boardingDocuments??[])retainIssuanceOrigin(document,retainedBirthTimes.get(run+":"+document.id+":"+document.revision));
      }
      for(const row of (nativeByRun.get(run)??[]).toSorted((a,b)=>nativeReceipt(a).committedCursor.sequence-nativeReceipt(b).committedCursor.sequence)) {
        const receipt=nativeReceipt(row);if(receipt.committedCursor.sequence>Number(record.sequence))fail("CONTRADICTION");
        for(const update of receipt.changes.updates)if((core as readonly string[]).includes(update.collection))expected.set(update.collection+":"+update.entity.id,update.entity);
        for(const tombstone of receipt.changes.tombstones)expected.delete(tombstone.collection+":"+tombstone.id);
        for(const update of receipt.changes.updates)if(update.collection==="boardingDocuments")retainIssuanceOrigin(update.entity,receipt.simulationTime);
      }
      const actual=new Map<string,unknown>();
      for(const [identity,graph] of graphs)if(identity===run||identity.startsWith(run+":"))for(const collection of core)for(const entity of graph[collection]) {
        const identity=collection+":"+entity.id;
        if(actual.has(identity)&&canonical(actual.get(identity))!==canonical(entity))fail("CONTRADICTION");actual.set(identity,entity);
      }
      if(canonical([...actual].sort(([a],[b])=>a.localeCompare(b)))!==canonical([...expected].sort(([a],[b])=>a.localeCompare(b))))fail("CONTRADICTION");
    }
    for(const row of rows("customer_edit_receipts")) {
      const envelope=decode(row.envelope), receipt=decode(row.receipt);
      originalLocalEditResultSchema.parse({actorId:row.actor_id,request:envelope,receipt});
      if(row.tenant_id!==scope.tenantId || envelope.scope.tenantId!==scope.tenantId
        || envelope.scope.workspaceId!==undefined&&envelope.scope.workspaceId!==scope.workspaceId || !scope.runIds.includes(envelope.scope.runId))fail("CONTRADICTION");
      expected("fields",String(row.actor_id),String(row.operation_id),envelope.scope.runId,envelope,receipt,String(row.installation_id));classified.add(row);
    }
    for(const row of rows("customer_contributions")) {
      const partition=decode(row.scope_key),entity=decode(row.entity_id),values=decode(row.value);
      if(row.tenant_id!==scope.tenantId||partition.tenantId!==scope.tenantId||!scope.runIds.includes(partition.runId)
        || partition.workspaceId!==undefined&&partition.workspaceId!==scope.workspaceId)fail("CONTRADICTION");
      const originals=rows("customer_edit_receipts").filter(r=>r.tenant_id===row.tenant_id).map(r=>({row:r,receipt:decode(r.receipt)}))
        .filter(({receipt})=>canonical(receipt.scope)===canonical(partition)&&receipt.entity.id===entity.id&&receipt.entity.namespace===entity.namespace&&receipt.entity.kind===entity.kind)
        .sort((a,b)=>a.receipt.contributionRevision-b.receipt.contributionRevision);
      if(originals.length!==row.revision||originals.some((r,index)=>r.receipt.contributionRevision!==index+1))fail("INCOMPLETE");
      const latest=new Map<string,{row:Row;change:any;receipt:any}>();
      for(const original of originals)for(const change of original.receipt.changes)latest.set(change.fieldId,{...original,change});
      if(Object.keys(values).length!==latest.size)fail("CONTRADICTION");
      for(const [field,{row:original,change,receipt}] of latest) {
        const value=values[field];if(!value || value.definitionRevision!==change.definitionRevision || value.actorId!==original.actor_id
          || canonical(value.value)!==canonical(change.op==="unset"?{state:"unset"}:change.value)
          || !Number.isFinite(Date.parse(value.updatedAt)) || Date.parse(value.updatedAt)>Date.parse(receipt.createdAt))fail("CONTRADICTION");
      }
      classified.add(row);
    }
    for(const row of rows("agent_tasks")) {
      const record=decode(row.record),view=agentTaskViewSchema.parse(record.view);
      const installation=agentInstallationSchema.parse(decode(match("agent_installations",{id:view.installationId}).record));
      const authorization=agentAuthorizationSchema.parse(decode(match("agent_authorizations",{id:view.taskId}).record));
      if(!scope.actors.some(a=>a.actorId===view.ownerActorId)||installation.agentActorId!==view.agentActorId
        || authorization.installationId!==view.installationId||authorization.ownerActorId!==view.ownerActorId
        || canonical(authorization.scope)!==canonical(view.scope)||record.reference.taskId!==view.taskId
        || record.reference.agentActorId!==view.agentActorId||record.reference.installationId!==view.installationId
        || canonical(record.reference.authorityTarget)!==canonical(view.authorityTarget))fail("CONTRADICTION");
      if(record.journalMismatch || record.lease || !["completed","canceled"].includes(view.status)
        || view.taskId!==row.id || view.ownerActorId!==row.owner_actor_id || view.installationId!==row.installation_id
        || row.target_key!==digest(view.authorityTarget))fail("INCOMPLETE");
      for(const [collection,table] of [["actions","agent_actions"],["proposals","agent_proposals"],["plans","agent_plans"],["reviews","agent_reviews"],["decisions","agent_decisions"],["artifacts","agent_artifacts"]] as const) {
        const children=rows(table).filter(r=>r.task_id===row.id);const values=children.map(r=>decode(r.record));
        if(canonical([...view[collection]].sort((a,b)=>a.id.localeCompare(b.id)))!==canonical(values.sort((a,b)=>a.id.localeCompare(b.id))))fail("CONTRADICTION");
        for(const child of children)if(child.target_key!==row.target_key)fail("CONTRADICTION");
      }
      if(!Number.isSafeInteger(record.readCount)||record.readCount<0||record.readCount>20
        ||!Number.isSafeInteger(record.stepCount)||record.stepCount<0||record.stepCount>10)fail("CONTRADICTION");
      classified.add(row);
    }
    for(const row of rows("agent_actions")) {
      const action=agentTaskActionSchema.parse(decode(row.record));
      if(action.id!==row.id || action.taskId!==row.task_id || action.operationId!==row.operation_id
        || action.execution.agentActorId!==row.agent_actor_id || !["committed","rejected"].includes(action.state) || !action.receipt)fail("INCOMPLETE");
      const task=match("agent_tasks",{id:row.task_id});
      if(action.intentDigest!==digest(action.intent))fail("CONTRADICTION");
      const proposal=decode(match("agent_proposals",{id:row.proposal_id,task_id:row.task_id}).record);
      if(proposal.operationId!==row.operation_id || proposal.toolId!==action.toolId || proposal.toolVersion!==action.toolVersion
        || canonical(proposal.input)!==canonical(action.intent.payload) || proposal.digest!==action.execution.proposalDigest
        || proposal.revision!==action.execution.proposalRevision)fail("CONTRADICTION");
      const decision=decode(match("agent_decisions",{id:action.execution.decisionId,task_id:row.task_id}).record);
      if(decision.decision!=="approve" || decision.actionId!==action.id || decision.approverActorId!==action.execution.approverActorId
        || decision.proposalId!==proposal.id || decision.proposalDigest!==proposal.digest)fail("CONTRADICTION");
      if(task.installation_id!==action.execution.agentInstallationId || task.owner_actor_id!==action.execution.delegatorActorId)fail("CONTRADICTION");
      const payload=action.receipt.payload, domain=action.toolId.startsWith("admin.")?"administration":"agent";
      expected(domain,String(row.agent_actor_id),action.operationId,undefined,action.intent, {state:action.state,...action.receipt},action.execution.agentInstallationId);
      if(action.toolId==="gate.assignAssistanceOwner") {
        const original=match("customer_edit_receipts",{actor_id:row.agent_actor_id,operation_id:row.operation_id});
        if(canonical(decode(original.receipt))!==canonical(payload.receipt))fail("CONTRADICTION");
      } else if(action.toolId==="gate.resolveSyntheticHold") {
        const original=rows("receipts").filter(r=>r.actor_id===row.agent_actor_id&&r.operation_id===row.operation_id);
        if(original.length!==1 || canonical(decode(original[0]!.receipt))!==canonical(payload.receipt))fail("CONTRADICTION");
      } else if(domain==="administration") {
        const receipt=administrationTaskSchema.shape.receipts.element.parse(payload.receipt),view=agentTaskViewSchema.parse(decode(task.record).view);
        const workflow=match("administration_workflows",{id:String(view.scope.payload.workflowId)}),draft=decode(workflow.record);
        const step=draft.steps.find((s:any)=>s.id===action.intent.payload.stepId),original=originals.get(canonical([domain,String(row.agent_actor_id),null,action.operationId]));
        if(!step || draft.executionTaskId!==row.task_id || draft.ownerActorId!==task.owner_actor_id || draft.installationId!==task.installation_id
          || canonical(step.operation)!==canonical(action.intent.payload.operation)||receipt.stepId!==step.id||receipt.tool!==step.operation.tool
          || receipt.intentDigest!==action.intentDigest || receipt.agentActorId!==row.agent_actor_id || receipt.delegatorActorId!==task.owner_actor_id
          || receipt.approverActorId!==action.execution.approverActorId || receipt.authorizationId!==row.task_id
          || receipt.mandateId!==action.execution.mandateId || !original?.effectBindings.length)fail("CONTRADICTION");
        const table=action.toolId.startsWith("admin.account.")?"product_actor_directory":action.toolId==="admin.tenant.create"?"tenants":action.toolId==="admin.workspace.create"?"operational_workspaces":action.toolId.startsWith("admin.membership.")?"tenant_memberships":action.toolId.startsWith("admin.grant.")?"workspace_grants":action.toolId==="admin.environment.participation"?"environment_participations":action.toolId==="admin.environment.replace"?"synthetic_environments":undefined;
        if(!table || !original.effectBindings.some(b=>b.table===table&&Object.values(b.key).includes(String(receipt.resourceId))))fail("INCOMPLETE");
      } else fail("UNKNOWN_AUTHORITY");
      classified.add(row);
    }
    for(const row of rows("scanner_attempts")) {
      if(row.terminal!==1)fail("INCOMPLETE");const record=scannerAttemptSchema.parse(decode(row.record));
      if(record.scanId!==row.scan_id||record.pairingId!==row.pairing_id||record.runId!==row.run_id||record.actorId!==row.actor_id
        ||record.tenantId!==scope.tenantId||record.workspaceId!==scope.workspaceId||!scope.runIds.includes(record.runId))fail("CONTRADICTION");
      if(!["boarded","rejected"].includes(record.status))fail("INCOMPLETE");
      if(row.operation_envelope!==null) {
        const envelope=decode(row.operation_envelope),original=match("receipts",{run_id:row.run_id,actor_id:row.actor_id,operation_id:envelope.operationId});
        if(canonical(envelope)!==canonical(decode(original.envelope))||record.operationId!==envelope.operationId
          ||canonical(record.receipt)!==canonical(decode(original.receipt)))fail("CONTRADICTION");
      } else if(record.status!=="rejected")fail("INCOMPLETE");
      expected("scanner",String(row.actor_id),String(row.scan_id),String(row.run_id),{scanId:record.scanId,pairingId:record.pairingId,armId:record.armId,rawPayload:record.rawPayload},record);
      const pairing=match("scanner_pairings",{id:row.pairing_id});
      if(pairing.actor_id!==row.actor_id||pairing.run_id!==row.run_id||pairing.workstation_id!==record.workstationId||pairing.reader_id!==record.readerId
        ||pairing.flight_leg_id!==record.flightLegId||pairing.reader_binding_revision!==record.readerBindingRevision)fail("CONTRADICTION");
      classified.add(row);
    }
    for(const row of rows("accepted_work_dependencies")) {
      const original=match("receipts",{run_id:row.run_id,actor_id:row.origin_actor_id,operation_id:row.origin_operation_id});
      if(decode(original.receipt).outcome.status!=="committed")fail("CONTRADICTION");
      const run=match("runs",{id:row.run_id}), retained=currentWork(run).filter((w:any)=>w.id===row.work_id);
      const historical=rows("historical_work").filter(r=>r.run_id===row.run_id&&r.work_id===row.work_id);
      const work=retained.length===1?retained[0]:historical.length===1?decode(historical[0]!.record):undefined;
      if(work && row.interpretation!==JSON.stringify({id:work.id,kind:work.kind,dueTime:work.dueTime,timeBasis:work.timeBasis,order:work.order,payload:work.payload,workstationId:work.workstationId}))fail("CONTRADICTION");
      if(!work || !["done","cancelled","failed"].includes(work.status) || work.status!=="done"&&!work.terminalReason)fail("INCOMPLETE");
      // Source terminal metadata is reserved for failed/cancelled work, never successful completions.
      if(work.status==="done"&&(work.terminalAt!==undefined||work.terminalReason!==undefined)
        || work.status!=="done"&&(!work.terminalAt||!Number.isFinite(Date.parse(work.terminalAt))
          || !["ORIGIN_SERVICING_ENDED","RAMP_LOADING_REJECTED"].includes(work.terminalReason)))fail("CONTRADICTION");
      const completions=(nativeByWork.get(String(row.run_id)+":"+work.id)??[]).filter(item=>nativeReceipt(item).outcome.status==="committed");
      if(work.status==="done"&&completions.length!==1||work.status!=="done"&&completions.length!==0)fail("CONTRADICTION");
      const origin=nativeReceipt(original),envelope=commandEnvelopeSchema.parse(decode(original.envelope));
      if(envelope.workstationId!==work.workstationId)fail("CONTRADICTION");
      const graphRows=[...graphs].filter(([key])=>key===row.run_id||key.startsWith(String(row.run_id)+":"));
      if(work.kind==="print") {
        const requested=origin.changes.updates.find(update=>update.collection==="printJobs"&&update.entity.id===work.payload.printJobId);
        const job=requested?.collection==="printJobs"?requested.entity:undefined;
        const settled=graphRows.flatMap(([,graph])=>graph.printJobs.filter(job=>job.id===work.payload.printJobId));
        if(!job||work.id!==`work-${job.id}`||work.timeBasis!=="wall"||Date.parse(work.dueTime)!==Date.parse(job.requestedAt)+500
          ||settled.length!==1||work.status==="done"&&settled[0]!.state==="pending")fail("CONTRADICTION");
      } else if(work.kind==="bag-load") {
        const bags=graphRows.flatMap(([,graph])=>graph.bags.filter(bag=>bag.id===work.payload.bagId)),bag=bags[0];
        if(bags.length!==1||!bag||origin.command!=="boardPassenger"||work.id!==`load-${bag.id}`||work.timeBasis!=="simulation"
          ||Date.parse(work.dueTime)!==Date.parse(origin.simulationTime)+30000
          ||!origin.changes.updates.some(update=>update.collection==="passengerLegs"&&update.entity.id===bag.passengerLegId&&update.entity.boarded)
          ||work.status==="done"&&!bag.loaded)fail("CONTRADICTION");
      } else fail("CONTRADICTION");
      if(work.status==="failed") {
        const proof=work.resolution;if(work.kind!=="bag-load"||work.terminalReason!=="RAMP_LOADING_REJECTED"||!proof||proof.rejectedAttempt!==work.attempt-1)fail("CONTRADICTION");
        const rejected=match("receipts",{run_id:row.run_id,actor_id:`internal:${work.id}:${proof.rejectedAttempt}`,operation_id:proof.rejectedOperationId});
        const resolution=match("receipts",{run_id:row.run_id,actor_id:proof.actorId,operation_id:proof.operationId});
        const rejectionRequest=commandEnvelopeSchema.parse(decode(rejected.envelope)),resolutionRequest=commandEnvelopeSchema.parse(decode(resolution.envelope));
        const rejectedReceipt=nativeReceipt(rejected),resolvedReceipt=nativeReceipt(resolution);
        if(rejectionRequest.command!=="observeBagLoaded"||rejectionRequest.payload.bagId!==work.payload.bagId||rejectionRequest.workstationId!==work.workstationId
          ||rejectedReceipt.outcome.status!=="rejected"||rejectedReceipt.outcome.code!=="MOVEMENT_COMPLETE"
          ||resolutionRequest.command!=="resolveRampWork"||resolutionRequest.payload.workId!==work.id||resolutionRequest.payload.bagId!==work.payload.bagId
          ||resolutionRequest.payload.attempt!==work.attempt||resolutionRequest.payload.workOperationId!==work.operationId
          ||resolutionRequest.payload.rejectedOperationId!==proof.rejectedOperationId||resolutionRequest.payload.reason!==proof.reason
          ||resolutionRequest.payload.flightLegId!==historical[0]?.flight_id
          ||work.terminalAt!==resolvedReceipt.simulationTime||resolvedReceipt.outcome.status!=="committed")fail("CONTRADICTION");
      } else if(work.resolution)fail("CONTRADICTION");
      classified.add(row);for(const item of historical)classified.add(item);
    }
    for(const row of rows("administration_workflows")) {
      const draft=decode(row.record);if(draft.id!==row.id||draft.ownerActorId!==row.owner_actor_id||draft.installationId!==row.installation_id||!draft.executionTaskId)fail("INCOMPLETE");
      const task=match("agent_tasks",{id:draft.executionTaskId}),view=agentTaskViewSchema.parse(decode(task.record).view);
      if(view.status!=="completed"||view.ownerActorId!==row.owner_actor_id||view.installationId!==row.installation_id
        || canonical(view.scope.payload.steps)!==canonical(draft.steps))fail("INCOMPLETE");
      const actions=rows("agent_actions").filter(r=>r.task_id===task.id).map(r=>agentTaskActionSchema.parse(decode(r.record)));
      if(draft.steps.length!==actions.length || draft.steps.some((step:any)=>actions.filter(a=>a.intent.payload.stepId===step.id&&a.state==="committed").length!==1))fail("INCOMPLETE");classified.add(row);
    }
    for(const row of rows("administration_plan_requests")) {const workflow=match("administration_workflows",{id:row.workflow_id});if(workflow.owner_actor_id!==row.actor_id)fail("CONTRADICTION");classified.add(row);}
    for(const row of rows("scanner_issuances")) {
      if(row.encoding_error!==null)fail("INCOMPLETE");
      const issuance=issuedPassSchema.parse(decode(row.facts));
      if(issuance.runId!==row.run_id || issuance.documentId!==row.document_id || issuance.documentRevision!==row.document_revision
        || issuance.issuedReference!==row.reference || issuance.profile!=="ltm-bcbp-v1")fail("CONTRADICTION");
      const origin=issuanceOrigins.get(String(row.run_id)+":"+row.document_id+":"+row.document_revision);if(!origin)fail("INCOMPLETE");
      if(origin.document.token!==row.token||origin.leg.id!==issuance.passengerLegId||origin.document.seat!==issuance.seat
        ||canonical({id:origin.passenger.id,givenName:origin.passenger.givenName,familyName:origin.passenger.familyName})!==canonical(issuance.passenger)
        ||origin.reservation.locator!==issuance.reservationLocator||canonical(origin.flight)!==canonical(issuance.flight)
        ||origin.issuedAt!==undefined&&origin.issuedAt!==issuance.issuedAt)fail("CONTRADICTION");
      const rawPayload=encodeLtmBcbp({passengerName:`${origin.passenger.familyName}/${origin.passenger.givenName}`.toUpperCase(),reservationLocator:origin.reservation.locator,
        departureAirport:origin.flight.departureStation,arrivalAirport:origin.flight.arrivalStation,flightNumber:origin.flight.flightNumber,flightDate:origin.flight.originDate,
        operatingCarrier:nativeOperatingCarrier(origin.flight),compartmentCode:origin.cabin==="Premium"?"J":"Y",seatNumber:origin.document.seat,
        checkInSequenceNumber:String(origin.sequence),issuanceDate:issuance.issuedAt.slice(0,10),issuanceReference:String(row.reference)});
      if(rawPayload!==issuance.rawPayload)fail("CONTRADICTION");
      const candidates=[...graphs].filter(([k])=>k===row.run_id||k.startsWith(String(row.run_id)+":"));
      const documents=candidates.flatMap(([,g])=>g.boardingDocuments.filter(d=>d.id===row.document_id));
      if(documents.length!==1 || documents[0]!.revision<Number(row.document_revision))fail("INCOMPLETE");
      if(documents[0]!.revision===row.document_revision && (documents[0]!.token!==row.token || documents[0]!.passengerLegId!==issuance.passengerLegId
        || documents[0]!.seat!==issuance.seat))fail("CONTRADICTION");
      classified.add(row);
    }
    for(const row of rows("seat_occupancy")) {
      const graph=graphs.get(String(row.run_id));if(!graph)fail("CONTRADICTION");
      if(!graph.passengerLegs.some(p=>p.id===row.passenger_leg_id&&p.flightLegId===row.flight_leg_id&&p.seat===row.seat))fail("CONTRADICTION");classified.add(row);
    }
    for(const [run,graph] of graphs)if(scope.runIds.includes(run))for(const leg of graph.passengerLegs)
      if(leg.seat!==null)mark("seat_occupancy",{run_id:run,flight_leg_id:leg.flightLegId,passenger_leg_id:leg.id,seat:leg.seat});
    for(const row of rows("agent_requests")) {
      if(row.state==="admitted" && row.outcome===null || !["admitted","fenced","tombstone"].includes(String(row.state)))fail("INCOMPLETE");
      if(row.task_id!==null) {const task=match("agent_tasks",{id:row.task_id});if(task.target_key!==row.target_key||task.owner_actor_id!==row.actor_id)fail("CONTRADICTION");}
      classified.add(row);
    }
    for(const row of rows("agent_attempts")) {
      const task=match("agent_tasks",{id:row.task_id});if(task.target_key!==row.target_key || ["running","abandoned"].includes(String(row.status)))fail("INCOMPLETE");classified.add(row);
    }
    for(const row of rows("agent_outbox")) {if(row.state!=="handled")fail("INCOMPLETE");const task=match("agent_tasks",{id:row.task_id});if(task.target_key!==row.target_key)fail("CONTRADICTION");classified.add(row);}
    for(const table of ["agent_proposals","agent_plans","agent_reviews","agent_decisions","agent_artifacts","agent_activity"])for(const row of rows(table)) {
      const task=match("agent_tasks",{id:row.task_id}),record=decode(row.record);
      if(task.target_key!==row.target_key || table!=="agent_activity" && (record.id!==row.id || record.taskId!==row.task_id))fail("CONTRADICTION");classified.add(row);
    }
    for(const row of rows("generation_progress")) {
      const run=String(row.run_id);if(!scope.runIds.includes(run)||row.error!==null)fail("INCOMPLETE");
      const binding=match("environment_bindings",{run_id:run});if(binding.environment_id!==scope.environmentId)fail("CONTRADICTION");
      const manifest=generationManifestSchema.parse(decode(row.manifest)),admissions=rows("generation_legs").filter(r=>r.run_id===run&&r.namespace!==null).sort((a,b)=>Number(a.namespace)-Number(b.namespace));
      const initialState=operationalStateSchema.parse(decode(match("runs",{id:run}).initial_state));
      rollingTimetableSchema.parse(decode(match("environment_timetables",{environment_id:scope.environmentId}).configuration));
      const expectedManifest={version:1,datasetId:scope.environmentId,referenceTime:environment.reference_time,seed:environment.seed,
        profile:"ltm-domestic-adults-v1",generator:"ltm-rolling-v1",fixture:initialState.versions.fixtureId,policy:"ltm-operations-v1",
        timetable:LTM_TIMETABLE_V1,timeZones:initialState.stations.map(station=>({station:station.code,timeZone:station.timeZone})),
        timeInterpretation:"unambiguous-origin-local-slots",horizonElapsedHours:48,legsPerLocalDay:12,
        adopted:initialState.flights.map(flight=>({key:scheduleKey(flight),id:flight.id,scheduledDeparture:flight.scheduledDeparture,departureLocalDate:flight.departureLocalDate}))};
      if(canonical(manifest)!==canonical(expectedManifest))fail("CONTRADICTION");
      // C is the independently enumerated retained admission count, never namespace MAX.
      const C=admissions.length;
      if(manifest.datasetId!==scope.environmentId || row.cursor!==C || row.next_namespace!==C+1
        || admissions.some((r,index)=>r.namespace!==index+1))fail("CONTRADICTION");classified.add(row);
    }
    for(const row of rows("generation_legs")) {
      const run=String(row.run_id);if(!scope.runIds.includes(run))fail("CONTRADICTION");const admission=decode(row.admission);
      const candidates=[...graphs].filter(([k])=>k===run||k.startsWith(run+":"));
      const flight=candidates.flatMap(([,g])=>g.flights.filter(f=>f.id===row.flight_id));
      if(flight.length!==1)fail("INCOMPLETE");
      const schedule=JSON.parse(String(row.schedule_key));if(schedule[0]!==scope.carrier||schedule[1]!==flight[0]!.flightNumber||schedule[2]!==flight[0]!.departureLocalDate||schedule[3]!==flight[0]!.departureStation)fail("CONTRADICTION");
      if(row.namespace===null) {if(admission.source!=="canonical"||admission.key!==row.schedule_key)fail("CONTRADICTION");}
      else if(!rows("generation_progress").some(r=>r.run_id===run) || admission.source!=="profile" || !admission.records || !Array.isArray(admission.work))fail("CONTRADICTION");
      classified.add(row);
    }
    for(const progress of rows("generation_progress")) {
      const run=String(progress.run_id),record=match("runs",{id:run});
      const baseline=operationalStateSchema.parse(decode(record.initial_state));
      const admissions=rows("generation_legs").filter(r=>r.run_id===run&&r.namespace!==null).sort((a,b)=>Number(a.namespace)-Number(b.namespace));
      const expectedBagRows=baseline.passengerLegs.map((leg,index)=>({id:leg.id,plate:baseline.bags.find(b=>b.passengerLegId===leg.id)?.licensePlate??String(9000000000+index+1),choice:null as unknown}));
      for(const bag of expectedBagRows)bag.choice={source:"canonical",licensePlate:bag.plate};
      const expectedReservations=[...baseline.reservations];
      for(const row of admissions) {
        const admission=decode(row.admission),flight=admission.records.flights[0];
        const slot=LTM_TIMETABLE_V1.find(s=>s.flightNumber===flight.flightNumber&&s.departureStation===flight.departureStation);
        if(!slot || scheduleKey(flight)!==row.schedule_key || admission.records.flights.length!==1 || flight.id!==row.flight_id)fail("CONTRADICTION");
        const generated=generateAdultLeg(baseline,{slot,date:flight.departureLocalDate,namespace:Number(row.namespace),seed:Number(environment.seed),datasetId:scope.environmentId});
        for(const field of ["records","choices","arrivals","baggage","bagAllocations"])
          if(canonical((generated as unknown as Record<string,unknown>)[field])!==canonical(admission[field]))fail("CONTRADICTION");
        for(const bag of generated.bagAllocations)expectedBagRows.push({id:bag.passengerLegId,plate:bag.licensePlate,choice:generated.baggage.find(b=>b.passengerLegId===bag.passengerLegId)??bag});
        expectedReservations.push(...generated.records.reservations);
        baseline.devices.push(...generated.records.devices);baseline.workstations.push(...generated.records.workstations);
      }
      if(rows("generation_baggage").filter(r=>r.run_id===run).length!==expectedBagRows.length
        || rows("generation_locators").filter(r=>r.run_id===run).length!==expectedReservations.length)fail("CONTRADICTION");
      for(const bag of expectedBagRows) {
        const row=mark("generation_baggage",{run_id:run,passenger_leg_id:bag.id});
        if(row.license_plate!==bag.plate || canonical(decode(row.choice))!==canonical(bag.choice))fail("CONTRADICTION");
      }
      for(const reservation of expectedReservations)mark("generation_locators",{run_id:run,locator:reservation.locator,reservation_id:reservation.id});
    }
    for(const row of rows("generation_work_execution")) {
      const run=match("runs",{id:row.run_id}),work=currentWork(run).find((w:any)=>w.id===row.work_id)
        ?? rows("historical_work").filter(r=>r.run_id===row.run_id&&r.work_id===row.work_id).map(r=>decode(r.record))[0];
      if(!work || row.interpretation!==JSON.stringify({operationId:work.operationId,workstationId:work.workstationId,attempt:work.attempt}))fail("CONTRADICTION");classified.add(row);
    }
    for(const row of rows("flight_movement_programs")) {
      const program=decode(row.program),run=String(row.run_id),graphsForRun=[...graphs].filter(([id])=>id===run||id.startsWith(run+":"));
      const flight=graphsForRun.flatMap(([,g])=>g.flights.filter(f=>f.id===row.flight_id));
      const milestones=["gate-departure","takeoff","landing","gate-arrival"];
      if(row.version!=="ltm-movement-v1"||program.version!==row.version||program.flightLegId!==row.flight_id||flight.length!==1
        ||program.scheduledDeparture!==flight[0]!.scheduledDeparture||program.scheduledArrival!==flight[0]!.scheduledArrival
        ||!Array.isArray(program.declarations)||program.declarations.length!==4
        ||new Set(program.declarations.map((d:any)=>d.workId)).size!==4||new Set(program.declarations.map((d:any)=>d.operationId)).size!==4
        ||milestones.some(m=>program.declarations.filter((d:any)=>d.milestone===m).length!==1))fail("CONTRADICTION");
      const work=[...currentWork(match("runs",{id:run})),...rows("historical_work").filter(r=>r.run_id===run).map(r=>decode(r.record))];
      for(const declaration of program.declarations)if(work.filter(w=>w.id===declaration.workId&&w.kind==="flight-movement"&&w.payload.flightLegId===row.flight_id&&w.payload.milestone===declaration.milestone).length!==1)fail("INCOMPLETE");classified.add(row);
    }
    const generatedWork=new Map<string,any>(),declaredMovements=new Map<string,any>(),dependencyWork=new Set<string>();
    for(const row of rows("generation_legs"))if(row.namespace!==null)for(const original of decode(row.admission).work) {
      const key=String(row.run_id)+":"+original.id;if(generatedWork.has(key))fail("CONTRADICTION");generatedWork.set(key,original);
    }
    for(const row of rows("flight_movement_programs")) {const program=decode(row.program);for(const original of program.declarations) {
      const key=String(row.run_id)+":"+original.workId;if(declaredMovements.has(key))fail("CONTRADICTION");declaredMovements.set(key,{...original,flightLegId:program.flightLegId});
    }}
    for(const row of rows("accepted_work_dependencies"))dependencyWork.add(String(row.run_id)+":"+row.work_id);
    const continuations=new Map<string,SoakSeedWorkOriginal>(),childIds=new Set<string>(),childOperations=new Set<string>();
    const operationCounts=new Map<string,number>();
    for(const run of scope.runIds)for(const item of [...currentWork(match("runs",{id:run})),...rows("historical_work").filter(row=>row.run_id===run).map(row=>decode(row.record))]) {
      if(!operationCounts.has(item.operationId)){const bytes=Buffer.byteLength(String(item.operationId))+64;if(decodedBytes+indexedBytes+bytes>limits.maxDecodedTotalBytes)fail("LIMIT");indexedBytes+=bytes;}
      operationCounts.set(item.operationId,(operationCounts.get(item.operationId)??0)+1);
    }
    for(const run of scope.runIds) {
      const initialState=operationalStateSchema.parse(decode(match("runs",{id:run}).initial_state));
      if(initialState.versions.programId!==scenarioProgram.programId)fail("UNKNOWN_AUTHORITY");
      const work=[...currentWork(match("runs",{id:run})),...rows("historical_work").filter(row=>row.run_id===run).map(row=>decode(row.record))];
      const boarding=new Map<string,any[]>();
      const key=(item:any)=>canonical([item.order,item.timeBasis,item.dueTime,item.payload]);
      for(const item of work)if(item.kind==="boarding") {const identity=key(item),group=boarding.get(identity);if(group)group.push(item);else boarding.set(identity,[item]);const bytes=Buffer.byteLength(identity)+64;if(decodedBytes+indexedBytes+bytes>limits.maxDecodedTotalBytes)fail("LIMIT");indexedBytes+=bytes;}
      for(const parent of work.filter(item=>item.kind==="boarding")) {
        const committed=(nativeByWork.get(run+":"+parent.id)??[]).filter(original=>nativeReceipt(original).command==="boardPassenger"&&nativeReceipt(original).outcome.status==="committed");
        if(!committed.length)continue;if(committed.length!==1||parent.status!=="done")fail("CONTRADICTION");
        const original=committed[0]!,receipt=nativeReceipt(original),envelope=commandEnvelopeSchema.parse(decode(original.envelope));
        if(envelope.command!=="boardPassenger"||envelope.payload.flightLegId!==parent.payload.flightLegId||envelope.workstationId!==parent.workstationId
          ||receipt.changes.updates.filter(update=>update.collection==="passengerLegs"&&update.entity.boarded&&update.entity.flightLegId===parent.payload.flightLegId).length!==1)fail("CONTRADICTION");
        const dueTime=new Date(Date.parse(receipt.simulationTime)+scenarioProgram.backgroundBoarding.cadenceSimulationSeconds*1000).toISOString();
        const children=(boarding.get(key({...parent,dueTime}))??[]).filter(child=>child.id!==parent.id);
        if(children.length!==1)fail(children.length?"CONTRADICTION":"INCOMPLETE");const child=children[0]!;
        const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
        if(!uuid.test(child.id)||!uuid.test(child.operationId)||child.id===parent.id||child.operationId===parent.operationId
          ||childIds.has(child.id)||childOperations.has(child.operationId)||operationCounts.get(child.operationId)!==1
          ||child.attempt===0&&child.workstationId!==parent.workstationId)fail("CONTRADICTION");
        childIds.add(child.id);childOperations.add(child.operationId);
        const identity=run+":"+child.id;if(continuations.has(identity))fail("CONTRADICTION");
        const lineage={runId:run,workId:child.id,operationId:child.operationId,kind:"boarding",dueTime,timeBasis:"simulation" as const,order:parent.order,payloadDigest:digest(parent.payload),workstationId:parent.workstationId};
        const bytes=Buffer.byteLength(canonical(lineage));if(decodedBytes+indexedBytes+bytes>limits.maxDecodedTotalBytes)fail("LIMIT");indexedBytes+=bytes;continuations.set(identity,lineage);
      }
    }
    const seedWork=new Map<string,SoakSeedWorkOriginal>();
    for(const original of plan.seedWork??[]) {
      const key=original.runId+":"+original.workId;if(seedWork.has(key)||!scope.runIds.includes(original.runId))fail("CONTRADICTION");seedWork.set(key,original);
    }
    const foundSeed=new Set<string>();
    for(const run of scope.runIds) {
      const work=[...currentWork(match("runs",{id:run})),...rows("historical_work").filter(r=>r.run_id===run).map(r=>decode(r.record))];
      const known=new Set<string>();
      for(const raw of work) {
        const item=archivedWorkSchema.parse(raw);
        const historical=rows("historical_work").find(r=>r.run_id===run&&r.work_id===item.id);
        if(historical){if(!["done","cancelled","failed"].includes(item.status)||item.status!=="done"&&!item.terminalReason)fail("INCOMPLETE");classified.add(historical);}
        if(known.has(item.id))fail("CONTRADICTION");known.add(item.id);
        const dependency=dependencyWork.has(run+":"+item.id);
        const admission=generatedWork.get(run+":"+item.id);
        const seed=seedWork.get(run+":"+item.id);
        const movement=declaredMovements.get(run+":"+item.id);
        const frozen=admission??seed??continuations.get(run+":"+item.id);
        if(!dependency) {
          if(!frozen&&movement) {
            if(item.kind!=="flight-movement"||item.payload.flightLegId!==movement.flightLegId||item.payload.milestone!==movement.milestone
              ||item.timeBasis!=="simulation"||item.workstationId!=="simulator"||item.attempt===0&&item.operationId!==movement.operationId)fail("CONTRADICTION");
          } else {
          if(!frozen)fail("INCOMPLETE");
          const workId=admission?frozen.id:frozen.workId;
          if(workId!==item.id||frozen.kind!==item.kind||frozen.dueTime!==item.dueTime||frozen.timeBasis!==item.timeBasis
            ||frozen.order!==item.order||(admission?digest(frozen.payload):frozen.payloadDigest)!==digest(item.payload)
            ||item.attempt===0&&frozen.operationId!==item.operationId
            ||item.kind!=="boarding"&&frozen.workstationId!==item.workstationId)fail("CONTRADICTION");
          if(seed)foundSeed.add(run+":"+item.id);
          }
        }
        const attempts=nativeByWork.get(run+":"+item.id)??[];
        if(item.status==="done"&&(item.terminalAt!==undefined||item.terminalReason!==undefined)
          ||item.status!=="cancelled"&&item.status!=="failed"&&(item.terminalAt!==undefined||item.terminalReason!==undefined))fail("CONTRADICTION");
        if(item.status==="cancelled") {
          const graph=historical?graphs.get(run+":"+historical.flight_id):undefined;
          const flight=graph?.flights.find(value=>value.id===historical?.flight_id);
          const clock=clockSchema.parse(decode(match("runs",{id:run}).clock));
          if(!flight?.actualDeparture||!["check-in","pass-output","bag-accept","boarding","gate-change"].includes(item.kind)
            ||item.terminalReason!=="ORIGIN_SERVICING_ENDED"||!item.terminalAt
            ||Date.parse(item.terminalAt)<Date.parse(flight.actualDeparture)||Date.parse(item.terminalAt)>Date.parse(clock.simulationTime)
            ||attempts.some(row=>nativeReceipt(row).outcome.status==="committed"))fail("CONTRADICTION");
        }
        if(item.status==="failed"&&!dependency)fail("INCOMPLETE");
        for(const row of attempts) {
          const original=nativeReceipt(row),envelope=decode(row.envelope),attempt=Number(String(row.actor_id).slice(`internal:${item.id}:`.length));
          const commands:Record<string,string[]>={"check-in":["assignSeat","checkIn"],"pass-output":["printDocument"],"bag-accept":["acceptBag"],boarding:["boardPassenger"],"gate-change":["changeGate"],"flight-movement":["observeFlightMovement"],print:["completePrintJob"],"bag-load":["observeBagLoaded"]};
          if(!Number.isSafeInteger(attempt)||attempt<0||attempt>item.attempt||!commands[item.kind]?.includes(original.command)
            ||envelope.payload.passengerLegId!==undefined&&item.payload.passengerLegId!==undefined&&envelope.payload.passengerLegId!==item.payload.passengerLegId
            ||envelope.payload.bagId!==undefined&&item.payload.bagId!==undefined&&envelope.payload.bagId!==item.payload.bagId)fail("CONTRADICTION");
        }
      }
    }
    if(foundSeed.size!==seedWork.size)fail("INCOMPLETE");
    if(seen.size!==originals.size)fail("INCOMPLETE");
    // No setup or effect assertion can hide a new row. Every retained authority row
    // must be covered by a specific original binding or an independently checked join.
    for(const records of tables.values())for(const row of records)if(!classified.has(row))fail("UNKNOWN_AUTHORITY");
    // Publish only after the complete schema, graph, original and row census succeeds.
    const manifests:SoakGenerationInventory["manifests"]=[],admitted:SoakGenerationInventory["admissions"]=[];
    let inventoryBytes=128;
    for(const progress of rows("generation_progress").toSorted((a,b)=>String(a.run_id).localeCompare(String(b.run_id)))) {
      const run=match("runs",{id:progress.run_id}),configuration=match("environment_timetables",{environment_id:scope.environmentId});
      const sourceRows=rows("generation_legs").filter(row=>row.run_id===progress.run_id&&row.namespace!==null).toSorted((a,b)=>Number(a.namespace)-Number(b.namespace));
      // Wire IDs hash raw UTF8; structured records use canonical sorted-key JSON.
      const runDigest=createHash("sha256").update(String(progress.run_id)).digest("hex");
      const manifest={runDigest,manifestDigest:digest(decode(progress.manifest)),configurationDigest:digest(decode(configuration.configuration)),initialStateDigest:digest(decode(run.initial_state)),admissionCount:sourceRows.length};
      const manifestBytes=Buffer.byteLength(canonical(manifest));if(inventoryBytes+manifestBytes>MAX_INVENTORY_BYTES)fail("LIMIT");inventoryBytes+=manifestBytes;manifests.push(manifest);
      const {admissionCount:_count,...lineage}=manifest;
      const prefix=createHash("sha256").update(canonical(lineage));
      for(const [index,row] of sourceRows.entries()) {
        // Bound each output row before constructing or retaining its projection.
        if(inventoryBytes+1024>MAX_INVENTORY_BYTES)fail("LIMIT");
        const key=JSON.parse(String(row.schedule_key)),admission=decode(row.admission),flight=admission.records.flights[0];
        const slot=LTM_TIMETABLE_V1.find(value=>value.flightNumber===flight.flightNumber&&value.departureStation===flight.departureStation);
        if(!slot||String(row.schedule_key)!==canonical(key))fail("CONTRADICTION");
        const original={runDigest,namespace:Number(row.namespace),generationCursor:index+1,scheduleKeyDigest:createHash("sha256").update(String(row.schedule_key)).digest("hex"),
          flightIdDigest:createHash("sha256").update(String(row.flight_id)).digest("hex"),originDate:String(flight.departureLocalDate),slotDigest:digest(slot),admissionDigest:digest(admission),workDigest:digest(admission.work)};
        prefix.update(canonical(original));const projection={...original,prefixDigest:prefix.copy().digest("hex")};
        const bytes=Buffer.byteLength(canonical(projection));if(bytes>1024)fail("LIMIT");inventoryBytes+=bytes;admitted.push(projection);
      }
    }
    const selectedRunDigest=createHash("sha256").update(environment.current_run_id).digest("hex");
    const selectedRun=match("runs",{id:environment.current_run_id}),clock=clockSchema.parse(decode(selectedRun.clock));
    const selectedClock={state:clock.state,speed:clock.speed,simulationTime:clock.simulationTime,journalCursor:Number(selectedRun.sequence)};
    const generationInventory={version:1 as const,selectedRunDigest,selectedClock,manifests,admissions:admitted,inventoryDigest:digest({version:1,selectedRunDigest,selectedClock,manifests,admissions:admitted})};
    const final=await sealedFile(input);if(canonical(initial)!==canonical(final))fail("UNSAFE_BACKUP");
    return {version:1,complete:true,databaseDigest:input.databaseDigest,scopeDigest:digest(scope),inventoryDigest:inventory.digest("hex"),examinedRows,
      duplicateEffects:0,invariantViolations:0,forbiddenEmployeeEffects:0,unsettledOriginals:0,unclassifiedRows:0,generationInventory};
  }finally {database.close();const final=await sealedFile(input);if(canonical(initial)!==canonical(final))fail("UNSAFE_BACKUP");}
}

if(process.argv[2]==="--ltm-soak-effects-worker") {
  let input="";
  try {
    for await(const chunk of process.stdin) {input+=String(chunk);if(Buffer.byteLength(input)>16777216)fail("INVALID_INPUT");}
    const result=await audit(checkedInput(JSON.parse(input)));process.stdout.write(JSON.stringify(result));
  }catch(error) {
    const message=error instanceof WorkAuditRefusal?`LTM_SOAK_EFFECT_AUDIT_${error.reason}`:(error as {errcode?:number})?.errcode===18?"LTM_SOAK_EFFECT_AUDIT_LIMIT":error instanceof Error&&errors.some(e=>error.message===`LTM_SOAK_EFFECT_AUDIT_${e}`)?error.message:"LTM_SOAK_EFFECT_AUDIT_INCOMPLETE";
    process.stdout.write(JSON.stringify({error:message}));process.exitCode=1;
  }
}
