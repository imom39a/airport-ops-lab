import {test,expect} from "@playwright/test";
import {randomUUID} from "node:crypto";
import {readFile,writeFile} from "node:fs/promises";
import {nativeHomeFixture,nativeOperating} from "./support/product-home.js";

test.use({trace:"off"});

test("a retained named original remains independently recoverable after Home rollout withdrawal without another dispatch",async({page},info)=>{
  await info.attach("prepared-build-receipt",{path:process.env.OPS_E2E_BUILD_RECEIPT!,contentType:"application/json"});
  const fixture=await nativeHomeFixture(page),root=nativeOperating+"/runs/"+fixture.run.runId;
  const enabledModuleConfiguration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const registered=await page.request.post(root+"/workstations",{headers:fixture.headers,data:{mode:"lobby",station:"JFK"}});expect(registered.status()).toBe(201);
  const workstation=await registered.json(),envelope={operationId:randomUUID(),command:"pause",workstationId:workstation.workstationId,expected:{},payload:{}};
  const original={kind:"run-command",realm:"named",actorId:fixture.actorId,tenantId:fixture.tenant.id,workspaceId:fixture.workspace.id,runId:fixture.run.runId,sourceGeneration:0,envelope,naming:null,state:"uncertain",message:"Result not confirmed. Resolve this exact original before another action."};
  await page.evaluate(record=>sessionStorage.setItem("airline-original-runs-v1:named:"+record.actorId,JSON.stringify([record])),original);
  const committed=await page.request.post(root+"/commands",{headers:fixture.headers,data:envelope});expect(committed.status()).toBe(200);const receipt=await committed.json();expect(receipt.outcome.status).toBe("committed");
  const beforeReply=await page.request.get(root+"/export");expect(beforeReply.status()).toBe(200);const before=await beforeReply.json();expect(before.commands).toHaveLength(1);
  const configuration=JSON.parse(await readFile(fixture.configurationPath,"utf8"));await writeFile(fixture.configurationPath,JSON.stringify({...configuration,home:{...configuration.home,enabled:false},passengerDesk:{...configuration.passengerDesk,enabled:false}}));
  expect((await page.request.get(root+"/snapshot")).status()).toBe(404);
  const requests:{method:string;path:string}[]=[];page.on("request",request=>{const path=new URL(request.url()).pathname;if(path.startsWith(nativeOperating+"/originals/")||path.endsWith("/commands"))requests.push({method:request.method(),path});});
  await page.goto("/app/originals");
  await expect(page.getByRole("heading",{name:"Original operations",exact:true,level:1})).toBeVisible();
  await expect(page.getByRole("link",{name:"Home",exact:true})).toHaveCount(0);
  const item=page.getByRole("region",{name:"Original "+envelope.operationId,exact:true});
  await expect(item).toContainText("Result not confirmed");await expect(item).toContainText(fixture.run.runId);await expect(item).toContainText(fixture.workspace.id);
  await item.getByRole("button",{name:"Resolve original",exact:true}).click();
  await expect(item).toContainText("Completed");await expect(item).toContainText("Run time updated.");
  expect(requests).toEqual([{method:"GET",path:nativeOperating+"/originals/runs/"+fixture.run.runId+"/operations/"+envelope.operationId}]);
  await page.reload();await expect(page.getByRole("region",{name:"Original "+envelope.operationId,exact:true})).toContainText("Completed");
  await writeFile(fixture.configurationPath,JSON.stringify(configuration));
  const afterReply=await page.request.get(root+"/export");expect(afterReply.status()).toBe(200);const after=await afterReply.json();
  expect(after.commands).toEqual(before.commands);expect(after.clockControls).toEqual(before.clockControls);expect(after.finalSnapshot).toEqual(before.finalSnapshot);
  const independent=await page.request.get(nativeOperating+"/originals/runs/"+fixture.run.runId+"/operations/"+envelope.operationId);expect(independent.status()).toBe(200);const saved=await independent.json();expect(saved.envelope).toEqual(envelope);expect(saved.receipt).toEqual(receipt);expect(saved.actorId).toBe(fixture.actorId);
  await page.screenshot({path:info.outputPath("withdrawn-home-original-recovery.png"),fullPage:true});
});

