import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Notice, Panel, StatusBadge, Table } from "@airline/ui";
import type { LocalChange } from "@airline/contracts";
import type { ContextLease } from "@airline/operational-client";
import type { OriginalOperations, OriginalRunOperation, OriginalNamingOperation, OriginalLocalEditOperation } from "../runtime";
import { useParams } from "react-router";
import { SourceOriginalView, PartyOriginalView, TrainingOriginalView } from "../runtime/views";
import { platform, usePlatform } from "./context";
import styles from "./Originals.module.css";
import { ActionOriginalsHost } from "../modules/agent-work";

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

function OriginalList({ owner, captureOperating, captureIdentity }: { owner: OriginalOperations; captureOperating: () => ContextLease; captureIdentity: () => ContextLease }) {
  const records = useSyncExternalStore(owner.subscribe, owner.snapshot);
  const naming = useSyncExternalStore(owner.subscribe, owner.namingSnapshot);
  const local = useSyncExternalStore(owner.subscribe, owner.localSnapshot);
  const sources = useSyncExternalStore(owner.subscribe, owner.sourceSnapshot);
  const training = useSyncExternalStore(owner.subscribe, owner.trainingSnapshot);
  const parties = useSyncExternalStore(owner.subscribe, owner.partySnapshot);
  useEffect(() => () => { owner.forgetSourceReceipts(); owner.forgetPartyReceipts(); owner.forgetTrainingReceipts(); }, [owner]);
  return <div className={styles.records}>{owner.problem() ? <Notice title="Stored originals need recovery" tone="warning">{owner.problem()}</Notice> : <>{records.map(record => <Original key={`${record.runId}:${record.envelope.operationId}`} record={record} owner={owner} />)}{naming.map(record => <NamingOriginal key={`naming:${record.request.input.operationId}`} record={record} owner={owner} />)}{sources.map(record => <SourceOriginalView key={`source:${record.envelope.operationId}`} record={record} onResolve={() => owner.resolveSource(record, captureOperating())} onResume={() => owner.resumeSource(record, captureOperating())} onAcknowledge={() => owner.acknowledgeSource(record)} />)}{parties.map(record => <PartyOriginalView key={`party:${record.request.operationId}`} record={record} onRecover={() => owner.resolveParty(record, captureIdentity())} />)}{training.map(record => <TrainingOriginalView key={`training:${record.runId}:${record.request.operationId}`} record={record} onRecover={() => owner.resolveTraining(record)} onAcknowledge={() => owner.acknowledgeTraining(record)} />)}{local.map(record => <LocalOriginal key={`local:${record.workspaceId}:${record.request.operationId}`} record={record} owner={owner} />)}{!records.length && !naming.length && !local.length && !sources.length && !parties.length && !training.length && <Notice title="No retained originals">Requests retained by this actor and credential realm appear here.</Notice>}</>}</div>;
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

function localChangeValue(change: LocalChange): string {
  if (change.op === "unset") return "Unset";
  if (change.value.state === "null") return "Null";
  const value = change.value.value;
  if (value.type === "reference") return value.value.tenantId + " / " + value.value.namespace + " / " + value.value.kind + " / " + value.value.id;
  if (value.type === "measurement") return value.value + " " + value.unit;
  if (value.type === "boolean") return value.value ? "True" : "False";
  return value.type === "text" && value.value === "" ? "Known empty text" : String(value.value);
}

function LocalOriginal({ record, owner }: { record: OriginalLocalEditOperation; owner: OriginalOperations }) {
  const [resolving, setResolving] = useState(false), completed = record.state === "terminal", receipt = record.receipt;
  async function recover() { setResolving(true); try { await owner.resolveLocal(record); } catch { /* The owner preserves the original and clears unavailable observations. */ } finally { setResolving(false); } }
  async function resend() { setResolving(true); try { await owner.resendLocal(record); } catch { /* The owner keeps the same original uncertain for explicit recovery. */ } finally { setResolving(false); } }
  return <Panel title={"Original local capture " + record.request.operationId} actions={<StatusBadge tone={completed && record.outcome?.status === "committed" ? "success" : "warning"}>{completed ? record.outcome?.status === "rejected" ? "Rejected" : "Completed" : "Result not confirmed"}</StatusBadge>}>
    <dl className={styles.metadata}><div><dt>Actor</dt><dd>{record.actorId}</dd></div><div><dt>Credential realm</dt><dd>{record.realm}</dd></div><div><dt>Workspace</dt><dd>{record.workspaceId}</dd></div></dl>
    {record.message && <p className={styles.message}>{record.message}</p>}
    <div className={styles.actions}>
      <Button variant="secondary" loading={resolving} onClick={() => void recover()}>Recover original local capture</Button>
      {!completed && <Button variant="secondary" loading={resolving} onClick={() => void resend()}>Resend original local capture</Button>}
    </div>
    {receipt && <Panel title="Original local capture receipt" actions={<Button variant="secondary" onClick={() => owner.closeLocalReceipt(record)}>Close original local receipt</Button>}>
      <dl className={styles.metadata}>
        <div><dt>Original schema release</dt><dd>{receipt.schemaRevision}</dd></div><div><dt>Contribution revision</dt><dd>{receipt.contributionRevision}</dd></div>
        <div><dt>Contribution scope</dt><dd>{receipt.scope.workspaceId ? "Workspace" : "Tenant"}</dd></div><div><dt>Capture form</dt><dd>{receipt.capture?.formId ?? "No capture form"}</dd></div>
        <div><dt>Tenant</dt><dd>{receipt.entity.tenantId}</dd></div><div><dt>Installation</dt><dd>{receipt.scope.installationId}</dd></div><div><dt>Environment</dt><dd>{receipt.scope.environment}</dd></div>
        <div><dt>Record type</dt><dd>{receipt.entity.kind}</dd></div><div><dt>Namespace</dt><dd>{receipt.entity.namespace}</dd></div><div><dt>Record ID</dt><dd>{receipt.entity.id}</dd></div>
        {receipt.scope.workspaceId && <div><dt>Contribution workspace</dt><dd>{receipt.scope.workspaceId}</dd></div>}{receipt.scope.runId && <><div><dt>Synthetic run</dt><dd>{receipt.scope.runId}</dd></div><div><dt>Reset generation</dt><dd>{receipt.scope.resetGeneration}</dd></div></>}
      </dl>
      <Table caption="Original local capture changes"><thead><tr><th scope="col">Field</th><th scope="col">Definition revision</th><th scope="col">Saved value</th></tr></thead><tbody>{receipt.changes.map(change => <tr key={change.fieldId}><td>{change.fieldId}</td><td>{change.definitionRevision}</td><td>{localChangeValue(change)}</td></tr>)}</tbody></Table>
    </Panel>}
  </Panel>;
}

/** Exact original lookup has an identity lifetime independent of operating modules. */
export function Originals() {
  const state = usePlatform();
  const owner = platform.operatingHost.originals();
  return <><OriginalsView owner={owner} captureOperating={() => platform.operations.capture()} captureIdentity={() => platform.identityOperations.capture()} />{owner && state.phase === "ready" && state.bootstrap && platform.realm === "named" && <ActionOriginalsHost key={`${state.generation}:${state.bootstrap.revision}`} contextKey={JSON.stringify([state.generation, state.bootstrap.revision])} checking={state.checking} workspaces={state.bootstrap.workspaces} capture={() => platform.identityOperations.capture()} />}</>;
}
export function OriginalsView({ owner, captureOperating, captureIdentity }: { owner: OriginalOperations | null; captureOperating: () => ContextLease; captureIdentity: () => ContextLease }) {
  return <section className={styles.page}>
    <div><h1>Original operations</h1><p className={styles.introduction}>Review retained requests for this actor. Resolve an uncertain result before starting another action in its run.</p></div>
    {owner ? <OriginalList owner={owner} captureOperating={captureOperating} captureIdentity={captureIdentity} /> : <Notice title="Current identity required">Sign in as the original actor to recover a retained operation.</Notice>}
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
