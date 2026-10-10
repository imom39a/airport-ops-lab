import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LoginView } from "./Login";
import { catalogActionMessage } from "../catalog/runtime";
const meta = { title: "App/Platform/Sign in", component: LoginView, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual named sign-in form, inline error and sign-out recovery. Synthetic credentials remain local to the preview." } } } } satisfies Meta<typeof LoginView>;
export default meta;
type Story = StoryObj<typeof Preview>;
function Preview({ ending = false, message }: { ending?: boolean; message?: string }) {
  const [feedback, setFeedback] = useState(message);
  return <LoginView ending={ending} message={feedback} onLogout={() => setFeedback(catalogActionMessage)} onLogin={async () => { throw Error("Synthetic sign-in rejected. Try another local example."); }} />;
}
export const Default: Story = { render: () => <Preview /> };
export const SignOutRecovery: Story = { render: () => <Preview message="The previous sign-out could not be confirmed." /> };
export const EndingSession: Story = { render: () => <Preview ending message="Ending the synthetic session." /> };
