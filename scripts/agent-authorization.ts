import { resolve } from "node:path";
import { agentExecutionGrantRequestSchema, agentSetupGrantSchema, administrationOfflineInstallSchema } from "@airline/contracts";
import { AgentAuthorization } from "../apps/service/src/agents/authorization.js";
import { administrationProfile } from "../apps/service/src/agents/administration-profile.js";
import { gateOfflineProfile } from "../apps/service/src/agents/domains/gate/profile.js";
import { deploymentConfig, loadDeploymentConfig } from "../apps/service/src/deployment-config.js";
import { DeploymentOperators } from "../apps/service/src/deployment-operators.js";
import { ProductIdentity, productIdentityConfiguration } from "../apps/service/src/product-identity.js";
import { Store } from "../apps/service/src/store.js";
import { Tenancy } from "../apps/service/src/tenancy.js";
import { acquireWriterLease } from "../apps/service/src/writer-lease.js";

const setupInputSchema = agentSetupGrantSchema.omit({
  contractVersion: true, actorId: true, revision: true, revoked: true,
}).extend({ expectedRevision: agentExecutionGrantRequestSchema.shape.expectedRevision });

async function readInput() {
  if (process.stdin.isTTY)
    throw new Error("Supply setup-grant JSON through protected standard input. Grant values cannot be passed as command arguments.");
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    const value = Buffer.from(chunk);
    bytes += value.length;
    if (bytes > 32_768) throw new Error("Setup-grant input exceeds the supported size.");
    chunks.push(value);
  }
  let input: unknown;
  try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("Supply valid setup-grant JSON through standard input."); }
  return input;
}

async function main() {
  const [action, flag, username, ...rest] = process.argv.slice(2);
  if (!["grant", "revoke", "install"].includes(action ?? "") || flag !== "--username" || !username || rest.length)
    throw new Error("Usage: agent-authorization <grant|revoke|install> --username <username>. Supply bounded JSON through protected standard input.");
  const input = await readInput();
  const configuration = productIdentityConfiguration();
  if (!configuration)
    throw new Error("Enable product identity and configure its persistent secret before provisioning AI setup authority.");
  const databasePath = resolve(process.env.OPS_DATABASE_PATH ?? "data/airline-ops.sqlite");
  const release = acquireWriterLease(databasePath);
  let store: Store | undefined;
  try {
    store = new Store(databasePath);
    const deployment = loadDeploymentConfig();
    deploymentConfig(deployment);
    const expected = deployment.mode === "dedicated" ? `dedicated:${deployment.tenantId}` : "shared";
    const previous = store.get("SELECT value FROM metadata WHERE key='deployment'")?.value;
    if (previous && previous !== expected)
      throw new Error("Deployment identity cannot change on an existing store.");
    if (!previous && deployment.mode === "dedicated" && store.get("SELECT 1 FROM runs LIMIT 1"))
      throw new Error("An existing shared operation cannot become a dedicated customer store.");
    store.run("INSERT OR IGNORE INTO metadata VALUES('deployment',?)", expected);
    const identity = await ProductIdentity.create(store, configuration, process.env.OPS_ORIGIN ?? "http://localhost:4317");
    const account = identity.account(username);
    if (!account) throw new Error("Provision this named account before assigning AI setup authority.");
    if (!account.enabled) throw new Error("Enable this named account before assigning AI setup authority.");
    const tenancy = new Tenancy(store, Date.now, deployment, actorId => identity.actorExists(actorId));
    const operators = new DeploymentOperators(store, Date.now, actorId => identity.actorExists(actorId));
    const authorization = new AgentAuthorization(store, identity, tenancy, operators, Date.now, [administrationProfile(store, identity, tenancy, operators), gateOfflineProfile()]);
    if (action === "install") {
      const result = authorization.installOffline(account.actorId, administrationOfflineInstallSchema.parse(input));
      console.info(JSON.stringify({ actorId: account.actorId, installationId: result.installation.id, agentActorId: result.installation.agentActorId, enabled: result.installation.enabled,
        installationRevision: result.installation.revision, grantRevision: result.grant.revision }));
      return;
    }
    const grant = authorization.bootstrapSetupGrant(account.actorId, { ...setupInputSchema.parse(input), revoked: action === "revoke" });
    // Do not echo submitted constraints or configuration values.
    console.info(JSON.stringify({ action, actorId: account.actorId, authorityTarget: grant.authorityTarget, revision: grant.revision, revoked: grant.revoked }));
  } finally {
    store?.close();
    release();
  }
}

main().catch(error => {
  // Validation/library diagnostics can contain submitted values. Never print them.
  const safe = error instanceof Error && !("issues" in error) && !("status" in error)
    ? error.message : "Setup-grant input or authorization operation was rejected. Check setup-grant requirements.";
  console.error(safe);
  process.exitCode = 1;
});
