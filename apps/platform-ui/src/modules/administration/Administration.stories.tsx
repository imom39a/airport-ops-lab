import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { OperationalContext } from "@airline/operational-client";
import { AdministrationView } from "./index";
import type { GlobalModuleContext } from "../../platform/module-context";
import { CatalogEnvironment, catalogBootstrap, catalogScope, catalogTransport } from "../../catalog/runtime";
const meta = { title: "App/Administration/Tasks", component: AdministrationView, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual tenant overview, workspace setup, access grants and withdrawal, invitations and history. Switch tabs to inspect the forms. Reads decode synthetic fixtures; submissions return local feedback." } } } } satisfies Meta<typeof AdministrationView>;
export default meta;
type Story = StoryObj<typeof Preview>;
function Preview({ redeem = false, empty = false }: { redeem?: boolean; empty?: boolean }) {
  const [operations] = useState(() => new OperationalContext({ ...catalogScope, runId: null, moduleId: "workspace-admin" }));
  const [context] = useState<GlobalModuleContext>(() => ({ moduleId: "workspace-admin", identity: catalogBootstrap.identity, contextKey: "synthetic-administration", scopeRevision: "catalog", ...(redeem ? { purpose: "invitation-redemption" } : {}), selectScope: () => {}, operations, transport: catalogTransport(empty ? { "/platform/view": { operator: true, deploymentMode: "shared", tenants: [], workspaces: [] } } : {}), refreshAccess: async () => {}, returnDestination: { path: "/workspaces/catalog-workspace/station-board", label: "Station Board", available: true } }));
  useEffect(() => () => operations.close(), [operations]);
  return <AdministrationView context={context} />;
}
export const Overview: Story = { render: () => <CatalogEnvironment><Preview /></CatalogEnvironment> };
export const NoTenants: Story = { render: () => <CatalogEnvironment><Preview empty /></CatalogEnvironment> };
export const InvitationRedemption: Story = { render: () => <CatalogEnvironment><Preview redeem /></CatalogEnvironment> };
