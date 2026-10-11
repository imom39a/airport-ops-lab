import {
  GATE_EFFECTS, gateConstraintsSchema, gateScopePayloadSchema,
  type AgentDomainConstraints, type AgentTaskScope, type GateScopePayload,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../../../auth.js";
import { sourceIdentity } from "../../../integrations/adapters/index.js";
import type { Authority } from "../../../authority.js";
import type { OperatingApplication } from "../../../operating-application.js";
import type { Store } from "../../../store.js";
import type { AgentAuthorizationProfile, AgentDomainAuthorization } from "../../authorization.js";

export function gateDenied(message = "Current authority does not permit this Gate task."): never {
  throw new HttpError(403, "AGENT_AUTHORITY_DENIED", message);
}
export function gateScope(input: AgentTaskScope): GateScopePayload {
  if (input.scopeTypeId !== "gate.single-exception" || input.scopeVersion !== 1)
    throw new HttpError(400, "GATE_SCOPE_INVALID", "Use the registered exact Gate scope.");
  const parsed = gateScopePayloadSchema.safeParse(input.payload);
  if (!parsed.success) throw new HttpError(400, "GATE_SCOPE_INVALID", "Select the complete exact Gate scope.");
  return parsed.data;
}
export function gateConstraints(input: AgentDomainConstraints) {
  if (input.constraintTypeId === "foundation.none" && input.constraintVersion === 1 && Object.keys(input.payload).length === 0)
    return { constraintTypeId: "gate.effects" as const, constraintVersion: 1 as const, payload: { effects: [] } };
  const parsed = gateConstraintsSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "GATE_CONSTRAINT_INVALID", "Use the compiled Gate effect ceiling.");
  return parsed.data;
}
export function currentGateScope(operating: OperatingApplication, authority: Authority, actorId: string, scope: GateScopePayload, effect = false, original = false) {
  const live = authority.snapshot(scope.synthetic.runId);
  const graph = original && !live.state.passengerLegs.some(item => item.id === scope.passengerLegId)
    ? authority.archives.resolve(scope.synthetic.runId, "passengerLegs", scope.passengerLegId, true) : undefined;
  const snapshot = graph ? { ...live, state: graph } : live;
  const current = operating.delegatedAccess(actorId, scope.workspaceId, scope.synthetic.runId, effect, original ? snapshot.state : undefined);
  const passenger = snapshot.state.passengerLegs.find(item => item.id === scope.passengerLegId);
  const flight = snapshot.state.flights.find(item => item.id === scope.flightLegId);
  const namespace = `synthetic:${scope.synthetic.runId}`;
  const expectedInstallation = { id: `${current.access.tenantId}:synthetic:simulator`, environment: "synthetic", namespace };
  const reference = (kind: "flightLeg" | "passengerLeg", id: string) => ({ tenantId: scope.tenantId, namespace, kind, id: sourceIdentity(scope.tenantId, namespace, kind, id) });
  if (current.access.tenantId !== scope.tenantId || !passenger || !flight || passenger.flightLegId !== flight.id || flight.originDate !== scope.originDate
    || scope.synthetic.resetGeneration !== 0 || current.sourceGeneration !== scope.sourceGeneration
    || canonical(scope.installation) !== canonical(expectedInstallation)
    || canonical(scope.flightLeg) !== canonical(reference("flightLeg", flight.id))
    || canonical(scope.passengerLeg) !== canonical(reference("passengerLeg", passenger.id)))
    gateDenied("The original passenger, departure or synthetic installation changed.");
  return { ...current, snapshot, passenger, flight };
}

/** Shared provisioning codecs. Offline setup never activates execution policy. */
export function gateOfflineProfile(): AgentAuthorizationProfile {
  return {
    descriptor: { contractVersion: 1, profileId: "gate-operations.v1", profileVersion: 1, label: "Gate operations", domainId: "gate",
      authorityTargetKinds: ["workspace"], executable: true, admitAuthorization: true,
      permissions: ["ai.context.read", "ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read", "ai.tasks.review", "ai.tasks.approve", "ai.core.gate.read", "ai.core.gate.resolveSyntheticHold"],
      allowedEffects: [...GATE_EFFECTS] },
    parseScope(input) { const payload = gateScope(input); return { scopeTypeId: "gate.single-exception", scopeVersion: 1, payload }; },
    parseConstraints(input) { gateConstraints(input); return input; },
    containsConstraints(parent, child) {
      const ceiling = gateConstraints(parent).payload.effects;
      return gateConstraints(child).payload.effects.every(effect => ceiling.includes(effect));
    },
    authorize() { gateDenied("Offline Gate setup cannot authorize task execution."); },
  };
}

