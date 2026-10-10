import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { evidenceStore, digest, unique, nonempty } from "./lib/acceptance-store.mjs";
import { verifyBuildReceipt } from "./browser-build.mjs";

// Evidence integrity is mechanical. Independent Spec review assesses whether
// the identified assertions and outcomes preserve each developed behavior.
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--mapping" || !args[1])) throw new Error("Usage: verify-ui-platform-parity.mjs [--mapping PATH]");
const root = process.cwd(), store = evidenceStore(root);
const mappingPath = args[1] ?? "docs/development/ui-platform-parity-coverage.json";
const receiptPath = ".scratch/ui-platform-full-migration/parity/receipt.json";
async function json(path) { return JSON.parse(await readFile(store.repoPath(path), "utf8")); }
function exactIds(actual, expected, label) { unique(actual, label); assert.deepEqual([...actual].sort(), [...expected].sort(), `${label} must retain every original identity.`); }
function specs(suites) { return suites.flatMap(suite => [...(suite.specs ?? []), ...specs(suite.suites ?? [])]); }
function relativeFile(file) { return relative(root, resolve(root, file)).replaceAll("\\", "/"); }
const reports = new Map();
async function browserProof(proof) {
  assert.ok(proof.kind === "browser");
  assert.ok(nonempty(proof.testPath) && nonempty(proof.title) && nonempty(proof.report));
  assert.ok(Array.isArray(proof.assertionLines) && proof.assertionLines.length, "Each mapping must identify its actual behavioral assertions.");
  const lines = (await readFile(store.repoPath(proof.testPath), "utf8")).split("\n");
  for (const line of proof.assertionLines) assert.ok(Number.isInteger(line) && line > 0 && line <= lines.length && /expect|assert/.test(lines[line - 1]), `Missing cited assertion ${proof.testPath}:${line}.`);
  let report = reports.get(proof.report);
  if (!report) { report = await json(proof.report); reports.set(proof.report, report); }
  assert.equal(report.errors?.length ?? 0, 0, "Browser discovery/fixture failures cannot be parity evidence.");
  assert.equal(report.stats.unexpected, 0); assert.equal(report.stats.flaky, 0);
  const selected = specs(report.suites).filter(spec => relativeFile(resolve(report.config.rootDir, spec.file)) === proof.testPath && spec.title === proof.title);
  assert.equal(selected.length, 1, `Expected one executed story: ${proof.title}.`);
  const executions = selected[0].tests;
  assert.equal(executions.length, 1); assert.equal(executions[0].status, "expected"); assert.equal(executions[0].expectedStatus, "passed");
  assert.equal(executions[0].results.length, 1); const result = executions[0].results[0]; assert.equal(result.status, "passed"); assert.equal(result.retry, 0);
  const executed = { report: proof.report, reportDigest: await store.fileDigest(proof.report), testPath: proof.testPath, testDigest: await store.fileDigest(proof.testPath), title: proof.title, assertionLines: proof.assertionLines };
  if (!nonempty(proof.outcomeAttachment)) {
    assert.ok(Array.isArray(proof.outcomeAssertionLines) && proof.outcomeAssertionLines.length, "Identify independently asserted public outcomes, not only a green title.");
    for (const line of proof.outcomeAssertionLines) assert.ok(Number.isInteger(line) && line > 0 && line <= lines.length && /expect|assert/.test(lines[line - 1]), `Missing public outcome assertion ${proof.testPath}:${line}.`);
    return { ...executed, outcomeAssertionLines: proof.outcomeAssertionLines };
  }
  const attachment = result.attachments.find(value => value.name === proof.outcomeAttachment);
  assert.ok(attachment, `Public outcome attachment ${proof.outcomeAttachment} was not produced by the actual story.`);
  let bytes;
  if (attachment.path) {
    const path = relativeFile(attachment.path); bytes = await readFile(store.repoPath(path));
  } else { assert.ok(attachment.body); bytes = Buffer.from(attachment.body, "base64"); }
  assert.ok(bytes.length); return { ...executed, outcomeAttachment: proof.outcomeAttachment, outcomeDigest: digest(bytes) };
}
async function publicProof(proof, checksManifest) {
  assert.equal(proof.kind, "public"); assert.ok(nonempty(proof.checkId) && nonempty(proof.testPath) && nonempty(proof.assertion));
  const check = checksManifest.checks.find(value => value.id === proof.checkId);
  assert.ok(check && check.exitCode === 0 && check.signal == null && check.error == null, "Public proof requires the actual successful consolidated check.");
  assert.ok(nonempty(proof.logPath) && nonempty(proof.testName));
  assert.equal(relativeFile(check.logPath), proof.logPath, "Public proof must use the consolidated check's actual log.");
  const log = await readFile(store.repoPath(proof.logPath), "utf8");
  assert.ok(log.includes(proof.testName), `The actual public check does not contain ${proof.testName}.`);
  const executed = { checkId: proof.checkId, testPath: proof.testPath, testDigest: await store.fileDigest(proof.testPath), logDigest: await store.fileDigest(proof.logPath), assertion: proof.assertion, testName: proof.testName };
  if (nonempty(proof.outcomePath)) return { ...executed, outcomeDigest: await store.fileDigest(proof.outcomePath) };
  assert.ok(Array.isArray(proof.outcomeAssertionLines) && proof.outcomeAssertionLines.length, "Public proof needs independently asserted public outcomes.");
  const lines = (await readFile(store.repoPath(proof.testPath), "utf8")).split("\n");
  for (const line of proof.outcomeAssertionLines) assert.ok(Number.isInteger(line) && line > 0 && line <= lines.length && /assert|expect/.test(lines[line - 1]), `Missing public outcome assertion ${proof.testPath}:${line}.`);
  return { ...executed, outcomeAssertionLines: proof.outcomeAssertionLines };
}
const receipt = { version: 1, result: "running", startedAt: new Date().toISOString(), mapping: mappingPath, features: [], stories: [] };
try {
  const features = await json("docs/specifications/ui-platform-baseline-features.json"), stories = await json("docs/specifications/ui-platform-baseline-browser-stories.json"), mapping = await json(mappingPath);
  assert.equal(mapping.version, 1); assert.equal(mapping.baselineCommit, features.baselineCommit); assert.equal(stories.baselineCommit, features.baselineCommit);
  exactIds(mapping.features.map(row => row.id), features.features.map(row => row.id), "Feature IDs");
  exactIds(mapping.stories.map(row => row.id), stories.stories.map(row => row.id), "Expanded browser story IDs");
  await verifyBuildReceipt(store.repoPath(mapping.buildReceipt), root);
  const { plan, planDigest } = await store.loadPlan("docs/agents/acceptance/ui-platform-full-migration.json");
  const currentSource = await store.fingerprint(plan.sourceInputs), requirements = await store.fingerprint(plan.requirementInputs);
  const manifest = await json(mapping.checkManifest);
  assert.equal(manifest.interruptedSignal, null);
  exactIds(manifest.checks.map(check => check.id), ["types", "tests", "contracts", "ui-boundaries"], "Consolidated check IDs");
  for (const check of manifest.checks) assert.ok(check.exitCode === 0 && check.signal == null && check.error == null, `Consolidated check ${check.id} must pass.`);
  // The parent acceptance runner binds this receipt and the preceding checks
  // to its fixed source tree after every check completes. Its final manifest
  // cannot be an input to a check that it has yet to execute.
  receipt.checkManifest = mapping.checkManifest; receipt.checkManifestDigest = await store.fileDigest(mapping.checkManifest);
  receipt.sourceFingerprint = currentSource.fingerprint; receipt.requirementFingerprint = requirements.fingerprint; receipt.planDigest = planDigest;
  receipt.mappingDigest = await store.fileDigest(mappingPath); receipt.buildReceiptDigest = await store.fileDigest(mapping.buildReceipt);
  for (const feature of mapping.features) {
    assert.ok(nonempty(feature.destination) && nonempty(feature.reason) && feature.proofs.length);
    assert.ok(feature.destination.startsWith("/app") || feature.destination === "operator-cli" || feature.destination === "public-service-contract");
    const original = features.features.find(row => row.id === feature.id);
    assert.equal(feature.caseId, `parity.feature.${feature.id.toLowerCase()}`);
    exactIds(feature.transitionIds, original.transitions, `${feature.id} transition IDs`);
    const proofs = [];
    for (const proof of feature.proofs) proofs.push(proof.kind === "browser" ? await browserProof(proof) : await publicProof(proof, manifest));
    receipt.features.push({ id: feature.id, caseId: feature.caseId, destination: feature.destination, reason: feature.reason, transitionIds: feature.transitionIds, proofs });
  }
  for (const story of mapping.stories) {
    assert.ok(nonempty(story.reason) && story.proofs.length);
    const original = stories.stories.find(row => row.id === story.id);
    exactIds(story.featureIds, original.featureIds, `${story.id} feature IDs`);
    assert.ok(story.proofs.every(proof => proof.kind === "browser"), "Every expanded browser story requires an actual migrated UI journey.");
    const proofs = []; for (const proof of story.proofs) proofs.push(await browserProof(proof));
    receipt.stories.push({ id: story.id, featureIds: story.featureIds, reason: story.reason, proofs });
  }
  assert.equal((await store.fingerprint(plan.sourceInputs)).fingerprint, currentSource.fingerprint);
  assert.equal((await store.fingerprint(plan.requirementInputs)).fingerprint, requirements.fingerprint);
  receipt.result = "passed";
  console.info(`Verified current proof integrity for ${receipt.features.length} feature groups and ${receipt.stories.length} expanded browser stories. Independent semantic review remains required.`);
} catch (error) {
  receipt.result = "failed"; receipt.failure = error instanceof Error ? error.message : String(error); console.error(receipt.failure); process.exitCode = 1;
} finally {
  receipt.finishedAt = new Date().toISOString(); await mkdir(dirname(store.repoPath(receiptPath)), { recursive: true }); await writeFile(store.repoPath(receiptPath), JSON.stringify(receipt, null, 2) + "\n");
}
