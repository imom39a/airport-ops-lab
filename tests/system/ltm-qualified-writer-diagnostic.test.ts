import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {serviceWriterFatalCode,serviceWriterFatalDiagnostic,capturedServiceWriterDiagnostic} from '../support/ltm-service-writer-fixture.ts';
const ownerPath='../../scripts/verify-ui-platform-container.mjs',journalPath='../../scripts/lib/ltm-qualified-native-journal.mjs';
test('actual pinned Node fatal writer cause is captured unchanged by the public owner',async()=>{
 assert.equal(process.version,'v24.18.1');
 const {runOwnedProcess}=await import(ownerPath),{createQualifiedNativeJournal,readQualifiedNativeJournal}=await import(journalPath);
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'ltm-fatal-writer-'))),producerId='cf00502f-3560-4a27-99fa-5169cf633345',hash='a'.repeat(64),context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},profile={};
 try{
  const args=['--input-type=module','-e',serviceWriterFatalCode],journal=createQualifiedNativeJournal({directory:join(directory,'journal'),producerId,context,profile});
  const observation=journal.begin({executable:process.execPath,argv:args,stage:'formatter-mechanism-only',output:{kind:'empty',stderr:{kind:'writer-refusal'}}}),chunks:{stdout:Buffer[];stderr:Buffer[]}={stdout:[],stderr:[]};let observedBytes=0;
  const result=await runOwnedProcess(process.execPath,args,{timeout:2000},'reserved-supervisor',{...observation,observe(event:any){if(event.kind==='chunk'){observedBytes+=event.bytes.length;assert.ok(observedBytes<=65536);if(event.channel==='stdout')chunks.stdout.push(Buffer.from(event.bytes));else if(event.channel==='stderr')chunks.stderr.push(Buffer.from(event.bytes));}observation.observe(event);}});observation.complete();
  const stdout=Buffer.concat(chunks.stdout),stderr=Buffer.concat(chunks.stderr),reference=journal.close({imageId:'sha256:'+hash});
  if(process.env.LTM_WRITER_PROOF_DIR){const evidence=process.env.LTM_WRITER_PROOF_DIR;writeFileSync(join(evidence,'stderr.bin'),stderr,{flag:'wx',mode:0o600});writeFileSync(join(evidence,'stdout.bin'),stdout,{flag:'wx',mode:0o600});writeFileSync(join(evidence,'native-result.json'),JSON.stringify({mechanismOnly:true,actualNode:process.version,argv:args,code:result.code,signal:result.signal??null,normalizedStderr:result.stderr,journalFailed:journal.failed})+'\n',{flag:'wx',mode:0o600});}
  assert.deepEqual(stderr,Buffer.from(serviceWriterFatalDiagnostic));assert.equal(result.code,1);assert.equal(result.signal,null);assert.deepEqual(stdout,Buffer.alloc(0));
  assert.match(stderr.toString('utf8'),/^ {6}at /m);assert.match(stderr.toString('utf8'),/\.\.\. \d+ lines matching cause stack trace \.\.\./);
  assert.equal(journal.failed,false);
  const decoded=readQualifiedNativeJournal(reference,{producerId,context,profile,imageId:'sha256:'+hash});assert.deepEqual(decoded.commands[0].output.stderr,stderr);assert.equal(decoded.commands[0].native.exitCode,1);
 }finally{rmSync(directory,{recursive:true,force:true});}
});


test('service fatal and CLI bare writer diagnostics use separate closed grammars',async()=>{
 const {admitQualifiedNativeOutput}=await import(journalPath);
 const fatal=Buffer.from(serviceWriterFatalDiagnostic),message='Another authority process owns this SQLite database, or the local writer lease cannot be acquired.';
 const admit=(value:string|Buffer,kind:string)=>admitQualifiedNativeOutput(Buffer.from(value),{kind});
 assert.equal(admit(fatal,'writer-service-refusal'),true);assert.equal(admit(fatal,'writer-cli-refusal'),false);
 assert.equal(admit(message+'\n','writer-cli-refusal'),true);assert.equal(admit(message+'\n','writer-service-refusal'),false);
 for(const changed of [
  serviceWriterFatalDiagnostic+'unknown tail\n',
  serviceWriterFatalDiagnostic.replace(message,'An unrelated startup failure'),
  serviceWriterFatalDiagnostic.replace('database is locked','unknown database error'),
  serviceWriterFatalDiagnostic.replace('errcode: 5','errcode: 6'),
  serviceWriterFatalDiagnostic.replace('writer-lease.ts:3:19','unrelated.ts:3:19'),
  serviceWriterFatalDiagnostic.replace('      at acquireWriterLease','        at acquireWriterLease'),
  serviceWriterFatalDiagnostic.replace('4 lines matching cause stack trace','0 lines matching cause stack trace'),
  serviceWriterFatalDiagnostic.replace("    code: 'ERR_SQLITE_ERROR',","    unknown: 'synthetic-extra',\n    code: 'ERR_SQLITE_ERROR',"),
 ])assert.equal(admit(changed,'writer-service-refusal'),false);
});

test('captured service writer refusal admits its exact anonymous main frame and rejects unknown diagnostics',async()=>{
 const {qualifiedNativeCapture}=await import(ownerPath),{admitQualifiedNativeOutput}=await import(journalPath);
 const capture=qualifiedNativeCapture(['run','--rm','--name','owned-second-writer','sha256:'+'a'.repeat(64)],{}, {id:'cf00502f-3560-4a27-99fa-5169cf633345',prefix:'owned',imageId:'sha256:'+'a'.repeat(64),qualifiedContainers:new Map(),qualifiedVolumes:new Set(),configurationPath:null});
 assert.ok(capture);assert.equal(capture.output.stderr.kind,'writer-service-refusal');
 const raw=Buffer.from(capturedServiceWriterDiagnostic);assert.equal(raw.length,999);
 assert.equal(admitQualifiedNativeOutput(raw,capture.output.stderr),true);
 for(const changed of [
  capturedServiceWriterDiagnostic+'unknown tail\n',
  'Warning: unrelated native warning\n'+capturedServiceWriterDiagnostic,
  capturedServiceWriterDiagnostic.replace('Another authority process owns this SQLite database, or the local writer lease cannot be acquired.','Unknown startup failure'),
  capturedServiceWriterDiagnostic.replace('<anonymous> (/app/apps/service/src/main.ts:19:25)','<anonymous> (/app/apps/service/src/unrelated.ts:19:25)'),
  capturedServiceWriterDiagnostic.replace('<anonymous> (/app/apps/service/src/main.ts:19:25)','unknownFunction (/app/apps/service/src/main.ts:19:25)'),
  capturedServiceWriterDiagnostic.replace('ModuleJob.run','ModuleJob.unknown'),
  capturedServiceWriterDiagnostic.replace('at <anonymous>','at async <anonymous>'),
  capturedServiceWriterDiagnostic.replace('      at <anonymous>','        at <anonymous>'),
  capturedServiceWriterDiagnostic.replace('3 lines matching cause stack trace','0 lines matching cause stack trace'),
  capturedServiceWriterDiagnostic.replace('Node.js v24.18.1','Node.js v24.18.2'),
 ]){assert.notEqual(changed,capturedServiceWriterDiagnostic);assert.equal(admitQualifiedNativeOutput(Buffer.from(changed),capture.output.stderr),false);}
});
