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

test('actual sampler boundary retains a safe first refusal from an owned finite process without completing it',async t=>{
 const {mkdtemp,realpath,chmod,readFile,writeFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-sampler-refusal-')));await chmod(directory,0o700);t.after(()=>rm(directory,{recursive:true,force:true}));
 const {createLtmSoakFailureBoundary}=await import('../../scripts/measure-ltm-soak.ts');
 const {collectOwnedSoakContainer}=await import('../../scripts/lib/ltm-soak-process.ts');
 const boundary=createLtmSoakFailureBoundary();
 let stops=0,finishes=0;const owner={attachCommand:()=>({command:process.execPath,args:['-e','process.stderr.write("SECRET_REFUSAL_MUST_NOT_ESCAPE");process.exitCode=1'],environmentOverrides:{}}),stop:async()=>{stops++;},finish:async()=>{finishes++;}};
 await assert.rejects(boundary.run('source-capture',()=>collectOwnedSoakContainer({owner,stopAfterMs:1000,directory:join(directory,'capture'),maxDurationMs:2000,maxSilenceMs:1000,maxDrainMs:1000,limits:{maxLineBytes:8192,maxSegmentBytes:65536,maxTotalBytes:131072,maxSegments:2}})));assert.equal(stops,1);assert.equal(finishes,0);
 const witness=boundary.witness({sampleCount:0,sourceFailed:true,gracefulPause:false});assert.ok(witness);assert.equal(witness.substage,'source-capture');assert.equal(witness.category,'unknown');assert.equal(witness.measurementHours,0);assert.equal(witness.sampleCount,0);
 const serialized=JSON.stringify(witness);assert.equal(serialized.includes('SECRET_'),false);assert.equal(serialized.includes(directory),false);assert.ok(serialized.length<1024);
 await assert.rejects(boundary.run('resource-decode',async()=>{throw new Error('SECOND_SECRET');}));assert.deepEqual(boundary.witness({sampleCount:0,sourceFailed:true,gracefulPause:false}),witness);
 const path=join(directory,'failure.json');await writeFile(path,serialized,{flag:'wx',mode:0o600});await assert.rejects(writeFile(path,'replacement',{flag:'wx',mode:0o600}));assert.deepEqual(JSON.parse(await readFile(path,'utf8')),witness);
});

test('sampler failure stages preserve typed refusal and redact unknown diagnostics',async()=>{
 const {createLtmSoakFailureBoundary}=await import('../../scripts/measure-ltm-soak.ts');const {MeasurementDockerError}=await import('../../scripts/lib/ltm-soak-docker-owner.ts');const {SoakProofError}=await import('../../scripts/lib/ltm-soak-result.ts');
 for(const [substage,error,category,code]of [['docker-stats',new MeasurementDockerError('deadline'),'docker','deadline'],['host-after',new Error('HOST_PROBE_UNAVAILABLE'),'host','HOST_PROBE_UNAVAILABLE'],['resource-decode',new SoakProofError('readiness'),'proof','readiness'],['fresh-native',Object.assign(new Error('PRIVATE_BODY'),{name:'PRIVATE_NAME',code:'PRIVATE_CODE'}),'unknown','UNKNOWN']] as const){
  const boundary=createLtmSoakFailureBoundary();await assert.rejects(boundary.run('resource-observe',async()=>{boundary.note(substage);throw error;}),value=>value===error);
  const witness=boundary.witness({sampleCount:17,sourceFailed:false,gracefulPause:false});assert.ok(witness);assert.equal(witness.substage,substage);assert.equal(witness.category,category);assert.equal(witness.code,code);assert.equal(witness.measurementHours,0);assert.equal(JSON.stringify(witness).includes('PRIVATE'),false);assert.ok(Number(witness.elapsedMs)>=0&&Number(witness.elapsedMs)<=432000000);
 }
});

test('failure witness projects only declared context fields from structural callers',async()=>{
 const {createLtmSoakFailureBoundary}=await import('../../scripts/measure-ltm-soak.ts');const boundary=createLtmSoakFailureBoundary();
 await assert.rejects(boundary.run('fresh-native',async()=>{throw new Error('unclassified source refusal');}));
 const context=Object.assign({sampleCount:1,sourceFailed:false,gracefulPause:false},{privateValue:'SECRET_CONTEXT_MUST_NOT_ESCAPE',bulkyValue:'x'.repeat(65536),version:999,substage:'PRIVATE_STAGE',category:'PRIVATE_CATEGORY',code:'PRIVATE_CODE',elapsedMs:999999999});
 const witness=boundary.witness(context);assert.ok(witness);assert.deepEqual(Object.keys(witness).sort(),['category','code','elapsedMs','gracefulPause','measurementHours','sampleCount','sourceFailed','substage','version']);assert.equal(witness.version,1);assert.equal(witness.substage,'fresh-native');assert.equal(witness.category,'unknown');assert.equal(witness.code,'UNKNOWN');assert.ok(Number(witness.elapsedMs)<999999999);assert.equal(JSON.stringify(witness).includes('SECRET_CONTEXT'),false);assert.ok(JSON.stringify(witness).length<1024);
});

test('an admitted active-source terminal cancels a pending Native observation without a false refusal witness',async t=>{
 const {mkdtemp,realpath,chmod,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-normal-sampler-stop-')));await chmod(directory,0o700);t.after(()=>rm(directory,{recursive:true,force:true}));
 const {createLtmSoakFailureBoundary,createLtmSoakNativeSampler}=await import('../../scripts/measure-ltm-soak.ts');const {collectOwnedSoakContainer}=await import('../../scripts/lib/ltm-soak-process.ts');
 const id='a0000000-0000-4000-8000-000000000001',row={body:{},connections:{state:'unattached'},emittedAt:'2026-10-13T12:00:00.000Z',kind:'process-start',monotonicNs:'1',processInstanceId:id,schema:'ltm-runtime-telemetry',sequence:1,version:1},shutdown={...row,connections:{open:0,state:'tracked'},kind:'shutdown-complete',sequence:2};
 let pid=0,stops=0;const owner={attachCommand:()=>({command:process.execPath,args:['-e',`const timer=setInterval(()=>{},1000);process.on('SIGTERM',()=>{process.stdout.write(${JSON.stringify(JSON.stringify(shutdown)+'\n')});clearInterval(timer);});process.stdout.write(${JSON.stringify(JSON.stringify(row)+'\n')});`],environmentOverrides:{}}),stop:async()=>{stops++;process.kill(pid,'SIGTERM');},finish:async(transport:{commandDigest:string;processId:number;exitCode:number|null;signal:NodeJS.Signals|null;stdoutDrained:boolean;stderrDrained:boolean;transportComplete:boolean;shutdownCompleteDigest:string})=>{assert.equal(transport.exitCode,0);assert.equal(transport.signal,null);assert.equal(transport.stdoutDrained,true);assert.equal(transport.stderrDrained,true);return {containerExitCode:0,oomKilled:false,transportComplete:true,commandDigest:transport.commandDigest,transportProcessId:transport.processId,shutdownCompleteDigest:transport.shutdownCompleteDigest};}};
 const source=collectOwnedSoakContainer({owner,onStart:value=>{pid=value;},directory:join(directory,'capture'),stopAfterMs:200,maxDurationMs:3000,maxSilenceMs:1000,maxDrainMs:1000,limits:{maxLineBytes:8192,maxSegmentBytes:65536,maxTotalBytes:131072,maxSegments:2}});
 const signal=new AbortController(),frame={},sampler=createLtmSoakNativeSampler({processInstanceId:id,current:()=>frame,sourceFailed:()=>false}),boundary=createLtmSoakFailureBoundary();
 const observation=boundary.run('resource-observe',()=>sampler.observe(()=>sampler.wait(signal.signal))).catch(error=>error);
 const terminal=await source;assert.equal(stops,1);assert.equal(terminal.transport.exitCode,0);assert.equal(terminal.transport.stdoutDrained,true);assert.equal(terminal.transport.stderrDrained,true);sampler.stopAfterTerminal(terminal,true);signal.abort();
 assert.equal(await observation,undefined,'A known completed source makes the unfinished observation unavailable, not failed.');assert.equal(boundary.witness({sampleCount:0,sourceFailed:false,gracefulPause:false}),undefined);assert.equal(terminal.productionCoverageMs,0);
});

test('Native sampling keeps source, deadline, external abort and downstream refusals fail closed',async()=>{
 const {createLtmSoakNativeSampler}=await import('../../scripts/measure-ltm-soak.ts');
 const id='a0000000-0000-4000-8000-000000000001',hash='a'.repeat(64),frame={},terminal={sourceProcessInstanceId:id,shutdownCompleteDigest:hash,transport:{capture:{status:'captured'},exitCode:0,signal:null,stdoutDrained:true,stderrDrained:true,transportComplete:true,commandDigest:hash,processId:1},terminal:{containerExitCode:0,oomKilled:false,transportComplete:true,commandDigest:hash,transportProcessId:1,shutdownCompleteDigest:hash}};
 const make=(sourceFailed=()=>false)=>createLtmSoakNativeSampler({processInstanceId:id,current:()=>frame,sourceFailed});
 const failed=make(()=>true);failed.stopAfterTerminal(terminal,true);await assert.rejects(()=>failed.observe(()=>failed.wait(new AbortController().signal)),{message:'Soak controller refused'});
 const external=new AbortController();external.abort(new DOMException('Cancelled','AbortError'));await assert.rejects(()=>make().observe(()=>make().wait(external.signal)),{message:'Soak controller refused'});
 const expired=make(),waiting=expired.observe(()=>expired.wait(new AbortController().signal));const rejection=assert.rejects(waiting,{message:'Soak controller refused'});await new Promise(resolve=>setTimeout(resolve,1510));expired.stopAfterTerminal(terminal,true);await rejection;
 for(const message of ['decode refused','resource write refused','coverage refused','cap refused']){const sampler=make();sampler.stopAfterTerminal(terminal,true);const error=new Error(message);await assert.rejects(()=>sampler.observe(async()=>{throw error;}),value=>value===error);}
 assert.throws(()=>make().stopAfterTerminal({...terminal,sourceProcessInstanceId:'b0000000-0000-4000-8000-000000000001'},true),{message:'Soak controller refused'});
 assert.throws(()=>make().stopAfterTerminal(terminal,false),{message:'Soak controller refused'});
 const first=make();first.stopAfterTerminal(terminal,true);assert.equal(await first.observe(()=>first.wait(new AbortController().signal)),undefined);await assert.rejects(()=>make().observe(()=>make().wait(external.signal)),{message:'Soak controller refused'});
});
