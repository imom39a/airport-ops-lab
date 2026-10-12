import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  agentTaskViewSchema, delegatedPrincipalReferenceSchema, agentTaskMutationAckSchema,
  type AgentTaskView, type AgentTaskMutationAck, type AgentTaskRequestOutcome, type AgentTaskActivity,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../auth.js";
import type { Store } from "../store.js";

const leaseSchema = z.strictObject({ attemptId: z.uuid(), owner: z.string(), generation: z.number().int().positive(), taskGeneration: z.number().int().positive(), until: z.number().int().safe() });
const recordSchema = z.strictObject({
  view: agentTaskViewSchema, reference: delegatedPrincipalReferenceSchema,
  runtimeFingerprint: z.string().regex(/^[a-f0-9]{64}$/), lease: leaseSchema.nullable(),
  readCount: z.number().int().nonnegative(), stepCount: z.number().int().nonnegative(),
  dispatchRequested: z.boolean().default(false),
  journalMismatch: z.boolean().default(false),
});
export type AgentTaskRecord = z.infer<typeof recordSchema>;
export type AgentTaskLease = z.infer<typeof leaseSchema>;
export type RequestRow = { actor_id: string; target_key: string; family: string; request_id: string; request_digest: string; state: "admitted" | "fenced" | "tombstone"; task_id: string | null; outcome: string | null };

