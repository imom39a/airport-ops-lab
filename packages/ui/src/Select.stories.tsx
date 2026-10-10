import { useId, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Select, FormField } from "@airline/ui";

function SelectExample(args: ComponentProps<typeof Select>) {
  const id = useId();
  return <div className="w-80"><FormField id={id} label="Workspace" error={args["aria-invalid"] ? "Choose an available workspace." : undefined}>{props => <Select {...args} {...props} />}</FormField></div>;
}
const meta = {
  title: "Controls/Select",
  component: Select,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Select from @airline/ui. Owned Radix selection control used across workspaces, travellers and module filters. Disabled options remain visible. Menus inherit the document theme." } } },
  args: { placeholder: "Choose workspace", options: [{ value: "demo", label: "Demo workspace" }, { value: "training", label: "Training workspace" }, { value: "connected", label: "Connected workspace", disabled: true }] },
  render: args => <SelectExample {...args} />,
} satisfies Meta<typeof Select>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Placeholder: Story = {};
export const Selected: Story = { args: { defaultValue: "demo" } };
export const Disabled: Story = { args: { disabled: true, defaultValue: "demo" } };
export const Invalid: Story = { args: { "aria-invalid": true } };
