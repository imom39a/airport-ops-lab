import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { OperationalContext } from "@airline/operational-client";
import { AdministrationView } from "./index";
import type { GlobalModuleContext } from "../../platform/module-context";
import { CatalogEnvironment, catalogBootstrap, catalogScope, catalogTransport } from "../../catalog/runtime";
import { AgentAdministration } from "./AgentAdministration";
import { ADMINISTRATION_PERMISSIONS } from "./catalog-agent-fixtures";
const meta = { title: "App/Administration/Tasks", component: AdministrationView, subcomponents: { AgentAdministration }, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual named Administration entry. Agent is primary; Inspect contains read-only identities and current configuration. Dedicated Agent stories cover clarification, approval, secure input, pending execution, receipts and recovery. Catalog reads stay synthetic and all writes return local preview feedback." } } } } satisfies Meta<typeof AdministrationView>;
export default meta;
type Story = StoryObj<typeof Preview>;
function Preview({ redeem = false, empty = false }: { redeem?: boolean; empty?: boolean }) {
  const [operations] = useState(() => new OperationalContext({ ...catalogScope, runId: null, moduleId: "workspace-admin" }));
  const [context] = useState<GlobalModuleContext>(() => ({ moduleId: "workspace-admin", identity: catalogBootstrap.identity, contextKey: "synthetic-administration", scopeRevision: "catalog", ...(redeem ? { purpose: "invitation-redemption" } : {}), selectScope: () => {}, operations, transport: catalogTransport({ ...(empty ? { "/platform/view": { operator: true, deploymentMode: "shared", tenants: [], workspaces: [] } } : {}), "/platform/agent-tasks": { tasks: [] }, "/platform/agent-catalog": { modelConfigured: true, catalog: { contractVersion: 1, authorityTarget: { kind: "platform" }, profiles: [], installations: [{ contractVersion: 1, id: "catalog-installation", authorityTarget: { kind: "platform" }, profileId: "administration.v1", profileVersion: 1, agentActorId: "catalog-agent", enabled: true, revision: 1 }], permissions: ADMINISTRATION_PERMISSIONS } } }), refreshAccess: async () => {}, returnDestination: { path: "/workspaces/catalog-workspace/station-board", label: "Station Board", available: true } }));
  useEffect(() => () => operations.close(), [operations]);
  return <AdministrationView context={context} />;
}
export const Overview: Story = { render: () => <CatalogEnvironment consoleFrame><Preview /></CatalogEnvironment> };
export const NoTenants: Story = { render: () => <CatalogEnvironment consoleFrame><Preview empty /></CatalogEnvironment> };
export const InvitationRedemption: Story = { render: () => <CatalogEnvironment consoleFrame><Preview redeem /></CatalogEnvironment> };
