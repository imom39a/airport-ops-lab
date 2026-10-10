import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";

const cli = fileURLToPath(new URL("../../scripts/check-ui-catalog.mjs", import.meta.url));
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "airline-ui-catalog-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const put = async (path: string, source: string) => {
    const file = join(root, "packages/ui/src", path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source);
  };
  const check = () => spawnSync(process.execPath, [cli, "--root", root], { encoding: "utf8" });
  await put("index.ts", 'export { Button } from "./controls"; export type { ButtonProps } from "./controls";');
  const putApp = async (path: string, source: string) => {
    const file = join(root, "apps/platform-ui/src", path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source);
  };
  return { put, putApp, check };
}

test("catalog coverage fails when a new public control has no discoverable story", async t => {
  const { put, check } = await fixture(t);
  await put("Button.stories.tsx", 'import { Button } from "@airline/ui"; const meta = { title: "Controls/Button", component: Button }; export default meta; export const Default = { args: { children: "Save" } };');
  assert.equal(check().status, 0);
  await put("index.ts", 'export { Button, Input } from "./controls"; export type { InputProps } from "./controls";');
  const missing = check();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Input: Add a component story/);
});

test("catalog coverage recognizes public aliases and compound component parts", async t => {
  const { put, check } = await fixture(t);
  await put("index.ts", 'export { Tabs, TabsList } from "./controls";');
  await put("tasks/Tabs.stories.tsx", 'import { Tabs as Tasks, TabsList } from "@airline/ui"; const meta = { title: "Controls/Tabs", component: Tasks, subcomponents: { TabsList } } satisfies Meta; export default meta; export const Default: Story = { render: () => <Tasks><TabsList /></Tasks> };');
  const result = check();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /2 public components/);
});

test("grouped examples, private imports and metadata without a story cannot satisfy coverage", async t => {
  const { put, check } = await fixture(t);
  for (const source of [
    'import { Button } from "@airline/ui"; export default { title: "Controls/Foundation", component: Button }; export const Default = { args: {} };',
    'import { Button } from "./controls"; export default { title: "Controls/Button", component: Button }; export const Default = { args: {} };',
    'import { Button } from "@airline/ui"; export default { title: "Controls/Button", component: Button };',
  ]) {
    await put("Button.stories.tsx", source);
    const result = check();
    assert.equal(result.status, 1, source);
    assert.match(result.stderr, /Button/);
  }
});

test("inline runtime exports and wildcard exports cannot bypass the catalog check", async t => {
  const { put, check } = await fixture(t);
  await put("index.ts", 'export const Button = () => null; export interface ButtonProps { loading: boolean }');
  const missing = check();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Button: Add a component story/);
  assert.doesNotMatch(missing.stderr, /ButtonProps/);
  await put("index.ts", 'export * from "./controls";');
  const wildcard = check();
  assert.equal(wildcard.status, 1);
  assert.match(wildcard.stderr, /explicit public UI exports/);
});

async function appFixture(t: TestContext) {
  const fixture_ = await fixture(t);
  await fixture_.put("Button.stories.tsx", 'import { Button } from "@airline/ui"; export default { title: "Controls/Button", component: Button }; export const Default = { args: { children: "Save" } };');
  await fixture_.putApp("catalog/coverage.json", '{ "excluded": {} }');
  return fixture_;
}
test("app coverage follows real JSX compositions and catches a new uncataloged view", async t => {
  const { putApp, check } = await appFixture(t);
  await putApp("modules/home/Record.tsx", 'export function Record() { return <p>Synthetic record</p>; }');
  await putApp("modules/home/index.tsx", 'import { Record } from "./Record"; export default function Home() { return <Record />; }');
  await putApp("modules/home/Home.stories.tsx", 'import Home from "./index"; const meta = { title: "App/Home/Tasks", component: Home }; export default meta; export const Default = { render: () => <Home /> };');
  const initial = check();
  assert.equal(initial.status, 0, initial.stderr);
  assert.match(initial.stdout, /2 app presentation files/);
  await putApp("modules/home/Missing.tsx", 'export function Missing() { return <p>New presentation</p>; }');
  const missing = check();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing.tsx: Add an App story/);
});

test("unused view imports and grouped metadata without an App story do not satisfy app coverage", async t => {
  const { putApp, check } = await appFixture(t);
  await putApp("View.tsx", 'export function View() { return <p>Real view</p>; }');
  for (const source of [
    'import { View } from "./View"; export default { title: "App/Copy", component: Copy }; export const Default = { render: () => <p>Copied UI</p> };',
    'import { View } from "./View"; export default { title: "App/View", component: View };',
    'import { View } from "./View"; export default { title: "Examples/View", component: View }; export const Default = { render: () => <View /> };',
  ]) {
    await putApp("View.stories.tsx", source);
    assert.match(check().stderr, /View.tsx: Add an App story/);
  }
});

test("app coverage rejects duplicated native controls even when the screen has a story", async t => {
  const { putApp, check } = await appFixture(t);
  await putApp("View.stories.tsx", 'import { View } from "./View"; export default { title: "App/View", component: View }; export const Default = { render: () => <View /> };');
  for (const tag of ["button", "input", "select", "textarea", "table", "details", "summary"]) {
    await putApp("View.tsx", `export function View() { return <${tag} />; }`);
    const result = check();
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`Use the shared UI control for <${tag}>`));
  }
});

test("app coverage requires concrete exclusions and rejects stale or missing entries", async t => {
  const { putApp, check } = await appFixture(t);
  await putApp("Bootstrap.tsx", 'export function Bootstrap() { return null; }');
  await putApp("catalog/coverage.json", '{ "excluded": { "Bootstrap.tsx": "Live authority bootstrap; its presentation lives in separate view stories." } }');
  assert.equal(check().status, 0);
  await putApp("Bootstrap.stories.tsx", 'import { Bootstrap } from "./Bootstrap"; export default { title: "App/Bootstrap", component: Bootstrap }; export const Default = { render: () => <Bootstrap /> };');
  assert.match(check().stderr, /Remove the stale catalog exclusion/);
  await putApp("catalog/coverage.json", '{ "excluded": { "Gone.tsx": "This route previously restored the current operational authority." } }');
  assert.match(check().stderr, /Remove the catalog exclusion for a missing presentation/);
});
