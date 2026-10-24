import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createMeasurementDockerOwner, MeasurementDockerError } from "../../scripts/lib/ltm-soak-docker-owner.ts";

const ownershipId = "a1e88bf6-1d30-4aa2-a8cf-f1d88ed66c3a";
const imageId = `sha256:${"a".repeat(64)}`;
const containerId = "b".repeat(64);
const secret = "PRIVATE_ENVIRONMENT_VALUE_MUST_NOT_ESCAPE";
const digest = (bytes: string) => createHash("sha256").update(bytes).digest("hex");

async function fixture() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "ltm-owner-protocol-")));
  const configDirectory = join(directory, "configuration");
  await mkdir(configDirectory, { mode: 0o755 });
  const configuration = '{"stationBoard":{"available":true,"enabled":true}}\n';
  await writeFile(join(configDirectory, "platform.json"), configuration, { mode: 0o644 });
  const envFile = join(directory, "deployment.env");
  await writeFile(envFile, `OPS_RUNTIME_TELEMETRY=1\nOPS_AUTH_SECRET=${secret}\n`, { mode: 0o600 });
  const dockerExecutable = join(directory, "docker-fixture.mjs");
  // This is an external Docker CLI protocol fixture. It creates no container,
  // service, real resource observation or production coverage.
  await writeFile(dockerExecutable, `#!${process.execPath}
import fs from 'node:fs';
import {spawn} from 'node:child_process';
const args=process.argv.slice(2), root=${JSON.stringify(directory)};
fs.appendFileSync(root+'/calls.ndjson',JSON.stringify(args)+'\\n');
const command=args[0];
const image=${JSON.stringify(imageId)}, id=${JSON.stringify(containerId)};
if(command==='image'&&fs.existsSync(root+'/flood-command')) process.stdout.write('PRIVATE_FLOOD_VALUE'.repeat(10000));
else if(command==='image'&&fs.existsSync(root+'/hang-command')) { const nested=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'}); fs.writeFileSync(root+'/hanging-pids.json', JSON.stringify([process.pid,nested.pid])); process.stderr.write('PRIVATE_HUNG_ERROR'); setInterval(()=>{},1000); }
else if(command==='image'&&fs.existsSync(root+'/invalid-image')) console.log('PRIVATE_VALUE_NOT_JSON');
else if(command==='image') console.log(JSON.stringify([{Id:image,Config:{Env:['NODE_ENV=production'],Cmd:['node','--import','tsx','apps/service/src/main.ts'],Entrypoint:['docker-entrypoint.sh']}}]));
else if(command==='volume'&&args[1]==='inspect') console.log(JSON.stringify([{Name:args.at(-1),Driver:'local',Labels:{'airline-ops-lab.measurement':fs.existsSync(root+'/foreign-volume')?'foreign':'a1e88bf6-1d30-4aa2-a8cf-f1d88ed66c3a'},Scope:'local',Options:null,Mountpoint:'/var/lib/docker/volumes/'+args.at(-1)+'/_data'}]));
else if(command==='volume'&&args[1]==='ls') console.log('');
else if(command==='volume'&&args[1]==='create') console.log(args.at(-1));
else if(command==='stats'&&fs.existsSync(root+'/invalid-stats-utf8')) process.stdout.write(Buffer.from([255]));
else if(command==='stats'&&fs.existsSync(root+'/defer-stats')) {
 fs.writeFileSync(root+'/stats-entered','1');const deadline=Date.now()+3000;
 const timer=setInterval(()=>{if(fs.existsSync(root+'/release-stats')){clearInterval(timer);console.log(fs.readFileSync(root+'/stats.json','utf8'));}else if(Date.now()>=deadline){clearInterval(timer);process.exitCode=1;}},5);
}
else if(command==='stats') console.log(fs.readFileSync(root+'/stats.json','utf8'));
else if(command==='stop') { fs.writeFileSync(root+'/state.json', JSON.stringify({Status:'exited',Running:false,ExitCode:0,Pid:0,OOMKilled:false,Error:'',StartedAt:'2026-10-12T00:00:00Z',FinishedAt:'2026-10-12T00:01:00Z'})); console.log(id); }
else if(command==='ps') console.log('');
else if(command==='create') { fs.writeFileSync(root+'/create.json',JSON.stringify(args)); console.log(id); }
else if(command==='inspect') {
 const a=JSON.parse(fs.readFileSync(root+'/create.json','utf8'));
 const option=k=>a[a.indexOf(k)+1];
 const env=fs.readFileSync(option('--env-file'),'utf8').trim().split('\\n');
 const state=fs.existsSync(root+'/state.json')?JSON.parse(fs.readFileSync(root+'/state.json','utf8')):{Status:'created',Running:false,ExitCode:0,Pid:0,StartedAt:'0001-01-01T00:00:00Z',FinishedAt:'0001-01-01T00:00:00Z',OOMKilled:false,Error:''};
 console.log(JSON.stringify([{Id:id,Name:'/'+option('--name'),Image:image,Config:{Env:['NODE_ENV=production',...env],Cmd:['node','--import','tsx','apps/service/src/main.ts'],Entrypoint:['docker-entrypoint.sh'],Labels:{'airline-ops-lab.measurement':${JSON.stringify(ownershipId)}},Healthcheck:{Test:a.includes('--no-healthcheck')?['NONE']:['CMD-SHELL','fetch-health']}},HostConfig:{LogConfig:{Type:option('--log-driver')??'json-file',Config:{}},RestartPolicy:{Name:'no',MaximumRetryCount:0},NanoCpus:2000000000,Memory:2147483648,PortBindings:{'4318/tcp':[{HostIp:'127.0.0.1',HostPort:'49152'}]}},Mounts:[{Type:'volume',Name:option('--volume').split(':')[0],Source:'/var/lib/docker/volumes/'+option('--volume').split(':')[0]+'/_data',Destination:'/data',RW:true},{Type:'bind',Source:${JSON.stringify(configDirectory)},Destination:'/configuration',RW:false}],State:state}]));
} else {process.exitCode=2;}
`, { mode: 0o700 });
  return {
    directory,
    input: {
      ownershipId, imageId, directory, envFile, configDirectory,
      configurationHash: digest(configuration), port: 49152,
      nanoCpus: 2_000_000_000, memoryBytes: 2_147_483_648,
      sourceFingerprint: "c".repeat(64), requirementFingerprint: "d".repeat(64), planDigest: "e".repeat(64),
      dockerExecutable,
      limits: { operationMs: 2000, stopGraceSeconds: 1, maxOutputBytes: 65536 },
    },
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
}

