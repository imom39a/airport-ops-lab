import {createHash,randomUUID} from 'node:crypto';
import {constants,closeSync,fstatSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,realpathSync,readSync,unlinkSync,writeSync} from 'node:fs';
import {join} from 'node:path';
import {canonicalSoakClaim} from './ltm-soak-result.ts';
export interface LtmSoakResourceWriterInput {directory:string;maxSegmentBytes:number;maxTotalBytes:number;maxSegments:number;maxObservations:number}
export interface LtmSoakResourceArtifact {name:string;bytes:number;digest:string}
const prefix=Buffer.from('{"observations":['),suffix=Buffer.from('],"version":1}\n');
const refuse=():never=>{throw Error('Resource writer refused');};
function exact(value:unknown,keys:string[]):asserts value is Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.getOwnPropertySymbols(value).length||Object.getOwnPropertyNames(value).sort().join(',')!==keys.sort().join(','))return refuse();
 for(const descriptor of Object.values(Object.getOwnPropertyDescriptors(value)))if(!('value' in descriptor))return refuse();
}
/** Shape only. The caller must first use decodeSoakResourceObservation with its
 * independently owned expected identities. Original raw bytes remain untouched. */
function frame(value:unknown){
 exact(value,['version','kind','ownershipId','containerId','containerName','stats','hostBefore','hostAfter','helperBinaryDigest','writer','productionCoverageMs']);
 if(value.version!==1||value.kind!=='measurement-resource'||value.productionCoverageMs!==0)return refuse();
 for(const key of ['ownershipId','containerId','containerName','helperBinaryDigest'])if(typeof value[key]!=='string')return refuse();
 exact(value.stats,['raw','rawDigest','startedAt','receivedAt','startMonotonicNs','receivedMonotonicNs','configuredMemoryBytes']);
 exact(value.hostBefore,['raw','digest']);exact(value.hostAfter,['raw','digest']);exact(value.writer,['processId','rssBytes','observedAt','monotonicNs']);
 for(const key of ['raw','rawDigest','startedAt','receivedAt','startMonotonicNs','receivedMonotonicNs'])if(typeof value.stats[key]!=='string')return refuse();
 for(const witness of [value.hostBefore,value.hostAfter])if(typeof witness.raw!=='string'||typeof witness.digest!=='string')return refuse();
 for(const key of ['configuredMemoryBytes'])if(!Number.isSafeInteger(value.stats[key])||Number(value.stats[key])<=0)return refuse();
 for(const key of ['processId','rssBytes'])if(!Number.isSafeInteger(value.writer[key])||Number(value.writer[key])<=0)return refuse();
 if(typeof value.writer.observedAt!=='string'||typeof value.writer.monotonicNs!=='string')return refuse();
 const bytes=Buffer.from(canonicalSoakClaim(value));if(bytes.length>8192)return refuse();return bytes;
}
/** A new private directory owns a synchronous bounded stream. Finished files
 * are exclusively published; partial files are never returned as artifacts.
 * Closing returns storage evidence only and earns zero production coverage. */
