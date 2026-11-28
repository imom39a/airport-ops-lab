import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RuntimeTelemetry } from '../../apps/service/src/runtime-telemetry.ts';
import { decodeSoakTelemetryLine } from '../../apps/service/src/runtime-telemetry-wire.ts';

test('runtime output admits only bounded safe committed facts', () => {
  const output: Buffer[] = [];
  const telemetry = new RuntimeTelemetry({ write: bytes => { output.push(Buffer.from(bytes)); return true; } });
  telemetry.log({runId: 'private-run', operationId: 'private-operation', type: 'clock.changed', cursor: 7,
    simulationTime: '2026-10-12T12:00:00.000Z', clockState: 'running', clockSpeed: 1});
  const rows = output.map(bytes => decodeSoakTelemetryLine(bytes, 'stdout').row);
  assert.deepEqual(rows.map(row => row.kind), ['process-start', 'native-save']);
  assert.equal((rows[1]!.body as Record<string, unknown>).journalCursor, 7);
  assert.equal((rows[1]!.body as Record<string, unknown>).clockState, 'running');
  assert.equal(Buffer.concat(output).includes(Buffer.from('private-run')), false);
  assert.equal(Buffer.concat(output).includes(Buffer.from('private-operation')), false);
  assert.equal(rows[1]!.sequence, 2);
});

import { createServer } from 'node:http';
import { connect } from 'node:net';
import { once } from 'node:events';

test('actual TCP close and pending accepted work remain distinct', async () => {
  const output: Buffer[] = [];
  const telemetry = new RuntimeTelemetry({write: bytes => {output.push(Buffer.from(bytes)); return true;}});
  const server = createServer((_req, res) => res.end('ok'));
  telemetry.attach(server);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const accepted = once(server, 'connection');
  const socket = connect(address.port, '127.0.0.1'); await once(socket, 'connect');
  const [serverSocket] = await accepted;
  const closed = once(serverSocket, 'close');
  socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n\r\n');
  await once(socket, 'data');
  const finish = telemetry.begin('pendingRequests');
  telemetry.progress(1, 0);
  const row = decodeSoakTelemetryLine(output.at(-1)!, 'stdout').row;
  assert.deepEqual(row.connections, {open: 1, state: 'tracked'});
  assert.equal((row.body as Record<string, unknown>).pendingRequests, 1);
  socket.destroy(); await once(socket, 'close');
  await new Promise<void>(resolve => server.close(() => resolve()));
  await closed;
  finish(); telemetry.progress(2, 0);
  assert.deepEqual(decodeSoakTelemetryLine(output.at(-1)!, 'stdout').row.connections, {open: 0, state: 'tracked'});
});

import { harness } from '../api/helpers.ts';
test('service committed native facts carry the actual saved clock', async t => {
  const output: Buffer[] = [];
  const telemetry = new RuntimeTelemetry({write: bytes => {output.push(Buffer.from(bytes)); return true;}});
  const service = await harness({runtimeTelemetry: telemetry, log: (entry: Record<string, unknown>) => telemetry.log(entry)});
  t.after(() => service.dispose());
  const client = await service.client(); await client.createRun(); assert.equal(telemetry.outputAvailable, true, 'created run'); await client.register(); assert.equal(telemetry.outputAvailable, true, 'registered workstation');
  const result = await client.command('resume'); assert.equal(result.status, 200);
  const snapshot = await client.snapshot();
  const rows = output.map(bytes => decodeSoakTelemetryLine(bytes, 'stdout').row);
  const save = rows.filter(row => row.kind === 'native-save').at(-1);
  assert.ok(save, 'committed Native saves must be observable');
  assert.equal((save.body as Record<string, unknown>).clockState, snapshot.clock.state);
  assert.equal((save.body as Record<string, unknown>).clockSpeed, snapshot.clock.speed);
  assert.equal(telemetry.outputAvailable, true);
});

import { ltmEnvironmentFixture, operationsPath } from '../support/ltm-environment-fixture.ts';

test('a generation budget rejection reports the actual committed failure witness', async t => {
  const output: Buffer[] = [];
  const telemetry = new RuntimeTelemetry({write: bytes => {output.push(Buffer.from(bytes)); return true;}});
  const fixture = await ltmEnvironmentFixture(t, {runtimeTelemetry: telemetry, log: entry => telemetry.log(entry)}, false, false, undefined,
    {rollingTimetable: {version: 1, policy: 'ltm-operations-v1', pendingWorkLimit: 12000, snapshotByteLimit: 16777216, residentLegLimit: 3}});
  const observer = await fixture.client('observer');
  const selected = await observer.client.request(`${operationsPath}/environments/${fixture.resources.workspaces.operations.environmentId}/select`, {}, {headers: observer.headers});
  assert.equal(selected.status, 200);
  const health = await observer.client.request(`${operationsPath}/environments/${fixture.resources.workspaces.operations.environmentId}/health?runId=${selected.body.runId}`);
  assert.equal(health.body.generation.reason, 'RESIDENT_LEG_LIMIT');
  const failures = output.map(bytes => decodeSoakTelemetryLine(bytes, 'stdout').row).filter(row => row.kind === 'generation-error-persisted');
  assert.ok(failures.length > 0, 'durable failure has a committed witness');
  assert.equal((failures[0]!.body as Record<string, unknown>).code, 'RESIDENT_LEG_LIMIT');
});

