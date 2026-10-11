import { serveCatalog } from "./support/catalog-server.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";
import { productBootstrapSchema, environmentSelectionSchema, snapshotSchema } from "@airline/contracts";
import { employee } from "../support/product-identity.js";
import { chooseOwned } from "./support/product-home.js";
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
        await page.goto(`${origin}/iframe.html?viewMode=story&id=app-home-environment-selection--${story}&globals=theme:${theme}`);
        await expect(page.getByRole("region",{name:"Synthetic environment",exact:true})).toBeVisible();await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
        await page.screenshot({path:info.outputPath(`environment-${story}-${theme}-320.png`),fullPage:true});
      }
    }
    const select=page.getByRole("combobox",{name:"Scenario execution",exact:true});await select.press("Enter");await page.getByRole("option",{name:"Generation 2 · catalog-",exact:true}).press("Enter");
    await expect(page.getByRole("button",{name:"Open selected Scenario",exact:true})).toBeEnabled();
    await page.goto(`${origin}/iframe.html?viewMode=story&id=app-home-environment-selection--authority-changed`);await page.getByRole("button",{name:"Open shared Operations",exact:true}).press("Enter");await expect(page.getByRole("alert")).toContainText("Current participation changed");
    for(const story of ["app-home-tasks--shared-ltm-environment","app-lab-run-management--shared-ltm-environment"]){await page.setViewportSize({width:1440,height:900});await page.goto(`${origin}/iframe.html?viewMode=story&id=${story}`);await expect(page.getByRole("region",{name:"Synthetic environment",exact:true})).toBeVisible();await page.screenshot({path:info.outputPath(`${story}.png`),fullPage:true});}
    expect(errors).toEqual([]);expect(requests).toEqual([]);
  }finally{await close();}
});