export function openLtmSoakResourceWriter(input:LtmSoakResourceWriterInput){
 const config={...input};
 for(const [key,cap] of [['maxSegmentBytes',8*1024*1024],['maxTotalBytes',2*1024*1024*1024],['maxSegments',1000],['maxObservations',200000]] as const)if(!Number.isSafeInteger(config[key])||config[key]<1||config[key]>cap)return refuse();
 if(config.maxSegmentBytes<prefix.length+suffix.length+2||config.maxTotalBytes<prefix.length+suffix.length+2)return refuse();
 mkdirSync(config.directory,{mode:0o700});
 const identity=lstatSync(config.directory);
 if(realpathSync(config.directory)!==config.directory||identity.uid!==process.getuid?.()||(identity.mode&0o777)!==0o700)return refuse();
 let closed=false,poisoned=false,observations=0,totalBytes=0;
 const artifacts:LtmSoakResourceArtifact[]=[];
 let active:{fd:number;path:string;bytes:number;count:number;digest:ReturnType<typeof createHash>;dev:number;ino:number}|undefined;
 function stable(){const now=lstatSync(config.directory);if(!now.isDirectory()||now.dev!==identity.dev||now.ino!==identity.ino||now.uid!==identity.uid||(now.mode&0o777)!==0o700||realpathSync(config.directory)!==config.directory)return refuse();}
 function syncDirectory(){const fd=openSync(config.directory,constants.O_RDONLY|constants.O_NOFOLLOW);try{fsyncSync(fd);}finally{closeSync(fd);}}
 function write(bytes:Buffer){const a=active!;const stat=fstatSync(a.fd);if(!stat.isFile()||stat.dev!==a.dev||stat.ino!==a.ino||stat.nlink!==1||stat.uid!==identity.uid||(stat.mode&0o777)!==0o600||stat.size!==a.bytes)return refuse();let offset=0;while(offset<bytes.length){const n=writeSync(a.fd,bytes,offset,bytes.length-offset,null);if(!n)return refuse();offset+=n;}a.bytes+=bytes.length;a.digest.update(bytes);}
 function start(){stable();const path=join(config.directory,'.pending-resource-'+randomUUID()),fd=openSync(path,constants.O_CREAT|constants.O_EXCL|constants.O_RDWR|constants.O_NOFOLLOW,0o600),stat=fstatSync(fd);active={fd,path,bytes:0,count:0,digest:createHash('sha256'),dev:stat.dev,ino:stat.ino};write(prefix);}
 function finish(){if(!active)return;stable();const a=active;write(suffix);fsyncSync(a.fd);
 const before=fstatSync(a.fd),observed=createHash('sha256'),buffer=Buffer.alloc(65536);let offset=0;
 while(offset<a.bytes){const n=readSync(a.fd,buffer,0,Math.min(buffer.length,a.bytes-offset),offset);if(!n)return refuse();observed.update(buffer.subarray(0,n));offset+=n;}
 const after=fstatSync(a.fd);if(observed.digest('hex')!==a.digest.copy().digest('hex')||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)return refuse();
 closeSync(a.fd);a.fd=-1;const name='resource-'+String(artifacts.length+1).padStart(6,'0')+'.json';
 const stat=lstatSync(a.path);if(stat.dev!==a.dev||stat.ino!==a.ino||stat.nlink!==1||stat.size!==a.bytes)return refuse();linkSync(a.path,join(config.directory,name));unlinkSync(a.path);syncDirectory();artifacts.push({name,bytes:a.bytes,digest:a.digest.digest('hex')});totalBytes+=a.bytes;active=undefined;}
 function failed(){poisoned=true;if(active&&active.fd>=0){closeSync(active.fd);active.fd=-1;}}
 return {
 append(value:unknown){
  if(closed||poisoned)return refuse();stable();const bytes=frame(value);
  if(observations>=config.maxObservations)return refuse();
  const fits=active&&active.bytes+(active.count?1:0)+bytes.length+suffix.length<=config.maxSegmentBytes;
  const segmentCount=artifacts.length+(active?1:0)+(fits?0:1);
  const projected=totalBytes+(active?active.bytes+suffix.length:0)+(fits?(active!.count?1:0)+bytes.length:prefix.length+bytes.length+suffix.length);
  if(prefix.length+bytes.length+suffix.length>config.maxSegmentBytes||segmentCount>config.maxSegments||projected>config.maxTotalBytes)return refuse();
  try{if(!fits){finish();start();}if(active!.count)write(Buffer.from(','));write(bytes);active!.count++;observations++;}catch(error){failed();throw error;}
 },
 close(){if(closed||poisoned)return refuse();try{stable();finish();closed=true;return {artifacts:artifacts.map(item=>({...item})),observations,productionCoverageMs:0 as const};}catch(error){failed();throw error;}}
 };
}
