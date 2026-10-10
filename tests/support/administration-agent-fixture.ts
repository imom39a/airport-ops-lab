import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ADMINISTRATION_EFFECTS, type AdministrationModelProposal } from "@airline/contracts";
import { ADMINISTRATION_PERMISSIONS } from "../../apps/service/src/agents/administration-profile.js";
import { createService, type ServiceConfig } from "../../apps/service/src/service.js";
import { hashStaffPassword } from "../../apps/service/src/auth.js";
import { employee, identityCommand, ProductClient, productSecret } from "./product-identity.js";
import { testOrigin, testPassword } from "../api/helpers.js";

export const adminRoot = "/api/v1/app/operations/platform";
export const adminConstraints = { constraintTypeId: "administration.tools" as const, constraintVersion: 1 as const, payload: { tools: [...ADMINISTRATION_EFFECTS] } };
export function agentCommand(databasePath: string, action: string, input: unknown, username = employee.username) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/agent-authorization.ts", action, "--username", username], { encoding: "utf8", input: JSON.stringify(input), env: { ...process.env, OPS_DATABASE_PATH: databasePath, OPS_ORIGIN: testOrigin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret } });
}
export async function modelFixture() {
  const queue: AdministrationModelProposal[] = [], requests: Record<string, unknown>[] = [];
  let barrier: { entered: () => void; wait: Promise<void> } | undefined;
  const server = createServer(async (req, res) => {
    if (req.url !== "/chat/completions" || req.method !== "POST" || req.headers.authorization !== "Bearer Synthetic-admin-model-token-2026") { res.writeHead(403); res.end("{}"); return; }
    let raw = ""; for await (const chunk of req) raw += chunk.toString();
    const request = JSON.parse(raw); requests.push(request);
    if (request.model === "openai/gpt-6-luna" && request.reasoning_effort !== "none") {
      res.writeHead(400); res.end('{"error":{"message":"Luna function calls require reasoning_effort none."}}'); return;
    }
    const proposal = queue.shift();
    if (barrier) { const held = barrier; barrier = undefined; held.entered(); await held.wait; }
    if (!proposal) { res.writeHead(503); res.end("{}"); return; }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "independent-call", type: "function", function: { name: "propose_administration", arguments: JSON.stringify(proposal) } }] }, finish_reason: "tool_calls" }] }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  return { endpoint: `http://127.0.0.1:${(server.address() as { port: number }).port}/chat/completions`, apiKey: "Synthetic-admin-model-token-2026", model: "independent/typed-admin-fixture", requests,
    enqueue: (proposal: AdministrationModelProposal) => queue.push(proposal),
    hold() { let entered!: () => void, release!: () => void; const reached = new Promise<void>(resolve => { entered = resolve; }), wait = new Promise<void>(resolve => { release = resolve; }); barrier = { entered, wait }; return { reached, release }; },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}
export async function administrationLab(t: { after(callback: () => Promise<void>): void }, overrides: Partial<ServiceConfig> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "airline-admin-agent-")), databasePath = join(directory, "operations.sqlite"), configurationPath = join(directory, "platform.json");
  assert.equal(identityCommand(databasePath, "create", employee).status, 0); assert.equal(identityCommand(databasePath, "assign-operator").status, 0);
  const setup = agentCommand(databasePath, "grant", { authorityTarget: { kind: "platform" }, profileIds: ["administration.v1"], delegablePermissions: ADMINISTRATION_PERMISSIONS, domainConstraints: adminConstraints, expectedRevision: 0 });
  assert.equal(setup.status, 0, setup.stderr);
  const install = agentCommand(databasePath, "install", { authorityTarget: { kind: "platform" }, profileId: "administration.v1", enabled: true, permissions: ADMINISTRATION_PERMISSIONS, domainConstraints: adminConstraints, expectedInstallationRevision: 0, expectedGrantRevision: 0 });
  assert.equal(install.status, 0, install.stderr);
  const installationId: string = JSON.parse(install.stdout).installationId;
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { available: true, enabled: true }, home: { available: true, enabled: true }, passengerDesk: { available: true, enabled: true }, stationBoard: { enabled: true } }));
  const model = await modelFixture();
  let service = await createService({ databasePath, origin: testOrigin, staffPasswordHash: hashStaffPassword(testPassword), productIdentity: { secret: productSecret }, schedulerIntervalMs: 100000, productPlatform: { configurationPath }, administrationAgentModel: model, ...overrides });
  let base = "";
  const listen = async () => { service.server.listen(0, "127.0.0.1"); await once(service.server, "listening"); base = `http://127.0.0.1:${(service.server.address() as { port: number }).port}`; };
  await listen(); const client = new ProductClient(base); assert.equal((await client.login()).status, 200); const session = (await client.session()).body;
  t.after(async () => { await service.close(); await model.close(); await rm(directory, { recursive: true, force: true }); });
  return { directory, databasePath, configurationPath, model, client, installationId, actorId: session.identity.actorId as string, headers: { "X-CSRF-Token": session.csrfToken },
    get service() { return service; }, get base() { return base; },
    async restart() { await service.close(); service = await createService({ databasePath, origin: testOrigin, productIdentity: { secret: productSecret }, schedulerIntervalMs: 100000, productPlatform: { configurationPath }, administrationAgentModel: model, ...overrides }); await listen(); client.base = base; },
  };
}
