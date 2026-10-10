import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { employee, identityCommand, ProductClient, productLab } from "../support/product-identity.js";
import { administrationLab, adminRoot, adminConstraints, agentCommand } from "../support/administration-agent-fixture.js";
import { ADMINISTRATION_PERMISSIONS } from "../../apps/service/src/agents/administration-profile.js";
import { agentTaskViewSchema, type AdministrationModelIntent, type AdministrationModelProposal, type AdministrationTask, type AgentTaskAction } from "@airline/contracts";
import { agentTargetQuery, awaitTask, taskMutation, taskRead, taskRoot } from "../support/agent-task-fixture.js";

test("Administration registers an executable domain adapter in the running product", async t => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  assert.equal(identityCommand(lab.databasePath, "assign-operator").status, 0);
  const configurationPath = join(lab.directory, "platform.json");
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true } }));
  const client = new ProductClient(await lab.start({ productPlatform: { configurationPath } }));
  assert.equal((await client.login()).status, 200);
  const catalog = await client.request(`/api/v1/app/agents?target=${encodeURIComponent(JSON.stringify({ kind: "platform" }))}`);
  assert.equal(catalog.status, 200, JSON.stringify(catalog.body));
  const profile = catalog.body.profiles.find((item: { profileId: string }) => item.profileId === "administration.v1");
  assert.equal(profile.executable, true);
  assert.equal(profile.admitAuthorization, true);
  assert.ok(profile.allowedEffects.includes("admin.account.create"));
  assert.deepEqual(catalog.body.permissions, []);
});

type Lab = Awaited<ReturnType<typeof administrationLab>>;
test("Administration facade list refences earlier private tasks when the AI grant is withdrawn during a later shared read", async t => {
  let release = () => {}; t.after(() => { release(); });
  const lab = await administrationLab(t);
  for (const name of ["Private First Air", "Private Second Air"]) {
    lab.model.enqueue({ intents: [{ kind: "create-tenant", name }] });
    const created = await lab.client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId: lab.installationId, goal: `Create ${name}.` }, { headers: lab.headers });
    assert.equal(created.status, 201, JSON.stringify(created.body));
  }
  const runtime = lab.service.agentApplication!, ids = lab.service.store.all<{ record: string }>("SELECT record FROM administration_workflows ORDER BY rowid DESC").map(row => JSON.parse(row.record).executionTaskId);
  const originalView = runtime.view.bind(runtime); let reached!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
  runtime.view = async (credential, id) => { if (id === ids[1]) { reached(); await held; } return originalView(credential, id); };
  const listing = lab.client.request(`${adminRoot}/agent-tasks`); await entered;
  const grants = await lab.client.request(`${taskRoot}/agent-installations/${lab.installationId}/grants`); assert.equal(grants.status, 200);
  const grant = grants.body.grants.find((value: { actorId: string }) => value.actorId === lab.actorId); assert.ok(grant);
  const revoked = await taskMutation(lab.client, `/agent-installations/${lab.installationId}/grants/${lab.actorId}`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: grant.revision }, "DELETE");
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body)); release();
  const result = await listing; assert.equal(result.status, 200, JSON.stringify(result.body)); assert.deepEqual(result.body.tasks, []);
  assert.equal(JSON.stringify(result.body).includes("Private"), false, "A later facade await must not return an earlier unauthorized goal or plan.");
});
async function plan(lab: Lab, goal: string, proposal: AdministrationModelProposal) {
  lab.model.enqueue(proposal);
  const input = { requestId: randomUUID(), installationId: lab.installationId, goal };
  const result = await lab.client.request(`${adminRoot}/agent-tasks`, input, { headers: lab.headers });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return { task: result.body as AdministrationTask, input };
}
async function approve(lab: Lab, task: AdministrationTask) {
  const result = await lab.client.request(`${adminRoot}/agent-tasks/${task.id}/approve`, { requestId: randomUUID(), expectedRevision: task.revision, planDigest: task.planDigest }, { headers: lab.headers });
  assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body as AdministrationTask;
}
async function execute(lab: Lab, task: AdministrationTask, password = "Synthetic-Avery-agent-password-2026") {
  const result = await lab.client.request(`${adminRoot}/agent-tasks/${task.id}/execute`, { expectedRevision: task.revision, planDigest: task.planDigest, secrets: task.steps.filter(step => step.needsSecret && !task.receipts.some(receipt => receipt.stepId === step.id)).map(step => ({ stepId: step.id, password })) }, { headers: lab.headers });
  assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body as AdministrationTask;
}
async function configure(lab: Lab, name = "Example Air", stations = ["JFK"]) {
  const planned = await plan(lab, `Create tenant ${name} and a Demo workspace named Departure practice for LAB at ${stations.join(" and ")}.`, { intents: [{ kind: "create-tenant", name }, { kind: "create-workspace", tenant: name, name: "Departure practice", mode: "demo", airlines: ["LAB"], stations }] });
  assert.equal(planned.task.status, "awaiting-approval");
  const done = await execute(lab, await approve(lab, planned.task));
  assert.equal(done.status, "completed"); assert.equal(done.receipts.length, 2);
  return { tenantId: done.receipts[0]!.resourceId!, workspaceId: done.receipts[1]!.resourceId! };
}
const onboardingGoal = "Create Avery with username avery.agent and work email avery@example.invalid, add them to Example Air, and give them airport-agent access to Departure practice.";
const onboarding: AdministrationModelProposal = { intents: [{ kind: "onboard", name: "Avery", username: "avery.agent", email: "avery@example.invalid", tenant: "Example Air", workspace: "Departure practice", role: "airport-agent" }] };

