import {createHash} from 'node:crypto';
import {constants,closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync,chmodSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {decodeDarwinHost} from './ltm-soak-host.ts';
const unavailable=():never=>{throw new Error('HOST_PROBE_UNAVAILABLE');};
const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
function fileDigest(path:string,cap:number) {
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try {const before=fstatSync(fd);if(!before.isFile()||before.size>cap)return unavailable();
 const digest=createHash('sha256'),buffer=Buffer.alloc(65536);let offset=0;
 while(offset<before.size){const length=readSync(fd,buffer,0,Math.min(buffer.length,before.size-offset),offset);if(!length)return unavailable();digest.update(buffer.subarray(0,length));offset+=length;}
 const after=fstatSync(fd);if(before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)return unavailable();return digest.digest('hex');
 }finally{closeSync(fd);}
}
export interface DarwinHostPins {version:1;sourcePath:string;sourceSha256:string;compilerPath:string;compilerSha256:string;sdkPath:string;flags:string[];binaryPath:string;binarySha256:string}
/** Prequiet only. Uses a configured existing compiler, never a shim that may
 * launch developer-tools installation. No global installs or system writes. */
export async function prepareDarwinHostProbe(directory:string):Promise<DarwinHostPins> {
 try {
 if(process.platform!=='darwin')return unavailable();
 const parent=lstatSync(directory);if(realpathSync(directory)!==directory||!parent.isDirectory()||parent.uid!==process.getuid?.()||(parent.mode&0o777)!==0o700)return unavailable();
 const selected=spawnSync('/usr/bin/xcode-select',['-p'],{timeout:2000,maxBuffer:1024,encoding:'utf8'});
 if(selected.error||selected.status!==0||selected.stderr||!selected.stdout.endsWith('\n'))return unavailable();
 const developer=selected.stdout.trim();if(!developer.startsWith('/')||developer.includes('\n')||developer.length>512)return unavailable();
 const compilerPath=realpathSync(join(developer,'Toolchains/XcodeDefault.xctoolchain/usr/bin/clang'));
 const sdkPath=realpathSync(join(developer,'Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk'));
 if(!lstatSync(sdkPath).isDirectory())return unavailable();
 const sourcePath=realpathSync(join(dirname(fileURLToPath(import.meta.url)),'ltm-soak-darwin-host.c'));
 const binaryPath=join(directory,'darwin-host-probe');
 // Reserve the exact owned name. Never overwrite an earlier attempt.
 const reserved=openSync(binaryPath,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY,0o700);closeSync(reserved);
 const sourceSha256=fileDigest(sourcePath,65536),compilerSha256=fileDigest(compilerPath,512*1024*1024);
 const flags=['-isysroot',sdkPath,'-O2','-Wall','-Wextra','-Werror','-Wno-deprecated-declarations'];
 const compiled=spawnSync(compilerPath,[...flags,sourcePath,'-o',binaryPath],{timeout:30000,maxBuffer:32768});
 if(compiled.error||compiled.status!==0||compiled.stderr.length||compiled.stdout.length)return unavailable();
 if(fileDigest(sourcePath,65536)!==sourceSha256||fileDigest(compilerPath,512*1024*1024)!==compilerSha256)return unavailable();
 chmodSync(binaryPath,0o700);
 const pins:DarwinHostPins={version:1,sourcePath,sourceSha256,compilerPath,compilerSha256,sdkPath,flags,binaryPath,binarySha256:fileDigest(binaryPath,1024*1024)};
 writeFileSync(join(directory,'darwin-host-pins.json'),JSON.stringify(pins)+'\n',{flag:'wx',mode:0o600});return pins;
 }catch{return unavailable();}
}
/** Passive during quiet. This raw observation still needs the owned sampling
 * ledger, source receipt, cadence and frozen pins before earning any coverage. */
export function sampleDarwinHostProbe(pins:DarwinHostPins) {
 try {
 if(pins.version!==1||fileDigest(pins.binaryPath,1024*1024)!==pins.binarySha256)return unavailable();
 const stat=lstatSync(pins.binaryPath);if(stat.uid!==process.getuid?.()||(stat.mode&0o777)!==0o700||stat.nlink!==1)return unavailable();
 const sample=spawnSync(pins.binaryPath,[],{timeout:1000,maxBuffer:512});
 if(sample.error||sample.status!==0||sample.stderr.length)return unavailable();
 const raw=Buffer.from(sample.stdout),observation=decodeDarwinHost(raw);
 if(fileDigest(pins.binaryPath,1024*1024)!==pins.binarySha256)return unavailable();
 return {observation,raw,rawSha256:hash(raw),productionCoverageMs:0 as const};
 }catch{return unavailable();}
}
