import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Tenancy } from "../../apps/service/src/tenancy.ts";
import { Store } from "../../apps/service/src/store.ts";
import { IntegrationRuntime, type IntegrationContext } from "../../apps/service/src/integrations/runtime.ts";
import { CustomerSchemaRuntime, type SchemaContext } from "../../apps/service/src/customer-schema.ts";
import { sourceIdentity, relationshipIdentities, operatingSubjectIdentity } from "../../apps/service/src/integrations/adapters/index.ts";
import { sourceRecordSchema, type ConnectedRecord, type SourceRecord } from "../../packages/contracts/src/integrations.ts";
import { HttpError } from "../../apps/service/src/auth.ts";

const capabilities = ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "operation.lookup"];
function readinessLab() {
  const store = new Store(":memory:");
  let now = Date.parse("2026-10-04T10:00:00.000Z");
  const ctx: IntegrationContext = { tenantId: "readiness-tenant", workspaceId: "readiness-desk", actorId: "readiness-agent", canAdmin: true, canOperate: true, airlines: ["LAB"], stations: ["JFK"], capabilities, authorize: () => true };
  const namespace = "readiness-account";
  const runtime = new IntegrationRuntime(store, { now: () => now, profiles: [{ id: "readiness-provider", namespace, label: "Synthetic readiness source", tenantIds: [ctx.tenantId], baseUrl: "https://airline-ops-lab.invalid", secretRef: "primary", secrets: { primary: "synthetic-readiness-secret" }, capabilities, airlines: ["LAB"], stations: ["JFK"], pollIntervalMs: 60000 }] });
  const connection = { id: "readiness-connection", workspaceId: ctx.workspaceId, tenantId: ctx.tenantId, profileId: "readiness-provider", label: "Synthetic readiness source", namespace, configurationVersion: 1, configurationFingerprint: "synthetic-readiness-configuration", mappingVersion: 1, policyVersion: 1, adapterId: "controlled-http", ownedCapabilities: capabilities, capabilities, generation: 1, active: true, ingestionPaused: false, dispatchPaused: false, ready: true, checkpoint: { epoch: "synthetic-readiness-epoch", cursor: 1 }, health: { state: "healthy", lastSuccessAt: new Date(now).toISOString() }, usage: { requests: 0, failures: 0 }, airlines: ["LAB"], stations: ["JFK"], secretRef: "primary" };
  const saveConnection = () => store.run("INSERT OR REPLACE INTO source_connections VALUES(?,?,?,?)", connection.id, ctx.workspaceId, ctx.tenantId, JSON.stringify(connection));
  saveConnection();
  for (const capability of capabilities) store.run("INSERT INTO source_bindings VALUES(?,?,?,?,?)", ctx.workspaceId, capability, "LAB", "JFK", connection.id);
  const approve = () => { for (const capability of ["acceptance.checkIn", "boarding.board"]) store.run("INSERT OR REPLACE INTO source_party_approvals VALUES(?,?,?,?,?,?)", connection.id, capability, "LAB", "JFK", connection.configurationFingerprint, ctx.actorId); };
  approve();
  const put = (kind: SourceRecord["kind"], externalId: string, data: Record<string, unknown>) => {
    const source = sourceRecordSchema.parse({ kind, externalId, airline: "LAB", station: "JFK", revision: 1, observedAt: new Date(now).toISOString(), data });
    const record: ConnectedRecord = { id: sourceIdentity(ctx.tenantId, namespace, kind, externalId), kind, externalId, airline: "LAB", station: "JFK", data, relationships: relationshipIdentities(ctx.tenantId, namespace, source), operatingSubject: operatingSubjectIdentity(ctx.tenantId, source), provenance: { connectionId: connection.id, namespace, configurationVersion: 1, mappingVersion: 1, sourceRevision: 1, sourceObservedAt: source.observedAt, ingestedAt: source.observedAt } };
    store.run("INSERT OR REPLACE INTO source_current VALUES(?,?,?,?,?,0)", ctx.tenantId, namespace, record.id, 1, JSON.stringify(record));
    store.run("INSERT OR REPLACE INTO source_record_routes VALUES(?,?,?,?)", ctx.tenantId, namespace, record.id, externalId);
    return record;
  };
  put("flightLeg", "synthetic-flight", { operatingCarrier: "LAB", operatingFlightNumber: "102", originDate: "2026-10-04", departureStation: "JFK", arrivalStation: "LAX" });
  const passengers = [1, 2, 3].map((n) => {
    put("passenger", "synthetic-person-" + n, {});
    put("itinerarySegment", "synthetic-segment-" + n, { reservationId: "synthetic-reservation", operatingLegId: "synthetic-flight", passengerId: "synthetic-person-" + n });
    put("entitlement", "synthetic-entitlement-" + n, { passengerId: "synthetic-person-" + n, itinerarySegmentId: "synthetic-segment-" + n, type: "ticketless", status: n === 2 ? "invalid" : "valid" });
    const passenger = put("passengerLeg", "synthetic-leg-" + n, { passengerId: "synthetic-person-" + n, operatingLegId: "synthetic-flight", entitlementId: "synthetic-entitlement-" + n });
    put("acceptance", "synthetic-acceptance-" + n, { passengerLegId: passenger.externalId, status: n === 3 ? "not-accepted" : "accepted" });
    return passenger;
  });
  return { store, ctx, runtime, connection, namespace, passengers, put, approve, saveConnection, advance: () => { now += 60001; }, close: async () => { await runtime.close(); store.close(); } };
}

