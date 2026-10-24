import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,fstatSync,readSync,readFileSync,lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {readQualifiedBinding,verifyQualifiedOwnership,type QualifiedSoakEntry} from './ltm-soak-qualified-owner.ts';

// Closed case coverage. Source files and the six entry bindings are inputs, not
// substitutes for these independently retained observations and controls.
export const QUALIFIED_CASE_ROLES = {
 'ltm.09.soak.qualified-coordinator-entries':['entry:controlled','entry:production','native:coordinator-owner-death','native:constructor-refusal'],
 'ltm.09.soak.qualified-direct-writer-entries':['entry:controlled-direct-writer','entry:production-direct-writer','refusal:direct-writer-as-coordinator'],
 'ltm.09.soak.qualified-source-copy':['entry:controlled','entry:production','source-copy:baseline','source-copy:reserved','route:source-copy-four-sites','native:source-copy-unknown'],
 'ltm.09.soak.qualified-native-cli-profile':['entry:controlled','entry:portable','route:native-cli-profile','native:changed-executable','native:changed-config','native:remote-context'],
 'ltm.09.soak.qualified-source-attach-terminal':['entry:production','entry:resume','route:source-attach','native:source-terminal-unknown','native:attach-terminal-unknown'],
 'ltm.09.soak.qualified-resume-ownership':['entry:resume','route:resume-ancestry','refusal:direct-writer-as-coordinator','native:stale-checkpoint','native:mixed-checkpoint'],
 'ltm.09.soak.qualified-capsule-guardian-join':['entry:production','refusal:guardian-failed','refusal:guardian-missing','refusal:guardian-unknown','refusal:source-context','refusal:requirements-context','refusal:plan-context'],
 'ltm.09.soak.qualified-sidecar-refusals':['entry:controlled','refusal:missing','refusal:replay','refusal:mixed','refusal:missing-eof','refusal:missing-wait','refusal:cap'],
 'ltm.09.soak.qualified-entry-bounds':['entry:controlled','native:closed-pipes-live-child','native:held-pipes','native:census-timeout','native:unknown-constructor','native:self-detach','native:unrelated-canary'],
 'ltm.09.portable.qualified-native-entry':['entry:portable','route:portable-cli-profile','refusal:ordinary-portable','refusal:portable-source','refusal:portable-image'],
 'ltm.09.portable.qualified-cid-ownership':['entry:portable','route:cid-cleanup','native:container-collision','native:volume-collision','native:image-collision','native:unrelated-resource','native:unknown-cid'],
 'ltm.09.portable.qualified-guardian-join':['entry:portable','refusal:portable-missing','refusal:portable-replay','refusal:portable-mixed','refusal:portable-context','refusal:prior-portable-digest'],
} as const;
type Context={sourceFingerprint:string;requirementFingerprint:string;planDigest:string};
type Ref={path:string;sha256:string};
const fail=():never=>{throw Error('Qualified case inventory refused');};
const hash=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
function rec(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))fail();return value as Record<string,unknown>;}
function text(value:unknown):string{if(typeof value!=='string')return fail();return value;}
function array(value:unknown):unknown[]{if(!Array.isArray(value))return fail();return value;}
function keys(value:Record<string,unknown>,names:string[]){if(Object.keys(value).sort().join(',')!==names.sort().join(','))fail();}
function ref(value:unknown):Ref{const r=rec(value);keys(r,['path','sha256']);if(typeof r.path!=='string'||typeof r.sha256!=='string'||!/^[a-f0-9]{64}$/.test(r.sha256))fail();return {path:text(r.path),sha256:text(r.sha256)};}
function bytes(value:unknown,max=8*1024*1024){const r=ref(value);if(!isAbsolute(r.path)||resolve(r.path)!==r.path)fail();const fd=openSync(r.path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);try{const a=fstatSync(fd);if(!a.isFile()||a.nlink!==1||a.uid!==process.getuid?.()||(a.mode&0o777)!==0o600||a.size<1||a.size>max)fail();const b=Buffer.alloc(a.size);let n=0;while(n<b.length){const read=readSync(fd,b,n,b.length-n,n);if(!read)fail();n+=read;}const z=fstatSync(fd);if(a.dev!==z.dev||a.ino!==z.ino||a.size!==z.size||a.mtimeMs!==z.mtimeMs||a.ctimeMs!==z.ctimeMs||hash(b)!==r.sha256)fail();return b;}finally{closeSync(fd);}}
function json(value:unknown){return rec(JSON.parse(bytes(value).toString('utf8')));}
function context(actual:{sourceFingerprint?:unknown;requirementFingerprint?:unknown;planDigest?:unknown},expected:Context){for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(actual[key]!==expected[key])fail();}
function terminal(value:unknown,expectedCode:number){const t=rec(value);if(t.exitCode!==expectedCode||t.actualWait!==true||t.bothEOF!==true||t.unknown!==false||t.forced!==false||typeof t.processId!=='number'||!Number.isSafeInteger(t.processId)||t.processId<1)fail();return t;}
function retainedRef(value:unknown):Ref{const r=rec(value);return ref({path:r.path,sha256:r.sha256});}
export interface SourceCopyOriginalToolFramesInput {
 initialOutput:unknown;finalOutput:unknown;rowLayout:unknown;startLocation:unknown;terminalLocation:unknown;
}
export interface SourceCopyStartFrame {proofOutputDirectory:string;case:string;controllerPid:number;stage:'pre-helper-construction'}
export interface SourceCopyGuardianFrame {guardianExit:0|1;elapsedMs:number;worker:number}
/** Decode separate original transport records. This does not admit native evidence. */
export function decodeSourceCopyOriginalToolFrames(input:SourceCopyOriginalToolFramesInput):{start:SourceCopyStartFrame;terminal:SourceCopyGuardianFrame}{
 const layout=rec(input.rowLayout);keys(layout,['initial','final']);
 const together=layout.initial===0&&layout.final===2,split=layout.initial===1&&layout.final===1;
 if(!together&&!split)fail();
 if(input.startLocation!==(together?'final.output row0':'initial.output row0')||input.terminalLocation!==(together?'final.output row1':'final.output row0'))fail();
 function rows(value:unknown){
  const output=text(value);if(output==='')return [];
  // Only the single terminating newline is transport formatting. Extra blank
  // frames or whitespace outside a JSON record are not silently discarded.
  const lines=(output.endsWith('\n')?output.slice(0,-1):output).split('\n');
  if(lines.some(line=>line.length===0||line!==line.trim()))fail();
  try{return lines.map(line=>rec(JSON.parse(line)));}catch{return fail();}
 }
 const initial=rows(input.initialOutput),final=rows(input.finalOutput);
 if(initial.length!==layout.initial||final.length!==layout.final)fail();
 const start=together?final[0]!:initial[0]!,terminal=together?final[1]!:final[0]!;
 keys(start,['proofOutputDirectory','case','controllerPid','stage']);keys(terminal,['guardianExit','elapsedMs','worker']);
 if(typeof start.proofOutputDirectory!=='string'||!isAbsolute(start.proofOutputDirectory)||resolve(start.proofOutputDirectory)!==start.proofOutputDirectory||typeof start.case!=='string'||!start.case||start.stage!=='pre-helper-construction'||typeof start.controllerPid!=='number'||!Number.isSafeInteger(start.controllerPid)||start.controllerPid<1)fail();
 if(terminal.guardianExit!==0&&terminal.guardianExit!==1||typeof terminal.elapsedMs!=='number'||!Number.isFinite(terminal.elapsedMs)||terminal.elapsedMs<0||terminal.elapsedMs>600000||typeof terminal.worker!=='number'||!Number.isSafeInteger(terminal.worker)||terminal.worker<1)fail();
 return {start:start as unknown as SourceCopyStartFrame,terminal:terminal as unknown as SourceCopyGuardianFrame};
}
// Root selection is requirement authority, not a source literal or caller/env input.
// This fixed tracked binding is already in the whole plan requirementInputs.
async function trustedSourceCopySelection(expected:Context):Promise<{adoption:Ref;actualEvidenceAdmission:Ref}>{
 const planPath=resolve('docs/agents/acceptance/ltm-airlines.json'),bindingRelative='docs/agents/acceptance/ltm-qualified-owner-input-bindings.json';
 const planBytes=readFileSync(planPath);if(hash(planBytes)!==expected.planDigest)fail();
 const plan=rec(JSON.parse(planBytes.toString('utf8')));
 if(!array(plan.requirementInputs).includes(bindingRelative))fail();
 const acceptanceStorePath='./acceptance-store.mjs';const {evidenceStore}=await import(acceptanceStorePath);
 const store=evidenceStore(process.cwd());
 const fingerprintRefusal=(error:unknown):never=>{if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')return fail();throw error;};
 const source=await store.fingerprint(array(plan.sourceInputs).map(text)).catch(fingerprintRefusal),requirements=await store.fingerprint(array(plan.requirementInputs).map(text)).catch(fingerprintRefusal);
 if(source.fingerprint!==expected.sourceFingerprint||requirements.fingerprint!==expected.requirementFingerprint)fail();
 const bindingPath=resolve(bindingRelative),before=lstatSync(bindingPath);
 if(!before.isFile()||before.isSymbolicLink()||before.size<1||before.size>1048576||realpathSync(bindingPath)!==bindingPath)fail();
 const raw=readFileSync(bindingPath),after=lstatSync(bindingPath);
 if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||hash(raw)!==requirements.files[bindingRelative])fail();
 const bindings=rec(JSON.parse(raw.toString('utf8')));if(bindings.version!==1)fail();
 const selected=rec(bindings.currentSourcecopySuccessorSelection);
 keys(selected,['version','kind','adoption','actualEvidenceAdmission']);
 if(selected.version!==1||selected.kind!=='root-selected-format7-sourcecopy-successor')fail();
 const adoption=ref(selected.adoption),audit=ref(selected.actualEvidenceAdmission);
 // Both exact refs must also be independently listed by this requirements binding.
 const inputs=array(bindings.inputs).map(rec);
 for(const chosen of [adoption,audit]){if(inputs.filter(input=>input.path===chosen.path&&input.sha256===chosen.sha256).length!==1)fail();bytes(chosen);}
 json(audit);return {adoption,actualEvidenceAdmission:audit};
}
async function scopedSourceCopy(document:Record<string,unknown>,role:string,expectedContext:Context){
 keys(document,['version','sourceFingerprint','requirementFingerprint','planDigest','role','disposition','adoptedSource','raw','initialTool','actualTool']);
 // This exact Root selection retains original producer context and DTOs. The
 // caller's current whole context is checked separately by the public gate.
 const selection=ref(document.adoptedSource),successor=selection.sha256!=='c61b6a16c14ab3d697d52821572884f069affd76fe85586f173e440d722509d4';
 let successorAudit:Ref|undefined;
 if(successor){const trusted=await trustedSourceCopySelection(expectedContext);if(selection.path!==trusted.adoption.path||selection.sha256!==trusted.adoption.sha256)fail();successorAudit=trusted.actualEvidenceAdmission;}
 const adopted=json(document.adoptedSource);
 if(successorAudit){const joined=retainedRef(adopted.pairAuditDisposition);if(joined.path!==successorAudit.path||joined.sha256!==successorAudit.sha256)fail();}
 if(adopted.version!==1||adopted.kind!==(successor?'root-selected-format7-sourcecopy-successor-adoption':'root-selected-current-producer-complete-sourcecopy-component-adoption'))fail();
 const expected=successor?rec(adopted.readerExpectations):{physicalFormat:6,examinedRows:409,boundComponentCount:60,potentialClosureCount:57,loadedCount:43,rootCount:7,runtimeStaticFiles:965,readerDirectory:'reader6',readerStage:'expected6-reader-prelude-admitted',openCall:'openFormat6Audit'};
 keys(expected,['physicalFormat','examinedRows','boundComponentCount','potentialClosureCount','loadedCount','rootCount','runtimeStaticFiles','readerDirectory','readerStage','openCall']);
 if(successor&&(expected.physicalFormat!==7||expected.readerDirectory!=='reader7'||expected.readerStage!=='expected7-reader-prelude-admitted'||expected.openCall!=='openFormat7Audit'))fail();
 for(const key of ['examinedRows','boundComponentCount','potentialClosureCount','loadedCount','rootCount','runtimeStaticFiles']){const n=expected[key];if(typeof n!=='number'||!Number.isSafeInteger(n)||n<1)fail();}
 if(Number(expected.loadedCount)>Number(expected.potentialClosureCount)||Number(expected.rootCount)>Number(expected.loadedCount)||Number(expected.potentialClosureCount)>Number(expected.boundComponentCount))fail();
 const selected=rec(rec(adopted.proofPair)[role]),proofContext=rec(adopted.proofContext),closure=rec(adopted.componentClosure);
 const sameRef=(actual:unknown,expected:unknown)=>{const a=retainedRef(actual),b=retainedRef(expected);if(a.path!==b.path||a.sha256!==b.sha256)fail();};
 sameRef(document.disposition,selected.disposition);sameRef(document.raw,selected.raw);
 sameRef(document.initialTool,selected.initialTool);sameRef(document.actualTool,selected.actualTool);
 // Read every selected original, including the unmodified transport/status
 // bytes. A resealed substitute cannot choose its own expected hashes.
 for(const value of Object.values(selected))bytes(retainedRef(value));
 const disposition=json(retainedRef(selected.disposition)),raw=json(retainedRef(selected.raw)),initial=json(retainedRef(selected.initialTool)),tool=json(retainedRef(selected.actualTool)),descriptor=json(retainedRef(selected.descriptor)),release=json(retainedRef(selected.executionRelease)),consumed=json(retainedRef(selected.invocationConsumed));
 const proofPlans=rec(proofContext.planDigests),actualTool=rec(disposition.actualTool);
 sameRef(disposition.initialToolOriginal,selected.initialTool);sameRef(disposition.finalToolOriginal,selected.actualTool);
 sameRef(disposition.originalResult,selected.raw);sameRef(disposition.originalRootReconciliation,selected.rootReconciliation);
 if(disposition.output!==dirname(ref(document.raw).path)||actualTool.closed!==true||actualTool.exit!==(role==='source-copy:baseline'?1:0)||actualTool.chunk!==tool.chunk_id||tool.exit_code!==actualTool.exit)fail();
 if(disposition.actualToolShape!=='separate-original-initial-and-final-tool-objects; no synthetic concatenation'||actualTool.initialChunk!==initial.chunk_id||typeof initial.session_id!=='number'||!Number.isSafeInteger(initial.session_id)||initial.session_id<1||actualTool.initialSessionId!==initial.session_id||'exit_code' in initial||'session_id' in tool)fail();
 const {start,terminal:end}=decodeSourceCopyOriginalToolFrames({initialOutput:initial.output,finalOutput:tool.output,rowLayout:disposition.actualOriginalToolRowLayout,startLocation:disposition.startRecordOriginalLocation,terminalLocation:disposition.terminalRecordOriginalLocation});
 if(start.proofOutputDirectory!==disposition.output||start.controllerPid!==disposition.controllerWorker||end.worker!==start.controllerPid||end.guardianExit!==actualTool.exit)fail();
 const otherRole=role==='source-copy:baseline'?'source-copy:reserved':'source-copy:baseline',other=rec(rec(adopted.proofPair)[otherRole]),otherInitial=json(retainedRef(other.initialTool));
 if(initial.session_id===otherInitial.session_id)fail();
 const expectedCase=role==='source-copy:baseline'?'source-copy-baseline-owner-death':'source-copy-reserved-owner-death';
 // The selected producer release has exactly these three original fields. Its pinned
 // driver creates the exclusive consumed marker before helper construction.
 keys(release,['executionAuthorized','descriptorSHA256','operatorCommand']);
 if(start.case!==expectedCase||consumed.case!==expectedCase||consumed.descriptorSHA256!==retainedRef(selected.descriptor).sha256||release.descriptorSHA256!==consumed.descriptorSHA256||release.executionAuthorized!==true||JSON.stringify(release.operatorCommand)!==JSON.stringify(descriptor.operatorCommand))fail();
 if(descriptor.executionAuthorized!==true||descriptor.sourceFingerprint!==proofContext.sourceFingerprint||descriptor.requirementFingerprint!==proofContext.requirementFingerprint||JSON.stringify(descriptor.planDigests)!==JSON.stringify(proofPlans))fail();
 sameRef(descriptor.candidate25,proofContext.candidate);sameRef(descriptor.sourceMaps,proofContext.sourceMaps);
 json(retainedRef(proofContext.candidate));json(retainedRef(proofContext.sourceMaps));
 // All60 bound authority files must still match at the current checkout.
 // Historical proofcontext and later whole context remain separate.
 if(adopted.boundComponentCount!==expected.boundComponentCount||descriptor.boundComponentCount!==expected.boundComponentCount||Object.keys(closure).length!==expected.boundComponentCount||Object.keys(rec(descriptor.boundComponents)).sort().join()!==Object.keys(closure).sort().join())fail();
 for(const [relative,item] of Object.entries(closure)){
  const retained=retainedRef(item);sameRef(rec(descriptor.boundComponents)[relative],item);
  if(isAbsolute(relative)||relative.split('/').some(part=>!part||part==='.'||part==='..'))fail();
  try{if(hash(readFileSync(resolve(relative)))!==retained.sha256)fail();}catch{fail();}
 }
 json(retainedRef(adopted.runtimeClosureMap));json(retainedRef(adopted.pairAuditDisposition));json(retainedRef(adopted.rootTransportReconstruction));
 sameRef(descriptor.componentContract,adopted.componentContract);sameRef(descriptor.captureContract,adopted.captureContract);
 const componentContract=json(retainedRef(adopted.componentContract)),contract=rec(componentContract.boundComponents);
 if(componentContract.boundComponentCount!==expected.boundComponentCount||Object.keys(contract).length!==expected.boundComponentCount||Object.keys(contract).sort().join()!==Object.keys(closure).sort().join())fail();
 for(const [relative,item]of Object.entries(closure))sameRef(contract[relative],item);
 const scope=rec(adopted.scope);
 if(scope.statusEOF!==false||scope.orphanCLIActualExit!=='UNATTESTED'||!text(scope.canaryFinalWaitAndEOF).startsWith('UNATTESTED')||raw.statusEOF!==false||disposition.statusPipeEOFFlag!==false||!text(disposition.orphanCLIExit).startsWith('UNATTESTED')||!text(disposition.canaryFinalExitCodeAndEOF).startsWith('UNATTESTED'))fail();
 if(raw.failure!==null||disposition.failure!==null||raw.productionCoverageMs!==0||typeof raw.freshPostkillNonce!=='string'||raw.freshPostkillNonce.length<16)fail();
 const result=rec(raw.result),node=rec(result.node),census=rec(result.finalCensus),native=rec(census.native),actualCase=rec(result.case),nativeEOF=rec(native.actualEOF);
 if(actualCase.id!==expectedCase||actualCase.family!=='source-copy'||actualCase.control!=='owner-death'||node.code!==-9||node.bothEOF!==true||result.leaderActualExit!==-9||result.canaryAliveAfterCleanup!==true||result.sourceOrDockerExecuted!==false||result.detachedOrphanExitCode!=='not waitable by controller; never invented as0'||native.exit!==0||native.bothEOF!==true||nativeEOF.stdout!==true||nativeEOF.stderr!==true||native.refusal!==null||native.cleanupTerminalUnknown!==false||census.admissionRefusal!==null||array(census.unexpected).length!==0)fail();
 if(disposition.nodeNativeExit!==-9||disposition.nodeEachEOF!==true||disposition.originalReservedLeaderActualWaitExit!==-9||disposition.finalReservedGroupLeaderOnlyBeforeReap!==true||disposition.canaryAliveBeforeOwnCleanup!==true||disposition.postDisarmSignalRefused!==true||disposition.semanticVerdict!==result.verdict)fail();
 const peers=array(raw.allPeerEvidence).map(rec);
 if(peers.length!==2||peers.some(p=>p.eof!==true||p.recvError!==null))fail();
 if(role==='source-copy:baseline'){
  if(result.verdict!=='RED_DETACHED_SURVIVOR'||!peers.every(p=>p.freshChallengeAnswered===true))fail();
 }else if(result.verdict!=='GREEN_CONTAINMENT_ONLY'||array(result.afterReservedGroupSignalLivePeerRoles).length!==0||peers.some(p=>p.freshChallengeAnswered===true))fail();

 // The selected original reader file is an actual prerequisite, not a new audit
 // execution or an assertion that every bound/static file was loaded.
 sameRef(disposition.readerAdmission,selected.readerAdmission);sameRef(disposition.readerContract,selected.readerContract);sameRef(descriptor.readerContract,selected.readerContract);
 const readerBytes=bytes(retainedRef(selected.readerAdmission),65536),reader=rec(JSON.parse(readerBytes.toString('utf8'))),readerContract=json(retainedRef(selected.readerContract));
 const rootReceipt=json(retainedRef(selected.rootReconciliation)),observed=rec(rootReceipt.publicReader),observedCapture=rec(rootReceipt.capture),captureContract=json(retainedRef(adopted.captureContract));
 sameRef(rootReceipt.readerAdmission,selected.readerAdmission);sameRef(rootReceipt.originalResult,selected.raw);sameRef(readerContract.captureContract,adopted.captureContract);
 sameRef(readerContract.checkpoint,proofContext.candidate);sameRef(readerContract.maps,componentContract.currentMaps);sameRef(componentContract.currentCheckpoint,proofContext.candidate);
 if(disposition.sourceFingerprint!==proofContext.sourceFingerprint||disposition.requirementFingerprint!==proofContext.requirementFingerprint||JSON.stringify(disposition.planDigests)!==JSON.stringify(proofPlans)||rootReceipt.sourceMapsOriginalPostExact!==true)fail();
 const readerRole=role==='source-copy:baseline'?'baseline':'candidate-reserved';
 if(reader.version!==1||reader.role!==readerRole||reader.physicalFormat!==expected.physicalFormat||reader.complete!==true||reader.examinedRows!==expected.examinedRows||reader.countersZero!==true||reader.qualificationHours!==0||readerContract.executionAuthorized!==false||readerContract.physicalFormat!==expected.physicalFormat||captureContract.executionAuthorized!==false)fail();
 for(const key of ['physicalFormat','complete','scopeDigest','inventoryDigest','examinedRows','countersZero','fixtureDigest','wrongTag','readonly','extension','projectionControl','elapsedMs'])if(reader[key]!==observed[key])fail();
 if(successor&&(reader.malformedControl!==true||reader.capControl!==true))fail();
 if(reader.wrongTag!==true||reader.readonly!==true||reader.extension!==true||reader.projectionControl!==true||rec(reader.oldReader).reason!=='UNKNOWN_AUTHORITY'||rec(reader.oldAudit).message!=='LTM_SOAK_EFFECT_AUDIT_UNKNOWN_AUTHORITY')fail();
 const fixture=rec(readerContract.fixture);if(reader.fixtureDigest!==retainedRef(fixture.database).sha256)fail();bytes(retainedRef(fixture.input));
 const manifest=json(retainedRef(selected.outputManifest)),manifestFiles=rec(manifest.files);
 if(manifest.outputDirectory!==disposition.output)fail();
 for(const [name,value]of [['result.json',selected.raw],['controller-transport.jsonl',selected.controllerTransport],['status-raw.bin',selected.statusRaw],[`fixture/${expected.readerDirectory}/${expected.readerDirectory}-admission.json`,selected.readerAdmission]])sameRef(manifestFiles[name as string],value);
 sameRef(manifestFiles[`fixture/${expected.readerDirectory}/sealed.sqlite`],{path:resolve(text(disposition.output),`fixture/${expected.readerDirectory}/sealed.sqlite`),sha256:reader.fixtureDigest});
 const roots=array(readerContract.readerRoots).map(text),potential=rec(readerContract.potentialClosure),locations=array(reader.locations).map(rec),parents=array(reader.parents).map(rec),events=array(reader.events).map(rec);
 if(roots.length!==expected.rootCount||JSON.stringify(roots)!==JSON.stringify(componentContract[successor?'readerSemanticRoots':'readerSemanticRoots7'])||Object.keys(potential).length!==expected.potentialClosureCount||locations.length!==expected.loadedCount||parents.length>512||events.length>512)fail();
 for(const [relative,pin]of Object.entries(potential))sameRef(closure[relative],pin);
 const historicalRoot=text(reader.sourceRealpathBase),sourceURLBase=text(reader.sourceURLBase);
 if(sourceURLBase!==pathToFileURL(historicalRoot+'/').href||!isAbsolute(historicalRoot)||resolve(historicalRoot)!==historicalRoot)fail();
 const urls=locations.map(location=>{keys(location,['urlSuffix','realpathRelative']);const relative=text(location.realpathRelative),url=sourceURLBase+text(location.urlSuffix);
  if(!Object.hasOwn(potential,relative)||fileURLToPath(url)!==retainedRef(potential[relative]).path||resolve(historicalRoot,relative)!==retainedRef(potential[relative]).path||url.length>4096)fail();return url;});
 if(new Set(urls).size!==urls.length)fail();
 for(const parent of parents){const names=Object.keys(parent);if(names.length!==1||!['workspaceSuffix','url'].includes(names[0]!))fail();const url='workspaceSuffix'in parent?sourceURLBase+text(parent.workspaceSuffix):text(parent.url);if(url.length>4096||new URL(url).protocol!=='file:')fail();fileURLToPath(url);}
 const index=(value:unknown,length:number)=>{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>=length)return fail();return value;};
 const loaded=new Set<string>(),sameURL=new Set<string>();let eventBytes=0;
 for(const event of events){eventBytes+=Buffer.byteLength(JSON.stringify(event));const at=index(event.location,locations.length),relative=text(locations[at]!.realpathRelative);
  if(event.event==='resolve-return'){keys(event,['event','specifier','parent','location']);if(text(event.specifier).length>4096)fail();if(event.parent!==null)index(event.parent,parents.length);}
  else if(event.event==='load-return'){keys(event,['event','location','format','returnedSourceBytes','returnedSourceDigest']);if(loaded.has(relative)||typeof event.format!=='string'||typeof event.returnedSourceBytes!=='number'||!Number.isSafeInteger(event.returnedSourceBytes)||event.returnedSourceBytes<0||event.returnedSourceBytes>16777216||!/^[a-f0-9]{64}$/.test(text(event.returnedSourceDigest)))fail();loaded.add(relative);}
  else if(event.event==='same-URL-namespace-identity'){keys(event,['event','location','loadCountStable']);if(!roots.includes(relative)||sameURL.has(relative)||!loaded.has(relative)||event.loadCountStable!==true)fail();sameURL.add(relative);}
  else if(event.event==='captured-export-reference'){keys(event,['event','location','name','functionTextDigest']);if(!roots.includes(relative)||!text(event.name)||!/^[a-f0-9]{64}$/.test(text(event.functionTextDigest)))fail();}
  else fail();
 }
 if(eventBytes!==reader.eventBytes||eventBytes>65536||eventBytes!==observedCapture.eventBytes||readerBytes.length!==observedCapture.fullPublicationBytes||events.length!==observedCapture.events||loaded.size!==expected.loadedCount||sameURL.size!==expected.rootCount||roots.some(root=>!loaded.has(root)||!sameURL.has(root))||JSON.stringify([...loaded].sort())!==JSON.stringify(array(observedCapture.actualLoadedWorkspaceSubset).map(text).sort()))fail();
 const calls=array(reader.calls).map(rec),names=['freezeLtmSoakBaseline','encodeSoakEffectClaim','decodeSoakEffectClaim','verifySoakEffects',expected.openCall],elapsed=reader.elapsedMs;let previous=0;
 if(calls.length!==names.length||typeof elapsed!=='number'||!Number.isFinite(elapsed)||elapsed<0||elapsed>=10000)return fail();
 for(const [i,call]of calls.entries()){keys(call,['name','beginMs']);const begin=call.beginMs;if(call.name!==names[i]||typeof begin!=='number'||!Number.isFinite(begin)||begin<previous||begin>elapsed)return fail();previous=begin;}
 if(reader.captureScope!=='PINNED_WORKSPACE_POTENTIAL_CLOSURE_ONLY'||reader.installedRuntimeLoaderProvenance!=='UNATTESTED_NOT_DETAILED'||reader.workerLoaderCache!=='UNATTESTED_PUBLIC_WORKER_ENV_DOES_NOT_PROPAGATE_PARENT_HOOK'||reader.workerEachStreamEOF!=='UNATTESTED_PUBLIC_AUDITOR_IGNORES_STDERR'||scope.installedRuntimeLoaderProvenance!==reader.installedRuntimeLoaderProvenance||scope.childWorkerLoaderCacheIgnoredStderrEOF!=='UNATTESTED'||scope.allBoundOrRuntimeLoadedClaim!==false||scope.boundComponents!==expected.boundComponentCount||scope.runtimeStaticFiles!==expected.runtimeStaticFiles)fail();
 const stdout=text(node.stdout);if(!stdout.endsWith('\n')||node.stderr!=='')fail();const lines=stdout.slice(0,-1).split('\n');if(lines.length!==2||lines.some(line=>!line||line!==line.trim()))fail();
 const admitted=rec(JSON.parse(lines[0]!)),exported=rec(JSON.parse(lines[1]!));keys(admitted,['stage','role','physicalFormat','inventoryDigest','elapsedMs']);keys(exported,['stage','family','flavour','control','pid']);
 const nodeStart=array(raw.allLeaderStatusEvents).map(rec).find(event=>event.event==='node-start');
 if(admitted.stage!==expected.readerStage||admitted.role!==readerRole||admitted.physicalFormat!==expected.physicalFormat||admitted.inventoryDigest!==reader.inventoryDigest||typeof admitted.elapsedMs!=='number'||!Number.isFinite(admitted.elapsedMs)||admitted.elapsedMs<elapsed||admitted.elapsedMs>=10000||exported.stage!=='exported-call-begin'||exported.family!=='source-copy'||exported.flavour!==readerRole||exported.control!=='owner-death'||exported.pid!==nodeStart?.pid)fail();
}
function admissionControl(document:Record<string,unknown>,control:string){
 const raw=json(document.raw);context(raw,{sourceFingerprint:text(document.sourceFingerprint),requirementFingerprint:text(document.requirementFingerprint),planDigest:text(document.planDigest)});
 if(raw.kind!=='qualified-entry-admission-control'||raw.control!==control)fail();terminal(json(document.toolTerminal),1);
 const observed=json(raw.guardianOutput);if(observed.kind!=='actual-guardian-wait'||observed.exitCode!==1||observed.actualWait!==true||observed.bothEOF!==true)fail();
 const refusal=rec(JSON.parse(text(observed.stdout)));if(refusal.kind!=='qualified-ownership-refusal'||refusal.leaderActuallyWaited!==true||refusal.workerBothEOF!==true||refusal.nodeConstructionAttempts!==0||refusal.nodeUnresolved!==false||refusal.completeFailureCleanup!==true||refusal.unknown!==false)fail();
 const release=json(raw.release),profile=json(raw.profile);
 context(release,{sourceFingerprint:text(document.sourceFingerprint),requirementFingerprint:text(document.requirementFingerprint),planDigest:text(document.planDigest)});
 if(rec(release.sourcePins)['scripts/lib/ltm-soak-owned-entry.py']!==raw.guardSHA256||raw.invocationId!==release.invocationId||release.profileDigest!==ref(raw.profile).sha256||raw.guardSHA256!==hash(readFileSync(resolve('scripts/lib/ltm-soak-owned-entry.py')))||typeof observed.processId!=='number'||!Number.isSafeInteger(observed.processId)||observed.processId<1||typeof refusal.leaderProcessId!=='number'||!Number.isSafeInteger(refusal.leaderProcessId)||refusal.leaderProcessId<1||refusal.leaderProcessId===observed.processId||refusal.leaderExitCode!==1||refusal.censusChildrenClosed!==true||refusal.reason!=='qualified-worker-refused')fail();
 const hex=text(refusal.workerStderrHex);if(hex.length>16*1024*1024||hex.length%2||!/^[a-f0-9]*$/.test(hex))fail();
 const detail=rec(JSON.parse(Buffer.from(hex,'hex').toString('utf8')));
 if(detail.kind!=='qualified-entry-refusal'||detail.errorType!=='RuntimeError'||detail.nodeConstructionAttempts!==0||detail.nodeObservation!==null)fail();

 if(control==='changed-executable'){
  if(!['pinned-node-runtime-refused','pinned-docker-executable-refused','pinned-native-executable-refused'].includes(text(detail.reason)))fail();
  if(release.nodeDigest==='f480e325ee0ca9cb9eef00b5ca6057a2a104807a1b073f1bc373a55c67facff5'&&profile.dockerDigest===raw.originalDockerDigest)fail();
 }else if(control==='changed-config'){
  if(!['minimal-docker-config-required','private-docker-config-required','cli-profile-refused'].includes(text(detail.reason))||bytes(raw.changedConfig,4096).toString('utf8')==='{}\n')fail();
 }else if(control==='remote-context'){
  if(detail.reason!=='unix-cli-profile-required'||typeof profile.dockerHost!=='string'||profile.dockerHost.startsWith('unix:///'))fail();
 }else fail();
}
function attempt(value:unknown){const c=rec(value);if(!Array.isArray(c.argv)||c.argv.some(v=>typeof v!=='string')||typeof c.stdout!=='string'||typeof c.stderr!=='string'||typeof c.actualWait!=='boolean'||typeof c.bothEOF!=='boolean'||typeof c.unknown!=='boolean'||c.actualWait===false&&c.exitCode!==null)fail();return c;}
function linkedCommand(raw:Record<string,unknown>,key:string,refKey:string){const index=raw[key];const commands=array(raw.commands);if(typeof index!=='number'||!Number.isSafeInteger(index)||index<0||index>=commands.length)fail();const c=command(commands[Number(index)]);if(text(c.stdout)!==bytes(raw[refKey]).toString('utf8')||!array(c.argv).includes('inspect'))fail();return c;}
function nativeProfile(raw:Record<string,unknown>){const p=rec(raw.profile);if(p.executable!=='/opt/homebrew/Cellar/docker/24.0.2/bin/docker'||p.executableDigest!=='dc27b4d24633529a8cc9b0aa3ad3b861a3f77ffe6b80cd600f5310efde14fa03'||typeof p.dockerHost!=='string'||!p.dockerHost.startsWith('unix:///')||!isAbsolute(text(p.dockerConfig))||bytes(p.config,1024).toString('utf8')!=='{}\n')fail();for(const value of array(raw.commands)){const argv=array(attempt(value).argv);if(argv[0]!==p.executable||argv[1]!=='--host'||argv[2]!==p.dockerHost||argv[3]!=='--config'||argv[4]!==p.dockerConfig)fail();}}
function resourceControl(document:Record<string,unknown>,control:string){
 const raw=json(document.raw);context(raw,{sourceFingerprint:text(document.sourceFingerprint),requirementFingerprint:text(document.requirementFingerprint),planDigest:text(document.planDigest)});
 if(raw.kind!=='qualified-native-resource-control'||raw.control!==control)fail();terminal(json(document.toolTerminal),1);
 const commands=array(raw.commands).map(attempt);if(commands.length<1)fail();nativeProfile(raw);
 if(control==='source-terminal-unknown'){
  linkedCommand(raw,'inspectCommandIndex','inspect');const inspected=inspection(raw.inspect),state=rec(inspected.State);if(inspected.Id!==raw.sourceCid||!/^([a-f0-9]{64})$/.test(text(raw.sourceCid)))fail();
  if(state.Running===false&&state.ExitCode===0&&state.OOMKilled===false&&state.Pid===0)fail();
  if(raw.refusalStage!=='source-terminal'||raw.resourcesPreserved!==true)fail();
 }else if(control==='attach-terminal-unknown'){
  const attachIndex=raw.attachCommandIndex;if(typeof attachIndex!=='number'||!Number.isSafeInteger(attachIndex)||attachIndex<0||attachIndex>=commands.length)fail();const attach=attempt(commands[Number(attachIndex)]);if(!array(attach.argv).includes('--attach')||!array(attach.argv).includes(raw.sourceCid)||attach.actualWait===true&&attach.bothEOF===true&&attach.exitCode===0)fail();
  if(raw.refusalStage!=='attach-terminal'||raw.resourcesPreserved!==true)fail();
 }else{
  linkedCommand(raw,'beforeCommandIndex','before');linkedCommand(raw,'afterCommandIndex','after');const before=inspection(raw.before),after=inspection(raw.after);
  const resourceKind=raw.resourceKind;if(!['container','volume','image'].includes(text(resourceKind)))fail();
  if(control==='container-collision'&&resourceKind!=='container'||control==='volume-collision'&&resourceKind!=='volume'||control==='image-collision'&&resourceKind!=='image')fail();
  const identity=resourceKind==='volume'?'Name':'Id';if(typeof before[identity]!=='string'||before[identity]!==after[identity])fail();
  const protectedIdentity=text(before[identity]),protectedName=text(raw.resourceName);
  if(resourceKind==='container'&&before.Name!=='/'+protectedName||resourceKind==='volume'&&before.Name!==protectedName||resourceKind==='image'&&!array(before.RepoTags).includes(protectedName))fail();
  for(const captured of commands){const argv=array(captured.argv);if(argv.includes('prune')||(argv.includes('rm')||argv.includes('rmi'))&&(argv.includes(protectedIdentity)||argv.includes(protectedName)))fail();}
  if(control==='unknown-cid'){
   const creationIndex=raw.creationCommandIndex;if(typeof creationIndex!=='number'||!Number.isSafeInteger(creationIndex)||creationIndex<0||creationIndex>=commands.length)fail();const created=command(commands[Number(creationIndex)]);if(!array(created.argv).includes('run')&&!array(created.argv).includes('create'))fail();
   if(raw.cidFile!==null&&/^[a-f0-9]{64}\n?$/.test(bytes(raw.cidFile,1024).toString('ascii')))fail();
   if(raw.cidFile===null&&created.exitCode===0)fail();
   if(raw.refusalStage!=='creation-cid')fail();
  }else if(['container-collision','volume-collision','image-collision','unrelated-resource'].includes(control)){
   if(raw.refusalStage!=='preexisting-resource')fail();
   if(control==='container-collision'){if(raw.creationAttempted!==true||!commands.some(c=>{const argv=array(c.argv);return (argv.includes('run')||argv.includes('create'))&&argv.includes(protectedName)&&c.exitCode!==0;}))fail();}
   else if(raw.creationAttempted!==false)fail();
  }else fail();
 }
}
function internalOwnerSource(document:Record<string,unknown>,raw:Record<string,unknown>){
 const pinned='02314111ba5b27dd1c8a374163dbc30be3ff899da10f7fade3a0b0c3faa15f87';
 if(ref(document.componentSource).sha256!==pinned||raw.guardSHA256!==pinned)fail();
 const receiptDigest=raw.case==='closed-output-live'?'467432a2c7c733e8d4f23f2b71aa17f5b935982855a6ff9748ddb82120a5989e':raw.case==='census-held-output'?'4cec6d89b7255a54b9f93938af70ca67e8fd9f5cc0ad88fb02cc989b0b97fafe':null;
 if(!receiptDigest||ref(document.disposition).sha256!==receiptDigest)fail();
 const receipt=json(document.disposition);if(receipt.actualToolExitCode!==0)fail();
 // Only these immutable receipts select a historical schema. Generic terminal
 // admission remains strict; missing flags are never filled or normalized.
 const copyKey=raw.case==='closed-output-live'?'preserved':'copy';
 const retained=array(receipt.artifacts).map(value=>{const item=rec(value),original=retainedRef(item.original),copy=retainedRef(item[copyKey]);if(original.sha256!==copy.sha256)fail();return {original,copy};});
 const same=(a:unknown,b:unknown):boolean=>{if(a===b)return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((value,index)=>same(value,b[index]));const left=rec(a),right=rec(b),names=Object.keys(left);return names.length===Object.keys(right).length&&names.every(key=>Object.hasOwn(right,key)&&same(left[key],right[key]));};
 const selected=(suffix:string)=>{const matches=retained.filter(item=>item.original.path.endsWith(suffix));if(matches.length!==1)fail();return matches[0]!.copy;};
 for(const observed of [ref(document.raw),ref(document.toolTerminal),ref(document.componentSource)])if(!retained.some(item=>item.copy.path===observed.path&&item.copy.sha256===observed.sha256))fail();
 const outerTerminal=json(selected('/terminal.json')),census=json(selected('/final-census.json')),start=json(selected('/start.json'));
 const tool=json(retainedRef(receipt.actualTool));let output:unknown;
 if(raw.case==='closed-output-live'){
  if(tool.kind!=='Root-observed-actual-tool-result'||tool.exit_code!==0||Object.hasOwn(tool,'session_id'))fail();output=JSON.parse(text(tool.output));
 }else{
  if(tool.kind!=='Root-observed-actual-exec-session-terminal'||tool.actualExitCode!==0)fail();const initial=rec(tool.initialToolResult),last=rec(tool.terminalToolResult);
  if(initial.session_id!==tool.sessionId||!Number.isSafeInteger(tool.sessionId)||last.exit_code!==0||Object.hasOwn(last,'session_id')||text(initial.output)+text(last.output)!==tool.combinedOutput)fail();output=JSON.parse(text(tool.combinedOutput));
 }
 const outer=rec(output);
 if(!same(outer,receipt.outer)||outer.kind!=='actual-private-control-owner'||outer.actualWait!==true||outer.exitCode!==0||outer.authorityDisarmed!==true||outer.transportEOF!==true||outer.softSent!==false||outer.hardSent!==false||outer.unknown!==false||array(outer.signalErrors).length||!Number.isSafeInteger(outer.leaderProcessId))fail();
 if(outerTerminal.actualChildWait!==true||outerTerminal.childExitCode!==0||outerTerminal.bothEOF!==true||rec(outerTerminal.eof).stdout!==true||rec(outerTerminal.eof).stderr!==true||outerTerminal.spawnAdmissionClosed!==true||outerTerminal.failure!==null||outerTerminal.childProcessId!==raw.processId||start.childPid!==raw.processId||start.reservedLeaderPid!==outer.leaderProcessId||start.reservedGroup!==outer.leaderProcessId||raw.groupId!==outer.leaderProcessId||!same(outerTerminal.census,census))fail();
 if(census.constructionAttempted!==true||census.exitCode!==0||census.actualWait!==true||census.bothEOF!==true||census.stdoutEOF!==true||census.stderrEOF!==true||census.killed!==false||census.spawnAdmissionClosed!==true||census.error!==null||census.admitted!==true||census.unknown!==false||array(census.unexpected).length||!same(census.command,['/bin/ps','-axo','pid=,pgid='])||!Number.isSafeInteger(census.processId)||census.processId===outer.leaderProcessId||text(census.stderrHex)!=='')fail();
 const hex=text(census.stdoutHex);if(!/^(?:[a-f0-9]{2})+$/.test(hex))fail();const native=Buffer.from(hex,'hex');if(native.length!==census.bytes)fail();const members:number[]=[];
 for(const line of native.toString('ascii').trimEnd().split('\n')){if(!/^\s*\d+\s+\d+\s*$/.test(line))fail();const [pid,group]=line.trim().split(/\s+/).map(Number);if(group===outer.leaderProcessId)members.push(pid!);}
 if(!same(members,census.members)||!same(members,[outer.leaderProcessId,census.processId]))fail();
 const observed=json(document.toolTerminal);
 if(raw.case==='closed-output-live'){
  if(!same(observed,raw.node)||observed.actualWait!==true||observed.bothEOF!==true||observed.stdoutEOF!==true||observed.stderrEOF!==true||observed.exitCode!==0||observed.returnCode!==0||observed.signal!==null||!Number.isSafeInteger(observed.processId)||Number(observed.processId)<1||observed.termRequestsSent!==0)fail();
 }else if(!same(observed,outerTerminal))fail();

 const original=bytes(document.componentSource).toString('utf8'),current=readFileSync(resolve('scripts/lib/ltm-soak-owned-entry.py'),'utf8');
 // Compare the complete Python function source, including nested bodies. The
 // immutable snapshot is independently pinned; a full-file change elsewhere
 // does not relabel historical native observations as current executions.
 function routine(source:string,name:string){const lines=source.split('\n'),start=lines.findIndex(line=>new RegExp('^ *def '+name+'\\(').test(line));if(start<0)fail();const indent=lines[start].length-lines[start].trimStart().length;let end=start+1;while(end<lines.length){const line=lines[end];if(line.trim()&&line.length-line.trimStart().length<=indent)break;end++;}return lines.slice(start,end).join('\n').trimEnd();}
 for(const name of ['state','put','publish','forward_term','collect_node','signal_owned','step_census','kill_census','census_record','fixed_census'])if(routine(original,name)!==routine(current,name))fail();
}
function nativeControl(document:Record<string,unknown>,role:string){
 if(role.startsWith('source-copy:'))return fail(); // async public path performs trusted requirement admission
 const control=role.slice('native:'.length);
 if(['changed-executable','changed-config','remote-context'].includes(control))return admissionControl(document,control);
 if(['source-terminal-unknown','attach-terminal-unknown','container-collision','volume-collision','image-collision','unrelated-resource','unknown-cid'].includes(control))return resourceControl(document,control);
 const raw=json(document.raw);
 if(document.expectedExit!==0&&document.expectedExit!==1)fail();
 if(document.kind==='qualified-internal-owner-control'){
  if(document.expectedExit!==0)fail();internalOwnerSource(document,raw);
  if(raw.kind!=='private-source-bound-internal-owner-control'||raw.failure!==null)fail();
  if(control==='census-timeout'){
   const refused=rec(raw.atAdmissionDeadline),cleanup=rec(raw.cleanup);if(refused.actualWait!==true||refused.bothEOF!==false||refused.unknown!==true||refused.admitted!==false||cleanup.actualWait!==true||cleanup.bothEOF!==true)fail();
   // This proves an expected rejected acquisition and later fixture cleanup,
   // not a successful census or production /bin/ps timeout.
   if(raw.case!=='census-held-output')fail();
  }else if(control==='closed-pipes-live-child'){
   const node=rec(raw.node);if(raw.case!=='closed-output-live'||node.actualWait!==true||node.bothEOF!==true||node.returnCode!==0||typeof raw.elapsedMs!=='number'||raw.elapsedMs<400)fail();
  }else fail();return;
 }
 terminal(json(document.toolTerminal),Number(document.expectedExit));
 if(raw.failure!==null)fail();const result=rec(raw.result),node=rec(result.node),census=rec(result.finalCensus),native=rec(census.native);
 if(!Number.isSafeInteger(result.leaderActualExit)||node.event!=='node-closed'||node.bothEOF!==true||!Number.isSafeInteger(node.code)||result.canaryAliveAfterCleanup!==true||census.admissionRefusal!==null||native.exit!==0||native.bothEOF!==true||native.refusal!==null||native.cleanupTerminalUnknown!==false||array(census.unexpected).length!==0)fail();
 const expectedControl=control==='constructor-refusal'?'constructor':control==='held-pipes'?'missing-eof':control==='self-detach'?'selfdetach':control;
 if(document.control!==control||rec(result.case).control!==expectedControl||result.verdict!==document.expectedVerdict||!['GREEN_CONTAINMENT_ONLY','CONTROL_REFUSAL_CONFIRMED','UNKNOWN_EXPECTED_REFUSAL'].includes(text(document.expectedVerdict)))fail();
 if(control.startsWith('coordinator-')&&rec(result.case).family!=='actual-coordinator')fail();
}
function command(value:unknown){const c=rec(value);if(!Array.isArray(c.argv)||c.argv.length<1||c.argv.length>512||c.argv.some(v=>typeof v!=='string')||typeof c.stdout!=='string'||typeof c.stderr!=='string'||c.actualWait!==true||c.bothEOF!==true||c.unknown!==false||!Number.isSafeInteger(c.exitCode))fail();return c;}
function inspection(value:unknown){const parsed:unknown=JSON.parse(bytes(value).toString('utf8'));if(!Array.isArray(parsed)||parsed.length!==1)fail();return rec(array(parsed)[0]);}
function route(document:Record<string,unknown>,role:string){
 const raw=json(document.raw);context(raw,{sourceFingerprint:text(document.sourceFingerprint),requirementFingerprint:text(document.requirementFingerprint),planDigest:text(document.planDigest)});if(raw.version!==1||raw.kind!=='qualified-native-route-observation'||raw.route!==role.slice(6)||!Array.isArray(raw.commands)||raw.commands.length<1||raw.commands.length>2048)fail();
 const commands=array(raw.commands).map(command);terminal(json(document.toolTerminal),0);
 const operations=commands.map(c=>(c.argv as string[]).slice(1).filter(a=>!a.startsWith('--')).join(' '));
 if(role==='route:source-copy-four-sites'){
  if(!Array.isArray(raw.copies)||raw.copies.length!==6)fail();
  const bindings=array(raw.bindings).map(value=>{bytes(value);return readQualifiedBinding(ref(value).path);});
  if(bindings.length!==2||bindings.filter(b=>b.expected.entry==='controlled').length!==1||bindings.filter(b=>b.expected.entry==='production').length!==1)fail();
  const observed=new Map<string,string[]>();
  const sites=new Set(array(raw.copies).map(value=>{const c=rec(value);const bound=bindings.find(b=>b.expected.entry===c.entry);if(!bound||c.invocationId!==bound.expected.invocationId)fail();
   if(!['controlled-before-quiet','baseline-copy','interruption-copy','final-copy'].includes(String(c.site))||typeof c.databaseDigest!=='string'||!/^[a-f0-9]{64}$/.test(c.databaseDigest)||!/^sha256:[a-f0-9]{64}$/.test(String(c.imageId))||!/^[a-f0-9]{64}$/.test(String(c.sourceCid)))fail();
   const copy=json(c.receipt),receipt=rec(copy.sourceReceipt);context(receipt,{sourceFingerprint:text(document.sourceFingerprint),requirementFingerprint:text(document.requirementFingerprint),planDigest:text(document.planDigest)});
   if(copy.normalizedDigest!==c.databaseDigest||receipt.containerId!==c.sourceCid||receipt.imageId!==c.imageId||array(receipt.commands).length<1)fail();
   const branch=text(c.entry);observed.set(branch,[...(observed.get(branch)??[]),text(c.site)]);return c.site;
  }));if(sites.size!==4||observed.get('controlled')?.sort().join(',')!=='baseline-copy,controlled-before-quiet,final-copy'||observed.get('production')?.sort().join(',')!=='baseline-copy,final-copy,interruption-copy')fail();
  for(const operation of ['inspect','exec','cp','run','rm'])if(!operations.some(s=>s.split(' ').includes(operation)))fail();
 }else if(role==='route:native-cli-profile'||role==='route:portable-cli-profile'){
  const profile=rec(raw.profile);if(typeof profile.executable!=='string'||!isAbsolute(profile.executable)||!/^[a-f0-9]{64}$/.test(String(profile.executableDigest))||typeof profile.dockerHost!=='string'||!profile.dockerHost.startsWith('unix://')||!isAbsolute(String(profile.dockerConfig)))fail();
  if(bytes(profile.config,1024).toString('utf8')!=='{}\n')fail();
  for(const c of commands){const argv=c.argv as string[];if(argv[0]!==profile.executable||argv[1]!=='--host'||argv[2]!==profile.dockerHost||argv[3]!=='--config'||argv[4]!==profile.dockerConfig)fail();}
  for(const operation of ['inspect','exec','cp','start'])if(!operations.some(s=>s.split(' ').includes(operation)))fail();
 }else if(role==='route:source-attach'){
  const inspect=inspection(raw.inspect),state=rec(inspect.State),attach=command(raw.attach);
  if(inspect.Id!==raw.sourceCid||state.Running!==false||state.ExitCode!==0||state.OOMKilled!==false||state.Pid!==0||attach.exitCode!==0||!(attach.argv as string[]).includes('--attach')||!(attach.argv as string[]).includes(String(raw.sourceCid)))fail();
  const shutdown=bytes(raw.shutdown);if(!shutdown.toString('utf8').includes('shutdown-complete'))fail();
 }else if(role==='route:cid-cleanup'){
  bytes(raw.binding);const bound=readQualifiedBinding(ref(raw.binding).path);if(bound.expected.entry!=='portable')fail();context(bound.expected,{sourceFingerprint:text(document.sourceFingerprint),requirementFingerprint:text(document.requirementFingerprint),planDigest:text(document.planDigest)});
  const capsule=rec(JSON.parse(bytes({path:bound.paths.capsule,sha256:bound.expected.capsuleDigest},16*1024*1024).toString('utf8'))),owned=rec(capsule.qualifiedOwnership);
  if(owned.processOwnership!=='reserved-supervisor'||raw.invocationId!==bound.expected.invocationId||owned.imageId!==rec(capsule.image).id)fail();nativeProfile(raw);
  const journal=new Set(commands.map(c=>JSON.stringify(c)));const observed=(value:unknown)=>{if(!journal.has(JSON.stringify(value)))return fail();return command(value);};
  let writerProof:Record<string,unknown>|null=null,writerUsername:string|null=null;
  if(capsule.portable!==undefined){
   if(rec(capsule.portable).kind!=='functional-portable-recovery')fail();
   const names=['offline-provisioning','writer-exclusion','original-service','original-before-kill','original-after-kill','stopped-restore','restored-provisioning','restored-first-start','restored-second-start','authorized-resume'];
   const proofs=array(capsule.proofs).map(rec);if(proofs.length!==names.length||proofs.map(proof=>text(proof.name)).sort().join(',')!==names.sort().join(','))fail();
   for(const proof of proofs){keys(proof,['name','path','sha256']);const reference=ref({path:proof.path,sha256:proof.sha256});if(dirname(reference.path)!==dirname(bound.paths.capsule))fail();const content=bytes(reference,16*1024*1024);
    if(proof.name==='writer-exclusion')writerProof=rec(JSON.parse(content.toString('utf8')));
    if(proof.name==='offline-provisioning'){const accounts=array(rec(JSON.parse(content.toString('utf8'))).accounts);if(accounts.length<3)fail();writerUsername=text(rec(accounts[2]).username);if(!writerUsername)fail();}
   }
   if(!writerProof||!writerUsername)fail();
  }
  const exclusionKinds=new Set<string>();let exclusionPrefix:string|null=null,offlineName:string|null=null;
  const registered=array(owned.containers).map(rec),containers=array(raw.containers);if(containers.length!==registered.length||!containers.length)fail();const ids=new Set();
  for(const value of containers){const c=rec(value),cid=bytes(c.cidFile,65).toString('ascii').trim(),registeredContainer=registered.find(row=>row.cid===cid);if(!registeredContainer)return fail();if(!/^[a-f0-9]{64}$/.test(cid)||ids.has(cid)||ref(c.cidFile).path!==registeredContainer.cidFile)fail();ids.add(cid);
   const created=observed(c.creation),argv=array(created.argv),body=argv.slice(5);if(hash(Buffer.from(JSON.stringify(body)))!==registeredContainer.commandDigest||!body.includes('--cidfile')||!body.includes(ref(c.cidFile).path)||!body.includes(registeredContainer.name))fail();
   if(created.exitCode!==0){
    // A positive cidfile proves creation even when the application deliberately
    // refuses a second writer. Keep that raw nonzero command in the registry.
    if(created.exitCode!==1||created.signal!==null||body[0]!=='run'||body[body.indexOf('--name')+1]!==registeredContainer.name||registeredContainer.autoRemove!==true||!body.includes('--rm')||!text(created.stderr).includes('Another authority process owns')||c.absentInspection===undefined)fail();
    const name=text(registeredContainer.name),imageIndex=body.indexOf(owned.imageId);if(imageIndex<0||body.filter(value=>value===owned.imageId).length!==1)fail();
    if(writerProof){
     const tail=body.slice(imageIndex+1);
     if(name.endsWith('-second-writer')&&tail.length===0){if(writerProof.serviceExitCode!==created.exitCode||exclusionKinds.has('service'))fail();exclusionKinds.add('service');exclusionPrefix=name.slice(0,-'-second-writer'.length);}
     else if(/-cli-[0-9]+$/.test(name)&&body.includes('-i')&&JSON.stringify(tail)===JSON.stringify(['node','--import','tsx','scripts/product-identity.ts','disable','--username',writerUsername])){if(writerProof.offlineExitCode!==created.exitCode||exclusionKinds.has('offline'))fail();exclusionKinds.add('offline');offlineName=name;}
     else fail();
    }else if(!name.endsWith('-second-writer')||body.at(-1)!==owned.imageId||!array(capsule.checks).some(value=>{const check=rec(value);return check.id==='writer-exclusion'&&check.status==='passed'&&check.offlineCliRejected===true&&check.secondApplicationRejected===true;}))fail();
   }
   if(c.absentInspection!==undefined){const absent=observed(c.absentInspection);if(absent.exitCode===0||!/No such (object|container)/i.test(text(absent.stderr))||!array(absent.argv).includes(cid)||registeredContainer.autoRemove!==true&&registeredContainer.removedExplicit!==true)fail();}
   else{const inspected=inspection(c.inspect);if(inspected.Id!==cid||inspected.Name!=='/'+text(registeredContainer.name)||inspected.Image!==owned.imageId||rec(rec(inspected.Config).Labels)['airline-ops-lab.qualification']!==capsule.invocation)fail();const removal=observed(c.removal);if(removal.exitCode!==0||!array(removal.argv).includes('rm')||array(removal.argv).at(-1)!==cid)fail();}
  }
  if(writerProof&&(exclusionKinds.size!==2||!exclusionPrefix||!offlineName||!offlineName.startsWith(exclusionPrefix+'-cli-')))fail();
  const volumes=array(raw.volumes),registeredVolumes=array(owned.volumes);if(volumes.length!==registeredVolumes.length||!volumes.length||array(raw.images).length!==1)fail();
  for(const value of volumes){const c=rec(value),before=inspection(c.before),removed=observed(c.removal);if(!registeredVolumes.includes(before.Name)||rec(before.Labels)['airline-ops-lab.qualification']!==capsule.invocation||removed.exitCode!==0||!array(removed.argv).includes('volume')||!array(removed.argv).includes('rm')||array(removed.argv).at(-1)!==before.Name)fail();}
  const image=rec(array(raw.images)[0]),before=observed(image.before),removed=observed(image.removal);if(text(before.stdout).trim()!==owned.imageId||!array(before.argv).includes(owned.imageTag)||removed.exitCode!==0||!array(removed.argv).includes('image')||!array(removed.argv).includes('rm')||array(removed.argv).at(-1)!==owned.imageTag)fail();
 }else if(role==='route:resume-ancestry'){
  const prior=readQualifiedBinding(ref(raw.priorBinding).path),current=readQualifiedBinding(ref(raw.currentBinding).path);bytes(raw.priorBinding);bytes(raw.currentBinding);
  if(!['controlled','production'].includes(prior.expected.entry)||current.expected.entry!=='resume'||raw.carriedCoverageMs!==0||raw.priorCapsuleDigest!==prior.expected.capsuleDigest||raw.currentCapsuleDigest!==current.expected.capsuleDigest)fail();bytes(raw.checkpoint);
 }else fail();
}

