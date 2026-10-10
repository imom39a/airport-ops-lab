import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FieldsView } from "./index";
import { OperationalRecords } from "./OperationalFields";
import { SchemaAdministrationController } from "./schema-controller";
import { CatalogFields } from "./catalog-model";
import { fieldsContext, fieldsReads, catalogPassengerLegProjection } from "./catalog-fixtures";
import { CatalogEnvironment } from "../../catalog/runtime";
import { useModuleContext } from "../../platform/module-context";
const meta = { title: "App/Customer fields/Tasks", component: FieldsView, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "Actual installation selection, operational records, column choices, query controls, local capture, field definition, permissions and published definitions. Open the synthetic record for details and capture. Schema reads use local fixtures; live field delivery stays outside the catalog." } } } } satisfies Meta<typeof FieldsView>;
export default meta;
type Story = StoryObj<typeof Preview>;
function Preview({ empty = false, unavailable = false, readOnly = false, party = false }: { empty?: boolean; unavailable?: boolean; readOnly?: boolean; party?: boolean }) {
  const context = useModuleContext();
  const [schema] = useState(() => new SchemaAdministrationController({ workspace: context.workspace, transport: context.transport, capture: () => context.operations.capture(), refreshAccess: context.refreshAccess, storage: context.featureStorage }));
  const [records] = useState(() => new CatalogFields(context.operations.capture(), empty, unavailable, readOnly, party ? catalogPassengerLegProjection : undefined));
  useEffect(() => { void schema.refresh(); return schema.dispose; }, [schema]);
  return <FieldsView controller={schema} records={<OperationalRecords controller={records} />} />;
}
const render = (empty = false, unavailable = false, readOnly = false) => <CatalogEnvironment consoleFrame options={{ connected: true, reads: readOnly ? { ...fieldsReads, "/platform/workspaces/catalog-workspace/customer-schema/context": { ...fieldsContext, canAdmin: false, canOperate: false } } : fieldsReads }}><Preview empty={empty} unavailable={unavailable} readOnly={readOnly} /></CatalogEnvironment>;
export const RecordsAndSchema: Story = { render: () => render() };
export const Empty: Story = { render: () => render(true) };
export const Disconnected: Story = { render: () => render(false, true) };
export const ReadOnly: Story = { render: () => render(false, false, true) };
export const ControlledPassengerActions: Story = { render: () => <CatalogEnvironment consoleFrame options={{ connected: true, reads: fieldsReads }}><Preview party /></CatalogEnvironment> };
