import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { test, type TestContext } from 'node:test';

const cli = resolve('scripts/acceptance.mjs');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'acceptance-report-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const path of ['src', 'docs', 'tickets', 'reports']) await mkdir(join(cwd, path));
  await writeFile(join(cwd, 'src/code.js'), 'export const value = 1;\n');
  await writeFile(join(cwd, 'docs/spec.md'), 'Preserve the original operation target.\n');
  await writeFile(join(cwd, 'tickets/A.md'), '- [x] Preserves target\n');
  const plan = {
    version: 2, name: 'Target retention', sourceInputs: ['src'], requirementInputs: ['docs/spec.md'],
    checks: [{ id: 'public', argv: [process.execPath, '-e', "import('./src/code.js').then(m=>{if(m.value!==1)throw Error('wrong target');console.log('full public check output')})"] }],
    criteria: [{ id: 'target', behavior: 'The action uses the retained target.', checkIds: ['public'], proofPaths: ['src/code.js'],
      cases: [{ id: 'target.navigation', setup: 'Target 1 is selected.', action: 'Navigate away, return and act.', expected: 'Only target 1 receives the action.', checkIds: ['public'], proofPaths: ['src/code.js'] }],
      ticket: { path: 'tickets/A.md', checkboxText: 'Preserves target' } }],
  };
  const invoke = (args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  const savePlan = () => writeFile(join(cwd, 'plan.json'), JSON.stringify(plan));
  await savePlan();
  const run = (...options: string[]) => invoke(['run', '--plan', 'plan.json', '--out', 'reports/run', ...options]);
  const status = (...options: string[]) => invoke(['status', '--plan', 'plan.json', '--manifest', 'reports/run/manifest.json', '--reviews', 'reports/reviews.json', ...options]);
  const verify = () => invoke(['verify', '--plan', 'plan.json', '--manifest', 'reports/run/manifest.json', '--reviews', 'reports/reviews.json', '--tickets', 'tickets']);
  const manifest = async () => JSON.parse(await readFile(join(cwd, 'reports/run/manifest.json'), 'utf8'));
  const saveManifest = (value: unknown) => writeFile(join(cwd, 'reports/run/manifest.json'), JSON.stringify(value));
  async function reviews() {
    const { sourceFingerprint, requirementFingerprint, planDigest } = await manifest();
    const reviews = ['Standards', 'Spec'].map(axis => ({ axis, reviewer: `${axis} reviewer`, sourceFingerprint, requirementFingerprint, planDigest,
      findings: 0, unresolvedFindings: 0, reportPath: `reports/${axis}.md`, reportDigest: hash(`${axis} covers target.navigation.\n`),
      criteria: [{ id: 'target', status: 'verified', caseIds: ['target.navigation'], reason: 'The public check verifies the original target.' }] }));
    for (const review of reviews) await writeFile(join(cwd, review.reportPath), `${review.axis} covers target.navigation.\n`);
    const save = () => writeFile(join(cwd, 'reports/reviews.json'), JSON.stringify({ version: 1, reviews }));
    await save();
    return { reviews, save };
  }
  return { cwd, plan, invoke, savePlan, run, status, verify, manifest, saveManifest, reviews };
}

test('passing checks await reviews; the same evidence becomes accepted after complete independent review', async t => {
  const f = await fixture(t);
  const run = f.run();
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!run.stdout.includes('full public check output'));
  assert.match(await readFile(join(f.cwd, 'reports/run/public.log'), 'utf8'), /full public check output/);
  const waiting = f.status('--json', '--tickets', 'tickets');
  assert.equal(waiting.status, 1);
  const report = JSON.parse(waiting.stdout);
  assert.equal(report.state, 'awaiting-review');
  assert.equal(report.checks[0].state, 'passed');
  assert.equal(report.criteria[0].state, 'awaiting-review');
  assert.equal(f.verify().status, 1);
  await f.reviews();
  const accepted = f.status('--json', '--tickets', 'tickets');
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(JSON.parse(accepted.stdout).state, 'accepted');
  assert.equal(f.verify().status, 0);
});

