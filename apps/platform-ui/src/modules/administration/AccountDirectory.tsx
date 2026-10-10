import { useEffect, useRef, useState } from "react";
import { Button, FormField, Input, Notice, Panel, Spinner, StatusBadge, Table } from "@airline/ui";
import type { AgentAuthorityTarget, ProductAccountList, ProductAccountAudit } from "@airline/contracts";
import { RequestError } from "@airline/operational-client";
import type { GlobalModuleContext } from "../../platform/module-context";
import { administrationApi } from "./api";
import styles from "./Administration.module.css";

export interface AccountDirectoryModel {
  eligible: boolean; query: string; displayedQuery: string; loading: boolean; problem: string;
  directory?: ProductAccountList; audit?: ProductAccountAudit;
  editQuery(value: string): void; search(): Promise<void>; next(): Promise<void>;
}
export function useAccountDirectory(context: GlobalModuleContext, target: AgentAuthorityTarget | undefined, operator: boolean): AccountDirectoryModel {
  const [query, setQuery] = useState(""), [displayedQuery, setDisplayedQuery] = useState(""), [directory, setDirectory] = useState<ProductAccountList>(), [audit, setAudit] = useState<ProductAccountAudit>();
  const [loading, setLoading] = useState(false), [problem, setProblem] = useState("");
  const current = useRef(context), requests = useRef(new Set<AbortController>()), version = useRef(0); current.current = context;
  const eligible = !!target && (target.kind === "platform" && operator || target.kind === "tenant"), tenantId = target?.kind === "tenant" ? target.tenantId : undefined;
  const load = async (q: string, offset = 0) => {
    if (!eligible) return;
    const lease = current.current.operations.capture(), controller = new AbortController(), mine = ++version.current, api = administrationApi(current.current.transport);
    requests.current.add(controller); setLoading(true); setProblem("");
    try {
      const [result, history] = await Promise.all([api.accounts(lease, q, offset, controller.signal, tenantId), operator && !tenantId ? api.accountAudit(lease, controller.signal) : undefined]);
      if (controller.signal.aborted || !lease.isCurrent() || mine !== version.current) return;
      setDirectory(result); setAudit(history); setDisplayedQuery(q);
    } catch (error) {
      if (!controller.signal.aborted && lease.isCurrent() && mine === version.current) {
        setDirectory(undefined); setAudit(undefined); setProblem(error instanceof RequestError ? error.message : "The directory could not be read. Refresh to inspect current access.");
      }
    } finally { requests.current.delete(controller); if (!controller.signal.aborted && lease.isCurrent() && mine === version.current) setLoading(false); }
  };
  useEffect(() => {
    setDirectory(undefined); setAudit(undefined); setQuery(""); setDisplayedQuery(""); void load("");
    return () => { ++version.current; for (const request of requests.current) request.abort(); requests.current.clear(); };
  }, [context.scopeRevision, context.identity.actorId, context.transport.realm, tenantId, eligible]);
  return { eligible, query, displayedQuery, directory, audit, loading, problem, editQuery: setQuery, search: () => load(query.trim()), next: () => load(displayedQuery, directory?.nextOffset ?? 0) };
}
export function AccountDirectory({ model }: { model: AccountDirectoryModel }) {
  if (!model.eligible) return <Notice title="Directory scope">Tenant administrators can inspect their tenant's named members. Deployment operators can inspect the deployment directory.</Notice>;
  return <Panel title="Employee directory" description="Inspect current identities and account activity. Ask the Administration agent to change an account or its access.">
    <form className={styles.accountSearch} onSubmit={event => { event.preventDefault(); void model.search(); }}><FormField id="account-directory-query" label="Find employees" hint="Search a name, username or work email.">{props => <Input {...props} value={model.query} onChange={event => model.editQuery(event.target.value)} maxLength={100} autoComplete="off" />}</FormField><Button type="submit" disabled={model.loading}>Search directory</Button></form>
    {model.problem && <Notice tone="warning" title="Directory update">{model.problem}</Notice>}
    {model.loading && <Spinner label="Reading employee directory" />}
    {model.displayedQuery && <p className={styles.hint}>Results for “{model.displayedQuery}”</p>}
    {model.directory && <Table caption="Named employees"><thead><tr><th scope="col">Employee</th><th scope="col">Username</th><th scope="col">Account</th><th scope="col">Actor</th></tr></thead><tbody>{model.directory.accounts.map(account => <tr key={account.actorId}><td>{account.name}<p className={styles.hint}>{account.email}</p></td><td>{account.username}</td><td><StatusBadge tone={account.enabled ? "success" : "warning"}>{account.enabled ? "Enabled" : "Disabled"}</StatusBadge><p className={styles.hint}>Revision {account.authorizationRevision}</p></td><td className={styles.identifier}>{account.actorId}</td></tr>)}</tbody></Table>}
    {!model.loading && model.directory?.accounts.length === 0 && <Notice title="No matching employees">Try another search or ask the agent to create the employee.</Notice>}
    {model.directory?.nextOffset !== null && model.directory?.nextOffset !== undefined && <Button variant="secondary" disabled={model.loading} onClick={() => void model.next()}>Next directory page</Button>}
    {model.audit && <Table caption="Account activity"><thead><tr><th scope="col">Activity</th><th scope="col">Performer</th><th scope="col">Source</th><th scope="col">When</th></tr></thead><tbody>{model.audit.entries.map((entry, index) => <tr key={`${entry.created}:${index}`}><td>{entry.action}<p className={styles.identifier}>{entry.subjectActorId}</p></td><td className={styles.identifier}>{entry.actorId}</td><td>{entry.source === "agent" ? "Administration agent" : entry.source === "offline" ? "Offline provisioning" : "Historical live action"}</td><td>{new Date(entry.created).toLocaleString()}</td></tr>)}</tbody></Table>}
  </Panel>;
}
