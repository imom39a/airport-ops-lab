import { useEffect, useState, type ReactNode } from "react";
import { Link, Outlet, useNavigate } from "react-router";
import { Disclosure, Button, Label, Select, Notice, Spinner } from "@airline/ui";
import { platform, usePlatform, type PlatformState } from "./context";
import { globalModules, workspaceModules } from "./modules";
import { Login } from "./Login";
import { DemoAccess } from "./DemoAccess";
import { ThemeButton } from "./ThemeButton";
import { CurrentClient } from "./CurrentClient";
import styles from "../PlatformEntry.module.css";

export function Shell() {
  const state = usePlatform(), navigate = useNavigate();
  useEffect(() => {
    if (state.phase !== "ready") return;
    const refresh = () => { if (document.visibilityState === "visible") void platform.refresh(); };
    const interval = setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh); window.addEventListener("focus", refresh);
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("focus", refresh); };
  }, [state.phase]);
  const active = state.phase === "ready" ? state.bootstrap?.workspaces.find(workspace => workspace.id === state.workspaceId) : undefined, currentScope = platform.operations.capture().context;
  const naming = active && currentScope.workspaceId === active.id && currentScope.moduleId && !currentScope.moduleId.startsWith("workspace-admin") ? platform.operatingHost.namingForWorkspace(active) : null;
  return <ShellView state={state} realm={platform.realm} onRefresh={initial => void platform.refresh(initial)} onLogout={() => void platform.logout()} onSelect={value => { platform.select(value); navigate(`/workspaces/${encodeURIComponent(value)}`); }} signedOut={platform.realm === "demo" ? <DemoAccess /> : <Login />} currentClient={naming && active ? <CurrentClient owner={naming} workspaceId={active.id} scopeKey={JSON.stringify(currentScope)} setupAvailable={active.modules.some(module => module.id === "client-naming" && module.status === "ready")} /> : null}><Outlet /></ShellView>;
}

export function ShellView({ state, realm, onRefresh, onLogout, onSelect, signedOut, currentClient, children }: { state: PlatformState; realm: "named" | "demo"; onRefresh: (initial?: boolean) => void; onLogout: () => void; onSelect: (value: string) => void; signedOut?: ReactNode; currentClient?: ReactNode; children?: ReactNode }) {
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const changed = () => { setCompact(query.matches); setMenuOpen(false); };
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  if (state.phase === "loading") return <main className={styles.canvas}><Spinner label="Restoring your workspace" /></main>;
  if (state.phase === "signed-out") return signedOut;
  if (state.phase !== "ready" || !state.bootstrap) return <main className={styles.canvas}><section className={styles.loginCard}><h1 className="mb-4 text-xl font-semibold">{state.phase === "unavailable" ? "Application unavailable" : "Unable to open the workspace"}</h1><Notice tone="danger" title={state.phase === "unavailable" ? "Availability could not be confirmed" : "Connection failed"}>{state.message}</Notice><div className="mt-5 flex gap-2"><Button onClick={() => onRefresh(true)}>Try again</Button><Button variant="secondary" onClick={onLogout}>Sign out</Button></div></section></main>;
  const { bootstrap } = state, active = bootstrap.workspaces.find(workspace => workspace.id === state.workspaceId);
  const options = bootstrap.workspaces.map(workspace => ({ value: workspace.id, label: `${bootstrap.tenants.find(tenant => tenant.id === workspace.tenantId)?.name ?? "Workspace"} · ${workspace.name}` }));
  const workspacePicker = <div className="mt-7"><Label htmlFor="workspace">Workspace</Label><Select id="workspace" aria-label="Workspace" value={active?.id} options={options} placeholder="Choose a workspace" onValueChange={onSelect} disabled={!options.length} className="mt-2 w-full" /></div>;
  const account = <div className="mt-auto pt-7"><Link to="/originals" className={styles.navLink}>Original operations</Link><a href={realm === "named" ? "/app/demo" : "/app"} className={styles.navLink}>{realm === "named" ? "Explicit demo access" : "Named employee workspace"}</a><div className="mt-5 border-t border-border pt-5"><p className="text-sm font-medium">{bootstrap.identity.name}</p>{"username" in bootstrap.identity && <p className="mt-1 text-xs text-subtle">@{bootstrap.identity.username}</p>}<Button variant="ghost" className="mt-3 w-full justify-start" onClick={onLogout}>Sign out</Button></div></div>;
  return <div className={styles.shell}><aside className={styles.sidebar} aria-label="Application navigation">
    <Link to="/" className={styles.brand}><span className={styles.brandMark} aria-hidden="true">↗</span>Airline Ops</Link>
    {compact ? <Disclosure className={styles.navigationMenu} open={menuOpen} onToggle={event => setMenuOpen(event.currentTarget.open)} summary={<>Workspace and account</>}>{workspacePicker}{account}</Disclosure> : workspacePicker}
    <nav className="mt-7 space-y-1"><Link to={active ? `/workspaces/${active.id}` : "/"} className={styles.navLink}>Overview</Link>{active && workspaceModules.filter(module => active.modules.some(decision => decision.id === module.id && decision.status === "ready")).map(module => <Link key={module.id} to={`/workspaces/${active.id}/${module.path}`} className={styles.navLink}>{module.label}</Link>)}{globalModules.filter(module => bootstrap.globalModules.some(decision => decision.id === module.id && decision.status === "ready")).map(module => <Link key={module.id} to={`/${module.path}`} className={styles.navLink}>{module.label}</Link>)}{bootstrap.globalModules.some(decision => decision.id === "workspace-admin" && decision.available && decision.rollout) && <Link to="/invitations/redeem" className={styles.navLink}>Join workspace</Link>}</nav>
    {!compact && account}
  </aside><div className={styles.body}><header className={styles.header}><span className="text-xs text-subtle">{active ? `${bootstrap.tenants.find(tenant => tenant.id === active.tenantId)?.name} / ${active.name}` : "Operations workspace"}</span><div className="flex items-center gap-2">{state.checking && <Spinner label="Checking access" />}<Button variant="ghost" disabled={state.checking} onClick={() => onRefresh()}>Refresh access</Button><ThemeButton /></div></header>{currentClient}<main className={styles.content}>{state.message && <div className="mb-6"><Notice tone="warning" title="Access changed">{state.message}</Notice></div>}{children}</main></div></div>;
}
