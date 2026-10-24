import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, realpath, open, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { hashStaffPassword } from '../apps/service/src/auth.ts';
import { evidenceStore } from './lib/acceptance-store.mjs';
import { pathToFileURL } from 'node:url';
import {createQualifiedNativeJournal,QUALIFIED_INSPECT_FORMATS} from './lib/ltm-qualified-native-journal.mjs';

/** Isolated by default. Reserved-supervisor mode delegates descendant lifetime
 * to an external unreaped session/group owner, not this direct-child receipt. */
export function runOwnedProcess(executable, argv, { cwd = process.cwd(), input, timeout = 30000, stream = false,
  signal, killGraceMs = 1000, maxOutputBytes = 8 * 1024 * 1024 } = {}, processOwnership = 'isolated', nativeObservation) {
  if (processOwnership !== 'isolated' && processOwnership !== 'reserved-supervisor' || processOwnership === 'reserved-supervisor' && process.platform === 'win32') throw Error('Owned process policy refused.');
  signal?.throwIfAborted();
  const observe = event => {
    try { nativeObservation?.observe(event); }
    catch { try { nativeObservation?.refuse('observer-callback'); } catch {} }
  };
  observe({kind:'attempt',executable,argv:[...argv]});
  return new Promise((resolveCommand, reject) => {
    const isolated = process.platform !== 'win32' && processOwnership === 'isolated';
    let child;
    try { child = spawn(executable, argv, { cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: isolated }); }
    catch (error) { observe({kind:'spawn-error',code:typeof error.code==='string'?error.code:null});throw error; }
    observe({kind:'spawn',processId:child.pid??null});
    let stdout = '', stderr = '', outputBytes = 0, outputExceeded = false, timedOut = false, aborted = false;
    let escalation, drainDeadline, stopping = false, settled = false, closing = false;
    let exited = false, stdoutEnded = false, stderrEnded = false, signalError;
    // Exact isolated group projection. Failure, truncation, malformed output and
    // a recycled original leader never establish absence.
    function groupMembers() {
      if (!isolated) return [];
      const result = spawnSync('/bin/ps', ['-o', 'pid=,ppid=,pgid=', '-g', String(child.pid)],
        { encoding: 'utf8', timeout: 1000, maxBuffer: 65536 });
      if (result.error || result.signal || ![0, 1].includes(result.status) || result.stderr.trim()) throw Error('Owned process group evidence unavailable.');
      const lines = result.stdout.trim() ? result.stdout.trim().split('\n') : [];
      if (lines.length > 1024 || (result.status === 1 && lines.length)) throw Error('Owned process group evidence invalid.');
      return lines.map(line => {
        if (!/^\s*\d+\s+\d+\s+\d+\s*$/.test(line)) throw Error('Owned process group evidence invalid.');
        const [pid, parent, group] = line.trim().split(/\s+/).map(Number);
        if (![pid, parent, group].every(Number.isSafeInteger) || pid < 1 || parent < 0 || group !== child.pid
          || exited && pid === child.pid) throw Error('Owned process group identity changed.');
        return pid;
      });
    }
    function killOwned(value) {
      if (!child.pid) return;
      try { if (isolated) process.kill(-child.pid, value); else child.kill(value); }
      catch (error) {
        if (error.code === 'ESRCH') return;
        // Some hosts deny signaling a group that has just disappeared. Original
        // wait + close + both EOFs and an independently empty group are required.
        if (error.code === 'EPERM' && exited && closing && stdoutEnded && stderrEnded) {
          try { if (groupMembers().length === 0) return; } catch {}
        }
        signalError = Error('Owned process group termination could not be verified.');
      }
    }
    function finish() {
      observe({kind:'policy',outputExceeded,timedOut,aborted});
      clearTimeout(timer); clearTimeout(escalation); clearTimeout(drainDeadline);
      signal?.removeEventListener('abort', onAbort);
    }
    function stop() {
      if (stopping || settled || closing) return; stopping = true;
      killOwned('SIGTERM');
      escalation = setTimeout(() => killOwned('SIGKILL'), killGraceMs);
      drainDeadline = setTimeout(() => {
        observe({kind:'destroy',channel:'stdout'});observe({kind:'destroy',channel:'stderr'});
        killOwned('SIGKILL'); child.stdout.destroy(); child.stderr.destroy();
        if (!settled && !closing) { settled = true; finish(); reject(Error('Owned command did not drain after process-group termination.')); }
      }, killGraceMs + 3000);
    }
    const onAbort = () => { aborted = true; stop(); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeout);
    signal?.addEventListener('abort', onAbort, { once: true });
    function collect(channel, bytes) {
      observe({kind:'chunk',channel,bytes});
      outputBytes += bytes.length;
      if (outputBytes > maxOutputBytes) { outputExceeded = true; stop(); return; }
      const text = bytes.toString();
      if (channel === 'stdout') stdout = (stdout + text).slice(-4 * 1024 * 1024);
      else stderr = (stderr + text).slice(-4 * 1024 * 1024);
      if (stream) process[channel].write(text);
    }
    child.stdout.on('data', bytes => collect('stdout', bytes));
    child.stderr.on('data', bytes => collect('stderr', bytes));
    child.stdout.on('end', () => { stdoutEnded = true;observe({kind:'end',channel:'stdout'}); });
    child.stderr.on('end', () => { stderrEnded = true;observe({kind:'end',channel:'stderr'}); });
    child.on('exit', (code,childSignal) => { exited = true;observe({kind:'exit',code,signal:childSignal}); });
    if(nativeObservation){child.stdout.on('error',error=>observe({kind:'stream-error',channel:'stdout',code:typeof error.code==='string'?error.code:null}));
    child.stderr.on('error',error=>observe({kind:'stream-error',channel:'stderr',code:typeof error.code==='string'?error.code:null}));}
    child.on('error', error => { observe({kind:'spawn-error',code:typeof error.code==='string'?error.code:null});if (!settled) { settled = true; killOwned('SIGKILL'); finish(); reject(Error('Owned command could not start.')); } });
    child.on('close', (code, childSignal) => {
      observe({kind:'close',code,signal:childSignal});
      if (settled || closing) return; closing = true; finish();
      // Close alone does not prove a helper with closed pipes has terminated.
      // Keep the Promise pending until the exact inherited group is empty.
      void (async () => {
        try {
          if (!exited || !stdoutEnded || !stderrEnded) throw Error('Owned command terminal evidence incomplete.');
          if (processOwnership === 'isolated') {
            killOwned('SIGKILL');
            const deadline = performance.now() + killGraceMs + 3000;
            while (groupMembers().length) {
              if (performance.now() >= deadline) throw Error('Owned process group did not drain.');
              await delay(10);
            }
          }
          if (signalError) throw signalError;
          settled = true;
          resolveCommand({ code: outputExceeded || timedOut || aborted ? -1 : code, signal: childSignal,
            stdout: stdout.trim(), stderr: stderr.trim(), timedOut, outputExceeded, aborted });
        } catch (error) { settled = true; reject(error); }
      })();
    });
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}

async function createdCID(path) {
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const before=await handle.stat();
    if(!before.isFile()||before.nlink!==1||before.uid!==process.getuid?.()||(before.mode&0o777)!==0o600||before.size<64||before.size>65)throw Error('Qualified CID file refused');
    const bytes=Buffer.alloc(65),read=await handle.read(bytes,0,65,0),after=await handle.stat();
    if(before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||read.bytesRead!==before.size)throw Error('Qualified CID file changed');
    const cid=bytes.subarray(0,read.bytesRead).toString('ascii').trim();if(!/^[a-f0-9]{64}$/.test(cid))throw Error('Qualified CID refused');return {cid,reference:{path,sha256:createHash('sha256').update(bytes.subarray(0,read.bytesRead)).digest('hex'),bytes:read.bytesRead}};
  }finally{await handle.close();}
}
/** Register a securely observed CID before surfacing any recorder refusal.
 * This has no spawn callback and cannot grant ownership from a name alone. */
export async function settleQualifiedCreation(tracked,registry,{result,error,observation},journal,cleanup=false){
 let identityError;
 if(tracked?.attempted){
  tracked.captureSequence=observation?.sequence??null;
  try{const discovered=await createdCID(tracked.cidFile);tracked.identityOutcome='present';tracked.cid=discovered.cid;tracked.cidFileReference=discovered.reference;registry.set(tracked.name,{...tracked});}
  catch{tracked.identityOutcome='missing-or-invalid';identityError=Error('Qualified container creation identity unknown');journal?.refuse('creation-identity-unknown');}
 }else if(tracked)tracked.identityOutcome='not-attempted';
 if(error)throw error;
 if(identityError)throw identityError;
 if(journal?.failed&&!cleanup)throw Error('Qualified native recording refused after CID registration');
 return result;
}

export function qualifiedNativeCapture(argv,options,{id,prefix,imageId,qualifiedContainers,qualifiedVolumes,configurationPath}){
  const empty={kind:'empty'},either=(a,b)=>({kind:'one-of',choices:[a,b]});
  const target=argv.at(-1),notFound={kind:'not-found',values:[`Error: No such object: ${target}`,`Error: No such container: ${target}`,`Error response from daemon: No such container: ${target}`,`Error response from daemon: No such volume: ${target}`,`Error: No such image: ${target}`,`Error response from daemon: No such image: ${target}`,`Error: No such volume: ${target}`]};
  let actual=[...argv],output=options.captureOutput;
  const projection=kind=>({kind:'projection',projection:kind,producerId:id,prefix,imageId,id:qualifiedContainers.get(target)?.cid??(/^[a-f0-9]{64}$/.test(String(target))?target:undefined),name:target,paths:configurationPath?[dirname(configurationPath)]:[],volumes:[...qualifiedVolumes]});
  if(argv[0]==='inspect'&&!argv.includes('--format')){actual=['inspect','--format',QUALIFIED_INSPECT_FORMATS['container-v1'],...argv.slice(1)];output=projection('container-v1');output.projection='container-v1';}
  else if(argv[0]==='volume'&&argv[1]==='inspect'){actual=['volume','inspect','--format',QUALIFIED_INSPECT_FORMATS['volume-v1'],...argv.slice(2)];output=projection('volume-v1');output.projection='volume-v1';}
  else if(argv[0]==='image'&&argv[1]==='inspect'&&!argv.includes('--format')){actual=['image','inspect','--format',QUALIFIED_INSPECT_FORMATS['image-v1'],...argv.slice(2)];output=projection('image-v1');output.projection='image-v1';}
  if(!output){
   if(['build','logs'].includes(argv[0]))output={kind:'digest-only',stderr:{kind:'digest-only'}};
   else if(argv[0]==='image'&&argv[1]==='inspect')output={kind:'image-id'};
   else if(argv[0]==='inspect'&&argv.includes('--format'))output={kind:'tokens',values:argv.includes('{{.State.Status}}')?['created']:argv.includes('{{.Image}}')?[imageId]:['0']};
   else if(argv[0]==='create')output={kind:'container-id'};
   else if(argv[0]==='volume'&&['create','rm'].includes(argv[1]))output={kind:'tokens',values:[target]};
   else if(['start','stop','kill','rm'].includes(argv[0]))output={kind:'tokens',values:[...qualifiedContainers.values()].flatMap(row=>[row.cid,row.name])};
   else if(argv[0]==='image'&&argv[1]==='rm')output={kind:'digest-only'};
   else if(argv[0]==='exec'&&argv.includes('scripts/backup.ts'))output={kind:'tokens',values:[`Database-consistent backup saved to ${target}`]};
   else if(argv[0]==='exec'&&argv.includes('du'))output={kind:'number',suffix:'/data'};
   else if(argv[0]==='exec'&&argv.includes('id'))output={kind:'number'};
   else if(argv[0]==='exec'&&argv.includes('-e'))output={kind:'empty',stderr:either(empty,{kind:'tokens',values:['ENOENT','EACCES','SyntaxError']})};
   else if(argv[0]==='run'&&String(argv[argv.indexOf('--name')+1]).endsWith('-second-writer'))output={kind:'empty',stderr:{kind:'writer-service-refusal'}};
   else if(argv[0]==='run'&&String(argv[argv.indexOf('--name')+1]).endsWith('-context'))output={kind:'empty',stderr:either(empty,{kind:'tokens',values:['Stale generated catalog entered the image context','Unrelated local draft entered the image context','Fresh image catalog was not built']})};
  }
  if(!output)return null;
  const inspected=argv[0]==='inspect'?'container':['image','volume'].includes(argv[0])&&argv[1]==='inspect'?argv[0]:null;
  if(inspected){
    if(typeof target!=='string'||!([...qualifiedContainers.values()].some(row=>row.cid===target)||target.startsWith(prefix))||!/^[A-Za-z0-9_.:-]+$/.test(target))return null;
    output={kind:'native-inspect',resource:inspected,target,success:output,projection:output.projection??null};
  }else output={...output,stderr:output.stderr??either(empty,notFound)};
  return {argv:actual,output};
}

// Public packaging, CLI and HTTP proof. It never opens an existing lab store or
// loads .env. Every Docker resource and secret belongs to this invocation.
export async function verifyUIPlatformContainer({ planPath = 'docs/agents/acceptance/ui-platform.json', receiptFile = '.scratch/ui-platform-first-slice/container/receipt.json', platformModules = false, verifyAdditional, portableScenario } = {}, qualification) {
const qualified = qualification !== undefined;
if (qualified && (qualification.processOwnership !== 'reserved-supervisor' || !qualification.dockerExecutable?.startsWith('/') || !qualification.dockerHost?.startsWith('unix:///') || !qualification.dockerConfig?.startsWith('/') || !portableScenario)) throw Error('Qualified portable policy refused');
const root = process.cwd();
const receiptPath = resolve(receiptFile);
const id = randomUUID();
const prefix = `airline-ui-platform-${id}`;
const imageTag = `${prefix}:current`;
const volume = `${prefix}-data`;
let serviceName = `${prefix}-service`;
const containers = new Set();
const qualifiedContainers = new Map();
const qualifiedCreationAttempts=[];
const qualifiedVolumes = new Set();
const volumes = new Set();
let activeVolume = volume;
const secrets = new Set();
const interrupted = new AbortController();
const deadline = setTimeout(() => interrupted.abort(Error('Container verification exceeded 20 minutes.')), 1200000);
let httpRequests = 0;
const store = evidenceStore(root);
const receipt = {
  version: 1, invocation: id, planPath, startedAt: new Date().toISOString(),
  result: 'running', source: {}, image: { tag: imageTag }, checks: [],
  cleanup: { result: 'pending', resources: [] },
};
let secretDirectory, contextProbe, environmentPath, configurationPath;
let failureProof;
let nativeJournal;
const nativeObservations=new WeakMap();
const knownActors=new Map();
let imageId, base, currentStep = 'setup', signal;
const onSignal = value => {
  signal ??= value;
  receipt.result = 'interrupted';
  receipt.failure = { step: currentStep, message: `Execution interrupted by ${signal}.`, signal };
  process.exitCode = signal === 'SIGINT' ? 130 : 143;
  interrupted.abort();
};
const onInt = () => onSignal('SIGINT');
const onTerm = () => onSignal('SIGTERM');
process.on('SIGINT', onInt);
process.on('SIGTERM', onTerm);

function safe(value) {
  let text = String(value);
  for (const secret of secrets) if (secret) text = text.replaceAll(secret, '[redacted]');
  return text.slice(0, 4000);
}
async function save() {
  await mkdir(dirname(receiptPath), { recursive: true, mode: 0o700 });
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
  await chmod(receiptPath, 0o600);
}
function passed(name, details = {}) {
  receipt.checks.push({ id: name, status: 'passed', ...details });
  console.info(`Passed: ${name}`);
}
function nativeCapture(argv,options){return qualifiedNativeCapture(argv,options,{id,prefix,imageId,qualifiedContainers,qualifiedVolumes,configurationPath});}

async function nativeCommand(argv, options = {}) {
  const {input,timeout=30000,stream=false,cleanup=false}=options;
  let observation,actualArgv=argv;
  if(qualified){
    if(!nativeJournal||nativeJournal.failed&&!cleanup)throw Error('Qualified native capture admission refused');
    const capture=nativeCapture(argv,options);if(!capture&&!cleanup){nativeJournal.refuse('unclassified-command');throw Error('Qualified native command class refused');}
    const cli=qualification.dockerExecutable,before=await lstat(cli);
    if(await realpath(cli)!==cli||!before.isFile()||![0,process.getuid?.()].includes(before.uid)||(before.mode&0o022)||before.size>64*1024*1024)throw Error('Qualified CLI identity refused');
    const digest=createHash('sha256').update(await readFile(cli)).digest('hex'),after=await lstat(cli);
    if(digest!==qualification.dockerDigest||before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)throw Error('Qualified CLI changed');
    actualArgv=capture?.argv??argv;
    observation=nativeJournal.begin({executable:cli,argv:['--host',qualification.dockerHost,'--config',qualification.dockerConfig,...actualArgv],stage:currentStep??'setup',cleanup,output:capture?.output??{kind:'digest-only',stderr:{kind:'digest-only'}}});
    if(!observation.admitted&&!cleanup)throw Error('Qualified native capture capacity refused');
  }
  if(options.creation)options.creation.attempted=true;
  try{
   const result=await runOwnedProcess(qualified?qualification.dockerExecutable:'docker',qualified?['--host',qualification.dockerHost,'--config',qualification.dockerConfig,...actualArgv]:actualArgv,{cwd:root,input,timeout,stream:qualified?false:stream,...(!cleanup?{signal:interrupted.signal}:{})},qualified?'reserved-supervisor':'isolated',observation?.admitted?observation:undefined);
   if(observation)nativeObservations.set(result,observation);
   observation?.complete();
   if(qualified&&nativeJournal.failed&&!cleanup&&!options.deferRecordingFailure)throw Error('Qualified native recording refused');
   return result;
  }catch(error){if(observation&&error&&typeof error==='object')nativeObservations.set(error,observation);observation?.complete();throw error;}
}


async function command(argv, options = {}) {
  let tracked, actualArgv = argv;
  if (qualified && ['run', 'create'].includes(argv[0])) {
    const nameIndex=argv.indexOf('--name'), name=argv[nameIndex+1];
    if(nameIndex<0 || typeof name!=='string' || !name.startsWith(prefix) || qualifiedContainers.has(name)) throw Error('Qualified container creation refused');
    const cidFile=join(dirname(receiptPath),`owned-${randomUUID()}.cid`);
    actualArgv=[argv[0],'--cidfile',cidFile,'--label',`airline-ops-lab.qualification=${id}`,...argv.slice(1)];
    tracked={name,cidFile,autoRemove:argv.includes('--rm'),commandDigest:createHash('sha256').update(JSON.stringify(actualArgv)).digest('hex'),attempted:false};qualifiedCreationAttempts.push(tracked);
  }
  if(qualified && argv[0]==='volume' && argv[1]==='create') {
    const name=argv.at(-1), collision=await nativeCommand(['volume','inspect',name],options);
    if(collision.code===0 || !/no such volume/i.test(collision.stderr)) throw Error('Qualified volume collision or unknown ownership');
    actualArgv=['volume','create','--label',`airline-ops-lab.qualification=${id}`,name];
  }
  let removedOwned=[];
  if(qualified && !tracked && !['build','volume','image'].includes(argv[0])) {
    actualArgv=actualArgv.map(value=>{for(const [name,owned]of qualifiedContainers){if(value===name)return owned.cid;if(typeof value==='string'&&value.startsWith(name+':'))return owned.cid+value.slice(name.length);}return value;});
    if(argv[0]==='rm'&&!options.cleanup){
      for(const target of actualArgv.slice(1).filter(value=>!value.startsWith('-'))){
        const owned=[...qualifiedContainers.values()].find(value=>value.cid===target);if(!owned)throw Error('Qualified removal has no creation identity');
        const inspected=await nativeCommand(['inspect',owned.cid],options),rows=JSON.parse(inspected.stdout);
        if(inspected.code!==0||rows.length!==1||rows[0].Id!==owned.cid||rows[0].Name!=='/'+owned.name||rows[0].Image!==imageId||rows[0].Config?.Labels?.['airline-ops-lab.qualification']!==id)throw Error('Qualified removal identity refused');
        removedOwned.push(owned);
      }
    }
  }
  let result,primary;
  try {result=await nativeCommand(actualArgv,{...options,creation:tracked,deferRecordingFailure:true});}
  catch(error){primary=error;}
  // This finally-style boundary registers a positive CID even when the native
  // owner or recorder failed. Never throw capture failure before discovery.
  const observed=nativeObservations.get(result??primary);
  if(result?.code===0)for(const owned of removedOwned)owned.removedExplicit=true;
  if(qualified&&argv[0]==='volume'&&argv[1]==='create'&&result?.code===0)qualifiedVolumes.add(argv.at(-1));
  return settleQualifiedCreation(tracked,qualifiedContainers,{result,error:primary,observation:observed},qualified?nativeJournal:null,options.cleanup===true);
}
async function docker(argv, options) {
  const result = await command(argv, options);
  if (result.code !== 0 || result.signal) {
    throw new Error(`Docker command failed during ${currentStep}: ${safe(result.stderr || result.stdout || result.signal)}`);
  }
  return result.stdout;
}
async function unusedPort() {
  const socket = createServer();
  await new Promise((resolvePort, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolvePort); });
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  await new Promise((resolvePort, reject) => socket.close(error => error ? reject(error) : resolvePort()));
  return port;
}
const mounts = () => ['--env-file', environmentPath, '-v', `${activeVolume}:/data`, '--mount', `type=bind,source=${dirname(configurationPath)},target=/configuration,readonly`];
async function configure(enabled) {
  const next = `${configurationPath}.next`;
  await writeFile(next, JSON.stringify({ ...(platformModules ? { workspaceAdmin: { available: true, enabled: true }, home: { available: true, enabled: true }, passengerDesk: { available: true, enabled: true }, gate: { available: true, enabled: true }, lab: { available: true, enabled: true } } : {}), stationBoard: { available: true, enabled } }), { mode: 0o644 });
  await rename(next, configurationPath);
  if (containers.has(serviceName)) {
    // Docker Desktop can publish host file replacements asynchronously. Observe
    // the non-root container's actual file before testing fresh HTTP policy.
    for (let attempt = 0; attempt < 50; attempt++) {
      const visible = await command(['exec', serviceName, 'node', '-e',
        'try { const config=JSON.parse(require("node:fs").readFileSync("/configuration/platform.json","utf8")); process.exit(config.stationBoard.enabled===JSON.parse(process.argv[1])?0:1) } catch(error) { console.error(error.code??error.name); process.exit(1) }', JSON.stringify(enabled)]);
      if (visible.code === 0) return;
      if (attempt === 49) throw new Error(`Mounted configuration replacement did not become readable: ${safe(visible.stderr)}`);
      await delay(100, undefined, { signal: interrupted.signal });
    }
  }
}
async function identity(action, extra = [], input, username = 'station.reader') {
  const name = `${prefix}-cli-${containers.size}`;
  containers.add(name);
  return command(['run', '--rm', '-i', '--name', name, ...mounts(), imageId,
    'node', '--import', 'tsx', 'scripts/product-identity.ts', action, '--username', username, ...extra], {
    input: input === undefined ? undefined : JSON.stringify(input),...(qualified?{captureOutput:{kind:'empty',stderr:{kind:'writer-cli-refusal'}}}:{}),
  });
}
async function offline(action, extra = [], input) {
  const result = await identity(action, extra, input);
  assert.equal(result.code, 0, `Offline ${action} must succeed: ${safe(result.stderr)}`);
  return JSON.parse(result.stdout);
}
async function ready() {
  for (let attempt = 0; attempt < 150; attempt++) {
    interrupted.signal.throwIfAborted();
    try {
      const response = await fetch(base + '/health/ready', { signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(1500)]) });
      if (response.ok) return;
    } catch { interrupted.signal.throwIfAborted(); }
    await delay(100, undefined, { signal: interrupted.signal });
  }
  throw new Error('Disposable container did not become ready.');
}
async function start() { await docker(['start', serviceName]); await ready(); }
async function stop() {
  await docker(['stop', '--time', '10', serviceName]);
  assert.equal(await docker(['inspect', '--format', '{{.State.ExitCode}}', serviceName]), '0', 'Graceful service exit must succeed.');
}
class Client {
  cookie = '';
  csrf = '';
  loginRequests = 0;
  async request(path, body, method) {
    const requestStarted = performance.now();
    httpRequests++;
    if (portableScenario) { receipt.requestInFlight = { path, method: method ?? (body === undefined ? 'GET' : 'POST'), startedAt: new Date().toISOString() }; }
    assert.ok(!portableScenario || httpRequests <= 1000, 'Portable functional request budget exceeded.');
    const response = await fetch(base + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { Origin: base, Cookie: this.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(portableScenario ? 15000 : 5000)]),
    });
    const reader = response.body.getReader(), chunks = []; let bytes = 0;
    try {
      for (;;) {
        const part = await reader.read(); if (part.done) break;
        bytes += part.value.byteLength;
        assert.ok(bytes <= 16 * 1024 * 1024, 'HTTP response exceeds the parser bound.');
        chunks.push(Buffer.from(part.value));
      }
    } finally { await reader.cancel(); reader.releaseLock(); }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (portableScenario) {
      receipt.http ??= [];
      delete receipt.requestInFlight;
      receipt.http.push({ durationMs: Math.round(performance.now() - requestStarted), callerBudgetMs: portableScenario ? 15000 : 5000, ...(response.status === 429 ? { retryAfter: response.headers.get('retry-after') } : {}), path, method: method ?? (body === undefined ? 'GET' : 'POST'), status: response.status, responseSha256: createHash('sha256').update(raw).digest('hex'), ...(response.status >= 400 ? { body: JSON.parse(raw) } : {}) });
    }
    const jar = new Map(this.cookie.split('; ').filter(Boolean).map(pair => [pair.split('=')[0], pair]));
    for (const value of response.headers.getSetCookie()) {
      const pair = value.split(';')[0];
      jar.set(pair.split('=')[0], pair);
      secrets.add(pair); secrets.add(pair.slice(pair.indexOf('=') + 1));
    }
    this.cookie = [...jar.values()].join('; ');
    return { status: response.status, body: JSON.parse(raw), retryAfter: response.headers.get('retry-after') };
  }
  async journal(path, throughSequence) {
    httpRequests++; assert.ok(httpRequests <= 1000);
    const closed = new AbortController();
    const response = await fetch(base + path, { headers: { Origin: base, Cookie: this.cookie },
      signal: AbortSignal.any([interrupted.signal, closed.signal, AbortSignal.timeout(15000)]) });
    assert.equal(response.status, 200); assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = response.body.getReader(), decoder = new TextDecoder(), frames = [];
    let text = '', bytes = 0;
    try {
      for (;;) {
        const part = await reader.read(); assert.equal(part.done, false, 'Recovery stream ended before its checkpoint.');
        bytes += part.value.byteLength; assert.ok(bytes <= 8 * 1024 * 1024);
        text += decoder.decode(part.value, { stream: true });
        let end;
        while ((end = text.indexOf('\n\n')) >= 0) {
          const raw = text.slice(0, end); text = text.slice(end + 2);
          const data = raw.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n');
          if (!data) continue;
          const frame = { event: raw.split('\n').find(line => line.startsWith('event: '))?.slice(7), data: JSON.parse(data) };
          frames.push(frame); assert.ok(frames.length <= 256);
          assert.notEqual(frame.event, 'resync.required', 'Recovery journal must remain replayable.');
          if (frame.event === 'transaction' && frame.data.sequence >= throughSequence) return frames;
        }
      }
    } finally { await reader.cancel().catch(() => {}); closed.abort(); reader.releaseLock(); }
  }
  async login(password, username = 'station.reader') {
    this.loginRequests++;
    let response = await this.request('/api/auth/sign-in/username', { username, password });
    if (portableScenario && response.status === 429) {
      assert.match(response.retryAfter ?? '', /^[1-9]\d{0,2}$/);
      const seconds = Number(response.retryAfter); assert.ok(seconds <= 900);
      const cooldown = { username, status: response.status, retryAfter: response.retryAfter, body: response.body, startedAt: new Date().toISOString() };
      receipt.rateLimits ??= []; receipt.rateLimits.push(cooldown); await save();
      console.info(`Named portable login respects actual Retry-After: ${seconds} seconds.`);
      const until = performance.now() + seconds * 1000 + 1000;
      while (performance.now() < until) await delay(Math.min(30000, until - performance.now()), undefined, { signal: interrupted.signal });
      cooldown.finishedAt = new Date().toISOString();
      this.loginRequests++;
      response = await this.request('/api/auth/sign-in/username', { username, password });
      cooldown.retryStatus = response.status; await save();
    }
    assert.equal(response.status, 200, 'Named login must succeed.');
    assert.equal(response.body.success, true);
  }

}
async function document(path, expectedTitle) {
  const response = await fetch(base + path, { signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]) });
  assert.equal(response.status, 200, `${path} must serve its document.`);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  const html = await response.text();
  assert.ok(html.includes(expectedTitle), `${path} must serve the correct built entry.`);
  const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(match => match[1]);
  assert.ok(assets.some(asset => asset.endsWith('.js')) && assets.some(asset => asset.endsWith('.css')), 'Built JS and CSS must be referenced.');
  for (const asset of assets) {
    const reply = await fetch(new URL(asset, base), { signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]) });
    assert.equal(reply.status, 200, `Referenced asset ${asset} must load.`);
    const bytes = await reply.arrayBuffer();
    assert.ok(bytes.byteLength > 0);
    assert.doesNotMatch(reply.headers.get('content-type') ?? '', /text\/html/);
  }
  return assets;
}
async function session(client, account) {
  const value = await client.request('/api/v1/app/session');
  assert.equal(value.status, 200, 'Retained named cookie must remain current.');
  assert.equal(value.body.identity.actorId, account.actorId);
  assert.equal(value.body.identity.userId, account.userId);
  return value.body.identity;
}

