import { test } from "node:test";
import assert from "node:assert/strict";
import { employee, identityCommand, ProductClient, productLab } from "../support/product-identity.js";
import { LabClient } from "./helpers.js";

test("named employees retain one actor across device sessions and logout revokes only its device", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const provisioned = identityCommand(lab.databasePath, "create", employee);
  assert.equal(provisioned.status, 0, provisioned.stderr);
  const directoryIdentity = JSON.parse(provisioned.stdout);
  assert.ok(directoryIdentity.actorId);
  assert.equal(provisioned.stdout.includes(employee.password), false);
  const base = await lab.start();
  const first = new ProductClient(base), second = new ProductClient(base);
  assert.equal((await first.session()).status, 401);
  const signedIn = await first.login();
  assert.equal(signedIn.status, 200);
  assert.deepEqual(signedIn.body, { success: true });
  assert.ok(signedIn.headers.getSetCookie().some(cookie => cookie.includes("HttpOnly") && cookie.includes("SameSite=Lax")));
  assert.equal((await second.login()).status, 200);
  const firstSession = await first.session(), secondSession = await second.session();
  assert.equal(firstSession.status, 200);
  assert.equal(firstSession.body.identity.actorId, directoryIdentity.actorId);
  assert.equal(secondSession.body.identity.actorId, directoryIdentity.actorId);
  assert.equal(firstSession.body.identity.username, employee.username);
  assert.equal(JSON.stringify(firstSession.body).includes("token"), false);
  const stolenCookie = first.cookie;
  assert.equal((await first.request("/api/auth/sign-out", {})).status, 200);
  first.cookie = stolenCookie;
  assert.equal((await first.session()).status, 401, "The canonical session is revoked, not just the browser cookie.");
  assert.equal((await second.session()).status, 200);
});

test("product login admission is durable across restart and cannot be bypassed by client IP headers", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  const client = new ProductClient(await lab.start());
  for (let attempt = 0; attempt < 5; attempt++) {
    const denied = await client.request("/api/auth/sign-in/username", { username: "missing.employee", password: "Wrong-but-long-enough-password" }, { headers: { "X-Forwarded-For": `192.0.2.${attempt + 1}`, "X-Ops-Peer-Address": `198.51.100.${attempt + 1}` } });
    assert.equal(denied.status, 401);
  }
  const limited = await client.login();
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, "LOGIN_RATE_LIMITED");
  assert.ok(limited.headers.get("Retry-After"));
  await lab.stop(); client.base = await lab.start();
  assert.equal((await client.login()).status, 429, "Restart does not erase login admission history.");
});

