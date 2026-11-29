import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { writeFile } from "node:fs/promises";
import { OriginalOperations, OperatingRuntime } from "../../apps/platform-ui/src/runtime/index.js";
import { checkInParty, createOperationalTransport, OperationalContext, type PartyResult, type PartyCheckInController } from "@airline/operational-client";
import { DatabaseSync } from "node:sqlite";
import { testOrigin } from "./helpers.js";
import assert from "node:assert/strict";
import { FULL_RUN_READ_CAPABILITIES, snapshotSchema, journalEventSchema, type JournalEvent } from "@airline/contracts";
import { ProductClient } from "../support/product-identity.js";
import { nativeDeskFixture, rolloutProvider, labRolloutProvider } from "../support/product-desk-fixture.js";
import { startProcess } from "../system/process.js";
import { productSecret } from "../support/product-identity.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";

const platform = "/api/v1/app/operations/platform";
const operating = "/api/v1/app/operations";
const gateRolloutProvider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
  ...rolloutProvider,
  async resolveBooleanEvaluation(key, value, context, logger) {
    return key === "ui.gate" ? { value: true, reason: "STATIC" }
      : rolloutProvider.resolveBooleanEvaluation(key, value, context, logger);
  },
};

test("a native named Passenger destination admits the exact registered operating context", async t => {
  const passengerProvider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, value) {
      return { value: ["ui.home", "ui.workspace-admin", "ui.passenger-desk"].includes(key) ? true : value, reason: "STATIC" };
    },
  };
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], passengerProvider);
  const created = await client.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const before = snapshotSchema.parse(created.body), root = operating + "/runs/" + before.runId;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  assert.equal((await client.request(root + "/context")).body.workspaceId, workspaceId);
  const admission = await client.request("/api/v1/app/workspaces/" + workspaceId + "/modules/passenger-desk");
  assert.equal(admission.status, 200, "The native Passenger destination must admit the current named operating desk.");
  assert.deepEqual({ id: admission.body.module.id, authorized: admission.body.module.authorized, status: admission.body.module.status }, { id: "passenger-desk", authorized: true, status: "ready" });
  const after = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  assert.deepEqual(after.state.passengerLegs, before.state.passengerLegs);
  assert.deepEqual(after.state.seats, before.state.seats);
  assert.deepEqual(after.state.audit, before.state.audit);
  t.diagnostic(JSON.stringify({ runId: before.runId, workspaceId, workstationId: registered.body.workstationId, module: admission.body.module.id, effectsUnchanged: true }));
});

test("parsed Passenger commands require their current feature while Home observation stays admitted", async t => {
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, value) { return { value: key === "ui.home" || key === "ui.workspace-admin" ? true : key === "ui.passenger-desk" ? false : value, reason: "STATIC" }; },
  };
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const root = operating + "/runs/" + created.body.runId;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers });
  assert.equal(registered.status, 201);
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const healthy = before.state.passengerLegs.find(leg => leg.flightLegId === "leg-102-20261004" && !leg.accepted && leg.seat && !leg.hold && before.state.coupons.find(coupon => coupon.id === leg.couponId)?.cabin === "Main")!;
  const held = before.state.passengerLegs.find(leg => leg.hold)!;
  const cabin = before.state.coupons.find(coupon => coupon.id === healthy.couponId)!.cabin;
  const target = before.state.seats.find(seat => seat.flightLegId === healthy.flightLegId && !seat.passengerLegId && seat.cabin === cabin)!;
  t.diagnostic(JSON.stringify({ fixtureHealthy: healthy?.id, fixtureHeld: held?.id, fixtureCabin: cabin, fixtureTarget: target?.label, freeMainSeats: before.state.seats.filter(seat => seat.flightLegId === "leg-102-20261004" && !seat.passengerLegId).slice(0, 4).map(seat => [seat.label, seat.cabin]) }));
  assert.ok(healthy); assert.ok(held); assert.ok(target);
  const envelopes = [
    { operationId: randomUUID(), command: "checkIn", workstationId: registered.body.workstationId, expected: { passengerLegRevision: healthy.revision }, payload: { passengerLegId: healthy.id } },
    { operationId: randomUUID(), command: "resolveHold", workstationId: registered.body.workstationId, expected: { passengerLegRevision: held.revision }, payload: { passengerLegId: held.id, reason: "Synthetic document review completed" } },
    { operationId: randomUUID(), command: "assignSeat", workstationId: registered.body.workstationId, expected: { passengerLegRevision: healthy.revision, targetSeatRevision: target.revision }, payload: { passengerLegId: healthy.id, seat: target.label } },
  ];
  for (const envelope of envelopes) {
    const denied = await client.request(root + "/commands", envelope, { headers });
    const observed = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
    t.diagnostic(JSON.stringify({ envelope, status: denied.status, target: observed.state.passengerLegs.find(leg => leg.id === envelope.payload.passengerLegId), auditCount: observed.state.audit.length }));
    assert.equal(denied.status, 404, "A Passenger original cannot borrow Home rollout admission.");
    assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
    assert.deepEqual(observed.state.passengerLegs, before.state.passengerLegs);
    assert.deepEqual(observed.state.seats, before.state.seats);
    assert.deepEqual(observed.state.audit, before.state.audit);
    assert.deepEqual(observed.state.boardingDocuments, before.state.boardingDocuments);
    assert.equal((await client.request(root + "/operations/" + envelope.operationId)).status, 404);
  }
});

test("native seat contenders retain exact originals and accepted A to B to A credentials stay superseded", async t => {
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], gateRolloutProvider);
  const created = await client.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const runId = created.body.runId, root = operating + "/runs/" + runId;
  const second = new ProductClient(client.base); assert.equal((await second.login()).status, 200);
  const sh = { "X-CSRF-Token": (await second.session()).body.csrfToken };
  const [firstWs, secondWs] = await Promise.all([client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }), second.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers: sh })]);
  assert.equal(firstWs.status, 201); assert.equal(secondWs.status, 201);
  assert.notEqual(firstWs.body.workstationId, secondWs.body.workstationId);
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const contenders = ["pax-001-leg-102", "pax-002-leg-102"].map(id => before.state.passengerLegs.find(leg => leg.id === id)!);
  const target = before.state.seats.find(seat => seat.flightLegId === "leg-102-20261004" && seat.label === "20A")!;
  assert.equal(target.passengerLegId, null);
  const originals = contenders.map((leg, index) => ({ operationId: randomUUID(), command: "assignSeat", workstationId: [firstWs, secondWs][index]!.body.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: target.revision }, payload: { passengerLegId: leg.id, seat: "20A" } }));
  const replies = await Promise.all([client.request(root + "/commands", originals[0], { headers }), second.request(root + "/commands", originals[1], { headers: sh })]);
  assert.deepEqual(replies.map(reply => reply.status).sort(), [200, 409]);
  const winner = replies.findIndex(reply => reply.status === 200), loser = winner === 0 ? 1 : 0;
  assert.equal(replies[loser]!.body.outcome.code, "STALE_CONTEXT");
  const observed = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  assert.equal(observed.state.passengerLegs.filter(leg => leg.flightLegId === "leg-102-20261004" && leg.seat === "20A").length, 1);
  assert.equal(observed.state.seats.find(seat => seat.id === target.id)!.passengerLegId, contenders[winner]!.id);
  assert.deepEqual(observed.state.boardingDocuments, before.state.boardingDocuments);
  for (let index = 0; index < originals.length; index++) {
    const lookup = await client.request(operating + "/originals/runs/" + runId + "/operations/" + originals[index]!.operationId);
    assert.equal(lookup.status, 200); assert.deepEqual(lookup.body.envelope, originals[index]); assert.deepEqual(lookup.body.receipt, replies[index]!.body);
  }
  const owner = winner === 0 ? client : second, wh = winner === 0 ? headers : sh;
  assert.deepEqual((await owner.request(root + "/commands", originals[winner], { headers: wh })).body, replies[winner]!.body);
  assert.equal((await owner.request(root + "/commands", { ...originals[winner], payload: { passengerLegId: contenders[winner]!.id, seat: "20B" } }, { headers: wh })).body.error.code, "OPERATION_ID_REUSED");
  const legId = contenders[winner]!.id, wsId = originals[winner]!.workstationId;
  const checkIn = await owner.request(root + "/commands", { operationId: randomUUID(), command: "checkIn", workstationId: wsId, expected: { passengerLegRevision: observed.state.passengerLegs.find(leg => leg.id === legId)!.revision }, payload: { passengerLegId: legId } }, { headers: wh });
  assert.equal(checkIn.status, 200, JSON.stringify(checkIn.body));
  let current = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const originalDocument = current.state.boardingDocuments.find(document => document.passengerLegId === legId)!;
  assert.ok(originalDocument); assert.equal(originalDocument.seat, "20A");
  for (const label of ["20B", "20A"]) {
    const leg = current.state.passengerLegs.find(row => row.id === legId)!, seat = current.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!;
    const moved = await owner.request(root + "/commands", { operationId: randomUUID(), command: "assignSeat", workstationId: wsId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: legId, seat: label } }, { headers: wh });
    assert.equal(moved.status, 200); current = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  }
  const latest = current.state.boardingDocuments.find(document => document.passengerLegId === legId)!;
  assert.equal(latest.seat, "20A"); assert.equal(latest.revision, originalDocument.revision + 2); assert.notEqual(latest.token, originalDocument.token);
  const leg = current.state.passengerLegs.find(row => row.id === legId)!, sameSeat = current.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!;
  const noop = await owner.request(root + "/commands", { operationId: randomUUID(), command: "assignSeat", workstationId: wsId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: sameSeat.revision }, payload: { passengerLegId: legId, seat: "20A" } }, { headers: wh });
  assert.equal(noop.status, 200);
  const nooped = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  assert.deepEqual(nooped.state.boardingDocuments, current.state.boardingDocuments);
  assert.deepEqual(nooped.state.passengerLegs, current.state.passengerLegs);
  const gate = await owner.request(root + "/workstations", { mode: "gate", station: "JFK" }, { headers: wh });
  assert.equal(gate.status, 201, JSON.stringify(gate.body));
  const gateState = snapshotSchema.parse((await owner.request(root + "/snapshot")).body);
  const reader = gateState.state.devices.find(device => device.id === gate.body.readerId)!;
  assert.ok(reader); assert.ok(reader.bindingRevision);
  const outdatedEnvelope = { operationId: randomUUID(), command: "boardPassenger", workstationId: gate.body.workstationId, expected: { passengerLegRevision: leg.revision, documentRevision: latest.revision, readerBindingRevision: reader.bindingRevision }, payload: { flightLegId: leg.flightLegId, readerId: reader.id, token: originalDocument.token } };
  const outdated = await owner.request(root + "/commands", outdatedEnvelope, { headers: wh });
  t.diagnostic(JSON.stringify({ outdatedEnvelope, status: outdated.status, body: outdated.body.outcome ?? outdated.body.error }));
  assert.equal(outdated.status, 422); assert.equal(outdated.body.outcome.code, "DOCUMENT_OUTDATED");
  assert.equal(snapshotSchema.parse((await client.request(root + "/snapshot")).body).state.passengerLegs.find(row => row.id === legId)!.boarded, false);
  t.diagnostic(JSON.stringify({ runId, originalIds: originals.map(row => row.operationId), winner: contenders[winner]!.id, rejected: replies[loser]!.body.outcome.code, oldToken: originalDocument.token, latestToken: latest.token, noOpPreservedIssuance: true, oldCredentialRejected: outdated.body.outcome.code }));
});

test("Passenger keeps its exact current run after Home withdrawal and original recovery outlives submission rollout", async t => {
  const enabled = new Set(["ui.home", "ui.passenger-desk", "ui.workspace-admin"]);
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, value) { return { value: key.startsWith("ui.") ? enabled.has(key) : value, reason: "STATIC" }; },
  };
  const { client, headers, workspaceId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const root = operating + "/runs/" + created.body.runId;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers });
  assert.equal(registered.status, 201);
  enabled.delete("ui.home");
  assert.equal((await client.request("/api/v1/app/workspaces/" + workspaceId + "/modules/home")).status, 404);
  assert.equal((await client.request("/api/v1/app/workspaces/" + workspaceId + "/modules/passenger-desk")).status, 200);
  const beforeReply = await client.request(root + "/snapshot"); assert.equal(beforeReply.status, 200);
  const before = snapshotSchema.parse(beforeReply.body), target = before.state.passengerLegs.find(leg => leg.id === "pax-061-leg-102")!;
  assert.ok(target.seat); assert.equal(target.accepted, false); assert.equal(target.hold, null);
  const envelope = { operationId: randomUUID(), command: "checkIn", workstationId: registered.body.workstationId, expected: { passengerLegRevision: target.revision }, payload: { passengerLegId: target.id } };
  const committed = await client.request(root + "/commands", envelope, { headers });
  assert.equal(committed.status, 200, JSON.stringify(committed.body));
  const observed = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  assert.equal(observed.state.passengerLegs.find(leg => leg.id === target.id)!.accepted, true);
  assert.equal(observed.state.boardingDocuments.filter(document => document.passengerLegId === target.id).length, 1);
  enabled.delete("ui.passenger-desk");
  assert.equal((await client.request(root + "/snapshot")).status, 404);
  const denied = await client.request(root + "/commands", { ...envelope, operationId: randomUUID() }, { headers });
  assert.equal(denied.status, 404);
  const recovered = await client.request(operating + "/originals/runs/" + before.runId + "/operations/" + envelope.operationId);
  assert.equal(recovered.status, 200); assert.deepEqual(recovered.body.envelope, envelope); assert.deepEqual(recovered.body.receipt, committed.body);
  enabled.add("ui.passenger-desk");
  const after = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  assert.deepEqual(after.state.passengerLegs, observed.state.passengerLegs);
  assert.deepEqual(after.state.boardingDocuments, observed.state.boardingDocuments);
  assert.deepEqual(after.state.audit, observed.state.audit);
  t.diagnostic(JSON.stringify({ runId: before.runId, exactOriginal: envelope.operationId, homeWithdrawn: true, passengerObserved: true, originalRecoveredAfterBothWithdrawn: true, recoveryHadNoEffects: true }));
});


test("an explicitly granted named facilitator creates a paused run in its exact nonpublic workspace", async (t) => {
  const { client, headers, workspaceId } = await nativeDeskFixture(t);
  const response = await client.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  const snapshot = snapshotSchema.parse(response.body);
  assert.equal(snapshot.clock.state, "paused");
  assert.equal(snapshot.run.kind, "staff");
  assert.equal(snapshot.run.status, "active");
  const context = await client.request(operating + "/runs/" + snapshot.runId + "/context");
  assert.equal(context.status, 200, JSON.stringify(context.body));
  assert.equal(context.body.workspaceId, workspaceId);
  assert.equal(context.body.runRole, "facilitator");
  assert.equal((await client.request("/api/v1/runs/" + snapshot.runId + "/snapshot")).status, 401, "Native creation never supplies a legacy credential.");
});


test("named operating reads, owned registration and original commands use the same current run authority", async t => {
  const {client,headers,workspaceId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const runId=created.body.runId, root=operating+"/runs/"+runId;
  const read=await client.request(root+"/snapshot");
  assert.equal(read.status,200,JSON.stringify(read.body));
  assert.equal(snapshotSchema.parse(read.body).runId,runId);
  const registered=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});
  assert.equal(registered.status,201,JSON.stringify(registered.body));
  const envelope={operationId:randomUUID(),command:"pause",workstationId:registered.body.workstationId,expected:{},payload:{}};
  const committed=await client.request(root+"/commands",envelope,{headers});
  assert.equal(committed.status,200,JSON.stringify(committed.body));
  assert.equal(committed.body.outcome.status,"committed");
  const original=await client.request(root+"/operations/"+envelope.operationId);
  assert.equal(original.status,200);assert.deepEqual(original.body,committed.body);
  const duplicate=await client.request(root+"/commands",envelope,{headers});
  assert.deepEqual(duplicate.body,committed.body,"Identical UUID/body is the same original effect.");
  assert.equal((await client.request(root+"/presence",{},{headers})).status,200);
  const search=await client.request(root+"/search?type=flight&q=LAB102&station=JFK&date=2026-10-04");
  assert.equal(search.status,200,JSON.stringify(search.body));assert.equal(search.body.flights.length,1);
  assert.equal(search.body.flights[0].id,"leg-102-20261004");
  assert.equal((await client.request("/api/v1/runs/"+runId+"/snapshot")).status,401);
});


test("a full-read airport agent needs its explicit action capability before a passenger effect", async t=>{
  const {client,headers,workspaceId,accounts}=await nativeDeskFixture(t,[{username:"native.read.only",role:"airport-agent",capabilities:[...FULL_RUN_READ_CAPABILITIES]}], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const root=operating+"/runs/"+created.body.runId;
  const invite=await client.request(root+"/invitations",{role:"airport-agent"},{headers});assert.equal(invite.status,201);
  const reader=new ProductClient(client.base);assert.equal((await reader.login(accounts[0]!.value.username,accounts[0]!.value.password)).status,200);
  const rh={"X-CSRF-Token":(await reader.session()).body.csrfToken};
  assert.equal((await reader.request(operating+"/invitations/redeem",{token:invite.body.token},{headers:rh})).status,200);
  const registered=await reader.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers:rh});assert.equal(registered.status,201,JSON.stringify(registered.body));
  const before=snapshotSchema.parse((await reader.request(root+"/snapshot")).body);
  const leg=before.state.passengerLegs.find(leg=>!leg.accepted&&leg.seat&&!leg.hold)!;assert.ok(leg);
  const original={operationId:randomUUID(),command:"checkIn",workstationId:registered.body.workstationId,expected:{passengerLegRevision:leg.revision},payload:{passengerLegId:leg.id}};
  const denied=await reader.request(root+"/commands",original,{headers:rh});
  assert.equal(denied.status,403,JSON.stringify(denied.body));assert.equal(denied.body.error.code,"ACTION_CAPABILITY_REQUIRED");
  const after=snapshotSchema.parse((await reader.request(root+"/snapshot")).body);
  assert.equal(after.state.passengerLegs.find(item=>item.id===leg.id)!.accepted,false);
  assert.equal((await reader.request(root+"/operations/"+original.operationId)).status,404,"The pre-effect capability denial recorded no command receipt.");
});


