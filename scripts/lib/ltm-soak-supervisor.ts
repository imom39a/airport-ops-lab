import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {constants,closeSync,fstatSync,fsyncSync,lstatSync,openSync,readSync,realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {types} from 'node:util';
import {canonicalSoakClaim} from './ltm-soak-result.ts';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
function executableDigest(path:string){const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const before=fstatSync(fd);if(!before.isFile()||before.size>512*1024*1024)throw Error('Writer executable refused');const digest=createHash('sha256'),buffer=Buffer.alloc(65536);let offset=0;while(offset<before.size){const n=readSync(fd,buffer,0,Math.min(buffer.length,before.size-offset),offset);if(!n)throw Error('Writer executable refused');digest.update(buffer.subarray(0,n));offset+=n;}const after=fstatSync(fd);if(before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)throw Error('Writer executable changed');return digest.digest('hex');}finally{closeSync(fd);}}
export interface SoakSupervisorInput {directory:string;command:string;args:string[];cwd?:string;env?:NodeJS.ProcessEnv;sourceFingerprint:string;requirementFingerprint:string;planDigest:string;maxDurationMs:number;maxDrainMs:number;stopSignal?:AbortSignal;onStart?:(pid:number)=>void}
/** Independently observes its actual writer child. No PID-absence inference,
 * container operation, lock reclamation, or production coverage occurs here.
 * The writer publishes private evidence directly and must emit no console data. */
export async function superviseSoakWriter(input:SoakSupervisorInput){
 const config={...input,args:[...input.args]};
 const identity=lstatSync(config.directory);
 if(realpathSync(config.directory)!==config.directory||!identity.isDirectory()||identity.uid!==process.getuid?.()||(identity.mode&0o777)!==0o700)throw Error('Writer directory refused');
 for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(!/^[a-f0-9]{64}$/.test(config[key]))throw Error('Writer binding refused');
 if(!Number.isSafeInteger(config.maxDurationMs)||config.maxDurationMs<1||config.maxDurationMs>7*86400000||!Number.isSafeInteger(config.maxDrainMs)||config.maxDrainMs<1||config.maxDrainMs>10000||config.args.length>64||config.args.some(arg=>typeof arg!=='string'||arg.length>8192))throw Error('Writer bounds refused');
 if(config.onStart&&(typeof config.onStart!=='function'||types.isProxy(config.onStart)||types.isAsyncFunction(config.onStart)))throw Error('Writer observer refused');
 const environment={...(config.env??process.env)},environmentDigest=hash(canonicalSoakClaim(environment));
 const command=realpathSync(config.command),executableSha256=executableDigest(command),commandDigest=hash(JSON.stringify([command,...config.args])),ownershipId=randomUUID();
 function publish(name:string,value:unknown){const now=lstatSync(config.directory);if(now.dev!==identity.dev||now.ino!==identity.ino||now.uid!==identity.uid||(now.mode&0o777)!==0o700)throw Error('Writer directory changed');const fd=openSync(join(config.directory,name),constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);try{writeFileSync(fd,canonicalSoakClaim(value)+'\n');fsyncSync(fd);}finally{closeSync(fd);}const parent=openSync(config.directory,constants.O_RDONLY|constants.O_NOFOLLOW);try{fsyncSync(parent);}finally{closeSync(parent);}}
 // Reserve before spawn so repeated attempts cannot start a second writer.
 publish('writer-reservation.json',{version:1,ownershipId,commandDigest,executableSha256,environmentDigest});
 const beforeNs=process.hrtime.bigint().toString(),startedAtMs=Date.now();
 const child=spawn(command,config.args,{cwd:config.cwd,env:environment,stdio:['ignore','pipe','pipe']});
 let unexpectedOutput=false,closed=false,stdoutDrained=false,stderrDrained=false,observerRefused=false,timedOut=false;
 let exitCode:number|null=null,signal:NodeJS.Signals|null=null;
 const ended=Promise.withResolvers<void>();
 const start={version:1,ownershipId,processId:child.pid??0,commandDigest,executableSha256,environmentDigest,sourceFingerprint:config.sourceFingerprint,requirementFingerprint:config.requirementFingerprint,planDigest:config.planDigest,startedAtMs,beforeNs,afterNs:process.hrtime.bigint().toString()};
 let timer:ReturnType<typeof setTimeout>|undefined,drain:ReturnType<typeof setTimeout>|undefined;
 const armDrain=()=>{if(drain)return;drain=setTimeout(()=>{observerRefused=true;child.stdout.destroy();child.stderr.destroy();ended.resolve();},config.maxDrainMs);};
 const kill=()=>{if(!closed){armDrain();child.kill('SIGKILL');}};
 child.once('error',()=>{observerRefused=true;kill();});
 child.once('close',(code,terminated)=>{closed=true;exitCode=code;signal=terminated;ended.resolve();});
 for(const [index,pipe] of [child.stdout,child.stderr].entries()){pipe.on('data',()=>{unexpectedOutput=true;kill();});pipe.once('end',()=>{if(index===0)stdoutDrained=true;else stderrDrained=true;});pipe.once('error',()=>{observerRefused=true;kill();});}
 const stop=()=>kill();config.stopSignal?.addEventListener('abort',stop,{once:true});
 try{
  publish('writer-start.json',start);
  if(!child.pid)throw Error('Writer did not start');
  if(config.onStart){try{if(config.onStart(child.pid)!==undefined)throw Error();}catch{observerRefused=true;kill();}}
  if(config.stopSignal?.aborted)kill();
  timer=setTimeout(()=>{timedOut=true;kill();},config.maxDurationMs);
  // A killed child or inherited pipe must settle within the separately bounded drain.
  const aborted=armDrain;
  child.once('exit',aborted);config.stopSignal?.addEventListener('abort',aborted,{once:true});
  await ended.promise;
  config.stopSignal?.removeEventListener('abort',aborted);
  const executableUnchanged=executableDigest(command)===executableSha256;
  const receipt={version:1,ownershipId,processId:child.pid??0,startDigest:hash(canonicalSoakClaim(start)+'\n'),commandDigest,executableSha256,environmentDigest,executableUnchanged,closed,exitCode,signal,bothDrained:stdoutDrained&&stderrDrained,unexpectedOutput,observerRefused,timedOut,observedAtMs:Date.now(),observedMonotonicNs:process.hrtime.bigint().toString(),productionCoverageMs:0 as const};
  publish('writer-terminal.json',receipt);return receipt;
 }finally{clearTimeout(timer);clearTimeout(drain);config.stopSignal?.removeEventListener('abort',stop);if(!closed)kill();}
}
