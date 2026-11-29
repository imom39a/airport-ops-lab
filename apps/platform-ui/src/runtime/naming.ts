import { namingRequestSchema, type ClientAssociation, type NamingMutationReceipt, type NamingRegistry, type NamingRequest, type CurrentNaming } from "@airline/contracts";
import { RequestError, StaleContextError, type ContextLease, type NamingCapture, type OperationalTransport } from "@airline/operational-client";
import { namingApi, namingRoute } from "./naming-api";
import { namingCredentialDigest, type OriginalNamingOperation } from "./naming-original";
import type { OriginalOperations } from "./originals";

export interface NamingDrafts {
  revision: number;
  portableLabel: string;
  selectedProfileId: string | null;
  station: string;
  profile: { profileId: string; label: string; positionId: string; revision: number } | null;
  selectedPositionId: string | null;
  fixedLabel: string;
  terminalLabel: string;
  terminalAlias: string;
  locationLabel: string;
  locationAlias: string;
  locationKind: "gate" | "lobby";
  position: string;
}
const initialDrafts = (): NamingDrafts => ({ revision: 0, portableLabel: "", selectedProfileId: null, station: "", profile: null, selectedPositionId: null,
  fixedLabel: "", terminalLabel: "4", terminalAlias: "T04", locationLabel: "B12", locationAlias: "B12XX", locationKind: "gate", position: "1" });
export interface NamingFrame {
  registry: NamingRegistry | null;
  current: CurrentNaming | null;
  drafts: NamingDrafts;
  loading: boolean;
  busy: boolean;
  error: string | null;
  message: string | null;
  original: OriginalNamingOperation | null;
  /** The browser remembers a desk reference this workspace no longer holds. Writes fail until it is reset. */
  staleReference: boolean;
}
/** The service names a browser reference that this workspace does not hold. */
export const staleBrowserReference = (failure: unknown) => failure instanceof RequestError && failure.status === 403 && typeof failure.response === "object" && failure.response !== null && (failure.response as { error?: { code?: unknown } }).error?.code === "NAMING_BROWSER_REFERENCE_UNKNOWN";
export interface NamingControllerOptions {
  realm: "named" | "demo";
  actorId: string;
  tenantId: string;
  workspaceId: string;
  transport: OperationalTransport;
  capture: () => ContextLease;
  originals: OriginalOperations;
  refreshAccess?: () => Promise<void>;
}
const confirmations: Record<NamingRequest["action"], string> = {
  "position.create": "Service position registered.", "position.retire": "Service position retired.",
  "profile.create.fixed": "Fixed profile registered.", "profile.create.portable": "Portable profile registered.",
  "profile.update": "Client profile saved.", "profile.retire": "Client profile retired.",
  "association.save": "Client profile associated.", "association.forget": "Browser association forgotten.",
};
const changedEvent = "airline-native-naming-changed";

