import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('ledger packaging preserves admitted original record bytes with a one MiB file cap',async t=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ltm-ledger-artifacts-')));chmodSync(root,0o700);t.after(()=>rmSync(root,{recursive:true,force:true}));
 const source=join(root,'000000000001.json'),bytes='{"original":true}\n';writeFileSync(source,bytes,{mode:0o600});
 const module=await import(new URL('../../scripts/lib/ltm-soak-artifacts.ts',import.meta.url).href);
 const expectedDigest=createHash('sha256').update(bytes).digest('hex');
 const file={path:source,name:'000000000001.json',role:'ledger' as const,expectedDigest,maximumBytes:1024};
 const result=await module.packageSoakArtifacts({directory:join(root,'ledger'),files:[file],maxFiles:4097,maxTotalBytes:2*1024*1024});
 assert.equal(readFileSync(join(root,'ledger',file.name),'utf8'),bytes);assert.equal(result.artifacts[0].digest,expectedDigest);
 await assert.rejects(module.packageSoakArtifacts({directory:join(root,'excessive'),files:[{...file,maximumBytes:1024*1024+1}],maxFiles:4097,maxTotalBytes:2*1024*1024}));
 assert.equal(existsSync(join(root,'excessive')),false);
});

test('artifact packaging preserves original admitted byte order and never changes sources',async t=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ltm-artifacts-')));chmodSync(root,0o700);t.after(()=>rmSync(root,{recursive:true,force:true}));
 const first=join(root,'000002.raw'),second=join(root,'000001.raw');
 writeFileSync(first,'second original\n',{mode:0o600});writeFileSync(second,'first original\n',{mode:0o600});
 const module=await import(new URL('../../scripts/lib/ltm-soak-artifacts.ts',import.meta.url).href);
 const firstDigest=createHash('sha256').update('second original\n').digest('hex'),secondDigest=createHash('sha256').update('first original\n').digest('hex');
 const result=await module.packageSoakArtifacts({directory:join(root,'capture'),files:[
  {path:first,name:'capture-2.raw',role:'telemetry',expectedDigest:firstDigest,maximumBytes:1024},
  {path:second,name:'capture-1.raw',role:'telemetry',expectedDigest:secondDigest,maximumBytes:1024}
 ],maxTotalBytes:2048,maxFiles:2});
 assert.deepEqual(result,{artifacts:[{name:'capture-2.raw',role:'telemetry',bytes:16,digest:firstDigest},{name:'capture-1.raw',role:'telemetry',bytes:15,digest:secondDigest}],productionCoverageMs:0});
 assert.equal(readFileSync(join(root,'capture','capture-2.raw'),'utf8'),'second original\n');assert.equal(readFileSync(first,'utf8'),'second original\n');
 await assert.rejects(module.packageSoakArtifacts({directory:join(root,'capture'),files:[],maxTotalBytes:2048,maxFiles:2}));
});

test('artifact packaging refuses changed bytes, excessive inventory, unsafe files and private inputs',async t=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ltm-artifacts-refusal-')));chmodSync(root,0o700);t.after(()=>rmSync(root,{recursive:true,force:true}));
 const module=await import(new URL('../../scripts/lib/ltm-soak-artifacts.ts',import.meta.url).href);
 const source=join(root,'source.raw');writeFileSync(source,'original',{mode:0o600});const digest=createHash('sha256').update('original').digest('hex');
 const file={path:source,name:'original.raw',role:'telemetry',expectedDigest:digest,maximumBytes:1024};
 const input={directory:join(root,'never-created'),files:[file],maxTotalBytes:1024,maxFiles:1};
 await assert.rejects(module.packageSoakArtifacts({...input,files:[{...file,maximumBytes:7}]}));assert.equal(existsSync(input.directory),false);
 await assert.rejects(module.packageSoakArtifacts({...input,files:[file,file]}));assert.equal(existsSync(input.directory),false);
 chmodSync(source,0o644);await assert.rejects(module.packageSoakArtifacts(input));chmodSync(source,0o600);
 const alias=join(root,'alias.raw');symlinkSync(source,alias);await assert.rejects(module.packageSoakArtifacts({...input,files:[{...file,path:alias}]}));
 const hard=join(root,'hard.raw');linkSync(source,hard);await assert.rejects(module.packageSoakArtifacts(input));rmSync(hard);
 const env=join(root,'.env');writeFileSync(env,'private',{mode:0o600});await assert.rejects(module.packageSoakArtifacts({...input,files:[{...file,path:env}]}));
 const protectedDirectory=join(root,'tests','support');mkdirSync(protectedDirectory,{recursive:true,mode:0o700});const protectedFixture=join(protectedDirectory,'agent-gate-fixture.ts');writeFileSync(protectedFixture,'synthetic refusal fixture',{mode:0o600});
 await assert.rejects(module.packageSoakArtifacts({...input,files:[{...file,path:protectedFixture}]}));assert.equal(existsSync(input.directory),false);
 writeFileSync(source,'changed!',{mode:0o600});const failedDirectory=join(root,'changed-attempt');await assert.rejects(module.packageSoakArtifacts({...input,directory:failedDirectory}));
 assert.equal(readFileSync(source,'utf8'),'changed!');assert.equal(statSync(failedDirectory).mode&0o777,0o700);assert.equal(statSync(join(failedDirectory,'original.raw')).mode&0o777,0o600);
 await assert.rejects(module.packageSoakArtifacts({...input,directory:failedDirectory,files:[{...file,expectedDigest:createHash('sha256').update('changed!').digest('hex')}]}));
 assert.equal(readFileSync(join(failedDirectory,'original.raw'),'utf8'),'changed!');
});