import { DatabaseSync } from 'node:sqlite';
import { createService } from '../../apps/service/src/service.ts';
import { testOrigin } from '../api/helpers.ts';
import { productSecret } from '../support/product-identity.ts';

for (const mode of ['ABORT', 'IGNORE'] as const) test(`generation ${mode} UPDATE emits unavailable without inventing persistence`, async t => {
  const output: Buffer[] = [];
  const telemetry = new RuntimeTelemetry({write: bytes => {output.push(Buffer.from(bytes)); return true;}});
  const fixture = await ltmEnvironmentFixture(t, {}, false, false, false,
    {rollingTimetable: {version: 1, policy: 'ltm-operations-v1', pendingWorkLimit: 12000, snapshotByteLimit: 16777216, residentLegLimit: 3}});
  const db = new DatabaseSync(fixture.lab.databasePath);
  db.exec(`CREATE TRIGGER reject_generation_error BEFORE UPDATE OF error ON generation_progress WHEN NEW.error IS NOT NULL BEGIN SELECT RAISE(${mode}${mode === 'ABORT' ? ", 'synthetic persistence failure'" : ''}); END;`);
  db.close();
  const start = () => createService({...fixture.serviceOptions, databasePath: fixture.lab.databasePath, origin: testOrigin,
    productIdentity: {secret: productSecret}, runtimeTelemetry: telemetry, log: entry => telemetry.log(entry)});
  if (mode === 'ABORT') await assert.rejects(start, /synthetic persistence failure/);
  else { const service = await start(); t.after(() => service.close()); }
  const rows = output.map(bytes => decodeSoakTelemetryLine(bytes, 'stdout').row);
  assert.ok(rows.some(row => row.kind === 'generation-error-persistence-unavailable'));
  assert.equal(rows.some(row => row.kind === 'generation-error-persisted'), false);
  assert.equal(Buffer.concat(output).includes(Buffer.from('synthetic persistence failure')), false);
});

import {randomUUID} from 'node:crypto';
test('outer rollback emits no Native commit and committed clock copy survives later mutation',async t=>{
  const output:Buffer[]=[];const telemetry=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});
  const service=await harness({runtimeTelemetry:telemetry,log:(entry:Record<string,unknown>)=>telemetry.log(entry),schedulerIntervalMs:100000});t.after(()=>service.dispose());
  const client=await service.client();await client.createRun();await client.register();const snapshot=await client.snapshot();
  const saves=()=>output.map(bytes=>decodeSoakTelemetryLine(bytes,'stdout').row).filter(row=>row.kind==='native-save');
  const count=saves().length;
  const changes={updates:[],tombstones:[]};
  assert.throws(()=>service.store.transaction(()=>{service.authority.save(client.runId,null,{...snapshot.clock,state:'running'},null,'clock.changed',randomUUID(),changes);assert.equal(saves().length,count);throw Error('rollback fixture');}),/rollback fixture/);
  assert.equal(saves().length,count);assert.equal((await client.snapshot()).clock.state,'paused');
  const clock: typeof snapshot.clock={...snapshot.clock,state:'running'};
  service.store.transaction(()=>{service.authority.save(client.runId,null,clock,null,'clock.changed',randomUUID(),changes);clock.state='paused';assert.equal(saves().length,count);});
  assert.equal((saves().at(-1)!.body as Record<string,unknown>).clockState,'running');assert.equal((await client.snapshot()).clock.state,'running');
});
test('a lost stdout write cannot change a committed HTTP operation outcome',async t=>{
  const output:Buffer[]=[];let lose=false;
  const telemetry=new RuntimeTelemetry({write:bytes=>{if(lose)throw Error('private output failure');output.push(Buffer.from(bytes));return true;}});
  const service=await harness({runtimeTelemetry:telemetry,log:(entry:Record<string,unknown>)=>telemetry.log(entry)});t.after(()=>service.dispose());
  const client=await service.client();await client.createRun();await client.register();lose=true;
  const outcome=await client.command('resume');assert.equal(outcome.status,200);assert.equal(outcome.body.outcome.status,'committed');
  assert.equal((await client.snapshot()).clock.state,'running');assert.equal(telemetry.outputAvailable,false);assert.equal(Buffer.concat(output).includes(Buffer.from('private output failure')),false);
});
test('a notification exception after COMMIT retains its domain exception and safe committed witness',async t=>{
  const output:Buffer[]=[];const telemetry=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});
  const service=await harness({runtimeTelemetry:telemetry,log:(entry:Record<string,unknown>)=>telemetry.log(entry),schedulerIntervalMs:100000});t.after(()=>service.dispose());
  const client=await service.client();await client.createRun();await client.register();const snapshot=await client.snapshot();
  const remove=service.store.onCommit(()=>{throw Error('private notification failure');});
  assert.throws(()=>service.authority.save(client.runId,null,{...snapshot.clock,state:'running'},null,'clock.changed',randomUUID(),{updates:[],tombstones:[]}),/private notification failure/);remove();
  assert.equal((await client.snapshot()).clock.state,'running');
  const rows=output.map(bytes=>decodeSoakTelemetryLine(bytes,'stdout').row);
  assert.ok(rows.some(row=>row.kind==='commit-notification-failed'&&(row.body as Record<string,unknown>).source==='commitListener'));
  assert.equal(Buffer.concat(output).includes(Buffer.from('private notification failure')),false);
});

