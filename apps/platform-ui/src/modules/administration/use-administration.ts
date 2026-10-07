import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ProductAdministrationContext, ProductTenantAudit, ProductTenantCreated } from "@airline/contracts";
import { RequestError, StaleContextError, type ContextLease } from "@airline/operational-client";
import type { GlobalModuleContext } from "../../platform/module-context";
import { administrationApi } from "./api";
import { tenantCreationIntents } from "./tenant-creation-intents";

/** Local intent belongs to this admitted actor; the shared lease fences replies. */
export function useAdministration(context: GlobalModuleContext) {
  const [name, setName] = useState(""), [data, setData] = useState<ProductAdministrationContext>();
  const [audit, setAudit] = useState<ProductTenantAudit>(), [created, setCreated] = useState<ProductTenantCreated>();
  const [loading, setLoading] = useState(true), [pending, setPending] = useState(false), [message, setMessage] = useState("");
  const intents = tenantCreationIntents(context.transport.realm, context.identity.actorId);
  const uncertainTenants = useSyncExternalStore(intents.subscribe, intents.snapshot, intents.snapshot);
  const current = useRef(context), draftVersion = useRef(0), requests = useRef(new Set<AbortController>());
  current.current = context;
  const api = administrationApi(context.transport);
  const failure = (error: unknown) => {
    if (error instanceof StaleContextError) return;
    if (error instanceof RequestError && [401, 403, 404, 409].includes(error.status)) { setData(undefined); setAudit(undefined); void current.current.refreshAccess(); }
    setMessage(error instanceof RequestError ? error.message : "Administration could not connect. Try again.");
  };
  const read = async (lease: ContextLease, signal: AbortSignal, selected?: ProductTenantCreated) => {
    const next = await api.context(lease, signal);
    const selectedId = lease.context.tenantId ?? selected?.id;
    const tenant = selectedId ? next.tenants.find(value => value.id === selectedId && value.role === "tenant-admin") : next.tenants.find(value => value.role === "tenant-admin");
    const history = tenant ? await api.tenantAudit(lease, tenant.id, signal) : undefined;
    if (signal.aborted || !lease.isCurrent()) return;
    setData(next); setAudit(history);
  };
  const refresh = async () => {
    const lease = current.current.operations.capture(), controller = new AbortController(); requests.current.add(controller);
    setLoading(true); setData(undefined); setAudit(undefined);
    try { await read(lease, controller.signal, created); }
    catch (error) { if (!controller.signal.aborted && lease.isCurrent()) failure(error); }
    finally { requests.current.delete(controller); if (!controller.signal.aborted && lease.isCurrent()) setLoading(false); }
  };
  useEffect(() => {
    setPending(false); void refresh();
    return () => { for (const request of requests.current) request.abort(); requests.current.clear(); };
  }, [context.scopeRevision]);
  const editName = (value: string) => { draftVersion.current++; setName(value); };
  const create = async () => {
    if (pending || !data?.operator || data.deploymentMode !== "shared" || !name.trim()) return;
    const lease = current.current.operations.capture(), controller = new AbortController(), version = draftVersion.current, originalName = name.trim();
    const original = intents.begin(originalName);
    let creationConfirmed = false;
    requests.current.add(controller); setPending(true); setMessage("");
    try {
      const result = await api.createTenant(lease, originalName, controller.signal);
      creationConfirmed = true;
      original.confirmed();
      if (controller.signal.aborted || !lease.isCurrent()) return;
      setCreated(result);
      if (version === draftVersion.current) setName("");
      await read(lease, controller.signal, result);
      if (controller.signal.aborted || !lease.isCurrent()) return;
      await current.current.refreshAccess();
    } catch (error) {
      // Context cancellation withdraws projections, not the original intent.
      original.unconfirmed();
      if (!controller.signal.aborted && lease.isCurrent()) {
        failure(error);
        // This baseline action has no original receipt. A delivery denial also
        // cannot prove that the dispatched tenant creation had no effect.
        if (!creationConfirmed && !(error instanceof RequestError)) setMessage("");
      }
    } finally { requests.current.delete(controller); if (!controller.signal.aborted && lease.isCurrent()) setPending(false); }
  };
  return { name, data, audit, created, loading, pending, message, uncertainTenants, editName, create, refresh };
}