test("overlapping compound model intents commit five originals and one membership and grant", async t => {
  const lab = await administrationLab(t);
  const planned = await plan(lab, `Create tenant Example Air and a Demo workspace Departure practice for LAB at JFK. ${onboardingGoal}`, { intents: [
    { kind: "create-tenant", name: "Example Air" },
    { kind: "create-workspace", tenant: "Example Air", name: "Departure practice", mode: "demo", airlines: ["LAB"], stations: ["JFK"] },
    ...onboarding.intents,
    { kind: "assign-membership", tenant: "Example Air", account: "avery.agent", role: "member" },
    { kind: "assign-grant", workspace: "Departure practice", account: "avery.agent", role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] },
  ] });
  const tools = ["admin.tenant.create", "admin.workspace.create", "admin.account.create", "admin.membership.assign", "admin.grant.assign"];
  assert.equal(planned.task.status, "awaiting-approval"); assert.deepEqual(planned.task.steps.map(step => step.operation.tool), tools);
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='avery.agent'"), undefined);
  const done = await execute(lab, await approve(lab, planned.task));
  assert.equal(done.status, "completed"); assert.deepEqual(done.receipts.map(receipt => receipt.tool), tools);
  assert.equal(new Set(done.receipts.map(receipt => receipt.stepId)).size, 5);
  assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM agent_actions")!.count, 5);
  const tenantId = done.receipts[0]!.resourceId!, workspaceId = done.receipts[1]!.resourceId!, actorId = done.receipts[2]!.resourceId!;
  assert.deepEqual({ ...lab.service.store.get<{ role: string; revoked: number }>("SELECT role,revoked FROM tenant_memberships WHERE tenant_id=? AND actor_id=?", tenantId, actorId) }, { role: "member", revoked: 0 });
  assert.deepEqual({ ...lab.service.store.get<{ version: number; role: string; revoked: number }>("SELECT version,role,revoked FROM workspace_grants WHERE workspace_id=? AND actor_id=?", workspaceId, actorId) }, { version: 1, role: "airport-agent", revoked: 0 });
  const audit = (await lab.client.request(`${adminRoot}/tenants/${tenantId}/audit`)).body.entries.filter((entry: { subject: string }) => entry.subject === actorId);
  assert.deepEqual(audit.map((entry: { action: string }) => entry.action), ["workspace.granted", "membership.granted"]);
  assert.ok(audit.every((entry: { actorId: string }) => entry.actorId === done.agentActorId));
  assert.ok(done.receipts.every(receipt => receipt.agentActorId !== receipt.delegatorActorId && receipt.delegatorActorId === lab.actorId && receipt.approverActorId === lab.actorId));
  const user = new ProductClient(lab.base); assert.equal((await user.login("avery.agent", "Synthetic-Avery-agent-password-2026")).status, 200);
  const context = (await user.request(`${adminRoot}/context`)).body;
  assert.equal(context.workspaces[0].id, workspaceId); assert.equal(context.workspaces[0].role, "airport-agent");
});

