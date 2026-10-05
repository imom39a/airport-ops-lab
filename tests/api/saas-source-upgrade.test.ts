import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import { harness, LabClient } from "./helpers.js";
import { sourceProvider, sourceProfile, provisionSource, gateRequest, eventually } from "../support/source-lab.js";

const pick = (value: Record<string, any>, fields: readonly string[]) => Object.fromEntries(fields.filter((field) => field in value).map((field) => [field, value[field]]));

// These persisted JSON fields and table shapes come from baseline 639b044's
// IntegrationRuntime. Build data through HTTP, then restore its pre-fingerprint
// storage shape. Recurring tests do not execute Git or depend on an old build.
function restoreLegacyShape(databasePath: string) {
  const db = new DatabaseSync(databasePath);
  const legacyIds = new Map<string, string>();
  try {
    for (const row of db.prepare("SELECT id,value FROM source_connections").all() as { id: string; value: string }[]) {
      const connection = pick(JSON.parse(row.value), ["id", "workspaceId", "tenantId", "profileId", "label", "namespace", "configurationVersion", "mappingVersion", "generation", "active", "ingestionPaused", "dispatchPaused", "ready", "checkpoint", "health", "usage", "capabilities", "airlines", "stations", "secretRef"]);
      connection.health = pick(connection.health, ["state", "code", "lastSuccessAt", "upstreamObservedAt", "connectivity", "lastTestAt", "failureStreak"]);
      db.prepare("UPDATE source_connections SET value=? WHERE id=?").run(JSON.stringify(connection), row.id);
      assert.equal(connection.profileFingerprint, undefined);
      assert.equal(connection.configurationFingerprint, undefined);
      assert.equal(connection.adapterId, undefined);
    }
    for (const table of ["source_records", "source_current"]) {
      const rows = db.prepare(table === "source_records"
        ? "SELECT r.rowid AS row_id,r.value,c.tenant_id FROM source_records r JOIN source_connections c ON c.id=r.connection_id"
        : "SELECT rowid AS row_id,value,tenant_id FROM source_current").all() as { row_id: number; value: string; tenant_id: string }[];
      for (const row of rows) {
        const record = pick(JSON.parse(row.value), ["id", "externalId", "kind", "airline", "station", "data", "provenance"]);
        const oldId = record.id;
        record.id = createHash("sha256").update(JSON.stringify([row.tenant_id, record.provenance.namespace, record.kind, record.externalId])).digest("hex").slice(0, 32);
        record.provenance = pick(record.provenance, ["connectionId", "namespace", "configurationVersion", "mappingVersion", "sourceRevision", "sourceEpoch", "sourceObservedAt", "ingestedAt"]);
        legacyIds.set(oldId, record.id);
        db.prepare(`UPDATE ${table} SET id=?,value=? WHERE rowid=?`).run(record.id, JSON.stringify(record), row.row_id);
      }
    }
    for (const row of db.prepare("SELECT tenant_id,operation_id,destination,receipt,envelope FROM external_operations").all() as Record<string, string>[]) {
      const destination = pick(JSON.parse(row.destination!), ["baseUrl", "secretRef", "profileId", "externalId", "airline", "station", "requestKey"]);
      const receipt = pick(JSON.parse(row.receipt!), ["operationId", "command", "recordId", "status", "connectionId", "configurationVersion", "generation", "createdAt", "updatedAt", "code", "message", "result"]);
      const envelope = JSON.parse(row.envelope!);
      envelope.recordId = legacyIds.get(envelope.recordId) ?? envelope.recordId;
      receipt.recordId = envelope.recordId;
      db.prepare("UPDATE external_operations SET destination=?,receipt=?,envelope=? WHERE tenant_id=? AND operation_id=?").run(JSON.stringify(destination), JSON.stringify(receipt), JSON.stringify(envelope), row.tenant_id!, row.operation_id!);
    }
    for (const table of ["source_record_routes", "source_bindings", "source_retention", "source_operation_state", "source_operation_transitions", "source_callback_replay"]) db.exec(`DROP TABLE IF EXISTS ${table}`);
    for (const [table, columns, schema] of [
      ["source_audit", "id,workspace_id,connection_id,created,code", "id INTEGER PRIMARY KEY AUTOINCREMENT,workspace_id TEXT NOT NULL,connection_id TEXT,created TEXT NOT NULL,code TEXT NOT NULL"],
      ["source_quarantine", "id,workspace_id,connection_id,created,code", "id INTEGER PRIMARY KEY AUTOINCREMENT,workspace_id TEXT NOT NULL,connection_id TEXT NOT NULL,created TEXT NOT NULL,code TEXT NOT NULL"],
    ]) {
      db.exec(`ALTER TABLE ${table} RENAME TO ${table}_current; CREATE TABLE ${table}(${schema}); INSERT INTO ${table}(${columns}) SELECT ${columns} FROM ${table}_current; DROP TABLE ${table}_current`);
    }
    db.exec("ALTER TABLE source_views DROP COLUMN updated");
  } finally { db.close(); }
  return legacyIds;
}

