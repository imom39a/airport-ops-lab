import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,mkdir,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {superviseSoakWriter} from '../../scripts/lib/ltm-soak-supervisor.ts';
import {readOwnedSoakWriterProof} from '../../scripts/lib/ltm-soak-resume.ts';
const binding={sourceFingerprint:'a'.repeat(64),requirementFingerprint:'b'.repeat(64),planDigest:'c'.repeat(64)};
test('owned resume refuses the actual killed writer despite complete pipe EOF',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'ltm-resume-'))),directory=join(root,'attempt');await mkdir(directory,{mode:0o700});t.after(()=>rm(root,{recursive:true,force:true}));
 const stop=new AbortController();await superviseSoakWriter({directory,command:process.execPath,args:['-e','setInterval(()=>{},1000)'],...binding,maxDurationMs:5000,maxDrainMs:1000,stopSignal:stop.signal,onStart:()=>{setTimeout(()=>stop.abort(),30);}});
 assert.throws(()=>readOwnedSoakWriterProof(join(directory,'writer-start.json'),join(directory,'writer-terminal.json'),binding),/FRESH_OWNED_ATTEMPT_REQUIRED/);
});

import {createHash} from 'node:crypto';
import {createSoakLedger,inspectSoakLedger,type SoakLedgerHeader} from '../../scripts/lib/ltm-soak-ledger.ts';
import {createMeasurementDockerOwner} from '../../scripts/lib/ltm-soak-docker-owner.ts';
import {canonicalSoakClaim} from '../../scripts/lib/ltm-soak-result.ts';
import {resumeOwnedSoakAttempt,type SoakResumeCheckpoint} from '../../scripts/lib/ltm-soak-resume.ts';
const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
const canonical=(v:unknown)=>canonicalSoakClaim(v)+'\n';
async function fixture(t:test.TestContext,context=binding,maxRecords=100){
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-resume-protocol-')));t.after(()=>rm(directory,{recursive:true,force:true}));
 const configDirectory=join(directory,'configuration');await mkdir(configDirectory);const config='{}\n';await writeFile(join(configDirectory,'platform.json'),config,{mode:0o600});
 const envFile=join(directory,'deployment.env');await writeFile(envFile,'OPS_RUNTIME_TELEMETRY=1\n',{mode:0o600});
 const ownershipId='a1e88bf6-1d30-4aa2-a8cf-f1d88ed66c3a',imageId='sha256:'+'a'.repeat(64),id='d'.repeat(64);
 const dockerExecutable=join(directory,'docker-fixture.mjs');
 await writeFile(dockerExecutable,`#!${process.execPath}
import fs from 'node:fs';
const root=${JSON.stringify(directory)},a=process.argv.slice(2),id=${JSON.stringify(id)},image=${JSON.stringify(imageId)};
fs.appendFileSync(root+'/calls',JSON.stringify(a)+'\\n');
const option=k=>a[a.indexOf(k)+1];
const volume=n=>({Name:n,Driver:'local',Labels:{'airline-ops-lab.measurement':${JSON.stringify(ownershipId)}},Scope:'local',Options:null,Mountpoint:'/volumes/'+n});
if(a[0]==='image')console.log(JSON.stringify([{Id:image,Config:{Env:[],Cmd:['node','--import','tsx','apps/service/src/main.ts'],Entrypoint:['docker-entrypoint.sh']}}]));
else if(a[0]==='ps'||a[0]==='volume'&&a[1]==='ls')console.log('');
else if(a[0]==='volume'&&a[1]==='create')console.log(a.at(-1));
else if(a[0]==='volume')console.log(JSON.stringify([volume(a.at(-1))]));
else if(a[0]==='start'){
 if(fs.existsSync(root+'/fail-source'))process.exit(1);
 if(fs.existsSync(root+'/change-ledger-lock'))fs.writeFileSync(root+'/ledger/writer.lock','changed');
 if(fs.existsSync(root+'/collide-receipt'))fs.writeFileSync(fs.readFileSync(root+'/collide-receipt','utf8'),'existing-capsule');
 const row={body:{},connections:{state:'unattached'},emittedAt:'2026-10-12T12:00:00.000Z',kind:'process-start',monotonicNs:'1',processInstanceId:'a0000000-0000-4000-8000-000000000001',schema:'ltm-runtime-telemetry',sequence:1,version:1};
 process.stdout.write(JSON.stringify(row)+'\\n'+JSON.stringify({...row,connections:{open:0,state:'tracked'},kind:'shutdown-complete',sequence:2})+'\\n');
}
else if(a[0]==='create'){fs.writeFileSync(root+'/create',JSON.stringify(a));console.log(id);}
else if(a[0]==='inspect'){
 const c=JSON.parse(fs.readFileSync(root+'/create')),get=k=>c[c.indexOf(k)+1],vn=get('--volume').split(':')[0];
 const end=fs.existsSync(root+'/exited');
 console.log(JSON.stringify([{Id:id,Name:'/'+get('--name'),Image:image,Config:{Env:['OPS_RUNTIME_TELEMETRY=1'],Cmd:['node','--import','tsx','apps/service/src/main.ts'],Entrypoint:['docker-entrypoint.sh'],Labels:{'airline-ops-lab.measurement':${JSON.stringify(ownershipId)}},Healthcheck:{Test:['NONE']}},HostConfig:{LogConfig:{Type:'none'},RestartPolicy:{Name:'no'},NanoCpus:2000000000,Memory:2147483648,PortBindings:{'4318/tcp':[{HostIp:'127.0.0.1',HostPort:'49152'}]}},Mounts:[{Type:'volume',Name:vn,Source:'/volumes/'+vn,Destination:'/data',RW:true},{Type:'bind',Source:${JSON.stringify(configDirectory)},Destination:'/configuration',RW:false}],State:{Status:end?'exited':'created',Running:false,Pid:0,ExitCode:0,OOMKilled:false,Error:'',StartedAt:end?'2026-10-12T00:00:00Z':'0001-01-01T00:00:00Z',FinishedAt:end?'2026-10-12T00:01:00Z':'0001-01-01T00:00:00Z'}}]));
}else process.exitCode=2;
`,{mode:0o700});
 const input={directory,ownershipId,imageId,envFile,configDirectory,configurationHash:sha(config),port:49152,nanoCpus:2000000000,memoryBytes:2147483648,...context,dockerExecutable,limits:{operationMs:2000,stopGraceSeconds:1,maxOutputBytes:65536}};
 const owner=createMeasurementDockerOwner(input),prepared=await owner.prepare();await writeFile(join(directory,'exited'),'1',{mode:0o600});
 const attach=owner.attachCommand();const terminal=await owner.finish({commandDigest:sha(JSON.stringify([attach.command,...attach.args])),processId:process.pid,exitCode:0,signal:null,stdoutDrained:true,stderrDrained:true,transportComplete:true,shutdownCompleteDigest:'f'.repeat(64)});
 const header:SoakLedgerHeader={version:1,measurementId:'b1e88bf6-1d30-4aa2-a8cf-f1d88ed66c3a',...context,imageId,configDigest:sha(config),datasetDigest:'d'.repeat(64),scopeDigest:'d'.repeat(64),actorsDigest:'d'.repeat(64),resourcesDigest:'d'.repeat(64),coveragePolicyDigest:'d'.repeat(64),maxRecordBytes:4096,maxRecords};
 const ledger=createSoakLedger(join(directory,'ledger'),header);const record=ledger.append({kind:'observation',emittedAtMs:1,receivedAtMs:1,artifactDigest:'e'.repeat(64)});ledger.close();
 await superviseSoakWriter({directory,command:process.execPath,args:['-e',''],...context,maxDurationMs:5000,maxDrainMs:1000});
 const writerEnd=JSON.parse(await readFile(join(directory,'writer-terminal.json'),'utf8'));
 const priorRaw=JSON.stringify({version:1,kind:'darwin-host',bootRef:'sha256:'+'b'.repeat(64),continuousBeforeNs:'1000000000',awakeNs:'999999999',realtimeNs:String(BigInt(writerEnd.observedAtMs)*1000000n),continuousAfterNs:'1000000001'})+'\n';
 const currentRaw=priorRaw.replace('1000000000','2000000000').replace('999999999','1999999999').replace('1000000001','2000000001');
 const helper=join(directory,'host-fixture.mjs');const helperBytes=`#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(currentRaw)});\n`;await writeFile(helper,helperBytes,{mode:0o700});
 const checkpoint:SoakResumeCheckpoint={version:1,previousPreparedDigest:sha(canonical(prepared)),previousHostObservation:{raw:priorRaw,digest:sha(priorRaw)},writerStartDigest:sha(await readFile(join(directory,'writer-start.json'))),writerTerminalDigest:sha(await readFile(join(directory,'writer-terminal.json'))),sourceTerminal:terminal,prefix:{sequence:record.sequence,digest:record.digest},unfinished:[]};
 const checkpointPath=join(directory,'resume-checkpoint.json');await writeFile(checkpointPath,canonical(checkpoint),{mode:0o600});
 const {openSoakLedger}=await import('../../scripts/lib/ltm-soak-ledger.ts');const boundaryWriter=openSoakLedger(join(directory,'ledger'),header,checkpoint.prefix,[]);const boundary=boundaryWriter.append({kind:'interrupted',emittedAtMs:2,receivedAtMs:2,artifactDigest:sha(canonical(checkpoint))});boundaryWriter.close();
 return {directory,header,checkpointPath,checkpoint,input,base:{directory,header,prefix:{sequence:boundary.sequence,digest:boundary.digest},unfinished:[],previousPrepared:prepared,writerStartPath:join(directory,'writer-start.json'),writerTerminalPath:join(directory,'writer-terminal.json'),checkpointPath,hostPins:{version:1 as const,sourcePath:helper,sourceSha256:sha(helperBytes),compilerPath:process.execPath,compilerSha256:sha(await readFile(process.execPath)),sdkPath:directory,flags:[],binaryPath:helper,binarySha256:sha(helperBytes)}}};
}
test('graceful actual writer and exact terminal CLI source reopen anchored history without gap credit',async t=>{
 const f=await fixture(t);const result=await resumeOwnedSoakAttempt({...f.base,owner:createMeasurementDockerOwner(f.input)});
 assert.equal(result.productionCoverageMs,0);assert.equal(result.terminal.containerExitCode,0);result.ledger.close();
 assert.equal(inspectSoakLedger(join(f.directory,'ledger'),f.header,f.base.prefix,[]).records.length,2);
 const calls=await readFile(join(f.directory,'calls'),'utf8');assert.equal(calls.split('\n').some(line=>line.startsWith('["start"')),false);
});
test('dead PID lock is preserved and refused after actual terminal proof',async t=>{
 const f=await fixture(t),lock=join(f.directory,'ledger','writer.lock'),bytes='{"pid":999999,"nonce":"foreign"}\n';await writeFile(lock,bytes,{mode:0o600});
 await assert.rejects(resumeOwnedSoakAttempt({...f.base,owner:createMeasurementDockerOwner(f.input)}),/already owned/);assert.equal(await readFile(lock,'utf8'),bytes);
});

