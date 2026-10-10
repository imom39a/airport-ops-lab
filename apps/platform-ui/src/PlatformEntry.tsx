import { Link, createBrowserRouter, RouterProvider, type LoaderFunctionArgs } from "react-router";
import { Notice, Spinner } from "@airline/ui";
import { platform } from "./platform/context";
import { modules } from "./platform/modules";
import { Shell } from "./platform/Shell";
import { Overview } from "./platform/Overview";
import { DemoAccess } from "./platform/DemoAccess";
import { Originals, SourceOriginalHost } from "./platform/Originals";
import { GlobalModuleRoute, InvitationModuleRoute, ModuleRoute, ModuleFailure } from "./platform/ModuleRoute";
import styles from "./PlatformEntry.module.css";
import { ScannerDocument } from "./scanner/ScannerDocument";

function InitialLoad() { return <main className={styles.canvas}><Spinner label="Restoring your workspace" /></main>; }
const router = createBrowserRouter([{ path: "/scanner", Component: ScannerDocument }, {
  path: "/", Component: Shell, HydrateFallback: InitialLoad, loader: async () => { await platform.restore(); return null; },
  children: [{ index: true, Component: platform.realm === "demo" ? DemoAccess : Overview }, { path: "login", Component: Overview }, { path: "originals", Component: Originals, loader: () => platform.ensureReady() }, { path: "originals/sources/:workspaceId/:operationId", Component: SourceOriginalHost, loader: () => platform.ensureReady() }, { path: "invitations/redeem", Component: InvitationModuleRoute, loader: ({ request }: LoaderFunctionArgs) => platform.invitation(request.signal), errorElement: <ModuleFailure label="Invitations" /> }, { path: "workspaces/:workspaceId", Component: Overview, loader: async ({ params }: LoaderFunctionArgs) => { await platform.ensureReady(); platform.select(params.workspaceId); return null; } }, ...modules.map(module => module.scope === "workspace" ? ({ path: `workspaces/:workspaceId/${module.path}/*`, Component: ModuleRoute, loader: ({ params, request }: LoaderFunctionArgs) => platform.module(params.workspaceId!, module.id, request.signal), errorElement: <ModuleFailure label={module.label} /> }) : ({ path: module.path, Component: GlobalModuleRoute, loader: ({ request }: LoaderFunctionArgs) => platform.globalModule(module.id, request.signal), errorElement: <ModuleFailure label={module.label} /> })), { path: "*", element: <Notice title="Page unavailable">Choose an application or return to the <Link to="/">overview</Link>.</Notice> }],
}], { basename: platform.basename });
export function PlatformEntry() { return <RouterProvider router={router} />; }