test("public passenger readiness uses each sibling's entitlement and acceptance without IO or writes", async (t) => {
  const x = readinessLab();
  try {
    t.mock.method(globalThis, "fetch", () => { throw new Error("Readiness must not call a provider."); });
    const totalChanges = x.store.get("SELECT total_changes() AS count")!.count;
    x.store.db.exec("PRAGMA query_only=ON");
    assert.deepEqual(x.runtime.partyReadiness(x.ctx, x.passengers[0].id), [{ action: "checkIn", available: false, code: "ALREADY_ACCEPTED" }, { action: "board", available: true }]);
    assert.deepEqual(x.runtime.partyReadiness(x.ctx, x.passengers[1].id), [{ action: "checkIn", available: false, code: "PARTY_REQUIRED_FACT_UNAVAILABLE" }, { action: "board", available: false, code: "PARTY_REQUIRED_FACT_UNAVAILABLE" }]);
    assert.deepEqual(x.runtime.partyReadiness(x.ctx, x.passengers[2].id), [{ action: "checkIn", available: true }, { action: "board", available: false, code: "PARTY_REQUIRED_FACT_UNAVAILABLE" }]);
    assert.equal(x.store.get("SELECT total_changes() AS count")!.count, totalChanges);
    assert.equal(x.store.get("SELECT COUNT(*) AS count FROM party_operations")!.count, 0);
    assert.equal(x.store.get("SELECT COUNT(*) AS count FROM external_operations")!.count, 0);
    x.store.db.exec("PRAGMA query_only=OFF");
    x.put("acceptance", "synthetic-acceptance-3", { passengerLegId: x.passengers[2].externalId, status: "accepted" });
    assert.deepEqual(x.runtime.partyReadiness(x.ctx, x.passengers[2].id)[1], { action: "board", available: true });
  } finally { x.store.db.exec("PRAGMA query_only=OFF"); await x.close(); }
});

