import {types} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {isAbsolute,join,resolve} from 'node:path';
import {canonicalSoakClaim} from './ltm-soak-result.ts';
const refused=():never=>{throw Error('Prequiet CLI proof refused');};
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return refused();return value as Record<string,unknown>;}
function text(value:unknown,max=512):string{if(typeof value!=='string'||!value.length||value.length>max||/[\0\r\n]/.test(value))return refused();return value;}
function path(value:unknown){const result=text(value);if(!isAbsolute(result)||resolve(result)!==result||result.includes(','))return refused();return result;}
function uuid(value:unknown){const result=text(value,36);if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(result))return refused();return result;}
function boundedJson(value:unknown,max:number){if(typeof value!=='string'||Buffer.byteLength(value)>max)return refused();try{return object(JSON.parse(value));}catch{return refused();}}
function operation(value:unknown){const row=object(value);if(row.kind==='create-account'){if(Object.keys(row).sort().join(',')!=='input,kind,username')return refused();const username=text(row.username,30);if(!/^[a-z0-9_.]{3,30}$/.test(username))return refused();const account=boundedJson(row.input,4096);if(Object.keys(account).sort().join(',')!=='email,name,password')return refused();text(account.name,128);text(account.email,256);text(account.password,256);return {row,args:['scripts/product-identity.ts','create','--username',username],input:String(row.input)};}
 if(row.kind!=='plan'&&row.kind!=='apply')return refused();const expected=row.kind==='plan'?'input,kind':'digest,input,kind';if(Object.keys(row).sort().join(',')!==expected)return refused();boundedJson(row.input,65536);if(row.kind==='apply'&&(typeof row.digest!=='string'||!/^[a-f0-9]{64}$/.test(row.digest)))return refused();return {row,args:['scripts/provision-ltm.ts',String(row.kind),...(row.kind==='apply'?['--digest',String(row.digest)]:[])],input:String(row.input)};
}
/** Pure prequiet builder. The caller supplies a prepared receipt from the Docker
 * owner and separately owns helper terminal reconciliation. No process starts. */
export function buildLtmPrequietCommand(prepared:unknown,configuration:unknown,requested:unknown){try{
 const receipt=object(prepared),config=object(configuration),op=operation(requested),ownershipId=uuid(receipt.ownershipId);
 if(config.stage!=='prequiet'||typeof config.operationMs!=='number'||!Number.isSafeInteger(config.operationMs)||config.operationMs<100||config.operationMs>60000)return refused();
 const image=text(receipt.imageId,71),volume=text(receipt.volumeName,128);if(!/^sha256:[a-f0-9]{64}$/.test(image)||volume!==`airline-ltm-soak-${ownershipId}-data`)return refused();
 const endpoint=object(receipt.dockerEndpoint),host=text(endpoint.host);if(!/^unix:\/\/\/[a-zA-Z0-9_./ -]+$/.test(host)||endpoint.contextDisabled!==true)return refused();
 const docker=path(object(receipt.dockerCLI).path),client=path(endpoint.configDirectory),envFile=path(config.envFile),configDirectory=path(config.configDirectory),directory=path(config.attemptDirectory);
 if(typeof receipt.memoryBytes!=='number'||!Number.isSafeInteger(receipt.memoryBytes)||receipt.memoryBytes<536870912||receipt.memoryBytes>8589934592||typeof receipt.nanoCpus!=='number'||!Number.isSafeInteger(receipt.nanoCpus)||receipt.nanoCpus<1000000000||receipt.nanoCpus>8000000000)return refused();
 const helperId=randomUUID(),containerName=`airline-ltm-soak-${ownershipId}-cli-${helperId}`,cidFile=join(directory,`prequiet-${helperId}.cid`);
 return {command:docker,args:['--host',host,'--config',client,'run','-i','--pull','never','--name',containerName,'--label',`airline-ops-lab.measurement=${ownershipId}`,'--cidfile',cidFile,'--log-driver','none','--no-healthcheck','--entrypoint','/bin/sh','--network','none','--cpus',String(receipt.nanoCpus/1000000000),'--memory',String(receipt.memoryBytes),'--env-file',envFile,'--volume',`${volume}:/data`,'--mount',`type=bind,source=${configDirectory},target=/configuration,readonly`,image,'-c','umask 077; exec "$@"','ltm-prequiet','node','--import','tsx',...op.args],input:op.input,timeout:config.operationMs,maxOutputBytes:131072,stream:false,containerName,cidFile,ownershipId,productionCoverageMs:0 as const};
 }catch{return refused();}}
