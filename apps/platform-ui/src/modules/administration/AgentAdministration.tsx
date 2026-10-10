import { useState } from "react";
import { Panel, Spinner, Table, Tabs, TabsContent, TabsList, TabsTrigger } from "@airline/ui";
import type { AgentAuthorityTarget } from "@airline/contracts";
import type { GlobalModuleContext } from "../../platform/module-context";
import { AgentWorkbench } from "./AgentWorkbench";
import { useAdministrationAgent } from "./use-administration-agent";
import { AccountDirectory, useAccountDirectory } from "./AccountDirectory";
import { ReturnDestination } from "./ReturnDestination";
import styles from "./Administration.module.css";

export function AgentAdministration({ context }: { context: GlobalModuleContext }) {
  const model = useAdministrationAgent(context), [tab, setTab] = useState("agent");
  const target: AgentAuthorityTarget | undefined = model.targetKey ? JSON.parse(model.targetKey) : undefined;
  const directory = useAccountDirectory(context, target, !!model.inspection?.operator);
  return <div className={styles.page}>
    <header className={styles.heading}><div><p className={styles.eyebrow}>Platform</p><h1>Administration</h1><p>Ask the agent to manage employees, tenants, workspaces and access. Review its plan and inspect the results.</p></div><ReturnDestination context={context} /></header>
    <Tabs value={tab} onValueChange={setTab}><TabsList aria-label="Administration tasks"><TabsTrigger value="agent">Agent</TabsTrigger><TabsTrigger value="inspection">Inspect</TabsTrigger></TabsList>
      <TabsContent value="agent"><AgentWorkbench model={model} /></TabsContent>
      <TabsContent value="inspection"><div className={styles.page}>
        <AccountDirectory model={directory} />
        <Panel title="Current configuration" description="These scopes reflect your current account access. Ask the agent to configure a tenant, workspace, membership or grant.">
          {model.loading && <Spinner label="Reading current configuration" />}
          {model.inspection && <><Table caption="Accessible tenants"><thead><tr><th scope="col">Tenant</th><th scope="col">Role</th><th scope="col">Identity</th></tr></thead><tbody>{model.inspection.tenants.map(tenant => <tr key={tenant.id}><td>{tenant.name}</td><td>{tenant.role}</td><td className={styles.identifier}>{tenant.id}</td></tr>)}</tbody></Table><Table caption="Accessible workspaces"><thead><tr><th scope="col">Workspace</th><th scope="col">Mode</th><th scope="col">Scope</th><th scope="col">Role</th></tr></thead><tbody>{model.inspection.workspaces.map(workspace => <tr key={workspace.id}><td>{workspace.name}<p className={styles.identifier}>{workspace.id}</p></td><td>{workspace.mode}</td><td>{workspace.airlines.join(", ")} / {workspace.stations.join(", ")}</td><td>{workspace.role}</td></tr>)}</tbody></Table></>}
        </Panel>
      </div></TabsContent>
    </Tabs>
  </div>;
}
