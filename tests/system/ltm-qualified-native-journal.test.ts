import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,chmodSync,rmSync,readFileSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const hash='a'.repeat(64),producerId='cf00502f-3560-4a27-99fa-5169cf633345';
const modulePath='../../scripts/lib/ltm-qualified-native-journal.mjs';
test('native journal joins exact original byte references to one source invocation',async()=>{
 const {createQualifiedNativeJournal,readQualifiedNativeJournal}=await import(modulePath);const directory=realpathSync(mkdtempSync(join(tmpdir(),'ltm-journal-')));chmodSync(directory,0o700);
 try{
 const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},profile={executable:'/owned/docker',digest:hash,host:'unix:///owned.sock',configPath:'/owned/config'};
 const journal=createQualifiedNativeJournal({directory:join(directory,'native'),producerId,context,profile});
 const original=Buffer.from(' leading é trailing \n'),command=journal.begin({executable:'/owned/docker',argv:['literal'],stage:'fixture',output:{kind:'literal',bytes:original}});
 command.observe({kind:'attempt',executable:'/owned/docker',argv:['literal']});command.observe({kind:'spawn',processId:123});command.observe({kind:'chunk',channel:'stdout',bytes:original.subarray(0,10)});command.observe({kind:'chunk',channel:'stdout',bytes:original.subarray(10)});command.observe({kind:'exit',code:0,signal:null});command.observe({kind:'end',channel:'stdout'});command.observe({kind:'end',channel:'stderr'});command.observe({kind:'close',code:0,signal:null});command.complete();
 const reference=journal.close({imageId:'sha256:'+hash});assert.equal(journal.failed,false);
 const decoded=readQualifiedNativeJournal(reference,{producerId,context,profile,imageId:'sha256:'+hash});assert.deepEqual(decoded.commands[0].output.stdout,original);assert.equal(decoded.commands[0].native.exitCode,0);assert.equal(decoded.commands[0].native.stdoutEOF,true);
 const record=JSON.parse(readFileSync(decoded.manifest.records[0].reference.path,'utf8'));assert.equal(record.streams.stdout.reference.bytes,original.length);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('closed success DTO admission refuses credential fields and preserves native JSON bytes',async()=>{
 const {admitQualifiedNativeOutput}=await import(modulePath);const bytes=(value:unknown)=>Buffer.from(JSON.stringify(value)+'\n');
 const userId='6b70ec92-3ccb-41db-8a62-5cb638a296e5',actorId='e677c458-810a-4e31-a512-17ace1304dd7';
 const account={userId,actorId,username:'ltm.desk'};
 assert.equal(admitQualifiedNativeOutput(bytes(account),{kind:'identity-create',username:'ltm.desk'}),true);
 assert.equal(admitQualifiedNativeOutput(bytes({...account,passwordHash:'not-a-real-secret'}),{kind:'identity-create',username:'ltm.desk'}),false);
 assert.equal(admitQualifiedNativeOutput(bytes(account),{kind:'identity-create',username:'ltm.observer'}),false);
 assert.equal(admitQualifiedNativeOutput(bytes({action:'assign-operator',actorId,operator:true}),{kind:'assign-operator',actorId}),true);
 assert.equal(admitQualifiedNativeOutput(Buffer.from('Another authority process owns this SQLite database, or the local writer lease cannot be acquired.\n'),{kind:'writer-refusal'}),true);
 assert.equal(admitQualifiedNativeOutput(Buffer.from('Another authority process owns this SQLite database, or the local writer lease cannot be acquired.\npassword=never-retain\n'),{kind:'writer-refusal'}),false);
 assert.equal(admitQualifiedNativeOutput(Buffer.alloc(0),{kind:'writer-refusal'}),false);
});

test('unsafe native output remains digest-only refused evidence without copying its value',async()=>{
 const {createQualifiedNativeJournal}=await import(modulePath);const {readdirSync}=await import('node:fs');const directory=realpathSync(mkdtempSync(join(tmpdir(),'ltm-unsafe-output-')));chmodSync(directory,0o700);
 try{const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},journal=createQualifiedNativeJournal({directory:join(directory,'native'),producerId,context,profile:{}});
 const command=journal.begin({executable:'/owned/docker',argv:['known-safe-command'],stage:'create',output:{kind:'identity-create',username:'ltm.desk'}});
 command.observe({kind:'attempt',executable:'/owned/docker',argv:['known-safe-command']});command.observe({kind:'spawn',processId:123});command.observe({kind:'chunk',channel:'stdout',bytes:Buffer.from('{"passwordHash":"synthetic-never-persist-value"}\n')});command.observe({kind:'exit',code:0,signal:null});command.observe({kind:'end',channel:'stdout'});command.observe({kind:'end',channel:'stderr'});command.observe({kind:'close',code:0,signal:null});command.complete();
 const manifest=journal.close({imageId:'sha256:'+hash});assert.equal(journal.failed,true);assert.ok(manifest);
 for(const file of readdirSync(join(directory,'native')))assert.equal(readFileSync(join(directory,'native',file)).includes(Buffer.from('synthetic-never-persist-value')),false);
 const row=JSON.parse(readFileSync(join(directory,'native','000001.json'),'utf8'));assert.equal(row.streams.stdout.mode,'refused');assert.equal(row.streams.stdout.reference,null);assert.ok(row.streams.stdout.observedBytes>0);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('collection refusal leaves cleanup admission available and preserves failed partial inventory',async()=>{
 const {createQualifiedNativeJournal,QUALIFIED_NATIVE_JOURNAL_LIMITS}=await import(modulePath);const directory=realpathSync(mkdtempSync(join(tmpdir(),'ltm-journal-cap-')));
 try{const context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},journal=createQualifiedNativeJournal({directory:join(directory,'native'),producerId,context,profile:{},limits:{...QUALIFIED_NATIVE_JOURNAL_LIMITS,ordinaryCommands:1}});
 const finish=(command:any)=>{command.observe({kind:'attempt',executable:'/owned/docker',argv:['known']});command.observe({kind:'spawn',processId:123});command.observe({kind:'exit',code:0,signal:null});for(const channel of ['stdout','stderr'])command.observe({kind:'end',channel});command.observe({kind:'close',code:0,signal:null});command.complete();};
 finish(journal.begin({executable:'/owned/docker',argv:['known'],stage:'body',output:{kind:'empty'}}));
 assert.equal(journal.begin({executable:'/owned/docker',argv:['known'],stage:'refused',output:{kind:'empty'}}).admitted,false);
 const cleanup=journal.begin({executable:'/owned/docker',argv:['known'],stage:'cleanup',cleanup:true,output:{kind:'empty'}});assert.equal(cleanup.admitted,true);finish(cleanup);
 const ref=journal.close({imageId:'sha256:'+hash}),manifest=JSON.parse(readFileSync(ref.path,'utf8'));assert.equal(manifest.complete,false);assert.equal(manifest.counts.cleanup,1);assert.ok(manifest.failures.includes('command-admission'));assert.equal(manifest.records.length,2);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('safe real inspect projection refuses unexpected configuration secrets',async()=>{
 const {admitQualifiedNativeOutput,QUALIFIED_INSPECT_FORMATS}=await import(modulePath);
 assert.equal(QUALIFIED_INSPECT_FORMATS['container-v1'].includes('.Config.Env'),false);
 const volume={Name:'owned-volume',Driver:'local',Scope:'local',Labels:{'airline-ops-lab.qualification':producerId}};
 const spec={kind:'projection',projection:'volume-v1',name:'owned-volume',producerId};
 assert.equal(admitQualifiedNativeOutput(Buffer.from(JSON.stringify([volume])),spec),true);
 assert.equal(admitQualifiedNativeOutput(Buffer.from(JSON.stringify([{...volume,Options:{password:'synthetic'}}])),spec),false);
 assert.equal(admitQualifiedNativeOutput(Buffer.from(JSON.stringify([{...volume,Labels:{...volume.Labels,password:'synthetic'}}])),spec),false);
});

test('retained provisioning plan admits its existing complete original without adding output fields',async()=>{
 const {admitQualifiedNativeOutput}=await import(modulePath);
 const actorId='e677c458-810a-4e31-a512-17ace1304dd7',manifest={key:'portable-fixture',carrier:'LTM',profile:'ltm-domestic-adults-v1',seed:42,referenceTime:'2026-10-04T12:00:00.000Z',rollingTimetable:{enabled:true},employees:[{actorId,username:'ltm.admin'}]};
 const original={key:manifest.key,digest:hash,status:'complete',tenantId:producerId,workspaces:{operations:{workspaceId:producerId,environmentId:actorId},scenarios:{workspaceId:actorId,environmentId:producerId}},employees:manifest.employees,steps:['tenant','workspace:operations','workspace:scenarios','employee:'+actorId],receipts:[] as unknown[]};
 original.receipts=original.steps.map(step=>({step,tenantId:producerId,workspaces:original.workspaces}));
 const plan={key:manifest.key,digest:hash,effectsApplied:false,tenant:{name:'LTM Airlines'},carrier:manifest.carrier,profile:manifest.profile,seed:42,referenceTime:manifest.referenceTime,rollingTimetable:manifest.rollingTimetable,workspaces:[{name:'LTM Operations',mode:'demo',lifecycle:'autonomous'},{name:'LTM Scenarios',mode:'demo',lifecycle:'scenario'}],employees:manifest.employees,original};
 assert.equal(admitQualifiedNativeOutput(Buffer.from(JSON.stringify(plan)),{kind:'provision-plan',manifest}),true);
 assert.equal(admitQualifiedNativeOutput(Buffer.from(JSON.stringify({...plan,original:{...original,digest:'b'.repeat(64)}})),{kind:'provision-plan',manifest}),false);
 assert.equal(admitQualifiedNativeOutput(Buffer.from(JSON.stringify({...plan,passwordHash:'synthetic'})),{kind:'provision-plan',manifest}),false);
});
