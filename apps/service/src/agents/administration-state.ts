import { z } from "zod";
import {
  administrationTaskSchema, administrationModelProposalSchema, agentTaskViewSchema,
  type AdministrationTask, type AdministrationStep, type AgentTaskView,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../auth.js";
import type { Store } from "../store.js";

export const administrationFenceSchema = z.strictObject({ kind: z.enum(["tenant", "workspace"]), resourceId: z.string().min(1).max(160), epoch: z.number().int().nonnegative() });
export const administrationScopePayloadSchema = z.strictObject({
  workflowId: z.uuid(), stage: z.enum(["read", "execute"]),
  steps: z.array(administrationTaskSchema.shape.steps.element).max(8), fences: z.array(administrationFenceSchema).max(16), readNativeDigest: z.string().regex(/^[a-f0-9]{64}$/),
});
export const administrationToolReceiptSchema = z.strictObject({
  receipt: administrationTaskSchema.shape.receipts.element,
  authorityFence: administrationFenceSchema.nullable(),
});
const draftSchema = administrationTaskSchema.omit({ receipts: true }).extend({
  proposal: administrationModelProposalSchema.optional(),
  pendingField: z.strictObject({ intentIndex: z.number().int().min(0).max(7), field: z.string().min(1).max(40), candidates: z.array(z.string().min(1).max(160)).max(100) }).optional(),
  readAuthorizationId: z.uuid().optional(), executionTaskId: z.uuid().optional(), executionMandateId: z.uuid().optional(),
  readNativeDigest: z.string().regex(/^[a-f0-9]{64}$/),
  fences: z.array(administrationFenceSchema).max(16),
});
export type AdministrationDraft = z.infer<typeof draftSchema>;
export type AdministrationRecord = AdministrationDraft & {
  receipts: AdministrationTask["receipts"];
  createdAuthorityFences: z.infer<typeof administrationFenceSchema>[];
  approvedByActorId?: string;
};
export function executionView(store: Store, draft: AdministrationDraft): AgentTaskView | undefined {
  if (!draft.executionTaskId) return undefined;
  const row = store.get<{ record: string }>("SELECT record FROM agent_tasks WHERE id=?", draft.executionTaskId);
  if (!row) throw new HttpError(409, "ADMIN_EXECUTION_UNAVAILABLE", "The original shared task requires recovery. No action was repeated.");
  return agentTaskViewSchema.parse(JSON.parse(row.record).view);
}
export function administrationRecord(store: Store, draft: AdministrationDraft, view = executionView(store, draft)): AdministrationRecord {
  const originals = view?.actions.filter(action => action.state === "committed") ?? [];
  const results = originals.map(action => administrationToolReceiptSchema.parse(action.receipt?.payload));
  const receipts = results.map(result => result.receipt);
  const status: AdministrationTask["status"] = !view ? draft.status : view.stopRequested ? "stopped"
    : view.status === "completed" ? "completed" : ["suspended", "reconciling", "failed", "partial"].includes(view.status) ? "blocked"
      : view.status === "running" || view.status === "queued" ? "running"
        : view.proposals.some(proposal => proposal.state === "approved")
          ? draft.steps.some(step => step.needsSecret && !receipts.some(receipt => receipt.stepId === step.id)) ? "needs-secret" : "ready"
          : "awaiting-approval";
  return { ...draft, status, receipts, createdAuthorityFences: results.flatMap(result => result.authorityFence ? [result.authorityFence] : []),
    approvedByActorId: view?.decisions.find(decision => decision.decision === "approve" && decision.approverActorId === draft.ownerActorId)?.approverActorId,
    revision: draft.revision + (view?.revision ?? 0),
    updatedAt: view?.updatedAt ?? draft.updatedAt,
    problem: view?.attentionReason && status === "blocked" ? view.attentionReason.slice(0, 300) : draft.problem };
}
export function savedAdministrationDraft(store: Store, id: string) {
  const row = store.get<{ record: string }>("SELECT record FROM administration_workflows WHERE id=?", id);
  if (!row) throw new HttpError(404, "ADMIN_TASK_NOT_FOUND", "This Administration workflow is unavailable.");
  return draftSchema.parse(JSON.parse(row.record));
}
/** Domain planning only. Shared agent tables own all attempts, decisions and receipts. */
export class AdministrationTasks {
  constructor(readonly store: Store, private readonly now: () => number) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS administration_workflows(id TEXT PRIMARY KEY,owner_actor_id TEXT NOT NULL,installation_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)));
      CREATE INDEX IF NOT EXISTS administration_workflows_owner ON administration_workflows(owner_actor_id);
      CREATE TABLE IF NOT EXISTS administration_plan_requests(actor_id TEXT NOT NULL,family TEXT NOT NULL,request_id TEXT NOT NULL,intent_digest TEXT NOT NULL,workflow_id TEXT NOT NULL,PRIMARY KEY(actor_id,family,request_id));
    `);
  }
  getDraft(id: string) { return savedAdministrationDraft(this.store, id); }
  get(id: string) { return administrationRecord(this.store, this.getDraft(id)); }
  list(actorId: string) {
    return this.store.all<{ record: string }>("SELECT record FROM administration_workflows WHERE owner_actor_id=? ORDER BY rowid DESC LIMIT 20", actorId)
      .map(row => administrationRecord(this.store, draftSchema.parse(JSON.parse(row.record))));
  }
  save(task: AdministrationRecord, initial = false) {
    const { receipts: _receipts, createdAuthorityFences: _created, approvedByActorId: _approver, ...draft } = task;
    const previous = initial ? undefined : this.getDraft(task.id);
    if (previous?.executionTaskId && (canonical(previous.steps) !== canonical(draft.steps) || previous.planDigest !== draft.planDigest
      || canonical(previous.fences) !== canonical(draft.fences) || previous.executionTaskId !== draft.executionTaskId))
      throw new HttpError(409, "ADMIN_PLAN_CHANGED", "The shared execution keeps its original immutable plan.");
    const record = draftSchema.parse({ ...draft, revision: initial ? task.revision : (previous?.revision ?? task.revision) + 1, updatedAt: new Date(this.now()).toISOString() });
    this.store.run("INSERT INTO administration_workflows VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record", record.id, record.ownerActorId, record.installationId, JSON.stringify(record));
    return administrationRecord(this.store, record);
  }
  project(record: AdministrationRecord): AdministrationTask {
    const { proposal: _proposal, pendingField: _field, readAuthorizationId: _read, executionTaskId: _execution, executionMandateId: _mandate, approvedByActorId: _approver, fences: _fences, createdAuthorityFences: _created, readNativeDigest: _native, ...view } = record;
    return administrationTaskSchema.parse(view);
  }
  remaining(task: AdministrationRecord): AdministrationStep[] { return task.steps.filter(step => !task.receipts.some(receipt => receipt.stepId === step.id)); }
  revision(task: AdministrationRecord, expected: number) {
    if (task.revision !== expected) throw new HttpError(409, "ADMIN_TASK_CHANGED", "Refresh this task before submitting the next decision.");
  }
  prior(actorId: string, family: string, input: { requestId: string }) {
    const row = this.store.get<{ workflow_id: string; intent_digest: string }>("SELECT workflow_id,intent_digest FROM administration_plan_requests WHERE actor_id=? AND family=? AND request_id=?", actorId, family, input.requestId);
    if (row && row.intent_digest !== digest(canonical(input))) throw new HttpError(409, "ADMIN_REQUEST_CONFLICT", "A request ID cannot be reused with different intent.");
    return row?.workflow_id;
  }
  remember(actorId: string, family: string, input: { requestId: string }, workflowId: string) {
    this.store.run("INSERT INTO administration_plan_requests VALUES(?,?,?,?,?)", actorId, family, input.requestId, digest(canonical(input)), workflowId);
  }
}
