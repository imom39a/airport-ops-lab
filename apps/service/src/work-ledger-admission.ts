/** Independent raw numeric admission. Never calls the writer's generated scalar.
 * No business Work validation occurs here. A zero only requests whole fallback. */
const parse=JSON.parse,keys=Object.keys,own=Object.getOwnPropertyDescriptor;
const finite=Number.isFinite,same=Object.is,create=Object.create;
interface ValueNode {value:unknown;next:ValueNode|null}
export function independentWorkNumericAdmission(raw:string):0|1 {
 const first=create(null);first.value=parse(raw);first.next=null;
 let head:ValueNode|null=first,tail:ValueNode=first,visited=0;
 while(head){
  if(++visited>1_000_000)return 0;
  const value=head.value;
  if(typeof value==='number'&&(!finite(value)||same(value,-0)))return 0;
  if(value!==null&&typeof value==='object'){
   const names=keys(value);
   for(let index=0;index<names.length;index++){
    const descriptor=own(value,names[index]!);
    const data=descriptor&&own(descriptor,'value');
    // Native JSON.parse creates own data values; uncertainty is never fast.
    if(!data)return 0;
    const node=create(null);node.value=data.value;node.next=null;tail.next=node;tail=node;
   }
  }
  head=head.next;
 }
 return 1;
}
