import test from 'node:test';
import assert from 'node:assert/strict';
test('actual controller refuses incomplete launch before creating resources',async()=>{
 const {runLtmSoakController}=await import('../../scripts/measure-ltm-soak.ts');
 const term=process.listenerCount('SIGTERM'),interrupt=process.listenerCount('SIGINT');
 await assert.rejects(runLtmSoakController({}),{message:'Soak controller refused'});
 assert.equal(process.listenerCount('SIGTERM'),term);assert.equal(process.listenerCount('SIGINT'),interrupt);
});
test('bounded client signs into an actual named service and retains exact session actor',async t=>{
 const {productLab,identityCommand,employee}=await import('../support/product-identity.ts');
 const {createLtmPrequietPublicClient}=await import('../../scripts/lib/ltm-soak-prequiet.ts');
 const lab=await productLab();t.after(()=>lab.dispose());
 const created=identityCommand(lab.databasePath,'create',{name:employee.name,email:employee.email,password:employee.password});assert.equal(created.status,0);const account=JSON.parse(created.stdout);
 const base=await lab.start({legacyAdministrationTestMode:false});
 const client=createLtmPrequietPublicClient({ownershipId:'12345678-1234-4234-8234-123456789abc',port:Number(new URL(base).port)},{maxRequests:5,maxResponseBytes:65536,maxTotalResponseBytes:131072,maxRequestBytes:4096,maxParsedNodes:10000,requestMs:5000,origin:'http://127.0.0.1:4317'});
 const login=await client.request(account.actorId,'/api/auth/sign-in/username',{method:'POST',body:{username:employee.username,password:employee.password}},value=>value as Record<string,unknown>);
 assert.equal(Object.hasOwn(login,'token'),false);
 const session=await client.request(account.actorId,'/api/v1/app/session',{method:'GET'},value=>value as {identity:{actorId:string};csrfToken:string});assert.equal(session.identity.actorId,account.actorId);assert.match(session.csrfToken,/^[a-f0-9]{64}$/);
 client.beginQuiet();await assert.rejects(client.request(account.actorId,'/api/v1/app/session',{method:'GET'},value=>value));assert.equal(client.census().productionCoverageMs,0);
});

test('sample stream reserves closing bytes and refuses overflow before retaining another sample',async t=>{
 const {mkdtemp,realpath,chmod,readFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-sample-stream-')));await chmod(directory,0o700);t.after(()=>rm(directory,{recursive:true,force:true}));
 const {openLtmSoakSampleWriter}=await import('../../scripts/measure-ltm-soak.ts');const path=join(directory,'samples.json');
 const writer=openLtmSoakSampleWriter({path,measurementId:'11111111-1111-4111-8111-111111111111',maxBytes:4096,maxSamples:1});
 const hash='a'.repeat(64),sample={storageLineDigest:hash,hostLineDigest:hash,emittedAtMs:1,receivedAtMs:1,hostMonotonicNs:'1',vmMonotonicNs:'1',hostBootId:'sha256:'+hash,vmBootId:'sha256:'+hash,sourceLineDigest:hash,progressLineDigest:hash,processInstanceId:'11111111-1111-4111-8111-111111111111',hadTraffic:false,hostMemoryBytes:1,containerMemoryBytes:1,storageBytes:1,databaseBytes:1};
 writer.append(sample);assert.throws(()=>writer.append(sample),/Sample stream refused/);const result=writer.close();assert.equal(result.samples,1);assert.deepEqual(JSON.parse(await readFile(path,'utf8')).samples,[sample]);assert.equal(result.productionCoverageMs,0);
});

test('production approval cannot lower elapsed or quiet targets or replace actual portable evidence',async()=>{
 const {admitLtmSoakProductionApproval,LTM_SOAK_PRODUCTION_PHASE_PLAN}=await import('../../scripts/measure-ltm-soak.ts');
 assert.equal(LTM_SOAK_PRODUCTION_PHASE_PLAN.serviceCoveredBeforeInterruptMs,24*3600000);assert.equal(LTM_SOAK_PRODUCTION_PHASE_PLAN.totalCoveredMs,72*3600000);assert.equal(LTM_SOAK_PRODUCTION_PHASE_PLAN.quietContinuousMs,48*3600000);
 await assert.rejects(admitLtmSoakProductionApproval({version:1,approved:true,hours:72},{sourceFingerprint:'a'.repeat(64),requirementFingerprint:'b'.repeat(64),planDigest:'c'.repeat(64),imageId:'sha256:'+'d'.repeat(64),configurationHash:'e'.repeat(64)}));
});

test('owned resume entrypoint refuses absent actual checkpoint and writer proof before starting source',async()=>{
 const {runLtmOwnedResume}=await import('../../scripts/measure-ltm-soak.ts');await assert.rejects(runLtmOwnedResume({}),/Soak controller refused/);
});
