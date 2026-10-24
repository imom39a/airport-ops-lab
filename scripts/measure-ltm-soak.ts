import {createHash,randomUUID} from 'node:crypto';
import {constants,closeSync,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readSync,realpathSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname,basename,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {environmentHealthSchema,environmentSelectionSchema,snapshotSchema,syntheticEnvironmentsSchema} from '@airline/contracts';
import {createMeasurementDockerOwner,MeasurementDockerError,measurementDockerStatsFailure,measurementStoppedStats,type MeasurementDockerInput} from './lib/ltm-soak-docker-owner.ts';
import {runLtmPrequietOperations,createLtmPrequietPublicClient} from './lib/ltm-soak-prequiet.ts';
import {collectOwnedSoakContainer,observeOwnedSoakResources} from './lib/ltm-soak-process.ts';
import {prepareDarwinHostProbe} from './lib/ltm-soak-host-owner.ts';
import {encodeSoakEffectClaim,canonicalSoakClaim,SoakProofError,decodeSoakResourceObservation,LTM_SOAK_PRODUCTION_PHASE_PLAN,LTM_SOAK_PRODUCTION_RESOURCE_LIMITS,LTM_SOAK_PRODUCTION_POLICY} from './lib/ltm-soak-result.ts';
import type {SoakTelemetryLine} from './lib/ltm-soak-telemetry.ts';
import {superviseSoakWriter} from './lib/ltm-soak-supervisor.ts';
import {captureLtmSoakSourceCopy} from './lib/ltm-soak-source-copy.ts';
import {freezeLtmSoakBaseline} from './lib/ltm-soak-baseline.ts';
import {verifySoakEffects,type SoakEffectAuditInput} from './lib/ltm-soak-effects.ts';
import {resumeOwnedSoakAttempt,type OwnedSoakResumeInput} from './lib/ltm-soak-resume.ts';
import {createSoakCoverageAccumulator} from './lib/ltm-soak-coverage.ts';
import {createSoakLedger,openSoakLedger,inspectSoakLedger,type SoakLedgerHeader} from './lib/ltm-soak-ledger.ts';
import {completeLtmSoakAttempt} from './lib/ltm-soak-completion.ts';
import type {SoakArtifactFile} from './lib/ltm-soak-artifacts.ts';
import {openLtmSoakResourceWriter} from './lib/ltm-soak-resource-writer.ts';
const failureSubstages=['source-capture','host-before','docker-stats','fresh-native','host-after','stats-decode','resource-envelope','resource-observe','resource-decode','resource-write','sample-context','host-write','sample-write','coverage','resource-limits'] as const;
type LtmSoakFailureSubstage=typeof failureSubstages[number];
/** First refusal only. Never retains submitted values or free-form diagnostics. */
export function createLtmSoakFailureBoundary(){
 let current:LtmSoakFailureSubstage='resource-observe',started=performance.now();
 let failure:{substage:LtmSoakFailureSubstage;category:'docker'|'host'|'proof'|'unknown';code:string;elapsedMs:number|null;statsFailure?:MeasurementDockerError["statsFailure"]}|undefined;
 let saved:Record<string,unknown>|undefined;
 const note=(substage:LtmSoakFailureSubstage)=>{if(!failureSubstages.includes(substage))throw Error('Failure boundary refused');current=substage;started=performance.now();};
 const capture=(error:unknown,substage=current)=>{if(failure)return;if(!failureSubstages.includes(substage))throw Error('Failure boundary refused');let category:'docker'|'host'|'proof'|'unknown'='unknown',code='UNKNOWN';
  if(error instanceof MeasurementDockerError&&['input','private-input','command','output-limit','deadline','ownership','not-prepared','terminal','transport','stats'].includes(error.reason)){category='docker';code=error.reason;}
  else if(error instanceof SoakProofError&&['input','ancestry','artifacts','telemetry','coverage','readiness','functional','effects'].includes(error.reason)){category='proof';code=error.reason;}
  else if(error instanceof Error&&['HOST_PROBE_UNAVAILABLE','HOST_WITNESS_UNAVAILABLE'].includes(error.message)){category='host';code=error.message;}
  const statsFailure=measurementDockerStatsFailure(error);failure={substage,category,code,...(statsFailure?{statsFailure}:{}),elapsedMs:substage===current?Math.min(432000000,Math.max(0,Math.round(performance.now()-started))):null};
 };
 return {note,capture,async run<T>(substage:LtmSoakFailureSubstage,operation:()=>Promise<T>){note(substage);try{return await operation();}catch(error){capture(error);throw error;}},
  witness(context:{sampleCount:number;sourceFailed:boolean;gracefulPause:boolean}){if(!failure)return undefined;if(!saved){if(!Number.isSafeInteger(context.sampleCount)||context.sampleCount<0||context.sampleCount>200000||typeof context.sourceFailed!=='boolean'||typeof context.gracefulPause!=='boolean')throw Error('Failure boundary refused');saved=Object.freeze({version:1,...failure,sampleCount:context.sampleCount,sourceFailed:context.sourceFailed,gracefulPause:context.gracefulPause,measurementHours:0});}return saved;}
 };
}
const refuse=():never=>{throw Error('Soak controller refused');};
/** Phase-local observation coordination. This receipt is admitted by the owned
 * collector, never by source EOF or an interrupt intent alone. */
export function createLtmSoakNativeSampler(input:{processInstanceId:string;current:()=>unknown;sourceFailed:()=>boolean}) {
 let terminalAdmitted=false,admittedTerminal:Record<string,unknown>|undefined;const normalStop=Object.freeze({kind:"admitted-phase-terminal"});
 return {
  stopAfterTerminal(value:unknown,expected:boolean){
   const result=object(value),transport=object(result.transport),terminal=object(result.terminal),capture=object(transport.capture);
   if(expected!==true||result.sourceProcessInstanceId!==input.processInstanceId||capture.status!=='captured'||transport.exitCode!==0||transport.signal!==null||transport.stdoutDrained!==true||transport.stderrDrained!==true||transport.transportComplete!==true||terminal.containerExitCode!==0||terminal.oomKilled!==false||terminal.transportComplete!==true||terminal.commandDigest!==transport.commandDigest||terminal.transportProcessId!==transport.processId||terminal.shutdownCompleteDigest!==result.shutdownCompleteDigest||typeof result.shutdownCompleteDigest!=='string'||!/^[a-f0-9]{64}$/.test(result.shutdownCompleteDigest))return refuse();
   admittedTerminal=terminal;terminalAdmitted=true;
  },
  async observe<T>(operation:()=>Promise<T>,signal?:AbortSignal):Promise<T|undefined>{
   let externalAbort=signal?.aborted===true;const aborted=()=>{if(!terminalAdmitted)externalAbort=true;};signal?.addEventListener('abort',aborted,{once:true});
   try{return await operation();}catch(error){
    if(error===normalStop&&terminalAdmitted){if(externalAbort)return refuse();return undefined;}
    const stopped=measurementStoppedStats(error);if(!stopped)throw error;
    const deadline=performance.now()+1500;
    for(;;){
     if(input.sourceFailed()||externalAbort||performance.now()>=deadline)return refuse();
     if(terminalAdmitted){
      for(const key of ['ownershipId','containerId','imageId','immutableInspectionDigest','terminalInspectionDigest','startedAt','finishedAt'])if(typeof stopped[key]!=='string'||stopped[key]!==admittedTerminal?.[key])return refuse();
      return undefined;
     }
     await delay(5);
    }
   }finally{signal?.removeEventListener('abort',aborted);}
  },
  async wait(signal:AbortSignal){const prior=input.current(),deadline=performance.now()+1500;for(;;){if(input.sourceFailed()||performance.now()>=deadline)return refuse();if(terminalAdmitted)throw normalStop;if(signal.aborted)return refuse();if(input.current()!==prior)return;await delay(5);}},
 };
}

const digest=(bytes:string|Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return refuse();return value as Record<string,unknown>;}
function privateInput(path:string,max:number){const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const stat=fstatSync(fd);if(!stat.isFile()||stat.uid!==process.getuid?.()||(stat.mode&0o777)!==0o600||stat.size>max)return refuse();const bytes=Buffer.alloc(stat.size);if(readSync(fd,bytes,0,bytes.length,0)!==bytes.length)return refuse();return JSON.parse(bytes.toString('utf8'));}finally{closeSync(fd);}}
function privateArtifact(path:string,name:string,role:SoakArtifactFile['role'],maximumBytes:number):SoakArtifactFile {
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const before=fstatSync(fd);if(!before.isFile()||before.nlink!==1||before.uid!==process.getuid?.()||(before.mode&0o777)!==0o600||before.size>maximumBytes)return refuse();const sha=createHash('sha256'),buffer=Buffer.alloc(65536);let offset=0;while(offset<before.size){const count=readSync(fd,buffer,0,Math.min(buffer.length,before.size-offset),offset);if(!count)return refuse();sha.update(buffer.subarray(0,count));offset+=count;}const after=fstatSync(fd);if(before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)return refuse();return {path,name,role,expectedDigest:sha.digest('hex'),maximumBytes};}finally{closeSync(fd);}
}
function publish(directory:string,name:string,value:unknown){const bytes=canonicalSoakClaim(value)+'\n';if(Buffer.byteLength(bytes)>2*1024*1024)return refuse();const fd=openSync(join(directory,name),'wx',0o600);try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}return {name,bytes:Buffer.byteLength(bytes),digest:digest(bytes)};}
export {LTM_SOAK_PRODUCTION_PHASE_PLAN,LTM_SOAK_PRODUCTION_RESOURCE_LIMITS,LTM_SOAK_PRODUCTION_POLICY};
export async function admitLtmSoakProductionApproval(input:unknown,expected:{sourceFingerprint:string;requirementFingerprint:string;planDigest:string;imageId:string;configurationHash:string}) {
 const approval=object(input);if(Object.keys(approval).sort().join(',')!=='approved,configurationHash,functionalConfigurationHash,functionalReference,imageId,phasePlan,planDigest,policy,requirementFingerprint,resourceLimits,sourceFingerprint,version'||approval.version!==1||approval.approved!==true)return refuse();
 for(const key of ['sourceFingerprint','requirementFingerprint','planDigest','imageId','configurationHash'] as const)if(approval[key]!==expected[key])return refuse();
 if(canonicalSoakClaim(approval.phasePlan)!==canonicalSoakClaim(LTM_SOAK_PRODUCTION_PHASE_PLAN)||canonicalSoakClaim(approval.resourceLimits)!==canonicalSoakClaim(LTM_SOAK_PRODUCTION_RESOURCE_LIMITS)||canonicalSoakClaim(approval.policy)!==canonicalSoakClaim(LTM_SOAK_PRODUCTION_POLICY)||typeof approval.functionalConfigurationHash!=='string'||!/^[a-f0-9]{64}$/.test(approval.functionalConfigurationHash)||Buffer.byteLength(canonicalSoakClaim(approval.functionalReference))>1048576)return refuse();
 const module=await import('./verify-ltm-portable.ts');await module.verifyLtmPortableReference(approval.functionalReference as Parameters<typeof module.verifyLtmPortableReference>[0],{sourceFingerprint:expected.sourceFingerprint,requirementFingerprint:expected.requirementFingerprint,planDigest:expected.planDigest,imageId:expected.imageId,configurationHash:approval.functionalConfigurationHash});
 return approval;
}

