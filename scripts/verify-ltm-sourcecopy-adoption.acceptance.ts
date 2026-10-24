// Explicit artifact-backed acceptance. Not discovered by the default test runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const hash='a'.repeat(64);
const sha=(raw:Uint8Array)=>createHash('sha256').update(raw).digest('hex');
// Exact retained native artifacts are read here; this file gate launches no child.
// Same fixed requirement authority as production; no environment selection.
const rootPlanBytes=readFileSync(resolve('docs/agents/acceptance/ltm-airlines.json'));
const rootPlan=JSON.parse(rootPlanBytes.toString('utf8'));
const acceptanceStorePath='./lib/acceptance-store.mjs';const {evidenceStore}=await import(acceptanceStorePath);
const rootStore=evidenceStore(process.cwd());
const sourceAuthority=await rootStore.fingerprint(rootPlan.sourceInputs),requirementAuthority=await rootStore.fingerprint(rootPlan.requirementInputs);
const currentContext={sourceFingerprint:sourceAuthority.fingerprint,requirementFingerprint:requirementAuthority.fingerprint,planDigest:sha(rootPlanBytes)};
const rootBindings=JSON.parse(readFileSync(resolve('docs/agents/acceptance/ltm-qualified-owner-input-bindings.json'),'utf8'));
const currentProducerSourceCopyAdoption=rootBindings.currentSourcecopySuccessorSelection.adoption;
assert.equal(rootBindings.currentSourcecopySuccessorSelection.kind,'root-selected-format7-sourcecopy-successor');
for(const role of ['source-copy:baseline','source-copy:reserved'] as const){
 test(`selected current-format7 successor ${role} original native witness remains admissible at a new whole context`,async()=>{
  const {verifyQualifiedCaseWitness}=await import('./lib/ltm-soak-qualified-cases.ts');
  const adoption=JSON.parse(readFileSync(currentProducerSourceCopyAdoption.path,'utf8')),pair=adoption.proofPair[role];
  const directory=mkdtempSync(join(tmpdir(),'ltm-sourcecopy-adoption-'));
  try{
   const context={...currentContext};
   const raw=Buffer.from(JSON.stringify({version:1,...context,role,disposition:{path:pair.disposition.path,sha256:pair.disposition.sha256},adoptedSource:currentProducerSourceCopyAdoption,raw:{path:pair.raw.path,sha256:pair.raw.sha256},initialTool:{path:pair.initialTool.path,sha256:pair.initialTool.sha256},actualTool:{path:pair.actualTool.path,sha256:pair.actualTool.sha256}}));
   const path=join(directory,'witness.json');writeFileSync(path,raw,{mode:0o600});
   await verifyQualifiedCaseWitness(role,{path,sha256:sha(raw)},context);
  }finally{rmSync(directory,{recursive:true,force:true});}
 });
}

