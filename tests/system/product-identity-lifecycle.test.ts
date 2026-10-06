import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { employee, identityCommand, ProductClient, productLab, productSecret } from "../support/product-identity.js";
import { testOrigin } from "../api/helpers.js";

function identityProcess(databasePath: string, secret = productSecret) {
  return spawn(process.execPath, ["--import", "tsx", "tests/support/product-identity-process.ts"], {
    stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, OPS_DATABASE_PATH: databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: secret },
  });
}
async function processBase(child: ChildProcess) {
  const output = createInterface({ input: child.stdout! });
  try {
    const result = await Promise.race([once(output, "line"), once(child, "exit").then(() => { throw new Error("Identity process exited before readiness."); })]);
    return JSON.parse(result[0]).base as string;
  } finally { output.close(); }
}
async function stopProcess(child: ChildProcess | undefined, signal: NodeJS.Signals = "SIGTERM") {
  if (child && child.exitCode === null && child.signalCode === null) { child.kill(signal); await once(child, "exit"); }
}

test("named identity and its canonical session survive restart with the configured secret", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const provisioned = identityCommand(lab.databasePath, "create", employee);
  assert.equal(provisioned.status, 0, provisioned.stderr);
  const actorId = JSON.parse(provisioned.stdout).actorId;
  const client = new ProductClient(await lab.start());
  assert.equal((await client.login()).status, 200);
  const cookie = client.cookie;
  await lab.stop(); client.base = await lab.start(); client.cookie = cookie;
  const restored = await client.session();
  assert.equal(restored.status, 200);
  assert.equal(restored.body.identity.actorId, actorId);
  assert.equal((await client.request("/api/auth/get-session")).body.authenticated, true);
});

test("an abrupt process restart restores the same named employee and device session through HTTP", { timeout: 30000 }, async (t) => {
  const lab = await productLab(); let child: ChildProcess | undefined;
  t.after(async () => { await stopProcess(child); await lab.dispose(); });
  const provisioned = identityCommand(lab.databasePath, "create", employee);
  assert.equal(provisioned.status, 0, provisioned.stderr);
  child = identityProcess(lab.databasePath);
  const client = new ProductClient(await processBase(child));
  assert.equal((await client.login()).status, 200);
  const cookie = client.cookie;
  await stopProcess(child, "SIGKILL");
  child = identityProcess(lab.databasePath); client.base = await processBase(child); client.cookie = cookie;
  const restored = await client.session();
  assert.equal(restored.status, 200);
  assert.equal(restored.body.identity.actorId, JSON.parse(provisioned.stdout).actorId);
});

test("enabled product identity requires a persistent secret and failed startup releases the writer lease", { timeout: 30000 }, async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  const broken = identityProcess(lab.databasePath, ""); let diagnostics = "";
  broken.stderr!.on("data", chunk => { diagnostics += chunk.toString(); });
  const [exit] = await once(broken, "exit");
  assert.notEqual(exit, 0);
  assert.match(diagnostics, /persistent OPS_AUTH_SECRET/);
  assert.equal(diagnostics.includes(employee.password), false);
  const client = new ProductClient(await lab.start());
  assert.equal((await client.login()).status, 200);
});

test("offline password recovery revokes old sessions and preserves the employee actor", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const created = identityCommand(lab.databasePath, "create", employee);
  assert.equal(created.status, 0, created.stderr);
  const actorId = JSON.parse(created.stdout).actorId;
  const client = new ProductClient(await lab.start()); await client.login();
  const originalCookie = client.cookie;
  await lab.stop();
  const replacement = "Synthetic-replacement-password-2026";
  const reset = identityCommand(lab.databasePath, "reset", { password: replacement });
  assert.equal(reset.status, 0, reset.stderr);
  assert.equal(reset.stdout.includes(replacement), false);
  assert.equal(reset.stderr.includes(replacement), false);
  assert.equal(JSON.parse(reset.stdout).actorId, actorId);
  client.base = await lab.start(); client.cookie = originalCookie;
  assert.equal((await client.session()).status, 401);
  assert.equal((await client.login()).status, 401);
  assert.equal((await client.login(employee.username, replacement)).status, 200);
  assert.equal((await client.session()).body.identity.actorId, actorId);
});

