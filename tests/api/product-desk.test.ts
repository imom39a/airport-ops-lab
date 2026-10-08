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
import { nativeDeskFixture, rolloutProvider } from "../support/product-desk-fixture.js";
import { startProcess } from "../system/process.js";
import { productSecret } from "../support/product-identity.js";
import type { ProductPlatformConfig } from "../../apps/service/src/product-platform.js";

const platform = "/api/v1/app/operations/platform";
const operating = "/api/v1/app/operations";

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
  const { client, headers, workspaceId } = await nativeDeskFixture(t);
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
  const {client,headers,workspaceId}=await nativeDeskFixture(t);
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
  const {client,headers,workspaceId,accounts}=await nativeDeskFixture(t,[{username:"native.read.only",role:"airport-agent",capabilities:[...FULL_RUN_READ_CAPABILITIES]}]);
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
  const {lab,client,headers,workspaceId,actorId}=await nativeDeskFixture(t);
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
  let enabled=true;const provider:NonNullable<ProductPlatformConfig["rolloutProvider"]>={...rolloutProvider,async resolveBooleanEvaluation(key,value){return {value:key==="ui.home"||key==="ui.passenger-desk"?enabled:key==="ui.workspace-admin"?true:value,reason:"STATIC"};}};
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
  let enabled=true;const provider:NonNullable<ProductPlatformConfig["rolloutProvider"]>={...rolloutProvider,async resolveBooleanEvaluation(key,value){return {value:key==="ui.home"||key==="ui.passenger-desk"?enabled:key==="ui.workspace-admin"?true:value,reason:"STATIC"};}};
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
  const totals=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(created.body.runId)!.count,state:db.prepare("SELECT state,clock,pending FROM runs WHERE id=?").get(created.body.runId)});
  const before=totals();requests.length=0;
  const receipt=await recovered.resolve(recovered.snapshot()[0]!);
  assert.deepEqual(requests,[{method:"GET",path:operating+"/originals/runs/"+created.body.runId+"/operations/"+envelope.operationId}],"Recovery only looks up the exact original; it never dispatches any UUID.");
  assert.deepEqual(totals(),before,"Recovery adds no actor/run receipt, deferred intent, journal effect or state change.");db.close();
  assert.deepEqual(receipt,result.body);assert.equal(recovered.snapshot()[0]!.state,"terminal");assert.deepEqual(retained.envelope,envelope);
});


