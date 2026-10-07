import { test, expect } from "@playwright/test";
import { createServer } from "../../apps/platform-ui/node_modules/vite/dist/node/index.js";
import { resolve } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { sourceChangedSchema, sourceConnectionSchema, sourceSnapshotSchema } from "@airline/contracts";
import { nativeSourcesFixture } from "../../tests/support/product-sources-fixture.js";
import { recordSourceBrowserHTTP } from "../../tests/browser/support/product-sources.js";

declare global { interface Window { sourceDevLifecycle: { active: number; opened: number; closed: number; frames: { type: string; bytes: string }[] } } }

test("actual React development Sources mount owns a live stream through teardown and remount", async ({ page }, info) => {
  const cleanup: (() => Promise<void>)[] = [];
  let vite: Awaited<ReturnType<typeof createServer>> | undefined, collect: (() => Promise<void>) | undefined;
  const output = info.config.metadata.sourceDevelopmentOutput;
  if (typeof output !== "string") throw Error("Use the dedicated Sources development configuration.");
  await mkdir(output, { recursive: true });
  try {
    const fixture = await nativeSourcesFixture({ after: callback => cleanup.push(callback) });
    await writeFile(resolve(output, "fixture-evidence.txt"), fixture.evidence + "\n");
    const created = await fixture.client.request(fixture.root + "/connections", { profileId: fixture.profiles[0]!.id }, { headers: fixture.headers }); expect(created.status).toBe(201);
    const connection = sourceConnectionSchema.parse(created.body);
    const sync = await fixture.client.request(`${fixture.root}/connections/${connection.id}/sync`, {}, { headers: fixture.headers }); expect(sync.status).toBe(200);
    const activated = await fixture.client.request(`${fixture.root}/connections/${connection.id}/activate`, {}, { headers: fixture.headers }); expect(activated.status).toBe(200);
    const baseline = sourceChangedSchema.parse(activated.body).snapshot;
    expect(baseline.records.length).toBeGreaterThan(0); expect(baseline.records[0]!.provenance.connectionId).toBe(connection.id);
    const admission = await fixture.client.request(`/api/v1/app/workspaces/${fixture.workspaceId}/modules/sources`); expect(admission.status).toBe(200); expect(admission.body.module.status).toBe("ready");
    await info.attach("native-dev-prerequisites", { body: JSON.stringify({ actorId: fixture.actorId, workspaceId: fixture.workspaceId, admission: admission.body, baseline }), contentType: "application/json" });
    vite = await createServer({ root: resolve("apps/platform-ui"), configFile: resolve("apps/platform-ui/vite.config.ts"), logLevel: "error", server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, proxy: { "/api": { target: fixture.client.base, ws: true } } } });
    await vite.listen();
    const address = vite.httpServer!.address(); if (!address || typeof address === "string") throw Error("Vite did not bind a dynamic TCP port.");
    const origin = `http://127.0.0.1:${address.port}`;
    await writeFile(resolve(output, "owned-resources.json"), JSON.stringify({ vite: origin, service: fixture.client.base, provider: fixture.base, databasePath: fixture.lab.databasePath }, null, 2));
    await page.context().addCookies(fixture.client.cookie.split(";").map(value => { const pair = value.trim(), separator = pair.indexOf("="); return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: origin, httpOnly: true, sameSite: "Lax" as const }; }));
    await page.addInitScript(() => {
      const facts = { active: 0, opened: 0, closed: 0, frames: [] as { type: string; bytes: string }[] }; window.sourceDevLifecycle = facts;
      const Original = window.EventSource;
      window.EventSource = class extends Original {
        private current = true;
        constructor(url: string | URL, options?: EventSourceInit) { super(url, options); facts.active++; facts.opened++; for (const type of ["snapshot", "refreshed", "source.status"]) this.addEventListener(type, event => facts.frames.push({ type, bytes: (event as MessageEvent<string>).data })); }
        close() { super.close(); if (this.current) { this.current = false; facts.active--; facts.closed++; } }
      };
    });
    collect = await recordSourceBrowserHTTP(page, info);
    const mutations: string[] = []; page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/")) mutations.push(new URL(request.url()).pathname); });
    await page.goto(`${origin}/app/workspaces/${fixture.workspaceId}/sources`);
    await expect(page.getByRole("heading", { name: "Sources", exact: true, level: 1 })).toBeVisible();
    await expect(page.getByRole("table", { name: "Current source records", exact: true })).toContainText(baseline.records[0]!.externalId);
    await expect.poll(() => page.evaluate(() => window.sourceDevLifecycle.active)).toBe(1);
    await expect.poll(() => page.evaluate(() => window.sourceDevLifecycle.frames.length)).toBeGreaterThan(0);
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Synthetic Sources09 connected desk", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.sourceDevLifecycle.active)).toBe(0);
    await page.getByRole("link", { name: "Sources", exact: true }).click();
    await expect(page.getByRole("table", { name: "Current source records", exact: true })).toContainText(baseline.records[0]!.externalId);
    await expect.poll(() => page.evaluate(() => window.sourceDevLifecycle.active)).toBe(1);
    expect(mutations).toEqual([]);
    const read = await fixture.client.request(fixture.root + "/snapshot"); expect(read.status).toBe(200); const current = sourceSnapshotSchema.parse(read.body);
    expect(current.generation).toBe(baseline.generation); expect(current.records).toEqual(baseline.records);
    expect(current.bindings.map(binding => [binding.capability, binding.airline, binding.station, binding.connectionId, binding.installation, binding.configurationVersion, binding.configurationFingerprint, binding.mappingVersion, binding.policyVersion])).toEqual(baseline.bindings.map(binding => [binding.capability, binding.airline, binding.station, binding.connectionId, binding.installation, binding.configurationVersion, binding.configurationFingerprint, binding.mappingVersion, binding.policyVersion]));
    const independent = await fixture.control(); expect(independent.effects).toEqual([]); expect(independent.operations).toEqual([]);
    await info.attach("native-dev-current", { body: JSON.stringify({ current, mutations, independent }), contentType: "application/json" });
  } finally {
    if (!page.isClosed()) { await info.attach("actual-dev-source-lifecycle", { body: JSON.stringify(await page.evaluate(() => window.sourceDevLifecycle ?? null).catch(() => null)), contentType: "application/json" }); await page.screenshot({ path: info.outputPath("actual-dev-source.png"), fullPage: true }).catch(() => {}); }
    await collect?.(); await page.close(); await vite?.close();
    for (const dispose of cleanup.reverse()) await dispose();
    await writeFile(resolve(output, "owned-cleanup.json"), JSON.stringify({ browserPageClosed: page.isClosed(), viteClosed: !vite?.httpServer?.listening, nativeFixtureDisposed: true, providerDisposed: true }));
  }
});
