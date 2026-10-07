import { useState, useSyncExternalStore } from "react";
import { Button, Notice, Panel, StatusBadge } from "@airline/ui";
import type { OriginalOperations, OriginalRunOperation } from "../runtime";
import { platform, usePlatform } from "./context";
import styles from "./Originals.module.css";

function Original({ record, owner }: { record: OriginalRunOperation; owner: OriginalOperations }) {
  const [resolving, setResolving] = useState(false);
  const rejected = record.receipt?.outcome.status === "rejected";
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
  return <div className={styles.records}>{owner.problem() ? <Notice title="Stored originals need recovery" tone="warning">{owner.problem()}</Notice> : records.length ? records.map(record => <Original key={`${record.runId}:${record.envelope.operationId}`} record={record} owner={owner} />) : <Notice title="No retained originals">Requests retained by this actor and credential realm appear here.</Notice>}</div>;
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