test("native pending and rejected originals retain distinct outcomes and exact lookup cannot dispatch again",async({page},info)=>{
  await info.attach("prepared-build-receipt",{path:process.env.OPS_E2E_BUILD_RECEIPT!,contentType:"application/json"});
  const fixture=await nativeHomeFixture(page),root=nativeOperating+"/runs/"+fixture.run.runId;
  const enabledModuleConfiguration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const registered=await page.request.post(root+"/workstations",{headers:fixture.headers,data:{mode:"lobby",station:"JFK"}});expect(registered.status()).toBe(201);const workstation=await registered.json();
  const eligible=fixture.run.state.passengerLegs.find(leg=>!leg.accepted&&leg.seat&&!leg.hold)!;expect(eligible).toBeTruthy();expect(eligible.revision).toBeGreaterThan(0);
  const step={operationId:randomUUID(),command:"step",workstationId:workstation.workstationId,expected:{},payload:{}},checkIn={operationId:randomUUID(),command:"checkIn",workstationId:workstation.workstationId,expected:{passengerLegRevision:Number.MAX_SAFE_INTEGER},payload:{passengerLegId:eligible.id}};
  const records=[step,checkIn].map(envelope=>({kind:"run-command",realm:"named",actorId:fixture.actorId,tenantId:fixture.tenant.id,workspaceId:fixture.workspace.id,runId:fixture.run.runId,sourceGeneration:0,envelope,naming:null,state:"uncertain",message:"Result not confirmed. Resolve this exact original before another action."}));
  await page.evaluate(rows=>sessionStorage.setItem("airline-original-runs-v1:named:"+rows[0]!.actorId,JSON.stringify(rows)),records);
  const pendingResponse=await page.request.post(root+"/commands",{headers:fixture.headers,data:step});expect(pendingResponse.status()).toBe(202);const pending=await pendingResponse.json();expect(pending.outcome.status).toBe("pending");
  const rejectedResponse=await page.request.post(root+"/commands",{headers:fixture.headers,data:checkIn});expect(rejectedResponse.status()).toBe(409);const rejected=await rejectedResponse.json();expect(rejected.outcome.status).toBe("rejected");
  await page.evaluate(({rows,pending,rejected})=>sessionStorage.setItem("airline-original-runs-v1:named:"+rows[0]!.actorId,JSON.stringify([{...rows[0],state:"pending",receipt:pending,message:pending.outcome.message},{...rows[1],state:"terminal",receipt:rejected,message:rejected.outcome.message}])),{rows:records,pending,rejected});
  await expect.poll(async()=>{const reply=await page.request.get(root+"/operations/"+step.operationId);expect(reply.status()).toBe(200);return (await reply.json()).outcome.status;}).toBe("committed");
  const terminalReply=await page.request.get(root+"/operations/"+step.operationId);expect(terminalReply.status()).toBe(200);const terminal=await terminalReply.json();expect(terminal.operationId).toBe(step.operationId);
  const beforeReply=await page.request.get(root+"/export");expect(beforeReply.status()).toBe(200);const before=await beforeReply.json();
  const simulatorRows=before.commands.filter((row:{input:{workstationId:string}})=>row.input.workstationId==="simulator");expect(simulatorRows).toHaveLength(1);
  expect(simulatorRows[0]).toMatchObject({input:{command:"checkIn",payload:{passengerLegId:"pax-004-leg-102"},workstationId:"simulator"},outcome:{command:"checkIn",outcome:{status:"committed"}}});
  const baselineIds=before.commands.map((row:{input:{operationId:string}})=>row.input.operationId).sort();expect(baselineIds).toEqual([step.operationId,checkIn.operationId,simulatorRows[0].input.operationId].sort());
  expect(before.commands.find((row:{input:{operationId:string}})=>row.input.operationId===step.operationId)).toEqual({input:step,outcome:terminal});
  expect(before.commands.find((row:{input:{operationId:string}})=>row.input.operationId===checkIn.operationId)).toEqual({input:checkIn,outcome:rejected});
  await info.attach("native-original-prerequisites",{body:JSON.stringify({step:{input:step,http:202,returned:pending,terminal},checkIn:{input:checkIn,http:409,receipt:rejected},baselineIds,commands:before.commands,clockControls:before.clockControls}),contentType:"application/json"});
  const requests:{method:string;path:string}[]=[];page.on("request",request=>{const path=new URL(request.url()).pathname;if(path.startsWith(nativeOperating+"/originals/")||path.endsWith("/commands"))requests.push({method:request.method(),path});});
  await page.goto("/app/originals");await expect(page.getByRole("heading",{name:"Original operations",exact:true,level:1})).toBeVisible();
  const pendingItem=page.getByRole("region",{name:"Original "+step.operationId,exact:true}),rejectedItem=page.getByRole("region",{name:"Original "+checkIn.operationId,exact:true});
  await expect(pendingItem).toContainText("Pending");await expect(pendingItem.getByRole("button",{name:"Resolve original",exact:true})).toBeEnabled();
  await expect(rejectedItem).toContainText("Rejected");await expect(rejectedItem).not.toContainText("Completed");await expect(rejectedItem.getByRole("button",{name:"Resolve original",exact:true})).toHaveCount(0);
  await pendingItem.getByRole("button",{name:"Resolve original",exact:true}).click();await expect(pendingItem).toContainText("Completed");
  expect(requests).toEqual([{method:"GET",path:nativeOperating+"/originals/runs/"+fixture.run.runId+"/operations/"+step.operationId}]);
  await page.reload();await expect(page.getByRole("region",{name:"Original "+checkIn.operationId,exact:true})).toContainText("Rejected");
  const afterReply=await page.request.get(root+"/export");expect(afterReply.status()).toBe(200);const after=await afterReply.json();expect(after.commands).toEqual(before.commands);expect(after.clockControls).toEqual(before.clockControls);expect(after.pendingWork).toEqual(before.pendingWork);expect(after.finalSnapshot).toEqual(before.finalSnapshot);
  await info.attach("native-original-outcomes",{body:JSON.stringify({step:{operationId:step.operationId,http:202,outcome:pending.outcome.status},checkIn:{operationId:checkIn.operationId,http:409,outcome:rejected.outcome.status},lookup:requests,effectsUnchanged:true}),contentType:"application/json"});
  await page.screenshot({path:info.outputPath("pending-and-rejected-originals.png"),fullPage:true});
});

