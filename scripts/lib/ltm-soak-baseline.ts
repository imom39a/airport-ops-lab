import {openFormat7Audit,format7AuditPolicy} from './ltm-soak-format7.js';
import {openFormat6Audit,format6AuditPolicy} from './ltm-soak-format6.js';
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {constants,createReadStream} from "node:fs";
import {lstat,open,realpath} from "node:fs/promises";
import {dirname,isAbsolute} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {DatabaseSync,type SQLOutputValue} from "node:sqlite";
import {environmentSelectionSchema,archivedWorkSchema} from "@airline/contracts";
import {FORMAT5_AUDIT_POLICY,LTM_SOAK_EFFECT_AUDIT_LIMITS,verifySoakEffects,type SoakEffectAuditInput,type SoakPlannedOriginal} from "./ltm-soak-effects.js";

import {openFormat5Audit} from "./ltm-soak-format5.js";
import {independentWorkProjection} from "./ltm-soak-work-projection.js";

export interface LtmSoakBaselineInput {
  physicalFormat?:2|4|5|6|7;
  databasePath:string;databaseDigest:string;manifestJson:string;provisioning:Record<string,unknown>;
  accounts:{actorId:string;userId?:string;username:string;role:SoakEffectAuditInput["scope"]["actors"][number]["role"];participation?:"facilitator"|"airport-agent"|"observer"}[];
  selected:unknown;plannedOriginals:SoakPlannedOriginal[];
}
const MAX_OUTPUT=16*1024*1024,limits=LTM_SOAK_EFFECT_AUDIT_LIMITS;
type Row=Record<string,SQLOutputValue>;
function fail(kind="CONTRADICTION"):never {throw Error("LTM_SOAK_BASELINE_"+kind);}
function canonical(value:unknown):string {
  if(value===null||typeof value!=="object")return JSON.stringify(value);
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+canonical((value as Record<string,unknown>)[key])).join(",")+"}";
}
function digest(value:unknown){return createHash("sha256").update(canonical(value)).digest("hex");}
function boundedJson(value:unknown) {
  let bytes=0,nodes=0;const seen=new Set<object>();
  function visit(item:unknown,depth:number) {
    if(++nodes>2000000||depth>32)fail("LIMIT");
    if(typeof item==="string")bytes+=Buffer.byteLength(item)+2;
    else if(item===null||typeof item==="boolean"||typeof item==="number"&&Number.isFinite(item))bytes+=32;
    else if(typeof item==="object"&&item) {
      if(seen.has(item)||!Array.isArray(item)&&Object.getPrototypeOf(item)!==Object.prototype)fail("INVALID_INPUT");seen.add(item);
      for(const key of Object.keys(item)){const descriptor=Object.getOwnPropertyDescriptor(item,key)!;if(!("value" in descriptor))fail("INVALID_INPUT");if(descriptor.value===undefined&&!Array.isArray(item))continue;bytes+=Buffer.byteLength(key)+4;visit(descriptor.value,depth+1);}seen.delete(item);
    }else fail("INVALID_INPUT");
    if(bytes>MAX_OUTPUT)fail("LIMIT");
  }
  visit(value,0);const text=JSON.stringify(value);if(Buffer.byteLength(text)>MAX_OUTPUT)fail("LIMIT");return text;
}