test("public readiness respects current grants, exact target scope, approval and source freshness", async () => {
  const x = readinessLab();
  try {
    const id = x.passengers[0].id;
    x.store.run("DELETE FROM source_record_routes");
    assert.ok(x.runtime.partyReadiness({ ...x.ctx, canOperate: false }, id).every((action) => action.code === "FORBIDDEN"));
    assert.ok(x.runtime.partyReadiness({ ...x.ctx, capabilities: capabilities.filter((cap) => !["acceptance.checkIn", "boarding.board"].includes(cap)) }, id).every((action) => action.code === "FORBIDDEN"));
    assert.throws(() => x.runtime.partyReadiness({ ...x.ctx, stations: ["LAX"] }, id), (error) => error instanceof HttpError && error.code === "RECORD_NOT_FOUND");
    assert.throws(() => x.runtime.partyReadiness({ ...x.ctx, authorize: () => false }, id), (error) => error instanceof HttpError && error.code === "FORBIDDEN");
    x.put("flightLeg", "synthetic-flight", { operatingCarrier: "LAB", operatingFlightNumber: "102", originDate: "2026-10-04", departureStation: "JFK", arrivalStation: "LAX" });
    x.put("passengerLeg", x.passengers[0].externalId, x.passengers[0].data);
    x.store.run("DELETE FROM source_party_approvals");
    assert.ok(x.runtime.partyReadiness(x.ctx, id).every((action) => action.code === "PARTY_ACTION_NOT_APPROVED"));
    x.approve();
    assert.ok(x.runtime.partyReadiness({ ...x.ctx, capabilities: capabilities.filter((cap) => cap !== "entitlement.read") }, id).every((action) => action.code === "PARTY_REQUIRED_FACT_UNAUTHORIZED"));
    const foreignOwner = { ...x.connection, id: "foreign-connection", namespace: "foreign-account" };
    x.store.run("INSERT INTO source_connections VALUES(?,?,?,?)", foreignOwner.id, x.ctx.workspaceId, x.ctx.tenantId, JSON.stringify(foreignOwner));
    x.store.run("UPDATE source_bindings SET connection_id=? WHERE capability='entitlement.read'", foreignOwner.id);
    assert.ok(x.runtime.partyReadiness(x.ctx, id).every((action) => action.code === "PARTY_REQUIRED_FACT_UNAVAILABLE"));
    x.store.run("UPDATE source_bindings SET connection_id=? WHERE capability='entitlement.read'", x.connection.id);
    const entitlement = x.put("entitlement", "synthetic-entitlement-1", { passengerId: "synthetic-person-1", itinerarySegmentId: "synthetic-segment-1", type: "ticketless", status: "valid" });
    entitlement.provenance.namespace = "foreign-account";
    x.store.run("UPDATE source_current SET value=? WHERE id=?", JSON.stringify(entitlement), entitlement.id);
    assert.ok(x.runtime.partyReadiness(x.ctx, id).every((action) => action.code === "PARTY_REQUIRED_FACT_UNAVAILABLE"));
    entitlement.provenance.namespace = x.namespace;
    x.store.run("UPDATE source_current SET value=? WHERE id=?", JSON.stringify(entitlement), entitlement.id);
    x.connection.dispatchPaused = true; x.saveConnection();
    assert.ok(x.runtime.partyReadiness(x.ctx, id).every((action) => action.code === "SOURCE_DISPATCH_PAUSED"));
    x.connection.dispatchPaused = false; x.saveConnection(); x.advance();
    assert.ok(x.runtime.partyReadiness(x.ctx, id).every((action) => action.code === "SOURCE_STALE"));
  } finally { await x.close(); }
});