test("named SSE delivers complete ordered transactions and closes at current scope replacement", async t=>{
  const {lab,client,headers,workspaceId,actorId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const root=operating+"/runs/"+created.body.runId;
  const ws=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(ws.status,201);
  const before=snapshotSchema.parse((await client.request(root+"/snapshot")).body);
  const abort=new AbortController();t.after(()=>{abort.abort();});
  const stream=await fetch(client.base+root+"/events?after="+before.cursor.sequence+"&workstationId="+ws.body.workstationId,{headers:{Cookie:client.cookie,Origin:testOrigin},signal:abort.signal});assert.equal(stream.status,200);
  const reader=stream.body!.getReader(),decoder=new TextDecoder(),frames:JournalEvent[]=[],changed=new Set<()=>void>();
  const bytes=(async()=>{let raw="",pending="";for(;;){const part=await reader.read();if(part.done)return raw;const text=decoder.decode(part.value,{stream:true});raw+=text;pending+=text;let end:number;while((end=pending.indexOf("\n\n"))>=0){const frame=pending.slice(0,end);pending=pending.slice(end+2);if(frame.includes("event: transaction")){const data=frame.split("\n").find(line=>line.startsWith("data:"));assert.ok(data);frames.push(journalEventSchema.parse(JSON.parse(data.slice(5))));for(const notify of changed)notify();}}}})();
  const observe=(sequences:number[])=>new Promise<void>((resolve,reject)=>{
    const timeout=setTimeout(()=>{changed.delete(check);reject(Error("Expected complete native transaction frames were not observed."));},3000);
    const check=()=>{if(sequences.every(sequence=>frames.some(frame=>frame.sequence===sequence))){clearTimeout(timeout);changed.delete(check);resolve();}};changed.add(check);check();
  });
  const flight=before.state.flights[0]!;
  const gate=await client.request(root+"/commands",{operationId:randomUUID(),command:"changeGate",workstationId:ws.body.workstationId,expected:{flightRevision:flight.revision},payload:{flightLegId:flight.id,gate:"N05"}},{headers});assert.equal(gate.status,200,JSON.stringify(gate.body));
  const current=snapshotSchema.parse((await client.request(root+"/snapshot")).body);
  const pause=await client.request(root+"/commands",{operationId:randomUUID(),command:"pause",workstationId:ws.body.workstationId,expected:{},payload:{}},{headers});assert.equal(pause.status,200);
  await observe([gate.body.committedCursor.sequence,pause.body.committedCursor.sequence]);
  const revoked=await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"observer",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"]},{headers});assert.equal(revoked.status,201);
  const raw=await Promise.race([bytes,new Promise<string>((_,reject)=>setTimeout(()=>reject(Error("Current scope withdrawal did not close the stream.")),3000))]);
  assert.deepEqual(frames.map(value=>value.sequence),[gate.body.committedCursor.sequence,pause.body.committedCursor.sequence]);
  assert.equal(frames[0]!.changes.updates.find(value=>value.collection==="flights")!.entity.gate,"N05");
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{const journal=db.prepare("SELECT event FROM journal WHERE run_id=? AND sequence>? ORDER BY sequence").all(before.runId,before.cursor.sequence);assert.deepEqual(frames,journal.map(row=>JSON.parse(String(row.event))));}finally{db.close();}
  assert.ok(raw.includes("event: delivery.status"));
  const after=snapshotSchema.parse((await client.request(root+"/snapshot")).body);assert.equal(after.state.flights[0]!.gate,current.state.flights[0]!.gate);
  assert.equal((await client.request(root+"/commands",{operationId:randomUUID(),command:"pause",workstationId:ws.body.workstationId,expected:{},payload:{}},{headers})).status,403);
});

test("module withdrawal retains only current-authorized exact original recovery and no automatic resend",async t=>{
  let enabled=true;const provider:NonNullable<ProductPlatformConfig["rolloutProvider"]>={...rolloutProvider,async resolveBooleanEvaluation(key,value){return {value:key==="ui.lab"||key==="ui.home"||key==="ui.passenger-desk"?enabled:key==="ui.workspace-admin"?true:value,reason:"STATIC"};}};
  const {client,headers,workspaceId,actorId}=await nativeDeskFixture(t,[],provider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const root=operating+"/runs/"+created.body.runId;
  const ws=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(ws.status,201);
  const envelope={operationId:randomUUID(),command:"pause",workstationId:ws.body.workstationId,expected:{},payload:{}};
  const result=await client.request(root+"/commands",envelope,{headers});assert.equal(result.status,200);
  enabled=false;
  assert.equal((await client.request(root+"/snapshot")).status,404);
  const original=await client.request(operating+"/originals/runs/"+created.body.runId+"/operations/"+envelope.operationId);
  assert.equal(original.status,200,JSON.stringify(original.body));assert.deepEqual(original.body.envelope,envelope);assert.deepEqual(original.body.receipt,result.body);assert.equal(original.body.actorId,actorId);assert.equal(original.body.workspaceId,workspaceId);
  assert.equal((await client.request(root+"/commands",envelope,{headers})).status,404,"A withdrawn module cannot initiate even an identical resend.");
  const withdrawn=await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"observer",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"],capabilities:["flight.read"]},{headers});assert.equal(withdrawn.status,201);
  assert.equal((await client.request(operating+"/originals/runs/"+created.body.runId+"/operations/"+envelope.operationId)).status,403,"Original storage pointers never confer current authority.");
});


test("persistent original owner resolves only its exact current-authorized receipt after feature withdrawal",async t=>{
  let enabled=true;const provider:NonNullable<ProductPlatformConfig["rolloutProvider"]>={...rolloutProvider,async resolveBooleanEvaluation(key,value){return {value:key==="ui.lab"||key==="ui.home"||key==="ui.passenger-desk"?enabled:key==="ui.workspace-admin"?true:value,reason:"STATIC"};}};
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t,[],provider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const root=operating+"/runs/"+created.body.runId,ws=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(ws.status,201);
  const envelope={operationId:randomUUID(),command:"pause" as const,workstationId:ws.body.workstationId,expected:{},payload:{}};
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const requests:{method:string;path:string}[]=[];
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>{requests.push({method:init?.method??"GET",path:new URL(String(url)).pathname});return fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}}); }});
  const records=new Map<string,string>(),storage={getItem:(key:string)=>records.get(key)??null,setItem:(key:string,value:string)=>{records.set(key,value);}};
  const owner=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const retained=owner.retain({kind:"run-command",realm:"named",actorId,tenantId,workspaceId,runId:created.body.runId,sourceGeneration:0,envelope,naming:null});
  const saved=[...records.values()][0]!;assert.ok(!saved.includes(headers["X-CSRF-Token"]));assert.ok(!saved.includes(client.cookie));
  const result=await client.request(root+"/commands",envelope,{headers});assert.equal(result.status,200);
  enabled=false;
  const recovered=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  assert.equal(recovered.snapshot().length,1);assert.deepEqual(recovered.snapshot()[0]!.envelope,envelope);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});
  const totals=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(created.body.runId)!.count,state:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending FROM runs WHERE id=?").get(created.body.runId)});
  const before=totals();requests.length=0;
  const receipt=await recovered.resolve(recovered.snapshot()[0]!);
  assert.deepEqual(requests,[{method:"GET",path:operating+"/originals/runs/"+created.body.runId+"/operations/"+envelope.operationId}],"Recovery only looks up the exact original; it never dispatches any UUID.");
  assert.deepEqual(totals(),before,"Recovery adds no actor/run receipt, deferred intent, journal effect or state change.");db.close();
  assert.deepEqual(receipt,result.body);assert.equal(recovered.snapshot()[0]!.state,"terminal");assert.deepEqual(retained.envelope,envelope);
});


test("the shared native runtime attaches actual scope and merges receipt facts without advancing delivery cursor",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}})});
  const records=new Map<string,string>(),storage={getItem:(key:string)=>records.get(key)??null,setItem:(key:string,value:string)=>{records.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});
  runtime.pauseSubscription(true);await runtime.attach(created.body.runId);
  assert.equal(runtime.snapshot().phase,"ready");assert.equal(runtime.snapshot().context!.workspaceId,workspaceId);assert.equal(runtime.snapshot().context!.runRole,"facilitator");
  const registered=await runtime.register("lobby","JFK");assert.equal(registered.mode,"lobby");
  const cursor=runtime.snapshot().view!.appliedSequence;
  await runtime.command("pause");
  assert.equal(originals.snapshot().length,1);assert.equal(originals.snapshot()[0]!.state,"terminal");
  assert.equal(runtime.snapshot().view!.appliedSequence,cursor,"A receipt proves facts without establishing complete ordered delivery.");
  assert.equal(runtime.snapshot().view!.snapshot.clock.state,"paused");
  assert.equal(runtime.snapshot().connection,"Reconnecting");
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{assert.equal(db.prepare("SELECT COUNT(*) AS count FROM workstations WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,1);assert.equal(db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,1);}finally{db.close();}
});


test("a retained native original freezes its actor scope and exact body before any dispatch",async t=>{
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}})});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const owner=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const envelope={operationId:randomUUID(),command:"pause" as const,workstationId:randomUUID(),expected:{},payload:{}};
  const original=owner.retain({kind:"run-command",realm:"named",actorId,tenantId,workspaceId,runId:randomUUID(),sourceGeneration:0,envelope,naming:null});
  assert.equal(Reflect.set(original.envelope,"command","resume"),false,"Consumers cannot reinterpret a persisted original after capture.");
  assert.equal(Reflect.set(original.envelope.payload,"unexpected",true),false);
  assert.equal(Reflect.set(original,"workspaceId",randomUUID()),false);
  assert.equal(Object.isFrozen(owner.snapshot()),true);
  assert.deepEqual(original.envelope,envelope);
  assert.equal((await client.request(operating+"/runs?workspaceId="+workspaceId)).body.runs.length,0,"Retaining an original never dispatches or creates a run.");
});


test("an old feature resource cannot retarget after native run replacement and retires its owned work once",async t=>{
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}})});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());
  runtime.pauseSubscription(true);await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const resource=runtime.resource("home");let closed=0;resource.own(()=>{closed++;});
  const old=resource.capture();assert.equal(old.context.runId,created.body.runId);
  await runtime.create("empty-lab");assert.notEqual(runtime.snapshot().view!.snapshot.runId,created.body.runId);
  assert.equal(resource.capture().context.runId,created.body.runId,"An old view resource must keep its original run identity.");
  assert.equal(resource.capture().isCurrent(),false);assert.equal(closed,1);resource.dispose();assert.equal(closed,1);
  const next=runtime.resource("home");let nextClosed=0;next.own(()=>{nextClosed++;});
  runtime.selection.updateDraft({q:"Park"});runtime.retireResources("home");
  assert.equal(next.capture().isCurrent(),false);assert.equal(nextClosed,1);
  assert.equal(runtime.snapshot().phase,"ready");assert.equal(runtime.selection.snapshot().draft.q,"Park","Retiring feature work does not erase same-context newer selection intent.");
});


test("native lost-reply delivery rechecks rollout after the independently committed original effect",async t=>{
  const operationId=randomUUID();let records:DatabaseSync|undefined;
  const provider:NonNullable<ProductPlatformConfig["rolloutProvider"]>={...rolloutProvider,async resolveBooleanEvaluation(key,value){
    const committed=records?.prepare("SELECT receipt FROM receipts WHERE operation_id=?").get(operationId);
    return {value:key==="ui.home"?!committed:key==="ui.lab"||key==="ui.workspace-admin"?true:value,reason:"STATIC"};
  }};
  const {lab,client,headers,workspaceId,actorId}=await nativeDeskFixture(t,[],provider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const root=operating+"/runs/"+created.body.runId;
  const ws=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(ws.status,201);
  const fault=await client.request(root+"/commands",{operationId:randomUUID(),command:"loseNextReply",workstationId:ws.body.workstationId,expected:{},payload:{workstationId:ws.body.workstationId}},{headers});assert.equal(fault.status,200);
  records=new DatabaseSync(lab.databasePath,{readOnly:true});t.after(async()=>{records?.close();});
  const envelope={operationId,command:"pause",workstationId:ws.body.workstationId,expected:{},payload:{}};
  const response=await fetch(client.base+root+"/commands",{method:"POST",headers:{Origin:testOrigin,Cookie:client.cookie,"Content-Type":"application/json",...headers},body:JSON.stringify(envelope)});
  const status=response.status;await response.body?.cancel();
  assert.equal(status,404,"A committed effect does not authorize a protected lost-reply prefix after Home withdrawal.");
  const saved=records.prepare("SELECT envelope,receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?").get(created.body.runId,actorId,operationId)!;
  assert.ok(saved);assert.deepEqual(JSON.parse(String(saved.envelope)),envelope);
  const recovered=await client.request(operating+"/originals/runs/"+created.body.runId+"/operations/"+operationId);
  assert.equal(recovered.status,200);assert.deepEqual(recovered.body.receipt,JSON.parse(String(saved.receipt)));
  assert.equal(records.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,2,"Only the explicit fault and exact original committed; lookup does not resend.");
});


test("definite native authority loss retires run resources before held protected search bytes can install",async t=>{
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let release=()=>{},arrived=()=>{};const held=new Promise<void>(resolve=>{release=resolve;}),seen=new Promise<void>(resolve=>{arrived=resolve;});t.after(async()=>{release();});
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{
    const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});
    if(new URL(String(url)).pathname.endsWith("/search")){assert.equal(response.status,200);const actual=await response.clone().json();assert.equal(actual.reservations[0].locator,"D8RS5C");arrived();await held;}return response;
  }});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const original=originals.retain({kind:"run-command",realm:"named",actorId,tenantId,workspaceId,runId:created.body.runId,sourceGeneration:0,envelope:{operationId:randomUUID(),command:"pause",workstationId:runtime.snapshot().workstation!.workstationId,expected:{},payload:{}},naming:null});
  const resource=runtime.resource("home"),lease=resource.capture();let closed=0;resource.own(()=>{closed++;});runtime.selection.updateDraft({q:"Newer private draft"});
  const pending=runtime.search({q:"D8RS5C",station:"JFK",date:"2026-10-04",kind:"pnr"}).then(value=>({value}),error=>({error}));await seen;
  const grant=await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"observer",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"],capabilities:["flight.read"]},{headers});assert.equal(grant.status,201);
  assert.equal(await runtime.refresh(),false);assert.equal(runtime.snapshot().phase,"blocked");
  assert.equal(runtime.snapshot().view,null,"An authoritative access denial retires the private run projection.");
  assert.equal(runtime.snapshot().context,null);assert.equal(runtime.snapshot().workstation,null);assert.equal(lease.isCurrent(),false);assert.equal(closed,1);
  release();const result=await pending;assert.ok("error" in result);assert.equal(result.error.name,"StaleContextError");
  assert.equal(runtime.selection.snapshot().results,null);assert.equal(runtime.selection.snapshot().draft.q,"");
  assert.equal(originals.snapshot().length,1);assert.equal(originals.snapshot()[0]!.state,"uncertain");assert.deepEqual(originals.snapshot()[0]!.envelope,original.envelope);
});