test("the shared native runtime attaches actual scope and merges receipt facts without advancing delivery cursor",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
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
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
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
    return {value:key==="ui.home"?!committed:key==="ui.workspace-admin"?true:value,reason:"STATIC"};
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
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let release=()=>{},arrived=()=>{};const held=new Promise<void>(resolve=>{release=resolve;}),seen=new Promise<void>(resolve=>{arrived=resolve;});t.after(async()=>{release();});
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{
    const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});
    if(new URL(String(url)).pathname.endsWith("/search")){assert.equal(response.status,200);const actual=await response.clone().json();assert.equal(actual.reservations[0].locator,"LAB100");arrived();await held;}return response;
  }});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const original=originals.retain({kind:"run-command",realm:"named",actorId,tenantId,workspaceId,runId:created.body.runId,sourceGeneration:0,envelope:{operationId:randomUUID(),command:"pause",workstationId:runtime.snapshot().workstation!.workstationId,expected:{},payload:{}},naming:null});
  const resource=runtime.resource("home"),lease=resource.capture();let closed=0;resource.own(()=>{closed++;});runtime.selection.updateDraft({q:"Newer private draft"});
  const pending=runtime.search({q:"LAB100",station:"JFK",date:"2026-10-04",kind:"pnr"}).then(value=>({value}),error=>({error}));await seen;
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
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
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
  const {lab,client,headers,workspaceId,actorId}=await nativeDeskFixture(t);
  const created=await client.request(operating+"/runs",{preset:"empty-lab",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const root=operating+"/runs/"+created.body.runId,registered=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(registered.status,201);
  const input={flightNumber:"410",departureStation:"BOS",arrivalStation:"JFK",departureLocalDate:"2026-10-04",departureLocalTime:"15:00",durationMinutes:75,gate:"C10",layoutId:"demo-narrowbody-120",profile:"small"};
  const preview=await client.request(root+"/flights/preview",input,{headers});assert.equal(preview.status,201,JSON.stringify(preview.body));assert.equal(preview.body.records.flights[0].departureStation,"BOS");
  const grant=(stations:string[])=>client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"facilitator",airlines:["LAB"],stations},{headers});
  assert.equal((await grant(["JFK"])).status,201);const admitted=await client.request(root+"/context");assert.equal(admitted.status,200);assert.equal(admitted.body.runRole,"facilitator");assert.deepEqual(admitted.body.stations,["JFK"]);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});t.after(async()=>{db.close();});
  const totals=()=>({run:db.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(created.body.runId)!,receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=?").get(created.body.runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(created.body.runId)!.count});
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
    return {value:key==="ui.home"||key==="ui.workspace-admin"?true:value,reason:"STATIC"};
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
  const provider:NonNullable<ProductPlatformConfig["rolloutProvider"]>={...rolloutProvider,async resolveBooleanEvaluation(key,value){return {value:["ui.home","ui.workspace-admin","ui.station-board"].includes(key)?true:value,reason:"STATIC"};}};
  const {lab,client,headers,workspaceId,accounts,configurationPath}=await nativeDeskFixture(t,[{username:"native.full.observer",role:"observer",capabilities:reads}],provider);
  await (await import("node:fs/promises")).writeFile(configurationPath,JSON.stringify({workspaceAdmin:{available:true,enabled:true},stationBoard:{available:true,enabled:true}}));
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const runId=created.body.runId,root=operating+"/runs/"+runId,actorId=accounts[0]!.actorId;
  const invitation=await client.request(root+"/invitations",{role:"observer"},{headers});assert.equal(invitation.status,201);
  const reader=new ProductClient(client.base);assert.equal((await reader.login(accounts[0]!.value.username,accounts[0]!.value.password)).status,200);const rh={"X-CSRF-Token":(await reader.session()).body.csrfToken};
  assert.equal((await reader.request(operating+"/invitations/redeem",{token:invitation.body.token},{headers:rh})).status,200);
  const before=snapshotSchema.parse((await reader.request(root+"/snapshot")).body);assert.equal(before.state.reservations.some(value=>value.locator==="LAB100"),true);assert.equal(before.state.flights.some(value=>value.id==="leg-102-20261004"),true);
  assert.equal((await reader.request(root+"/context")).body.runRole,"observer");
  const grant=async(capabilities:string[])=>{const result=await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"observer",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"],capabilities},{headers});assert.equal(result.status,201);};
  for(const missing of reads){
    await grant(reads.filter(value=>value!==missing));
    for(const path of ["/api/v1/app/workspaces/"+workspaceId+"/modules/home",root+"/context",root+"/snapshot",root+"/search?type=pnr&q=LAB100"]){const denied=await reader.request(path);assert.equal(denied.status,403,missing+" is required at "+path);assert.equal(denied.body.state,undefined);assert.equal(denied.body.reservations,undefined);}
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
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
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
    const counts=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,state:db.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId)});
    const beforeResolve=counts();assert.equal(beforeResolve.receipts,5);
    const recovered=await originals.resolve(uncertain);assert.equal(recovered!.operationId,submitted[2]!.operationId);assert.equal(recovered!.outcome.status,"committed");assert.deepEqual(counts(),beforeResolve);assert.equal(submitted.length,3);
  }finally{db.close();}
  t.diagnostic(JSON.stringify({statuses:rows.map(row=>row.status),submittedCheckIns:submitted.length,accepted:eligible.map(leg=>actual.state.passengerLegs.find(value=>value.id===leg.id)!.accepted),recoveredOriginalOnly:true}));
});