async function restartClient(previous: LabClient, base: string) {
  const c = await LabClient.create(base);
  c.cookie = previous.cookie;
  c.csrf = previous.csrf;
  return c;
}

test("a legacy active store cannot adopt a changed approved endpoint without reviewed new authority", async () => {
  const old = await sourceProvider(), replacement = await sourceProvider();
  const originalProfile = sourceProfile(old.base);
  const h = await harness({ integrationProfiles: [originalProfile] });
  let upgraded: Awaited<ReturnType<typeof harness>> | undefined;
  let closed = false;
  try {
    const c = await h.client(), { root } = await provisionSource(c);
    const connection = (await c.request(`${root}/connections`, { profileId: originalProfile.id })).body;
    assert.equal((await c.request(`${root}/connections/${connection.id}/sync`, {})).status, 200);
    const before = (await c.request(`${root}/connections/${connection.id}/activate`, {})).body.snapshot;
    const next = (await replacement.control()).records[0];
    await replacement.control({ record: { ...next, revision: 2, data: { ...next.data, gate: "UPGRADE99" } } });
    await h.close(); closed = true;
    restoreLegacyShape(h.databasePath);
    upgraded = await harness({ databasePath: h.databasePath, integrationProfiles: [sourceProfile(replacement.base)] });
    let recovered = await restartClient(c, upgraded.base);
    const attempts = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const sync = await recovered.request(`${root}/connections/${connection.id}/sync`, {});
      const retained = (await recovered.request(`${root}/snapshot`)).body;
      attempts.push({ status: sync.status, code: sync.body.error?.code, generation: retained.generation, gate: retained.records[0]?.data.gate });
    }
    assert.deepEqual(attempts.map((attempt) => attempt.status), [409, 409, 409], `Legacy authority must stay fenced through repeated synchronization: ${JSON.stringify(attempts)}`);
    for (const attempt of attempts) {
      assert.equal(attempt.generation, before.generation);
      assert.equal(attempt.gate, before.records[0].data.gate);
    }
    {
      const retained = (await recovered.request(`${root}/snapshot`)).body;
      assert.equal(retained.generation, before.generation);
      assert.equal(retained.records[0].data.gate, before.records[0].data.gate);
      assert.equal(retained.connectionId, connection.id);
      assert.equal((await recovered.request(`${root}/connections/${connection.id}/pause`, { dispatchPaused: false })).status, 409);
    }
    await upgraded.dispose();
    upgraded = await harness({ databasePath: h.databasePath, integrationProfiles: [sourceProfile(replacement.base)] });
    recovered = await restartClient(c, upgraded.base);
    assert.equal((await recovered.request(`${root}/connections/${connection.id}/sync`, {})).status, 409, "The legacy fence must survive another process startup");
    const afterSecondStart = (await recovered.request(`${root}/snapshot`)).body;
    assert.equal(afterSecondStart.generation, before.generation);
    assert.equal(afterSecondStart.records[0].data.gate, before.records[0].data.gate);
    const candidate = (await recovered.request(`${root}/connections`, { profileId: originalProfile.id })).body;
    assert.equal((await recovered.request(`${root}/connections/${candidate.id}/sync`, {})).status, 200);
    const comparison = (await recovered.request(`${root}/connections/${candidate.id}/comparison`)).body;
    assert.equal(typeof comparison.reviewFingerprint, "string");
    const unreviewed = await recovered.request(`${root}/connections/${candidate.id}/activate`, { capabilities: candidate.capabilities, replace: true });
    assert.equal(unreviewed.status, 409);
    assert.equal(unreviewed.body.error.code, "SOURCE_REVIEW_REQUIRED");
    const activated = await recovered.request(`${root}/connections/${candidate.id}/activate`, { capabilities: candidate.capabilities, replace: true, reviewFingerprint: comparison.reviewFingerprint });
    assert.equal(activated.status, 200);
    assert.equal(activated.body.snapshot.generation, before.generation + 1);
    assert.equal(activated.body.snapshot.records[0].data.gate, "UPGRADE99");
    assert.equal(activated.body.snapshot.records[0].provenance.connectionId, candidate.id);
    assert.equal((await old.control()).effects.length, 0);
    assert.equal((await replacement.control()).effects.length, 0);
  } finally {
    if (upgraded) await upgraded.dispose();
    if (!closed) await h.close();
    await rm(h.directory, { recursive: true, force: true });
    await old.dispose(); await replacement.dispose();
  }
});