test("a replaced run refresh cannot suppress or clear the newer native refresh owner",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
  const first=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(first.status,201);
  const second=await client.request(operating+"/runs",{preset:"empty-lab",kind:"staff",workspaceId},{headers});assert.equal(second.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let holdFirst=false,holdSecond=false,secondSnapshots=0;
  let releaseFirst=()=>{},releaseSecond=()=>{},firstArrived=()=>{},secondArrived=()=>{};
  const firstHeld=new Promise<void>(resolve=>{releaseFirst=resolve;}),secondHeld=new Promise<void>(resolve=>{releaseSecond=resolve;});
  const firstSeen=new Promise<void>(resolve=>{firstArrived=resolve;}),secondSeen=new Promise<void>(resolve=>{secondArrived=resolve;});
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{
    const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}}),path=new URL(String(url)).pathname;
    if(path===operating+"/runs/"+first.body.runId+"/snapshot"&&holdFirst){assert.equal(response.status,200);assert.equal(snapshotSchema.parse(await response.clone().json()).runId,first.body.runId);firstArrived();await firstHeld;}
    if(path===operating+"/runs/"+second.body.runId+"/snapshot"&&holdSecond){secondSnapshots++;assert.equal(response.status,200);assert.equal(snapshotSchema.parse(await response.clone().json()).runId,second.body.runId);secondArrived();await secondHeld;}
    return response;
  }});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});runtime.pauseSubscription(true);
  const pending:Promise<boolean>[]=[];t.after(async()=>{releaseFirst();releaseSecond();runtime.dispose();await Promise.allSettled(pending);});
  await runtime.attach(first.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  holdFirst=true;const older=runtime.refresh();pending.push(older);await firstSeen;
  await runtime.attach(second.body.runId);assert.equal(runtime.snapshot().phase,"ready");assert.equal(runtime.snapshot().view!.snapshot.runId,second.body.runId);
  holdSecond=true;const current=runtime.refresh();pending.push(current);
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{await Promise.race([secondSeen,new Promise<void>((_,reject)=>{timer=setTimeout(()=>reject(Error("The current run refresh was suppressed by a held older run response.")),2000);})]);}finally{if(timer)clearTimeout(timer);}
  releaseFirst();assert.equal(await older,false,"An old run response cannot install in the current run.");
  const duplicate=runtime.refresh();pending.push(duplicate);releaseSecond();assert.equal(await current,true);assert.equal(await duplicate,true);
  assert.equal(secondSnapshots,1,"Old completion cannot erase a newer request's deduplication ownership.");
  assert.equal(runtime.snapshot().view!.snapshot.runId,second.body.runId);assert.equal(originals.snapshot().length,0);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{assert.equal(db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=?").get(actorId)!.count,0);assert.equal(db.prepare("SELECT COUNT(*) AS count FROM runs").get()!.count,2);}finally{db.close();}
});

test("an old A registration completion cannot clear the current A request after native A B A replacement",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], gateRolloutProvider);
  const first=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(first.status,201);
  const second=await client.request(operating+"/runs",{preset:"empty-lab",kind:"staff",workspaceId},{headers});assert.equal(second.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let releaseOlder=()=>{},releaseCurrent=()=>{},olderArrived=()=>{},currentArrived=()=>{},registrations=0;
  const olderHeld=new Promise<void>(resolve=>{releaseOlder=resolve;}),currentHeld=new Promise<void>(resolve=>{releaseCurrent=resolve;});
  const olderSeen=new Promise<void>(resolve=>{olderArrived=resolve;}),currentSeen=new Promise<void>(resolve=>{currentArrived=resolve;});
  const returnedIds:string[]=[];
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{
    const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}}),path=new URL(String(url)).pathname;
    if(path===operating+"/runs/"+first.body.runId+"/workstations"&&init?.method==="POST"&&JSON.parse(String(init.body)).mode==="gate"){
      registrations++;assert.equal(response.status,201);const actual=await response.clone().json();returnedIds.push(actual.workstationId);
      if(registrations===1){olderArrived();await olderHeld;}else if(registrations===2){currentArrived();await currentHeld;}
    }
    return response;
  }});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});runtime.pauseSubscription(true);
  const pending:Promise<unknown>[]=[];t.after(async()=>{releaseOlder();releaseCurrent();runtime.dispose();await Promise.allSettled(pending);});
  await runtime.attach(first.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const older=runtime.register("gate","JFK").then(value=>({value}),error=>({error}));pending.push(older);await olderSeen;
  await runtime.attach(second.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  await runtime.attach(first.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const current=runtime.register("gate","JFK");pending.push(current);await currentSeen;
  releaseOlder();const oldResult=await older;assert.ok("error" in oldResult);assert.equal(oldResult.error.name,"StaleContextError");
  const duplicate=runtime.register("gate","JFK");pending.push(duplicate);releaseCurrent();const currentDevice=await current,duplicateDevice=await duplicate;
  assert.equal(duplicateDevice.workstationId,currentDevice.workstationId,"Late old cleanup cannot permit another current registration effect.");
  assert.equal(registrations,2);assert.equal(new Set(returnedIds).size,2);
  const devices=await client.request(operating+"/runs/"+first.body.runId+"/workstations");assert.equal(devices.status,200);assert.equal(devices.body.workstations.filter((value:{mode:string})=>value.mode==="gate").length,2);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{assert.equal(db.prepare("SELECT COUNT(*) AS count FROM workstations WHERE run_id=? AND actor_id=? AND mode='gate'").get(first.body.runId,actorId)!.count,2);assert.equal(db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=?").get(actorId)!.count,0);}finally{db.close();}
});

test("a valid native Add Flight preview cannot introduce facts outside the current facilitator departure grant",async t=>{
  const {lab,client,headers,workspaceId,actorId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"empty-lab",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const root=operating+"/runs/"+created.body.runId,registered=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(registered.status,201);
  const input={flightNumber:"410",departureStation:"BOS",arrivalStation:"JFK",departureLocalDate:"2026-10-04",departureLocalTime:"15:00",durationMinutes:75,gate:"C10",layoutId:"demo-narrowbody-120",profile:"small"};
  const preview=await client.request(root+"/flights/preview",input,{headers});assert.equal(preview.status,201,JSON.stringify(preview.body));assert.equal(preview.body.records.flights[0].departureStation,"BOS");
  const grant=(stations:string[])=>client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"facilitator",airlines:["LAB"],stations},{headers});
  assert.equal((await grant(["JFK"])).status,201);const admitted=await client.request(root+"/context");assert.equal(admitted.status,200);assert.equal(admitted.body.runRole,"facilitator");assert.deepEqual(admitted.body.stations,["JFK"]);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});t.after(async()=>{db.close();});
  const totals=()=>({run:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(created.body.runId)!,receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=?").get(created.body.runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(created.body.runId)!.count});
  const before=totals(),envelope={operationId:randomUUID(),command:"addFlight",workstationId:registered.body.workstationId,expected:{},payload:{previewId:preview.body.previewId}};
  const denied=await client.request(root+"/commands",envelope,{headers}),after=totals();
  const saved=db.prepare("SELECT receipt FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?").get(created.body.runId,actorId,envelope.operationId);
  t.diagnostic(JSON.stringify({status:denied.status,errorCode:denied.body.error?.code,flights:JSON.parse(String(after.run.state)).flights.length,receipts:after.receipts,journalDelta:Number(after.journal)-Number(before.journal),pendingChanged:after.run.pending!==before.run.pending,recordedOutcome:saved?JSON.parse(String(saved.receipt)).outcome.status:null}));
  assert.equal((await grant(["JFK","ATL","BOS","ORD","LAX"])).status,201,"Restore broad authority only for an independent public result oracle.");
  const actual=await client.request(root+"/snapshot");assert.equal(actual.status,200);
  assert.equal(actual.body.state.flights.length,0,"An outward403 cannot hide an already committed out-of-scope flight.");
  assert.equal(denied.status,403);assert.equal(after.run.state===before.run.state,true);assert.equal(after.run.clock===before.run.clock,true);assert.equal(after.run.pending===before.run.pending,true);assert.equal(after.run.sequence,before.run.sequence);assert.equal(after.receipts,before.receipts);assert.equal(after.journal,before.journal);assert.equal(saved,undefined);
  assert.equal((await grant(["JFK"])).status,201);
  const permitted=await client.request(root+"/flights/preview",{...input,flightNumber:"411",departureStation:"JFK",arrivalStation:"BOS"},{headers});assert.equal(permitted.status,201);
  const committed=await client.request(root+"/commands",{...envelope,operationId:randomUUID(),payload:{previewId:permitted.body.previewId}},{headers});assert.equal(committed.status,200);assert.equal(committed.body.outcome.status,"committed");
  const inScope=await client.request(root+"/snapshot");assert.equal(inScope.status,200);assert.deepEqual(inScope.body.state.flights.map((value:{id:string})=>value.id),permitted.body.records.flights.map((value:{id:string})=>value.id));assert.equal(inScope.body.state.passengerLegs.length,permitted.body.records.passengerLegs.length);
});

test("native rejoin delivery rechecks its actual replacement membership after the admitted insertion",async t=>{
  let records:DatabaseSync|undefined,replacement="",recipient="",armed=false,intercepted=false,release=()=>{},arrived=()=>{};
  const held=new Promise<void>(resolve=>{release=resolve;}),seen=new Promise<void>(resolve=>{arrived=resolve;});
  const requests:Promise<unknown>[]=[];t.after(async()=>{release();await Promise.allSettled(requests);records?.close();});
  const provider:NonNullable<ProductPlatformConfig["rolloutProvider"]>={...rolloutProvider,async resolveBooleanEvaluation(key,value,context){
    const member=records&&replacement&&recipient?records.prepare("SELECT role,revoked FROM memberships WHERE run_id=? AND actor_id=?").get(replacement,recipient):undefined;
    if(armed&&!intercepted&&key==="ui.home"&&context.targetingKey===recipient&&member?.revoked===0){intercepted=true;t.diagnostic(JSON.stringify({stage:"post-insertion protected delivery",replacementMembership:member}));arrived();await held;}
    return {value:key==="ui.lab"||key==="ui.home"||key==="ui.workspace-admin"?true:value,reason:"STATIC"};
  }};
  const {lab,client,headers,workspaceId,accounts}=await nativeDeskFixture(t,[{username:"native.rejoin.agent",role:"airport-agent",capabilities:[...FULL_RUN_READ_CAPABILITIES]}],provider);
  recipient=accounts[0]!.actorId;records=new DatabaseSync(lab.databasePath,{readOnly:true});
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const root=operating+"/runs/"+created.body.runId,registered=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(registered.status,201);
  const invitation=await client.request(root+"/invitations",{role:"airport-agent"},{headers});assert.equal(invitation.status,201);
  const reader=new ProductClient(client.base);assert.equal((await reader.login(accounts[0]!.value.username,accounts[0]!.value.password)).status,200);const rh={"X-CSRF-Token":(await reader.session()).body.csrfToken};
  assert.equal((await reader.request(operating+"/invitations/redeem",{token:invitation.body.token},{headers:rh})).status,200);
  const reset=await client.request(root+"/commands",{operationId:randomUUID(),command:"reset",workstationId:registered.body.workstationId,expected:{},payload:{}},{headers});assert.equal(reset.status,200);assert.equal(reset.body.outcome.status,"committed");replacement=reset.body.outcome.details.replacementRunId;
  assert.equal((await client.request(operating+"/runs/"+replacement+"/context")).status,200);assert.equal((await reader.request(root+"/context")).status,200);
  armed=true;const pending=reader.request(root+"/rejoin",{},{headers:rh});requests.push(pending);
  let timer:ReturnType<typeof setTimeout>|undefined;try{await Promise.race([seen,new Promise<void>((_,reject)=>{timer=setTimeout(()=>reject(Error("The actual post-insertion delivery barrier was not reached.")),3000);})]);}finally{if(timer)clearTimeout(timer);}
  const inserted=records.prepare("SELECT role,revoked FROM memberships WHERE run_id=? AND actor_id=?").get(replacement,recipient)!;assert.equal(inserted.revoked,0);assert.equal(inserted.role,"airport-agent");
  const revoked=await client.request(operating+"/runs/"+replacement+"/memberships/"+recipient,undefined,{method:"DELETE",headers});assert.equal(revoked.status,200);
  assert.equal((await reader.request(operating+"/runs/"+replacement+"/snapshot")).status,403,"The replacement independently denies before the held original reply is released.");
  assert.equal((await reader.request(root+"/context")).status,200,"Old run membership and scope remain current.");
  release();const result=await pending;
  t.diagnostic(JSON.stringify({status:result.status,privateReplacementReturned:!!result.body.snapshot,oldMembership:records.prepare("SELECT role,revoked FROM memberships WHERE run_id=? AND actor_id=?").get(created.body.runId,recipient),replacementMembership:records.prepare("SELECT role,revoked FROM memberships WHERE run_id=? AND actor_id=?").get(replacement,recipient)}));
  assert.equal(result.status,403,"Old-run authority cannot authorize replacement passenger bytes after replacement membership revocation.");assert.equal(result.body.snapshot,undefined);
  assert.equal(records.prepare("SELECT revoked FROM memberships WHERE run_id=? AND actor_id=?").get(replacement,recipient)!.revoked,1);assert.equal(records.prepare("SELECT revoked FROM memberships WHERE run_id=? AND actor_id=?").get(created.body.runId,recipient)!.revoked,0);
});

test("each required native whole-run read is independent of the movement-only Station view",async t=>{
  const reads=["flight.read","reservation.read","entitlement.read","passenger.read","acceptance.read","seat.read","document.read","output.read","bag.read","loading.read","boarding.read","closeout.read"];
  const provider:NonNullable<ProductPlatformConfig["rolloutProvider"]>={...rolloutProvider,async resolveBooleanEvaluation(key,value){return {value:["ui.lab","ui.home","ui.workspace-admin","ui.station-board"].includes(key)?true:value,reason:"STATIC"};}};
  const {lab,client,headers,workspaceId,accounts,configurationPath}=await nativeDeskFixture(t,[{username:"native.full.observer",role:"observer",capabilities:reads}],provider);
  await (await import("node:fs/promises")).writeFile(configurationPath,JSON.stringify({workspaceAdmin:{available:true,enabled:true},stationBoard:{available:true,enabled:true}}));
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const runId=created.body.runId,root=operating+"/runs/"+runId,actorId=accounts[0]!.actorId;
  const invitation=await client.request(root+"/invitations",{role:"observer"},{headers});assert.equal(invitation.status,201);
  const reader=new ProductClient(client.base);assert.equal((await reader.login(accounts[0]!.value.username,accounts[0]!.value.password)).status,200);const rh={"X-CSRF-Token":(await reader.session()).body.csrfToken};
  assert.equal((await reader.request(operating+"/invitations/redeem",{token:invitation.body.token},{headers:rh})).status,200);
  const before=snapshotSchema.parse((await reader.request(root+"/snapshot")).body);assert.equal(before.state.reservations.some(value=>value.locator==="D8RS5C"),true);assert.equal(before.state.flights.some(value=>value.id==="leg-102-20261004"),true);
  assert.equal((await reader.request(root+"/context")).body.runRole,"observer");
  const grant=async(capabilities:string[])=>{const result=await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"observer",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"],capabilities},{headers});assert.equal(result.status,201);};
  for(const missing of reads){
    await grant(reads.filter(value=>value!==missing));
    for(const path of ["/api/v1/app/workspaces/"+workspaceId+"/modules/home",root+"/context",root+"/snapshot",root+"/search?type=pnr&q=D8RS5C"]){const denied=await reader.request(path);assert.equal(denied.status,403,missing+" is required at "+path);assert.equal(denied.body.state,undefined);assert.equal(denied.body.reservations,undefined);}
  }
  await grant([]);assert.equal((await reader.request(root+"/snapshot")).status,403);
  await grant(["flight.read"]);assert.equal((await reader.request(root+"/search?q=Rios")).status,403);
  const movement=await reader.request("/api/v1/app/workspaces/"+workspaceId+"/station-board?runId="+runId+"&station=JFK&date=2026-10-04");assert.equal(movement.status,200,JSON.stringify(movement.body));assert.equal(movement.body.rows.some((row:{flight:{displayFlight:string}})=>row.flight.displayFlight==="LAB102"),true);assert.equal(movement.body.passengers,undefined);assert.equal(movement.body.reservations,undefined);
  await grant(reads);assert.equal((await reader.request(root+"/context")).body.runRole,"observer");assert.equal((await reader.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers:rh})).status,403);
  const devices=await reader.request(root+"/workstations");assert.equal(devices.status,200);assert.deepEqual(devices.body.workstations,[]);
  const actual=snapshotSchema.parse((await reader.request(root+"/snapshot")).body);assert.deepEqual(actual.state.passengerLegs,before.state.passengerLegs);assert.deepEqual(actual.state.seats,before.state.seats);assert.deepEqual(actual.state.audit,before.state.audit);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{assert.equal(db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,0);assert.equal(db.prepare("SELECT COUNT(*) AS count FROM workstations WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,0);}finally{db.close();}
  t.diagnostic(JSON.stringify({omittedReads:reads,explicitEmptyDenied:true,movementOnlyRows:movement.body.rows.length,observerWorkstations:devices.body.workstations.length,passengers:actual.state.passengers.length,reservations:actual.state.reservations.length}));
});

test("the shared native command supplies the existing party receipt and feedback contract without continuing an uncertain original",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const runId=created.body.runId,root=operating+"/runs/"+runId;
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const submitted:{operationId:string;command:string;workstationId:string;payload:Record<string,unknown>;expected:Record<string,number>}[]=[];
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{
    if(new URL(String(url)).pathname===root+"/commands"&&init?.method==="POST"){
      const envelope=JSON.parse(String(init.body));
      if(envelope.command==="checkIn"){
        submitted.push(envelope);
        if(submitted.length===3){const fault=await client.request(root+"/commands",{operationId:randomUUID(),command:"loseNextReply",workstationId:envelope.workstationId,expected:{},payload:{workstationId:envelope.workstationId}},{headers});assert.equal(fault.status,200);assert.equal(fault.body.outcome.status,"committed");}
      }
    }
    return fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});
  }});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(runId);assert.equal(runtime.snapshot().phase,"ready");
  const pause=await runtime.command("pause");
  assert.equal(originals.snapshot()[0]!.receipt!.outcome.status,"committed");assert.equal(originals.snapshot()[0]!.state,"terminal");t.diagnostic(JSON.stringify({actualNativePause:originals.snapshot()[0]!.receipt!.outcome.status,returnedKind:typeof pause}));
  assert.ok(pause,"A real committed native command must return its matched Receipt to shared consumers.");assert.equal(pause.outcome.status,"committed");assert.equal(pause.command,"pause");assert.equal(originals.snapshot()[0]!.receipt!.operationId,pause.operationId);
  const before=runtime.snapshot().view!.snapshot,eligible=before.state.passengerLegs.filter(leg=>leg.flightLegId==="leg-102-20261004"&&!leg.accepted&&leg.seat&&!leg.hold).slice(0,4);assert.equal(eligible.length,4);
  const targets=eligible.map((leg,index)=>({passengerLegId:leg.id,name:before.state.passengers.find(person=>person.id===leg.passengerId)!.givenName,revision:leg.revision+(index===0?99:0)}));
  let rows:PartyResult[]=[],completed:string[]=[];
  const controller:PartyCheckInController={initialize:initial=>{rows=initial;},update:(id,patch)=>{rows=rows.map(row=>row.passengerLegId===id?{...row,...patch}:row);},committed:id=>{completed.push(id);},command:runtime.command.bind(runtime)};
  await checkInParty(targets,controller);
  assert.deepEqual(rows.map(row=>row.status),["Review required","Completed","Unconfirmed","Not attempted"]);assert.deepEqual(completed,[targets[1]!.passengerLegId]);assert.equal(submitted.length,3);
  assert.deepEqual(submitted.map(value=>[value.command,value.payload.passengerLegId,value.expected.passengerLegRevision]),targets.slice(0,3).map(value=>["checkIn",value.passengerLegId,value.revision]));
  for(let index=0;index<3;index++)assert.equal(rows[index]!.operationId,submitted[index]!.operationId,"Feedback publishes each exact retained original before dispatch.");
  const uncertain=originals.snapshot().find(row=>row.envelope.operationId===submitted[2]!.operationId)!;assert.equal(uncertain.state,"uncertain");assert.deepEqual(uncertain.envelope,submitted[2]);
  const recorded=await client.request(root+"/snapshot");assert.equal(recorded.status,200);const actual=snapshotSchema.parse(recorded.body);
  assert.deepEqual(eligible.map(leg=>actual.state.passengerLegs.find(value=>value.id===leg.id)!.accepted),[false,true,true,false]);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const counts=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,state:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId)});
    const beforeResolve=counts();assert.equal(beforeResolve.receipts,5);
    const recovered=await originals.resolve(uncertain);assert.equal(recovered!.operationId,submitted[2]!.operationId);assert.equal(recovered!.outcome.status,"committed");assert.deepEqual(counts(),beforeResolve);assert.equal(submitted.length,3);
  }finally{db.close();}
  t.diagnostic(JSON.stringify({statuses:rows.map(row=>row.status),submittedCheckIns:submitted.length,accepted:eligible.map(leg=>actual.state.passengerLegs.find(value=>value.id===leg.id)!.accepted),recoveredOriginalOnly:true}));
});

test("a real native pending clock original returns null and fences the next dispatch until exact recovery",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const runId=created.body.runId,root=operating+"/runs/"+runId;
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const requests:{method:string;path:string}[]=[],stages:string[]=[];
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{
    const path=new URL(String(url)).pathname;requests.push({method:init?.method??"GET",path});
    const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});
    if(path===root+"/commands"&&JSON.parse(String(init?.body)).command==="step"){assert.equal(response.status,202);const actual=await response.clone().json();assert.equal(actual.outcome.status,"pending");stages.push("actual native202 pending");}
    return response;
  }});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(runId);assert.equal(runtime.snapshot().phase,"ready");
  let started="",unconfirmed=0,blocked="";
  const result=await runtime.command("step",{},{},{started:envelope=>{started=envelope.operationId;assert.equal(originals.snapshot().find(row=>row.envelope.operationId===started)!.state,"uncertain");assert.equal(Object.isFrozen(envelope),true);stages.push("persisted before dispatch");},unconfirmed:()=>{unconfirmed++;}});
  assert.equal(result,null,"Pending is not a terminal receipt for a sequential consumer.");assert.equal(unconfirmed,1);assert.deepEqual(stages,["persisted before dispatch","actual native202 pending"]);
  const pending=originals.snapshot().find(row=>row.envelope.operationId===started)!;assert.equal(pending.state,"pending");assert.equal(pending.receipt!.outcome.status,"pending");
  const beforeBlocked=requests.length;
  assert.equal(await runtime.command("pause",{},{},{failed:message=>{blocked=message;}}),null);assert.match(blocked,/Resolve the original/);assert.equal(requests.length,beforeBlocked);assert.equal(originals.snapshot().length,1);
  let terminal=await client.request(root+"/operations/"+started);
  for(let count=0;terminal.body.outcome.status==="pending"&&count<30;count++)terminal=await client.request(root+"/operations/"+started);
  assert.equal(terminal.body.outcome.status,"committed");
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const counts=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,run:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId)});
    const before=counts(),start=requests.length,recovered=await originals.resolve(pending);
    assert.equal(recovered!.outcome.status,"committed");assert.equal(recovered!.operationId,started);assert.deepEqual(requests.slice(start),[{method:"GET",path:operating+"/originals/runs/"+runId+"/operations/"+started}]);assert.deepEqual(counts(),before);
  }finally{db.close();}
  assert.equal(originals.snapshot()[0]!.state,"terminal");const next=await runtime.command("pause");assert.equal(next!.outcome.status,"committed");assert.equal(originals.snapshot().length,2);
  t.diagnostic(JSON.stringify({actualPending202:true,pendingReturnedNull:result===null,unconfirmedFeedback:unconfirmed,nextDispatchBlockedWithoutIO:true,recoveredOriginalOnly:true}));
});

test("a newer native visibility version retires private selection while an unchanged refresh preserves its draft",async t=>{
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}})});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const before=runtime.snapshot(),reservation=before.view!.snapshot.state.reservations.find(value=>value.locator==="D8RS5C")!;
  runtime.selection.selectReservation(before.view!.snapshot,reservation.id);runtime.selection.updateDraft({q:"Newer private query"});runtime.selection.rememberScroll("private-task",{top:413,left:87});
  const original=originals.retain({kind:"run-command",realm:"named",actorId,tenantId,workspaceId,runId:created.body.runId,sourceGeneration:0,envelope:{operationId:randomUUID(),command:"pause",workstationId:before.workstation!.workstationId,expected:{},payload:{}},naming:null});
  const feature=runtime.resource("home"),lease=feature.capture();let retired=0;feature.own(()=>{retired++;});
  assert.equal(await runtime.refresh(),true);assert.equal(runtime.selection.snapshot().draft.q,"Newer private query");assert.equal(runtime.selection.snapshot().reservationId,reservation.id);assert.equal(lease.isCurrent(),true);
  const repeated=await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"facilitator",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"]},{headers});assert.equal(repeated.status,201);
  const current=await client.request(operating+"/runs/"+created.body.runId+"/context");assert.equal(current.status,200);assert.equal(current.body.runRole,"facilitator");assert.ok(current.body.visibilityVersion>before.context!.visibilityVersion);
  assert.equal(await runtime.refresh(),false);assert.equal(runtime.snapshot().phase,"blocked");assert.equal(runtime.snapshot().view,null);assert.equal(runtime.snapshot().context,null);assert.equal(runtime.snapshot().workstation,null);assert.equal(lease.isCurrent(),false);assert.equal(retired,1);
  t.diagnostic(JSON.stringify({oldVersion:before.context!.visibilityVersion,currentVersion:current.body.visibilityVersion,phase:runtime.snapshot().phase,retired,privateQueryRetained:runtime.selection.snapshot().draft.q!=="",privateReservationRetained:runtime.selection.snapshot().reservationId!==""}));
  assert.equal(runtime.selection.snapshot().draft.q,"","Visibility replacement must clear the former private selection owner.");assert.equal(runtime.selection.snapshot().reservationId,"");assert.deepEqual(runtime.selection.snapshot().selectedLegIds,[]);assert.deepEqual(runtime.selection.snapshot().recent,[]);assert.deepEqual(runtime.selection.snapshot().scroll,{});
  assert.equal(originals.snapshot().length,1);assert.equal(originals.snapshot()[0]!.state,"uncertain");assert.deepEqual(originals.snapshot()[0]!.envelope,original.envelope);
});

test("an unrecognized stored original remains byte intact and blocks native dispatch instead of being silently replaced",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let commandRequests=0;const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>{if(new URL(String(url)).pathname.endsWith("/commands"))commandRequests++;return fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});}});
  const key="airline-original-runs-v1:named:"+actorId,raw=JSON.stringify([{kind:"unrecognized-original-kind",realm:"named",actorId,workspaceId,runId:created.body.runId,opaqueOriginalReference:"retain-this-original-without-interpreting-it"}]);
  const values=new Map<string,string>([[key,raw]]),writes:string[]=[],storage={getItem:(name:string)=>values.get(name)??null,setItem:(name:string,value:string)=>{writes.push(name);values.set(name,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});assert.equal(originals.snapshot().length,0,"An unrecognized record must not become a guessed operation or another actor's visible original.");
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const totals=()=>({run:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(created.body.runId),receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,created.body.runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(created.body.runId)!.count});
    const before=totals();let failure="";
    const result=await runtime.command("pause",{},{},{failed:message=>{failure=message;}}),after=totals();
    t.diagnostic(JSON.stringify({rawIndexPreserved:storage.getItem(key)===raw,originalIndexWrites:writes.filter(name=>name===key).length,commandRequests,receiptDelta:Number(after.receipts)-Number(before.receipts)}));
    assert.equal(result,null,"Unreadable original identity must block before a new command dispatch.");assert.match(failure,/stored original index cannot be read/);assert.equal(commandRequests,0);assert.equal(storage.getItem(key)===raw,true);assert.equal(writes.filter(name=>name===key).length,0);assert.deepEqual(after,before);
  }finally{db.close();}
});

