import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ShellView } from "./Shell";
import { OverviewView } from "./Overview";
import { CurrentClient } from "./CurrentClient";
import { useModuleContext } from "./module-context";
import { CatalogEnvironment, catalogActionMessage, catalogBootstrap } from "../catalog/runtime";
import type { PlatformState } from "./context";
const meta = { title: "App/Platform/Shell and overview", component: ShellView, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual responsive application shell, workspace picker, navigation, account menu, theme control, current client strip and overview. Live admission and access refresh remain in the production adapter." } } } } satisfies Meta<typeof ShellView>;
export default meta;
type Story = StoryObj<typeof Preview>;
function Preview({ phase = "ready", empty = false }: { phase?: PlatformState["phase"]; empty?: boolean }) {
  const { naming } = useModuleContext(), [workspaceId, setWorkspaceId] = useState<string | undefined>(empty ? undefined : "catalog-workspace"), [message, setMessage] = useState<string>();
  const state: PlatformState = { phase, workspaceId, bootstrap: empty ? { ...catalogBootstrap, workspaces: [] } : catalogBootstrap, checking: false, ending: false, generation: 1, message: phase === "failed" || phase === "unavailable" ? "Synthetic service is temporarily unavailable." : message };
  return <ShellView state={state} realm="named" onSelect={setWorkspaceId} onRefresh={() => setMessage(catalogActionMessage)} onLogout={() => setMessage(catalogActionMessage)} currentClient={!empty && <CurrentClient owner={naming} workspaceId="catalog-workspace" scopeKey="catalog" setupAvailable />}><OverviewView state={state} /></ShellView>;
}
export const Workspace: Story = { render: () => <CatalogEnvironment fullscreen><Preview /></CatalogEnvironment> };
export const NoWorkspace: Story = { render: () => <CatalogEnvironment fullscreen><Preview empty /></CatalogEnvironment> };
export const Loading: Story = { render: () => <CatalogEnvironment fullscreen><Preview phase="loading" /></CatalogEnvironment> };
export const Failed: Story = { render: () => <CatalogEnvironment fullscreen><Preview phase="failed" /></CatalogEnvironment> };
export const Unavailable: Story = { render: () => <CatalogEnvironment fullscreen><Preview phase="unavailable" /></CatalogEnvironment> };
