import {constants,closeSync,fstatSync,openSync,readSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,join,isAbsolute,resolve} from 'node:path';

/** Host qualification policy. Ordinary entry points remain isolated and uncertified. */
export type QualifiedSoakEntry='controlled'|'production'|'controlled-direct-writer'|'production-direct-writer'|'resume'|'portable';
export const QUALIFIED_PRE_POST_MS=300000;
export function qualifiedSoakBudget(entry:QualifiedSoakEntry,stopAfterMs?:number):number {
 if(entry==='controlled'||entry==='controlled-direct-writer'){
  if(!Number.isSafeInteger(stopAfterMs)||stopAfterMs!<1000||stopAfterMs!>900000)throw Error('Qualified controlled duration refused');
  return stopAfterMs!+1821000;
 }
 if(entry==='production'||entry==='production-direct-writer')return 433821000;
 if(entry==='resume')return 1083000;
 if(entry==='portable')return 3316000;
 throw Error('Qualified entry refused');
}
export interface QualifiedTerminalExpected {
 invocationId:string;entry:QualifiedSoakEntry;sourceFingerprint:string;requirementFingerprint:string;planDigest:string;
 capsuleDigest:string;sidecarDigest:string;toolTerminalDigest:string;observerTerminalDigest:string;releaseDigest:string;
}
const fail=():never=>{throw Error('Qualified ownership evidence refused');};
const sha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
function file(path:string,max:number){
 if(!isAbsolute(path)||resolve(path)!==path)fail();
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const a=fstatSync(fd);if(!a.isFile()||a.nlink!==1||a.uid!==process.getuid?.()||(a.mode&0o777)!==0o600||a.size<1||a.size>max)fail();
 const bytes=Buffer.alloc(a.size);let offset=0;while(offset<bytes.length){const n=readSync(fd,bytes,offset,bytes.length-offset,offset);if(!n)fail();offset+=n;}
 const z=fstatSync(fd);if(a.ino!==z.ino||a.dev!==z.dev||a.size!==z.size||a.mtimeMs!==z.mtimeMs||a.ctimeMs!==z.ctimeMs)fail();return bytes;
 }finally{closeSync(fd);}
}
function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))fail();return value as Record<string,unknown>;}
function positive(value:unknown){return typeof value==='number'&&Number.isSafeInteger(value)&&value>0;}
/** Joins immutable application output to externally observed guardian termination.
 * The expected digests come from the independently retained execution binding,
 * never from the sidecar being checked. This performs no process or Docker I/O. */