try {
  await save();
  const { plan, planDigest } = await store.loadPlan(planPath);
  const before = await store.fingerprint(plan.sourceInputs);
  const requirements = await store.fingerprint(plan.requirementInputs);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  assert.equal(head.status, 0);
  receipt.source = { head: head.stdout.trim(), fingerprint: before.fingerprint, requirementFingerprint: requirements.fingerprint, planDigest };
  if(qualified)nativeJournal=createQualifiedNativeJournal({directory:join(dirname(receiptPath),'native-journal-'+id),producerId:id,context:{sourceFingerprint:before.fingerprint,requirementFingerprint:requirements.fingerprint,planDigest},profile:{executable:qualification.dockerExecutable,sha256:qualification.dockerDigest,dockerHost:qualification.dockerHost,dockerConfigPath:qualification.dockerConfig}});
  // An owned stale generated catalog proves Docker's context exclusion. The
  // source collector already excludes storybook-static directories.
  contextProbe = join(root, 'packages/ui', `.container-context-${id}`);
  await mkdir(join(contextProbe, 'storybook-static'), { recursive: true });
  await writeFile(join(contextProbe, 'storybook-static/context-marker.txt'), 'Stale synthetic catalog context marker\n');
  currentStep = 'build-current-image';
  console.info('Building one current-source image under a disposable UUID tag.');
  if(qualified){const collision=await command(['image','inspect',imageTag]);if(collision.code===0||!/No such (object|image)/i.test(collision.stderr))throw Error('Qualified image tag collision or unknown ownership');}
  await docker(['build', '--tag', imageTag, '.'], { timeout: 600000, stream: true });
  imageId = await docker(['image', 'inspect', '--format', '{{.Id}}', imageTag]);
  assert.match(imageId, /^sha256:[a-f0-9]{64}$/);
  receipt.image.id = imageId;
  assert.equal((await store.fingerprint(plan.sourceInputs)).fingerprint, before.fingerprint, 'Source changed during the image build.');
  assert.equal((await store.fingerprint(plan.requirementInputs)).fingerprint, requirements.fingerprint, 'Requirements changed during the image build.');
  passed('current-source-image', { imageId });

  currentStep = 'packaging-context';
  const auditName = `${prefix}-context`;
  containers.add(auditName);
  const marker = `/app/packages/ui/.container-context-${id}/storybook-static/context-marker.txt`;
  const audit = await command(['run', '--rm', '--name', auditName, imageId, 'node', '-e',
    'const fs=require("node:fs"); if(fs.existsSync(process.argv[1])){console.error("Stale generated catalog entered the image context");process.exit(1)} if(fs.existsSync("/app/docs/next-feature-priorities.md")){console.error("Unrelated local draft entered the image context");process.exit(1)} if(!fs.existsSync("/app/packages/ui/storybook-static/index.html")){console.error("Fresh image catalog was not built");process.exit(1)}', marker]);
  assert.equal(audit.code, 0, `Packaging context must exclude local artifacts: ${safe(audit.stderr)}`);
  passed('packaging-context', { staleCatalogExcluded: true, localDraftAbsent: true, freshCatalogBuilt: true });

  currentStep = 'disposable-configuration';
  secretDirectory = await realpath(await mkdtemp(join(tmpdir(), `${prefix}-`)));
  environmentPath = join(secretDirectory, 'container.env');
  const configurationDirectory = join(secretDirectory, 'configuration');
  await mkdir(configurationDirectory, { mode: 0o755 });
  configurationPath = join(configurationDirectory, 'platform.json');
  const port = await unusedPort(); base = `http://127.0.0.1:${port}`;
  receipt.origin = base;
  const password = randomBytes(24).toString('hex');
  const replacementPassword = randomBytes(24).toString('hex');
  const staffPassword = randomBytes(24).toString('hex');
  const authSecret = randomBytes(48).toString('hex');
  const staffHash = hashStaffPassword(staffPassword);
  for (const value of [password, replacementPassword, staffPassword, authSecret, staffHash]) secrets.add(value);
  await writeFile(environmentPath, [
    `OPS_ORIGIN=${base}`, 'OPS_PRODUCT_AUTH_ENABLED=true', `OPS_AUTH_SECRET=${authSecret}`,
    `OPS_STAFF_PASSWORD_HASH=${staffHash}`, 'OPS_DATABASE_PATH=/data/airline-ops.sqlite',
    'OPS_PRODUCT_PLATFORM_CONFIG_PATH=/configuration/platform.json',
  ].join('\n') + '\n', { mode: 0o600 });
  await configure(true);
  receipt.configuration = { sha256: createHash('sha256').update(await readFile(configurationPath)).digest('hex') };
  volumes.add(volume); await docker(['volume', 'create', volume]);
  if (portableScenario) {
    let proofBytes = 0;
    const privateProof = async (name, value) => {
      assert.match(name, /^[a-z0-9-]+$/);
      const path = join(dirname(receiptPath), `${id}-${name}.json`);
      const bytes = JSON.stringify(value, null, 2) + '\n';
      assert.ok(Buffer.byteLength(bytes) <= 16 * 1024 * 1024, 'Proof exceeds the artifact bound.');
      proofBytes += Buffer.byteLength(bytes);
      assert.ok(proofBytes <= 256 * 1024 * 1024, 'Proof collection exceeds the disk bound.');
      await writeFile(path, bytes, { mode: 0o600, flag: 'wx' });
      receipt.proofs ??= [];
      receipt.proofs.push({ name, path, sha256: createHash('sha256').update(bytes).digest('hex') });
      await save();
      return path;
    };
    failureProof = privateProof;
    let serviceRunning = false, servicePort = port;
    async function createService() {
      containers.add(serviceName);
      await docker(['create', '--name', serviceName, '--cpus', '2', '--memory', '2g', '-p', `127.0.0.1:${servicePort}:4318`, ...mounts(), imageId]);
    }
    async function portableStart() { await start(); serviceRunning = true; }
    async function portableStop() { await stop(); serviceRunning = false; }
    async function cli(script, args = [], input, extraMounts = []) {
      assert.equal(serviceRunning, false, 'Offline writer CLI requires the owned service stopped.');
      const name = `${prefix}-offline-${randomUUID()}`; containers.add(name);
      let captureOutput;
      if(qualified){
       if(script==='scripts/product-identity.ts'&&args[0]==='create')captureOutput={kind:'identity-create',username:args[2]};
       else if(script==='scripts/product-identity.ts'&&args[0]==='assign-operator')captureOutput={kind:'assign-operator',actorId:knownActors.get(args[2])};
       else if(script==='scripts/provision-ltm.ts')captureOutput={kind:args[0]==='plan'?'provision-plan':'provision-apply',manifest:{...input,digest:args[0]==='apply'?args[2]:undefined}};
       else if(script==='scripts/restore-ltm.ts')captureOutput={kind:'restore-marker',bindings:input.bindings};
      }
      const result=await command(['run', '--rm', '-i', '--name', name, '--cpus', '2', '--memory', '2g', ...mounts(), ...extraMounts,
        imageId, 'node', '--import', 'tsx', script, ...args], { input: input === undefined ? undefined : JSON.stringify(input),captureOutput });
      if(qualified&&script==='scripts/product-identity.ts'&&args[0]==='create'&&result.code===0){const account=JSON.parse(result.stdout);knownActors.set(account.username,account.actorId);}
      return result;
    }
    async function stoppedRestore(manifest) {
      assert.equal(serviceRunning, true, 'The supported backup must run online.');
      const backupPath = '/data/portable-backup.sqlite';
      await docker(['exec', serviceName, 'node', '--import', 'tsx', 'scripts/backup.ts', backupPath]);
      await portableStop(); await docker(['rm', serviceName]);
      const sourceVolume = activeVolume;
      const originalServiceName = serviceName, originalOrigin = base;
      const restoredDeploymentId = randomUUID();
      serviceName = `${prefix}-restored-service-${restoredDeploymentId}`;
      servicePort = await unusedPort(); base = `http://127.0.0.1:${servicePort}`;
      const originalEnvironment = await readFile(environmentPath, 'utf8');
      environmentPath = join(secretDirectory, 'restored-container.env');
      await writeFile(environmentPath, originalEnvironment.replace(/^OPS_ORIGIN=.*$/m, `OPS_ORIGIN=${base}`), { mode: 0o600 });
      activeVolume = `${prefix}-restored-${restoredDeploymentId}`;
      volumes.add(activeVolume); await docker(['volume', 'create', activeVolume]);
      const copyName = `${prefix}-backup-copy`; containers.add(copyName);
      const copied = JSON.parse(await docker(['run', '--rm', '--name', copyName, '--cpus', '2', '--memory', '2g', ...mounts(), '-v', `${sourceVolume}:/backup:ro`, imageId,
        'node', '-e', 'const fs=require("node:fs"),crypto=require("node:crypto");const hash=p=>crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");const source="/backup/portable-backup.sqlite",copy="/data/supported-backup.sqlite";const bytes=fs.statSync(source).size;if(bytes>512*1024*1024)throw Error("Owned backup exceeds disk bound");const sourceSha256=hash(source);fs.copyFileSync(source,copy,fs.constants.COPYFILE_EXCL);console.log(JSON.stringify({bytes,sourceSha256,copiedSha256:hash(copy),originalAfterSha256:hash(source)}))'],{captureOutput:{kind:'backup-copy'}}));
      assert.equal(copied.copiedSha256, copied.sourceSha256); assert.equal(copied.originalAfterSha256, copied.sourceSha256);
      // SQLite may need WAL sidecars even for a read-only connection. Its source
      // remains a byte-identical supported backup in a writable, owned clone dir.
      const marked = await cli('scripts/restore-ltm.ts', ['/data/supported-backup.sqlite', '/data/airline-ops.sqlite'], manifest);
      assert.equal(marked.code, 0, `Stopped restore marker failed: ${safe(marked.stderr)}`);
      const marker = JSON.parse(marked.stdout);
      await createService();
      assert.equal(await docker(['inspect', '--format', '{{.State.Status}}', serviceName]), 'created', 'No restored service starts before offline maintenance marking.');
      await privateProof('stopped-restore', { marker, backupCopy: copied, originalDeploymentId: id, restoredDeploymentId, originalServiceName, restoredServiceName: serviceName, originalOrigin, restoredOrigin: base, sourceVolume, restoredVolume: activeVolume,
        service: JSON.parse(await docker(['inspect', serviceName]))[0] });
      return marker;
    }
    receipt.portable = await portableScenario({ id, imageId, base, Client, cli, command, docker, createService,
      start: portableStart, stop: portableStop, stoppedRestore, privateProof, passed,
      protectSecret: value => secrets.add(value), signal: interrupted.signal,
      async killAndRestart() { await docker(['kill', '--signal', 'KILL', serviceName]); serviceRunning = false; await portableStart(); },
      async inspectService() {
        const dataKib = Number((await docker(['exec', serviceName, 'du', '-sk', '/data'])).split(/\s/)[0]);
        assert.ok(Number.isFinite(dataKib) && dataKib <= 512 * 1024, 'Owned functional data volume exceeds 512 MiB.');
        return { ...JSON.parse(await docker(['inspect', serviceName]))[0], functionalDataKib: dataKib };
      },
      async rejectOtherWriter(username) {
        assert.equal(serviceRunning, true);
        const offlineResult = await identity('disable', [], undefined, username);
        assert.notEqual(offlineResult.code, 0); assert.match(offlineResult.stderr, /Another authority process owns/);
        const name = `${prefix}-second-writer`; containers.add(name);
        const duplicate = await command(['run', '--rm', '--name', name, '--cpus', '2', '--memory', '2g', ...mounts(), imageId], { timeout: 10000 });
        assert.notEqual(duplicate.code, 0); assert.match(duplicate.stderr, /Another authority process owns/);
        return privateProof('writer-exclusion', { offlineExitCode: offlineResult.code, serviceExitCode: duplicate.code });
      },
    });
  } else {
  const account = await offline('create', [], { name: 'Container Station Reader', email: 'station.reader@example.invalid', password });
  receipt.identity = { userId: account.userId, actorId: account.actorId, username: account.username };
  if (platformModules) assert.equal((await offline('assign-operator')).actorId, account.actorId);
  containers.add(serviceName);
  await docker(['run', '-d', '--name', serviceName, '-p', `127.0.0.1:${port}:4318`, ...mounts(), imageId]);
  await ready();
  assert.equal(await docker(['inspect', '--format', '{{.Image}}', serviceName]), imageId);
  assert.notEqual(await docker(['exec', serviceName, 'id', '-u']), '0', 'Application must run as a non-root user.');
  passed('offline-create-and-non-root');

  currentStep = 'built-entries';
  const rootResponse = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(rootResponse.status, 302);
  assert.equal(rootResponse.headers.get('location'), '/app/');
  await document('/', 'Airline Ops · Platform');
  assert.equal((await fetch(base + '/scanner')).status, 404);
  await document('/app/scanner', 'Airline Ops · Platform');
  const platformAssets = await document('/app', 'Airline Ops · Platform');
  await document('/app/', 'Airline Ops · Platform');
  await document('/app/workspaces/example/station-board', 'Airline Ops · Platform');
  assert.ok(platformAssets.every(asset => asset.startsWith('/app/assets/')));
  assert.equal(await docker(['exec', serviceName, 'test', '!', '-e', '/app/legacy/workstation']), '', 'Legacy source must stay outside the production image.');
  for (const path of ['/app/assets', '/app/assets/missing', '/app/assets/missing.js', '/app/missing.css', '/assets/missing.css']) {
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(base + path, { method, signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(5000)]) });
      assert.equal(response.status, 404, `Missing ${path} must return 404.`);
      assert.doesNotMatch(response.headers.get('content-type') ?? '', /text\/html/);
    }
  }
  passed('built-entries', { rootDestination: rootResponse.headers.get('location'), platformAssets, missingAssets: 'GET and HEAD 404, non-HTML' });

  currentStep = 'explicit-public-scope';
  const employee = new Client(); await employee.login(password); await session(employee, account);
  const empty = await employee.request('/api/v1/app/bootstrap');
  assert.equal(empty.status, 200); assert.equal(empty.body.workspaces.length, 0); assert.equal(empty.body.tenants.length, 0);
  assert.equal((await employee.request('/api/v1/platform/context')).status, 401, 'Product cookies must not authenticate the legacy realm.');
  const operator = new Client();
  const anonymous = await operator.request('/api/v1/session'); assert.equal(anonymous.status, 200); operator.csrf = anonymous.body.csrfToken;
  assert.equal((await operator.request('/api/v1/app/session')).status, 401, 'Legacy cookies must not authenticate the product realm.');
  const staff = await operator.request('/api/v1/session/staff', { password: staffPassword }); assert.equal(staff.status, 200); operator.csrf = staff.body.csrfToken;
  const tenant = await operator.request('/api/v1/platform/tenants', { name: 'Synthetic Container Airline' }); assert.equal(tenant.status, 201);
  assert.equal((await operator.request(`/api/v1/platform/tenants/${tenant.body.id}/memberships`, { actorId: account.actorId, role: 'member' })).status, 201);
  const workspace = await operator.request(`/api/v1/platform/tenants/${tenant.body.id}/workspaces`, { name: 'Container Station Desk', mode: 'demo', airlines: ['LAB'], stations: ['JFK', 'BOS', 'ATL', 'ORD'] }); assert.equal(workspace.status, 201);
  const grantPath = `/api/v1/platform/workspaces/${workspace.body.id}/grants`;
  assert.equal((await operator.request(grantPath, { actorId: anonymous.body.actorId, role: 'facilitator', airlines: ['LAB'], stations: ['JFK', 'BOS', 'ATL', 'ORD'] })).status, 201);
  const employeeGrant = { actorId: account.actorId, role: 'observer', airlines: ['LAB'], stations: ['JFK'], capabilities: ['flight.read'] };
  assert.equal((await operator.request(grantPath, employeeGrant)).status, 201);
  const run = await operator.request('/api/v1/runs', { workspaceId: workspace.body.id, kind: 'staff', preset: 'station-operations' }); assert.equal(run.status, 201);
  const stationRoot = `/api/v1/app/workspaces/${workspace.body.id}/station-board`;
  const boardPath = `${stationRoot}?station=JFK&date=2026-10-04&runId=${run.body.runId}`;
  assert.equal((await employee.request(boardPath)).status, 403, 'Workspace access alone must not imply run membership.');
  assert.equal((await employee.request(`${stationRoot}/runs`)).body.runs.length, 0);
  receipt.context = { tenantId: tenant.body.id, workspaceId: workspace.body.id, runId: run.body.runId };
  passed('explicit-public-scope');

  currentStep = 'writer-exclusion';
  const cliRejected = await identity('disable');
  assert.notEqual(cliRejected.code, 0); assert.match(cliRejected.stderr, /Another authority process owns/);
  const duplicateName = `${prefix}-second-writer`; containers.add(duplicateName);
  const duplicate = await command(['run', '--rm', '--name', duplicateName, ...mounts(), imageId], { timeout: 10000 });
  assert.notEqual(duplicate.code, 0); assert.match(duplicate.stderr, /Another authority process owns/);
  await session(employee, account);
  passed('writer-exclusion', { offlineCliRejected: true, secondApplicationRejected: true });
  await stop();
  const observer = await offline('assign-observer', ['--run-id', run.body.runId]);
  assert.equal(observer.actorId, account.actorId); assert.equal(observer.runId, run.body.runId); assert.equal(observer.role, 'observer');
  await start();

  async function station() {
    await session(employee, account);
    const bootstrap = await employee.request('/api/v1/app/bootstrap'); assert.equal(bootstrap.status, 200);
    assert.ok(bootstrap.body.workspaces.some(value => value.id === workspace.body.id));
    const runs = await employee.request(`${stationRoot}/runs`); assert.equal(runs.status, 200); assert.equal(runs.body.runs.length, 1); assert.equal(runs.body.runs[0].runId, run.body.runId);
    const board = await employee.request(boardPath); assert.equal(board.status, 200);
    assert.equal(board.body.clock.basis, 'simulation'); assert.equal(board.body.clock.state, 'paused');
    assert.equal(board.body.station.timeZone, 'America/New_York');
    const flight = board.body.rows.find(row => row.reference.externalId === 'leg-610-20261004');
    assert.ok(flight, 'The known retained inbound dated flight must be visible.');
    assert.equal(flight.flight.displayFlight, 'LAB610'); assert.equal(flight.flight.aircraftId, 'DEMO-610'); assert.equal(flight.movement.gate, 'B6');
    assert.equal(flight.reference.runId, run.body.runId); assert.equal(flight.workflows.gate, false); assert.equal(flight.workflows.lobby, false);
    const reference = flight.reference;
    const query = new URLSearchParams({ station: 'JFK', namespace: reference.namespace, contextId: reference.contextId, runId: run.body.runId });
    const detail = await employee.request(`${stationRoot}/flights/${encodeURIComponent(reference.recordId)}?${query}`); assert.equal(detail.status, 200);
    assert.equal(detail.body.movement.reference.recordId, reference.recordId); assert.equal(detail.body.movement.flight.departureStation, 'BOS');
    const contextQuery = new URLSearchParams({ station: 'JFK', contextId: reference.contextId, runId: run.body.runId });
    const context = await employee.request(`${stationRoot}/context?${contextQuery}`); assert.equal(context.status, 200);
    return { reference, flight: flight.flight, clock: board.body.clock.time };
  }
  currentStep = 'authorized-station';
  const retained = await station(); receipt.flight = retained;
  const deepLink = `/app/workspaces/${workspace.body.id}/station-board`;
  await document(deepLink, 'Airline Ops · Platform');
  receipt.context.deepLink = deepLink;
  passed('offline-observer-and-station');
  currentStep = 'forced-restart';
  await docker(['kill', '--signal', 'KILL', serviceName]); await start();
  assert.deepEqual(await station(), retained, 'Forced restart must preserve the named session and exact dated flight.');
  passed('forced-restart', { sameNamedCookie: true, sameDatedFlight: true });
  currentStep = 'graceful-restart';
  await stop(); await start();
  assert.deepEqual(await station(), retained, 'Graceful restart must preserve the named session and exact dated flight.');
  passed('graceful-restart', { sameNamedCookie: true, sameDatedFlight: true, exitCode: 0 });

  currentStep = 'rollout-and-permission';
  await configure(false);
  const withdrawn = await employee.request(boardPath);
  assert.equal(withdrawn.status, 404, `Withdrawn module must reject with 404: ${withdrawn.body.error?.code}`);
  await configure(true);
  assert.equal((await operator.request(grantPath, { ...employeeGrant, capabilities: [] })).status, 201);
  assert.equal((await employee.request(boardPath)).status, 403, 'An enabled rollout must not grant flight.read.');
  assert.equal((await operator.request(grantPath, employeeGrant)).status, 201);
  assert.equal((await employee.request(boardPath)).status, 200);
  passed('rollout-and-permission');

  currentStep = 'offline-account-recovery';
  await stop();
  const reset = await offline('reset', [], { password: replacementPassword }); assert.equal(reset.actorId, account.actorId);
  await start(); assert.equal((await employee.request('/api/v1/app/session')).status, 401);
  await employee.login(replacementPassword); await station();
  await stop(); assert.equal((await offline('disable')).actorId, account.actorId);
  await start(); assert.equal((await employee.request('/api/v1/app/session')).status, 401);
  await stop(); assert.equal((await offline('enable')).actorId, account.actorId);
  await start(); assert.equal((await employee.request('/api/v1/app/session')).status, 401, 'Enable must not restore revoked cookies.');
  await employee.login(replacementPassword); await station();
  await stop(); assert.equal((await offline('revoke')).actorId, account.actorId);
  await start(); assert.equal((await employee.request('/api/v1/app/session')).status, 401);
  await employee.login(replacementPassword); await station();
  passed('offline-account-recovery', { stableActor: true, resetDisableRevokeDeleteSessions: true, enableNeedsFreshLogin: true, loginRequests: employee.loginRequests });
  if (verifyAdditional) {
    currentStep = 'migrated-operational-recovery';
    async function backupAndRestore(inspect) {
      const backupPath = '/data/migration-backup.sqlite';
      await docker(['exec', serviceName, 'node', '--import', 'tsx', 'scripts/backup.ts', backupPath]);
      const overwrite = await command(['exec', serviceName, 'node', '--import', 'tsx', 'scripts/backup.ts', backupPath]);
      assert.notEqual(overwrite.code, 0); assert.match(overwrite.stderr, /existing backups are preserved/);
      await docker(['kill', '--signal', 'KILL', serviceName]); await start(); await inspect('forced-restart');
      await stop(); await start(); await inspect('graceful-restart');
      await stop(); await docker(['rm', serviceName]);
      const restoredVolume = `${prefix}-restored`; volumes.add(restoredVolume); await docker(['volume', 'create', restoredVolume]);
      const restoreName = `${prefix}-restore`; containers.add(restoreName);
      await docker(['run', '--rm', '--name', restoreName, '-v', `${volume}:/backup:ro`, '-v', `${restoredVolume}:/data`, imageId, 'node', '-e',
        'require("node:fs").copyFileSync("/backup/migration-backup.sqlite","/data/airline-ops.sqlite")']);
      activeVolume = restoredVolume;
      await docker(['run', '-d', '--name', serviceName, '-p', `127.0.0.1:${port}:4318`, ...mounts(), imageId]); await ready();
      assert.equal(await docker(['inspect', '--format', '{{.Image}}', serviceName]), imageId);
      assert.notEqual(await docker(['exec', serviceName, 'id', '-u']), '0');
      await inspect('isolated-backup-restore');
      await stop(); await start(); await inspect('restored-second-upgrade');
      passed('supported-online-backup-and-restore', { backupPreserved: true, sameImage: true, distinctVolume: true, upgrades: 2 });
    }
    const additional = await verifyAdditional({ employee, operator, account, Client, base, document, passed, backupAndRestore, protectSecret: value => secrets.add(value), signal: interrupted.signal });
    receipt.migrated = additional;
  }
  }
  assert.equal((await store.fingerprint(plan.sourceInputs)).fingerprint, before.fingerprint, 'Source changed during packaging verification.');
  assert.equal((await store.fingerprint(plan.requirementInputs)).fingerprint, requirements.fingerprint, 'Requirements changed during packaging verification.');
  interrupted.signal.throwIfAborted();
  receipt.result = 'passed';
} catch (error) {
  if (failureProof && containers.has(serviceName)) {
    const logs = await command(['logs', '--tail', '100', serviceName], { cleanup: true, timeout: 5000 }).catch(() => ({ stdout: '', stderr: 'Owned service logs unavailable.' }));
    await failureProof('failure-service', { request: receipt.requestInFlight, stdout: safe(logs.stdout), stderr: safe(logs.stderr) }).catch(() => {});
  }
  receipt.result = signal ? 'interrupted' : 'failed';
  receipt.failure = { step: currentStep, message: safe(error instanceof Error ? error.message : error), ...(signal ? { signal } : {}) };
  console.error(`Container verification ${receipt.result} during ${currentStep}: ${receipt.failure.message}`);
  process.exitCode = signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1;
} finally {
  currentStep = 'cleanup';
  const cleanup = [];
  for (const name of containers) {
    if(qualified) {
      const owned=qualifiedContainers.get(name);
      if(!owned){cleanup.push({resource:name,removed:false,reason:'no-positive-creation-identity'});continue;}
      const inspected=await command(['inspect',owned.cid],{cleanup:true}).catch(()=>null);
      let admitted=false,alreadyRemoved=false;
      if(inspected?.code===0) {
        try {const rows=JSON.parse(inspected.stdout),row=rows[0];admitted=rows.length===1&&row.Id===owned.cid&&row.Name==='/'+name&&row.Image===imageId&&row.Config?.Labels?.['airline-ops-lab.qualification']===id; }catch{}
      } else if(inspected && /No such (object|container)/i.test(inspected.stderr)) alreadyRemoved=owned.autoRemove||owned.removedExplicit===true;
      if(!admitted){cleanup.push({resource:name,containerId:owned.cid,removed:alreadyRemoved,reason:alreadyRemoved?'exact-owned-prior-removal':'identity-refused'});continue;}
      const result=await command(['rm','-f',owned.cid],{cleanup:true}).catch(()=>null);
      cleanup.push({resource:name,containerId:owned.cid,removed:result?.code===0});continue;
    }
    const result = await command(['rm', '-f', name], { cleanup: true }).catch(error => ({ code: -1, stderr: safe(error.message) }));
    cleanup.push({ resource: name, removed: result.code === 0 || /No such container/.test(result.stderr) });
  }
  for (const ownedVolume of volumes) {
    if(qualified){
      const inspected=qualifiedVolumes.has(ownedVolume)?await command(['volume','inspect',ownedVolume],{cleanup:true}).catch(()=>null):null;
      let admitted=false;try{const rows=JSON.parse(inspected?.stdout??'null');admitted=inspected?.code===0&&rows.length===1&&rows[0].Name===ownedVolume&&rows[0].Labels?.['airline-ops-lab.qualification']===id;}catch{}
      if(!admitted){cleanup.push({resource:ownedVolume,removed:false,reason:'volume-identity-refused'});continue;}
    }
    const result = await command(['volume', 'rm', ownedVolume], { cleanup: true }).catch(() => ({ code: -1 }));
    cleanup.push({ resource: ownedVolume, removed: result.code === 0 || /no such volume/i.test(result.stderr ?? '') });
  }
  // Remove only our tag. The underlying image ID may have other owners.
  let imageAdmitted=!qualified;
  if(qualified&&imageId){try{const inspected=await command(['image','inspect','--format','{{.Id}}',imageTag],{cleanup:true});imageAdmitted=inspected.code===0&&inspected.stdout.trim()===imageId;}catch{}}
  const imageRemoval = imageAdmitted ? await command(['image', 'rm', imageTag], { cleanup: true }).catch(error => ({ code: -1, stderr: safe(error.message) })) : {code:-1,stderr:'Qualified image identity refused'};
  cleanup.push({ resource: imageTag, removed: imageRemoval.code === 0 || /No such image/.test(imageRemoval.stderr) });
  for (const path of [secretDirectory, contextProbe].filter(Boolean)) {
    try { await rm(path, { recursive: true, force: true }); cleanup.push({ resource: path === secretDirectory ? 'temporary-secret-directory' : 'owned-context-probe', removed: true }); }
    catch { cleanup.push({ resource: path === secretDirectory ? 'temporary-secret-directory' : 'owned-context-probe', removed: false }); }
  }
  if(qualified){
    const nativeJournalReference=nativeJournal?.close({imageId})??null;
    receipt.qualifiedOwnership={schemaVersion:2,processOwnership:'reserved-supervisor',containers:[...qualifiedContainers.values()],creationAttempts:qualifiedCreationAttempts,volumes:[...qualifiedVolumes],imageTag,imageId,dockerCLI:{path:qualification.dockerExecutable,sha256:qualification.dockerDigest},dockerHost:qualification.dockerHost,dockerConfigPath:qualification.dockerConfig,nativeJournal:nativeJournalReference};
    if(!nativeJournalReference||nativeJournal.failed){receipt.result='failed';receipt.nativeCapture={complete:false,reason:'native-journal-refused'};process.exitCode=1;}
  }
  receipt.cleanup = { result: cleanup.every(item => item.removed) ? 'passed' : 'failed', resources: cleanup };
  if (receipt.cleanup.result !== 'passed') { receipt.result = 'failed'; process.exitCode = 1; }
  receipt.finishedAt = new Date().toISOString();
  await save();
  clearTimeout(deadline);
  process.off('SIGINT', onInt); process.off('SIGTERM', onTerm);
  console.info(`Container verification: ${receipt.result}; cleanup: ${receipt.cleanup.result}; receipt: ${receiptPath}`);
}

return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--receipt' || !args[1])) throw new Error('Usage: verify-ui-platform-container.mjs [--receipt PATH]');
  await verifyUIPlatformContainer({ receiptFile: args[1] });
}
