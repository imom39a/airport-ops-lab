import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyCompletedSoak} from './lib/ltm-soak-result.ts';
import {createHash} from 'node:crypto';
async function main() {
  const args=process.argv.slice(2);
  if(args.length!==2&&args.length!==4||args[0]!=='--result'||args.length===4&&args[2]!=='--plan')throw Error('Use --result <completed-result.json> [--plan <frozen-plan.json>]');
  const planPath=resolve(args[3]??'docs/agents/acceptance/ltm-airlines.json'),bytes=await readFile(planPath),plan=JSON.parse(bytes.toString());
  const module=await import(new URL('./lib/acceptance-store.mjs',import.meta.url).href);
  const store=module.evidenceStore(process.cwd());
  const [source,requirements]=await Promise.all([store.fingerprint(plan.sourceInputs),store.fingerprint(plan.requirementInputs)]);
  const verified=await verifyCompletedSoak(resolve(args[1]!),{sourceFingerprint:source.fingerprint,requirementFingerprint:requirements.fingerprint,planDigest:createHash('sha256').update(bytes).digest('hex')});
  process.stdout.write(JSON.stringify(verified)+'\n');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))void main().catch(error=>{process.stderr.write((error instanceof Error&&error.message.startsWith('Use --result')?error.message:'Completed soak proof refused')+'\n');process.exitCode=1;});