test('selected Sourcecopy adoption rejects altered or mixed originals and current context',async()=>{
 const {verifyQualifiedCaseWitness}=await import('./lib/ltm-soak-qualified-cases.ts');
 const adoption=JSON.parse(readFileSync(currentProducerSourceCopyAdoption.path,'utf8')),pair=adoption.proofPair['source-copy:reserved'],baseline=adoption.proofPair['source-copy:baseline'];
 const directory=mkdtempSync(join(tmpdir(),'ltm-sourcecopy-negative-'));let i=0;
 try{
  const put=(value:unknown)=>{const path=join(directory,String(i++)+'.json'),raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600});return {path,sha256:sha(raw)};};
  const context={...currentContext};
  const witness={version:1,...context,role:'source-copy:reserved',disposition:{path:pair.disposition.path,sha256:pair.disposition.sha256},adoptedSource:currentProducerSourceCopyAdoption,raw:{path:pair.raw.path,sha256:pair.raw.sha256},initialTool:{path:pair.initialTool.path,sha256:pair.initialTool.sha256},actualTool:{path:pair.actualTool.path,sha256:pair.actualTool.sha256}};
  const clone=()=>JSON.parse(JSON.stringify(adoption));
  const component=clone();component.componentClosure['scripts/lib/ltm-qualified-native-journal.mjs'].sha256=hash;
  const originalContext=clone();originalContext.proofContext.sourceFingerprint=hash;
  const tool=clone();tool.proofPair['source-copy:reserved'].actualTool=baseline.actualTool;
  const modified=JSON.parse(readFileSync(pair.raw.path,'utf8'));modified.statusEOF=true;
  const changedAdoption=clone();changedAdoption.kind='unselected-component-adoption';
  const variants=[
   {...witness,adoptedSource:put(component)},
   {...witness,adoptedSource:put(originalContext)},
   {...witness,adoptedSource:put(tool)},
   {...witness,adoptedSource:put(changedAdoption)},
   {...witness,raw:put(modified)},
   {...witness,raw:{path:baseline.raw.path,sha256:baseline.raw.sha256}},
   {...witness,disposition:{path:baseline.disposition.path,sha256:baseline.disposition.sha256}},
   {...witness,toolTerminal:{path:baseline.actualTool.path,sha256:baseline.actualTool.sha256}},
   {...witness,sourceFingerprint:'b'.repeat(64)},
   {...witness,requirementFingerprint:'b'.repeat(64)},
   {...witness,planDigest:'b'.repeat(64)},
  ];
  for(const variant of variants)await assert.rejects(verifyQualifiedCaseWitness(witness.role,put(variant),context),/case inventory refused/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

for(const role of ['source-copy:baseline','source-copy:reserved'] as const){
 test(`selected current-format7 successor ${role} rejects changed, missing and mixed split tool refs`,async t=>{
  const {verifyQualifiedCaseWitness}=await import('./lib/ltm-soak-qualified-cases.ts');
  const adoption=JSON.parse(readFileSync(currentProducerSourceCopyAdoption.path,'utf8')),pair=adoption.proofPair[role];
  const other=adoption.proofPair[role==='source-copy:baseline'?'source-copy:reserved':'source-copy:baseline'];
  const directory=mkdtempSync(join(tmpdir(),'ltm-sourcecopy-split-tools-'));let i=0;
  try{
   const put=(value:unknown)=>{const path=join(directory,String(i++)+'.json'),raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600});return {path,sha256:sha(raw)};};
   const selected=(value:{path:string;sha256:string})=>({path:value.path,sha256:value.sha256});
   const context={...currentContext};
   const witness={version:1,...context,role,disposition:selected(pair.disposition),adoptedSource:currentProducerSourceCopyAdoption,raw:selected(pair.raw),initialTool:selected(pair.initialTool),actualTool:selected(pair.actualTool)};
   const initial=JSON.parse(readFileSync(pair.initialTool.path,'utf8')),final=JSON.parse(readFileSync(pair.actualTool.path,'utf8'));
   const {initialTool:ignoredInitial,...missingInitial}=witness;
   const {actualTool:ignoredFinal,...missingFinal}=witness;
   const variants:[string,unknown][]=[
    ['changed initial session',{...witness,initialTool:put({...initial,session_id:initial.session_id+1})}],
    ['changed final exit',{...witness,actualTool:put({...final,exit_code:final.exit_code===0?1:0})}],
    ['missing initial ref',missingInitial],['missing final ref',missingFinal],
    ['other role initial ref',{...witness,initialTool:selected(other.initialTool)}],
    ['other role final ref',{...witness,actualTool:selected(other.actualTool)}],
    ['swapped initial and final refs',{...witness,initialTool:selected(pair.actualTool),actualTool:selected(pair.initialTool)}],
   ];
   for(const [name,variant]of variants)await t.test(name,async()=>{await assert.rejects(verifyQualifiedCaseWitness(role,put(variant),context),/case inventory refused/);});
  }finally{rmSync(directory,{recursive:true,force:true});}
 });
}


