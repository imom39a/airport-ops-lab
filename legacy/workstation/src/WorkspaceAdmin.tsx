import { ClientNamingSetup, useClientNaming } from "./ClientNaming";
import { useEffect, useState } from "react";
import { Plane, ArrowLeft } from "lucide-react";
import type { Desk } from "./presentation";
import type { Platform, Workspace, SourceCatalog } from "./platform-api";
import { Sources } from "./WorkspaceSources";
import { CustomerSchemaWorkbench } from "./CustomerSchemaWorkbench";
import { TaskTabs, TaskPanel } from "./TaskTabs";

const split = (value: string) =>
  value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
export function WorkspaceAdmin({
  desk,
  platform,
  onReturn,
  onStarted,
  onStation,
}: {
  desk: Desk;
  platform: Platform;
  onReturn: () => void;
  onStarted: () => void;
  onStation?: () => void;
}) {
  const { context, workspace } = platform;
  const naming = useClientNaming(desk, workspace?.id ?? "", JSON.stringify([
    context?.tenants.find(tenant => tenant.id === workspace?.tenantId)?.role,
    workspace?.role, workspace?.airlines, workspace?.stations, workspace?.capabilities,
  ]));
  const [view, setView] = useState("Overview");
  const [feedbackScope, setFeedbackScope] = useState("context");
  const [inviteRole, setInviteRole] = useState("observer");
  const [inviteAirlines, setInviteAirlines] = useState<string | null>(null);
  const [inviteStations, setInviteStations] = useState<string | null>(null);
  const [inviteCapabilities, setInviteCapabilities] = useState<string[] | null>(null);
  const [selectedTenantId, setTenantId] = useState<string | null>(null);
  const tenantId = selectedTenantId ?? workspace?.tenantId ?? context?.tenants[0]?.id ?? "";
  const [tenantName, setTenantName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [mode, setMode] = useState<Workspace["mode"]>("training");
  const [airlines, setAirlines] = useState("LAB");
  const [stations, setStations] = useState("JFK");
  const [actor, setActor] = useState(desk.session?.actorId ?? "");
  const [membershipRole, setMembershipRole] = useState("member");
  const [grantAirlines, setGrantAirlines] = useState<string | null>(null);
  const [grantStations, setGrantStations] = useState<string | null>(null);
  const [grantCapabilities, setGrantCapabilities] = useState<string[] | null>(null);
  const [availableCapabilities, setAvailableCapabilities] = useState<string[]>([]);
  useEffect(() => {
    setGrantAirlines(null);
    setGrantStations(null);
    setInvitation("");
    setGrantCapabilities(null);
    setInviteRole("observer");
    setInviteAirlines(null);
    setInviteStations(null);
    setInviteCapabilities(null);
  }, [workspace?.id]);
  const [grantRole, setGrantRole] = useState("facilitator");
  const chooseGrantRole = (role: string) => {
    setGrantRole(role);
    if (role === "observer") setGrantCapabilities((current) => current?.filter((capability) => capability.endsWith(".read") || capability === "operation.lookup") ?? null);
  };
  const [token, setToken] = useState("");
  const [invitation, setInvitation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    void platform.refresh().catch((e) => setError(e.message));
  }, [platform.refresh]);
  const currentTenant = context?.tenants.find((t) => t.id === tenantId);
  const admin = currentTenant?.role === "tenant-admin";
  useEffect(() => {
    if (!context || selectedTenantId === null) return;
    if (context.workspaces.some(candidate => candidate.id === platform.workspaceId && candidate.tenantId === selectedTenantId)) return;
    const next = context.workspaces.find(candidate => candidate.tenantId === selectedTenantId)?.id ?? "";
    if (next !== platform.workspaceId) platform.select(next);
  }, [context, selectedTenantId, platform.workspaceId, platform.select]);
  const workspaceAdmin =
    workspace &&
    (workspace.role === "administrator" ||
      context?.tenants.find((t) => t.id === workspace.tenantId)?.role ===
        "tenant-admin");
  useEffect(() => {
    let current = true;
    setAvailableCapabilities([]);
    if (workspace && workspace.mode !== "demo") void desk.request<SourceCatalog>(`/platform/workspaces/${workspace.id}/connections`).then((catalog) => {
      if (current) setAvailableCapabilities([...new Set(catalog.profiles.flatMap((profile) => profile.capabilities))].sort());
    }).catch(() => {});
    return () => { current = false; };
  }, [workspace?.id, workspace?.mode, desk.request]);
  const views = [
    "Overview",
    ...(workspaceAdmin && workspace.mode !== "demo" ? ["Sources"] : []),
    ...(workspace && (workspace.mode === "connected" || (workspaceAdmin && workspace.mode === "training")) ? ["Requests"] : []),
    ...(workspace ? ["Fields", "Client names"] : []),
    "Access",
    ...(workspaceAdmin && workspace.mode !== "demo" ? ["Audit"] : []),
    ...(context?.operator || admin ? ["Setup"] : []),
  ];
  const activeView = views.includes(view) ? view : "Overview";
  const feedback = (scope: string) => feedbackScope === scope && (error || message) ? <div className={`task-feedback ${error ? "warning" : "success"}`} role={error ? "alert" : "status"}>{error || message}</div> : null;
  const action = async (work: () => Promise<void>, scope = "context") => {
    setFeedbackScope(scope);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="platform-page">
      <header className="topbar">
        <div className="brand">
          <span className="brandmark">
            <Plane size={18} />
          </span>
          <b>AIRLINE OPS LAB</b>
          <span className="sim-label">WORKSPACES</span>
        </div>
        <button onClick={onReturn}>
          <ArrowLeft size={14} />
          {desk.snapshot ? "Return to current desk" : "Return to demo entry"}
        </button>
      </header>
      <main className="platform-main">
        <div className="page-heading">
          <div>
            <h1>Workspaces and sources</h1>
            <p>
              Choose a workspace, then open the task you need.
            </p>
          </div>
          {workspace && (!workspace.capabilities || workspace.capabilities.includes("*") || workspace.capabilities.includes("flight.read")) && <button onClick={onStation}>Open Station</button>}
          <button
            disabled={busy}
            onClick={() =>
              action(async () => {
                await platform.refresh();
                setMessage("Authorized context refreshed.");
              })
            }
          >
            Refresh context
          </button>
        </div>
        {platform.error && <div className="notice" role="alert">{platform.error}</div>}
        {feedback("context")}
        <section className="sheet platform-section">
          <div className="sheet-heading">
            <h2>Authorized context</h2>
            <span>
              Actor <code>{desk.session?.actorId ?? "Loading"}</code>
            </span>
          </div>
          <div className="platform-form workspace-context">
            <label>
              Tenant
              <select
                disabled={busy}
                value={tenantId}
                onChange={(e) => {
                  const id = e.target.value;
                  setTenantId(id);
                  platform.select(
                    context?.workspaces.find((w) => w.tenantId === id)?.id ??
                      "",
                  );
                }}
              >
                {context?.tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Workspace
              <select
                disabled={busy}
                value={platform.workspaceId}
                onChange={(e) => platform.select(e.target.value)}
              >
                <option value="" disabled>
                  Select a workspace
                </option>
                {context?.workspaces
                  .filter((w) => w.tenantId === tenantId)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
              </select>
            </label>
            {workspace && (
              <div className="context-detail">
                <strong>{workspace.name}</strong>
                <span>
                  {workspace.mode === "training"
                    ? "Training · synthetic passenger authority"
                    : workspace.mode === "connected"
                      ? "Connected · source authority"
                      : "Demo · synthetic passenger authority"}
                </span>
                <span>
                  {workspace.stations.join(", ")} ·{" "}
                  {workspace.airlines.join(", ")} ·{" "}
                  {workspace.role.replaceAll("-", " ")}
                </span>
                <span>Source generation {workspace.sourceGeneration}</span>
              </div>
            )}
          </div>
        </section>
        <TaskTabs id="workspace-tasks" label="Workspace tasks" items={views} value={activeView} onChange={setView} />
        <TaskPanel id="workspace-tasks" items={views} value={activeView} className="workspace-task-panel">
        <div className="platform-grid">
          {context?.operator && (
            <section className="sheet platform-section" hidden={activeView !== "Setup"}>
              <div className="sheet-heading">
                <h2>Provision tenant</h2>
                <span>Platform operator</span>
              </div>
              <form
                className="platform-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action(async () => {
                    const tenant = await desk.request<{ id: string }>(
                      "/platform/tenants",
                      { name: tenantName },
                    );
                    await platform.refresh();
                    setTenantId(tenant.id);
                    platform.select("");
                    setTenantName("");
                    setMessage(
                      "Tenant created. Assign workspace permissions explicitly.",
                    );
                  }, "tenant");
                }}
              >
                <label>
                  New tenant name
                  <input
                    required
                    value={tenantName}
                    onChange={(e) => setTenantName(e.target.value)}
                  />
                </label>
                <button className="primary" disabled={busy}>
                  Create tenant
                </button>
                {feedback("tenant")}
              </form>
            </section>
          )}
          {admin && (
            <section className="sheet platform-section" hidden={activeView !== "Setup"}>
              <div className="sheet-heading">
                <h2>Create operational workspace</h2>
                <span>Tenant administrator</span>
              </div>
              <form
                className="platform-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action(async () => {
                    const next = await desk.request<Workspace>(
                      `/platform/tenants/${tenantId}/workspaces`,
                      {
                        name: workspaceName,
                        mode,
                        airlines: split(airlines),
                        stations: split(stations),
                      },
                    );
                    await platform.refresh();
                    platform.select(next.id);
                    setWorkspaceName("");
                    setMessage(
                      "Workspace created. Transaction grants remain explicit.",
                    );
                  }, "workspace");
                }}
              >
                <label>
                  New workspace name
                  <input
                    required
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                  />
                </label>
                <label>
                  Operating mode
                  <select
                    value={mode}
                    onChange={(e) =>
                      setMode(e.target.value as Workspace["mode"])
                    }
                  >
                    <option value="training">Training</option>
                    <option value="connected">Connected</option>
                    <option value="demo">Demo</option>
                  </select>
                </label>
                <label>
                  Workspace airlines
                  <input
                    required
                    value={airlines}
                    onChange={(e) => setAirlines(e.target.value)}
                  />
                </label>
                <label>
                  Workspace stations
                  <input
                    required
                    value={stations}
                    onChange={(e) => setStations(e.target.value)}
                  />
                </label>
                <button className="primary" disabled={busy}>
                  Create workspace
                </button>
                {feedback("workspace")}
              </form>
            </section>
          )}
          {(admin || workspaceAdmin) && (
            <section className="sheet platform-section" hidden={activeView !== "Access"}>
              <div className="sheet-heading">
                <h2>Membership and grants</h2>
                <span>Administration does not confer passenger authority</span>
              </div>
              <div className="platform-form">
                <label>
                  Actor identifier
                  <input
                    required
                    value={actor}
                    onChange={(e) => setActor(e.target.value)}
                  />
                </label>
                <label>
                  Tenant membership role
                  <select
                    value={membershipRole}
                    onChange={(e) => setMembershipRole(e.target.value)}
                  >
                    <option value="member">Member</option>
                    <option value="tenant-admin">Tenant administrator</option>
                  </select>
                </label>
                <button
                  disabled={busy || !actor || !admin}
                  onClick={() =>
                    action(async () => {
                      await desk.request(
                        `/platform/tenants/${tenantId}/memberships`,
                        { actorId: actor, role: membershipRole },
                      );
                      await platform.refresh();
                      setMessage("Tenant membership saved.");
                    }, "membership")
                  }
                >
                  Save tenant membership
                </button>
                {feedback("membership")}
                <label>
                  Workspace grant role
                  <select
                    value={grantRole}
                    onChange={(e) => chooseGrantRole(e.target.value)}
                  >
                    {[
                      "observer",
                      "airport-agent",
                      "facilitator",
                      "administrator",
                    ].map((role) => (
                      <option key={role} value={role}>
                        {role.replaceAll("-", " ")}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Grant airlines
                  <input
                    value={grantAirlines ?? workspace?.airlines.join(",") ?? ""}
                    onChange={(e) => setGrantAirlines(e.target.value)}
                  />
                </label>
                <label>
                  Grant stations
                  <input
                    value={grantStations ?? workspace?.stations.join(",") ?? ""}
                    onChange={(e) => setGrantStations(e.target.value)}
                  />
                </label>
                <label>Grant capability policy<select value={grantCapabilities === null ? "role" : "selected"} onChange={(event) => setGrantCapabilities(event.target.value === "role" ? null : [])}><option value="role">Role permissions</option><option value="selected">Selected capabilities</option></select></label>
                {grantCapabilities !== null && <fieldset><legend>Allowed read and action capabilities</legend><div className="source-capability-choice">{availableCapabilities.filter((capability) => grantRole !== "observer" || capability.endsWith(".read") || capability === "operation.lookup").map((capability) => <label key={capability}><input type="checkbox" checked={grantCapabilities.includes(capability)} onChange={(event) => setGrantCapabilities((current) => event.target.checked ? [...(current ?? []), capability] : (current ?? []).filter((value) => value !== capability))} />{capability}</label>)}</div><small>No checked capabilities grants no source reads or actions.</small></fieldset>}
                <button
                  disabled={
                    busy ||
                    !actor ||
                    !workspace ||
                    workspace.tenantId !== tenantId
                  }
                  onClick={() =>
                    action(async () => {
                      await desk.request(
                        `/platform/workspaces/${workspace!.id}/grants`,
                        {
                          actorId: actor,
                          role: grantRole,
                          airlines: split(
                            grantAirlines ?? workspace!.airlines.join(","),
                          ),
                          stations: split(
                            grantStations ?? workspace!.stations.join(","),
                          ),
                          ...(grantCapabilities === null ? {} : { capabilities: grantCapabilities }),
                        },
                      );
                      await platform.refresh();
                      setMessage("Workspace grant saved.");
                    }, "grant")
                  }
                >
                  Save workspace grant
                </button>
                {feedback("grant")}
              </div>
            </section>
          )}
          {workspaceAdmin && (
            <section className="sheet platform-section" hidden={activeView !== "Access"}>
              <div className="sheet-heading">
                <h2>Workspace invitation</h2>
                <span>Bound to this tenant and workspace</span>
              </div>
              <div className="platform-form">
                <label>
                  Invitation workspace role
                  <select
                    value={inviteRole}
                    onChange={(e) => { setInviteRole(e.target.value); if (e.target.value === "observer") setInviteCapabilities(current => current?.filter(capability => capability.endsWith(".read") || capability === "operation.lookup") ?? null); }}
                  >
                    {[
                      "observer",
                      "airport-agent",
                      "facilitator",
                      "administrator",
                    ].map((role) => (
                      <option key={role} value={role}>
                        {role.replaceAll("-", " ")}
                      </option>
                    ))}
                  </select>
                </label>
                <label>Invitation airlines<input value={inviteAirlines ?? workspace?.airlines.join(",") ?? ""} onChange={event => setInviteAirlines(event.target.value)} /></label>
                <label>Invitation stations<input value={inviteStations ?? workspace?.stations.join(",") ?? ""} onChange={event => setInviteStations(event.target.value)} /></label>
                <label>Invitation capability policy<select value={inviteCapabilities === null ? "role" : "selected"} onChange={event => setInviteCapabilities(event.target.value === "role" ? null : [])}><option value="role">Role permissions</option><option value="selected">Selected capabilities</option></select></label>
                {inviteCapabilities !== null && <fieldset><legend>Invitation capabilities</legend><div className="source-capability-choice">{availableCapabilities.filter(capability => inviteRole !== "observer" || capability.endsWith(".read") || capability === "operation.lookup").map(capability => <label key={capability}><input type="checkbox" checked={inviteCapabilities.includes(capability)} onChange={event => setInviteCapabilities(current => event.target.checked ? [...(current ?? []), capability] : (current ?? []).filter(value => value !== capability))} />{capability}</label>)}</div><small>No checked capabilities grants no source reads or actions.</small></fieldset>}
                <p className="subtle">Invitation: {inviteRole.replaceAll("-", " ")} · {inviteAirlines ?? workspace?.airlines.join(",")} · {inviteStations ?? workspace?.stations.join(",")} · {inviteCapabilities === null ? "Role permissions" : `${inviteCapabilities.length} selected capabilities`}</p>
                <button
                  disabled={busy}
                  onClick={() =>
                    action(async () => {
                      const result = await desk.request<{ token: string }>(
                        `/platform/workspaces/${workspace!.id}/invitations`,
                        {
                          role: inviteRole,
                          airlines: split(
                            inviteAirlines ?? workspace!.airlines.join(","),
                          ),
                          stations: split(
                            inviteStations ?? workspace!.stations.join(","),
                          ),
                          ...(inviteCapabilities === null ? {} : { capabilities: inviteCapabilities }),
                        },
                      );
                      setInvitation(result.token);
                      setMessage("Single-use workspace invitation created.");
                    }, "invite")
                  }
                >
                  Create workspace invitation
                </button>
                {invitation && (
                  <label>
                    Workspace invitation token
                    <input readOnly value={invitation} />
                  </label>
                )}
                {feedback("invite")}
              </div>
            </section>
          )}
          <section className="sheet platform-section" hidden={activeView !== "Access"}>
            <div className="sheet-heading">
              <h2>Join authorized workspace</h2>
            </div>
            <form
              className="platform-form"
              onSubmit={(e) => {
                e.preventDefault();
                void action(async () => {
                  const result = await desk.request<{
                    workspaceId: string;
                    tenantId: string;
                  }>("/platform/invitations/redeem", { token });
                  await platform.refresh();
                  setTenantId(result.tenantId);
                  platform.select(result.workspaceId);
                  setToken("");
                  setMessage("Workspace invitation redeemed.");
                }, "join");
              }}
            >
              <label>
                Join workspace token
                <input
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  autoComplete="off"
                />
              </label>
              <button disabled={busy || !desk.session}>Join workspace</button>
              {feedback("join")}
            </form>
          </section>
        </div>
        {workspace && activeView === "Fields" && <CustomerSchemaWorkbench key={`${workspace.id}:${desk.runContext?.workspaceId === workspace.id ? desk.snapshot?.runId ?? "" : ""}`} desk={desk} workspace={workspace} runId={desk.runContext?.workspaceId === workspace.id ? desk.snapshot?.runId : undefined} />}
        {workspace && activeView !== "Fields" && (
          <Sources
            key={`${workspace.id}:${workspace.role}:${workspace.airlines.join(",")}:${workspace.stations.join(",")}:${workspace.capabilities?.join(",") ?? "role"}`}
            desk={desk}
            workspace={workspace}
            view={activeView}
            onViewChange={setView}
            admin={!!workspaceAdmin}
            refreshContext={platform.refresh}
            onStarted={onStarted}
          />
        )}
        {!workspace && activeView !== "Access" && activeView !== "Setup" && <div className="sheet empty">Select a workspace above, or use Setup to create one.</div>}
        </TaskPanel>
        {activeView === "Client names" && workspace && <ClientNamingSetup key={workspace.id} naming={naming} />}
      </main>
    </div>
  );
}