test("closing the native run owner removes its private projections and resources while retaining independent originals",async t=>{
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const paths:string[]=[],transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>{paths.push(new URL(String(url)).pathname);return fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});}});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const before=runtime.snapshot(),reservation=before.view!.snapshot.state.reservations.find(value=>value.locator==="D8RS5C")!;
  runtime.selection.selectReservation(before.view!.snapshot,reservation.id);runtime.selection.updateDraft({q:"Private former task"});runtime.selection.rememberScroll("former-task",{top:231,left:13});
  const committed=await runtime.command("pause");assert.equal(committed!.outcome.status,"committed");const original=originals.snapshot()[0]!;
  const resource=runtime.resource("home"),lease=resource.capture();let retired=0;resource.own(()=>{retired++;});
  runtime.dispose();
  t.diagnostic(JSON.stringify({phase:runtime.snapshot().phase,privateProjectionRetained:runtime.snapshot().view!==null,privateSelectionRetained:runtime.selection.snapshot().reservationId!=="",leaseCurrent:lease.isCurrent(),retired}));
  assert.equal(runtime.snapshot().view,null,"A retained reference to a closed run owner must not expose its former private projection.");assert.equal(runtime.snapshot().context,null);assert.equal(runtime.snapshot().workstation,null);assert.deepEqual(runtime.snapshot().runs,[]);assert.equal(runtime.snapshot().phase,"idle");
  assert.equal(runtime.selection.snapshot().draft.q,"");assert.equal(runtime.selection.snapshot().reservationId,"");assert.deepEqual(runtime.selection.snapshot().scroll,{});assert.equal(lease.isCurrent(),false);assert.equal(retired,1);
  const start=paths.length;await assert.rejects(runtime.attach(created.body.runId));assert.equal(paths.length,start,"Closed owners cannot start another request.");
  assert.equal(originals.snapshot().length,1);const receipt=await originals.resolve(original);assert.equal(receipt!.operationId,committed!.operationId);assert.equal(receipt!.outcome.status,"committed");
  assert.deepEqual(paths.slice(start),[operating+"/originals/runs/"+created.body.runId+"/operations/"+committed!.operationId]);
});

test("a held native registration cannot promote over the newer exact cached workstation intent",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId,root=operating+"/runs/"+runId;
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let entered!:()=>void,release!:()=>void,held=false;const reached=new Promise<void>(resolve=>{entered=resolve;}),barrier=new Promise<void>(resolve=>{release=resolve;});t.after(async()=>{release();});
  const requests:string[]=[],transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{
    const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});
    if(new URL(String(url)).pathname===root+"/workstations"&&init?.method==="POST"){const body=JSON.parse(String(init.body));requests.push(body.station);if(body.station==="BOS"){assert.equal(response.status,201);const actual=await response.clone().json();assert.equal(actual.workstation.station,"BOS");held=true;entered();await barrier;}}
    return response;
  }});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(runId);assert.equal(runtime.snapshot().phase,"ready");const jfk=runtime.snapshot().workstation!;assert.equal(jfk.station,"JFK");
  const old=runtime.register("lobby","BOS");void old.catch(()=>{});await reached;assert.equal(held,true);const newer=await runtime.register("lobby","JFK");assert.equal(newer.workstationId,jfk.workstationId);assert.equal(runtime.snapshot().workstation!.workstationId,jfk.workstationId);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const totals=()=>({workstations:db.prepare("SELECT id,mode,actor_id FROM workstations WHERE run_id=? ORDER BY id").all(runId),receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=?").get(runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count});
    const before=totals();release();const bos=await old;assert.equal(bos.station,"BOS");assert.equal(bos.mode,"lobby");assert.deepEqual(totals(),before);assert.deepEqual(requests,["JFK","BOS"],"Returning to an owned cached registration must not register a third device.");
    t.diagnostic(JSON.stringify({heldNative201:true,latestIntent:"JFK",actualPromotedStation:runtime.snapshot().workstation!.station,registrationEffects:requests.length}));
    assert.equal(runtime.snapshot().workstation!.workstationId,jfk.workstationId,"An older real response may populate the run cache but cannot promote over the newer navigation intent.");
    const cachedBos=await runtime.register("lobby","BOS");assert.equal(cachedBos.workstationId,bos.workstationId);assert.equal(runtime.snapshot().workstation!.workstationId,bos.workstationId);assert.equal(requests.length,2);
  }finally{db.close();}
});

test("held original bytes cannot settle across exact native device replacement and a revoked device cannot recover them",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId,root=operating+"/runs/"+runId;
  const ws=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(ws.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});t.after(async()=>{identity.close();});
  let entered!:()=>void,release!:()=>void,hold=true,activeClient=client,csrf=headers["X-CSRF-Token"];const reached=new Promise<void>(resolve=>{entered=resolve;}),barrier=new Promise<void>(resolve=>{release=resolve;});t.after(async()=>{release();});
  const methods:string[]=[],transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>csrf,fetch:async(url,init)=>{
    methods.push(init!.method!);const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:activeClient.cookie,Origin:testOrigin}});
    if(hold){hold=false;assert.equal(response.status,200);const bytes=await response.clone().json();assert.equal(bytes.actorId,actorId);assert.equal(bytes.receipt.outcome.status,"committed");entered();await barrier;}
    return response;
  }});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage}),envelope={operationId:randomUUID(),command:"pause" as const,workstationId:ws.body.workstationId,expected:{},payload:{}};
  const original=originals.retain({kind:"run-command",realm:"named",actorId,tenantId,workspaceId,runId,sourceGeneration:0,envelope,naming:null});const committed=await client.request(root+"/commands",envelope,{headers});assert.equal(committed.status,200);
  const second=new ProductClient(client.base);assert.equal((await second.login()).status,200);const secondHeaders={"X-CSRF-Token":(await second.session()).body.csrfToken};
  const recovery=originals.resolve(original),stale=assert.rejects(recovery,/original client context is no longer current/);await reached;
  const revokedCookie=client.cookie;assert.equal((await client.request("/api/auth/sign-out",{})).status,200);client.cookie=revokedCookie;assert.equal((await client.session()).status,401);assert.equal((await second.session()).status,200);
  activeClient=second;csrf=secondHeaders["X-CSRF-Token"];identity.replace({...identity.capture().context,credentialReference:csrf});release();await stale;
  assert.equal(originals.snapshot()[0]!.state,"uncertain");assert.deepEqual(originals.snapshot()[0]!.envelope,envelope);assert.equal(originals.snapshot()[0]!.receipt,undefined);
  activeClient=client;csrf=headers["X-CSRF-Token"];identity.replace({...identity.capture().context,credentialReference:csrf});await assert.rejects(originals.resolve(original),/sign in|session|authentication/i);assert.equal(originals.snapshot()[0]!.state,"uncertain");assert.deepEqual(originals.snapshot()[0]!.envelope,envelope);
  activeClient=second;csrf=secondHeaders["X-CSRF-Token"];identity.replace({...identity.capture().context,credentialReference:csrf});
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const totals=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,run:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId)});
    const before=totals(),receipt=await originals.resolve(original);assert.deepEqual(receipt,committed.body);assert.deepEqual(totals(),before);assert.deepEqual(methods,["GET","GET","GET"]);
  }finally{db.close();}
  t.diagnostic(JSON.stringify({actualHeldOldDevice200:true,lateBytesInstalled:false,revokedDeviceDenied:true,currentSameActorExactLookup:true,methods}));
});

test("native commands recheck the exact credential after an incomplete body and after waiting in the run queue",async t=>{
  let armed=false,evaluations=0,bodyAdmitted!:()=>void,queueHeld!:()=>void,secondAdmitted!:()=>void,release!:()=>void;
  const bodyReady=new Promise<void>(resolve=>{bodyAdmitted=resolve;}),queueReady=new Promise<void>(resolve=>{queueHeld=resolve;}),secondReady=new Promise<void>(resolve=>{secondAdmitted=resolve;}),barrier=new Promise<void>(resolve=>{release=resolve;});
  let phase:"body"|"queue"="body";
  const provider:NonNullable<ProductPlatformConfig["rolloutProvider"]>={...rolloutProvider,async resolveBooleanEvaluation(key,value){
    if(armed&&key==="ui.home"){evaluations++;if(phase==="body"&&evaluations===1)bodyAdmitted();if(phase==="queue"&&evaluations===2){queueHeld();await barrier;}if(phase==="queue"&&evaluations===3)secondAdmitted();}
    return {value:key==="ui.lab"||key==="ui.home"||key==="ui.workspace-admin"?true:value,reason:"STATIC"};
  }};
  t.after(async()=>{release();});const {lab,client,headers,workspaceId,actorId}=await nativeDeskFixture(t,[],provider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId,root=operating+"/runs/"+runId;
  const ws=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(ws.status,201);
  const second=new ProductClient(client.base);assert.equal((await second.login()).status,200);const secondHeaders={"X-CSRF-Token":(await second.session()).body.csrfToken};
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const totals=()=>({run:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId),receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count});
    const envelope={operationId:randomUUID(),command:"pause",workstationId:ws.body.workstationId,expected:{},payload:{}},encoded=JSON.stringify(envelope),beforeBody=totals();armed=true;
    let request!:ReturnType<typeof httpRequest>;const bodyResponse=new Promise<number>((resolve,reject)=>{
      request=httpRequest(client.base+root+"/commands",{method:"POST",signal:AbortSignal.timeout(5000),headers:{Cookie:client.cookie,Origin:testOrigin,"Content-Type":"application/json","Content-Length":Buffer.byteLength(encoded),...headers}},response=>{response.resume();response.on("end",()=>resolve(response.statusCode!));});request.on("error",reject);request.write(encoded.slice(0,-1));
    });void bodyResponse.catch(()=>{});t.after(async()=>{request.destroy();});await bodyReady;
    assert.equal((await client.request("/api/auth/sign-out",{})).status,200);request.end(encoded.slice(-1));assert.equal(await bodyResponse,401);assert.deepEqual(totals(),beforeBody);assert.equal((await second.session()).status,200);
    phase="queue";evaluations=0;const beforeQueue=totals();
    const first=second.request(root+"/commands",{...envelope,operationId:randomUUID()},{headers:secondHeaders});await queueReady;
    const queued=second.request(root+"/commands",{...envelope,operationId:randomUUID(),command:"resume"},{headers:secondHeaders});await secondReady;
    assert.equal((await second.request("/api/auth/sign-out",{})).status,200);release();const outcomes=await Promise.all([first,queued]);assert.deepEqual(outcomes.map(value=>value.status),[401,401]);assert.deepEqual(totals(),beforeQueue);
    t.diagnostic(JSON.stringify({incompleteBodyDenied401:true,queuedStatuses:outcomes.map(value=>value.status),receiptDelta:Number(totals().receipts)-Number(beforeBody.receipts),effectStateUnchanged:true}));
  }finally{db.close();}
});

test("an actual native lost reply remains exactly recoverable across forced and graceful service process restarts",async t=>{
  let server:Awaited<ReturnType<typeof startProcess>>|undefined;t.after(async()=>{await server?.stop("SIGKILL");});
  const {lab,client,headers,workspaceId,actorId,tenantId,configurationPath}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId;
  await lab.stop();await writeFile(configurationPath,JSON.stringify({lab:{available:true,enabled:true},home:{available:true,enabled:true},workspaceAdmin:{available:true,enabled:true}}));
  const environment={OPS_PRODUCT_AUTH_ENABLED:"true",OPS_AUTH_SECRET:productSecret,OPS_PRODUCT_PLATFORM_CONFIG_PATH:configurationPath};
  server=await startProcess(lab.databasePath,undefined,testOrigin,environment);client.base=server.base;
  assert.equal((await client.session()).status,200);assert.equal((await client.request(operating+"/runs/"+runId+"/context")).status,200);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const paths:string[]=[],transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>{paths.push(init!.method+" "+new URL(String(url)).pathname);return fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});}});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage}),runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});runtime.pauseSubscription(true);await runtime.attach(runId);assert.equal(runtime.snapshot().phase,"ready");
  assert.equal((await runtime.command("loseNextReply",{workstationId:runtime.snapshot().workstation!.workstationId}))!.outcome.status,"committed");
  assert.equal(await runtime.command("pause"),null,"The actual declared-length truncation cannot become a terminal command result.");const original=originals.snapshot().find(row=>row.envelope.command==="pause")!;assert.equal(original.state,"uncertain");assert.equal(original.receipt,undefined);runtime.dispose();
  const beforeDatabase=new DatabaseSync(lab.databasePath,{readOnly:true});let before;try{before={run:beforeDatabase.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId),receipts:beforeDatabase.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:beforeDatabase.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:beforeDatabase.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,journalRows:beforeDatabase.prepare("SELECT sequence,event FROM journal WHERE run_id=? ORDER BY sequence").all(runId)};assert.equal(before.receipts,2);}finally{beforeDatabase.close();}
  const port=server.port,firstPid=server.child.pid;await server.stop("SIGKILL");server=await startProcess(lab.databasePath,port,testOrigin,environment);assert.notEqual(server.child.pid,firstPid);assert.equal((await client.session()).status,200);
  const reloaded=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});assert.equal(reloaded.snapshot().find(row=>row.envelope.operationId===original.envelope.operationId)!.state,"uncertain");
  const check=()=>{const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{return {run:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId),receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,journalRows:db.prepare("SELECT sequence,event FROM journal WHERE run_id=? ORDER BY sequence").all(runId)};}finally{db.close();}};
  const forced=check();assert.equal(forced.receipts,before.receipts);assert.equal(forced.intents,before.intents);assert.equal(forced.run!.state,before.run!.state);assert.equal(forced.run!.pending,before.run!.pending);assert.equal(forced.journal,Number(before.journal)+1);assert.equal(forced.run!.sequence,Number(before.run!.sequence)+1);assert.deepEqual(forced.journalRows.slice(0,before.journalRows.length),before.journalRows);
  const forcedClock=JSON.parse(String(forced.run!.clock));assert.equal(forcedClock.state,"paused");assert.equal(forcedClock.reason,"Paused after restart");assert.equal(forcedClock.simulationTime,JSON.parse(String(before.run!.clock)).simulationTime);
  const start=paths.length,recovered=await reloaded.resolve(reloaded.snapshot().find(row=>row.envelope.operationId===original.envelope.operationId)!);assert.equal(recovered!.outcome.status,"committed");assert.equal(recovered!.operationId,original.envelope.operationId);assert.deepEqual(check(),forced,"Exact recovery cannot change post-restart effects.");
  const forcedPid=server.child.pid;await server.stop("SIGTERM");server=await startProcess(lab.databasePath,port,testOrigin,environment);assert.notEqual(server.child.pid,forcedPid);assert.equal((await client.session()).status,200);
  const graceful=check();assert.equal(graceful.receipts,forced.receipts);assert.equal(graceful.intents,forced.intents);assert.equal(graceful.run!.state,forced.run!.state);assert.equal(graceful.run!.pending,forced.run!.pending);assert.equal(graceful.run!.clock,forced.run!.clock);assert.equal(graceful.journal,Number(forced.journal)+2);assert.equal(graceful.run!.sequence,Number(forced.run!.sequence)+2);assert.deepEqual(graceful.journalRows.slice(0,forced.journalRows.length),forced.journalRows);
  const recoveries=graceful.journalRows.slice(before.journalRows.length).map(row=>journalEventSchema.parse(JSON.parse(String(row.event))));assert.deepEqual(recoveries.map(event=>event.type),["run.recovered","clock.changed","run.recovered"]);assert.deepEqual(recoveries.map(event=>event.clock?.reason),["Paused after restart","Paused for shutdown","Paused after restart"]);assert.ok(recoveries.every(event=>event.changes.updates.length===0&&event.changes.tombstones.length===0&&event.clock?.state==="paused"&&event.clock.simulationTime===forcedClock.simulationTime));
  assert.deepEqual(await reloaded.resolve(reloaded.snapshot().find(row=>row.envelope.operationId===original.envelope.operationId)!),recovered);assert.deepEqual(check(),graceful);
  assert.deepEqual(paths.slice(start),Array(2).fill("GET "+operating+"/originals/runs/"+runId+"/operations/"+original.envelope.operationId));
  t.diagnostic(JSON.stringify({actualLostReply:true,forcedRestart:"SIGKILL",gracefulRestart:"SIGTERM",distinctProcessIds:true,originalLookupCount:2,commandResends:0,durableCommandEffectsUnchanged:true,journalPrefixRetained:true,establishedClockEvents:recoveries.map(event=>({type:event.type,reason:event.clock!.reason}))}));
});

test("native run authority distinguishes admin discovery, full observers, ordinary agents and whole departure carrier grants",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId,accounts}=await nativeDeskFixture(t,[{username:"native.role.agent",role:"airport-agent"},{username:"native.role.observer",role:"observer",capabilities:[...FULL_RUN_READ_CAPABILITIES]},{username:"native.role.admin",role:"airport-agent"}], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId,root=operating+"/runs/"+runId,snapshot=snapshotSchema.parse(created.body);
  const agent=new ProductClient(client.base);assert.equal((await agent.login(accounts[0]!.value.username,accounts[0]!.value.password)).status,200);const agentHeaders={"X-CSRF-Token":(await agent.session()).body.csrfToken};
  assert.equal((await agent.request(root+"/context")).status,403,"A full workspace grant still needs actual current run membership.");
  const deniedCreate=await agent.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers:agentHeaders});assert.equal(deniedCreate.status,403);assert.equal(deniedCreate.body.error.code,"FACILITATOR_REQUIRED");
  const invite=await client.request(root+"/invitations",{role:"airport-agent"},{headers});assert.equal(invite.status,201);assert.equal((await agent.request(operating+"/invitations/redeem",{token:invite.body.token},{headers:agentHeaders})).status,200);
  const current=await agent.request(root+"/context");assert.equal(current.status,200);assert.equal(current.body.runRole,"airport-agent");
  const registration=await agent.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers:agentHeaders});assert.equal(registration.status,201);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const totals=()=>({run:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId),receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=?").get(runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE run_id=?").get(runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count});
    const before=totals();assert.equal(db.prepare("SELECT role FROM memberships WHERE run_id=? AND actor_id=?").get(runId,accounts[0]!.actorId)!.role,"airport-agent");
    for(const command of ["pause","reset"]){const denied=await agent.request(root+"/commands",{operationId:randomUUID(),command,workstationId:registration.body.workstationId,expected:{},payload:{}},{headers:agentHeaders});assert.equal(denied.status,403);assert.equal(denied.body.error.code,"MODULE_ACCESS_DENIED");}
    assert.deepEqual(totals(),before);
  }finally{db.close();}
  const observer=new ProductClient(client.base);assert.equal((await observer.login(accounts[1]!.value.username,accounts[1]!.value.password)).status,200);const observerHeaders={"X-CSRF-Token":(await observer.session()).body.csrfToken};
  const observerInvite=await client.request(root+"/invitations",{role:"observer"},{headers});assert.equal(observerInvite.status,201);assert.equal((await observer.request(operating+"/invitations/redeem",{token:observerInvite.body.token},{headers:observerHeaders})).status,200);assert.equal((await observer.request(root+"/context")).body.runRole,"observer");assert.equal((await observer.request(root+"/snapshot")).status,200);assert.equal((await observer.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers:observerHeaders})).status,403);assert.deepEqual((await observer.request(root+"/workstations")).body.workstations,[]);
  assert.equal((await client.request(platform+"/tenants/"+tenantId+"/memberships",{actorId:accounts[2]!.actorId,role:"tenant-admin"},{headers})).status,201);assert.equal((await client.request(platform+"/workspaces/"+workspaceId+"/grants/"+accounts[2]!.actorId,undefined,{method:"DELETE",headers})).status,200);
  const admin=new ProductClient(client.base);assert.equal((await admin.login(accounts[2]!.value.username,accounts[2]!.value.password)).status,200);assert.equal((await admin.request(platform+"/tenants/"+tenantId+"/workspaces")).status,200);const adminDenied=await admin.request(root+"/snapshot");assert.equal(adminDenied.status,403);assert.equal(adminDenied.body.error.code,"RUN_SCOPE_REQUIRED");assert.equal(adminDenied.body.state,undefined);
  const departures=[...new Set(snapshot.state.flights.map(flight=>flight.departureStation))],arrivals=[...new Set(snapshot.state.flights.map(flight=>flight.arrivalStation))];assert.ok(departures.some(station=>!arrivals.includes(station)));
  const primaryRegistration=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(primaryRegistration.status,201);
  assert.equal((await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"airport-agent",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"]},{headers})).status,201);const downgraded=await client.request(root+"/context");assert.equal(downgraded.status,200);assert.equal(downgraded.body.runRole,"airport-agent");
  const formerFacilitator=new DatabaseSync(lab.databasePath,{readOnly:true});try{assert.equal(formerFacilitator.prepare("SELECT role FROM memberships WHERE run_id=? AND actor_id=?").get(runId,actorId)!.role,"facilitator");const before=formerFacilitator.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId),receipts=formerFacilitator.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=?").get(runId);for(const command of ["pause","reset"]){assert.equal((await client.request(root+"/commands",{operationId:randomUUID(),command,workstationId:primaryRegistration.body.workstationId,expected:{},payload:{}},{headers})).status,403);}assert.deepEqual(formerFacilitator.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId),before);assert.deepEqual(formerFacilitator.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=?").get(runId),receipts);}finally{formerFacilitator.close();}
  const setScope=(airlines:string[],stations:string[])=>client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"facilitator",airlines,stations},{headers});
  assert.equal((await setScope(["LAB"],departures)).status,201);assert.equal((await client.request(root+"/snapshot")).status,200,"Whole-run admission uses each actual departure, without requiring every destination.");
  assert.equal((await setScope(["LAB"],arrivals)).status,201);const destinationOnly=await client.request(root+"/snapshot");assert.equal(destinationOnly.status,403);assert.equal(destinationOnly.body.error.code,"OPERATIONAL_SCOPE_REQUIRED");assert.equal(destinationOnly.body.state,undefined);
  const carrierWorkspace=await client.request(platform+"/tenants/"+tenantId+"/workspaces",{name:"Explicit carrier authority lab",mode:"demo",airlines:["LAB","ZZZ"],stations:["JFK","ATL","BOS","ORD","LAX"]},{headers});assert.equal(carrierWorkspace.status,201);
  const carrierGrant=(airlines:string[])=>client.request(platform+"/workspaces/"+carrierWorkspace.body.id+"/grants",{actorId,role:"facilitator",airlines,stations:["JFK","ATL","BOS","ORD","LAX"]},{headers});assert.equal((await carrierGrant(["LAB","ZZZ"])).status,201);
  const carrierRun=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId:carrierWorkspace.body.id},{headers});assert.equal(carrierRun.status,201);assert.equal((await carrierGrant(["ZZZ"])).status,201);
  const carrierDenied=await client.request(operating+"/runs/"+carrierRun.body.runId+"/snapshot");assert.equal(carrierDenied.status,403);assert.equal(carrierDenied.body.error.code,"OPERATIONAL_SCOPE_REQUIRED");assert.equal(carrierDenied.body.state,undefined);
  t.diagnostic(JSON.stringify({ordinaryAgentCreate403:true,storedFacilitatorDowngradedTo:"airport-agent",clockAndReset403NoEffects:true,fullObserverRead200NoRegistration:true,adminDiscovery200RunRead403:true,completeDeparturesRead200:true,destinationOnly403:true,wrongCarrier403:true}));
});

