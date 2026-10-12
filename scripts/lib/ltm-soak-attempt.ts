import {constants,closeSync,fsyncSync,linkSync,lstatSync,openSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonicalSoakClaim,verifyPreparedSoakClaim,SoakProofError,type SoakExpectedInputs} from './ltm-soak-result.ts';
import {inspectSoakLedger,type SoakLedgerHeader,type SoakLedgerAnchor,type SoakLedgerUnpublishedFile,type openSoakLedger} from './ltm-soak-ledger.ts';
export interface SoakSealInput {
 directory:string;claim:unknown;expected:SoakExpectedInputs;
 ledger:Pick<ReturnType<typeof openSoakLedger>,'append'>;
 prefix?:SoakLedgerAnchor;unfinished?:SoakLedgerUnpublishedFile[];
}
/** Qualification precedes seal. This module never starts or recovers resources.
 * Exclusive publication preserves prior attempts; future result/seal bytes are
 * excluded from the claim digest and external acceptance is computed afterward. */
export async function sealCompletedSoakAttempt(input:SoakSealInput) {
 const directory=input.directory;
 const before=lstatSync(directory);
 if(realpathSync(directory)!==directory||!before.isDirectory()||before.uid!==process.getuid?.()||(before.mode&0o777)!==0o700)throw new SoakProofError('input');
 const resultPath=join(directory,'result.json');
 try{lstatSync(resultPath);throw new SoakProofError('input');}catch(error){if(!error||typeof error!=='object'||!('code' in error)||error.code!=='ENOENT')throw error;}
 const encoded=canonicalSoakClaim(input.claim)+'\n';if(Buffer.byteLength(encoded)>2*1024*1024)throw new SoakProofError('input');
 const claim=JSON.parse(encoded);
 const header=claim.header as SoakLedgerHeader;
 if(!input.prefix||!Array.isArray(input.unfinished))throw new SoakProofError('ancestry');
 let existing:ReturnType<typeof inspectSoakLedger>;
 try{existing=inspectSoakLedger(join(directory,'ledger'),header,input.prefix,input.unfinished);}catch{throw new SoakProofError('ancestry');}
 if(existing.records.length!==input.prefix.sequence||existing.state==='sealed'||existing.state==='failed'||existing.unpublished.length)throw new SoakProofError('ancestry');
 const qualified=await verifyPreparedSoakClaim(directory,claim,input.expected);
 const after=lstatSync(directory);if(after.dev!==before.dev||after.ino!==before.ino)throw new SoakProofError('input');
 try{const current=inspectSoakLedger(join(directory,'ledger'),header,input.prefix,input.unfinished);if(current.records.length!==input.prefix.sequence||current.terminalDigest!==existing.terminalDigest||current.unpublished.length)throw Error();}catch{throw new SoakProofError('ancestry');}
 const now=Date.now();
 const seal=input.ledger.append({kind:'seal',emittedAtMs:now,receivedAtMs:now,artifactDigest:qualified.claimDigest});
 const observed=inspectSoakLedger(join(directory,'ledger'),header,{sequence:seal.sequence,digest:seal.digest},[]);
 if(observed.state!=='sealed'||observed.records.at(-1)?.artifactDigest!==qualified.claimDigest)throw new SoakProofError('ancestry');
 const result={version:1,status:'completed',claim,claimDigest:qualified.claimDigest,seal:{sequence:seal.sequence,digest:seal.digest}};
 const temporary=join(directory,`.result-${randomUUID()}`),fd=openSync(temporary,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY,0o600);
 try{writeFileSync(fd,canonicalSoakClaim(result)+'\n');fsyncSync(fd);}finally{closeSync(fd);}
 linkSync(temporary,resultPath);unlinkSync(temporary);
 const directoryFd=openSync(directory,constants.O_RDONLY|constants.O_NOFOLLOW);try{fsyncSync(directoryFd);}finally{closeSync(directoryFd);}
 return {resultPath,...qualified,sealDigest:seal.digest};
}
