import { resolve } from "node:path";
import { Store } from "../apps/service/src/store.js";
import { acquireWriterLease } from "../apps/service/src/writer-lease.js";
import { ProductIdentity, productIdentityConfiguration } from "../apps/service/src/product-identity.js";
import { deploymentConfig } from "../apps/service/src/deployment-config.js";
import { Tenancy } from "../apps/service/src/tenancy.js";
import { StationRuns } from "../apps/service/src/station-runs.js";
import { DeploymentOperators } from "../apps/service/src/deployment-operators.js";

async function readInput() {
  if (process.stdin.isTTY) throw new Error("Supply account JSON through protected standard input. Passwords cannot be passed as command arguments.");
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of process.stdin) {
    const value = Buffer.from(chunk); bytes += value.length;
    if (bytes > 4096) throw new Error("Account input exceeds the supported size.");
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("Supply valid account JSON through standard input."); }
}

async function main() {
  const [action, flag, username, ...rest] = process.argv.slice(2);
  const observer = action === "assign-observer";
  const operator = ["assign-operator", "revoke-operator", "operator-audit"].includes(action ?? "");
  const bootstrap = action === "bootstrap-tenant-admin";
  if (!action || !["create", "reset", "disable", "enable", "revoke", "assign-observer", "assign-operator", "revoke-operator", "operator-audit", "bootstrap-tenant-admin"].includes(action) || flag !== "--username" || !username || (observer ? rest.length !== 2 || rest[0] !== "--run-id" || !rest[1] : rest.length !== 0))
    throw new Error("Usage: product-identity <create|reset|disable|enable|revoke|assign-operator|revoke-operator|operator-audit|bootstrap-tenant-admin> --username <username>; assign-observer --username <username> --run-id <run-id>. Create/reset read JSON from standard input.");
  const configuration = productIdentityConfiguration();
  if (!configuration) throw new Error("Enable product identity and configure its persistent secret before provisioning.");
  const databasePath = resolve(process.env.OPS_DATABASE_PATH ?? "data/airline-ops.sqlite");
  const release = acquireWriterLease(databasePath);
  let store: Store | undefined;
  try {
    store = new Store(databasePath);
    // Check the existing deployment marker without inventing tenant membership.
    const { loadDeploymentConfig } = await import("../apps/service/src/deployment-config.js");
    const deployment = loadDeploymentConfig(); deploymentConfig(deployment);
    const expected = deployment.mode === "dedicated" ? `dedicated:${deployment.tenantId}` : "shared";
    const previous = store.get("SELECT value FROM metadata WHERE key='deployment'")?.value;
    if (previous && previous !== expected) throw new Error("Deployment identity cannot change on an existing store.");
    if (!previous && deployment.mode === "dedicated" && store.get("SELECT 1 FROM runs LIMIT 1")) throw new Error("An existing shared operation cannot become a dedicated customer store.");
    store.run("INSERT OR IGNORE INTO metadata VALUES('deployment',?)", expected);
    const identity = await ProductIdentity.create(store, configuration, process.env.OPS_ORIGIN ?? "http://localhost:4317");
    let result;
    if (operator) {
      const account = identity.account(username);
      if (!account) throw new Error("Provision this named account before assigning deployment authority.");
      if (action === "assign-operator" && !account.enabled) throw new Error("Enable this named account before assigning deployment authority.");
      const operators = new DeploymentOperators(store, Date.now, actorId => identity.actorExists(actorId));
      result = action === "operator-audit" ? operators.history() : operators.assign(account.actorId, action === "revoke-operator");
    } else if (bootstrap) {
      const account = identity.account(username);
      if (!account) throw new Error("Provision this named account before assigning tenant administration.");
      if (!account.enabled) throw new Error("Enable this named account before assigning tenant administration.");
      const tenancy = new Tenancy(store, Date.now, deployment, actorId => identity.actorExists(actorId));
      result = tenancy.provisionDedicatedAdministrator(account.actorId);
    } else if (observer) {
      const account = identity.account(username);
      if (!account) throw new Error("Provision this named account before assigning a run observer.");
      if (!account.enabled) throw new Error("Enable this named account before assigning a run observer.");
      const tenancy = new Tenancy(store, Date.now, deployment, actorId => identity.actorExists(actorId));
      result = new StationRuns(store, tenancy, Date.now).assignObserver(rest[1]!, account.actorId);
    } else {
      result = action === "create" ? await identity.provision({ ...(await readInput()), username }) : await identity.lifecycle(action as "reset" | "disable" | "enable" | "revoke", username, action === "reset" ? (await readInput()).password : undefined);
    }
    console.info(JSON.stringify(result));
  } finally { store?.close(); release(); }
}

main().catch(error => {
  // Validation/library diagnostics can contain submitted secrets. Never print them.
  const safe = error instanceof Error && !("issues" in error) && !("status" in error) ? error.message : "Account input or identity operation was rejected. Check account requirements.";
  console.error(safe); process.exitCode = 1;
});