test("measurement preparation disables implicit health traffic and raw Docker log persistence", async () => {
  const f = await fixture();
  try {
    const owner = createMeasurementDockerOwner(f.input);
    const prepared = await owner.prepare();
    assert.equal(prepared.containerId, containerId);
    assert.equal(prepared.logging, "none");
    assert.equal(prepared.healthcheck, "disabled");
    assert.deepEqual(owner.attachCommand().args, ["start", "--attach", containerId]);
    assert.equal(JSON.stringify(prepared).includes(secret), false);
    const calls = await readFile(join(f.directory, "calls.ndjson"), "utf8");
    assert.equal(calls.includes(secret), false);
    assert.equal(prepared.productionCoverageMs, 0);
  } finally { await f.cleanup(); }
});

test("malformed external inspection cannot expose raw private output through an error", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.directory, "invalid-image"), "1");
    await assert.rejects(createMeasurementDockerOwner(f.input).prepare(), error =>
      error instanceof Error && error.message === "Measurement Docker operation refused");
  } finally { await f.cleanup(); }
});

test("attached CLI EOF cannot establish completion while the owned container is running", async () => {
  const f = await fixture();
  try {
    const owner = createMeasurementDockerOwner(f.input);
    await owner.prepare();
    await writeFile(join(f.directory, "state.json"), JSON.stringify({ Status: "running", Running: true, ExitCode: 0, Pid: 431, OOMKilled: false, Error: "" }));
    const attached = owner.attachCommand();
    await assert.rejects(owner.finish({ commandDigest: digest(JSON.stringify([attached.command, ...attached.args])), processId: 99, exitCode: 0, signal: null, stdoutDrained: true, stderrDrained: true, transportComplete: true, shutdownCompleteDigest: "f".repeat(64) }), error =>
      error instanceof MeasurementDockerError && error.reason === "terminal");
  } finally { await f.cleanup(); }
});


