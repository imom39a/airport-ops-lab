import { lstat, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { digest, nonempty, same, unique } from './acceptance-store.mjs';

const validTime = value => nonempty(value) && Number.isFinite(Date.parse(value));
const sameSet = (left, right) => Array.isArray(left) && new Set(left).size === left.length && same([...left].sort(), [...right].sort());

async function ticketInventory(store, plan, directory) {
  const root = store.cliPath(directory);
  const groups = new Map();
  for (const criterion of plan.criteria) {
    if (!criterion.ticket) throw new Error(`Criterion ${criterion.id} has no ticket mapping.`);
    const ticket = criterion.ticket;
    const inside = relative(root, store.repoPath(ticket.path));
    if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) throw new Error(`Ticket outside requested directory: ${ticket.path}`);
    if (!groups.has(ticket.path)) groups.set(ticket.path, []);
    groups.get(ticket.path).push(ticket.checkboxText);
  }
  const inventory = [];
  async function collect(directory) {
    for (const name of (await readdir(directory)).sort()) {
      const path = relative(store.root, join(directory, name)).split(sep).join('/');
      const absolute = store.repoPath(path);
      const info = await lstat(absolute);
      if (info.isDirectory()) await collect(absolute);
      else if (info.isFile()) inventory.push(path);
      else throw new Error(`Unsupported ticket entry: ${path}`);
    }
  }
  await collect(root);
  if (!same(inventory.sort(), [...groups.keys()].sort())) throw new Error('Ticket directory inventory differs from mapped plan tickets.');
  for (const [path, expected] of groups) {
    unique(expected, `checkbox text in ${path}`);
    const content = await readFile(store.repoPath(path), 'utf8');
    const boxes = [...content.matchAll(/^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/gm)].map(match => ({ checked: match[1].toLowerCase() === 'x', text: match[2] }));
    if (!same(boxes.map(box => box.text).sort(), [...expected].sort())) throw new Error(`Ticket checkbox text/count differs from plan: ${path}`);
    if (boxes.some(box => !box.checked)) throw new Error(`Ticket has unchecked criteria: ${path}`);
  }
  return [...groups.keys()];
}

