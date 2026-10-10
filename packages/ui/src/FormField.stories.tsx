import { useId, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FormField, Input } from "@airline/ui";

function FieldExample(args: ComponentProps<typeof FormField>) {
  const id = useId();
  return <FormField {...args} id={id} />;
}
const meta = {
  title: "Controls/FormField",
  component: FormField,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import FormField from @airline/ui. Shared label, hint and error wiring used across module forms. The child render function receives the ID and ARIA descriptions. The feature owns validation policy." } } },
  args: { id: "form-field-example", label: "Review note", hint: "Use synthetic details.", children: props => <Input {...props} placeholder="Gate change" /> },
  argTypes: { id: { control: false } },
  render: args => <FieldExample {...args} />,
} satisfies Meta<typeof FormField>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithHint: Story = {};
export const WithError: Story = { args: { error: "Enter a review note." } };
