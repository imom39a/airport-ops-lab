import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
export const nonempty = value => typeof value === 'string' && value.trim().length > 0;
export function unique(values, label) {
  if (new Set(values).size !== values.length) throw new Error(`Duplicate ${label}.`);
}
// Generated catalog assets are certified by the browser build receipt. Keep the
// stories and .storybook configuration in the source fingerprint, like app code.
const skipped = new Set(['node_modules', 'dist', 'storybook-static', '.git', '.scratch', 'data', 'test-results', 'playwright-report', 'coverage']);

export function evidenceStore(directory) {
  const root = realpathSync(directory);
  function repoPath(path) {
    if (!nonempty(path) || isAbsolute(path)) throw new Error(`Expected repository-relative path: ${path}`);
    const absolute = resolve(root, path);
    const normalized = relative(root, absolute);
    if (!normalized || normalized === '..' || normalized.startsWith(`..${sep}`)) throw new Error(`Path escapes repository: ${path}`);
    let current = root;
    for (const part of normalized.split(sep)) {
      current = resolve(current, part);
      try {
        if (lstatSync(current).isSymbolicLink()) throw new Error(`Symlink path is not allowed: ${path}`);
      } catch (error) { if (error.code === 'ENOENT') break; throw error; }
    }
    return absolute;
  }
  const cliPath = path => repoPath(relative(root, resolve(path)));
  async function fileDigest(path) {
    const absolute = repoPath(path);
    const info = await lstat(absolute);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Expected a regular file: ${path}`);
    return digest(await readFile(absolute));
  }
  async function fingerprint(inputs) {
    const files = new Map();
    async function visit(absolute) {
      const info = await lstat(absolute);
      const path = relative(root, absolute).split(sep).join('/');
      if (info.isSymbolicLink()) throw new Error(`Symlink cannot be fingerprinted: ${path}`);
      if (info.isDirectory()) {
        for (const name of (await readdir(absolute)).sort()) if (!skipped.has(name)) await visit(resolve(absolute, name));
      } else if (info.isFile()) files.set(path, await fileDigest(path));
    }
    for (const input of inputs) await visit(repoPath(input));
    const entries = [...files].sort(([a], [b]) => a.localeCompare(b));
    if (!entries.length) throw new Error('Input fingerprint contains no files.');
    return { fingerprint: digest(JSON.stringify(entries)), files: Object.fromEntries(entries) };
  }
  function validatePlan(plan) {
    if (![1, 2].includes(plan?.version) || !nonempty(plan.name)) throw new Error('Plan needs version 1 or 2 and a name.');
    for (const key of ['sourceInputs', 'requirementInputs', 'checks', 'criteria']) {
      if (!Array.isArray(plan[key]) || !plan[key].length) throw new Error(`Plan needs nonempty ${key}.`);
    }
    for (const key of ['sourceInputs', 'requirementInputs']) {
      unique(plan[key], key);
      for (const path of plan[key]) repoPath(path);
    }
    unique(plan.checks.map(check => check?.id), 'check IDs');
    const ids = new Set(plan.checks.map(check => check.id));
    for (const check of plan.checks) {
      if (!/^[a-zA-Z0-9._-]+$/.test(check?.id ?? '') || !Array.isArray(check.argv) || !check.argv.length || !nonempty(check.argv[0]) || !check.argv.every(arg => typeof arg === 'string')) throw new Error('Each check needs a safe ID and argv string array.');
    }
    unique(plan.criteria.map(criterion => criterion?.id), 'criterion IDs');
    function mapping(item, label, allowedChecks, allowedProofs) {
      if (!nonempty(item?.id) || !Array.isArray(item.checkIds) || !item.checkIds.length || !Array.isArray(item.proofPaths) || !item.proofPaths.length) throw new Error(`Each ${label} needs an ID, checkIds and proofPaths.`);
      unique(item.checkIds, `${label} check IDs`);
      unique(item.proofPaths, `${label} proof paths`);
      if (item.checkIds.some(id => !allowedChecks.has(id))) throw new Error(`Unknown check in ${label} ${item.id}.`);
      for (const path of item.proofPaths) {
        repoPath(path);
        if (allowedProofs && !allowedProofs.has(path)) throw new Error(`Unmapped proof in case ${item.id}: ${path}`);
      }
    }
    for (const criterion of plan.criteria) {
      mapping(criterion, 'criterion', ids);
      if (criterion.ticket) {
        repoPath(criterion.ticket.path);
        if (!nonempty(criterion.ticket.checkboxText)) throw new Error(`Missing checkboxText for ${criterion.id}.`);
      }
      if (plan.version === 2) {
        if (!nonempty(criterion.behavior) || !criterion.ticket || !Array.isArray(criterion.cases) || !criterion.cases.length) throw new Error(`Criterion ${criterion.id} needs behavior, ticket and nonempty cases.`);
        unique(criterion.cases.map(item => item?.id), `case IDs in ${criterion.id}`);
        for (const item of criterion.cases) {
          if (!['setup', 'action', 'expected'].every(key => nonempty(item?.[key]))) throw new Error(`Case ${item?.id} needs setup, action and expected result.`);
          mapping(item, 'case', new Set(criterion.checkIds), new Set(criterion.proofPaths));
        }
        const mappedChecks = new Set(criterion.cases.flatMap(item => item.checkIds));
        const mappedProofs = new Set(criterion.cases.flatMap(item => item.proofPaths));
        if (criterion.checkIds.some(id => !mappedChecks.has(id)) || criterion.proofPaths.some(path => !mappedProofs.has(path))) throw new Error(`Criterion ${criterion.id} has checks or proof not accounted for by its cases.`);
      }
    }
    if (plan.imageDigest !== undefined && !/^sha256:[a-f0-9]{64}$/.test(plan.imageDigest)) throw new Error('imageDigest must be a sha256 image digest.');
  }
  async function loadPlan(path) {
    const bytes = await readFile(cliPath(path));
    const plan = JSON.parse(bytes);
    validatePlan(plan);
    return { plan, planDigest: digest(bytes) };
  }
  async function criterionEvidence(criteria) {
    return Promise.all(criteria.map(async criterion => ({ ...criterion, proofDigests: Object.fromEntries(await Promise.all(criterion.proofPaths.map(async path => [path, await fileDigest(path)]))) })));
  }
  return { root, repoPath, cliPath, fileDigest, fingerprint, loadPlan, criterionEvidence };
}