export function verifyQualifiedOwnership(paths:{capsule:string;sidecar:string;toolTerminal:string;observerTerminal:string},expected:QualifiedTerminalExpected){
 for(const key of ['sourceFingerprint','requirementFingerprint','planDigest','capsuleDigest','sidecarDigest','toolTerminalDigest','observerTerminalDigest','releaseDigest'] as const)if(!/^[a-f0-9]{64}$/.test(expected[key]))fail();
 if(!/^[a-f0-9-]{36}$/.test(expected.invocationId))fail();
 const capsule=file(paths.capsule,16*1024*1024),sidecarBytes=file(paths.sidecar,1024*1024),terminalBytes=file(paths.toolTerminal,1024*1024),observerBytes=file(paths.observerTerminal,1024*1024);
 if(sha(capsule)!==expected.capsuleDigest||sha(sidecarBytes)!==expected.sidecarDigest||sha(terminalBytes)!==expected.toolTerminalDigest||sha(observerBytes)!==expected.observerTerminalDigest)fail();
 const sidecar=record(JSON.parse(sidecarBytes.toString('utf8'))),terminal=record(JSON.parse(terminalBytes.toString('utf8'))),observer=record(JSON.parse(observerBytes.toString('utf8')));
 for(const key of ['invocationId','entry','sourceFingerprint','requirementFingerprint','planDigest','capsuleDigest','releaseDigest'] as const)if(sidecar[key]!==expected[key])fail();
 if(sidecar.version!==1||sidecar.kind!=='external-reserved-soak-ownership'||sidecar.processOwnership!=='reserved-supervisor')fail();
 const start=record(sidecar.guardianStart),worker=record(sidecar.workerTerminal),census=record(sidecar.finalCensus),node=record(sidecar.nodeTerminal);
 if(!positive(node.processId)||node.processId===start.reservedLeaderPid||node.exitCode!==0||node.signal!==null||node.bothEOF!==true||node.stdoutEOF!==true||node.stderrEOF!==true||node.actualWait!==true||typeof node.argvDigest!=='string'||!/^[a-f0-9]{64}$/.test(node.argvDigest))fail();
 if(!positive(start.guardianPid)||!positive(start.reservedLeaderPid)||start.reservedLeaderPid!==start.reservedGroupId||start.leaderUnreaped!==true)fail();
 if(worker.processId!==start.reservedLeaderPid||worker.exitCode!==0||worker.signal!==null||worker.bothEOF!==true||worker.actualWait!==true)fail();
 if(census.leaderUnreaped!==true||census.spawnAdmissionClosed!==true||census.unknown!==false||!Array.isArray(census.unexpectedMembers)||census.unexpectedMembers.length!==0||census.nativeCaptureComplete!==true)fail();
 const censusBytes=file(join(dirname(paths.sidecar),'final-census.json'),8*1024*1024);if(sha(censusBytes)!==census.captureDigest)fail();
 const capture=record(JSON.parse(censusBytes.toString('utf8')));
 if(JSON.stringify(capture.command)!==JSON.stringify(['/bin/ps','-axo','pid=,pgid=,ppid=,stat='])||!positive(capture.processId)||capture.exitCode!==0||capture.bothEOF!==true||capture.stderr!==''||capture.leaderUnreapedAtCapture!==true||capture.spawnAdmissionClosed!==true||typeof capture.stdout!=='string')fail();
 if(capture.actualWait!==true||capture.stdoutEOF!==true||capture.stderrEOF!==true||capture.admitted!==true||capture.unknown!==false||capture.parseError!==null||!Array.isArray(capture.errors)||capture.errors.length!==0||typeof capture.elapsedMs!=='number'||!Number.isFinite(capture.elapsedMs)||capture.elapsedMs<0||capture.elapsedMs>1000||typeof capture.bytes!=='number'||capture.bytes!==Buffer.byteLength(String(capture.stdout))+Buffer.byteLength(String(capture.stderr))||capture.bytes>65536)fail();
 const members:number[]=[];
 for(const line of String(capture.stdout).split('\n')){if(!line.trim())continue;const fields=/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(line);if(!fields)fail();if(Number(fields![2])===start.reservedGroupId)members.push(Number(fields![1]));}
 if(members.length!==1||members[0]!==start.reservedLeaderPid)fail();
 if(terminal.version!==1||terminal.kind!=='independent-guardian-tool-terminal'||terminal.invocationId!==expected.invocationId||terminal.sidecarDigest!==expected.sidecarDigest||terminal.releaseDigest!==expected.releaseDigest||terminal.processId!==start.guardianPid||terminal.exitCode!==0||terminal.signal!==null||terminal.bothEOF!==true||terminal.actualWait!==true||terminal.forced!==false||terminal.unknown!==false||!positive(terminal.observerProcessId)||terminal.observerProcessId===start.guardianPid)fail();
 const budget=sidecar.outerBudgetMs;const maxBudget=expected.entry.startsWith('controlled')?2721000:qualifiedSoakBudget(expected.entry);if(typeof budget!=='number'||!Number.isSafeInteger(budget)||budget<1||budget>maxBudget||observer.ownerBudgetMs!==budget||typeof observer.elapsedMs!=='number'||!Number.isFinite(observer.elapsedMs)||observer.elapsedMs<0||observer.elapsedMs>budget)fail();
 if(observer.version!==1||observer.kind!=='independent-dispatcher-tool-terminal'||observer.invocationId!==expected.invocationId||observer.processId!==terminal.observerProcessId||observer.exitCode!==0||observer.signal!==null||observer.bothEOF!==true||observer.actualWait!==true||observer.forced!==false||observer.unknown!==false||observer.guardianToolTerminalDigest!==expected.toolTerminalDigest||observer.releaseDigest!==expected.releaseDigest)fail();
 return {version:1,kind:'qualified-external-ownership' as const,invocationId:expected.invocationId,entry:expected.entry,capsuleDigest:expected.capsuleDigest,sidecarDigest:expected.sidecarDigest,toolTerminalDigest:expected.toolTerminalDigest,productionCoverageMs:0 as const};
}
export function readQualifiedBinding(path:string){
 const value=record(JSON.parse(file(path,1024*1024).toString('utf8')));
 if(Object.keys(value).sort().join(',')!=='expected,paths')fail();
 const paths=record(value.paths),expected=record(value.expected);
 if(Object.keys(paths).sort().join(',')!=='capsule,observerTerminal,sidecar,toolTerminal'||Object.values(paths).some(value=>typeof value!=='string'))fail();
 if(Object.keys(expected).sort().join(',')!=='capsuleDigest,entry,invocationId,observerTerminalDigest,planDigest,releaseDigest,requirementFingerprint,sidecarDigest,sourceFingerprint,toolTerminalDigest')fail();
 const entry=expected.entry;if(!['controlled','production','controlled-direct-writer','production-direct-writer','resume','portable'].includes(String(entry)))fail();
 // The closed DTO is admitted here; runtime proof is checked by the join below.
 const admittedPaths={capsule:String(paths.capsule),sidecar:String(paths.sidecar),toolTerminal:String(paths.toolTerminal),observerTerminal:String(paths.observerTerminal)};
 const admittedExpected:QualifiedTerminalExpected={invocationId:String(expected.invocationId),entry:entry as QualifiedSoakEntry,sourceFingerprint:String(expected.sourceFingerprint),requirementFingerprint:String(expected.requirementFingerprint),planDigest:String(expected.planDigest),capsuleDigest:String(expected.capsuleDigest),sidecarDigest:String(expected.sidecarDigest),toolTerminalDigest:String(expected.toolTerminalDigest),observerTerminalDigest:String(expected.observerTerminalDigest),releaseDigest:String(expected.releaseDigest)};
 const ownership=verifyQualifiedOwnership(admittedPaths,admittedExpected);
 return {paths:admittedPaths,expected:admittedExpected,ownership};
}

