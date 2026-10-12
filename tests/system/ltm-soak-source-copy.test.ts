import {measurementDockerImmutableDigest} from '../../scripts/lib/ltm-soak-docker-owner.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,mkdirSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
async function fixture(stage:'before-quiet'|'after-stop'='after-stop',changed=false){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'ltm-source-copy-')));chmodSync(directory,0o700);
 const database=join(directory,'fixture.sqlite');const db=new DatabaseSync(database);db.exec('CREATE TABLE proof(value TEXT); INSERT INTO proof VALUES (\'retained\')');db.close();chmodSync(database,0o600);
 const cid='a'.repeat(64),image='sha256:'+ 'b'.repeat(64),ownershipId='11111111-1111-4111-8111-111111111111';
 const configDirectory=join(directory,'config');mkdirSync(configDirectory,{mode:0o700});const envFile=join(directory,'private.env');writeFileSync(envFile,'OPS_DATABASE_PATH=/data/airline-ops.sqlite\n',{mode:0o600});
 const source={Id:cid,Name:'/owned-source',Image:image,Config:{Labels:{'airline-ops-lab.measurement':ownershipId}},HostConfig:{},Mounts:[{Type:'volume',Name:'owned-volume',Destination:'/data',RW:true}],State:{Status:stage==='before-quiet'?'running':'exited',Running:stage==='before-quiet',Pid:stage==='before-quiet'?45:0,ExitCode:0,OOMKilled:false,Error:''}};
 const inventory=[{name:stage==='before-quiet'?'ltm-before-quiet.sqlite':'airline-ops.sqlite',state:'present',bytes:readFileSync(database).length,digest:hash(readFileSync(database))},{name:(stage==='before-quiet'?'ltm-before-quiet.sqlite':'airline-ops.sqlite')+'-wal',state:'absent',bytes:0},{name:(stage==='before-quiet'?'ltm-before-quiet.sqlite':'airline-ops.sqlite')+'-shm',state:'absent',bytes:0}];
 const cli=join(directory,'docker-fixture');writeFileSync(cli,`#!${process.execPath}\nconst fs=require('fs');const a=process.argv.slice(2);const i=a.findIndex(x=>['inspect','run','cp','rm','exec'].includes(x));const action=a[i];if(action==='inspect'){const id=a[i+1];console.log(JSON.stringify([id===${JSON.stringify(cid)}?${JSON.stringify(source)}:{Id:id,Name:'/'+fs.readFileSync(${JSON.stringify(join(directory,'helper-name'))},'utf8'),Image:${JSON.stringify(image)},Config:{Labels:{'airline-ops-lab.measurement':${JSON.stringify(ownershipId)}},Cmd:JSON.parse(fs.readFileSync(${JSON.stringify(join(directory,'helper-command'))},'utf8')),Entrypoint:['/bin/sh'],Healthcheck:{Test:['NONE']}},HostConfig:{ReadonlyRootfs:true,NetworkMode:'none',LogConfig:{Type:'none'},NanoCpus:1000000000,Memory:2147483648},Mounts:[{Type:'volume',Name:'owned-volume',Destination:'/data',RW:false}],State:{Status:'exited',Running:false,Pid:0,ExitCode:0,OOMKilled:false,Error:''}}]));}else if(action==='run'){fs.writeFileSync(${JSON.stringify(join(directory,'helper-command'))},JSON.stringify(a.slice(a.indexOf(${JSON.stringify(image)})+1)));fs.writeFileSync(${JSON.stringify(join(directory,'helper-name'))},a[a.indexOf('--name')+1]);fs.writeFileSync(a[a.indexOf('--cidfile')+1],'c'.repeat(64));const files=${JSON.stringify(inventory)};const countFile=${JSON.stringify(join(directory,'count'))};const count=fs.existsSync(countFile)?Number(fs.readFileSync(countFile,'utf8'))+1:1;fs.writeFileSync(countFile,String(count));if(${changed}&&count>1)files[0].digest='9'.repeat(64);console.log(JSON.stringify({version:1,files}));}else if(action==='cp'){fs.copyFileSync(${JSON.stringify(database)},a.at(-1));}else if(action==='exec'){console.log(JSON.stringify({version:1,supportedBackup:true}));}else if(action==='rm'){console.log(a.at(-1));}else process.exit(1);\n`,{mode:0o700});
 let assertions=0;const prepared={version:1,ownershipId,containerId:cid,containerName:'owned-source',volumeName:'owned-volume',imageId:image,sourceFingerprint:'1'.repeat(64),requirementFingerprint:'2'.repeat(64),planDigest:'3'.repeat(64),configurationHash:'d'.repeat(64),environmentDigest:'e'.repeat(64),immutableInspectionDigest:measurementDockerImmutableDigest(source),dockerCLI:{path:cli},dockerEndpoint:{host:'unix:///private/docker.sock',configDirectory,contextDisabled:true},memoryBytes:2147483648,nanoCpus:1000000000};
 const terminal={...prepared,terminalInspectionDigest:hash(JSON.stringify(source)),startedAt:'2026-10-12T00:00:00.000Z',finishedAt:'2026-10-12T00:01:00.000Z',state:'exited',containerExitCode:0,oomKilled:false,transportComplete:true,shutdownCompleteDigest:'f'.repeat(64),commandDigest:'0'.repeat(64),transportProcessId:123};
 const module=await import('../../scripts/lib/ltm-soak-source-copy.ts');
 const input={owner:{assertPreparedInputs:async()=>{assertions++;return prepared;},terminalReceipt:async()=>terminal},prepared,stage,directory:join(directory,'capture'),configuration:{envFile,configDirectory,attemptDirectory:directory,sourceTerminal:terminal},limits:{maxRawBytes:2147483648,maxDurationMs:120000,operationMs:3000,maxOutputBytes:65536}};
 return {module,input,inventory,assertions:()=>assertions};
}
test('owned stopped source copy retains witnessed WAL absence and normalizes actual copied SQLite',async()=>{
 const f=await fixture();const result=await f.module.captureLtmSoakSourceCopy(f.input);
 const {verifySoakSourceCopyWitness}=await import('../../scripts/lib/ltm-soak-result.ts');
 const expected={prepared:f.input.prepared,terminal:f.input.configuration.sourceTerminal,databaseDigest:result.normalizedDigest,databaseBytes:readFileSync(result.normalizedPath).length};
 assert.equal(verifySoakSourceCopyWitness(result,expected).productionCoverageMs,0);
 assert.throws(()=>verifySoakSourceCopyWitness({...result,normalizedDigest:'0'.repeat(64)},expected));
 assert.throws(()=>verifySoakSourceCopyWitness({...result,sourceReceipt:{...result.sourceReceipt,imageId:'sha256:'+'0'.repeat(64)}},expected));
 assert.equal(result.productionCoverageMs,0);assert.deepEqual(result.sourceInventory,f.inventory);assert.ok(f.assertions()>=8);
 const frozen=new DatabaseSync(result.normalizedPath,{readOnly:true});assert.equal(frozen.prepare('SELECT value FROM proof').get()!.value,'retained');frozen.close();assert.equal(hash(readFileSync(result.normalizedPath)),result.normalizedDigest);
});
test('running owned source uses supported backup and preserves its captured bytes',async()=>{
 const f=await fixture('before-quiet');const result=await f.module.captureLtmSoakSourceCopy(f.input);assert.equal(result.sourceInventory[0]!.name,'ltm-before-quiet.sqlite');assert.equal(result.productionCoverageMs,0);const {canonicalSoakClaim}=await import('../../scripts/lib/ltm-soak-result.ts');assert.doesNotThrow(()=>canonicalSoakClaim(result));
});
test('changed source inventory refuses completion',async()=>{const f=await fixture('after-stop',true);await assert.rejects(f.module.captureLtmSoakSourceCopy(f.input),/Owned source copy refused/);});
test('container exit without joined attach and producer completion refuses copy',async()=>{const f=await fixture();f.input.configuration.sourceTerminal.transportComplete=false;await assert.rejects(f.module.captureLtmSoakSourceCopy(f.input),/Owned source copy refused/);assert.equal(f.assertions(),0);});
test('bounded copy command timeout leaves no completed receipt',async()=>{
 const f=await fixture();const cli=f.input.prepared.dockerCLI.path;const script=readFileSync(cli,'utf8');writeFileSync(cli,script.replace("fs.copyFileSync(","while(true){};fs.copyFileSync("));f.input.limits.operationMs=100;
 await assert.rejects(f.module.captureLtmSoakSourceCopy(f.input),/Owned source copy refused/);
 assert.throws(()=>readFileSync(join(f.input.directory,'source-copy-receipt.json')),{code:'ENOENT'});
});
test('secret-free production configuration leaf is accessible beneath private attempt',async()=>{
 const f=await fixture();chmodSync(f.input.configuration.configDirectory,0o755);const result=await f.module.captureLtmSoakSourceCopy(f.input);assert.equal(result.productionCoverageMs,0);assert.ok(f.assertions()>0);
});
