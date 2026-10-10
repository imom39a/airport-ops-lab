import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { administrationTaskSchema, agentInstallationSchema, type AdministrationModelProposal, type AdministrationTask, type AgentAuthorityTarget } from "@airline/contracts";
import { administrationLab, adminRoot, adminConstraints } from "../support/administration-agent-fixture.js";
import { ProductClient } from "../support/product-identity.js";
import { ADMINISTRATION_PERMISSIONS } from "../../apps/service/src/agents/administration-profile.js";

type Lab = Awaited<ReturnType<typeof administrationLab>>;
async function create(lab: Lab, goal: string, proposal: AdministrationModelProposal, client = lab.client, installationId = lab.installationId) {
  lab.model.enqueue(proposal); const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const result = await client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId, goal }, { headers });
  assert.equal(result.status, 201, JSON.stringify(result.body)); return administrationTaskSchema.parse(result.body);
}
async function approved(lab: Lab, task: AdministrationTask, client = lab.client) {
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const result = await client.request(`${adminRoot}/agent-tasks/${task.id}/approve`, { requestId: randomUUID(), expectedRevision: task.revision, planDigest: task.planDigest }, { headers });
  assert.equal(result.status, 200, JSON.stringify(result.body)); return administrationTaskSchema.parse(result.body);
}
const password = "Synthetic-authority-account-password-2026";
async function execute(lab: Lab, task: AdministrationTask, client = lab.client) {
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const result = await client.request(`${adminRoot}/agent-tasks/${task.id}/execute`, { expectedRevision: task.revision, planDigest: task.planDigest,
    secrets: task.steps.filter(step => step.needsSecret).map(step => ({ stepId: step.id, password })) }, { headers });
  assert.equal(result.status, 200, JSON.stringify(result.body)); return administrationTaskSchema.parse(result.body);
}
async function onboard(lab: Lab, name: string, username: string, tenant?: string, role?: "tenant-admin") {
  const email = `${username}@example.invalid`;
  const intents: AdministrationModelProposal["intents"] = [{ kind: "onboard", name, username, email, ...(tenant ? { tenant } : {}) }];
  if (tenant && role) intents.push({ kind: "assign-membership", tenant, account: username, role });
  const task = await create(lab, `Create ${name} with username ${username} and work email ${email}.${tenant ? ` Add ${username} to ${tenant}${role ? ` as ${role}` : ""}.` : ""}`, { intents });
  return execute(lab, await approved(lab, task));
}
async function setupOwnInstallation(lab: Lab, client: ProductClient, actorId: string, authorityTarget: AgentAuthorityTarget) {
  lab.service.agentAuthorization!.bootstrapSetupGrant(actorId, { authorityTarget, profileIds: ["administration.v1"], delegablePermissions: ADMINISTRATION_PERMISSIONS, domainConstraints: adminConstraints, expectedRevision: 0 });
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const mutate = (path: string, input: Record<string, unknown>, method = "POST") => client.request(`/api/v1/app${path}`, { contractVersion: 1, requestId: randomUUID(), ...input }, { method, headers });
  const created = await mutate("/agent-installations", { authorityTarget, profileId: "administration.v1", profileVersion: 1 });
  assert.equal(created.status, 201, JSON.stringify(created.body)); const installation = agentInstallationSchema.parse(created.body);
  assert.equal((await mutate(`/agent-installations/${installation.id}`, { expectedRevision: installation.revision, enabled: true }, "PATCH")).status, 200);
  assert.equal((await mutate(`/agent-installations/${installation.id}/grants/${actorId}`, { expectedRevision: 0, permissions: ADMINISTRATION_PERMISSIONS, domainConstraints: adminConstraints }, "PUT")).status, 200);
  return installation.id;
}