/** Freeze only a sealed prequiet COPY. Actual semantic qualification stays with the independent auditor. */
export async function freezeLtmSoakBaseline(input:LtmSoakBaselineInput):Promise<SoakEffectAuditInput> {
  const serialized=boundedJson(input);
  const frozen=await new Promise<SoakEffectAuditInput>((resolve,reject)=>{
    const child=spawn(process.execPath,["--import","tsx",fileURLToPath(import.meta.url),"--ltm-soak-baseline-worker"],{stdio:["pipe","pipe","ignore"]});
    let bytes=0,output="",expired=false;
    const timer=setTimeout(()=>{expired=true;child.kill("SIGKILL");},limits.maxDurationMs);
    child.stdout.on("data",chunk=>{bytes+=chunk.length;if(bytes>MAX_OUTPUT){expired=true;child.kill("SIGKILL");}else output+=String(chunk);});
    child.stdin.on("error",()=>{});
    child.on("error",()=>{clearTimeout(timer);reject(Error("LTM_SOAK_BASELINE_UNAVAILABLE"));});
    child.on("close",code=>{clearTimeout(timer);if(expired||code!==0){reject(Error("LTM_SOAK_BASELINE_INCOMPLETE"));return;}try{resolve(JSON.parse(output));}catch{reject(Error("LTM_SOAK_BASELINE_INCOMPLETE"));}});
    child.stdin.end(serialized);
  });
  // A trusted setup snapshot never replaces independent original/effect joins.
  try {await verifySoakEffects(frozen);}catch{fail("INCOMPLETE");}
  return frozen;
}

