import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLtmPrequietCommand,admitLtmPrequietOutput,executeLtmPrequietCommand} from '../../scripts/lib/ltm-soak-prequiet.ts';
const ownershipId='12345678-1234-4234-8234-123456789abc';
const bindings={ownershipId,environmentDigest:createHash('sha256').update(JSON.stringify(['AUTH_SECRET=fixture-only','PORT=4317'])).digest('hex'),memoryBytes:536870912,nanoCpus:1000000000,imageId:'sha256:'+'a'.repeat(64),volumeName:`airline-ltm-soak-${ownershipId}-data`,dockerCLI:{path:'/usr/local/bin/docker'},dockerEndpoint:{host:'unix:///private/docker.sock',configDirectory:'/private/client',contextDisabled:true}};
const config={stage:'prequiet' as const,envFile:'/private/attempt/runtime.env',configDirectory:'/private/attempt/config',attemptDirectory:'/private/attempt',operationMs:10000};
test('prequiet builder uses the exact owned volume and keeps password off argv',()=>{
 const operation={kind:'create-account' as const,username:'ltm.desk',input:JSON.stringify({name:'Synthetic desk',email:'desk@example.invalid',password:'private-password'})};
 const command=buildLtmPrequietCommand(bindings,config,operation);
 assert.equal(command.args.includes('private-password'),false);assert.equal(command.args.join(' ').includes('private-password'),false);assert.equal(command.input,operation.input);assert.ok(command.args.includes(bindings.volumeName+':/data'));assert.ok(command.args.includes('scripts/product-identity.ts'));assert.ok(command.args.includes('--cidfile'));assert.ok(command.args.includes('-i'));assert.ok(command.args.includes('umask 077; exec "$@"'));assert.equal(command.productionCoverageMs,0);assert.equal(command.args.includes('--rm'),false);
 assert.equal(admitLtmPrequietOutput(operation,{code:0,signal:null,stdout:JSON.stringify({userId:ownershipId,actorId:ownershipId,username:'ltm.desk'}),stderr:''}).username,'ltm.desk');
});
test('prequiet boundary refuses quiet work, unsupported commands and raw output',()=>{
 const operation={kind:'create-account' as const,username:'ltm.desk',input:JSON.stringify({name:'Desk',email:'desk@example.invalid',password:'private-password'})};
 assert.throws(()=>buildLtmPrequietCommand(bindings,{...config,stage:'quiet'},operation));
 assert.throws(()=>buildLtmPrequietCommand(bindings,config,{...operation,kind:'arbitrary-script'}));
 assert.throws(()=>buildLtmPrequietCommand(bindings,config,{...operation,input:'x'.repeat(4097)}));
 assert.throws(()=>admitLtmPrequietOutput(operation,{code:0,signal:null,stdout:'raw private bytes',stderr:''}),{message:'Prequiet CLI proof refused'});
 assert.throws(()=>admitLtmPrequietOutput(operation,{code:0,signal:null,stdout:'{}',stderr:'private-password'}),{message:'Prequiet CLI proof refused'});
});

