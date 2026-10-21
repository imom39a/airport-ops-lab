import {constants,mkdirSync,lstatSync,realpathSync,openSync,writeSync,readSync,fstatSync,fsyncSync,closeSync,readdirSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';

export const QUALIFIED_NATIVE_JOURNAL_LIMITS=Object.freeze({commands:512,ordinaryCommands:384,cleanupCommands:128,outputBytes:8*1024*1024,ordinaryBytes:40*1024*1024,cleanupBytes:16*1024*1024,metadataBytes:8*1024*1024,recordBytes:8192,files:1538});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const refuse=()=>{throw Error('Qualified native journal refused');};
const object=value=>{if(!value||typeof value!=='object'||Array.isArray(value))return refuse();return value;};
const exact=(value,keys)=>Object.keys(object(value)).sort().join(',')===[...keys].sort().join(',');
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const same=(a,b)=>{
 if(a===b)return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const ak=Object.keys(a),bk=Object.keys(b);return ak.length===bk.length&&ak.every(key=>Object.hasOwn(b,key)&&same(a[key],b[key]));
};
const workspaceMap=value=>Object.entries(object(value)).every(([key,row])=>['operations','scenarios'].includes(key)&&exact(row,['workspaceId','environmentId'])&&uuid(row.workspaceId)&&uuid(row.environmentId));
function provisioned(value,expected){
 if(!exact(value,['key','digest','status','tenantId','workspaces','employees','steps','receipts'])||value.key!==expected.key||value.digest!==expected.digest||!['incomplete','complete'].includes(value.status)||!(value.tenantId===null||uuid(value.tenantId))||!workspaceMap(value.workspaces)||!Array.isArray(value.employees)||!same(value.employees,expected.employees.map(({actorId,username})=>({actorId,username})))||!Array.isArray(value.steps)||!Array.isArray(value.receipts))return false;
 const allowed=['tenant','workspace:operations','workspace:scenarios',...expected.employees.map(row=>'employee:'+row.actorId)];
 return value.steps.every((step,index)=>step===allowed[index])&&value.receipts.length===value.steps.length&&value.receipts.every((row,index)=>exact(row,['step','tenantId','workspaces'])&&row.step===value.steps[index]&&(row.tenantId===null||uuid(row.tenantId))&&workspaceMap(row.workspaces));
}
function safeJson(bytes){const text=bytes.toString('utf8');if(!Buffer.from(text).equals(bytes))return refuse();return JSON.parse(text);}
const writerLeaseMessage='Another authority process owns this SQLite database, or the local writer lease cannot be acquired.';
const bareWriterRefusal=text=>text===writerLeaseMessage||text===writerLeaseMessage+'\n';
function serviceWriterFrame(line,spaces){
 const prefix=' '.repeat(spaces)+'at ';if(!line.startsWith(prefix))return false;
 let frame=line.slice(prefix.length);if(frame.startsWith('async '))frame=frame.slice(6);
 const app='(?:file:///app|/app)/apps/service/src/';
 if(new RegExp('^acquireWriterLease \\('+app+'writer-lease\\.(?:ts|js):[1-9][0-9]*:[1-9][0-9]*\\)$').test(frame))return true;
 if(new RegExp('^createService \\('+app+'service\\.(?:ts|js):[1-9][0-9]*:[1-9][0-9]*\\)$').test(frame))return true;
 if(new RegExp('^'+app+'main\\.(?:ts|js):[1-9][0-9]*:[1-9][0-9]*$').test(frame))return true;
 if(new RegExp('^<anonymous> \\('+app+'main\\.(?:ts|js):[1-9][0-9]*:[1-9][0-9]*\\)$').test(line.slice(prefix.length)))return true;
 const native={
  'ModuleJob.run':'internal/modules/esm/module_job',
  'ModuleLoader.import':'internal/modules/esm/loader',
  'ModuleLoader.executeModuleJob':'internal/modules/esm/loader',
  'onImport.tracePromise.__proto__':'internal/modules/esm/loader',
  'asyncRunEntryPointWithESMLoader':'internal/modules/run_main',
 };
 for(const [name,path] of Object.entries(native))if(frame.startsWith(name+' (node:'+path+':')&&new RegExp('^'+name.replaceAll('.','\\.')+' \\(node:'+path+':[1-9][0-9]*:[1-9][0-9]*\\)$').test(frame))return true;
 return /^node:internal\/modules\/esm\/loader:[1-9][0-9]*:[1-9][0-9]*$/.test(frame);
}
/** Pinned Node fatal rendering of the unchanged writer-lease Error.cause.
 * No arbitrary frame, warning, object property, whitespace or diagnostic tail. */
export function admitServiceWriterRefusal(text){
 if(typeof text!=='string'||text.length>65536||!text.endsWith('\n'))return false;
 const lines=text.slice(0,-1).split('\n');if(lines.length>40)return false;let index=0;
 if(!/^(?:file:\/\/\/app|\/app)\/apps\/service\/src\/writer-lease\.(?:ts|js):[1-9][0-9]*$/.test(lines[index++]))return false;
 for(const literal of ['    throw new Error(','          ^','','Error: '+writerLeaseMessage])if(lines[index++]!==literal)return false;
 function frames(spaces,elision){
  let count=0,omitted=false,afterElision=false;
  while(index<lines.length){
   let line=lines[index];
   if(elision&&/^    \.\.\. (?:[1-9]|10) lines matching cause stack trace \.\.\.$/.test(line)){
    if(omitted||count===0)return false;omitted=true;index++;continue;
   }
   const opens=line.endsWith(' {');if(opens)line=line.slice(0,-2);
   if(!serviceWriterFrame(line,spaces))return false;
   count++;if(count>10)return false;if(omitted)afterElision=true;index++;
   if(opens)return count>0&&(!omitted||afterElision);
  }
  return false;
 }
 if(!frames(4,true)||lines[index++]!=='  [cause]: Error: database is locked'||!frames(6,false))return false;
 for(const literal of ["    code: 'ERR_SQLITE_ERROR',",'    errcode: 5,',"    errstr: 'database is locked'",'  }','}','','Node.js v24.18.1'])if(lines[index++]!==literal)return false;
 return index===lines.length;
}
/** Closed source-selected success DTOs; this is capture admission, not authority. */
export function admitQualifiedNativeOutput(bytes,spec){
 try{
  if(spec.kind==='digest-only')return false;
  if(spec.kind==='one-of')return Array.isArray(spec.choices)&&spec.choices.length<=8&&spec.choices.some(choice=>admitQualifiedNativeOutput(bytes,choice));
  if(spec.kind==='literal')return bytes.equals(Buffer.from(spec.bytes));
  if(spec.kind==='empty')return bytes.length===0;
  const text=bytes.toString('utf8');if(!Buffer.from(text).equals(bytes))return false;
  if(spec.kind==='tokens')return spec.values.includes(text.trim())&&/^\s*[^\r\n]*\s*$/.test(text);
  if(spec.kind==='image-id')return /^\s*sha256:[a-f0-9]{64}\s*$/.test(text);
  if(spec.kind==='container-id')return /^\s*[a-f0-9]{64}\s*$/.test(text);
  if(spec.kind==='number')return (spec.suffix?new RegExp('^[0-9]+[ \t]+'+spec.suffix+'\\n?$'):/^[0-9]+\n?$/).test(text)&&text.length<256;
  if(spec.kind==='not-found')return spec.values.some(value=>text===value||text===value+'\n');
  if(spec.kind==='writer-cli-refusal')return bareWriterRefusal(text);
  if(spec.kind==='writer-service-refusal')return admitServiceWriterRefusal(text);
  if(spec.kind==='writer-refusal')return bareWriterRefusal(text)||admitServiceWriterRefusal(text);
  const value=safeJson(bytes);
  if(spec.kind==='identity-create')return exact(value,['userId','actorId','username'])&&uuid(value.userId)&&uuid(value.actorId)&&value.username===spec.username;
  if(spec.kind==='assign-operator')return exact(value,['action','actorId','operator'])&&value.action==='assign-operator'&&value.actorId===spec.actorId&&value.operator===true;
  if(spec.kind==='provision-apply')return provisioned(value,spec.manifest);
  if(spec.kind==='provision-plan'){
   const m=spec.manifest;return exact(value,['key','digest','effectsApplied','tenant','carrier','profile','seed','referenceTime','rollingTimetable','workspaces','employees','original'])&&value.key===m.key&&hash(value.digest)&&(!m.digest||value.digest===m.digest)&&value.effectsApplied===false&&same(value.tenant,{name:'LTM Airlines'})&&value.carrier===m.carrier&&value.profile===m.profile&&value.seed===m.seed&&value.referenceTime===m.referenceTime&&same(value.rollingTimetable,m.rollingTimetable)&&same(value.workspaces,[{name:'LTM Operations',mode:'demo',lifecycle:'autonomous'},{name:'LTM Scenarios',mode:'demo',lifecycle:'scenario'}])&&same(value.employees,m.employees)&&(value.original===null||provisioned(value.original,{...m,digest:value.digest}));
  }
  if(spec.kind==='backup-copy')return exact(value,['bytes','sourceSha256','copiedSha256','originalAfterSha256'])&&Number.isSafeInteger(value.bytes)&&value.bytes>=0&&value.bytes<=512*1024*1024&&[value.sourceSha256,value.copiedSha256,value.originalAfterSha256].every(hash)&&value.sourceSha256===value.copiedSha256&&value.sourceSha256===value.originalAfterSha256;
  if(spec.kind==='restore-marker')return exact(value,['restoreId','databasePath','maintenance','bindings'])&&uuid(value.restoreId)&&value.databasePath==='/data/airline-ops.sqlite'&&value.maintenance===true&&same(value.bindings,spec.bindings);
  if(spec.kind==='projection')return admitProjection(value,spec);
  return false;
 }catch{return false;}
}
/** Native absence is a complete status/output pair for one source-owned target. */
export function admitNativeInspectAbsence(stdout,stderr,spec,native){
 if(native.exitCode!==1||native.closeCode!==1||native.exitSignal!==null||native.closeSignal!==null||typeof spec.target!=='string'||!/^[A-Za-z0-9_.:-]+$/.test(spec.target)||!Buffer.isBuffer(stdout)||!Buffer.isBuffer(stderr)||!(stdout.length===0||stdout.equals(Buffer.from('\n'))))return false;
 const target=spec.target,forms=spec.resource==='volume'?[`Error: No such volume: ${target}`,`Error: No such object: ${target}`,`Error response from daemon: No such volume: ${target}`,`Error response from daemon: get ${target}: no such volume`]:spec.resource==='image'?[`Error: No such object: ${target}`,`Error: No such image: ${target}`,`Error response from daemon: No such image: ${target}`]:spec.resource==='container'?[`Error: No such object: ${target}`,`Error: No such container: ${target}`,`Error response from daemon: No such container: ${target}`]:[];
 return forms.some(value=>stderr.equals(Buffer.from(value))||stderr.equals(Buffer.from(value+'\n')));
}
const containerFields=['Id','Name','Image','Config','State','HostConfig','Mounts','NetworkSettings'];
const stateFields=['Status','Running','Paused','Restarting','Dead','Pid','ExitCode','OOMKilled','StartedAt','FinishedAt'];
const hostFields=['Memory','MemorySwap','NanoCpus','ReadonlyRootfs','AutoRemove','NetworkMode','SecurityOpt'];
function admitProjection(value,spec){
 if(!Array.isArray(value)||value.length!==1)return false;const row=value[0];
 if(spec.projection==='volume-v1')return exact(row,['Name','Driver','Scope','Labels'])&&row.Name===spec.name&&['local'].includes(row.Driver)&&['local'].includes(row.Scope)&&exact(row.Labels,['airline-ops-lab.qualification'])&&row.Labels['airline-ops-lab.qualification']===spec.producerId;
 if(spec.projection==='image-v1')return exact(row,['Id'])&&/^sha256:[a-f0-9]{64}$/.test(row.Id);
 if(spec.projection!=='container-v1'||!exact(row,containerFields)||!/^[a-f0-9]{64}$/.test(row.Id)||!/^sha256:[a-f0-9]{64}$/.test(row.Image)||typeof row.Name!=='string'||!row.Name.startsWith('/'+spec.prefix)||spec.id&&row.Id!==spec.id||spec.imageId&&row.Image!==spec.imageId)return false;
 if(!exact(row.Config,['User','WorkingDir','Labels'])||!['1000','1000:1000','node'].includes(row.Config.User)||row.Config.WorkingDir!=='/app'||!exact(row.Config.Labels,['airline-ops-lab.qualification'])||row.Config.Labels['airline-ops-lab.qualification']!==spec.producerId)return false;
 if(!exact(row.State,stateFields)||!['created','running','paused','restarting','removing','exited','dead'].includes(row.State.Status)||!['Running','Paused','Restarting','Dead','OOMKilled'].every(key=>typeof row.State[key]==='boolean')||!['Pid','ExitCode'].every(key=>Number.isSafeInteger(row.State[key])&&row.State[key]>=0)||!['StartedAt','FinishedAt'].every(key=>typeof row.State[key]==='string'&&/^[0-9T:Z.+-]+$/.test(row.State[key])))return false;
 if(!exact(row.HostConfig,hostFields)||!['Memory','MemorySwap','NanoCpus'].every(key=>Number.isSafeInteger(row.HostConfig[key])&&row.HostConfig[key]>=-1)||!['ReadonlyRootfs','AutoRemove'].every(key=>typeof row.HostConfig[key]==='boolean')||!['default','bridge'].includes(row.HostConfig.NetworkMode)||!(row.HostConfig.SecurityOpt===null||Array.isArray(row.HostConfig.SecurityOpt)&&row.HostConfig.SecurityOpt.every(v=>['no-new-privileges','no-new-privileges:true'].includes(v))))return false;
 if(!Array.isArray(row.Mounts)||row.Mounts.length>8||!row.Mounts.every(m=>exact(m,['Source','Destination','Type','Name','Driver','Mode','RW','Propagation'])&&typeof m.Source==='string'&&(spec.paths.includes(m.Source)||m.Type==='volume'&&spec.volumes.includes(m.Name)&&m.Source.startsWith('/')&&m.Source.endsWith('/'+m.Name+'/_data')&&/^[A-Za-z0-9_./-]+$/.test(m.Source))&&typeof m.Destination==='string'&&['/data','/backup','/run/secrets','/configuration'].some(p=>m.Destination===p||m.Destination.startsWith(p+'/'))&&['volume','bind'].includes(m.Type)&&typeof m.Name==='string'&&(m.Name===''||m.Name.startsWith(spec.prefix))&&['','local'].includes(m.Driver)&&/^[a-z,]*$/.test(m.Mode)&&typeof m.RW==='boolean'&&['','rprivate','private','rslave','slave','rshared','shared'].includes(m.Propagation)))return false;
 if(!exact(row.NetworkSettings,['Ports']))return false;if(row.NetworkSettings.Ports===null)return true;return Object.entries(object(row.NetworkSettings.Ports)).every(([port,entries])=>/^[0-9]+\/(tcp|udp)$/.test(port)&&(entries===null||Array.isArray(entries)&&entries.every(item=>exact(item,['HostIp','HostPort'])&&['127.0.0.1','::1','0.0.0.0','::'].includes(item.HostIp)&&/^[0-9]{1,5}$/.test(item.HostPort))));
}
const formatObject=fields=>'{'+fields.map(([key,value])=>'"'+key+'":'+value).join(',')+'}';
const jsonField=name=>'{{json .'+name+'}}';
export const QUALIFIED_INSPECT_FORMATS=Object.freeze({
 'container-v1':'['+formatObject([['Id',jsonField('Id')],['Name',jsonField('Name')],['Image',jsonField('Image')],['Config',formatObject([['User',jsonField('Config.User')],['WorkingDir',jsonField('Config.WorkingDir')],['Labels','{"airline-ops-lab.qualification":{{json (index .Config.Labels "airline-ops-lab.qualification")}}}']])],['State',formatObject(stateFields.map(key=>[key,jsonField('State.'+key)]))],['HostConfig',formatObject(hostFields.map(key=>[key,jsonField('HostConfig.'+key)]))],['Mounts','[{{range $i,$m := .Mounts}}{{if $i}},{{end}}{"Source":{{json $m.Source}},"Destination":{{json $m.Destination}},"Type":{{json $m.Type}},"Name":{{json (or (index $m "Name") "")}},"Driver":{{json (or (index $m "Driver") "")}},"Mode":{{json $m.Mode}},"RW":{{json $m.RW}},"Propagation":{{json $m.Propagation}}}{{end}}]'],['NetworkSettings',formatObject([['Ports',jsonField('NetworkSettings.Ports')]])]])+']',
 'volume-v1':'['+formatObject([['Name',jsonField('Name')],['Driver',jsonField('Driver')],['Scope',jsonField('Scope')],['Labels','{"airline-ops-lab.qualification":{{json (index .Labels "airline-ops-lab.qualification")}}}']])+']',
 'image-v1':'['+formatObject([['Id',jsonField('Id')]])+']',
});
function privateDirectory(path){const s=lstatSync(path);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==process.getuid?.()||(s.mode&0o777)!==0o700||realpathSync(path)!==path)refuse();}
function readPrivate(reference,max){
 if(!exact(reference,['path','sha256','bytes'])||typeof reference.path!=='string'||resolve(reference.path)!==reference.path||!hash(reference.sha256)||!Number.isSafeInteger(reference.bytes)||reference.bytes<0||reference.bytes>max)refuse();
 privateDirectory(dirname(reference.path));
 const fd=openSync(reference.path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);try{const a=fstatSync(fd);if(!a.isFile()||a.nlink!==1||a.uid!==process.getuid?.()||(a.mode&0o777)!==0o600||a.size!==reference.bytes)refuse();const raw=Buffer.alloc(a.size);let n=0;while(n<raw.length){const count=readSync(fd,raw,n,raw.length-n,n);if(!count)refuse();n+=count;}const z=fstatSync(fd);if(a.ino!==z.ino||a.dev!==z.dev||a.size!==z.size||a.mtimeMs!==z.mtimeMs||a.ctimeMs!==z.ctimeMs||digest(raw)!==reference.sha256)refuse();return raw;}finally{closeSync(fd);}
}
/** No spawning and no business authority: one bounded, source-owned evidence sink. */
export function createQualifiedNativeJournal({directory,producerId,context,profile,limits=QUALIFIED_NATIVE_JOURNAL_LIMITS}){
 directory=resolve(directory);privateDirectory(dirname(directory));mkdirSync(directory,{mode:0o700});privateDirectory(directory);
 if(!uuid(producerId)||!exact(context,['sourceFingerprint','requirementFingerprint','planDigest'])||!Object.values(context).every(hash))refuse();
 const failures=[],records=[],files=[];let ordinary=0,cleanup=0,ordinaryBytes=0,cleanupBytes=0,metadataBytes=0,closed=false;
 const code=error=>typeof error?.code==='string'&&/^[A-Z0-9_]+$/.test(error.code)?error.code:'UNKNOWN';
 const latch=reason=>{if(failures.length<32&&!failures.includes(reason))failures.push(reason);};
 const write=(name,raw,bucket)=>{
  if(files.length>=limits.files)throw Error('file-cap');
  if(bucket==='metadata'){if(metadataBytes+raw.length>limits.metadataBytes)throw Error('metadata-cap');metadataBytes+=raw.length;}
  else if(bucket==='cleanup'){if(cleanupBytes+raw.length>limits.cleanupBytes)throw Error('cleanup-byte-cap');cleanupBytes+=raw.length;}
  else{if(ordinaryBytes+raw.length>limits.ordinaryBytes)throw Error('ordinary-byte-cap');ordinaryBytes+=raw.length;}
  const path=join(directory,name),fd=openSync(path,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600);let n=0;
  try{while(n<raw.length){const count=writeSync(fd,raw,n,raw.length-n);if(!count)throw Error('short-write');n+=count;}fsyncSync(fd);}finally{files.push({path,sha256:digest(raw.subarray(0,n)),bytes:n});closeSync(fd);}
  return {path,sha256:digest(raw),bytes:raw.length};
 };
 return {
  get failed(){return failures.length!==0;},refuse:latch,
  begin({executable,argv,stage,cleanup:isCleanup=false,output}){
   if(closed||records.length>=limits.commands||!isCleanup&&failures.length||(isCleanup?cleanup>=limits.cleanupCommands:ordinary>=limits.ordinaryCommands)){latch('command-admission');return {admitted:false,sequence:null,observe(){},refuse:latch,complete(){}};}
   const sequence=records.length+1,prefix=String(sequence).padStart(6,'0'),metadata={version:1,sequence,producerId,context,profile,stage,cleanup:isCleanup,executable,argv:[...argv],outputClass:output.kind,projection:output.projection??null,startedNs:process.hrtime.bigint().toString()};
   if(Buffer.byteLength(JSON.stringify(metadata))+2048>limits.recordBytes){latch('record-cap');return {admitted:false,sequence:null,observe(){},refuse:latch,complete(){}};}
   if(isCleanup)cleanup++;else ordinary++;
   const native={attempted:false,processId:null,exitObserved:false,exitCode:null,exitSignal:null,closeObserved:false,closeCode:null,closeSignal:null,stdoutEOF:false,stderrEOF:false,errors:[],events:[]},policy={timedOut:false,aborted:false,outputExceeded:false};
   const error=reason=>{if(native.errors.length<24)native.errors.push(reason);else latch('native-error-cap');};
   const streams={stdout:{chunks:[],hash:createHash('sha256'),bytes:0},stderr:{chunks:[],hash:createHash('sha256'),bytes:0}};let outcome=false,finalized=false,overflow=false,recordRef=null;
   const item={sequence,get ref(){return recordRef;},finish};records.push(item);
   function finish(force=false){
    if(finalized||!outcome&&!force||!native.closeObserved&&!force)return;finalized=true;
    const good=native.exitObserved&&native.closeObserved&&native.stdoutEOF&&native.stderrEOF&&!native.errors.length&&!overflow&&!Object.values(policy).some(Boolean),outputStreams={};let complete=good;
    let selected=output;
    if(output.kind==='native-inspect'){
     if(native.exitCode===0&&native.closeCode===0&&native.exitSignal===null&&native.closeSignal===null)selected={...output.success,stderr:{kind:'empty'}};
     else if(good&&admitNativeInspectAbsence(Buffer.concat(streams.stdout.chunks),Buffer.concat(streams.stderr.chunks),output,native))selected={kind:'literal',bytes:Buffer.concat(streams.stdout.chunks),stderr:{kind:'literal',bytes:Buffer.concat(streams.stderr.chunks)}};
     else selected={kind:'refused',stderr:{kind:'refused'}};
    }
    for(const channel of ['stdout','stderr']){const stream=streams[channel],raw=Buffer.concat(stream.chunks),spec=channel==='stdout'?selected:(selected.stderr??{kind:'empty'});let mode=spec.kind==='digest-only'?'digest-only':'refused',reference=null;
     if(good&&spec.kind==='digest-only'){}
     else if(good&&admitQualifiedNativeOutput(raw,spec)){
      try{reference=write(prefix+'.'+channel,raw,isCleanup?'cleanup':'ordinary');mode='raw';}catch(error){latch('stream-write:'+code(error));complete=false;}
     }else{complete=false;latch('unsafe-or-incomplete-output');}
     outputStreams[channel]={mode,reference,observedBytes:stream.bytes,observedSHA256:stream.hash.digest('hex'),complete:(mode==='raw'||mode==='digest-only')&&raw.length===stream.bytes};stream.chunks=[];
    }
    if(!complete)latch('command-incomplete');
    const record={...metadata,endedNs:process.hrtime.bigint().toString(),native,policy,streams:outputStreams,complete};
    try{const bytes=Buffer.from(JSON.stringify(record)+'\n');if(bytes.length>limits.recordBytes)throw Error('record-cap');recordRef=write(prefix+'.json',bytes,'metadata');}catch(error){latch('record-write:'+code(error));try{recordRef=write(prefix+'.refusal.json',Buffer.from(JSON.stringify({...record,complete:false,recordingFailure:'record-write:'+code(error)})+'\n'),'metadata');}catch(secondary){latch('refusal-write:'+code(secondary));}}
   }
   return {admitted:true,sequence,refuse:latch,
    observe(event){try{
     if(finalized){latch('late-event');return;}
     if(event.kind!=='chunk'){if(native.events.length<24)native.events.push({kind:event.kind,channel:event.channel??null,monotonicNs:process.hrtime.bigint().toString()});else{latch('event-cap');if(!native.errors.includes('event-cap'))error('event-cap');}}
     if(event.kind==='attempt'){native.attempted=true;if(event.executable!==executable||!same(event.argv,argv))error('attempt-mismatch');}
     else if(event.kind==='spawn'){native.processId=Number.isSafeInteger(event.processId)?event.processId:null;}
     else if(event.kind==='chunk'){const stream=streams[event.channel];if(!stream||!Buffer.isBuffer(event.bytes)){error('invalid-chunk');return;}stream.bytes+=event.bytes.length;stream.hash.update(event.bytes);if(streams.stdout.bytes+streams.stderr.bytes<=limits.outputBytes)stream.chunks.push(Buffer.from(event.bytes));else{overflow=true;latch('output-cap');}}
     else if(event.kind==='exit'){native.exitObserved=true;native.exitCode=event.code;native.exitSignal=event.signal;}
     else if(event.kind==='end'){if(event.channel==='stdout')native.stdoutEOF=true;else if(event.channel==='stderr')native.stderrEOF=true;else error('invalid-channel');}
     else if(event.kind==='close'){native.closeObserved=true;native.closeCode=event.code;native.closeSignal=event.signal;finish();}
     else if(event.kind==='policy'){policy.timedOut=event.timedOut;policy.aborted=event.aborted;policy.outputExceeded=event.outputExceeded;}
     else if(['spawn-error','stream-error','destroy'].includes(event.kind)){error(event.kind+':'+(event.code??event.channel??'unknown'));}
    }catch{latch('observer-error');}},
    complete(){outcome=true;finish();},
   };
  },
  close({imageId}){
   if(closed)refuse();closed=true;for(const record of records)record.finish(true);
   if(!/^sha256:[a-f0-9]{64}$/.test(imageId??''))latch('image-binding');
   const manifest={version:1,kind:'qualified-native-journal',producerId,context,profile,imageId,complete:failures.length===0&&records.every(r=>r.ref),failures,records:records.map(r=>({sequence:r.sequence,reference:r.ref})),counts:{commands:records.length,ordinary,cleanup,ordinaryBytes,cleanupBytes,metadataBytesBeforeManifest:metadataBytes},files:files.map(reference=>({...reference}))};
   try{return write('manifest.json',Buffer.from(JSON.stringify(manifest)+'\n'),'metadata');}catch{latch('manifest-write');return null;}
  },
 };
}
export function readQualifiedNativeJournal(reference,expected){
 const directory=dirname(reference.path);privateDirectory(directory);
 const manifest=object(safeJson(readPrivate(reference,1024*1024)));
 if(!exact(manifest,['version','kind','producerId','context','profile','imageId','complete','failures','records','counts','files'])||manifest.version!==1||manifest.kind!=='qualified-native-journal'||manifest.complete!==true||!same(manifest.context,expected.context)||manifest.producerId!==expected.producerId||manifest.imageId!==expected.imageId||!same(manifest.profile,expected.profile)||!Array.isArray(manifest.failures)||manifest.failures.length||!Array.isArray(manifest.records)||manifest.records.length<1||manifest.records.length>512||!Array.isArray(manifest.files)||manifest.files.length>1537)refuse();
 const inventory=new Map();let bytes=reference.bytes;
 for(const item of manifest.files){if(dirname(item.path)!==directory||inventory.has(item.path))refuse();readPrivate(item,8*1024*1024);bytes+=item.bytes;inventory.set(item.path,item);}
 if(bytes>64*1024*1024||readdirSync(directory).sort().join(',')!==[...inventory.keys()].map(path=>path.slice(directory.length+1)).concat(reference.path.slice(directory.length+1)).sort().join(','))refuse();
 const used=new Set(),commands=[];let ordinary=0,cleanup=0,ordinaryBytes=0,cleanupBytes=0,metadataBytes=0;
 const read=(item,max)=>{if(!same(inventory.get(item.path),item)||used.has(item.path))refuse();used.add(item.path);return readPrivate(item,max);};
 for(const [index,item] of manifest.records.entries()){
  if(!exact(item,['sequence','reference'])||item.sequence!==index+1||!item.reference||item.reference.path!==join(directory,String(index+1).padStart(6,'0')+'.json'))refuse();
  const raw=read(item.reference,8192);metadataBytes+=raw.length;const row=object(safeJson(raw)),native=object(row.native);
  if(row.version!==1||row.sequence!==index+1||row.producerId!==manifest.producerId||!same(row.context,manifest.context)||!same(row.profile,manifest.profile)||row.complete!==true||typeof row.cleanup!=='boolean'||typeof row.stage!=='string'||!Array.isArray(row.argv)||row.argv.some(value=>typeof value!=='string')||!native.attempted||!Number.isSafeInteger(native.processId)||native.processId<=0||!native.exitObserved||!native.closeObserved||!native.stdoutEOF||!native.stderrEOF||!Array.isArray(native.errors)||native.errors.length||!exact(row.policy,['timedOut','aborted','outputExceeded'])||Object.values(row.policy).some(value=>value!==false)||native.exitCode!==native.closeCode||native.exitSignal!==native.closeSignal||!Number.isSafeInteger(native.exitCode)||native.exitSignal!==null)refuse();
  if(!Array.isArray(native.events)||native.events.length>24||!/^\d+$/.test(row.startedNs)||!/^\d+$/.test(row.endedNs))refuse();let prior=BigInt(row.startedNs);
  for(const event of native.events){if(!exact(event,['kind','channel','monotonicNs'])||!/^\d+$/.test(event.monotonicNs)||BigInt(event.monotonicNs)<prior||BigInt(event.monotonicNs)>BigInt(row.endedNs))refuse();prior=BigInt(event.monotonicNs);}
  for(const kind of ['attempt','spawn','exit','close'])if(native.events.filter(event=>event.kind===kind).length!==1)refuse();
  const eventIndex=(kind,channel=null)=>native.events.findIndex(event=>event.kind===kind&&event.channel===channel);
  if(eventIndex('attempt')!==0||eventIndex('spawn')<eventIndex('attempt')||eventIndex('exit')>eventIndex('close')||['stdout','stderr'].some(channel=>eventIndex('end',channel)>eventIndex('close')))refuse();
  for(const channel of ['stdout','stderr'])if(native.events.filter(event=>event.kind==='end'&&event.channel===channel).length!==1)refuse();
  if(row.cleanup)cleanup++;else ordinary++;const output={};let observed=0;
  for(const channel of ['stdout','stderr']){const stream=object(row.streams[channel]);if(!exact(stream,['mode','reference','observedBytes','observedSHA256','complete'])||!stream.complete||!['raw','digest-only'].includes(stream.mode)||!Number.isSafeInteger(stream.observedBytes)||stream.observedBytes<0||!hash(stream.observedSHA256))refuse();observed+=stream.observedBytes;
   if(stream.mode==='raw'){if(!stream.reference||stream.reference.path!==join(directory,String(index+1).padStart(6,'0')+'.'+channel))refuse();const rawBytes=read(stream.reference,8*1024*1024);if(stream.observedBytes!==rawBytes.length||stream.observedSHA256!==digest(rawBytes))refuse();output[channel]=rawBytes;if(row.cleanup)cleanupBytes+=rawBytes.length;else ordinaryBytes+=rawBytes.length;}else{if(stream.reference!==null)refuse();output[channel]=null;}}
  if(observed>8*1024*1024)refuse();commands.push({...row,output});
 }
 if(used.size!==inventory.size||ordinary>384||cleanup>128||ordinaryBytes>40*1024*1024||cleanupBytes>16*1024*1024||metadataBytes+reference.bytes>8*1024*1024||!same(manifest.counts,{commands:commands.length,ordinary,cleanup,ordinaryBytes,cleanupBytes,metadataBytesBeforeManifest:metadataBytes}))refuse();
 return {manifest,commands};
}