test("the model boundary rejects credential-bearing goals and unavailable responses without configuration effects", async t => {
  const lab = await administrationLab(t);
  const createRequest = (goal: string) => lab.client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId: lab.installationId, goal }, { headers: lab.headers });
  for (const goal of ["Create employee. Password is Synthetic-do-not-send-2026", "Create employee. password: Synthetic-do-not-send-2026", "Create employee with password to Synthetic-do-not-send-2026", "Create employee with sk-or-SyntheticDoNotSend2026"]) {
    assert.equal((await createRequest(goal)).status, 400);
  }
  assert.equal(lab.model.requests.length, 0);
  assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM administration_workflows")!.count, 0);
  const missing = await createRequest("Create tenant Unavailable Air."); assert.equal(missing.status, 503);
  assert.equal(lab.service.store.get("SELECT 1 FROM tenants WHERE name='Unavailable Air'"), undefined);
  assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM agent_actions")!.count, 0);
});

test("labelled credential values never reach model requests or durable task admission", async t => {
  const lab = await administrationLab(t);
  const admissions: { goal: string; status: number; code: string | undefined }[] = [];
  for (const goal of [
    "Create tenant Review Air. Use password Synthetic-review-password-2026.",
    'Create tenant Review Air. Use password "Synthetic-review-password-2026".',
    "Create tenant Review Air. Use passphrase Synthetic review password 2026.",
    "Create tenant Review Air. Use secret Synthetic-review-secret-2026.",
    "Create tenant Review Air. Use token Synthetic-review-token-2026.",
    "Create tenant Review Air. Use API key Synthetic-review-api-key-2026.",
    "Reset password for review.employee to Synthetic-review-password-2026.",
    'Create tenant Review Air using {"password":"Synthetic-review-json-password-2026"}.',
    String.raw`Create tenant Review Air using {"pass\u0077ord":"Synthetic-review-escaped-password-2026"}.`,
    "Reset password for station.reader (password Synthetic-review-parenthetical-password-2026).",
    "Create tenant Review Air. Use Synthetic-review-reverse-password-2026 as the password.",
    "Create tenant Review Air. Use Synthetic-review-new-password-2026 as the new password.",
    "Create tenant Review Air. Use Synthetic-review-possessive-2026 as Avery's password.",
    "Create tenant Review Air. Use Synthetic-review-temporary-2026 as a temporary login password.",
    "Create tenant Review Air. Use Synthetic-review-her-password-2026 for her new password.",
    "Create tenant Review Air. Synthetic-review-their-password-2026 is their password.",
    "Create tenant Review Air. Use Synthetic-review-reset-password-2026 as the reset password.",
    "Create tenant Review Air. Use “password”: “Synthetic-review-curly-double-2026”.",
    "Create tenant Review Air. Use ‘password’ = ‘Synthetic-review-curly-single-2026’.",
    String.raw`Create tenant Review Air. Use {\"password\":\"Synthetic-review-escaped-quotes-2026\"}.`,
    "Create tenant Review Air. Use Synthetic-review-new-api-key-2026 as my new API key.",
    "Create tenant Review Air. Use Synthetic-review-initial-passphrase-2026 for their initial passphrase.",
    "Create tenant Review Air. **Password**: Synthetic-review-markdown-label-2026",
    'Create tenant Review Air using {"initialPassword":"Synthetic-review-compound-json-key-2026"}.',
    String.raw`Create tenant Review Air using {\"password\":\"Synthetic-review-escaped-json-quotes-2026\"}.`,
    "Create tenant Review Air. Authorization: Bearer Synthetic-review-authorization-bearer-2026",
    "Create tenant Review Air. OPENROUTER_API_KEY=Synthetic-review-namespaced-env-key-2026",
    'Create tenant Review Air using {"access_token":"Synthetic-review-snake-token-key-2026"}.',
  ]) {
    lab.model.enqueue({ intents: [{ kind: "create-tenant", name: "Review Air" }] });
    const response = await lab.client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId: lab.installationId, goal }, { headers: lab.headers });
    admissions.push({ goal, status: response.status, code: response.body.error?.code });
    // An admitted negative must not hide later guard failures behind the active
    // task limit. Stop through the same public boundary before probing again.
    if (response.status === 201) assert.equal((await lab.client.request(`${adminRoot}/agent-tasks/${response.body.id}/stop`, { requestId: randomUUID(), expectedRevision: response.body.revision }, { headers: lab.headers })).status, 200);
  }
  assert.deepEqual(admissions, admissions.map(admission => ({ ...admission, status: 400, code: "ADMIN_SECURE_INPUT_REQUIRED" })));
  assert.equal(lab.model.requests.length, 0);
  for (const table of ["administration_workflows", "administration_plan_requests", "agent_actions"])
    assert.equal(lab.service.store.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)!.count, 0);
  assert.equal(lab.service.store.get("SELECT 1 FROM tenants WHERE name='Review Air'"), undefined);
});

