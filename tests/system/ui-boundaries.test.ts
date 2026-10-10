import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";

const cli = fileURLToPath(new URL("../../scripts/check-ui-boundaries.mjs", import.meta.url));

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "airline-ui-boundaries-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function put(path: string, source: string) {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source);
  }
  await put("apps/platform-ui/index.html", '<script type="module" src="/src/main.tsx"></script>');
  await put("apps/platform-ui/src/main.tsx", 'import "@airline/ui/styles.css";');
  await put("packages/ui/src/index.ts", 'export { Button } from "./controls";');
  await put("packages/ui/src/controls.tsx", 'import { Dialog } from "radix-ui"; export const Button = Dialog.Trigger;');
  const check = () => spawnSync(process.execPath, [cli, "--root", root], { encoding: "utf8" });
  return { put, check };
}

test("the UI boundary CLI checks new public client sources without allowing presentation or application dependencies", async t => {
  const { put, check } = await fixture(t);
  await put("packages/operational-client/src/index.ts", 'export { client } from "./client";');
  await put("packages/operational-client/src/client.ts", 'import type { OperationReceipt } from "@airline/contracts"; export const client = {};');
  const allowed = check();
  assert.equal(allowed.status, 0, allowed.stderr);
  await put("packages/operational-client/src/client.ts", 'import { Dialog } from "@airline/ui";');
  const rejected = check();
  assert.equal(rejected.status, 1, "A newly added client source must not evade the boundary checker.");
  assert.match(rejected.stderr, /operational client cannot depend/i);
});

test("the UI boundary CLI rejects private client and primitive imports in new runtime, module and scanner files", async t => {
  const { put, check } = await fixture(t);
  await put("apps/platform-ui/src/modules/gate/index.ts", "export const Gate = {};");
  const paths = [
    "apps/platform-ui/src/runtime/commands.ts",
    "apps/platform-ui/src/modules/passenger-desk/Passenger.tsx",
    "apps/platform-ui/src/scanner/Reader.tsx",
  ];
  const violations = [
    ['import { command } from "@airline/operational-client/src/commands";', /public operational client export/],
    ['type PrivateCommand = import("@airline/operational-client/commands").Command;', /public operational client export/],
    ['const command = import("@airline/operational-client/commands");', /public operational client export/],
    ['import Dialog from "radix-ui/react-dialog";', /owned UI package/],
    ['import Primitive = require("@radix-ui/react-dialog");', /owned UI package/],
    ['export { privateState } from "../gate/private-state";', /public module entry/],
    ['const legacy = require("@fixture-workstation");', /legacy workstation/],
    ['const backend = import("@fixture-service");', /service code/],
    ['import "@airline/ui/styles.css";', /document entry/],
    ['import "./Legacy.css";', /scoped CSS Modules/],
    ['const screen = import(screenPath);', /literal module imports/],
  ] as const;
  for (const path of paths) {
    await put(path, 'import { Button } from "@airline/ui"; import { client } from "@airline/operational-client"; import type { ScanAttempt } from "@airline/contracts/scanner";');
    const allowed = check();
    assert.equal(allowed.status, 0, `${path}\n${allowed.stderr}`);
    for (const [source, reason] of violations) {
      // The module fixture needs an exact cross-feature target; runtime and
      // scanner use the same public module entry rule from outside modules.
      const scoped = source.includes("../gate/private-state") && !path.includes("/modules/")
        ? source.replace("../gate/private-state", "../modules/gate/private-state") : source;
      const actual = scoped
        .replace("@fixture-workstation", relative(dirname(path), "legacy/workstation/src/App"))
        .replace("@fixture-service", relative(dirname(path), "apps/service/src/server"));
      await put(path, actual);
      const rejected = check();
      assert.equal(rejected.status, 1, `${path}: ${actual}`);
      assert.match(rejected.stderr, reason, `${path}: ${actual}`);
    }
    await put(path, `import { Gate } from "${relative(dirname(path), "apps/platform-ui/src/modules/gate")}";`);
    const publicModule = check();
    assert.equal(publicModule.status, 0, publicModule.stderr);
    await put(path, "export {};");
  }
});

