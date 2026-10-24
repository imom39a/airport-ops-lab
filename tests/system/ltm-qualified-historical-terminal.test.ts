import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {verifyQualifiedCaseWitness} from '../../scripts/lib/ltm-soak-qualified-cases.ts';

// Portable file specimens test the public admission boundary. Authentic pinned
// historical positives live in the separately retained private proof, not fixtures
// pretending to have their immutable receipt hashes.
test('historical compatibility does not supply missing generic terminal flags',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'ltm-generic-terminal-'));
 try{
  let ordinal=0;const put=(value:unknown)=>{const path=join(directory,String(ordinal++)+'.json'),b=Buffer.from(JSON.stringify(value));writeFileSync(path,b,{mode:0o600,flag:'wx'});return {path,sha256:createHash('sha256').update(b).digest('hex')};};
  const hash='a'.repeat(64),context={sourceFingerprint:hash,requirementFingerprint:hash,planDigest:hash};
  const raw=put({failure:null,result:{leaderActualExit:0,node:{event:'node-closed',code:0,bothEOF:true},canaryAliveAfterCleanup:true,finalCensus:{native:{exit:0,bothEOF:true,refusal:null,cleanupTerminalUnknown:false},admissionRefusal:null,unexpected:[]},case:{control:'closed-pipes-live-child'},verdict:'CONTROL_REFUSAL_CONFIRMED'}});
  const terminal={processId:123,exitCode:0,actualWait:true,bothEOF:true,unknown:false,forced:false};
  const witness={version:1,...context,role:'native:closed-pipes-live-child',control:'closed-pipes-live-child',expectedExit:0,expectedVerdict:'CONTROL_REFUSAL_CONFIRMED',raw};
  await verifyQualifiedCaseWitness(witness.role,put({...witness,toolTerminal:put(terminal)}),context);
  const {unknown,...withoutUnknown}=terminal,{forced,...withoutForced}=terminal;
  for(const altered of [withoutUnknown,withoutForced,{...terminal,unknown:true},{...terminal,forced:true}])await assert.rejects(verifyQualifiedCaseWitness(witness.role,put({...witness,toolTerminal:put(altered)}),context),/Qualified case inventory refused/);
  const unrecognized=put({artifacts:[],actualToolExitCode:0});
  await assert.rejects(verifyQualifiedCaseWitness(witness.role,put({...witness,kind:'qualified-internal-owner-control',raw:put({kind:'private-source-bound-internal-owner-control',case:'closed-output-live',guardSHA256:hash,failure:null}),componentSource:put({unrecognized:true}),disposition:unrecognized,toolTerminal:put(withoutUnknown)}),context),/Qualified case inventory refused/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});