test("a definite native search read denial retires its former protected run frame and feature leases immediately",async t=>{
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId;
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let denied=false;const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});if(new URL(String(url)).pathname.endsWith("/search")){assert.equal(response.status,403);assert.equal((await response.clone().json()).error.code,"FULL_RUN_READ_REQUIRED");denied=true;}return response;}});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage}),runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(runId);assert.equal(runtime.snapshot().phase,"ready");
  const workstation=runtime.snapshot().workstation!,original=originals.retain({kind:"run-command",realm:"named",actorId,tenantId,workspaceId,runId,sourceGeneration:0,envelope:{operationId:randomUUID(),command:"pause",workstationId:workstation.workstationId,expected:{},payload:{}},naming:null});
  const resource=runtime.resource("home"),lease=resource.capture();let retired=0;resource.own(()=>{retired++;});runtime.selection.updateDraft({q:"Former private query"});
  assert.equal((await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"facilitator",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"],capabilities:["flight.read"]},{headers})).status,201);
  await assert.rejects(runtime.search({q:"D8RS5C",station:"JFK",date:"2026-10-04",kind:"all"}));assert.equal(denied,true);
  t.diagnostic(JSON.stringify({actualNativeFullReadDenial403:true,phase:runtime.snapshot().phase,privateFrameRetained:runtime.snapshot().view!==null,leaseCurrent:lease.isCurrent(),retired}));
  assert.equal(runtime.snapshot().phase,"blocked");assert.equal(runtime.snapshot().view,null);assert.equal(runtime.snapshot().context,null);assert.equal(runtime.snapshot().workstation,null);assert.equal(lease.isCurrent(),false);assert.equal(retired,1);assert.equal(runtime.selection.snapshot().draft.q,"");assert.deepEqual(originals.snapshot()[0]!.envelope,original.envelope);assert.equal(originals.snapshot()[0]!.state,"uncertain");
});


test("a returned older native snapshot cannot replace newer matched receipt facts or same-run selection intent",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t, [], labRolloutProvider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let hold=false,release=()=>{},arrived=()=>{};const held=new Promise<void>(resolve=>{release=resolve;}),seen=new Promise<void>(resolve=>{arrived=resolve;});
  let returned:ReturnType<typeof snapshotSchema.parse>|undefined;
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{
    const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});
    if(hold&&new URL(String(url)).pathname===operating+"/runs/"+created.body.runId+"/snapshot"){
      assert.equal(response.status,200);returned=snapshotSchema.parse(await response.clone().json());hold=false;arrived();await held;
    }return response;
  }});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});runtime.pauseSubscription(true);
  let pending:Promise<boolean>|undefined;t.after(async()=>{release();runtime.dispose();if(pending)await pending;identity.close();});
  await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const originalFrame=runtime.snapshot().view!,flight=originalFrame.snapshot.state.flights[0]!,pnr=originalFrame.snapshot.state.reservations.find(value=>value.passengerIds.length>1)!;
  hold=true;pending=runtime.refresh();await seen;assert.equal(returned!.cursor.sequence,originalFrame.appliedSequence);
  const receipt=await runtime.command("changeGate",{flightLegId:flight.id,gate:"N26"},{flightRevision:flight.revision});assert.ok(receipt);assert.equal(receipt.outcome.status,"committed");
  assert.ok(receipt.committedCursor.sequence>returned!.cursor.sequence);
  const matched=runtime.snapshot().view!;assert.equal(matched.snapshot.state.flights.find(value=>value.id===flight.id)!.gate,"N26");
  assert.equal(matched.appliedSequence,originalFrame.appliedSequence,"A newer receipt still does not pretend that ordered delivery was complete.");
  runtime.selection.updateDraft({q:"newer-than-returned-snapshot",station:"BOS",date:"2026-10-05",kind:"pnr"});runtime.selection.selectReservation(matched.snapshot,pnr.id);
  const party=runtime.selection.snapshot().selectedLegIds;assert.ok(party.length>1);runtime.selection.setParty([party[1]!],party[1]!);runtime.selection.rememberScroll("lobby",{top:230,left:17});
  const newerSelection=structuredClone(runtime.selection.snapshot());
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});t.after(()=>db.close());
  const totals=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(created.body.runId)!.count,state:db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending FROM runs WHERE id=?").get(created.body.runId)});
  const before=totals();assert.equal(before.receipts,1);
  release();assert.equal(await pending,false,"A real earlier snapshot is below the newer matched receipt floor.");
  assert.deepEqual(runtime.snapshot().view,matched);assert.deepEqual(runtime.selection.snapshot(),newerSelection);assert.deepEqual(totals(),before,"Releasing stale bytes produces no second receipt, intent, journal effect, clock or state change.");
  const current=snapshotSchema.parse((await client.request(operating+"/runs/"+created.body.runId+"/snapshot")).body);assert.equal(current.state.flights.find(value=>value.id===flight.id)!.gate,"N26");assert.deepEqual(current.state.passengerLegs,created.body.state.passengerLegs);assert.deepEqual(current.state.seats,created.body.state.seats);
  assert.equal(originals.snapshot().length,1);assert.equal(originals.snapshot()[0]!.state,"terminal");assert.deepEqual(originals.snapshot()[0]!.receipt,receipt);
});

test("named recovery storage keeps exact originals but no protected check-in or reset observations through lookup withdrawal and reload", async t => {
  let enabled = true;
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, value) {
      return { value: key === "ui.lab" || key === "ui.home" || key === "ui.passenger-desk" ? enabled : key === "ui.workspace-admin" ? true : value, reason: "STATIC" };
    },
  };
  const { lab, client, headers, workspaceId, actorId, tenantId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const runId = created.body.runId, root = operating + "/runs/" + runId;
  const identity = new OperationalContext({ realm: "named", actorId, credentialReference: headers["X-CSRF-Token"], tenantId: null, workspaceId: null, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: null, moduleId: null });
  const requests: { method: string; path: string }[] = [];
  const transport = createOperationalTransport({
    realm: "named", origin: client.base, csrfToken: () => headers["X-CSRF-Token"],
    fetch: (url, init) => {
      requests.push({ method: init?.method ?? "GET", path: new URL(String(url)).pathname });
      return fetch(url, { ...init, headers: { ...init?.headers, Cookie: client.cookie, Origin: testOrigin } });
    },
  });
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const key = "airline-original-runs-v1:named:" + actorId;
  const originals = new OriginalOperations({ realm: "named", actorId, transport, capture: () => identity.capture(), storage });
  const runtime = new OperatingRuntime({ scope: { ...identity.capture().context, tenantId, workspaceId }, transport, originals, storage });
  t.after(() => runtime.dispose());
  runtime.pauseSubscription(true);
  await runtime.attach(runId);
  assert.equal(runtime.snapshot().phase, "ready");
  const before = runtime.snapshot().view!.snapshot;
  const leg = before.state.passengerLegs.find(value => value.flightLegId === before.state.flights[0]!.id && !value.accepted && value.seat && !value.hold)!;
  assert.ok(leg);
  const checkIn = await runtime.command("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: leg.revision });
  assert.ok(checkIn); assert.equal(checkIn.outcome.status, "committed");
  const documentChange = checkIn.changes.updates.find(value => value.collection === "boardingDocuments")!;
  assert.ok(documentChange && "token" in documentChange.entity, "The real check-in receipt must carry its protected document observation.");
  const documentToken = "token" in documentChange.entity ? documentChange.entity.token : "";
  assert.ok(documentToken);
  assert.ok(checkIn.changes.updates.some(value => value.collection === "passengerLegs" && value.entity.id === leg.id));
  const checkInOriginal = originals.snapshot().find(value => value.envelope.operationId === checkIn.operationId)!;
  assert.deepEqual(checkInOriginal.receipt, checkIn, "Authorized party consumers still receive the exact complete receipt.");
  const rejected = await runtime.command("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: Number.MAX_SAFE_INTEGER });
  assert.ok(rejected); assert.equal(rejected.outcome.status, "rejected");
  assert.ok(rejected.outcome.context?.passengerLegs?.some(value => value.id === leg.id), "The actual rejection carries protected current traveller facts.");
  const reset = await runtime.command("reset", { preset: "normal" });
  assert.ok(reset); assert.equal(reset.outcome.status, "committed"); assert.equal(reset.outcome.code, "RUN_REPLACED");
  assert.ok(reset.outcome.details?.snapshot, "The actual owner reset receipt includes the replacement private snapshot.");
  const resetSnapshot = snapshotSchema.parse(reset.outcome.details!.snapshot);
  assert.ok(resetSnapshot.state.passengers.length > 0);
  const settlementRaw = storage.getItem(key)!;
  assert.ok(settlementRaw);
  const oldExport = await client.request(root + "/export");
  assert.equal(oldExport.status, 200);
  const checkInExport = oldExport.body.commands.find((value: { input: { operationId: string } }) => value.input.operationId === checkIn.operationId);
  assert.deepEqual(checkInExport.outcome, checkIn);
  const independent: unknown[] = [];
  for (const receipt of [checkIn, rejected, reset]) {
    const reply = await client.request(operating + "/originals/runs/" + runId + "/operations/" + receipt.operationId);
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body.receipt, receipt);
    assert.deepEqual(reply.body.envelope, originals.snapshot().find(value => value.envelope.operationId === receipt.operationId)!.envelope);
    assert.equal(reply.body.actorId, actorId); assert.equal(reply.body.workspaceId, workspaceId);
    independent.push(reply.body);
  }
  const db = new DatabaseSync(lab.databasePath, { readOnly: true });
  t.after(() => db.close());
  const effects = () => ({
    receipts: db.prepare("SELECT operation_id,receipt FROM receipts WHERE run_id=? ORDER BY operation_id").all(runId),
    intents: db.prepare("SELECT operation_id,target,result FROM intents WHERE run_id=? ORDER BY operation_id").all(runId),
    journal: db.prepare("SELECT sequence,event FROM journal WHERE run_id=? ORDER BY sequence").all(runId),
    runs: db.prepare("SELECT id,(SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence,status,replacement FROM runs WHERE id IN (?,?) ORDER BY id").all(runId, resetSnapshot.runId),
  });
  const baseline = effects(), start = requests.length;
  enabled = false;
  assert.equal(await runtime.refresh(), false);
  assert.equal(runtime.snapshot().view, null);
  const lookup = await originals.resolve(checkInOriginal);
  assert.deepEqual(lookup, checkIn, "Current-authorized GET recovery returns the exact receipt even after Home rollout withdrawal.");
  const lookupRaw = storage.getItem(key)!;
  const narrowed = await client.request(platform + "/workspaces/" + workspaceId + "/grants", { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD", "LAX"], capabilities: ["flight.read"] }, { headers });
  assert.equal(narrowed.status, 201);
  await assert.rejects(originals.resolve(originals.snapshot().find(value => value.envelope.operationId === reset.operationId)!), error => error instanceof Error && "status" in error && error.status === 403);
  const withdrawnRaw = storage.getItem(key)!;
  const reloaded = new OriginalOperations({ realm: "named", actorId, transport, capture: () => identity.capture(), storage });
  assert.equal(reloaded.problem(), null);
  assert.equal(reloaded.snapshot().length, 3);
  assert.deepEqual(reloaded.snapshot().map(value => value.envelope), originals.snapshot().map(value => value.envelope));
  assert.ok(!requests.slice(start).some(value => value.method !== "GET"), "Withdrawal and recovery never resend any original or replacement UUID.");
  assert.deepEqual(effects(), baseline, "Lookup, withdrawal and reload add no receipt, intent, journal or operational effect.");
  const phases = { settlement: settlementRaw, authorizedLookup: lookupRaw, withdrawn: withdrawnRaw, reload: storage.getItem(key)! };
  if (process.env.AIRLINE_ORIGINAL_STORAGE_PROOF_DIR) {
    await writeFile(process.env.AIRLINE_ORIGINAL_STORAGE_PROOF_DIR + "/native-storage-facts.json", JSON.stringify({ actorId, tenantId, workspaceId, runId, checkIn, rejected, reset, independent, phases, requests: requests.slice(start), effectsUnchanged: true }, null, 2) + "\n");
  }
  t.diagnostic(JSON.stringify({ actualCheckIn: checkIn.outcome.status, protectedDocumentObserved: true, actualRejectedContext: true, actualResetSnapshot: true, authorizedLookupMatches: true, grantDenied403: true, exactOriginals: reloaded.snapshot().length, recoveryMethods: requests.slice(start).map(value => value.method), effectsUnchanged: true }));
  for (const [phase, raw] of Object.entries(phases)) {
    assert.equal(raw.includes(documentToken), false, phase + ": browser recovery storage must not retain protected boarding-document bytes.");
    const records = JSON.parse(raw) as { receipt?: unknown; message?: unknown; outcome?: { status: string } }[];
    assert.ok(records.every(value => value.receipt === undefined), phase + ": complete protected receipts belong to authorized transient memory only.");
    assert.ok(records.every(value => value.message === undefined), phase + ": arbitrary server feedback is not immutable command intent.");
    assert.deepEqual(records.map(value => value.outcome?.status), ["committed", "rejected", "committed"]);
    assert.ok(!raw.includes(headers["X-CSRF-Token"])); assert.ok(!raw.includes(client.cookie));
  }
  assert.ok(reloaded.snapshot().every(value => value.receipt === undefined), "Reload never revives private observations from the safe recovery index.");
  assert.ok(originals.snapshot().every(value => value.receipt === undefined), "Current protected lookup denial retires transient receipts for its workspace.");
});

test("recognized old native recovery indexes migrate exact outcomes without private observations while pending and opaque work stays fenced", async t => {
  const { lab, client, headers, workspaceId, actorId, tenantId } = await nativeDeskFixture(t, [], labRolloutProvider);
  const created = await client.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const runId = created.body.runId, root = operating + "/runs/" + runId;
  const ws = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers });
  assert.equal(ws.status, 201);
  const snapshot = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const leg = snapshot.state.passengerLegs.find(value => value.flightLegId === snapshot.state.flights[0]!.id && !value.accepted && value.seat && !value.hold)!;
  assert.ok(leg);
  const checkIn = { operationId: randomUUID(), command: "checkIn" as const, workstationId: ws.body.workstationId, expected: { passengerLegRevision: leg.revision }, payload: { passengerLegId: leg.id } };
  const rejected = { ...checkIn, operationId: randomUUID(), expected: { passengerLegRevision: Number.MAX_SAFE_INTEGER } };
  const step = { operationId: randomUUID(), command: "step" as const, workstationId: ws.body.workstationId, expected: {}, payload: {} };
  const committedReply = await client.request(root + "/commands", checkIn, { headers });
  assert.equal(committedReply.status, 200); assert.equal(committedReply.body.outcome.status, "committed");
  const rejectedReply = await client.request(root + "/commands", rejected, { headers });
  assert.equal(rejectedReply.status, 409); assert.equal(rejectedReply.body.outcome.status, "rejected");
  const pendingReply = await client.request(root + "/commands", step, { headers });
  assert.equal(pendingReply.status, 202); assert.equal(pendingReply.body.outcome.status, "pending");
  const legacy = [checkIn, rejected, step].map((envelope, index) => {
    const receipt = [committedReply.body, rejectedReply.body, pendingReply.body][index]!;
    return { kind: "run-command", realm: "named", actorId, tenantId, workspaceId, runId, sourceGeneration: 0, envelope, naming: null, state: receipt.outcome.status === "pending" ? "pending" : "terminal", receipt, message: receipt.outcome.message };
  });
  const key = "airline-original-runs-v1:named:" + actorId, legacyRaw = JSON.stringify(legacy);
  const values = new Map<string, string>([[key, legacyRaw]]);
  const writes: string[] = [], storage = { getItem: (name: string) => values.get(name) ?? null, setItem: (name: string, value: string) => { writes.push(name); values.set(name, value); } };
  const identity = new OperationalContext({ realm: "named", actorId, credentialReference: headers["X-CSRF-Token"], tenantId: null, workspaceId: null, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: null, moduleId: null });
  const requests: { method: string; path: string }[] = [];
  const transport = createOperationalTransport({ realm: "named", origin: client.base, csrfToken: () => headers["X-CSRF-Token"], fetch: (url, init) => { requests.push({ method: init?.method ?? "GET", path: new URL(String(url)).pathname }); return fetch(url, { ...init, headers: { ...init?.headers, Cookie: client.cookie, Origin: testOrigin } }); } });
  const migrated = new OriginalOperations({ realm: "named", actorId, transport, capture: () => identity.capture(), storage });
  assert.equal(migrated.problem(), null);
  assert.equal(writes.filter(name => name === key).length, 1, "A recognized old index is sanitized before any currently authorized lookup.");
  const safeRaw = storage.getItem(key)!;
  assert.notEqual(safeRaw, legacyRaw);
  assert.ok(!safeRaw.includes('"receipt"')); assert.ok(!safeRaw.includes('"message"')); assert.ok(!safeRaw.includes('"boardingDocuments"'));
  assert.deepEqual(migrated.snapshot().map(value => value.envelope), [checkIn, rejected, step]);
  assert.deepEqual(migrated.snapshot().map(value => value.outcome?.status), ["committed", "rejected", "pending"]);
  assert.deepEqual(migrated.snapshot().map(value => value.state), ["terminal", "terminal", "pending"]);
  assert.ok(migrated.snapshot().every(value => value.receipt === undefined));
  assert.deepEqual(requests, [], "An index migration reads no private data and dispatches no request.");
  const runtime = new OperatingRuntime({ scope: { ...identity.capture().context, tenantId, workspaceId }, transport, originals: migrated, storage });
  t.after(() => runtime.dispose());
  runtime.pauseSubscription(true); await runtime.attach(runId);
  const beforeFence = requests.length;
  let blocked = "";
  assert.equal(await runtime.command("pause", {}, {}, { failed: message => { blocked = message; } }), null);
  assert.match(blocked, /Resolve the original/); assert.equal(requests.length, beforeFence);
  let terminal = await client.request(root + "/operations/" + step.operationId);
  for (let count = 0; terminal.body.outcome.status === "pending" && count < 30; count++) terminal = await client.request(root + "/operations/" + step.operationId);
  assert.equal(terminal.status, 200); assert.equal(terminal.body.outcome.status, "committed");
  const db = new DatabaseSync(lab.databasePath, { readOnly: true });
  t.after(() => db.close());
  const effects = () => ({ receipts: db.prepare("SELECT operation_id,receipt FROM receipts WHERE run_id=? ORDER BY operation_id").all(runId), intents: db.prepare("SELECT operation_id,target,result FROM intents WHERE run_id=? ORDER BY operation_id").all(runId), journal: db.prepare("SELECT sequence,event FROM journal WHERE run_id=? ORDER BY sequence").all(runId), run: db.prepare("SELECT (SELECT value FROM run_payloads WHERE run_id=runs.id AND kind='state') AS state,clock,(SELECT CASE WHEN count(*)=runs.work_count THEN '['||coalesce(group_concat(value,','),'')||']' ELSE NULL END FROM (SELECT value FROM run_work_read WHERE run_id=runs.id ORDER BY ordinal)) AS pending,sequence FROM runs WHERE id=?").get(runId) });
  const baseline = effects(), beforeLookup = requests.length;
  const exact = await migrated.resolve(migrated.snapshot().find(value => value.envelope.operationId === step.operationId)!);
  assert.deepEqual(exact, terminal.body);
  assert.deepEqual(requests.slice(beforeLookup), [{ method: "GET", path: operating + "/originals/runs/" + runId + "/operations/" + step.operationId }]);
  const reloaded = new OriginalOperations({ realm: "named", actorId, transport, capture: () => identity.capture(), storage });
  assert.deepEqual(reloaded.snapshot().map(value => value.outcome?.status), ["committed", "rejected", "committed"]);
  assert.ok(reloaded.snapshot().every(value => value.receipt === undefined));
  const afterLookupRaw = storage.getItem(key)!;
  const opaqueRaw = JSON.stringify([legacy[0], { kind: "future-opaque-original", opaqueReference: "do-not-interpret-or-partially-rewrite", realm: "named", actorId }]);
  storage.setItem(key, opaqueRaw);
  const writesBeforeOpaque = writes.filter(name => name === key).length;
  const opaque = new OriginalOperations({ realm: "named", actorId, transport, capture: () => identity.capture(), storage });
  assert.ok(opaque.problem()); assert.equal(opaque.snapshot().length, 0);
  assert.equal(storage.getItem(key), opaqueRaw); assert.equal(writes.filter(name => name === key).length, writesBeforeOpaque);
  const opaqueRuntime = new OperatingRuntime({ scope: { ...identity.capture().context, tenantId, workspaceId }, transport, originals: opaque, storage });
  t.after(() => opaqueRuntime.dispose());
  opaqueRuntime.pauseSubscription(true); await opaqueRuntime.attach(runId);
  const beforeBlocked = requests.length;
  assert.equal(await opaqueRuntime.command("pause"), null);
  assert.equal(requests.length, beforeBlocked); assert.equal(storage.getItem(key), opaqueRaw); assert.equal(writes.filter(name => name === key).length, writesBeforeOpaque);
  assert.deepEqual(effects(), baseline, "Migration, pending reconciliation, reload and unknown-index fencing change no receipt, intent, journal or state.");
  if (process.env.AIRLINE_ORIGINAL_STORAGE_PROOF_DIR) await writeFile(process.env.AIRLINE_ORIGINAL_STORAGE_PROOF_DIR + "/legacy-index-facts.json", JSON.stringify({ legacy, legacyRaw, safeRaw, afterLookup: afterLookupRaw, opaqueRawPreserved: storage.getItem(key) === opaqueRaw, terminal: exact, migrationRequests: 0, recoveryRequests: requests.slice(beforeLookup, beforeLookup + 1), pendingBlockedWithoutIO: true, effectsUnchanged: true }, null, 2) + "\n");
  t.diagnostic(JSON.stringify({ actualNativeStatuses: ["committed", "rejected", "pending"], recognizedMigrationWrites: 1, allExactEnvelopes: true, privateReceiptsRehydrated: false, pendingFencedWithoutIO: true, exactTerminalLookup: true, unknownBytesPreserved: true, effectsUnchanged: true }));
});