test("a legacy unresolved receipt looks up its saved endpoint and credential reference after profile replacement", async () => {
  const old = await sourceProvider(), replacement = await sourceProvider();
  const h = await harness({ integrationProfiles: [sourceProfile(old.base)] });
  let upgraded: Awaited<ReturnType<typeof harness>> | undefined;
  let closed = false;
  try {
    const c = await h.client(), { root } = await provisionSource(c);
    const connection = (await c.request(`${root}/connections`, { profileId: "controlled" })).body;
    await c.request(`${root}/connections/${connection.id}/sync`, {});
    const snapshot = (await c.request(`${root}/connections/${connection.id}/activate`, {})).body.snapshot;
    await old.control({ behavior: "lose-reply" });
    const request = gateRequest(snapshot, "ORIGINAL80");
    assert.equal((await c.request(`${root}/commands`, request)).body.status, "localaccepted");
    await eventually(() => c.request(`${root}/operations`), (value) => value.body.operations.some((receipt: any) => receipt.operationId === request.operationId && receipt.status === "unknown"));
    assert.equal((await old.control()).effects.length, 1);
    await h.close(); closed = true;
    const legacyIds = restoreLegacyShape(h.databasePath);
    request.recordId = legacyIds.get(request.recordId)!;
    upgraded = await harness({ databasePath: h.databasePath, integrationProfiles: [sourceProfile(replacement.base, { secretRef: "rotated", secrets: { primary: "source-secret", rotated: "new-profile-default-does-not-authenticate-old-source" } })] });
    const recovered = await restartClient(c, upgraded.base);
    const original = await recovered.request(`${root}/operations/${request.operationId}`);
    assert.equal(original.status, 200);
    assert.equal(original.body.status, "confirmed");
    assert.equal(original.body.result.gate, "ORIGINAL80");
    assert.equal(original.body.connectionId, connection.id);
    assert.equal(original.body.generation, snapshot.generation);
    assert.equal((await recovered.request(`${root}/commands`, request)).body.status, "confirmed");
    assert.equal((await old.control()).effects.length, 1);
    assert.deepEqual((await replacement.control()).operations, []);
    assert.deepEqual((await replacement.control()).effects, []);
  } finally {
    if (upgraded) await upgraded.dispose();
    if (!closed) await h.close();
    await rm(h.directory, { recursive: true, force: true });
    await old.dispose(); await replacement.dispose();
  }
});
