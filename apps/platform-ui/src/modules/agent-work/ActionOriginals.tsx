import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { agentActionOriginalListSchema, agentActionOriginalSchema, agentOriginalPublicationWitnessSchema, agentOriginalPublicationCurrentSchema, type AgentOriginalPublicationWitness, type AgentActionOriginal, type AgentActionOriginalSummary, type AgentAuthorityTarget, type ProductWorkspace } from "@airline/contracts";
import { RequestError, type ContextLease } from "@airline/operational-client";
import { Button, Disclosure, FormField, Notice, Panel, Select, Spinner, StatusBadge, Table } from "@airline/ui";
import { agentTargetQuery } from "./api";
import { createAgentTransport, type AgentTransport } from "./transport";
import styles from "./ActionOriginals.module.css";
const transport = createAgentTransport();
export interface ActionOriginalsProps {
  entries: AgentActionOriginalSummary[]; original: AgentActionOriginal | null; pending: boolean; problem: string;
  onRead(entry: AgentActionOriginalSummary): void; onRefresh(): void; onEarlier?: () => void;
}
/** These exact action receipts confer no task renewal or new operational effect. */
export function ActionOriginals({ entries, original, pending, problem, onRead, onRefresh, onEarlier }: ActionOriginalsProps) {
  return <Panel title="Delegated action originals" aria-label="Delegated action originals" description="Read your exact admitted action outcomes under current Gate and passenger access. Assistance retains its separate field permissions." actions={<Button variant="secondary" loading={pending} onClick={onRefresh}>Refresh action originals</Button>}>
    {pending && <Spinner label="Checking current original authority" />}
    {problem && <Notice title="Action original unavailable" tone="warning">{problem}</Notice>}
    <Table caption="Authorized original actions"><thead><tr><th scope="col">Action</th><th scope="col">State</th><th scope="col">Read</th></tr></thead><tbody>{entries.map(entry => <tr key={`${entry.taskId}:${entry.actionId}`}><td><p>{entry.toolId === "gate.resolveSyntheticHold" ? "Synthetic hold resolution" : entry.toolId === "gate.assignAssistanceOwner" ? "Local assistance owner" : entry.toolId}</p><Disclosure summary="Original action identities"><p className={styles.identity}>{entry.taskId}</p><p className={styles.identity}>{entry.actionId}</p><p className={styles.identity}>{entry.operationId}</p></Disclosure></td><td>{entry.state.replaceAll("_", " ")}</td><td><Button variant="secondary" data-original-action={`${entry.taskId}:${entry.actionId}`} aria-label={`Recover original action ${entry.actionId}`} onClick={() => onRead(entry)}>Recover original action</Button></td></tr>)}</tbody></Table>
    {!pending && !entries.length && !problem && <p>No action originals are available in this current authorized workspace.</p>}
    {onEarlier && <Button variant="secondary" disabled={pending} onClick={onEarlier}>Earlier action originals</Button>}
    {original && <Panel title={`Original action ${original.actionId}`} aria-label={`Original action ${original.actionId}`} actions={<StatusBadge tone={original.state === "committed" ? "success" : "warning"}>{original.state.replaceAll("_", " ")}</StatusBadge>}><p className={styles.identity}>Operation {original.operationId}</p><p className={styles.identity}>Task {original.taskId}</p>{original.receipt ? <Disclosure summary="Exact original receipt"><p>{original.receipt.typeId} · version {original.receipt.version}</p><pre className={styles.receipt}>{JSON.stringify(original.receipt.payload, null, 2)}</pre></Disclosure> : <Notice title="Original outcome remains unresolved">This read cannot authorize a replacement effect.</Notice>}</Panel>}
  </Panel>;
}
export function ActionOriginalsHost({ workspaces, capture, contextKey, checking = false, transport: requests = transport }: { workspaces: ProductWorkspace[]; capture(): ContextLease; contextKey: string; checking?: boolean; transport?: AgentTransport }) {
  const [selected, setSelected] = useState(workspaces[0]?.id ?? ""), [refresh, setRefresh] = useState(0), [page, setPage] = useState<string | null>(null);
  const workspace = workspaces.find(row => row.id === selected), key = JSON.stringify([contextKey, workspace?.id, workspace?.visibilityVersion, workspace?.sourceGeneration]);
  const [intent, setIntent] = useState<{ key: string; entry: AgentActionOriginalSummary | null; revision: number }>({ key: "", entry: null, revision: 0 });
  const [state, setState] = useState<{ key: string; entries: AgentActionOriginalSummary[]; original: AgentActionOriginal | null; pending: boolean; problem: string; next: string | null }>({ key: "", entries: [], original: null, pending: false, problem: "", next: null });
  const owner = useRef<HTMLDivElement>(null);
  const focused = useRef<{ key: string; action: string } | null>(null);
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const button = target?.closest<HTMLButtonElement>("button[data-original-action]");
      if (!button || !owner.current?.contains(button)) { focused.current = null; return; }
      focused.current = { key, action: button.dataset.originalAction! };
    };
    // An intervening user action owns focus, including actions while its old row is absent.
    const supersede = (event: PointerEvent | KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const button = target?.closest<HTMLButtonElement>("button[data-original-action]");
      const activation = event instanceof PointerEvent || event.key === "Enter" || event.key === " ";
      if (activation && button && owner.current?.contains(button)) {
        focused.current = { key, action: button.dataset.originalAction! };
        return;
      }
      focused.current = null;
    };
    document.addEventListener("focusin", remember);
    document.addEventListener("pointerdown", supersede, true);
    document.addEventListener("keydown", supersede, true);
    return () => {
      document.removeEventListener("focusin", remember);
      document.removeEventListener("pointerdown", supersede, true);
      document.removeEventListener("keydown", supersede, true);
    };
  }, [key]);
  useLayoutEffect(() => {
    if (checking || state.pending || state.key !== key) return;
    const prior = focused.current;
    if (!prior || prior.key !== key) { focused.current = null; return; }
    if (!state.entries.some(entry => `${entry.taskId}:${entry.actionId}` === prior.action)) { focused.current = null; return; }
    if (document.activeElement !== document.body && document.activeElement !== document.documentElement) return;
    const button = owner.current?.querySelector<HTMLButtonElement>(`button[data-original-action="${CSS.escape(prior.action)}"]`);
    if (button) button.focus({ preventScroll: true });
  }, [checking, state, key]);
  useEffect(() => {
    if (!workspace) return;
    if (checking) {
      setState({ key, entries: [], original: null, pending: true, problem: "", next: null });
      return;
    }
    const lease = capture(), controller = new AbortController(), context: ContextLease = { context: lease.context, signal: AbortSignal.any([lease.signal, controller.signal]), isCurrent: () => lease.isCurrent() && !controller.signal.aborted };
    const target: AgentAuthorityTarget = { kind: "workspace", tenantId: workspace.tenantId, workspaceId: workspace.id };
    setState(old => ({ key, entries: old.key === key ? old.entries : [], original: old.key === key && intent.key === key && intent.entry?.actionId === old.original?.actionId ? old.original : null, pending: true, problem: "", next: null }));
    void (async () => {
      try {
        // Only a changed final publication witness retries this bounded read-only view.
        for (let attempt = 0; attempt < 2; attempt++) {
          const witnesses = new Map<string, AgentOriginalPublicationWitness>();
          const remember = (witness: AgentOriginalPublicationWitness) => witnesses.set(witness.taskId + ":" + witness.actionId, witness);
          const readOriginal = async (entry: AgentActionOriginalSummary) => {
            const original = await requests.request({ method: "GET", path: `/agent-tasks/${encodeURIComponent(entry.taskId)}/actions/${encodeURIComponent(entry.actionId)}/outcome`, context, decode: agentActionOriginalSchema.parse,
              onOriginalPublication: value => {
                const witness = agentOriginalPublicationWitnessSchema.parse(value === null ? null : JSON.parse(value));
                if (witness.taskId !== entry.taskId || witness.actionId !== entry.actionId) throw Error("Original publication identity differs.");
                remember(witness);
              } });
            if (original.taskId !== entry.taskId || original.actionId !== entry.actionId || original.operationId !== entry.operationId) throw Error("The original identity differs from the selected action.");
            return original;
          };
          let selectedOriginal: AgentActionOriginal | null = intent.entry && intent.key === key ? await readOriginal(intent.entry) : null;
          const entries: AgentActionOriginalSummary[] = [], seen = new Set<string>(); let cursor = page;
          // A mounted page performs at most25 independently authorized bounded reads.
          for (let count = 0; count < 25; count++) {
            const query = new URLSearchParams({ target: agentTargetQuery(target) }); if (cursor) query.set("cursor", cursor);
            const result = await requests.request({ method: "GET", path: `/agent-tasks/originals?${query}`, context, decode: agentActionOriginalListSchema.parse });
            entries.push(...result.entries); if (result.publicationWitness) remember(result.publicationWitness); cursor = result.nextCursor;
            if (!cursor) break;
            if (seen.has(cursor)) throw Error("Original history cursor repeated."); seen.add(cursor);
          }
          if (selectedOriginal && intent.entry) selectedOriginal = await readOriginal(intent.entry);
          // One bounded server check revalidates every exact-authorized read, then
          // fences the whole view synchronously after its final compiled await.
          // No further await can first publish a now-withdrawn summary or detail.
          if (witnesses.size) {
            const query = new URLSearchParams({ target: agentTargetQuery(target), publication: JSON.stringify([...witnesses.values()]) });
            try {
              await requests.request({ method: "GET", path: `/agent-tasks/originals?${query}`, context, decode: agentOriginalPublicationCurrentSchema.parse });
            } catch (failure) {
              if (attempt === 0 && failure instanceof RequestError && failure.status === 409) {
                if (context.isCurrent()) setState({ key, entries: [], original: null, pending: true, problem: "", next: null });
                continue;
              }
              throw failure;
            }
          }
          if (context.isCurrent()) setState({ key, entries, original: selectedOriginal, pending: false, problem: "", next: cursor });
          break;
        }
      } catch (failure) {
        if (context.isCurrent()) {
          setState({ key, entries: [], original: null, pending: false, problem: failure instanceof Error ? failure.message : "Original action history could not be read.", next: null });
          if (intent.key === key && intent.entry && failure instanceof RequestError && [403, 404, 409, 410].includes(failure.status)) {
            // A denied selected action cannot suppress independently authorized originals.
            setPage(null);
            setIntent(old => ({ key, entry: null, revision: old.revision + 1 }));
          }
        }
      }
    })();
    return () => controller.abort();
  }, [key, refresh, page, requests, intent, checking]);
  useEffect(() => { setPage(null); }, [key]);
  useEffect(() => {
    const timer = window.setInterval(() => setIntent(old => ({ ...old, revision: old.revision + 1 })), 15_000);
    return () => clearInterval(timer);
  }, []);
  const visible = !checking && state.key === key && workspace ? state : { entries: [], original: null, pending: true, problem: "", next: null };
  return <div ref={owner} className={styles.page}><FormField id="original-action-workspace" label="Action original workspace">{props => <Select {...props} value={selected} options={workspaces.map(row => ({ value: row.id, label: row.name }))} onValueChange={setSelected} />}</FormField>{workspace && <ActionOriginals {...visible} onRefresh={() => { setIntent(old => ({ key, entry: old.key === key ? old.entry : null, revision: old.revision + 1 })); setRefresh(value => value + 1); }} onRead={entry => setIntent(old => ({ key, entry, revision: old.revision + 1 }))} onEarlier={visible.next ? () => { setIntent(old => ({ key, entry: null, revision: old.revision + 1 })); setPage(visible.next); } : undefined} />}</div>;
}