test('review coverage must include every criterion and case, not only zero findings', async t => {
  for (const mutation of ['criterion', 'case', 'unresolved', 'unknown'] as const) {
    const f = await fixture(t);
    assert.equal(f.run().status, 0);
    const { reviews, save } = await f.reviews();
    if (mutation === 'criterion') reviews[1].criteria = [];
    if (mutation === 'case') reviews[1].criteria[0]!.caseIds = [];
    if (mutation === 'unresolved') reviews[1].criteria[0]!.status = 'needs-evidence';
    if (mutation === 'unknown') reviews[1].criteria[0]!.caseIds.push('invented-case');
    await save();
    const report = JSON.parse(f.status('--json').stdout);
    assert.equal(report.state, 'awaiting-review', mutation);
    assert.equal(report.criteria[0].state, 'awaiting-review', mutation);
    assert.equal(f.verify().status, 1, mutation);
  }
});

test('malformed review collections stay awaiting review and retain readable JSON status', async t => {
  const f = await fixture(t);
  assert.equal(f.run().status, 0);
  const { reviews } = await f.reviews();
  for (const value of [{ version: 1, reviews: {} }, { version: 1, reviews: [reviews[0], { ...reviews[1], criteria: {} }] }]) {
    await writeFile(join(f.cwd, 'reports/reviews.json'), JSON.stringify(value));
    const status = f.status('--json');
    assert.equal(status.status, 1);
    assert.equal(JSON.parse(status.stdout).state, 'awaiting-review');
    assert.equal(f.verify().status, 1);
  }
});

test('duplicate reviewers cannot display verified reviews or accepted criteria', async t => {
  const f = await fixture(t);
  assert.equal(f.run().status, 0);
  const { reviews, save } = await f.reviews();
  reviews[1]!.reviewer = reviews[0]!.reviewer;
  await save();
  const report = JSON.parse(f.status('--json').stdout);
  assert.equal(report.state, 'awaiting-review');
  assert.ok(report.reviews.every((review: { state: string }) => review.state === 'awaiting-review'));
  assert.equal(report.criteria[0].state, 'awaiting-review');
  assert.equal(f.verify().status, 1);
});

test('a gracefully interrupted check stays failed even when its signal handler exits zero', { timeout: 10_000 }, async t => {
  const f = await fixture(t);
  f.plan.checks[0]!.argv = [process.execPath, '-e', "process.on('SIGTERM',()=>process.exit(0));console.log('check ready');setInterval(()=>{},1000)"];
  await f.savePlan();
  const child = spawn(process.execPath, [cli, 'run', '--plan', 'plan.json', '--out', 'reports/run', '--verbose'], { cwd: f.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  let stdout = '', stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk.toString(); });
  const exited = new Promise<number | null>(settle => child.on('exit', settle));
  await new Promise<void>((settle, reject) => {
    child.stdout.on('data', chunk => { stdout += chunk.toString(); if (stdout.includes('check ready')) settle(); });
    child.on('error', reject);
    child.on('exit', () => reject(new Error(`Exited before readiness: ${stderr}`)));
  });
  child.kill('SIGTERM');
  assert.equal(await exited, 143, stderr);
  assert.equal((await f.manifest()).checks[0].exitCode, 0);
  await f.reviews();
  const report = JSON.parse(f.status('--json').stdout);
  assert.equal(report.state, 'failed');
  assert.equal(report.checks[0].state, 'failed');
  assert.equal(report.criteria[0].state, 'failed');
  assert.equal(f.verify().status, 1);
});