test("parsed Passenger bag and pass originals require current Passenger admission", async t => {
  const { commandEnvelopeSchema, originalRunResultSchema, productModuleAdmissionSchema, receiptSchema } = await import("@airline/contracts");
  const enabled = new Set(["ui.home", "ui.workspace-admin", "ui.passenger-desk"]);
  const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...rolloutProvider,
    async resolveBooleanEvaluation(key, value) { return { value: key.startsWith("ui.") ? enabled.has(key) : value, reason: "STATIC" }; },
  };
  const { lab, client, headers, workspaceId } = await nativeDeskFixture(t, [], provider);
  const created = await client.request(operating + "/runs", { preset: "normal", kind: "staff", workspaceId }, { headers });
  assert.equal(created.status, 201);
  const root = operating + "/runs/" + created.body.runId;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers });
  assert.equal(registered.status, 201);
  const ready = await client.request("/api/v1/app/workspaces/" + workspaceId + "/modules/passenger-desk");
  assert.equal(ready.status, 200); assert.equal(productModuleAdmissionSchema.parse(ready.body).module.status, "ready");
  let current = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const leg = current.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  const seat = current.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!;
  assert.ok(leg); assert.equal(leg.accepted, false); assert.equal(leg.hold, null); assert.equal(leg.seat, null);
  assert.ok(seat); assert.equal(seat.passengerLegId, null);
  assert.equal(seat.cabin, current.state.coupons.find(row => row.id === leg.couponId)!.cabin);
  const assigned = await client.request(root + "/commands", { operationId: randomUUID(), command: "assignSeat", workstationId: registered.body.workstationId, expected: { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }, payload: { passengerLegId: leg.id, seat: seat.label } }, { headers });
  assert.equal(assigned.status, 200); assert.equal(receiptSchema.parse(assigned.body).outcome.status, "committed");
  current = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const checkedIn = await client.request(root + "/commands", { operationId: randomUUID(), command: "checkIn", workstationId: registered.body.workstationId, expected: { passengerLegRevision: current.state.passengerLegs.find(row => row.id === leg.id)!.revision }, payload: { passengerLegId: leg.id } }, { headers });
  assert.equal(checkedIn.status, 200); assert.equal(receiptSchema.parse(checkedIn.body).outcome.status, "committed");
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const accepted = before.state.passengerLegs.find(row => row.id === leg.id)!;
  const document = before.state.boardingDocuments.find(row => row.id === accepted.boardingDocumentId)!;
  const workstation = before.state.workstations.find(row => row.id === registered.body.workstationId)!;
  const passPrinter = before.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!;
  const bagPrinter = before.state.devices.find(row => row.type === "bagTagPrinter" && workstation.deviceIds.includes(row.id))!;
  assert.equal(accepted.accepted, true); assert.equal(accepted.boarded, false); assert.equal(accepted.seat, "20A");
  assert.ok(document); assert.equal(document.passengerLegId, accepted.id); assert.equal(document.seat, "20A"); assert.equal(document.outputState, "issued");
  assert.ok(passPrinter); assert.equal(passPrinter.state, "online"); assert.ok(bagPrinter); assert.equal(bagPrinter.state, "online");
  assert.equal(before.state.bags.some(row => row.passengerLegId === accepted.id), false);
  const originals = [
    { operationId: randomUUID(), command: "acceptBag", workstationId: workstation.id, expected: { passengerLegRevision: accepted.revision }, payload: { passengerLegId: accepted.id, weightKg: 18, deviceId: bagPrinter.id } },
    { operationId: randomUUID(), command: "printDocument", workstationId: workstation.id, expected: { documentRevision: document.revision }, payload: { documentId: document.id, documentKind: "pass", deviceId: passPrinter.id } },
    { operationId: randomUUID(), command: "reprintDocument", workstationId: workstation.id, expected: { documentRevision: document.revision }, payload: { documentId: document.id, documentKind: "pass", deviceId: passPrinter.id } },
  ].map(envelope => commandEnvelopeSchema.parse(envelope));
  enabled.delete("ui.passenger-desk");
  const home = await client.request("/api/v1/app/workspaces/" + workspaceId + "/modules/home");
  assert.equal(home.status, 200); assert.equal(productModuleAdmissionSchema.parse(home.body).module.status, "ready");
  const replies: Awaited<ReturnType<ProductClient["request"]>>[] = [], lookups: Awaited<ReturnType<ProductClient["request"]>>[] = [];
  for (const envelope of originals) {
    replies.push(await client.request(root + "/commands", envelope, { headers }));
    lookups.push(await client.request(operating + "/originals/runs/" + before.runId + "/operations/" + envelope.operationId));
  }
  const observed = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  t.diagnostic(JSON.stringify({ ownedFixtureDirectory: lab.directory, prerequisites: { passengerReadyBeforeWithdrawal: true, homeReadyAfterWithdrawal: true, acceptedLegId: accepted.id, acceptedLegRevision: accepted.revision, seat: accepted.seat, documentId: document.id, documentRevision: document.revision, ownPassPrinter: passPrinter.id, ownBagPrinter: bagPrinter.id }, commands: originals.map((envelope, index) => ({ envelope, status: replies[index]!.status, code: replies[index]!.body.error?.code ?? replies[index]!.body.outcome?.code, originalStatus: lookups[index]!.status, originalOutcome: lookups[index]!.status === 200 ? originalRunResultSchema.parse(lookups[index]!.body).receipt.outcome.status : null })), independentEffects: { leg: observed.state.passengerLegs.find(row => row.id === accepted.id), newBags: observed.state.bags.filter(row => row.passengerLegId === accepted.id), newJobs: observed.state.printJobs.filter(row => !before.state.printJobs.some(old => old.id === row.id)).map(row => ({ id: row.id, documentId: row.documentId, documentKind: row.documentKind, documentRevision: row.documentRevision, deviceId: row.deviceId, workstationId: row.workstationId, state: row.state })), newAudit: observed.state.audit.filter(row => !before.state.audit.some(old => old.id === row.id)).map(row => ({ operationId: row.operationId, command: row.command, actorKind: row.actorKind })) } }));
  assert.deepEqual(replies.map(reply => reply.status), [404, 404, 404], "Bag and pass originals cannot borrow Home rollout admission.");
  assert.deepEqual(replies.map(reply => reply.body.error.code), ["MODULE_WITHDRAWN", "MODULE_WITHDRAWN", "MODULE_WITHDRAWN"]);
  assert.deepEqual(lookups.map(reply => reply.status), [404, 404, 404], "Withdrawn submissions must not fabricate retained originals.");
  assert.deepEqual(observed.state.passengerLegs, before.state.passengerLegs);
  assert.deepEqual(observed.state.boardingDocuments, before.state.boardingDocuments);
  assert.deepEqual(observed.state.bags, before.state.bags); assert.deepEqual(observed.state.printJobs, before.state.printJobs);
  assert.deepEqual(observed.state.audit, before.state.audit);
});

test("native Passenger output and bag policy retain exact issuance and receipt-era history", async t => {
  const { receiptSchema, operationalHistorySchema, originalRunResultSchema, commandEnvelopeSchema } = await import("@airline/contracts");
  const { setTimeout } = await import("node:timers/promises");
  const { createHash } = await import("node:crypto");
  type CommandEnvelope = import("@airline/contracts").CommandEnvelope;
  type CommandName = import("@airline/contracts").CommandName;

  const facts: Record<string, unknown>[] = [], output = process.env.PASSENGER_07_FACTS;
  async function fact(row: Record<string, unknown>) { facts.push(row); if (output) await writeFile(output, JSON.stringify({ classification: "Public native protocol observation, not a missing-UI RED.", facts }, null, 2)); }
  const { lab, client, headers, workspaceId, configurationPath } = await nativeDeskFixture(t, [], labRolloutProvider);
  await lab.stop(); client.base = await lab.start({ schedulerIntervalMs: 20, productPlatform: { configurationPath, rolloutProvider: labRolloutProvider } });
  await fact({ phase: "fixture", directory: lab.directory, dynamicBase: client.base, isolation: "one private temporary database/configuration and listen0 service" });
  const created = await client.request("/api/v1/app/operations/runs", { preset: "normal", kind: "staff", workspaceId }, { headers }); assert.equal(created.status, 201);
  const initial = snapshotSchema.parse(created.body), runId = initial.runId, root = "/api/v1/app/operations/runs/" + runId;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201);
  const workstationId: string = registered.body.workstationId;
  const read = async () => { const response = await client.request(root + "/snapshot"); assert.equal(response.status, 200); return snapshotSchema.parse(response.body); };
  const originals: CommandEnvelope[] = [];
  async function command(name: CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: name, workstationId, expected, payload });
    const reply = await client.request(root + "/commands", envelope, { headers });
    await fact({ phase: "command", operationId: envelope.operationId, command: name, status: reply.status, outcome: reply.body.outcome?.code, error: reply.body.error?.code });
    assert.equal(reply.status, 200); const receipt = receiptSchema.parse(reply.body); assert.equal(receipt.outcome.status, "committed"); assert.equal(receipt.operationId, envelope.operationId); originals.push(envelope); return receipt;
  }
  async function waitForJob(id: string, expected: "failed" | "succeeded") {
    for (let attempt = 0; attempt < 100; attempt++) { const view = await read(), job = view.state.printJobs.find(row => row.id === id); assert.ok(job); if (job.state === expected) return { view, job }; assert.equal(job.state, "pending"); await setTimeout(20); }
    throw Error("The independently read physical job did not reach its required result.");
  }
  const baseline = await read(), person = baseline.state.passengers.find(row => row.id === "pax-001")!, reservation = baseline.state.reservations.find(row => row.id === person.reservationId)!;
  let leg = baseline.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  assert.equal(leg.accepted, false); assert.equal(leg.hold, null);
  const layoutSeats = new Map(baseline.state.seats.filter(row => row.flightLegId === leg.flightLegId).map(row => [row.label, row]));
  const target = layoutSeats.get("20A")!; assert.equal(target.passengerLegId, null);
  await command("assignSeat", { passengerLegId: leg.id, seat: target.label }, { passengerLegRevision: leg.revision, targetSeatRevision: target.revision });
  leg = (await read()).state.passengerLegs.find(row => row.id === leg.id)!;
  await command("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: leg.revision });
  const accepted = await read(); leg = accepted.state.passengerLegs.find(row => row.id === leg.id)!;
  const document = accepted.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!, owned = accepted.state.workstations.find(row => row.id === workstationId)!;
  const passPrinter = accepted.state.devices.find(row => row.type === "passPrinter" && owned.deviceIds.includes(row.id))!, bagPrinter = accepted.state.devices.find(row => row.type === "bagTagPrinter" && owned.deviceIds.includes(row.id))!;
  assert.ok(passPrinter); assert.ok(bagPrinter); assert.equal(leg.accepted, true); assert.equal(leg.boarded, false); assert.equal(document.revision, 1);
  await command("failNextOutput", { deviceId: passPrinter.id });
  const firstOutput = await command("printDocument", { documentId: document.id, documentKind: "pass", deviceId: passPrinter.id }, { documentRevision: document.revision });
  const firstJobs = firstOutput.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []); assert.equal(firstJobs.length, 1); const firstJob = firstJobs[0]!; assert.equal(firstJob.state, "pending"); assert.equal(firstJob.documentRevision, document.revision);
  const failed = await waitForJob(firstJob.id, "failed"), failedDocument = failed.view.state.boardingDocuments.find(row => row.id === document.id)!;
  assert.deepEqual(failedDocument, { ...document, outputState: "failed" }); assert.deepEqual(failed.view.state.passengerLegs, accepted.state.passengerLegs); assert.deepEqual(failed.view.state.bags, accepted.state.bags);
  const reprint = await command("reprintDocument", { documentId: document.id, documentKind: "pass", deviceId: passPrinter.id }, { documentRevision: document.revision });
  const reprintJobs = reprint.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []); assert.equal(reprintJobs.length, 1); assert.equal(reprintJobs[0]!.state, "pending");
  const completed = await waitForJob(reprintJobs[0]!.id, "succeeded"); assert.deepEqual(completed.view.state.boardingDocuments.find(row => row.id === document.id), { ...document, outputState: "succeeded" }); assert.deepEqual(completed.view.state.passengerLegs, accepted.state.passengerLegs);
  await fact({ phase: "pass-output", documentId: document.id, documentRevision: document.revision, originalSeat: document.seat, tokenDigest: createHash("sha256").update(document.token).digest("hex"), failedOperationId: firstOutput.operationId, failedJobId: firstJob.id, reprintOperationId: reprint.operationId, completedJobId: reprintJobs[0]!.id, sameAcceptance: true, sameIssuance: true, physicalFailedThenCompleted: true });
  const invalid = { operationId: randomUUID(), command: "acceptBag", workstationId, expected: { passengerLegRevision: leg.revision }, payload: { passengerLegId: leg.id, weightKg: 0, deviceId: bagPrinter.id } };
  const zero = await client.request(root + "/commands", invalid, { headers }); await fact({ phase: "zero-weight", status: zero.status, code: zero.body.error?.code }); assert.equal(zero.status, 400);
  const overweightEnvelope = { ...invalid, operationId: randomUUID(), payload: { ...invalid.payload, weightKg: 24 } };
  const overweight = await client.request(root + "/commands", overweightEnvelope, { headers }); await fact({ phase: "overweight", status: overweight.status, outcome: overweight.body.outcome?.code }); assert.equal(overweight.status, 422); assert.equal(receiptSchema.parse(overweight.body).outcome.code, "BAG_OVERWEIGHT");
  const noBag = await read(); assert.deepEqual(noBag.state.bags, accepted.state.bags); assert.equal(noBag.state.printJobs.length, 2); assert.deepEqual(noBag.state.passengerLegs, accepted.state.passengerLegs);
  const bagAccepted = await command("acceptBag", { passengerLegId: leg.id, weightKg: 18.125, deviceId: bagPrinter.id }, { passengerLegRevision: leg.revision });
  const bags = bagAccepted.changes.updates.flatMap(row => row.collection === "bags" ? [row.entity] : []), bagJobs = bagAccepted.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []); assert.equal(bags.length, 1); assert.equal(bagJobs.length, 1); const bag = bags[0]!; assert.equal(bag.weightKg, 18.125); assert.match(bag.licensePlate, /^\d{10}$/); assert.equal(bag.accepted, true); assert.equal(bag.loaded, false); assert.equal(bag.tagOutputState, "pending");
  const bagCompleted = await waitForJob(bagJobs[0]!.id, "succeeded"); assert.deepEqual(bagCompleted.view.state.bags.find(row => row.id === bag.id), { ...bag, tagOutputState: "succeeded" }); assert.equal(bagCompleted.view.clock.state, "paused");
  leg = bagCompleted.view.state.passengerLegs.find(row => row.id === leg.id)!;
  const secondEnvelope = { ...invalid, operationId: randomUUID(), expected: { passengerLegRevision: leg.revision }, payload: { ...invalid.payload, weightKg: 18 } };
  const second = await client.request(root + "/commands", secondEnvelope, { headers }); await fact({ phase: "second-bag", status: second.status, outcome: second.body.outcome?.code }); assert.equal(second.status, 422); assert.equal(receiptSchema.parse(second.body).outcome.code, "BAG_LIMIT_REACHED"); assert.deepEqual((await read()).state.bags, bagCompleted.view.state.bags);
  const safeOriginals = [];
  for (const envelope of [...originals.filter(row => ["printDocument", "reprintDocument", "acceptBag"].includes(row.command)), overweightEnvelope, secondEnvelope]) {
    const lookup = await client.request("/api/v1/app/operations/originals/runs/" + runId + "/operations/" + envelope.operationId); assert.equal(lookup.status, 200); const result = originalRunResultSchema.parse(lookup.body); assert.deepEqual(result.envelope, envelope); safeOriginals.push({ operationId: result.envelope.operationId, command: result.envelope.command, status: result.receipt.outcome.status });
  }
  await fact({ phase: "bag-policy", bagId: bag.id, licensePlate: bag.licensePlate, exactWeightKg: bag.weightKg, accepted: true, loaded: false, oneIdentity: true, originals: safeOriginals });
  for (const row of bagCompleted.view.state.seats.filter(row => row.flightLegId === leg.flightLegId)) layoutSeats.set(row.label, row);
  const movedIds: string[] = [];
  for (let index = 0; index < 205; index++) {
    const target = layoutSeats.get(index % 2 === 0 ? "20C" : "20A")!; assert.equal(target.passengerLegId, null);
    const moved = await command("assignSeat", { passengerLegId: leg.id, seat: target.label }, { passengerLegRevision: leg.revision, targetSeatRevision: target.revision }); movedIds.push(moved.operationId);
    const updates = moved.changes.updates.flatMap(row => row.collection === "passengerLegs" ? [row.entity] : []); leg = updates.find(row => row.id === leg.id)!; assert.ok(leg);
    for (const row of moved.changes.updates.flatMap(row => row.collection === "seats" ? [row.entity] : [])) layoutSeats.set(row.label, row);
  }
  const after = await read(), latest = after.state.boardingDocuments.find(row => row.id === document.id)!; assert.equal(latest.id, document.id); assert.equal(latest.revision, document.revision + 205); assert.equal(latest.seat, "20C"); assert.notEqual(latest.token, document.token); assert.equal(after.state.audit.length, 200); assert.equal(after.state.audit.some(row => row.operationId === firstOutput.operationId), false);
  const path = root + "/history?reservationId=" + encodeURIComponent(reservation.id), historyReply = await client.request(path); assert.equal(historyReply.status, 200); const newest = operationalHistorySchema.parse(historyReply.body); assert.equal(newest.runId, runId); assert.equal(newest.reservationId, reservation.id); assert.equal(newest.entries.length, 100); assert.ok(newest.nextBefore);
  const olderReply = await client.request(path + "&before=" + newest.nextBefore); assert.equal(olderReply.status, 200); const older = operationalHistorySchema.parse(olderReply.body); assert.equal(older.entries.length, 100); assert.ok(older.nextBefore);
  const oldestReply = await client.request(path + "&before=" + older.nextBefore); assert.equal(oldestReply.status, 200); const oldest = operationalHistorySchema.parse(oldestReply.body); assert.ok(oldest.entries.length > 0); assert.equal(oldest.nextBefore, undefined);
  const entries = [...newest.entries, ...older.entries, ...oldest.entries]; assert.equal(new Set(entries.map(row => row.sequence)).size, entries.length); assert.deepEqual(entries.map(row => row.sequence), entries.map(row => row.sequence).toSorted((a, b) => b - a));
  for (const id of movedIds) assert.ok(entries.some(row => row.operationId === id));
  const originalPrint = entries.find(row => row.operationId === firstOutput.operationId)!; assert.ok(originalPrint); assert.ok(originalPrint.facts.some(row => row.label === "Seat" && row.value === document.seat)); assert.ok(originalPrint.facts.some(row => row.label === "Pass revision" && row.value === String(document.revision)));
  assert.ok(entries.some(row => row.actorKind === "device" && row.facts.some(fact => fact.label === "Output job" && fact.value === firstJob.id)));
  assert.equal(JSON.stringify(entries).includes(document.token), false); assert.equal(JSON.stringify(entries).includes(latest.token), false);
  const invalidCursor = await client.request(path + "&before=0"); assert.equal(invalidCursor.status, 400);
  await fact({ phase: "history-pages", runId, reservationId: reservation.id, rows: entries.length, pageSizes: [newest.entries.length, older.entries.length, oldest.entries.length], cursors: [newest.nextBefore, older.nextBefore], currentDocumentRevision: latest.revision, oldPrintDocumentRevision: document.revision, oldPrintSeat: document.seat, retainedOriginalAfterAuditRollover: true, originalPrint, actorKinds: [...new Set(entries.map(row => row.actorKind))], invalidCursorStatus: invalidCursor.status, noPassToken: true });
  assert.deepEqual((await read()).state, after.state); t.diagnostic(JSON.stringify({ phase: "complete", runId, rows: entries.length, privateFixtureDirectory: lab.directory, sourceMutations: 0 }));
});

