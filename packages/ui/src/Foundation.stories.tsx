import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, Dialog, Input, Label, Notice, Select, Spinner, StatusBadge } from "@airline/ui";

const meta = {
  title: "Controls/Foundation",
  parameters: { layout: "centered", docs: { description: { component: "Shared console tokens and owned controls. Blue active states, flat surfaces and compact spacing use the same implementation in light and dark, including body-mounted dialogs and choices." } } },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Foundation({ initialTheme = "light" }: { initialTheme?: "light" | "dark" }) {
  const [theme, setTheme] = useState(initialTheme);
  const [workspace, setWorkspace] = useState("demo");
  // The preview owns the document theme; overlays inherit it outside this panel.
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  return <main className="w-[min(90vw,32rem)] space-y-3 rounded-[var(--pane-radius)] border border-border bg-surface p-4 text-foreground">
    <div className="flex items-center justify-between"><h1 className="text-base font-semibold">Shared platform controls</h1><Button variant="ghost" onClick={() => setTheme(theme === "light" ? "dark" : "light")}>Use {theme === "light" ? "dark" : "light"} theme</Button></div>
    <div className="space-y-2"><Label htmlFor="catalog-username">Username</Label><Input id="catalog-username" placeholder="airport.reader" autoComplete="off" /></div>
    <div className="space-y-2"><Label htmlFor="catalog-workspace">Workspace</Label><Select id="catalog-workspace" aria-label="Workspace" value={workspace} onValueChange={setWorkspace} options={[{ value: "demo", label: "Demo workspace" }, { value: "training", label: "Training workspace" }, { value: "connected", label: "Connected workspace", disabled: true }]} /></div>
    <div className="flex flex-wrap gap-2"><Dialog title="Workspace details" description="The selected workspace keeps its own operational scope." trigger={<Button variant="secondary">Review workspace</Button>}><p className="text-sm">This is a synthetic component example. No operational or identity data is loaded.</p></Dialog><Button loading>Signing in</Button><Button disabled variant="secondary">Unavailable action</Button></div>
    <div className="flex flex-wrap gap-2"><StatusBadge tone="success">Available</StatusBadge><StatusBadge tone="warning">Partial coverage</StatusBadge><StatusBadge>Read only</StatusBadge><StatusBadge tone="danger">Unavailable</StatusBadge></div>
    <Spinner label="Loading workspace" />
    <Notice tone="danger" title="Unable to load this workspace">Retry the request or select another workspace.</Notice>
  </main>;
}
export const Interactive: Story = { render: () => <Foundation /> };
export const Dark: Story = { globals: { theme: "dark" }, render: () => <Foundation initialTheme="dark" /> };
export const InvalidInput: Story = { render: () => <div className="w-80 space-y-2"><Label htmlFor="invalid-username">Username</Label><Input id="invalid-username" aria-invalid aria-describedby="username-error" defaultValue="airport reader" /><p id="username-error" className="text-sm text-danger">Use your provisioned username.</p></div> };
export const DisabledSelection: Story = { render: () => <div className="w-80 space-y-2"><Label htmlFor="disabled-workspace">Workspace</Label><Select id="disabled-workspace" aria-label="Workspace" disabled value="demo" options={[{ value: "demo", label: "Demo workspace" }]} /></div> };