test("capture loss stops the owned container independently of the attached CLI", async () => {
  const f = await fixture();
  try {
    const owner = createMeasurementDockerOwner(f.input);
    await owner.prepare();
    await writeFile(join(f.directory, "state.json"), JSON.stringify({ Status: "running", Running: true, ExitCode: 0, Pid: 431, OOMKilled: false, Error: "" }));
    const stopped = await owner.stop();
    assert.equal(stopped.state, "exited");
    assert.equal(stopped.containerExitCode, 0);
    const calls = (await readFile(join(f.directory, "calls.ndjson"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(calls.find(args => args[0] === "stop"), ["stop", "--time", "1", containerId]);
    const attached = owner.attachCommand();
    const transport = { commandDigest: digest(JSON.stringify([attached.command, ...attached.args])), processId: 99,
      exitCode: 0, signal: null, stdoutDrained: true, stderrDrained: true, transportComplete: true, shutdownCompleteDigest: "f".repeat(64) };
    assert.equal((await owner.finish(transport)).containerExitCode, 0);
    await assert.rejects(owner.finish({ ...transport, stdoutDrained: false }), error =>
      error instanceof MeasurementDockerError && error.reason === "transport");
    assert.equal(stopped.productionCoverageMs, 0);
  } finally { await f.cleanup(); }
});


test("passive statistics retain bounded rounding evidence instead of inventing exact memory bytes", async () => {
  const f = await fixture();
  try {
    const owner = createMeasurementDockerOwner(f.input);
    await owner.prepare();
    await writeFile(join(f.directory, "state.json"), JSON.stringify({ Status: "running", Running: true, ExitCode: 0, Pid: 431, OOMKilled: false, Error: "" }));
    await writeFile(join(f.directory, "stats.json"), JSON.stringify({ BlockIO: "0B / 4.1kB", CPUPerc: "1.00%", Container: containerId,
      ID: containerId, MemPerc: "1.30%", MemUsage: "26.68MiB / 2GiB", Name: `airline-ltm-soak-${ownershipId}-service`, NetIO: "4.5kB / 0B", PIDs: "12" }));
    const observed = await owner.observeStats();
    assert.equal(observed.containerId, containerId);
    assert.equal(observed.memory.display, "26.68MiB");
    assert.equal(observed.memory.lowerBytes, 27970764);
    assert.equal(observed.memory.upperBytes, 27981251);
    assert.equal(observed.memory.basis, "docker-cli-cache-subtracted-rounded");
    assert.equal(observed.configuredMemoryBytes, 2147483648);
    assert.equal(observed.rawDigest, digest(observed.raw));
    assert.equal(observed.productionCoverageMs, 0);
    const calls = (await readFile(join(f.directory, "calls.ndjson"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(calls.find(args => args[0] === "stats"), ["stats", "--no-stream", "--no-trunc", "--format", "{{json .}}", containerId]);
  } finally { await f.cleanup(); }
});


test("changing the pinned Docker executable refuses further ownership actions", async () => {
  const f = await fixture();
  try {
    const owner = createMeasurementDockerOwner(f.input);
    await owner.prepare();
    await writeFile(join(f.directory, "state.json"), JSON.stringify({ Status: "running", Running: true, ExitCode: 0, Pid: 431, OOMKilled: false, Error: "" }));
    await writeFile(f.input.dockerExecutable, (await readFile(f.input.dockerExecutable, "utf8")) + "\n// replacement\n");
    await assert.rejects(owner.stop(), error => error instanceof MeasurementDockerError && error.reason === "command");
  } finally { await f.cleanup(); }
});


test("a raced volume with foreign ownership cannot become the measurement database", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.directory, "foreign-volume"), "1");
    await assert.rejects(createMeasurementDockerOwner(f.input).prepare(), error =>
      error instanceof MeasurementDockerError && error.reason === "ownership");
    const calls = (await readFile(join(f.directory, "calls.ndjson"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(calls.some(args => args[0] === "create"), false);
  } finally { await f.cleanup(); }
});


test("recovery independently proves the old owned terminal resource without replaying start or creation", async () => {
  const f = await fixture();
  try {
    const original = createMeasurementDockerOwner(f.input);
    const prepared = await original.prepare();
    await writeFile(join(f.directory, "state.json"), JSON.stringify({ Status: "exited", Running: false, ExitCode: 137, Pid: 0,
      OOMKilled: true, Error: "", StartedAt: "2026-10-12T00:00:00Z", FinishedAt: "2026-10-12T00:01:00Z" }));
    const recovered = createMeasurementDockerOwner(f.input);
    const archivedReceipt = JSON.parse(JSON.stringify(prepared, (_key, value) => value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))) : value));
    await recovered.recover(archivedReceipt);
    const terminal = await recovered.terminalReceipt();
    assert.equal(terminal.containerExitCode, 137);
    assert.equal(terminal.oomKilled, true);
    assert.equal(terminal.productionCoverageMs, 0);
    const calls = (await readFile(join(f.directory, "calls.ndjson"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(calls.filter(args => args[0] === "create").length, 1);
    assert.equal(calls.filter(args => args[0] === "start").length, 0);
    const attached = recovered.attachCommand();
    await assert.rejects(recovered.finish({ commandDigest: digest(JSON.stringify([attached.command, ...attached.args])), processId: 99,
      exitCode: 0, signal: null, stdoutDrained: true, stderrDrained: true, transportComplete: true, shutdownCompleteDigest: "f".repeat(64) }), error =>
      error instanceof MeasurementDockerError && error.reason === "terminal");
  } finally { await f.cleanup(); }
});


test("a hung Docker CLI and its owned descendants are bounded and drained without private error output", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.directory, "hang-command"), "1");
    const started = performance.now();
    await assert.rejects(createMeasurementDockerOwner(f.input).prepare(), error => error instanceof MeasurementDockerError
      && error.reason === "deadline" && error.message === "Measurement Docker operation refused");
    assert.ok(performance.now() - started < 5000);
    const pids: number[] = JSON.parse(await readFile(join(f.directory, "hanging-pids.json"), "utf8"));
    assert.equal(pids.length, 2);
    for (const pid of pids) assert.throws(() => process.kill(pid, 0), (error: NodeJS.ErrnoException) => error.code === "ESRCH");
  } finally { await f.cleanup(); }
});


test("oversized external output is refused before inspection or private data can escape", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.directory, "flood-command"), "1");
    await assert.rejects(createMeasurementDockerOwner(f.input).prepare(), error => error instanceof MeasurementDockerError
      && error.reason === "output-limit" && error.message === "Measurement Docker operation refused");
    const calls = await readFile(join(f.directory, "calls.ndjson"), "utf8");
    assert.equal(calls.includes('"create"'), false);
  } finally { await f.cleanup(); }
});

