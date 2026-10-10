import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { grantInputSchema, tenantMembershipInputSchema, workspaceInputSchema, workspaceInvitationInputSchema, type ProductAdministrationContext, type ProductAdministrationWorkspace, type ProductCapabilityCatalog, type ProductGrantList, type ProductMembershipList, type ProductWorkspaceInvitation, type WorkspaceMode, type WorkspaceRole } from "@airline/contracts";
import { RequestError, StaleContextError, type ContextLease } from "@airline/operational-client";
import type { GlobalModuleContext } from "../../platform/module-context";
import { administrationApi } from "./api";
import { administrationIntents, type AdministrationAction } from "./administration-intents";

export interface GrantDraft { role: WorkspaceRole; airlines: string | null; stations: string | null; capabilities: string[] | null }
const emptyGrant = (): GrantDraft => ({ role: "facilitator", airlines: null, stations: null, capabilities: null });
const emptyInvitation = (): GrantDraft => ({ role: "observer", airlines: null, stations: null, capabilities: null });
const split = (value: string) => value.split(",").map(part => part.trim()).filter(Boolean);
const scopeKey = (workspace: ProductAdministrationWorkspace) => JSON.stringify([workspace.id, workspace.visibilityVersion, workspace.role, workspace.airlines, workspace.stations, workspace.capabilities, workspace.sourceGeneration]);

