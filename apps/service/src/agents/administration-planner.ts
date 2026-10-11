import { createHash, randomUUID } from "node:crypto";
import {
  administrationStepSchema, productAccountInputSchema, workspaceRoleSchema,
  type AdministrationModelIntent, type AdministrationOperation, type AdministrationStep,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../auth.js";
import type { AdministrationInventory } from "./administration-model.js";
import type { AdministrationRecord } from "./administration-state.js";

class MissingDetail extends Error {
  constructor(readonly intentIndex: number, readonly field: string, readonly prompt: string, readonly choices: { value: string; label: string }[] = []) { super(prompt); }
}
function stepId(taskId: string, index: number, tool: string) {
  const hash = createHash("sha256").update(`${taskId}:${index}:${tool}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
const equal = (left: string, right: string) => left.toLocaleLowerCase() === right.toLocaleLowerCase();
export function resolveAdministrationPlan(task: AdministrationRecord, inventory: AdministrationInventory): AdministrationRecord {
  if (!task.proposal) throw new HttpError(409, "ADMIN_PLAN_UNAVAILABLE", "This task has no model proposal.");
  const steps: AdministrationStep[] = [], createdTenants: { id: string; name: string }[] = [], createdWorkspaces: { id: string; tenant: { id: string } | { fromStep: string }; name: string; airlines: string[]; stations: string[] }[] = [], createdAccounts: { id: string; name: string; username: string; email: string }[] = [];
  const required = <T>(index: number, field: string, value: T | undefined, prompt: string, choices: { value: string; label: string }[] = []): T => {
    if (value === undefined) throw new MissingDetail(index, field, prompt, choices); return value;
  };
  function select<T extends { id: string; name: string }>(index: number, field: string, value: string | undefined, values: T[], kind: string): T {
    const choices = values.map(item => ({ value: item.id, label: `${item.name} · ${item.id}` }));
    if (!value) throw new MissingDetail(index, field, `Which ${kind} should this task use?`, choices);
    const matches = values.filter(item => item.id === value || equal(item.name, value));
    if (matches.length !== 1) throw new MissingDetail(index, field, matches.length ? `“${value}” matches multiple ${kind}s. Choose the exact target.` : `Choose an available ${kind} for “${value}”, or stop and start a new request.`, matches.length ? matches.map(item => ({ value: item.id, label: `${item.name} · ${item.id}` })) : choices);
    return matches[0]!;
  }
  function tenant(index: number, value: string | undefined) {
    const selected = select(index, "tenant", value, [...inventory.tenants, ...createdTenants], "tenant");
    return createdTenants.some(item => item.id === selected.id) ? { fromStep: selected.id } : { id: selected.id };
  }
  function workspace(index: number, value: string | undefined, selectedTenant?: { id: string } | { fromStep: string }) {
    const actual = inventory.workspaces.filter(item => !selectedTenant || "id" in selectedTenant && item.tenantId === selectedTenant.id);
    const future = createdWorkspaces.filter(item => !selectedTenant || canonical(item.tenant) === canonical(selectedTenant));
    const selected = select(index, "workspace", value, [...actual, ...future], "workspace");
    const created = future.find(item => item.id === selected.id);
    return { reference: created ? { fromStep: created.id } : { id: selected.id }, tenant: created?.tenant ?? { id: actual.find(item => item.id === selected.id)!.tenantId }, airlines: selected.airlines, stations: selected.stations };
  }
  function subject(index: number, value: string | undefined) {
    const choices = [...inventory.accounts, ...createdAccounts];
    if (!value) throw new MissingDetail(index, "account", "Which named account should this task manage?", choices.map(item => ({ value: "actorId" in item ? item.actorId : item.id, label: `${item.name} · ${item.username}` })));
    const matches = choices.filter(item => ("actorId" in item ? item.actorId : item.id) === value || equal(item.username, value) || equal(item.email, value) || equal(item.name, value));
    if (matches.length !== 1) throw new MissingDetail(index, "account", `Choose the exact named account for “${value}”.`, (matches.length ? matches : choices).map(item => ({ value: "actorId" in item ? item.actorId : item.id, label: `${item.name} · ${item.username}` })));
    const item = matches[0]!; return "actorId" in item ? { id: item.actorId } : { fromStep: item.id };
  }
  function resourceLabel(reference: { id: string } | { fromStep: string }, kind: "tenant" | "workspace" | "account") {
    const id = "id" in reference ? reference.id : reference.fromStep;
    const values = kind === "tenant" ? [...inventory.tenants, ...createdTenants]
      : kind === "workspace" ? [...inventory.workspaces, ...createdWorkspaces]
        : [...inventory.accounts.map(account => ({ ...account, id: account.actorId })), ...createdAccounts];
    const resource = values.find(value => value.id === id)!;
    return `“${resource.name.slice(0, 64)}” (${id})`;
  }
  function add(index: number, operation: AdministrationOperation, label: string) {
    const step = administrationStepSchema.parse({ id: stepId(task.id, index, operation.tool), operation, label: label.slice(0, 300), needsSecret: operation.tool === "admin.account.create" || operation.tool === "admin.account.lifecycle" && operation.action === "reset" });
    const next = step.operation;
    const previous = steps.findLast(({ operation: prior }) => {
      if (next.tool === "admin.membership.assign")
        return (prior.tool === "admin.membership.assign" || prior.tool === "admin.membership.withdraw")
          && canonical(prior.tenant) === canonical(next.tenant) && canonical(prior.subject) === canonical(next.subject);
      if (next.tool === "admin.grant.assign") {
        // Membership changes can withdraw workspace grants. Keep them as ordering barriers.
        if (prior.tool === "admin.membership.assign" || prior.tool === "admin.membership.withdraw")
          return canonical(prior.subject) === canonical(next.subject);
        return (prior.tool === "admin.grant.assign" || prior.tool === "admin.grant.withdraw")
          && canonical(prior.workspace) === canonical(next.workspace) && canonical(prior.subject) === canonical(next.subject);
      }
      return false;
    });
    if (previous && canonical(previous.operation) === canonical(next)) return previous.id;
    if (steps.length === 8) throw new HttpError(400, "ADMIN_PLAN_TOO_LARGE", "Use a goal with at most eight Administration actions.");
    steps.push(step); return step.id;
  }
  try {
    task.proposal.intents.forEach((intent, index) => {
      if (intent.kind === "discover") return;
      if (intent.kind === "create-tenant") {
        const name = required(index, "name", intent.name, "What is the tenant name?");
        const id = add(index, { tool: "admin.tenant.create", name }, `Create tenant “${name}” and assign you as its initial administrator`);
        createdTenants.push({ id, name }); return;
      }
      if (intent.kind === "create-workspace") {
        const target = tenant(index, intent.tenant), name = required(index, "name", intent.name, "What is the workspace name?");
        const mode = required(index, "mode", intent.mode, "Which workspace mode should the agent configure?", ["demo", "training", "connected"].map(value => ({ value, label: value })));
        const airlines = required(index, "airlines", intent.airlines, "Which airline codes should bound this workspace? Separate codes with commas.");
        const stations = required(index, "stations", intent.stations, "Which station codes should bound this workspace? Separate codes with commas.");
        const id = add(index, { tool: "admin.workspace.create", tenant: target, workspace: { name, mode, airlines, stations } }, `Create workspace “${name}” in ${resourceLabel(target, "tenant")} (${mode}; ${airlines.join(", ")} / ${stations.join(", ")})`);
        createdWorkspaces.push({ id, tenant: target, name, airlines, stations }); return;
      }
      if (intent.kind === "onboard") {
        const name = required(index, "name", intent.name, "What is the employee's full display name?");
        const username = required(index, "username", intent.username, `Which username should ${name} use?`);
        const email = required(index, "email", intent.email, `What is ${name}'s work email?`);
        const account = productAccountInputSchema.omit({ password: true }).safeParse({ name, username, email });
        if (!account.success) throw new HttpError(400, "ACCOUNT_INPUT_INVALID", "Check the employee name, username and work email. No account was created.");
        if (inventory.accounts.some(item => equal(item.username, account.data.username) || equal(item.email, account.data.email)))
          throw new HttpError(409, "ACCOUNT_CONFLICT", "An existing account uses this username or email. Ask the agent to manage that account explicitly.");
        const id = add(index, { tool: "admin.account.create", account: account.data }, `Create ${name} (${account.data.username}; ${email})`), actor = { fromStep: id };
        createdAccounts.push({ id, ...account.data });
        let target = intent.tenant ? tenant(index, intent.tenant) : undefined;
        const selected = intent.workspace ? workspace(index, intent.workspace, target) : undefined;
        if (!target && selected) target = selected.tenant;
        if (target) add(index, { tool: "admin.membership.assign", tenant: target, subject: actor, role: "member" }, `Add ${name} to tenant ${resourceLabel(target, "tenant")} as a member`);
        if (selected) {
          const role = required(index, "role", intent.role, `Which workspace role should ${name} receive?`, workspaceRoleSchema.options.map(value => ({ value, label: value })));
          add(index, { tool: "admin.grant.assign", workspace: selected.reference, subject: actor, grant: { role, airlines: selected.airlines, stations: selected.stations } }, `Give ${name} ${role} access to ${resourceLabel(selected.reference, "workspace")} (${selected.airlines.join(", ")} / ${selected.stations.join(", ")})`);
        }
        return;
      }
      if (intent.kind === "account-lifecycle") {
        const actor = subject(index, intent.account);
        if (!('id' in actor)) throw new HttpError(400, "ADMIN_PLAN_INVALID", "Manage account lifecycle in a separate task after creation.");
        const account = inventory.accounts.find(item => item.actorId === actor.id)!;
        const action = required(index, "action", intent.action, "Which account action should the agent perform?", ["reset", "disable", "enable", "revoke"].map(value => ({ value, label: value })));
        add(index, { tool: "admin.account.lifecycle", actorId: account.actorId, action, expectedRevision: account.authorizationRevision }, `${action === "revoke" ? "Revoke all device sessions for" : action === "reset" ? "Reset the password and revoke all device sessions for" : action === "disable" ? "Disable and revoke all device sessions for" : "Enable"} ${account.name} (${account.username}; revision ${account.authorizationRevision})`); return;
      }
      if (intent.kind === "assign-membership" || intent.kind === "withdraw-membership") {
        const target = tenant(index, intent.tenant), actor = subject(index, intent.account);
        if (intent.kind === "withdraw-membership") add(index, { tool: "admin.membership.withdraw", tenant: target, subject: actor }, `Withdraw ${resourceLabel(actor, "account")}'s membership and all workspace grants in ${resourceLabel(target, "tenant")}`);
        else {
          const role = required(index, "role", intent.role, "Which tenant membership role should the agent assign?", ["member", "tenant-admin"].map(value => ({ value, label: value })));
          add(index, { tool: "admin.membership.assign", tenant: target, subject: actor, role }, `Assign ${resourceLabel(actor, "account")} ${role} membership in ${resourceLabel(target, "tenant")}`);
        }
        return;
      }
      if (intent.kind === "environment-participation" || intent.kind === "replace-environment") {
        const selected = workspace(index, intent.workspace);
        const environment = inventory.environments?.find(environment => "id" in selected.reference && environment.workspaceId === selected.reference.id);
        if (!environment) throw new HttpError(400, "ENVIRONMENT_PLAN_INVALID", "Choose an existing synthetic environment workspace.");
        if (intent.kind === "environment-participation") {
          const actor = subject(index, intent.account);
          if (!("id" in actor)) throw new HttpError(400, "ENVIRONMENT_PLAN_INVALID", "Environment participation requires an existing named actor.");
          const role = required(index, "role", intent.role, "Which environment participation should this employee receive?", ["observer", "airport-agent", "facilitator"].map(value => ({value, label:value})));
          add(index, { tool: "admin.environment.participation", workspace: selected.reference, subject: actor, environmentId: environment.id, role, revoked: intent.revoked,
            expectedVersion: environment.participations.find(row => row.actorId === actor.id)?.version ?? 0 }, `${intent.revoked ? "Withdraw" : "Assign"} ${role} participation for ${resourceLabel(actor, "account")} in ${resourceLabel(selected.reference, "workspace")}`);
        } else {
          if (!environment.currentRunId) throw new HttpError(400, "ENVIRONMENT_PLAN_INVALID", "Only shared Operations has one replaceable current execution.");
          add(index, { tool: "admin.environment.replace", workspace: selected.reference, environmentId: environment.id, expectedRunId: environment.currentRunId, expectedGeneration: environment.generation }, `Replace shared execution ${environment.currentRunId} (generation ${environment.generation}) in ${resourceLabel(selected.reference, "workspace")}`);
        }
        return;
      }
      if (intent.kind !== "assign-grant" && intent.kind !== "withdraw-grant") throw new HttpError(400, "ADMIN_PLAN_INVALID", "Use a supported Administration intent.");
      const selected = workspace(index, intent.workspace), actor = subject(index, intent.account);
      if (intent.kind === "withdraw-grant") add(index, { tool: "admin.grant.withdraw", workspace: selected.reference, subject: actor }, `Withdraw ${resourceLabel(actor, "account")}'s grant for ${resourceLabel(selected.reference, "workspace")}`);
      else {
        const role = required(index, "role", intent.role, "Which workspace role should the agent assign?", workspaceRoleSchema.options.map(value => ({ value, label: value })));
        add(index, { tool: "admin.grant.assign", workspace: selected.reference, subject: actor, grant: { role, airlines: intent.airlines ?? selected.airlines, stations: intent.stations ?? selected.stations, ...(intent.capabilities === undefined ? {} : { capabilities: intent.capabilities }) } }, `Assign ${resourceLabel(actor, "account")} ${role} access to ${resourceLabel(selected.reference, "workspace")}`);
      }
    });
  } catch (error) {
    if (!(error instanceof MissingDetail)) throw error;
    return { ...task, status: "needs-input", steps: [], planDigest: null, question: { id: randomUUID(), prompt: error.prompt, choices: error.choices.slice(0, 100) }, pendingField: { intentIndex: error.intentIndex, field: error.field, candidates: error.choices.map(choice => choice.value).slice(0, 100) } };
  }
  const discoveryIntent = task.proposal.intents.find(intent => intent.kind === "discover");
  return { ...task, steps, planDigest: digest(canonical(steps)), question: null, pendingField: undefined, status: steps.length ? "awaiting-approval" : "completed", discovery: discoveryIntent ? (inventory.discoveryAccounts ?? inventory.accounts).slice(0, 100) : [] };
}
export function answerAdministrationQuestion(task: AdministrationRecord, answer: string): AdministrationRecord {
  const field = task.pendingField;
  if (!task.proposal || !field || !task.question) throw new HttpError(409, "ADMIN_QUESTION_CHANGED", "This task has no pending question.");
  if (field.candidates.length && !field.candidates.includes(answer)) throw new HttpError(400, "ADMIN_ANSWER_INVALID", "Choose one of the exact available answers.");
  const intent = task.proposal.intents[field.intentIndex]!;
  const value = field.field === "airlines" || field.field === "stations" ? answer.split(",").map(value => value.trim().toUpperCase()) : answer;
  const proposal = { ...task.proposal, intents: task.proposal.intents.map((item, index) => index === field.intentIndex ? { ...intent, [field.field]: value } as AdministrationModelIntent : item) };
  return { ...task, proposal };
}
