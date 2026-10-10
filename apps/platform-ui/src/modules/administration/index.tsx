import { useState } from "react";
import { Button, FormField, Input, Notice, Panel, Select, Spinner, StatusBadge, Table, Tabs, TabsList, TabsTrigger, TabsContent } from "@airline/ui";
import { useGlobalModuleContext, type GlobalModuleContext } from "../../platform/module-context";
import { useAdministration } from "./use-administration";
import { useAccessAdministration } from "./use-access-administration";
import { AdministrationAccess } from "./AdministrationAccess";
import { WorkspaceSetup } from "./WorkspaceSetup";
import { InvitationRedemption } from "./InvitationRedemption";
import { ReturnDestination } from "./ReturnDestination";
import { AgentAdministration } from "./AgentAdministration";
import styles from "./Administration.module.css";

function actionLabel(action: string) {
  if (action === "tenant.created") return "Tenant created";
  if (action === "membership.provisioned-offline") return "Initial administrator assigned";
  if (action === "workspace.created") return "Workspace created";
  if (action === "membership.granted") return "Tenant membership saved";
  if (action === "workspace.granted") return "Workspace grant saved";
  if (action === "workspace.invited") return "Workspace invitation created";
  if (action === "invitation.redeemed") return "Invitation redeemed";
  if (action === "membership.revoked" || action === "workspace.revoked") return "Access withdrawn";
  return "Administration updated";
}
export function AdministrationView({ context }: { context: GlobalModuleContext }) {
  return context.purpose === "invitation-redemption" ? <InvitationRedemption context={context} /> : context.transport.realm === "named" ? <AgentAdministration context={context} /> : <AdministrationHome context={context} />;
}
function AdministrationHome({ context }: { context: GlobalModuleContext }) {
  const model = useAdministration(context);
  const access = useAccessAdministration(context, model.data), [task, setTask] = useState("overview");
  const visibleCreated = model.created && model.data?.tenants.some(tenant => tenant.id === model.created!.id);
  const tenantForm = model.data?.operator && model.data.deploymentMode === "shared" && <Panel title="Create a tenant" description="Your account will be its initial administrator."><form onSubmit={event => { event.preventDefault(); void model.create(); }} className={styles.form}><FormField id="tenant-name" label="Tenant name" hint="Use the customer or airline name.">{props => <Input {...props} value={model.name} onChange={event => model.editName(event.target.value)} required maxLength={120} autoComplete="off" />}</FormField><Button type="submit" disabled={model.pending || !model.name.trim()}>{model.pending ? "Creating tenant…" : "Create tenant"}</Button></form></Panel>;
  return <div className={styles.page}>
    <header className={styles.heading}><div><p className={styles.eyebrow}>Platform</p><h1>Administration</h1><p>Manage employee accounts, customer tenants, workspace access and recent activity.</p></div><div className={styles.headingActions}><ReturnDestination context={context} /><Button variant="secondary" disabled={model.loading} onClick={() => void model.refresh()}>Refresh tenants</Button></div></header>
    {model.message && <Notice tone="warning" title="Administration update">{model.message}</Notice>}
    {model.data && model.uncertainTenants.map((name, index) => <Notice key={`${index}:${name}`} tone="warning" title="Tenant creation not confirmed">{`Tenant creation could not be confirmed for “${name}”. Review your tenant list before creating another tenant.`}</Notice>)}
    {visibleCreated && <Panel title="Tenant created" description={`${model.created!.name} is ready for workspace setup.`}><StatusBadge tone="success">You are the initial tenant administrator</StatusBadge></Panel>}
    {access.readProblem && <Notice tone="warning" title="Access update">{access.readProblem}</Notice>}
    {model.data && access.uncertain.filter(value => value.action !== "redeem").map(value => <Notice key={value.id} tone="warning" title="Administration save not confirmed">{`${value.description} could not be confirmed in its original scope. Review current access and history before submitting another save.`}</Notice>)}
    {access.created && model.data && access.created.tenantId === access.tenantId && <Panel title="Workspace setup result" description={`${access.created.name} was created. Operating grants remain explicit.`}><StatusBadge tone="success">Workspace created</StatusBadge></Panel>}
    {model.data && Object.entries(access.feedback).map(([action, feedback]) => feedback && feedback.tenantId === access.tenantId && (action === "workspace" || feedback.workspaceId === access.workspaceId) ? <Notice key={action} tone="success" title="Administration save confirmed">{feedback.text}</Notice> : null)}
    <div className={styles.columns}>
      <Panel title="Your tenants" description="Only tenants available to your current account appear here.">
        {model.loading ? <Spinner label="Loading your tenants" /> : !model.data?.tenants.length ? <Notice title="No tenants yet">A platform operator can create your first tenant.</Notice> : <Table caption="Accessible tenants"><thead><tr><th scope="col">Tenant</th><th scope="col">Your role</th></tr></thead><tbody>{model.data.tenants.map(tenant => <tr key={tenant.id}><td>{tenant.name}</td><td><StatusBadge>{tenant.role === "tenant-admin" ? "Administrator" : "Member"}</StatusBadge></td></tr>)}</tbody></Table>}
      </Panel>
      {model.data && <Panel title="Administration context" description="Selections scope this task and keep your original Station destination separate."><FormField id="administration-tenant" label="Customer tenant">{props => <Select {...props} value={access.tenantId ?? undefined} options={model.data!.tenants.map(tenant => ({ value: tenant.id, label: tenant.name }))} disabled={!model.data!.tenants.length} placeholder="Choose a tenant" onValueChange={access.chooseTenant} />}</FormField><FormField id="administration-workspace" label="Administration workspace">{props => <Select {...props} value={access.workspace?.id} options={access.tenantWorkspaces.map(workspace => ({ value: workspace.id, label: workspace.name }))} disabled={!access.tenantWorkspaces.length} placeholder="Choose a workspace" onValueChange={access.chooseWorkspace} />}</FormField>{access.workspace && <p className={styles.preview}>{access.workspace.mode} · {access.workspace.airlines.join(", ")} / {access.workspace.stations.join(", ")} · {access.workspace.role}</p>}</Panel>}
    </div>
    {model.data && <Tabs value={task} onValueChange={setTask}><TabsList aria-label="Administration tasks"><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="access">Access</TabsTrigger>{(model.data.operator || access.tenantAdmin) && <TabsTrigger value="setup">Setup</TabsTrigger>}</TabsList>
      <TabsContent value="overview"><div className={styles.columns}>{tenantForm}<Panel title="Accessible workspaces" description="Workspace discovery supports administration. It does not assign an operating grant.">{access.tenantWorkspaces.length ? <Table caption="Tenant workspaces"><thead><tr><th scope="col">Workspace</th><th scope="col">Mode</th><th scope="col">Scope</th></tr></thead><tbody>{access.tenantWorkspaces.map(workspace => <tr key={workspace.id}><td>{workspace.name}</td><td>{workspace.mode}</td><td>{workspace.airlines.join(", ")} / {workspace.stations.join(", ")}</td></tr>)}</tbody></Table> : <Notice title="No workspaces yet">A tenant administrator can create a bounded workspace in Setup.</Notice>}</Panel></div></TabsContent>
      <TabsContent value="setup"><div className={styles.columns}>{tenantForm}<WorkspaceSetup model={access} /></div></TabsContent>
      <TabsContent value="access"><AdministrationAccess model={access} /></TabsContent>
    </Tabs>}
    {model.audit && <Panel title="Recent tenant activity"><Table caption="Tenant history"><thead><tr><th scope="col">Activity</th><th scope="col">Performed by</th><th scope="col">When</th></tr></thead><tbody>{model.audit.entries.map((entry, index) => <tr key={`${entry.created}:${index}`}><td>{actionLabel(entry.action)}</td><td>{entry.actorId === context.identity.actorId ? context.identity.name : entry.actorId === "offline-provisioning" ? "Deployment administrator" : "Tenant administrator"}</td><td>{new Date(entry.created).toLocaleString()}</td></tr>)}</tbody></Table></Panel>}
  </div>;
}
export default function Administration() { return <AdministrationView context={useGlobalModuleContext()} />; }
