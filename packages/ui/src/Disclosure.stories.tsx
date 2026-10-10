import { useRef, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, Disclosure } from "@airline/ui";

const meta = {
  title: "Controls/Disclosure", component: Disclosure, tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Disclosure from @airline/ui. Native details and summary with shared focus styling. Use for optional facts, scan payloads and review lists. Supports open, onToggle, name and a native details ref. Features supply the summary and content." } } },
  args: { summary: "Flight details", children: <p className="mt-3">Synthetic aircraft · 2 seats · Gate B12</p> },
} satisfies Meta<typeof Disclosure>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Collapsed: Story = {};
export const Expanded: Story = { args: { open: true } };
function ControlledDisclosure() {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDetailsElement>(null);
  return <div className="space-y-4"><Button variant="secondary" onClick={() => { setOpen(true); ref.current?.querySelector("summary")?.focus(); }}>Open and focus details</Button><Disclosure ref={ref} summary="Controlled details" open={open} onToggle={event => setOpen(event.currentTarget.open)}><p className="mt-3">The native summary also toggles this state with Enter or Space.</p></Disclosure><p role="status">{open ? "Expanded" : "Collapsed"}</p></div>;
}
export const Controlled: Story = { render: () => <ControlledDisclosure /> };
