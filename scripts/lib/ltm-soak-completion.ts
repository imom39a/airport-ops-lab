import {createHash} from 'node:crypto';
import {constants,closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync} from 'node:fs';
import {dirname,join,isAbsolute} from 'node:path';
import {packageSoakArtifacts,type SoakArtifactFile} from './ltm-soak-artifacts.ts';
import {readOwnedSoakWriterProof} from './ltm-soak-resume.ts';
import {inspectSoakLedger,openSoakLedger,type SoakLedgerHeader,type SoakLedgerAnchor} from './ltm-soak-ledger.ts';
import {canonicalSoakClaim,type SoakExpectedInputs} from './ltm-soak-result.ts';
import {sealCompletedSoakAttempt} from './ltm-soak-attempt.ts';
export interface LtmSoakCompletionInput {directory:string;inventoryPath:string;expected:SoakExpectedInputs}
export interface LtmSoakCompletionInventory {
 version:1;provenance:'actual-production'|'controlled-functional';header:SoakLedgerHeader;
 policy:Record<string,number>;files:SoakArtifactFile[];
 claimFiles:{hostFile:string;samplesFile:string;effectsFile:string;baselineEffectsFile:string;functionalFile:string;readinessFile:string};
 ledger:{directory:string;header:SoakLedgerHeader;prefix:SoakLedgerAnchor;unfinished:[];files:{path:string;name:string;expectedDigest:string;maximumBytes:number}[]};
 writer:{startPath:string;terminalPath:string};
}
const refuse=():never=>{throw Error('Soak completion refused');};
const hash=(bytes:string|Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
function exact(value:unknown,keys:string[]):asserts value is Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!==[...keys].sort().join(','))return refuse();}
function directory(path:string){if(!isAbsolute(path)||realpathSync(path)!==path)return refuse();const s=lstatSync(path);if(!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o777)!==0o700)return refuse();return s;}
function bytes(path:string,maximum:number,privateFile=true){
 if(!isAbsolute(path)||realpathSync(path)!==path)return refuse();
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const before=fstatSync(fd);if(!before.isFile()||before.size>maximum||before.nlink!==1||privateFile&&(before.uid!==process.getuid?.()||(before.mode&0o777)!==0o600))return refuse();
  const digest=createHash('sha256'),buffer=Buffer.alloc(65536),chunks:Buffer[]=[];let offset=0;
  while(offset<before.size){const n=readSync(fd,buffer,0,Math.min(buffer.length,before.size-offset),offset);if(!n)return refuse();digest.update(buffer.subarray(0,n));if(privateFile)chunks.push(Buffer.from(buffer.subarray(0,n)));offset+=n;}
  const after=fstatSync(fd),published=lstatSync(path);if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||before.dev!==published.dev||before.ino!==published.ino)return refuse();
  return {digest:digest.digest('hex'),contents:privateFile?Buffer.concat(chunks):undefined};
 }finally{closeSync(fd);}
}
const policy={maxSampleGapMs:5000,maxClockDriftMs:500,maxDeliveryLagMs:5000,maxArtifactBytes:67108864,maxSampleBytes:134217728,maxDatabaseBytes:536870912,maxTotalBytes:17179869184,maxArtifacts:10000,maxSamples:200000,maxVerificationMs:300000};
/** The actual writer must have closed before packaging starts. Original exact
 * ancestry is copied without locks. Existing read-only qualification owns the
 * coverage and effect judgment; an incomplete attempt never receives a seal. */