test("a password reset accepts the canonical unquoted full display name and commits through secure input", async t => {
  const lab = await administrationLab(t);
  const missingEmail = await create(lab, "Create Full Name Employee with username password.reader.", { intents: [{ kind: "onboard", name: "Full Name Employee", username: "password.reader" }] });
  assert.equal(missingEmail.status, "needs-input");
  const answered = await lab.client.request(`${adminRoot}/agent-tasks/${missingEmail.id}/answer`, { requestId: randomUUID(), expectedRevision: missingEmail.revision, questionId: missingEmail.question!.id, answer: "token@example.invalid" }, { headers: lab.headers });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  const created = await execute(lab, await approved(lab, administrationTaskSchema.parse(answered.body)));
  assert.equal(lab.service.productIdentity!.accountView(created.receipts[0]!.resourceId!).email, "token@example.invalid");
  assert.equal(lab.service.productIdentity!.accountView(created.receipts[0]!.resourceId!).username, "password.reader");
  const reset = await create(lab, "Reset password for Full Name Employee.", { intents: [{ kind: "account-lifecycle", account: "Full Name Employee", action: "reset" }] });
  assert.equal(reset.status, "awaiting-approval");
  assert.equal(reset.steps[0]!.operation.tool, "admin.account.lifecycle");
  assert.equal(reset.steps[0]!.needsSecret, true);
  const done = await execute(lab, await approved(lab, reset));
  assert.equal(done.receipts[0]!.resourceId, created.receipts[0]!.resourceId);
  assert.equal(lab.service.productIdentity!.accountView(created.receipts[0]!.resourceId!).authorizationRevision, 2);
  assert.equal(JSON.stringify(lab.model.requests).includes(password), false);
});

test("credential-bearing answers cannot enter durable planning", async t => {
  const lab = await administrationLab(t);
  const question = await create(lab, "Create an employee with username answer.employee and work email answer.employee@example.invalid.", { intents: [{ kind: "onboard", username: "answer.employee", email: "answer.employee@example.invalid" }] });
  assert.equal(question.status, "needs-input");
  const answerMarker = "Synthetic-review-answer-value-2026";
  const answer = await lab.client.request(`${adminRoot}/agent-tasks/${question.id}/answer`, { requestId: randomUUID(), expectedRevision: question.revision, questionId: question.question!.id, answer: `Use ${answerMarker} as the new password.` }, { headers: lab.headers });
  assert.equal(answer.status, 400, JSON.stringify(answer.body));
  assert.equal(answer.body.error.code, "ADMIN_SECURE_INPUT_REQUIRED");
  assert.equal((await lab.client.request(`${adminRoot}/agent-tasks/${question.id}`)).body.revision, question.revision);
  assert.equal(lab.model.requests.length, 1);
  assert.equal(JSON.stringify(lab.model.requests).includes(answerMarker), false);
  for (const table of ["administration_workflows", "administration_plan_requests", "agent_actions"])
    assert.equal(JSON.stringify(lab.service.store.all(`SELECT * FROM ${table}`)).includes(answerMarker), false);
  assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM agent_actions")!.count, 0);
});