test('integrated owned runner supplies bounded stdin without qualifying helper termination',async t=>{
 const {mkdtemp,writeFile,realpath,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-prequiet-')));t.after(()=>rm(directory,{recursive:true,force:true}));
 const executable=join(directory,'fake-docker');
 const program=join(directory,'docker-fixture.cjs');
 await writeFile(program,'let input="";process.stdin.on("data",bytes=>input+=bytes);process.stdin.on("end",()=>{const body=JSON.parse(input);if(body.password!=="private-password")process.exit(1);process.stdout.write(JSON.stringify({userId:"'+ownershipId+'",actorId:"'+ownershipId+'",username:"ltm.desk"}));});\n',{mode:0o600});
 await writeFile(executable,`#!/bin/sh\nexec '${process.execPath}' -- '${program}' "$@"\n`,{mode:0o700});
 const result=await executeLtmPrequietCommand({...bindings,dockerCLI:{path:executable}},{...config,attemptDirectory:directory},{kind:'create-account',username:'ltm.desk',input:JSON.stringify({name:'Desk',email:'desk@example.invalid',password:'private-password'})});
 assert.equal(result.result.username,'ltm.desk');assert.equal(result.helperTerminalVerified,false);assert.equal(result.productionCoverageMs,0);assert.equal(JSON.stringify(result).includes('private-password'),false);
});

test('prequiet helper terminal proof binds actual stopped CID before removal',async()=>{
 const {admitLtmPrequietTerminal}=await import('../../scripts/lib/ltm-soak-prequiet.ts');
 const descriptor=buildLtmPrequietCommand(bindings,config,{kind:'plan',input:'{}'});
 const cid='b'.repeat(64);
 const actual={Id:cid,Image:bindings.imageId,Name:'/'+descriptor.containerName,HostConfig:{AutoRemove:false,NetworkMode:'none',NanoCpus:bindings.nanoCpus,Memory:bindings.memoryBytes,LogConfig:{Type:'none'}},Mounts:[{Type:'volume',Name:bindings.volumeName,Destination:'/data',RW:true},{Type:'bind',Source:config.configDirectory,Destination:'/configuration',RW:false}],Config:{Env:['PORT=4317','AUTH_SECRET=fixture-only'],Entrypoint:['/bin/sh'],Cmd:descriptor.args.slice(descriptor.args.indexOf(bindings.imageId)+1),Healthcheck:{Test:['NONE']},Image:bindings.imageId,Labels:{'airline-ops-lab.measurement':ownershipId}},State:{Status:'exited',Running:false,Pid:0,ExitCode:0,OOMKilled:false,FinishedAt:'2026-10-12T12:00:00.000000000Z'}};
 const result=admitLtmPrequietTerminal(bindings,descriptor,cid,JSON.stringify([actual]));
 assert.equal(result.containerId,cid);assert.equal(result.productionCoverageMs,0);assert.throws(()=>admitLtmPrequietTerminal(bindings,descriptor,cid,JSON.stringify([{...actual,Image:'sha256:'+'c'.repeat(64)}])));assert.throws(()=>admitLtmPrequietTerminal(bindings,descriptor,cid,JSON.stringify([{...actual,Config:{...actual.Config,Env:['PORT=4318']}}])));
 assert.throws(()=>admitLtmPrequietTerminal(bindings,descriptor,cid,JSON.stringify([{...actual,HostConfig:{...actual.HostConfig,AutoRemove:true}}])));
 for(const state of [{...actual.State,Running:true},{...actual.State,ExitCode:1},{...actual.State,Pid:42}])assert.throws(()=>admitLtmPrequietTerminal(bindings,descriptor,cid,JSON.stringify([{...actual,State:state}])));
 assert.throws(()=>admitLtmPrequietTerminal(bindings,descriptor,cid,'[]'));
 assert.throws(()=>admitLtmPrequietTerminal(bindings,descriptor,cid,JSON.stringify([{...actual,Id:'c'.repeat(64)}])));
});

test('owned helper reconciliation inspects terminal before exact removal',async t=>{
 const {reconcileLtmPrequietHelper}=await import('../../scripts/lib/ltm-soak-prequiet.ts');
 const {mkdtemp,writeFile,realpath,rm,readFile}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-helper-terminal-')));t.after(()=>rm(directory,{recursive:true,force:true}));
 const executable=join(directory,'docker'),calls=join(directory,'calls'),cid='b'.repeat(64);
 const prepared={...bindings,dockerCLI:{path:executable}};
 const descriptor=buildLtmPrequietCommand(prepared,{...config,attemptDirectory:directory},{kind:'plan',input:'{}'});
 await writeFile(descriptor.cidFile,cid+'\n',{mode:0o600});
 const actual={Id:cid,Image:bindings.imageId,Name:'/'+descriptor.containerName,HostConfig:{AutoRemove:false,NetworkMode:'none',NanoCpus:bindings.nanoCpus,Memory:bindings.memoryBytes,LogConfig:{Type:'none'}},Mounts:[{Type:'volume',Name:bindings.volumeName,Destination:'/data',RW:true},{Type:'bind',Source:config.configDirectory,Destination:'/configuration',RW:false}],Config:{Env:['PORT=4317','AUTH_SECRET=fixture-only'],Entrypoint:['/bin/sh'],Cmd:descriptor.args.slice(descriptor.args.indexOf(bindings.imageId)+1),Healthcheck:{Test:['NONE']},Image:bindings.imageId,Labels:{'airline-ops-lab.measurement':ownershipId}},State:{Status:'exited',Running:false,Pid:0,ExitCode:0,OOMKilled:false,FinishedAt:'2026-10-12T12:00:00.000000000Z'}};
 const program=join(directory,'fixture.cjs');await writeFile(program,`const fs=require('node:fs');const args=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(calls)},args[4]+'\\n');if(args[5]!==${JSON.stringify(cid)})process.exit(1);process.stdout.write(args[4]==='inspect'?${JSON.stringify(JSON.stringify([actual]))}:${JSON.stringify(cid+'\n')});`,{mode:0o600});
 await writeFile(executable,`#!/bin/sh\nexec '${process.execPath}' -- '${program}' "$@"\n`,{mode:0o700});
 const result=await reconcileLtmPrequietHelper(prepared,descriptor);assert.equal(result.helperTerminalVerified,true);assert.equal(result.ownedRemovalVerified,true);assert.equal(result.productionCoverageMs,0);assert.equal(await readFile(calls,'utf8'),'inspect\nrm\n');
});

test('prequiet sequence refuses excessive operations before starting any helper',async()=>{
 const {runLtmPrequietOperations}=await import('../../scripts/lib/ltm-soak-prequiet.ts');
 await assert.rejects(()=>runLtmPrequietOperations(bindings,config,Array.from({length:8},()=>({kind:'plan',input:'{}'}))),{message:'Prequiet CLI proof refused'});
 await assert.rejects(()=>runLtmPrequietOperations(bindings,{...config,stage:'quiet'},[{kind:'plan',input:'{}'}]),{message:'Prequiet CLI proof refused'});
});

test('bounded public baseline makes no requests after quiet closure',async t=>{
 const {createLtmPrequietPublicClient}=await import('../../scripts/lib/ltm-soak-prequiet.ts');
 const {createServer}=await import('node:http');let requests=0;
 const server=createServer((_request,response)=>{requests++;response.setHeader('Content-Type','application/json');response.end(JSON.stringify({ready:true}));});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const client=createLtmPrequietPublicClient({...bindings,port:address.port},{maxRequests:2,maxResponseBytes:1024,maxTotalResponseBytes:2048,maxRequestBytes:1024,maxParsedNodes:32,requestMs:1000});
 const dto=await client.request(ownershipId,'/baseline',{method:'GET'},value=>{assert.deepEqual(value,{ready:true});return value;});assert.deepEqual(dto,{ready:true});
 client.beginQuiet();await assert.rejects(()=>client.request(ownershipId,'/baseline',{method:'GET'},value=>value),{message:'Prequiet public proof refused'});assert.equal(requests,1);
});

test('public baseline enforces caps and private retained sessions without relogin',async t=>{
 const {createLtmPrequietPublicClient}=await import('../../scripts/lib/ltm-soak-prequiet.ts');const {createServer}=await import('node:http');const {mkdtemp,chmod,realpath,readFile,rm}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
 const signed=encodeURIComponent('a'.repeat(32)+'.'+createHash('sha256').update('fixture-signature').digest('base64')),cookie='ops_product.session_token='+signed;
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-public-sessions-')));await chmod(directory,0o700);t.after(()=>rm(directory,{recursive:true,force:true}));
 let requests=0;const server=createServer((request,response)=>{requests++;response.setHeader('Content-Type','application/json');if(request.url==='/large'){response.end(JSON.stringify({value:'x'.repeat(2048)}));return;}if(request.url==='/login')response.setHeader('Set-Cookie',cookie+'; Path=/; HttpOnly');if(request.url==='/slow'){setTimeout(()=>response.end('{}'),150);return;}response.end(JSON.stringify({session:request.headers.cookie??null}));});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));const address=server.address();assert.ok(address&&typeof address!=='string');
 const prepared={...bindings,port:address.port},limits={maxRequests:2,maxResponseBytes:1024,maxTotalResponseBytes:2048,maxRequestBytes:1024,maxParsedNodes:32,requestMs:1000};
 const client=createLtmPrequietPublicClient(prepared,limits);await client.request(ownershipId,'/login',{method:'GET'},value=>value);await client.saveSessions(directory);const saved=await readFile(join(directory,'public-sessions.json'),'utf8');assert.ok(saved.includes(signed));
 const restored=createLtmPrequietPublicClient(prepared,limits);await restored.restoreSessions(directory);assert.deepEqual(await restored.request(ownershipId,'/session',{method:'GET'},value=>value),{session:cookie});
 await assert.rejects(()=>restored.request(ownershipId,'/large',{method:'GET'},value=>value));const count=requests;await assert.rejects(()=>restored.request(ownershipId,'/session',{method:'GET'},value=>value));assert.equal(requests,count);
 const slow=createLtmPrequietPublicClient(prepared,{...limits,requestMs:100});const pending=slow.request(ownershipId,'/slow',{method:'GET'},value=>value);await assert.rejects(()=>slow.request(ownershipId,'/session',{method:'GET'},value=>value));await assert.rejects(()=>slow.request(ownershipId,'/session',{method:'GET'},value=>value));await assert.rejects(()=>pending);assert.equal(slow.census().requests,1);
});