/** Admit a finite tool DTO before it can enter private evidence. Raw error text
 * never escapes. This does not prove helper-container terminal status. */
export function admitLtmPrequietOutput(requested:unknown,result:unknown):Record<string,unknown>{try{
 const op=operation(requested),external=object(result);if(external.code!==0||external.signal!==null||external.stderr!==''||external.timedOut===true||external.outputExceeded===true||external.aborted===true)return refused();
 const row=boundedJson(external.stdout,131072);
 if(op.row.kind==='create-account'){if(Object.keys(row).sort().join(',')!=='actorId,userId,username'||row.username!==op.row.username)return refused();uuid(row.actorId);uuid(row.userId);return row;}
 const manifest=boundedJson(op.input,65536);
 if(op.row.kind==='plan'){
  const keys=['key','digest','effectsApplied','tenant','carrier','profile','seed','referenceTime','workspaces','employees','original',...(manifest.rollingTimetable?['rollingTimetable']:[])];if(Object.keys(row).sort().join(',')!==keys.sort().join(',')||row.effectsApplied!==false||canonicalSoakClaim(row.employees)!==canonicalSoakClaim(manifest.employees)||canonicalSoakClaim(row.rollingTimetable??null)!==canonicalSoakClaim(manifest.rollingTimetable??null))return refused();
  for(const key of ['key','carrier','profile','seed','referenceTime'])if(row[key]!==manifest[key])return refused();
 }else{if(Object.keys(row).sort().join(',')!=='digest,employees,key,receipts,status,steps,tenantId,workspaces'||row.key!==manifest.key||row.digest!==op.row.digest||!['complete','incomplete'].includes(String(row.status)))return refused();}
 if(typeof row.digest!=='string'||!/^[a-f0-9]{64}$/.test(row.digest))return refused();
 // Every string/collection is bounded before persistence. Secret fields are forbidden.
 let nodes=0;function inspect(value:unknown,depth=0){if(++nodes>12000||depth>16)return refused();if(typeof value==='string'&&Buffer.byteLength(value)>1024)return refused();if(Array.isArray(value)){if(value.length>128)return refused();for(const child of value)inspect(child,depth+1);}else if(value&&typeof value==='object'){for(const [key,child]of Object.entries(value)){if(/password|secret|token|cookie/i.test(key))return refused();inspect(child,depth+1);}}}inspect(row);return row;
 }catch{return refused();}}

/** Executes only the prepared bounded descriptor through the existing owned
 * process runner. The caller must independently reconcile the named helper
 * container terminal state before startup/readiness; CLI close alone is not it. */
export async function executeLtmPrequietCommand(prepared:unknown,configuration:unknown,requested:unknown,processOwnership: "isolated" | "reserved-supervisor" = "isolated"){
 try{
  process.umask(0o077);
  const descriptor=buildLtmPrequietCommand(prepared,configuration,requested);
  const {runOwnedProcess}=await import(new URL('../verify-ui-platform-container.mjs',import.meta.url).href);
  if(typeof runOwnedProcess!=='function')return refused();
  const result=await runOwnedProcess(descriptor.command,descriptor.args,{input:descriptor.input,timeout:descriptor.timeout,maxOutputBytes:descriptor.maxOutputBytes,stream:false},processOwnership);
  const admitted=admitLtmPrequietOutput(requested,result);
  return {version:1,ownershipId:descriptor.ownershipId,containerName:descriptor.containerName,cidFile:descriptor.cidFile,terminalDescriptor:{args:descriptor.args,containerName:descriptor.containerName,cidFile:descriptor.cidFile,ownershipId:descriptor.ownershipId},result:admitted,helperTerminalVerified:false as const,productionCoverageMs:0 as const};
 }catch{return refused();}
}

