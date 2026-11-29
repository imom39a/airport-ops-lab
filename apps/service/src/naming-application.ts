import type { IncomingMessage } from "node:http";
import type { ClientAttribution, CurrentNaming } from "@airline/contracts";
import { digest, HttpError } from "./auth.js";
import type { CredentialAuthority } from "./credential-authority.js";
import { ClientNamingRuntime, namingAssociationCookie, namingBrowserCookie, type NamingContext } from "./client-naming.js";
import type { Tenancy } from "./tenancy.js";

export interface CapturedNamingContext { associationId?: string; captureReference?: string; browserReferenceId?: string; requiredAssociationId?: string }

/** Both route realms use the same registry and current canonical authority. */
export class NamingApplication {
  constructor(private readonly tenancy: Tenancy, private readonly registry: ClientNamingRuntime) {}

  context(credential: CredentialAuthority, workspaceId: string): NamingContext {
    const current = () => {
      const actor = credential.current(), tenantId = this.tenancy.workspace(workspaceId).tenant_id;
      const canNamingAdmin = this.tenancy.tenantAdmin(tenantId, actor.actor_id);
      return { ...this.tenancy.access(workspaceId, actor, "read"), canNamingAdmin,
        ...(canNamingAdmin ? { administrationStations: this.tenancy.access(workspaceId, actor, "admin").stations } : {}) };
    };
    const realm = credential.reference.realm === "legacy" ? "" : credential.reference.realm + ":";
    return { access: current(), authorize: current,
      browserBootstrapKey: digest(realm + credential.reference.id + ":" + workspaceId),
      ...(credential.reference.realm === "product" ? { requireBrowserOwner: true } : {}) };
  }

  read(credential: CredentialAuthority, workspaceId: string) { return this.registry.registry(this.context(credential, workspaceId)); }
  reference(credential: CredentialAuthority, workspaceId: string, reference?: string) { return this.current(credential, workspaceId, reference).reference; }
  /**
   * Replaces a browser reference this workspace does not hold, for example one left by another database.
   * A held reference is refused, so a valid desk stays unchanged.
   */
  resetReference(credential: CredentialAuthority, workspaceId: string, reference?: string) {
    const context = this.context(credential, workspaceId);
    if (!reference || this.registry.browserReferenceKnown(context, reference)) throw new HttpError(409, "NAMING_BROWSER_REFERENCE_CURRENT", "This desk's setup is current. Nothing was changed.");
    return this.registry.browserReference(context);
  }
  current(credential: CredentialAuthority, workspaceId: string, reference?: string): CurrentNaming {
    const context = this.context(credential, workspaceId), browser = this.registry.browserReference(context, reference);
    try {
      this.registry.browserAssociation(context, browser.browserReferenceId);
      if (!browser.associationId) return { state: "unnamed", reference: browser, association: null };
      const association = this.registry.context(context, browser.associationId);
      return { state: "named", reference: { ...browser, revision: association.revision }, association };
    }
    catch (failure) {
      if (!(failure instanceof HttpError) || ![403, 409].includes(failure.status)) throw failure;
      credential.current(); context.authorize();
      return { state: "unavailable", reference: browser, association: null };
    }
  }
  association(credential: CredentialAuthority, workspaceId: string, associationId: string) { return this.registry.context(this.context(credential, workspaceId), associationId); }
  receipt(credential: CredentialAuthority, workspaceId: string, operationId: string) { return this.registry.receipt(this.context(credential, workspaceId), operationId); }
  original(credential: CredentialAuthority, workspaceId: string, operationId: string) { return this.registry.original(this.context(credential, workspaceId), operationId); }

  capture(request: Pick<IncomingMessage, "headers">, workspaceId: string, realm: "legacy" | "product" = "legacy"): CapturedNamingContext {
    return { associationId: request.headers["x-client-association"]?.toString(), captureReference: request.headers["x-client-context"]?.toString(),
      browserReferenceId: namingBrowserCookie(request, workspaceId, realm),
      ...(realm === "legacy" ? { requiredAssociationId: namingAssociationCookie(request, workspaceId) } : {}) };
  }

  admit(credential: CredentialAuthority, workspaceId: string, captured: CapturedNamingContext): ClientAttribution | null {
    const context = this.context(credential, workspaceId);
    const required = captured.browserReferenceId ? this.registry.browserAssociation(context, captured.browserReferenceId)
      : this.registry.browserAssociation(context) ?? captured.requiredAssociationId;
    if (!captured.associationId && !captured.captureReference && !required) return null;
    if (!captured.associationId || !captured.captureReference) throw new HttpError(409, "CLIENT_CONTEXT_REQUIRED", "Refresh and submit this named client's captured context.");
    if (required !== captured.associationId) throw new HttpError(409, "NAMING_ASSOCIATION_CHANGED", "Submit the association explicitly attached to this browser.");
    return this.registry.admit(context, captured.associationId, captured.captureReference);
  }

  mutate(credential: CredentialAuthority, workspaceId: string, route: string, input: unknown, reference?: string) {
    const context = this.context(credential, workspaceId);
    if (route === "profiles") return this.registry.createProfile(context, input);
    if (route === "positions") return this.registry.createPosition(context, input);
    if (route === "associations" || route === "associations/forget") {
      if (!reference) throw new HttpError(409, "NAMING_BROWSER_REFERENCE_REQUIRED", "Initialize this browser reference before changing its association.");
      return route === "associations" ? this.registry.associate(context, input, reference) : this.registry.forget(context, input, reference);
    }
    const action = route.match(/^(profiles|positions)\/([^/]+)\/(update|retire)$/);
    if (action) {
      const id = decodeURIComponent(action[2]!);
      if (action[1] === "positions" && action[3] === "retire") return this.registry.retirePosition(context, id, input);
      if (action[1] === "profiles" && action[3] === "retire") return this.registry.retireProfile(context, id, input);
      if (action[1] === "profiles" && action[3] === "update") return this.registry.updateProfile(context, id, input);
    }
    throw new HttpError(404, "NOT_FOUND", "This naming mutation was not found.");
  }
}