test("assignment normalization preserves role and scope changes, withdrawals and membership grant barriers", async t => {
  const lab = await administrationLab(t), scope = await configure(lab, "Example Air", ["JFK", "BOS"]);
  const created = await execute(lab, await approve(lab, (await plan(lab, onboardingGoal, onboarding)).task)), actorId = created.receipts[0]!.resourceId!;
  const member: AdministrationModelIntent = { kind: "assign-membership", tenant: "Example Air", account: "avery.agent", role: "member" };
  const withdrawMember: AdministrationModelIntent = { kind: "withdraw-membership", tenant: "Example Air", account: "avery.agent" };
  const airport: AdministrationModelIntent = { kind: "assign-grant", workspace: "Departure practice", account: "avery.agent", role: "airport-agent", airlines: ["LAB"], stations: ["JFK", "BOS"] };
  const withdrawGrant: AdministrationModelIntent = { kind: "withdraw-grant", workspace: "Departure practice", account: "avery.agent" };
  const subjectAudit = async () => (await lab.client.request(`${adminRoot}/tenants/${scope.tenantId}/audit`)).body.entries.filter((entry: { subject: string }) => entry.subject === actorId);
  const transition = async (goal: string, intents: AdministrationModelIntent[], actions: string[]) => {
    const before = await subjectAudit(), planned = await plan(lab, goal, { intents });
    assert.equal(planned.task.status, "awaiting-approval"); assert.equal(planned.task.steps.length, intents.length);
    const done = await execute(lab, await approve(lab, planned.task));
    assert.equal(done.status, "completed"); assert.equal(done.receipts.length, intents.length);
    assert.equal(new Set(done.receipts.map(receipt => receipt.stepId)).size, intents.length);
    const audit = await subjectAudit(); assert.equal(audit.length - before.length, actions.length);
    assert.deepEqual(audit.slice(0, actions.length).map((entry: { action: string }) => entry.action), [...actions].reverse());
  };
  await transition("Give avery.agent member, then tenant-admin, then member access to Example Air.", [member, { ...member, role: "tenant-admin" }, member], ["membership.granted", "membership.granted", "membership.granted"]);
  await transition("Assign, withdraw and restore avery.agent member access to Example Air.", [member, withdrawMember, member], ["membership.granted", "membership.revoked", "membership.granted"]);
  await transition("Give avery.agent airport-agent, then observer, then airport-agent access to Departure practice.", [airport, { ...airport, role: "observer" }, airport], ["workspace.granted", "workspace.granted", "workspace.granted"]);
  await transition("Give avery.agent JFK access, then JFK and BOS access, then JFK access to Departure practice.", [{ ...airport, stations: ["JFK"] }, airport, { ...airport, stations: ["JFK"] }], ["workspace.granted", "workspace.granted", "workspace.granted"]);
  assert.equal(lab.service.store.get<{ stations: string }>("SELECT stations FROM workspace_grants WHERE workspace_id=? AND actor_id=?", scope.workspaceId, actorId)!.stations, '["JFK"]');
  await transition("Assign, withdraw and restore avery.agent airport-agent access to Departure practice.", [airport, withdrawGrant, airport], ["workspace.granted", "workspace.revoked", "workspace.granted"]);
  await transition("Give avery.agent airport-agent access, withdraw and restore membership, then restore airport-agent access.", [airport, withdrawMember, member, airport], ["workspace.granted", "membership.revoked", "membership.granted", "workspace.granted"]);
  assert.deepEqual({ ...lab.service.store.get<{ role: string; revoked: number }>("SELECT role,revoked FROM tenant_memberships WHERE tenant_id=? AND actor_id=?", scope.tenantId, actorId) }, { role: "member", revoked: 0 });
  assert.deepEqual({ ...lab.service.store.get<{ role: string; stations: string; version: number; revoked: number }>("SELECT role,stations,version,revoked FROM workspace_grants WHERE workspace_id=? AND actor_id=?", scope.workspaceId, actorId) }, { role: "airport-agent", stations: '["JFK","BOS"]', version: 14, revoked: 0 });
});

