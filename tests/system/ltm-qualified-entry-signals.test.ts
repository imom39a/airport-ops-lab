import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,realpath,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {resolve,join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';

const sha=(value:Uint8Array)=>createHash('sha256').update(value).digest('hex');
// Capability admission precedes the public cases. Runtime/actor failures below
// remain failures; this does not change the product's exact executable pin.
const pythonProbe=spawnSync('python3',['-I','-c',String.raw`
import os,signal,sys
required=('fork','pipe','waitpid','kill','getuid','setsid','waitstatus_to_exitcode','O_NOFOLLOW','O_NONBLOCK')
if os.name!='posix' or not all(hasattr(os,name) for name in required) or not hasattr(signal,'SIGTERM'):sys.exit(77)
print(os.path.realpath(sys.executable))
`],{encoding:'utf8',timeout:3000,maxBuffer:4096});
const pythonUnavailable=(pythonProbe.error&&'code' in pythonProbe.error&&pythonProbe.error.code==='ENOENT')||(!pythonProbe.error&&pythonProbe.signal===null&&pythonProbe.status===77);
if(!pythonUnavailable&&(pythonProbe.error||pythonProbe.signal!==null||pythonProbe.status!==0))throw new Error('Python capability probe failed unexpectedly');
const python=pythonUnavailable?'':pythonProbe.stdout.trim();
if(!pythonUnavailable&&(!python||!isAbsolute(python)||/[\r\n]/.test(python)||pythonProbe.stdout!==python+'\n'))throw new Error('Python capability probe returned an invalid executable');
const nodeExecutable=await realpath(process.execPath);
const nodeMetadata=await stat(nodeExecutable);
const nodeDigest=nodeMetadata.size===120957760?sha(await readFile(nodeExecutable)):null;
const capabilitySkip=!python
 ?'POSIX Python3 process/signal capability unavailable'
 :nodeMetadata.size!==120957760||nodeDigest!=='f480e325ee0ca9cb9eef00b5ca6057a2a104807a1b073f1bc373a55c67facff5'
 ?'Doctor-pinned native Node executable unavailable'
 :false;

// Real public entry and real signal handlers. The fixed external Node program
// is a protocol specimen, not the airline coordinator or qualification evidence.
const parentProgram=String.raw`
import json,os,pathlib,subprocess,sys,time
root=pathlib.Path(sys.argv[1]);mode=sys.argv[2];entry=sys.argv[3]
child=None;canary=None;forced=False;signals=0;failure=None;stdout=b'';stderr=b'';ack=False;ready=False;code=None;canary_alive=None
def wait_file(path,seconds):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  if path.exists():return True
  time.sleep(.002)
 return False
try:
 canary=subprocess.Popen([sys.executable,'-c','import time;time.sleep(15)'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 child=subprocess.Popen([sys.executable,'-I',entry,'--release',str(root/'release.json')],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
 ready=wait_file(root/'ready.json',5)
 if not ready:raise RuntimeError('actor-ready-missing')
 # No poll/wait of original O while any signal is still permitted.
 child.terminate();signals+=1
 ack=wait_file(root/'ack.json',2)
 if ack and mode=='repeated':
  child.terminate();signals+=1;child.terminate();signals+=1
 if ack:(root/'finish').write_text('finish')
 try:stdout,stderr=child.communicate(timeout=5)
 except subprocess.TimeoutExpired:
  forced=True;child.kill();stdout,stderr=child.communicate(timeout=2)
 code=child.returncode
 # Current RED loses O; G's own parent-loss cleanup is separate evidence.
 if code!=0:wait_file(root/'entry-output'/'ownership-failure.json',3)
except BaseException as error:failure={'name':type(error).__name__,'reason':str(error)}
finally:
 if child is not None and child.returncode is None:
  forced=True;child.kill();stdout,stderr=child.communicate(timeout=2);code=child.returncode
 if canary is not None:
  canary_alive=canary.poll() is None
  if canary_alive:canary.terminate()
  canary_code=canary.wait(timeout=2)
 else:canary_code=None
 value={'ready':ready,'ack':ack,'signalCalls':signals,'originalOExit':code,'originalOActualWait':child is not None and child.returncode is not None,'originalOBothEOF':child is not None and code is not None,'stdout':stdout.decode(),'stderr':stderr.decode(),'forced':forced,'failure':failure,'canaryAliveBeforeOwnCleanup':canary_alive,'canaryActualWaitExit':canary_code,'orphanGuardianActualExit':'UNATTESTED_NOT_DIRECT_CHILD'}
 (root/'parent-observation.json').write_text(json.dumps(value,indent=2)+'\n');os.chmod(root/'parent-observation.json',0o600)
 print(json.dumps(value))
`;

async function exercise(t:test.TestContext,mode:'single'|'repeated'|'nonzero'|'missing-capsule'){
 const scratch=resolve('.scratch');await mkdir(scratch,{recursive:true});
 const root=await realpath(await mkdtemp(join(scratch,'entry-term-protocol-')));
 const retain=process.env.LTM_ENTRY_TERM_EVIDENCE;
 t.after(async()=>{if(retain){await mkdir(retain,{recursive:true,mode:0o700});await writeFile(join(retain,mode+'-root.txt'),root+'\n',{flag:'wx',mode:0o600});}else await rm(root,{recursive:true,force:true});});
 await mkdir(join(root,'scripts','lib'),{recursive:true,mode:0o700});await mkdir(join(root,'docker-config'),{mode:0o700});
 await writeFile(join(root,'docker-config','config.json'),'{}\n',{mode:0o600});
 const docker=join(root,'never-invoked-docker');await writeFile(docker,'#!/bin/sh\nexit 127\n',{mode:0o700});
 const actor=String.raw`import {writeFileSync,existsSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
const input=JSON.parse(readFileSync(process.argv[3],'utf8')),root=dirname(process.argv[3]);let count=0;
const put=(name,value)=>writeFileSync(join(root,name),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
process.on('SIGTERM',()=>{count++;if(count!==1){writeFileSync(join(root,'duplicate-term'),String(count));return;}put('ack.json',{count,pid:process.pid});const done=setInterval(()=>{if(!existsSync(join(root,'finish')))return;clearInterval(done);if(input.mode!=='missing-capsule'&&input.mode!=='nonzero')put('capsule.json',{kind:'fixed-external-protocol-actor',termCount:count,qualificationHours:0});process.exit(input.mode==='nonzero'?7:0);},2);});
put('ready.json',{pid:process.pid,parentPid:process.ppid});setTimeout(()=>process.exit(19),7000);
`;
 await writeFile(join(root,'scripts','measure-ltm-soak.ts'),actor,{mode:0o600});
 const guard=await readFile('scripts/lib/ltm-soak-owned-entry.py');await writeFile(join(root,'scripts','lib','ltm-soak-owned-entry.py'),guard,{mode:0o600});
 const profile={dockerExecutable:docker,dockerDigest:sha(await readFile(docker)),dockerHost:'unix:///synthetic-entry-protocol-no-daemon.sock',dockerConfig:join(root,'docker-config')};
 const profilePath=join(root,'profile.json');await writeFile(profilePath,JSON.stringify(profile)+'\n',{mode:0o600});
 const inputPath=join(root,'input.json');await writeFile(inputPath,JSON.stringify({mode,stopAfterMs:1000,docker:{...profile,limits:{operationMs:30000,stopGraceSeconds:30}}})+'\n',{mode:0o600});
 const node=await realpath(process.execPath),release={version:1,executionAuthorized:true,invocationId:'a0000000-0000-4000-8000-000000000001',entry:'controlled',root,nodeExecutable:node,nodeDigest:sha(await readFile(node)),inputPath,inputDigest:sha(await readFile(inputPath)),profilePath,profileDigest:sha(await readFile(profilePath)),outputDirectory:join(root,'entry-output'),capsulePath:join(root,'capsule.json'),sourceFingerprint:'a'.repeat(64),requirementFingerprint:'b'.repeat(64),planDigest:'c'.repeat(64),sourcePins:{'scripts/measure-ltm-soak.ts':sha(Buffer.from(actor)),'scripts/lib/ltm-soak-owned-entry.py':sha(guard)},priorBindingPath:null,priorBindingDigest:null};
 await writeFile(join(root,'release.json'),JSON.stringify(release)+'\n',{mode:0o600});await writeFile(join(root,'parent.py'),parentProgram,{mode:0o600});
 const modulePath='../../scripts/verify-ui-platform-container.mjs';const {runOwnedProcess}=await import(modulePath);
 const actual=await runOwnedProcess(python,['-I',join(root,'parent.py'),root,mode,resolve('scripts/lib/ltm-soak-owned-entry.py')],{timeout:18000,maxOutputBytes:131072},'isolated');
 assert.equal(actual.code,0,actual.stderr);const observed=JSON.parse(actual.stdout);
 assert.equal(observed.failure,null);assert.equal(observed.forced,false);assert.equal(observed.originalOActualWait,true);assert.equal(observed.originalOBothEOF,true);assert.equal(observed.canaryAliveBeforeOwnCleanup,true);
 return {root,observed};
}

test('qualified entry forwards one TERM through original owners to the real Node handler',{timeout:22000,skip:capabilitySkip},async t=>{
 const {root,observed}=await exercise(t,'single');assert.equal(observed.originalOExit,0,'O must forward instead of dying with SIGTERM');assert.equal(observed.ack,true);
 const terminal=JSON.parse(await readFile(join(root,'entry-output','guardian-tool-terminal.json'),'utf8')),sidecar=JSON.parse(await readFile(join(root,'entry-output','ownership-sidecar.json'),'utf8'));
 assert.equal(terminal.exitCode,0);assert.equal(terminal.actualWait,true);assert.equal(terminal.bothEOF,true);assert.equal(terminal.unknown,false);assert.equal(sidecar.workerTerminal.exitCode,0);assert.equal(sidecar.workerTerminal.actualWait,true);assert.equal(sidecar.workerTerminal.bothEOF,true);assert.equal(sidecar.nodeTerminal.exitCode,0);assert.equal(sidecar.nodeTerminal.bothEOF,true);assert.equal(sidecar.nodeTerminal.termRequestsSent,1);assert.deepEqual(sidecar.finalCensus.unexpectedMembers,[]);
 assert.deepEqual(JSON.parse(await readFile(join(root,'capsule.json'),'utf8')),{kind:'fixed-external-protocol-actor',termCount:1,qualificationHours:0});
});

test('qualified entry coalesces repeated TERM while the acknowledged actor is still held',{timeout:22000,skip:capabilitySkip},async t=>{
 const {root,observed}=await exercise(t,'repeated');assert.equal(observed.originalOExit,0);assert.equal(observed.signalCalls,3);assert.equal(observed.ack,true);
 assert.equal(JSON.parse(await readFile(join(root,'ack.json'),'utf8')).count,1);await assert.rejects(readFile(join(root,'duplicate-term')),{code:'ENOENT'});
 assert.equal(JSON.parse(await readFile(join(root,'entry-output','ownership-sidecar.json'),'utf8')).nodeTerminal.termRequestsSent,1);
});

for(const mode of ['nonzero','missing-capsule'] as const)test('qualified TERM does not accept '+mode,{timeout:22000,skip:capabilitySkip},async t=>{
 const {root,observed}=await exercise(t,mode);assert.equal(observed.originalOExit,1);assert.equal(observed.ack,true);
 const failure=JSON.parse(await readFile(join(root,'entry-output','ownership-failure.json'),'utf8'));assert.equal(failure.leaderActuallyWaited,true);assert.equal(failure.workerBothEOF,true);assert.equal(failure.completeFailureCleanup,true);assert.equal(failure.unknown,false);
 await assert.rejects(readFile(join(root,'entry-output','ownership-sidecar.json')),{code:'ENOENT'});
});