/** Admit actual Docker inspection of a retained offline helper. Absence and CLI
 * success cannot replace this terminal witness. No raw inspection is returned. */
export function admitLtmPrequietTerminal(prepared:unknown,descriptor:unknown,containerId:unknown,raw:unknown){try{
 const receipt=object(prepared),command=object(descriptor),cid=text(containerId,64);
 if(!/^[a-f0-9]{64}$/.test(cid)||command.ownershipId!==receipt.ownershipId||typeof command.containerName!=='string'||!command.containerName.startsWith(`airline-ltm-soak-${uuid(receipt.ownershipId)}-cli-`))return refused();
 if(typeof raw!=='string'||Buffer.byteLength(raw)>131072)return refused();
 const rows:unknown=JSON.parse(raw);if(!Array.isArray(rows)||rows.length!==1)return refused();
 const row=object(rows[0]),config=object(row.Config),state=object(row.State);
 if(row.Image!==receipt.imageId||row.Id!==cid||row.Name!==`/${command.containerName}`||config.Image!==receipt.imageId||object(config.Labels)['airline-ops-lab.measurement']!==receipt.ownershipId||state.Status!=='exited'||state.Running!==false||state.Pid!==0||state.ExitCode!==0||state.OOMKilled!==false)return refused();
 const environment=config.Env;if(!Array.isArray(environment)||environment.length>256||environment.some(value=>typeof value!=='string'||Buffer.byteLength(value)>8192)||typeof receipt.environmentDigest!=='string'||createHash('sha256').update(JSON.stringify([...environment].sort())).digest('hex')!==receipt.environmentDigest)return refused();
 const host=object(row.HostConfig),args=command.args;if(!Array.isArray(args)||args.some(value=>typeof value!=='string'))return refused();
 const imageIndex=args.indexOf(receipt.imageId),mountIndex=args.indexOf('--mount');
 if(imageIndex<0||mountIndex<0||host.AutoRemove!==false||host.NetworkMode!=='none'||host.NanoCpus!==receipt.nanoCpus||host.Memory!==receipt.memoryBytes||object(host.LogConfig).Type!=='none'||canonicalSoakClaim(config.Entrypoint)!==canonicalSoakClaim(['/bin/sh'])||canonicalSoakClaim(config.Cmd)!==canonicalSoakClaim(args.slice(imageIndex+1))||canonicalSoakClaim(object(config.Healthcheck).Test)!==canonicalSoakClaim(['NONE']))return refused();
 const mounts=row.Mounts;if(!Array.isArray(mounts)||mounts.length!==2)return refused();
 const volume=mounts.map(object).find(mount=>mount.Destination==='/data'),configuration=mounts.map(object).find(mount=>mount.Destination==='/configuration');
 if(!volume||volume.Type!=='volume'||volume.Name!==receipt.volumeName||volume.RW!==true||!configuration||configuration.Type!=='bind'||configuration.RW!==false||args[mountIndex+1]!==`type=bind,source=${configuration.Source},target=/configuration,readonly`)return refused();
 const finishedAt=text(state.FinishedAt,64);if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{1,9}Z$/.test(finishedAt)||!Number.isFinite(Date.parse(finishedAt))||Date.parse(finishedAt)<=0)return refused();
 return {version:1,ownershipId:receipt.ownershipId,containerId:cid,containerName:command.containerName,imageId:receipt.imageId,finishedAt,exitCode:0,productionCoverageMs:0 as const};
 }catch{return refused();}}

/** Inspect before exact-CID removal. Unknown or missing helpers remain retained;
 * no next offline step or source startup is authorized by a refused witness. */