test('same offline stats decoder joins original raw receipt and conservative memory',async()=>{
 const {decodeMeasurementDockerStats}=await import('../../scripts/lib/ltm-soak-docker-owner.ts');
 const containerName=`airline-ltm-soak-${ownershipId}`;
 const raw=JSON.stringify({BlockIO:'0B / 0B',CPUPerc:'1.00%',Container:containerId,ID:containerId,MemPerc:'12.5%',MemUsage:'64MiB / 512MiB',Name:containerName,NetIO:'0B / 0B',PIDs:'2'})+'\n';
 const result=decodeMeasurementDockerStats(raw,containerId,containerName,536870912);
 assert.equal(result.rawDigest,digest(raw));assert.equal(result.memory.basis,'docker-cli-cache-subtracted-rounded');assert.ok(result.memory.lowerBytes<67108864);assert.ok(result.memory.upperBytes>67108864);assert.equal(result.productionCoverageMs,0);
 assert.throws(()=>decodeMeasurementDockerStats(raw,'c'.repeat(64),containerName,536870912));
 assert.throws(()=>decodeMeasurementDockerStats(raw,containerId,containerName,1073741824));
 assert.throws(()=>decodeMeasurementDockerStats(raw+'private bytes',containerId,containerName,536870912));
});

test('prepared-input assertion reuses CLI pin and refuses changed private environment',async()=>{
 const f=await fixture();try{
  const owner=createMeasurementDockerOwner(f.input);await owner.prepare();
  await owner.assertPreparedInputs();
  await writeFile(f.input.envFile,`OPS_RUNTIME_TELEMETRY=1\nOPS_AUTH_SECRET=CHANGED_PRIVATE_VALUE\n`,{mode:0o600});
  await assert.rejects(()=>owner.assertPreparedInputs(),error=>error instanceof MeasurementDockerError&&error.reason==='private-input');
 }finally{await f.cleanup();}
});
test('immutable container authority accepts mount order alone and refuses changed or duplicate destinations',async()=>{
 const {measurementDockerImmutableDigest}=await import('../../scripts/lib/ltm-soak-docker-owner.ts');
 const actual={Id:containerId,Name:'/owned',Image:imageId,Config:{Env:['SECRET=PRIVATE_FIXTURE']},HostConfig:{Memory:2147483648},Mounts:[{Type:'volume',Destination:'/data',RW:true,Name:'owned-volume'},{Type:'bind',Destination:'/configuration',RW:false,Source:'/owned/config'}]};
 assert.equal(measurementDockerImmutableDigest(actual),measurementDockerImmutableDigest({...actual,Mounts:[...actual.Mounts].reverse()}));
 assert.notEqual(measurementDockerImmutableDigest(actual),measurementDockerImmutableDigest({...actual,Mounts:actual.Mounts.map(m=>({...m,RW:true}))}));
 assert.throws(()=>measurementDockerImmutableDigest({...actual,Mounts:[actual.Mounts[0],actual.Mounts[0]]}));
});
test('unsupported daemon OOM override false and null are the same enabled killer; true refuses',async()=>{
 const {measurementDockerImmutableDigest}=await import('../../scripts/lib/ltm-soak-docker-owner.ts');
 const actual={Id:containerId,Name:'/owned',Image:imageId,Config:{Env:[]},HostConfig:{Memory:2147483648,OomKillDisable:false},Mounts:[]};
 assert.equal(measurementDockerImmutableDigest(actual),measurementDockerImmutableDigest({...actual,HostConfig:{...actual.HostConfig,OomKillDisable:null}}));
 assert.throws(()=>measurementDockerImmutableDigest({...actual,HostConfig:{...actual.HostConfig,OomKillDisable:true}}));
});