test('host compiler executable pin drift refuses graceful same-attempt recovery',async t=>{
 const f=await fixture(t);f.base.hostPins.compilerSha256='a'.repeat(64);
 await assert.rejects(resumeOwnedSoakAttempt({...f.base,owner:createMeasurementDockerOwner(f.input)}));
});

test('writer CLI EOF cannot reopen source without exact current container terminal',async t=>{
 const f=await fixture(t);await rm(join(f.directory,'exited'));
 await assert.rejects(resumeOwnedSoakAttempt({...f.base,owner:createMeasurementDockerOwner(f.input)}));
 assert.equal(inspectSoakLedger(join(f.directory,'ledger'),f.header,f.base.prefix,[]).records.length,2);
});
test('unpublished loss refuses same attempt and retains unfinished bytes',async t=>{
 const f=await fixture(t),path=join(f.directory,'ledger','.pending-c1e88bf6-1d30-4aa2-a8cf-f1d88ed66c3a');await writeFile(path,'unfinished',{mode:0o600});
 await assert.rejects(resumeOwnedSoakAttempt({...f.base,owner:createMeasurementDockerOwner(f.input)}));assert.equal(await readFile(path,'utf8'),'unfinished');
});


test('public resume CLI publishes the same completed receipt at a prospective fixed output without replacing original history',async t=>{
 const storeModule='../../scripts/lib/acceptance-store.mjs';const {evidenceStore}=await import(storeModule);
 const store=evidenceStore(process.cwd()),{plan,planDigest}=await store.loadPlan('docs/agents/acceptance/ltm-airlines.json');
 const current={sourceFingerprint:(await store.fingerprint(plan.sourceInputs)).fingerprint,requirementFingerprint:(await store.fingerprint(plan.requirementInputs)).fingerprint,planDigest};
 for(const withOutput of [false,true]){
  const f=await fixture(t,current),launch=await realpath(await mkdtemp(join(tmpdir(),'ltm-resume-output-')));t.after(()=>rm(launch,{recursive:true,force:true}));
  const receiptPath=join(launch,'resume-result.json'),inputPath=join(f.directory,'public-resume-input.json');
  const input={...f.base,docker:f.input,...(withOutput?{receiptPath}:{})};await writeFile(inputPath,JSON.stringify(input)+'\n',{mode:0o600});
  const result=await superviseSoakWriter({directory:launch,command:process.execPath,args:['--import','tsx','scripts/measure-ltm-soak.ts','--resume-input',inputPath],cwd:process.cwd(),...current,maxDurationMs:10000,maxDrainMs:1000});
  assert.equal(result.closed,true);assert.equal(result.bothDrained,true);assert.equal(result.unexpectedOutput,false);
  assert.equal(result.exitCode,0,withOutput?'The same public resume operation accepts its prospective output-only receipt binding':'Legacy ten-key public resume remains executable');
  const {readdir}=await import('node:fs/promises');const originals=(await readdir(f.directory)).filter(name=>/^resume-[a-f0-9-]{36}\.json$/.test(name));assert.equal(originals.length,1);
  const original=await readFile(join(f.directory,originals[0]!)),receipt=JSON.parse(original.toString());assert.equal(receipt.kind,'verified-owned-source-resume');assert.equal(receipt.productionCoverageMs,0);assert.equal(receipt.segment.transport.transportComplete,true);
  const ledgerFiles=(await readdir(join(f.directory,'ledger'))).filter(name=>/^\d{12}\.json$/.test(name)).sort();assert.equal(ledgerFiles.length,3);const last=JSON.parse(await readFile(join(f.directory,'ledger',ledgerFiles.at(-1)!),'utf8'));assert.equal(last.kind,'observation');assert.equal(last.artifactDigest,sha(original));
  if(withOutput)assert.deepEqual(await readFile(receiptPath),original,'Fixed capsule contains actual completed receipt bytes, not input or checkpoint');
  else await assert.rejects(readFile(receiptPath),{code:'ENOENT'});
  assert.equal((await readdir(join(f.directory,'ledger'))).includes('writer.lock'),false,'Receipt publication follows ledger closure');
 }
});


