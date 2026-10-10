import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useParams } from "react-router";
import { Button, FormField, Notice, Panel, Select, Spinner, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { SourcesController } from "./controller";
import { SourceConnectionCard } from "./SourceConnectionCard";
import { SourceObservations } from "./SourceObservations";
import { SourceRequests } from "./SourceRequests";
import { SourceRequestsController } from "./requests-controller";
import { SourceEvidenceController } from "./evidence-controller";
import { SourceAudit, SourceReconciliation } from "./SourceAdministration";
import { connectionLabel } from "./presentation";
import styles from "./Sources.module.css";

type SourceTask = "observations" | "connections" | "requests" | "audit";

export default function Sources() {
  const context = useModuleContext(), [controller, setController] = useState<SourcesController>();
  useEffect(() => {
    const owned = new SourcesController({ workspaceId: context.workspace.id, transport: context.transport, capture: () => context.operations.capture(), refreshAccess: context.refreshAccess });
    setController(owned); void owned.start(); return owned.dispose;
  }, [context.contextKey, context.transport, context.operations]);
  return controller ? <SourcesView controller={controller} /> : <Spinner label="Opening Sources" />;
}

export function SourcesView({ controller }: { controller: SourcesController }) {
  const context = useModuleContext(), navigate = useNavigate(), destination = useParams()["*"] ?? "";
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot), refreshButton = useRef<HTMLButtonElement>(null), [baseTask, setBaseTask] = useState<"observations" | "connections">("observations");
  const [tasks, setTasks] = useState<{ requests: SourceRequestsController; evidence: SourceEvidenceController }>();
  useEffect(() => {
    const requests = new SourceRequestsController({ workspaceId: context.workspace.id, tenantId: context.workspace.tenantId, actorId: context.actorId, transport: context.transport, capture: () => context.operations.capture(), captureNaming: () => context.naming.capture(), originals: context.originals, sources: controller, refreshAccess: context.refreshAccess });
    const evidence = new SourceEvidenceController({ workspaceId: context.workspace.id, tenantId: context.workspace.tenantId, actorId: context.actorId, transport: context.transport, capture: () => context.operations.capture(), sources: controller, refreshAccess: context.refreshAccess });
    setTasks({ requests, evidence }); return () => { requests.dispose(); evidence.dispose(); };
  }, [context.contextKey, context.transport, context.operations, context.originals, context.naming, controller]);
  const selection = destination.match(/^connections\/([^/]+)$/)?.[1];
  const task: SourceTask = destination === "requests" || destination === "audit" ? destination : selection ? "connections" : baseTask;
  const malformed = !!destination && !selection && destination !== "requests" && destination !== "audit";
  useLayoutEffect(() => {
    tasks?.requests.setActive(task === "requests");
    tasks?.evidence.setTask(task === "requests" || task === "audit" ? task : null);
  }, [tasks, task]);
  const connections = selection ? state.catalog?.connections.filter(connection => connection.id === selection) ?? [] : state.catalog?.connections ?? [];
  const base = `/workspaces/${encodeURIComponent(context.workspace.id)}/sources`;
  const chooseTask = (value: string) => {
    if (value !== "observations" && value !== "connections" && value !== "requests" && value !== "audit") return;
    tasks?.requests.setActive(value === "requests");
    tasks?.evidence.setTask(value === "requests" || value === "audit" ? value : null);
    if (value === "requests" || value === "audit") navigate(`${base}/${value}`);
    else { setBaseTask(value); navigate(base); }
  };
  return <section className={styles.page}>
    <header className={styles.heading}><div><h1>Sources</h1><p>{context.workspace.name} · {context.workspace.mode} · {context.workspace.airlines.join(", ")} / {context.workspace.stations.join(", ")}</p></div><div className={styles.actions}><StatusBadge tone={state.delivery === "Current" ? "success" : "warning"}>{state.delivery}</StatusBadge><Button ref={refreshButton} variant="secondary" disabled={state.loading} onClick={() => void controller.refresh()}>Refresh observations</Button></div></header>
    {state.problem && <Notice tone="warning" title="Source update">{state.problem}</Notice>}
    {state.loading && !state.view && <Spinner label="Loading current source observations" />}
    {context.workspace.mode !== "connected" && <Notice title="Connected source required">Use an approved connected workspace for source administration. Demo simulation and training remain explicit workspace tasks.</Notice>}
    {state.view && state.catalog && <>
      {!state.view.canAdmin && <Notice title="Read-only source access">Your current grant permits these observations. Connection administration is unavailable.</Notice>}
      <Tabs value={task} onValueChange={chooseTask}><TabsList aria-label="Sources tasks"><TabsTrigger value="observations">Observations</TabsTrigger><TabsTrigger value="connections">Connections</TabsTrigger><TabsTrigger value="requests" disabled={!tasks}>Requests</TabsTrigger><TabsTrigger value="audit" disabled={!tasks || !state.view.canAdmin}>Audit</TabsTrigger></TabsList>
        <TabsContent value="observations"><SourceObservations view={state.view} refreshButton={refreshButton} /></TabsContent>
        <TabsContent value="connections"><div className={styles.stack}>
          {state.view.canAdmin && <Panel title="Prepare an approved source"><form className={styles.prepare} onSubmit={event => { event.preventDefault(); void controller.create(); }}><FormField id="source-approved-profile" label="Approved profile">{props => <Select {...props} value={state.profileId || undefined} options={state.catalog!.profiles.map(profile => ({ value: profile.id, label: profile.label }))} placeholder="Choose an approved profile" onValueChange={profileId => controller.chooseProfile(profileId)} />}</FormField><Button type="submit" loading={state.createPending} disabled={!state.profileId}>Create prepared connection</Button></form>{state.createFeedback && <Notice tone={state.createFeedback.tone} title="Source preparation result">{state.createFeedback.text}</Notice>}</Panel>}
          <Panel title="Choose an exact connection"><FormField id="source-exact-connection" label="Source connection">{props => <Select {...props} value={selection} options={state.catalog!.connections.map(connection => ({ value: connection.id, label: connectionLabel(connection) }))} placeholder="All current connections" disabled={!state.catalog!.connections.length} onValueChange={id => navigate(`${base}/connections/${encodeURIComponent(id)}`)} />}</FormField>{selection && <Button variant="ghost" onClick={() => navigate(base)}>Show all connections</Button>}</Panel>
          {(malformed || selection && !connections.length) && <Notice tone="warning" title="Exact connection unavailable">This exact source connection is unavailable in the current workspace. Choose a currently authorized connection.</Notice>}
          {!selection && !malformed && !connections.length && <Notice title="No prepared connections">Select an approved profile to prepare your first source.</Notice>}
          {!malformed && connections.map(connection => state.drafts[connection.id] && <SourceConnectionCard key={connection.id} connection={connection} catalog={state.catalog!} draft={state.drafts[connection.id]!} canAdmin={state.view!.canAdmin} controller={controller} />)}
        </div></TabsContent>
        <TabsContent value="requests">{tasks && <div className={styles.stack}><SourceRequests controller={tasks.requests} /><SourceReconciliation controller={tasks.evidence} /></div>}</TabsContent>
        <TabsContent value="audit">{tasks && <SourceAudit controller={tasks.evidence} />}</TabsContent>
      </Tabs>
    </>}
  </section>;
}
