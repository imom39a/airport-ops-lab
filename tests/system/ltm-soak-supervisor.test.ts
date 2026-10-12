import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {superviseSoakWriter} from '../../scripts/lib/ltm-soak-supervisor.ts';
const hash='a'.repeat(64);
test('independent supervisor binds actual writer SIGKILL and both drained pipes',async t=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-writer-')));await mkdir(join(directory,'attempt'),{mode:0o700});
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const stop=new AbortController();let launched=0;
 const receipt=await superviseSoakWriter({directory:join(directory,'attempt'),command:process.execPath,args:['-e','setInterval(()=>{},1000)'],sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash,maxDurationMs:5000,maxDrainMs:1000,stopSignal:stop.signal,onStart:pid=>{launched=pid;setTimeout(()=>stop.abort(),100);}});
 assert.equal(receipt.processId,launched);assert.ok(launched>0);assert.equal(receipt.exitCode,null);assert.equal(receipt.signal,'SIGKILL');assert.equal(receipt.bothDrained,true);assert.equal(receipt.productionCoverageMs,0);
 const persisted=JSON.parse(await readFile(join(directory,'attempt','writer-terminal.json'),'utf8'));assert.deepEqual(persisted,receipt);
 assert.ok(receipt.startDigest);
});
test('unexpected writer stdout is discarded and marks receipt unavailable for qualification',async t=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-writer-')));await mkdir(join(directory,'attempt'),{mode:0o700});t.after(()=>rm(directory,{recursive:true,force:true}));
 const receipt=await superviseSoakWriter({directory:join(directory,'attempt'),command:process.execPath,args:['-e','process.stdout.write("private unadmitted bytes");'],sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash,maxDurationMs:5000,maxDrainMs:1000});
 assert.equal(receipt.unexpectedOutput,true);assert.equal(receipt.productionCoverageMs,0);
 assert.equal((await readFile(join(directory,'attempt','writer-terminal.json'),'utf8')).includes('private unadmitted bytes'),false);
});

test('a retained supervisor attempt refuses second writer launch before effects',async t=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ltm-writer-')));await mkdir(join(directory,'attempt'),{mode:0o700});t.after(()=>rm(directory,{recursive:true,force:true}));
 const input={directory:join(directory,'attempt'),command:process.execPath,args:['-e',''],sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash,maxDurationMs:5000,maxDrainMs:1000};
 await superviseSoakWriter(input);const before=await readFile(join(input.directory,'writer-terminal.json'),'utf8');
 await assert.rejects(superviseSoakWriter(input));assert.equal(await readFile(join(input.directory,'writer-terminal.json'),'utf8'),before);
});