test("native pending pass and tag jobs survive real process interruption without another original", { timeout: 45000 }, async t => {
  const { receiptSchema, operationalHistorySchema, originalRunResultSchema, commandEnvelopeSchema } = await import("@airline/contracts");
  const { setTimeout } = await import("node:timers/promises");
  const { createHash } = await import("node:crypto");
  type CommandEnvelope = import("@airline/contracts").CommandEnvelope;
  type CommandName = import("@airline/contracts").CommandName;

  const { spawn } = await import("node:child_process");
  const { default: { once } } = await import("node:events");
  type ChildProcess = import("node:child_process").ChildProcess;
  const output = process.env.PASSENGER_07_FACTS, facts: Record<string, unknown>[] = [], ports: number[] = [];
  const fact = async (row: Record<string, unknown>) => { facts.push(row); if (output) await writeFile(output, JSON.stringify({ classification: "Existing Native pending-work restart observation; no functional UI RED claimed.", facts }, null, 2)); };
  let cleanup: (() => Promise<void>) | undefined, child: ChildProcess | undefined;
  const fixture = await nativeDeskFixture({ after: close => { cleanup = close; } });
  t.after(async () => { await stop(); await cleanup?.(); await fact({ phase: "cleanup", ownedFixtureDirectory: fixture.lab.directory, ownedProcessPorts: ports, ownedProcessesStopped: true, ownedFixtureDisposed: true }); });
  await fixture.lab.stop();
  async function start() {
    const entry = `import { once } from "node:events";
import { createService } from ${JSON.stringify(new URL("../../apps/service/src/service.js", import.meta.url).href)};
import { hashStaffPassword } from ${JSON.stringify(new URL("../../apps/service/src/auth.js", import.meta.url).href)};
import { testOrigin, testPassword } from ${JSON.stringify(new URL("./helpers.js", import.meta.url).href)};
import { productSecret } from ${JSON.stringify(new URL("../support/product-identity.js", import.meta.url).href)};
import { rolloutProvider } from ${JSON.stringify(new URL("../support/product-desk-fixture.js", import.meta.url).href)};
const databasePath = process.env.PASSENGER_07_STORE, configurationPath = process.env.PASSENGER_07_CONFIGURATION;
if (!databasePath || !configurationPath || !process.send) throw Error("The retained job fixture requires its owned store, configuration and IPC parent.");
const service = await createService({ databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), productIdentity: { secret: productSecret }, productPlatform: { configurationPath, rolloutProvider }, schedulerIntervalMs: 20 });
service.server.listen(0, "127.0.0.1"); await once(service.server, "listening");
const address = service.server.address(); if (!address || typeof address === "string") throw Error("The retained job fixture did not acquire its dynamic port.");
process.send({ phase: "listening", base: "http://127.0.0.1:" + address.port, port: address.port });`;
    child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", entry], { env: { ...process.env, PASSENGER_07_STORE: fixture.lab.databasePath, PASSENGER_07_CONFIGURATION: fixture.configurationPath }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    child.stdout!.on("data", bytes => process.stdout.write(bytes)); child.stderr!.on("data", bytes => process.stderr.write(bytes));
    const message = await Promise.race([once(child, "message"), once(child, "exit").then(() => { throw Error("The owned process exited before public startup."); })]);
    const ready: unknown = message[0]; assert.ok(ready && typeof ready === "object" && "base" in ready && typeof ready.base === "string" && "port" in ready && typeof ready.port === "number");
    fixture.client.base = ready.base; ports.push(ready.port); const health = await fixture.client.request("/health/ready"); assert.equal(health.status, 200);
    await fact({ phase: "process-start", port: ready.port, publicHealthStatus: health.status, databaseReused: ports.length > 1, build: false, dynamicPort: true });
  }
  async function stop() {
    const current = child; if (!current) return; child = undefined;
    if (current.exitCode === null && current.signalCode === null) { const exited = once(current, "exit"); current.kill("SIGKILL"); await exited; }
    await fact({ phase: "process-stop", signal: current.signalCode, exitCode: current.exitCode, pid: current.pid });
  }
  await fact({ phase: "fixture", directory: fixture.lab.directory, ownedDatabase: fixture.lab.databasePath, source: "public nativeDeskFixture identity/tenant/workspace/grant and current rollout provider" });
  await start();
  const created = await fixture.client.request("/api/v1/app/operations/runs", { workspaceId: fixture.workspaceId, kind: "staff", preset: "normal" }, { headers: fixture.headers }); assert.equal(created.status, 201);
  const runId = snapshotSchema.parse(created.body).runId, root = "/api/v1/app/operations/runs/" + runId;
  const registered = await fixture.client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers: fixture.headers }); assert.equal(registered.status, 201); const workstationId: string = registered.body.workstationId;
  const read = async () => { const response = await fixture.client.request(root + "/snapshot"); assert.equal(response.status, 200); return snapshotSchema.parse(response.body); };
  async function command(name: CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: name, workstationId, payload, expected });
    const response = await fixture.client.request(root + "/commands", envelope, { headers: fixture.headers }); assert.equal(response.status, 200); const receipt = receiptSchema.parse(response.body); assert.equal(receipt.operationId, envelope.operationId); assert.equal(receipt.outcome.status, "committed"); return { envelope, receipt };
  }
  const baseline = await read(); let leg = baseline.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
  const person = baseline.state.passengers.find(row => row.id === leg.passengerId)!, reservation = baseline.state.reservations.find(row => row.id === person.reservationId)!;
  const seat = baseline.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!; assert.equal(seat.passengerLegId, null);
  await command("assignSeat", { passengerLegId: leg.id, seat: seat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }); leg = (await read()).state.passengerLegs.find(row => row.id === leg.id)!;
  await command("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: leg.revision });
  const accepted = await read(); leg = accepted.state.passengerLegs.find(row => row.id === leg.id)!;
  const document = accepted.state.boardingDocuments.find(row => row.id === leg.boardingDocumentId)!, workstation = accepted.state.workstations.find(row => row.id === workstationId)!;
  const passPrinter = accepted.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!, bagPrinter = accepted.state.devices.find(row => row.type === "bagTagPrinter" && workstation.deviceIds.includes(row.id))!; assert.ok(passPrinter); assert.ok(bagPrinter); assert.equal(accepted.clock.state, "paused");
  async function original(record: Awaited<ReturnType<typeof command>>) {
    const response = await fixture.client.request("/api/v1/app/operations/originals/runs/" + runId + "/operations/" + record.envelope.operationId); assert.equal(response.status, 200); const value = originalRunResultSchema.parse(response.body); assert.deepEqual(value.envelope, record.envelope); assert.deepEqual(value.receipt, record.receipt);
  }
  async function completed(id: string) {
    for (let attempt = 0; attempt < 100; attempt++) { const snapshot = await read(), job = snapshot.state.printJobs.find(row => row.id === id)!; assert.ok(job); if (job.state === "succeeded") return snapshot; assert.equal(job.state, "pending"); await setTimeout(20); }
    throw Error("The real retained output job did not complete after the process restart.");
  }
  const print = await command("printDocument", { documentId: document.id, documentKind: "pass", deviceId: passPrinter.id }, { documentRevision: document.revision });
  const passJobs = print.receipt.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []); assert.equal(passJobs.length, 1); const passJob = passJobs[0]!; assert.equal(passJob.state, "pending"); await original(print);
  const beforePassStop = await read(), passKillRequestedAt = new Date().toISOString(); assert.equal(beforePassStop.state.printJobs.find(row => row.id === passJob.id)!.state, "pending"); assert.ok(Date.parse(passKillRequestedAt) - Date.parse(print.receipt.wallTime) < 500);
  await stop(); await fact({ phase: "pending-pass-interruption", runId, operationId: print.envelope.operationId, jobId: passJob.id, issuanceRevision: document.revision, jobStateBeforeSignal: "pending", receiptWallTime: print.receipt.wallTime, killRequestedAt: passKillRequestedAt, withinActual500msDueTime: true, tokenDigest: createHash("sha256").update(document.token).digest("hex") });
  await start(); const passCompleted = await completed(passJob.id); await original(print);
  assert.equal(passCompleted.state.printJobs.length, 1); assert.deepEqual(passCompleted.state.boardingDocuments.find(row => row.id === document.id), { ...document, outputState: "succeeded" }); assert.deepEqual(passCompleted.state.passengerLegs, accepted.state.passengerLegs); assert.deepEqual(passCompleted.clock, { ...accepted.clock, reason: "Paused after restart" });
  const retryPass = await fixture.client.request(root + "/commands", print.envelope, { headers: fixture.headers }); assert.equal(retryPass.status, 200); assert.deepEqual(receiptSchema.parse(retryPass.body), print.receipt); assert.equal((await read()).state.printJobs.length, 1);
  await fact({ phase: "pass-recovered", operationId: print.envelope.operationId, jobId: passJob.id, originalStatus: 200, replayStatus: retryPass.status, jobs: 1, sameIssuance: true, sameAcceptance: true, pausedSimulation: true });
  const bag = await command("acceptBag", { passengerLegId: leg.id, weightKg: 18.5, deviceId: bagPrinter.id }, { passengerLegRevision: leg.revision });
  const bagRecords = bag.receipt.changes.updates.flatMap(row => row.collection === "bags" ? [row.entity] : []), tagJobs = bag.receipt.changes.updates.flatMap(row => row.collection === "printJobs" ? [row.entity] : []); assert.equal(bagRecords.length, 1); assert.equal(tagJobs.length, 1); const acceptedBag = bagRecords[0]!, tagJob = tagJobs[0]!; assert.equal(tagJob.state, "pending"); await original(bag);
  const beforeTagStop = await read(), tagKillRequestedAt = new Date().toISOString(); assert.equal(beforeTagStop.state.printJobs.find(row => row.id === tagJob.id)!.state, "pending"); assert.ok(Date.parse(tagKillRequestedAt) - Date.parse(bag.receipt.wallTime) < 500);
  await stop(); await fact({ phase: "pending-tag-interruption", operationId: bag.envelope.operationId, bagId: acceptedBag.id, licensePlate: acceptedBag.licensePlate, weightKg: acceptedBag.weightKg, jobId: tagJob.id, jobStateBeforeSignal: "pending", receiptWallTime: bag.receipt.wallTime, killRequestedAt: tagKillRequestedAt, withinActual500msDueTime: true });
  await start(); const tagCompleted = await completed(tagJob.id); await original(bag); assert.equal(tagCompleted.state.printJobs.length, 2); assert.deepEqual(tagCompleted.state.bags.find(row => row.id === acceptedBag.id), { ...acceptedBag, tagOutputState: "succeeded" }); assert.deepEqual(tagCompleted.state.bags.filter(row => row.id !== acceptedBag.id), passCompleted.state.bags); assert.equal(tagCompleted.state.bags.find(row => row.id === acceptedBag.id)!.loaded, false); assert.deepEqual(tagCompleted.state.boardingDocuments, passCompleted.state.boardingDocuments); assert.deepEqual(tagCompleted.clock, { ...accepted.clock, reason: "Paused after restart" });
  const retryBag = await fixture.client.request(root + "/commands", bag.envelope, { headers: fixture.headers }); assert.equal(retryBag.status, 200); assert.deepEqual(receiptSchema.parse(retryBag.body), bag.receipt); assert.deepEqual((await read()).state.bags, tagCompleted.state.bags); assert.equal((await read()).state.printJobs.length, 2);
  const historyReply = await fixture.client.request(root + "/history?reservationId=" + encodeURIComponent(reservation.id)); assert.equal(historyReply.status, 200); const history = operationalHistorySchema.parse(historyReply.body);
  for (const record of [print, bag]) assert.equal(history.entries.filter(row => row.operationId === record.envelope.operationId).length, 1);
  for (const job of [passJob, tagJob]) assert.equal(history.entries.filter(row => row.actorKind === "device" && row.facts.some(fact => fact.label === "Output job" && fact.value === job.id)).length, 1);
  await fact({ phase: "tag-recovered", operationId: bag.envelope.operationId, jobId: tagJob.id, bagId: acceptedBag.id, licensePlate: acceptedBag.licensePlate, originalStatus: 200, replayStatus: retryBag.status, jobs: 2, bags: 1, loaded: false, pausedSimulation: true, oneOriginalAndOneDeviceCompletionPerJob: true, historyOperationIds: history.entries.map(row => row.operationId) });
  await stop(); t.diagnostic(JSON.stringify({ phase: "complete", runId, interruptions: 2, pendingObservedBeforeEachSignal: true, originalReplayCreatedEffects: 0, fixtureDirectory: fixture.lab.directory }));
});