test('terminal inspection digest preserves all facts while admitting only mount order',async()=>{
 const {measurementDockerTerminalDigest}=await import('../../scripts/lib/ltm-soak-docker-owner.ts');
 const value={Id:containerId,Name:'/owned',Image:imageId,State:{Status:'exited',ExitCode:0,Pid:0,OOMKilled:false},Config:{Env:['SECRET=PRIVATE_FIXTURE']},HostConfig:{Memory:2147483648},Mounts:[{Destination:'/data',RW:true},{Destination:'/configuration',RW:false}],NetworkSettings:{Ports:{}}};
 assert.equal(measurementDockerTerminalDigest(value),measurementDockerTerminalDigest({...value,Mounts:[...value.Mounts].reverse()}));
 assert.notEqual(measurementDockerTerminalDigest(value),measurementDockerTerminalDigest({...value,State:{...value.State,ExitCode:1}}));
 assert.notEqual(measurementDockerTerminalDigest(value),measurementDockerTerminalDigest({...value,Config:{Env:['SECRET=CHANGED']}}));
 assert.throws(()=>measurementDockerTerminalDigest({...value,Mounts:[value.Mounts[0],value.Mounts[0]]}));
});

// Docker CLI v24.0.2 uses Go %.3g for BlockIO/NetIO. Near the SI
// unit boundary it emits 1e+03MB before selecting GB. This is a supported
// original formatter line, not a substitute for the lost pilot refusal.
test('supported Docker significant-digit boundary remains bounded in live and offline stats',async()=>{
 const {decodeMeasurementDockerStats}=await import('../../scripts/lib/ltm-soak-docker-owner.ts');
 const name='controlled-stats-format';
 const fields={BlockIO:'0B / 1e+03MB',CPUPerc:'32.94%',Container:containerId,ID:containerId,MemPerc:'11.66%',MemUsage:'238.7MiB / 2GiB',Name:name,NetIO:'3.97kB / 6.64kB',PIDs:'11'};
 const raw=JSON.stringify(fields)+'\n';
 const decoded=decodeMeasurementDockerStats(raw,containerId,name,2147483648);
 assert.equal(decoded.raw,raw);assert.equal(decoded.rawDigest,digest(raw));
 assert.ok(decoded.blockIO[1].lowerBytes<=999500000);assert.ok(decoded.blockIO[1].upperBytes>=999999999);
 assert.ok(decoded.blockIO[1].upperBytes<=1005000000);
 for(const invalid of ['1e+99MB','1e+03SECRET','-1e+03MB','NaNMB','InfinityMB','1e3MB','1e+003MB']){
  assert.throws(()=>decodeMeasurementDockerStats(JSON.stringify({...fields,BlockIO:'0B / '+invalid})+'\n',containerId,name,2147483648),MeasurementDockerError);
 }
});