test("signed-out named actors can receive explicit grants while product and anonymous realms stay separate", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const provisioned = identityCommand(lab.databasePath, "create", employee);
  assert.equal(provisioned.status, 0, provisioned.stderr);
  const namedActorId = JSON.parse(provisioned.stdout).actorId;
  const base = await lab.start(), operator = await LabClient.create(base);
  await operator.staff();
  const tenant = await operator.request("/platform/tenants", { name: "Synthetic Named Team" });
  assert.equal(tenant.status, 201);
  assert.equal((await operator.request(`/platform/tenants/${tenant.body.id}/memberships`, { actorId: namedActorId, role: "member" })).status, 201);
  const workspace = await operator.request(`/platform/tenants/${tenant.body.id}/workspaces`, { name: "Named Station Desk", mode: "demo", airlines: ["LAB"], stations: ["JFK"] });
  assert.equal(workspace.status, 201);
  assert.equal((await operator.request(`/platform/workspaces/${workspace.body.id}/grants`, { actorId: namedActorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
  const product = new ProductClient(base);
  product.cookie = operator.cookie;
  assert.equal((await product.session()).status, 401, "Staff demo credentials cannot establish a named product session.");
  assert.equal((await product.login()).status, 200);
  const bothCookies = product.cookie;
  assert.equal((await product.session()).body.identity.actorId, namedActorId);
  product.cookie = product.cookie.split(";").filter(pair => !pair.trim().startsWith("ops_session=")).join(";");
  assert.equal((await product.request("/api/v1/platform/context")).status, 401, "Named credentials cannot establish legacy authority.");
  assert.equal((await product.request("/api/v1/session/staff", { password: "irrelevant" })).status, 401);
  assert.equal((await product.request("/api/auth/sign-up/email", employee)).status, 404);
  assert.equal((await product.request("/api/auth/is-username-available", { username: employee.username })).status, 404);
  product.cookie = bothCookies;
  assert.equal((await product.request("/api/v1/session")).body.actorId, (await operator.request("/session")).body.actorId);
  assert.equal((await product.session()).body.identity.actorId, namedActorId);
  assert.equal((await product.request("/api/auth/sign-out", {})).status, 200);
  assert.equal((await operator.request(`/platform/workspaces/${workspace.body.id}/grants`, { actorId: namedActorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201, "The actor remains a valid grant subject after logout.");
});

test("bounded authentication can overlap a legacy operational commit without mixing identities", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  const provisioned = identityCommand(lab.databasePath, "create", employee);
  assert.equal(provisioned.status, 0, provisioned.stderr);
  const base = await lab.start(), operator = await LabClient.create(base);
  await operator.staff(); await operator.createRun(); await operator.register();
  const primary = new ProductClient(base), another = new ProductClient(base);
  assert.equal((await primary.login()).status, 200);
  const results = await Promise.all([
    operator.seat("pax-001-leg-102", "20A"),
    another.login(),
    primary.request("/api/auth/get-session"),
    primary.request("/api/auth/sign-out", {}),
  ]);
  assert.ok(results.every(response => response.status === 200), JSON.stringify(results.map(response => response.body)));
  assert.equal(results[0]!.body.outcome.status, "committed");
  assert.equal((await operator.snapshot()).state.passengerLegs.find(passenger => passenger.id === "pax-001-leg-102")!.seat, "20A");
  assert.equal((await another.session()).body.identity.actorId, JSON.parse(provisioned.stdout).actorId);
  assert.equal((await primary.session()).status, 401);
});

test("bad product credentials stay generic and cross-origin login is rejected", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  const client = new ProductClient(await lab.start());
  const wrong = await client.login(employee.username, "Wrong-but-long-enough-password");
  const unknown = await client.login("missing.employee", "Wrong-but-long-enough-password");
  const malformed = await client.login("x", "Wrong-but-long-enough-password");
  for (const response of [wrong, unknown, malformed]) {
    assert.equal(response.status, 401);
    assert.deepEqual(response.body, { error: { code: "INVALID_CREDENTIALS", message: "The username or password did not match." } });
  }
  assert.equal((await client.request("/api/auth/sign-in/username", employee, { headers: { Origin: "https://other.example.invalid" } })).status, 403);
  assert.equal((await client.session()).status, 401);
  assert.equal((await client.login()).status, 200);
  assert.equal((await client.request("/api/auth/sign-out", {}, { headers: { Origin: "https://other.example.invalid" } })).status, 403);
  assert.equal((await client.session()).status, 200, "Cross-origin logout cannot delete the canonical credential.");
});

test("bounded product authentication rejects oversized uploads and remains usable afterward", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  const client = new ProductClient(await lab.start());
  const oversized = await client.request("/api/auth/sign-in/username", { username: employee.username, password: employee.password, extra: "x".repeat(8192) });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.body.error.code, "BODY_TOO_LARGE");
  assert.equal((await client.login()).status, 200);
  assert.equal((await client.session()).status, 200);
});

test("product session expiry cannot fall back to a valid anonymous credential", async (t) => {
  const lab = await productLab(); t.after(() => lab.dispose());
  assert.equal(identityCommand(lab.databasePath, "create", employee).status, 0);
  let wall = Date.now();
  const client = new ProductClient(await lab.start({ now: () => wall }));
  assert.equal((await client.login()).status, 200);
  assert.equal((await client.session()).status, 200);
  wall += 8 * 86400000;
  const anonymous = await LabClient.create(lab.base);
  client.cookie += "; " + anonymous.cookie;
  assert.equal((await anonymous.request("/platform/context")).status, 200, "The separate anonymous credential is current.");
  assert.equal((await client.session()).status, 401);
});