test("offline account disablement ends all devices and enabling retains the actor without restoring device credentials", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  const client = new ProductClient(await lab.start()), second = new ProductClient(lab.base);
  await client.login(); await second.login();
  const actorId = (await client.session()).body.identity.actorId;
  const firstCookie = client.cookie, secondCookie = second.cookie;
  await lab.stop();
  assert.equal(identityCommand(lab.databasePath, "disable").status, 0);
  client.base = await lab.start(); second.base = lab.base;
  client.cookie = firstCookie; second.cookie = secondCookie;
  assert.equal((await client.session()).status, 401);
  assert.equal((await second.session()).status, 401);
  const disabled = await client.login();
  assert.deepEqual(disabled.body, { error: { code: "INVALID_CREDENTIALS", message: "The username or password did not match." } });
  await lab.stop();
  assert.equal(identityCommand(lab.databasePath, "enable").status, 0);
  client.base = await lab.start(); client.cookie = firstCookie;
  assert.equal((await client.session()).status, 401, "Enabling does not restore revoked device cookies.");
  assert.equal((await client.login()).status, 200);
  assert.equal((await client.session()).body.identity.actorId, actorId);
});

test("offline provisioning binds the store to the intended deployment before the service starts", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const created = identityCommand(lab.databasePath, "create", employee, employee.username, {
    OPS_DEPLOYMENT_MODE: "dedicated", OPS_DEDICATED_TENANT_ID: "synthetic-named-customer", OPS_DEDICATED_TENANT_NAME: "Synthetic Named Customer",
  });
  assert.equal(created.status, 0, created.stderr);
  await assert.rejects(lab.start(), /Deployment identity cannot change/);
  const client = new ProductClient(await lab.start({ deployment: { mode: "dedicated", tenantId: "synthetic-named-customer", tenantName: "Synthetic Named Customer" } }));
  assert.equal((await client.login()).status, 200, "Rejected startup released the writer lease and retained the account.");
  assert.equal((await client.session()).body.identity.actorId, JSON.parse(created.stdout).actorId);
});

test("offline revocation ends device credentials without changing the password or actor", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  const client = new ProductClient(await lab.start()); await client.login();
  const actorId = (await client.session()).body.identity.actorId, cookie = client.cookie;
  await lab.stop();
  const revoked = identityCommand(lab.databasePath, "revoke");
  assert.equal(revoked.status, 0, revoked.stderr);
  client.base = await lab.start(); client.cookie = cookie;
  assert.equal((await client.session()).status, 401);
  assert.equal((await client.login()).status, 200);
  assert.equal((await client.session()).body.identity.actorId, actorId);
});

test("account tooling rejects a second writer and never echoes invalid password input", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  const client = new ProductClient(await lab.start());
  const blocked = identityCommand(lab.databasePath, "disable");
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /Another authority process owns/);
  assert.equal((await client.login()).status, 200, "Rejected CLI mutation did not disable the live account.");
  await lab.stop();
  const invalidSecret = "short";
  const invalid = identityCommand(lab.databasePath, "reset", { password: invalidSecret });
  assert.notEqual(invalid.status, 0);
  assert.equal((invalid.stdout + invalid.stderr).includes(invalidSecret), false);
  client.base = await lab.start();
  assert.equal((await client.login()).status, 200);
});

test("provisioning rejects duplicate normalized identity without changing the existing account", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const original = identityCommand(lab.databasePath, "create", employee);
  assert.equal(original.status, 0, original.stderr);
  const duplicate = identityCommand(lab.databasePath, "create", { ...employee, email: "another@example.invalid", password: "Different-secret-password-2026" }, employee.username.toUpperCase());
  assert.notEqual(duplicate.status, 0);
  assert.equal((duplicate.stdout + duplicate.stderr).includes("Different-secret-password-2026"), false);
  const client = new ProductClient(await lab.start());
  assert.equal((await client.login()).status, 200);
  assert.equal((await client.session()).body.identity.actorId, JSON.parse(original.stdout).actorId);
});
