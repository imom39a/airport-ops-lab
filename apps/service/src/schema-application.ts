import { customerInstallationSchema, customerSchemaContextSchema, localOriginalContextSchema, type CustomerSchemaContext } from "@airline/contracts";
import { HttpError } from "./auth.js";
import type { CredentialAuthority } from "./credential-authority.js";
import { CustomerSchemaRuntime, type SchemaContext } from "./customer-schema.js";
import type { IntegrationContext, IntegrationRuntime } from "./integrations/runtime.js";
import { DEMO_WORKSPACE, type Tenancy } from "./tenancy.js";
import { workspaceReadContext } from "./workspace-read-context.js";

/** Schema metadata has its own authority; a simulator view is never its admission shortcut. */
export class SchemaApplication {
  constructor(
    private readonly tenancy: Tenancy,
    private readonly integrations: IntegrationRuntime,
    private readonly schemas: CustomerSchemaRuntime,
    private readonly syntheticRun: (credential: CredentialAuthority, workspaceId: string, runId: string, context: IntegrationContext) => () => boolean,
    private readonly syntheticEffect?: (runId: string) => void,
  ) {}

  context(credential: CredentialAuthority, workspaceId: string, url?: URL): SchemaContext {
    if (credential.reference.realm === "product" && workspaceId === DEMO_WORKSPACE)
      throw new HttpError(403, "WORKSPACE_SCOPE_REQUIRED", "Select your explicitly granted workspace.");
    const current = () => this.tenancy.access(workspaceId, credential.current(), "read");
    const access = current(), readContext = workspaceReadContext(access, current);
    const runId = url?.searchParams.get("runId") ?? undefined;
    const runCurrent = runId ? this.syntheticRun(credential, workspaceId, runId, readContext) : undefined;
    const synthetic = access.mode === "demo" || !!runId;
    const source = synthetic ? undefined : this.integrations.snapshot(readContext);
    const namespaces = source ? this.namespaces(source) : [`synthetic:${runId ?? "catalog"}`];
    const requested = url?.searchParams.get("namespace");
    if (requested && !namespaces.includes(requested)) throw new HttpError(403, "INSTALLATION_SCOPE_REQUIRED", "Select a currently authorized source installation.");
    const namespace = requested ?? namespaces[0] ?? `workspace:${workspaceId}`;
    const installation = this.installation(readContext, namespace, synthetic);
    const sourceIdentity = source && this.sourceIdentity(source);
    return {
      readContext, installation, canAdmin: access.canAdmin,
      ...(runId ? { assertEffect: () => this.syntheticEffect?.(runId) } : {}),
      ...(runId ? { synthetic: { runId, resetGeneration: 0 } } : {}),
      authorize: () => {
        readContext.authorize();
        runCurrent?.();
        if (!synthetic) {
          const latest = this.integrations.snapshot(readContext);
          if (this.sourceIdentity(latest) !== sourceIdentity || JSON.stringify(this.installation(readContext, namespace, false)) !== JSON.stringify(installation))
            throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "The source installation changed. Review the current schema context.");
        }
        return true;
      },
    };
  }

  /** Operational reads and edits never select a replacement installation implicitly. */
  consumerContext(credential: CredentialAuthority, workspaceId: string, url: URL): SchemaContext {
    if (!url.searchParams.get("namespace")) throw new HttpError(403, "INSTALLATION_SCOPE_REQUIRED", "Select an exact source installation before reading or capturing fields.");
    return this.context(credential, workspaceId, url);
  }

  revalidate(context: SchemaContext, captured: CustomerSchemaContext) {
    if (JSON.stringify(this.view(context)) !== JSON.stringify(captured))
      throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "The schema, installation or field access changed. Refresh the selected view.");
  }

  originalContext(context: SchemaContext, operationId: string) {
    const result = localOriginalContextSchema.parse({ context: this.view(context), viewId: this.schemas.receiptViewId(context, operationId) });
    context.authorize();
    return result;
  }

  view(context: SchemaContext) {
    context.authorize();
    const source = context.installation.environment === "synthetic" ? undefined : this.integrations.snapshot(context.readContext);
    const namespaces = source ? this.namespaces(source) : [context.installation.namespace];
    const result = customerSchemaContextSchema.parse({
      contractVersion: 1, installation: context.installation,
      installations: namespaces.map(namespace => this.installation(context.readContext, namespace, context.installation.environment === "synthetic")),
      synthetic: context.synthetic, canAdmin: context.canAdmin, canOperate: context.readContext.canOperate,
      permissions: this.schemas.permissions(context), activeRevision: this.schemas.activeRevision(context),
      permissionRevision: this.schemas.permissionRevision(context), sourceGeneration: source?.generation ?? 0,
    });
    context.authorize();
    return result;
  }

  private namespaces(source: ReturnType<IntegrationRuntime["snapshot"]>) {
    return [...new Set([...source.records.map(record => record.provenance.namespace), ...source.bindings.filter(binding => binding.capability.endsWith(".read")).map(binding => binding.namespace)])];
  }
  private installation(context: IntegrationContext, namespace: string, synthetic: boolean) {
    const environment = synthetic ? "synthetic" : this.integrations.installation(context, namespace)?.environment ?? "controlled";
    return customerInstallationSchema.parse({ id: `${context.tenantId}:${environment}:${synthetic ? "simulator" : namespace}`, environment, namespace });
  }
  private sourceIdentity(source: ReturnType<IntegrationRuntime["snapshot"]>) {
    return JSON.stringify([source.generation, source.bindings.map(binding => [binding.connectionId, binding.capability, binding.airline, binding.station, binding.installation, binding.configurationFingerprint, binding.mappingVersion, binding.policyVersion])]);
  }
}