/** Read the administrator's baseline through the same public transport as participants. */
export async function readLtmSoakAdministratorSelection(
 client: ReturnType<typeof createLtmPrequietPublicClient>, actorId: string, csrf: string,
 selected: ReturnType<typeof environmentSelectionSchema.parse>,
) {
 const readonly = await client.request(actorId, `/api/v1/app/operations/environments/${selected.environmentId}/select`,
  {method:'POST',body:{},csrf}, value => environmentSelectionSchema.parse(value));
 if (readonly.environmentId !== selected.environmentId || readonly.workspaceId !== selected.workspaceId
  || readonly.runId !== selected.runId || readonly.bindingGeneration !== selected.bindingGeneration
  || readonly.role !== 'observer' || readonly.participationVersion !== 0) return refuse();
 return readonly;
}

export function openLtmSoakSampleWriter(input:{path:string;measurementId:string;maxBytes:number;maxSamples:number}) {
 if(resolve(input.path)!==input.path||!Number.isSafeInteger(input.maxBytes)||input.maxBytes<1||input.maxBytes>128*1024*1024||!Number.isSafeInteger(input.maxSamples)||input.maxSamples<1||input.maxSamples>200000||!/^[a-f0-9-]{36}$/.test(input.measurementId))return refuse();
 const parent=resolve(input.path,'..'),parentStat=lstatSync(parent);if(realpathSync(parent)!==parent||!parentStat.isDirectory()||parentStat.uid!==process.getuid?.()||(parentStat.mode&0o777)!==0o700)return refuse();
 const prefix=Buffer.from(JSON.stringify({version:1,measurementId:input.measurementId}).slice(0,-1)+',"samples":['),suffix=Buffer.from(']}\n');if(prefix.length+suffix.length>input.maxBytes)return refuse();
 const fd=openSync(input.path,'wx',0o600),identity=fstatSync(fd),sha=createHash('sha256');let bytes=0,samples=0,closed=false;
 const write=(data:Buffer)=>{writeFileSync(fd,data);sha.update(data);bytes+=data.length;};write(prefix);
 const stable=()=>{const current=lstatSync(input.path),directory=lstatSync(parent);if(closed||current.ino!==identity.ino||current.dev!==identity.dev||current.nlink!==1||(current.mode&0o777)!==0o600||directory.ino!==parentStat.ino||directory.dev!==parentStat.dev||(directory.mode&0o777)!==0o700)throw Error('Sample stream refused');};
 return {
 append(value:Record<string,unknown>){stable();const keys=['storageLineDigest','hostLineDigest','emittedAtMs','receivedAtMs','hostMonotonicNs','vmMonotonicNs','hostBootId','vmBootId','sourceLineDigest','progressLineDigest','processInstanceId','hadTraffic','hostMemoryBytes','containerMemoryBytes','storageBytes','databaseBytes'];
  if(samples>=input.maxSamples||Object.getPrototypeOf(value)!==Object.prototype||Reflect.ownKeys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)||!Object.hasOwn(Object.getOwnPropertyDescriptor(value,key)!,'value')))throw Error('Sample stream refused');
  for(const key of keys){const item=value[key];if(key==='hadTraffic'){if(typeof item!=='boolean')throw Error('Sample stream refused');}else if(['emittedAtMs','receivedAtMs','hostMemoryBytes','containerMemoryBytes','storageBytes','databaseBytes'].includes(key)){if(typeof item!=='number'||!Number.isSafeInteger(item)||item<0)throw Error('Sample stream refused');}else if(typeof item!=='string'||item.length>128||Buffer.byteLength(item)>128)throw Error('Sample stream refused');}
  const encoded=Buffer.from((samples?',':'')+canonicalSoakClaim(value));if(encoded.length>2048||bytes+encoded.length+suffix.length>input.maxBytes)throw Error('Sample stream refused');write(encoded);samples++;
 },
 close(){stable();write(suffix);fsyncSync(fd);closeSync(fd);closed=true;return {path:input.path,bytes,digest:sha.digest('hex'),samples,productionCoverageMs:0 as const};},
 abort(){if(!closed){closeSync(fd);closed=true;}}
 };
}