export async function acceptanceReport(store, { planPath, manifestPath, reviewsPath, tickets }) {
  const { plan, planDigest } = await store.loadPlan(planPath);
  const issues = [];
  const issue = (kind, message) => issues.push({ kind, message });
  const report = {
    name: plan.name, planVersion: plan.version, planDigest, state: 'incomplete', verified: false,
    sourceFingerprint: null, freshness: 'incomplete', checks: [], criteria: [], reviews: [], closureEligibleTickets: [],
    paths: { plan: planPath, manifest: manifestPath, reviews: reviewsPath ?? null, tickets: tickets ?? null }, issues,
    note: 'Evidence integrity is checked automatically. Reviewers assess whether the cases prove the requirement.',
  };
  let manifest;
  try { manifest = JSON.parse(await readFile(store.cliPath(manifestPath), 'utf8')); }
  catch (error) { issue('incomplete', `Missing or invalid manifest: ${error.message}`); }
  if (!manifest) {
    report.checks = plan.checks.map(check => ({ id: check.id, state: 'missing', logPath: null }));
    report.criteria = plan.criteria.map(criterion => ({ id: criterion.id, state: 'awaiting-checks', proofPaths: criterion.proofPaths, caseIds: criterion.cases?.map(item => item.id) ?? [] }));
    return report;
  }
  if (manifest.version !== 1 || manifest.name !== plan.name || manifest.planDigest !== planDigest) issue('stale', 'Manifest does not match the current plan.');
  if (manifest.interruptedSignal) issue('failed', 'Acceptance run was interrupted.');
  for (const [inputs, hashKey, filesKey, unchanged, label] of [
    [plan.sourceInputs, 'sourceFingerprint', 'sourceFiles', 'sourceUnchanged', 'Source'],
    [plan.requirementInputs, 'requirementFingerprint', 'requirementFiles', 'requirementsUnchanged', 'Requirement'],
  ]) {
    try {
      const current = await store.fingerprint(inputs);
      if (hashKey === 'sourceFingerprint') report.sourceFingerprint = current.fingerprint;
      if (!manifest[unchanged] || manifest[hashKey] !== current.fingerprint || !same(manifest[filesKey], current.files)) issue('stale', `${label} fingerprint is stale or changed during the run.`);
    } catch (error) { issue('stale', `${label} fingerprint cannot be checked: ${error.message}`); }
  }
  if (!same(manifest.imageDigest, plan.imageDigest)) issue('stale', 'Image digest differs from plan.');
  const validRunTimes = validTime(manifest.startedAt) && validTime(manifest.finishedAt) && Date.parse(manifest.finishedAt) >= Date.parse(manifest.startedAt);
  if (!validRunTimes) issue('incomplete', 'Invalid manifest execution times.');
  const executed = Array.isArray(manifest.checks) ? manifest.checks : [];
  if (executed.length !== plan.checks.length) issue('incomplete', 'Missing or extra executed checks.');
  try { unique(executed.map(check => check?.id), 'executed check IDs'); }
  catch (error) { issue('incomplete', error.message); }
  for (const expected of plan.checks) {
    const check = executed.find(item => item?.id === expected.id);
    let state = check ? 'passed' : 'missing';
    if (!check || !same(check.argv, expected.argv)) { state = 'invalid'; issue('incomplete', `Missing or failed check: ${expected.id}`); }
    else {
      const interrupted = !!manifest.interruptedSignal && check === executed.at(-1);
      if (check.exitCode !== 0 || check.signal || check.error || interrupted) { state = 'failed'; issue('failed', `Missing or failed check: ${expected.id}${interrupted ? ' (interrupted)' : ''}`); }
      if (!validRunTimes || !validTime(check.startedAt) || !validTime(check.finishedAt) || Date.parse(check.finishedAt) < Date.parse(check.startedAt) || Date.parse(check.startedAt) < Date.parse(manifest.startedAt) || Date.parse(check.finishedAt) > Date.parse(manifest.finishedAt)) { state = 'invalid'; issue('incomplete', `Invalid execution times: ${expected.id}`); }
      try {
        if (await store.fileDigest(check.logPath) !== check.logDigest) throw new Error(`Check log changed: ${expected.id}`);
      } catch (error) { state = 'invalid'; issue('incomplete', error.message); }
    }
    report.checks.push({ id: expected.id, state, logPath: check?.logPath ?? null, exitCode: check?.exitCode ?? null });
  }
  const proofs = new Map();
  for (const criterion of plan.criteria) {
    const recorded = Array.isArray(manifest.criteria) ? manifest.criteria.find(item => item?.id === criterion.id) : undefined;
    try {
      const current = (await store.criterionEvidence([criterion]))[0];
      proofs.set(criterion.id, same(current, recorded));
      if (!same(current, recorded)) issue('incomplete', `Criterion identity, evidence or proof digest differs from plan: ${criterion.id}`);
    } catch (error) { proofs.set(criterion.id, false); issue('incomplete', `Missing proof for ${criterion.id}: ${error.message}`); }
  }
  if (!Array.isArray(manifest.criteria) || !sameSet(manifest.criteria.map(item => item?.id), plan.criteria.map(item => item.id))) issue('incomplete', 'Criterion identity, evidence or proof digest differs from plan.');
  const reviewCoverage = new Map();
  let reviewFile;
  try { if (reviewsPath) reviewFile = JSON.parse(await readFile(store.cliPath(reviewsPath), 'utf8')); }
  catch (error) { issue('review', `Missing review records: ${error.message}`); }
  if (!reviewFile || reviewFile.version !== 1 || !Array.isArray(reviewFile.reviews) || reviewFile.reviews.length !== 2) issue('review', 'Both Standards and Spec reviews are required.');
  const reviews = Array.isArray(reviewFile?.reviews) ? reviewFile.reviews : [];
  const duplicateReviewers = reviews.length === 2 && nonempty(reviews[0]?.reviewer) && reviews[0].reviewer === reviews[1]?.reviewer;
  const validCollection = reviewFile?.version === 1 && reviews.length === 2 && !duplicateReviewers;
  if (duplicateReviewers) issue('review', 'Duplicate reviewers (use separate reviewers for the two axes).');
  for (const axis of ['Standards', 'Spec']) {
    const review = reviews.find(item => item?.axis === axis);
    const coverage = Array.isArray(review?.criteria) ? review.criteria : [];
    let valid = validCollection && !!review && nonempty(review.reviewer) && review.findings === 0 && review.unresolvedFindings === 0 && review.sourceFingerprint === manifest.sourceFingerprint && review.requirementFingerprint === manifest.requirementFingerprint && review.planDigest === manifest.planDigest;
    if (!valid) issue('review', `Missing, unresolved or stale ${axis} review.`);
    else {
      try {
        const bytes = await readFile(store.repoPath(review.reportPath));
        if (!(await lstat(store.repoPath(review.reportPath))).isFile() || !bytes.toString('utf8').trim()) throw new Error(`Empty ${axis} review report.`);
        if ((plan.version === 2 || review.reportDigest !== undefined) && digest(bytes) !== review.reportDigest) throw new Error(`${axis} review report digest differs.`);
      } catch (error) { valid = false; issue('review', error.message); }
    }
    if (plan.version === 2 && !sameSet(coverage.map(item => item?.id), plan.criteria.map(item => item.id))) { valid = false; issue('review', `${axis} review does not account for every criterion.`); }
    for (const criterion of plan.criteria) {
      const covered = coverage.find(item => item?.id === criterion.id);
      const verified = valid && (plan.version === 1 || covered?.status === 'verified' && nonempty(covered.reason) && sameSet(covered.caseIds, criterion.cases.map(item => item.id)));
      reviewCoverage.set(`${axis}:${criterion.id}`, verified);
      if (valid && !verified) issue('review', `${axis} review needs evidence for criterion ${criterion.id} and all its cases.`);
    }
    report.reviews.push({ axis, state: valid ? (plan.criteria.every(criterion => reviewCoverage.get(`${axis}:${criterion.id}`)) ? 'verified' : 'awaiting-review') : 'awaiting-review', reviewer: review?.reviewer ?? null, findings: review?.findings ?? null, unresolvedFindings: review?.unresolvedFindings ?? null, reportPath: review?.reportPath ?? null });
  }
  if (tickets) {
    try { report.closureEligibleTickets = await ticketInventory(store, plan, tickets); }
    catch (error) { issue('incomplete', error.message); }
  }
  report.freshness = issues.some(item => item.kind === 'stale') ? 'stale' : 'current';
  for (const criterion of plan.criteria) {
    const checks = report.checks.filter(check => criterion.checkIds.includes(check.id));
    const state = report.freshness === 'stale' ? 'stale'
      : !proofs.get(criterion.id) ? 'missing-proof'
      : checks.some(check => check.state === 'failed') ? 'failed'
      : checks.some(check => check.state !== 'passed') ? 'awaiting-checks'
      : !['Standards', 'Spec'].every(axis => reviewCoverage.get(`${axis}:${criterion.id}`)) ? 'awaiting-review' : 'accepted';
    report.criteria.push({ id: criterion.id, behavior: criterion.behavior ?? criterion.ticket?.checkboxText ?? criterion.id, state, checkIds: criterion.checkIds, proofPaths: criterion.proofPaths, caseIds: criterion.cases?.map(item => item.id) ?? [] });
  }
  report.state = issues.some(item => item.kind === 'stale') ? 'stale'
    : issues.some(item => item.kind === 'failed') ? 'failed'
    : issues.some(item => item.kind === 'incomplete') ? 'incomplete'
    : issues.some(item => item.kind === 'review') ? 'awaiting-review' : 'accepted';
  report.verified = report.state === 'accepted';
  if (!report.verified) report.closureEligibleTickets = [];
  return report;
}