/** Bounded naming view/intent owner. Leases and credentials come from the shell. */
export class NamingController {
  private state: NamingFrame = { registry: null, current: null, drafts: initialDrafts(), loading: false, busy: false, error: null, message: null, original: null, staleReference: false };
  private listeners = new Set<() => void>();
  private readSequence = 0;
  private currentSequence = 0;
  private closed = false;
  private registryEnabled = true;
  private submittedIntent: { operationId: string; revision: number } | null = null;
  private readonly api;
  private readonly changeKey;
  private readonly unlistenOriginals;
  constructor(private readonly options: NamingControllerOptions) {
    this.api = namingApi(options.transport, options.workspaceId);
    this.changeKey = `airline-native-naming-change-v1:${options.realm}:${options.actorId}:${options.workspaceId}`;
    this.unlistenOriginals = options.originals.subscribe(() => this.installOriginal());
    this.installOriginal();
    if (typeof window !== "undefined") { window.addEventListener("storage", this.changed); window.addEventListener(changedEvent, this.changed); }
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<NamingFrame>) { if (this.closed) return; this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  private installOriginal() { this.publish({ original: this.options.originals.namingSnapshot().find(record => record.workspaceId === this.options.workspaceId && record.state !== "terminal") ?? null }); }
  private current(context: ContextLease) { return !this.closed && context.isCurrent() && context.context.realm === this.options.realm && context.context.actorId === this.options.actorId && context.context.workspaceId === this.options.workspaceId; }
  private lease() { const context = this.options.capture(); if (!this.current(context)) throw new StaleContextError(); return context; }
  updateDraft(patch: Partial<Omit<NamingDrafts, "revision">>) { this.publish({ drafts: { ...this.state.drafts, ...patch, revision: this.state.drafts.revision + 1 } }); }
  selectProfile(profileId: string) { this.updateDraft({ selectedProfileId: profileId, profile: null }); }
  discardProfileDraft() { this.updateDraft({ profile: null }); }
  private changed = (event: Event) => {
    if (event.type === "storage" ? (event as StorageEvent).key !== this.changeKey : (event as CustomEvent<string>).detail !== this.changeKey) return;
    let context: ContextLease;
    try { context = this.lease(); } catch { return; }
    void (this.registryEnabled && context.context.moduleId === "client-naming" ? this.refresh() : this.refreshCurrent()).catch(() => {});
  };
  private publishChange() {
    if (typeof window === "undefined") return;
    try { window.localStorage.setItem(this.changeKey, crypto.randomUUID()); } catch { /* Notifications are hints; current reads retain authority. */ }
    window.dispatchEvent(new CustomEvent(changedEvent, { detail: this.changeKey }));
  }
  private fail(failure: unknown, confirmed = false) {
    if (failure instanceof StaleContextError || this.closed) return;
    // A reference left by another database is recoverable desk setup, not withdrawn access.
    if (staleBrowserReference(failure)) { ++this.currentSequence; this.publish({ current: null, staleReference: true }); return; }
    const withdrawn = failure instanceof RequestError && [401, 403, 404, 409, 410].includes(failure.status);
    if (withdrawn) { ++this.readSequence; ++this.currentSequence; this.publish({ registry: null, current: null, drafts: initialDrafts() }); void this.options.refreshAccess?.(); }
    const message = failure instanceof Error ? failure.message : "Client naming could not be refreshed.";
    this.publish({ error: confirmed ? `Change confirmed. Refresh client context to load the saved result. ${message}` : message });
  }
  async refreshCurrent(): Promise<CurrentNaming | null> {
    const context = this.lease(), sequence = ++this.currentSequence;
    try {
      const current = await this.api.current(context);
      if (!this.current(context) || sequence !== this.currentSequence) return null;
      this.publish({ current, staleReference: false }); return current;
    } catch (failure) { if (this.current(context) && sequence === this.currentSequence) this.fail(failure); throw failure; }
  }
  /** Sets this desk up again after the workspace lost its browser reference. A current reference stays unchanged. */
  async resetReference() {
    if (this.state.busy) return;
    const context = this.lease();
    this.publish({ busy: true, error: null });
    try {
      await this.api.resetReference(context);
      if (this.current(context)) { this.publish({ staleReference: false }); this.publishChange(); }
    } catch (failure) {
      // A refusal means the reference is current after all. The read below settles the state.
      if (this.current(context) && !(failure instanceof RequestError && failure.status === 409)) this.publish({ error: failure instanceof Error ? failure.message : "The desk could not be set up again. Try again." });
    } finally { if (this.current(context)) this.publish({ busy: false }); }
    if (this.current(context)) await this.refreshCurrent().catch(() => {});
  }
  async capture(): Promise<NamingCapture | null> {
    const context = this.lease(), sequence = ++this.currentSequence;
    let current: CurrentNaming;
    try { current = await this.api.current(context); }
    catch (failure) { if (this.current(context)) this.fail(failure); throw failure; }
    if (!this.current(context)) throw new StaleContextError();
    if (sequence === this.currentSequence) this.publish({ current });
    if (current.state === "unavailable") throw Error("Client association unavailable. Refresh or explicitly forget this browser association before new work.");
    return current.state === "named" ? { associationId: current.association.associationId, captureReference: current.association.captureReference } : null;
  }
  async refresh(confirmed = false) {
    if (!this.registryEnabled) return;
    const context = this.lease(), sequence = ++this.readSequence, currentSequence = ++this.currentSequence;
    this.publish({ loading: true });
    try {
      const [registry, current] = await Promise.all([this.api.registry(context), this.api.current(context)]);
      if (!this.current(context) || sequence !== this.readSequence || !this.registryEnabled) return;
      const drafts = this.state.drafts;
      const observed = currentSequence === this.currentSequence ? current : this.state.current;
      // Only an initial association supplies selection. An unavailable exact target
      // never silently chooses the first remaining profile or position.
      this.publish({ registry, ...(currentSequence === this.currentSequence ? { current } : {}), error: null, drafts: observed?.state === "named" && drafts.selectedProfileId === null ? { ...drafts, selectedProfileId: observed.association.profile.id, station: drafts.station || observed.association.station } : drafts });
    } catch (failure) { if (this.current(context) && sequence === this.readSequence) this.fail(failure, confirmed); }
    finally { if (this.current(context) && sequence === this.readSequence) this.publish({ loading: false }); }
  }
  async mutate(raw: NamingRequest): Promise<NamingMutationReceipt | null> {
    if (this.state.busy || this.state.original || !this.registryEnabled) return null;
    const context = this.lease(), request = structuredClone(namingRequestSchema.parse(raw)), intent = this.state.drafts.revision;
    const changesBinding = request.action === "association.save" || request.action === "association.forget";
    const browserReferenceId = changesBinding ? this.state.current?.reference.browserReferenceId ?? null : null;
    if (!context.context.credentialReference || changesBinding && !browserReferenceId) throw Error("Refresh current client context before a naming change.");
    this.publish({ busy: true, error: null, message: null });
    let original: OriginalNamingOperation | undefined;
    try {
      const credentialDigest = await namingCredentialDigest(context.context.credentialReference);
      if (!this.current(context)) throw new StaleContextError();
      original = this.options.originals.retainNaming({ kind: "naming-request", realm: this.options.realm, actorId: this.options.actorId, tenantId: this.options.tenantId, workspaceId: this.options.workspaceId, credentialDigest, request, browserReferenceId });
      this.submittedIntent = { operationId: request.input.operationId, revision: intent };
      const receipt = await this.api.mutation(context, namingRoute(request), request.input);
      this.options.originals.settleNaming(original, receipt, context);
      if (this.current(context)) this.complete(receipt, intent);
      return receipt;
    } catch (failure) {
      const rejected = original && this.current(context) && this.options.originals.rejectNaming(original, failure, context);
      if (original && !rejected) this.options.originals.noteNamingUncertain(original);
      if (!rejected && this.current(context) && failure instanceof RequestError && [401, 403, 404, 409, 410].includes(failure.status)) void this.options.refreshAccess?.();
      if (this.current(context)) this.publish({ error: rejected && failure instanceof Error ? failure.message : original ? failure instanceof RequestError ? `${failure.message} Naming result not confirmed. Recover the original naming request.` : "Naming result not confirmed. Recover the original naming request before another change." : failure instanceof Error ? failure.message : "The original could not be retained." });
      return null;
    } finally { if (this.current(context)) this.publish({ busy: false }); }
  }
  private complete(receipt: NamingMutationReceipt, intent: number) {
    const value = receipt.value;
    if (this.state.drafts.revision === intent) {
      if (receipt.action.startsWith("profile.create.") && "kind" in value) this.updateDraft({ selectedProfileId: value.id, profile: null });
      if (receipt.action === "position.create" && "terminalAlias" in value) this.updateDraft({ selectedPositionId: value.id });
      if (receipt.action === "profile.update" && "kind" in value && this.state.drafts.profile?.profileId === value.id) this.updateDraft({ profile: { ...this.state.drafts.profile, revision: value.revision } });
    }
    this.publish({ message: confirmations[receipt.action], error: null });
    if (this.submittedIntent?.operationId === receipt.operationId) this.submittedIntent = null;
    this.publishChange(); void this.refresh(true);
  }
  async recover() {
    const original = this.state.original;
    if (!original || this.state.busy) return;
    const context = this.lease(), intent = this.submittedIntent?.operationId === original.request.input.operationId ? this.submittedIntent.revision : 0;
    this.publish({ busy: true, error: null });
    try { const receipt = await this.options.originals.resolveNaming(original); if (receipt && this.current(context)) this.complete(receipt, intent); }
    catch (failure) { if (this.current(context)) this.publish({ error: failure instanceof Error ? failure.message : "The original result is still not confirmed." }); }
    finally { if (this.current(context)) this.publish({ busy: false }); }
  }
  async retryOriginal() {
    const original = this.state.original;
    if (!original || this.state.busy) return;
    const context = this.lease(), intent = this.submittedIntent?.operationId === original.request.input.operationId ? this.submittedIntent.revision : 0;
    this.publish({ busy: true, error: null });
    try { const receipt = await this.options.originals.replayNaming(original, context); if (this.current(context)) this.complete(receipt, intent); }
    catch (failure) { if (this.current(context)) this.publish({ error: failure instanceof Error ? failure.message : "The original result is still not confirmed." }); }
    finally { if (this.current(context)) this.publish({ busy: false }); }
  }
  association(): ClientAssociation | null { return this.state.current?.state === "named" ? this.state.current.association : null; }
  setRegistryEnabled(enabled: boolean) {
    if (enabled === this.registryEnabled) return;
    this.registryEnabled = enabled;
    if (!enabled) { ++this.readSequence; this.publish({ registry: null, drafts: initialDrafts(), loading: false, busy: false, message: null, error: null }); }
  }
  dispose() {
    if (this.closed) return;
    this.closed = true; ++this.readSequence; ++this.currentSequence; this.unlistenOriginals();
    this.submittedIntent = null;
    if (typeof window !== "undefined") { window.removeEventListener("storage", this.changed); window.removeEventListener(changedEvent, this.changed); }
    this.state = { registry: null, current: null, drafts: initialDrafts(), loading: false, busy: false, error: null, message: null, original: null, staleReference: false };
    for (const listener of this.listeners) listener(); this.listeners.clear();
  }
}
