import {DatabaseSync,constants as C,type StatementSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export type WorkAuditPolicy={associations:Record<string,string>;structural:Record<string,string>;columns:Record<string,string[]>;autoindexes:Array<{name:string;table:string}>};
export type WorkAuditLimits={maxCellBytes:number;maxDecodedRecordBytes:number;maxDecodedTotalBytes:number};
export interface AuditDatabase {prepare(sql:string):StatementSync;exec(sql:string):void;close():void}
const parse=JSON.parse,keys=Object.keys,own=Object.getOwnPropertyDescriptor,finite=Number.isFinite,same=Object.is;
const create=Object.create,prototype=Object.getPrototypeOf,syntaxPrototype=SyntaxError.prototype;
interface NumericNode {value:unknown;next:NumericNode|null}
export class WorkAuditRefusal extends Error {constructor(readonly reason:'UNKNOWN_AUTHORITY'|'LIMIT'|'INCOMPLETE',readonly stage:string,readonly physicalFormat:5|6|7=5){super(`Unsupported format${physicalFormat} sealed audit.`);}}
// Historical expected5 callers retain the same constructor/instanceof boundary.
export {WorkAuditRefusal as Format5AuditRefusal};

// Independent verifier implementation, not the production registry/WorkLedger.
function numericSafety(raw:unknown):number {
 if(typeof raw!=='string')return 0;
 let root:unknown;
 try{root=parse(raw);}catch(error){if(error!==null&&typeof error==='object'&&prototype(error)===syntaxPrototype)return 0;throw error;}
 const first=create(null);first.value=root;first.next=null;
 let next:NumericNode|null=first;
 let count=0;
 while(next){
  if(++count>1_000_000)return 0;
  const value=next.value;next=next.next;
  if(typeof value==='number'&&(!finite(value)||same(value,-0)))return 0;
  if(value!==null&&typeof value==='object'){
   const names=keys(value);
   for(let i=0;i<names.length;i++){
    const slot=own(value,names[i]!);if(!slot||!own(slot,'value'))return 0;
    const node=create(null);node.value=slot.value;node.next=next;next=node;
   }
  }
 }
 return 1;
}
const Q={queryOnly:'PRAGMA query_only=ON',busy:'PRAGMA busy_timeout=0',trust:'PRAGMA trusted_schema',count:'SELECT count(*) AS n FROM main.sqlite_schema',lengths:'SELECT type,name,length(CAST(name AS BLOB)) AS name_bytes,length(CAST(tbl_name AS BLOB)) AS table_bytes,length(CAST(sql AS BLOB)) AS sql_bytes FROM main.sqlite_schema',catalogue:'SELECT type,name,tbl_name,sql FROM main.sqlite_schema ORDER BY type,name'};
const parseFunctions=new Set(['json_valid','json_type','instr','length','replace','json_extract','strftime','julianday','glob','ltm_work_roundtrip_safe','count']);
const postFunctions=new Set(['coalesce','typeof','min','max','sum']);
const parseColumns=new Set(['run_id','ordinal','value','roundtrip_safe','fast_shape','work_id','status','time_basis','due_time','retry_at','work_order']);

/** Explicit expected5/6/7 catalogue owner. Legacy OFF refusals never retry here.
 * File ownership/header/digest/immutable-copy checks belong to the calling owner. */
export function openWorkAuditCatalogue(path:string,limits:WorkAuditLimits,policy:WorkAuditPolicy,nativeLimits:Readonly<{sqlLength:number;column:number;compoundSelect?:number}>,format:5|6|7):{database:AuditDatabase;catalogueBytes:number} {
 const db=new DatabaseSync(pathToFileURL(path).href+'?immutable=1&mode=ro',{readOnly:true,timeout:0,allowExtension:false,defensive:true,enableDoubleQuotedStringLiterals:false,limits:{length:Math.min(2147483647,Math.max(65536,limits.maxDecodedRecordBytes+65536)),...nativeLimits,exprDepth:64,attach:0,variableNumber:32,triggerDepth:0}});
 let admitted=false,setup:string|undefined,preCallbacks=0,stage='authorizer';
 let lastDenied:Readonly<{action:number;p1:string|null;p2:string|null;database:string|null;context:string|null}>|undefined;
 const refuse=(reason:'UNKNOWN_AUTHORITY'|'LIMIT'|'INCOMPLETE'='UNKNOWN_AUTHORITY'):never=>{throw new WorkAuditRefusal(reason,stage,format);};
 try{
  // No caller SQL/scalar registration precedes this deny-by-default boundary.
  db.setAuthorizer((action,p1,p2,database,context)=>{
   if(context!==null&&!((format===6||format===7)&&admitted&&context==='run_work_read'))return C.SQLITE_DENY;
   if(action===C.SQLITE_SELECT&&p1===null&&p2===null&&database===null)return C.SQLITE_OK;
   if(action===C.SQLITE_READ&&(database==='main'||database===null)){
    if((p1==='sqlite_master'||p1==='sqlite_schema')&&['type','name','tbl_name','rootpage','sql','ROWID','rowid',''].includes(p2!))return C.SQLITE_OK;
    if(format===5&&p1==='run_work'&&parseColumns.has(p2!))return C.SQLITE_OK;
    if((format===6||format===7)&&(p1==='run_work_values'||p1==='run_work_order')&&(parseColumns.has(p2!)||['occurrence','encoded_input'].includes(p2!)))return C.SQLITE_OK;
    if(admitted&&p1!==null&&p2!==null&&own(policy.columns,p1)&&(p2===''||p2==='ROWID'||p2==='rowid'||policy.columns[p1]!.includes(p2)))return C.SQLITE_OK;
   }
   if(action===C.SQLITE_FUNCTION&&p1===null&&(database==='main'||database===null)&&p2!==null&&(parseFunctions.has(p2)||(format===7&&p2==='typeof')||(admitted&&postFunctions.has(p2))))return C.SQLITE_OK;
   if(action===C.SQLITE_PRAGMA&&database===null){
    if(setup==='queryOnly'&&p1==='query_only'&&p2==='ON'||setup==='busy'&&p1==='busy_timeout'&&p2==='0'||setup==='trust'&&p1==='trusted_schema'&&p2===null)return C.SQLITE_OK;
    if(admitted&&((p1==='table_info'||p1==='table_xinfo'||p1==='index_list'||p1==='foreign_key_list')&&p2!==null&&own(policy.columns,p2)))return C.SQLITE_OK;
    if(admitted&&(p1==='integrity_check'&&(p2===null||p2==='1')||p1==='foreign_key_check'&&p2===null))return C.SQLITE_OK;
   }
   lastDenied={action,p1,p2,database,context};return C.SQLITE_DENY;
  });
  stage='independent-scalar';
  db.function('ltm_work_roundtrip_safe',{deterministic:true},value=>{if(!admitted){preCallbacks++;refuse();}return numericSafety(value);});
  // Only these literal statements can cross the preadmission parse-overlap fence.
  const before=new Set(Object.values(Q));
  function initial(sql:string,kind:'exec'|'get'|'all'){
   if(!before.has(sql)||admitted)refuse();
   if(kind==='exec'){db.exec(sql);return undefined;}
   const statement=db.prepare(sql);return kind==='get'?statement.get():statement.all();
  }
  stage='fixed-setup';setup='queryOnly';initial(Q.queryOnly,'exec');setup='busy';initial(Q.busy,'exec');setup='trust';
  const readInitial=(sql:string)=>{if(!before.has(sql)||admitted)refuse();return db.prepare(sql);};
  const trust=readInitial(Q.trust).get();if(trust?.trusted_schema!==1)refuse();setup=undefined;
  stage='catalogue-count';
  const expectedCount=Object.keys(policy.structural).length+policy.autoindexes.length;
  const count=readInitial(Q.count).get();if(count?.n!==expectedCount)refuse(typeof count?.n==='number'&&count.n<expectedCount?'INCOMPLETE':'UNKNOWN_AUTHORITY');
  stage='catalogue-lengths';
  let catalogueBytes=0;
  for(const row of readInitial(Q.lengths).all()){
   const values=[row.name_bytes,row.table_bytes,row.sql_bytes??0];
   for(const value of values)if(typeof value!=='number'||value>limits.maxCellBytes||value>limits.maxDecodedRecordBytes)refuse('LIMIT');
   catalogueBytes+=Number(row.name_bytes)+Number(row.table_bytes)+Number(row.sql_bytes??0);
   if(catalogueBytes>limits.maxDecodedTotalBytes)refuse('LIMIT');
  }
  stage='catalogue-exact';
  const seen=new Set<string>();
  for(const row of readInitial(Q.catalogue).all()){
   if(typeof row.type!=='string'||typeof row.name!=='string'||typeof row.tbl_name!=='string')refuse();
   const key=row.type+':'+row.name;if(seen.has(key))refuse();seen.add(key);
   if(row.sql===null){if(row.type!=='index'||!policy.autoindexes.some(expected=>expected.name===row.name&&expected.table===row.tbl_name))refuse();}
   else if(policy.associations[key]!==row.tbl_name||typeof row.sql!=='string'||createHash('sha256').update(row.sql).digest('hex')!==policy.structural[key])refuse();
  }
  if(preCallbacks!==0)refuse();
  admitted=true;stage='admitted-metadata';
  const versions=db.prepare("SELECT value FROM metadata WHERE key='schema' LIMIT 2").all();
  if(versions.length!==1||versions[0]!.value!==String(format))refuse();
  // The native handle/registry/authorizer never escapes. Only private audit code
  // receives statement capabilities, still fenced to admitted names/actions.
  return {catalogueBytes,database:{prepare(sql){return db.prepare(sql);},exec(){refuse();},close(){db.close();}}};
 }catch(error){if(error!==null&&typeof error==='object'){Object.defineProperty(error,'workAuditStage',{value:stage,enumerable:true});Object.defineProperty(error,'workAuditLastDenied',{value:lastDenied,enumerable:true});if(format===5){Object.defineProperty(error,'format5Stage',{value:stage,enumerable:true});Object.defineProperty(error,'format5LastDenied',{value:lastDenied,enumerable:true});}}db.close();throw error;}
}