test("credential-bearing typed model strings cannot enter durable planning", async t => {
  const lab = await administrationLab(t);
  const modelMarker = "Synthetic-review-model-value-2026";
  lab.model.enqueue({ intents: [{ kind: "create-tenant", name: `“password”: “${modelMarker}”` }] });
  const proposed = await lab.client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId: lab.installationId, goal: "Create tenant Model Review Air." }, { headers: lab.headers });
  assert.equal(proposed.status, 503, JSON.stringify(proposed.body));
  assert.equal(proposed.body.error.code, "ADMIN_MODEL_INVALID");
  for (const table of ["administration_workflows", "administration_plan_requests", "agent_actions"])
    assert.equal(JSON.stringify(lab.service.store.all(`SELECT * FROM ${table}`)).includes(modelMarker), false);
  assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM agent_actions")!.count, 0);
  assert.equal(lab.service.store.get("SELECT 1 FROM tenants WHERE name='Model Review Air'"), undefined);
});

test("tenant AI authority discovers only native members and cannot manage global accounts or another tenant", async t => {
  const lab = await administrationLab(t);
  const tenants = await execute(lab, await approved(lab, await create(lab, "Create tenant Scoped Air and tenant Private Air.", { intents: [{ kind: "create-tenant", name: "Scoped Air" }, { kind: "create-tenant", name: "Private Air" }] })));
  const own = await onboard(lab, "Scoped Administrator", "scoped.admin", "Scoped Air", "tenant-admin");
  const privateAccount = await onboard(lab, "Private Employee", "private.employee", "Private Air");
  const actorId = own.receipts[0]!.resourceId!, client = new ProductClient(lab.base); assert.equal((await client.login("scoped.admin", password)).status, 200);
  const installationId = await setupOwnInstallation(lab, client, actorId, { kind: "tenant", tenantId: tenants.receipts[0]!.resourceId! });
  const discovery = await create(lab, "Discover current named employees.", { intents: [{ kind: "discover" }] }, client, installationId);
  assert.equal(discovery.status, "completed"); assert.ok(discovery.discovery.some(account => account.actorId === actorId));
  assert.equal(discovery.discovery.some(account => account.actorId === privateAccount.receipts[0]!.resourceId), false);
  const outOfScope = await create(lab, "Create Demo workspace Private practice in Private Air for LAB at JFK.", { intents: [{ kind: "create-workspace", tenant: "Private Air", name: "Private practice", mode: "demo", airlines: ["LAB"], stations: ["JFK"] }] }, client, installationId);
  assert.equal(outOfScope.status, "needs-input"); assert.equal(outOfScope.steps.length, 0);
  assert.ok(outOfScope.question?.choices.every(choice => choice.value === tenants.receipts[0]!.resourceId));
  const hidden = await create(lab, "Find employee private.employee.", { intents: [{ kind: "discover", query: "private.employee" }] }, client, installationId);
  assert.deepEqual(hidden.discovery, []);
  const privateSubject = await create(lab, "Withdraw private.employee from Scoped Air.", { intents: [{ kind: "withdraw-membership", tenant: "Scoped Air", account: privateAccount.receipts[0]!.resourceId! }] }, client, installationId);
  assert.equal(privateSubject.status, "needs-input"); assert.equal(JSON.stringify(privateSubject.question).includes("Private Employee"), false);
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  lab.model.enqueue({ intents: [{ kind: "onboard", name: "Forbidden Employee", username: "forbidden.employee", email: "forbidden.employee@example.invalid" }] });
  const account = await client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId, goal: "Create Forbidden Employee with username forbidden.employee and work email forbidden.employee@example.invalid." }, { headers });
  assert.equal(account.status, 403, JSON.stringify(account.body)); assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='forbidden.employee'"), undefined);
  assert.equal((await client.request(`${adminRoot}/agent-tasks/${tenants.id}`)).status, 403);
});

