import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,realpath,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {decodeSoakTelemetryLine} from '../../scripts/lib/ltm-soak-telemetry.ts';
async function privateModes(database:string){let observed=0;for(const file of [database,database+'-wal',database+'-shm']){try{const actual=await stat(file);assert.equal(actual.mode&0o777,0o600);observed++;}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='ENOENT')throw error;}}assert.ok(observed>0);}
test('sanctioned fixed-shell public identity CLI creates private authority bytes',async t=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-mode-')));t.after(()=>rm(directory,{recursive:true,force:true}));const database=join(directory,'authority.sqlite');
 const result=spawnSync('/bin/sh',['-c','umask 077; exec "$@"','ltm-prequiet',process.execPath,'--import','tsx','scripts/product-identity.ts','create','--username','ltm.mode'],{env:{PATH:process.env.PATH,OPS_DATABASE_PATH:database,OPS_ORIGIN:'http://127.0.0.1:1',OPS_PRODUCT_AUTH_ENABLED:'true',OPS_AUTH_SECRET:randomBytes(32).toString('hex')},input:JSON.stringify({name:'Synthetic mode fixture',email:'mode@example.invalid',password:randomBytes(24).toString('hex')}),encoding:'utf8',timeout:10000,maxBuffer:131072});
 assert.equal(result.status,0);assert.equal(result.stderr,'');assert.equal(JSON.parse(result.stdout).username,'ltm.mode');await privateModes(database);
});
test('actual owned Main protects new DB WAL and SHM despite an inherited public umask', {timeout:15000},async t=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-main-mode-')));t.after(()=>rm(directory,{recursive:true,force:true}));const database=join(directory,'authority.sqlite');
 const child=spawn('/bin/sh',['-c','umask 022; exec "$@"','ltm-main',process.execPath,'--import','tsx','apps/service/src/main.ts'],{env:{PATH:process.env.PATH,OPS_DATABASE_PATH:database,OPS_PORT:'0',OPS_ORIGIN:'http://127.0.0.1:1',OPS_DEPLOYMENT_MODE:'shared',OPS_RUNTIME_TELEMETRY:'1'},stdio:['ignore','pipe','pipe']});
 const closed=once(child,'close');t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await closed;}});
 let stderrBytes=0,wireRefused=false;child.stderr.on('data',bytes=>stderrBytes+=bytes.length);
 const output=createInterface({input:child.stdout});
 const ready=new Promise<void>((resolve,reject)=>{output.on('line',line=>{try{if(Buffer.byteLength(line)>8192)throw Error();const row=decodeSoakTelemetryLine(Buffer.from(line+'\n'),'stdout').row;if(['telemetry-fault','commit-notification-failed','process-failure'].includes(String(row.kind)))throw Error();if(row.kind==='listening')resolve();}catch{wireRefused=true;reject(Error('Owned Main readiness refused'));}});});
 const deadline=setTimeout(()=>child.kill('SIGKILL'),10000);
 try{await Promise.race([ready,closed.then(()=>{throw Error('Owned Main exited before readiness');})]);await privateModes(database);child.kill('SIGTERM');const [code,signal]=await closed;assert.equal(code,0);assert.equal(signal,null);assert.equal(stderrBytes,0);assert.equal(wireRefused,false);}finally{clearTimeout(deadline);output.close();}
});

test('production compiler succeeds with protected host fixture absent',async t=>{
 const {fileURLToPath}=await import('node:url');const {dirname,resolve,relative}=await import('node:path');const {copyFile,mkdir,symlink,cp,readdir}=await import('node:fs/promises');
 const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..'),compiler=resolve(root,'node_modules/typescript/bin/tsc');
 const inventory=spawnSync(process.execPath,[compiler,'--listFilesOnly','--project',resolve(root,'tsconfig.container.json')],{cwd:root,encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024});assert.equal(inventory.status,0);
 const temporary=await realpath(await mkdtemp(join(tmpdir(),'ltm-production-context-')));t.after(()=>rm(temporary,{recursive:true,force:true}));
 const copied=new Set<string>();
 for(const source of inventory.stdout.trim().split('\n')){
  const path=relative(root,source);if(path.startsWith('..')||path.startsWith('node_modules/'))continue;
  assert.notEqual(path,'tests/support/agent-gate-fixture.ts');await mkdir(dirname(join(temporary,path)),{recursive:true});await copyFile(source,join(temporary,path));copied.add(path);
 }
 for(const path of ['tsconfig.json','tsconfig.container.json','package.json'])await copyFile(join(root,path),join(temporary,path));
 for(const area of ['apps','packages']){
  await cp(join(root,area),join(temporary,area),{recursive:true,filter:source=>!source.split('/').some(segment=>['node_modules','dist','storybook-static'].includes(segment))&&!/\.env(?:\.|$)/.test(source)});
  for(const item of await readdir(join(root,area),{withFileTypes:true}))if(item.isDirectory()){
   const modules=join(root,area,item.name,'node_modules');try{await stat(modules);await symlink(modules,join(temporary,area,item.name,'node_modules'),'dir');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
 }
 await symlink(join(root,'node_modules'),join(temporary,'node_modules'),'dir');
 assert.equal(copied.has('apps/service/src/main.ts'),true);assert.equal(copied.has('scripts/provision-ltm.ts'),true);
 await assert.rejects(()=>stat(join(temporary,'tests/support/agent-gate-fixture.ts')));
 const checked=spawnSync(process.execPath,[compiler,'--noEmit','--project',join(temporary,'tsconfig.container.json')],{cwd:temporary,encoding:'utf8',timeout:30000,maxBuffer:2*1024*1024});
 assert.equal(checked.status,0,checked.stdout+checked.stderr);
});
