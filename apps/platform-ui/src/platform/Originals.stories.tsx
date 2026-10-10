import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Notice } from "@airline/ui";
import { CatalogEnvironment, createCatalogContext } from "../catalog/runtime";
import { catalogRetainedOriginals } from "../catalog/runtime-fixtures";
import { OriginalsView } from "./Originals";

function Preview({ empty = false, signedOut = false }: { empty?: boolean; signedOut?: boolean }) {
  const [owner] = useState(() => createCatalogContext({ retained: empty ? [] : catalogRetainedOriginals }));
  useEffect(() => owner.dispose, [owner]);
  return <CatalogEnvironment consoleFrame><Notice title="Synthetic catalog preview">Original requests stay in memory. Recovery reads and resends cannot reach operational APIs.</Notice><OriginalsView owner={signedOut ? null : owner.originals} captureOperating={() => owner.context.operations.capture()} captureIdentity={() => owner.context.operations.capture()} /></CatalogEnvironment>;
}
const meta = { title: "App/Platform/Original operations", component: OriginalsView, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "The production recovery page and all six retained-original protocols. A real original owner restores synthetic in-memory summaries. Protected receipts are not manufactured from retained summaries. Actions report local fixture failures without network requests." } } } } satisfies Meta<typeof OriginalsView>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const RetainedRequests: Story = { render: () => <Preview /> };
export const Empty: Story = { render: () => <Preview empty /> };
export const IdentityRequired: Story = { render: () => <Preview signedOut /> };
