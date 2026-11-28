import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startProcess} from './process.ts';

test('ordinary Main preserves readiness and logs without opting into measurement telemetry',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'ltm-main-default-'));
 const service=await startProcess(join(directory,'authority.sqlite'),undefined,undefined,{OPS_RUNTIME_TELEMETRY:'0'});
 t.after(async()=>{await service.stop();await rm(directory,{recursive:true,force:true});});
 assert.match(service.output(),/Airline operations service ready/);
 assert.doesNotMatch(service.output(),/"schema":"ltm-runtime-telemetry"/);
});
test('explicit measurement Main emits only admitted v1 stdout without raw readiness',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'ltm-main-measurement-'));
 const service=await startProcess(join(directory,'authority.sqlite'),undefined,undefined,{OPS_RUNTIME_TELEMETRY:'1'});
 t.after(async()=>{await service.stop();await rm(directory,{recursive:true,force:true});});
 assert.match(service.output(),/"schema":"ltm-runtime-telemetry"/);
 assert.doesNotMatch(service.output(),/Airline operations service ready/);
 const {decodeSoakTelemetryLine}=await import('../../apps/service/src/runtime-telemetry-wire.ts');
 for(const line of service.output().split('\n').filter(Boolean))decodeSoakTelemetryLine(Buffer.from(line+'\n'),'stdout');
});
test('ordinary Native logging retains the established fields without measured clock projections',async t=>{
 const {harness,LabClient}=await import('../api/helpers.ts');const entries:Record<string,unknown>[]=[];
 const service=await harness({log:(entry:Record<string,unknown>)=>entries.push(entry)});t.after(()=>service.dispose());
 const client=await LabClient.create(service.base);await client.createRun();const snapshot=await client.snapshot();
 service.authority.save(client.runId,null,{...snapshot.clock,state:'paused'},null,'clock.changed',(await import('node:crypto')).randomUUID(),{updates:[],tombstones:[]});
 const ordinary=entries.find(entry=>entry.type==='clock.changed');assert.ok(ordinary);
 assert.deepEqual(Object.keys(ordinary).sort(),['runId','operationId','type','outcome','cursor','simulationTime'].sort());
});
