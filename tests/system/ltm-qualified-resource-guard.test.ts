import test from 'node:test';
import assert from 'node:assert/strict';

// Callers and tests cross the same maintained Module Interface. These supplied
// results prove functional admission only; they are not native Docker evidence.
const modulePath='../../scripts/lib/ltm-qualified-resource-guard.mjs';
const {createQualifiedResourceGuard}=await import(modulePath);
type Result={code:number;stdout:string;stderr:string};
type Options={cleanup?:boolean;timeout?:number};
type Owned={cid:string;name:string;removedExplicit?:boolean};
const imageA='sha256:'+'a'.repeat(64),imageB='sha256:'+'b'.repeat(64),cid='c'.repeat(64),foreign='d'.repeat(64),producer='synthetic-qualification-owner';
const owned:Owned={cid,name:'synthetic-owned-container',removedExplicit:false};
const inspection=(changes:Record<string,unknown>={})=>({Id:cid,Name:'/'+owned.name,Image:imageA,Config:{Labels:{'airline-ops-lab.qualification':producer}},...changes});
const inspectResult=(rows:unknown[]):Result=>({code:0,stdout:JSON.stringify(rows),stderr:''});
function commandResults(results:(Result|Error)[]){
 const calls:{argv:string[];options:Options|undefined}[]=[];
 const command=async(argv:string[],options?:Options)=>{
  calls.push({argv:[...argv],options});
  const result=results.shift();assert.ok(result,'unexpected additional native command');
  if(result instanceof Error)throw result;
  return result;
 };
 return {command,calls};
}
function fixture(results:(Result|Error)[],containers=new Map<string,Owned>()){
 const native=commandResults(results);let currentImage=imageA;
 const guard=createQualifiedResourceGuard({command:native.command,containers,currentImageId:()=>currentImage,producerId:producer});
 return {...native,guard,containers,setImage(value:string){currentImage=value;}};
}

test('an existing image is refused after inspection without build or removal',async()=>{
 const f=fixture([{code:0,stdout:'[{"Id":"existing"}]',stderr:''}]);
 await assert.rejects(f.guard.assertImageAbsent('synthetic:protected'),/Qualified image tag collision or unknown ownership/);
 assert.deepEqual(f.calls.map(c=>c.argv),[['image','inspect','synthetic:protected']]);
});
for(const message of ['No such image: synthetic:absent','No such object: synthetic:absent'])test('an explicitly absent image can proceed: '+message,async()=>{
 const f=fixture([{code:1,stdout:'',stderr:message}]);const options={timeout:30000};
 await f.guard.assertImageAbsent('synthetic:absent',options);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0]!.options,options);
});
test('unknown image inspection refuses rather than treating failure as absence',async()=>{
 const f=fixture([{code:1,stdout:'',stderr:'permission denied'}]);
 await assert.rejects(f.guard.assertImageAbsent('synthetic:protected'),/Qualified image tag collision or unknown ownership/);
 assert.deepEqual(f.calls.map(c=>c.argv),[['image','inspect','synthetic:protected']]);
});
test('an image inspector exception is preserved',async()=>{
 const failure=Error('native capture refused');const f=fixture([failure]);
 await assert.rejects(f.guard.assertImageAbsent('synthetic:protected'),error=>error===failure);
 assert.equal(f.calls.length,1);
});

