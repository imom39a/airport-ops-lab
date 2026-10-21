import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readQualifiedBinding} from './lib/ltm-soak-qualified-owner.ts';
import {verifyCompletedSoak} from './lib/ltm-soak-result.ts';
import {createHash} from 'node:crypto';
export async function verifyLtmSoakCli(inputArgs:readonly string[]) {
  const args=[...inputArgs];
  let qualified:ReturnType<typeof readQualifiedBinding>|undefined;
  if(args[0]==='--qualified-binding'){if(args.length!==2)throw Error('Qualified binding refused');qualified=readQualifiedBinding(resolve(args[1]!));if(qualified.expected.entry!=='production')throw Error('Completed production entry required');args.splice(0,2,'--result',qualified.paths.capsule);}
  if(args.length!==2&&args.length!==4||args[0]!=='--result'||args.length===4&&args[2]!=='--plan')throw Error('Use --result <completed-result.json> [--plan <frozen-plan.json>]');
  const planPath=resolve(args[3]??'docs/agents/acceptance/ltm-airlines.json'),bytes=await readFile(planPath),plan=JSON.parse(bytes.toString());
  const module=await import(new URL('./lib/acceptance-store.mjs',import.meta.url).href);
  const store=module.evidenceStore(process.cwd());
  const [source,requirements]=await Promise.all([store.fingerprint(plan.sourceInputs),store.fingerprint(plan.requirementInputs)]);
  const current={sourceFingerprint:source.fingerprint,requirementFingerprint:requirements.fingerprint,planDigest:createHash('sha256').update(bytes).digest('hex')};
  if(qualified)for(const key of ['sourceFingerprint','requirementFingerprint','planDigest'] as const)if(qualified.expected[key]!==current[key])throw Error('Qualified ownership context refused');
  const verified=await verifyCompletedSoak(resolve(args[1]!),current);
  return qualified?{functional:verified,ownership:qualified.ownership}:verified;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))void verifyLtmSoakCli(process.argv.slice(2)).then(result=>{process.stdout.write(JSON.stringify(result)+'\n');}).catch(error=>{process.stderr.write((error instanceof Error&&error.message.startsWith('Use --result')?error.message:'Completed soak proof refused')+'\n');process.exitCode=1;});