test('resume receipt path refuses nonprivate aliases and collisions before any owner operation',async t=>{
 const {runLtmOwnedResume}=await import('../../scripts/measure-ltm-soak.ts');const {symlink,chmod}=await import('node:fs/promises');
 const f=await fixture(t),output=await realpath(await mkdtemp(join(tmpdir(),'ltm-resume-refusal-')));t.after(()=>rm(output,{recursive:true,force:true}));
 const receiptPath=join(output,'resume-result.json'),calls=await readFile(join(f.directory,'calls'),'utf8'),base={...f.base,docker:f.input};
 const unchanged=async(input:unknown)=>{await assert.rejects(runLtmOwnedResume(input));assert.equal(await readFile(join(f.directory,'calls'),'utf8'),calls);};
 for(const path of ['resume-result.json',join(output,'other.json'),join(output,'missing','resume-result.json'),join(f.directory,'resume-result.json'),join(f.directory,'ledger','resume-result.json')])await unchanged({...base,receiptPath:path});
 await writeFile(receiptPath,'retained',{mode:0o600});await unchanged({...base,receiptPath});assert.equal(await readFile(receiptPath,'utf8'),'retained');await rm(receiptPath);
 await symlink(join(output,'missing'),receiptPath);await unchanged({...base,receiptPath});await rm(receiptPath);
 const alias=join(f.directory,'output-alias');await symlink(output,alias);await unchanged({...base,receiptPath:join(alias,'resume-result.json')});
 await chmod(output,0o755);await unchanged({...base,receiptPath});await chmod(output,0o700);
 await unchanged({...base,receiptPath,extra:true});
});