interface Account {username:string;name:string;email:string;password:string;employee:Record<string,unknown>}
/** Actual owned deployment composition. Controlled readiness runs never earn
 * elapsed production and cannot be used by the completed-result verifier. */
export async function runLtmSoakController(input:unknown,processOwnership:"isolated"|"reserved-supervisor"="isolated"){
 process.umask(0o077);let owner:ReturnType<typeof createMeasurementDockerOwner>|undefined;
 let running:Promise<Awaited<ReturnType<typeof collectOwnedSoakContainer>>>|undefined;
 let ledger:ReturnType<typeof createSoakLedger>|undefined;
 let gracefulPause=false;const pause=()=>{gracefulPause=true;interrupt.abort();};process.on('SIGTERM',pause);process.on('SIGINT',pause);
 const failureBoundary=createLtmSoakFailureBoundary();let failureSampleCount=0,failureSourceFailed=false;
 let stage='input',failureDirectory:string|undefined;let interrupt=new AbortController();let openHostFd:number|undefined;let sampler:ReturnType<typeof setTimeout>|undefined;let sampleWriter:ReturnType<typeof openLtmSoakSampleWriter>|undefined;
 try{
  const row=object(input);
  const production=row.mode==='production-pilot';
  if(!production&&row.mode!=='controlled-readiness'||Object.keys(row).sort().join(',')!==(production?'accounts,configuration,docker,manifest,mode,planPath,readinessApprovalPath':'accounts,configuration,docker,manifest,mode,planPath,stopAfterMs'))return refuse();
  const docker=object(row.docker) as unknown as MeasurementDockerInput,configuration=object(row.configuration),accounts=row.accounts;
  if(!Array.isArray(accounts)||accounts.length!==5||!production&&(typeof row.stopAfterMs!=='number'||!Number.isSafeInteger(row.stopAfterMs)||row.stopAfterMs<1000||row.stopAfterMs>900000)||typeof row.planPath!=='string')return refuse();
  const directory=docker.directory,stat=lstatSync(directory);
  if(realpathSync(directory)!==directory||!stat.isDirectory()||stat.uid!==process.getuid?.()||(stat.mode&0o777)!==0o700)return refuse();
  failureDirectory=directory;stage='pins';const planBytes=privateOrTrackedPlan(resolve(row.planPath));if(!planBytes.equals(privateOrTrackedPlan(resolve('docs/agents/acceptance/ltm-airlines.json'))))return refuse();const plan=object(JSON.parse(planBytes.toString()));
  const module=await import(new URL('./lib/acceptance-store.mjs',import.meta.url).href),store=module.evidenceStore(process.cwd());
  const [source,requirements]=await Promise.all([store.fingerprint(plan.sourceInputs),store.fingerprint(plan.requirementInputs)]);
  if(docker.sourceFingerprint!==source.fingerprint||docker.requirementFingerprint!==requirements.fingerprint||docker.planDigest!==digest(planBytes))return refuse();
  const approval=production?await admitLtmSoakProductionApproval(privateInput(String(row.readinessApprovalPath),2*1024*1024),{sourceFingerprint:source.fingerprint,requirementFingerprint:requirements.fingerprint,planDigest:docker.planDigest,imageId:docker.imageId,configurationHash:docker.configurationHash}):undefined;
  if(production&&(docker.memoryBytes!==LTM_SOAK_PRODUCTION_RESOURCE_LIMITS.containerMemoryBytes||docker.nanoCpus!==LTM_SOAK_PRODUCTION_RESOURCE_LIMITS.nanoCpus))return refuse();
  const safeAccounts=accounts.map(value=>{const account=object(value);if(Object.keys(account).sort().join(',')!=='email,employee,name,password,username'||typeof account.username!=='string'||typeof account.name!=='string'||typeof account.email!=='string'||typeof account.password!=='string')return refuse();object(account.employee);return account as unknown as Account;});
  if(new Set(safeAccounts.map(a=>a.username)).size!==5)return refuse();
  const profileRoles=safeAccounts.map(account=>{const employee=account.employee;if(!Array.isArray(employee.workspaces))return refuse();if(employee.workspaces.length===0){if(employee.tenantRole!=='tenant-admin')return refuse();return {role:'administrator' as const};}if(employee.tenantRole!=='member'||employee.workspaces.length!==2)return refuse();const operations=employee.workspaces.map(object).find(workspace=>workspace.environment==='operations'),scenarios=employee.workspaces.map(object).find(workspace=>workspace.environment==='scenarios');if(!operations||!scenarios||!['facilitator','airport-agent','observer'].includes(String(operations.role))||operations.participation!==operations.role||scenarios.role!==operations.role||scenarios.participation!==operations.participation)return refuse();return {role:operations.role as SoakEffectAuditInput['scope']['actors'][number]['role'],participation:operations.participation as 'facilitator'|'airport-agent'|'observer'};});
  if(profileRoles.filter(p=>p.role==='administrator').length!==1||profileRoles.filter(p=>p.role==='facilitator').length!==1||profileRoles.filter(p=>p.role==='airport-agent').length!==2||profileRoles.filter(p=>p.role==='observer').length!==1)return refuse();

  const telemetryDirectory=join(directory,'telemetry'),resourceDirectory=join(directory,'resources'),hostDirectory=join(directory,'host');
  for(const path of [hostDirectory])mkdirSync(path,{mode:0o700});
  stage='host';const hostPins=await prepareDarwinHostProbe(hostDirectory);publish(directory,'host-pins.json',hostPins);
  stage='prepare';owner=createMeasurementDockerOwner(docker,processOwnership);const prepared=await owner.prepare();publish(directory,'prepared.json',prepared);
  const cliConfiguration={...configuration,stage:'prequiet',attemptDirectory:directory};
  stage='accounts';const created=[];
  for(const account of safeAccounts){const outcomes=await runLtmPrequietOperations(prepared,cliConfiguration,[{kind:'create-account',username:account.username,input:JSON.stringify({name:account.name,email:account.email,password:account.password})}],owner,processOwnership);created.push(object(outcomes.operations[0]!.result));publish(directory,'prequiet-account-'+String(created.length).padStart(2,'0')+'.json',outcomes);}
  const manifest={...object(row.manifest),employees:created.map((account,index)=>({...safeAccounts[index]!.employee,username:account.username,actorId:account.actorId}))};
  const manifestBytes=JSON.stringify(manifest);publish(directory,'manifest.json',manifest);
  stage='plan';const planned=await runLtmPrequietOperations(prepared,cliConfiguration,[{kind:'plan',input:manifestBytes}],owner,processOwnership),planResult=object(planned.operations[0]!.result);
  stage='provision';const applied=await runLtmPrequietOperations(prepared,cliConfiguration,[{kind:'apply',input:manifestBytes,digest:planResult.digest}],owner,processOwnership),provisioning=object(applied.operations[0]!.result);
  if(provisioning.status!=='complete')return refuse();publish(directory,'provisioning.json',provisioning);
  let sourceStarted=false,sourceFailed=false,trafficVersion=0,lastSampleTrafficVersion=0;
  const nativeRows=new Map<string,SoakTelemetryLine>();let progressLine:SoakTelemetryLine|undefined,storageLine:SoakTelemetryLine|undefined,hostLine:SoakTelemetryLine|undefined;
  const sourceOwner=owner,stopAfterMs=production?LTM_SOAK_PRODUCTION_PHASE_PLAN.maxAttemptMs:row.stopAfterMs as number;
  let sourceStartedMonotonicMs=0;const startSource=async(captureDirectory:string)=>{sourceStartedMonotonicMs=performance.now();sourceStarted=false;sourceFailed=false;nativeRows.clear();progressLine=undefined;storageLine=undefined;hostLine=undefined;running=collectOwnedSoakContainer({owner:sourceOwner,directory:captureDirectory,maxDurationMs:stopAfterMs+60000,maxSilenceMs:60000,maxDrainMs:10000,stopAfterMs,interruptSignal:interrupt.signal,
   limits:{maxLineBytes:8192,maxSegmentBytes:8*1024*1024,maxTotalBytes:production?4*1024*1024*1024:64*1024*1024,maxSegments:production?512:128},onLine:line=>{if(['connection-open','http-request','http-upgrade'].includes(String(line.row.kind))){if(++trafficVersion>200000)return refuse();}if(line.row.kind==='runtime-progress'){sourceStarted=true;progressLine=line;}if(line.row.kind==='runtime-storage')storageLine=line;if(line.row.kind==='runtime-host')hostLine=line;if(line.row.kind==='native-save'){const run=String(object(object(line.row.body).runRef).value);if(!nativeRows.has(run)&&nativeRows.size>=128)return refuse();nativeRows.set(run,line);}}});
  void running.catch(error=>{sourceFailed=true;failureSourceFailed=true;failureBoundary.capture(error,'source-capture');});
  const startedDeadline=performance.now()+60000;
  while(!sourceStarted){if(sourceFailed||performance.now()>=startedDeadline)return refuse();await delay(100);}
  };
  stage='start';await startSource(telemetryDirectory);
  const client=createLtmPrequietPublicClient(prepared,{maxRequests:1000,maxResponseBytes:16*1024*1024,maxTotalResponseBytes:128*1024*1024,maxRequestBytes:65536,maxParsedNodes:1000000,requestMs:30000,origin:String(configuration.origin)});
  stage='login';const sessions=[];
  for(const [index,account]of created.entries()){
   const actorId=String(account.actorId),named=safeAccounts[index]!;
   await client.request(actorId,'/api/auth/sign-in/username',{method:'POST',body:{username:named.username,password:named.password}},value=>{const login=object(value);if(Object.keys(login).join(',')!=='success'||login.success!==true)return refuse();return {success:true};});
   const session=await client.request(actorId,'/api/v1/app/session',{method:'GET'},value=>{const view=object(value),identity=object(view.identity);if(view.contractVersion!==1||identity.actorId!==actorId||identity.userId!==account.userId||identity.username!==named.username||typeof view.csrfToken!=='string'||!/^[a-f0-9]{64}$/.test(view.csrfToken))return refuse();return {actorId,userId:account.userId,username:named.username,csrfToken:view.csrfToken};});sessions.push(session);
  }
  await client.saveSessions(directory);
  stage='baseline';const operations=object(object(provisioning.workspaces).operations),workspaceId=String(operations.workspaceId),environmentId=String(operations.environmentId),facilitatorIndex=safeAccounts.findIndex(account=>JSON.stringify(account.employee).includes('facilitator'));
  if(facilitatorIndex<0)return refuse();const facilitator=sessions[facilitatorIndex]!;
  const environments=await client.request(facilitator.actorId,`/api/v1/app/operations/environments?workspaceId=${workspaceId}`,{method:'GET'},value=>syntheticEnvironmentsSchema.parse(value));
  if(!environments.environments.some(environment=>environment.id===environmentId&&environment.workspaceId===workspaceId))return refuse();
  const selected=await client.request(facilitator.actorId,`/api/v1/app/operations/environments/${environmentId}/select`,{method:'POST',body:{},csrf:facilitator.csrfToken},value=>environmentSelectionSchema.parse(value));
  for(const [index,session]of sessions.entries()){
   if(profileRoles[index]!.role==='administrator'){await readLtmSoakAdministratorSelection(client,session.actorId,session.csrfToken,selected);}
   else {const shared=await client.request(session.actorId,`/api/v1/app/operations/environments/${environmentId}/select`,{method:'POST',body:{},csrf:session.csrfToken},value=>environmentSelectionSchema.parse(value));if(shared.runId!==selected.runId||shared.environmentId!==environmentId)return refuse();}
  }
  const health=await client.request(facilitator.actorId,`/api/v1/app/operations/environments/${environmentId}/health?runId=${selected.runId}`,{method:'GET'},value=>environmentHealthSchema.parse(value));
  if(health.runId!==selected.runId||health.scheduler.faulted)return refuse();
  const snapshot=await client.request(facilitator.actorId,`/api/v1/app/operations/runs/${selected.runId}/snapshot`,{method:'GET'},value=>snapshotSchema.parse(value));
  const copyConfiguration={envFile:String(configuration.envFile),configDirectory:String(configuration.configDirectory),attemptDirectory:directory};
  const copyLimits={maxRawBytes:2*1024*1024*1024,maxDurationMs:120000,operationMs:30000,maxOutputBytes:131072};
  // Controlled regression verifies the formerly failing live backup boundary
  // on the fixed producer. Production uses the stopped baseline below.
  if(!production){stage='controlled-online-backup';const onlineBackup=await captureLtmSoakSourceCopy({owner,prepared,stage:'before-quiet',directory:join(directory,'online-backup-regression'),configuration:copyConfiguration,limits:copyLimits},processOwnership);publish(directory,'online-backup-regression.json',onlineBackup);}
  // A verified stopped raw set avoids touching an actively mapped SQLite WAL
  // index. This prequiet segment earns zero time and cannot bridge quiet spans.
  stage='baseline-stop';interrupt.abort();const baselineTerminal=await running!;publish(directory,'baseline-terminal.json',baselineTerminal);
  stage='baseline-copy';const baselineCopy=await captureLtmSoakSourceCopy({owner,prepared,stage:'after-stop',directory:join(directory,'baseline-copy'),configuration:{...copyConfiguration,sourceTerminal:baselineTerminal.terminal},limits:copyLimits},processOwnership);publish(directory,'baseline-copy.json',baselineCopy);
  stage='baseline-audit';const baselineAudit=await freezeLtmSoakBaseline({physicalFormat:7,databasePath:baselineCopy.normalizedPath,databaseDigest:baselineCopy.normalizedDigest,provisioning,manifestJson:manifestBytes,accounts:created.map((account,index)=>({actorId:String(account.actorId),userId:String(account.userId),username:String(account.username),...profileRoles[index]!})),selected,plannedOriginals:[]});publish(directory,'baseline-effects.json',baselineAudit);
  publish(directory,'public-baseline.json',{version:1,sessions:sessions.map(({csrfToken:_private,...session})=>session),selected,health,snapshotDigest:digest(canonicalSoakClaim(snapshot)),requestCensus:client.census(),productionCoverageMs:0});
  const coverage=createSoakCoverageAccumulator({maxSamples:200000,maxGapMs:5000,maxDriftMs:500});
  const header:SoakLedgerHeader={version:1,measurementId:prepared.ownershipId,sourceFingerprint:source.fingerprint,requirementFingerprint:requirements.fingerprint,planDigest:docker.planDigest,imageId:prepared.imageId,configDigest:prepared.configurationHash,datasetDigest:digest(environmentId),scopeDigest:digest(canonicalSoakClaim(baselineAudit.scope)),actorsDigest:digest(canonicalSoakClaim(baselineAudit.scope.actors)),resourcesDigest:digest(canonicalSoakClaim(LTM_SOAK_PRODUCTION_RESOURCE_LIMITS)),coveragePolicyDigest:digest(canonicalSoakClaim(LTM_SOAK_PRODUCTION_POLICY)),maxRecordBytes:4096,maxRecords:4096};
  ledger=createSoakLedger(join(directory,'ledger'),header);publish(directory,'header.json',header);
  let phase=1;const sourceSegments=[baselineTerminal];const subscriberReceipts:unknown[]=[];
  stage='restart';interrupt=new AbortController();await startSource(join(directory,'telemetry-after-baseline'));
  stage='passive';let samplerInterrupt=new AbortController();let nativeSampler=createLtmSoakNativeSampler({processInstanceId:String(progressLine!.row.processInstanceId),current:()=>nativeRows.get(digest(selected.runId)),sourceFailed:()=>sourceFailed});const resourceWriter=openLtmSoakResourceWriter({directory:resourceDirectory,maxSegmentBytes:8*1024*1024,maxTotalBytes:2*1024*1024*1024,maxSegments:1000,maxObservations:200000});let sampleCount=0,sampling:Promise<void>|undefined,resourceFailed=false,previousHostObservation:{raw:string;digest:string}|undefined;sampleWriter=openLtmSoakSampleWriter({path:join(directory,'samples.json'),measurementId:prepared.ownershipId,maxBytes:128*1024*1024,maxSamples:200000});const hostRawPath=join(directory,'host.raw'),hostFd=openSync(hostRawPath,'wx',0o600);openHostFd=hostFd;
  const sample=()=>{const sampleStarted=performance.now();sampling=failureBoundary.run('resource-observe',async()=>{if(!owner||sampleCount>=(production?200000:300))return refuse();const resource=await nativeSampler.observe(()=>observeOwnedSoakResources(owner!,hostPins,()=>nativeSampler.wait(samplerInterrupt.signal),failureBoundary.note),samplerInterrupt.signal);if(!resource)return;failureBoundary.note('resource-decode');const admitted=await decodeSoakResourceObservation(resource,{ownershipId:prepared.ownershipId,containerId:prepared.containerId,containerName:prepared.containerName,helperBinaryDigest:hostPins.binarySha256,writerProcessId:process.pid});failureBoundary.note('resource-write');resourceWriter.append(resource);sampleCount++;failureSampleCount=sampleCount;failureBoundary.note('sample-context');
    const native=nativeRows.get(digest(selected.runId));if(!native||!progressLine||!storageLine||!hostLine)return refuse();
    const storage=object(storageLine.row.body),host=object(hostLine.row.body),receivedAtMs=Date.now();
    const vmMonotonicNs=native.row.monotonicNs,processInstanceId=native.row.processInstanceId,databaseBytes=storage.databaseBytes;if(typeof vmMonotonicNs!=='string'||typeof processInstanceId!=='string'||typeof databaseBytes!=='number')return refuse();
    failureBoundary.note('host-write');writeFileSync(hostFd,resource.hostAfter.raw);previousHostObservation={raw:resource.hostAfter.raw,digest:digest(resource.hostAfter.raw)};
    const observedTraffic=!production||phase===1||trafficVersion!==lastSampleTrafficVersion;lastSampleTrafficVersion=trafficVersion;
    const sampleObservation={storageLineDigest:digest(storageLine.bytes),hostLineDigest:admitted.hostLineDigest,emittedAtMs:Date.parse(String(native.row.emittedAt)),receivedAtMs,hostMonotonicNs:admitted.host.continuousBeforeNs,vmMonotonicNs,hostBootId:admitted.host.bootRef,vmBootId:'sha256:'+String(object(host.kernelBootRef).value),sourceLineDigest:digest(native.bytes),progressLineDigest:digest(progressLine.bytes),processInstanceId,hadTraffic:observedTraffic,hostMemoryBytes:admitted.writerRssBytes,containerMemoryBytes:admitted.containerMemoryUpperBytes,storageBytes:Number(storage.databaseBytes)+Number(storage.walBytes)+Number(storage.shmBytes),databaseBytes};
    failureBoundary.note('sample-write');sampleWriter!.append(sampleObservation);failureBoundary.note('coverage');coverage.append({sample:sampleObservation,source:native.row,host:admitted.host,progress:progressLine.row,observedTraffic:sampleObservation.hadTraffic});
    failureBoundary.note('resource-limits');if(production&&(sampleObservation.containerMemoryBytes>LTM_SOAK_PRODUCTION_RESOURCE_LIMITS.containerMemoryBytes||sampleObservation.hostMemoryBytes>LTM_SOAK_PRODUCTION_RESOURCE_LIMITS.writerRssBytes||sampleObservation.storageBytes>LTM_SOAK_PRODUCTION_RESOURCE_LIMITS.storageBytes||Number(sampleObservation.databaseBytes)>LTM_SOAK_PRODUCTION_RESOURCE_LIMITS.databaseQualificationBytes))return refuse();
    if(production&&(phase===1&&coverage.summary().coveredMs>=LTM_SOAK_PRODUCTION_PHASE_PLAN.serviceCoveredBeforeInterruptMs||phase===2&&coverage.summary().targetsReached))interrupt.abort();}).catch(()=>{resourceFailed=true;interrupt.abort();}).finally(()=>{if(!interrupt.signal.aborted&&!sourceFailed)sampler=setTimeout(sample,Math.max(0,3000-(performance.now()-sampleStarted)));});};sample();
  // Baseline effect and copied-source audit are required before a production
  // quiet gate. This controlled run deliberately carries no readiness claim.
  stage='measured-subscribers';const subscriberDeadline=performance.now()+10000;while(!gracefulPause&&!nativeRows.has(digest(selected.runId))){if(sourceFailed||performance.now()>subscriberDeadline)return refuse();await delay(5);}
  for(const slowDelayMs of [0,LTM_SOAK_PRODUCTION_PHASE_PLAN.subscriberDelayMs]){if(gracefulPause)break;const cursor=Number(object(nativeRows.get(digest(selected.runId))!.row.body).journalCursor);subscriberReceipts.push(await client.exerciseSubscriber(facilitator.actorId,selected.runId,cursor,slowDelayMs));}publish(directory,'subscriber-receipts.json',{version:1,receipts:subscriberReceipts,productionCoverageMs:0});
  stage='terminal';let terminal=await running!;clearTimeout(sampler);nativeSampler.stopAfterTerminal(terminal,gracefulPause||performance.now()-sourceStartedMonotonicMs>=stopAfterMs||(production&&phase===1&&coverage.summary().coveredMs>=LTM_SOAK_PRODUCTION_PHASE_PLAN.serviceCoveredBeforeInterruptMs));samplerInterrupt.abort();interrupt.abort();if(sampling)await sampling;sourceSegments.push(terminal);
  const savePause=()=>{if(!ledger||!previousHostObservation||resourceFailed)return refuse();fsyncSync(hostFd);closeSync(hostFd);openHostFd=undefined;publish(directory,'resources-manifest.json',resourceWriter.close());publish(directory,'samples-manifest.json',sampleWriter!.close());sampleWriter=undefined;publish(directory,'terminal.json',terminal);const now=Date.now(),record=ledger.append({kind:'observation',emittedAtMs:now,receivedAtMs:now,artifactDigest:digest(canonicalSoakClaim(terminal))});const prefix={sequence:record.sequence,digest:record.digest};ledger.close();ledger=undefined;publish(directory,'pause-candidate.json',{version:1,header,prefix,previousPrepared:prepared,previousHostObservation,sourceTerminal:terminal.terminal,hostPins,productionCoverageMs:0});return {version:1,kind:'gracefully-paused-source',productionCoverageMs:0};};
  if(gracefulPause)return savePause();
  if(production){
   if(resourceFailed||coverage.summary().coveredMs<LTM_SOAK_PRODUCTION_PHASE_PLAN.serviceCoveredBeforeInterruptMs)return refuse();publish(directory,'interruption-terminal.json',terminal);const now=Date.now();ledger!.append({kind:'observation',emittedAtMs:now,receivedAtMs:now,artifactDigest:digest(canonicalSoakClaim(terminal))});
   stage='interruption-copy';const interruptedCopy=await captureLtmSoakSourceCopy({owner,prepared,stage:'after-stop',directory:join(directory,'interruption-copy'),configuration:{...copyConfiguration,sourceTerminal:terminal.terminal},limits:copyLimits},processOwnership);publish(directory,'interruption-copy.json',interruptedCopy);
   const interruptedEffects={...baselineAudit,databasePath:interruptedCopy.normalizedPath,databaseDigest:interruptedCopy.normalizedDigest};const interruptedAudit=await verifySoakEffects(interruptedEffects);if(!interruptedAudit.complete)return refuse();publish(directory,'interruption-effects.json',interruptedEffects);publish(directory,'interruption-audit.json',interruptedAudit);
   phase=2;interrupt=new AbortController();stage='quiet-restart';await startSource(join(directory,'telemetry-unattended'));
   const restoredDeadline=performance.now()+15000;while(!nativeRows.has(digest(selected.runId))){if(sourceFailed||performance.now()>restoredDeadline)return refuse();await delay(5);}const responseStarted=performance.now();
   const recoveredHealth=await client.request(facilitator.actorId,`/api/v1/app/operations/environments/${environmentId}/health?runId=${selected.runId}`,{method:'GET'},value=>environmentHealthSchema.parse(value));
   if(recoveredHealth.runId!==selected.runId||recoveredHealth.scheduler.faulted||recoveredHealth.maintenance.active||recoveredHealth.clock.effectiveState!=='running'||recoveredHealth.clock.speed!==1||recoveredHealth.generation.availability!=='available'||recoveredHealth.generation.status!=='ready'||!recoveredHealth.generation.continuousHorizonUntil)return refuse();
   publish(directory,'recovered-health.json',{version:1,health:recoveredHealth,responseLatencyMs:performance.now()-responseStarted,processInstanceId:nativeRows.get(digest(selected.runId))!.row.processInstanceId,observedAt:new Date().toISOString(),productionCoverageMs:0});client.beginQuiet();samplerInterrupt=new AbortController();nativeSampler=createLtmSoakNativeSampler({processInstanceId:String(progressLine!.row.processInstanceId),current:()=>nativeRows.get(digest(selected.runId)),sourceFailed:()=>sourceFailed});sample();
   stage='quiet-terminal';terminal=await running!;clearTimeout(sampler);nativeSampler.stopAfterTerminal(terminal,gracefulPause||performance.now()-sourceStartedMonotonicMs>=stopAfterMs||coverage.summary().targetsReached);samplerInterrupt.abort();interrupt.abort();if(sampling)await sampling;sourceSegments.push(terminal);if(gracefulPause)return savePause();if(!coverage.summary().targetsReached)return refuse();
  }

  fsyncSync(hostFd);closeSync(hostFd);openHostFd=undefined;if(resourceFailed)return refuse();publish(directory,'resources-manifest.json',resourceWriter.close());publish(directory,'samples-manifest.json',sampleWriter.close());sampleWriter=undefined;publish(directory,'terminal.json',terminal);publish(directory,'coverage.json',coverage.summary());publish(directory,'segments.json',{version:1,segments:sourceSegments.map(segment=>({processInstanceId:segment.sourceProcessInstanceId,prepared,terminal:segment.terminal,transport:segment.transport}))});
  stage='final-copy';const finalCopy=await captureLtmSoakSourceCopy({owner,prepared,stage:'after-stop',directory:join(directory,'final-copy'),configuration:{...copyConfiguration,sourceTerminal:terminal.terminal},limits:copyLimits},processOwnership);publish(directory,'final-copy.json',finalCopy);
  stage='final-audit';const finalEffects={...baselineAudit,databasePath:finalCopy.normalizedPath,databaseDigest:finalCopy.normalizedDigest},finalAudit=await verifySoakEffects(finalEffects);publish(directory,'final-effects.json',finalEffects);publish(directory,'final-audit.json',finalAudit);
  if(!finalAudit.complete||['duplicateEffects','forbiddenEmployeeEffects','invariantViolations','unclassifiedRows','unsettledOriginals'].some(key=>finalAudit[key as keyof typeof finalAudit]!==0))return refuse();
  if(production){
   if(!approval||!ledger||resourceFailed||!coverage.summary().targetsReached)return refuse();
   publish(directory,'functional-reference.json',approval.functionalReference);
   const resourcesManifest=privateInput(join(directory,'resources-manifest.json'),1024*1024) as {artifacts:{name:string;bytes:number;digest:string}[]};
   const readiness={version:1,approved:true,sourceFingerprint:header.sourceFingerprint,requirementFingerprint:header.requirementFingerprint,planDigest:header.planDigest,imageId:header.imageId,measurementId:header.measurementId,functionalDigest:privateArtifact(join(directory,'functional-reference.json'),'functional-reference.json','functional',67108864).expectedDigest,functionalConfigurationHash:approval.functionalConfigurationHash,effectsScopeDigest:header.scopeDigest,pilotRunDigest:digest(selected.runId),resourceLimits:LTM_SOAK_PRODUCTION_RESOURCE_LIMITS,witnesses:{resourcesFiles:resourcesManifest.artifacts.map(artifact=>artifact.name),segmentsFile:'segments.json',hostPinsFile:'host-pins.json',writerStartFile:'writer-start.json',writerTerminalFile:'writer-terminal.json',sourceCopies:[{file:'baseline-copy.json',databaseFile:'baseline.sqlite',processInstanceId:baselineTerminal.sourceProcessInstanceId},{file:'final-copy.json',databaseFile:'final.sqlite',processInstanceId:terminal.sourceProcessInstanceId}],pilotPhasesFile:'pilot-phases.json'}};
   publish(directory,'readiness.json',readiness);
   for(const [name,databaseFile,audit]of [['baseline-effect-claim.json','baseline.sqlite',baselineAudit],['final-effect-claim.json','final.sqlite',finalEffects]] as const)publish(directory,name,encodeSoakEffectClaim(databaseFile,audit));
   const interruptionCopy=privateInput(join(directory,'interruption-copy.json'),2*1024*1024) as {normalizedPath:string;normalizedDigest:string};
   const interruptionEffects=privateInput(join(directory,'interruption-effects.json'),2*1024*1024) as SoakEffectAuditInput;
   publish(directory,'interruption-effect-claim.json',encodeSoakEffectClaim('interruption.sqlite',{...interruptionEffects,databaseDigest:interruptionCopy.normalizedDigest}));
   publish(directory,'pilot-phases.json',{version:1,phasePlan:LTM_SOAK_PRODUCTION_PHASE_PLAN,firstProcessInstanceId:sourceSegments[1]!.sourceProcessInstanceId,unattendedProcessInstanceId:terminal.sourceProcessInstanceId,subscriberReceipts,recoveredHealthFile:'recovered-health.json',interruption:{copyFile:'interruption-copy.json',databaseFile:'interruption.sqlite',effectsFile:'interruption-effect-claim.json'}});
   const files:SoakArtifactFile[]=[];
   for(const [index,segment]of sourceSegments.entries()){const original=[telemetryDirectory,join(directory,'telemetry-after-baseline'),join(directory,'telemetry-unattended')][index]!;for(const artifact of segment.transport.capture.capture.artifacts)files.push(privateArtifact(join(original,artifact.name),`telemetry-${index}-${artifact.name}`,'telemetry',67108864));}
   for(const artifact of resourcesManifest.artifacts)files.push(privateArtifact(join(resourceDirectory,artifact.name),artifact.name,'resources',67108864));
   for(const [sourceName,name,role,cap]of [['host.raw','host.raw','host',67108864],['samples.json','samples.json','samples',134217728],['baseline-effect-claim.json','baseline-effect-claim.json','effects',67108864],['final-effect-claim.json','final-effect-claim.json','effects',67108864],['interruption-effect-claim.json','interruption-effect-claim.json','effects',67108864],['functional-reference.json','functional-reference.json','functional',67108864],['readiness.json','readiness.json','readiness',67108864],['segments.json','segments.json','segments',67108864],['pilot-phases.json','pilot-phases.json','segments',67108864],['recovered-health.json','recovered-health.json','segments',67108864],['host-pins.json','host-pins.json','host-pins',67108864],['writer-start.json','writer-start.json','writer-start',67108864],['baseline-copy.json','baseline-copy.json','source-copy',67108864],['final-copy.json','final-copy.json','source-copy',67108864],['interruption-copy.json','interruption-copy.json','source-copy',67108864]] as const)files.push(privateArtifact(join(directory,sourceName),name,role,cap));
   files.push(privateArtifact(baselineCopy.normalizedPath,'baseline.sqlite','database',536870912),privateArtifact(finalCopy.normalizedPath,'final.sqlite','database',536870912),privateArtifact(interruptionCopy.normalizedPath,'interruption.sqlite','database',536870912));
   const now=Date.now(),record=ledger.append({kind:'observation',emittedAtMs:now,receivedAtMs:now,artifactDigest:digest(canonicalSoakClaim(files))}),prefix={sequence:record.sequence,digest:record.digest};ledger.close();ledger=undefined;
   const inspected=inspectSoakLedger(join(directory,'ledger'),header,prefix,[]);if(inspected.unpublished.length)return refuse();
   const ledgerFiles=['header.json',...inspected.records.map(record=>String(record.sequence).padStart(12,'0')+'.json')].map(name=>{const file=privateArtifact(join(directory,'ledger',name),name,'ledger',4096);return {path:file.path,name,expectedDigest:file.expectedDigest,maximumBytes:4096};});
   publish(directory,'completion-candidate.json',{version:1,provenance:'actual-production',header,policy:LTM_SOAK_PRODUCTION_POLICY,files,claimFiles:{hostFile:'host.raw',samplesFile:'samples.json',effectsFile:'final-effect-claim.json',baselineEffectsFile:'baseline-effect-claim.json',functionalFile:'functional-reference.json',readinessFile:'readiness.json'},ledger:{directory:join(directory,'ledger'),header,prefix,unfinished:[],files:ledgerFiles},writer:{startPath:join(directory,'writer-start.json'),terminalPath:join(directory,'writer-terminal.json')}});
  }
  const result={version:1,kind:production?'production-pilot-captured':'controlled-deployment-capture',ownershipId:prepared.ownershipId,containerId:prepared.containerId,sourceFingerprint:source.fingerprint,requirementFingerprint:requirements.fingerprint,planDigest:docker.planDigest,actualSoakHours:0,measurementHours:0,resourceSamples:sampleCount,sourceTerminalVerified:true,measurementReadiness:false};publish(directory,'controller-result.json',result);return result;
 }catch{if(failureDirectory){try{const failureWitness=failureBoundary.witness({sampleCount:failureSampleCount,sourceFailed:failureSourceFailed,gracefulPause});publish(failureDirectory,'controller-failure.json',{version:1,kind:'controlled-controller-failure',stage,measurementHours:0,measurementReadiness:false,...(failureWitness?{failureWitness}:{})});}catch{}}return refuse();}
 finally{process.off('SIGTERM',pause);process.off('SIGINT',pause);ledger?.close();sampleWriter?.abort();clearTimeout(sampler);interrupt.abort();if(openHostFd!==undefined)closeSync(openHostFd);if(owner){try{await owner.stop();}catch{}}if(running){try{await running;}catch{}}}
}
/** Operational resume proof. It never salvages a lost prefix or adds measured
 * time; the production pilot handles its planned interruption within its writer. */