test("a workspace Administration installation delegates only its native subjects, scope and capabilities", async t => {
  const lab = await administrationLab(t);
  const scopes = await execute(lab, await approved(lab, await create(lab, "Create tenant Scoped Air with Demo workspace Scoped practice for LAB and ALT at JFK and BOS. Create tenant Private Air with Demo workspace Private practice for LAB at JFK.", { intents: [
    { kind: "create-tenant", name: "Scoped Air" },
    { kind: "create-workspace", tenant: "Scoped Air", name: "Scoped practice", mode: "demo", airlines: ["LAB", "ALT"], stations: ["JFK", "BOS"] },
    { kind: "create-tenant", name: "Private Air" },
    { kind: "create-workspace", tenant: "Private Air", name: "Private practice", mode: "demo", airlines: ["LAB"], stations: ["JFK"] },
  ] })));
  const tenantId = scopes.receipts[0]!.resourceId!, workspaceId = scopes.receipts[1]!.resourceId!;
  const administrator = await onboard(lab, "Workspace Administrator", "workspace.admin", "Scoped Air");
  const employee = await onboard(lab, "Workspace Employee", "workspace.employee", "Scoped Air");
  const privateEmployee = await onboard(lab, "Private Workspace Employee", "private.workspace", "Private Air");
  const administratorId = administrator.receipts[0]!.resourceId!, employeeId = employee.receipts[0]!.resourceId!;
  const nativeGrants = await execute(lab, await approved(lab, await create(lab, "Give workspace.admin administrator access and workspace.employee observer access in Scoped practice, each for LAB at JFK with flight.read only. Give private.workspace observer access in Private practice for LAB at JFK with flight.read only.", { intents: [
    { kind: "assign-grant", workspace: "Scoped practice", account: "workspace.admin", role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] },
    { kind: "assign-grant", workspace: "Scoped practice", account: "workspace.employee", role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] },
    { kind: "assign-grant", workspace: "Private practice", account: "private.workspace", role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] },
  ] })));
  assert.equal(nativeGrants.receipts.length, 3);
  const client = new ProductClient(lab.base); assert.equal((await client.login("workspace.admin", password)).status, 200);
  const installationId = await setupOwnInstallation(lab, client, administratorId, { kind: "workspace", tenantId, workspaceId });
  const discovery = await create(lab, "Discover employees in my workspace.", { intents: [{ kind: "discover" }] }, client, installationId);
  assert.deepEqual(new Set(discovery.discovery.map(account => account.actorId)), new Set([administratorId, employeeId]));
  const assigned = await create(lab, "Give workspace.employee airport-agent access in Scoped practice for LAB at JFK with flight.read only.", { intents: [
    { kind: "assign-grant", workspace: "Scoped practice", account: "workspace.employee", role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] },
  ] }, client, installationId);
  const done = await execute(lab, await approved(lab, assigned, client), client);
  assert.equal(done.receipts.length, 1); assert.equal(done.receipts[0]!.delegatorActorId, administratorId);
  assert.notEqual(done.receipts[0]!.agentActorId, administratorId);
  const actualGrant = () => lab.service.store.get("SELECT role,airlines,stations,capabilities,version,revoked FROM workspace_grants WHERE workspace_id=? AND actor_id=?", workspaceId, employeeId)!;
  const expected = actualGrant(); assert.deepEqual({ ...expected }, { role: "airport-agent", airlines: '["LAB"]', stations: '["JFK"]', capabilities: '["flight.read"]', version: 2, revoked: 0 });
  const headers = { "X-CSRF-Token": (await client.session()).body.csrfToken };
  const stopDeniedPlan = async () => {
    const listed = await client.request(`${adminRoot}/agent-tasks`); assert.equal(listed.status, 200);
    for (const task of listed.body.tasks.map((value: unknown) => administrationTaskSchema.parse(value))) {
      if (["completed", "blocked", "stopped"].includes(task.status)) continue;
      assert.equal((await client.request(`${adminRoot}/agent-tasks/${task.id}/stop`, { requestId: randomUUID(), expectedRevision: task.revision }, { headers })).status, 200);
    }
  };
  for (const grant of [
    { airlines: ["ALT"], stations: ["JFK"], capabilities: ["flight.read"] },
    { airlines: ["LAB"], stations: ["BOS"], capabilities: ["flight.read"] },
    { airlines: ["LAB"], stations: ["JFK"], capabilities: ["passenger.read"] },
  ]) {
    lab.model.enqueue({ intents: [{ kind: "assign-grant", workspace: "Scoped practice", account: "workspace.employee", role: "airport-agent", ...grant }] });
    const denied = await client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId, goal: `Give workspace.employee airport-agent access in Scoped practice for ${grant.airlines[0]} at ${grant.stations[0]} with ${grant.capabilities[0]} only.` }, { headers });
    assert.equal(denied.status, 403, JSON.stringify(denied.body)); assert.deepEqual(actualGrant(), expected); await stopDeniedPlan();
  }
  for (const intent of [
    { kind: "onboard" as const, name: "Forbidden Workspace Account", username: "forbidden.workspace", email: "forbidden.workspace@example.invalid" },
    { kind: "account-lifecycle" as const, account: "workspace.employee", action: "revoke" as const },
    { kind: "assign-membership" as const, account: "workspace.employee", tenant: "Scoped Air", role: "tenant-admin" as const },
  ]) {
    lab.model.enqueue({ intents: [intent] });
    const denied = await client.request(`${adminRoot}/agent-tasks`, { requestId: randomUUID(), installationId,
      goal: intent.kind === "onboard" ? "Create Forbidden Workspace Account with username forbidden.workspace and work email forbidden.workspace@example.invalid." : intent.kind === "account-lifecycle" ? "Revoke all device sessions for workspace.employee." : "Make workspace.employee a tenant-admin in Scoped Air." }, { headers });
    if (intent.kind === "assign-membership") {
      assert.equal(denied.status, 201, JSON.stringify(denied.body));
      const missing = administrationTaskSchema.parse(denied.body);
      assert.equal(missing.status, "needs-input"); assert.deepEqual(missing.steps, []); assert.deepEqual(missing.question?.choices, []);
    } else assert.equal(denied.status, 403, JSON.stringify(denied.body));
    assert.deepEqual(actualGrant(), expected); await stopDeniedPlan();
  }
  const privateGoal = await create(lab, "Give private.workspace observer access in Private practice.", { intents: [{ kind: "assign-grant", workspace: "Private practice", account: "private.workspace", role: "observer" }] }, client, installationId);
  assert.equal(privateGoal.status, "needs-input");
  assert.equal(JSON.stringify(privateGoal.question).includes("Private Workspace Employee"), false);
  assert.ok(privateGoal.question?.choices.every(choice => choice.value !== privateEmployee.receipts[0]!.resourceId));
  assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='forbidden.workspace'"), undefined);
  assert.equal(lab.service.productIdentity!.accountView(employeeId).authorizationRevision, 1);
  assert.equal(lab.service.store.get<{ role: string }>("SELECT role FROM tenant_memberships WHERE tenant_id=? AND actor_id=?", tenantId, employeeId)!.role, "member");
});