test('stats refusal identifies finite boundary and field without retaining rejected output',async()=>{
 const {decodeMeasurementDockerStats}=await import('../../scripts/lib/ltm-soak-docker-owner.ts');
 const {createLtmSoakFailureBoundary}=await import('../../scripts/measure-ltm-soak.ts');
 const name='safe-refusal';const raw=JSON.stringify({BlockIO:'0B / SECRET_INVALID_BYTES',CPUPerc:'0.00%',Container:containerId,ID:containerId,MemPerc:'0.00%',MemUsage:'1MiB / 2GiB',Name:name,NetIO:'0B / 0B',PIDs:'1'})+'\n';
 const boundary=createLtmSoakFailureBoundary();
 await assert.rejects(boundary.run('docker-stats',async()=>decodeMeasurementDockerStats(raw,containerId,name,2147483648)),MeasurementDockerError);
 const witness=boundary.witness({sampleCount:1,sourceFailed:false,gracefulPause:false});
 assert.deepEqual(witness?.statsFailure,{boundary:'decoder',field:'block-io',rawBytes:Buffer.byteLength(raw),rawDigest:digest(raw)});
 assert.equal(JSON.stringify(witness).includes('SECRET_INVALID_BYTES'),false);
 const f=await fixture();try{const owner=createMeasurementDockerOwner(f.input);await owner.prepare();await assert.rejects(owner.observeStats(),error=>error instanceof MeasurementDockerError&&error.statsFailure?.boundary==='running-state');await writeFile(join(f.directory,'state.json'),JSON.stringify({Status:'running',Running:true,ExitCode:0,Pid:431,OOMKilled:false,Error:''}));await writeFile(join(f.directory,'invalid-stats-utf8'),'');await assert.rejects(owner.observeStats(),error=>error instanceof MeasurementDockerError&&JSON.stringify(error.statsFailure)===JSON.stringify({boundary:'utf8'}));}finally{await f.cleanup();}
});

test('publication projects mutated Docker diagnostics and never evaluates diagnostic getters',async()=>{
 const {createLtmSoakFailureBoundary}=await import('../../scripts/measure-ltm-soak.ts');
 for(const properties of [{value:Object.assign({boundary:'decoder',field:'block-io',rawBytes:1,rawDigest:'a'.repeat(64)},{privateValue:'SECRET',version:999})},{get(){throw Error('SECRET_GETTER');}}]){
  const error=new MeasurementDockerError('stats');Object.defineProperty(error,'statsFailure',properties);
  const boundary=createLtmSoakFailureBoundary();boundary.capture(error,'docker-stats');const witness=boundary.witness({sampleCount:1,sourceFailed:false,gracefulPause:false});
  assert.equal(JSON.stringify(witness).includes('SECRET'),false);assert.equal(JSON.stringify(witness).includes('999'),false);
  if('value' in properties)assert.deepEqual(witness?.statsFailure,{boundary:'decoder',field:'block-io',rawBytes:1,rawDigest:'a'.repeat(64)});else assert.equal(witness?.statsFailure,undefined);
 }
});


