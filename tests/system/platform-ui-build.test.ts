import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer as createSocket } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createService } from "../../apps/service/src/server.ts";
import { terminateProcessTree } from "../../scripts/process-tree.mjs";

test("one production origin serves separate platform and legacy documents without returning HTML for missing assets", async t => {
  const directory = await mkdtemp(join(tmpdir(), "platform-ui-entry-"));
  const legacy = join(directory, "legacy");
  const platform = join(directory, "platform");
  await mkdir(join(legacy, "assets"), { recursive: true });
  await mkdir(join(platform, "assets"), { recursive: true });
  await writeFile(join(legacy, "index.html"), "<title>Legacy desk fixture</title>");
  await writeFile(join(platform, "index.html"), '<title>Platform fixture</title><script src="/app/assets/platform.js"></script>');
  await writeFile(join(platform, "assets/platform.js"), "window.platformEntry = true;");
  const service = await createService({ databasePath: join(directory, "lab.sqlite"), staticDir: legacy, platformStaticDir: platform });
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  await new Promise<void>(resolve => service.server.listen(0, "127.0.0.1", resolve));
  const address = service.server.address();
  if (!address || typeof address === "string") throw new Error("No public service address.");
  const base = `http://127.0.0.1:${address.port}`;
  for (const path of ["/app", "/app/", "/app/station-board/flight/dated-leg"]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await response.text(), /Platform fixture/);
  }
  for (const path of ["/", "/scanner"]) assert.match(await (await fetch(base + path)).text(), /Legacy desk fixture/);
  const asset = await fetch(base + "/app/assets/platform.js");
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type") ?? "", /javascript/);
  assert.equal(await asset.text(), "window.platformEntry = true;");
  for (const path of ["/app/assets/missing.js", "/assets/missing.css", "/app/missing.css"]) {
    const missing = await fetch(base + path);
    assert.equal(missing.status, 404);
    assert.doesNotMatch(missing.headers.get("content-type") ?? "", /text\/html/);
  }
});

test("the development command serves platform deep links and legacy routes through one origin with distinct assets", async t => {
  const directory = await mkdtemp(join(tmpdir(), "platform-ui-dev-"));
  const ports: number[] = [];
  for (let index = 0; index < 3; index++) {
    const socket = createSocket();
    socket.listen(0, "127.0.0.1");
    await once(socket, "listening");
    const address = socket.address();
    if (!address || typeof address === "string") throw new Error("No development fixture port.");
    ports.push(address.port);
    await new Promise<void>(resolve => socket.close(() => resolve()));
  }
  const [uiPort, platformPort, servicePort] = ports;
  const origin = `http://127.0.0.1:${uiPort}`;
  const child = spawn(process.execPath, ["scripts/dev.mjs"], {
    env: { ...process.env, OPS_UI_PORT: String(uiPort), OPS_PLATFORM_UI_PORT: String(platformPort), OPS_PORT: String(servicePort), OPS_DATABASE_PATH: join(directory, "lab.sqlite"), OPS_ORIGIN: origin },
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout!, child.stderr!]) stream.on("data", chunk => { output = (output + String(chunk)).slice(-12000); });
  t.after(async () => { await terminateProcessTree(child, "SIGTERM"); await rm(directory, { recursive: true, force: true }); });
  let ready = false;
  for (let attempt = 0; attempt < 500; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("Development command exited: " + output);
    try {
      const response = await fetch(origin + "/app/station-board");
      if (response.ok && (await response.text()).includes("Airline Ops · Platform")) { ready = true; break; }
    } catch {}
    await delay(20);
  }
  assert.ok(ready, "Development entries never became ready: " + output);
  const platform = await fetch(origin + "/app/station-board/flight/dated-leg");
  assert.match(await platform.text(), /\/app\/@vite\/client/);
  const legacy = await fetch(origin + "/scanner");
  assert.match(await legacy.text(), /Operations desk/);
  const script = await fetch(origin + "/app/src/main.tsx");
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type") ?? "", /javascript/);
  for (const path of ["/app/assets/missing.js", "/app/missing.css", "/assets/missing.css"]) {
    const missing = await fetch(origin + path);
    assert.equal(missing.status, 404, path);
    assert.doesNotMatch(missing.headers.get("content-type") ?? "", /text\/html/);
  }
});

