import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,chmod,stat,rm,rename,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../apps/service/src/store.ts';
import {RuntimeTelemetry} from '../../apps/service/src/runtime-telemetry.ts';
import {decodeSoakTelemetryLine} from '../../apps/service/src/runtime-telemetry-wire.ts';
test('passive storage facts bind the actual SQLite authority location and exact file sizes',async t=>{
  const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-storage-')));await chmod(directory,0o700);
  const path=join(directory,'authority.sqlite'),store=new Store(path);t.after(async()=>{store.close();await rm(directory,{recursive:true,force:true});});
  const output:Buffer[]=[];const telemetry=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});
  telemetry.bindStorage(store.db.location());telemetry.observeStorage();
  const row=decodeSoakTelemetryLine(output.at(-1)!,'stdout').row;assert.equal(row.kind,'runtime-storage');
  const body=row.body as Record<string,unknown>;assert.equal(body.databaseState,'present');assert.equal(body.databaseBytes,(await stat(path)).size);
  assert.equal(body.walState,'present');assert.equal(body.walBytes,(await stat(path+'-wal')).size);assert.equal(body.shmState,'present');assert.equal(body.shmBytes,(await stat(path+'-shm')).size);
  assert.equal(Buffer.concat(output).includes(Buffer.from(directory)),false);
});

test('actual missing WAL and unavailable memory authority stay explicit rather than inferred healthy',async t=>{
  const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-storage-')));await chmod(directory,0o700);t.after(()=>rm(directory,{recursive:true,force:true}));
  const store=new Store(join(directory,'authority.sqlite'));
  const output:Buffer[]=[];const telemetry=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});
  telemetry.bindStorage(store.db.location());store.close();telemetry.observeStorage();
  const facts=decodeSoakTelemetryLine(output.at(-1)!,'stdout').row.body as Record<string,unknown>;
  assert.equal(facts.databaseState,'present');assert.equal(facts.walState,'absent');assert.equal(facts.walBytes,0);assert.equal(facts.shmState,'absent');assert.equal(facts.shmBytes,0);
  const memory=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});memory.bindStorage(null);memory.observeStorage();
  assert.deepEqual(decodeSoakTelemetryLine(output.at(-1)!,'stdout').row.body,{bindingState:'unavailable',databaseState:'unavailable',shmState:'unavailable',walState:'unavailable'});
  assert.equal(memory.outputAvailable,true,'metadata unavailability cannot change normal app behavior');
});
test('replacing the bound authority file cannot silently retarget passive storage evidence',async t=>{
  const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-storage-')));await chmod(directory,0o700);
  const path=join(directory,'authority.sqlite'),store=new Store(path);t.after(async()=>{store.close();await rm(directory,{recursive:true,force:true});});
  const output:Buffer[]=[];const telemetry=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});telemetry.bindStorage(store.db.location());
  await rename(path,path+'.original');await writeFile(path,'replacement',{mode:0o600});telemetry.observeStorage();
  const facts=decodeSoakTelemetryLine(output.at(-1)!,'stdout').row.body as Record<string,unknown>;
  assert.equal(facts.bindingState,'changed');assert.equal(facts.databaseState,'unavailable');assert.equal(Object.hasOwn(facts,'databaseBytes'),false);
});

test('passive metadata must preserve SQLite process advisory locks against a second writer',async t=>{
 const {spawnSync}=await import('node:child_process');
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-storage-lock-')));await chmod(directory,0o700);t.after(()=>rm(directory,{recursive:true,force:true}));
 const code=`import {DatabaseSync} from 'node:sqlite';import {spawnSync} from 'node:child_process';import {RuntimeTelemetry} from ${JSON.stringify(new URL('../../apps/service/src/runtime-telemetry.ts',import.meta.url).href)};
 const path=process.argv[1],db=new DatabaseSync(path);db.exec('PRAGMA journal_mode=WAL; CREATE TABLE guarded(id INTEGER); BEGIN IMMEDIATE; INSERT INTO guarded VALUES(1)');
 const telemetry=new RuntimeTelemetry({write:()=>true});telemetry.bindStorage(path);telemetry.observeStorage();
 const second=spawnSync(process.execPath,['-e',"const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{timeout:0});try{db.exec('INSERT INTO guarded VALUES(2)');process.stdout.write('unexpected-write');}catch(e){if(e.errcode===5)process.stdout.write('locked');else process.exitCode=2;}finally{db.close();}",path],{encoding:'utf8',timeout:5000});
 process.stdout.write(second.stdout);db.exec('ROLLBACK');db.close();`;
 const actual=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',code,join(directory,'authority.sqlite')],{encoding:'utf8',timeout:10000});
 assert.equal(actual.status,0);assert.equal(actual.stdout,'locked');
});