test('public resume never publishes fixed capsule after failed Source append close or exclusive output',async t=>{
 const storeModule='../../scripts/lib/acceptance-store.mjs';const {evidenceStore}=await import(storeModule);const store=evidenceStore(process.cwd()),{plan,planDigest}=await store.loadPlan('docs/agents/acceptance/ltm-airlines.json'),current={sourceFingerprint:(await store.fingerprint(plan.sourceInputs)).fingerprint,requirementFingerprint:(await store.fingerprint(plan.requirementInputs)).fingerprint,planDigest};
 for(const failure of ['source','append','close','exclusive'] as const)await t.test(failure,async t=>{
  const f=await fixture(t,current,failure==='append'?2:100),output=await realpath(await mkdtemp(join(tmpdir(),'ltm-resume-failure-')));t.after(()=>rm(output,{recursive:true,force:true}));
  const receiptPath=join(output,'resume-result.json'),inputPath=join(f.directory,'public-input.json');await writeFile(inputPath,JSON.stringify({...f.base,docker:f.input,receiptPath})+'\n',{mode:0o600});
  if(failure==='source')await writeFile(join(f.directory,'fail-source'),'1');
  if(failure==='close')await writeFile(join(f.directory,'change-ledger-lock'),'1');
  if(failure==='exclusive')await writeFile(join(f.directory,'collide-receipt'),receiptPath);
  const result=await superviseSoakWriter({directory:output,command:process.execPath,args:['--import','tsx','scripts/measure-ltm-soak.ts','--resume-input',inputPath],cwd:process.cwd(),...current,maxDurationMs:10000,maxDrainMs:1000});
  assert.equal(result.closed,true);assert.equal(result.bothDrained,true);assert.equal(result.exitCode,1);assert.equal(result.unexpectedOutput,false);
  if(failure==='exclusive')assert.equal(await readFile(receiptPath,'utf8'),'existing-capsule');else await assert.rejects(readFile(receiptPath),{code:'ENOENT'});
  const {readdir}=await import('node:fs/promises');const originals=(await readdir(f.directory)).filter(name=>/^resume-[a-f0-9-]{36}\.json$/.test(name));assert.equal(originals.length,failure==='source'?0:1,'No rollback of the actual original receipt on later failure');
  const records=(await readdir(join(f.directory,'ledger'))).filter(name=>/^\d{12}\.json$/.test(name));assert.equal(records.length,failure==='source'||failure==='append'||failure==='close'?2:3);
 });
});