export async function reconcileLtmPrequietHelper(prepared:unknown,descriptor:unknown,processOwnership: "isolated" | "reserved-supervisor" = "isolated"){try{
 const receipt=object(prepared),command=object(descriptor),endpoint=object(receipt.dockerEndpoint);
 const {constants}=await import('node:fs');const {open}=await import('node:fs/promises');
 const handle=await open(path(command.cidFile),constants.O_RDONLY|constants.O_NOFOLLOW);
 let cid:string;try{const stat=await handle.stat();if(!stat.isFile()||stat.size<64||stat.size>65||(stat.mode&0o777)!==0o600||stat.uid!==process.getuid?.())return refused();const bytes=Buffer.alloc(65);const {bytesRead}=await handle.read(bytes,0,65,0);cid=bytes.subarray(0,bytesRead).toString('ascii').trim();}finally{await handle.close();}
 if(!/^[a-f0-9]{64}$/.test(cid))return refused();
 const {runOwnedProcess}=await import(new URL('../verify-ui-platform-container.mjs',import.meta.url).href);
 const globals=['--host',text(endpoint.host),'--config',path(endpoint.configDirectory)];
 const result=await runOwnedProcess(path(object(receipt.dockerCLI).path),[...globals,'inspect',cid],{timeout:10000,maxOutputBytes:131072,stream:false},processOwnership);
 if(result.code!==0||result.signal!==null||result.stderr!==''||result.timedOut||result.outputExceeded||result.aborted)return refused();
 const terminal=admitLtmPrequietTerminal(receipt,command,cid,result.stdout);
 const inspectionDigest=createHash('sha256').update(canonicalSoakClaim(JSON.parse(result.stdout))).digest('hex');
 const removed=await runOwnedProcess(path(object(receipt.dockerCLI).path),[...globals,'rm',cid],{timeout:10000,maxOutputBytes:128,stream:false},processOwnership);
 if(removed.code!==0||removed.signal!==null||removed.stderr!==''||String(removed.stdout).trim()!==cid||removed.timedOut||removed.outputExceeded||removed.aborted)return refused();
 return {...terminal,inspectionDigest,helperTerminalVerified:true as const,ownedRemovalVerified:true as const};
 }catch{return refused();}}

/** Finite offline setup on one already-owned volume. Each retained helper must
 * have a verified terminal and exact removal before another helper starts. The
 * caller still owns first source start and public baseline/readiness. */
export async function runLtmPrequietOperations(prepared:unknown,configuration:unknown,operations:unknown,owner?:{assertPreparedInputs():Promise<unknown>},processOwnership: "isolated" | "reserved-supervisor" = "isolated"){try{
 if(!owner||typeof owner.assertPreparedInputs!=='function'||!Array.isArray(operations)||operations.length<1||operations.length>7)return refused();
 // Validate the entire bounded sequence before any side effect.
 for(const requested of operations)buildLtmPrequietCommand(prepared,configuration,requested);
 const results=[];
 for(const requested of operations){
  await owner.assertPreparedInputs();
  const executed=await executeLtmPrequietCommand(prepared,configuration,requested,processOwnership);
  await owner.assertPreparedInputs();
  const terminal=await reconcileLtmPrequietHelper(prepared,executed.terminalDescriptor,processOwnership);
  await owner.assertPreparedInputs();
  results.push({result:executed.result,terminal});
 }
 return {version:1,ownershipId:object(prepared).ownershipId,operations:results,helperTerminalVerified:true as const,productionCoverageMs:0 as const};
 }catch{return refused();}}

function namedSessionCookie(cookie:unknown){
 if(typeof cookie!=='string'||cookie.length>512)return false;
 const matched=/^(?:__Secure-)?ops_product\.session_token=([^;\s]+)$/.exec(cookie);if(!matched)return false;
 try{const decoded=decodeURIComponent(matched[1]!);return encodeURIComponent(decoded)===matched[1]&&/^[A-Za-z0-9_-]{32}\.[A-Za-z0-9+/]{43}=$/.test(decoded);}catch{return false;}
}

interface PrequietPublicLimits {maxRequests:number;maxResponseBytes:number;maxTotalResponseBytes:number;maxRequestBytes:number;maxParsedNodes:number;requestMs:number;origin?:string}
/** One bounded, sequential public baseline transport. It becomes permanently
 * unavailable at quiet. DTO validators belong to the specific public contract;
 * authenticated cookies remain private and never enter returned evidence. */