test('named login admission binds signed cookie and omits raw session token',async t=>{
 const {createLtmPrequietPublicClient}=await import('../../scripts/lib/ltm-soak-prequiet.ts');const {createServer}=await import('node:http');const token='b'.repeat(32),signed=encodeURIComponent(token+'.'+createHash('sha256').update('private-fixture-signature').digest('base64'));
 const server=createServer((_request,response)=>{response.setHeader('Content-Type','application/json');response.setHeader('Set-Cookie','ops_product.session_token='+signed+'; Path=/; HttpOnly');response.end(JSON.stringify({success:true}));});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));const address=server.address();assert.ok(address&&typeof address!=='string');
 const client=createLtmPrequietPublicClient({...bindings,port:address.port},{maxRequests:1,maxResponseBytes:1024,maxTotalResponseBytes:1024,maxRequestBytes:1024,maxParsedNodes:32,requestMs:1000});
 const result=await client.request(ownershipId,'/api/auth/sign-in/username',{method:'POST',body:{username:'fixture.named',password:'private-fixture-password'}},value=>value);assert.deepEqual(result,{success:true});assert.equal(JSON.stringify(result).includes(token),false);
});

test('bounded named subscriber admits Native frames then disconnects before permanent quiet',async t=>{
 const {createServer}=await import('node:http');const {createLtmPrequietPublicClient}=await import('../../scripts/lib/ltm-soak-prequiet.ts');let closes=0,requests=0;
 const signed=encodeURIComponent('a'.repeat(32)+'.'+createHash('sha256').update('fixture-signature').digest('base64'));
 const server=createServer((request,response)=>{requests++;if(request.url==='/login'){response.setHeader('Content-Type','application/json');response.setHeader('Set-Cookie','ops_product.session_token='+signed+'; Path=/; HttpOnly');response.end('{}');return;}
  assert.match(request.headers.cookie??'',/^ops_product\.session_token=/);response.setHeader('Content-Type','text/event-stream');const now=new Date().toISOString();response.write('event: transaction\ndata: '+JSON.stringify({schemaVersion:1,runId:ownershipId,sequence:1,operationId:ownershipId,type:'clock.changed',simulationTime:now,wallTime:now,changes:{updates:[],tombstones:[]}})+'\n\n');response.once('close',()=>{closes++;});});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());}));const address=server.address();assert.ok(address&&typeof address!=='string');
 const client=createLtmPrequietPublicClient({ownershipId,port:address.port},{maxRequests:10,maxResponseBytes:65536,maxTotalResponseBytes:131072,maxRequestBytes:4096,maxParsedNodes:10000,requestMs:5000});await client.request(ownershipId,'/login',{method:'GET'},value=>value);
 const receipt=await client.exerciseSubscriber(ownershipId,ownershipId,0,25);assert.equal(receipt.frames,1);assert.equal(receipt.subscriberDisconnected,true);assert.equal(receipt.productionCoverageMs,0);assert.equal(JSON.stringify(receipt).includes(signed),false);
 await new Promise(resolve=>setTimeout(resolve,25));assert.equal(closes,1);client.beginQuiet();await assert.rejects(client.exerciseSubscriber(ownershipId,ownershipId,0,0));assert.equal(requests,2);
});
