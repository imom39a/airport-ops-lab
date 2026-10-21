// Independent raw-census derivation. Never imports the writer registry/WorkLedger.
const keys=Object.keys,own=Object.getOwnPropertyDescriptor,finite=Number.isFinite,same=Object.is,create=Object.create;
const parseTime=Date.parse,NativeDate=Date,iso=Date.prototype.toISOString,apply=Reflect.apply;
const isArray=Array.isArray;
interface Node {value:unknown;next:Node|null}
function numeric(root:unknown,reserve:(bytes:number)=>void):number {
 reserve(32);const first=create(null);first.value=root;first.next=null;let next:Node|null=first,count=0;
 while(next){
  if(++count>1_000_000)return 0;
  const value=next.value;next=next.next;
  if(typeof value==='number'&&(!finite(value)||same(value,-0)))return 0;
  if(value!==null&&typeof value==='object'){
   const names=keys(value);reserve(names.length*8);
   for(let i=0;i<names.length;i++){
    const slot=own(value,names[i]!);if(!slot||!own(slot,'value'))return 0;
    reserve(Buffer.byteLength(names[i]!)+32);const item=create(null);item.value=slot.value;item.next=next;next=item;
   }
  }
 }
 return 1;
}
function count(raw:string,literal:string){let n=0,at=0;for(;;){const found=raw.indexOf(literal,at);if(found<0)return n;n++;at=found+literal.length;}}
function canonicalTime(value:unknown):boolean {
 if(typeof value!=='string'||!/^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/.test(value))return false;
 const time=parseTime(value);return finite(time)&&apply(iso,new NativeDate(time),[])===value;
}
export function independentWorkProjection(raw:string,value:unknown,sqliteValid:unknown,reserve:(bytes:number)=>void):Record<string,unknown> {
 const roundtrip=numeric(value,reserve);
 const absent={roundtrip_safe:roundtrip,fast_shape:0,work_id:null,status:null,time_basis:null,due_time:null,retry_at:null,work_order:null};
 if(!roundtrip||sqliteValid!==1||value===null||typeof value!=='object'||isArray(value)||raw.includes('\\u'))return absent;
 const required=['id','kind','dueTime','timeBasis','order','status','attempt','operationId','payload','workstationId'];
 for(const name of required)if(!own(value,name)||count(raw,'"'+name+'"')!==1)return absent;
 for(const name of ['retryAt','blockedContext'])if(count(raw,'"'+name+'"')>1)return absent;
 const field=(name:string)=>own(value,name)?.value;
 for(const name of ['id','operationId','workstationId'])if(typeof field(name)!=='string'||field(name).length===0)return absent;
 if(field('payload')===null||typeof field('payload')!=='object'||isArray(field('payload')))return absent;
 if(!['check-in','pass-output','bag-accept','boarding','gate-change','flight-movement','print','bag-load'].includes(field('kind'))||!['pending','blocked','done','cancelled','failed'].includes(field('status'))||!['simulation','wall'].includes(field('timeBasis')))return absent;
 // SQLite's JSON integer type depends on the literal, not Number.isInteger alone.
 for(const name of ['order','attempt']){
  const expression=new RegExp('"'+name+'"[ \t\r\n]*:[ \t\r\n]*(-?(?:0|[1-9][0-9]*))[ \t\r\n]*(?=[,}])');
  if(!expression.test(raw)||!Number.isSafeInteger(field(name)))return absent;
 }
 if(field('attempt')<0||!canonicalTime(field('dueTime')))return absent;
 if(own(value,'retryAt')&&!canonicalTime(field('retryAt')))return absent;
 if(own(value,'blockedContext')&&typeof field('blockedContext')!=='string')return absent;
 return {roundtrip_safe:roundtrip,fast_shape:1,work_id:field('id'),status:field('status'),time_basis:field('timeBasis'),due_time:field('dueTime'),retry_at:field('retryAt')??null,work_order:field('order')};
}
