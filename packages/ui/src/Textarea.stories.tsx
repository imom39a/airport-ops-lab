import { useId, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Textarea, FormField } from "@airline/ui";

function TextareaExample(args: ComponentProps<typeof Textarea>) {
  const id = useId();
  return <div className="w-80"><FormField id={id} label="Review note" error={args["aria-invalid"] ? "Enter a review note." : undefined}>{props => <Textarea {...args} {...props} />}</FormField></div>;
}
const meta = {
  title: "Controls/Textarea",
  component: Textarea,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Textarea from @airline/ui. Native multiline input used for remarks and local capture. Keeps required validation, native form submission, reset and ref behavior." } } },
  args: { placeholder: "Synthetic review note", rows: 3 },
  render: args => <TextareaExample {...args} />,
} satisfies Meta<typeof Textarea>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Required: Story = { args: { required: true } };
export const Disabled: Story = { args: { disabled: true } };
export const Invalid: Story = { args: { "aria-invalid": true } };