test("a target account revision changed by a second approved agent action defeats a held reset", async t => {
  const lab = await administrationLab(t); const created = await onboard(lab, "Revision Employee", "revision.employee");
  const reset = await approved(lab, await create(lab, "Reset the password for revision.employee.", { intents: [{ kind: "account-lifecycle", account: "revision.employee", action: "reset" }] }));
  const disable = await approved(lab, await create(lab, "Disable account revision.employee.", { intents: [{ kind: "account-lifecycle", account: "revision.employee", action: "disable" }] }));
  const identity = lab.service.productIdentity!, prepare = identity.preparePassword.bind(identity);
  let reached!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
  identity.preparePassword = async value => { const hash = await prepare(value); reached(); await wait; return hash; };
  const pending = lab.client.request(`${adminRoot}/agent-tasks/${reset.id}/execute`, { expectedRevision: reset.revision, planDigest: reset.planDigest, secrets: [{ stepId: reset.steps[0]!.id, password: "Synthetic-stale-reset-password-2026" }] }, { headers: lab.headers });
  try { await entered; assert.equal((await execute(lab, disable)).status, "completed"); } finally { release(); }
  assert.equal((await pending).status, 403);
  const account = identity.accountView(created.receipts[0]!.resourceId!); assert.equal(account.enabled, false); assert.equal(account.authorizationRevision, 2);
  const audit = identity.accountHistory().entries.filter(entry => entry.subjectActorId === account.actorId);
  assert.deepEqual(audit.map(entry => entry.action), ["account.disabled", "account.created"]);
});

