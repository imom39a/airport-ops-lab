import {types} from 'node:util';

// Format5 owns this pinned bootstrap, separate from the domain validator's fence.
const realm=globalThis, ownKeys=Reflect.ownKeys, descriptor=Object.getOwnPropertyDescriptor;
const prototype=Object.getPrototypeOf, same=Object.is, proxy=types.isProxy;
export const ledgerNativeNow=Date.now;
const finite=Number.isFinite, safeInteger=Number.isSafeInteger;
const globals=['globalThis','Date','JSON','Object','Array','String','Number','Math','Map','Set','WeakMap','WeakSet','Reflect','Symbol','Function','Error','RegExp'] as const;
const globalSlots=globals.map(name=>descriptor(realm,name));
const arrayIterator=prototype([][Symbol.iterator]()), mapIterator=prototype(new Map()[Symbol.iterator]()), setIterator=prototype(new Set()[Symbol.iterator]()),stringIterator=prototype(''[Symbol.iterator]());
const surfaces=[Date,Date.prototype,JSON,Object,Object.prototype,Array,Array.prototype,String,String.prototype,Number,Number.prototype,Math,Map,Map.prototype,Set,Set.prototype,WeakMap,WeakMap.prototype,WeakSet,WeakSet.prototype,Reflect,Symbol,Symbol.prototype,Function,Function.prototype,Error,Error.prototype,RegExp,RegExp.prototype,arrayIterator,prototype(arrayIterator),mapIterator,prototype(mapIterator),setIterator,prototype(setIterator),stringIterator,prototype(stringIterator)];
const captured=surfaces.map(target=>({target,parent:prototype(target),keys:ownKeys(target),slots:ownKeys(target).map(key=>descriptor(target,key))}));
const fields=['value','writable','get','set','enumerable','configurable'] as const;
function unchangedSlot(a:PropertyDescriptor|undefined,b:PropertyDescriptor|undefined):boolean {
 if(!a||!b)return a===b;
 for(let i=0;i<fields.length;i++){
  const av=descriptor(a,fields[i]!),bv=descriptor(b,fields[i]!);
  if(!!av!==!!bv||(av&&bv&&!same(av.value,bv.value)))return false;
 }
 return true;
}
export function ledgerNativesUnchanged():boolean {
 for(let i=0;i<globals.length;i++)if(!unchangedSlot(descriptor(realm,globals[i]!),globalSlots[i]))return false;
 for(let i=0;i<captured.length;i++){
  const b=captured[i]!;
  if(proxy(b.target)||prototype(b.target)!==b.parent)return false;
  const names=ownKeys(b.target);if(names.length!==b.keys.length)return false;
  for(let j=0;j<names.length;j++)if(names[j]!==b.keys[j]||!unchangedSlot(descriptor(b.target,names[j]!),b.slots[j]))return false;
 }
 return true;
}
export function ledgerFastTarget(now:()=>number,target:unknown):target is number {
 return now===ledgerNativeNow&&typeof target==='number'&&finite(target)&&safeInteger(target)&&target>=946684800000&&target<=4102444799999&&ledgerNativesUnchanged();
}