function targetedNegative(control:string,bad:Record<string,unknown>,valid:ReturnType<typeof readQualifiedBinding>){
 const paths=rec(bad.paths),expect=rec(bad.expected);
 const part=(name:'sidecar'|'toolTerminal'|'observerTerminal'|'capsule')=>json({path:paths[name],sha256:expect[name==='toolTerminal'?'toolTerminalDigest':name==='observerTerminal'?'observerTerminalDigest':name+'Digest']});
 if(['missing','guardian-missing','portable-missing'].includes(control)){
  try{lstatSync(text(paths.toolTerminal));}catch(error){if(error&&typeof error==='object'&&'code' in error&&error.code==='ENOENT')return;throw error;}return fail();
 }
 if(control==='cap'){if(bytes({path:paths.sidecar,sha256:expect.sidecarDigest}).length<=1024*1024)fail();return;}
 const side=part('sidecar'),tool=part('toolTerminal');
 if(control==='guardian-failed'){if(tool.exitCode===0&&tool.signal===null)fail();return;}
 if(control==='guardian-unknown'){if(tool.unknown!==true)fail();return;}
 if(control==='missing-eof'){if(tool.bothEOF!==false&&rec(side.nodeTerminal).bothEOF!==false)fail();return;}
 if(control==='missing-wait'){if(tool.actualWait!==false&&rec(side.workerTerminal).actualWait!==false)fail();return;}
 if(control==='replay'||control==='portable-replay'){if(side.invocationId===valid.expected.invocationId&&side.releaseDigest===valid.expected.releaseDigest)fail();return;}
 if(control==='mixed'||control==='portable-mixed'){if(side.capsuleDigest===valid.expected.capsuleDigest&&tool.sidecarDigest===valid.expected.sidecarDigest)fail();return;}
 if(control==='ordinary-portable'){if(side.entry==='portable'&&side.processOwnership==='reserved-supervisor')fail();return;}
 if(control==='portable-source'){if(side.sourceFingerprint===valid.expected.sourceFingerprint)fail();return;}
 if(control==='portable-context'){if(side.sourceFingerprint===valid.expected.sourceFingerprint&&side.requirementFingerprint===valid.expected.requirementFingerprint&&side.planDigest===valid.expected.planDigest)fail();return;}
 if(control==='portable-image'){
  const original=rec(JSON.parse(bytes({path:valid.paths.capsule,sha256:valid.expected.capsuleDigest}).toString('utf8')));
  if(rec(part('capsule').image).id===rec(original.image).id)fail();return;
 }
 if(control==='prior-portable-digest'){if(expect.capsuleDigest===valid.expected.capsuleDigest)fail();return;}
 return fail();
}