test("a real native pending clock original returns null and fences the next dispatch until exact recovery",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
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
    const counts=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,run:db.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId)});
    const before=counts(),start=requests.length,recovered=await originals.resolve(pending);
    assert.equal(recovered!.outcome.status,"committed");assert.equal(recovered!.operationId,started);assert.deepEqual(requests.slice(start),[{method:"GET",path:operating+"/originals/runs/"+runId+"/operations/"+started}]);assert.deepEqual(counts(),before);
  }finally{db.close();}
  assert.equal(originals.snapshot()[0]!.state,"terminal");const next=await runtime.command("pause");assert.equal(next!.outcome.status,"committed");assert.equal(originals.snapshot().length,2);
  t.diagnostic(JSON.stringify({actualPending202:true,pendingReturnedNull:result===null,unconfirmedFeedback:unconfirmed,nextDispatchBlockedWithoutIO:true,recoveredOriginalOnly:true}));
});

test("a newer native visibility version retires private selection while an unchanged refresh preserves its draft",async t=>{
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}})});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const before=runtime.snapshot(),reservation=before.view!.snapshot.state.reservations.find(value=>value.locator==="LAB100")!;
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
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let commandRequests=0;const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>{if(new URL(String(url)).pathname.endsWith("/commands"))commandRequests++;return fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});}});
  const key="airline-original-runs-v1:named:"+actorId,raw=JSON.stringify([{kind:"unrecognized-original-kind",realm:"named",actorId,workspaceId,runId:created.body.runId,opaqueOriginalReference:"retain-this-original-without-interpreting-it"}]);
  const values=new Map<string,string>([[key,raw]]),writes:string[]=[],storage={getItem:(name:string)=>values.get(name)??null,setItem:(name:string,value:string)=>{writes.push(name);values.set(name,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});assert.equal(originals.snapshot().length,0,"An unrecognized record must not become a guessed operation or another actor's visible original.");
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const totals=()=>({run:db.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(created.body.runId),receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,created.body.runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(created.body.runId)!.count});
    const before=totals();let failure="";
    const result=await runtime.command("pause",{},{},{failed:message=>{failure=message;}}),after=totals();
    t.diagnostic(JSON.stringify({rawIndexPreserved:storage.getItem(key)===raw,originalIndexWrites:writes.filter(name=>name===key).length,commandRequests,receiptDelta:Number(after.receipts)-Number(before.receipts)}));
    assert.equal(result,null,"Unreadable original identity must block before a new command dispatch.");assert.match(failure,/stored original index cannot be read/);assert.equal(commandRequests,0);assert.equal(storage.getItem(key)===raw,true);assert.equal(writes.filter(name=>name===key).length,0);assert.deepEqual(after,before);
  }finally{db.close();}
});

