import { serveCatalog } from "./support/catalog-server.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { productBootstrapSchema, environmentSelectionSchema, operatingContextSchema, snapshotSchema } from "@airline/contracts";
import { employee } from "../support/product-identity.js";
import { chooseOwned } from "./support/product-home.js";
import { holdNextRequest } from "./helpers.js";
const root="/api/v1/app/operations";
async function fixture() {
  const file=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8"));
  return file.ltm as {accounts:{name:string;username:string;actorId:string}[];resources:{workspaces:Record<string,{workspaceId:string;environmentId:string}>}};
}
async function login(page:Page, username:string) {
  await page.goto("/app/"); await page.getByRole("textbox",{name:"Username",exact:true}).fill(username);
  await page.getByLabel("Password",{exact:true}).fill(employee.password); await page.getByRole("button",{name:"Sign in",exact:true}).click();
  await expect(page.getByRole("textbox",{name:"Username",exact:true})).not.toBeVisible();
  return productBootstrapSchema.parse(await (await page.request.get("/api/v1/app/bootstrap")).json());
}
async function lateEnvironmentSelection(page: Page, info: TestInfo, module: "lab" | "home") {
  const ltm = await fixture(), scenario = ltm.resources.workspaces.scenarios!;
  const identity = await login(page, "ltm.facilitator"), headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": identity.csrfToken };
  async function create() { const response = await page.request.post(root + "/runs", { headers, data: { workspaceId: scenario.workspaceId, kind: "staff", preset: "normal" } }); expect(response.status()).toBe(201); return snapshotSchema.parse(await response.json()); }
  const earlier = await create(), newer = await create();
  const admitted = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${scenario.environmentId}/select`, { headers, data: { runId: earlier.runId } })).json());
  await page.goto(`/app/workspaces/${scenario.workspaceId}/${module}?runId=${earlier.runId}`);
  const context = page.getByRole("region", { name: module === "lab" ? "Lab operating context" : "Operating context", exact: true });
  await expect(context).toContainText(earlier.runId.slice(0, 8));
  const selection = await holdNextRequest(page, `**${root}/environments/${scenario.environmentId}/select`, { response: true });
  let runList: Awaited<ReturnType<typeof holdNextRequest>> | undefined;
  try {
    await chooseOwned(page, "Scenario execution", `Generation ${admitted.bindingGeneration} · ${earlier.runId.slice(0, 8)}`);
    const submitted = page.waitForRequest(request => request.url().endsWith(`/environments/${scenario.environmentId}/select`) && request.method() === "POST");
    await page.getByRole("button", { name: "Open selected Scenario", exact: true }).click();
    expect((await submitted).postDataJSON()).toEqual({ runId: earlier.runId });
    await selection.started;
    runList = await holdNextRequest(page, `**${root}/${module === "lab" ? "lab/" : ""}runs?workspaceId=*`, { allUntilReleased: true });
    await chooseOwned(page, "Operating run", `Normal · ${newer.runId.slice(0, 8)} · Active`);
    await expect(page).toHaveURL(new RegExp(`runId=${newer.runId}`)); await runList.started;
    selection.release();
    // The control is enabled only after the earlier callback has finished.
    await expect(page.getByRole("button", { name: "Open selected Scenario", exact: true })).toBeEnabled();
    await expect(page).toHaveURL(new RegExp(`runId=${newer.runId}`));
    runList.release();
    await expect(context).toContainText(newer.runId.slice(0, 8));
    const publicSnapshot = snapshotSchema.parse(await (await page.request.get(`${root}/runs/${newer.runId}/snapshot`)).json()); expect(publicSnapshot.runId).toBe(newer.runId);
    const publicContext = operatingContextSchema.parse(await (await page.request.get(`${root}/runs/${newer.runId}/context`)).json()); expect(publicContext.environment?.id).toBe(scenario.environmentId);
    await expect(page.getByRole("region", { name: "Synthetic environment", exact: true })).toContainText(`Execution ${newer.runId.slice(0, 8)} · Generation ${publicContext.environment!.bindingGeneration} · Current selection`);
    await expect(page).toHaveURL(new RegExp(`runId=${newer.runId}`));
    await page.screenshot({ path: info.outputPath(`late-${module}-newer-context.png`), fullPage: true });
    await info.attach("exact-selection-and-newer-destination", { body: JSON.stringify({ environmentId: scenario.environmentId, submitted: { runId: earlier.runId }, newerExplicitRun: newer.runId, resultingUrl: page.url(), publicRunId: publicSnapshot.runId, bindingGeneration: publicContext.environment!.bindingGeneration }), contentType: "application/json" });
  } finally { selection.release(); runList?.release(); await page.unrouteAll({ behavior: "wait" }); }
}
test("late lab environment reply preserves a newer explicit run and its mounted context", async ({ page }, info) => lateEnvironmentSelection(page, info, "lab"));
test("late home environment reply preserves a newer explicit run and its mounted context", async ({ page }, info) => lateEnvironmentSelection(page, info, "home"));
async function pendingEnvironmentAttachment(page: Page, info: TestInfo, sourceModule: "lab" | "home") {
  const ltm = await fixture(), scenario = ltm.resources.workspaces.scenarios!;
  const identity = await login(page, "ltm.facilitator"), headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": identity.csrfToken };
  async function create() { const response = await page.request.post(root + "/runs", { headers, data: { workspaceId: scenario.workspaceId, kind: "staff", preset: "normal" } }); expect(response.status()).toBe(201); return snapshotSchema.parse(await response.json()); }
  const earlier = await create(), remembered = await create(), newer = await create();
  const admitted = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${scenario.environmentId}/select`, { headers, data: { runId: earlier.runId } })).json());
  const current = environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${scenario.environmentId}/select`, { headers, data: { runId: newer.runId } })).json());
  await page.goto(`/app/workspaces/${scenario.workspaceId}/${sourceModule}?runId=${remembered.runId}`);
  await expect(page.getByRole("region", { name: sourceModule === "lab" ? "Lab operating context" : "Operating context", exact: true })).toContainText(remembered.runId.slice(0, 8));
  const attachment = await holdNextRequest(page, `**${root}/${sourceModule === "lab" ? "lab/" : ""}runs/${earlier.runId}/context`, { response: true });
  try {
    await chooseOwned(page, "Scenario execution", `Generation ${admitted.bindingGeneration} · ${earlier.runId.slice(0, 8)}`);
    const submission = page.waitForRequest(request => request.url().endsWith(`/environments/${scenario.environmentId}/select`) && request.method() === "POST");
    await page.getByRole("button", { name: "Open selected Scenario", exact: true }).click();
    expect((await submission).postDataJSON()).toEqual({ runId: earlier.runId }); await attachment.started;
    const targetModule = sourceModule === "home" ? "lab" : "home";
    await page.getByRole("link", { name: targetModule === "home" ? "Lobby" : "Lab", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${targetModule}$`));
    const context = page.getByRole("region", { name: targetModule === "lab" ? "Lab operating context" : "Operating context", exact: true });
    await expect(context).toContainText(remembered.runId.slice(0, 8));
    await chooseOwned(page, "Operating run", `Normal · ${newer.runId.slice(0, 8)} · Active`);
    const destination = new URL(`/app/workspaces/${scenario.workspaceId}/${targetModule}?runId=${newer.runId}`, page.url()).href;
    await expect(page).toHaveURL(destination);
    await expect(context).toContainText(newer.runId.slice(0, 8));
    attachment.release();
    await page.unrouteAll({ behavior: "wait" });
    await expect(page).toHaveURL(destination);
    await expect(context).toContainText(newer.runId.slice(0, 8));
    await expect(page.getByRole("region", { name: "Synthetic environment", exact: true })).toContainText(`Execution ${newer.runId.slice(0, 8)} · Generation ${current.bindingGeneration} · Current selection`);
    const publicSnapshot = snapshotSchema.parse(await (await page.request.get(`${root}/runs/${newer.runId}/snapshot`)).json()); expect(publicSnapshot.runId).toBe(newer.runId);
    const publicContext = operatingContextSchema.parse(await (await page.request.get(`${root}/runs/${newer.runId}/context`)).json()); expect(publicContext.environment?.bindingGeneration).toBe(current.bindingGeneration);
    await page.screenshot({ path: info.outputPath(`pending-${sourceModule}-newer-${targetModule}.png`), fullPage: true });
    await info.attach("exact-pending-selection-and-current-context", { body: JSON.stringify({ submitted: { runId: earlier.runId }, newerExplicitRun: newer.runId, bindingGeneration: current.bindingGeneration, resultUrl: page.url(), publicRunId: publicSnapshot.runId }), contentType: "application/json" });
  } finally { attachment.release(); await page.unrouteAll({ behavior: "wait" }); }
}
test("pending home environment attachment cannot replace the newer module destination", async ({ page }, info) => pendingEnvironmentAttachment(page, info, "home"));
test("pending lab environment attachment cannot replace the newer module destination", async ({ page }, info) => pendingEnvironmentAttachment(page, info, "lab"));
test("distinct named desks use the integrated shared selector, renew the same execution, and keep explicit LTM search and Lab carrier",async({page,browser},info)=>{
  await info.attach("prepared-build-receipt",{path:process.env.OPS_E2E_BUILD_RECEIPT!,contentType:"application/json"});
  const ltm=await fixture(), operations=ltm.resources.workspaces.operations!, scenarios=ltm.resources.workspaces.scenarios!;
  const first=await login(page,"ltm.facilitator");
  await page.goto(`/app/workspaces/${operations.workspaceId}/home`);
  const selector=page.getByRole("region",{name:"Synthetic environment",exact:true}); await expect(selector).toContainText("LTM Operations");
  await selector.getByRole("button",{name:"Open shared Operations",exact:true}).focus(); await page.keyboard.press("Enter");
  const selected=environmentSelectionSchema.parse(await (await page.request.post(`${root}/environments/${operations.environmentId}/select`,{headers:{Origin:new URL(page.url()).origin,"X-CSRF-Token":first.csrfToken},data:{}})).json());
  await expect(page).toHaveURL(new RegExp(`runId=${selected.runId}`));
  await expect(page.getByRole("region",{name:"Operating context",exact:true})).toContainText("LTM Operations");
  await page.getByRole("textbox",{name:"Find a flight, PNR, or passenger",exact:true}).fill("LTM 102");
  await page.getByRole("button",{name:"Search",exact:true}).click(); await expect(page.getByRole("row").filter({hasText:"LTM102"}).first()).toBeVisible();
  const secondContext=await browser.newContext({viewport:{width:390,height:844}}), second=await secondContext.newPage();
  try {
    const secondIdentity=await login(second,"ltm.desk"); expect(secondIdentity.identity.actorId).not.toBe(first.identity.actorId);
    await second.goto(`/app/workspaces/${operations.workspaceId}/home`); await second.getByRole("button",{name:"Open shared Operations",exact:true}).click();
    await expect(second).toHaveURL(new RegExp(`runId=${selected.runId}`));
    expect(snapshotSchema.parse(await (await second.request.get(`${root}/runs/${selected.runId}/snapshot`)).json()).state.passengers.length).toBe(132);
    await second.screenshot({path:info.outputPath("ltm-shared-narrow.png"),fullPage:true});
    expect(await second.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  } finally {await secondContext.close();}
  await page.reload(); await expect(page.getByRole("region",{name:"Operating context",exact:true})).toContainText(selected.runId.slice(0,8));
  await page.screenshot({path:info.outputPath("ltm-shared-wide.png"),fullPage:true});
  await page.goto(`/app/workspaces/${scenarios.workspaceId}/lab`);
  const created=await page.request.post(`${root}/runs`,{headers:{Origin:new URL(page.url()).origin,"X-CSRF-Token":first.csrfToken},data:{workspaceId:scenarios.workspaceId,kind:"staff",preset:"normal"}}); expect(created.status()).toBe(201);const run=snapshotSchema.parse(await created.json());
  const independent=await page.request.post(`${root}/runs`,{headers:{Origin:new URL(page.url()).origin,"X-CSRF-Token":first.csrfToken},data:{workspaceId:scenarios.workspaceId,kind:"staff",preset:"normal"}});expect(independent.status()).toBe(201);
  await page.reload(); await chooseOwned(page,"Scenario execution",`Generation 1 · ${run.runId.slice(0,8)}`); await page.getByRole("button",{name:"Open selected Scenario",exact:true}).click();
  await expect(page).toHaveURL(new RegExp(`runId=${run.runId}`));
  await expect(page.getByRole("region",{name:"Synthetic environment",exact:true})).toContainText(`Execution ${run.runId.slice(0,8)} · Generation 1 · Current selection`);
  await page.getByRole("button",{name:"Add synthetic flight",exact:true}).click();
  await expect(page.getByRole("combobox",{name:"Operating carrier",exact:true})).toContainText("LTM");
});


test("participation withdrawal clears environment identity and execution metadata from the active Home view",async({page,browser},info)=>{
  const file=JSON.parse(await readFile(process.env.OPS_E2E_PRODUCT_FIXTURE!,"utf8")),ltm=await fixture(),environment=ltm.resources.workspaces.operations!;
  await login(page,"ltm.desk");await page.goto(`/app/workspaces/${environment.workspaceId}/home`);await page.getByRole("button",{name:"Open shared Operations",exact:true}).click();
  await expect(page.getByRole("region",{name:"Operating context",exact:true})).toContainText("LTM Operations");
  const administration=await browser.newContext(),admin=await administration.newPage();
  try{
    const identity=await login(admin,"ltm.administrator"),headers={Origin:new URL(admin.url()).origin,"X-CSRF-Token":identity.csrfToken};
    const control=file.administrationAgent;
    const enqueued=await admin.request.post(control.controlOrigin+"/proposal",{headers:{Authorization:`Bearer ${control.controlToken}`},data:{intents:[{kind:"environment-participation",workspace:environment.workspaceId,account:"ltm.desk",role:"airport-agent",revoked:true}]}});expect(enqueued.status()).toBe(204);
    const planned=await admin.request.post(root+"/platform/agent-tasks",{headers,data:{requestId:randomUUID(),installationId:control.installationId,goal:"Withdraw the exact desk participation."}});expect(planned.status()).toBe(201);const task=await planned.json();expect(task.status).toBe("awaiting-approval");
    const approval=await admin.request.post(`${root}/platform/agent-tasks/${task.id}/approve`,{headers,data:{requestId:randomUUID(),expectedRevision:task.revision,planDigest:task.planDigest}});expect(approval.status()).toBe(200);
    const executed=await admin.request.post(`${root}/platform/agent-tasks/${task.id}/execute`,{headers,data:{expectedRevision:(await approval.json()).revision,planDigest:task.planDigest,secrets:[]}});expect(executed.status()).toBe(200);
    await expect(page.getByRole("region",{name:"Operating context",exact:true})).not.toBeVisible();
    await expect(page.getByRole("region",{name:"Synthetic environment",exact:true})).not.toBeVisible();
    await expect(page.getByText("LTM Operations",{exact:true})).not.toBeVisible();
    await page.screenshot({path:info.outputPath("ltm-withdrawn-context.png"),fullPage:true});
  }finally{await administration.close();}
});


test("environment catalog states use owned controls in light, dark, narrow and keyboard interaction",async({page},info)=>{
  const {origin,close}=await serveCatalog(),errors:string[]=[],requests:string[]=[];
  page.on("pageerror",error=>errors.push(error.message));page.on("request",request=>{if(new URL(request.url()).pathname.startsWith("/api/"))requests.push(request.url());});
  try{
    for(const theme of ["light","dark"]){
      await page.setViewportSize({width:320,height:844});
      for(const story of ["operations","observer","administration-read","empty-scenarios","pending","two-scenarios"]){
        await page.goto(`${origin}/iframe.html?viewMode=story&id=app-home-environment-selection--${story}&globals=developerMode:on;theme:${theme}`);
        await expect(page.getByRole("region",{name:"Synthetic environment",exact:true})).toBeVisible();await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
        await page.screenshot({path:info.outputPath(`environment-${story}-${theme}-320.png`),fullPage:true});
      }
    }
    const select=page.getByRole("combobox",{name:"Scenario execution",exact:true});await select.press("Enter");await page.getByRole("option",{name:"Generation 2 · catalog-",exact:true}).press("Enter");
    await expect(page.getByRole("button",{name:"Open selected Scenario",exact:true})).toBeEnabled();
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-home-environment-selection--authority-changed&globals=developerMode:on`);await page.getByRole("button",{name:"Open shared Operations",exact:true}).press("Enter");await expect(page.getByRole("alert")).toContainText("Current participation changed");
    for(const story of ["app-home-tasks--shared-ltm-environment","app-lab-run-management--shared-ltm-environment"]){await page.setViewportSize({width:1440,height:900});await page.goto(`${origin}/iframe.html?viewMode=story&id=${story}&globals=developerMode:on`);await expect(page.getByRole("region",{name:"Synthetic environment",exact:true})).toBeVisible();await page.screenshot({path:info.outputPath(`${story}.png`),fullPage:true});}
    expect(errors).toEqual([]);expect(requests).toEqual([]);
  }finally{await close();}
});