const creationIdentityKeys=['name','cidFile','autoRemove','commandDigest','attempted','captureSequence','identityOutcome','cid','cidFileReference'];
const proofNames=['offline-provisioning','writer-exclusion','original-service','original-before-kill','original-after-kill','stopped-restore','restored-provisioning','restored-first-start','restored-second-start','authorized-resume'];
const utf8=bytes=>{if(!Buffer.isBuffer(bytes))return refuse();const value=bytes.toString('utf8');if(!Buffer.from(value).equals(bytes))refuse();return value;};
/** Checks the actual complete journal, not a caller-selected command subset. */
export function verifyQualifiedPortableNativeJournal(capsule,capsulePath,expectedContext){
 const owned=object(capsule.qualifiedOwnership),context={sourceFingerprint:capsule.source?.fingerprint,requirementFingerprint:capsule.source?.requirementFingerprint,planDigest:capsule.source?.planDigest};
 if(owned.schemaVersion!==2||owned.processOwnership!=='reserved-supervisor'||!same(context,expectedContext)||!uuid(capsule.invocation)||owned.imageId!==capsule.image.id||owned.imageTag!==capsule.image.tag||!/^sha256:[a-f0-9]{64}$/.test(owned.imageId))refuse();
 const profile={executable:owned.dockerCLI?.path,sha256:owned.dockerCLI?.sha256,dockerHost:owned.dockerHost,dockerConfigPath:owned.dockerConfigPath};
 if(typeof profile.executable!=='string'||!profile.executable.startsWith('/')||!hash(profile.sha256)||typeof profile.dockerHost!=='string'||!profile.dockerHost.startsWith('unix:///')||typeof profile.dockerConfigPath!=='string'||!profile.dockerConfigPath.startsWith('/'))refuse();
 const journal=readQualifiedNativeJournal(owned.nativeJournal,{producerId:capsule.invocation,context,profile,imageId:owned.imageId});
 const proofs=Array.isArray(capsule.proofs)?capsule.proofs:refuse();if(proofs.length!==10||proofs.map(p=>p.name).sort().join(',')!==[...proofNames].sort().join(','))refuse();
 const proofValues=new Map();for(const proof of proofs){if(!exact(proof,['name','path','sha256'])||dirname(proof.path)!==dirname(capsulePath))refuse();const size=lstatSync(proof.path).size;const raw=readPrivate({path:proof.path,sha256:proof.sha256,bytes:size},16*1024*1024);proofValues.set(proof.name,safeJson(raw));}
 const provisioning=object(proofValues.get('offline-provisioning')),writer=object(proofValues.get('writer-exclusion')),username=provisioning.accounts?.[2]?.username;
 if(typeof username!=='string'||!username||!Number.isSafeInteger(writer.offlineExitCode)||!Number.isSafeInteger(writer.serviceExitCode)||writer.offlineExitCode!==1||writer.serviceExitCode!==1)refuse();
 const commands=journal.commands,bySequence=new Map(commands.map(row=>[row.sequence,row]));
 const nativeOK=(row,code)=>row&&row.native.exitCode===code&&row.native.exitSignal===null&&row.native.closeCode===code&&row.native.closeSignal===null;
 const body=row=>row.argv.slice(4); // Native argv excludes executable; first four are --host/--config.
 const ownedInspection=(row,registered)=>{
  if(!nativeOK(row,0))return false;const rows=safeJson(row.output.stdout);
  return Array.isArray(rows)&&rows.length===1&&rows[0].Id===registered.cid&&rows[0].Name==='/'+registered.name&&rows[0].Image===owned.imageId&&rows[0].Config?.Labels?.['airline-ops-lab.qualification']===capsule.invocation;
 };
 const successfulRemoval=(row,registered)=>{
  if(!row||!nativeOK(row,0)||!(same(body(row),['rm',registered.cid])||same(body(row),['rm','-f',registered.cid])))return false;
  const acknowledgement=utf8(row.output.stdout);return (acknowledgement===registered.cid||acknowledgement===registered.cid+'\n')&&utf8(row.output.stderr)==='';
 };
 const priorExplicitRemoval=(registered,creation,absence)=>{
  const removed=commands.filter(row=>row.sequence>creation.sequence&&row.sequence<absence.sequence&&body(row)[0]==='rm'&&body(row).includes(registered.cid)).at(-1);
  if(!successfulRemoval(removed,registered))return false;
  // Authority comes from the latest relevant inspection, never an older matching row.
  const inspected=commands.filter(row=>row.sequence>creation.sequence&&row.sequence<removed.sequence&&body(row)[0]==='inspect'&&body(row).at(-1)===registered.cid).at(-1);
  return ownedInspection(inspected,registered);
 };
 for(const row of commands){if(row.executable!==profile.executable||!Array.isArray(row.argv)||row.argv[0]!=='--host'||row.argv[1]!==profile.dockerHost||row.argv[2]!=='--config'||row.argv[3]!==profile.dockerConfigPath)refuse();}
 if(!Array.isArray(owned.containers)||!owned.containers.length||!Array.isArray(owned.creationAttempts)||owned.creationAttempts.length!==owned.containers.length)refuse();
 const creations=commands.filter(row=>['run','create'].includes(body(row)[0]));if(creations.length!==owned.containers.length)refuse();
 const ids=new Set(),sequences=new Set(),exclusions=new Set();let offlineName=null,servicePrefix=null;
 for(const registered of owned.containers){
  if(!registered||registered.identityOutcome!=='present'||registered.attempted!==true||typeof registered.cid!=='string'||!/^[a-f0-9]{64}$/.test(registered.cid)||ids.has(registered.cid)||sequences.has(registered.captureSequence)||typeof registered.name!=='string')refuse();ids.add(registered.cid);sequences.add(registered.captureSequence);
  const cidBytes=readPrivate(registered.cidFileReference,65);if(registered.cidFileReference.path!==registered.cidFile||!new RegExp('^'+registered.cid+'\\n?$').test(cidBytes.toString('ascii')))refuse();
  const row=bySequence.get(registered.captureSequence),argv=row?body(row):[];if(!row||!['run','create'].includes(argv[0])||argv[argv.indexOf('--name')+1]!==registered.name||argv[argv.indexOf('--cidfile')+1]!==registered.cidFile||digest(Buffer.from(JSON.stringify(argv)))!==registered.commandDigest)refuse();
   const attempt=owned.creationAttempts.find(value=>value.captureSequence===registered.captureSequence),hasRemoval=Object.hasOwn(registered,'removedExplicit');
   if(!exact(attempt,creationIdentityKeys)||!exact(registered,[...creationIdentityKeys,...(hasRemoval?['removedExplicit']:[])])||hasRemoval&&registered.removedExplicit!==true||!same(attempt,Object.fromEntries(creationIdentityKeys.map(key=>[key,registered[key]])))||registered.autoRemove!==argv.includes('--rm'))refuse();
  if(!nativeOK(row,0)){
   if(!nativeOK(row,1)||argv[0]!=='run'||!argv.includes('--rm')||registered.autoRemove!==true||!utf8(row.output.stderr).includes('Another authority process owns')||utf8(row.output.stdout)!=='')refuse();
   const index=argv.indexOf(owned.imageId),tail=argv.slice(index+1);if(index<0||argv.filter(value=>value===owned.imageId).length!==1)refuse();
   if(registered.name.endsWith('-second-writer')&&tail.length===0&&admitQualifiedNativeOutput(row.output.stderr,{kind:'writer-service-refusal'})&&!exclusions.has('service')){exclusions.add('service');servicePrefix=registered.name.slice(0,-'-second-writer'.length);}
   else if(/-cli-[0-9]+$/.test(registered.name)&&argv.includes('-i')&&same(tail,['node','--import','tsx','scripts/product-identity.ts','disable','--username',username])&&admitQualifiedNativeOutput(row.output.stderr,{kind:'writer-cli-refusal'})&&!exclusions.has('offline')){exclusions.add('offline');offlineName=registered.name;}
   else refuse();
  }
  const inspections=commands.filter(other=>other.sequence>row.sequence&&body(other)[0]==='inspect'&&body(other).at(-1)===registered.cid);const inspected=inspections.at(-1);if(!inspected)refuse();
  if(nativeOK(inspected,1)){
    const absent=utf8(inspected.output.stderr);if(!['Error: No such object: ','Error: No such container: ','Error response from daemon: No such container: '].some(prefix=>absent===prefix+registered.cid||absent===prefix+registered.cid+'\n')||registered.autoRemove!==true&&!hasRemoval||(registered.autoRemove!==true||hasRemoval)&&!priorExplicitRemoval(registered,row,inspected))refuse();
  }else{
    if(!ownedInspection(inspected,registered))refuse();
    const removed=commands.filter(row=>row.sequence>inspected.sequence&&body(row)[0]==='rm'&&body(row).includes(registered.cid)).at(-1);
    if(!successfulRemoval(removed,registered))refuse();
  }
 }
 if(exclusions.size!==2||!servicePrefix||!offlineName?.startsWith(servicePrefix+'-cli-'))refuse();
 if(!Array.isArray(owned.volumes)||!owned.volumes.length||new Set(owned.volumes).size!==owned.volumes.length)refuse();
 for(const name of owned.volumes){
  const created=commands.find(row=>same(body(row).slice(0,2),['volume','create'])&&body(row).at(-1)===name&&nativeOK(row,0));
  const removed=commands.find(row=>same(body(row).slice(0,2),['volume','rm'])&&body(row).at(-1)===name&&nativeOK(row,0));
  const inspected=commands.filter(row=>same(body(row).slice(0,2),['volume','inspect'])&&body(row).at(-1)===name&&nativeOK(row,0)&&created&&row.sequence>created.sequence&&removed&&row.sequence<removed.sequence).at(-1);
  if(!created||!removed||!inspected)refuse();const rows=safeJson(inspected.output.stdout);if(!Array.isArray(rows)||rows.length!==1||rows[0].Name!==name||rows[0].Labels?.['airline-ops-lab.qualification']!==capsule.invocation)refuse();
 }
 const imageInspect=commands.find(row=>same(body(row).slice(0,2),['image','inspect'])&&body(row).at(-1)===owned.imageTag&&nativeOK(row,0)&&row.output.stdout&&utf8(row.output.stdout).trim()===owned.imageId);
 const imageRemoval=commands.find(row=>same(body(row).slice(0,2),['image','rm'])&&body(row).at(-1)===owned.imageTag&&nativeOK(row,0)&&imageInspect&&row.sequence>imageInspect.sequence);
 if(!imageInspect||!imageRemoval||!commands.some(row=>body(row)[0]==='build'&&body(row).includes(owned.imageTag)&&nativeOK(row,0)))refuse();
 return {...journal,owned,proofValues,bySequence};
}
