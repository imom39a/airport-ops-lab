import { useId, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Label, Switch } from "@airline/ui";

function SwitchExample(args: ComponentProps<typeof Switch>) {
  const id = useId();
  return <div className="flex items-center gap-3"><Switch {...args} id={id} /><Label htmlFor={id}>Developer mode</Label></div>;
}
const meta = {
  title: "Controls/Switch",
  component: Switch,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Switch from @airline/ui. Owned Radix switch for a setting that applies immediately, such as Developer mode in Settings. Pair it with Label. Use Checkbox for a selection that a later action submits. Space and Enter toggle it." } } },
  args: { defaultChecked: false },
  render: args => <SwitchExample {...args} />,
} satisfies Meta<typeof Switch>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {};
export const On: Story = { args: { defaultChecked: true } };
export const Disabled: Story = { args: { disabled: true } };
export const DisabledOn: Story = { args: { disabled: true, defaultChecked: true } };