test('expected owned stop crossing an in-flight stats response ends observation without accepting zero PIDs',async()=>{
 const {createLtmSoakNativeSampler}=await import('../../scripts/measure-ltm-soak.ts');
 const f=await fixture();let pending:Promise<unknown>|undefined;
 try{
  const owner=createMeasurementDockerOwner(f.input);await owner.prepare();
  await writeFile(join(f.directory,'state.json'),JSON.stringify({Status:'running',Running:true,ExitCode:0,Pid:431,OOMKilled:false,Error:''}));
  await writeFile(join(f.directory,'stats.json'),JSON.stringify({BlockIO:'0B / 0B',CPUPerc:'0.00%',Container:containerId,ID:containerId,MemPerc:'0.00%',MemUsage:'0B / 0B',Name:`airline-ltm-soak-${ownershipId}-service`,NetIO:'0B / 0B',PIDs:'0'}));
  await writeFile(join(f.directory,'defer-stats'),'1');
  const id='a0000000-0000-4000-8000-000000000001',hash='f'.repeat(64),frame={};
  const sampler=createLtmSoakNativeSampler({processInstanceId:id,current:()=>frame,sourceFailed:()=>false});
  let acceptedSamples=0;
  const observed=sampler.observe(async()=>{const stats=await owner.observeStats();await sampler.wait(new AbortController().signal);acceptedSamples++;return stats;});
  // Attach the rejection handler before releasing the external fixture barrier.
  pending=observed.then(value=>({value}),error=>({error}));
  const deadline=performance.now()+2000;
  for(;;){try{await readFile(join(f.directory,'stats-entered'));break;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}assert.ok(performance.now()<deadline,'External stats fixture entered within its finite budget');await new Promise(resolve=>setTimeout(resolve,5));}
  const terminal=await owner.stop();assert.equal(terminal.containerExitCode,0);assert.equal(terminal.oomKilled,false);
  sampler.stopAfterTerminal({sourceProcessInstanceId:id,shutdownCompleteDigest:hash,transport:{capture:{status:'captured'},exitCode:0,signal:null,stdoutDrained:true,stderrDrained:true,transportComplete:true,commandDigest:hash,processId:99},terminal:{...terminal,transportComplete:true,commandDigest:hash,transportProcessId:99,shutdownCompleteDigest:hash}},true);
  await writeFile(join(f.directory,'release-stats'),'1');
  const result=await pending;
  assert.equal(acceptedSamples,0,'Stopped-boundary stats never become an admitted resource sample');
  assert.deepEqual(result,{value:undefined},'A matching admitted expected terminal ends the pending observation without admitting zero PIDs');
 }finally{await writeFile(join(f.directory,'release-stats'),'1');if(pending)await pending;await f.cleanup();}
});


