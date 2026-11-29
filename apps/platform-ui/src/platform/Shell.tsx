import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink, Outlet, useNavigate, useLocation } from "react-router";
import { Disclosure, Button, Input, Label, Select, Notice, Spinner, setDeveloperMode, useDeveloperMode } from "@airline/ui";
import { platform, usePlatform, type PlatformState } from "./context";
import { globalModules, workspaceModules } from "./modules";
import { Login } from "./Login";
import { DemoAccess } from "./DemoAccess";
import { Settings } from "./Settings";
import { DeskContext } from "./DeskContext";
import { deskLabels, setDesk, useDesk, type Desk } from "./desk";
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
  return <ShellView state={state} realm={platform.realm} onRefresh={initial => void platform.refresh(initial)} onLogout={() => void platform.logout()} onSelect={value => { platform.select(value); navigate(`/workspaces/${encodeURIComponent(value)}`); }} onSearch={destination => navigate(destination)} signedOut={platform.realm === "demo" ? <DemoAccess /> : <Login />} deskContext={active ? <DeskContext workspaceId={active.id} /> : undefined} currentClient={naming && active ? <CurrentClient owner={naming} workspaceId={active.id} scopeKey={JSON.stringify(currentScope)} setupAvailable={active.modules.some(module => module.id === "client-naming" && module.status === "ready")} /> : null}><Outlet /></ShellView>;
}

const deskRecordKey = (workspaceId: string, desk: Desk) => `airline-platform-desk-record:${workspaceId}:${desk}`;