test("module withdrawal during actual credential preparation prevents effects and hides saved work", async t => {
  const lab = await administrationLab(t), task = await approved(lab, await create(lab, "Create Module Employee with username module.employee and work email module.employee@example.invalid.", { intents: [{ kind: "onboard", name: "Module Employee", username: "module.employee", email: "module.employee@example.invalid" }] }));
  const identity = lab.service.productIdentity!, prepare = identity.preparePassword.bind(identity);
  let reached!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
  identity.preparePassword = async value => { const hash = await prepare(value); reached(); await wait; return hash; };
  const pending = lab.client.request(`${adminRoot}/agent-tasks/${task.id}/execute`, { expectedRevision: task.revision, planDigest: task.planDigest, secrets: [{ stepId: task.steps[0]!.id, password }] }, { headers: lab.headers });
  try { await entered; await writeFile(lab.configurationPath, JSON.stringify({ workspaceAdmin: { enabled: false, available: true } })); } finally { release(); }
  assert.equal((await pending).status, 403); assert.equal(lab.service.store.get("SELECT 1 FROM product_auth_user WHERE username='module.employee'"), undefined);
  const protectedView = await lab.client.request(`${adminRoot}/agent-tasks/${task.id}`); assert.ok([403, 404].includes(protectedView.status));
  assert.equal(JSON.stringify(protectedView.body).includes("Module Employee"), false);
});

test("scoped agent discovery and exact account management search beyond the first directory page", async t => {
  const lab = await administrationLab(t), identity = lab.service.productIdentity!, hash = await identity.preparePassword(password);
  // Trusted fixture setup uses real canonical accounts. The proof itself enters
  // only through the public agent boundary and reads the canonical directory.
  for (let index = 0; index < 102; index++) identity.commitAgentAccount({ name: `Synthetic Inventory Employee ${index}`, username: `inventory.${String(index).padStart(3, "0")}`, email: `inventory.${index}@example.invalid` }, hash, lab.actorId);
  const username = "inventory.101";
  assert.equal(identity.accounts({ q: "", offset: 0 }).accounts.some(account => account.username === username), false);
  const discovery = await create(lab, `Find employee ${username}.`, { intents: [{ kind: "discover", query: username }] });
  assert.deepEqual(discovery.discovery.map(account => account.username), [username]);
  const task = await create(lab, `Revoke device sessions for ${username}.`, { intents: [{ kind: "account-lifecycle", account: username, action: "revoke" }] });
  assert.equal(task.status, "awaiting-approval");
  const done = await execute(lab, await approved(lab, task)); assert.equal(done.receipts.length, 1);
  assert.equal(identity.accounts({ q: username, offset: 0 }).accounts[0]!.authorizationRevision, 2);
});


test("long work email replies remain valid canonical identities and exact lifecycle subjects", async t => {
  const lab = await administrationLab(t), username = "long.email", name = "Long Email Employee";
  const email = `${"a".repeat(60)}@${["b".repeat(60), "c".repeat(60), "d".repeat(60), "invalid"].join(".")}`;
  const task = await create(lab, `Create ${name} with username ${username}.`, { intents: [{ kind: "onboard", name, username }] });
  assert.equal(task.status, "needs-input");
  const reply = await lab.client.request(`${adminRoot}/agent-tasks/${task.id}/answer`, { requestId: randomUUID(), expectedRevision: task.revision, questionId: task.question!.id, answer: email }, { headers: lab.headers });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const done = await execute(lab, await approved(lab, administrationTaskSchema.parse(reply.body)));
  assert.equal(lab.service.productIdentity!.accountView(done.receipts[0]!.resourceId!).email, email);
  const lifecycle = await create(lab, `Revoke device sessions for ${email}.`, { intents: [{ kind: "account-lifecycle", account: email, action: "revoke" }] });
  assert.equal(lifecycle.status, "awaiting-approval");
  const revoked = await execute(lab, await approved(lab, lifecycle));
  assert.equal(revoked.receipts[0]!.resourceId, done.receipts[0]!.resourceId);
});