test('stopped stats require the exact native zero row and matching successful owned inspection',async t=>{
 const {decodeMeasurementDockerStats,measurementStoppedStats}=await import('../../scripts/lib/ltm-soak-docker-owner.ts');
 const zero={BlockIO:'0B / 0B',CPUPerc:'0.00%',Container:containerId,ID:containerId,MemPerc:'0.00%',MemUsage:'0B / 0B',Name:`airline-ltm-soak-${ownershipId}-service`,NetIO:'0B / 0B',PIDs:'0'};
 assert.throws(()=>decodeMeasurementDockerStats(JSON.stringify(zero)+'\n',containerId,zero.Name,2147483648),MeasurementDockerError);
 for(const [label,change,state]of [
  ['live-zero',{},'running'],['noncanonical-pids',{PIDs:'00'},'exited'],['wrong-identity',{ID:'c'.repeat(64)},'exited'],['wrong-memory',{MemUsage:'0B / 2GiB'},'exited'],['wrong-io',{BlockIO:'1B / 0B'},'exited'],['extra-field',{extra:'0'},'exited'],['nonzero-exit',{},'failed'],['oom',{},'oom'],
 ] as const)await t.test(label,async()=>{
  const f=await fixture();try{const owner=createMeasurementDockerOwner(f.input);await owner.prepare();
   await writeFile(join(f.directory,'state.json'),JSON.stringify({Status:'running',Running:true,ExitCode:0,Pid:431,OOMKilled:false,Error:''}));
   await writeFile(join(f.directory,'stats.json'),JSON.stringify({...zero,...change}));await writeFile(join(f.directory,'defer-stats'),'1');
   const pending=owner.observeStats().then(value=>({value}),error=>({error}));const deadline=performance.now()+2000;
   for(;;){try{await readFile(join(f.directory,'stats-entered'));break;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}assert.ok(performance.now()<deadline);await new Promise(resolve=>setTimeout(resolve,5));}
   if(state!=='running'){await owner.stop();if(state==='failed'||state==='oom'){const saved=JSON.parse(await readFile(join(f.directory,'state.json'),'utf8'));saved.ExitCode=state==='failed'?1:0;saved.OOMKilled=state==='oom';await writeFile(join(f.directory,'state.json'),JSON.stringify(saved));}}
   await writeFile(join(f.directory,'release-stats'),'1');const result=await pending;assert.ok('error' in result);assert.equal(measurementStoppedStats(result.error),undefined,'Invalid live or malformed stats never gain stopped provenance');
  }finally{await f.cleanup();}
 });
});

test('owned stopped observation waits for matching Source admission and preserves abort failure and deadline',async()=>{
 const {createLtmSoakNativeSampler}=await import('../../scripts/measure-ltm-soak.ts');
 const {measurementStoppedStats}=await import('../../scripts/lib/ltm-soak-docker-owner.ts');
 const f=await fixture();try{
  const owner=createMeasurementDockerOwner(f.input);await owner.prepare();await writeFile(join(f.directory,'state.json'),JSON.stringify({Status:'running',Running:true,ExitCode:0,Pid:431,OOMKilled:false,Error:''}));const terminal=await owner.stop();
  const stopped=await owner.observeStats().catch(error=>error);assert.ok(measurementStoppedStats(stopped));
  const id='a0000000-0000-4000-8000-000000000001',hash='f'.repeat(64),frame={};
  const sourceTerminal={sourceProcessInstanceId:id,shutdownCompleteDigest:hash,transport:{capture:{status:'captured'},exitCode:0,signal:null,stdoutDrained:true,stderrDrained:true,transportComplete:true,commandDigest:hash,processId:99},terminal:{...terminal,transportComplete:true,commandDigest:hash,transportProcessId:99,shutdownCompleteDigest:hash}};
  const make=(sourceFailed=()=>false)=>createLtmSoakNativeSampler({processInstanceId:id,current:()=>frame,sourceFailed});
  const pendingSampler=make(),pending=pendingSampler.observe(async()=>{throw stopped;});await Promise.resolve();pendingSampler.stopAfterTerminal(sourceTerminal,true);assert.equal(await pending,undefined);
  const foreign=make();foreign.stopAfterTerminal({...sourceTerminal,terminal:{...sourceTerminal.terminal,containerId:'c'.repeat(64)}},true);await assert.rejects(foreign.observe(async()=>{throw stopped;}),/Soak controller refused/);
  const failed=make(()=>true);failed.stopAfterTerminal(sourceTerminal,true);await assert.rejects(failed.observe(async()=>{throw stopped;}),/Soak controller refused/);
  const abort=new AbortController(),aborted=make(),cancelled=assert.rejects(aborted.observe(async()=>{throw stopped;},abort.signal),/Soak controller refused/);abort.abort();await cancelled;
  const late=make();await assert.rejects(late.observe(async()=>{throw stopped;}),/Soak controller refused/);
  const forged=make();forged.stopAfterTerminal(sourceTerminal,true);const error=new MeasurementDockerError('stats',{boundary:'decoder',field:'pids'});await assert.rejects(forged.observe(async()=>{throw error;}),value=>value===error);
 }finally{await f.cleanup();}
});
