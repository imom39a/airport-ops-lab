/** Qualified resource admission only. The caller owns execution, native capture,
 * process limits and cleanup. Refusal never runs a destructive command. */
export function createQualifiedResourceGuard({command,containers,currentImageId,producerId}) {
 return {
  async assertImageAbsent(imageTag,options) {
   const collision=await command(['image','inspect',imageTag],options);
   if(collision.code===0||!/No such (object|image)/i.test(collision.stderr))throw Error('Qualified image tag collision or unknown ownership');
  },
  async assertVolumeAbsent(name,options) {
   const collision=await command(['volume','inspect',name],options);
   if(collision.code===0||!/no such volume/i.test(collision.stderr))throw Error('Qualified volume collision or unknown ownership');
  },
  async admitRemoval(targets,options) {
   const removedOwned=[];
   for(const target of targets){
    const owned=[...containers.values()].find(value=>value.cid===target);if(!owned)throw Error('Qualified removal has no creation identity');
    const inspected=await command(['inspect',owned.cid],options),rows=JSON.parse(inspected.stdout);
    if(inspected.code!==0||rows.length!==1||rows[0].Id!==owned.cid||rows[0].Name!=='/'+owned.name||rows[0].Image!==currentImageId()||rows[0].Config?.Labels?.['airline-ops-lab.qualification']!==producerId)throw Error('Qualified removal identity refused');
    removedOwned.push(owned);
   }
   return removedOwned;
  },
 };
}