async function seal(input:LtmSoakBaselineInput) {
  const path=input.databasePath,uid=process.getuid?.();
  if(typeof path!=="string"||!isAbsolute(path)||!/^[a-f0-9]{64}$/.test(input.databaseDigest)||await realpath(path)!==path)fail("UNSAFE_COPY");
  const file=await lstat(path),parent=await lstat(dirname(path));
  if(!file.isFile()||file.nlink!==1||(file.mode&0o777)!==0o600||!parent.isDirectory()||(parent.mode&0o777)!==0o700||uid===undefined||file.uid!==uid||parent.uid!==uid)fail("UNSAFE_COPY");
  if(file.size<512||file.size>limits.maxDatabaseBytes)fail("LIMIT");
  for(const suffix of ["-wal","-shm","-journal"])try{await lstat(path+suffix);fail("UNSAFE_COPY");}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const header=Buffer.alloc(100);if((await handle.read(header,0,100,0)).bytesRead!==100)fail("UNSAFE_COPY");
    const page=header.readUInt16BE(16)===1?65536:header.readUInt16BE(16);
    if(header.subarray(0,16).toString("binary")!=="SQLite format 3\0"||header[18]!==1||header[19]!==1||page<512||(page&(page-1))!==0||header.readUInt32BE(28)*page!==file.size||header.readUInt32BE(24)!==header.readUInt32BE(92))fail("UNSAFE_COPY");
    const hash=createHash("sha256");for await(const chunk of createReadStream(path,{fd:handle.fd,autoClose:false,start:0,highWaterMark:65536}))hash.update(chunk);
    if(hash.digest("hex")!==input.databaseDigest)fail("UNSAFE_COPY");
    const after=await handle.stat();if(after.ino!==file.ino||after.dev!==file.dev||after.size!==file.size||after.ctimeMs!==file.ctimeMs||after.mtimeMs!==file.mtimeMs)fail("UNSAFE_COPY");
    return {ino:file.ino,dev:file.dev,size:file.size,ctimeMs:file.ctimeMs,mtimeMs:file.mtimeMs};
  }finally{await handle.close();}
}
const intrinsic=new Set(`run_payloads run_work run_work_order run_work_values accepted_work_dependencies historical_work generation_legs generation_progress generation_work_execution generation_locators generation_baggage flight_movement_programs run_scopes scanner_issuances seat_occupancy receipts journal customer_edit_receipts customer_contributions scanner_attempts agent_tasks agent_actions agent_proposals agent_plans agent_decisions agent_reviews agent_artifacts agent_activity agent_attempts agent_outbox agent_requests administration_workflows administration_plan_requests flight_archives archived_entities archived_typed_entities`.split(" "));
async function build(input:LtmSoakBaselineInput):Promise<SoakEffectAuditInput> {
  const initial=await seal(input),selection=environmentSelectionSchema.parse(input.selected);
  if(!Array.isArray(input.accounts)||input.accounts.length!==5||!Array.isArray(input.plannedOriginals)||typeof input.manifestJson!=="string"||Buffer.byteLength(input.manifestJson)>1048576)fail("INVALID_INPUT");
  const manifest=JSON.parse(input.manifestJson),provisioning=input.provisioning;
  if(manifest.version!==1||manifest.carrier!=="LTM"||manifest.profile!=="ltm-domestic-adults-v1"||provisioning.status!=="complete"||provisioning.key!==manifest.key||!Array.isArray(manifest.employees)||manifest.employees.length!==5)fail();
  const declared=(provisioning.workspaces as Record<string,{workspaceId:string;environmentId:string}>).operations;
  if(declared.workspaceId!==selection.workspaceId||declared.environmentId!==selection.environmentId)fail();
  if(input.physicalFormat!==undefined&&![2,4,5,6,7].includes(input.physicalFormat))fail("INVALID_INPUT");
  const format5=input.physicalFormat===5,format6=input.physicalFormat===6,format7=input.physicalFormat===7,splitLedger=format6||format7,ledger=format5||splitLedger;
  const opened=format7?openFormat7Audit(input.databasePath,limits,format7AuditPolicy(FORMAT5_AUDIT_POLICY),{sqlLength:1048576,column:256,compoundSelect:16}):format6?openFormat6Audit(input.databasePath,limits,format6AuditPolicy(FORMAT5_AUDIT_POLICY),{sqlLength:1048576,column:256,compoundSelect:16}):format5?openFormat5Audit(input.databasePath,limits,FORMAT5_AUDIT_POLICY,{sqlLength:1048576,column:256,compoundSelect:16}):undefined;
  const database=opened?.database??new DatabaseSync(pathToFileURL(input.databasePath).href+"?immutable=1&mode=ro",{readOnly:true,timeout:0,allowExtension:false,defensive:true,enableDoubleQuotedStringLiterals:false,limits:{length:limits.maxDecodedRecordBytes+65536,sqlLength:1048576,column:256,exprDepth:64,attach:0,variableNumber:32,triggerDepth:0}});
  try {
    if(!ledger)database.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF");
    const tables=new Map<string,Row[]>(),identities=new WeakMap<Row,number>();let rowsRead=0,decoded=opened?.catalogueBytes??0;
    if(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND length(CAST(name AS BLOB))>128 LIMIT 1").get())fail("LIMIT");
    const names=database.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name LIMIT ?").all(limits.maxTables+1);
    if(names.length>limits.maxTables)fail("LIMIT");
    for(const {name} of names) {
      if(typeof name!=="string"||!/^[a-z_]+$/.test(name))fail();
      const info=ledger?database.prepare(`PRAGMA table_xinfo("${name}")`).all():database.prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid LIMIT 257").all(name);
      if(info.some(row=>typeof row.name!=="string"||Buffer.byteLength(row.name)>128))fail("LIMIT");
      const columns=info.map(row=>String(row.name));
      if(!columns.length||columns.length>256||columns.some(column=>!/^[A-Za-z_][A-Za-z0-9_]*$/.test(column)))fail("LIMIT");
      const quoted='"'+name+'"',count=Number(database.prepare(`SELECT COUNT(*) AS n FROM ${quoted}`).get()!.n);
      if(!Number.isSafeInteger(count)||count>limits.maxRowsPerTable||rowsRead+count>limits.maxTotalRows)fail("LIMIT");
      const projection=columns.map((column,index)=>`coalesce(length(CAST("${column}" AS BLOB)),0) AS b${index}`).join(",");
      const page=database.prepare(`SELECT rowid AS rid,${projection} FROM ${quoted} WHERE (? IS NULL OR rowid>?) ORDER BY rowid LIMIT 1`);
      const record=database.prepare(`SELECT * FROM ${quoted} WHERE rowid=?`),records:Row[]=[];let cursor:number|null=null;
      for(;;) {
        const next:Row|undefined=page.get(cursor,cursor);if(!next)break;
        const rid:number=Number(next.rid),cells=columns.map((_,index)=>Number(next['b'+index]));
        const allocation=cells.reduce((sum,value)=>sum+value,0)+columns.reduce((sum,key)=>sum+Buffer.byteLength(key)+32,2);
        if(!Number.isSafeInteger(rid)||cursor!==null&&rid<=cursor||cells.some(value=>!Number.isSafeInteger(value)||value>limits.maxCellBytes)||allocation>limits.maxDecodedRecordBytes||decoded+allocation>limits.maxDecodedTotalBytes)fail("LIMIT");
        const row=record.get(rid)!;decoded+=allocation;identities.set(row,rid);records.push(row);rowsRead++;cursor=rid;
      }
      if(records.length!==count)fail();tables.set(name,records);
    }
    function rows(name:string){const records=tables.get(name);if(!records)fail();return records;}
    function one(name:string,values:Record<string,unknown>){const found=rows(name).filter(row=>Object.entries(values).every(([key,value])=>row[key]===value));if(found.length!==1)fail();return found[0]!;}
    const versions=rows('metadata').filter(row=>row.key==='schema');
    if(versions.length!==1||(ledger?versions[0]!.value!==String(input.physicalFormat):versions[0]!.value!=='2'&&versions[0]!.value!=='4')||(input.physicalFormat!==undefined&&String(input.physicalFormat)!==versions[0]!.value))fail();
    if(versions[0]!.value==='4'){
      for(const payload of rows('run_payloads')){if(typeof payload.run_id!=='string'||!['state','initial','pending'].includes(String(payload.kind))||typeof payload.value!=='string')fail();one('runs',{id:payload.run_id});}
      for(const run of rows('runs')){
        if(rows('run_payloads').filter(row=>row.run_id===run.id).length!==3)fail();
        decoded+=192;if(decoded>limits.maxDecodedTotalBytes)fail('LIMIT');
        run.state=one('run_payloads',{run_id:run.id,kind:'state'}).value;
        run.initial_state=one('run_payloads',{run_id:run.id,kind:'initial'}).value;
        run.pending=one('run_payloads',{run_id:run.id,kind:'pending'}).value;
      }
    }
    const parsed=new Map<string,unknown>();
    function parse(value:SQLOutputValue):any {
      if(typeof value!=="string")fail();if(parsed.has(value))return parsed.get(value);
      const bytes=Buffer.byteLength(value);if(bytes>limits.maxDecodedRecordBytes||decoded+bytes>limits.maxDecodedTotalBytes)fail("LIMIT");decoded+=bytes;
      let depth=0,inString=false,escape=false;for(const character of value){if(inString){if(escape)escape=false;else if(character==="\\")escape=true;else if(character==='"')inString=false;}else if(character==='"')inString=true;else if(character==="{"||character==="["){if(++depth>64)fail("LIMIT");}else if(character==="}"||character==="]")depth--;}
      const result=JSON.parse(value);parsed.set(value,result);return result;
    }
    const normalizedWork=new Map<string,unknown[]>();
    if(ledger){
      const reserve=(bytes:number)=>{decoded+=bytes;if(decoded>limits.maxDecodedTotalBytes)fail("LIMIT");};
      for(const payload of rows("run_payloads")){if(typeof payload.run_id!=="string"||!["state","initial"].includes(String(payload.kind))||typeof payload.value!=="string")fail();one("runs",{id:payload.run_id});}
      const grouped=new Map<string,Row[]>();
      let workRows:Row[];
      if(splitLedger){
        const values=new Map<unknown,Row>(),seen=new Set<unknown>();
        for(const value of rows('run_work_values')){if(values.has(value.occurrence))fail();values.set(value.occurrence,value);decoded+=64;if(decoded>limits.maxDecodedTotalBytes)fail('LIMIT');}
        workRows=rows('run_work_order').map((order):Row=>{
          const value=values.get(order.occurrence);if(order.encoded_input!==null||!value||value.run_id!==order.run_id||seen.has(order.occurrence))fail();seen.add(order.occurrence);
          decoded+=192;if(decoded>limits.maxDecodedTotalBytes)fail('LIMIT');return {...value,ordinal:order.ordinal};
        });
        if(workRows.length!==values.size)fail();
      }else workRows=rows('run_work');
      for(const row of workRows){
        if(typeof row.run_id!=="string"||typeof row.ordinal!=="number"||!Number.isSafeInteger(row.ordinal)||row.ordinal<0||typeof row.value!=="string")fail();
        one("runs",{id:row.run_id});const value=parse(row.value);
        const valid=splitLedger?database.prepare('SELECT json_valid(value) AS valid FROM run_work_values WHERE occurrence=?').get(row.occurrence!)!.valid:database.prepare('SELECT json_valid(value) AS valid FROM run_work WHERE rowid=?').get(identities.get(row)!)!.valid;
        const expected=independentWorkProjection(row.value,value,valid,reserve);
        for(const [key,value]of Object.entries(expected))if(row[key]!==value)fail();
        let group=grouped.get(row.run_id);if(!group){reserve(Buffer.byteLength(row.run_id)+64);group=[];grouped.set(row.run_id,group);}reserve(32);group.push(row);
      }
      for(const run of rows("runs")){
        if(rows("run_payloads").filter(row=>row.run_id===run.id).length!==2||typeof run.work_count!=="number"||!Number.isSafeInteger(run.work_count)||run.work_count<0)fail();
        reserve(256+Buffer.byteLength(String(run.id)));run.state=one("run_payloads",{run_id:run.id,kind:"state"}).value;run.initial_state=one("run_payloads",{run_id:run.id,kind:"initial"}).value;
        const records=grouped.get(String(run.id))??[];records.sort((a,b)=>Number(a.ordinal)-Number(b.ordinal));if(records.length!==run.work_count)fail();
        const work:unknown[]=[];for(let ordinal=0;ordinal<records.length;ordinal++){if(records[ordinal]!.ordinal!==ordinal)fail();reserve(32);work.push(parse(records[ordinal]!.value));}normalizedWork.set(String(run.id),work);
      }
    }
    if(database.prepare("PRAGMA integrity_check(1)").get()?.integrity_check!=="ok"||database.prepare("PRAGMA foreign_key_check").get())fail();
    const sourceProvision=one("ltm_provisioning",{key:manifest.key});
    if(sourceProvision.digest!==provisioning.digest||createHash("sha256").update(String(sourceProvision.manifest)).digest("hex")!==provisioning.digest||canonical(parse(sourceProvision.manifest))!==canonical(manifest)||canonical(parse(sourceProvision.result))!==canonical(provisioning))fail();
    const environment=one("synthetic_environments",{id:selection.environmentId});
    if(environment.tenant_id!==provisioning.tenantId||environment.workspace_id!==selection.workspaceId||environment.current_run_id!==selection.runId||environment.generation!==selection.bindingGeneration||environment.carrier!=="LTM")fail();
    one("environment_bindings",{environment_id:selection.environmentId,generation:selection.bindingGeneration,run_id:selection.runId});
    const actors:SoakEffectAuditInput["scope"]["actors"]=[],knownAccounts=new Set(input.accounts.map(account=>account.actorId));
    if(knownAccounts.size!==5||rows("product_actor_directory").length!==5||rows("product_actor_directory").some(row=>!knownAccounts.has(String(row.actor_id))))fail();
    const roleCounts=new Map<string,number>();
    for(const account of input.accounts) {
      roleCounts.set(account.role,(roleCounts.get(account.role)??0)+1);
      const employee=manifest.employees.filter((value:{actorId:string})=>value.actorId===account.actorId);if(employee.length!==1||employee[0].username!==account.username)fail();
      const directory=one("product_actor_directory",{actor_id:account.actorId});
      if(directory.enabled!==1||directory.authorization_revision!==employee[0].expectedRevision||account.userId!==undefined&&directory.user_id!==account.userId
        ||one("product_auth_user",{id:directory.user_id}).username!==account.username)fail();
      const membership=one("tenant_memberships",{tenant_id:provisioning.tenantId,actor_id:account.actorId});
      if(membership.revoked!==0||membership.role!==employee[0].tenantRole)fail();
      if(account.role==="administrator") {
        if(employee[0].tenantRole!=="tenant-admin"||employee[0].workspaces.length!==0||account.participation!==undefined
          ||rows("workspace_grants").some(row=>row.actor_id===account.actorId)
          ||rows("environment_participations").some(row=>row.actor_id===account.actorId)
          ||rows("deployment_operators").some(row=>row.actor_id===account.actorId&&row.revoked===0))fail();
        continue;
      }
      const assignment=employee[0].workspaces.filter((value:{environment:string})=>value.environment==="operations");
      if(employee[0].tenantRole!=="member"||assignment.length!==1||assignment[0].role!==account.role||assignment[0].participation!==account.participation)fail();
      const grant=one("workspace_grants",{workspace_id:selection.workspaceId,actor_id:account.actorId});if(grant.role!==account.role||grant.revoked!==0)fail();
      const participation=one("environment_participations",{environment_id:selection.environmentId,actor_id:account.actorId});
      if(participation.role!==account.participation||participation.revoked!==0)fail();
      if(account.role===selection.role&&selection.role==="facilitator"&&participation.version!==selection.participationVersion)fail();
      actors.push({actorId:account.actorId,role:account.role,participation:account.participation});
    }
    if(actors.length!==4||roleCounts.get("administrator")!==1||roleCounts.get("facilitator")!==1||roleCounts.get("airport-agent")!==2||roleCounts.get("observer")!==1)fail();
    const runIds=rows("runs").map(row=>String(row.id));if(!runIds.includes(selection.runId)||runIds.length>limits.maxRunIds)fail();
    for(const run of runIds)one("run_scopes",{run_id:run,tenant_id:provisioning.tenantId,workspace_id:selection.workspaceId});
    const result:SoakEffectAuditInput={...(input.physicalFormat!==undefined?{physicalFormat:input.physicalFormat}:{}),databasePath:input.databasePath,databaseDigest:input.databaseDigest,scope:{tenantId:String(provisioning.tenantId),workspaceId:selection.workspaceId,environmentId:selection.environmentId,runIds,provisioningKey:manifest.key,provisioningDigest:String(provisioning.digest),carrier:"LTM",actors},plannedEffects:{version:1,originals:input.plannedOriginals,setup:[],seedWork:[]},limits:{...limits}};
    const declaredOriginals=new Set(input.plannedOriginals.map(original=>original.domain+":"+original.actorId+":"+original.operationId));
    for(const row of rows("receipts"))if(!String(row.actor_id).startsWith("internal:")&&!declaredOriginals.has("native:"+row.actor_id+":"+row.operation_id))fail("UNPLANNED_ORIGINAL");
    for(const [table,domain,identity] of [["customer_edit_receipts","fields","request_id"],["agent_actions","agent","operation_id"],["scanner_attempts","scanner","scan_id"]])for(const row of rows(table))if(!declaredOriginals.has(domain+":"+row.actor_id+":"+row[identity!]))fail("UNPLANNED_ORIGINAL");
    const generated=new Set<string>();
    function retain(set:Set<string>,identity:string){if(set.has(identity))return;const bytes=Buffer.byteLength(identity)+64;if(decoded+bytes>limits.maxDecodedTotalBytes)fail("LIMIT");decoded+=bytes;set.add(identity);}
    for(const row of rows("generation_legs"))if(row.namespace!==null)for(const work of parse(row.admission).work)retain(generated,String(row.run_id)+":"+work.id);
    for(const row of rows("flight_movement_programs"))for(const work of parse(row.program).declarations)retain(generated,String(row.run_id)+":"+work.workId);
    const dependencies=new Set<string>();for(const row of rows("accepted_work_dependencies"))retain(dependencies,String(row.run_id)+":"+row.work_id);
    for(const run of rows("runs"))for(const raw of [...(ledger?normalizedWork.get(String(run.id))!:parse(run.pending)),...rows("historical_work").filter(row=>row.run_id===run.id).map(row=>parse(row.record))]) {
      const work=archivedWorkSchema.parse(raw),identity=String(run.id)+":"+work.id;if(generated.has(identity)||dependencies.has(identity))continue;
      result.plannedEffects.seedWork!.push({runId:String(run.id),workId:work.id,operationId:work.operationId,kind:work.kind,dueTime:work.dueTime,timeBasis:work.timeBasis,order:work.order,payloadDigest:digest(work.payload),workstationId:work.workstationId});
    }
    const accountAudits=rows("product_account_audit"),authorizationAudits=rows("agent_authorization_audit"),fieldAudits=rows("customer_schema_audit");
    for(const [name,records] of tables)for(const row of records) {
      if(intrinsic.has(name)||splitLedger&&name==="sqlite_sequence"&&row.name==="run_work_values")continue; // Independently censused mutable allocation bookkeeping, not a frozen setup effect.
      let domain:SoakEffectAuditInput["plannedEffects"]["setup"][number]["domain"]="provisioning",originalId=manifest.key;
      const key={rowid:identities.get(row)!};let columns:string[]|undefined,nativeRecordDigest:string|undefined;
      if(name==="runs")columns=["id","initial_state","preset","kind","created"];
      else if(name.startsWith("product_")||name.startsWith("deployment_operator")) {
        domain="identity";const actor=row.actor_id??rows("product_actor_directory").find(value=>value.user_id===(row.user_id??row.id))?.actor_id;
        const original=accountAudits.filter(value=>value.subject_actor_id===actor).toSorted((a,b)=>Number(a.created)-Number(b.created)||String(a.id).localeCompare(String(b.id)))[0];
        originalId=["product_account_audit","product_auth_session","product_auth_rate_limit"].includes(name)?String(row.id):String(original?.id??"");if(!originalId)fail();
      }else if(name.startsWith("agent_")&&name!=="agent_profile_authority_epochs") {
        domain="authorization";const original=name==="agent_authorization_audit"?row:authorizationAudits.filter(value=>value.subject_id===(row.result_id??row.actor_id??row.id)&&(row.target===undefined||value.target===row.target)).toSorted((a,b)=>Number(b.created)-Number(a.created)||String(b.id).localeCompare(String(a.id)))[0];if(!original)fail();originalId=String(original.id);
      }else if(name.startsWith("customer_")) {domain="fields";const original=name==="customer_schema_audit"?row:fieldAudits.filter(value=>value.tenant_id===row.tenant_id).toSorted((a,b)=>Number(a.created)-Number(b.created)||String(a.id).localeCompare(String(b.id)))[0];if(!original)fail();originalId=String(original.id);}
      else if(name.startsWith("scanner_")){domain="scanner";originalId=String(row.id??row.arm_id??row.scan_id);}
      else if(name==="workstations"){domain="native";originalId=String(row.id);if(!actors.some(actor=>actor.actorId===row.actor_id))fail();const native=parse(one("runs",{id:row.run_id}).state).workstations.filter((value:{id:string})=>value.id===row.id);if(native.length!==1)fail();nativeRecordDigest=digest(native[0]);}
      const record=columns?Object.fromEntries(columns.map(column=>[column,row[column]])):row;
      const binding={domain,originalId,table:name,key:name==="runs"?{id:String(row.id)}:key,recordDigest:digest(record),...(columns?{columns}:{}),...(nativeRecordDigest?{nativeRecordDigest}:{})};
      result.plannedEffects.setup.push(binding);
    }
    boundedJson(result);return result;
  }finally {database.close();if(canonical(initial)!==canonical(await seal(input)))fail("UNSAFE_COPY");}
}
if(process.argv[2]==="--ltm-soak-baseline-worker") {
  let input="",bytes=0;try{for await(const chunk of process.stdin){bytes+=chunk.length;if(bytes>MAX_OUTPUT)fail("LIMIT");input+=String(chunk);}process.stdout.write(boundedJson(await build(JSON.parse(input))));}catch{process.exitCode=1;}
}