export function ShellView({ state, realm, onRefresh, onLogout, onSelect, onSearch, signedOut, currentClient, deskContext, children }: { state: PlatformState; realm: "named" | "demo"; onRefresh: (initial?: boolean) => void; onLogout: () => void; onSelect: (value: string) => void; onSearch?: (destination: string) => void; signedOut?: ReactNode; currentClient?: ReactNode; /** Station, desk and station time for the top bar. */ deskContext?: ReactNode; children?: ReactNode }) {
  const location = useLocation(), runQuery = new URLSearchParams(location.search).get("runId");
  const developer = useDeveloperMode(), desk = useDesk();
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  const [menuOpen, setMenuOpen] = useState(false), [manageOpen, setManageOpen] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const changed = () => { setCompact(query.matches); setMenuOpen(false); };
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  // A desk link returns to the record the agent last had open at that desk. Remember it per workspace, for this tab.
  useEffect(() => {
    const record = /^\/workspaces\/([^/]+)\/(passenger-desk|gate)\/(?:flights|reservations)\//.exec(location.pathname);
    if (!record || record[1] !== state.workspaceId) return;
    try { sessionStorage.setItem(deskRecordKey(record[1]!, record[2] === "gate" ? "gate" : "lobby"), location.pathname + location.search); }
    catch { /* Storage is optional. The desk link then opens the landing. */ }
  }, [location.pathname, location.search, state.workspaceId]);
  if (state.phase === "loading") return <main className={styles.canvas}><Spinner label="Restoring your workspace" /></main>;
  if (state.phase === "signed-out") return signedOut;
  if (state.phase === "unavailable" && state.signInOff && realm === "named") return <main className={styles.canvas}><section className={styles.loginCard}><h1 className="mb-4 text-xl font-semibold">Open the demo</h1><Notice title="Staff sign-in is off here">This installation runs the synthetic demo only. No staff account is needed.</Notice><div className="mt-5 flex items-center gap-4"><a className={styles.primaryLink} href="/app/demo">Open Demo access</a><Button variant="secondary" onClick={() => onRefresh(true)}>Try again</Button></div></section></main>;
  if (state.phase !== "ready" || !state.bootstrap) return <main className={styles.canvas}><section className={styles.loginCard}><h1 className="mb-4 text-xl font-semibold">{state.phase === "unavailable" ? "Application unavailable" : "Unable to open the workspace"}</h1><Notice tone="danger" title={state.phase === "unavailable" ? "Availability could not be confirmed" : "Connection failed"}>{state.message}</Notice><div className="mt-5 flex gap-2"><Button onClick={() => onRefresh(true)}>Try again</Button><Button variant="secondary" onClick={onLogout}>Sign out</Button></div></section></main>;
  const { bootstrap } = state, active = bootstrap.workspaces.find(workspace => workspace.id === state.workspaceId);
  const options = bootstrap.workspaces.map(workspace => ({ value: workspace.id, label: `${bootstrap.tenants.find(tenant => tenant.id === workspace.tenantId)?.name ?? "Workspace"} · ${workspace.name}` }));
  const workspacePicker = <div className={styles.workspacePicker}><Label htmlFor="workspace">Workspace</Label><Select id="workspace" aria-label="Workspace" value={active?.id} options={options} placeholder="Choose a workspace" onValueChange={onSelect} disabled={!options.length} className="mt-2 w-full" /></div>;
  const showPicker = developer || options.length !== 1 || !active;
  const available = workspaceModules.filter(module => active?.modules.some(decision => decision.id === module.id && decision.status === "ready"));
  const ready = (id: string) => available.some(module => module.id === id);
  const landing = active ? `/workspaces/${active.id}/home` : "/";
  // A desk link always opens a working screen: the desk landing, or the record last open at that desk.
  // The landing is a fresh entry, so it revalidates the remembered operation.
  const deskModule: Record<Desk, string> = { lobby: "passenger-desk", gate: "gate" };
  const inModule = (id: string) => !!active && location.pathname.startsWith(`/workspaces/${active.id}/${id}`);
  const deskCurrent = (value: Desk) => inModule(deskModule[value]) || inModule("home") && desk === value;
  // From elsewhere the link reopens that desk's last record. From the record itself it opens the landing.
  const lastRecord = (value: Desk) => { if (!active || inModule(deskModule[value]) || !ready(deskModule[value])) return null; try { return sessionStorage.getItem(deskRecordKey(active.id, value)); } catch { return null; } };
  const deskLink = (value: Desk) => (ready(deskModule[value]) || value === "lobby" && ready("home")) && <Link key={value} to={lastRecord(value) ?? (ready("home") ? landing : `/workspaces/${active!.id}/${deskModule[value]}`)} onClick={() => setDesk(value)} aria-current={deskCurrent(value) ? "page" : undefined} className={styles.navLink}><NavigationIcon name={deskModule[value]} />{deskLabels[value]}</Link>;
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = event.currentTarget.elements.namedItem("q");
    const q = field instanceof HTMLInputElement ? field.value.trim() : "";
    if (!q || !active) return;
    onSearch?.(`${landing}?${new URLSearchParams({ ...(runQuery ? { runId: runQuery } : {}), q })}`);
    event.currentTarget.reset();
  }
  const navigation = (ids: readonly string[]) => available.filter(module => ids.includes(module.id)).sort((left, right) => ids.indexOf(left.id) - ids.indexOf(right.id)).map(module => <NavLink key={module.id} to={`/workspaces/${active!.id}/${module.path}`} className={styles.navLink}><NavigationIcon name={module.id} />{module.label}</NavLink>);
  const globalLinks = globalModules.filter(module => bootstrap.globalModules.some(decision => decision.id === module.id && decision.status === "ready")).map(module => <NavLink key={module.id} to={`/${module.path}`} className={styles.navLink}><NavigationIcon name={module.id} />{module.label}</NavLink>);
  const joinLink = bootstrap.globalModules.some(decision => decision.id === "workspace-admin" && decision.available && decision.rollout) ? [<NavLink key="join" to="/invitations/redeem" className={styles.navLink}><NavigationIcon name="invite" />Join workspace</NavLink>] : [];
  const manage = [...navigation(developer ? ["sources", "lab", "client-naming", "customer-fields"] : ["sources", "client-naming", "customer-fields"]), ...globalLinks, ...joinLink];
  const account = <div className={styles.account}>{developer && <><NavLink to="/originals" className={styles.navLink}>Original operations</NavLink><a href={realm === "named" ? "/app/demo" : "/app"} className={styles.navLink}>{realm === "named" ? "Explicit demo access" : "Named employee workspace"}</a></>}<Settings trigger={<Button variant="ghost" className={`${styles.chromeButton} ${styles.settingsButton}`}>Settings</Button>} /><div className={styles.accountIdentity}><p className="text-sm font-medium">{bootstrap.identity.name}</p>{"username" in bootstrap.identity && <p className={styles.accountDetail}>@{bootstrap.identity.username}</p>}<Button variant="ghost" className={styles.chromeButton} onClick={onLogout}>Sign out</Button></div></div>;
  return <div className={styles.shell}><aside className={styles.sidebar} aria-label="Application navigation">
    <Link to="/" className={styles.brand}><svg className={styles.brandMark} aria-hidden="true" viewBox="0 0 40 24" fill="currentColor"><path d="M0 2h40l-5 5H5Zm7 9h26l-5 5H12Zm7 9h12l-3 3h-6Z" /></svg>Airline Ops</Link>
    {compact ? <Disclosure className={styles.navigationMenu} open={menuOpen} onToggle={event => setMenuOpen(event.currentTarget.open)} summary={<>Workspace and account</>}>{showPicker && workspacePicker}{account}</Disclosure> : showPicker && workspacePicker}
    <nav className={styles.navigation}><span className={styles.navigationGroup}>Operations</span>{developer && <NavLink end to={active ? `/workspaces/${active.id}` : "/"} className={styles.navLink}><NavigationIcon name="overview" />Overview</NavLink>}{active && deskLink("lobby")}{active && deskLink("gate")}{navigation(["station-board", "agent-work"])}{manage.length > 0 && (developer ? <><span className={styles.navigationGroup}>Manage</span>{manage}</> : <Disclosure className={styles.manageMenu} summary={<>Manage</>} open={manageOpen} onToggle={event => setManageOpen(event.currentTarget.open)}>{manage}</Disclosure>)}</nav>
    {!compact && account}
  </aside><div className={styles.body}><header className={styles.header}>{active && ready("home") && !inModule("home") ? <form role="search" aria-label="Find flight, passenger or PNR" className={styles.searchField} onSubmit={search}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg><Input name="q" type="search" aria-label="Find flight, passenger or PNR" placeholder="Find flight, passenger or PNR" autoComplete="off" /></form> : <span className={styles.workspaceIdentity}>Operations workspace</span>}<div className={styles.headerActions}>{deskContext}{active?.mode === "demo" && <span className={styles.demoLabel}>Synthetic demo</span>}{state.checking && <Spinner label="Checking access" />}{developer && <><Button variant="ghost" className={styles.chromeButton} disabled={state.checking} onClick={() => onRefresh()}>Refresh access</Button><Button variant="ghost" className={`${styles.chromeButton} ${styles.developerBadge}`} aria-label="Developer mode is on. Turn it off" onClick={() => setDeveloperMode(false)}>Developer mode</Button></>}</div></header>{currentClient}<main aria-label="Workspace content" tabIndex={0} className={styles.content}>{state.message && <div className="mb-6"><Notice tone="warning" title="Access changed">{state.message}</Notice></div>}{children}</main></div></div>;
}
