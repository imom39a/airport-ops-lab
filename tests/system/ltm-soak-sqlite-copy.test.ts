import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,realpath,mkdir,readFile,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

async function fixture(t:TestContext){
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-sqlite-copy-')));t.after(()=>rm(directory,{recursive:true,force:true}));
 const rawDirectory=join(directory,'raw'),outputDirectory=join(directory,'normalized');await mkdir(rawDirectory,{mode:0o700});await mkdir(outputDirectory,{mode:0o700});
 const path=join(rawDirectory,'airline-ops.sqlite');
 const sql="PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;CREATE TABLE committed(id INTEGER PRIMARY KEY,value TEXT);INSERT INTO committed VALUES(1,'original committed WAL row')";
 const source=spawn(process.execPath,['--input-type=module','-e',`import{DatabaseSync}from'node:sqlite';process.umask(0o077);const db=new DatabaseSync(process.argv[1]);db.exec(${JSON.stringify(sql)});process.stdout.write('ready\\n');setInterval(()=>{},1000);`,path],{stdio:['ignore','pipe','ignore'],env:{PATH:process.env.PATH}});
 await new Promise<void>((resolve,reject)=>{source.stdout.once('data',bytes=>String(bytes)==='ready\n'?resolve():reject(Error('Fixture readiness refused')));source.once('error',reject);source.once('exit',()=>reject(Error('Fixture exited before readiness')));});
 const closed=new Promise<void>((resolve,reject)=>source.once('close',(_code,signal)=>signal==='SIGKILL'?resolve():reject(Error('Fixture terminal refused'))));source.kill('SIGKILL');await closed;
 const sourceFiles=[];
 for(const name of ['airline-ops.sqlite','airline-ops.sqlite-wal','airline-ops.sqlite-shm']){const bytes=await readFile(join(rawDirectory,name));sourceFiles.push({name,state:'present' as const,bytes:bytes.length,digest:createHash('sha256').update(bytes).digest('hex')});}
 return {rawDirectory,outputDirectory,sourceFiles,kind:'stopped-raw-set' as const,maxRawBytes:1024*1024,maxDurationMs:10000};
}

test('stopped coherent WAL set normalizes a separate copy without changing raw bytes',async t=>{
 const {normalizeLtmSoakCopy}=await import('../../scripts/lib/ltm-soak-sqlite-copy.ts');const input=await fixture(t);
 const result=await normalizeLtmSoakCopy(input);assert.equal(result.productionCoverageMs,0);assert.equal(result.worker.exitCode,0);assert.equal(result.worker.bothDrained,true);
 const path=join(input.outputDirectory,result.normalized.name),bytes=await readFile(path);assert.equal(bytes[18],1);assert.equal(bytes[19],1);assert.equal((await stat(path)).mode&0o777,0o600);
 const database=new DatabaseSync(path,{readOnly:true});try{assert.equal(database.prepare('SELECT value FROM committed WHERE id=1').get()!.value,'original committed WAL row');}finally{database.close();}
 for(const row of input.sourceFiles)assert.equal(createHash('sha256').update(await readFile(join(input.rawDirectory,row.name))).digest('hex'),row.digest);
 await assert.rejects(()=>normalizeLtmSoakCopy(input));
});

test('copy caps, omitted WAL and process deadline fail before earning a normalized claim',async t=>{
 const {normalizeLtmSoakCopy}=await import('../../scripts/lib/ltm-soak-sqlite-copy.ts');const input=await fixture(t);
 await assert.rejects(()=>normalizeLtmSoakCopy({...input,maxRawBytes:1}),{message:'Soak copy normalization refused'});
 const omitted={...input,sourceFiles:input.sourceFiles.map(row=>row.name.endsWith('-wal')?{name:row.name,state:'absent' as const,bytes:0}:row)};
 await assert.rejects(()=>normalizeLtmSoakCopy(omitted),{message:'Soak copy normalization refused'});
 await assert.rejects(()=>normalizeLtmSoakCopy({...input,maxDurationMs:1}),{message:'Soak copy normalization refused'});
 for(const row of input.sourceFiles)assert.equal(createHash('sha256').update(await readFile(join(input.rawDirectory,row.name))).digest('hex'),row.digest);
});