/** Independent drafts use versions; every private reply uses the host's shared lease. */
export function useAccessAdministration(context: GlobalModuleContext, data: ProductAdministrationContext | undefined) {
  const [selection, setSelection] = useState<{ tenantId: string | null; workspaceId: string | null }>({ tenantId: null, workspaceId: null });
  const [workspaceDraft, setWorkspaceDraft] = useState<{ name: string; mode: WorkspaceMode; airlines: string; stations: string }>({ name: "", mode: "training", airlines: "LAB", stations: "JFK" });
  const [actorId, setActorId] = useState(context.identity.actorId), [membershipRole, setMembershipRole] = useState<"member" | "tenant-admin">("member");
  const [grant, setGrant] = useState(emptyGrant), [invite, setInvite] = useState(emptyInvitation);
  const [memberships, setMemberships] = useState<ProductMembershipList>(), [grants, setGrants] = useState<ProductGrantList>(), [catalog, setCatalog] = useState<ProductCapabilityCatalog>();
  const [issued, setIssued] = useState<ProductWorkspaceInvitation>(), [created, setCreated] = useState<ProductAdministrationWorkspace>();
  const [copyStatus, setCopyStatus] = useState<"" | "pending" | "copied" | "failed">("");
  const [pending, setPending] = useState<Partial<Record<AdministrationAction, boolean>>>({});
  const [feedback, setFeedback] = useState<Partial<Record<AdministrationAction, { text: string; tenantId: string | null; workspaceId: string | null }>>>({});
  const [readProblem, setReadProblem] = useState("");
  const current = useRef(context), projection = useRef(data), selected = useRef(selection), requests = useRef(new Set<AbortController>());
  const currentIssued = useRef(issued);
  const issuedOwner = useRef<ContextLease | undefined>(undefined);
  const versions = useRef({ workspace: 0, membership: 0, grant: 0, invite: 0, redeem: 0 }), previousScope = useRef<string | undefined>(undefined), previousTenant = useRef<string | null>(null);
  current.current = context; projection.current = data; currentIssued.current = issued;
  const tenantId = selection.tenantId ?? data?.tenants[0]?.id ?? null;
  const tenant = data?.tenants.find(value => value.id === tenantId);
  const tenantWorkspaces = data?.workspaces.filter(value => value.tenantId === tenantId) ?? [];
  const workspaceId = selection.workspaceId ?? tenantWorkspaces[0]?.id ?? null;
  const workspace = tenantWorkspaces.find(value => value.id === workspaceId);
  selected.current = { tenantId, workspaceId };
  const tenantAdmin = tenant?.role === "tenant-admin", workspaceAdmin = !!workspace && (tenantAdmin || workspace.role === "administrator");
  const intents = administrationIntents(context.transport.realm, context.identity.actorId);
  const uncertain = useSyncExternalStore(intents.subscribe, intents.snapshot, intents.snapshot);
  const api = administrationApi(context.transport);
  const clearProjection = () => { setMemberships(undefined); setGrants(undefined); setCatalog(undefined); setReadProblem(""); };
  const clearIssued = () => { issuedOwner.current = undefined; currentIssued.current = undefined; setIssued(undefined); setCopyStatus(""); };
  const resetWorkspaceDrafts = () => {
    versions.current.grant++; versions.current.invite++;
    setGrant(value => ({ ...value, airlines: null, stations: null, capabilities: null })); setInvite(emptyInvitation()); clearIssued(); clearProjection();
  };
  const fail = (error: unknown) => {
    if (error instanceof StaleContextError) return;
    if (error instanceof RequestError && [401, 403, 404, 409].includes(error.status)) { clearProjection(); clearIssued(); void current.current.refreshAccess(); }
    setReadProblem(error instanceof RequestError ? error.message : "Access could not connect. Refresh this view to try again.");
  };
  const read = async (lease: ContextLease, signal: AbortSignal) => {
    const chosen = selected.current, view = projection.current;
    const parent = view?.tenants.find(value => value.id === chosen.tenantId), scope = view?.workspaces.find(value => value.id === chosen.workspaceId && value.tenantId === parent?.id);
    if (lease.context.tenantId !== chosen.tenantId || lease.context.workspaceId !== (scope?.id ?? null)) return;
    const isTenantAdmin = parent?.role === "tenant-admin", isWorkspaceAdmin = !!scope && (isTenantAdmin || scope.role === "administrator");
    const [nextMembers, nextGrants, nextCatalog] = await Promise.all([
      isTenantAdmin ? api.memberships(lease, parent.id, signal) : undefined,
      isWorkspaceAdmin ? api.grants(lease, scope.id, signal) : undefined,
      isWorkspaceAdmin ? api.capabilities(lease, scope.id, signal) : undefined,
    ]);
    if (signal.aborted || !lease.isCurrent()) return;
    setMemberships(nextMembers); setGrants(nextGrants); setCatalog(nextCatalog); setReadProblem("");
  };
  const refresh = async () => {
    const lease = current.current.operations.capture(), controller = new AbortController(); requests.current.add(controller);
    try { await read(lease, controller.signal); }
    catch (error) { if (!controller.signal.aborted && lease.isCurrent()) fail(error); }
    finally { requests.current.delete(controller); }
  };
  useEffect(() => {
    setPending({}); clearProjection(); clearIssued();
    return () => { for (const request of requests.current) request.abort(); requests.current.clear(); };
  }, [context.scopeRevision]);
  useEffect(() => {
    if (!data) return;
    const nextTenant = data.tenants.find(value => value.id === tenantId) ?? data.tenants[0];
    const candidates = data.workspaces.filter(value => value.tenantId === nextTenant?.id);
    const nextWorkspace = candidates.find(value => value.id === workspaceId) ?? (created?.id === workspaceId && created.tenantId === nextTenant?.id ? created : candidates[0]);
    const next = { tenantId: nextTenant?.id ?? null, workspaceId: nextWorkspace?.id ?? null };
    if (previousTenant.current !== next.tenantId) {
      if (previousTenant.current !== null) { versions.current.workspace++; versions.current.membership++; setWorkspaceDraft(value => ({ ...value, name: "" })); setActorId(context.identity.actorId); setMembershipRole("member"); setCreated(undefined); }
      previousTenant.current = next.tenantId;
    }
    const signature = nextWorkspace ? scopeKey(nextWorkspace) : JSON.stringify([next.tenantId, null]);
    if (previousScope.current !== signature) { resetWorkspaceDrafts(); previousScope.current = signature; }
    if (selection.tenantId !== next.tenantId || selection.workspaceId !== next.workspaceId) setSelection(next);
    selected.current = next;
    context.selectScope(next.tenantId, nextWorkspace);
    void refresh();
  }, [data, tenantId, workspaceId, context.scopeRevision]);
  const chooseTenant = (id: string) => {
    if (id === tenantId) return;
    versions.current.workspace++; versions.current.membership++;
    setWorkspaceDraft(value => ({ ...value, name: "" })); setActorId(context.identity.actorId); setMembershipRole("member"); setCreated(undefined);
    resetWorkspaceDrafts(); setFeedback({});
    const next = data?.workspaces.find(value => value.tenantId === id);
    selected.current = { tenantId: id, workspaceId: next?.id ?? null }; setSelection(selected.current); context.selectScope(id, next);
  };
  const chooseWorkspace = (id: string) => {
    if (id === workspaceId || !tenantWorkspaces.some(value => value.id === id)) return;
    resetWorkspaceDrafts(); setCreated(undefined); setFeedback({}); selected.current = { tenantId, workspaceId: id }; setSelection(selected.current); context.selectScope(tenantId, tenantWorkspaces.find(value => value.id === id));
  };
  const editWorkspace = (value: typeof workspaceDraft) => { versions.current.workspace++; setWorkspaceDraft(value); };
  const editActor = (value: string) => { versions.current.membership++; versions.current.grant++; setActorId(value); };
  const editMembershipRole = (value: "member" | "tenant-admin") => { versions.current.membership++; setMembershipRole(value); };
  const editGrant = (value: GrantDraft) => { versions.current.grant++; setGrant(value); };
  const editInvite = (value: GrantDraft) => { versions.current.invite++; setInvite(value); clearIssued(); };
  const chooseRole = (kind: "grant" | "invite", role: WorkspaceRole) => {
    const draft = kind === "grant" ? grant : invite;
    const capabilities = role === "observer" ? draft.capabilities?.filter(id => catalog?.capabilities.some(capability => capability.id === id && capability.kind === "read")) ?? null : draft.capabilities;
    if (kind === "grant") editGrant({ ...draft, role, capabilities }); else editInvite({ ...draft, role, capabilities });
  };
  const run = async <T,>(action: AdministrationAction, description: string, work: (lease: ContextLease, signal: AbortSignal) => Promise<T>, confirmed?: (result: T, lease: ContextLease) => void) => {
    if (pending[action]) return;
    const lease = current.current.operations.capture(), controller = new AbortController(), version = versions.current[action], target = { ...selected.current };
    const original = intents.begin({ action, description, ...target });
    requests.current.add(controller); setPending(value => ({ ...value, [action]: true })); setFeedback(value => ({ ...value, [action]: undefined }));
    try {
      const result = await work(lease, controller.signal); original.confirmed();
      if (controller.signal.aborted || !lease.isCurrent()) return;
      if (version === versions.current[action]) confirmed?.(result, lease);
      setFeedback(value => ({ ...value, [action]: { text: `${description} saved.`, ...target } }));
      await current.current.refreshAccess();
      if (controller.signal.aborted || !lease.isCurrent()) return;
      await read(lease, controller.signal);
    } catch (error) {
      original.unconfirmed();
      if (!controller.signal.aborted && lease.isCurrent()) fail(error);
    } finally { requests.current.delete(controller); if (!controller.signal.aborted && lease.isCurrent()) setPending(value => ({ ...value, [action]: false })); }
  };
  const validate = <T,>(parse: (input: unknown) => T, input: unknown): T | undefined => {
    try { return parse(input); } catch { setReadProblem("Check the name, actor and selected scopes before saving."); return undefined; }
  };
  const createWorkspace = () => {
    if (!tenantAdmin || !tenantId) return;
    const input = validate(workspaceInputSchema.parse, { ...workspaceDraft, airlines: split(workspaceDraft.airlines), stations: split(workspaceDraft.stations) });
    if (!input) return;
    void run("workspace", `Workspace “${input.name}”`, (lease, signal) => api.createWorkspace(lease, tenantId, input, signal), result => { setCreated(result); setWorkspaceDraft(value => ({ ...value, name: "" })); setSelection({ tenantId, workspaceId: result.id }); });
  };
  const saveMembership = () => {
    if (!tenantAdmin || !tenantId) return;
    const input = validate(tenantMembershipInputSchema.parse, { actorId, role: membershipRole });
    if (input) void run("membership", `Tenant membership for ${input.actorId}`, (lease, signal) => api.saveMembership(lease, tenantId, input, signal));
  };
  const revokeMembership = (subject: string) => {
    if (!tenantAdmin || !tenantId || pending.membership) return;
    void run("membership", `Tenant membership withdrawal for ${subject}`, (lease, signal) => api.revokeMembership(lease, tenantId, subject, signal));
  };
  const revokeGrant = (subject: string) => {
    if (!workspaceAdmin || !workspace || pending.grant) return;
    void run("grant", `Workspace access withdrawal for ${subject}`, (lease, signal) => api.revokeGrant(lease, workspace.id, subject, signal));
  };
  const grantInput = (draft: GrantDraft) => ({ role: draft.role, airlines: split(draft.airlines ?? workspace?.airlines.join(",") ?? ""), stations: split(draft.stations ?? workspace?.stations.join(",") ?? ""), ...(draft.capabilities === null ? {} : { capabilities: draft.capabilities }) });
  const saveGrant = () => {
    if (!workspaceAdmin || !workspace) return;
    const input = validate(grantInputSchema.parse, { actorId, ...grantInput(grant) });
    if (input) void run("grant", `Workspace grant for ${input.actorId}`, (lease, signal) => api.saveGrant(lease, workspace.id, input, signal));
  };
  const createInvitation = () => {
    if (!workspaceAdmin || !workspace) return;
    const input = validate(workspaceInvitationInputSchema.parse, grantInput(invite));
    if (input) void run("invite", "Workspace invitation", (lease, signal) => api.invite(lease, workspace.id, input, signal), (result, lease) => { issuedOwner.current = lease; currentIssued.current = result; setCopyStatus(""); setIssued(result); });
  };
  const copyInvitation = async () => {
    const original = currentIssued.current, owner = issuedOwner.current, lease = current.current.operations.capture(), version = versions.current.invite;
    if (!original || copyStatus === "pending" || !owner?.isCurrent() || !lease.isCurrent() || original.workspaceId !== lease.context.workspaceId) return;
    const sameInvitation = () => owner.isCurrent() && lease.isCurrent() && versions.current.invite === version && currentIssued.current?.token === original.token;
    setCopyStatus("pending");
    try {
      await navigator.clipboard.writeText(original.token);
      if (sameInvitation()) setCopyStatus("copied");
    } catch { if (sameInvitation()) setCopyStatus("failed"); }
  };
  return { tenantId, tenant, tenantWorkspaces, workspaceId, workspace, tenantAdmin, workspaceAdmin, workspaceDraft, actorId, membershipRole, grant, invite, memberships, grants, catalog, issued, created, pending, feedback, readProblem, uncertain, copyStatus, chooseTenant, chooseWorkspace, editWorkspace, editActor, editMembershipRole, editGrant, editInvite, chooseRole, createWorkspace, saveMembership, revokeMembership, revokeGrant, saveGrant, createInvitation, copyInvitation, refresh };
}
export type AccessAdministration = ReturnType<typeof useAccessAdministration>;
