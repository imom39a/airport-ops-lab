import { expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { currentNamingSchema } from "@airline/contracts";
import { associateNativeProfile, registerNativePortable } from "./product-naming";
import { associateNativeFixedProfile, mapPosition, registerFixed } from "./product-naming-transitions";
import { chooseOwned } from "./product-home";
import type { NativeReaderRun } from "./native-reader-ui";

/** Deliberate Native Naming setup for an already selected operating workspace. */
export async function nameNativeReader(page: Page, run: NativeReaderRun, label: string, fixed = false) {
  const configuration = JSON.parse(await readFile(run.fixture.configurationPath, "utf8"));
  await writeFile(run.fixture.configurationPath, JSON.stringify({ ...configuration, clientNaming: { available: true, enabled: true }, stationBoard: { available: true, enabled: true }, lab: { available: true, enabled: true } }));
  const route = `/app/workspaces/${run.fixture.workspace.id}/client-naming`, path = `/api/v1/app/operations/platform/workspaces/${run.fixture.workspace.id}/client-naming`;
  await page.goto(route); await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
  let code: string;
  if (fixed) {
    await mapPosition(page, "JFK · New York John F. Kennedy", "B13", "B13XX", "Gate", "2"); await registerFixed(page, label);
    code = await page.getByRole("table", { name: "Permitted client profiles", exact: true }).getByRole("row").filter({ hasText: label }).locator("code").innerText();
    await chooseOwned(page, "Client profile", `${code} · ${label}`); await associateNativeFixedProfile(page);
  } else { code = await registerNativePortable(page, label); await chooseOwned(page, "Client profile", `${code} · ${label}`); await associateNativeProfile(page); }
  const reply = await page.request.get(path + "/current"); expect(reply.status()).toBe(200); const current = currentNamingSchema.parse(await reply.json()); expect(current.state).toBe("named"); if (current.state !== "named") throw Error("Deliberate Naming setup must return this exact current association."); expect(current.association.profile.code).toBe(code);
  const { captureReference: _capture, browserReferenceId: _browser, ...safeAssociation } = current.association;
  return { code, route, path, association: current.association, safeAssociation };
}

/** A separately invited actor deliberately associates the same permitted profile. */
export async function shareNativeReaderName(page: Page, run: NativeReaderRun, code: string, label: string) {
  await page.goto(`/app/workspaces/${run.fixture.workspace.id}/client-naming`);
  await expect(page.getByRole("heading", { name: "Client names", exact: true, level: 1 })).toBeVisible();
  await chooseOwned(page, "Client profile", `${code} · ${label}`); await associateNativeProfile(page);
  const reply = await page.request.get(`/api/v1/app/operations/platform/workspaces/${run.fixture.workspace.id}/client-naming/current`);
  expect(reply.status()).toBe(200); const current = currentNamingSchema.parse(await reply.json()); expect(current).toMatchObject({ state: "named", association: { profile: { code } } });
  if (current.state !== "named") throw Error("The separate invited browser must explicitly associate its permitted logical profile.");
  const { captureReference: _capture, browserReferenceId: _browser, ...safeAssociation } = current.association;
  return { association: current.association, safeAssociation };
}
