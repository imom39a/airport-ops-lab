/** Deployment routing selects one customer without changing the application image. */
export type DeploymentConfig =
  | { mode: "shared" }
  | { mode: "dedicated"; tenantId: string; tenantName: string };

export function deploymentConfig(value: DeploymentConfig): DeploymentConfig {
  if (value.mode === "shared") return { mode: "shared" };
  if (value.mode !== "dedicated" || !/^[a-zA-Z0-9_-]{1,80}$/.test(value.tenantId) ||
      value.tenantId === "demo-tenant" || !value.tenantName?.trim() || value.tenantName.length > 120)
    throw new Error("Dedicated deployment requires a customer tenant identity and name.");
  return { mode: "dedicated", tenantId: value.tenantId, tenantName: value.tenantName.trim() };
}

export function loadDeploymentConfig(env: NodeJS.ProcessEnv = process.env): DeploymentConfig {
  const mode = env.OPS_DEPLOYMENT_MODE ?? "shared";
  if (mode === "shared") {
    if (env.OPS_DEDICATED_TENANT_ID || env.OPS_DEDICATED_TENANT_NAME)
      throw new Error("Dedicated tenant configuration requires OPS_DEPLOYMENT_MODE=dedicated.");
    return { mode };
  }
  if (mode !== "dedicated") throw new Error("Choose shared or dedicated deployment mode.");
  return deploymentConfig({ mode, tenantId: env.OPS_DEDICATED_TENANT_ID ?? "", tenantName: env.OPS_DEDICATED_TENANT_NAME ?? "" });
}