export class AgentRepository {
  constructor(readonly store: Store, private readonly now: () => number) {
    store.db.exec(`
      DROP TRIGGER IF EXISTS agent_task_identity_immutable;
      DROP TRIGGER IF EXISTS agent_receipt_immutable;
      CREATE TABLE IF NOT EXISTS agent_tasks(
        id TEXT PRIMARY KEY,target_key TEXT NOT NULL,target_kind TEXT NOT NULL,tenant_id TEXT,workspace_id TEXT,
        owner_actor_id TEXT NOT NULL,installation_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),
        UNIQUE(target_key,id),
        CHECK((target_kind='platform' AND tenant_id IS NULL AND workspace_id IS NULL) OR
          (target_kind='tenant' AND tenant_id IS NOT NULL AND workspace_id IS NULL) OR
          (target_kind='workspace' AND tenant_id IS NOT NULL AND workspace_id IS NOT NULL)));
      CREATE INDEX IF NOT EXISTS agent_tasks_owner ON agent_tasks(owner_actor_id,target_key);
      CREATE TABLE IF NOT EXISTS agent_requests(actor_id TEXT NOT NULL,target_key TEXT NOT NULL,family TEXT NOT NULL,request_id TEXT NOT NULL,
        request_digest TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('admitted','fenced','tombstone')),task_id TEXT,outcome TEXT CHECK(outcome IS NULL OR json_valid(outcome)),created INTEGER NOT NULL,
        PRIMARY KEY(actor_id,target_key,family,request_id));
      CREATE TABLE IF NOT EXISTS agent_attempts(id TEXT PRIMARY KEY,target_key TEXT NOT NULL,task_id TEXT NOT NULL,task_generation INTEGER NOT NULL,
        lease_generation INTEGER NOT NULL,owner TEXT NOT NULL,leased_until INTEGER NOT NULL,status TEXT NOT NULL,
        FOREIGN KEY(target_key,task_id) REFERENCES agent_tasks(target_key,id));
      CREATE UNIQUE INDEX IF NOT EXISTS agent_one_attempt ON agent_attempts(task_id) WHERE status='running';
      CREATE TABLE IF NOT EXISTS agent_actions(id TEXT PRIMARY KEY,target_key TEXT NOT NULL,task_id TEXT NOT NULL,proposal_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,agent_actor_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),
        UNIQUE(task_id,proposal_id),UNIQUE(target_key,agent_actor_id,operation_id),
        FOREIGN KEY(target_key,task_id) REFERENCES agent_tasks(target_key,id));
      CREATE TABLE IF NOT EXISTS agent_proposals(id TEXT PRIMARY KEY,target_key TEXT NOT NULL,task_id TEXT NOT NULL,operation_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),
        UNIQUE(target_key,task_id,id),UNIQUE(target_key,operation_id),FOREIGN KEY(target_key,task_id) REFERENCES agent_tasks(target_key,id));
      CREATE TABLE IF NOT EXISTS agent_plans(id TEXT PRIMARY KEY,target_key TEXT NOT NULL,task_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),
        FOREIGN KEY(target_key,task_id) REFERENCES agent_tasks(target_key,id));
      CREATE TABLE IF NOT EXISTS agent_reviews(id TEXT PRIMARY KEY,target_key TEXT NOT NULL,task_id TEXT NOT NULL,request_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),
        UNIQUE(target_key,task_id,id),UNIQUE(target_key,task_id,request_id),FOREIGN KEY(target_key,task_id) REFERENCES agent_tasks(target_key,id));
      CREATE TABLE IF NOT EXISTS agent_decisions(id TEXT PRIMARY KEY,target_key TEXT NOT NULL,task_id TEXT NOT NULL,proposal_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),
        UNIQUE(target_key,task_id,proposal_id),FOREIGN KEY(target_key,task_id,proposal_id) REFERENCES agent_proposals(target_key,task_id,id));
      CREATE TABLE IF NOT EXISTS agent_artifacts(id TEXT PRIMARY KEY,target_key TEXT NOT NULL,task_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),
        FOREIGN KEY(target_key,task_id) REFERENCES agent_tasks(target_key,id));
      CREATE TABLE IF NOT EXISTS agent_activity(target_key TEXT NOT NULL,task_id TEXT NOT NULL,sequence INTEGER NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),
        PRIMARY KEY(target_key,task_id,sequence),FOREIGN KEY(target_key,task_id) REFERENCES agent_tasks(target_key,id));
      CREATE TABLE IF NOT EXISTS agent_outbox(id TEXT PRIMARY KEY,target_key TEXT NOT NULL,task_id TEXT NOT NULL,deduplication_key TEXT NOT NULL,
        available INTEGER NOT NULL,state TEXT NOT NULL CHECK(state IN('pending','handled')),UNIQUE(target_key,deduplication_key),
        FOREIGN KEY(target_key,task_id) REFERENCES agent_tasks(target_key,id));
      CREATE TABLE IF NOT EXISTS agent_journal_quarantines(id TEXT PRIMARY KEY,target_key TEXT NOT NULL,task_id TEXT NOT NULL,
        aggregate_record TEXT NOT NULL CHECK(json_valid(aggregate_record)),created INTEGER NOT NULL,
        FOREIGN KEY(target_key,task_id) REFERENCES agent_tasks(target_key,id));
      CREATE TRIGGER IF NOT EXISTS agent_task_identity_immutable BEFORE UPDATE ON agent_tasks
        WHEN OLD.id<>NEW.id OR OLD.target_key<>NEW.target_key OR OLD.owner_actor_id<>NEW.owner_actor_id OR OLD.installation_id<>NEW.installation_id
        OR json_extract(OLD.record,'$.view.scope')<>json_extract(NEW.record,'$.view.scope')
        OR json_extract(OLD.record,'$.view.createdByActorId')<>json_extract(NEW.record,'$.view.createdByActorId')
        OR json_extract(OLD.record,'$.view.profileId')<>json_extract(NEW.record,'$.view.profileId')
        OR json_extract(OLD.record,'$.view.recipeId')<>json_extract(NEW.record,'$.view.recipeId')
        OR json_extract(OLD.record,'$.view.ownerActorId') IS NOT json_extract(NEW.record,'$.view.ownerActorId')
        OR json_extract(OLD.record,'$.view.installationId') IS NOT json_extract(NEW.record,'$.view.installationId')
        OR json_extract(OLD.record,'$.view.agentActorId') IS NOT json_extract(NEW.record,'$.view.agentActorId')
        OR json_extract(OLD.record,'$.view.authorityTarget') IS NOT json_extract(NEW.record,'$.view.authorityTarget')
        OR json_extract(OLD.record,'$.view.profileVersion') IS NOT json_extract(NEW.record,'$.view.profileVersion')
        OR json_extract(OLD.record,'$.view.recipeVersion') IS NOT json_extract(NEW.record,'$.view.recipeVersion')
        OR json_extract(OLD.record,'$.view.createdAt') IS NOT json_extract(NEW.record,'$.view.createdAt')
        OR json_extract(OLD.record,'$.reference.taskId') IS NOT json_extract(NEW.record,'$.reference.taskId')
        OR json_extract(OLD.record,'$.reference.installationId') IS NOT json_extract(NEW.record,'$.reference.installationId')
        OR json_extract(OLD.record,'$.reference.agentActorId') IS NOT json_extract(NEW.record,'$.reference.agentActorId')
        OR json_extract(OLD.record,'$.reference.authorityTarget') IS NOT json_extract(NEW.record,'$.reference.authorityTarget')
        BEGIN SELECT RAISE(ABORT,'Immutable agent task identity'); END;
      CREATE TRIGGER IF NOT EXISTS agent_action_immutable BEFORE UPDATE ON agent_actions
        WHEN OLD.id<>NEW.id OR OLD.target_key<>NEW.target_key OR OLD.task_id<>NEW.task_id OR OLD.proposal_id<>NEW.proposal_id
        OR OLD.operation_id<>NEW.operation_id OR OLD.agent_actor_id<>NEW.agent_actor_id
        OR json_extract(OLD.record,'$.intent')<>json_extract(NEW.record,'$.intent')
        OR json_extract(OLD.record,'$.execution')<>json_extract(NEW.record,'$.execution')
        BEGIN SELECT RAISE(ABORT,'Immutable agent original'); END;
      CREATE TRIGGER IF NOT EXISTS agent_receipt_immutable BEFORE UPDATE ON agent_actions
        WHEN json_extract(OLD.record,'$.receipt') IS NOT NULL AND json_extract(OLD.record,'$.receipt') IS NOT json_extract(NEW.record,'$.receipt')
        OR json_extract(OLD.record,'$.state')='committed' AND json_extract(NEW.record,'$.state')<>'committed'
        BEGIN SELECT RAISE(ABORT,'Immutable agent receipt'); END;
      CREATE TRIGGER IF NOT EXISTS agent_plan_immutable BEFORE UPDATE ON agent_plans
        WHEN OLD.id<>NEW.id OR OLD.target_key<>NEW.target_key OR OLD.task_id<>NEW.task_id
        OR json_remove(OLD.record,'$.state')<>json_remove(NEW.record,'$.state') BEGIN SELECT RAISE(ABORT,'Immutable agent plan'); END;
      CREATE TRIGGER IF NOT EXISTS agent_proposal_immutable BEFORE UPDATE ON agent_proposals
        WHEN OLD.id<>NEW.id OR OLD.target_key<>NEW.target_key OR OLD.task_id<>NEW.task_id OR OLD.operation_id<>NEW.operation_id
        OR json_remove(OLD.record,'$.state')<>json_remove(NEW.record,'$.state') BEGIN SELECT RAISE(ABORT,'Immutable agent proposal'); END;
      CREATE TRIGGER IF NOT EXISTS agent_review_immutable BEFORE UPDATE ON agent_reviews
        WHEN OLD.id<>NEW.id OR OLD.target_key<>NEW.target_key OR OLD.task_id<>NEW.task_id OR OLD.request_id<>NEW.request_id
        OR json_remove(OLD.record,'$.state','$.consumedActionId')<>json_remove(NEW.record,'$.state','$.consumedActionId') BEGIN SELECT RAISE(ABORT,'Immutable agent review'); END;
      CREATE TRIGGER IF NOT EXISTS agent_decision_immutable BEFORE UPDATE ON agent_decisions
        WHEN OLD.id<>NEW.id OR OLD.target_key<>NEW.target_key OR OLD.task_id<>NEW.task_id OR OLD.proposal_id<>NEW.proposal_id
        OR json_remove(OLD.record,'$.state','$.actionId')<>json_remove(NEW.record,'$.state','$.actionId') BEGIN SELECT RAISE(ABORT,'Immutable agent decision'); END;
      CREATE TRIGGER IF NOT EXISTS agent_artifact_immutable BEFORE UPDATE ON agent_artifacts
        WHEN OLD.record<>NEW.record OR OLD.target_key<>NEW.target_key OR OLD.task_id<>NEW.task_id BEGIN SELECT RAISE(ABORT,'Immutable agent artifact'); END;
    `);
    for (const row of store.all<{ id: string; target_key: string; target_kind: string; tenant_id: string | null; workspace_id: string | null; owner_actor_id: string; installation_id: string; record: string }>("SELECT * FROM agent_tasks")) {
      const record = recordSchema.parse(JSON.parse(row.record)), target = record.view.authorityTarget;
      if (row.id !== record.view.taskId || row.target_key !== this.targetKey(target) || row.target_kind !== target.kind
        || row.tenant_id !== (target.kind === "platform" ? null : target.tenantId)
        || row.workspace_id !== (target.kind === "workspace" ? target.workspaceId : null)
        || row.owner_actor_id !== record.view.ownerActorId || row.installation_id !== record.view.installationId
        || record.reference.taskId !== record.view.taskId || record.reference.installationId !== record.view.installationId
        || record.reference.agentActorId !== record.view.agentActorId || canonical(record.reference.authorityTarget) !== canonical(target)) throw new Error("Agent task partition mismatch.");
      this.journal(record);
    }
  }
  targetKey(target: AgentTaskView["authorityTarget"]) { return digest(canonical(target)); }
  /** Immutable child rows are the originals. A damaged summary must never hide them. */
  private journal(record: AgentTaskRecord): AgentTaskRecord {
    if (record.journalMismatch) return record;
    const collections = [
      ["actions", "agent_actions"], ["proposals", "agent_proposals"], ["plans", "agent_plans"],
      ["reviews", "agent_reviews"], ["decisions", "agent_decisions"], ["artifacts", "agent_artifacts"],
    ] as const;
    const authoritative: Partial<AgentTaskView> = {};
    let mismatch = false;
    for (const [collection, table] of collections) {
      const rows = this.store.all<{ id: string; target_key: string; task_id: string; record: string; operation_id?: string; proposal_id?: string; agent_actor_id?: string; request_id?: string }>(`SELECT * FROM ${table} WHERE task_id=? ORDER BY rowid`, record.view.taskId);
      const values = rows.map(row => {
        const value = JSON.parse(row.record);
        if (row.id !== value.id || row.task_id !== value.taskId || row.target_key !== this.targetKey(record.view.authorityTarget)
          || row.operation_id !== undefined && row.operation_id !== value.operationId
          || row.proposal_id !== undefined && row.proposal_id !== value.proposalId
          || row.agent_actor_id !== undefined && row.agent_actor_id !== value.execution?.agentActorId
          || row.request_id !== undefined && row.request_id !== value.requestId)
          throw new Error("Agent journal partition mismatch.");
        return value;
      });
      Object.assign(authoritative, { [collection]: values });
      const summaries = [...record.view[collection]].sort((a, b) => a.id.localeCompare(b.id));
      if (canonical(summaries) !== canonical([...values].sort((a, b) => a.id.localeCompare(b.id)))) mismatch = true;
    }
    if (!mismatch) return record;
    const quarantined = recordSchema.parse({ ...record, journalMismatch: true, lease: null, dispatchRequested: false,
      view: { ...record.view, ...authoritative, status: "reconciling", attentionReason: "The task summary differs from its original journal. Native review is required.", allowedActions: [] } });
    return this.store.transaction(() => {
      this.store.run("INSERT INTO agent_journal_quarantines VALUES(?,?,?,?,?)", randomUUID(), this.targetKey(record.view.authorityTarget), record.view.taskId, JSON.stringify(record), this.now());
      this.store.run("UPDATE agent_attempts SET status='abandoned' WHERE task_id=? AND status='running'", record.view.taskId);
      this.store.run("UPDATE agent_tasks SET record=? WHERE id=?", JSON.stringify(quarantined), record.view.taskId);
      return quarantined;
    });
  }
  get(id: string): AgentTaskRecord {
    const row = this.store.get<{ record: string }>("SELECT record FROM agent_tasks WHERE id=?", id);
    if (!row) throw new HttpError(404, "TASK_UNAVAILABLE", "This task is unavailable.");
    return this.journal(recordSchema.parse(JSON.parse(row.record)));
  }
  list(actorId: string, target: AgentTaskView["authorityTarget"], limit = 20) {
    return this.store.all<{ record: string }>("SELECT record FROM agent_tasks WHERE owner_actor_id=? AND target_key=? ORDER BY rowid DESC LIMIT ?", actorId, this.targetKey(target), limit)
      .map(row => this.journal(recordSchema.parse(JSON.parse(row.record))));
  }
  originalCandidates(actorId: string, target: AgentTaskView["authorityTarget"], before = Number.MAX_SAFE_INTEGER) {
    return this.store.all<{ sequence: number; record: string }>("SELECT rowid AS sequence,record FROM agent_tasks WHERE owner_actor_id=? AND target_key=? AND rowid<=? ORDER BY rowid DESC LIMIT 20", actorId, this.targetKey(target), before)
      .map(row => ({ sequence: row.sequence, record: this.journal(recordSchema.parse(JSON.parse(row.record))) }));
  }
  all() { return this.store.all<{ record: string }>("SELECT record FROM agent_tasks").map(row => this.journal(recordSchema.parse(JSON.parse(row.record)))); }
  save(input: AgentTaskRecord, initial = false): AgentTaskRecord {
    const prior = initial ? undefined : this.get(input.view.taskId);
    if (prior && input.view.revision !== prior.view.revision) throw new HttpError(409, "TASK_REVISION_CONFLICT", "Refresh the task before changing it.");
    const record = recordSchema.parse({ ...input, view: { ...input.view, revision: initial ? 1 : input.view.revision + 1, updatedAt: new Date(this.now()).toISOString(), allowedActions: [] } });
    const target = record.view.authorityTarget;
    if (record.reference.taskId !== record.view.taskId || record.reference.installationId !== record.view.installationId
      || record.reference.agentActorId !== record.view.agentActorId || canonical(record.reference.authorityTarget) !== canonical(target)) throw new Error("Agent reference partition mismatch.");
    for (const proposal of record.view.proposals) if (proposal.taskId !== record.view.taskId) throw new Error("Agent proposal partition mismatch.");
    for (const review of record.view.reviews) if (review.taskId !== record.view.taskId) throw new Error("Agent review partition mismatch.");
    for (const plan of record.view.plans) if (plan.taskId !== record.view.taskId || plan.proposalIds.some(id => !record.view.proposals.some(item => item.id === id && item.planId === plan.id))) throw new Error("Agent plan partition mismatch.");
    for (const decision of record.view.decisions) if (decision.taskId !== record.view.taskId || !record.view.proposals.some(item => item.id === decision.proposalId && item.digest === decision.proposalDigest)) throw new Error("Agent decision partition mismatch.");
    for (const action of record.view.actions) if (action.taskId !== record.view.taskId || action.execution.taskId !== record.view.taskId || action.execution.actionId !== action.id
      || action.execution.agentActorId !== record.view.agentActorId || action.execution.agentInstallationId !== record.view.installationId
      || !record.view.proposals.some(item => item.id === action.proposalId && item.operationId === action.operationId && item.toolId === action.toolId && item.toolVersion === action.toolVersion)) throw new Error("Agent original partition mismatch.");
    this.store.run("INSERT INTO agent_tasks VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record", record.view.taskId,
      this.targetKey(target), target.kind, target.kind === "platform" ? null : target.tenantId, target.kind === "workspace" ? target.workspaceId : null,
      record.view.ownerActorId, record.view.installationId, JSON.stringify(record));
    for (const action of record.view.actions) this.store.run("INSERT INTO agent_actions VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record", action.id,
      this.targetKey(target), record.view.taskId, action.proposalId, action.operationId, action.execution.agentActorId, JSON.stringify(action));
    for (const proposal of record.view.proposals) this.store.run("INSERT INTO agent_proposals VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record", proposal.id, this.targetKey(target), record.view.taskId, proposal.operationId, JSON.stringify(proposal));
    for (const plan of record.view.plans) this.store.run("INSERT INTO agent_plans VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record", plan.id, this.targetKey(target), record.view.taskId, JSON.stringify(plan));
    for (const review of record.view.reviews) this.store.run("INSERT INTO agent_reviews VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record", review.id, this.targetKey(target), record.view.taskId, review.requestId, JSON.stringify(review));
    for (const decision of record.view.decisions) this.store.run("INSERT INTO agent_decisions VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record", decision.id, this.targetKey(target), record.view.taskId, decision.proposalId, JSON.stringify(decision));
    for (const artifact of record.view.artifacts) this.store.run("INSERT INTO agent_artifacts VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING", artifact.id, this.targetKey(target), record.view.taskId, JSON.stringify(artifact));
    return record;
  }
  expected(record: AgentTaskRecord, revision: number) { if (record.view.revision !== revision) throw new HttpError(409, "TASK_REVISION_CONFLICT", "Refresh the current task before submitting this intent."); }
  request(actorId: string, target: AgentTaskView["authorityTarget"], family: string, requestId: string, requestDigest: string) {
    const row = this.store.get<RequestRow>("SELECT * FROM agent_requests WHERE actor_id=? AND target_key=? AND family=? AND request_id=?", actorId, this.targetKey(target), family, requestId);
    if (row && row.request_digest !== requestDigest) throw new HttpError(409, "REQUEST_ID_REUSED", "The request identity has different intent.");
    return row;
  }
  remember(actorId: string, target: AgentTaskView["authorityTarget"], family: string, requestId: string, requestDigest: string, acknowledgment: AgentTaskMutationAck) {
    const ack = agentTaskMutationAckSchema.parse(acknowledgment);
    this.store.run("INSERT INTO agent_requests VALUES(?,?,?,?,?,?,?,?,?)", actorId, this.targetKey(target), family, requestId, requestDigest, "admitted", ack.taskId, JSON.stringify(ack), this.now());
  }
  fence(actorId: string, target: AgentTaskView["authorityTarget"], family: string, requestId: string, requestDigest: string) {
    const prior = this.request(actorId, target, family, requestId, requestDigest);
    if (prior) return this.outcome(prior);
    this.store.run("INSERT INTO agent_requests VALUES(?,?,?,?,?,?,?,?,?)", actorId, this.targetKey(target), family, requestId, requestDigest, "fenced", null, null, this.now());
    return this.outcome(this.request(actorId, target, family, requestId, requestDigest)!);
  }
  outcome(row: RequestRow): AgentTaskRequestOutcome {
    const ack = row.outcome ? agentTaskMutationAckSchema.parse(JSON.parse(row.outcome)) : null;
    return { contractVersion: 1, requestId: row.request_id, requestDigest: row.request_digest, state: row.state,
      taskId: row.task_id, outcomeId: ack?.outcomeId ?? null, resultingRevision: ack?.revision ?? null, absenceProvesNoEffect: row.state === "fenced" };
  }
  activity(record: AgentTaskRecord, kind: string, actorKind: AgentTaskActivity["actorKind"], actorId: string, referenceIds: string[] = []) {
    const key = this.targetKey(record.view.authorityTarget), taskId = record.view.taskId;
    const sequence = (this.store.get<{ sequence: number }>("SELECT MAX(sequence) AS sequence FROM agent_activity WHERE task_id=?", taskId)?.sequence ?? 0) + 1;
    const item: AgentTaskActivity = { sequence, taskId, kind, actorKind, actorId, referenceIds, createdAt: new Date(this.now()).toISOString() };
    this.store.run("INSERT INTO agent_activity VALUES(?,?,?,?)", key, taskId, sequence, JSON.stringify(item));
    return item;
  }
  activities(taskId: string, after = 0, limit = 50): AgentTaskActivity[] { return this.store.all<{ record: string }>("SELECT record FROM agent_activity WHERE task_id=? AND sequence>? ORDER BY sequence LIMIT ?", taskId, after, limit).map(row => JSON.parse(row.record)); }
  wake(record: AgentTaskRecord, delayMs = 0) { this.store.run("INSERT OR IGNORE INTO agent_outbox VALUES(?,?,?,?,?,?)", randomUUID(), this.targetKey(record.view.authorityTarget), record.view.taskId, `wake:${record.view.taskId}:${record.view.generation}:${record.view.revision}`, this.now() + delayMs, "pending"); }
  pending() { return this.store.all<{ task_id: string }>("SELECT DISTINCT task_id FROM agent_outbox WHERE state='pending' AND available<=?", this.now()).map(row => row.task_id); }
  handled(taskId: string, revision: number) {
    for (const row of this.store.all<{ id: string; deduplication_key: string }>("SELECT id,deduplication_key FROM agent_outbox WHERE task_id=? AND state='pending'", taskId))
      if (Number(row.deduplication_key.split(":").at(-1)) <= revision) this.store.run("UPDATE agent_outbox SET state='handled' WHERE id=?", row.id);
  }
  claim(record: AgentTaskRecord, owner: string): AgentTaskRecord {
    if (record.lease && record.lease.until > this.now()) throw new HttpError(409, "TASK_LEASE_HELD", "This task has an active attempt.");
    this.store.run("UPDATE agent_attempts SET status='abandoned' WHERE task_id=? AND status='running'", record.view.taskId);
    const generation = (this.store.get<{ generation: number }>("SELECT MAX(lease_generation) AS generation FROM agent_attempts WHERE task_id=?", record.view.taskId)?.generation ?? 0) + 1;
    const lease: AgentTaskLease = { attemptId: randomUUID(), owner, generation, taskGeneration: record.view.generation, until: this.now() + 30_000 };
    this.store.run("INSERT INTO agent_attempts VALUES(?,?,?,?,?,?,?,?)", lease.attemptId, this.targetKey(record.view.authorityTarget), record.view.taskId, lease.taskGeneration, lease.generation, owner, lease.until, "running");
    return this.save({ ...record, lease, view: { ...record.view, status: "running" } });
  }
  assertLease(record: AgentTaskRecord, expected: AgentTaskLease) {
    if (!record.lease || record.lease.attemptId !== expected.attemptId || record.lease.owner !== expected.owner || record.lease.generation !== expected.generation || record.lease.until <= this.now() || record.view.generation !== expected.taskGeneration || record.view.stopRequested)
      throw new HttpError(409, "TASK_ATTEMPT_ENDED", "The task attempt ended or changed.");
  }
  heartbeat(taskId: string, expected: AgentTaskLease) { return this.store.transaction(() => { const record = this.get(taskId); this.assertLease(record, expected); const lease = { ...record.lease!, until: this.now() + 30_000 }; this.store.run("UPDATE agent_attempts SET leased_until=? WHERE id=? AND status='running'", lease.until, lease.attemptId); this.store.run("UPDATE agent_tasks SET record=? WHERE id=?", JSON.stringify({ ...record, lease }), taskId); }); }
  finish(record: AgentTaskRecord) { if (record.lease) this.store.run("UPDATE agent_attempts SET status='finished' WHERE id=?", record.lease.attemptId); return this.save({ ...record, lease: null }); }
}
