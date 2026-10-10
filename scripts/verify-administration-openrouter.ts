import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { administrationLab, adminRoot } from "../tests/support/administration-agent-fixture.js";
import { ProductClient } from "../tests/support/product-identity.js";
import { administrationModelConfiguration } from "../apps/service/src/agents/administration-model.js";
import { administrationModelProposalSchema, administrationTaskSchema } from "@airline/contracts";

const { values } = parseArgs({ options: { out: { type: "string", default: ".scratch/live-account-management/probes" } } });
const outputDirectory = values.out!;
const config = administrationModelConfiguration();
assert.ok(config, "Configure the protected OpenRouter connection first.");
const cleanup: (() => Promise<void>)[] = [];
try {
  const lab = await administrationLab({ after(callback) { cleanup.push(callback); } }, { administrationAgentModel: config });
  const goal = "Create a tenant named Example Air and a demo workspace named Departure practice in that tenant, bounded to airline LAB and stations JFK and BOS. Then create Avery with username avery.live and work email avery.live@example.invalid, add Avery as a member of Example Air, and give Avery airport-agent access to Departure practice.";
  const requested = await lab.client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId: lab.installationId, goal }, { headers: lab.headers });
  assert.equal(requested.status, 201, requested.body.error?.message);
  const initialPlan = administrationTaskSchema.parse(requested.body);
  let plan = initialPlan;
  const readProposal = () => {
    const record = lab.service.store.get<{ record: string }>("SELECT record FROM administration_workflows WHERE id=?", plan.id)!;
    return administrationModelProposalSchema.parse(JSON.parse(record.record).proposal);
  };
  const initialProposal = readProposal();
  await mkdir(outputDirectory, { recursive: true });
  const savePlan = async () => writeFile(join(outputDirectory, "live-openrouter-plan.json"), JSON.stringify({ provider: "OpenRouter", model: config.model, recordedAt: new Date().toISOString(), synthetic: true, initialProposal, initialPlan, proposal: readProposal(), plan }, null, 2));
  await savePlan();
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='avery.live'"), undefined);
  if (plan.status === "needs-input") {
    assert.equal(plan.receipts.length, 0);
    assert.equal(plan.question!.prompt, "Which tenant membership role should the agent assign?");
    assert.deepEqual(plan.question!.choices.map(choice => choice.value), ["member", "tenant-admin"]);
    // The original goal explicitly requests member. Clarify without another model call.
    const answered = await lab.client.request(`${adminRoot}/agent-tasks/${plan.id}/answer`, { requestId: randomUUID(), expectedRevision: plan.revision, questionId: plan.question!.id, answer: "member" }, { headers: lab.headers });
    assert.equal(answered.status, 200, answered.body.error?.message);
    plan = administrationTaskSchema.parse(answered.body); await savePlan();
  }
  assert.equal(plan.id, initialPlan.id); assert.equal(plan.goal, goal);
  assert.equal(plan.status, "awaiting-approval"); assert.equal(plan.steps.length, 5);
  assert.deepEqual(plan.steps.map(step => step.operation.tool), ["admin.tenant.create", "admin.workspace.create", "admin.account.create", "admin.membership.assign", "admin.grant.assign"]);
  assert.deepEqual(plan.steps[3]!.operation, { tool: "admin.membership.assign", tenant: { fromStep: plan.steps[0]!.id }, subject: { fromStep: plan.steps[2]!.id }, role: "member" });
  const grant = plan.steps[4]!.operation;
  assert.equal(grant.tool, "admin.grant.assign");
  if (grant.tool !== "admin.grant.assign") throw new Error("The live plan has no workspace assignment.");
  assert.deepEqual(grant.workspace, { fromStep: plan.steps[1]!.id }); assert.deepEqual(grant.subject, { fromStep: plan.steps[2]!.id });
  assert.equal(grant.grant.role, "airport-agent"); assert.deepEqual(grant.grant.airlines, ["LAB"]); assert.deepEqual([...grant.grant.stations].sort(), ["BOS", "JFK"]);
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='avery.live'"), undefined);
  const approval = await lab.client.request(`${adminRoot}/agent-tasks/${plan.id}/approve`, { requestId: randomUUID(), expectedRevision: plan.revision, planDigest: plan.planDigest }, { headers: lab.headers });
  assert.equal(approval.status, 200, approval.body.error?.message);
  const approved = administrationTaskSchema.parse(approval.body);
  assert.equal(approved.status, "needs-secret"); assert.equal(approved.receipts.length, 0);
  const password = "Synthetic-live-provider-proof-password-2026";
  const execution = await lab.client.request(`${adminRoot}/agent-tasks/${plan.id}/execute`, { expectedRevision: approved.revision, planDigest: approved.planDigest, secrets: approved.steps.filter(step => step.needsSecret).map(step => ({ stepId: step.id, password })) }, { headers: lab.headers });
  assert.equal(execution.status, 200, execution.body.error?.message);
  const done = administrationTaskSchema.parse(execution.body);
  assert.equal(done.status, "completed"); assert.equal(done.receipts.length, 5);
  const account = new ProductClient(lab.base);
  assert.equal((await account.login("avery.live", password)).status, 200);
  const context = (await account.request(`${adminRoot}/context`)).body;
  assert.equal(context.tenants[0].name, "Example Air"); assert.equal(context.workspaces[0].name, "Departure practice"); assert.equal(context.workspaces[0].role, "airport-agent");
  assert.equal(lab.model.requests.length, 0, "The independent fixture must receive no model request during live proof.");
  const records = ["administration_workflows", "agent_tasks", "agent_actions", "agent_requests", "agent_activity"].flatMap(table => lab.service.store.all(`SELECT * FROM ${table}`));
  assert.equal(JSON.stringify(records).includes(password), false);
  assert.ok(done.receipts.every(receipt => receipt.agentActorId !== receipt.delegatorActorId && receipt.delegatorActorId === receipt.approverActorId));
  const evidence = { provider: "OpenRouter", model: config.model, recordedAt: new Date().toISOString(), synthetic: true,
    taskId: done.id, status: done.status, tools: done.receipts.map(receipt => receipt.tool), accountLogin: "passed", workspaceRole: context.workspaces[0].role,
    membershipRoleClarification: initialPlan.status === "needs-input",
    fixtureModelRequests: lab.model.requests.length, sharedOriginals: lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM agent_actions")!.count,
    passwordsAbsentFromSavedWork: true, distinctAgentAndHumanAttribution: true };
  await writeFile(join(outputDirectory, "live-openrouter-result.json"), JSON.stringify(evidence, null, 2));
  console.info(JSON.stringify(evidence, null, 2));
} finally { for (const dispose of cleanup.reverse()) await dispose(); }
