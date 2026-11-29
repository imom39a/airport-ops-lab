import { useMemo, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ShellView } from "./Shell";
import { OverviewView } from "./Overview";
import { CurrentClient } from "./CurrentClient";
import { useModuleContext } from "./module-context";
import { CatalogEnvironment, catalogActionMessage, catalogBootstrap } from "../catalog/runtime";
import type { PlatformState } from "./context";
import type { NamingController, NamingFrame } from "../runtime/naming";
const meta = { title: "App/Platform/Shell and overview", component: ShellView, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual responsive application shell, workspace picker, navigation, account menu, theme control, current client strip and overview. Live admission and access refresh remain in the production adapter." } } } } satisfies Meta<typeof ShellView>;
export default meta;
/** useSyncExternalStore needs a stable snapshot, so the override is cached per source frame. */
function staleSnapshot(source: () => NamingFrame) { let seen: NamingFrame | undefined, value: NamingFrame | undefined; return () => { const frame = source(); if (frame !== seen) { seen = frame; value = { ...frame, current: null, staleReference: true }; } return value!; }; }
type Story = StoryObj<typeof Preview>;
function Preview({ phase = "ready", empty = false, signInOff = false, staleDesk = false }: { phase?: PlatformState["phase"]; empty?: boolean; signInOff?: boolean; staleDesk?: boolean }) {
  const context = useModuleContext(), [stale, setStale] = useState(staleDesk);
  // The catalog owner cannot reach a service. A stale desk is shown by overriding its frame.
  const naming = useMemo((): Pick<NamingController, "subscribe" | "snapshot" | "refreshCurrent" | "resetReference"> => stale ? { subscribe: context.naming.subscribe, snapshot: staleSnapshot(context.naming.snapshot), refreshCurrent: async () => null, resetReference: async () => setStale(false) } : context.naming, [context.naming, stale]);
  const [workspaceId, setWorkspaceId] = useState<string | undefined>(empty ? undefined : "catalog-workspace"), [message, setMessage] = useState<string>();
  const state: PlatformState = { phase, workspaceId, bootstrap: empty ? { ...catalogBootstrap, workspaces: [] } : catalogBootstrap, checking: false, ending: false, generation: 1, signInOff, message: phase === "failed" || phase === "unavailable" ? "Synthetic service is temporarily unavailable." : message };
  return <ShellView state={state} realm="named" onSelect={setWorkspaceId} onRefresh={() => setMessage(catalogActionMessage)} onLogout={() => setMessage(catalogActionMessage)} currentClient={!empty && <CurrentClient owner={naming} workspaceId="catalog-workspace" scopeKey="catalog" setupAvailable />}><OverviewView state={state} /></ShellView>;
}
export const Workspace: Story = { render: () => <CatalogEnvironment fullscreen><Preview /></CatalogEnvironment> };
export const NoWorkspace: Story = { render: () => <CatalogEnvironment fullscreen><Preview empty /></CatalogEnvironment> };
export const Loading: Story = { render: () => <CatalogEnvironment fullscreen><Preview phase="loading" /></CatalogEnvironment> };
export const Failed: Story = { render: () => <CatalogEnvironment fullscreen><Preview phase="failed" /></CatalogEnvironment> };
export const Unavailable: Story = { render: () => <CatalogEnvironment fullscreen><Preview phase="unavailable" /></CatalogEnvironment> };
// Named sign-in is not configured: the entry leads to Demo access in one step.
// A browser reference left by another database: the strip explains it and offers the one action that recovers.
export const StaleDesk: Story = { render: () => <CatalogEnvironment fullscreen><Preview staleDesk /></CatalogEnvironment> };
export const SignInOff: Story = { render: () => <CatalogEnvironment fullscreen><Preview phase="unavailable" signInOff /></CatalogEnvironment> };

// The same states with Developer mode on: lab controls, emulators and record identifiers appear in place.
export const WorkspaceDeveloperMode: Story = { ...Workspace, parameters: { ...Workspace.parameters, developerMode: "on" } };