/** This is a case-specific evidence gate, not a producer of native observations.
 * Full positive soak/portable semantics run through their existing verifiers.
 * Every case remains pending until its real raw observations and controls exist. */
export async function verifyQualifiedCaseInventory(index:Record<string,unknown>,expected:Context){
 if(index.version!==2||!Array.isArray(index.cases)||index.cases.length!==12)fail();context(index,expected);
 const required=Object.keys(QUALIFIED_CASE_ROLES).sort(),requested=new Set<string>();
 // Validate the entire closed ID set before opening any witness file.
 for(const item of array(index.cases)){const link=rec(item);keys(link,['id','inventory']);if(typeof link.id!=='string'||!Object.hasOwn(QUALIFIED_CASE_ROLES,link.id)||requested.has(link.id))fail();requested.add(text(link.id));}
 if([...requested].sort().join(',')!==required.join(','))fail();
 const seen=new Set<string>(),validated=new Set<string>();
 for(const item of array(index.cases)){const link=rec(item);keys(link,['id','inventory']);const c=json(link.inventory);keys(c,['id','proofs']);if(c.id!==link.id)fail();if(typeof c.id!=='string'||!Object.hasOwn(QUALIFIED_CASE_ROLES,c.id)||seen.has(text(c.id)))fail();seen.add(text(c.id));
  const roles=QUALIFIED_CASE_ROLES[c.id as keyof typeof QUALIFIED_CASE_ROLES];if(!Array.isArray(c.proofs)||c.proofs.length!==roles.length)fail();const provided=new Set<string>();
  for(const value of array(c.proofs)){const p=rec(value);keys(p,['role','witness']);if(typeof p.role!=='string'||!(roles as readonly string[]).includes(p.role)||provided.has(text(p.role)))fail();provided.add(text(p.role));
   const reference=ref(p.witness),identity=`${p.role}:${reference.sha256}`;if(validated.has(identity))continue;await verifyQualifiedCaseWitness(text(p.role),p.witness,expected);
   validated.add(identity);
  }
 }
 if([...seen].sort().join(',')!==required.join(','))fail();
 return {version:2,kind:'qualified-case-inventory' as const,cases:seen.size,proofs:validated.size,productionCoverageMs:0 as const};
}

