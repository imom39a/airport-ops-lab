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
async function fixture(t:test.TestContext){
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
else if(a[0]==='create'){fs.writeFileSync(root+'/create',JSON.stringify(a));console.log(id);}
else if(a[0]==='inspect'){
 const c=JSON.parse(fs.readFileSync(root+'/create')),get=k=>c[c.indexOf(k)+1],vn=get('--volume').split(':')[0];
 const end=fs.existsSync(root+'/exited');
 console.log(JSON.stringify([{Id:id,Name:'/'+get('--name'),Image:image,Config:{Env:['OPS_RUNTIME_TELEMETRY=1'],Cmd:['node','--import','tsx','apps/service/src/main.ts'],Entrypoint:['docker-entrypoint.sh'],Labels:{'airline-ops-lab.measurement':${JSON.stringify(ownershipId)}},Healthcheck:{Test:['NONE']}},HostConfig:{LogConfig:{Type:'none'},RestartPolicy:{Name:'no'},NanoCpus:2000000000,Memory:2147483648,PortBindings:{'4318/tcp':[{HostIp:'127.0.0.1',HostPort:'49152'}]}},Mounts:[{Type:'volume',Name:vn,Source:'/volumes/'+vn,Destination:'/data',RW:true},{Type:'bind',Source:${JSON.stringify(configDirectory)},Destination:'/configuration',RW:false}],State:{Status:end?'exited':'created',Running:false,Pid:0,ExitCode:0,OOMKilled:false,Error:'',StartedAt:end?'2026-10-12T00:00:00Z':'0001-01-01T00:00:00Z',FinishedAt:end?'2026-10-12T00:01:00Z':'0001-01-01T00:00:00Z'}}]));
}else process.exitCode=2;
`,{mode:0o700});
 const input={directory,ownershipId,imageId,envFile,configDirectory,configurationHash:sha(config),port:49152,nanoCpus:2000000000,memoryBytes:2147483648,...binding,dockerExecutable,limits:{operationMs:2000,stopGraceSeconds:1,maxOutputBytes:65536}};
 const owner=createMeasurementDockerOwner(input),prepared=await owner.prepare();await writeFile(join(directory,'exited'),'1',{mode:0o600});
 const attach=owner.attachCommand();const terminal=await owner.finish({commandDigest:sha(JSON.stringify([attach.command,...attach.args])),processId:process.pid,exitCode:0,signal:null,stdoutDrained:true,stderrDrained:true,transportComplete:true,shutdownCompleteDigest:'f'.repeat(64)});
 const header:SoakLedgerHeader={version:1,measurementId:'b1e88bf6-1d30-4aa2-a8cf-f1d88ed66c3a',...binding,imageId,configDigest:sha(config),datasetDigest:'d'.repeat(64),scopeDigest:'d'.repeat(64),actorsDigest:'d'.repeat(64),resourcesDigest:'d'.repeat(64),coveragePolicyDigest:'d'.repeat(64),maxRecordBytes:4096,maxRecords:100};
 const ledger=createSoakLedger(join(directory,'ledger'),header);const record=ledger.append({kind:'observation',emittedAtMs:1,receivedAtMs:1,artifactDigest:'e'.repeat(64)});ledger.close();
 await superviseSoakWriter({directory,command:process.execPath,args:['-e',''],...binding,maxDurationMs:5000,maxDrainMs:1000});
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