export async function runLtmOwnedResume(input:unknown,processOwnership:"isolated"|"reserved-supervisor"="isolated"){
 process.umask(0o077);const row=object(input),keys=Object.keys(row).sort().join(',');if(keys!=='checkpointPath,directory,docker,header,hostPins,prefix,previousPrepared,unfinished,writerStartPath,writerTerminalPath'&&keys!=='checkpointPath,directory,docker,header,hostPins,prefix,previousPrepared,receiptPath,unfinished,writerStartPath,writerTerminalPath')return refuse();
 const directory=String(row.directory),header=object(row.header) as unknown as SoakLedgerHeader,docker=object(row.docker) as unknown as MeasurementDockerInput;
 const receiptPath=row.receiptPath,receiptParent=typeof receiptPath==='string'?dirname(receiptPath):undefined;
 const checkReceipt=()=>{
  if(typeof receiptPath!=='string'||!isAbsolute(receiptPath)||resolve(receiptPath)!==receiptPath||basename(receiptPath)!=='resume-result.json'||!receiptParent||receiptParent===directory||receiptParent.startsWith(directory+'/'))return refuse();
  const parent=lstatSync(receiptParent);if(realpathSync(receiptParent)!==receiptParent||!parent.isDirectory()||parent.uid!==process.getuid?.()||(parent.mode&0o777)!==0o700)return refuse();
  if(lstatExists(receiptPath))return refuse();return parent;
 };
 const receiptIdentity=Object.hasOwn(row,'receiptPath')?checkReceipt():undefined;
 if(directory!==docker.directory)return refuse();const planBytes=privateOrTrackedPlan(resolve('docs/agents/acceptance/ltm-airlines.json')),plan=object(JSON.parse(planBytes.toString())),module=await import(new URL('./lib/acceptance-store.mjs',import.meta.url).href),store=module.evidenceStore(process.cwd()),[source,requirements]=await Promise.all([store.fingerprint(plan.sourceInputs),store.fingerprint(plan.requirementInputs)]);
 if(header.sourceFingerprint!==source.fingerprint||header.requirementFingerprint!==requirements.fingerprint||header.planDigest!==digest(planBytes))return refuse();
 const owner=createMeasurementDockerOwner(docker,processOwnership),resumed=await resumeOwnedSoakAttempt({...row,owner} as unknown as OwnedSoakResumeInput);
 const name='resume-'+randomUUID();let receipt;
 try{
  const segment=await collectOwnedSoakContainer({owner,directory:join(directory,name),maxDurationMs:120000,maxSilenceMs:60000,maxDrainMs:10000,stopAfterMs:60000,limits:{maxLineBytes:8192,maxSegmentBytes:8*1024*1024,maxTotalBytes:64*1024*1024,maxSegments:128}});
  receipt={version:1,kind:'verified-owned-source-resume',segment,currentHost:{raw:resumed.host.raw.toString('utf8'),digest:resumed.host.rawSha256},productionCoverageMs:0};const artifact=publish(directory,name+'.json',receipt),now=Date.now();resumed.ledger.append({kind:'observation',emittedAtMs:now,receivedAtMs:now,artifactDigest:artifact.digest});
 }finally{resumed.ledger.close();}
 if(receiptIdentity){const current=checkReceipt();if(current.dev!==receiptIdentity.dev||current.ino!==receiptIdentity.ino)return refuse();publish(receiptParent!,'resume-result.json',receipt);}
 return receipt;
}

