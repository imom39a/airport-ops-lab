import { productAdministrationContextSchema, productTenantAuditSchema, productTenantCreatedSchema, tenantInputSchema } from "@airline/contracts";
import type { ContextLease, OperationalTransport } from "@airline/operational-client";

/** The feature receives its realm explicitly from its admitted host. */
export function administrationApi(transport: OperationalTransport) {
  return {
    context: (context: ContextLease, signal: AbortSignal) => transport.request({ method: "GET", path: "/platform/view", context, signal, decode: productAdministrationContextSchema.parse }),
    createTenant: (context: ContextLease, name: string, signal: AbortSignal) => transport.request({ method: "POST", path: "/platform/tenants", body: tenantInputSchema.parse({ name }), naming: null, context, signal, decode: productTenantCreatedSchema.parse }),
    tenantAudit: (context: ContextLease, tenantId: string, signal: AbortSignal) => transport.request({ method: "GET", path: `/platform/tenants/${encodeURIComponent(tenantId)}/audit`, context, signal, decode: productTenantAuditSchema.parse }),
  };
}
