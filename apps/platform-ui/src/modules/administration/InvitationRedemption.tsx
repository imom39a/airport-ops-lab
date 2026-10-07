import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, FormField, Input, Notice, Panel } from "@airline/ui";
import { RequestError, StaleContextError } from "@airline/operational-client";
import type { GlobalModuleContext } from "../../platform/module-context";
import { administrationApi } from "./api";
import { administrationIntents } from "./administration-intents";
import { ReturnDestination } from "./ReturnDestination";
import styles from "./Administration.module.css";

/** This recipient purpose never loads the administrative tenant/grant projection. */
export function InvitationRedemption({ context }: { context: GlobalModuleContext }) {
  const [token, setToken] = useState(""), [pending, setPending] = useState(false), [confirmed, setConfirmed] = useState(false), [problem, setProblem] = useState("");
  const current = useRef(context), version = useRef(0), previousRevision = useRef(context.scopeRevision), requests = useRef(new Set<AbortController>());
  current.current = context;
  const intents = administrationIntents(context.transport.realm, context.identity.actorId), originals = useSyncExternalStore(intents.subscribe, intents.snapshot, intents.snapshot);
  useEffect(() => {
    setPending(false);
    if (previousRevision.current !== context.scopeRevision) { previousRevision.current = context.scopeRevision; version.current++; setToken(""); }
    return () => { for (const request of requests.current) request.abort(); requests.current.clear(); };
  }, [context.scopeRevision]);
  const redeem = async () => {
    if (pending || !token.trim()) return;
    const lease = current.current.operations.capture(), controller = new AbortController(), originalToken = token.trim(), originalVersion = version.current;
    const original = intents.begin({ action: "redeem", description: "Invitation redemption", tenantId: null, workspaceId: null });
    requests.current.add(controller); setPending(true); setProblem(""); setConfirmed(false);
    try {
      await administrationApi(context.transport).redeem(lease, originalToken, controller.signal);
      original.confirmed();
      if (controller.signal.aborted || !lease.isCurrent()) return;
      setConfirmed(true);
      if (originalVersion === version.current) setToken("");
      await current.current.refreshAccess();
    } catch (error) {
      original.unconfirmed();
      if (!controller.signal.aborted && lease.isCurrent() && !(error instanceof StaleContextError)) {
        setProblem(error instanceof RequestError ? error.message : "Invitation redemption could not connect. Review your current access before trying another invitation.");
        if (error instanceof RequestError && [401, 403, 404, 409].includes(error.status)) void current.current.refreshAccess();
      }
    } finally { requests.current.delete(controller); if (!controller.signal.aborted && lease.isCurrent()) setPending(false); }
  };
  return <div className={styles.page}><header className={styles.heading}><div><p className={styles.eyebrow}>Workspace access</p><h1>Join an authorized workspace</h1><p>Redeem the single-use invitation shared by your administrator.</p></div><ReturnDestination context={context} /></header>
    {confirmed && <Notice tone="success" title="Workspace invitation redeemed">Your bounded access was saved. Choose your workspace from navigation.</Notice>}
    {problem && <Notice tone="warning" title="Invitation update">{problem}</Notice>}
    {originals.filter(value => value.action === "redeem").map(value => <Notice key={value.id} tone="warning" title="Invitation redemption not confirmed">Review your current workspace access before using another token. This original is not sent again automatically.</Notice>)}
    <Panel title="Redeem workspace invitation" description="Sign-in alone grants no tenant, workspace or operating access."><form className={styles.form} onSubmit={event => { event.preventDefault(); void redeem(); }}><FormField id="recipient-invitation" label="Invitation token" hint="The token stays in this view. It is never placed in a link.">{props => <Input {...props} required type="password" autoComplete="off" value={token} data-private="invitation-token" onChange={event => { version.current++; setToken(event.target.value); }} />}</FormField><Button type="submit" disabled={pending || !token.trim()}>Redeem invitation</Button></form></Panel>
  </div>;
}