test('actual main host observation never invents Linux boot identity on macOS',()=>{
  const output:Buffer[]=[];const telemetry=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});telemetry.observeHost();
  const row=decodeSoakTelemetryLine(output.at(-1)!,'stdout').row;assert.equal(row.kind,'runtime-host');
  if(process.platform==='linux'){assert.equal((row.body as Record<string,unknown>).state,'available');assert.equal((row.body as Record<string,unknown>).processId,process.pid);}
  else assert.deepEqual(row.body,{code:'KERNEL_BOOT_UNAVAILABLE',state:'unavailable'});
  assert.equal(telemetry.outputAvailable,true);
});
test('multiple Native saves in one outer commit report the final retained clock rather than superseded intermediate state',async t=>{
 const output:Buffer[]=[];const telemetry=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});
 const ordinary:Record<string,unknown>[]=[];
 const service=await harness({runtimeTelemetry:telemetry,log:(entry:Record<string,unknown>)=>{ordinary.push(entry);telemetry.log(entry);},schedulerIntervalMs:100000});t.after(()=>service.dispose());
 const client=await service.client();await client.createRun();await client.register();const snapshot=await client.snapshot();
 const count=output.length;
 service.store.transaction(()=>{
  service.authority.save(client.runId,null,{...snapshot.clock,state:'running'},null,'clock.changed',randomUUID(),{updates:[],tombstones:[]});
  service.authority.save(client.runId,null,{...snapshot.clock,state:'paused'},null,'clock.changed',randomUUID(),{updates:[],tombstones:[]});
 });
 const rows=output.slice(count).map(bytes=>decodeSoakTelemetryLine(bytes,'stdout').row).filter(row=>row.kind==='native-save');
 assert.equal(rows.length,2);assert.equal((await client.snapshot()).clock.state,'paused');
 assert.ok(rows.every(row=>(row.body as Record<string,unknown>).clockState==='paused'));
 assert.deepEqual(ordinary.filter(entry=>entry.type==='clock.changed').slice(-2).map(entry=>entry.clockState),['running','paused']);
});
test('rolled-back nested save projections never supersede a released outer clock witness',async t=>{
 const output:Buffer[]=[];const telemetry=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});
 const service=await harness({runtimeTelemetry:telemetry,log:(entry:Record<string,unknown>)=>telemetry.log(entry),schedulerIntervalMs:100000});t.after(()=>service.dispose());
 const client=await service.client();await client.createRun();await client.register();const snapshot=await client.snapshot();const count=output.length;
 service.store.transaction(()=>{
  service.authority.save(client.runId,null,{...snapshot.clock,state:'running'},null,'clock.changed',randomUUID(),{updates:[],tombstones:[]});
  assert.throws(()=>service.store.transaction(()=>{
   service.authority.save(client.runId,null,{...snapshot.clock,state:'paused'},null,'clock.changed',randomUUID(),{updates:[],tombstones:[]});
   throw Error('nested rollback fixture');
  }),/nested rollback fixture/);
 });
 const rows=output.slice(count).map(bytes=>decodeSoakTelemetryLine(bytes,'stdout').row).filter(row=>row.kind==='native-save');
 assert.equal(rows.length,1);assert.equal((rows[0]!.body as Record<string,unknown>).clockState,'running');assert.equal((await client.snapshot()).clock.state,'running');
});
test('projection refusal marks measurement failure without rolling back a domain commit or exposing errors',async t=>{
 const output:Buffer[]=[];const telemetry=new RuntimeTelemetry({write:bytes=>{output.push(Buffer.from(bytes));return true;}});
 const service=await harness({runtimeTelemetry:telemetry,log:(entry:Record<string,unknown>)=>telemetry.log(entry),schedulerIntervalMs:100000});t.after(()=>service.dispose());
 const client=await service.client();await client.createRun();await client.register();const snapshot=await client.snapshot();
 service.store.transaction(()=>{
  service.authority.save(client.runId,null,{...snapshot.clock,state:'running'},null,'clock.changed',randomUUID(),{updates:[],tombstones:[]});
  service.store.afterCommitSnapshot(`native-clock:${client.runId}`,()=>{throw Error('private projection failure');},()=>{});
 });
 assert.equal((await client.snapshot()).clock.state,'running');assert.equal(telemetry.outputAvailable,false);
 assert.equal(Buffer.concat(output).includes(Buffer.from('private projection failure')),false);
 assert.ok(output.map(bytes=>decodeSoakTelemetryLine(bytes,'stdout').row).some(row=>row.kind==='telemetry-fault'));
});
