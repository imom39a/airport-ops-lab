import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "@airline/ui";
import { Settings } from "./Settings";

const meta = {
  title: "App/Platform/Settings",
  component: Settings,
  tags: ["autodocs"],
  parameters: { docs: { description: { component: "Per-browser display choices: Theme and Developer mode. Developer mode changes what is shown and grants no permission. Open the dialog to inspect both controls. The Developer mode toolbar follows the switch on the next story." } } },
  args: { trigger: <Button variant="secondary">Settings</Button> },
} satisfies Meta<typeof Settings>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};