test("the UI boundary CLI permits shared globals only at actual document entries and positively scopes new feature styles", async t => {
  const { put, check } = await fixture(t);
  await put("apps/platform-ui/scanner.html", '<script src="/src/scanner/main.tsx" type="module"></script>');
  await put("apps/platform-ui/src/scanner/main.tsx", 'import "@airline/ui/styles.css"; import { Reader } from "./Reader";');
  await put("apps/platform-ui/src/scanner/Reader.tsx", 'import styles from "./Reader.module.css"; export const Reader = {};');
  await put("apps/platform-ui/src/scanner/Reader.module.css", ".reader { display: grid; }");
  const scannerDocument = check();
  assert.equal(scannerDocument.status, 0, scannerDocument.stderr);
  await put("apps/platform-ui/src/scanner/Reader.tsx", 'import "@airline/ui/styles.css";');
  const leafGlobal = check();
  assert.equal(leafGlobal.status, 1);
  assert.match(leafGlobal.stderr, /document entry/);
  await put("apps/platform-ui/src/scanner/Reader.tsx", 'import styles from "./Reader.module.css"; export const Reader = {};');
  await put("apps/platform-ui/src/scanner/main.tsx", 'import "./Reader.css";');
  const customGlobal = check();
  assert.equal(customGlobal.status, 1);
  assert.match(customGlobal.stderr, /scoped CSS Modules/);
  await put("apps/platform-ui/src/scanner/main.tsx", 'import "@airline/ui/styles.css";');
  for (const source of [
    "body:not(.reader) { color: red; }",
    ":is(.reader, body) { color: red; }",
    ".reader { & + body { color: red; } }",
    ".reader { :global(button) { color: red; } }",
    "@media (max-width: 600px) { body { color: red; } }",
    "@layer base { .reader { color: red; } }",
  ]) {
    await put("apps/platform-ui/src/scanner/Reader.module.css", source);
    const rejected = check();
    assert.equal(rejected.status, 1, source);
    assert.match(rejected.stderr, /global feature rule/, source);
  }
  for (const source of [
    ".reader { @media (max-width: 600px) { & > button { color: green; } } }",
    ":where(.reader, .panel) > button { color: green; }",
    ".reader:not(.hidden):has(.panel) { color: green; }",
    ".reader > button + button { color: green; }",
    "@keyframes pending { from { opacity: .5; } to { opacity: 1; } } .reader { animation: pending 1s; }",
  ]) {
    await put("apps/platform-ui/src/scanner/Reader.module.css", source);
    const allowed = check();
    assert.equal(allowed.status, 0, `${source}\n${allowed.stderr}`);
  }
});

test("the UI boundary CLI keeps CSS Module animation names local across keyframe spellings", async t => {
  const { put, check } = await fixture(t);
  await put("apps/platform-ui/scanner.html", '<script type="module" src="/src/scanner/main.tsx"></script>');
  await put("apps/platform-ui/src/scanner/main.tsx", 'import "@airline/ui/styles.css"; import { Reader } from "./Reader";');
  await put("apps/platform-ui/src/scanner/Reader.tsx", 'import styles from "./Reader.module.css"; export const Reader = {};');
  const stylesheet = "apps/platform-ui/src/scanner/Reader.module.css";
  const steps = "{ from { opacity: .5; } to { opacity: 1; } }";
  const animation = ".reader { animation: pending 1s; animation-name: pending; }";
  await put(stylesheet, `@keyframes pending ${steps} ${animation}`);
  const local = check();
  assert.equal(local.status, 0, local.stderr);

  for (const declaration of [
    "@keyframes :global(pending)",
    "@keyframes \t:global \t( pending )",
    "@-webkit-keyframes :global(pending)",
    "@-moz-keyframes \t:global \t( pending )",
  ]) {
    await t.test(`rejects ${declaration}`, async () => {
      await put(stylesheet, `${declaration} ${steps} ${animation}`);
      const rejected = check();
      assert.equal(rejected.status, 1, `${declaration}\n${rejected.stdout}${rejected.stderr}`);
      assert.match(rejected.stderr, /Global keyframe names belong to the shared UI stylesheet/);
    });
  }
  for (const declaration of [
    "@keyframes pending",
    "@-webkit-keyframes pending",
    "@keyframes \t:local \t( pending )",
    "@KeYfRaMeS pending",
    "@-WebKit-KeYfRaMeS \t:local \t( pending )",
  ]) {
    await t.test(`permits ${declaration}`, async () => {
      await put(stylesheet, `${declaration} ${steps} ${animation}`);
      const allowed = check();
      assert.equal(allowed.status, 0, `${declaration}\n${allowed.stderr}`);
    });
  }
});

test("the UI boundary CLI rejects iframe composition and keeps server and styling code out of browser clients", async t => {
  const { put, check } = await fixture(t);
  const file = "apps/platform-ui/src/modules/passenger-desk/Passenger.tsx";
  for (const source of [
    'export const Passenger = () => <iframe src="/" title="Old desk" />;',
    'const legacy = document.createElement("iframe");',
  ]) {
    await put(file, source);
    const rejected = check();
    assert.equal(rejected.status, 1, source);
    assert.match(rejected.stderr, /iframe/);
  }
  await put(file, 'import { Button } from "@airline/ui";');
  for (const source of ['import { readFile } from "node:fs";', 'import fs from "fs";']) {
    await put("apps/platform-ui/src/scanner/Reader.tsx", source);
    const rejected = check();
    assert.equal(rejected.status, 1, source);
    assert.match(rejected.stderr, /Node server modules/);
  }
  await put("apps/platform-ui/src/scanner/Reader.tsx", "export {};");
  const client = "packages/operational-client/src/commands.ts";
  for (const source of [
    'import { Store } from "../../../apps/service/src/store";',
    'import { currentActor } from "../../../apps/platform-ui/src/platform/context";',
    'import { state } from "../../../legacy/workstation/src/App";',
    'import { simulate } from "@airline/simulator";',
    'import styles from "./Commands.module.css";',
  ]) {
    await put(client, source);
    const rejected = check();
    assert.equal(rejected.status, 1, source);
    assert.match(rejected.stderr, /operational client cannot depend/i);
  }
  await put(client, 'import type { ScanAttempt } from "@airline/contracts/scanner";');
  const allowed = check();
  assert.equal(allowed.status, 0, allowed.stderr);
  await put("packages/ui/src/controls.tsx", 'import { client } from "@airline/operational-client";');
  const uiClient = check();
  assert.equal(uiClient.status, 1);
  assert.match(uiClient.stderr, /UI controls cannot depend/);
});
