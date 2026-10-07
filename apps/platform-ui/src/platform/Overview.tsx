import { Link, useParams } from "react-router";
import { Notice, StatusBadge } from "@airline/ui";
import { usePlatform } from "./context";
import { workspaceModules as modules } from "./modules";
import styles from "../PlatformEntry.module.css";

export function Overview() {
  const state = usePlatform(), params = useParams();
  const workspace = state.bootstrap?.workspaces.find(value => value.id === (params.workspaceId ?? state.workspaceId));
  if (!state.bootstrap) return null;
  if (params.workspaceId && !workspace) return <Notice tone="danger" title="Workspace access denied">Your current access does not include this workspace. Choose another workspace.</Notice>;
  if (!state.bootstrap.workspaces.length) return <section><h1 className="text-2xl font-semibold tracking-tight">No workspace access yet</h1><p className="mt-3 max-w-lg text-sm leading-6 text-subtle">You are signed in. Ask your administrator for a tenant membership and workspace grant.</p></section>;
  if (!workspace) return <section><p className="mb-3 text-xs font-medium text-subtle">WELCOME TO AIRLINE OPS</p><h1 className="text-2xl font-semibold tracking-tight">Choose a workspace</h1><p className="mt-3 max-w-lg text-sm leading-6 text-subtle">Your workspace brings together the applications and station scope available to you.</p></section>;
  return <section className="max-w-4xl"><div className="mb-8"><p className="mb-2 text-xs font-medium text-subtle">{workspace.mode === "connected" ? "CONNECTED OPERATIONS" : "SYNTHETIC OPERATIONS"}</p><h1 className="text-2xl font-semibold tracking-tight">{workspace.name}</h1><p className="mt-3 text-sm text-subtle">{workspace.stations.join(", ")} · {workspace.airlines.join(", ")} · {workspace.role}</p></div><h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-subtle">Applications</h2><div className="grid gap-4 sm:grid-cols-2">{modules.map(module => { const decision = workspace.modules.find(item => item.id === module.id); return <article className="rounded-lg border border-border bg-surface p-5" key={module.id}><div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">{module.label}</h3><StatusBadge tone={decision?.status === "ready" ? "success" : "neutral"}>{decision?.status === "ready" ? "Available" : decision?.status === "denied" ? "Access denied" : decision?.status === "withdrawn" ? "Not enabled" : "Unavailable"}</StatusBadge></div><p className="mt-3 text-sm leading-6 text-subtle">Arrivals, departures and current station observations.</p>{decision?.status === "ready" ? <Link to={`/workspaces/${workspace.id}/${module.path}`} className={styles.openLink}>Open Station Board →</Link> : <p className="mt-4 text-xs text-subtle">{decision?.status === "denied" ? "Ask your administrator for application access." : "Contact your operator for application availability."}</p>}</article>; })}</div></section>;
}
