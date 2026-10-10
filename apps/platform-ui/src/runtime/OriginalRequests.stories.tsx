import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { catalogActionMessage } from "../catalog/runtime";
import { catalogSourceOriginal, catalogPartyOriginal, catalogTrainingOriginal } from "../catalog/runtime-fixtures";
import { SourceOriginalView } from "./SourceOriginalView";
import { PartyOriginalView } from "./PartyOriginalView";
import { TrainingOriginalView } from "./TrainingOriginalView";
function Preview({ kind = "source" }: { kind?: "source" | "party" | "training" }) {
  const [message, setMessage] = useState("");
  const act = async () => { setMessage(catalogActionMessage); };
  return <div className="space-y-4">{kind === "source" ? <SourceOriginalView record={catalogSourceOriginal} onResolve={act} onAcknowledge={() => setMessage(catalogActionMessage)} /> : kind === "party" ? <PartyOriginalView record={catalogPartyOriginal} onRecover={act} /> : <TrainingOriginalView record={catalogTrainingOriginal} onRecover={act} onAcknowledge={() => setMessage(catalogActionMessage)} />}<p role="status">{message}</p></div>;
}
const meta = { title: "App/Runtime/Original request results", component: SourceOriginalView, subcomponents: { PartyOriginalView, TrainingOriginalView }, tags: ["autodocs"], parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "Production recovery panels with synthetic source dispatch evidence, per-passenger mixed results and imported-flight uncertainty. Actions update local feedback." } } } } satisfies Meta<typeof SourceOriginalView>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const SourceOutcomeUnknown: Story = { render: () => <Preview /> };
export const PassengerItemsMixed: Story = { render: () => <Preview kind="party" /> };
export const ImportedChangeUncertain: Story = { render: () => <Preview kind="training" /> };
