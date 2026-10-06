import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { evidenceStore } from './lib/acceptance-store.mjs';
import { acceptanceReport, formatReport } from './lib/acceptance-report.mjs';
import { commandRunner } from './lib/check-process.mjs';

const store = evidenceStore(process.cwd());
let runner;
async function run(planPath, outPath, verbose) {
  const { plan, planDigest } = await store.loadPlan(planPath);
  const source = await store.fingerprint(plan.sourceInputs);
  const requirements = await store.fingerprint(plan.requirementInputs);
  const out = store.cliPath(outPath);
  await mkdir(out, { recursive: true });
  runner = commandRunner({ verbose });
  const checks = [];
  const startedAt = new Date().toISOString();
  for (const check of plan.checks) {
    if (runner.interruptedSignal) break;
    const logPath = store.repoPath(relative(store.root, join(out, `${check.id}.log`)));
    const result = await runner.run({ ...check, cwd: store.root, logPath });
    checks.push({ ...check, ...result, logPath: relative(store.root, logPath).split(sep).join('/') });
  }
  await runner.dispose();
  const finalSource = await store.fingerprint(plan.sourceInputs);
  const finalRequirements = await store.fingerprint(plan.requirementInputs);
  const criteria = await store.criterionEvidence(plan.criteria);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: store.root, encoding: 'utf8' });
  const manifest = {
    version: 1, planVersion: plan.version, name: plan.name, planDigest, sourceFingerprint: source.fingerprint, sourceFiles: source.files,
    requirementFingerprint: requirements.fingerprint, requirementFiles: requirements.files,
    sourceUnchanged: source.fingerprint === finalSource.fingerprint,
    requirementsUnchanged: requirements.fingerprint === finalRequirements.fingerprint,
    startedAt, finishedAt: new Date().toISOString(), head: head.status === 0 ? head.stdout.trim() : null,
    checks, criteria, ...(runner.interruptedSignal ? { interruptedSignal: runner.interruptedSignal } : {}), ...(plan.imageDigest ? { imageDigest: plan.imageDigest } : {}),
  };
  const path = store.repoPath(relative(store.root, join(out, 'manifest.json')));
  await writeFile(path, JSON.stringify(manifest, null, 2) + '\n');
  const passed = checks.filter(check => check.exitCode === 0 && !check.signal && !check.error).length;
  const state = !manifest.sourceUnchanged || !manifest.requirementsUnchanged ? 'stale' : runner.interruptedSignal || passed !== plan.checks.length ? 'failed' : 'awaiting-review';
  process.stdout.write(`Checks: ${passed}/${plan.checks.length} passed · acceptance: ${state}\nManifest: ${relative(store.root, path)}\nSource fingerprint: ${source.fingerprint}\n`);
  if (runner.interruptedSignal) process.exitCode = runner.interruptedSignal === 'SIGINT' ? 130 : 143;
  else if (!manifest.sourceUnchanged || !manifest.requirementsUnchanged || checks.length !== plan.checks.length || checks.some(check => check.exitCode !== 0 || check.signal || check.error)) process.exitCode = 1;
}
function argumentsFor(argv) {
  const [command, ...rest] = argv;
  if (!['run', 'verify', 'status', 'validate'].includes(command)) throw new Error('Usage: acceptance.mjs run --plan PATH --out DIR [--verbose] | verify|status --plan PATH --manifest PATH [--reviews PATH] [--tickets DIR] [--json] | validate --plan PATH');
  const allowed = command === 'run' ? ['--plan', '--out'] : command === 'validate' ? ['--plan'] : ['--plan', '--manifest', '--reviews', '--tickets'];
  const switches = command === 'run' ? ['--verbose'] : command === 'status' ? ['--json'] : [];
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if (flags[flag] || ![...allowed, ...switches].includes(flag)) throw new Error(`Invalid or duplicate option: ${flag}`);
    if (switches.includes(flag)) flags[flag] = true;
    else {
      const value = rest[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value: ${flag}`);
      flags[flag] = value;
    }
  }
  const required = command === 'run' ? ['--plan', '--out'] : command === 'validate' ? ['--plan'] : command === 'verify' ? ['--plan', '--manifest', '--reviews'] : ['--plan', '--manifest'];
  for (const flag of required) if (!flags[flag]) throw new Error(`Missing ${flag}.`);
  return { command, flags };
}
try {
  const { command, flags } = argumentsFor(process.argv.slice(2));
  if (command === 'run') await run(flags['--plan'], flags['--out'], !!flags['--verbose']);
  else if (command === 'validate') {
    const { plan } = await store.loadPlan(flags['--plan']);
    process.stdout.write(`Plan valid: ${plan.name} · version ${plan.version} · ${plan.criteria.length} criteria · ${plan.criteria.reduce((count, criterion) => count + (criterion.cases?.length ?? 0), 0)} cases\n`);
  } else {
    const report = await acceptanceReport(store, { planPath: flags['--plan'], manifestPath: flags['--manifest'], reviewsPath: flags['--reviews'], tickets: flags['--tickets'] });
    if (command === 'status') process.stdout.write(flags['--json'] ? JSON.stringify(report, null, 2) + '\n' : formatReport(report));
    else {
      if (!report.verified) throw new Error(report.issues.map(issue => issue.message).join('\n'));
      process.stdout.write(JSON.stringify({ verified: true, sourceFingerprint: report.sourceFingerprint, criteria: report.criteria.length, checks: report.checks.length, closureEligibleTickets: report.closureEligibleTickets, note: report.note }, null, 2) + '\n');
    }
    if (!report.verified) process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(`Acceptance failed: ${error.message}\n`);
  process.exitCode = runner?.interruptedSignal === 'SIGINT' ? 130 : runner?.interruptedSignal === 'SIGTERM' ? 143 : 1;
} finally {
  if (runner) await runner.dispose();
}
