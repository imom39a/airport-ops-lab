import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {qualifiedSoakBudget,verifyQualifiedOwnership,type QualifiedTerminalExpected} from '../../scripts/lib/ltm-soak-qualified-owner.ts';

test('qualified ownership requires an independent actual guardian terminal bound to the immutable capsule',()=>{
 const directory=mkdtempSync(join(tmpdir(),'ltm-qualified-verifier-'));
 try{
 const invocationId='e518f4fc-bb4a-4e0c-a68c-46adecf3b7d1',digest='a'.repeat(64),capsule=Buffer.from('{"completed":true}\n');
 const hash=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
 const expected:QualifiedTerminalExpected={invocationId,entry:'controlled',sourceFingerprint:digest,requirementFingerprint:digest,planDigest:digest,capsuleDigest:hash(capsule),sidecarDigest:digest,toolTerminalDigest:digest,observerTerminalDigest:digest,releaseDigest:digest};
 const rawCensus=Buffer.from(JSON.stringify({command:['/bin/ps','-axo','pid=,pgid=,ppid=,stat='],processId:104,exitCode:0,actualWait:true,stdoutEOF:true,stderrEOF:true,admitted:true,unknown:false,parseError:null,errors:[],elapsedMs:1,bytes:28,bothEOF:true,stderr:'',leaderUnreapedAtCapture:true,spawnAdmissionClosed:true,stdout:'102 102 101 S\n104 100 101 S\n'}));writeFileSync(join(directory,'final-census.json'),rawCensus,{mode:0o600});
 const sidecar={...expected,version:1,kind:'external-reserved-soak-ownership',processOwnership:'reserved-supervisor',outerBudgetMs:1822000,guardianStart:{guardianPid:101,reservedLeaderPid:102,reservedGroupId:102,leaderUnreaped:true},workerTerminal:{processId:102,exitCode:0,signal:null,bothEOF:true,actualWait:true},nodeTerminal:{processId:103,exitCode:0,signal:null,bothEOF:true,stdoutEOF:true,stderrEOF:true,actualWait:true,argvDigest:digest},finalCensus:{leaderUnreaped:true,spawnAdmissionClosed:true,unknown:false,unexpectedMembers:[],nativeCaptureComplete:true,captureDigest:hash(rawCensus)}};
 const sidecarBytes=Buffer.from(JSON.stringify(sidecar));expected.sidecarDigest=hash(sidecarBytes);
 const terminal={version:1,kind:'independent-guardian-tool-terminal',invocationId,sidecarDigest:expected.sidecarDigest,releaseDigest:digest,processId:101,observerProcessId:100,exitCode:0,signal:null,bothEOF:true,actualWait:true,forced:false,unknown:false};
 const paths={capsule:join(directory,'capsule.json'),sidecar:join(directory,'sidecar.json'),toolTerminal:join(directory,'terminal.json'),observerTerminal:join(directory,'actual-outer-terminal.json')};
 writeFileSync(paths.capsule,capsule,{mode:0o600});writeFileSync(paths.sidecar,sidecarBytes,{mode:0o600});
 const publish=(value:unknown)=>{const bytes=Buffer.from(JSON.stringify(value));writeFileSync(paths.toolTerminal,bytes,{mode:0o600});expected.toolTerminalDigest=hash(bytes);const observed=Buffer.from(JSON.stringify({version:1,kind:'independent-dispatcher-tool-terminal',invocationId,processId:100,exitCode:0,signal:null,bothEOF:true,actualWait:true,forced:false,unknown:false,ownerBudgetMs:1822000,elapsedMs:1000,guardianToolTerminalDigest:expected.toolTerminalDigest,releaseDigest:digest}));writeFileSync(paths.observerTerminal,observed,{mode:0o600});expected.observerTerminalDigest=hash(observed);};
 publish(terminal);assert.equal(verifyQualifiedOwnership(paths,expected).productionCoverageMs,0);
 for(const changed of [{...terminal,actualWait:false},{...terminal,bothEOF:false},{...terminal,observerProcessId:101},{...terminal,unknown:true},{...terminal,sidecarDigest:digest}]){publish(changed);assert.throws(()=>verifyQualifiedOwnership(paths,expected),/ownership evidence refused/);}
 publish(terminal);writeFileSync(paths.capsule,'{"completed":false}\n',{mode:0o600});assert.throws(()=>verifyQualifiedOwnership(paths,expected));
 }finally{rmSync(directory,{recursive:true,force:true});}
});
test('qualification outer envelopes retain the existing inner deadlines',()=>{
 assert.equal(qualifiedSoakBudget('controlled',1000),1822000);
 assert.equal(qualifiedSoakBudget('controlled',900000),2721000);
 assert.equal(qualifiedSoakBudget('production'),433821000);
 assert.equal(qualifiedSoakBudget('resume'),1083000);
 assert.equal(qualifiedSoakBudget('portable'),3316000);
 assert.throws(()=>qualifiedSoakBudget('controlled',999));
 assert.throws(()=>qualifiedSoakBudget('controlled',900001));
});
