import type { Meta, StoryObj } from "@storybook/react-vite";
import { Dialog, Button } from "@airline/ui";

const meta = {
  title: "Controls/Dialog",
  component: Dialog,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Dialog from @airline/ui. Owned Radix modal used for station details and confirmations. The close control stays above its scrolling body. See Controls/Workflows/Async Focus for an explicit asynchronous focus handoff." } } },
  args: { title: "Review workspace", description: "Review a synthetic selection before continuing.", trigger: <Button variant="secondary">Open review</Button>, children: <p>Workspace: Demo workspace</p> },
} satisfies Meta<typeof Dialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Triggered: Story = {};
export const LongContent: Story = { args: { children: <div className="space-y-3">{Array.from({ length: 20 }, (_, index) => <p key={index}>Synthetic review detail {index + 1}.</p>)}</div> } };