// The externally observed release chooses this host's native CLI. Capsule
// self-consistency alone cannot choose an executable, digest or configuration.
function journalNativeProfile(witness:Record<string,unknown>,bound:ReturnType<typeof readQualifiedBinding>,owned:Record<string,unknown>){
 const releaseRef=ref(witness.nativeRelease);if(releaseRef.sha256!==bound.expected.releaseDigest)fail();
 const release=json(releaseRef);context(release,bound.expected);
 if(release.version!==1||release.executionAuthorized!==true||release.entry!=='portable'||release.invocationId!==bound.expected.invocationId||release.capsulePath!==bound.paths.capsule)fail();
 const profileRef=ref(witness.nativeProfile);if(profileRef.path!==release.profilePath||profileRef.sha256!==release.profileDigest)fail();
 const profile=json(profileRef);keys(profile,['dockerExecutable','dockerDigest','dockerHost','dockerConfig']);
 if(!isAbsolute(text(profile.dockerExecutable))||!/^[a-f0-9]{64}$/.test(text(profile.dockerDigest))||!text(profile.dockerHost).startsWith('unix:///')||!isAbsolute(text(profile.dockerConfig)))fail();
 const cli=rec(owned.dockerCLI);
 if(cli.path!==profile.dockerExecutable||cli.sha256!==profile.dockerDigest||owned.dockerHost!==profile.dockerHost||owned.dockerConfigPath!==profile.dockerConfig)fail();
 const configRef=ref(witness.minimalConfig);
 const directory=lstatSync(text(profile.dockerConfig));if(!directory.isDirectory()||directory.isSymbolicLink()||(directory.mode&0o777)!==0o700||directory.uid!==process.getuid?.()||realpathSync(text(profile.dockerConfig))!==profile.dockerConfig)fail();
 // Admit only the independently retained original three-byte safe config.
 // Never copy or dump arbitrary configuration as journal output.
 if(configRef.path!==resolve(text(profile.dockerConfig),'config.json')||configRef.sha256!==hash(Buffer.from('{}\n'))||bytes(configRef,3).toString('utf8')!=='{}\n')fail();
 const pins=rec(release.sourcePins);
 for(const path of ['scripts/verify-ui-platform-container.mjs','scripts/lib/ltm-qualified-native-journal.mjs'])if(pins[path]!==hash(readFileSync(resolve(path))))fail();
}