test("the UI boundary CLI accepts public scoped code and rejects coupled imports and global feature rules", async t => {
  const root = await mkdtemp(join(tmpdir(), "platform-ui-boundaries-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const module = join(root, "apps/platform-ui/src/modules/station");
  await mkdir(module, { recursive: true });
  await mkdir(join(root, "packages/ui/src"), { recursive: true });
  await writeFile(join(root, "apps/platform-ui/index.html"), '<script type="module" src="/src/main.tsx"></script>');
  await writeFile(join(root, "packages/ui/src/index.ts"), 'export { Button } from "./controls";');
  await writeFile(join(root, "packages/ui/src/controls.tsx"), 'import { Dialog } from "radix-ui"; export const Button = Dialog.Trigger;');
  await writeFile(join(root, "apps/platform-ui/src/main.tsx"), 'import "@airline/ui/styles.css"; import { Station } from "./modules/station";');
  await writeFile(join(module, "index.ts"), 'export { Station } from "./Station";');
  const component = join(module, "Station.tsx");
  const style = join(module, "Station.module.css");
  const valid = 'import { Button } from "@airline/ui"; import type { StationBoard } from "@airline/contracts"; import styles from "./Station.module.css";';
  await writeFile(component, valid);
  await writeFile(style, ".board { display: grid; }");
  const cli = fileURLToPath(new URL("../../scripts/check-ui-boundaries.mjs", import.meta.url));
  const check = () => spawnSync(process.execPath, [cli, "--root", root], { encoding: "utf8" });
  const allowed = check();
  assert.equal(allowed.status, 0, allowed.stderr);
  const violations = [
    ['import { Dialog } from "radix-ui";', /owned UI package/],
    ['export { Input } from "@airline/ui/src/controls";', /public UI export/],
    ['const panel = import("../payroll/PrivatePanel");', /public module entry/],
    ['import "../../../../workstation/src/styles.css";', /legacy workstation/],
    ['import "./Station.css";', /scoped CSS Modules/],
    ['import { Store } from "../../../../service/src/store";', /service code/],
    ['import { Station } from "../../../../../packages/contracts/src/station-board";', /public package export/],
  ] as const;
  for (const [source, reason] of violations) {
    await writeFile(component, source);
    const rejected = check();
    assert.equal(rejected.status, 1, source);
    assert.match(rejected.stderr, reason, source);
  }
  await writeFile(component, valid);
  await writeFile(style, ":global(body) { margin: 0; }");
  const global = check();
  assert.equal(global.status, 1);
  assert.match(global.stderr, /global feature rule/);
  await writeFile(style, "@media (max-width: 600px) { body { color: red; } }");
  const nestedGlobal = check();
  assert.equal(nestedGlobal.status, 1);
  assert.match(nestedGlobal.stderr, /global feature rule/);
  const unscoped = [
    "body:not(.board) { color: red; }",
    ":root:has(.board) { --background: red; }",
    ":is(.board, body) { color: red; }",
    ".board + body { color: red; }",
    ".board { & + body { color: red; } }",
    "& { color: red; }",
    '[data-label=".board"] { color: red; }',
  ];
  for (const source of unscoped) {
    await writeFile(style, source);
    const rejected = check();
    assert.equal(rejected.status, 1, source);
    assert.match(rejected.stderr, /global feature rule/, source);
  }
  const scoped = [
    ":is(.board, .panel) > button { color: green; }",
    ":where(.board, .panel) > button { color: green; }",
    ".board:not(.hidden):has(.panel) { color: green; }",
    ".board :is(button, a) { color: green; }",
    ".board > button + button { color: green; }",
    ".board { &:hover { color: green; } button + button { color: green; } }",
    ".board { @media (max-width: 600px) { & > button { color: green; } } }",
  ];
  for (const source of scoped) {
    await writeFile(style, source);
    const allowed = check();
    assert.equal(allowed.status, 0, `${source}\n${allowed.stderr}`);
  }
  await writeFile(style, ".board { display: grid; }");
  await writeFile(join(root, "packages/ui/src/controls.tsx"), 'import { login } from "../../../apps/platform-ui/src/auth";');
  const uiClient = check();
  assert.equal(uiClient.status, 1);
  assert.match(uiClient.stderr, /UI controls cannot depend/);
});