test('qualified resume rejects missing or mismatched output binding before constructing Node',async t=>{
 const modulePath='../../scripts/verify-ui-platform-container.mjs';const {runOwnedProcess}=await import(modulePath);const f=await fixture(t);
 const packet=await realpath(await mkdtemp(join(tmpdir(),'ltm-qualified-resume-refusal-')));t.after(()=>rm(packet,{recursive:true,force:true}));const config=join(packet,'docker-config');await mkdir(config,{mode:0o700});await writeFile(join(config,'config.json'),'{}\n',{mode:0o600});
 const profile={dockerExecutable:f.input.dockerExecutable,dockerDigest:sha(await readFile(f.input.dockerExecutable)),dockerHost:'unix:///synthetic-protocol-no-daemon.sock',dockerConfig:config},profilePath=join(packet,'profile.json');await writeFile(profilePath,JSON.stringify(profile)+'\n',{mode:0o600});
 for(const variant of ['missing','mismatch','capsule'] as const){
  const output=join(packet,'entry-'+variant),inputPath=join(packet,'input-'+variant+'.json'),receiptPath=join(output,'resume-result.json');
  await writeFile(inputPath,JSON.stringify({...f.base,docker:{...f.input,...profile,limits:{operationMs:30000,stopGraceSeconds:30,maxOutputBytes:65536}},...(variant==='missing'?{}:{receiptPath:variant==='mismatch'?join(output,'other.json'):receiptPath})})+'\n',{mode:0o600});
  const release={version:1,executionAuthorized:true,invocationId:'a0000000-0000-4000-8000-000000000001',entry:'resume',root:process.cwd(),nodeExecutable:await realpath(process.execPath),nodeDigest:sha(await readFile(process.execPath)),inputPath,inputDigest:sha(await readFile(inputPath)),profilePath,profileDigest:sha(await readFile(profilePath)),outputDirectory:output,capsulePath:variant==='capsule'?f.base.checkpointPath:receiptPath,...binding,sourcePins:{},priorBindingPath:null,priorBindingDigest:null},releasePath=join(packet,'release-'+variant+'.json');await writeFile(releasePath,JSON.stringify(release)+'\n',{mode:0o600});
  const events:{kind:string;channel?:string}[]=[];
  const result=await runOwnedProcess('/Users/vinothshanmugam/.pyenv/versions/3.12.7/bin/python3.12',['-I','scripts/lib/ltm-soak-owned-entry.py','--release',releasePath],{timeout:5000,maxOutputBytes:65536},'isolated',{observe:(event:{kind:string;channel?:string})=>events.push(event)});
  assert.equal(result.code,1);assert.ok(events.some(event=>event.kind==='end'&&event.channel==='stdout'));assert.ok(events.some(event=>event.kind==='end'&&event.channel==='stderr'));assert.ok(events.some(event=>event.kind==='close'));
  const actual=JSON.parse(result.stdout),guardian=JSON.parse(actual.stdout.trim()),refusal=JSON.parse(Buffer.from(guardian.workerStderrHex,'hex').toString('utf8').trim());assert.equal(actual.actualWait,true);assert.equal(actual.bothEOF,true);assert.equal(guardian.leaderActuallyWaited,true);assert.equal(guardian.workerBothEOF,true);assert.equal(refusal.reason,'resume-result-binding-refused');assert.equal(refusal.nodeConstructionAttempts,0);
 }
});