test("native late output jobs and observed bag loading preserve exact issuance and cutoff", async t => {
  const { receiptSchema, operationalHistorySchema, originalRunResultSchema, commandEnvelopeSchema } = await import("@airline/contracts");
  const { setTimeout } = await import("node:timers/promises");
  const { createHash } = await import("node:crypto");
  type CommandEnvelope = import("@airline/contracts").CommandEnvelope;
  type CommandName = import("@airline/contracts").CommandName;

  const facts: Record<string, unknown>[] = [], output = process.env.PASSENGER_07_FACTS;
  async function fact(row: Record<string, unknown>) { facts.push(row); if (output) await writeFile(output, JSON.stringify({ classification: "Existing public Native protocol observation; no missing-UI RED claim.", facts }, null, 2)); }
  const labGateProvider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = {
    ...labRolloutProvider,
    async resolveBooleanEvaluation(key, value, context, logger) {
      return key === "ui.gate" ? { value: true, reason: "STATIC" }
        : labRolloutProvider.resolveBooleanEvaluation(key, value, context, logger);
    },
  };
  const { lab, client, headers, workspaceId, configurationPath } = await nativeDeskFixture(t, [], labGateProvider); let wall = Date.now();
  await lab.stop(); client.base = await lab.start({ now: () => wall, schedulerIntervalMs: 20, productPlatform: { configurationPath, rolloutProvider: labGateProvider } });
  await fact({ phase: "fixture", directory: lab.directory, dynamicBase: client.base, isolation: "one private temporary store/configuration/listen0; public now factory and 20ms owned scheduler; unchanged 500ms output due time" });
  const created = await client.request("/api/v1/app/operations/runs", { preset: "normal", kind: "staff", workspaceId }, { headers }); assert.equal(created.status, 201);
  const runId = snapshotSchema.parse(created.body).runId, root = "/api/v1/app/operations/runs/" + runId;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201); const lobbyId: string = registered.body.workstationId;
  const read = async () => { const response = await client.request(root + "/snapshot"); assert.equal(response.status, 200); return snapshotSchema.parse(response.body); };
  const originals: CommandEnvelope[] = [];
  async function command(command: CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}, workstationId = lobbyId) {
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId, expected, payload }), reply = await client.request(root + "/commands", envelope, { headers });
    await fact({ phase: "command", command, operationId: envelope.operationId, status: reply.status, outcome: reply.body.outcome?.code, error: reply.body.error?.code }); let receipt = receiptSchema.parse(reply.body);
    if (reply.status === 202) { assert.ok(command === "advance" || command === "step"); assert.equal(receipt.outcome.status, "pending"); assert.equal(receipt.outcome.code, "CLOCK_CONTROL_PENDING"); } else assert.equal(reply.status, 200);
    for (let attempt = 0; receipt.outcome.status === "pending" && attempt < 200; attempt++) { await setTimeout(10); const result = await client.request("/api/v1/app/operations/originals/runs/" + runId + "/operations/" + envelope.operationId); assert.equal(result.status, 200); const original = originalRunResultSchema.parse(result.body); assert.deepEqual(original.envelope, envelope); receipt = original.receipt; }
    assert.equal(receipt.outcome.status, "committed"); originals.push(envelope); return { envelope, receipt };
  }
  async function job(id: string, state: "failed" | "succeeded") { for (let attempt = 0; attempt < 100; attempt++) { const current = await read(), row = current.state.printJobs.find(row => row.id === id)!; assert.ok(row); if (row.state === state) return { current, row }; assert.equal(row.state, "pending"); await setTimeout(20); } throw Error("The public job did not reach its required physical outcome."); }
  for (const [id, label] of [["pax-001-leg-102", "20A"], ["pax-002-leg-102", "20B"]]) {
    const view = await read(), leg = view.state.passengerLegs.find(row => row.id === id)!, seat = view.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === label)!; assert.equal(leg.accepted, false); assert.equal(leg.hold, null); assert.equal(seat.passengerLegId, null); assert.equal(seat.cabin, view.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    await command("assignSeat", { passengerLegId: leg.id, seat: seat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }); const seated = (await read()).state.passengerLegs.find(row => row.id === id)!; await command("checkIn", { passengerLegId: id }, { passengerLegRevision: seated.revision });
  }
  const accepted = await read(), firstLeg = accepted.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!, reservation = accepted.state.reservations.find(row => row.passengerIds.includes(firstLeg.passengerId))!, pass = accepted.state.boardingDocuments.find(row => row.id === firstLeg.boardingDocumentId)!;
  const workstation = accepted.state.workstations.find(row => row.id === lobbyId)!, passPrinter = accepted.state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id))!, tagPrinter = accepted.state.devices.find(row => row.type === "bagTagPrinter" && workstation.deviceIds.includes(row.id))!; assert.ok(passPrinter); assert.ok(tagPrinter);
  const first = await command("printDocument", { documentId: pass.id, documentKind: "pass", deviceId: passPrinter.id }, { documentRevision: pass.revision });
  if (first.envelope.command !== "printDocument") throw Error("The retained first output envelope must remain the exact printDocument request.");
  const firstJobId = "print-" + first.envelope.operationId; assert.equal((await read()).state.printJobs.find(row => row.id === firstJobId)!.state, "pending");
  const beforeMove = await read(), target = beforeMove.state.seats.find(row => row.flightLegId === firstLeg.flightLegId && row.label === "20C")!; assert.equal(target.passengerLegId, null);
  await command("assignSeat", { passengerLegId: firstLeg.id, seat: target.label }, { passengerLegRevision: firstLeg.revision, targetSeatRevision: target.revision });
  const revised = (await read()).state.boardingDocuments.find(row => row.id === pass.id)!; assert.equal(revised.revision, 2); assert.equal(revised.seat, "20C"); assert.notEqual(revised.token, pass.token); assert.equal(revised.outputState, "issued");
  wall += 100; const second = await command("reprintDocument", { documentId: pass.id, documentKind: "pass", deviceId: passPrinter.id }, { documentRevision: revised.revision }); const secondJobId = "print-" + second.envelope.operationId;
  wall += 400; const oldCompleted = await job(firstJobId, "succeeded"), currentPending = oldCompleted.current.state.boardingDocuments.find(row => row.id === pass.id)!;
  await fact({ phase: "old-revision-completion", originalDocumentRevision: first.envelope.expected.documentRevision, currentDocumentRevision: currentPending.revision, oldJob: oldCompleted.row, currentOutputState: currentPending.outputState, newerJobState: oldCompleted.current.state.printJobs.find(row => row.id === secondJobId)!.state, sameSimulationTime: oldCompleted.current.clock.simulationTime === accepted.clock.simulationTime });
  assert.equal(oldCompleted.row.documentRevision, 1); assert.deepEqual(currentPending, { ...revised, outputState: "pending" }); assert.equal(oldCompleted.current.state.printJobs.find(row => row.id === secondJobId)!.state, "pending"); assert.deepEqual(oldCompleted.current.clock, accepted.clock);
  wall += 100; const newCompleted = await job(secondJobId, "succeeded"); assert.deepEqual(newCompleted.current.state.boardingDocuments.find(row => row.id === pass.id), { ...revised, outputState: "succeeded" });
  await command("failNextOutput", { deviceId: passPrinter.id }); const third = await command("reprintDocument", { documentId: pass.id, documentKind: "pass", deviceId: passPrinter.id }, { documentRevision: revised.revision });
  wall += 100; const fourth = await command("reprintDocument", { documentId: pass.id, documentKind: "pass", deviceId: passPrinter.id }, { documentRevision: revised.revision });
  wall += 400; const oldFailed = await job("print-" + third.envelope.operationId, "failed");
  await fact({ phase: "older-copy-failure", failedJob: oldFailed.row, newerJobState: oldFailed.current.state.printJobs.find(row => row.id === "print-" + fourth.envelope.operationId)!.state, currentDocumentRevision: oldFailed.current.state.boardingDocuments.find(row => row.id === pass.id)!.revision, currentOutputState: oldFailed.current.state.boardingDocuments.find(row => row.id === pass.id)!.outputState });
  assert.equal(oldFailed.current.state.printJobs.find(row => row.id === "print-" + fourth.envelope.operationId)!.state, "pending"); assert.deepEqual(oldFailed.current.state.boardingDocuments.find(row => row.id === pass.id), { ...revised, outputState: "pending" });
  wall += 100; const latestCompleted = await job("print-" + fourth.envelope.operationId, "succeeded"); assert.deepEqual(latestCompleted.current.state.boardingDocuments.find(row => row.id === pass.id), { ...revised, outputState: "succeeded" });
  const beforeReject = await read(), leg = beforeReject.state.passengerLegs.find(row => row.id === firstLeg.id)!;
  const wrongPrinter = await client.request(root + "/commands", { operationId: randomUUID(), command: "printDocument", workstationId: lobbyId, expected: { documentRevision: revised.revision }, payload: { documentId: pass.id, documentKind: "pass", deviceId: tagPrinter.id } }, { headers }); assert.equal(wrongPrinter.status, 422); assert.equal(wrongPrinter.body.outcome.code, "DEVICE_NOT_FOUND");
  const stale = await client.request(root + "/commands", { operationId: randomUUID(), command: "reprintDocument", workstationId: lobbyId, expected: { documentRevision: 1 }, payload: { documentId: pass.id, documentKind: "pass", deviceId: passPrinter.id } }, { headers }); assert.equal(stale.status, 409); assert.equal(stale.body.outcome.code, "STALE_CONTEXT");
  const forbidden = await client.request(root + "/commands", { operationId: randomUUID(), command: "completePrintJob", workstationId: lobbyId, expected: { printJobRevision: latestCompleted.row.revision }, payload: { printJobId: latestCompleted.row.id, success: true } }, { headers }); assert.equal(forbidden.status, 403);
  const rejected = await read(); assert.deepEqual(rejected.state.printJobs, beforeReject.state.printJobs); assert.deepEqual(rejected.state.boardingDocuments, beforeReject.state.boardingDocuments); assert.deepEqual(rejected.state.passengerLegs, beforeReject.state.passengerLegs);
  const bagResult = await command("acceptBag", { passengerLegId: leg.id, weightKg: 18.125, deviceId: tagPrinter.id }, { passengerLegRevision: leg.revision });
  const acceptedBag = bagResult.receipt.changes.updates.flatMap(row => row.collection === "bags" ? [row.entity] : [])[0]!; assert.ok(acceptedBag); assert.equal(acceptedBag.loaded, false); wall += 500; const tag = await job("print-" + bagResult.envelope.operationId, "succeeded"); assert.deepEqual(tag.current.state.bags.find(row => row.id === acceptedBag.id), { ...acceptedBag, tagOutputState: "succeeded" });
  await command("advance", { flightLegId: firstLeg.flightLegId, milestone: "check-in-close" }); const atCutoff = await read(), flight = atCutoff.state.flights.find(row => row.id === firstLeg.flightLegId)!, secondLeg = atCutoff.state.passengerLegs.find(row => row.id === "pax-002-leg-102")!;
  assert.equal(Date.parse(atCutoff.clock.simulationTime), Date.parse(flight.estimatedDeparture) - 30 * 60_000); assert.equal(secondLeg.accepted, true);
  const cutoffEnvelope: CommandEnvelope = { operationId: randomUUID(), command: "acceptBag", workstationId: lobbyId, expected: { passengerLegRevision: secondLeg.revision }, payload: { passengerLegId: secondLeg.id, weightKg: 18, deviceId: tagPrinter.id } }, cutoff = await client.request(root + "/commands", cutoffEnvelope, { headers });
  await fact({ phase: "strict-cutoff", simulationTime: atCutoff.clock.simulationTime, departure: flight.estimatedDeparture, status: cutoff.status, code: cutoff.body.outcome?.code, passengerLegId: secondLeg.id }); assert.equal(cutoff.status, 422); assert.equal(cutoff.body.outcome.code, "BAG_WINDOW_CLOSED");
  const afterCutoff = await read(); assert.deepEqual(afterCutoff.state.bags, atCutoff.state.bags); assert.deepEqual(afterCutoff.state.printJobs, atCutoff.state.printJobs); assert.equal(afterCutoff.state.bags.find(row => row.id === acceptedBag.id)!.loaded, false);
  await command("advance", { flightLegId: firstLeg.flightLegId, milestone: "boarding-open" }); const gateReply = await client.request(root + "/workstations", { mode: "gate", station: "JFK" }, { headers }); assert.equal(gateReply.status, 201); const gateId: string = gateReply.body.workstationId, readerId: string = gateReply.body.readerId;
  let gateView = await read(), reader = gateView.state.devices.find(row => row.id === readerId)!; assert.ok(reader); let gateFlight = gateView.state.flights.find(row => row.id === firstLeg.flightLegId)!;
  if (reader.flightLegId !== firstLeg.flightLegId || reader.gate !== gateFlight.gate) await command("bindReader", { flightLegId: firstLeg.flightLegId, readerId }, { readerBindingRevision: reader.bindingRevision ?? 1, flightRevision: gateFlight.revision }, gateId);
  for (const task of ["gatePrepared", "aircraftAcknowledged", "readerAcknowledged"]) { gateView = await read(); reader = gateView.state.devices.find(row => row.id === readerId)!; gateFlight = gateView.state.flights.find(row => row.id === firstLeg.flightLegId)!; await command("acknowledgeReadiness", { flightLegId: firstLeg.flightLegId, readerId, task }, { readerBindingRevision: reader.bindingRevision ?? 1, flightRevision: gateFlight.revision }, gateId); }
  gateView = await read(); gateFlight = gateView.state.flights.find(row => row.id === firstLeg.flightLegId)!; await command("startBoarding", { flightLegId: firstLeg.flightLegId, readerId }, { flightRevision: gateFlight.revision }, gateId);
  const beforeBoard = await read(), boardingLeg = beforeBoard.state.passengerLegs.find(row => row.id === firstLeg.id)!, currentPass = beforeBoard.state.boardingDocuments.find(row => row.id === pass.id)!; reader = beforeBoard.state.devices.find(row => row.id === readerId)!;
  await command("boardPassenger", { flightLegId: firstLeg.flightLegId, readerId, token: currentPass.token }, { passengerLegRevision: boardingLeg.revision, documentRevision: currentPass.revision, readerBindingRevision: reader.bindingRevision ?? 1 }, gateId);
  const boarded = await read(); assert.equal(boarded.state.passengerLegs.find(row => row.id === firstLeg.id)!.boarded, true); assert.equal(boarded.state.bags.find(row => row.id === acceptedBag.id)!.loaded, false);
  const fakeRamp = await client.request(root + "/commands", { operationId: randomUUID(), command: "observeBagLoaded", workstationId: gateId, expected: { bagRevision: acceptedBag.revision }, payload: { bagId: acceptedBag.id } }, { headers }); assert.equal(fakeRamp.status, 403); assert.equal((await read()).state.bags.find(row => row.id === acceptedBag.id)!.loaded, false);
  await command("advance", { flightLegId: firstLeg.flightLegId, milestone: "boarding-close" }); const loaded = await read(), loadedBag = loaded.state.bags.find(row => row.id === acceptedBag.id)!;
  await fact({ phase: "observed-loading", bagId: loadedBag.id, licensePlate: loadedBag.licensePlate, weightKg: loadedBag.weightKg, accepted: loadedBag.accepted, loaded: loadedBag.loaded, boardedBeforeLoading: true, falseAfterBoarding: true, employeeRampStatus: fakeRamp.status, tagOutputState: loadedBag.tagOutputState });
  assert.equal(loadedBag.loaded, true); assert.equal(loadedBag.licensePlate, acceptedBag.licensePlate); assert.equal(loadedBag.weightKg, acceptedBag.weightKg); assert.equal(loadedBag.accepted, true); assert.equal(loadedBag.tagOutputState, "succeeded");
  const historyReply = await client.request(root + "/history?" + new URLSearchParams({ reservationId: reservation.id, flightLegId: firstLeg.flightLegId })); assert.equal(historyReply.status, 200); const history = operationalHistorySchema.parse(historyReply.body);
  const firstEntry = history.entries.find(row => row.operationId === first.envelope.operationId)!; assert.ok(firstEntry); assert.ok(firstEntry.facts.some(row => row.label === "Seat" && row.value === "20A")); assert.ok(firstEntry.facts.some(row => row.label === "Pass revision" && row.value === "1"));
  const loadedEntry = history.entries.find(row => row.command === "observeBagLoaded" && row.facts.some(fact => fact.label === "Bag tag" && fact.value === loadedBag.licensePlate))!; assert.ok(loadedEntry); assert.equal(loadedEntry.actorKind, "ramp"); assert.equal(Date.parse(loadedEntry.simulationTime), Date.parse(boarded.clock.simulationTime) + 30_000);
  for (const envelope of [...originals.filter(row => ["printDocument", "reprintDocument", "acceptBag"].includes(row.command)), cutoffEnvelope]) { const lookup = await client.request("/api/v1/app/operations/originals/runs/" + runId + "/operations/" + envelope.operationId); assert.equal(lookup.status, 200); assert.deepEqual(originalRunResultSchema.parse(lookup.body).envelope, envelope); }
  await fact({ phase: "history-and-originals", originalPrintEntry: firstEntry, rampEntry: loadedEntry, outputOriginals: originals.filter(row => ["printDocument", "reprintDocument"].includes(row.command)).map(row => { if (row.command !== "printDocument" && row.command !== "reprintDocument") throw Error("The output original fact requires its exact document command."); return { operationId: row.operationId, documentRevision: row.expected.documentRevision }; }), sameBagIdentity: true, syntheticLoadingObserved: true, noEmployeeDeviceOrRampEffect: true });
});

test("native incomplete bag requests revalidate current Passenger admission leg revision and cutoff", async t => {
  const { commandEnvelopeSchema, receiptSchema, originalRunResultSchema } = await import("@airline/contracts");
  const { setTimeout } = await import("node:timers/promises");
  const output = process.env.PASSENGER_07_FACTS;
  const facts: Record<string, unknown>[] = [];
  const fact = async (row: Record<string, unknown>) => { facts.push(row); if (output) await writeFile(output, JSON.stringify({ classification: "Existing Native current-purpose/domain revalidation observation; no missing-UI RED.", facts }, null, 2)); };
  for (const mode of ["module", "revision", "cutoff"] as const) await t.test(mode, async sub => {
    let armed = false, passengerEnabled = true, admitted!: () => void;
    const admissionObserved = new Promise<void>(resolve => { admitted = resolve; });
    const provider: NonNullable<ProductPlatformConfig["rolloutProvider"]> = { ...rolloutProvider, async resolveBooleanEvaluation(key, value) {
      if (armed && key === "ui.home") { armed = false; admitted(); }
      return { value: key === "ui.passenger-desk" ? passengerEnabled : ["ui.lab", "ui.home", "ui.workspace-admin"].includes(key) ? true : value, reason: "STATIC" };
    } };
    const { lab, client, headers, workspaceId } = await nativeDeskFixture(sub, [], provider);
    await fact({ phase: "fixture", mode, directory: lab.directory, dynamicBase: client.base, isolation: "private listen0/temp store and external public rollout provider admission observation" });
    const created = await client.request("/api/v1/app/operations/runs", { workspaceId, kind: "staff", preset: "normal" }, { headers }); assert.equal(created.status, 201);
    const runId = snapshotSchema.parse(created.body).runId, root = "/api/v1/app/operations/runs/" + runId;
    const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201); const workstationId: string = registered.body.workstationId;
    const read = async () => { const reply = await client.request(root + "/snapshot"); assert.equal(reply.status, 200); return snapshotSchema.parse(reply.body); };
    async function command(command: import("@airline/contracts").CommandName, payload: Record<string, unknown>, expected: Record<string, number> = {}) {
      const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command, workstationId, payload, expected }), reply = await client.request(root + "/commands", envelope, { headers });
      let receipt = receiptSchema.parse(reply.body); if (reply.status === 202) { assert.equal(command, "advance"); assert.equal(receipt.outcome.code, "CLOCK_CONTROL_PENDING"); } else assert.equal(reply.status, 200);
      for (let attempt = 0; receipt.outcome.status === "pending" && attempt < 200; attempt++) { await setTimeout(10); const original = await client.request("/api/v1/app/operations/originals/runs/" + runId + "/operations/" + envelope.operationId); assert.equal(original.status, 200); const result = originalRunResultSchema.parse(original.body); assert.deepEqual(result.envelope, envelope); receipt = result.receipt; }
      assert.equal(receipt.outcome.status, "committed"); return receipt;
    }
    let view = await read(), leg = view.state.passengerLegs.find(row => row.id === "pax-001-leg-102")!;
    const seat = view.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20A")!; assert.equal(seat.passengerLegId, null); assert.equal(seat.cabin, view.state.coupons.find(row => row.id === leg.couponId)!.cabin);
    await command("assignSeat", { passengerLegId: leg.id, seat: seat.label }, { passengerLegRevision: leg.revision, targetSeatRevision: seat.revision }); leg = (await read()).state.passengerLegs.find(row => row.id === leg.id)!;
    await command("checkIn", { passengerLegId: leg.id }, { passengerLegRevision: leg.revision }); view = await read(); leg = view.state.passengerLegs.find(row => row.id === leg.id)!;
    const owned = view.state.workstations.find(row => row.id === workstationId)!, printer = view.state.devices.find(row => row.type === "bagTagPrinter" && owned.deviceIds.includes(row.id))!;
    assert.equal(leg.accepted, true); assert.equal(leg.boarded, false); assert.equal(printer.state, "online"); assert.deepEqual(view.state.bags.filter(row => row.passengerLegId === leg.id), []);
    const envelope = commandEnvelopeSchema.parse({ operationId: randomUUID(), command: "acceptBag", workstationId, expected: { passengerLegRevision: leg.revision }, payload: { passengerLegId: leg.id, weightKg: 18.125, deviceId: printer.id } }), encoded = JSON.stringify(envelope);
    let request!: ReturnType<typeof httpRequest>, bodyReleased = false, premature = false;
    const events: { event: string; at: number; released: boolean; status?: number }[] = [], record = (event: string, status?: number) => events.push({ event, at: Date.now(), released: bodyReleased, status });
    armed = true;
    const returned = new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      request = httpRequest(client.base + root + "/commands", { method: "POST", signal: AbortSignal.timeout(10000), headers: { Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(encoded), ...headers } }, response => {
        if (!bodyReleased) premature = true; record("native-response", response.statusCode); const bytes: Buffer[] = []; response.on("data", chunk => bytes.push(chunk)); response.on("end", () => { try { resolve({ status: response.statusCode!, body: JSON.parse(Buffer.concat(bytes).toString()) }); } catch (failure) { reject(failure); } }); response.on("error", reject);
      }); request.on("error", reject); record("request-start"); request.write(encoded.slice(0, -1));
    }); void returned.catch(() => {}); sub.after(async () => { request.destroy(); }); await admissionObserved; record("initial-home-admission-observed-with-incomplete-body");
    if (mode === "module") {
      passengerEnabled = false; const passenger = await client.request("/api/v1/app/workspaces/" + workspaceId + "/modules/passenger-desk"); assert.equal(passenger.status, 404); assert.equal(passenger.body.error.code, "MODULE_WITHDRAWN");
      assert.equal((await client.request("/api/v1/app/workspaces/" + workspaceId + "/modules/home")).status, 200);
    } else if (mode === "revision") {
      const target = view.state.seats.find(row => row.flightLegId === leg.flightLegId && row.label === "20C")!; assert.equal(target.passengerLegId, null);
      await command("assignSeat", { passengerLegId: leg.id, seat: target.label }, { passengerLegRevision: leg.revision, targetSeatRevision: target.revision });
    } else {
      await command("advance", { flightLegId: leg.flightLegId, milestone: "check-in-close" }); const closed = await read(), flight = closed.state.flights.find(row => row.id === leg.flightLegId)!; assert.equal(Date.parse(closed.clock.simulationTime), Date.parse(flight.estimatedDeparture) - 30 * 60000);
    }
    const beforeRelease = await read(); assert.deepEqual(beforeRelease.state.bags.filter(row => row.passengerLegId === leg.id), []); record("current-mandatory-fact-changed"); bodyReleased = true; record("caller-body-release"); request.end(encoded.slice(-1)); const response = await returned;
    const expectedStatus = mode === "module" ? 404 : mode === "revision" ? 409 : 422, expectedCode = mode === "module" ? "MODULE_WITHDRAWN" : mode === "revision" ? "STALE_CONTEXT" : "BAG_WINDOW_CLOSED";
    const result = mode === "module" ? null : receiptSchema.parse(response.body);
    if (mode === "module") { assert.ok(response.body && typeof response.body === "object" && "error" in response.body); const error = response.body.error; assert.ok(error && typeof error === "object" && "code" in error); assert.equal(error.code, expectedCode); }
    else { assert.equal(result!.outcome.status, "rejected"); assert.equal(result!.outcome.code, expectedCode); }
    const observed = await read(), lookup = await client.request("/api/v1/app/operations/originals/runs/" + runId + "/operations/" + envelope.operationId);
    await fact({ phase: "held-bag-current-revalidation", mode, envelope, expectedStatus, actualStatus: response.status, expectedCode, originalStatus: lookup.status, revisionBeforeBody: leg.revision, revisionBeforeRelease: beforeRelease.state.passengerLegs.find(row => row.id === leg.id)!.revision, targetBagsAfter: observed.state.bags.filter(row => row.passengerLegId === leg.id), newJobCount: observed.state.printJobs.length - beforeRelease.state.printJobs.length, currentClock: observed.clock.simulationTime, premature, events });
    assert.equal(response.status, expectedStatus); assert.equal(premature, false); assert.deepEqual(observed.state.passengerLegs, beforeRelease.state.passengerLegs); assert.deepEqual(observed.state.seats, beforeRelease.state.seats); assert.deepEqual(observed.state.boardingDocuments, beforeRelease.state.boardingDocuments); assert.deepEqual(observed.state.bags, beforeRelease.state.bags); assert.deepEqual(observed.state.printJobs, beforeRelease.state.printJobs); assert.deepEqual(observed.clock, beforeRelease.clock);
    assert.equal(lookup.status, mode === "module" ? 404 : 200); if (lookup.status === 200) { const original = originalRunResultSchema.parse(lookup.body); assert.deepEqual(original.envelope, envelope); assert.deepEqual(original.receipt, result); }
  });
});