test("the agent configures scopes and executes compound onboarding with exact receipts and distinct attribution", async t => {
  const lab = await administrationLab(t), scope = await configure(lab);
  const planned = await plan(lab, onboardingGoal, onboarding);
  assert.equal(planned.task.status, "awaiting-approval"); assert.equal(planned.task.steps.length, 3);
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='avery.agent'"), undefined);
  const approved = await approve(lab, planned.task);
  assert.equal(approved.status, "needs-secret"); assert.equal(approved.receipts.length, 0);
  const done = await execute(lab, approved); assert.equal(done.status, "completed"); assert.equal(done.receipts.length, 3);
  const actorId = done.receipts[0]!.resourceId!, agentId = done.agentActorId;
  const user = new ProductClient(lab.base); assert.equal((await user.login("avery.agent", "Synthetic-Avery-agent-password-2026")).status, 200);
  assert.equal((await user.session()).body.identity.actorId, actorId);
  const context = (await user.request(`${adminRoot}/context`)).body;
  assert.equal(context.tenants[0].id, scope.tenantId); assert.equal(context.workspaces[0].id, scope.workspaceId); assert.equal(context.workspaces[0].role, "airport-agent");
  for (const receipt of done.receipts) { assert.equal(receipt.agentActorId, agentId); assert.equal(receipt.delegatorActorId, lab.actorId); assert.equal(receipt.approverActorId, lab.actorId); assert.notEqual(receipt.agentActorId, receipt.delegatorActorId); }
  assert.equal(lab.service.store.get("SELECT 1 FROM product_actor_directory WHERE actor_id=?", agentId), undefined);
  assert.equal(lab.service.store.get("SELECT 1 FROM tenant_memberships WHERE actor_id=?", agentId), undefined);
  assert.equal(lab.service.store.get("SELECT 1 FROM workspace_grants WHERE actor_id=?", agentId), undefined);
  const audit = (await lab.client.request(`${adminRoot}/accounts/audit`)).body;
  assert.equal(audit.entries[0].actorId, agentId); assert.equal(audit.entries[0].source, "agent");
  const tenantAudit = (await lab.client.request(`${adminRoot}/tenants/${scope.tenantId}/audit`)).body;
  assert.ok(tenantAudit.entries.filter((entry: { action: string }) => ["membership.granted", "workspace.granted"].includes(entry.action)).every((entry: { actorId: string }) => entry.actorId === agentId));
  assert.equal((await lab.client.request(`${adminRoot}/accounts`, { username: "manual.user", name: "Manual", email: "manual@example.invalid", password: "Synthetic-manual-forbidden-password" }, { headers: lab.headers })).body.error.code, "AGENT_WORKFLOW_REQUIRED");
  assert.equal(JSON.stringify(lab.model.requests).includes("Synthetic-Avery-agent-password-2026"), false);
  const records = [...lab.service.store.all<{ record: string }>("SELECT record FROM administration_workflows"), ...lab.service.store.all<{ record: string }>("SELECT record FROM agent_tasks")]; assert.equal(JSON.stringify(records).includes("Synthetic-Avery-agent-password-2026"), false);
  assert.equal(agentCommand(lab.databasePath, "install", { authorityTarget: { kind: "platform" }, profileId: "administration.v1", enabled: true, permissions: ADMINISTRATION_PERMISSIONS, domainConstraints: adminConstraints, expectedInstallationRevision: 1, expectedGrantRevision: 1 }).status, 1);
});

test("missing login details and ambiguous names require exact agent replies before any effect", async t => {
  const lab = await administrationLab(t), scope = await configure(lab);
  const duplicate = await plan(lab, "Create another tenant named Example Air.", { intents: [{ kind: "create-tenant", name: "Example Air" }] }); await execute(lab, await approve(lab, duplicate.task));
  let task = (await plan(lab, "Create Avery, add them to Example Air, and give them airport-agent access to Departure practice.", onboarding)).task;
  assert.equal(task.status, "needs-input"); assert.match(task.question!.prompt, /username/);
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='avery.agent'"), undefined);
  const reply = async (answer: string) => { const result = await lab.client.request(`${adminRoot}/agent-tasks/${task.id}/answer`, { requestId: randomUUID(), expectedRevision: task.revision, questionId: task.question!.id, answer }, { headers: lab.headers }); assert.equal(result.status, 200, JSON.stringify(result.body)); task = result.body; };
  await reply("avery.agent"); assert.match(task.question!.prompt, /email/); await reply("avery@example.invalid");
  assert.equal(task.question!.choices.length, 2); assert.match(task.question!.prompt, /multiple/);
  const denied = await lab.client.request(`${adminRoot}/agent-tasks/${task.id}/answer`, { requestId: randomUUID(), expectedRevision: task.revision, questionId: task.question!.id, answer: "out-of-scope-id" }, { headers: lab.headers }); assert.equal(denied.status, 400);
  await reply(scope.tenantId); assert.equal(task.status, "awaiting-approval");
  const membership = task.steps.find(step => step.operation.tool === "admin.membership.assign")!; assert.deepEqual("tenant" in membership.operation && membership.operation.tenant, { id: scope.tenantId });
  const done = await execute(lab, await approve(lab, task)); assert.equal(done.receipts.length, 3); assert.equal(lab.model.requests.length, 3, "Clarification binds the saved proposal without another model call.");
});

