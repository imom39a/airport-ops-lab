import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { administrationModelProposalSchema } from "@airline/contracts";
import { ADMINISTRATION_PERMISSIONS } from "../../apps/service/src/agents/administration-profile.js";
import { adminConstraints, modelFixture } from "./administration-agent-fixture.js";
import { administrationEmployee } from "./product-platform-fixture.js";
import { productSecret } from "./product-identity.js";

/** Explicit offline authority and an independent model process for this cohort. */
export async function prepareBrowserAdministration(databasePath: string, origin: string, options: { username?: string; tenantId?: string } = {}) {
  const authorityTarget = options.tenantId ? { kind: "tenant", tenantId: options.tenantId } : { kind: "platform" };
  const invoke = (action: string, input: unknown) => spawnSync(process.execPath,
    ["--import", "tsx", "scripts/agent-authorization.ts", action, "--username", options.username ?? administrationEmployee.username],
    { encoding: "utf8", input: JSON.stringify(input), env: { ...process.env, OPS_DATABASE_PATH: databasePath,
      OPS_ORIGIN: origin, OPS_PRODUCT_AUTH_ENABLED: "true", OPS_AUTH_SECRET: productSecret } });
  const grant = invoke("grant", { authorityTarget, profileIds: ["administration.v1"],
    delegablePermissions: ADMINISTRATION_PERMISSIONS, domainConstraints: adminConstraints, expectedRevision: 0 });
  assert.equal(grant.status, 0, grant.stderr);
  const install = invoke("install", { authorityTarget, profileId: "administration.v1", enabled: true,
    permissions: ADMINISTRATION_PERMISSIONS, domainConstraints: adminConstraints, expectedInstallationRevision: 0, expectedGrantRevision: 0 });
  assert.equal(install.status, 0, install.stderr);
  const installationId: string = JSON.parse(install.stdout).installationId;
  const model = await modelFixture();
  const token = "Synthetic-browser-admin-control-2026";
  const controls = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(403); res.end("{}"); return; }
    if (req.url === "/inspection" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ requests: model.requests })); return;
    }
    if (req.url === "/proposal" && req.method === "POST") {
      let raw = ""; for await (const chunk of req) raw += chunk.toString();
      const input = administrationModelProposalSchema.safeParse(JSON.parse(raw));
      if (!input.success) { res.writeHead(400); res.end("{}"); return; }
      model.enqueue(input.data); res.writeHead(204); res.end(); return;
    }
    res.writeHead(404); res.end("{}");
  });
  controls.listen(0, "127.0.0.1"); await once(controls, "listening");
  return { model, fixture: { installationId, controlOrigin: `http://127.0.0.1:${(controls.address() as { port: number }).port}`, controlToken: token },
    async close() { await new Promise<void>(resolve => controls.close(() => resolve())); await model.close(); } };
}
