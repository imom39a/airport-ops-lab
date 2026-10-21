import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {verifyQualifiedEntryIndex,qualifiedSoakBudget,type QualifiedSoakEntry} from '../../scripts/lib/ltm-soak-qualified-owner.ts';
const hash='a'.repeat(64),sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
// These are controlled file specimens. They prove index refusal, not actual
// guardian execution or functional acceptance.
function sixBindings(directory:string,context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},capsuleValue:unknown={controlledFileSpecimen:true}){
 const entries: {bindingPath:string;bindingDigest:string}[]=[];
 for(const [ordinal,entry] of (['controlled','production','controlled-direct-writer','production-direct-writer','resume','portable'] as QualifiedSoakEntry[]).entries()){
  const dir=join(directory,entry);mkdirSync(dir,{mode:0o700});
  const put=(name:string,value:unknown)=>{const path=join(dir,name),bytes=Buffer.from(JSON.stringify(value));writeFileSync(path,bytes,{mode:0o600});return {path,digest:sha(bytes)};};
  const invocationId=`e518f4fc-bb4a-4e0c-a68c-46adecf3b7d${ordinal}`,releaseDigest=hash;
  const capsule=put('capsule.json',typeof capsuleValue==='function'?capsuleValue(dir):capsuleValue);
  const capture=put('final-census.json',{command:['/bin/ps','-axo','pid=,pgid=,ppid=,stat='],processId:104,exitCode:0,actualWait:true,stdoutEOF:true,stderrEOF:true,admitted:true,unknown:false,parseError:null,errors:[],elapsedMs:1,bytes:28,bothEOF:true,stderr:'',leaderUnreapedAtCapture:true,spawnAdmissionClosed:true,stdout:'102 102 101 S\n104 100 101 S\n'});
  const outerBudgetMs=qualifiedSoakBudget(entry,1000);
  const expected={invocationId,entry,...context,capsuleDigest:capsule.digest,releaseDigest};
  const sidecar=put('sidecar.json',{...expected,version:1,kind:'external-reserved-soak-ownership',processOwnership:'reserved-supervisor',outerBudgetMs,guardianStart:{guardianPid:101,reservedLeaderPid:102,reservedGroupId:102,leaderUnreaped:true},workerTerminal:{processId:102,exitCode:0,signal:null,bothEOF:true,actualWait:true},nodeTerminal:{processId:103,exitCode:0,signal:null,bothEOF:true,stdoutEOF:true,stderrEOF:true,actualWait:true,argvDigest:hash},finalCensus:{leaderUnreaped:true,spawnAdmissionClosed:true,unknown:false,unexpectedMembers:[],nativeCaptureComplete:true,captureDigest:capture.digest}});
  const terminal=put('terminal.json',{version:1,kind:'independent-guardian-tool-terminal',invocationId,sidecarDigest:sidecar.digest,releaseDigest,processId:101,observerProcessId:100,exitCode:0,signal:null,bothEOF:true,actualWait:true,forced:false,unknown:false});
  const observer=put('observer.json',{version:1,kind:'independent-dispatcher-tool-terminal',invocationId,processId:100,exitCode:0,signal:null,bothEOF:true,actualWait:true,forced:false,unknown:false,ownerBudgetMs:outerBudgetMs,elapsedMs:1000,guardianToolTerminalDigest:terminal.digest,releaseDigest});
  const binding=put('binding.json',{paths:{capsule:capsule.path,sidecar:sidecar.path,toolTerminal:terminal.path,observerTerminal:observer.path},expected:{...expected,sidecarDigest:sidecar.digest,toolTerminalDigest:terminal.digest,observerTerminalDigest:observer.digest}});
  entries.push({bindingPath:binding.path,bindingDigest:binding.digest});
 }
 return entries;
}
test('six valid ownership specimens do not substitute for twelve actual case/control inventories',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'ltm-case-index-'));
 try{
  const path=join(directory,'index.json');
  writeFileSync(path,JSON.stringify({version:1,sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash,entries:sixBindings(directory)}),{mode:0o600});
  await assert.rejects(async()=>verifyQualifiedEntryIndex(path),/case inventory refused/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('case coverage is closed and rejects an empty or duplicate role inventory',async()=>{
 const {verifyQualifiedCaseInventory,QUALIFIED_CASE_ROLES}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');
 const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash};
 const cases=Object.keys(QUALIFIED_CASE_ROLES).map(id=>({id,proofs:[]}));
 await assert.rejects(verifyQualifiedCaseInventory({version:2,...context,cases},context),/case inventory refused/);
 await assert.rejects(verifyQualifiedCaseInventory({version:2,...context,cases:[...cases.slice(1),cases[1]]},context),/case inventory refused/);
 await assert.rejects(verifyQualifiedCaseInventory({version:2,...context,sourceFingerprint:'b'.repeat(64),cases},context),/case inventory refused/);
});

test('a role cannot substitute a missing or hash-tampered raw witness',async()=>{
 const {verifyQualifiedCaseInventory,QUALIFIED_CASE_ROLES}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');
 const directory=mkdtempSync(join(tmpdir(),'ltm-case-witness-'));
 try{
  const path=join(directory,'witness.json');writeFileSync(path,'{}\n',{mode:0o600});
  const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash};
  const cases=Object.entries(QUALIFIED_CASE_ROLES).map(([id,roles])=>{const casePath=join(directory,id+'.json'),raw=Buffer.from(JSON.stringify({id,proofs:roles.map(role=>({role,witness:{path,sha256:hash}}))}));writeFileSync(casePath,raw,{mode:0o600});return {id,inventory:{path:casePath,sha256:sha(raw)}};});
  await assert.rejects(verifyQualifiedCaseInventory({version:2,...context,cases},context),/case inventory refused/);
  rmSync(path);await assert.rejects(verifyQualifiedCaseInventory({version:2,...context,cases},context),/ENOENT/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('relabelled generic helper output cannot prove real collision or Source terminal controls',async()=>{
 const {verifyQualifiedCaseWitness}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');
 const directory=mkdtempSync(join(tmpdir(),'ltm-role-native-'));
 try{
  const put=(name:string,value:unknown)=>{const path=join(directory,name),raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600});return {path,sha256:sha(raw)};};
  const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash};
  const raw=put('generic-helper.json',{failure:null,freshPostkillNonce:'a'.repeat(16),result:{node:{event:'node-closed',code:-9,bothEOF:true},leaderActualExit:-9,canaryAliveAfterCleanup:true,finalCensus:{native:{exitCode:0,bothEOF:true,refusal:null,cleanupTerminalUnknown:false},admissionRefusal:null,unexpected:[]},case:{control:'container-collision'},verdict:'EXPECTED_REFUSAL'}});
  const toolTerminal=put('controlled-terminal.json',{processId:123,exitCode:1,actualWait:true,bothEOF:true,unknown:false,forced:false});
  for(const control of ['container-collision','volume-collision','image-collision','unrelated-resource','source-terminal-unknown','attach-terminal-unknown','changed-config','remote-context']){
   const role=`native:${control}`,witness=put(control+'.json',{version:1,...context,role,control,raw,toolTerminal,expectedExit:1,expectedVerdict:'EXPECTED_REFUSAL'});
   await assert.rejects(verifyQualifiedCaseWitness(role,witness,context),/case inventory refused/);
  }
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('a requirements-axis specimen cannot be relabelled as a source-axis composition refusal',async()=>{
 const {verifyQualifiedCaseWitness}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');
 const directory=mkdtempSync(join(tmpdir(),'ltm-role-context-'));
 try{
  const validDir=join(directory,'valid'),badDir=join(directory,'bad');mkdirSync(validDir);mkdirSync(badDir);
  const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash};
  const valid=sixBindings(validDir,context)[1]!,bad=sixBindings(badDir,{...context,requirementFingerprint:'b'.repeat(64)})[1]!;
  const value={version:1,...context,role:'refusal:source-context',control:'source-context',fixtureKind:'controlled-soak-composition-negative',validBinding:{path:valid.bindingPath,sha256:valid.bindingDigest},binding:{path:bad.bindingPath,sha256:bad.bindingDigest}};
  const path=join(directory,'relabelled.json'),raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600});
  await assert.rejects(verifyQualifiedCaseWitness(value.role,{path,sha256:sha(raw)},context),/case inventory refused/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

// File specimens below exercise the exported evidence gate, not native runtime.
test('inherited case IDs refuse before any subsequent inventory IO',async()=>{
 const {verifyQualifiedCaseInventory,QUALIFIED_CASE_ROLES}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');
 const directory=mkdtempSync(join(tmpdir(),'ltm-inherited-case-'));
 try{const path=join(directory,'inherited.json'),raw=Buffer.from(JSON.stringify({id:'toString',proofs:[]}));writeFileSync(path,raw,{mode:0o600});
 const ids=Object.keys(QUALIFIED_CASE_ROLES),cases=[{id:'toString',inventory:{path,sha256:sha(raw)}},...ids.slice(1).map(id=>({id,inventory:{path:join(directory,'next-sentinel-must-not-open'),sha256:hash}}))];
 const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash};
 await assert.rejects(verifyQualifiedCaseInventory({version:2,...context,cases},context),error=>error instanceof Error&&error.message==='Qualified case inventory refused');
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('worker detail joins generic guardian refusal without rewriting either process layer',async()=>{
 const {verifyQualifiedCaseWitness}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');const directory=mkdtempSync(join(tmpdir(),'ltm-worker-detail-'));
 try{let i=0;const put=(value:unknown)=>{const path=join(directory,String(i++)+'.json'),raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600});return {path,sha256:sha(raw)};};
 const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},invocationId='b37017aa-a418-4d25-a7a6-4ca0aa0562d1';
 const guardBytes=await import('node:fs/promises').then(fs=>fs.readFile('scripts/lib/ltm-soak-owned-entry.py'));
 const profile=put({dockerHost:'tcp://remote:2375',dockerDigest:hash}),release=put({...context,invocationId,profileDigest:profile.sha256,nodeDigest:hash,sourcePins:{'scripts/lib/ltm-soak-owned-entry.py':sha(guardBytes)}});
 const detail={kind:'qualified-entry-refusal',errorType:'RuntimeError',reason:'unix-cli-profile-required',nodeConstructionAttempts:0,nodeObservation:null};
 const refusal={kind:'qualified-ownership-refusal',errorType:'RuntimeError',reason:'qualified-worker-refused',leaderProcessId:202,leaderExitCode:1,leaderActuallyWaited:true,workerBothEOF:true,workerStdoutHex:'',workerStderrHex:Buffer.from(JSON.stringify(detail)+'\n').toString('hex'),nodeConstructionAttempts:0,nodeUnresolved:false,completeFailureCleanup:true,censusChildrenClosed:true,unknown:false};
 const guardianOutput=put({kind:'actual-guardian-wait',processId:201,exitCode:1,actualWait:true,bothEOF:true,stdout:JSON.stringify(refusal),stderr:''});
 const raw=put({kind:'qualified-entry-admission-control',...context,invocationId,control:'remote-context',guardSHA256:sha(guardBytes),guardianOutput,release,profile});
 const toolTerminal=put({processId:200,exitCode:1,actualWait:true,bothEOF:true,unknown:false,forced:false});
 const role='native:remote-context',witness=put({version:1,...context,role,control:'remote-context',raw,toolTerminal});
 await verifyQualifiedCaseWitness(role,witness,context);
 for(const change of [{...refusal,workerStderrHex:Buffer.from(JSON.stringify({...detail,reason:'other-refusal'})+'\n').toString('hex')},{...refusal,leaderExitCode:0},{...refusal,reason:'unix-cli-profile-required'}]){
 const badRaw=put({kind:'qualified-entry-admission-control',...context,invocationId,control:'remote-context',guardSHA256:sha(guardBytes),guardianOutput:put({kind:'actual-guardian-wait',processId:201,exitCode:1,actualWait:true,bothEOF:true,stdout:JSON.stringify(change),stderr:''}),release,profile});
 await assert.rejects(verifyQualifiedCaseWitness(role,put({version:1,...context,role,raw:badRaw,toolTerminal}),context),/case inventory refused/);
 }
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('legacy CID format refuses without the native journal, including expected nonzero specimens',async()=>{
 const {verifyQualifiedCaseWitness}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');const directory=mkdtempSync(join(tmpdir(),'ltm-cid-refusal-'));
 try{let i=0;const put=(value:unknown)=>{const path=join(directory,String(i++)+'.json'),raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600});return {path,sha256:sha(raw)};};
 const rawFile=(value:string)=>{const path=join(directory,String(i++)+'.raw'),raw=Buffer.from(value);writeFileSync(path,raw,{mode:0o600});return {path,sha256:sha(raw)};};
 const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},cid='c'.repeat(64),imageId='sha256:'+hash,name='owned-second-writer',imageTag='owned:fixture',invocation='owned-fixture';
 const config=rawFile('{}\n'),profile={executable:'/opt/homebrew/Cellar/docker/24.0.2/bin/docker',executableDigest:'dc27b4d24633529a8cc9b0aa3ad3b861a3f77ffe6b80cd600f5310efde14fa03',dockerHost:'unix:///private/owned.sock',dockerConfig:directory,config},cidFile=rawFile(cid+'\n');
 const prefix=[profile.executable,'--host',profile.dockerHost,'--config',directory],body=['run','--cidfile',cidFile.path,'--rm','--name',name,imageId];
 const cmd=(args:string[],exitCode:number,stdout='',stderr='')=>({argv:[...prefix,...args],exitCode,stdout,stderr,actualWait:true,bothEOF:true,unknown:false,signal:null});
 const creation=cmd(body,1,'','Another authority process owns the database\n'),absentInspection=cmd(['inspect',cid],1,'','No such object: '+cid),volumeBefore=rawFile(JSON.stringify([{Name:'owned-volume',Labels:{'airline-ops-lab.qualification':invocation}}])),volumeRemoval=cmd(['volume','rm','owned-volume'],0),imageBefore=cmd(['image','inspect','--format','{{.Id}}',imageTag],0,imageId+'\n'),imageRemoval=cmd(['image','rm',imageTag],0);
 const capsule={invocation,image:{id:imageId},checks:[{id:'writer-exclusion',status:'passed',offlineCliRejected:true,secondApplicationRejected:true}],qualifiedOwnership:{processOwnership:'reserved-supervisor',imageId,imageTag,containers:[{cid,cidFile:cidFile.path,name,autoRemove:true,commandDigest:sha(Buffer.from(JSON.stringify(body)))}],volumes:['owned-volume']}};
 const bindDir=join(directory,'bindings');mkdirSync(bindDir);const bound=sixBindings(bindDir,context,capsule)[5]!;
 const role='route:cid-cleanup',toolTerminal=put({processId:200,exitCode:0,actualWait:true,bothEOF:true,unknown:false,forced:false});
 const witness=(created:typeof creation)=>{const raw=put({version:1,kind:'qualified-native-route-observation',route:'cid-cleanup',...context,invocationId:'e518f4fc-bb4a-4e0c-a68c-46adecf3b7d5',profile,binding:{path:bound.bindingPath,sha256:bound.bindingDigest},commands:[created,absentInspection,volumeRemoval,imageBefore,imageRemoval],containers:[{cidFile,creation:created,absentInspection}],volumes:[{before:volumeBefore,removal:volumeRemoval}],images:[{before:imageBefore,removal:imageRemoval}]});return put({version:1,...context,role,raw,toolTerminal});};
 await assert.rejects(verifyQualifiedCaseWitness(role,witness(creation),context),/case inventory refused/);
 await assert.rejects(verifyQualifiedCaseWitness(role,witness({...creation,stderr:'unrelated failure'}),context),/case inventory refused/);
 await assert.rejects(verifyQualifiedCaseWitness(role,witness({...creation,exitCode:125}),context),/case inventory refused/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

for(const first of ['offline','service'])test(`legacy LTM portable ${first}-first specimens require the new native journal`,async()=>{
 const {verifyQualifiedCaseWitness}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');const directory=mkdtempSync(join(tmpdir(),'ltm-real-cid-shape-'));
 try{let i=0;const put=(value:unknown)=>{const path=join(directory,String(i++)+'.json'),raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600});return {path,sha256:sha(raw)};};
 const rawFile=(value:string)=>{const path=join(directory,String(i++)+'.raw'),raw=Buffer.from(value);writeFileSync(path,raw,{mode:0o600});return {path,sha256:sha(raw)};};
 const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},imageId='sha256:'+hash,imageTag='owned:ltm-fixture',invocation='owned-ltm-fixture',username='ltm.airport-agent';
 const config=rawFile('{}\n'),profile={executable:'/opt/homebrew/Cellar/docker/24.0.2/bin/docker',executableDigest:'dc27b4d24633529a8cc9b0aa3ad3b861a3f77ffe6b80cd600f5310efde14fa03',dockerHost:'unix:///private/owned.sock',dockerConfig:directory,config};
 const prefix=[profile.executable,'--host',profile.dockerHost,'--config',directory];const cmd=(args:string[],exitCode:number,stdout='',stderr='')=>({argv:[...prefix,...args],exitCode,stdout,stderr,actualWait:true,bothEOF:true,unknown:false,signal:null});
 const items=['offline','service'].map((kind,index)=>{const cid=String(index+1).repeat(64),cidFile=rawFile(cid+'\n'),name=kind==='offline'?'owned-cli-7':'owned-second-writer';
 const body=['run','--cidfile',cidFile.path,'--label',`airline-ops-lab.qualification=${invocation}`,'--rm',...(kind==='offline'?['-i']:[]),'--name',name,'--mount','type=volume,src=owned-volume,dst=/data',imageId,...(kind==='offline'?['node','--import','tsx','scripts/product-identity.ts','disable','--username',username]:[])];
 return {kind,cid,cidFile,name,body,creation:cmd(body,1,'','Error: Another authority process owns the environment\n'),absentInspection:cmd(['inspect',cid],1,'','No such object: '+cid)};}).sort((a,b)=>a.kind===first?-1:b.kind===first?1:0);
 const volumeBefore=rawFile(JSON.stringify([{Name:'owned-volume',Labels:{'airline-ops-lab.qualification':invocation}}])),volumeRemoval=cmd(['volume','rm','owned-volume'],0),imageBefore=cmd(['image','inspect','--format','{{.Id}}',imageTag],0,imageId+'\n'),imageRemoval=cmd(['image','rm',imageTag],0);
 let proofRefs:{name:string;path:string;sha256:string}[]=[];
 const bindDir=join(directory,'bindings');mkdirSync(bindDir);
 const bound=sixBindings(bindDir,context,(dir:string)=>{if(!dir.endsWith('/portable'))return {controlledFileSpecimen:true};
 const names=['offline-provisioning','writer-exclusion','original-service','original-before-kill','original-after-kill','stopped-restore','restored-provisioning','restored-first-start','restored-second-start','authorized-resume'];
 proofRefs=names.map(name=>{const path=join(dir,name+'.json'),raw=Buffer.from(JSON.stringify(name==='writer-exclusion'?{offlineExitCode:1,serviceExitCode:1}:name==='offline-provisioning'?{accounts:[{username:'ltm.admin'},{username:'ltm.facilitator'},{username}]}:{controlledFileSpecimen:true}));writeFileSync(path,raw,{mode:0o600});return {name,path,sha256:sha(raw)};});
 return {invocation,image:{id:imageId},portable:{kind:'functional-portable-recovery'},proofs:proofRefs,checks:[],qualifiedOwnership:{processOwnership:'reserved-supervisor',imageId,imageTag,containers:items.map(item=>({cid:item.cid,cidFile:item.cidFile.path,name:item.name,autoRemove:true,commandDigest:sha(Buffer.from(JSON.stringify(item.body)))})),volumes:['owned-volume']}};
 })[5]!;
 const role='route:cid-cleanup',toolTerminal=put({processId:200,exitCode:0,actualWait:true,bothEOF:true,unknown:false,forced:false});
 const witness=(changed=items,overrides:Record<string,unknown>={})=>put({version:1,...context,role,raw:put({version:1,kind:'qualified-native-route-observation',route:'cid-cleanup',...context,invocationId:'e518f4fc-bb4a-4e0c-a68c-46adecf3b7d5',profile,binding:{path:bound.bindingPath,sha256:bound.bindingDigest},commands:[...changed.flatMap(item=>[item.creation,item.absentInspection]),volumeRemoval,imageBefore,imageRemoval],containers:changed.map(item=>({cidFile:item.cidFile,creation:item.creation,absentInspection:item.absentInspection})),volumes:[{before:volumeBefore,removal:volumeRemoval}],images:[{before:imageBefore,removal:imageRemoval}],...overrides}),toolTerminal});
 await assert.rejects(verifyQualifiedCaseWitness(role,witness(),context),/case inventory refused/);
 for(const mutation of ['unrelated','exit125','unknown','missing-cid','missing-row']){const changed=items.map(item=>({...item,creation:{...item.creation}}));if(mutation==='unrelated')changed[0]!.creation.stderr='unrelated failure';if(mutation==='exit125')changed[0]!.creation.exitCode=125;if(mutation==='unknown')changed[0]!.creation.unknown=true;if(mutation==='missing-cid')changed[0]!.cidFile=rawFile('3'.repeat(64)+'\n');if(mutation==='missing-row')changed.pop();await assert.rejects(verifyQualifiedCaseWitness(role,witness(changed),context),/case inventory refused/);}
 const binding=JSON.parse(readFileSync(bound.bindingPath,'utf8')),originalCapsule=JSON.parse(readFileSync(binding.paths.capsule,'utf8'));
 const reseal=(capsule:unknown)=>{const write=(path:string,value:unknown)=>{const raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600});return sha(raw);};
 binding.expected.capsuleDigest=write(binding.paths.capsule,capsule);const side=JSON.parse(readFileSync(binding.paths.sidecar,'utf8'));side.capsuleDigest=binding.expected.capsuleDigest;binding.expected.sidecarDigest=write(binding.paths.sidecar,side);
 const terminal=JSON.parse(readFileSync(binding.paths.toolTerminal,'utf8'));terminal.sidecarDigest=binding.expected.sidecarDigest;binding.expected.toolTerminalDigest=write(binding.paths.toolTerminal,terminal);
 const observer=JSON.parse(readFileSync(binding.paths.observerTerminal,'utf8'));observer.guardianToolTerminalDigest=binding.expected.toolTerminalDigest;binding.expected.observerTerminalDigest=write(binding.paths.observerTerminal,observer);bound.bindingDigest=write(bound.bindingPath,binding);};
 reseal({...originalCapsule,proofs:originalCapsule.proofs.filter((proof:{name:string})=>proof.name!=='writer-exclusion')});
 await assert.rejects(verifyQualifiedCaseWitness(role,witness(),context),/case inventory refused/);reseal(originalCapsule);
 const writer=proofRefs.find(value=>value.name==='writer-exclusion')!;writeFileSync(writer.path,JSON.stringify({offlineExitCode:1,serviceExitCode:2}),{mode:0o600});
 await assert.rejects(verifyQualifiedCaseWitness(role,witness(),context),/case inventory refused/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('Sourcecopy roles refuse a self-asserted adoption before opening its artifact graph',async()=>{
 const {verifyQualifiedCaseWitness}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');
 const directory=mkdtempSync(join(tmpdir(),'ltm-sourcecopy-self-contained-'));
 try{
  const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash};
  for(const role of ['source-copy:baseline','source-copy:reserved']){
   const body=Buffer.from(JSON.stringify({version:1,...context,role,adoptedSource:{path:join(directory,'must-not-open-adoption.json'),sha256:hash},disposition:{path:join(directory,'must-not-open-disposition.json'),sha256:hash},raw:{path:join(directory,'must-not-open-raw.json'),sha256:hash},initialTool:{path:join(directory,'must-not-open-initial-tool.json'),sha256:hash},actualTool:{path:join(directory,'must-not-open-final-tool.json'),sha256:hash}}));
   const path=join(directory,role.replace(':','-')+'.json');writeFileSync(path,body,{mode:0o600});
   await assert.rejects(verifyQualifiedCaseWitness(role,{path,sha256:sha(body)},context),error=>error instanceof Error&&error.message==='Qualified case inventory refused');
  }
 }finally{rmSync(directory,{recursive:true,force:true});}
});


// These specimens exercise the production frame grammar only. Native evidence
// still requires the selected immutable adoption and full public witness gate.
test('Sourcecopy original frame codec admits only declared ordered layouts without discarding frames',async()=>{
 const {decodeSourceCopyOriginalToolFrames:decode}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');
 const start={proofOutputDirectory:'/private/tmp/grammar-only-output',case:'source-copy-baseline-owner-death',controllerPid:123,stage:'pre-helper-construction'};
 const terminal={guardianExit:1,elapsedMs:12,worker:123};
 const row=(value:unknown)=>JSON.stringify(value)+'\n';
 const together={initialOutput:'',finalOutput:row(start)+row(terminal),rowLayout:{initial:0,final:2},startLocation:'final.output row0',terminalLocation:'final.output row1'};
 const split={initialOutput:row(start),finalOutput:row(terminal),rowLayout:{initial:1,final:1},startLocation:'initial.output row0',terminalLocation:'final.output row0'};
 for(const input of [together,split])assert.deepEqual(decode(input),{start,terminal});
 assert.equal(decode({...together,finalOutput:row(start)+row({...terminal,guardianExit:0})}).terminal.guardianExit,0);
 const variants:[string,unknown][]=[
  ['undeclared layout',{...together,rowLayout:{initial:1,final:2}}],
  ['string row count',{...together,rowLayout:{initial:'0',final:2}}],
  ['missing layout',{...together,rowLayout:undefined}],
  ['missing layout key',{...together,rowLayout:{final:2}}],
  ['unknown layout key',{...together,rowLayout:{initial:0,final:2,extra:0}}],
  ['wrong start location',{...together,startLocation:'initial.output row0'}],
  ['wrong terminal location',{...together,terminalLocation:'final.output row0'}],
  ['missing start location',{...together,startLocation:undefined}],
  ['unaccounted initial row',{...together,initialOutput:row(start)}],
  ['blank initial frame',{...together,initialOutput:'\n'}],
  ['malformed JSON',{...together,finalOutput:'{\n'+row(terminal)}],
  ['extra JSON frame',{...together,finalOutput:together.finalOutput+'{}\n'}],
  ['trailing blank frame',{...together,finalOutput:together.finalOutput+'\n'}],
  ['trailing whitespace frame',{...together,finalOutput:together.finalOutput+' \n'}],
  ['outside record whitespace',{...together,finalOutput:' '+together.finalOutput}],
  ['reversed roles',{...together,finalOutput:row(terminal)+row(start)}],
  ['missing terminal',{...together,finalOutput:row(start)}],
  ['extra start key',{...together,finalOutput:row({...start,extra:true})+row(terminal)}],
  ['wrong start stage',{...together,finalOutput:row({...start,stage:'after-helper'})+row(terminal)}],
  ['invalid controller',{...together,finalOutput:row({...start,controllerPid:0})+row(terminal)}],
  ['relative output',{...together,finalOutput:row({...start,proofOutputDirectory:'relative'})+row(terminal)}],
  ['invalid exit',{...together,finalOutput:row(start)+row({...terminal,guardianExit:2})}],
  ['invalid elapsed',{...together,finalOutput:row(start)+row({...terminal,elapsedMs:600001})}],
  ['invalid worker',{...together,finalOutput:row(start)+row({...terminal,worker:0})}],
  ['split extra initial blank',{...split,initialOutput:split.initialOutput+'\n'}],
  ['split wrong terminal location',{...split,terminalLocation:'final.output row1'}],
 ];
 for(const [name,input]of variants)assert.throws(()=>decode(input as Parameters<typeof decode>[0]),/Qualified case inventory refused/,name);
});
