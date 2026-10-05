import { useEffect, useState } from "react";
import { Plane, ArrowLeft } from "lucide-react";
import type { Desk } from "./presentation";
import type { Platform, Workspace, SourceCatalog } from "./platform-api";
import { Sources } from "./WorkspaceSources";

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
}: {
  desk: Desk;
  platform: Platform;
  onReturn: () => void;
  onStarted: () => void;
}) {
  const { context, workspace } = platform;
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
  const action = async (work: () => Promise<void>) => {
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
            <div className="eyebrow">TENANT AND OPERATIONAL CONTEXT</div>
            <h1>Workspaces and sources</h1>
            <p>
              Select an authorized environment. Source observations and
              synthetic passenger operations keep separate authority.
            </p>
          </div>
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
        {(error || platform.error) && (
          <div className="notice" role="alert">
            {error || platform.error}
          </div>
        )}
        {message && (
          <div className="notice" role="status">
            {message}
          </div>
        )}
        <section className="sheet platform-section">
          <div className="sheet-heading">
            <h2>Authorized context</h2>
            <span>
              Actor <code>{desk.session?.actorId ?? "Loading"}</code>
            </span>
          </div>
          <div className="platform-form">
            <label>
              Tenant
              <select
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
        <div className="platform-grid">
          {context?.operator && (
            <section className="sheet platform-section">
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
                  });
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
              </form>
            </section>
          )}
          {admin && (
            <section className="sheet platform-section">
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
                  });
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
              </form>
            </section>
          )}
          {(admin || workspaceAdmin) && (
            <section className="sheet platform-section">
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
                    })
                  }
                >
                  Save tenant membership
                </button>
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
                    })
                  }
                >
                  Save workspace grant
                </button>
              </div>
            </section>
          )}
          {workspaceAdmin && (
            <section className="sheet platform-section">
              <div className="sheet-heading">
                <h2>Workspace invitation</h2>
                <span>Bound to this tenant and workspace</span>
              </div>
              <div className="platform-form">
                <label>
                  Invitation workspace role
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
                <button
                  disabled={busy}
                  onClick={() =>
                    action(async () => {
                      const result = await desk.request<{ token: string }>(
                        `/platform/workspaces/${workspace!.id}/invitations`,
                        {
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
                      setInvitation(result.token);
                      setMessage("Single-use workspace invitation created.");
                    })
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
              </div>
            </section>
          )}
          <section className="sheet platform-section">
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
                });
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
            </form>
          </section>
        </div>
        {workspace && (
          <Sources
            key={`${workspace.id}:${workspace.role}:${workspace.airlines.join(",")}:${workspace.stations.join(",")}:${workspace.capabilities?.join(",") ?? "role"}`}
            desk={desk}
            workspace={workspace}
            admin={!!workspaceAdmin}
            refreshContext={platform.refresh}
            onStarted={onStarted}
          />
        )}
      </main>
    </div>
  );
}