export async function completeLtmSoakAttempt(input:LtmSoakCompletionInput){
 exact(input,['directory','inventoryPath','expected']);exact(input.expected,['sourceFingerprint','requirementFingerprint','planDigest']);
 const config={directory:input.directory,inventoryPath:input.inventoryPath,expected:{...input.expected}};
 const original=dirname(config.inventoryPath),identity=directory(original);
 if(dirname(config.directory)!==original||!isAbsolute(config.directory)||join(original,config.directory.slice(original.length+1))!==config.directory)return refuse();
 const inventoryBytes=bytes(config.inventoryPath,2*1024*1024),parsed=JSON.parse(inventoryBytes.contents!.toString('utf8'));
 if(canonicalSoakClaim(parsed)+'\n'!==inventoryBytes.contents!.toString('utf8'))return refuse();
 exact(parsed,['version','provenance','header','policy','files','claimFiles','ledger','writer']);
 if(parsed.version!==1||parsed.provenance!=='actual-production'||canonicalSoakClaim(parsed.policy)!==canonicalSoakClaim(policy))return refuse();
 const inventory=parsed as unknown as LtmSoakCompletionInventory;
 for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(!/^[a-f0-9]{64}$/.test(config.expected[key])||inventory.header[key]!==config.expected[key])return refuse();
 exact(inventory.writer,['startPath','terminalPath']);
 if(inventory.writer.startPath!==join(original,'writer-start.json')||inventory.writer.terminalPath!==join(original,'writer-terminal.json'))return refuse();
 const writer=readOwnedSoakWriterProof(inventory.writer.startPath,inventory.writer.terminalPath,config.expected);
 if(bytes(realpathSync(process.execPath),512*1024*1024,false).digest!==writer.start.executableSha256)return refuse();
 exact(inventory.ledger,['directory','header','prefix','unfinished','files']);
 const ancestry=inventory.ledger;
 if(dirname(ancestry.directory)!==original||canonicalSoakClaim(ancestry.header)!==canonicalSoakClaim(inventory.header)||inventory.header.maxRecords!==4096||inventory.header.maxRecordBytes!==4096||!Array.isArray(ancestry.unfinished)||ancestry.unfinished.length)return refuse();
 directory(ancestry.directory);
 const released=()=>{try{lstatSync(join(ancestry.directory,'writer.lock'));return refuse();}catch(error){if(!error||typeof error!=='object'||!('code' in error)||error.code!=='ENOENT')throw error;}};
 released();const observed=inspectSoakLedger(ancestry.directory,inventory.header,ancestry.prefix,[]);
 if(observed.records.length!==ancestry.prefix.sequence||observed.state==='failed'||observed.state==='sealed'||observed.unpublished.length||!Array.isArray(ancestry.files)||ancestry.files.length!==observed.records.length+1)return refuse();
 const required=new Map<string,string>([['header.json',observed.headerDigest]]);
 for(const record of observed.records)required.set(String(record.sequence).padStart(12,'0')+'.json',hash(canonicalSoakClaim(record)+'\n'));
 const names=new Set<string>();
 const ledgerFiles:SoakArtifactFile[]=ancestry.files.map(file=>{
  exact(file,['path','name','expectedDigest','maximumBytes']);
  if(names.has(file.name)||required.get(file.name)!==file.expectedDigest||file.path!==join(ancestry.directory,file.name)||!Number.isSafeInteger(file.maximumBytes)||file.maximumBytes<1||file.maximumBytes>4096)return refuse();names.add(file.name);return {...file,role:'ledger'};
 });
 exact(inventory.claimFiles,['hostFile','samplesFile','effectsFile','baselineEffectsFile','functionalFile','readinessFile']);
 if(!Array.isArray(inventory.files)||inventory.files.some(file=>file.role==='ledger'))return refuse();
 for(const [key,role] of [['hostFile','host'],['samplesFile','samples'],['effectsFile','effects'],['baselineEffectsFile','effects'],['functionalFile','functional'],['readinessFile','readiness']] as const)if(!inventory.files.some(file=>file.name===inventory.claimFiles[key]&&file.role===role))return refuse();
 for(const [path,role,digest] of [[inventory.writer.startPath,'writer-start',writer.startDigest],[inventory.writer.terminalPath,'writer-terminal',writer.terminalDigest]])if(!inventory.files.some(file=>file.path===path&&file.role===role&&file.expectedDigest===digest))return refuse();
 const artifacts=await packageSoakArtifacts({directory:config.directory,files:inventory.files,maxFiles:10000,maxTotalBytes:17179869184});
 await packageSoakArtifacts({directory:join(config.directory,'ledger'),files:ledgerFiles,maxFiles:4097,maxTotalBytes:32*1024*1024});
 const current=directory(original);released();
 if(current.dev!==identity.dev||current.ino!==identity.ino||bytes(config.inventoryPath,2*1024*1024).digest!==inventoryBytes.digest)return refuse();
 const currentWriter=readOwnedSoakWriterProof(inventory.writer.startPath,inventory.writer.terminalPath,config.expected);
 if(currentWriter.startDigest!==writer.startDigest||currentWriter.terminalDigest!==writer.terminalDigest)return refuse();
 const retained=inspectSoakLedger(ancestry.directory,inventory.header,ancestry.prefix,[]);
 if(retained.terminalDigest!==observed.terminalDigest||retained.records.length!==observed.records.length||retained.unpublished.length)return refuse();
 inspectSoakLedger(join(config.directory,'ledger'),inventory.header,ancestry.prefix,[]);
 const ledger=openSoakLedger(join(config.directory,'ledger'),inventory.header,ancestry.prefix,[]);
 try{return await sealCompletedSoakAttempt({directory:config.directory,claim:{version:1,header:inventory.header,artifacts:artifacts.artifacts,...inventory.claimFiles,policy:inventory.policy,provenance:inventory.provenance},expected:config.expected,ledger,prefix:ancestry.prefix,unfinished:[]});}
 finally{ledger.close();}
}