test("an unrecognized original index stays intact with an explicit recovery notice instead of an empty successful index",async({page},info)=>{
  await info.attach("prepared-build-receipt",{path:process.env.OPS_E2E_BUILD_RECEIPT!,contentType:"application/json"});
  const fixture=await nativeHomeFixture(page),root=nativeOperating+"/runs/"+fixture.run.runId;
  const enabledModuleConfiguration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const raw=JSON.stringify([{kind:"unrecognized-original-kind",realm:"named",actorId:fixture.actorId,workspaceId:fixture.workspace.id,runId:fixture.run.runId,opaqueOriginalReference:"preserve-without-interpreting"}]),key="airline-original-runs-v1:named:"+fixture.actorId;
  await page.evaluate(({key,raw})=>sessionStorage.setItem(key,raw),{key,raw});
  const beforeReply=await page.request.get(root+"/export");expect(beforeReply.status()).toBe(200);const before=await beforeReply.json();expect(before.commands).toHaveLength(0);
  const requests:string[]=[];page.on("request",request=>{const path=new URL(request.url()).pathname;if(path.startsWith(nativeOperating+"/originals/")||path.endsWith("/commands"))requests.push(request.method()+" "+path);});
  await page.goto("/app/originals");await expect(page.getByRole("heading",{name:"Original operations",exact:true,level:1})).toBeVisible();
  await expect(page.getByText("Stored originals need recovery",{exact:true})).toBeVisible();await expect(page.getByText("No retained originals",{exact:true})).toHaveCount(0);await expect(page.getByRole("button",{name:"Resolve original",exact:true})).toHaveCount(0);
  expect(await page.evaluate(key=>sessionStorage.getItem(key),key)).toBe(raw);expect(requests).toEqual([]);
  await page.reload();await expect(page.getByText("Stored originals need recovery",{exact:true})).toBeVisible();expect(await page.evaluate(key=>sessionStorage.getItem(key),key)).toBe(raw);
  const afterReply=await page.request.get(root+"/export");expect(afterReply.status()).toBe(200);const after=await afterReply.json();expect(after.commands).toEqual(before.commands);expect(after.clockControls).toEqual(before.clockControls);expect(after.finalSnapshot).toEqual(before.finalSnapshot);
  await page.screenshot({path:info.outputPath("unrecognized-original-index.png"),fullPage:true});
});


