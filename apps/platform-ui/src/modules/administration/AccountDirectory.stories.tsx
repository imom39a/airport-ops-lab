import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { AccountDirectory, type AccountDirectoryModel } from "./AccountDirectory";
import { CatalogEnvironment } from "../../catalog/runtime";
const meta = { title: "App/Administration/Directory", component: AccountDirectory, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { description: { component: "Actual read-only employee directory and credential-free account activity. Configuration requests use the agent. Synthetic rows cover empty, pending, denied and long-content states." } } } } satisfies Meta<typeof AccountDirectory>;
export default meta;
type Story = StoryObj<typeof Preview>;
function Preview({ state = "ready" }: { state?: "ready" | "empty" | "pending" | "denied" | "long" }) {
  const [query, setQuery] = useState("");
  const model: AccountDirectoryModel = { eligible: state !== "denied", query, displayedQuery: "", loading: state === "pending", problem: "", editQuery: setQuery, search: async () => {}, next: async () => {}, directory: { accounts: state === "empty" ? [] : [{ actorId: "catalog-avery", username: "avery.agent", name: state === "long" ? "Avery Example with a long employee display name for narrow directory inspection" : "Avery Example", email: "avery@example.invalid", enabled: true, authorizationRevision: 1 }], nextOffset: null }, audit: { entries: [{ actorId: "catalog-agent", subjectActorId: "catalog-avery", action: "account.created", source: "agent", created: 1791644400000 }] } };
  return <AccountDirectory model={model} />;
}
export const Ready: Story = { render: () => <CatalogEnvironment consoleFrame><Preview /></CatalogEnvironment> };
export const Empty: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="empty" /></CatalogEnvironment> };
export const Pending: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="pending" /></CatalogEnvironment> };
export const Denied: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="denied" /></CatalogEnvironment> };
export const LongContent: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="long" /></CatalogEnvironment> };
