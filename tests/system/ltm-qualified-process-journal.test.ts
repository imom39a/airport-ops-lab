import test from 'node:test';
import assert from 'node:assert/strict';

// This is the actual exported process owner with finite, secret-free children.
// It proves command observation, not Docker, descendants or qualification hours.
test('qualified owner retains native bytes and exit independently of its normalized result',{timeout:10000},async()=>{
 const modulePath='../../scripts/verify-ui-platform-container.mjs';const {runOwnedProcess}=await import(modulePath);
 const events:{kind:string;[key:string]:unknown}[]=[];
 const result=await runOwnedProcess(process.execPath,['-e',"process.stdout.write(Buffer.from([32,195]));setTimeout(()=>{process.stdout.write(Buffer.from([169,32,10]));process.stderr.write(' deliberate failure\\n');process.exitCode=1;},25)"],{timeout:1000,maxOutputBytes:1024},'reserved-supervisor',{observe(event:{kind:string;[key:string]:unknown}){events.push(event);}});
 assert.equal(result.code,1);assert.equal(result.signal,null);assert.equal(result.stdout,result.stdout.trim());
 const output=(channel:string)=>Buffer.concat(events.filter(event=>event.kind==='chunk'&&event.channel===channel).map(event=>{assert.ok(Buffer.isBuffer(event.bytes));return event.bytes;}));
 assert.deepEqual(output('stdout'),Buffer.from([32,195,169,32,10]));
 assert.equal(output('stderr').toString(),' deliberate failure\n');
 assert.ok(events.some(event=>event.kind==='exit'&&event.code===1&&event.signal===null));
 assert.ok(events.some(event=>event.kind==='end'&&event.channel==='stdout'));
 assert.ok(events.some(event=>event.kind==='end'&&event.channel==='stderr'));
 assert.ok(events.some(event=>event.kind==='close'&&event.code===1));
});

test('recording failure still registers the actual CID and permits exact cleanup',{timeout:10000},async()=>{
 const {mkdtempSync,realpathSync,chmodSync,writeFileSync,existsSync,rmSync}=await import('node:fs');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const ownerPath='../../scripts/verify-ui-platform-container.mjs',journalPath='../../scripts/lib/ltm-qualified-native-journal.mjs';
 const {runOwnedProcess,settleQualifiedCreation}=await import(ownerPath),{createQualifiedNativeJournal}=await import(journalPath);
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'ltm-journal-cid-')));chmodSync(directory,0o700);
 try{
  const hash='a'.repeat(64),cid='b'.repeat(64),cidFile=join(directory,'owned.cid'),resource=join(directory,'owned-resource');
  const journal=createQualifiedNativeJournal({directory:join(directory,'native'),producerId:'cf00502f-3560-4a27-99fa-5169cf633345',context:{sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash},profile:{executable:process.execPath}});
  const argv=['-e',`const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(cidFile)},${JSON.stringify(cid+'\n')},{mode:384});fs.writeFileSync(${JSON.stringify(resource)},'owned');process.stdout.write('created\\n')`];
  const observation=journal.begin({executable:process.execPath,argv,stage:'creation',output:{kind:'literal',bytes:Buffer.from('created\n')}});
  writeFileSync(join(directory,'native','000001.json'),'exclusive collision\n',{mode:0o600,flag:'wx'});
  const result=await runOwnedProcess(process.execPath,argv,{timeout:1000},'reserved-supervisor',observation);observation.complete();
  assert.equal(journal.failed,true);const registry=new Map();
  await assert.rejects(settleQualifiedCreation({attempted:true,name:'owned',cidFile},registry,{result,observation},journal),/after CID registration/);
  assert.equal(registry.get('owned').cid,cid);assert.equal(existsSync(resource),true);
  assert.equal(journal.begin({executable:process.execPath,argv:[],stage:'ordinary',output:{kind:'empty'}}).admitted,false);
  const cleanupArgv=['-e',`require('node:fs').unlinkSync(${JSON.stringify(resource)});process.stdout.write('removed\\n')`];
  const cleanup=journal.begin({executable:process.execPath,argv:cleanupArgv,stage:'cleanup',cleanup:true,output:{kind:'literal',bytes:Buffer.from('removed\n')}});
  assert.equal(cleanup.admitted,true);const removed=await runOwnedProcess(process.execPath,cleanupArgv,{timeout:1000},'reserved-supervisor',cleanup);cleanup.complete();
  assert.equal((await settleQualifiedCreation(undefined,registry,{result:removed,observation:cleanup},journal,true)).code,0);assert.equal(existsSync(resource),false);
  const manifest=journal.close({imageId:'sha256:'+hash});assert.ok(manifest);const {readFileSync}=await import('node:fs');const final=JSON.parse(readFileSync(manifest.path,'utf8'));assert.equal(final.complete,false);assert.ok(final.failures.some((reason:string)=>reason.includes('EEXIST')));
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('owner observes EOF before live-child exit and preserves timeout native status',{timeout:10000},async()=>{
 const modulePath='../../scripts/verify-ui-platform-container.mjs';const {runOwnedProcess}=await import(modulePath);const events:{kind:string;[key:string]:unknown}[]=[];const started=performance.now();
 const result=await runOwnedProcess(process.execPath,['-e',"process.stdout.end();process.stderr.end();setTimeout(()=>process.exit(0),120)"],{timeout:1000},'reserved-supervisor',{observe(event:{kind:string;[key:string]:unknown}){events.push(event);}});
 assert.equal(result.code,0);assert.ok(performance.now()-started>=100);assert.ok(events.findIndex(event=>event.kind==='end')<events.findIndex(event=>event.kind==='exit'));
 const timed:{kind:string;[key:string]:unknown}[]=[];
 const timeout=await runOwnedProcess(process.execPath,['-e','setInterval(()=>{},1000)'],{timeout:50,killGraceMs:50},'reserved-supervisor',{observe(event:{kind:string;[key:string]:unknown}){timed.push(event);}});
 assert.equal(timeout.code,-1);assert.equal(timeout.timedOut,true);const actual=timed.find(event=>event.kind==='exit');assert.ok(actual);assert.notEqual(actual.code,-1);assert.ok(timed.some(event=>event.kind==='policy'&&event.timedOut===true));
});

test('constructor failure retains actual refusal events without inventing a native exit',{timeout:10000},async()=>{
 const modulePath='../../scripts/verify-ui-platform-container.mjs';const {runOwnedProcess}=await import(modulePath);const events:{kind:string;[key:string]:unknown}[]=[];let closed:()=>void=()=>{};const close=new Promise<void>(resolve=>{closed=resolve;});
 await assert.rejects(runOwnedProcess('/private/owned-nonexistent-ltm-executable',[],{timeout:500},'reserved-supervisor',{observe(event:{kind:string;[key:string]:unknown}){events.push(event);if(event.kind==='close')closed();}}),/could not start/);
 await close;assert.ok(events.some(event=>event.kind==='spawn-error'&&event.code==='ENOENT'));assert.equal(events.some(event=>event.kind==='exit'),false);assert.ok(events.some(event=>event.kind==='spawn'&&event.processId===null));
});