export function gateProfile(store: Store, operating: OperatingApplication, authority: Authority): AgentAuthorizationProfile {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS gate_agent_authority_epochs(kind TEXT NOT NULL,resource_id TEXT NOT NULL,actor_id TEXT NOT NULL,epoch INTEGER NOT NULL,PRIMARY KEY(kind,resource_id,actor_id));
    CREATE TRIGGER IF NOT EXISTS gate_agent_run_insert AFTER INSERT ON memberships BEGIN
      INSERT INTO gate_agent_authority_epochs VALUES('run',NEW.run_id,NEW.actor_id,1) ON CONFLICT(kind,resource_id,actor_id) DO UPDATE SET epoch=epoch+1;
    END;
    CREATE TRIGGER IF NOT EXISTS gate_agent_run_update AFTER UPDATE ON memberships BEGIN
      INSERT INTO gate_agent_authority_epochs VALUES('run',NEW.run_id,NEW.actor_id,1) ON CONFLICT(kind,resource_id,actor_id) DO UPDATE SET epoch=epoch+1;
    END;
    CREATE TRIGGER IF NOT EXISTS gate_agent_run_delete AFTER DELETE ON memberships BEGIN
      INSERT INTO gate_agent_authority_epochs VALUES('run',OLD.run_id,OLD.actor_id,1) ON CONFLICT(kind,resource_id,actor_id) DO UPDATE SET epoch=epoch+1;
    END;
    CREATE TRIGGER IF NOT EXISTS gate_agent_field_insert AFTER INSERT ON customer_schema_installation_grants BEGIN
      INSERT INTO gate_agent_authority_epochs VALUES('field',NEW.workspace_id || ':' || NEW.installation_id || ':' || NEW.environment,NEW.actor_id,1) ON CONFLICT(kind,resource_id,actor_id) DO UPDATE SET epoch=epoch+1;
    END;
    CREATE TRIGGER IF NOT EXISTS gate_agent_field_update AFTER UPDATE ON customer_schema_installation_grants BEGIN
      INSERT INTO gate_agent_authority_epochs VALUES('field',NEW.workspace_id || ':' || NEW.installation_id || ':' || NEW.environment,NEW.actor_id,1) ON CONFLICT(kind,resource_id,actor_id) DO UPDATE SET epoch=epoch+1;
    END;
    CREATE TRIGGER IF NOT EXISTS gate_agent_field_delete AFTER DELETE ON customer_schema_installation_grants BEGIN
      INSERT INTO gate_agent_authority_epochs VALUES('field',OLD.workspace_id || ':' || OLD.installation_id || ':' || OLD.environment,OLD.actor_id,1) ON CONFLICT(kind,resource_id,actor_id) DO UPDATE SET epoch=epoch+1;
    END;
  `);
  const epoch = (kind: string, resourceId: string, actorId: string) => store.get<{ epoch: number }>(
    "SELECT epoch FROM gate_agent_authority_epochs WHERE kind=? AND resource_id=? AND actor_id=?", kind, resourceId, actorId)?.epoch ?? 0;
  return {
    ...gateOfflineProfile(),
    authorityFingerprint(context: AgentDomainAuthorization) {
      const scope = gateScope(context.scope);
      const fieldEpoch = epoch("field", `${scope.workspaceId}:${scope.installation.id}:${scope.installation.environment}`, context.actorId);
      const schema = store.get("SELECT revision,generation FROM customer_schema_active WHERE tenant_id=? AND installation_id=? AND environment=?",
        scope.tenantId, scope.installation.id, scope.installation.environment) ?? null;
      // Configured staff references are conservative dependencies. Persistent epoch
      // sums detect revoke/restore without copying names or an unbounded directory.
      const staff = schema ? {
        accounts: store.get(`SELECT COUNT(*) AS count,COALESCE(SUM(d.authorization_revision),0) AS revisions
          FROM tenant_memberships m JOIN workspace_grants g ON g.actor_id=m.actor_id AND g.workspace_id=?
          JOIN product_actor_directory d ON d.actor_id=m.actor_id WHERE m.tenant_id=?`, scope.workspaceId, scope.tenantId),
        epochs: store.all("SELECT kind,SUM(epoch) AS total FROM agent_native_authority_epochs WHERE (kind='tenant' AND resource_id=?) OR (kind='workspace' AND resource_id=?) GROUP BY kind ORDER BY kind", scope.tenantId, scope.workspaceId),
      } : null;
      return digest(canonical({ environmentStatus: operating.environments.bindingForRun(scope.synthetic.runId) ? authority.metadata(scope.synthetic.runId).status : null, environment: operating.environments.stamp(scope.synthetic.runId, { actor_id: context.actorId, staff: 0 }), runEpoch: epoch("run", scope.synthetic.runId, context.actorId), fieldEpoch, schema, staff }));
    },
    authorize(context: AgentDomainAuthorization) {
      const scope = gateScope(context.scope), target = context.authorityTarget;
      if (target.kind !== "workspace" || target.workspaceId !== scope.workspaceId || target.tenantId !== scope.tenantId
        || !context.permissions.includes("ai.core.gate.read")) gateDenied();
      const original = context.purpose === "original" && !!operating.environments.bindingForRun(scope.synthetic.runId);
      if (context.purpose !== "read" && !original && authority.metadata(scope.synthetic.runId).status !== "active")
        throw new HttpError(409, "RUN_REPLACED", "New delegated authority requires an active exact execution.");
      currentGateScope(operating, authority, context.actorId, scope, context.mode === "resolve" && !((context.purpose === "read" || original) && operating.environments.bindingForRun(scope.synthetic.runId)), original);
      if (context.effect) {
        if (!gateConstraints(context.domainConstraints).payload.effects.some(effect => effect === context.effect)) gateDenied();
        if (context.effect === "gate.resolveSyntheticHold" && !context.permissions.includes("ai.core.gate.resolveSyntheticHold")) gateDenied();
      }
      return true;
    },
  };
}