test("closing the native run owner removes its private projections and resources while retaining independent originals",async t=>{
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const paths:string[]=[],transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>{paths.push(new URL(String(url)).pathname);return fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});}});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});
  const runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(created.body.runId);assert.equal(runtime.snapshot().phase,"ready");
  const before=runtime.snapshot(),reservation=before.view!.snapshot.state.reservations.find(value=>value.locator==="LAB100")!;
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
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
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
    const totals=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,run:db.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId)});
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
    return {value:key==="ui.home"||key==="ui.workspace-admin"?true:value,reason:"STATIC"};
  }};
  t.after(async()=>{release();});const {lab,client,headers,workspaceId,actorId}=await nativeDeskFixture(t,[],provider);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId,root=operating+"/runs/"+runId;
  const ws=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(ws.status,201);
  const second=new ProductClient(client.base);assert.equal((await second.login()).status,200);const secondHeaders={"X-CSRF-Token":(await second.session()).body.csrfToken};
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const totals=()=>({run:db.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId),receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count});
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
  const {lab,client,headers,workspaceId,actorId,tenantId,configurationPath}=await nativeDeskFixture(t);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId;
  await lab.stop();await writeFile(configurationPath,JSON.stringify({home:{available:true,enabled:true},workspaceAdmin:{available:true,enabled:true}}));
  const environment={OPS_PRODUCT_AUTH_ENABLED:"true",OPS_AUTH_SECRET:productSecret,OPS_PRODUCT_PLATFORM_CONFIG_PATH:configurationPath};
  server=await startProcess(lab.databasePath,undefined,testOrigin,environment);client.base=server.base;
  assert.equal((await client.session()).status,200);assert.equal((await client.request(operating+"/runs/"+runId+"/context")).status,200);
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  const paths:string[]=[],transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:(url,init)=>{paths.push(init!.method+" "+new URL(String(url)).pathname);return fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});}});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage}),runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});runtime.pauseSubscription(true);await runtime.attach(runId);assert.equal(runtime.snapshot().phase,"ready");
  assert.equal((await runtime.command("loseNextReply",{workstationId:runtime.snapshot().workstation!.workstationId}))!.outcome.status,"committed");
  assert.equal(await runtime.command("pause"),null,"The actual declared-length truncation cannot become a terminal command result.");const original=originals.snapshot().find(row=>row.envelope.command==="pause")!;assert.equal(original.state,"uncertain");assert.equal(original.receipt,undefined);runtime.dispose();
  const beforeDatabase=new DatabaseSync(lab.databasePath,{readOnly:true});let before;try{before={run:beforeDatabase.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId),receipts:beforeDatabase.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:beforeDatabase.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:beforeDatabase.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,journalRows:beforeDatabase.prepare("SELECT sequence,event FROM journal WHERE run_id=? ORDER BY sequence").all(runId)};assert.equal(before.receipts,2);}finally{beforeDatabase.close();}
  const port=server.port,firstPid=server.child.pid;await server.stop("SIGKILL");server=await startProcess(lab.databasePath,port,testOrigin,environment);assert.notEqual(server.child.pid,firstPid);assert.equal((await client.session()).status,200);
  const reloaded=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage});assert.equal(reloaded.snapshot().find(row=>row.envelope.operationId===original.envelope.operationId)!.state,"uncertain");
  const check=()=>{const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{return {run:db.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId),receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE actor_id=? AND run_id=?").get(actorId,runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count,journalRows:db.prepare("SELECT sequence,event FROM journal WHERE run_id=? ORDER BY sequence").all(runId)};}finally{db.close();}};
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
  const {lab,client,headers,workspaceId,actorId,tenantId,accounts}=await nativeDeskFixture(t,[{username:"native.role.agent",role:"airport-agent"},{username:"native.role.observer",role:"observer",capabilities:[...FULL_RUN_READ_CAPABILITIES]},{username:"native.role.admin",role:"airport-agent"}]);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId,root=operating+"/runs/"+runId,snapshot=snapshotSchema.parse(created.body);
  const agent=new ProductClient(client.base);assert.equal((await agent.login(accounts[0]!.value.username,accounts[0]!.value.password)).status,200);const agentHeaders={"X-CSRF-Token":(await agent.session()).body.csrfToken};
  assert.equal((await agent.request(root+"/context")).status,403,"A full workspace grant still needs actual current run membership.");
  const deniedCreate=await agent.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers:agentHeaders});assert.equal(deniedCreate.status,403);assert.equal(deniedCreate.body.error.code,"FACILITATOR_REQUIRED");
  const invite=await client.request(root+"/invitations",{role:"airport-agent"},{headers});assert.equal(invite.status,201);assert.equal((await agent.request(operating+"/invitations/redeem",{token:invite.body.token},{headers:agentHeaders})).status,200);
  const current=await agent.request(root+"/context");assert.equal(current.status,200);assert.equal(current.body.runRole,"airport-agent");
  const registration=await agent.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers:agentHeaders});assert.equal(registration.status,201);
  const db=new DatabaseSync(lab.databasePath,{readOnly:true});try{
    const totals=()=>({run:db.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId),receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=?").get(runId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE run_id=?").get(runId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(runId)!.count});
    const before=totals();assert.equal(db.prepare("SELECT role FROM memberships WHERE run_id=? AND actor_id=?").get(runId,accounts[0]!.actorId)!.role,"airport-agent");
    for(const command of ["pause","reset"]){const denied=await agent.request(root+"/commands",{operationId:randomUUID(),command,workstationId:registration.body.workstationId,expected:{},payload:{}},{headers:agentHeaders});assert.equal(denied.status,403);assert.equal(denied.body.error.code,"FORBIDDEN");}
    assert.deepEqual(totals(),before);
  }finally{db.close();}
  const observer=new ProductClient(client.base);assert.equal((await observer.login(accounts[1]!.value.username,accounts[1]!.value.password)).status,200);const observerHeaders={"X-CSRF-Token":(await observer.session()).body.csrfToken};
  const observerInvite=await client.request(root+"/invitations",{role:"observer"},{headers});assert.equal(observerInvite.status,201);assert.equal((await observer.request(operating+"/invitations/redeem",{token:observerInvite.body.token},{headers:observerHeaders})).status,200);assert.equal((await observer.request(root+"/context")).body.runRole,"observer");assert.equal((await observer.request(root+"/snapshot")).status,200);assert.equal((await observer.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers:observerHeaders})).status,403);assert.deepEqual((await observer.request(root+"/workstations")).body.workstations,[]);
  assert.equal((await client.request(platform+"/tenants/"+tenantId+"/memberships",{actorId:accounts[2]!.actorId,role:"tenant-admin"},{headers})).status,201);assert.equal((await client.request(platform+"/workspaces/"+workspaceId+"/grants/"+accounts[2]!.actorId,undefined,{method:"DELETE",headers})).status,200);
  const admin=new ProductClient(client.base);assert.equal((await admin.login(accounts[2]!.value.username,accounts[2]!.value.password)).status,200);assert.equal((await admin.request(platform+"/tenants/"+tenantId+"/workspaces")).status,200);const adminDenied=await admin.request(root+"/snapshot");assert.equal(adminDenied.status,403);assert.equal(adminDenied.body.error.code,"RUN_SCOPE_REQUIRED");assert.equal(adminDenied.body.state,undefined);
  const departures=[...new Set(snapshot.state.flights.map(flight=>flight.departureStation))],arrivals=[...new Set(snapshot.state.flights.map(flight=>flight.arrivalStation))];assert.ok(departures.some(station=>!arrivals.includes(station)));
  const primaryRegistration=await client.request(root+"/workstations",{mode:"lobby",station:"JFK"},{headers});assert.equal(primaryRegistration.status,201);
  assert.equal((await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"airport-agent",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"]},{headers})).status,201);const downgraded=await client.request(root+"/context");assert.equal(downgraded.status,200);assert.equal(downgraded.body.runRole,"airport-agent");
  const formerFacilitator=new DatabaseSync(lab.databasePath,{readOnly:true});try{assert.equal(formerFacilitator.prepare("SELECT role FROM memberships WHERE run_id=? AND actor_id=?").get(runId,actorId)!.role,"facilitator");const before=formerFacilitator.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId),receipts=formerFacilitator.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=?").get(runId);for(const command of ["pause","reset"]){assert.equal((await client.request(root+"/commands",{operationId:randomUUID(),command,workstationId:primaryRegistration.body.workstationId,expected:{},payload:{}},{headers})).status,403);}assert.deepEqual(formerFacilitator.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId),before);assert.deepEqual(formerFacilitator.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=?").get(runId),receipts);}finally{formerFacilitator.close();}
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
  const {client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
  const created=await client.request(operating+"/runs",{preset:"normal",kind:"staff",workspaceId},{headers});assert.equal(created.status,201);const runId=created.body.runId;
  const identity=new OperationalContext({realm:"named",actorId,credentialReference:headers["X-CSRF-Token"],tenantId:null,workspaceId:null,runId:null,installationId:null,sourceGeneration:null,visibilityVersion:null,moduleId:null});
  let denied=false;const transport=createOperationalTransport({realm:"named",origin:client.base,csrfToken:()=>headers["X-CSRF-Token"],fetch:async(url,init)=>{const response=await fetch(url,{...init,headers:{...init?.headers,Cookie:client.cookie,Origin:testOrigin}});if(new URL(String(url)).pathname.endsWith("/search")){assert.equal(response.status,403);assert.equal((await response.clone().json()).error.code,"FULL_RUN_READ_REQUIRED");denied=true;}return response;}});
  const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const originals=new OriginalOperations({realm:"named",actorId,transport,capture:()=>identity.capture(),storage}),runtime=new OperatingRuntime({scope:{...identity.capture().context,tenantId,workspaceId},transport,originals,storage});t.after(()=>runtime.dispose());runtime.pauseSubscription(true);await runtime.attach(runId);assert.equal(runtime.snapshot().phase,"ready");
  const workstation=runtime.snapshot().workstation!,original=originals.retain({kind:"run-command",realm:"named",actorId,tenantId,workspaceId,runId,sourceGeneration:0,envelope:{operationId:randomUUID(),command:"pause",workstationId:workstation.workstationId,expected:{},payload:{}},naming:null});
  const resource=runtime.resource("home"),lease=resource.capture();let retired=0;resource.own(()=>{retired++;});runtime.selection.updateDraft({q:"Former private query"});
  assert.equal((await client.request(platform+"/workspaces/"+workspaceId+"/grants",{actorId,role:"facilitator",airlines:["LAB"],stations:["JFK","ATL","BOS","ORD","LAX"],capabilities:["flight.read"]},{headers})).status,201);
  await assert.rejects(runtime.search({q:"LAB100",station:"JFK",date:"2026-10-04",kind:"all"}));assert.equal(denied,true);
  t.diagnostic(JSON.stringify({actualNativeFullReadDenial403:true,phase:runtime.snapshot().phase,privateFrameRetained:runtime.snapshot().view!==null,leaseCurrent:lease.isCurrent(),retired}));
  assert.equal(runtime.snapshot().phase,"blocked");assert.equal(runtime.snapshot().view,null);assert.equal(runtime.snapshot().context,null);assert.equal(runtime.snapshot().workstation,null);assert.equal(lease.isCurrent(),false);assert.equal(retired,1);assert.equal(runtime.selection.snapshot().draft.q,"");assert.deepEqual(originals.snapshot()[0]!.envelope,original.envelope);assert.equal(originals.snapshot()[0]!.state,"uncertain");
});


