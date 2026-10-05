import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sourceLab, gateRequest, eventually } from "../support/source-lab.js";

test("class retention compacts completed details while preserving original identities and unresolved evidence", async () => {
  const x = await sourceLab();
  try {
    const { connection, snapshot } = await x.create();
    assert.equal((await x.c.request(`${x.root}/retention`, { auditEntries: 4, diagnosticEntries: 2, viewEntries: 2, completedOperationDetails: 1, operationTransitions: 4 })).status, 200);
    const first = gateRequest(snapshot, "R10"); await x.c.request(`${x.root}/commands`, first);
    await eventually(() => x.c.request(`${x.root}/operations/${first.operationId}`), (value) => value.body.status === "confirmed");
    await x.c.request(`${x.root}/connections/${connection.id}/sync`, {});
    const second = gateRequest((await x.c.request(`${x.root}/snapshot`)).body, "R11"); await x.c.request(`${x.root}/commands`, second);
    await eventually(() => x.c.request(`${x.root}/operations/${second.operationId}`), (value) => value.body.status === "confirmed");
    const old = await x.c.request(`${x.root}/operations/${first.operationId}`);
    assert.equal(old.body.status, "confirmed"); assert.equal(old.body.detailsArchived, true); assert.equal(old.body.result, undefined);
    assert.equal((await x.c.request(`${x.root}/commands`, first)).body.status, "confirmed");
    assert.equal((await x.c.request(`${x.root}/commands`, { ...first, payload: { gate: "ALTERED" } })).body.error.code, "OPERATION_ID_REUSED");
    assert.equal((await x.control()).effects.length, 2);
    await x.c.request(`${x.root}/connections/${connection.id}/sync`, {});
    await x.control({ behavior: "pending" });
    const pending = gateRequest((await x.c.request(`${x.root}/snapshot`)).body, "R12"); await x.c.request(`${x.root}/commands`, pending);
    await eventually(() => x.c.request(`${x.root}/operations/${pending.operationId}`), (value) => value.body.status === "externallyaccepted");
    for (let i = 0; i < 8; i++) await x.c.request(`${x.root}/connections/${connection.id}/pause`, { ingestionPaused: i % 2 === 0 });
    const diagnostics = (await x.c.request(`${x.root}/diagnostics`)).body;
    assert.ok(diagnostics.audit.length <= 4); assert.equal(diagnostics.storage.detailedTerminalOperations, 1);
    assert.equal(diagnostics.operations[0].operationId, pending.operationId);
    assert.equal((await x.c.request(`${x.root}/operations/${pending.operationId}`)).body.detailsArchived, false);
    assert.equal((await x.c.request(`${x.root}/retention`, { unresolvedRequests: 1 })).status, 400);
  } finally { await x.dispose(); }
});

test("obsolete authorized view checkpoints are bounded and expired SSE cursors receive a current authorized snapshot", async () => {
  const x = await sourceLab();
  try {
    const { snapshot } = await x.create(); await x.c.request(`${x.root}/retention`, { viewEntries: 2 });
    for (let i = 0; i < 5; i++) {
      await x.c.request(`${x.root}/grants`, { actorId: x.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] });
      await x.c.request(`${x.root}/snapshot`);
    }
    assert.ok((await x.c.request(`${x.root}/diagnostics`)).body.storage.views <= 2);
    const old = `${snapshot.cursor.viewId}:${snapshot.generation}:${snapshot.cursor.sequence}`;
    const controller = new AbortController();
    const response = await fetch(x.h.base + `/api/v1${x.root}/events?after=${encodeURIComponent(old)}`, { headers: { Cookie: x.c.cookie }, signal: controller.signal });
    const reader = response.body!.getReader(); let frame = "";
    try { while (!frame.includes("\n\n")) { const chunk = await reader.read(); frame += new TextDecoder().decode(chunk.value); } }
    finally { controller.abort(); await reader.cancel().catch(() => {}); }
    assert.match(frame, /event: snapshot/);
    const data = JSON.parse(frame.split("data: ")[1].split("\n")[0]);
    assert.notEqual(data.snapshot.cursor.viewId, snapshot.cursor.viewId);
    assert.equal(data.snapshot.records[0].id, snapshot.records[0].id);
  } finally { await x.dispose(); }
});

test("more than one hundred unresolved requests remain discoverable with authorized cursor pagination", async () => {
  const x = await sourceLab({ maxRequestsPerMinute: 10000 });
  try {
    const { snapshot } = await x.create(); await x.control({ behavior: "pending" });
    const identities: string[] = [];
    for (let i = 0; i < 105; i++) { const request = { ...gateRequest(snapshot), operationId: randomUUID() }; identities.push(request.operationId); assert.equal((await x.c.request(`${x.root}/commands`, request)).status, 202); }
    const recovered: string[] = []; let cursor: string | null = null; let pages = 0;
    do { const response = await x.c.request(`${x.root}/operations?limit=37${cursor ? `&after=${encodeURIComponent(cursor)}` : ""}`); assert.equal(response.status, 200); recovered.push(...response.body.operations.map((receipt: any) => receipt.operationId)); cursor = response.body.nextCursor; pages++; } while (cursor);
    assert.equal(pages, 3); assert.deepEqual(recovered.sort(), identities.sort());
    const first = await x.c.request(`${x.root}/operations?limit=1`);
    await x.c.request(`${x.root}/grants`, { actorId: x.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] });
    assert.equal((await x.c.request(`${x.root}/operations?after=${encodeURIComponent(first.body.nextCursor)}`)).body.error.code, "OPERATION_CURSOR_SCOPE_CHANGED");
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("source changes and request attempts carry the responsible actor without exporting credentials", async () => {
  const x = await sourceLab();
  try {
    const { connection, snapshot } = await x.create(); const request = gateRequest(snapshot);
    await x.c.request(`${x.root}/commands`, request);
    const receipt = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
    assert.ok(receipt.body.transitions.every((entry: any) => entry.actorId === x.actorId));
    await x.c.request(`${x.root}/connections/${connection.id}/pause`, { dispatchPaused: true });
    const audit = (await x.c.request(`${x.root}/audit`)).body.entries;
    assert.ok(audit.some((entry: any) => entry.code === "connection.pause" && entry.actorId === x.actorId));
    assert.ok(audit.some((entry: any) => entry.code === "operation.dispatched" && entry.subject === request.operationId && entry.actorId === x.actorId));
    const exportText = JSON.stringify((await x.c.request(`${x.root}/export`)).body);
    assert.ok(!exportText.includes("source-secret")); assert.ok(!exportText.includes("source-callback-secret")); assert.ok(!exportText.includes("secretRef"));
  } finally { await x.dispose(); }
});
