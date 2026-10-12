import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, chmod, readFile, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {collectSoakProcess} from '../../scripts/lib/ltm-soak-process.ts';
const row = '{"body":{},"connections":{"state":"unattached"},"emittedAt":"2026-10-12T12:00:00.000Z","kind":"process-start","monotonicNs":"1","processInstanceId":"a0000000-0000-4000-8000-000000000001","schema":"ltm-runtime-telemetry","sequence":1,"version":1}\n';
test('owned real process drains both original pipes before capture completes', async t => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'ltm-process-'))); await chmod(parent, 0o700); t.after(() => rm(parent, {recursive: true, force: true}));
  const result = await collectSoakProcess({command: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(row)})`],
    directory: join(parent, 'capture'), maxDurationMs: 5000, maxSilenceMs: 2000, maxDrainMs: 1000,
    limits: {maxLineBytes: 8192, maxSegmentBytes: 16384, maxTotalBytes: 65536, maxSegments: 4}});
  assert.equal(result.capture.status, 'captured'); assert.equal(result.exitCode, 0); assert.equal(result.stdoutDrained, true); assert.equal(result.stderrDrained, true);
  assert.equal((await readFile(join(parent, 'capture', result.capture.capture.artifacts[0]!.name))).toString(), row);
  assert.equal(result.productionCoverageMs, 0);
});

for (const [name, program] of [
  ['stderr', `process.stderr.write('secret stderr'); process.stdout.write(${JSON.stringify(row)});`],
  ['nonzero exit', `process.stdout.write(${JSON.stringify(row)}); process.exitCode=4;`],
  ['source silence', 'setInterval(() => {}, 1000);'],
  ['invalid stdout', `process.stdout.write('secret stdout\\n')`],
] as const) test(`owned process ${name} refuses completion and contains cancellation`, async t => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'ltm-process-'))); await chmod(parent, 0o700); t.after(() => rm(parent, {recursive: true, force: true}));
  const result = await collectSoakProcess({command: process.execPath, args: ['-e', program], directory: join(parent, 'capture'),
    maxDurationMs: 2000, maxSilenceMs: 100, maxDrainMs: 1000,
    limits: {maxLineBytes: 8192, maxSegmentBytes: 16384, maxTotalBytes: 65536, maxSegments: 4}});
  assert.equal(result.capture.status, 'incomplete'); assert.equal(result.productionCoverageMs, 0);
  for (const artifact of result.capture.capture.artifacts) assert.equal((await readFile(join(parent, 'capture', artifact.name))).includes(Buffer.from('secret')), false);
});

test('an admitted observer sees exact safe facts without rewriting original captured bytes',async t=>{
  const parent=await realpath(await mkdtemp(join(tmpdir(),'ltm-observer-')));await chmod(parent,0o700);t.after(()=>rm(parent,{recursive:true,force:true}));
  const seen:string[]=[];
  const result=await collectSoakProcess({command:process.execPath,args:['-e',`process.stdout.write(${JSON.stringify(row)})`],directory:join(parent,'capture'),maxDurationMs:2000,maxSilenceMs:1000,maxDrainMs:1000,
    limits:{maxLineBytes:8192,maxSegmentBytes:16384,maxTotalBytes:65536,maxSegments:4},
    onLine:line=>{seen.push(String(line.row.kind));line.bytes.fill(0);line.row.kind='mutated';}});
  assert.deepEqual(seen,['process-start']);assert.equal(result.capture.status,'captured');
  assert.equal((await readFile(join(parent,'capture',result.capture.capture.artifacts[0]!.name))).toString(),row);
});

test('explicit owned graceful stop still requires successful exit and both EOFs',async t=>{
  const parent=await realpath(await mkdtemp(join(tmpdir(),'ltm-graceful-')));await chmod(parent,0o700);t.after(()=>rm(parent,{recursive:true,force:true}));
  const controller=new AbortController();
  const program=`const timer=setInterval(()=>{},1000);process.on('SIGTERM',()=>clearInterval(timer));process.stdout.write(${JSON.stringify(row)});`;
  const result=await collectSoakProcess({command:process.execPath,args:['-e',program],directory:join(parent,'capture'),maxDurationMs:2000,maxSilenceMs:1000,maxDrainMs:1000,
    limits:{maxLineBytes:8192,maxSegmentBytes:16384,maxTotalBytes:65536,maxSegments:4},stopSignal:controller.signal,onLine:()=>{controller.abort();}});
  assert.equal(result.capture.status,'captured');assert.equal(result.exitCode,0);assert.equal(result.transportComplete,true);assert.equal(result.productionCoverageMs,0);
});
test('actual child PID is observed synchronously before admitted rows for durable ownership',async t=>{
 const parent=await realpath(await mkdtemp(join(tmpdir(),'ltm-process-owner-')));await chmod(parent,0o700);t.after(()=>rm(parent,{recursive:true,force:true}));
 let observed:number|undefined;
 const result=await collectSoakProcess({command:process.execPath,args:['-e',`process.stdout.write(${JSON.stringify(row)})`],directory:join(parent,'capture'),maxDurationMs:2000,maxSilenceMs:1000,maxDrainMs:1000,
  limits:{maxLineBytes:8192,maxSegmentBytes:16384,maxTotalBytes:65536,maxSegments:4},onStart:pid=>{observed=pid;},onLine:()=>{assert.ok(observed&&observed>0);}});
 assert.equal(result.processId,observed);assert.equal(result.transportComplete,true);assert.equal(result.productionCoverageMs,0);
});

test('container composition requires producer shutdown and independent container terminal',async t=>{
 const {collectOwnedSoakContainer}=await import('../../scripts/lib/ltm-soak-process.ts');
 const parent=await realpath(await mkdtemp(join(tmpdir(),'ltm-container-compose-')));await chmod(parent,0o700);t.after(()=>rm(parent,{recursive:true,force:true}));
 const shutdown=row.replace('"state":"unattached"','"open":0,"state":"tracked"').replace('"kind":"process-start"','"kind":"shutdown-complete"').replace('"sequence":1','"sequence":2');
 let finishCalls=0,stopCalls=0;
 const owner={attachCommand:()=>({command:process.execPath,args:['-e',`process.stdout.write(${JSON.stringify(row+shutdown)});`],environmentOverrides:{}}),stop:async()=>{stopCalls++;return {};},finish:async(transport:Record<string,unknown>)=>{finishCalls++;assert.equal(transport.exitCode,0);assert.equal(transport.stdoutDrained,true);assert.match(String(transport.shutdownCompleteDigest),/^[a-f0-9]{64}$/);return {containerExitCode:0};}};
 const result=await collectOwnedSoakContainer({owner,directory:join(parent,'capture'),stopAfterMs:1000,maxDurationMs:2000,maxSilenceMs:1000,maxDrainMs:1000,limits:{maxLineBytes:8192,maxSegmentBytes:16384,maxTotalBytes:65536,maxSegments:4}});
 assert.equal(finishCalls,1);assert.equal(result.productionCoverageMs,0);assert.equal(stopCalls,0);
 await assert.rejects(()=>collectOwnedSoakContainer({owner:{...owner,attachCommand:()=>({command:process.execPath,args:['-e',`process.stdout.write(${JSON.stringify(row)});`],environmentOverrides:{}})},directory:join(parent,'missing-shutdown'),stopAfterMs:1000,maxDurationMs:2000,maxSilenceMs:1000,maxDrainMs:1000,limits:{maxLineBytes:8192,maxSegmentBytes:16384,maxTotalBytes:65536,maxSegments:4}}),{message:'Owned source segment refused'});
 assert.equal(finishCalls,1);assert.equal(stopCalls,1);
});
