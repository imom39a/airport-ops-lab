import {registerWorkLedgerScalar} from "../../apps/service/src/work-ledger-json.js";
import {spawn} from 'node:child_process';
import {constants,closeSync,fstatSync,fsyncSync,lstatSync,openSync,readSync,realpathSync,writeFileSync,mkdirSync,copyFileSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync,backup} from 'node:sqlite';
import {canonicalSoakClaim} from './ltm-soak-result.ts';
interface SourceFile {name:string;state:'present'|'absent';bytes:number;digest?:string}
export interface LtmSoakCopyInput {rawDirectory:string;outputDirectory:string;sourceFiles:SourceFile[];kind:'supported-backup'|'stopped-raw-set';maxRawBytes:number;maxDurationMs:number}
const failure=():never=>{throw Error('Soak copy normalization refused');};
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
function directory(path:string){const stat=lstatSync(path);if(realpathSync(path)!==path||!stat.isDirectory()||stat.uid!==process.getuid?.()||(stat.mode&0o777)!==0o700)failure();}
function checked(input:LtmSoakCopyInput){
 const value=JSON.parse(canonicalSoakClaim(input)) as LtmSoakCopyInput;
 if(Object.keys(value).sort().join(',')!=='kind,maxDurationMs,maxRawBytes,outputDirectory,rawDirectory,sourceFiles'||!['supported-backup','stopped-raw-set'].includes(value.kind)||!Number.isSafeInteger(value.maxRawBytes)||value.maxRawBytes<1||value.maxRawBytes>2*1024*1024*1024||!Number.isSafeInteger(value.maxDurationMs)||value.maxDurationMs<1||value.maxDurationMs>120000)failure();
 directory(value.rawDirectory);directory(value.outputDirectory);if(value.rawDirectory===value.outputDirectory)failure();
 const name=value.kind==='supported-backup'?'ltm-before-quiet.sqlite':'airline-ops.sqlite',names=[name,name+'-wal',name+'-shm'];
 if(!Array.isArray(value.sourceFiles)||value.sourceFiles.length!==3)failure();let total=0;
 for(const [index,row]of value.sourceFiles.entries()){
  if(row.name!==names[index]||!['present','absent'].includes(row.state)||!Number.isSafeInteger(row.bytes)||row.bytes<0)failure();
  if(row.state==='absent'){if(row.bytes||row.digest!==undefined||index===0||Object.keys(row).sort().join(',')!=='bytes,name,state')failure();}
  else{if(!row.bytes||typeof row.digest!=='string'||!/^[a-f0-9]{64}$/.test(row.digest)||Object.keys(row).sort().join(',')!=='bytes,digest,name,state')failure();total+=row.bytes;}
 }
 if(total>value.maxRawBytes||value.sourceFiles[0]!.bytes>512*1024*1024)failure();
 if(readdirSync(value.rawDirectory).some(name=>!names.includes(name)))failure();
 return value;
}
function copiedFile(path:string,limit:number){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{
  const before=fstatSync(fd);if(!before.isFile()||before.nlink!==1||before.uid!==process.getuid?.()||(before.mode&0o777)!==0o600||before.size>limit)failure();
  const digest=createHash('sha256'),buffer=Buffer.alloc(65536);let offset=0;
  while(offset<before.size){const length=readSync(fd,buffer,0,Math.min(buffer.length,before.size-offset),offset);if(!length)failure();digest.update(buffer.subarray(0,length));offset+=length;}
  const after=fstatSync(fd);if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||before.ino!==after.ino)failure();return {bytes:before.size,digest:digest.digest('hex')};
 }finally{closeSync(fd);}
}
function verifyRaw(input:LtmSoakCopyInput){
 for(const row of input.sourceFiles){const path=join(input.rawDirectory,row.name);if(row.state==='absent'){try{lstatSync(path);failure();}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')failure();}}else{const actual=copiedFile(path,input.maxRawBytes);if(actual.bytes!==row.bytes||actual.digest!==row.digest)failure();}}
}
async function normalizeWorker(input:LtmSoakCopyInput){
 process.umask(0o077);verifyRaw(input);const name=input.kind==='supported-backup'?'normalized-before-quiet.sqlite':'normalized-final.sqlite',destination=join(input.outputDirectory,name);
 try{lstatSync(destination);failure();}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')failure();}
 const working=join(input.outputDirectory,'working-'+randomUUID());mkdirSync(working,{mode:0o700});
 for(const row of input.sourceFiles)if(row.state==='present')copyFileSync(join(input.rawDirectory,row.name),join(working,row.name),constants.COPYFILE_EXCL);
 const database=new DatabaseSync(join(working,input.sourceFiles[0]!.name),{readOnly:true});
 try{
  registerWorkLedgerScalar(database);
  const pageSize=Number(database.prepare('PRAGMA page_size').get()!.page_size);if(!Number.isSafeInteger(pageSize)||pageSize<512||pageSize>65536)failure();
  await backup(database,destination,{rate:128,progress:({totalPages})=>{if(!Number.isSafeInteger(totalPages)||totalPages*pageSize>512*1024*1024)failure();}});
 }finally{database.close();}
 const normalized=new DatabaseSync(destination);
 try{registerWorkLedgerScalar(normalized);normalized.exec('PRAGMA journal_mode=DELETE');
  if(Number(normalized.prepare("SELECT count(*) AS n FROM pragma_quick_check WHERE quick_check != 'ok'").get()!.n)!==0||Number(normalized.prepare('SELECT count(*) AS n FROM pragma_foreign_key_check').get()!.n)!==0)failure();
 }finally{normalized.close();}
 const fd=openSync(destination,constants.O_RDONLY|constants.O_NOFOLLOW);try{fsyncSync(fd);const header=Buffer.alloc(100);if(readSync(fd,header,0,100,0)!==100||header.subarray(0,16).toString('ascii')!=='SQLite format 3\0'||header[18]!==1||header[19]!==1)failure();}finally{closeSync(fd);}
 verifyRaw(input);const result=copiedFile(destination,512*1024*1024);
 return {version:1,kind:input.kind,sourceInventoryDigest:hash(canonicalSoakClaim(input.sourceFiles)),normalized:{name,...result},rawCopyUnchanged:true,quickCheckProblems:0,foreignKeyViolations:0,productionCoverageMs:0};
}
/** Operates on already-captured private copies only. Source-file absence is
 * bound to an upstream actual capture inventory, never inferred from logs.
 * A separate child enforces deadlines even while SQLite blocks synchronously. */
export async function normalizeLtmSoakCopy(input:LtmSoakCopyInput){
 let config:LtmSoakCopyInput;try{config=checked(input);}catch{return failure();}
 return new Promise<Awaited<ReturnType<typeof normalizeWorker>> & {worker:{processId:number;exitCode:0;bothDrained:true;commandDigest:string}}>((accept,reject)=>{
  const args=['--import','tsx',fileURLToPath(import.meta.url),'--ltm-soak-normalize-copy'];const commandDigest=hash(JSON.stringify([process.execPath,...args]));
  const child=spawn(process.execPath,args,{cwd:join(dirname(fileURLToPath(import.meta.url)),'../..'),env:{PATH:process.env.PATH,NODE_NO_WARNINGS:'1'},stdio:['pipe','pipe','pipe']});
  let stdout='',bytes=0,failed=false,closed=false,stdoutDrained=false,stderrDrained=false;
  let drain:ReturnType<typeof setTimeout>|undefined;const stop=()=>{failed=true;child.kill('SIGKILL');if(!drain)drain=setTimeout(()=>{if(!closed){child.stdout.destroy();child.stderr.destroy();reject(Error('Soak copy normalization refused'));}},10000);};
  const timer=setTimeout(stop,config.maxDurationMs);child.once('error',stop);child.stdin.once('error',stop);
  child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>16384){stop();return;}stdout+=chunk.toString('utf8');});child.stderr.on('data',stop);
  child.stdout.once('end',()=>stdoutDrained=true);child.stderr.once('end',()=>stderrDrained=true);
  child.once('close',(code,signal)=>{closed=true;clearTimeout(timer);clearTimeout(drain);try{
   if(failed||code!==0||signal!==null||!stdoutDrained||!stderrDrained||!child.pid)failure();
   const value=JSON.parse(stdout);if(Object.keys(value).sort().join(',')!=='foreignKeyViolations,kind,normalized,productionCoverageMs,quickCheckProblems,rawCopyUnchanged,sourceInventoryDigest,version'||!value.normalized||Object.keys(value.normalized).sort().join(',')!=='bytes,digest,name'||value.normalized.name!==(config.kind==='supported-backup'?'normalized-before-quiet.sqlite':'normalized-final.sqlite'))failure();if(value.version!==1||value.kind!==config.kind||value.sourceInventoryDigest!==hash(canonicalSoakClaim(config.sourceFiles))||value.rawCopyUnchanged!==true||value.quickCheckProblems!==0||value.foreignKeyViolations!==0||value.productionCoverageMs!==0)failure();
   const actual=copiedFile(join(config.outputDirectory,value.normalized.name),512*1024*1024);if(actual.bytes!==value.normalized.bytes||actual.digest!==value.normalized.digest)failure();verifyRaw(config);
   accept({...value,worker:{processId:child.pid,exitCode:0,bothDrained:true,commandDigest}});
  }catch{reject(Error('Soak copy normalization refused'));}});child.stdin.end(canonicalSoakClaim(config));
 });
}
if(process.argv[2]==='--ltm-soak-normalize-copy'){
 try{let input='',bytes=0;for await(const chunk of process.stdin){bytes+=chunk.length;if(bytes>8192)failure();input+=chunk.toString('utf8');}const result=await normalizeWorker(checked(JSON.parse(input)));process.stdout.write(canonicalSoakClaim(result)+'\n');}
 catch{process.exitCode=1;}
}