test('an unrelated container is refused before any native command',async()=>{
 const f=fixture([]);await assert.rejects(f.guard.admitRemoval([foreign]),/Qualified removal has no creation identity/);
 assert.deepEqual(f.calls,[]);assert.equal(f.containers.size,0);
});
test('matching creation identity is admitted without removing or mutating it',async()=>{
 const row={...owned},f=fixture([inspectResult([inspection()])],new Map([[row.name,row]])),options={timeout:30000};
 const admitted=await f.guard.admitRemoval([cid],options);
 assert.equal(admitted.length,1);assert.equal(admitted[0],row);assert.equal(row.removedExplicit,false);assert.equal(f.containers.get(row.name),row);
 assert.deepEqual(f.calls.map(c=>c.argv),[['inspect',cid]]);assert.equal(f.calls[0]!.options,options);
});
for(const [name,changes] of [
 ['container identity',{Id:foreign}],['container name',{Name:'/unrelated'}],['image identity',{Image:imageB}],
 ['qualification owner',{Config:{Labels:{'airline-ops-lab.qualification':'another-owner'}}}],
] as const)test('a changed '+name+' refuses without destructive commands',async()=>{
 const row={...owned},f=fixture([inspectResult([inspection(changes)])],new Map([[row.name,row]]));
 await assert.rejects(f.guard.admitRemoval([cid]),/Qualified removal identity refused/);
 assert.deepEqual(f.calls.map(c=>c.argv),[['inspect',cid]]);assert.equal(row.removedExplicit,false);
});
for(const [name,result] of [
 ['failed inspection',{code:1,stdout:'[]',stderr:'not available'}],
 ['missing inspection',inspectResult([])],['ambiguous inspection',inspectResult([inspection(),inspection({Id:foreign})])],
] as const)test(name+' refuses admission and preserves the registry',async()=>{
 const row={...owned},f=fixture([result],new Map([[row.name,row]]));
 await assert.rejects(f.guard.admitRemoval([cid]),/Qualified removal identity refused/);
 assert.deepEqual(f.calls.map(c=>c.argv),[['inspect',cid]]);assert.equal(f.containers.get(row.name),row);assert.equal(row.removedExplicit,false);
});
test('malformed inspection and native exceptions are not converted into admission',async()=>{
 const row={...owned},bad=fixture([{code:0,stdout:'{',stderr:''}],new Map([[row.name,row]]));
 await assert.rejects(bad.guard.admitRemoval([cid]),SyntaxError);assert.equal(row.removedExplicit,false);
 const error=Error('original native failure'),failed=fixture([error],new Map([[row.name,row]]));
 await assert.rejects(failed.guard.admitRemoval([cid]),value=>value===error);assert.equal(row.removedExplicit,false);
});
test('a batch containing an unrelated resource cannot perform partial removal',async()=>{
 const row={...owned},f=fixture([inspectResult([inspection()])],new Map([[row.name,row]]));
 await assert.rejects(f.guard.admitRemoval([cid,foreign]),/Qualified removal has no creation identity/);
 assert.deepEqual(f.calls.map(c=>c.argv),[['inspect',cid]]);assert.equal(row.removedExplicit,false);
});
test('image identity is read live between admission calls',async()=>{
 const row={...owned},f=fixture([inspectResult([inspection()]),inspectResult([inspection()]),inspectResult([inspection({Image:imageB})])],new Map([[row.name,row]]));
 assert.equal((await f.guard.admitRemoval([cid]))[0],row);f.setImage(imageB);
 await assert.rejects(f.guard.admitRemoval([cid]),/Qualified removal identity refused/);
 assert.equal((await f.guard.admitRemoval([cid]))[0],row);assert.equal(f.calls.length,3);assert.equal(row.removedExplicit,false);
});
test('creation registry additions and removals take effect on the same guard',async()=>{
 const row={...owned},f=fixture([inspectResult([inspection()])]);
 await assert.rejects(f.guard.admitRemoval([cid]),/Qualified removal has no creation identity/);assert.equal(f.calls.length,0);
 f.containers.set(row.name,row);assert.equal((await f.guard.admitRemoval([cid]))[0],row);assert.equal(f.calls.length,1);
 f.containers.delete(row.name);await assert.rejects(f.guard.admitRemoval([cid]),/Qualified removal has no creation identity/);
 assert.equal(f.calls.length,1);assert.equal(row.removedExplicit,false);
});


test('a present volume is refused without creating or removing resources',async()=>{
 const f=fixture([{code:0,stdout:'[{"Name":"synthetic-protected-volume"}]',stderr:''}]);
 await assert.rejects(f.guard.assertVolumeAbsent('synthetic-protected-volume'),/Qualified volume collision or unknown ownership/);
 assert.deepEqual(f.calls.map(c=>c.argv),[['volume','inspect','synthetic-protected-volume']]);
});
test('an explicitly absent volume can proceed with the original command options',async()=>{
 const f=fixture([{code:1,stdout:'',stderr:'No such volume: synthetic-absent'}]),options={timeout:30000};
 await f.guard.assertVolumeAbsent('synthetic-absent',options);
 assert.deepEqual(f.calls.map(c=>c.argv),[['volume','inspect','synthetic-absent']]);assert.equal(f.calls[0]!.options,options);
});
test('unknown volume inspection cannot establish absence',async()=>{
 const f=fixture([{code:1,stdout:'',stderr:'permission denied'}]);
 await assert.rejects(f.guard.assertVolumeAbsent('synthetic-protected-volume'),/Qualified volume collision or unknown ownership/);
 assert.deepEqual(f.calls.map(c=>c.argv),[['volume','inspect','synthetic-protected-volume']]);
});
test('a volume inspector exception remains the original failure',async()=>{
 const failure=Error('volume native capture unavailable'),f=fixture([failure]);
 await assert.rejects(f.guard.assertVolumeAbsent('synthetic-protected-volume'),error=>error===failure);assert.equal(f.calls.length,1);
});
test('volume admission uses each current inspection rather than caching absence',async()=>{
 const f=fixture([{code:1,stdout:'',stderr:'no such volume: synthetic-changing'},{code:0,stdout:'[{"Name":"synthetic-changing"}]',stderr:''}]);
 await f.guard.assertVolumeAbsent('synthetic-changing');
 await assert.rejects(f.guard.assertVolumeAbsent('synthetic-changing'),/Qualified volume collision or unknown ownership/);
 assert.deepEqual(f.calls.map(c=>c.argv),[['volume','inspect','synthetic-changing'],['volume','inspect','synthetic-changing']]);
});