test("missing required customer capture leaves core passenger readiness available", async () => {
  const x = readinessLab();
  const schemaCtx: SchemaContext = { readContext: x.ctx, installation: { id: "readiness-installation", namespace: x.namespace, environment: "controlled" }, canAdmin: true, authorize: () => true };
  const schemas = new CustomerSchemaRuntime(x.store, { sourceProjection: (ctx) => x.runtime.snapshot(ctx), actions: (ctx, record) => record.kind === "passengerLeg" ? x.runtime.partyReadiness(ctx.readContext, record.id) : [] });
  try {
    new Tenancy(x.store, Date.now);
    x.store.run("INSERT INTO tenants VALUES(?,?,?)", x.ctx.tenantId, "Synthetic readiness tenant", Date.now());
    x.store.run("INSERT INTO tenant_memberships VALUES(?,?,?,0)", x.ctx.tenantId, x.ctx.actorId, "tenant-admin");
    const permission = "customer.assistance.read";
    schemas.registerPermission(schemaCtx, { id: permission, label: "Synthetic assistance" });
    schemas.registerPermission(schemaCtx, { id: "customer.assistance.write", label: "Capture synthetic assistance" });
    schemas.setGrant(schemaCtx, { actorId: x.ctx.actorId, permissions: ["schema.preview", permission], airlines: ["LAB"], stations: ["JFK"] });
    const namespace = "custom." + x.ctx.tenantId, fieldId = namespace + ".assistance";
    const field = { fieldId, namespace, tenantId: x.ctx.tenantId, entityKind: "passengerLeg", definitionRevision: 1, label: "Assistance", meaning: "Synthetic local handoff", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 1, maxLength: 80 }, nullable: false, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [permission], write: ["customer.assistance.write"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
    schemas.publish(schemaCtx, { expectedActiveRevision: 0, bundle: { contractVersion: 1, bundleId: "readiness-capture", tenantId: x.ctx.tenantId, revision: 1, fields: [field], forms: [{ formId: "assistance", entityKind: "passengerLeg", label: "Assistance capture", fieldIds: [fieldId], requiredFieldIds: [fieldId] }], layouts: [], packs: [], mappings: [] } });
    x.runtime.setPartySchemaRevision(() => schemas.activeRevision(schemaCtx));
    const projection = schemas.snapshot(schemaCtx);
    const eligible = projection.records.find((record) => record.record.id === x.passengers[2].id)!;
    assert.equal(eligible.fields[0].value.state, "unset");
    assert.deepEqual(eligible.actions, [{ action: "checkIn", available: true }, { action: "board", available: false, code: "PARTY_REQUIRED_FACT_UNAVAILABLE" }]);
    x.store.db.exec("PRAGMA query_only=ON");
    assert.equal(x.runtime.partyReadiness(x.ctx, x.passengers[2].id)[0].available, true);
  } finally { x.store.db.exec("PRAGMA query_only=OFF"); schemas.close(); await x.close(); }
});

for (const mismatch of ["entitlement passenger", "entitlement segment", "segment flight", "segment passenger", "missing segment", "missing passenger", "flight scope", "acceptance scope", "deleted acceptance"] as const) test("passenger readiness rejects " + mismatch + " with no admission", async () => {
  const x = readinessLab();
  try {
    const passenger = x.passengers[0];
    if (mismatch === "entitlement passenger" || mismatch === "entitlement segment") x.put("entitlement", "synthetic-entitlement-1", { passengerId: mismatch === "entitlement passenger" ? "synthetic-person-3" : "synthetic-person-1", itinerarySegmentId: mismatch === "entitlement segment" ? "synthetic-segment-3" : "synthetic-segment-1", type: "ticketless", status: "valid" });
    if (mismatch === "entitlement segment") x.put("passengerLeg", passenger.externalId, { ...passenger.data, itinerarySegmentId: "synthetic-segment-1" });
    if (mismatch === "segment flight" || mismatch === "segment passenger") x.put("itinerarySegment", "synthetic-segment-1", { reservationId: "synthetic-reservation", operatingLegId: mismatch === "segment flight" ? "different-flight" : "synthetic-flight", passengerId: mismatch === "segment passenger" ? "synthetic-person-3" : "synthetic-person-1" });
    if (mismatch === "missing segment" || mismatch === "missing passenger" || mismatch === "deleted acceptance") x.store.run("UPDATE source_current SET deleted=1 WHERE id=?", sourceIdentity(x.ctx.tenantId, x.namespace, mismatch === "missing segment" ? "itinerarySegment" : mismatch === "missing passenger" ? "passenger" : "acceptance", mismatch === "missing segment" ? "synthetic-segment-1" : mismatch === "missing passenger" ? "synthetic-person-1" : "synthetic-acceptance-1"));
    if (mismatch === "flight scope" || mismatch === "acceptance scope") {
      const record = x.put(mismatch === "flight scope" ? "flightLeg" : "acceptance", mismatch === "flight scope" ? "synthetic-flight" : "synthetic-acceptance-1", mismatch === "flight scope" ? { operatingCarrier: "LAB", operatingFlightNumber: "102", originDate: "2026-10-04", departureStation: "JFK", arrivalStation: "LAX" } : { passengerLegId: passenger.externalId, status: "accepted" });
      record.airline = "ALT"; record.station = "LAX";
      x.store.run("UPDATE source_current SET value=? WHERE id=?", JSON.stringify(record), record.id);
      x.ctx.airlines.push("ALT"); x.ctx.stations.push("LAX");
      x.connection.airlines.push("ALT"); x.connection.stations.push("LAX"); x.saveConnection();
      for (const capability of capabilities) x.store.run("INSERT INTO source_bindings VALUES(?,?,?,?,?)", x.ctx.workspaceId, capability, "ALT", "LAX", x.connection.id);
    }
    const readiness = x.runtime.partyReadiness(x.ctx, passenger.id);
    assert.equal(readiness[1].available, false);
    if (!["acceptance scope", "deleted acceptance"].includes(mismatch)) assert.equal(readiness[0].available, false);
    assert.throws(() => x.runtime.partySubmit(x.ctx, { contractVersion: 1, operationId: randomUUID(), action: "board", items: [{ itemId: "original", passengerLegId: passenger.id, expectedRevision: 1, input: { operatingLegId: passenger.relationships!.operatingLegId.id } }] }), (error) => error instanceof HttpError && ["PARTY_REQUIRED_FACT_UNAVAILABLE", "PARTY_TARGET_UNRESOLVED"].includes(error.code));
    assert.equal(x.store.get("SELECT COUNT(*) AS count FROM party_operations")!.count, 0);
  } finally { await x.close(); }
});

test("source-wide passenger capabilities use the same valid traveller and journey facts as item readiness", async () => {
  const x = readinessLab();
  try {
    for (const n of [1, 2, 3]) x.put("entitlement", "synthetic-entitlement-" + n, { passengerId: "unrelated-person", itinerarySegmentId: "synthetic-segment-" + n, type: "ticketless", status: "valid" });
    const snapshot = x.runtime.snapshot(x.ctx);
    assert.equal(snapshot.records.filter((record) => record.kind === "passengerLeg").length, 3);
    assert.equal(snapshot.capabilities.includes("acceptance.checkIn"), false);
    assert.equal(snapshot.capabilities.includes("boarding.board"), false);
    x.put("entitlement", "synthetic-entitlement-1", { passengerId: "synthetic-person-1", itinerarySegmentId: "synthetic-segment-1", type: "ticketless", status: "valid" });
    assert.equal(x.runtime.snapshot(x.ctx).capabilities.includes("acceptance.checkIn"), false);
    assert.equal(x.runtime.snapshot(x.ctx).capabilities.includes("boarding.board"), true);
    x.put("entitlement", "synthetic-entitlement-3", { passengerId: "synthetic-person-3", itinerarySegmentId: "synthetic-segment-3", type: "ticketless", status: "valid" });
    assert.equal(x.runtime.snapshot(x.ctx).capabilities.includes("acceptance.checkIn"), true);
    assert.ok(x.runtime.partyReadiness({ ...x.ctx, capabilities: capabilities.filter((cap) => cap !== "reservation.read") }, x.passengers[0].id).every((action) => action.code === "PARTY_REQUIRED_FACT_UNAUTHORIZED"));
  } finally { await x.close(); }
});

test("readiness blocks completed passenger actions using exact authoritative effect facts", async () => {
  const x = readinessLab();
  try {
    const passenger = x.passengers[0];
    x.put("boarding", "synthetic-boarding", { passengerLegId: "synthetic-leg-3", status: "boarded", boardedAt: "2026-10-04T11:00:00.000Z" });
    assert.equal(x.runtime.partyReadiness(x.ctx, passenger.id)[1].available, true);
    x.put("boarding", "synthetic-boarding", { passengerLegId: passenger.externalId, status: "boarded", boardedAt: "2026-10-04T11:00:00.000Z" });
    assert.deepEqual(x.runtime.partyReadiness(x.ctx, passenger.id), [{ action: "checkIn", available: false, code: "ALREADY_ACCEPTED" }, { action: "board", available: false, code: "ALREADY_BOARDED" }]);
    x.store.run("UPDATE source_current SET deleted=1 WHERE id=?", sourceIdentity(x.ctx.tenantId, x.namespace, "boarding", "synthetic-boarding"));
    assert.equal(x.runtime.partyReadiness(x.ctx, passenger.id)[1].available, true);
  } finally { await x.close(); }
});
