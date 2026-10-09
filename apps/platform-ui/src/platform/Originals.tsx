import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useParams } from "react-router";
import { Button, Notice, Panel, StatusBadge } from "@airline/ui";
import type { OriginalOperations, OriginalRunOperation, OriginalNamingOperation } from "../runtime";
import { SourceOriginalView } from "../runtime/views";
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
  const sources = useSyncExternalStore(owner.subscribe, owner.sourceSnapshot);
  useEffect(() => () => owner.forgetSourceReceipts(), [owner]);
  return <div className={styles.records}>{owner.problem() ? <Notice title="Stored originals need recovery" tone="warning">{owner.problem()}</Notice> : <>{records.map(record => <Original key={`${record.runId}:${record.envelope.operationId}`} record={record} owner={owner} />)}{naming.map(record => <NamingOriginal key={`naming:${record.request.input.operationId}`} record={record} owner={owner} />)}{sources.map(record => <SourceOriginalView key={`source:${record.envelope.operationId}`} record={record} onResolve={() => owner.resolveSource(record, platform.operations.capture())} onResume={() => owner.resumeSource(record, platform.operations.capture())} onAcknowledge={() => owner.acknowledgeSource(record)} />)}{!records.length && !naming.length && !sources.length && <Notice title="No retained originals">Requests retained by this actor and credential realm appear here.</Notice>}</>}</div>;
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

function SourceOriginalRecovery({ owner, workspaceId, operationId }: { owner: OriginalOperations; workspaceId: string; operationId: string }) {
  const records = useSyncExternalStore(owner.subscribe, owner.sourceSnapshot);
  const record = records.find(value => value.workspaceId === workspaceId && value.envelope.operationId === operationId);
  const sequence = useRef(0);
  const [pending, setPending] = useState(false), [problem, setProblem] = useState("");
  useEffect(() => {
    ++sequence.current; setPending(false); setProblem("");
    return () => { ++sequence.current; owner.forgetSourceReceipts(workspaceId); };
  }, [owner, workspaceId, operationId]);
  async function recover() {
    const request = ++sequence.current, context = platform.identityOperations.capture();
    const current = () => request === sequence.current && context.isCurrent() && platform.operatingHost.originals() === owner;
    setPending(true); setProblem("");
    try { await owner.restoreSource(workspaceId, operationId, context); }
    catch (failure) { if (current()) setProblem(failure instanceof Error ? failure.message : "The original result remains unavailable."); }
    finally { if (current()) setPending(false); }
  }
  return <div className={styles.records}>
    {owner.problem() ? <Notice title="Stored originals need recovery" tone="warning">{owner.problem()}</Notice> : <>
      <Button loading={pending} onClick={() => void recover()}>Recover original external request</Button>
      {problem && <Notice title="Original result unavailable" tone="warning">{problem}</Notice>}
      {record && <SourceOriginalView record={record} busy={pending} onResolve={() => owner.restoreSource(workspaceId, operationId, platform.identityOperations.capture())} onAcknowledge={() => owner.acknowledgeSource(record)} />}
    </>}
  </div>;
}

/** Recovery uses current identity and the exact server original, independently of module rollout. */
export function SourceOriginalHost() {
  const state = usePlatform(), { workspaceId, operationId } = useParams();
  const owner = platform.operatingHost.originals();
  return <section className={styles.page}>
    <div><h1>Recover original external request</h1><p className={styles.introduction}>Read the exact original under your current access before starting another external request.</p></div>
    {owner && workspaceId && operationId ? <SourceOriginalRecovery key={`${state.generation}:${workspaceId}:${operationId}`} owner={owner} workspaceId={workspaceId} operationId={operationId} /> : <Notice title="Current identity required">Sign in as the original actor to recover this external request.</Notice>}
  </section>;
}