test("native journal expiration restores the current projection through the same scoped stream without losing newer Home intent", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const { openHomeRun, currentNativeRun } = await import("./support/product-home.js");
  const { receiptSchema } = await import("@airline/contracts");
  const { operationEnvelope } = await import("@airline/operational-client");
  // Observe only real messages emitted by the native EventSource constructor.
  // No second subscription, synthetic frame or private runtime access is used.
  await page.addInitScript(() => {
    const NativeSource = window.EventSource;
    const facts: { type: string; url: string; data?: string }[] = [];
    Object.defineProperty(window, "nativeDeliveryFacts", { value: facts });
    window.EventSource = class extends NativeSource {
      constructor(url: string | URL, options?: EventSourceInit) {
        super(url, options);
        facts.push({ type: "created", url: this.url });
        for (const type of ["transaction", "delivery.status", "resync.required"]) {
          super.addEventListener(type, event => {
            if ("data" in event && typeof event.data === "string") facts.push({ type, url: this.url, data: event.data });
          });
        }
      }
      override close() { facts.push({ type: "closed", url: this.url }); super.close(); }
    };
  });
  const fixture = await nativeHomeFixture(page), root = nativeOperating + "/runs/" + fixture.run.runId;
  const enabledModuleConfiguration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const methods: { method: string; path: string; query: string }[] = [];
  page.on("request", request => { const url = new URL(request.url()); if (url.pathname.startsWith(root)) methods.push({ method: request.method(), path: url.pathname, query: url.search }); });
  await openHomeRun(page, fixture);
  const operating = page.getByRole("region", { name: "Operating context", exact: true });
  await expect(operating.getByText("Current", { exact: true })).toBeVisible();
  const deliveryFacts = () => page.evaluate(() => Reflect.get(window, "nativeDeliveryFacts") as { type: string; url: string; data?: string }[]);
  expect((await deliveryFacts()).filter(value => value.type === "created")).toHaveLength(1);
  const query = page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true });
  await query.fill("keep-newer-home-intent-through-a-real-gap");
  const ownedReply = await page.request.get(root + "/workstations"); expect(ownedReply.status()).toBe(200);
  const owned = await ownedReply.json(); expect(owned.workstations).toHaveLength(1);
  const workstationId = owned.workstations[0].workstationId;
  const initial = await currentNativeRun(page, fixture.run.runId), flight = initial.state.flights[0]!;
  const delay = operationEnvelope("delayLiveDelivery", workstationId, { workstationId, delayMs: 5_000 });
  const delayReply = await page.request.post(root + "/commands", { headers: fixture.headers, data: delay }); expect(delayReply.status()).toBe(200);
  const delayReceipt = receiptSchema.parse(await delayReply.json()); expect(delayReceipt.outcome.status).toBe("committed");
  await expect(operating.getByText("Catching up", { exact: true })).toBeVisible();
  const gate = operationEnvelope("changeGate", workstationId, { flightLegId: flight.id, gate: "N07" }, { flightRevision: flight.revision });
  const gateReply = await page.request.post(root + "/commands", { headers: fixture.headers, data: gate }); expect(gateReply.status()).toBe(200);
  const gateReceipt = receiptSchema.parse(await gateReply.json()); expect(gateReceipt.outcome.status).toBe("committed");
  const changed = await currentNativeRun(page, fixture.run.runId); expect(changed.state.flights.find(value => value.id === flight.id)!.gate).toBe("N07");
  const expire = operationEnvelope("expireHistory", workstationId, {});
  const expireReply = await page.request.post(root + "/commands", { headers: fixture.headers, data: expire }); expect(expireReply.status()).toBe(200);
  const expireReceipt = receiptSchema.parse(await expireReply.json()); expect(expireReceipt.outcome.status).toBe("committed");
  const current = await currentNativeRun(page, fixture.run.runId);
  const beforeReply = await page.request.get(root + "/export"); expect(beforeReply.status()).toBe(200); const before = await beforeReply.json();
  expect(before.commands.map((value: { input: { operationId: string } }) => value.input.operationId).sort()).toEqual([delay.operationId, gate.operationId, expire.operationId].sort());
  await expect.poll(async () => (await deliveryFacts()).some(value => value.type === "resync.required")).toBe(true);
  const facts = await deliveryFacts(), resync = JSON.parse(facts.find(value => value.type === "resync.required")!.data!);
  expect(resync).toEqual({ runId: fixture.run.runId, floor: current.cursor.sequence, current: current.cursor.sequence });
  await expect(operating.getByText("Current", { exact: true })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: flight.displayFlight })).toContainText("N07");
  await expect(query).toHaveValue("keep-newer-home-intent-through-a-real-gap");
  const settled = await deliveryFacts(), streams = settled.filter(value => value.type === "created"); expect(streams).toHaveLength(2);
  const replacement = new URL(streams[1]!.url); expect(replacement.pathname).toBe(root + "/events"); expect(replacement.searchParams.get("after")).toBe(String(current.cursor.sequence)); expect(replacement.searchParams.get("workstationId")).toBe(workstationId);
  expect(settled.some(value => value.type === "closed" && value.url === streams[0]!.url)).toBe(true);
  expect(methods.filter(value => value.method === "POST" && value.path.endsWith("/workstations"))).toHaveLength(1);
  expect(methods.filter(value => value.method === "POST" && value.path.endsWith("/commands"))).toEqual([]);
  expect(methods.filter(value => value.method === "GET" && value.path.endsWith("/context"))).toHaveLength(2);
  expect(methods.filter(value => value.method === "GET" && value.path.endsWith("/snapshot"))).toHaveLength(2);
  const observed = await currentNativeRun(page, fixture.run.runId); expect(observed.state).toEqual(current.state); expect(observed.cursor).toEqual(current.cursor);
  expect(observed.state.passengerLegs).toEqual(fixture.run.state.passengerLegs); expect(observed.state.seats).toEqual(fixture.run.state.seats); expect(observed.state.audit).toEqual(changed.state.audit);
  const afterReply = await page.request.get(root + "/export"); expect(afterReply.status()).toBe(200); const after = await afterReply.json();
  expect(after.commands).toEqual(before.commands); expect(after.clockControls).toEqual(before.clockControls); expect(after.finalSnapshot).toEqual(before.finalSnapshot);
  await info.attach("actual-native-resync-facts", { body: JSON.stringify({ resync, streams, observedNativeFrames: settled, browserMethods: methods, operationIds: [delay.operationId, gate.operationId, expire.operationId], currentCursor: current.cursor, effectsUnchangedAroundRecovery: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("named-home-current-after-real-journal-gap.png"), fullPage: true });
});