test('complete Sourcecopy admission refuses historical59 and historical14 selections and mixed reader authority refs',async()=>{
 const {verifyQualifiedCaseWitness}=await import('./lib/ltm-soak-qualified-cases.ts');
 const adoption=JSON.parse(readFileSync(currentProducerSourceCopyAdoption.path,'utf8')),directory=mkdtempSync(join(tmpdir(),'ltm-expanded-sourcecopy-refs-'));
 try{let serial=0;const put=(value:unknown)=>{const path=join(directory,String(serial++)+'.json'),raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600,flag:'wx'});return {path,sha256:sha(raw)};};
  const context={...currentContext};
  for(const role of ['source-copy:baseline','source-copy:reserved'] as const){
   const pair=adoption.proofPair[role],other=adoption.proofPair[role==='source-copy:baseline'?'source-copy:reserved':'source-copy:baseline'];
   const selected=(value:{path:string;sha256:string})=>({path:value.path,sha256:value.sha256});
   const witness={version:1,...context,role,disposition:selected(pair.disposition),adoptedSource:currentProducerSourceCopyAdoption,raw:selected(pair.raw),initialTool:selected(pair.initialTool),actualTool:selected(pair.actualTool)};
   await assert.rejects(verifyQualifiedCaseWitness(role,put({...witness,adoptedSource:selected(adoption.supersededAdoption.reference)}),context),/case inventory refused/);
   const old59=JSON.parse(readFileSync(adoption.supersededAdoption.reference.path,'utf8'));
   await assert.rejects(verifyQualifiedCaseWitness(role,put({...witness,adoptedSource:selected(old59.supersededAdoption.reference)}),context),/case inventory refused/);
   // These are immutable-selection/reference-integrity controls, not claims that
   // an altered selected original reached a later semantic predicate.
   for(const key of ['readerAdmission','readerContract','executionRelease','invocationConsumed','outputManifest','leaderTransport']){
    const mixed=JSON.parse(JSON.stringify(adoption));mixed.proofPair[role][key]=other[key];
    await assert.rejects(verifyQualifiedCaseWitness(role,put({...witness,adoptedSource:put(mixed)}),context),/case inventory refused/,role+' '+key);
   }
  }
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('expanded Sourcecopy same witnesses require all selected current bytes across checkouts',async t=>{
 const {verifyQualifiedCaseWitness}=await import('./lib/ltm-soak-qualified-cases.ts');
 const adoption=JSON.parse(readFileSync(currentProducerSourceCopyAdoption.path,'utf8')),directory=mkdtempSync(join(tmpdir(),'ltm-expanded-sourcecopy-current-')),source=join(directory,'source'),originalCwd=process.cwd();
 mkdirSync(source,{mode:0o700});
 try{
  const context={...currentContext},files=new Map<string,Buffer>(),witnesses=new Map<string,{path:string;sha256:string}>();
  // Whole-context trust gate requires a complete independently copied source and
  // requirement tree. Keep all closure-member byte-tamper/missing loops below.
  const authorityFiles={...sourceAuthority.files,...requirementAuthority.files,'docs/agents/acceptance/ltm-airlines.json':currentContext.planDigest};
  for(const [relative,expectedDigest]of Object.entries(authorityFiles)){const raw=readFileSync(resolve(originalCwd,relative));assert.equal(sha(raw),expectedDigest);mkdirSync(dirname(join(source,relative)),{recursive:true,mode:0o700});writeFileSync(join(source,relative),raw,{mode:0o600,flag:'wx'});}

  assert.equal(adoption.readerExpectations.physicalFormat,7);assert.equal(adoption.readerExpectations.openCall,'openFormat7Audit');assert.equal(Object.keys(adoption.componentClosure).length,adoption.readerExpectations.boundComponentCount);assert.ok(Number.isSafeInteger(adoption.readerExpectations.boundComponentCount)&&adoption.readerExpectations.boundComponentCount>0);
  for(const [relative,pin]of Object.entries(adoption.componentClosure) as [string,{sha256:string}][]){
   const raw=readFileSync(resolve(originalCwd,relative));assert.equal(sha(raw),pin.sha256);files.set(relative,raw);assert.equal(sha(readFileSync(join(source,relative))),pin.sha256);
  }
  for(const role of ['source-copy:baseline','source-copy:reserved'] as const){
   const pair=adoption.proofPair[role],selected=(value:{path:string;sha256:string})=>({path:value.path,sha256:value.sha256});
   const raw=Buffer.from(JSON.stringify({version:1,...context,role,disposition:selected(pair.disposition),adoptedSource:currentProducerSourceCopyAdoption,raw:selected(pair.raw),initialTool:selected(pair.initialTool),actualTool:selected(pair.actualTool)})),path=join(directory,role.replace(':','-')+'.json');writeFileSync(path,raw,{mode:0o600,flag:'wx'});witnesses.set(role,{path,sha256:sha(raw)});
  }
  // The real gate was imported from its unchanged worker module before chdir.
  // No missing/tampered copied authority can turn these into import failures.
  process.chdir(source);
  await t.test('trusted requirement selection refuses stale context and tampered fixed binding',async()=>{
   const witness=witnesses.get('source-copy:reserved')!;
   await assert.rejects(verifyQualifiedCaseWitness('source-copy:reserved',witness,{...context,requirementFingerprint:hash}));
   const path=resolve('docs/agents/acceptance/ltm-qualified-owner-input-bindings.json'),original=readFileSync(path);
   try{writeFileSync(path,Buffer.concat([original,Buffer.from('\n ')]),{mode:0o600});await assert.rejects(verifyQualifiedCaseWitness('source-copy:reserved',witness,context));}
   finally{writeFileSync(path,original,{mode:0o600});}
  });

  for(const [role,witness]of witnesses)await t.test(role+' accepts identical selected current closure in an independent source root',async()=>{await verifyQualifiedCaseWitness(role,witness,context);});
  for(const [relative,raw]of files){const path=join(source,relative);
   for(const mutation of ['tampered','missing']){
    unlinkSync(path);if(mutation==='tampered')writeFileSync(path,Buffer.concat([raw,Buffer.from('\nchanged-current-byte')]),{mode:0o600,flag:'wx'});
    try{for(const [role,witness]of witnesses)await t.test(role+' refuses '+mutation+' '+relative,async()=>{await assert.rejects(verifyQualifiedCaseWitness(role,witness,context),/case inventory refused/);assert.equal(sha(readFileSync(witness.path)),witness.sha256);});}
    finally{if(mutation==='tampered')unlinkSync(path);writeFileSync(path,raw,{mode:0o600,flag:'wx'});}
   }
  }
  for(const [role,witness]of witnesses)console.log(JSON.stringify({stage:'same-witness-current-closure-controls',role,witnessSHA256:witness.sha256,identicalSourceAccepted:true,tamperedRefused:files.size,missingRefused:files.size,gateImportedFromWorkerBeforeCwdChange:true}));
 }finally{process.chdir(originalCwd);rmSync(directory,{recursive:true,force:true});}
});


test('complete Sourcecopy inventory admits both selected roles before refusing an unrelated missing witness',async()=>{
 const {verifyQualifiedCaseInventory,QUALIFIED_CASE_ROLES}=await import('./lib/ltm-soak-qualified-cases.ts');
 const adoption=JSON.parse(readFileSync(currentProducerSourceCopyAdoption.path,'utf8')),directory=mkdtempSync(join(tmpdir(),'ltm-complete-sourcecopy-inventory-'));
 try{
  let serial=0;const put=(value:unknown)=>{const path=join(directory,String(serial++)+'.json'),raw=Buffer.from(JSON.stringify(value));writeFileSync(path,raw,{mode:0o600,flag:'wx'});return {path,sha256:sha(raw)};};
  const context={...currentContext},id='ltm.09.soak.qualified-source-copy',missingPath=join(directory,'unrelated-entry-missing.json'),missing={path:missingPath,sha256:hash};
  const selected=(value:{path:string;sha256:string})=>({path:value.path,sha256:value.sha256});
  const proofs=['source-copy:baseline','source-copy:reserved'].map(role=>{const pair=adoption.proofPair[role];return {role,witness:put({version:1,...context,role,disposition:selected(pair.disposition),adoptedSource:currentProducerSourceCopyAdoption,raw:selected(pair.raw),initialTool:selected(pair.initialTool),actualTool:selected(pair.actualTool)})};});
  const remaining=QUALIFIED_CASE_ROLES[id].filter(role=>!role.startsWith('source-copy:')).map(role=>({role,witness:missing}));
  const first={id,inventory:put({id,proofs:[...proofs,...remaining]})};
  const other=Object.entries(QUALIFIED_CASE_ROLES).filter(([key])=>key!==id).map(([key,roles])=>({id:key,inventory:put({id:key,proofs:roles.map(role=>({role,witness:missing}))})}));
  await assert.rejects(verifyQualifiedCaseInventory({version:2,...context,cases:[first,...other]},context),error=>error instanceof Error&&Object.getOwnPropertyDescriptor(error,'code')?.value==='ENOENT'&&Object.getOwnPropertyDescriptor(error,'path')?.value===missingPath);
 }finally{rmSync(directory,{recursive:true,force:true});}
});
