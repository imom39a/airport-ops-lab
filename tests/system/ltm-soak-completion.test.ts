import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {chmodSync,existsSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {canonicalSoakClaim} from '../../scripts/lib/ltm-soak-result.ts';
import {createSoakLedger,inspectSoakLedger} from '../../scripts/lib/ltm-soak-ledger.ts';
import {superviseSoakWriter} from '../../scripts/lib/ltm-soak-supervisor.ts';
const hash=(bytes:string|Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const expected={sourceFingerprint:'a'.repeat(64),requirementFingerprint:'b'.repeat(64),planDigest:'c'.repeat(64)};
const policy={maxSampleGapMs:5000,maxClockDriftMs:500,maxDeliveryLagMs:5000,maxArtifactBytes:67108864,maxSampleBytes:134217728,maxDatabaseBytes:536870912,maxTotalBytes:17179869184,maxArtifacts:10000,maxSamples:200000,maxVerificationMs:300000};
async function fixture(t:TestContext){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ltm-completion-')));chmodSync(root,0o700);t.after(()=>rmSync(root,{recursive:true,force:true}));
 const header={version:1 as const,measurementId:randomUUID(),...expected,imageId:'sha256:'+'d'.repeat(64),configDigest:'e'.repeat(64),datasetDigest:'f'.repeat(64),scopeDigest:'1'.repeat(64),actorsDigest:'2'.repeat(64),resourcesDigest:'3'.repeat(64),coveragePolicyDigest:'4'.repeat(64),maxRecordBytes:4096,maxRecords:4096};
 const writer=await superviseSoakWriter({directory:root,command:process.execPath,args:['-e',''],...expected,maxDurationMs:10000,maxDrainMs:1000});assert.equal(writer.exitCode,0);
 const ledgerDirectory=join(root,'original-ledger'),ledger=createSoakLedger(ledgerDirectory,header),record=ledger.append({kind:'observation',emittedAtMs:1000,receivedAtMs:1000,artifactDigest:'5'.repeat(64)});ledger.close();
 const ledgerFiles=['header.json','000000000001.json'].map(name=>({path:join(ledgerDirectory,name),name,expectedDigest:hash(readFileSync(join(ledgerDirectory,name))),maximumBytes:4096}));
 const claimFiles={hostFile:'host.raw',samplesFile:'samples.json',effectsFile:'effects.json',baselineEffectsFile:'baseline-effects.json',functionalFile:'functional.json',readinessFile:'readiness.json'};
 const files=Object.entries(claimFiles).map(([key,name])=>{const path=join(root,name),bytes=key==='samplesFile'?canonicalSoakClaim({version:1,measurementId:header.measurementId,samples:[]})+'\n':'{}\n';writeFileSync(path,bytes,{mode:0o600});return {path,name,expectedDigest:hash(bytes),maximumBytes:4096,role:key==='hostFile'?'host':key==='samplesFile'?'samples':key==='functionalFile'?'functional':key==='readinessFile'?'readiness':'effects'};});
 for(const [name,role] of [['writer-start.json','writer-start'],['writer-terminal.json','writer-terminal']])files.push({path:join(root,name),name,expectedDigest:hash(readFileSync(join(root,name))),maximumBytes:4096,role});
 const inventory={version:1,provenance:'actual-production',header,policy,files,claimFiles,ledger:{directory:ledgerDirectory,header,prefix:{sequence:record.sequence,digest:record.digest},unfinished:[],files:ledgerFiles},writer:{startPath:join(root,'writer-start.json'),terminalPath:join(root,'writer-terminal.json')}};
 const inventoryPath=join(root,'completion-inventory.json'),directory=join(root,'completed');
 const publish=()=>writeFileSync(inventoryPath,canonicalSoakClaim(inventory)+'\n',{mode:0o600});publish();
 return {root,header,ledgerDirectory,inventory,inventoryPath,directory,publish};
}

test('completion packages closed writer evidence and exact ancestry but cannot seal an empty soak',async t=>{
 const f=await fixture(t),before=readFileSync(join(f.ledgerDirectory,'000000000001.json'));
 const module=await import('../../scripts/lib/ltm-soak-completion.ts');
 await assert.rejects(module.completeLtmSoakAttempt({directory:f.directory,inventoryPath:f.inventoryPath,expected}));
 assert.deepEqual(readFileSync(join(f.directory,'ledger','000000000001.json')),before);
 assert.equal(existsSync(join(f.directory,'ledger','writer.lock')),false);assert.equal(existsSync(join(f.directory,'result.json')),false);
 assert.equal(inspectSoakLedger(join(f.directory,'ledger'),f.header,f.inventory.ledger.prefix,[]).state,'measuring');
 assert.deepEqual(readFileSync(join(f.ledgerDirectory,'000000000001.json')),before);
});

test('controlled provenance and changed actual writer terminal refuse before packaging',async t=>{
 const f=await fixture(t),module=await import('../../scripts/lib/ltm-soak-completion.ts');
 f.inventory.provenance='controlled-functional';f.publish();
 await assert.rejects(module.completeLtmSoakAttempt({directory:f.directory,inventoryPath:f.inventoryPath,expected}));assert.equal(existsSync(f.directory),false);
 f.inventory.provenance='actual-production';f.publish();
 const terminalPath=f.inventory.writer.terminalPath,terminal=JSON.parse(readFileSync(terminalPath,'utf8'));terminal.exitCode=1;writeFileSync(terminalPath,canonicalSoakClaim(terminal)+'\n',{mode:0o600});
 await assert.rejects(module.completeLtmSoakAttempt({directory:f.directory,inventoryPath:f.inventoryPath,expected}));assert.equal(existsSync(f.directory),false);
});

test('completion preserves unknown ledger locks and rejects missing original ancestry',async t=>{
 const f=await fixture(t),module=await import('../../scripts/lib/ltm-soak-completion.ts'),lock=join(f.ledgerDirectory,'writer.lock');
 writeFileSync(lock,'{"pid":99999999,"nonce":"unknown"}\n',{mode:0o600});
 await assert.rejects(module.completeLtmSoakAttempt({directory:f.directory,inventoryPath:f.inventoryPath,expected}));assert.equal(existsSync(lock),true);assert.equal(existsSync(f.directory),false);
 rmSync(lock);f.inventory.ledger.files.shift();f.publish();
 await assert.rejects(module.completeLtmSoakAttempt({directory:f.directory,inventoryPath:f.inventoryPath,expected}));assert.equal(existsSync(f.directory),false);
});

test('changed explicit original bytes and repeated completion never overwrite an attempt',async t=>{
 const f=await fixture(t),module=await import('../../scripts/lib/ltm-soak-completion.ts');
 writeFileSync(f.inventory.files[0].path,'changed\n',{mode:0o600});
 await assert.rejects(module.completeLtmSoakAttempt({directory:f.directory,inventoryPath:f.inventoryPath,expected}));
 assert.equal(readFileSync(f.inventory.files[0].path,'utf8'),'changed\n');assert.equal(existsSync(join(f.directory,'result.json')),false);
 const before=readFileSync(join(f.directory,f.inventory.files[0].name));
 await assert.rejects(module.completeLtmSoakAttempt({directory:f.directory,inventoryPath:f.inventoryPath,expected}));
 assert.deepEqual(readFileSync(join(f.directory,f.inventory.files[0].name)),before);
});
