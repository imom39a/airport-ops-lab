import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CatalogEnvironment, catalogActionMessage } from "../catalog/runtime";
import { ModuleFailure, ModuleProblem } from "./ModuleRoute";
import type { ModuleResult } from "./context";
function Preview({ status }: { status?: ModuleResult["status"] }) {
  const [message, setMessage] = useState("");
  return <CatalogEnvironment><div className="space-y-4">{status ? <ModuleProblem status={status} problem="Synthetic application admission is unavailable in this workspace." onRetry={() => setMessage(catalogActionMessage)} /> : <ModuleFailure label="Station Board" onRetry={() => setMessage(catalogActionMessage)} />}<p role="status">{message}</p></div></CatalogEnvironment>;
}
const meta = { title: "App/Platform/Module availability", component: ModuleFailure, subcomponents: { ModuleProblem }, tags: ["autodocs"], parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "The production module load failure and admission problem views. Live admission stays in the route adapter; retry callbacks report local preview feedback." } } } } satisfies Meta<typeof ModuleFailure>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const LoadFailed: Story = { render: () => <Preview /> };
export const AccessDenied: Story = { render: () => <Preview status="denied" /> };
export const Unavailable: Story = { render: () => <Preview status="unavailable" /> };
export const RequestFailed: Story = { render: () => <Preview status="failed" /> };
