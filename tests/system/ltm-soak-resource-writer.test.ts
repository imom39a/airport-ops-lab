import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,readFile,rm,readdir,stat,writeFile,rename,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {openLtmSoakResourceWriter} from '../../scripts/lib/ltm-soak-resource-writer.ts';
import {decodeSoakResourceObservation} from '../../scripts/lib/ltm-soak-result.ts';
const hash=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
async function frame(){
 const ownershipId='a1e88bf6-1d30-4aa2-a8cf-f1d88ed66c3a',containerId='b'.repeat(64),containerName='airline-ltm-soak-'+ownershipId+'-service',helperBinaryDigest='c'.repeat(64);
 const raw=JSON.stringify({BlockIO:'0B / 0B',CPUPerc:'1%',Container:containerId,ID:containerId,MemPerc:'1%',MemUsage:'10MiB / 512MiB',Name:containerName,NetIO:'0B / 0B',PIDs:'2'})+'\n';
 const host=JSON.stringify({version:1,kind:'darwin-host',bootRef:'sha256:'+'a'.repeat(64),continuousBeforeNs:'10000000000',awakeNs:'9000000000',realtimeNs:'1000000000000000000',continuousAfterNs:'10000001000'})+'\n';
 const value={version:1,kind:'measurement-resource',ownershipId,containerId,containerName,stats:{raw,rawDigest:hash(raw),startedAt:'2026-10-12T00:00:00.000Z',receivedAt:'2026-10-12T00:00:00.001Z',startMonotonicNs:'1',receivedMonotonicNs:'2',configuredMemoryBytes:536870912},hostBefore:{raw:host,digest:hash(host)},hostAfter:{raw:host,digest:hash(host)},helperBinaryDigest,writer:{processId:123,rssBytes:1048576,observedAt:'2026-10-12T00:00:00.001Z',monotonicNs:'3'},productionCoverageMs:0};
 await decodeSoakResourceObservation(value,{ownershipId,containerId,containerName,helperBinaryDigest,writerProcessId:123});return value;
}
async function directory(t:test.TestContext){const parent=await realpath(await mkdtemp(join(tmpdir(),'ltm-resource-files-')));t.after(()=>rm(parent,{recursive:true,force:true}));return join(parent,'resources');}
const limits={maxSegmentBytes:8192,maxTotalBytes:65536,maxSegments:10,maxObservations:100};
test('resource writer preserves admitted raw host and Docker bytes in an immutable complete envelope',async t=>{
 const path=await directory(t),writer=openLtmSoakResourceWriter({directory:path,...limits}),value=await frame();writer.append(value);const result=writer.close();
 assert.equal(result.observations,1);assert.equal(result.productionCoverageMs,0);assert.equal(result.artifacts.length,1);
 const artifact=result.artifacts[0],bytes=await readFile(join(path,artifact.name));assert.deepEqual(JSON.parse(bytes.toString()),{version:1,observations:[value]});assert.equal(artifact.bytes,bytes.length);assert.equal(artifact.digest,hash(bytes));
});

test('unknown hidden resource keys cannot enter original evidence',async t=>{
 const path=await directory(t),writer=openLtmSoakResourceWriter({directory:path,...limits}),value=await frame();Object.defineProperty(value.stats,'secret',{value:'PRIVATE_VALUE',enumerable:false});
 assert.throws(()=>writer.append(value),/Resource writer refused/);assert.equal(writer.close().observations,0);
});

test('ordered observations rotate into bounded complete segments',async t=>{
 const path=await directory(t),writer=openLtmSoakResourceWriter({directory:path,...limits,maxSegmentBytes:2048}),value=await frame();
 for(let i=1;i<=3;i++)writer.append({...value,writer:{...value.writer,rssBytes:i*1048576}});
 const result=writer.close();assert.equal(result.observations,3);assert.equal(result.artifacts.length,3);
 const seen=[];for(const artifact of result.artifacts){const bytes=await readFile(join(path,artifact.name));assert.ok(bytes.length<=2048);seen.push(...JSON.parse(bytes.toString()).observations.map((item:typeof value)=>item.writer.rssBytes));const mode=(await stat(join(path,artifact.name))).mode&0o777;assert.equal(mode,0o600);}
 assert.deepEqual(seen,[1048576,2097152,3145728]);assert.deepEqual((await readdir(path)).sort(),result.artifacts.map(item=>item.name).sort());
});
test('bounded capacity rejects the next frame before changing earlier evidence',async t=>{
 const path=await directory(t),writer=openLtmSoakResourceWriter({directory:path,...limits,maxSegmentBytes:2048,maxSegments:2,maxObservations:2}),value=await frame();writer.append(value);writer.append(value);
 const names=await readdir(path),before=await Promise.all(names.map(name=>readFile(join(path,name))));assert.throws(()=>writer.append(value),/Resource writer refused/);
 const after=await Promise.all(names.map(name=>readFile(join(path,name))));assert.deepEqual(after,before);assert.equal(writer.close().observations,2);
});
test('total byte reservation includes each completed envelope and refuses oversize raw frames',async t=>{
 const path=await directory(t),writer=openLtmSoakResourceWriter({directory:path,...limits,maxSegmentBytes:2048,maxTotalBytes:2048}),value=await frame();writer.append(value);assert.throws(()=>writer.append(value));assert.throws(()=>writer.append({...value,stats:{...value.stats,raw:'x'.repeat(8192)}}));
 const result=writer.close();assert.equal(result.observations,1);assert.ok(result.artifacts[0].bytes<=2048);
});
test('unclosed output is partial and a new writer never salvages its directory',async t=>{
 const path=await directory(t),writer=openLtmSoakResourceWriter({directory:path,...limits}),value=await frame();writer.append(value);
 const names=await readdir(path);assert.equal(names.length,1);assert.match(names[0],/^\.pending-resource-/);const before=await readFile(join(path,names[0]));assert.throws(()=>JSON.parse(before.toString()));assert.throws(()=>openLtmSoakResourceWriter({directory:path,...limits}));assert.deepEqual(await readFile(join(path,names[0])),before);writer.close();
});
test('replaced output directory cannot produce completed evidence',async t=>{
 const path=await directory(t),writer=openLtmSoakResourceWriter({directory:path,...limits}),value=await frame();writer.append(value);await rename(path,path+'-old');await mkdir(path,{mode:0o700});await writeFile(join(path,'marker'),'retained',{mode:0o600});
 assert.throws(()=>writer.close(),/Resource writer refused/);assert.equal(await readFile(join(path,'marker'),'utf8'),'retained');
});
test('closed writer cannot append or report a second completion',async t=>{
 const path=await directory(t),writer=openLtmSoakResourceWriter({directory:path,...limits}),value=await frame();writer.append(value);writer.close();assert.throws(()=>writer.append(value));assert.throws(()=>writer.close());
});

test('same-size partial evidence replacement cannot be published with an original digest',async t=>{
 const path=await directory(t),writer=openLtmSoakResourceWriter({directory:path,...limits}),value=await frame();writer.append(value);const names=await readdir(path),pending=join(path,names[0]),bytes=await readFile(pending);bytes[1]=0x78;await writeFile(pending,bytes,{mode:0o600});assert.throws(()=>writer.close(),/Resource writer refused/);assert.equal((await readdir(path)).some(name=>name.endsWith('.json')),false);
});
