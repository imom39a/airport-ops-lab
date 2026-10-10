import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SourcesView } from "./index";
import { SourcesController } from "./controller";
import { SourceAudit } from "./SourceAdministration";
import { SourceEvidenceController } from "./evidence-controller";
import { useModuleContext } from "../../platform/module-context";
import { CatalogEnvironment } from "../../catalog/runtime";
import { sourceReads, sourceView } from "../../catalog/source-fixtures";
const meta = { title: "App/Sources/Tasks", component: SourcesView, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual observations, record details, prepared connection tabs, credentials, maintenance, review, requests and audit. Production controllers decode local fixtures. Delivery is intentionally inactive in the catalog; no stream starts." } } } } satisfies Meta<typeof SourcesView>;
export default meta;
type Story = StoryObj<typeof Preview>;
function Preview({ audit = false }: { audit?: boolean }) {
  const context = useModuleContext();
  const [controller] = useState(() => new SourcesController({ workspaceId: context.workspace.id, transport: context.transport, capture: () => context.operations.capture(), refreshAccess: context.refreshAccess }));
  const [evidence] = useState(() => new SourceEvidenceController({ workspaceId: context.workspace.id, tenantId: context.workspace.tenantId, actorId: context.actorId, transport: context.transport, capture: () => context.operations.capture(), sources: controller, refreshAccess: context.refreshAccess }));
  useEffect(() => { void controller.refresh().then(async () => { if (audit) { evidence.setTask("audit"); await evidence.inspect(); } }); return () => { evidence.dispose(); controller.dispose(); }; }, [controller, evidence, audit]);
  return audit ? <SourceAudit controller={evidence} /> : <SourcesView controller={controller} />;
}
const render = (task = "", reads = sourceReads) => <CatalogEnvironment consoleFrame path={`/workspaces/catalog-workspace/sources${task}`} route="/workspaces/:workspaceId/sources/*" options={{ connected: true, reads }}><Preview /></CatalogEnvironment>;
export const Observations: Story = { render: () => render() };
export const Connection: Story = { render: () => render("/connections/catalog-source") };
export const Requests: Story = { render: () => render("/requests") };
export const Audit: Story = { render: () => <CatalogEnvironment consoleFrame options={{ connected: true, reads: sourceReads }}><Preview audit /></CatalogEnvironment> };
export const Empty: Story = { render: () => render("", { ...sourceReads, "/platform/workspaces/catalog-workspace/snapshot": { ...sourceView, records: [], bindings: [] } }) };
export const Stale: Story = { render: () => render("", { ...sourceReads, "/platform/workspaces/catalog-workspace/snapshot": { ...sourceView, sourceHealth: { ...sourceView.sourceHealth, stale: true, ageMs: 90000 } } }) };
export const ReadOnly: Story = { render: () => render("", { ...sourceReads, "/platform/workspaces/catalog-workspace/snapshot": { ...sourceView, canAdmin: false, canOperate: false } }) };
