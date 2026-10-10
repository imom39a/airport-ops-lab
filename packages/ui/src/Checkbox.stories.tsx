import { useId, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Checkbox, Label } from "@airline/ui";

function CheckboxExample(args: ComponentProps<typeof Checkbox>) {
  const id = useId();
  return <div className="flex items-center gap-2"><Checkbox {...args} id={id} /><Label htmlFor={id}>Select traveller</Label></div>;
}
const meta = {
  title: "Controls/Checkbox",
  component: Checkbox,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Checkbox from @airline/ui. Owned Radix checkbox used for roster selection and reviews. Pair it with Label. Checked enabled controls submit their native name/value." } } },
  args: { defaultChecked: false },
  render: args => <CheckboxExample {...args} />,
} satisfies Meta<typeof Checkbox>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Unchecked: Story = {};
export const Checked: Story = { args: { defaultChecked: true } };
export const Mixed: Story = { args: { defaultChecked: "indeterminate" } };
export const Disabled: Story = { args: { disabled: true } };