function lstatExists(path:string){try{lstatSync(path);return true;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}}
function privateOrTrackedPlan(path:string){const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const stat=fstatSync(fd);if(!stat.isFile()||stat.size>2*1024*1024)return refuse();const bytes=Buffer.alloc(stat.size);if(readSync(fd,bytes,0,bytes.length,0)!==bytes.length)return refuse();return bytes;}finally{closeSync(fd);}}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))void(async()=>{
 process.umask(0o077);const args=process.argv.slice(2);const qualified=args[0]?.startsWith('--qualified-')===true;if(qualified)args[0]=args[0]!.replace('--qualified-','--');const processOwnership=qualified?'reserved-supervisor' as const:'isolated' as const;if(args.length!==2||!['--controlled-input','--controlled-writer-input','--production-input','--production-writer-input','--resume-input'].includes(args[0]!))return refuse();
 const inputPath=resolve(args[1]!),input=privateInput(inputPath,128*1024);
 if(args[0]==='--resume-input'){await runLtmOwnedResume(input,processOwnership);return;}
 if(args[0]==='--controlled-writer-input'||args[0]==='--production-writer-input'){await runLtmSoakController(input,processOwnership);return;}
 const row=object(input),docker=object(row.docker),production=args[0]==='--production-input';if(row.mode!==(production?'production-pilot':'controlled-readiness')||!production&&(typeof row.stopAfterMs!=='number'||row.stopAfterMs<1000||row.stopAfterMs>900000)||typeof docker.directory!=='string')return refuse();
 let writerPid:number|undefined;const forwardPause=()=>{if(writerPid){try{process.kill(writerPid,'SIGTERM');}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error;}}};process.on('SIGTERM',forwardPause);process.on('SIGINT',forwardPause);
 let receipt:Awaited<ReturnType<typeof superviseSoakWriter>>;try{receipt=await superviseSoakWriter({onStart:(pid)=>{writerPid=pid;},directory:docker.directory,command:process.execPath,args:['--import','tsx',fileURLToPath(import.meta.url),qualified?(production?'--qualified-production-writer-input':'--qualified-controlled-writer-input'):(production?'--production-writer-input':'--controlled-writer-input'),inputPath],cwd:process.cwd(),sourceFingerprint:String(docker.sourceFingerprint),requirementFingerprint:String(docker.requirementFingerprint),planDigest:String(docker.planDigest),maxDurationMs:(production?LTM_SOAK_PRODUCTION_PHASE_PLAN.maxAttemptMs:row.stopAfterMs as number)+1200000,maxDrainMs:10000});}finally{process.off('SIGTERM',forwardPause);process.off('SIGINT',forwardPause);}
 if(!receipt.closed||receipt.exitCode!==0||receipt.signal!==null||!receipt.bothDrained||receipt.unexpectedOutput||receipt.observerRefused||receipt.timedOut||!receipt.executableUnchanged)return refuse();
 const directory=String(docker.directory);if(lstatExists(join(directory,'pause-candidate.json'))){const saved=object(privateInput(join(directory,'pause-candidate.json'),2*1024*1024)),header=saved.header as SoakLedgerHeader,prefix=saved.prefix as {sequence:number;digest:string};const checkpoint={version:1,previousPreparedDigest:privateArtifact(join(directory,'prepared.json'),'prepared.json','segments',67108864).expectedDigest,previousHostObservation:saved.previousHostObservation,writerStartDigest:privateArtifact(join(directory,'writer-start.json'),'writer-start.json','writer-start',67108864).expectedDigest,writerTerminalDigest:privateArtifact(join(directory,'writer-terminal.json'),'writer-terminal.json','writer-terminal',67108864).expectedDigest,sourceTerminal:saved.sourceTerminal,prefix,unfinished:[]};const artifact=publish(directory,'resume-checkpoint.json',checkpoint),ledger=openSoakLedger(join(directory,'ledger'),header,prefix,[]);try{const now=Date.now(),boundary=ledger.append({kind:'interrupted',emittedAtMs:now,receivedAtMs:now,artifactDigest:artifact.digest});publish(directory,'resume-input.json',{directory,docker,header,prefix:{sequence:boundary.sequence,digest:boundary.digest},unfinished:[],previousPrepared:saved.previousPrepared,hostPins:saved.hostPins,checkpointPath:join(directory,'resume-checkpoint.json'),writerStartPath:join(directory,'writer-start.json'),writerTerminalPath:join(directory,'writer-terminal.json')});}finally{ledger.close();}return;}
 if(production){const candidate=object(privateInput(join(directory,'completion-candidate.json'),2*1024*1024));if(!Array.isArray(candidate.files))return refuse();candidate.files.push(privateArtifact(join(directory,'writer-terminal.json'),'writer-terminal.json','writer-terminal',67108864));publish(directory,'completion-inventory.json',candidate);await completeLtmSoakAttempt({directory:join(directory,'completed'),inventoryPath:join(directory,'completion-inventory.json'),expected:{sourceFingerprint:String(docker.sourceFingerprint),requirementFingerprint:String(docker.requirementFingerprint),planDigest:String(docker.planDigest)}});}
})().catch(()=>{process.exitCode=1;});
