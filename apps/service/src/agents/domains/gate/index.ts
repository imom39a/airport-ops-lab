import { randomUUID } from "node:crypto";
import {
  agentExecutionAttributionSchema, agentTaskPayloadSchema, gateAssistanceProposalInputSchema,
  gateHoldProposalInputSchema, gateRecipeInputSchema, gateRemedyDispositionSchema,
  gateReviewPayloadSchema, gateScopeSelectionSchema, gateExceptionFactsSchema, localEditReceiptSchema, localEditRequestSchema,
  receiptSchema, type AgentExecutionAttribution, type AgentTaskAction, type AgentTypedValue,
  type GateRecipeInput, type GateScopePayload, type AgentTaskScope,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../../../auth.js";
import { sourceIdentity } from "../../../integrations/adapters/index.js";
import { originalLocalEditResultSchema } from "../../../../../../packages/contracts/src/customer-local-original.js";
import type { Authority } from "../../../authority.js";
import type { CustomerSchemaRuntime, SchemaContext } from "../../../customer-schema.js";
import type { OperatingApplication } from "../../../operating-application.js";
import type { ProductIdentity } from "../../../product-identity.js";
import type { Store } from "../../../store.js";
import type { AgentRecipe, AgentRecipeContext, AgentRecipeNext, AgentRuntimeDomain, AgentToolContext, TaskPayload } from "../../runtime-types.js";
import { currentGateScope, gateDenied, gateProfile, gateScope } from "./profile.js";
import { awaitAgentWork } from "../../runtime-types.js";

export interface GateDomainDependencies {
  store: Store;
  identity: ProductIdentity | undefined;
  authority: Authority;
  operatingApplication: OperatingApplication;
  customerSchemas: CustomerSchemaRuntime;
  now(): number;
  revalidate(actorId: string, workspaceId: string): Promise<string | void>;
  schemaContext(ownerActorId: string, scope: GateScopePayload): SchemaContext;
  /** Isolated acceptance fixtures can hold real dispatch preparation here. */
  beforeEffect?(toolId: string, taskId: string): Promise<void>;
}
const payload = (value: unknown): TaskPayload => agentTaskPayloadSchema.parse(JSON.parse(JSON.stringify(value)));
const typed = (typeId: string, value: unknown): AgentTypedValue => ({ typeId, version: 1, payload: payload(value) });
function conflict(message: string): never { throw new HttpError(409, "GATE_REVIEW_STALE", message); }
function originalMismatch(message: string): never { throw new HttpError(409, "ORIGINAL_MISMATCH", message); }

interface AssistanceFacts {
  state: "available" | "unavailable";
  reason?: string;
  fieldId?: string;
  schemaRevision?: number;
  permissionRevision?: number;
  definitionRevision?: number;
  contributionRevision?: number;
  currentValue?: unknown;
  target?: { id: string; tenantId: string; namespace: string; kind: "staffActor" };
  targetLabel?: string;
}
interface GateFacts {
  passengerLegId: string;
  passengerLegRevision: number;
  flightLegId: string;
  flightRevision: number;
  displayName: string;
  displayFlight: string;
  originDate: string;
  departureStation: string;
  arrivalStation: string;
  gate: string;
  seat: string | null;
  hold: { code: string; kind: "synthetic"; reason: string } | null;
  holdFingerprint: string;
  accepted: boolean;
  boarded: boolean;
  couponStatus: "usable" | "unusable" | "unavailable";
  documentRevision: number | null;
  reservationId: string;
  evidenceReferenceIds: string[];
  observedAt: string;
  simulationTime: string;
  assistance: AssistanceFacts;
}

export function gateDomain(deps: GateDomainDependencies): AgentRuntimeDomain {
  const operating = deps.operatingApplication, authority = deps.authority;
  const profile = gateProfile(deps.store, operating, authority);
  // Remember only observed admissions. A later known cut cannot be overwritten
  // by an older SDK read, and True → False → True cannot revive an old witness.
  const admissions = new Map<string, { value: string; nonce: string }>();
  let discarded = randomUUID();
  const admissionKey = (actorId: string, workspaceId: string) => canonical([actorId, workspaceId]);
  function observeAdmission(key: string, value: string) {
    const prior = admissions.get(key);
    if (prior?.value === value) return prior;
    if (!prior && admissions.size >= 1000) { admissions.clear(); discarded = randomUUID(); }
    const next = { value, nonce: randomUUID() }; admissions.set(key, next); return next;
  }
  async function revalidate(actorId: string, workspaceId: string) {
    const key = admissionKey(actorId, workspaceId), before = admissions.get(key), beforeDiscarded = discarded;
    let revision: string | void;
    try { revision = await deps.revalidate(actorId, workspaceId); }
    catch (error) {
      if (error instanceof HttpError && [403, 404, 409, 503].includes(error.status)) observeAdmission(key, "denied:" + error.status + ":" + error.code);
      throw error;
    }
    const value = "ready:" + (revision ?? "compiled"), latest = admissions.get(key);
    if (beforeDiscarded !== discarded || latest !== before && !(before === undefined && latest?.value === value))
      throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Gate admission changed during the original read.");
    observeAdmission(key, value);
  }
  function current(actorId: string, scope: GateScopePayload, effect = false) {
    if (!deps.identity?.namedAccount(actorId)?.enabled) gateDenied();
    return currentGateScope(operating, authority, actorId, scope, effect);
  }
  function assistance(actorId: string, scope: GateScopePayload, input: GateRecipeInput): AssistanceFacts {
    if (!input.requestedRemedies.includes("assignAssistanceOwner")) return { state: "unavailable", reason: "not-requested" };
    try {
      const context = deps.schemaContext(actorId, scope);
      const fieldId = `custom.${scope.tenantId}.passengerLeg.assistance-owner`;
      const field = deps.customerSchemas.delegatedField(context, scope.passengerLeg, fieldId);
      if (!field || !field.writable) return { state: "unavailable", reason: "setup-or-permission-unavailable" };
      const definition = field.definition;
      if (definition.owner !== "local" || definition.localScope !== "tenant" || definition.type.kind !== "reference"
        || definition.type.namespace !== "tenant-staff" || definition.type.targetKinds.length !== 1 || definition.type.targetKinds[0] !== "staffActor"
        || definition.type.cardinality !== "one" || definition.type.lifecycle !== "unavailable-on-missing")
        return { state: "unavailable", reason: "incompatible-setup" };
      const targetActorId = input.assistanceOwnerActorId ?? actorId;
      const targets = deps.customerSchemas.delegatedStaffChoices(context, [targetActorId]).filter(target => deps.identity?.namedAccount(target.id)?.enabled);
      const target = targets.find(target => target.id === targetActorId);
      if (!target) return { state: "unavailable", reason: "staff-target-unavailable" };
      return { state: "available", fieldId, schemaRevision: field.schemaRevision, permissionRevision: field.permissionRevision,
        definitionRevision: definition.definitionRevision, contributionRevision: field.contributionRevision,
        currentValue: field.value.value, target: { id: target.id, tenantId: target.tenantId, namespace: target.namespace, kind: "staffActor" }, targetLabel: target.label };
    } catch (error) {
      if (error instanceof HttpError && [403, 404, 422].includes(error.status)) return { state: "unavailable", reason: "setup-or-permission-unavailable" };
      throw error;
    }
  }
  function inspectSync(context: Omit<AgentRecipeContext, "observation">): GateFacts {
    const scope = gateScope(context.task.scope), { snapshot, passenger, flight } = current(context.task.ownerActorId, scope);
    const person = snapshot.state.passengers.find(item => item.id === passenger.passengerId);
    const coupon = snapshot.state.coupons.find(item => item.id === passenger.couponId && item.segmentId === passenger.segmentId);
    const document = snapshot.state.boardingDocuments.find(item => item.passengerLegId === passenger.id);
    if (!person) gateDenied("The original traveller relationship is unavailable.");
    const holdFingerprint = digest(canonical({ passengerLeg: scope.passengerLeg, flightLeg: scope.flightLeg, originDate: scope.originDate, hold: passenger.hold }));
    return { passengerLegId: passenger.id, passengerLegRevision: passenger.revision, flightLegId: flight.id, flightRevision: flight.revision,
      displayName: `${person.givenName} ${person.familyName}`, displayFlight: flight.displayFlight, originDate: flight.originDate,
      departureStation: flight.departureStation, arrivalStation: flight.arrivalStation, gate: flight.gate, seat: passenger.seat ?? null,
      hold: passenger.hold, holdFingerprint, accepted: passenger.accepted, boarded: passenger.boarded,
      couponStatus: coupon?.status ?? "unavailable", documentRevision: document?.revision ?? null, reservationId: person.reservationId,
      evidenceReferenceIds: [`gate.passenger:${scope.passengerLeg.id}:${passenger.revision}`, "gate.procedure:gate.synthetic-review.v1:1"],
      observedAt: new Date(deps.now()).toISOString(), simulationTime: snapshot.clock.simulationTime,
      assistance: assistance(context.task.ownerActorId, scope, gateRecipeInputSchema.parse(context.task.recipeInput)) };
  }
  function facts(context: AgentRecipeContext): GateFacts { return gateExceptionFactsSchema.parse(context.observation); }
  function holdDependencies(scope: GateScopePayload, observed: GateFacts) {
    return digest(canonical({ scope, passengerLegRevision: observed.passengerLegRevision, holdFingerprint: observed.holdFingerprint, procedureId: "gate.synthetic-review.v1", procedureVersion: 1 }));
  }
  function assistanceDependencies(scope: GateScopePayload, observed: GateFacts) { return digest(canonical({ scope, assistance: observed.assistance })); }
  function attribution(context: AgentToolContext): AgentExecutionAttribution {
    return agentExecutionAttributionSchema.parse({ ...context.execution, proposalRevision: context.proposal.revision });
  }
  function validReview(context: AgentRecipeContext, reviewId: string, observed: GateFacts) {
    const scope = gateScope(context.task.scope), review = context.task.reviews.find(item => item.id === reviewId);
    if (!review || review.reviewTypeId !== "gate.synthetic-hold-review" || review.reviewVersion !== 1
      || review.reviewerActorId !== context.task.ownerActorId || review.generation !== context.task.generation || review.state !== "active"
      || Date.parse(review.expiresAt) <= deps.now() || review.dependenciesDigest !== holdDependencies(scope, observed))
      conflict("Record a fresh current staff review before clearing this hold.");
    const parsed = gateReviewPayloadSchema.parse(review.payload);
    if (parsed.decision !== "cleared" || parsed.passengerLegRevision !== observed.passengerLegRevision || parsed.holdFingerprint !== observed.holdFingerprint)
      conflict("Only a cleared review of the exact current hold permits this proposal.");
    return { review, payload: parsed };
  }
  function validateNativeReceipt(receipt: AgentTypedValue, action: AgentTaskAction, scopeInput: AgentTaskScope) {
    if (receipt.typeId !== "gate.hold-receipt" || receipt.version !== 1) originalMismatch("The original receipt type differs.");
    const scope = gateScope(scopeInput), native = receiptSchema.parse(receipt.payload.receipt);
    const input = gateHoldProposalInputSchema.parse(action.intent.payload);
    if (native.runId !== scope.synthetic.runId || native.operationId !== action.operationId || native.command !== "resolveHold"
      || canonical(native.agentExecution) !== canonical(action.execution) || input.passengerLegId !== scope.passengerLegId || input.flightLegId !== scope.flightLegId)
      originalMismatch("The original hold receipt does not match its admitted action.");
    const audit = native.changes.updates.find(item => item.collection === "audit" && item.entity.operationId === action.operationId)?.entity;
    if (!audit || !("actorKind" in audit) || audit.actorKind !== "agent" || audit.actorId !== action.execution.agentActorId
      || "workstationId" in audit && audit.workstationId !== undefined) originalMismatch("The original hold actor attribution differs.");
    if (native.outcome.status === "committed") {
      const passenger = native.changes.updates.find(item => item.collection === "passengerLegs" && item.entity.id === scope.passengerLegId)?.entity;
      if (!passenger || !("hold" in passenger) || passenger.hold !== null || passenger.revision !== input.passengerLegRevision + 1)
        originalMismatch("The original hold receipt has no exact cleared passenger change.");
    }
  }
  const holdTool: AgentRecipe["tools"][number] = {
    id: "gate.resolveSyntheticHold", version: 1, effect: "gate.resolveSyntheticHold", permission: "ai.core.gate.resolveSyntheticHold",
    parseInput(value) { return payload(gateHoldProposalInputSchema.parse(value)); },
    async prepare(context) {
      const scope = gateScope(context.task.scope), input = gateHoldProposalInputSchema.parse(context.proposal.input);
      await operating.prepareDelegated(scope.synthetic.runId, async () => { await awaitAgentWork(Promise.resolve(deps.beforeEffect?.("gate.resolveSyntheticHold", context.task.taskId)), context.signal); });
      return { commit: () => {
        const observed = inspectSync(context);
        const cleared = validReview(context, input.reviewId, observed);
        if (!observed.hold || input.passengerLegId !== scope.passengerLegId || input.flightLegId !== scope.flightLegId
          || input.passengerLegRevision !== observed.passengerLegRevision || input.holdFingerprint !== observed.holdFingerprint
          || canonical(input.capturedHold) !== canonical(observed.hold) || input.reason !== cleared.payload.note
          || context.proposal.reviewId !== cleared.review.id || context.execution.reviewId !== cleared.review.id) conflict("The exact reviewed hold proposal changed.");
        const execution = attribution(context);
        const native = operating.commitDelegatedHold(context.task.ownerActorId, scope.workspaceId, scope.synthetic.runId, {
          schemaVersion: 1, operationId: context.proposal.operationId, command: "resolveHold",
          expected: { passengerLegRevision: input.passengerLegRevision }, payload: { passengerLegId: scope.passengerLegId, reason: input.reason },
          executionContext: { kind: "agent", taskId: context.task.taskId, actionId: context.execution.actionId, flightLegId: scope.flightLegId,
            capturedHold: input.capturedHold, procedureId: input.procedureId, procedureVersion: 1, attribution: execution },
        }, context.finalWitness);
        if (native.outcome.status !== "committed") throw new HttpError(409, "GATE_OPERATION_REJECTED", native.outcome.message, { effectStage: "pre-effect", outcomeCode: native.outcome.code });
        return typed("gate.hold-receipt", { receipt: native });
      } };
    },
    recover(action, scopeInput) {
      const scope = gateScope(scopeInput), original = operating.delegatedOriginal(scope.synthetic.runId, action.execution.agentActorId, action.operationId);
      if (!original) return undefined;
      if (canonical(original.envelope.executionContext.attribution) !== canonical(action.execution)) originalMismatch("The saved hold original authority differs.");
      const receipt = typed("gate.hold-receipt", { receipt: original.receipt });
      validateNativeReceipt(receipt, action, scopeInput); return receipt;
    },
    validateReceipt(value, context) { validateNativeReceipt(value, context.action, context.scope); },
  };
  const assistanceTool: AgentRecipe["tools"][number] = {
    id: "gate.assignAssistanceOwner", version: 1, effect: "gate.assignAssistanceOwner", permission: "ai.tasks.delegate",
    parseInput(value) { return payload(gateAssistanceProposalInputSchema.parse(value)); },
    async prepare(context) {
      const scope = gateScope(context.task.scope), input = gateAssistanceProposalInputSchema.parse(context.proposal.input);
      await operating.prepareDelegated(scope.synthetic.runId, async () => { await awaitAgentWork(Promise.resolve(deps.beforeEffect?.("gate.assignAssistanceOwner", context.task.taskId)), context.signal); });
      return { commit: () => {
        current(context.task.ownerActorId, scope, true);
        const observed = inspectSync(context), available = observed.assistance;
        if (available.state !== "available" || context.proposal.dependenciesDigest !== assistanceDependencies(scope, observed)
          || input.permissionRevision !== available.permissionRevision) conflict("The approved local assistance facts changed.");
        const request = localEditRequestSchema.parse({ ...input.request, operationId: context.proposal.operationId });
        if (canonical(request.entity) !== canonical(scope.passengerLeg) || request.changes.length !== 1 || request.changes[0]?.fieldId !== available.fieldId
          || request.changes[0].op !== "set" || canonical(request.changes[0].value) !== canonical({ state: "known", value: { type: "reference", value: available.target } }))
          conflict("The assistance proposal differs from its exact registered field and staff target.");
        const receipt = deps.customerSchemas.editDelegated(deps.schemaContext(context.task.ownerActorId, scope), request, attribution(context), () => context.finalWitness());
        return typed("gate.assistance-receipt", { receipt });
      } };
    },
    recover(action, scopeInput) {
      const scope = gateScope(scopeInput), row = deps.store.get<{ envelope: string; receipt: string }>(
        "SELECT envelope,receipt FROM customer_edit_receipts WHERE tenant_id=? AND actor_id=? AND operation_id=? AND installation_id=? AND environment=?",
        scope.tenantId, action.execution.agentActorId, action.operationId, scope.installation.id, scope.installation.environment);
      if (!row) return undefined;
      const original = originalLocalEditResultSchema.parse({ actorId: action.execution.agentActorId, request: JSON.parse(row.envelope), receipt: JSON.parse(row.receipt) });
      const receipt = typed("gate.assistance-receipt", { receipt: original.receipt });
      assistanceTool.validateReceipt(receipt, { action, scope: scopeInput }); return receipt;
    },
    validateReceipt(value, context) {
      if (value.typeId !== "gate.assistance-receipt" || value.version !== 1) originalMismatch("The original assistance receipt type differs.");
      const scope = gateScope(context.scope), receipt = localEditReceiptSchema.parse(value.payload.receipt);
      const input = gateAssistanceProposalInputSchema.parse(context.action.intent.payload);
      originalLocalEditResultSchema.parse({ actorId: context.action.execution.agentActorId,
        request: { ...input.request, operationId: context.action.operationId }, receipt });
      if (canonical(receipt.agentExecution) !== canonical(context.action.execution) || canonical(receipt.entity) !== canonical(scope.passengerLeg)
        || receipt.scope.installationId !== scope.installation.id || receipt.scope.environment !== scope.installation.environment
        || receipt.scope.runId !== scope.synthetic.runId) originalMismatch("The original assistance attribution or installation differs.");
    },
  };
  function blocked(context: AgentRecipeContext, remedy: "resolveSyntheticHold" | "assignAssistanceOwner", reason: string): AgentRecipeNext {
    return { kind: "input", inputTypeId: "gate.remedy-disposition", inputVersion: 1, label: reason,
      payload: { remedy, choices: ["withdraw", "accept-handoff"] }, dependenciesDigest: digest(canonical({ remedy, reason, generation: context.task.generation })) };
  }
  function completion(context: AgentRecipeContext, partial = false): AgentRecipeNext {
    const observed = facts(context), scope = gateScope(context.task.scope), input = gateRecipeInputSchema.parse(context.task.recipeInput);
    const holdAction = context.task.actions.find(action => action.toolId === holdTool.id && action.state === "committed");
    const assistanceAction = context.task.actions.find(action => action.toolId === assistanceTool.id && action.state === "committed");
    const criteria = [
      { id: "gate.exception-classified", status: "satisfied" as const, reason: observed.hold ? "The current synthetic hold is identified." : "The current passenger has no blocking synthetic hold." },
      { id: "gate.hold-disposition", status: (observed.hold ? "handed_off" : "satisfied") as "satisfied" | "handed_off", reason: observed.hold ? "The current hold needs native staff work; original confirmed effects remain recorded." : holdAction ? "The agent's original receipt and readback confirm hold clearance." : "There is no remaining synthetic hold." },
      { id: "gate.assistance-disposition", status: (assistanceAction ? "satisfied" : input.requestedRemedies.includes("assignAssistanceOwner") ? "handed_off" : "not_applicable") as "satisfied" | "handed_off" | "not_applicable", reason: assistanceAction ? "The exact local assignment receipt is confirmed. Physical assistance is not established." : "Local assignment was not performed; human coordination remains available." },
      { id: "gate.original-outcome", status: "not_applicable" as const, reason: "No human original is attached to this recipe input." },
      { id: "gate.native-handoff", status: "handed_off" as const, reason: observed.accepted ? "Boarding remains a native staff action." : "Native check-in and output remain required." },
    ];
    return { kind: "complete", status: partial ? "partial" : "completed", disposition: context.task.mode === "resolve" && !partial && !observed.hold ? "resolved" : "needs_human",
      summary: partial ? "Confirmed local work is retained. Unresolved work needs staff." : holdAction ? "Local work complete. Check-in and boarding remain native staff work." : "Exception investigated. The exact native next step is available.", criteria,
      artifacts: [{ artifactTypeId: "gate.exception-facts", artifactVersion: 1, payload: payload(observed) },
        { artifactTypeId: "gate.native-handoff", artifactVersion: 1, payload: payload({ workspaceId: scope.workspaceId, runId: scope.synthetic.runId,
          flightLegId: scope.flightLegId, passengerLegId: scope.passengerLegId, reservationId: observed.reservationId,
          destination: observed.accepted ? "gate" : "passenger-desk", nextStep: observed.accepted ? "boarding" : "check-in", requiresNativeStaff: true }) }] };
  }
  const recipe: AgentRecipe = {
    id: "gate.single-exception.v1", version: 1, scopeTypeId: "gate.single-exception", scopeVersion: 1, readPermission: "ai.core.gate.read",
    inputSchema: gateRecipeInputSchema, controlInputSchema: gateRecipeInputSchema, tools: [holdTool, assistanceTool],
    validateInput(value, mode, allowedEffects) {
      const input = gateRecipeInputSchema.parse(value);
      if (mode === "investigate" && (input.requestedRemedies.length || allowedEffects.length)
        || mode === "resolve" && !input.requestedRemedies.length) throw new HttpError(400, "GATE_RECIPE_INVALID", "Choose explicit remedies for resolution or an empty investigation.");
      const required = input.requestedRemedies.map(remedy => `gate.${remedy}`);
      if (required.length !== allowedEffects.length || required.some(effect => !allowedEffects.includes(effect)))
        throw new HttpError(400, "GATE_RECIPE_INVALID", "The mandate must exactly match the selected Gate remedies.");
      if (input.acceptedBlockers?.some(remedy => !input.requestedRemedies.includes(remedy))) throw new HttpError(400, "GATE_RECIPE_INVALID", "Only a requested remedy can have an accepted blocker.");
    },
    async inspect(context) { return payload(inspectSync(context)); },
    mandateForInput(value) { const input = gateRecipeInputSchema.parse(value); return { mode: input.requestedRemedies.length ? "resolve" : "investigate", allowedEffects: input.requestedRemedies.map(remedy => `gate.${remedy}`) }; },
    retainOriginalRead(scope) { return !!operating.environments.bindingForRun(gateScope(scope).synthetic.runId); },
    originalPublicationFingerprint(task) {
      const scope = gateScope(task.scope), admission = admissions.get(admissionKey(task.ownerActorId, scope.workspaceId));
      if (!admission || !admission.value.startsWith("ready:")) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Read a current Gate original before publication.");
      return digest(canonical({ discarded, admission }));
    },
    async revalidateOriginal(context, actionId) {
      const scope = gateScope(context.task.scope);
      await revalidate(context.task.ownerActorId, scope.workspaceId);
      if (!deps.identity?.namedAccount(context.task.ownerActorId)?.enabled) gateDenied();
      currentGateScope(operating, authority, context.task.ownerActorId, scope, false, true);
      const action = context.task.actions.find(item => item.id === actionId);
      if (action?.toolId === assistanceTool.id) {
        const original = deps.customerSchemas.delegatedOriginal(deps.schemaContext(context.task.ownerActorId, scope), action.execution.agentActorId, action.operationId);
        if (action.state === "committed" && !original) originalMismatch("The exact delegated field original is unavailable.");
      }
    },
    async revalidate(context) {
      const scope = gateScope(context.task.scope); await revalidate(context.task.ownerActorId, scope.workspaceId);
      // Retained task views use current read authority. Native effect preparation and
      // delegated commit admission separately require an active exact execution.
      current(context.task.ownerActorId, scope, context.task.mode === "resolve" && !operating.environments.bindingForRun(scope.synthetic.runId));
    },
    next(context) {
      const observed = facts(context), scope = gateScope(context.task.scope), input = gateRecipeInputSchema.parse(context.task.recipeInput);
      if (context.task.mode === "investigate") return completion(context);
      let partial = false;
      for (const remedy of input.requestedRemedies) {
        const toolId = `gate.${remedy}`, committed = context.task.actions.find(action => action.toolId === toolId && action.state === "committed");
        if (committed) {
          if (!committed.receipt) conflict("A committed action needs its exact original receipt.");
          const tool = remedy === "resolveSyntheticHold" ? holdTool : assistanceTool;
          tool.validateReceipt(committed.receipt, { action: committed, scope: context.task.scope });
          if (remedy === "resolveSyntheticHold" && observed.hold) partial = true;
          if (remedy === "assignAssistanceOwner") {
            const original = gateAssistanceProposalInputSchema.parse(committed.intent.payload);
            const expected = original.request.changes[0];
            if (observed.assistance.state !== "available" || expected?.op !== "set" || canonical(observed.assistance.currentValue) !== canonical(expected.value)) partial = true;
          }
          continue;
        }
        if (input.acceptedBlockers?.includes(remedy)) { partial = true; continue; }
        if (context.task.proposals.some(proposal => proposal.toolId === toolId && proposal.state === "rejected")) return blocked(context, remedy, "This remedy was declined. Choose a native handoff or withdraw it.");
        if (remedy === "resolveSyntheticHold") {
          if (!observed.hold) continue;
          const dependenciesDigest = holdDependencies(scope, observed);
          const review = [...context.task.reviews].reverse().find(review => review.reviewTypeId === "gate.synthetic-hold-review" && review.generation === context.task.generation && review.state === "active"
            && Date.parse(review.expiresAt) > deps.now() && review.dependenciesDigest === dependenciesDigest);
          if (!review) return { kind: "review", reviewTypeId: "gate.synthetic-hold-review", reviewVersion: 1, label: "Record staff review of this synthetic hold",
            payload: payload({ passengerLegRevision: observed.passengerLegRevision, holdFingerprint: observed.holdFingerprint,
              procedureId: "gate.synthetic-review.v1", procedureVersion: 1, evidenceReferenceIds: observed.evidenceReferenceIds,
              hold: observed.hold, displayName: observed.displayName, displayFlight: observed.displayFlight }), dependenciesDigest };
          const cleared = gateReviewPayloadSchema.parse(review.payload);
          if (cleared.decision === "not-cleared") return blocked(context, remedy, "Staff review did not clear this hold. Choose a native handoff or withdraw it.");
          return { kind: "proposal", toolId, toolVersion: 1, reviewId: review.id, dependenciesDigest,
            input: payload({ passengerLegId: scope.passengerLegId, flightLegId: scope.flightLegId, passengerLegRevision: observed.passengerLegRevision,
              capturedHold: observed.hold, holdFingerprint: observed.holdFingerprint, reviewId: review.id, reason: cleared.note,
              procedureId: "gate.synthetic-review.v1", procedureVersion: 1 }),
            presentation: typed("gate.hold-proposal", { displayName: observed.displayName, displayFlight: observed.displayFlight, before: observed.hold, after: null,
              passengerLegRevision: observed.passengerLegRevision, reviewId: review.id, note: cleared.note, accepted: observed.accepted, boarded: observed.boarded }) };
        }
        const available = observed.assistance;
        if (available.state !== "available") return blocked(context, remedy, "The selected assistance setup or staff target is unavailable. Choose a native handoff or withdraw it.");
        const value = { state: "known", value: { type: "reference", value: available.target } };
        if (canonical(available.currentValue) === canonical(value)) continue;
        const request = { entity: scope.passengerLeg, scope: { tenantId: scope.tenantId, installationId: scope.installation.id, environment: scope.installation.environment,
          runId: scope.synthetic.runId, resetGeneration: scope.synthetic.resetGeneration }, schemaRevision: available.schemaRevision,
          expectedContributionRevision: available.contributionRevision, changes: [{ fieldId: available.fieldId, definitionRevision: available.definitionRevision, op: "set", value }] };
        return { kind: "proposal", toolId, toolVersion: 1, dependenciesDigest: assistanceDependencies(scope, observed),
          input: payload({ request, permissionRevision: available.permissionRevision }),
          presentation: typed("gate.assistance-proposal", { fieldId: available.fieldId, before: available.currentValue, after: value,
            targetLabel: available.targetLabel, schemaRevision: available.schemaRevision, definitionRevision: available.definitionRevision,
            contributionRevision: available.contributionRevision, meaning: "Local coordination assignment. Physical assistance is not established." }) };
      }
      return completion(context, partial);
    },
    review(context, request, value) {
      if (request.reviewTypeId !== "gate.synthetic-hold-review" || request.reviewVersion !== 1) conflict("Use the current registered Gate review.");
      const observed = inspectSync(context), scope = gateScope(context.task.scope), review = gateReviewPayloadSchema.parse(value);
      if (!observed.hold || request.dependenciesDigest !== holdDependencies(scope, observed) || review.passengerLegRevision !== observed.passengerLegRevision
        || review.holdFingerprint !== observed.holdFingerprint || canonical(review.evidenceReferenceIds) !== canonical(observed.evidenceReferenceIds))
        conflict("The synthetic review evidence changed. Review current facts.");
      current(context.task.ownerActorId, scope, true); return payload(review);
    },
    input(context, request, value) {
      if (request.inputTypeId !== "gate.remedy-disposition" || request.inputVersion !== 1) conflict("Use the registered remedy disposition.");
      const answer = gateRemedyDispositionSchema.parse(value), input = gateRecipeInputSchema.parse(context.task.recipeInput);
      if (answer.remedy !== request.payload.remedy || !input.requestedRemedies.includes(answer.remedy)) conflict("This remedy choice belongs to another pending input.");
      return payload(answer.decision === "withdraw" ? { ...input, requestedRemedies: input.requestedRemedies.filter(remedy => remedy !== answer.remedy),
        acceptedBlockers: input.acceptedBlockers?.filter(remedy => remedy !== answer.remedy) }
        : { ...input, acceptedBlockers: [...new Set([...(input.acceptedBlockers ?? []), answer.remedy])] });
    },
  };
  return { profile, recipes: [recipe],
    async resolveScope(credential, input) {
      if (credential.reference.realm !== "product") gateDenied("Named employee sign-in is required for Gate AI.");
      const selection = gateScopeSelectionSchema.parse(input), actorId = credential.current().actor_id;
      await revalidate(actorId, selection.workspaceId);
      operating.membership(credential, selection.runId);
      if (authority.metadata(selection.runId).status !== "active") throw new HttpError(409, "RUN_REPLACED", "Select a current execution before delegating a new task.");
      const admitted = operating.delegatedAccess(actorId, selection.workspaceId, selection.runId);
      const snapshot = authority.snapshot(selection.runId), flight = snapshot.state.flights.find(item => item.id === selection.flightLegId);
      const passenger = snapshot.state.passengerLegs.find(item => item.id === selection.passengerLegId && item.flightLegId === selection.flightLegId);
      if (!flight || !passenger) gateDenied("Select an identified passenger on the exact dated departure.");
      const tenantId = admitted.access.tenantId, namespace = `synthetic:${selection.runId}`;
      return { scopeTypeId: "gate.single-exception", scopeVersion: 1, payload: payload({ tenantId, workspaceId: selection.workspaceId,
        installation: { id: `${tenantId}:synthetic:simulator`, environment: "synthetic", namespace }, synthetic: { runId: selection.runId, resetGeneration: 0 },
        sourceGeneration: admitted.sourceGeneration, flightLegId: flight.id, passengerLegId: passenger.id, originDate: flight.originDate,
        flightLeg: { tenantId, namespace, kind: "flightLeg", id: sourceIdentity(tenantId, namespace, "flightLeg", flight.id) },
        passengerLeg: { tenantId, namespace, kind: "passengerLeg", id: sourceIdentity(tenantId, namespace, "passengerLeg", passenger.id) } }) };
    } };
}