test('status revalidates source, requirements, proof and logs and never reports stale acceptance', async t => {
  for (const [path, state] of [['src/code.js', 'stale'], ['docs/spec.md', 'stale'], ['reports/run/public.log', 'incomplete']] as const) {
    const f = await fixture(t);
    assert.equal(f.run().status, 0);
    await f.reviews();
    await writeFile(join(f.cwd, path), 'changed');
    const result = f.status('--json');
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).state, state, path);
    assert.equal(f.verify().status, 1);
  }
  const f = await fixture(t);
  assert.equal(f.run().status, 0);
  await f.reviews();
  await rm(join(f.cwd, 'src/code.js'));
  assert.equal(JSON.parse(f.status('--json').stdout).state, 'stale');
  assert.equal(f.verify().status, 1);
});

test('missing proof, changed ticket inventory and a failed public effect prevent closure', async t => {
  const f = await fixture(t);
  f.plan.criteria[0]!.proofPaths = ['reports/effect.json'];
  f.plan.criteria[0]!.cases[0]!.proofPaths = ['reports/effect.json'];
  await writeFile(join(f.cwd, 'reports/effect.json'), '{"target":1}\n');
  await f.savePlan();
  assert.equal(f.run().status, 0);
  await f.reviews();
  await rm(join(f.cwd, 'reports/effect.json'));
  const missing = JSON.parse(f.status('--json').stdout);
  assert.equal(missing.state, 'incomplete');
  assert.equal(missing.criteria[0].state, 'missing-proof');
  assert.equal(f.verify().status, 1);
  const g = await fixture(t);
  await writeFile(join(g.cwd, 'src/code.js'), 'export const value = 2;\n');
  assert.equal(g.run().status, 1);
  await g.reviews();
  assert.equal(JSON.parse(g.status('--json').stdout).state, 'failed');
  assert.equal(g.verify().status, 1);
  const h = await fixture(t);
  assert.equal(h.run().status, 0);
  await h.reviews();
  await writeFile(join(h.cwd, 'tickets/B.md'), '- [x] Unmapped requirement\n');
  assert.equal(JSON.parse(h.status('--json', '--tickets', 'tickets').stdout).state, 'incomplete');
  assert.equal(h.verify().status, 1);
});

test('new plans reject missing behavior, cases, setup and mappings before commands run', async t => {
  for (const mutation of ['behavior', 'cases', 'setup', 'check', 'proof'] as const) {
    const f = await fixture(t);
    const criterion = f.plan.criteria[0]!;
    if (mutation === 'behavior') criterion.behavior = '';
    if (mutation === 'cases') criterion.cases = [];
    if (mutation === 'setup') criterion.cases[0]!.setup = '';
    if (mutation === 'check') criterion.cases[0]!.checkIds = ['undeclared'];
    if (mutation === 'proof') criterion.cases[0]!.proofPaths = ['unmapped'];
    await f.savePlan();
    assert.equal(f.run().status, 1, mutation);
    await assert.rejects(readFile(join(f.cwd, 'reports/run/public.log')));
  }
});

test('compact failure detail is bounded; full output is retained and verbose streams it', async t => {
  const f = await fixture(t);
  f.plan.checks[0]!.argv = [process.execPath, '-e', "for(let i=0;i<200;i++)console.log('detail '+i);process.exitCode=7"];
  await f.savePlan();
  const failure = f.run();
  assert.equal(failure.status, 1);
  assert.ok(!failure.stdout.includes('detail 0\n'));
  assert.ok(failure.stdout.includes('detail 199'));
  assert.ok(failure.stdout.length < 5000);
  assert.match(await readFile(join(f.cwd, 'reports/run/public.log'), 'utf8'), /detail 0\ndetail 1/);
  const g = await fixture(t);
  assert.match(g.run('--verbose').stdout, /full public check output/);
});

test('missing results and interrupted results produce an explicit incomplete status', async t => {
  const f = await fixture(t);
  assert.equal(JSON.parse(f.status('--json').stdout).state, 'incomplete');
  assert.equal(f.run().status, 0);
  const manifest = await f.manifest();
  manifest.interruptedSignal = 'SIGTERM';
  await f.saveManifest(manifest);
  await f.reviews();
  assert.equal(JSON.parse(f.status('--json').stdout).state, 'failed');
  assert.equal(f.verify().status, 1);
});