test("native protected receipts migrate to a safe browser recovery index and withdrawal cannot restore cached observations", async ({ page }, info) => {
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const { receiptSchema, snapshotSchema, originalRunResultSchema } = await import("@airline/contracts");
  const fixture = await nativeHomeFixture(page), root = nativeOperating + "/runs/" + fixture.run.runId;
  const enabledModuleConfiguration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...enabledModuleConfiguration, lab: { available: true, enabled: true } }));
  const registered = await page.request.post(root + "/workstations", { headers: fixture.headers, data: { mode: "lobby", station: fixture.run.state.flights[0]!.departureStation } });
  expect(registered.status()).toBe(201);
  const workstation = await registered.json();
  const leg = fixture.run.state.passengerLegs.find(value => value.flightLegId === fixture.run.state.flights[0]!.id && !value.accepted && value.seat && !value.hold)!;
  expect(leg).toBeTruthy();
  const checkIn = { operationId: randomUUID(), command: "checkIn", workstationId: workstation.workstationId, expected: { passengerLegRevision: leg.revision }, payload: { passengerLegId: leg.id } };
  const rejected = { ...checkIn, operationId: randomUUID(), expected: { passengerLegRevision: Number.MAX_SAFE_INTEGER } };
  const reset = { operationId: randomUUID(), command: "reset", workstationId: workstation.workstationId, expected: {}, payload: { preset: "normal" } };
  const checkedReply = await page.request.post(root + "/commands", { headers: fixture.headers, data: checkIn });
  expect(checkedReply.status()).toBe(200);
  const checkedReceipt = receiptSchema.parse(await checkedReply.json());
  expect(checkedReceipt.outcome.status).toBe("committed");
  const document = checkedReceipt.changes.updates.find(value => value.collection === "boardingDocuments");
  expect(document).toBeTruthy();
  if (!document || !("token" in document.entity)) throw Error("The actual check-in receipt must include its protected boarding document.");
  const documentToken = document.entity.token;
  const rejectedReply = await page.request.post(root + "/commands", { headers: fixture.headers, data: rejected });
  expect(rejectedReply.status()).toBe(409);
  const rejectedReceipt = receiptSchema.parse(await rejectedReply.json());
  expect(rejectedReceipt.outcome.status).toBe("rejected");
  expect(rejectedReceipt.outcome.context?.passengerLegs?.some(value => value.id === leg.id)).toBe(true);
  const resetReply = await page.request.post(root + "/commands", { headers: fixture.headers, data: reset });
  expect(resetReply.status()).toBe(200);
  const resetReceipt = receiptSchema.parse(await resetReply.json());
  expect(resetReceipt.outcome.code).toBe("RUN_REPLACED");
  const replacement = snapshotSchema.parse(resetReceipt.outcome.details?.snapshot);
  expect(replacement.state.passengers.length).toBeGreaterThan(0);
  const records = [checkIn, rejected, reset].map((envelope, index) => ({
    kind: "run-command", realm: "named", actorId: fixture.actorId, tenantId: fixture.tenant.id, workspaceId: fixture.workspace.id,
    runId: fixture.run.runId, sourceGeneration: 0, envelope, naming: null,
    ...(index === 0 ? { state: "uncertain", message: "Result not confirmed. Resolve this exact original before another action." } : {
      state: "terminal", receipt: index === 1 ? rejectedReceipt : resetReceipt, message: (index === 1 ? rejectedReceipt : resetReceipt).outcome.message,
    }),
  }));
  const key = "airline-original-runs-v1:named:" + fixture.actorId, legacyRaw = JSON.stringify(records);
  expect(legacyRaw).toContain('"passengerLegs"'); expect(legacyRaw).toContain('"snapshot"');
  await page.evaluate(({ key, raw }) => sessionStorage.setItem(key, raw), { key, raw: legacyRaw });
  async function exported(runId: string) {
    const reply = await page.request.get(nativeOperating + "/runs/" + runId + "/export");
    expect(reply.status()).toBe(200);
    return reply.json();
  }
  const before = { old: await exported(fixture.run.runId), replacement: await exported(replacement.runId) };
  expect(before.old.commands).toHaveLength(3);
  const requests: { method: string; path: string }[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(nativeOperating + "/originals/") || path.endsWith("/commands")) requests.push({ method: request.method(), path });
  });
  await page.goto("/app/originals");
  await expect(page.getByRole("heading", { name: "Original operations", exact: true, level: 1 })).toBeVisible();
  const checkedItem = page.getByRole("region", { name: "Original " + checkIn.operationId, exact: true });
  const rejectedItem = page.getByRole("region", { name: "Original " + rejected.operationId, exact: true });
  const resetItem = page.getByRole("region", { name: "Original " + reset.operationId, exact: true });
  await expect(checkedItem).toContainText("Result not confirmed");
  await expect(rejectedItem).toContainText("Rejected"); await expect(resetItem).toContainText("Completed");
  expect(requests).toEqual([]);
  const phases: Record<string, string> = {};
  async function safeIndex(phase: string, statuses: (string | null)[]) {
    const raw = await page.evaluate(key => sessionStorage.getItem(key), key);
    expect(raw).not.toBeNull(); phases[phase] = raw!;
    expect(raw).not.toContain(documentToken);
    expect(raw).not.toContain('"receipt"'); expect(raw).not.toContain('"message"');
    expect(raw).not.toContain('"snapshot"'); expect(raw).not.toContain('"context"'); expect(raw).not.toContain('"changes"');
    expect(raw).not.toContain(fixture.headers["X-CSRF-Token"]);
    const rows = JSON.parse(raw!);
    expect(rows.map((value: { envelope: unknown }) => value.envelope)).toEqual([checkIn, rejected, reset]);
    expect(rows.map((value: { outcome?: { status: string } }) => value.outcome?.status ?? null)).toEqual(statuses);
    expect(rows.every((value: { actorId: string; realm: string; runId: string; workspaceId: string; tenantId: string; naming: unknown }) => value.actorId === fixture.actorId && value.realm === "named" && value.runId === fixture.run.runId && value.workspaceId === fixture.workspace.id && value.tenantId === fixture.tenant.id && value.naming === null)).toBe(true);
  }
  await safeIndex("recognizedMigration", [null, "rejected", "committed"]);
  const configuration = JSON.parse(await readFile(fixture.configurationPath, "utf8"));
  await writeFile(fixture.configurationPath, JSON.stringify({ ...configuration, home: { ...configuration.home, enabled: false }, passengerDesk: { ...configuration.passengerDesk, enabled: false } }));
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toBeEnabled();
  await expect(page.getByRole("link", { name: "Lobby", exact: true })).toHaveCount(0);
  await checkedItem.getByRole("button", { name: "Resolve original", exact: true }).click();
  await expect(checkedItem).toContainText("Completed");
  await expect(checkedItem.getByText(checkedReceipt.outcome.message, { exact: true })).toBeVisible();
  expect(requests).toEqual([{ method: "GET", path: nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + checkIn.operationId }]);
  await safeIndex("authorizedLookupAfterRolloutWithdrawal", ["committed", "rejected", "committed"]);
  const narrowed = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD", "LAX"], capabilities: ["flight.read"] } });
  expect(narrowed.status()).toBe(201);
  await page.getByRole("button", { name: "Refresh access", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toBeEnabled();
  await expect(checkedItem.getByText(checkedReceipt.outcome.message, { exact: true })).toHaveCount(0);
  await expect(checkedItem.getByText("The original completed.", { exact: true })).toBeVisible();
  await expect(rejectedItem).toContainText("Rejected"); await expect(resetItem).toContainText("Completed");
  expect((await page.request.get(nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + reset.operationId)).status()).toBe(403);
  await safeIndex("currentGrantWithdrawal", ["committed", "rejected", "committed"]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Original operations", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Original " + rejected.operationId, exact: true })).toContainText("Rejected");
  await expect(page.getByRole("region", { name: "Original " + checkIn.operationId, exact: true })).toContainText("The original completed.");
  await safeIndex("reloadWithoutProtectedRead", ["committed", "rejected", "committed"]);
  expect(requests).toHaveLength(1);
  const restored = await page.request.post(nativeOperating + "/platform/workspaces/" + fixture.workspace.id + "/grants", { headers: fixture.headers, data: { actorId: fixture.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD", "LAX"] } });
  expect(restored.status()).toBe(201);
  await writeFile(fixture.configurationPath, JSON.stringify(configuration));
  const after = { old: await exported(fixture.run.runId), replacement: await exported(replacement.runId) };
  for (const run of ["old", "replacement"] as const) {
    expect(after[run].commands).toEqual(before[run].commands); expect(after[run].clockControls).toEqual(before[run].clockControls);
    expect(after[run].pendingWork).toEqual(before[run].pendingWork); expect(after[run].finalSnapshot).toEqual(before[run].finalSnapshot);
  }
  const exact = await page.request.get(nativeOperating + "/originals/runs/" + fixture.run.runId + "/operations/" + checkIn.operationId);
  expect(exact.status()).toBe(200);
  const result = originalRunResultSchema.parse(await exact.json());
  expect(result.actorId).toBe(fixture.actorId); expect(result.workspaceId).toBe(fixture.workspace.id); expect(result.runId).toBe(fixture.run.runId);
  expect(result.envelope).toEqual(checkIn); expect(result.receipt).toEqual(checkedReceipt);
  await info.attach("native-safe-original-index", { body: JSON.stringify({ checkIn: { envelope: checkIn, receipt: checkedReceipt }, rejected: { envelope: rejected, receipt: rejectedReceipt }, reset: { envelope: reset, receipt: resetReceipt }, legacyRaw, phases, lookup: requests, currentGrantDenied: 403, effectsUnchanged: true }), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("safe-originals-after-withdrawal-and-reload.png"), fullPage: true });
});