test("a returned older native snapshot cannot replace newer matched receipt facts or same-run selection intent",async t=>{
  const {lab,client,headers,workspaceId,actorId,tenantId}=await nativeDeskFixture(t);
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
  const totals=()=>({receipts:db.prepare("SELECT COUNT(*) AS count FROM receipts WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,intents:db.prepare("SELECT COUNT(*) AS count FROM intents WHERE run_id=? AND actor_id=?").get(created.body.runId,actorId)!.count,journal:db.prepare("SELECT COUNT(*) AS count FROM journal WHERE run_id=?").get(created.body.runId)!.count,state:db.prepare("SELECT state,clock,pending FROM runs WHERE id=?").get(created.body.runId)});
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
      return { value: key === "ui.home" || key === "ui.passenger-desk" ? enabled : key === "ui.workspace-admin" ? true : value, reason: "STATIC" };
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
    runs: db.prepare("SELECT id,state,clock,pending,sequence,status,replacement FROM runs WHERE id IN (?,?) ORDER BY id").all(runId, resetSnapshot.runId),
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
  const { lab, client, headers, workspaceId, actorId, tenantId } = await nativeDeskFixture(t);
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
  const effects = () => ({ receipts: db.prepare("SELECT operation_id,receipt FROM receipts WHERE run_id=? ORDER BY operation_id").all(runId), intents: db.prepare("SELECT operation_id,target,result FROM intents WHERE run_id=? ORDER BY operation_id").all(runId), journal: db.prepare("SELECT sequence,event FROM journal WHERE run_id=? ORDER BY sequence").all(runId), run: db.prepare("SELECT state,clock,pending,sequence FROM runs WHERE id=?").get(runId) });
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