test("lost replies, altered request reuse and restart recover original receipts without repeated effects", async t => {
  const lab = await administrationLab(t); await configure(lab);
  const planned = await plan(lab, onboardingGoal, onboarding), approved = await approve(lab, planned.task), done = await execute(lab, approved);
  const before = lab.service.store.get<{ version: number }>("SELECT version FROM workspace_grants WHERE actor_id=?", done.receipts[0]!.resourceId!)!.version;
  const original = await lab.client.request(`${adminRoot}/agent-requests/${planned.input.requestId}`); assert.equal(original.body.id, done.id); assert.deepEqual(original.body.receipts, done.receipts);
  const replay = await lab.client.request(`${adminRoot}/agent-tasks`, planned.input, { headers: lab.headers }); assert.equal(replay.body.id, done.id); assert.equal(lab.model.requests.length, 2);
  const altered = await lab.client.request(`${adminRoot}/agent-tasks`, { ...planned.input, goal: "Create another employee." }, { headers: lab.headers }); assert.equal(altered.status, 409);
  await lab.restart();
  const recovered = await lab.client.request(`${adminRoot}/agent-tasks/${done.id}`); assert.deepEqual(recovered.body.receipts, done.receipts);
  const repeated = await lab.client.request(`${adminRoot}/agent-tasks/${done.id}/execute`, { expectedRevision: done.revision, planDigest: done.planDigest, secrets: [] }, { headers: lab.headers }); assert.equal(repeated.status, 200); assert.deepEqual(repeated.body.receipts, done.receipts);
  assert.equal(lab.service.store.get<{ version: number }>("SELECT version FROM workspace_grants WHERE actor_id=?", done.receipts[0]!.resourceId!)!.version, before);
});

test("AI grant revocation and restoration cannot execute an already approved Administration plan", async t => {
  const lab = await administrationLab(t); await configure(lab);
  const planned = await plan(lab, onboardingGoal, onboarding), approved = await approve(lab, planned.task);
  const row = lab.service.store.get<{ record: string }>("SELECT record FROM agent_execution_grants WHERE installation_id=? AND actor_id=?", lab.installationId, lab.actorId)!;
  const grant = JSON.parse(row.record);
  const mutate = (record: unknown) => lab.service.store.run("UPDATE agent_execution_grants SET record=? WHERE installation_id=? AND actor_id=?", JSON.stringify(record), lab.installationId, lab.actorId);
  mutate({ ...grant, revoked: true, revision: grant.revision + 1 }); mutate({ ...grant, revoked: false, revision: grant.revision + 2 });
  const denied = await lab.client.request(`${adminRoot}/agent-tasks/${approved.id}/execute`, { expectedRevision: approved.revision, planDigest: approved.planDigest, secrets: [{ stepId: approved.steps[0]!.id, password: "Synthetic-Avery-agent-password-2026" }] }, { headers: lab.headers }); assert.equal(denied.status, 403);
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='avery.agent'"), undefined);
});

test("a held model response rechecks current authority and never admits an invalid plan", async t => {
  const lab = await administrationLab(t);
  lab.model.enqueue(onboarding); const held = lab.model.hold();
  const pending = lab.client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId: lab.installationId, goal: onboardingGoal }, { headers: lab.headers });
  await held.reached;
  lab.service.store.run("UPDATE product_actor_directory SET authorization_revision=authorization_revision+1 WHERE actor_id=?", lab.actorId);
  held.release(); const result = await pending; assert.equal(result.status, 403);
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='avery.agent'"), undefined);
});

