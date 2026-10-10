import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { Preset } from "@airline/contracts";
import { DemoAccessView } from "./DemoAccess";
import { catalogActionMessage } from "../catalog/runtime";
const meta = { title: "App/Platform/Demo access", component: DemoAccessView, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual Visitor demo, staff sign-in and presets, invitation and ended-session views. Local callbacks preserve the form interaction without admission requests." } } } } satisfies Meta<typeof DemoAccessView>;
export default meta;
type Story = StoryObj<typeof Preview>;
function Preview({ initialTab = "visitor", staff = false, available = true, homeReady = true }: { initialTab?: string; staff?: boolean; available?: boolean; homeReady?: boolean }) {
  const [tab, setTab] = useState(initialTab), [preset, setPreset] = useState<Preset>("normal"), [password, setPassword] = useState(""), [token, setToken] = useState(""), [problem, setProblem] = useState<string>();
  const action = () => setProblem(catalogActionMessage);
  return <DemoAccessView available={available} staff={staff} remembered homeReady={homeReady} busy={false} tab={tab} preset={preset} password={password} token={token} problem={problem} onTab={setTab} onPreset={setPreset} onPassword={setPassword} onToken={setToken} onStart={action} onReturn={action} onJoin={action} onStaff={action} onLogout={action} />;
}
export const Visitor: Story = { render: () => <Preview /> };
export const StaffSignIn: Story = { render: () => <Preview initialTab="staff" /> };
export const StaffPresets: Story = { render: () => <Preview initialTab="staff" staff /> };
export const Invitation: Story = { render: () => <Preview initialTab="invitation" /> };
export const SessionEnded: Story = { render: () => <Preview available={false} /> };
export const HomeUnavailable: Story = { render: () => <Preview homeReady={false} /> };
