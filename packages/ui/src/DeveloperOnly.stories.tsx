import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ComponentType } from "react";
import { DeveloperOnly, Panel, setDeveloperMode, useDeveloperMode } from "@airline/ui";

const meta = {
  title: "Controls/DeveloperOnly",
  component: DeveloperOnly,
  // The hook and setter belong to this control. They are documented here, not rendered.
  subcomponents: { useDeveloperMode, setDeveloperMode } as unknown as Record<string, ComponentType>,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import DeveloperOnly, useDeveloperMode and setDeveloperMode from @airline/ui. DeveloperOnly renders lab and diagnostic detail only while the participant has Developer mode on. Use the Developer mode toolbar to switch. It changes what is shown and grants no permission. Wrap identifiers, revisions, run tooling and emulator controls. Keep operational facts outside it." } } },
  render: args => <Panel title="Seat assignment"><p className="text-sm">Seat 14C assigned to Maya Rios.</p><DeveloperOnly {...args}><p className="text-sm text-subtle">Original eb4bc79a-8109-4b7f-bdce-3cdbf698389e</p></DeveloperOnly></Panel>,
} satisfies Meta<typeof DeveloperOnly>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Block: Story = {};
export const Inline: Story = { render: () => <p className="text-sm">Normal departure<DeveloperOnly inline> · run 636d7cf9</DeveloperOnly></p> };