// Fixed host preflight only. It neither launches helpers nor opens a database.
if(process.argv[1]&&resolve(process.argv[1])===new URL(import.meta.url).pathname){
 void (async()=>{if(process.argv.length!==4)fail();if(process.argv[2]==='--verify-entry-index'){process.stdout.write(JSON.stringify(await verifyQualifiedEntryIndex(resolve(process.argv[3]!)))+'\n');}else{if(process.argv[2]!=='--verify-binding')fail();const bound=readQualifiedBinding(resolve(process.argv[3]!));process.stdout.write(JSON.stringify(bound.ownership)+'\n');}})().catch(()=>{process.stderr.write('Qualified ownership preflight refused\n');process.exitCode=1;});
}

/** Checks the six independent entry bindings. Public semantic and raw native
 * evidence remain separate plan obligations; this does not award soak hours. */
export async function verifyQualifiedEntryIndex(path:string){
 const index=record(JSON.parse(file(path,1024*1024).toString('utf8')));
 const requested=index.entries;
 if(index.version!==2||!Array.isArray(index.cases))throw Error('Qualified case inventory refused');
 if(!Array.isArray(requested)||requested.length!==6)return fail();
 const entries=new Set<string>();
 for(const value of requested){const entry=record(value);if(Object.keys(entry).sort().join(',')!=='bindingDigest,bindingPath')fail();const bytes=file(String(entry.bindingPath),1024*1024);if(sha(bytes)!==entry.bindingDigest)fail();const bound=readQualifiedBinding(String(entry.bindingPath));if(entries.has(bound.expected.entry))fail();entries.add(bound.expected.entry);for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(bound.expected[key]!==index[key])fail();}
 if([...entries].sort().join(',')!=='controlled,controlled-direct-writer,portable,production,production-direct-writer,resume')fail();
 const storeModule='./acceptance-store.mjs';const {evidenceStore}=await import(storeModule);const store=evidenceStore(process.cwd());
 const {plan,planDigest}=await store.loadPlan('docs/agents/acceptance/ltm-airlines.json');
 const current={sourceFingerprint:(await store.fingerprint(plan.sourceInputs)).fingerprint,requirementFingerprint:(await store.fingerprint(plan.requirementInputs)).fingerprint,planDigest};
 for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(index[key]!==current[key])throw Error('Qualified case inventory refused');
 const {verifyQualifiedCaseInventory}=await import('./ltm-soak-qualified-cases.ts');
 const cases=await verifyQualifiedCaseInventory(index,current);
 return {...cases,entries:entries.size};
}
