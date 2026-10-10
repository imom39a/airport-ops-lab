import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useNavigate, useLocation } from "react-router";
import { Disclosure, Button, Label, Select, Notice, Spinner } from "@airline/ui";
import { platform, usePlatform, type PlatformState } from "./context";
import { globalModules, workspaceModules } from "./modules";
import { Login } from "./Login";
import { DemoAccess } from "./DemoAccess";
import { ThemeButton } from "./ThemeButton";
import { CurrentClient } from "./CurrentClient";
import styles from "../PlatformEntry.module.css";

function NavigationIcon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    home: "M3 10 12 3l9 7v10h-6v-6H9v6H3Z", overview: "M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z",
    "passenger-desk": "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M13 3a4 4 0 0 1 0 8M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
    gate: "m3 15 7-2 7-9 3-1-1 3-9 7-2 7-2-1 1-6-6 1Z", "station-board": "M3 4h18v13H3Zm5 17h8m-4-4v4M6 10h3l2-3 3 6 2-3h2",
    lab: "M9 3h6m-5 0v7L4 20h16l-6-10V3M7 15h10", sources: "M3 6c0-4 18-4 18 0s-18 4-18 0Zm0 0v6c0 4 18 4 18 0V6M3 12v6c0 4 18 4 18 0v-6",
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name] ?? "M4 4h16v16H4Zm4 5h8M8 13h8M8 17h4"} /></svg>;
}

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
  const location = useLocation(), runQuery = new URLSearchParams(location.search).get("runId");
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
  const workspacePicker = <div className={styles.workspacePicker}><Label htmlFor="workspace">Workspace</Label><Select id="workspace" aria-label="Workspace" value={active?.id} options={options} placeholder="Choose a workspace" onValueChange={onSelect} disabled={!options.length} className="mt-2 w-full" /></div>;
  const available = workspaceModules.filter(module => active?.modules.some(decision => decision.id === module.id && decision.status === "ready"));
  const operations = ["home", "passenger-desk", "gate", "station-board", "agent-work"];
  const navigation = (ids: readonly string[]) => available.filter(module => ids.includes(module.id)).sort((left, right) => ids.indexOf(left.id) - ids.indexOf(right.id)).map(module => <NavLink key={module.id} to={`/workspaces/${active!.id}/${module.path}`} className={styles.navLink}><NavigationIcon name={module.id} />{module.label}</NavLink>);
  const account = <div className={styles.account}><NavLink to="/originals" className={styles.navLink}>Original operations</NavLink><a href={realm === "named" ? "/app/demo" : "/app"} className={styles.navLink}>{realm === "named" ? "Explicit demo access" : "Named employee workspace"}</a><div className={styles.accountIdentity}><p className="text-sm font-medium">{bootstrap.identity.name}</p>{"username" in bootstrap.identity && <p className={styles.accountDetail}>@{bootstrap.identity.username}</p>}<Button variant="ghost" className={styles.chromeButton} onClick={onLogout}>Sign out</Button></div></div>;
  return <div className={styles.shell}><aside className={styles.sidebar} aria-label="Application navigation">
    <Link to="/" className={styles.brand}><svg className={styles.brandMark} aria-hidden="true" viewBox="0 0 40 24" fill="currentColor"><path d="M0 2h40l-5 5H5Zm7 9h26l-5 5H12Zm7 9h12l-3 3h-6Z" /></svg>Airline Ops</Link>
    {compact ? <Disclosure className={styles.navigationMenu} open={menuOpen} onToggle={event => setMenuOpen(event.currentTarget.open)} summary={<>Workspace and account</>}>{workspacePicker}{account}</Disclosure> : workspacePicker}
    <nav className={styles.navigation}><span className={styles.navigationGroup}>Operations</span><NavLink end to={active ? `/workspaces/${active.id}` : "/"} className={styles.navLink}><NavigationIcon name="overview" />Overview</NavLink>{navigation(operations)}<span className={styles.navigationGroup}>Manage</span>{navigation(["sources", "lab", "client-naming", "customer-fields"])}{globalModules.filter(module => bootstrap.globalModules.some(decision => decision.id === module.id && decision.status === "ready")).map(module => <NavLink key={module.id} to={`/${module.path}`} className={styles.navLink}><NavigationIcon name={module.id} />{module.label}</NavLink>)}{bootstrap.globalModules.some(decision => decision.id === "workspace-admin" && decision.available && decision.rollout) && <NavLink to="/invitations/redeem" className={styles.navLink}><NavigationIcon name="invite" />Join workspace</NavLink>}</nav>
    {!compact && account}
  </aside><div className={styles.body}><header className={styles.header}>{active && available.some(module => module.id === "home") ? <Link className={styles.searchDestination} to={`/workspaces/${active.id}/home${runQuery ? `?${new URLSearchParams({ runId: runQuery })}` : ""}`} aria-label="Open flight, passenger or PNR search"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>Find flight, passenger or PNR</Link> : <span className={styles.workspaceIdentity}>Operations workspace</span>}<div className={styles.headerActions}>{active?.mode === "demo" && <span className={styles.demoLabel}>Synthetic demo</span>}{state.checking && <Spinner label="Checking access" />}<Button variant="ghost" className={styles.chromeButton} disabled={state.checking} onClick={() => onRefresh()}>Refresh access</Button><ThemeButton /></div></header>{currentClient}<main aria-label="Workspace content" tabIndex={0} className={styles.content}>{state.message && <div className="mb-6"><Notice tone="warning" title="Access changed">{state.message}</Notice></div>}{children}</main></div></div>;
}
