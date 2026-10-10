import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, FormField, Notice, Select, Spinner, StatusBadge } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { SchemaAdministrationController } from "./schema-controller";
import { SchemaAdministration } from "./SchemaAdministration";
import { OperationalFields } from "./OperationalFields";
import styles from "./Fields.module.css";

export default function CustomerFields() {
  const context = useModuleContext(), [controller, setController] = useState<SchemaAdministrationController>();
  useEffect(() => {
    const owned = new SchemaAdministrationController({ workspace: context.workspace, transport: context.transport, capture: () => context.operations.capture(), refreshAccess: context.refreshAccess, storage: context.featureStorage });
    setController(owned); void owned.start(); return owned.dispose;
  }, [context.contextKey, context.transport, context.operations]);
  return controller ? <FieldsView controller={controller} /> : <Spinner label="Opening Customer fields" />;
}
export function FieldsView({ controller, records = <OperationalFields /> }: { controller: SchemaAdministrationController; records?: ReactNode }) {
  const context = useModuleContext(), state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  return <section className={styles.page}>
    <header className={styles.heading}><div><h1>Customer fields</h1><p>{context.workspace.name} · {context.workspace.mode} · {context.workspace.airlines.join(", ")} / {context.workspace.stations.join(", ")}</p></div><div className={styles.actions}><StatusBadge>{state.context ? `Schema ${state.context.activeRevision}` : "Context unavailable"}</StatusBadge><Button variant="secondary" disabled={state.loading} onClick={() => void controller.refresh()}>Refresh fields</Button></div></header>
    {state.problem && <Notice tone="danger" title="Schema update">{state.problem}</Notice>}
    {state.loading && !state.context && <Spinner label="Loading schema administration" />}
    {records}
    {state.context && <>
      <FormField id="schema-source-installation" label="Source installation">{props => <Select {...props} value={state.namespace || state.context!.installation.namespace} options={(state.context!.installations?.length ? state.context!.installations : [state.context!.installation]).map(installation => ({ value: installation.namespace, label: `${installation.namespace} · ${installation.environment}` }))} onValueChange={controller.chooseInstallation} />}</FormField>
      <p className={styles.hint}>Metadata administration is separate from explicit installation preview, field access, approved references and upstream action permissions.</p>
      {state.context.canAdmin && state.registry ? <SchemaAdministration state={state} controller={controller} /> : <Notice title="Read-only field access">Your current role does not include schema administration.</Notice>}
    </>}
  </section>;
}
