import type { Meta, StoryObj } from "@storybook/react-vite";
import { catalogTraining } from "../catalog/runtime-fixtures";
import { TrainingComparison } from "./TrainingComparison";
const meta = { title: "App/Runtime/Training comparison", component: TrainingComparison, tags: ["autodocs"], args: { training: catalogTraining }, parameters: { docs: { story: { inline: false, height: "600px" }, description: { component: "The production pinned-import comparison. Imported, current external and synthetic facts remain separate. Fixtures are synthetic and fixed in time." } } } } satisfies Meta<typeof TrainingComparison>;
export default meta;
type Story = StoryObj<typeof meta>;
export const CurrentSource: Story = {};
export const CurrentSourceUnavailable: Story = { args: { training: { ...catalogTraining, overlayReady: false, currentExternalFlight: null, comparison: { ...catalogTraining.comparison!, current: null } } } };
