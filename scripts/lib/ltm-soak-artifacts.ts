import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readSync,realpathSync,writeSync} from 'node:fs';
import {basename,dirname,isAbsolute,join} from 'node:path';

const roles=['telemetry','samples','effects','functional','readiness','database','host','resources','segments','host-pins','writer-start','writer-terminal','ledger','source-copy'] as const;
type ArtifactRole=typeof roles[number];
export interface SoakArtifactFile {path:string;name:string;role:ArtifactRole;expectedDigest:string;maximumBytes:number}
export interface SoakArtifactPackage {directory:string;files:SoakArtifactFile[];maxTotalBytes:number;maxFiles:number}
const refuse=():never=>{throw Error('Soak artifact packaging refused');};
function bounded(value:number,maximum:number){if(!Number.isSafeInteger(value)||value<1||value>maximum)return refuse();}
function privateDirectory(path:string){const stat=lstatSync(path);if(!isAbsolute(path)||realpathSync(path)!==path||!stat.isDirectory()||stat.uid!==process.getuid?.()||(stat.mode&0o777)!==0o700)return refuse();return stat;}
function sourceFile(path:string){const stat=lstatSync(path);if(!isAbsolute(path)||realpathSync(path)!==path||!stat.isFile()||stat.nlink!==1||stat.uid!==process.getuid?.()||(stat.mode&0o777)!==0o600)return refuse();return stat;}
function safeSource(path:string){
 if(path.length>4096||path.endsWith('/tests/support/agent-gate-fixture.ts'))return refuse();
 const name=basename(path).toLowerCase();
 if(name==='.env'||name.startsWith('.env.')||/(?:credential|cookie|session|controller-input|refused|stdout|stderr)/.test(name))return refuse();
}
function sameFile(a:ReturnType<typeof fstatSync>,b:ReturnType<typeof fstatSync>){return a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&a.nlink===b.nlink&&a.uid===b.uid&&a.mode===b.mode;}
/** Copies only the caller's explicitly admitted inventory. Packaging supplies
 * byte integrity, never readiness, effects, continuity or elapsed coverage.
 * Failed attempts remain private and cannot be overwritten or resumed here. */
export async function packageSoakArtifacts(input:SoakArtifactPackage){
 if(!input||Object.keys(input).sort().join(',')!=='directory,files,maxFiles,maxTotalBytes'||!Array.isArray(input.files)||typeof input.directory!=='string')return refuse();
 bounded(input.maxFiles,10000);bounded(input.maxTotalBytes,16*1024*1024*1024);
 if(input.files.length<1||input.files.length>input.maxFiles)return refuse();
 const started=performance.now(),deadline=()=>{if(performance.now()-started>300000)return refuse();};
 const parent=dirname(input.directory),parentIdentity=privateDirectory(parent),names=new Set<string>();let total=0;
 const files=input.files.map(value=>{
  if(!value||Object.keys(value).sort().join(',')!=='expectedDigest,maximumBytes,name,path,role'||typeof value.path!=='string'||typeof value.name!=='string'||!roles.includes(value.role)||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value.name)||names.has(value.name)||!/^[a-f0-9]{64}$/.test(value.expectedDigest))return refuse();
  names.add(value.name);safeSource(value.path);safeSource(value.name);bounded(value.maximumBytes,value.role==='database'?512*1024*1024:value.role==='samples'?128*1024*1024:value.role==='ledger'?1024*1024:64*1024*1024);
  const stat=sourceFile(value.path);if(stat.size>value.maximumBytes||!Number.isSafeInteger(stat.size))return refuse();total+=stat.size;if(total>input.maxTotalBytes)return refuse();deadline();
  return {...value,stat};
 });
 // Preflight must never create an output tree for inadmissible input.
 if(!isAbsolute(input.directory)||join(parent,basename(input.directory))!==input.directory)return refuse();
 mkdirSync(input.directory,{mode:0o700});const destination=privateDirectory(input.directory);
 const guard=()=>{const now=privateDirectory(input.directory),parentNow=privateDirectory(parent);if(now.dev!==destination.dev||now.ino!==destination.ino||parentNow.dev!==parentIdentity.dev||parentNow.ino!==parentIdentity.ino)return refuse();deadline();};
 const buffer=Buffer.alloc(65536),artifacts:{name:string;role:ArtifactRole;bytes:number;digest:string}[]=[];
 for(const file of files){
  guard();const source=openSync(file.path,constants.O_RDONLY|constants.O_NOFOLLOW);let target:number|undefined;
  try{
   if(!sameFile(file.stat,fstatSync(source)))return refuse();
   const output=join(input.directory,file.name);target=openSync(output,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
   const outputIdentity=fstatSync(target);if(!outputIdentity.isFile()||outputIdentity.nlink!==1||outputIdentity.uid!==process.getuid?.()||(outputIdentity.mode&0o777)!==0o600)return refuse();
   const hash=createHash('sha256');let offset=0;
   while(offset<file.stat.size){guard();const count=readSync(source,buffer,0,Math.min(buffer.length,file.stat.size-offset),offset);if(count<1)return refuse();hash.update(buffer.subarray(0,count));let written=0;while(written<count){const n=writeSync(target,buffer,written,count-written);if(n<1)return refuse();written+=n;}offset+=count;}
   const digest=hash.digest('hex');if(digest!==file.expectedDigest||!sameFile(file.stat,fstatSync(source))||!sameFile(file.stat,sourceFile(file.path)))return refuse();
   fsyncSync(target);const complete=fstatSync(target),published=lstatSync(output);if(complete.size!==offset||complete.dev!==published.dev||complete.ino!==published.ino||published.nlink!==1||published.uid!==process.getuid?.()||(published.mode&0o777)!==0o600)return refuse();
   guard();artifacts.push({name:file.name,role:file.role,bytes:offset,digest});
  }finally{if(target!==undefined)closeSync(target);closeSync(source);}
 }
 const fd=openSync(input.directory,constants.O_RDONLY|constants.O_NOFOLLOW);try{fsyncSync(fd);}finally{closeSync(fd);}guard();
 return {artifacts,productionCoverageMs:0 as const};
}