export function formatReport(report) {
  const passed = report.checks.filter(item => item.state === 'passed').length;
  const accepted = report.criteria.filter(item => item.state === 'accepted').length;
  const details = [
    ...report.checks.filter(item => item.state !== 'passed').map(item => `  ${item.id}: ${item.state}${item.logPath ? ` · ${item.logPath}` : ''}`),
    ...report.criteria.filter(item => item.state !== 'accepted').map(item => `  ${item.id}: ${item.state} · ${item.proofPaths.join(', ')}`),
    ...report.issues.map(item => `  ${item.message}`),
  ];
  return [
    `Acceptance: ${report.state} · ${report.name}`,
    `Source: ${report.sourceFingerprint ?? 'unavailable'} · ${report.freshness}`,
    `Checks: ${passed}/${report.checks.length} passed · Criteria: ${accepted}/${report.criteria.length} accepted`,
    ...details.slice(0, 20),
    ...(details.length > 20 ? [`  ${details.length - 20} more details; use --json for the complete report.`] : []),
    ...report.reviews.map(item => `${item.axis}: ${item.state}${item.findings === null ? '' : ` · ${item.findings} findings`}${item.unresolvedFindings === null ? '' : ` · ${item.unresolvedFindings} unresolved`}${item.reportPath ? ` · ${item.reportPath}` : ''}`),
    `Manifest: ${report.paths.manifest}`,
    report.verified ? (report.paths.tickets ? `Closure eligible: ${report.closureEligibleTickets.join(', ')}` : 'Evidence accepted; supply --tickets to check ticket closure.') : 'Closure is not eligible.',
  ].join('\n') + '\n';
}