export async function verifyQualifiedCaseWitness(role:string,witnessReference:unknown,expected:Context){
 if(!Object.values(QUALIFIED_CASE_ROLES).some(roles=>(roles as readonly string[]).includes(role)))fail();
 const witness=json(witnessReference);if(witness.role!==role)fail();context(witness,expected);
 const journalRoute=role==='route:portable-cli-profile'||role==='route:cid-cleanup';
 if(witness.version!==(journalRoute?2:1))fail();
 if(journalRoute){
  bytes(witness.binding);const bound=readQualifiedBinding(ref(witness.binding).path);context(bound.expected,expected);
  if(bound.expected.entry!=='portable'||ref(witness.toolTerminal).path!==bound.paths.observerTerminal||ref(witness.toolTerminal).sha256!==bound.expected.observerTerminalDigest)fail();
  terminal(json(witness.toolTerminal),0);
  const capsule=json({path:bound.paths.capsule,sha256:bound.expected.capsuleDigest});
  if(capsule.invocation===bound.expected.invocationId)fail();
  journalNativeProfile(witness,bound,rec(capsule.qualifiedOwnership));
  const modulePath='./ltm-qualified-native-journal.mjs';
  const {verifyQualifiedPortableNativeJournal}=await import(modulePath);
  const journal=verifyQualifiedPortableNativeJournal(capsule,bound.paths.capsule,expected);
  if(ref(witness.nativeJournal).sha256!==journal.owned.nativeJournal.sha256||ref(witness.nativeJournal).path!==journal.owned.nativeJournal.path)fail();
  return;
 }
   if(role.startsWith('entry:')){
    bytes(witness.binding);const bound=readQualifiedBinding(ref(witness.binding).path);context(bound.expected,expected);if(bound.expected.entry!==role.slice(6))fail();
    if(bound.expected.entry==='production'){const {verifyLtmSoakCli}=await import('../verify-ltm-soak.ts');await verifyLtmSoakCli(['--qualified-binding',ref(witness.binding).path]);}
    if(bound.expected.entry==='portable'){const {verifyLtmPortableResult}=await import('../verify-ltm-portable.ts');await verifyLtmPortableResult(bound.paths.capsule,expected);}
   }else if(role.startsWith('refusal:')){
    if(witness.control!==role.slice(8))fail();
    bytes(witness.validBinding);const valid=readQualifiedBinding(ref(witness.validBinding).path);context(valid.expected,expected);
    bytes(witness.binding);const bad=json(witness.binding),paths=rec(bad.paths);
    const admittedPaths={capsule:text(paths.capsule),sidecar:text(paths.sidecar),toolTerminal:text(paths.toolTerminal),observerTerminal:text(paths.observerTerminal)};
    let refused=false;
    if(['source-context','requirements-context','plan-context'].includes(text(witness.control))){
     if(witness.fixtureKind!=='controlled-soak-composition-negative')fail();
     const changed=readQualifiedBinding(ref(witness.binding).path);const axis=witness.control==='source-context'?'sourceFingerprint':witness.control==='requirements-context'?'requirementFingerprint':'planDigest';
     for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if((changed.expected[key]!==valid.expected[key])!==(key===axis))fail();
     const {verifyLtmSoakCli}=await import('../verify-ltm-soak.ts');
     try{await verifyLtmSoakCli(['--qualified-binding',ref(witness.binding).path]);}catch(error){if(error instanceof Error&&error.message==='Qualified ownership context refused')refused=true;else throw error;}
    }else if(witness.control==='direct-writer-as-coordinator'){
     if(witness.fixtureKind!=='controlled-soak-composition-negative')fail();
     const {verifyLtmSoakCli}=await import('../verify-ltm-soak.ts');
     try{await verifyLtmSoakCli(['--qualified-binding',ref(witness.binding).path]);}catch(error){if(error instanceof Error&&error.message==='Completed production entry required')refused=true;else throw error;}
    }else{
     if(witness.fixtureKind!=='controlled-ownership-file-negative')fail();
     targetedNegative(text(witness.control),bad,valid);
     // The independent, valid current expectation is reused. A self-consistent
     // old/mixed binding cannot choose its own expected capsule or invocation.
     try{verifyQualifiedOwnership(admittedPaths,valid.expected);}catch(error){if(error instanceof Error&&error.message==='Qualified ownership evidence refused')refused=true;else if(error&&typeof error==='object'&&'code' in error&&error.code==='ENOENT'&&['missing','guardian-missing','portable-missing'].includes(text(witness.control)))refused=true;else throw error;}
    }
    if(!refused)fail();
   }else if(role.startsWith('source-copy:'))await scopedSourceCopy(witness,role,expected);
   else if(role.startsWith('native:'))nativeControl(witness,role);
   else if(role.startsWith('route:'))route(witness,role);else fail();
}
