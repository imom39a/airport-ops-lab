import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile, readdir, lstat, writeFile } from 'node:fs/promises';
import { createWriteStream, lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { terminateProcessTree } from './process-tree.mjs';

const root = realpathSync(process.cwd());
let interruptedSignal;
let activeChild;
let termination;
const signalExit = () => interruptedSignal === 'SIGINT' ? 130 : 143;
function forwardSignal(signal) {
  interruptedSignal ??= signal;
  if (activeChild?.pid && !termination) {
    termination = terminateProcessTree(activeChild, signal).catch((error) => {
      process.stderr.write(`Cannot terminate ${signal} process tree: ${error.message}\n`);
    });
  }
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => forwardSignal(signal));
const skipped = new Set(['node_modules', 'dist', '.git', '.scratch', 'data', 'test-results', 'playwright-report', 'coverage']);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fail = (message) => { throw new Error(message); };
const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const unique = (values, label) => { if (new Set(values).size !== values.length) fail(`Duplicate ${label}.`); };
function repoPath(path) {
  if (!nonempty(path) || isAbsolute(path)) fail(`Expected repository-relative path: ${path}`);
  const absolute = resolve(root, path);
  const normalized = relative(root, absolute);
  if (!normalized || normalized === '..' || normalized.startsWith(`..${sep}`)) fail(`Path escapes repository: ${path}`);
  let current = root;
  for (const part of normalized.split(sep)) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) fail(`Symlink path is not allowed: ${path}`);
    } catch (error) { if (error.code === 'ENOENT') break; throw error; }
  }
  return absolute;
}
const cliPath = (path) => repoPath(relative(root, resolve(path)));
async function fileDigest(path) {
  const absolute = repoPath(path);
  const info = await lstat(absolute);
  if (!info.isFile() || info.isSymbolicLink()) fail(`Expected a regular file: ${path}`);
  return digest(await readFile(absolute));
}
async function inputFingerprint(inputs) {
  const files = new Map();
  async function visit(absolute) {
    const info = await lstat(absolute);
    const path = relative(root, absolute).split(sep).join('/');
    if (info.isSymbolicLink()) fail(`Symlink cannot be fingerprinted: ${path}`);
    if (info.isDirectory()) {
      for (const entry of (await readdir(absolute)).sort()) {
        if (!skipped.has(entry)) await visit(join(absolute, entry));
      }
    } else if (info.isFile()) files.set(path, await fileDigest(path));
  }
  for (const input of inputs) await visit(repoPath(input));
  const entries = [...files].sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) fail('Input fingerprint contains no files.');
  return { fingerprint: digest(JSON.stringify(entries)), files: Object.fromEntries(entries) };
}
function validatePlan(plan) {
  if (plan.version !== 1 || !nonempty(plan.name)) fail('Plan needs version 1 and a name.');
  for (const key of ['sourceInputs', 'requirementInputs', 'checks', 'criteria']) {
    if (!Array.isArray(plan[key]) || !plan[key].length) fail(`Plan needs nonempty ${key}.`);
  }
  for (const key of ['sourceInputs', 'requirementInputs']) {
    unique(plan[key], key);
    for (const path of plan[key]) repoPath(path);
  }
  unique(plan.checks.map((check) => check.id), 'check IDs');
  const ids = new Set(plan.checks.map((check) => check.id));
  for (const check of plan.checks) {
    if (!/^[a-zA-Z0-9._-]+$/.test(check.id ?? '') || !Array.isArray(check.argv) || !check.argv.length || !nonempty(check.argv[0]) || !check.argv.every((arg) => typeof arg === 'string')) fail('Each check needs a safe ID and argv string array.');
  }
  unique(plan.criteria.map((criterion) => criterion.id), 'criterion IDs');
  for (const criterion of plan.criteria) {
    if (!nonempty(criterion.id) || !Array.isArray(criterion.checkIds) || !criterion.checkIds.length || !Array.isArray(criterion.proofPaths) || !criterion.proofPaths.length) fail('Each criterion needs an ID, checkIds and proofPaths.');
    unique(criterion.checkIds, 'criterion check IDs');
    unique(criterion.proofPaths, 'criterion proof paths');
    if (criterion.checkIds.some((id) => !ids.has(id))) fail(`Unknown check in criterion ${criterion.id}.`);
    for (const path of criterion.proofPaths) repoPath(path);
    if (criterion.ticket) {
      repoPath(criterion.ticket.path);
      if (!nonempty(criterion.ticket.checkboxText)) fail(`Missing checkboxText for ${criterion.id}.`);
    }
  }
  if (plan.imageDigest !== undefined && !/^sha256:[a-f0-9]{64}$/.test(plan.imageDigest)) fail('imageDigest must be a sha256 image digest.');
}
async function loadPlan(path) {
  const bytes = await readFile(cliPath(path));
  const plan = JSON.parse(bytes);
  validatePlan(plan);
  return { plan, planDigest: digest(bytes) };
}
async function criterionEvidence(criteria) {
  return Promise.all(criteria.map(async (criterion) => ({ ...criterion, proofDigests: Object.fromEntries(await Promise.all(criterion.proofPaths.map(async (path) => [path, await fileDigest(path)]))) })));
}
async function executeCheck(check, out) {
  const logPath = repoPath(relative(root, join(out, `${check.id}.log`)));
  const startedAt = new Date().toISOString();
  const hash = createHash('sha256');
  const log = createWriteStream(logPath);
  const saved = new Promise((settle, reject) => { log.on('finish', settle); log.on('error', reject); });
  const append = (chunk, stream) => { hash.update(chunk); log.write(chunk); stream.write(chunk); };
  process.stdout.write(`Running ${check.id}\n`);
  const result = await new Promise((settle) => {
    const child = spawn(check.argv[0], check.argv.slice(1), { cwd: root, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    activeChild = child;
    if (interruptedSignal) forwardSignal(interruptedSignal);
    child.stdout.on('data', (chunk) => append(chunk, process.stdout));
    child.stderr.on('data', (chunk) => append(chunk, process.stderr));
    let error;
    child.on('error', (value) => { error = value.message; append(Buffer.from(`${error}\n`), process.stderr); });
    child.on('close', (exitCode, signal) => { activeChild = undefined; settle({ exitCode, signal, ...(error ? { error } : {}) }); });
  });
  log.end();
  await saved;
  process.stdout.write(`${check.id}: ${result.exitCode === 0 && !result.signal && !result.error ? 'passed' : 'failed'}\n`);
  return { ...check, ...result, startedAt, finishedAt: new Date().toISOString(), logPath: relative(root, logPath).split(sep).join('/'), logDigest: hash.digest('hex') };
}
async function run(planPath, outPath) {
  const { plan, planDigest } = await loadPlan(planPath);
  const source = await inputFingerprint(plan.sourceInputs);
  const requirements = await inputFingerprint(plan.requirementInputs);
  const out = repoPath(relative(root, resolve(outPath)));
  await mkdir(out, { recursive: true });
  const checks = [];
  const startedAt = new Date().toISOString();
  for (const check of plan.checks) {
    if (interruptedSignal) break;
    checks.push(await executeCheck(check, out));
  }
  if (termination) await termination;
  const finalSource = await inputFingerprint(plan.sourceInputs);
  const finalRequirements = await inputFingerprint(plan.requirementInputs);
  const criteria = await criterionEvidence(plan.criteria);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  const manifest = {
    version: 1, name: plan.name, planDigest, sourceFingerprint: source.fingerprint, sourceFiles: source.files,
    requirementFingerprint: requirements.fingerprint, requirementFiles: requirements.files,
    sourceUnchanged: source.fingerprint === finalSource.fingerprint,
    requirementsUnchanged: requirements.fingerprint === finalRequirements.fingerprint,
    startedAt, finishedAt: new Date().toISOString(), head: head.status === 0 ? head.stdout.trim() : null,
    checks, criteria, ...(interruptedSignal ? { interruptedSignal } : {}), ...(plan.imageDigest ? { imageDigest: plan.imageDigest } : {}),
  };
  const path = repoPath(relative(root, join(out, 'manifest.json')));
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`Manifest: ${relative(root, path)}\nSource fingerprint: ${source.fingerprint}\n`);
  if (interruptedSignal) process.exitCode = signalExit();
  else if (!manifest.sourceUnchanged || !manifest.requirementsUnchanged || checks.some((check) => check.exitCode !== 0 || check.signal || check.error)) process.exitCode = 1;
}
function validTime(value) { return nonempty(value) && Number.isFinite(Date.parse(value)); }
async function verifyTickets(plan, ticketDirectory) {
  const directory = repoPath(ticketDirectory);
  const groups = new Map();
  for (const criterion of plan.criteria) {
    if (!criterion.ticket) fail(`Criterion ${criterion.id} has no ticket mapping.`);
    const ticket = criterion.ticket;
    const absolute = repoPath(ticket.path);
    const inside = relative(directory, absolute);
    if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) fail(`Ticket outside requested directory: ${ticket.path}`);
    if (!groups.has(ticket.path)) groups.set(ticket.path, []);
    groups.get(ticket.path).push(ticket.checkboxText);
  }
  const inventory = [];
  async function collectTickets(directory) {
    for (const entry of (await readdir(directory)).sort()) {
      const path = relative(root, join(directory, entry)).split(sep).join('/');
      const absolute = repoPath(path);
      const info = await lstat(absolute);
      if (info.isDirectory()) await collectTickets(absolute);
      else if (info.isFile()) inventory.push(path);
      else fail(`Unsupported ticket entry: ${path}`);
    }
  }
  await collectTickets(directory);
  if (!same(inventory.sort(), [...groups.keys()].sort())) fail('Ticket directory inventory differs from mapped plan tickets.');
  for (const [path, expected] of groups) {
    unique(expected, `checkbox text in ${path}`);
    const content = await readFile(repoPath(path), 'utf8');
    const boxes = [...content.matchAll(/^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/gm)].map((match) => ({ checked: match[1].toLowerCase() === 'x', text: match[2] }));
    if (!same(boxes.map((box) => box.text).sort(), [...expected].sort())) fail(`Ticket checkbox text/count differs from plan: ${path}`);
    if (boxes.some((box) => !box.checked)) fail(`Ticket has unchecked criteria: ${path}`);
  }
  return [...groups.keys()];
}
async function verify(planPath, manifestPath, reviewsPath, tickets) {
  const { plan, planDigest } = await loadPlan(planPath);
  const manifest = JSON.parse(await readFile(cliPath(manifestPath), 'utf8'));
  if (manifest.version !== 1 || manifest.name !== plan.name || manifest.planDigest !== planDigest) fail('Manifest does not match the current plan.');
  if (manifest.interruptedSignal) fail('Acceptance run was interrupted.');
  const source = await inputFingerprint(plan.sourceInputs);
  const requirements = await inputFingerprint(plan.requirementInputs);
  if (!manifest.sourceUnchanged || manifest.sourceFingerprint !== source.fingerprint || !same(manifest.sourceFiles, source.files)) fail('Source fingerprint is stale or changed during the run.');
  if (!manifest.requirementsUnchanged || manifest.requirementFingerprint !== requirements.fingerprint || !same(manifest.requirementFiles, requirements.files)) fail('Requirement fingerprint is stale or changed during the run.');
  if (!same(manifest.imageDigest, plan.imageDigest)) fail('Image digest differs from plan.');
  if (!validTime(manifest.startedAt) || !validTime(manifest.finishedAt) || Date.parse(manifest.finishedAt) < Date.parse(manifest.startedAt)) fail('Invalid manifest execution times.');
  if (!Array.isArray(manifest.checks) || manifest.checks.length !== plan.checks.length) fail('Missing or extra executed checks.');
  unique(manifest.checks.map((check) => check.id), 'executed check IDs');
  for (const expected of plan.checks) {
    const check = manifest.checks.find((item) => item.id === expected.id);
    if (!check || !same(check.argv, expected.argv) || check.exitCode !== 0 || check.signal || check.error) fail(`Missing or failed check: ${expected.id}`);
    if (!validTime(check.startedAt) || !validTime(check.finishedAt) || Date.parse(check.finishedAt) < Date.parse(check.startedAt) || Date.parse(check.startedAt) < Date.parse(manifest.startedAt) || Date.parse(check.finishedAt) > Date.parse(manifest.finishedAt)) fail(`Invalid execution times: ${expected.id}`);
    if (await fileDigest(check.logPath) !== check.logDigest) fail(`Check log changed: ${expected.id}`);
  }
  if (!same(manifest.criteria, await criterionEvidence(plan.criteria))) fail('Criterion identity, evidence or proof digest differs from plan.');
  const reviewFile = JSON.parse(await readFile(cliPath(reviewsPath), 'utf8'));
  if (reviewFile.version !== 1 || !Array.isArray(reviewFile.reviews) || reviewFile.reviews.length !== 2) fail('Both Standards and Spec reviews are required.');
  const reviewers = [];
  for (const axis of ['Standards', 'Spec']) {
    const review = reviewFile.reviews.find((item) => item.axis === axis);
    if (!review || !nonempty(review.reviewer) || review.findings !== 0 || review.unresolvedFindings !== 0 || review.sourceFingerprint !== manifest.sourceFingerprint || review.requirementFingerprint !== manifest.requirementFingerprint || review.planDigest !== manifest.planDigest) fail(`Missing, unresolved or stale ${axis} review.`);
    reviewers.push(review.reviewer);
    const bytes = await readFile(repoPath(review.reportPath));
    if (!(await lstat(repoPath(review.reportPath))).isFile() || !bytes.toString('utf8').trim()) fail(`Empty ${axis} review report.`);
    if (review.reportDigest !== undefined && digest(bytes) !== review.reportDigest) fail(`${axis} review report digest differs.`);
  }
  unique(reviewers, 'reviewers (use separate reviewers for the two axes)');
  const eligible = tickets ? await verifyTickets(plan, tickets) : [];
  process.stdout.write(`${JSON.stringify({ verified: true, sourceFingerprint: source.fingerprint, criteria: plan.criteria.length, checks: plan.checks.length, closureEligibleTickets: eligible, note: 'Integrity and freshness verified. Criterion coverage and human judgments remain review attestations.' }, null, 2)}\n`);
}
function argumentsFor(argv) {
  const [command, ...rest] = argv;
  if (!['run', 'verify'].includes(command)) fail('Usage: acceptance.mjs run --plan PATH --out DIR | verify --plan PATH --manifest PATH --reviews PATH [--tickets DIR]');
  const flags = {};
  const allowed = command === 'run' ? ['--plan', '--out'] : ['--plan', '--manifest', '--reviews', '--tickets'];
  for (let i = 0; i < rest.length; i += 2) {
    if (!allowed.includes(rest[i]) || flags[rest[i]] || !nonempty(rest[i + 1]) || rest[i + 1].startsWith('--')) fail(`Invalid or duplicate option: ${rest[i]}`);
    flags[rest[i]] = rest[i + 1];
  }
  for (const flag of allowed.filter((value) => value !== '--tickets')) if (!flags[flag]) fail(`Missing ${flag}.`);
  return { command, flags };
}
try {
  const { command, flags } = argumentsFor(process.argv.slice(2));
  if (command === 'run') await run(flags['--plan'], flags['--out']);
  else await verify(flags['--plan'], flags['--manifest'], flags['--reviews'], flags['--tickets']);
} catch (error) {
  if (termination) await termination;
  process.stderr.write(`Acceptance failed: ${error.message}\n`);
  process.exitCode = interruptedSignal ? signalExit() : 1;
}
