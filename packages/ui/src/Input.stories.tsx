import { useId, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input, FormField } from "@airline/ui";

function InputExample(args: ComponentProps<typeof Input>) {
  const id = useId();
  return <div className="w-80"><FormField id={id} label="Flight or PNR" error={args["aria-invalid"] ? "Enter a valid flight or PNR." : undefined}>{props => <Input {...args} {...props} />}</FormField></div>;
}
const meta = {
  title: "Controls/Input",
  component: Input,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Input from @airline/ui. Shared native input used in login, Home search and module forms. Use FormField when a control needs a hint or validation error." } } },
  args: { placeholder: "Flight or PNR", type: "text" },
  render: args => <InputExample {...args} />,
} satisfies Meta<typeof Input>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Disabled: Story = { args: { disabled: true } };
export const ReadOnly: Story = { args: { readOnly: true, value: "LAB123" } };
export const Invalid: Story = { args: { "aria-invalid": true } };
export const Date: Story = { args: { type: "date", defaultValue: "2026-10-10" } };