test("agent lifecycle tools revoke every device while retaining the stable actor and explicit access", async t => {
  const lab = await administrationLab(t), scope = await configure(lab);
  const created = await execute(lab, await approve(lab, (await plan(lab, onboardingGoal, onboarding)).task));
  const actorId = created.receipts[0]!.resourceId!, password = "Synthetic-agent-reset-password-2026";
  const first = new ProductClient(lab.base), second = new ProductClient(lab.base);
  assert.equal((await first.login("avery.agent", "Synthetic-Avery-agent-password-2026")).status, 200);
  assert.equal((await second.login("avery.agent", "Synthetic-Avery-agent-password-2026")).status, 200);
  let revision = lab.service.productIdentity!.accountView(actorId).authorizationRevision;
  const lifecycle = async (action: "reset" | "disable" | "enable" | "revoke") => {
    const planned = await plan(lab, `${action} the account with username avery.agent.`, { intents: [{ kind: "account-lifecycle", account: "avery.agent", action }] });
    const done = await execute(lab, await approve(lab, planned.task), password);
    assert.equal(done.receipts.length, 1); assert.equal(done.receipts[0]!.resourceId, actorId);
    const account = lab.service.productIdentity!.accountView(actorId);
    assert.equal(account.authorizationRevision, ++revision); return account;
  };
  await lifecycle("reset");
  assert.equal((await first.session()).status, 401); assert.equal((await second.session()).status, 401);
  assert.equal((await first.login("avery.agent", password)).status, 200);
  assert.equal((await lifecycle("disable")).enabled, false); assert.equal((await first.session()).status, 401);
  assert.equal((await lifecycle("enable")).enabled, true); assert.equal((await first.session()).status, 401);
  assert.equal((await first.login("avery.agent", password)).status, 200);
  await lifecycle("revoke"); assert.equal((await first.session()).status, 401);
  const member = lab.service.store.get<{ revoked: number }>("SELECT revoked FROM tenant_memberships WHERE tenant_id=? AND actor_id=?", scope.tenantId, actorId)!;
  const grant = lab.service.store.get<{ revoked: number }>("SELECT revoked FROM workspace_grants WHERE workspace_id=? AND actor_id=?", scope.workspaceId, actorId)!;
  assert.equal(member.revoked, 0); assert.equal(grant.revoked, 0);
  const audit = (await lab.client.request(`${adminRoot}/accounts/audit`)).body.entries.filter((entry: { subjectActorId: string }) => entry.subjectActorId === actorId);
  assert.deepEqual(audit.map((entry: { action: string }) => entry.action), ["account.revoked", "account.enabled", "account.disabled", "account.reset", "account.created"]);
  assert.ok(audit.every((entry: { source: string; actorId: string }) => entry.source === "agent" && entry.actorId === created.agentActorId));
  assert.equal(JSON.stringify(audit).includes(password), false); assert.equal(JSON.stringify(lab.model.requests).includes(password), false);
});

test("withdraw and restore of native scope during password preparation invalidates compound execution", async t => {
  const lab = await administrationLab(t), scope = await configure(lab);
  const approved = await approve(lab, (await plan(lab, onboardingGoal, onboarding)).task);
  const identity = lab.service.productIdentity!, prepare = identity.preparePassword.bind(identity);
  let reached!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
  identity.preparePassword = async input => { const hash = await prepare(input); reached(); await held; return hash; };
  const pending = lab.client.request(`${adminRoot}/agent-tasks/${approved.id}/execute`, { expectedRevision: approved.revision, planDigest: approved.planDigest, secrets: [{ stepId: approved.steps[0]!.id, password: "Synthetic-Avery-agent-password-2026" }] }, { headers: lab.headers });
  try {
    await entered;
    lab.service.store.run("UPDATE tenant_memberships SET revoked=1 WHERE tenant_id=? AND actor_id=?", scope.tenantId, lab.actorId);
    lab.service.store.run("UPDATE tenant_memberships SET revoked=0 WHERE tenant_id=? AND actor_id=?", scope.tenantId, lab.actorId);
  } finally { release(); }
  assert.equal((await pending).status, 403);
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='avery.agent'"), undefined);
  const current = await lab.client.request(`${adminRoot}/agent-tasks/${approved.id}`); assert.equal(current.body.receipts.length, 0); assert.equal(current.body.status, "blocked");
});

test("stop after credential preparation fences the pending local commit", async t => {
  const lab = await administrationLab(t); await configure(lab);
  const approved = await approve(lab, (await plan(lab, onboardingGoal, onboarding)).task);
  const identity = lab.service.productIdentity!, prepare = identity.preparePassword.bind(identity);
  let reached!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
  identity.preparePassword = async input => { const hash = await prepare(input); reached(); await held; return hash; };
  const pending = lab.client.request(`${adminRoot}/agent-tasks/${approved.id}/execute`, { expectedRevision: approved.revision, planDigest: approved.planDigest, secrets: [{ stepId: approved.steps[0]!.id, password: "Synthetic-Avery-agent-password-2026" }] }, { headers: lab.headers });
  try {
    await entered;
    const current = await lab.client.request(`${adminRoot}/agent-tasks/${approved.id}`);
    const stopped = await lab.client.request(`${adminRoot}/agent-tasks/${approved.id}/stop`, { requestId: randomUUID(), expectedRevision: current.body.revision }, { headers: lab.headers });
    assert.equal(stopped.status, 200, JSON.stringify(stopped.body)); assert.equal(stopped.body.status, "stopped");
  } finally { release(); }
  assert.equal((await pending).status, 403);
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='avery.agent'"), undefined);
});

