import { Button, FormField, Input, Notice, Panel, Spinner, StatusBadge, Table } from "@airline/ui";
import { useGlobalModuleContext, type GlobalModuleContext } from "../../platform/module-context";
import { useAdministration } from "./use-administration";
import styles from "./Administration.module.css";

function actionLabel(action: string) {
  if (action === "tenant.created") return "Tenant created";
  if (action === "membership.provisioned-offline") return "Initial administrator assigned";
  return "Administration updated";
}
export function AdministrationView({ context }: { context: GlobalModuleContext }) {
  const model = useAdministration(context);
  const visibleCreated = model.created && model.data?.tenants.some(tenant => tenant.id === model.created!.id);
  return <div className={styles.page}>
    <header className={styles.heading}><div><p className={styles.eyebrow}>Platform</p><h1>Administration</h1><p>Manage your customer tenants and review recent activity.</p></div><Button variant="secondary" disabled={model.loading} onClick={() => void model.refresh()}>Refresh tenants</Button></header>
    {model.message && <Notice tone="warning" title="Administration update">{model.message}</Notice>}
    {model.data && model.uncertainTenants.map((name, index) => <Notice key={`${index}:${name}`} tone="warning" title="Tenant creation not confirmed">{`Tenant creation could not be confirmed for “${name}”. Review your tenant list before creating another tenant.`}</Notice>)}
    {visibleCreated && <Panel title="Tenant created" description={`${model.created!.name} is ready for workspace setup.`}><StatusBadge tone="success">You are the initial tenant administrator</StatusBadge></Panel>}
    <div className={styles.columns}>
      {model.data?.operator && model.data.deploymentMode === "shared" && <Panel title="Create a tenant" description="Your account will be its initial administrator."><form onSubmit={event => { event.preventDefault(); void model.create(); }} className={styles.form}><FormField id="tenant-name" label="Tenant name" hint="Use the customer or airline name.">{props => <Input {...props} value={model.name} onChange={event => model.editName(event.target.value)} required maxLength={120} autoComplete="off" />}</FormField><Button type="submit" disabled={model.pending || !model.name.trim()}>{model.pending ? "Creating tenant…" : "Create tenant"}</Button></form></Panel>}
      <Panel title="Your tenants" description="Only tenants available to your current account appear here.">
        {model.loading ? <Spinner label="Loading your tenants" /> : !model.data?.tenants.length ? <Notice title="No tenants yet">A platform operator can create your first tenant.</Notice> : <Table caption="Accessible tenants"><thead><tr><th scope="col">Tenant</th><th scope="col">Your role</th></tr></thead><tbody>{model.data.tenants.map(tenant => <tr key={tenant.id}><td>{tenant.name}</td><td><StatusBadge>{tenant.role === "tenant-admin" ? "Administrator" : "Member"}</StatusBadge></td></tr>)}</tbody></Table>}
      </Panel>
    </div>
    {model.audit && <Panel title="Recent tenant activity"><Table caption="Tenant history"><thead><tr><th scope="col">Activity</th><th scope="col">Performed by</th><th scope="col">When</th></tr></thead><tbody>{model.audit.entries.map((entry, index) => <tr key={`${entry.created}:${index}`}><td>{actionLabel(entry.action)}</td><td>{entry.actorId === context.identity.actorId ? context.identity.name : entry.actorId === "offline-provisioning" ? "Deployment administrator" : "Tenant administrator"}</td><td>{new Date(entry.created).toLocaleString()}</td></tr>)}</tbody></Table></Panel>}
  </div>;
}
export default function Administration() { return <AdministrationView context={useGlobalModuleContext()} />; }
