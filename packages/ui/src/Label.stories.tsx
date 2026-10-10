import { useId, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Label, Input } from "@airline/ui";

function LabelExample(args: ComponentProps<typeof Label>) {
  const id = useId();
  return <div className="w-80 space-y-2"><Label {...args} htmlFor={id} /><Input id={id} placeholder="airport.reader" /></div>;
}
const meta = {
  title: "Controls/Label",
  component: Label,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Label from @airline/ui. Owned Radix label. Use htmlFor to associate it with the actual control ID. FormField handles this wiring when feedback is present." } } },
  args: { children: "Employee username" },
  render: args => <LabelExample {...args} />,
} satisfies Meta<typeof Label>;
export default meta;
type Story = StoryObj<typeof meta>;

export const AssociatedControl: Story = {};