test("an eight-action compound plan reaches compiled completion with eight distinct shared originals", async t => {
  const lab = await administrationLab(t), names = Array.from({ length: 8 }, (_, index) => `Synthetic Eight Air ${index + 1}`);
  const planned = await plan(lab, `Create these eight tenants: ${names.join(", ")}.`, { intents: names.map(name => ({ kind: "create-tenant", name })) });
  assert.equal(planned.task.steps.length, 8);
  const done = await execute(lab, await approve(lab, planned.task));
  assert.equal(done.status, "completed"); assert.equal(done.receipts.length, 8);
  assert.equal(new Set(done.receipts.map(receipt => receipt.resourceId)).size, 8);
  const originals = lab.service.store.all<{ record: string }>("SELECT record FROM agent_actions").map(row => JSON.parse(row.record));
  assert.equal(originals.length, 8); assert.ok(originals.every(original => original.state === "committed" && original.receipt));
  assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM tenants WHERE name LIKE 'Synthetic Eight Air %'")!.count, 8);
});

test("partial compound Pause and Resume require a fresh remaining-plan approval and only the pending password", async t => {
  const lab = await administrationLab(t);
  const firstPassword = "Synthetic-partial-first-password-2026", secondPassword = "Synthetic-partial-second-password-2026";
  const planned = await plan(lab, "Create Avery Partial with username avery.partial and work email avery.partial@example.invalid, and Blake Partial with username blake.partial and work email blake.partial@example.invalid.", {
    intents: [
      { kind: "onboard", name: "Avery Partial", username: "avery.partial", email: "avery.partial@example.invalid" },
      { kind: "onboard", name: "Blake Partial", username: "blake.partial", email: "blake.partial@example.invalid" },
    ],
  });
  assert.equal(planned.task.steps.length, 2);
  const approved = await approve(lab, planned.task);
  const listed = await lab.client.request(`${taskRoot}/agent-tasks?target=${agentTargetQuery({ kind: "platform" })}`);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const original = agentTaskViewSchema.parse(listed.body.tasks.find((task: { recipeInput: { workflowId?: string } }) => task.recipeInput.workflowId === approved.id));
  const originalPlan = original.plans.find(plan => plan.state === "approved")!;
  const oldSecondProposal = original.proposals.find(proposal => proposal.stepId === approved.steps[1]!.id)!;
  const identity = lab.service.productIdentity!, prepare = identity.preparePassword.bind(identity), preparedPasswords: string[] = [];
  let reached!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
  identity.preparePassword = async password => {
    assert.ok(typeof password === "string");
    preparedPasswords.push(password); const hash = await prepare(password);
    if (preparedPasswords.length === 2) { reached(); await held; }
    return hash;
  };
  const oldExecute = { expectedRevision: approved.revision, planDigest: approved.planDigest,
    secrets: [{ stepId: approved.steps[0]!.id, password: firstPassword }, { stepId: approved.steps[1]!.id, password: secondPassword }] };
  const pending = lab.client.request(`${adminRoot}/agent-tasks/${approved.id}/execute`, oldExecute, { headers: lab.headers });
  let firstOriginal: AgentTaskAction | undefined;
  try {
    await entered;
    const preparing = await taskRead(lab.client, original.taskId);
    assert.equal(preparing.actions.length, 1); firstOriginal = preparing.actions[0]!;
    assert.equal(firstOriginal.state, "committed");
    assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM product_auth_user WHERE username='avery.partial'")!.count, 1);
    assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='blake.partial'"), undefined);
    const paused = await taskMutation(lab.client, `/agent-tasks/${original.taskId}/control`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: preparing.revision, action: "pause" });
    assert.equal(paused.status, 200, JSON.stringify(paused.body)); assert.equal(paused.body.status, "suspended");
  } finally { release(); }
  assert.equal((await pending).status, 403);
  const paused = await taskRead(lab.client, original.taskId);
  assert.equal(paused.status, "suspended"); assert.equal(paused.actions.length, 0, "Pause redacts protected originals from the current public view.");
  const resumed = await taskMutation(lab.client, `/agent-tasks/${original.taskId}/control`, { contractVersion: 1, requestId: randomUUID(), expectedRevision: paused.revision, action: "resume" });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  const renewed = await awaitTask(lab.client, original.taskId, task => task.status === "waiting_approval");
  assert.equal(renewed.actions.length, 1); assert.deepEqual(renewed.actions[0], firstOriginal);
  assert.notEqual(renewed.mandate.id, original.mandate.id);
  const remainingPlan = renewed.plans.find(plan => plan.state === "prepared" && plan.mandateId === renewed.mandate.id)!;
  assert.equal(remainingPlan.proposalIds.length, 1);
  const remaining = renewed.proposals.find(proposal => proposal.id === remainingPlan.proposalIds[0])!;
  assert.equal(remaining.stepId, approved.steps[1]!.id); assert.equal(remaining.planOrdinal, 1);
  const stale = await lab.client.request(`${adminRoot}/agent-tasks/${approved.id}/execute`, oldExecute, { headers: lab.headers });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  const current = await lab.client.request(`${adminRoot}/agent-tasks/${approved.id}`);
  assert.equal(current.status, 200, JSON.stringify(current.body)); assert.equal(current.body.status, "awaiting-approval");
  const fresh = await approve(lab, current.body);
  assert.equal(fresh.receipts.length, 1); assert.equal(fresh.status, "needs-secret");
  const currentExecution = await taskRead(lab.client, original.taskId);
  const wrongPlan = await taskMutation(lab.client, `/agent-tasks/${original.taskId}/execute`, {
    contractVersion: 1, requestId: randomUUID(), expectedRevision: currentExecution.revision, generation: currentExecution.generation,
    mandateId: currentExecution.mandate.id, mandateRevision: currentExecution.mandate.revision, planDigest: originalPlan.digest, inputs: [],
  });
  assert.equal(wrongPlan.status, 409, JSON.stringify(wrongPlan.body));
  const oldSecret = await taskMutation(lab.client, `/agent-tasks/${original.taskId}/execute`, {
    contractVersion: 1, requestId: randomUUID(), expectedRevision: currentExecution.revision, generation: currentExecution.generation,
    mandateId: currentExecution.mandate.id, mandateRevision: currentExecution.mandate.revision, planDigest: remainingPlan.digest,
    inputs: [{ proposalId: oldSecondProposal.id, proposalDigest: oldSecondProposal.digest, inputTypeId: "administration.password", inputVersion: 1, payload: { password: secondPassword } }],
  });
  assert.equal(oldSecret.status, 409, JSON.stringify(oldSecret.body));
  assert.deepEqual(preparedPasswords, [firstPassword, secondPassword], "Rejected stale submissions never reach password preparation.");
  const done = await lab.client.request(`${adminRoot}/agent-tasks/${approved.id}/execute`, { expectedRevision: fresh.revision, planDigest: fresh.planDigest,
    secrets: [{ stepId: fresh.steps[1]!.id, password: secondPassword }] }, { headers: lab.headers });
  assert.equal(done.status, 200, JSON.stringify(done.body)); assert.equal(done.body.status, "completed"); assert.equal(done.body.receipts.length, 2);
  assert.deepEqual(preparedPasswords, [firstPassword, secondPassword, secondPassword]);
  const completed = await taskRead(lab.client, original.taskId);
  assert.equal(completed.actions.length, 2); assert.deepEqual(completed.actions[0], firstOriginal);
  assert.equal(new Set(completed.actions.map(action => action.operationId)).size, 2);
  for (const username of ["avery.partial", "blake.partial"])
    assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM product_auth_user WHERE username=?", username)!.count, 1);
  const saved = ["administration_workflows", "administration_plan_requests", "agent_tasks", "agent_proposals", "agent_plans", "agent_decisions", "agent_actions", "agent_activity", "agent_requests"]
    .map(table => lab.service.store.all(`SELECT * FROM ${table}`));
  for (const password of [firstPassword, secondPassword]) {
    assert.equal(JSON.stringify(saved).includes(password), false); assert.equal(JSON.stringify(lab.model.requests).includes(password), false);
    assert.equal(JSON.stringify(done.body).includes(password), false);
  }
});
