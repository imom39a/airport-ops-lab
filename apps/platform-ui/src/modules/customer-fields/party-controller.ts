import { partyRequestSchema, type CustomerProjection, type PartyActionContext, type PartyRequest } from "@airline/contracts";
import { createPartyClient, StaleContextError, type ContextLease, type NamingCapture, type OperationalTransport } from "@airline/operational-client";
import type { OriginalPartyOperation, PartyOriginalOperationsController } from "../../runtime";
import type { OperationalFieldsController } from "./fields-controller";

export interface PassengerPartyState { selected: string[]; busy: boolean; problem: string; context: PartyActionContext | null }
type Row = CustomerProjection["records"][number];
export const partyReadinessLabel = (row: Row, action: PartyRequest["action"]) => {
  const readiness = row.actions?.find(value => value.action === action);
  return readiness?.available ? "Ready" : readiness?.code === "ALREADY_ACCEPTED" || readiness?.code === "ALREADY_BOARDED" ? "Completed" : readiness?.code?.replaceAll("_", " ") ?? "Unavailable";
};
/** Selected current passenger facts prepare new work; the shared Original owner keeps submitted intent. */
export class PassengerPartyController {
  private state: PassengerPartyState = { selected: [], busy: false, problem: "", context: null };
  private listeners = new Set<() => void>();
  private readonly api: ReturnType<typeof createPartyClient>;
  private readonly unlistenFields: () => void;
  private readonly unlistenOriginals: () => void;
  private contextKey = "";
  private closed = false;
  private readonly lifetime = new AbortController();
  constructor(private readonly options: { fields: OperationalFieldsController; workspaceId: string; tenantId: string; actorId: string; transport: OperationalTransport; originals: PartyOriginalOperationsController; captureNaming: () => Promise<NamingCapture | null> }) {
    this.api = createPartyClient(options.transport, options.workspaceId);
    this.unlistenFields = options.fields.subscribe(this.synchronize);
    this.unlistenOriginals = options.originals.subscribe(() => this.publish({}));
    this.synchronize();
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private notify = () => { if (!this.closed) for (const listener of this.listeners) listener(); };
  private publish(patch: Partial<PassengerPartyState>) { if (this.closed) return; this.state = { ...this.state, ...patch }; this.notify(); }
  private capture(): ContextLease {
    const lease = this.options.fields.capture();
    return { ...lease, signal: AbortSignal.any([lease.signal, this.lifetime.signal]), isCurrent: () => !this.closed && lease.isCurrent() };
  }
  private synchronize = () => {
    if (this.closed) return;
    const state = this.options.fields.snapshot(), lease = this.capture();
    const key = JSON.stringify([lease.context, state.kind]);
    if (key !== this.contextKey) {
      this.contextKey = key;
      this.publish({ selected: [], busy: false, problem: "", context: null });
      this.options.originals.forgetPartyReceipts(this.options.workspaceId);
      if (state.kind === "passengerLeg" && state.context && !state.context.synthetic) void this.readContext(lease, key);
    }
    const ids = state.projection?.records.map(row => row.record.id) ?? [];
    if (state.projection) this.publish({ selected: this.state.selected.filter(id => ids.includes(id)) });
  };
  private async readContext(lease: ContextLease, key: string) {
    const state = this.options.fields.snapshot();
    try {
      const context = await this.api.context(lease, state.namespace);
      if (this.closed || !lease.isCurrent() || key !== this.contextKey) return;
      if (context.installation.id !== state.context?.installation.id || context.sourceGeneration !== state.context.sourceGeneration || context.permissionRevision !== state.context.permissionRevision) throw new StaleContextError();
      this.publish({ context });
    } catch (failure) { if (!this.closed && lease.isCurrent() && key === this.contextKey) this.publish({ problem: failure instanceof Error ? failure.message : "Current controlled action owners are unavailable." }); }
  }
  selected = (id: string, checked: boolean) => {
    if (this.closed || this.state.busy || !this.options.fields.snapshot().context?.canOperate) return;
    this.publish({ selected: checked ? [...new Set([...this.state.selected, id])] : this.state.selected.filter(value => value !== id) });
  };
  original = () => this.options.originals.partySnapshot().filter(row => row.workspaceId === this.options.workspaceId && row.namespace === this.options.fields.snapshot().namespace).at(-1);
  pending = () => this.options.originals.partySnapshot().some(row => row.workspaceId === this.options.workspaceId && row.state !== "terminal");
  can = (action: PartyRequest["action"]) => {
    const state = this.options.fields.snapshot(), selected = state.projection?.records.filter(row => this.state.selected.includes(row.record.id)) ?? [];
    return !this.state.busy && !this.pending() && !!state.context?.canOperate && !state.context.synthetic && this.state.selected.length > 0 && selected.length === this.state.selected.length
      && selected.every(row => row.record.kind === "passengerLeg" && row.actions?.some(value => value.action === action && value.available));
  };
  canApprove = (action: PartyRequest["action"]) => !this.state.busy && !this.pending() && !!this.options.fields.snapshot().context?.permissions.includes("source.actions.approve") && !!this.state.context?.owners.some(owner => owner.action === action);
  approve = async (action: PartyRequest["action"]) => {
    if (!this.canApprove(action)) return;
    const lease = this.capture(), namespace = this.options.fields.snapshot().namespace, owners = this.state.context!.owners.filter(owner => owner.action === action);
    this.publish({ busy: true, problem: "" });
    try {
      for (const owner of owners) { await this.api.approve(lease, owner.connectionId, namespace, action); if (!lease.isCurrent()) throw new StaleContextError(); }
      await this.options.fields.refresh();
    } catch (failure) { if (lease.isCurrent()) this.publish({ problem: failure instanceof Error ? failure.message : "Controlled action approval is unavailable." }); }
    finally { if (lease.isCurrent()) this.publish({ busy: false }); }
  };
  submit = async (action: PartyRequest["action"]) => {
    if (!this.can(action)) return;
    const lease = this.capture(), state = this.options.fields.snapshot(), selected = [...this.state.selected];
    let original: OriginalPartyOperation | undefined;
    this.publish({ busy: true, problem: "" });
    try {
      const request = partyRequestSchema.parse({ contractVersion: 1, operationId: crypto.randomUUID(), action, items: selected.map(id => {
        const row = state.projection!.records.find(row => row.record.id === id)!;
        return { itemId: id, passengerLegId: id, expectedRevision: row.record.revision, input: action === "board" ? { operatingLegId: row.record.relationships.operatingLegId?.id } : {} };
      }) });
      const naming = await this.options.captureNaming();
      if (!lease.isCurrent() || this.closed) throw new StaleContextError();
      original = this.options.originals.retainParty({ kind: "party-request", realm: lease.context.realm, actorId: this.options.actorId, tenantId: this.options.tenantId,
        workspaceId: this.options.workspaceId, installationId: state.context!.installation.id, namespace: state.namespace, request, naming });
      this.options.originals.settleParty(original, await this.api.submit(lease, request, naming), lease);
    } catch (failure) { if (original) this.options.originals.notePartyUncertain(original); if (lease.isCurrent()) this.publish({ problem: failure instanceof Error ? failure.message : "The exact passenger request remains uncertain." }); }
    finally { if (lease.isCurrent()) this.publish({ busy: false }); }
  };
  recover = async () => {
    const original = this.original(), lease = this.capture();
    if (!original || this.state.busy) return;
    this.publish({ busy: true, problem: "" });
    try {
      for (let attempt = 0; attempt < 20; attempt++) {
        const receipt = await this.options.originals.resolveParty(original, lease);
        if (receipt.resolution === "resolved" || receipt.items.every(item => item.status !== "localaccepted" && item.status !== "dispatched")) break;
        await this.waitForRecovery(lease);
        if (!lease.isCurrent() || this.closed) throw new StaleContextError();
      }
    } catch (failure) { if (lease.isCurrent()) this.publish({ problem: failure instanceof Error ? failure.message : "The original result is unavailable." }); }
    finally { if (lease.isCurrent()) this.publish({ busy: false }); }
  };
  resend = async () => {
    const original = this.original(), lease = this.capture();
    if (!original || this.state.busy) return;
    this.publish({ busy: true, problem: "" });
    try { await this.options.originals.resendParty(original, lease); }
    catch (failure) { if (lease.isCurrent()) this.publish({ problem: failure instanceof Error ? failure.message : "The unchanged original cannot be resent." }); }
    finally { if (lease.isCurrent()) this.publish({ busy: false }); }
  };
  private waitForRecovery(lease: ContextLease): Promise<void> {
    return new Promise((resolve, reject) => {
      const stop = () => { clearTimeout(timer); lease.signal.removeEventListener("abort", stop); reject(new StaleContextError()); };
      const timer = setTimeout(() => { lease.signal.removeEventListener("abort", stop); resolve(); }, 100);
      lease.signal.addEventListener("abort", stop, { once: true });
      if (lease.signal.aborted) stop();
    });
  }
  dispose = () => { if (this.closed) return; this.closed = true; this.lifetime.abort(); this.unlistenFields(); this.unlistenOriginals(); this.options.originals.forgetPartyReceipts(this.options.workspaceId); this.state = { selected: [], busy: false, problem: "", context: null }; this.listeners.clear(); };
}
