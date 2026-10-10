import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "@airline/ui";

const meta = {
  title: "Controls/Button",
  component: Button,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Import Button from @airline/ui. Shared action control used throughout the platform. Loading prevents repeat input. Native button type defaults to button; use type=submit for forms." } } },
  args: { children: "Save review", variant: "primary" },
  argTypes: { variant: { control: "select", options: ["primary", "secondary", "ghost", "danger"] } },
} satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {};
export const Secondary: Story = { args: { variant: "secondary" } };
export const Ghost: Story = { args: { variant: "ghost" } };
export const Danger: Story = { args: { variant: "danger", children: "Retire profile" } };
export const Loading: Story = { args: { loading: true, children: "Saving review" } };
export const Disabled: Story = { args: { disabled: true } };
