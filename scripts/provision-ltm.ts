import { resolve } from "node:path";
import { Store } from "../apps/service/src/store.js";
import { acquireWriterLease } from "../apps/service/src/writer-lease.js";
import { ProductIdentity, productIdentityConfiguration } from "../apps/service/src/product-identity.js";
import { loadDeploymentConfig } from "../apps/service/src/deployment-config.js";
import { Tenancy } from "../apps/service/src/tenancy.js";
import { LtmProvisioning } from "../apps/service/src/ltm-provisioning.js";

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (!["plan", "apply"].includes(action ?? "") || (action === "plan" && args.length) || (action === "apply" && (args[0] !== "--digest" || !/^[a-f0-9]{64}$/.test(args[1] ?? "") || args.length !== 2 && (args.length !== 4 || args[2] !== "--max-steps" || !/^[1-9]\d?$/.test(args[3] ?? "")))))
    throw new Error("Usage: provision-ltm plan | apply --digest <reviewed-digest> [--max-steps <1-99>]. Supply the exact secret-free manifest through protected standard input.");
  if (process.stdin.isTTY) throw new Error("Supply the exact manifest through protected standard input.");
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of process.stdin) { const value = Buffer.from(chunk); bytes += value.length; if (bytes > 65536) throw new Error("Provisioning manifest exceeds the supported size."); chunks.push(value); }
  let input: unknown; try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new Error("Supply valid manifest JSON through standard input."); }
  const configuration = productIdentityConfiguration();
  if (!configuration) throw new Error("Enable named identity with its persistent secret before provisioning.");
  const deployment = loadDeploymentConfig();
  if (deployment.mode !== "shared") throw new Error("The LTM pilot bootstrap requires the shared deployment.");
  const databasePath = resolve(process.env.OPS_DATABASE_PATH ?? "data/airline-ops.sqlite");
  const release = acquireWriterLease(databasePath); let store: Store | undefined;
  try {
    store = new Store(databasePath);
    const identity = await ProductIdentity.create(store, configuration, process.env.OPS_ORIGIN ?? "http://localhost:4317");
    const tenancy = new Tenancy(store, Date.now, deployment, actorId => identity.actorExists(actorId));
    const bootstrap = new LtmProvisioning(store, tenancy, identity);
    console.info(JSON.stringify(action === "plan" ? bootstrap.plan(input) : bootstrap.apply(input, args[1]!, args[3] ? Number(args[3]) : undefined)));
  } finally { store?.close(); release(); }
}
main().catch(error => {
  console.error(error instanceof Error && !("issues" in error) && !("status" in error) ? error.message : "Provisioning manifest was rejected. Check the exact native scope and account requirements.");
  process.exitCode = 1;
});