export function createLtmPrequietPublicClient(prepared:unknown,limits:PrequietPublicLimits){
 const failure=():never=>{throw Error('Prequiet public proof refused');};
 const receipt=object(prepared);uuid(receipt.ownershipId);const port=receipt.port;
 if(typeof port!=='number'||!Number.isSafeInteger(port)||port<1||port>65535)failure();
 const maxima={maxRequests:1000,maxResponseBytes:16*1024*1024,maxTotalResponseBytes:128*1024*1024,maxRequestBytes:65536,maxParsedNodes:1000000,requestMs:30000};
 for(const key of Object.keys(maxima) as (keyof typeof maxima)[])if(!Number.isSafeInteger(limits[key])||limits[key]<1||limits[key]>maxima[key])failure();
 const origin=`http://127.0.0.1:${port}`,requestOrigin=limits.origin??origin;if(!/^http:\/\/(127\.0\.0\.1|localhost):[0-9]{1,5}$/.test(requestOrigin))failure();
 const cookies=new Map<string,string>();let quiet=false,inFlight=false,requests=0,totalBytes=0,maxResponseChunkBytes=0;
 return {
  beginQuiet(){if(inFlight)failure();quiet=true;},
  async request<T>(actorId:string,route:string,options:{method:'GET'|'POST';body?:unknown;csrf?:string;expectedStatuses?:readonly number[]},validate:(value:unknown)=>T):Promise<T>{
   let acquired=false;let responseBody:ReadableStream<Uint8Array>|null|undefined;let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;let timer:ReturnType<typeof setTimeout>|undefined;
   try{
    if(quiet||inFlight||requests>=limits.maxRequests||typeof validate!=='function'||types.isProxy(validate)||types.isAsyncFunction(validate))failure();uuid(actorId);
    if(!cookies.has(actorId)&&cookies.size>=5)failure();
    if(typeof route!=='string'||route.length>2048||!route.startsWith('/')||route.startsWith('//')||/[\0\r\n#]/.test(route)||!['GET','POST'].includes(options.method))failure();
    const url=new URL(route,origin);if(url.origin!==origin)failure();
    const body=options.body===undefined?undefined:JSON.stringify(options.body);if(body!==undefined&&Buffer.byteLength(body)>limits.maxRequestBytes)failure();
    const statuses=options.expectedStatuses??[200,201];if(!statuses.length||statuses.length>8||statuses.some(status=>!Number.isSafeInteger(status)||status<200||status>=500))failure();
    const headers:Record<string,string>={accept:'application/json',origin:requestOrigin,connection:'close'};if(body!==undefined)headers['content-type']='application/json';if(cookies.get(actorId))headers.cookie=cookies.get(actorId)!;
    if(options.csrf!==undefined){if(!/^[A-Za-z0-9_-]{1,256}$/.test(options.csrf))failure();headers['x-csrf-token']=options.csrf;}
    inFlight=true;acquired=true;requests++;const controller=new AbortController();timer=setTimeout(()=>controller.abort(),limits.requestMs);
    const response=await fetch(url,{method:options.method,headers,body,signal:controller.signal,redirect:'error'});
    responseBody=response.body;
    if(!statuses.includes(response.status)||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')??''))failure();
    const advertised=response.headers.get('content-length');if(advertised!==null&&(!/^(0|[1-9][0-9]{0,9})$/.test(advertised)||Number(advertised)>limits.maxResponseBytes))failure();
    if(!response.body)failure();reader=response.body!.getReader();const chunks:Buffer[]=[];let bytes=0;
    while(true){const next=await reader.read();if(next.done)break;maxResponseChunkBytes=Math.max(maxResponseChunkBytes,next.value.length);if(next.value.length>limits.maxResponseBytes-bytes||next.value.length>limits.maxTotalResponseBytes-totalBytes)failure();bytes+=next.value.length;totalBytes+=next.value.length;chunks.push(Buffer.from(next.value));}
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,bytes));
    // Structural allocation census precedes JSON materialization. Count tokens
    // outside strings; full JSON grammar remains JSON.parse's responsibility.
    let quoted=false,escaped=false,nodes=1,depth=0;
    for(const char of raw){if(quoted){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char==='"')quoted=false;continue;}if(char==='"')quoted=true;else if(char==='{'||char==='['){if(++depth>32)failure();}else if(char==='}'||char===']')depth--;else if(char===','||char===':'){if(++nodes>limits.maxParsedNodes)failure();}}
    const decoded:unknown=JSON.parse(raw);let admitted:unknown=decoded;
    if(url.pathname==='/api/auth/sign-in/username'){
     const login=object(decoded),set=response.headers.getSetCookie();if(options.method!=='POST'||Object.keys(login).join(',')!=='success'||login.success!==true||set.length!==1||!namedSessionCookie(set[0]!.split(';',1)[0]!))failure();

    }
    const dto=validate(admitted);if(dto instanceof Promise)failure();
    const setCookies=response.headers.getSetCookie();if(setCookies.length>1)failure();if(setCookies.length){const cookie=setCookies[0]!.split(';',1)[0]!;if(!namedSessionCookie(cookie))failure();cookies.set(actorId,cookie);}else if(!cookies.has(actorId))cookies.set(actorId,'');
    return dto;
   }catch{return failure();}
   finally{clearTimeout(timer);if(reader){try{await reader.cancel();}catch{}}else if(responseBody){try{await responseBody.cancel();}catch{}}if(acquired)inFlight=false;}
  },
  async exerciseSubscriber(actorId:string,runId:string,afterCursor:number,slowDelayMs:number){
   let acquired=false,reader:ReadableStreamDefaultReader<Uint8Array>|undefined,timer:ReturnType<typeof setTimeout>|undefined;const abort=new AbortController();
   const startedAt=new Date().toISOString(),started=performance.now();let bytes=0,frames=0,lastCursor=afterCursor,maximumDeliveryLagMs=0;const chain=createHash('sha256');
   try{
    if(quiet||inFlight||requests>=limits.maxRequests||!cookies.get(uuid(actorId))||!Number.isSafeInteger(afterCursor)||afterCursor<0||!Number.isSafeInteger(slowDelayMs)||slowDelayMs<0||slowDelayMs>5000)failure();uuid(runId);
    acquired=true;inFlight=true;requests++;timer=setTimeout(()=>abort.abort(),limits.requestMs);
    const response=await fetch(origin+'/api/v1/app/operations/runs/'+runId+'/events?after='+afterCursor,{headers:{accept:'text/event-stream',origin:requestOrigin,cookie:cookies.get(actorId)!,connection:'close'},signal:abort.signal,redirect:'error'});
    if(response.status!==200||!/^text\/event-stream(?:;|$)/i.test(response.headers.get('content-type')??'')||!response.body)failure();reader=response.body!.getReader();
    if(slowDelayMs)await new Promise<void>((resolve,reject)=>{const delay=setTimeout(resolve,slowDelayMs);abort.signal.addEventListener('abort',()=>{clearTimeout(delay);reject(Error());},{once:true});});
    const decoder=new TextDecoder('utf-8',{fatal:true});let pending='';const {journalEventSchema}=await import('@airline/contracts');
    while(true){const part=await reader.read(),chunk=part.value;if(part.done||!chunk)return failure();if(chunk.length>limits.maxResponseBytes-bytes||chunk.length>limits.maxTotalResponseBytes-totalBytes)failure();bytes+=chunk.length;totalBytes+=chunk.length;pending+=decoder.decode(chunk,{stream:true});
     let end;while((end=pending.indexOf('\n\n'))>=0){const raw=pending.slice(0,end);pending=pending.slice(end+2);let lineCount=1;for(const char of raw)if(char==='\n'&&++lineCount>128)failure();if(++frames>256)failure();chain.update(raw+'\n\n');const lines=raw.split('\n'),event=lines.find(line=>line.startsWith('event: '))?.slice(7),data=lines.filter(line=>line.startsWith('data: ')).map(line=>line.slice(6)).join('\n');if(!data)continue;
      let quoted=false,escaped=false,nodes=1,depth=0;for(const char of data){if(quoted){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char==='"')quoted=false;continue;}if(char==='"')quoted=true;else if(char==='{'||char==='['){if(++depth>32)failure();}else if(char==='}'||char===']')depth--;else if(char===','||char===':'){if(++nodes>limits.maxParsedNodes)failure();}}
      const value=JSON.parse(data);if(event==='delivery.status'){const status=object(value);if(Object.keys(status).sort().join(',')!=='delayMs,headSequence,runId,schemaVersion'||status.schemaVersion!==1||status.runId!==runId||typeof status.headSequence!=='number'||!Number.isSafeInteger(status.headSequence)||status.headSequence<lastCursor||typeof status.delayMs!=='number'||status.delayMs<0||status.delayMs>limits.requestMs)failure();continue;}
      if(event!=='transaction')failure();const native=journalEventSchema.parse(value);if(native.runId!==runId||native.sequence!==lastCursor+1)failure();lastCursor=native.sequence;const lag=Date.now()-Date.parse(native.wallTime);if(lag<0||lag>limits.requestMs)failure();maximumDeliveryLagMs=Math.max(maximumDeliveryLagMs,lag);
      await reader.cancel();reader.releaseLock();reader=undefined;abort.abort();return {version:1,ownershipId:receipt.ownershipId,runDigest:createHash('sha256').update(runId).digest('hex'),afterCursor,lastCursor,slowDelayMs,startedAt,disconnectedAt:new Date().toISOString(),elapsedMs:performance.now()-started,maximumDeliveryLagMs,frames,bytes,frameChainDigest:chain.digest('hex'),subscriberDisconnected:true,productionCoverageMs:0 as const};
     }
    }
   }catch{return failure();}
   finally{clearTimeout(timer);abort.abort();if(reader){try{await reader.cancel();}catch{}reader.releaseLock();}if(acquired)inFlight=false;}
  },
  async saveSessions(directory:string){try{
   if(quiet||inFlight)failure();const {lstat,realpath,writeFile}=await import('node:fs/promises');const info=await lstat(directory);if(await realpath(directory)!==directory||!info.isDirectory()||info.uid!==process.getuid?.()||(info.mode&0o777)!==0o700)failure();
   await writeFile(join(directory,'public-sessions.json'),canonicalSoakClaim({version:1,ownershipId:receipt.ownershipId,cookies:[...cookies]})+'\n',{flag:'wx',mode:0o600});
  }catch{return failure();}},
  async restoreSessions(directory:string){try{
   if(quiet||inFlight||requests||cookies.size)failure();const {constants}=await import('node:fs');const {open,lstat,realpath}=await import('node:fs/promises');const parent=await lstat(directory);if(await realpath(directory)!==directory||!parent.isDirectory()||parent.uid!==process.getuid?.()||(parent.mode&0o777)!==0o700)failure();const file=await open(join(directory,'public-sessions.json'),constants.O_RDONLY|constants.O_NOFOLLOW);
   let value:unknown;try{const info=await file.stat();if(!info.isFile()||info.uid!==process.getuid?.()||(info.mode&0o777)!==0o600||info.size>8192||info.nlink!==1)failure();const bytes=Buffer.alloc(8193);const read=await file.read(bytes,0,8193,0),after=await file.stat();if(read.bytesRead!==info.size||info.size!==after.size||info.mtimeMs!==after.mtimeMs||info.ctimeMs!==after.ctimeMs)failure();value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,read.bytesRead)));}finally{await file.close();}
   const stored=object(value);if(stored.version!==1||stored.ownershipId!==receipt.ownershipId||!Array.isArray(stored.cookies)||stored.cookies.length>5)failure();
   for(const entry of stored.cookies as unknown[]){if(!Array.isArray(entry)||entry.length!==2)return failure();const actor=uuid(entry[0]);if(cookies.has(actor)||typeof entry[1]!=='string'||entry[1]!==''&&!namedSessionCookie(entry[1]))failure();cookies.set(actor,entry[1]);}
  }catch{return failure();}},
  census(){return {requests,responseBytes:totalBytes,maxResponseChunkBytes,quiet,productionCoverageMs:0 as const};}
 };
}
