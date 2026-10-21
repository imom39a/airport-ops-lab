import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {serviceWriterFatalDiagnostic} from '../support/ltm-service-writer-fixture.ts';
const modulePath='../../scripts/lib/ltm-qualified-native-journal.mjs';
const hash='a'.repeat(64),producerId='cf00502f-3560-4a27-99fa-5169cf633345';
const sha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
// These exact file specimens test composition only. No Docker process is run.
const creationFields=['name','cidFile','autoRemove','commandDigest','attempted','captureSequence','identityOutcome','cid','cidFileReference'];
const lifecycleRefusals=[...creationFields.map(field=>'creation-'+field),'attempt-lifecycle','attempt-unknown','registry-unknown','lifecycle-false','lifecycle-string','flag-only','missing-flag','missing-inspect','changed-latest-inspect','absent-latest-inspect','failed-latest-inspect','malformed-latest-inspect','wrong-image-inspect','wrong-label-inspect','wrong-cid-inspect','rm-wrong-cid','rm-extra-target','rm-unknown-flag','rm-native-failure','rm-missing-EOF','rm-wrong-output','rm-leading-space','rm-trailing-space','rm-double-lf','rm-crlf','present-rm-unknown-flag','present-rm-wrong-output','present-flag-only','rm-before-inspect','rm-before-creation','absence-before-rm'];
for(const [first,variant] of [['offline','positive'],['service','positive'],['offline','present-positive'],['offline','present-positive-force'],...lifecycleRefusals.map(variant=>['offline',variant])])test(`journal ${first}-first immutable creation and authenticated removal: ${variant}`,async()=>{
 const {createQualifiedNativeJournal,verifyQualifiedPortableNativeJournal}=await import(modulePath);
 const ownerPath='../../scripts/verify-ui-platform-container.mjs';const {settleQualifiedCreation}=await import(ownerPath);
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'ltm-journal-route-')));
 try{
 const put=(name:string,value:unknown)=>{const bytes=Buffer.from(JSON.stringify(value)+'\n'),path=join(directory,name);writeFileSync(path,bytes,{mode:0o600});return {path,sha256:sha(bytes),bytes:bytes.length};};
 const raw=(name:string,value:string)=>{const bytes=Buffer.from(value),path=join(directory,name);writeFileSync(path,bytes,{mode:0o600});return {path,sha256:sha(bytes),bytes:bytes.length};};
 const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},imageId='sha256:'+hash,imageTag='owned:fixture',prefix='owned';
 const profile={executable:'/owned/docker',sha256:hash,dockerHost:'unix:///owned.sock',dockerConfigPath:directory};
 const journal=createQualifiedNativeJournal({directory:join(directory,'journal'),producerId,context,profile});
 const native=(body:string[],code:number,stdout='',stderr='',cleanup=false)=>{
  const argv=['--host',profile.dockerHost,'--config',directory,...body];
  const observation=journal.begin({executable:profile.executable,argv,stage:cleanup?'cleanup':'body',cleanup,output:{kind:'literal',bytes:Buffer.from(stdout),stderr:{kind:'literal',bytes:Buffer.from(stderr)}}});
  observation.observe({kind:'attempt',executable:profile.executable,argv});observation.observe({kind:'spawn',processId:100+observation.sequence});
  for(const [channel,value] of [['stdout',stdout],['stderr',stderr]])observation.observe({kind:'chunk',channel,bytes:Buffer.from(value!)});
  observation.observe({kind:'exit',code,signal:null});for(const channel of ['stdout','stderr'])if(!(variant==='rm-missing-EOF'&&body[0]==='rm'&&channel==='stdout'))observation.observe({kind:'end',channel});observation.observe({kind:'close',code,signal:null});observation.complete();return observation.sequence;
 };
 native(['build','-t',imageTag,'.'],0);native(['image','inspect','--format','{{.Id}}',imageTag],0,imageId+'\n');
 native(['volume','create','--label',`airline-ops-lab.qualification=${producerId}`,'owned-volume'],0,'owned-volume\n');
 const containers=['offline','service'].sort((a,b)=>a===first?-1:b===first?1:0).map((kind,index)=>{
  const cid=String(index+1).repeat(64),cidFile=raw(kind+'.cid',cid+'\n'),name=kind==='offline'?prefix+'-cli-7':prefix+'-second-writer';
  const body=['run','--cidfile',cidFile.path,'--rm',...(kind==='offline'?['-i']:[]),'--name',name,imageId,...(kind==='offline'?['node','--import','tsx','scripts/product-identity.ts','disable','--username','ltm.desk']:[])];
  const captureSequence=native(body,1,'',kind==='service'?serviceWriterFatalDiagnostic:'Another authority process owns this SQLite database, or the local writer lease cannot be acquired.\n');
  return {cid,cidFile:cidFile.path,cidFileReference:cidFile,name,autoRemove:true,attempted:true,identityOutcome:'present',captureSequence,commandDigest:sha(Buffer.from(JSON.stringify(body)))};
 });
 // The public producer snapshots creation identity before its registry-only lifecycle update.
 const cid='3'.repeat(64),cidFile=raw('original-service.cid',cid+'\n'),name=prefix+'-service',registry=new Map();
 const body=['create','--cidfile',cidFile.path,'--name',name,imageId];
 if(variant==='rm-before-creation')native(['rm',cid],0,cid+'\n');
 const captureSequence=native(body,0,cid+'\n');
 const tracked={name,cidFile:cidFile.path,autoRemove:false,commandDigest:sha(Buffer.from(JSON.stringify(body))),attempted:true};
 await settleQualifiedCreation(tracked,registry,{result:{code:0},observation:{sequence:captureSequence}},journal);
 const original=registry.get(name);assert.ok(original);assert.equal(Object.hasOwn(tracked,'removedExplicit'),false);
 const identity={Id:cid,Name:'/'+name,Image:imageId,Config:{Labels:{'airline-ops-lab.qualification':producerId}}};
 const inspect=(value:unknown=identity,code=0)=>native(['inspect',cid],code,code===0?JSON.stringify([value])+'\n':'',code===0?'':'Error: No such object: '+cid+'\n');
 if(variant==='rm-before-inspect')native(['rm',cid],0,cid+'\n');
 if(variant!=='missing-inspect')inspect();
 if(variant==='changed-latest-inspect')inspect({...identity,Name:'/unrelated'});
 if(variant==='absent-latest-inspect'||variant==='failed-latest-inspect')inspect(identity,variant==='absent-latest-inspect'?1:125);
 if(variant==='malformed-latest-inspect')inspect({});
 if(variant==='wrong-image-inspect')inspect({...identity,Image:'sha256:'+'b'.repeat(64)});
 if(variant==='wrong-label-inspect')inspect({...identity,Config:{Labels:{'airline-ops-lab.qualification':'e518f4fc-bb4a-4e0c-a68c-46adecf3b7d5'}}});
 if(variant==='wrong-cid-inspect')inspect({...identity,Id:'4'.repeat(64)});
 const absent=()=>native(['inspect',cid],1,'','Error: No such object: '+cid+'\n',true);
 if(variant==='absence-before-rm')absent();
 if(!['flag-only','present-flag-only','rm-before-inspect','rm-before-creation'].includes(variant!)){
  const args=variant==='rm-wrong-cid'?['rm','4'.repeat(64)]:variant==='rm-extra-target'?['rm','4'.repeat(64),cid]:['rm-unknown-flag','present-rm-unknown-flag'].includes(variant!)?['rm','--volumes',cid]:variant==='present-positive-force'?['rm','-f',cid]:['rm',cid];
  native(args,variant==='rm-native-failure'?1:0,['rm-wrong-output','present-rm-wrong-output'].includes(variant!)?'unrelated\n':variant==='rm-leading-space'?' '+cid+'\n':variant==='rm-trailing-space'?cid+' \n':variant==='rm-double-lf'?cid+'\n\n':variant==='rm-crlf'?cid+'\r\n':cid+'\n','',variant!.startsWith('present-'));
 }
 if(!variant!.startsWith('present-')||variant==='present-flag-only')original.removedExplicit=true;
 if(variant!=='absence-before-rm'&&!variant!.startsWith('present-'))absent();
 const creationAttempts=[...containers.map(row=>({...row})),tracked];containers.push(original);
 if(variant!.startsWith('creation-')){
  const field=variant!.slice('creation-'.length);Object.assign(tracked,{[field]:field==='cidFileReference'?{...cidFile,sha256:'b'.repeat(64)}:field==='autoRemove'?true:field==='attempted'?false:field==='captureSequence'?captureSequence+1:field==='cid'?'4'.repeat(64):field==='commandDigest'?'b'.repeat(64):field==='identityOutcome'?'missing-or-invalid':'changed'});
 }
 if(variant==='attempt-lifecycle')Object.assign(tracked,{removedExplicit:true});
 if(variant==='attempt-unknown')Object.assign(tracked,{unknown:true});
 if(variant==='registry-unknown')original.unknown=true;
 if(variant==='lifecycle-false')original.removedExplicit=false;
 if(variant==='lifecycle-string')original.removedExplicit='true';
 if(variant==='missing-flag')delete original.removedExplicit;
 for(const item of containers.filter(row=>row!==original))native(['inspect',item.cid],1,'','Error: No such object: '+item.cid+'\n',true);
 native(['volume','inspect','--format','projection','owned-volume'],0,JSON.stringify([{Name:'owned-volume',Labels:{'airline-ops-lab.qualification':producerId}}])+'\n','',true);
 native(['volume','rm','owned-volume'],0,'owned-volume\n','',true);native(['image','rm',imageTag],0,'','',true);
 const nativeJournal=journal.close({imageId});assert.equal(journal.failed,variant==='rm-missing-EOF');
 const names=['offline-provisioning','writer-exclusion','original-service','original-before-kill','original-after-kill','stopped-restore','restored-provisioning','restored-first-start','restored-second-start','authorized-resume'];
 const proofs=names.map(name=>{const ref=put(name+'.json',name==='writer-exclusion'?{offlineExitCode:1,serviceExitCode:1}:name==='offline-provisioning'?{accounts:[{username:'ltm.admin'},{username:'ltm.facilitator'},{username:'ltm.desk'}]}:{fileSpecimen:true});return {name,path:ref.path,sha256:ref.sha256};});
 const capsule={invocation:producerId,image:{id:imageId,tag:imageTag},source:{fingerprint:hash,requirementFingerprint:hash,planDigest:hash},proofs,qualifiedOwnership:{schemaVersion:2,processOwnership:'reserved-supervisor',imageId,imageTag,dockerCLI:{path:profile.executable,sha256:hash},dockerHost:profile.dockerHost,dockerConfigPath:directory,nativeJournal,containers,creationAttempts,volumes:['owned-volume']}};
 const path=join(directory,'capsule.json');
 if(!['positive','present-positive','present-positive-force'].includes(variant!)){assert.throws(()=>verifyQualifiedPortableNativeJournal(capsule,path,context),/journal refused/);return;}
 verifyQualifiedPortableNativeJournal(capsule,path,context);assert.equal(Object.hasOwn(tracked,'removedExplicit'),false);assert.equal(original.removedExplicit,variant!.startsWith('present-positive')?undefined:true);
 const capsuleRef=put('capsule.json',capsule),invocationId='e518f4fc-bb4a-4e0c-a68c-46adecf3b7d5';
 const minimalConfig=raw('config.json','{}\n');
 const selectedProfile=put('native-profile.json',{dockerExecutable:profile.executable,dockerDigest:profile.sha256,dockerHost:profile.dockerHost,dockerConfig:directory});
 const release=put('execution-release.json',{version:1,executionAuthorized:true,entry:'portable',invocationId,...context,capsulePath:path,profilePath:selectedProfile.path,profileDigest:selectedProfile.sha256,sourcePins:Object.fromEntries(['scripts/verify-ui-platform-container.mjs','scripts/lib/ltm-qualified-native-journal.mjs'].map(path=>[path,sha(readFileSync(path))]))});
 const releaseDigest=release.sha256;
 const {qualifiedSoakBudget}=await import('../../scripts/lib/ltm-soak-qualified-owner.ts');
 const capture=put('final-census.json',{command:['/bin/ps','-axo','pid=,pgid=,ppid=,stat='],processId:104,exitCode:0,actualWait:true,stdoutEOF:true,stderrEOF:true,admitted:true,unknown:false,parseError:null,errors:[],elapsedMs:1,bytes:28,bothEOF:true,stderr:'',leaderUnreapedAtCapture:true,spawnAdmissionClosed:true,stdout:'102 102 101 S\n104 100 101 S\n'});
 const outerBudgetMs=qualifiedSoakBudget('portable',1000),expected={invocationId,entry:'portable',...context,capsuleDigest:capsuleRef.sha256,releaseDigest};
 const side=put('sidecar.json',{...expected,version:1,kind:'external-reserved-soak-ownership',processOwnership:'reserved-supervisor',outerBudgetMs,guardianStart:{guardianPid:101,reservedLeaderPid:102,reservedGroupId:102,leaderUnreaped:true},workerTerminal:{processId:102,exitCode:0,signal:null,bothEOF:true,actualWait:true},nodeTerminal:{processId:103,exitCode:0,signal:null,bothEOF:true,stdoutEOF:true,stderrEOF:true,actualWait:true,argvDigest:hash},finalCensus:{leaderUnreaped:true,spawnAdmissionClosed:true,unknown:false,unexpectedMembers:[],nativeCaptureComplete:true,captureDigest:capture.sha256}});
 const terminal=put('terminal.json',{version:1,kind:'independent-guardian-tool-terminal',invocationId,sidecarDigest:side.sha256,releaseDigest,processId:101,observerProcessId:100,exitCode:0,signal:null,bothEOF:true,actualWait:true,forced:false,unknown:false});
 const observer=put('observer.json',{version:1,kind:'independent-dispatcher-tool-terminal',invocationId,processId:100,exitCode:0,signal:null,bothEOF:true,actualWait:true,forced:false,unknown:false,ownerBudgetMs:outerBudgetMs,elapsedMs:1000,guardianToolTerminalDigest:terminal.sha256,releaseDigest});
 const binding=put('binding.json',{paths:{capsule:path,sidecar:side.path,toolTerminal:terminal.path,observerTerminal:observer.path},expected:{...expected,sidecarDigest:side.sha256,toolTerminalDigest:terminal.sha256,observerTerminalDigest:observer.sha256}});
 const {verifyQualifiedCaseWitness}=await import('../../scripts/lib/ltm-soak-qualified-cases.ts');
 for(const role of ['route:cid-cleanup','route:portable-cli-profile']){
  const witness={version:2,...context,role,binding:{path:binding.path,sha256:binding.sha256},nativeJournal:{path:nativeJournal.path,sha256:nativeJournal.sha256},toolTerminal:{path:observer.path,sha256:observer.sha256},nativeRelease:{path:release.path,sha256:release.sha256},nativeProfile:{path:selectedProfile.path,sha256:selectedProfile.sha256},minimalConfig:{path:minimalConfig.path,sha256:minimalConfig.sha256}};
  const badProfile={executable:'/missing/fake-docker',sha256:'b'.repeat(64)};
  await assert.rejects(verifyQualifiedCaseWitness(role,(({path,sha256})=>({path,sha256}))(put(role.replace(':','-')+'-profile.json',{...witness,nativeProfile:badProfile})),context),/case inventory refused/);
  for(const change of [{nativeRelease:{path:release.path,sha256:hash}},{nativeProfile:(({path,sha256})=>({path,sha256}))(put(role.replace(':','-')+'-changed-profile.json',{dockerExecutable:'/changed/native/docker',dockerDigest:'b'.repeat(64),dockerHost:profile.dockerHost,dockerConfig:directory}))},{minimalConfig:(({path,sha256})=>({path,sha256}))(raw(role.replace(':','-')+'-changed-config','[]\n'))}]){
   const changed=put(role.replace(':','-')+'-negative-'+Object.keys(change)[0]+'.json',{...witness,...change});await assert.rejects(verifyQualifiedCaseWitness(role,{path:changed.path,sha256:changed.sha256},context),/case inventory refused/);
  }
  const witnessRef=put(role.replace(':','-')+'.json',witness);await verifyQualifiedCaseWitness(role,{path:witnessRef.path,sha256:witnessRef.sha256},context);
  await assert.rejects(verifyQualifiedCaseWitness(role,(({path,sha256})=>({path,sha256}))(put(role.replace(':','-')+'-stale.json',{...witness,version:1})),context),/case inventory refused/);
  await assert.rejects(verifyQualifiedCaseWitness(role,(({path,sha256})=>({path,sha256}))(put(role.replace(':','-')+'-terminal.json',{...witness,toolTerminal:{path:terminal.path,sha256:terminal.sha256}})),context),/case inventory refused/);
 }

 for(const mutate of [()=>({...capsule,qualifiedOwnership:{...capsule.qualifiedOwnership,containers:containers.slice(1)}}),()=>({...capsule,proofs:proofs.slice(1)}),()=>({...capsule,qualifiedOwnership:{...capsule.qualifiedOwnership,creationAttempts:[]}}),()=>({...capsule,source:{...capsule.source,fingerprint:'b'.repeat(64)}})])assert.throws(()=>verifyQualifiedPortableNativeJournal(mutate(),path,context),/journal refused/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});
