import { useState, useSyncExternalStore } from "react";
import { Button, Notice, Panel, StatusBadge } from "@airline/ui";
import type { OriginalOperations, OriginalRunOperation, OriginalNamingOperation } from "../runtime";
import { platform, usePlatform } from "./context";
import styles from "./Originals.module.css";

function Original({ record, owner }: { record: OriginalRunOperation; owner: OriginalOperations }) {
  const [resolving, setResolving] = useState(false);
  const rejected = record.outcome?.status === "rejected";
  const completed = record.state === "terminal";
  async function resolve() {
    setResolving(true);
    try { await owner.resolve(record); }
    catch { /* The original owner retains the exact request and its uncertainty. */ }
    finally { setResolving(false); }
  }
  return <Panel title={`Original ${record.envelope.operationId}`} actions={<StatusBadge tone={completed && !rejected ? "success" : "warning"}>{completed ? rejected ? "Rejected" : "Completed" : record.state === "pending" ? "Pending" : "Result not confirmed"}</StatusBadge>}>
    <dl className={styles.metadata}>
      <div><dt>Actor</dt><dd>{record.actorId}</dd></div>
      <div><dt>Credential realm</dt><dd>{record.realm}</dd></div>
      <div><dt>Workspace</dt><dd>{record.workspaceId}</dd></div>
      <div><dt>Run</dt><dd>{record.runId}</dd></div>
      <div><dt>Operation</dt><dd>{record.envelope.command}</dd></div>
    </dl>
    {record.message && <p className={styles.message}>{record.message}</p>}
    {record.state !== "terminal" && <Button variant="secondary" loading={resolving} onClick={() => void resolve()}>Resolve original</Button>}
  </Panel>;
}

function OriginalList({ owner }: { owner: OriginalOperations }) {
  const records = useSyncExternalStore(owner.subscribe, owner.snapshot);
  const naming = useSyncExternalStore(owner.subscribe, owner.namingSnapshot);
  return <div className={styles.records}>{owner.problem() ? <Notice title="Stored originals need recovery" tone="warning">{owner.problem()}</Notice> : <>{records.map(record => <Original key={`${record.runId}:${record.envelope.operationId}`} record={record} owner={owner} />)}{naming.map(record => <NamingOriginal key={`naming:${record.request.input.operationId}`} record={record} owner={owner} />)}{!records.length && !naming.length && <Notice title="No retained originals">Requests retained by this actor and credential realm appear here.</Notice>}</>}</div>;
}

function NamingOriginal({ record, owner }: { record: OriginalNamingOperation; owner: OriginalOperations }) {
  const [resolving, setResolving] = useState(false), completed = record.state === "terminal";
  const value = record.receipt?.value;
  async function resolve() { setResolving(true); try { await owner.resolveNaming(record); } catch { /* The owner retains uncertainty. */ } finally { setResolving(false); } }
  return <Panel title={`Original naming ${record.request.input.operationId}`} actions={<StatusBadge tone={completed && record.outcome?.status === "committed" ? "success" : "warning"}>{completed ? record.outcome?.status === "rejected" ? "Rejected" : "Completed" : "Result not confirmed"}</StatusBadge>}>
    <dl className={styles.metadata}><div><dt>Actor</dt><dd>{record.actorId}</dd></div><div><dt>Credential realm</dt><dd>{record.realm}</dd></div><div><dt>Workspace</dt><dd>{record.workspaceId}</dd></div><div><dt>Operation</dt><dd>{record.request.action}</dd></div>{"targetId" in record.request && <div><dt>Target</dt><dd>{record.request.targetId}</dd></div>}{value && "code" in value && <div><dt>Confirmed client code</dt><dd><code>{value.code}</code></dd></div>}</dl>
    <p className={styles.message}>{record.message}</p>{!completed && <Button variant="secondary" loading={resolving} onClick={() => void resolve()}>Resolve original naming</Button>}
  </Panel>;
}

/** Exact original lookup has an identity lifetime independent of operating modules. */
export function Originals() {
  usePlatform();
  const owner = platform.operatingHost.originals();
  return <section className={styles.page}>
    <div><h1>Original operations</h1><p className={styles.introduction}>Review retained requests for this actor. Resolve an uncertain result before starting another action in its run.</p></div>
    {owner ? <OriginalList owner={owner} /> : <Notice title="Current identity required">Sign in as the original actor to recover a retained operation.</Notice>}
  </section>;
}
