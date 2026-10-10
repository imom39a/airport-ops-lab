import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { RequestError } from "./api";
import type { Desk } from "./presentation";
import type {
  PendingSource,
  PlatformContext,
  SourceCatalog,
  SourceConnection,
  SourceEnvelope,
  SourceReceipt,
  SourceRecord,
  SourceSnapshot,
  SourceStatus,
  SourceComparison,
  SourceRetention,
  Workspace,
} from "./platform-api";

const display = (value: unknown) =>
  value === undefined || value === null
    ? "Unavailable"
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
const instant = (value?: string) =>
  value ? new Date(value).toLocaleString() : "Not observed";
const terminal = (receipt?: SourceReceipt) =>
  receipt?.status === "confirmed" || receipt?.status === "rejected";
const outcome = (status: SourceReceipt["status"] | undefined) =>
  status === "confirmed"
    ? "Confirmed"
    : status === "rejected"
      ? "Rejected"
      : status === "unknown" || !status
        ? "Result unknown"
        : "Pending confirmation";

export function Sources({
  desk,
  workspace,
  admin,
  refreshContext,
  onStarted,
  view,
  onViewChange,
}: {
  desk: Desk;
  workspace: Workspace;
  admin: boolean;
  refreshContext: () => Promise<PlatformContext>;
  onStarted: () => void;
  view: string;
  onViewChange: (view: string) => void;
}) {
  const path = `/platform/workspaces/${workspace.id}`;
  const [unresolvedRequests, setUnresolvedRequests] = useState<SourceReceipt[]>(
    [],
  );
  const [catalog, setCatalog] = useState<SourceCatalog | null>(null);
  const [snapshot, setSnapshot] = useState<SourceSnapshot | null>(null);
  const [profileId, setProfileId] = useState("");
  const [preview, setPreview] = useState<{
    complete: boolean;
    records: SourceRecord[];
    errors: unknown[];
    checkpoint: unknown;
  } | null>(null);
  const [previewConnection, setPreviewConnection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [delivery, setDelivery] = useState("Loading workspace view");
  const [gate, setGate] = useState("B14");
  const [secretRefs, setSecretRefs] = useState<Record<string, string>>({});
  const [feedbackScope, setFeedbackScope] = useState("context");
  const [preset, setPreset] = useState("normal");
  const [selectedRecordId, setSelectedRecordId] = useState("");
  const [nextRequestCursor, setNextRequestCursor] = useState<string | null>(null);
  const pendingKey = `airline-source-request-v1:${desk.session?.actorId}:${workspace.id}`;
  const [pending, setPending] = useState<PendingSource | null>(() => {
    try {
      const saved = sessionStorage.getItem(pendingKey);
      const request = saved ? (JSON.parse(saved) as PendingSource) : null;
      if (
        request?.scope &&
        ((!workspace.airlines.includes("*") &&
          !workspace.airlines.includes(request.scope.airline)) ||
          (!workspace.stations.includes("*") &&
            !workspace.stations.includes(request.scope.station)))
      ) {
        sessionStorage.removeItem(pendingKey);
        return null;
      }
      return request;
    } catch {
      return null;
    }
  });
  const alive = useRef(true);
  const loadSequence = useRef(0);
  const activeSnapshot = useRef<SourceSnapshot | null>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const install = useCallback(
    (next: SourceSnapshot) => {
      if (!alive.current || next.workspaceId !== workspace.id) return;
      const old = activeSnapshot.current;
      if (
        old &&
        (next.generation < old.generation ||
          (next.cursor.viewId === old.cursor.viewId &&
            next.generation === old.generation &&
            next.cursor.sequence < old.cursor.sequence))
      )
        return;
      if (old && next.cursor.viewId !== old.cursor.viewId) {
        setPreview(null);
        setGate("");
        setSecretRefs({});
        setMessage(
          "Workspace access changed. The workstation replaced its authorized view.",
        );
      }
      const original = pendingRef.current;
      if (
        original &&
        original.viewId !== next.cursor.viewId &&
        !next.records.some((record) => record.id === original.envelope.recordId)
      ) {
        setPending(null);
        sessionStorage.removeItem(pendingKey);
      }
      if (old && next.generation !== old.generation) {
        setGate("");
        setMessage(
          "Source generation changed. The workstation replaced its current view.",
        );
      }
      activeSnapshot.current = next;
      setSnapshot(next);
    },
    [workspace.id, pendingKey],
  );
  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const [nextCatalog, nextSnapshot, nextRequests] = await Promise.all([
      admin
        ? desk.request<SourceCatalog>(`${path}/connections`)
        : Promise.resolve<SourceCatalog>({ profiles: [], connections: [] }),
      desk.request<SourceSnapshot>(`${path}/snapshot`),
      admin
        ? desk.request<{ operations: SourceReceipt[]; nextCursor: string | null }>(`${path}/operations?limit=20`)
        : Promise.resolve({ operations: [], nextCursor: null }),
    ]);
    if (!alive.current || sequence !== loadSequence.current) return;
    if (
      activeSnapshot.current &&
      activeSnapshot.current.cursor.viewId !== nextSnapshot.cursor.viewId
    ) {
      setSnapshot(null);
      setPreview(null);
      setCatalog(null);
      await refreshContext();
      if (!alive.current || sequence !== loadSequence.current) return;
    }
    setCatalog(nextCatalog);
    setUnresolvedRequests(nextRequests.operations);
    setNextRequestCursor(nextRequests.nextCursor);
    setProfileId((id) =>
      nextCatalog.profiles.some((p) => p.id === id)
        ? id
        : (nextCatalog.profiles[0]?.id ?? ""),
    );
    install(nextSnapshot);
  }, [desk.request, path, install, admin, refreshContext]);
  useEffect(() => {
    alive.current = true;
    if (workspace.mode === "demo")
      return () => {
        alive.current = false;
      };
    let source: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let recovering = false;
    let failures = 0;
    const recover = () => {
      if (stopped || recovering) return;
      recovering = true;
      source?.close();
      ++loadSequence.current;
      setSnapshot(null);
      setCatalog(null);
      setPreview(null);
      setUnresolvedRequests([]);
      setDelivery("Refreshing authorized workspace context");
      void refreshContext()
        .then(() => {
          if (!stopped) return load();
        })
        .then(() => {
          if (stopped) return;
          recovering = false;
          failures = 0;
          connect();
        })
        .catch((error) => {
          if (stopped) return;
          recovering = false;
          setError(error.message);
          setDelivery("Workspace view unavailable");
          timer = setTimeout(recover, Math.min(2000 * 2 ** failures++, 10000));
        });
    };
    const connect = () => {
      if (stopped) return;
      source = new EventSource(`/api/v1${path}/events`);
      source.onopen = () => {
        if (!stopped) setDelivery("Connected to workstation stream");
      };
      const update = (event: MessageEvent) => {
        if (stopped || recovering) return;
        try {
          const data = JSON.parse(event.data) as
            | SourceSnapshot
            | {
                snapshot?: SourceSnapshot;
                receipt?: SourceReceipt;
                operations?: SourceReceipt[];
              };
          const next = "workspaceId" in data ? data : data.snapshot;
          if (
            next &&
            activeSnapshot.current &&
            next.cursor.viewId !== activeSnapshot.current.cursor.viewId
          ) {
            recover();
            return;
          }
          if (next) install(next);
          if ("operations" in data && data.operations) {
            const receipt = data.operations.find(
              (r) => r.operationId === pendingRef.current?.envelope.operationId,
            );
            if (receipt)
              setPending((current) =>
                current ? { ...current, receipt: { ...current.receipt, ...receipt } } : current,
              );
          }
          if (
            "receipt" in data &&
            data.receipt &&
            data.receipt.operationId ===
              pendingRef.current?.envelope.operationId
          ) {
            const receipt = data.receipt;
            setPending((current) =>
              current ? { ...current, receipt: { ...current.receipt, ...receipt } } : current,
            );
          }
          void load().catch((e) => {
            if (!stopped) setError(e.message);
          });
        } catch {
          setDelivery("Refreshing workspace view");
          void load().catch((e) => {
            if (!stopped) setError(e.message);
          });
        }
      };
      source.addEventListener("snapshot", update as EventListener);
      source.addEventListener("refreshed", update as EventListener);
      source.addEventListener("operation", update as EventListener);
      source.addEventListener("source.status", (event) => {
        if (stopped || recovering) return;
        try {
          const status = JSON.parse(
            (event as MessageEvent).data,
          ) as SourceStatus;
          const current = activeSnapshot.current;
          if (
            !current ||
            status.workspaceId !== workspace.id ||
            status.generation !== current.generation ||
            status.viewId !== current.cursor.viewId
          ) {
            recover();
            return;
          }
          install({
            ...current,
            ready: status.ready,
            sourceHealth: status.sourceHealth,
            ingestionPaused: status.ingestionPaused,
            dispatchPaused: status.dispatchPaused,
            bindings: status.bindings ?? current.bindings,
          });
          setCatalog((catalog) =>
            catalog
              ? {
                  ...catalog,
                  connections: catalog.connections.map((connection) =>
                    connection.id === status.connectionId
                      ? {
                          ...connection,
                          ready: status.ready,
                          health: status.sourceHealth,
                          ingestionPaused: status.ingestionPaused,
                          dispatchPaused: status.dispatchPaused,
                        }
                      : connection,
                  ),
                }
              : catalog,
          );
        } catch {
          recover();
        }
      });
      source.addEventListener("resync.required", recover);
      source.onerror = recover;
    };
    void load()
      .then(connect)
      .catch((e) => {
        if (!stopped) {
          setError(e.message);
          setDelivery("Workspace view unavailable");
        }
      });
    return () => {
      alive.current = false;
      stopped = true;
      source?.close();
      if (timer) clearTimeout(timer);
    };
  }, [load, path, install, workspace.mode, workspace.id, refreshContext]);
  useEffect(() => {
    if (pending) sessionStorage.setItem(pendingKey, JSON.stringify(pending));
    else sessionStorage.removeItem(pendingKey);
  }, [pending, pendingKey]);
  const feedback = (scope: string, status?: SourceReceipt["status"]) => feedbackScope === scope && (error || message) ? <div className={`task-feedback ${error || (status && status !== "confirmed") ? "warning" : "success"}`} role={error ? "alert" : "status"}>{error || message}</div> : null;
  const action = async (work: () => Promise<void>, scope = view.toLowerCase()) => {
    setFeedbackScope(scope);
    const control =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (e) {
      if (alive.current) {
        setError((e as Error).message);
        if (workspace.mode !== "demo")
          await load().catch(() => {
            setSnapshot((current) =>
              current ? { ...current, ready: false } : current,
            );
            setDelivery("Workspace view unavailable");
          });
      }
    } finally {
      if (alive.current) {
        setBusy(false);
        requestAnimationFrame(() => {
          if (
            alive.current &&
            control?.isConnected &&
            document.activeElement === document.body
          )
            control.focus();
        });
      }
    }
  };
  const sourceAction = (
    connection: SourceConnection,
    name: string,
    body: unknown = {},
    scope = name === "rotate" ? `${connection.id}:credential` : connection.id,
  ) =>
    action(async () => {
      const result = await desk.request<{
        snapshot?: SourceSnapshot;
        complete?: boolean;
        records?: SourceRecord[];
        errors?: unknown[];
        checkpoint?: unknown;
      }>(`${path}/connections/${connection.id}/${name}`, body);
      if (!alive.current) return;
      if (name === "preview") {
        setPreview({
          complete: !!result.complete,
          records: result.records ?? [],
          errors: result.errors ?? [],
          checkpoint: result.checkpoint,
        });
        setPreviewConnection(connection.id);
      }
      if (result.snapshot) install(result.snapshot);
      await load();
      await refreshContext();
      setMessage(
        name === "activate"
          ? "Source activated. Current observations use the new generation."
          : `${connection.label}: ${name} completed.`,
      );
      if (name === "rotate") setSecretRefs(current => ({ ...current, [connection.id]: "" }));
    }, scope);
  const start = async () => {
    const next = await desk.start(
      preset,
      "staff",
      workspace.id,
      workspace.mode === "training"
        ? snapshot?.records.find((r) => r.kind === "flightLeg")?.id
        : undefined,
    );
    if (next) onStarted();
  };
  if (workspace.mode === "demo")
    return (
      <section className="sheet platform-section" hidden={view !== "Overview"}>
        <div className="sheet-heading">
          <h2>Simulator provider</h2>
          <span>Offline synthetic authority</span>
        </div>
        <div className="platform-form">
          <p>
            Home, Lobby, Gate, virtual documents, and the simulation clock use
            the existing isolated demo runs.
          </p>
          {feedback("overview")}
          {workspace.id !== "demo-workspace" && (
            <>
              <label>
                Workspace scenario
                <select
                  value={preset}
                  onChange={(e) => setPreset(e.target.value)}
                >
                  <option value="normal">Normal departure</option>
                  <option value="core-recovery">Core recovery</option>
                  <option value="station-operations">Station operations</option>
                  <option value="empty-lab">Empty lab</option>
                </select>
              </label>
              <button
                disabled={
                  busy ||
                  !["facilitator", "airport-agent"].includes(workspace.role)
                }
                onClick={() => action(start)}
              >
                Start workspace simulation
              </button>
            </>
          )}
        </div>
      </section>
    );
  const record = snapshot?.records.find((r) => r.id === selectedRecordId && r.kind === "flightLeg") ?? snapshot?.records.find((r) => r.kind === "flightLeg");
  const actionBinding = snapshot?.bindings?.find((binding) => binding.capability === "flight.setGate" && binding.airline === record?.airline && binding.station === record?.station && binding.namespace === record?.provenance.namespace);
  const readBinding = snapshot?.bindings?.find((binding) => binding.capability === "flight.read" && binding.airline === record?.airline && binding.station === record?.station && binding.namespace === record?.provenance.namespace);
  const sourceHealth = readBinding?.health ? { ...readBinding.health, ...readBinding.freshness, backlog: snapshot?.sourceHealth.backlog } : snapshot?.sourceHealth;
  const canWrite =
    delivery === "Connected to workstation stream" &&
    workspace.mode === "connected" &&
    ["facilitator", "airport-agent"].includes(workspace.role) &&
    !!snapshot &&
    snapshot.capabilities.includes("flight.setGate") &&
    snapshot.capabilities.includes("operation.lookup") &&
    (snapshot.bindings ? !!actionBinding?.available : snapshot.ready && sourceHealth?.state === "healthy" && !snapshot.dispatchPaused) &&
    !pending;
  const submit = () =>
    action(async () => {
      if (!snapshot || !record || !canWrite) return;
      const envelope: SourceEnvelope = {
        operationId: crypto.randomUUID(),
        command: "setGate",
        recordId: record.id,
        generation: snapshot.generation,
        expectedRevision: record.provenance.sourceRevision,
        payload: { gate },
      };
      const request: PendingSource = {
        namingContext: desk.captureNaming(workspace.id),
        workspaceId: workspace.id,
        viewId: snapshot.cursor.viewId,
        scope: { airline: record.airline, station: record.station },
        envelope,
      };
      setPending(request);
      sessionStorage.setItem(pendingKey, JSON.stringify(request));
      try {
        const receipt = await desk.request<SourceReceipt>(
          `${path}/commands`,
          envelope,
          request.namingContext ?? null,
        );
        if (alive.current) setPending({ ...request, receipt });
        await load();
      } catch (e) {
        if (alive.current) {
          if (e instanceof RequestError && e.status < 500) {
            setPending(null);
            setError(`Request refused: ${e.message}`);
          } else
            setError(
              `Result not confirmed. Resolve original request ${envelope.operationId}. ${(e as Error).message}`,
            );
        }
      }
    }, "request-submit");
  return (
    <>
      {view === "Sources" && !admin && <div className="sheet empty">Source configuration requires a workspace administrator.</div>}
      {view === "Requests" && workspace.mode !== "connected" && !admin && <div className="sheet empty">This training workspace uses synthetic passenger operations. Open the training desk from Overview.</div>}
      <section className="sheet platform-section" hidden={view !== "Overview"}>
        <div className="sheet-heading">
          <h2>Source health and capabilities</h2>
          <span>{delivery}</span>
        </div>
        <div className="source-summary">
          <div>
            <strong>
              {snapshot?.ready
                ? "Source view ready"
                : "Source view unavailable"}
            </strong>
            <span>
              Generation {snapshot?.generation ?? workspace.sourceGeneration}
            </span>
          </div>
          <div>
            <strong>
              Upstream source · {sourceHealth?.state ?? "No active source"}
            </strong>
            <span>
              Last successful synchronization:{" "}
              {instant(sourceHealth?.lastSuccessAt)}
            </span>
            <span>
              Source observed: {instant(sourceHealth?.upstreamObservedAt)}
            </span>
            <span>Synchronization age: {sourceHealth?.ageMs === null || sourceHealth?.ageMs === undefined ? "Unavailable" : `${Math.floor(sourceHealth.ageMs / 1000)} seconds`} · {sourceHealth?.stale === undefined ? "Freshness unavailable" : sourceHealth.stale ? "Stale" : "Within declared freshness"}</span>
            <span>Source backlog: {display(sourceHealth?.backlog)}</span>
          </div>
          <div>
            <strong>
              {workspace.mode === "training"
                ? "Synthetic passenger authority"
                : "Connected capabilities"}
            </strong>
            <span>
              {snapshot?.capabilities.join(", ") ||
                "No active source capabilities"}
            </span>
            <span>
              {workspace.mode === "training"
                ? "Passenger servicing remains in a separate synthetic run. This source provides flight observations."
                : "Check-in, boarding, bags, and physical devices are unavailable on this connected source."}
            </span>
          </div>
        </div>
        {feedback("overview")}
        {workspace.mode === "training" && (
          <div className="training-notice">
            <b>Training flight overlay</b>
            <p>
              Import a pinned flight snapshot into a separate synthetic run.
              Live source facts and wall time do not advance simulation time or
              change synthetic passengers.
            </p>
            <label>
              Training scenario
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value)}
              >
                <option value="normal">Normal departure</option>
                <option value="core-recovery">Core recovery</option>
                <option value="empty-lab">Empty lab</option>
              </select>
            </label>
            <button
              className="primary"
              disabled={
                busy ||
                !snapshot?.ready ||
                !snapshot.records.some((r) => r.kind === "flightLeg") ||
                !["facilitator", "airport-agent"].includes(workspace.role)
              }
              onClick={() => action(start)}
            >
              Import snapshot and start training
            </button>
            <small>
              A facilitator or airport-agent workspace grant is required.
            </small>
          </div>
        )}
      </section>
      {feedback("context")}
      {view === "Overview" && pending && <div className={`task-feedback ${pending.receipt?.status === "confirmed" ? "success" : "warning"}`}><strong>{outcome(pending.receipt?.status)}</strong><span>An original external request is saved for this workspace.</span><button onClick={() => onViewChange("Requests")}>View original request</button></div>}
      {view === "Requests" && feedback("requests")}
      {view === "Audit" && feedback("audit")}

      {admin && (
        <section className="sheet platform-section" hidden={view !== "Sources"}>
          <div className="sheet-heading">
            <h2>Source administration</h2>
            <span>Approved profiles · server-held credentials</span>
          </div>
          <form
            className="platform-form source-create"
            onSubmit={(e) => {
              e.preventDefault();
              void action(async () => {
                await desk.request(`${path}/connections`, { profileId });
                await load();
                setMessage(
                  "Prepared source connection created. Test and preview before activation.",
                );
              });
            }}
          >
            <label>
              Provider profile
              <select
                value={profileId}
                onChange={(e) => setProfileId(e.target.value)}
              >
                {catalog?.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={busy || !profileId}>
              Create source connection
            </button>
          </form>
          {feedback("sources")}
          <div className="connections">
            {catalog?.connections.map((c) => (
              <article className="connection-card" key={c.id}>
                <div>
                  <h3>{c.label}</h3>
                  <span className="badge">
                    {c.active ? "Active source" : "Prepared replacement"}
                  </span>{" "}
                  <span className="badge">{c.health.state}</span>
                </div>
                <dl>
                  <div>
                    <dt>Source identity</dt>
                    <dd>{c.namespace}</dd>
                  </div>
                  <div>
                    <dt>Configuration / mapping</dt>
                    <dd>
                      {c.configurationVersion} / {c.mappingVersion}
                    </dd>
                  </div>
                  <div>
                    <dt>Synchronization checkpoint</dt>
                    <dd>
                      {c.checkpoint
                        ? `${c.checkpoint.epoch} · ${c.checkpoint.cursor}`
                        : c.observationReady ? "Unavailable for this observation feed" : "Not synchronized"}
                    </dd>
                  </div>
                  <div>
                    <dt>Provider calls / failures</dt>
                    <dd>
                      {c.usage.requests} / {c.usage.failures}
                    </dd>
                  </div>
                  <div>
                    <dt>Health detail</dt>
                    <dd>{c.health.code ?? c.health.state}</dd>
                  </div>
                </dl>
                {c.observationReady && !c.ready && <p>Source provides read-only observations · {c.observationCoverage ?? "unknown"} coverage. Operational readiness remains unavailable.</p>}
                {feedback(c.id)}
                <div className="source-actions">
                  <button
                    disabled={busy}
                    onClick={() => sourceAction(c, "test")}
                  >
                    Test source
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => sourceAction(c, "preview")}
                  >
                    Preview source
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => sourceAction(c, "sync")}
                  >
                    Synchronize source
                  </button>
                  <button
                    disabled={busy || c.active}
                    onClick={() => sourceAction(c, "activate")}
                  >
                    Activate source
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      sourceAction(c, "pause", {
                        ingestionPaused: !c.ingestionPaused,
                      })
                    }
                  >
                    {c.ingestionPaused ? "Resume ingestion" : "Pause ingestion"}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      sourceAction(c, "pause", {
                        dispatchPaused: !c.dispatchPaused,
                      })
                    }
                  >
                    {c.dispatchPaused ? "Resume dispatch" : "Pause dispatch"}
                  </button>
                </div>
                <form
                  className="credential-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sourceAction(c, "rotate", { secretRef: secretRefs[c.id] ?? "" });
                  }}
                >
                  <label>
                    Credential reference for {c.label}
                    <input
                      required
                      type="password"
                      value={secretRefs[c.id] ?? ""}
                      onChange={(e) => setSecretRefs(current => ({ ...current, [c.id]: e.target.value }))}
                      autoComplete="off"
                    />
                  </label>
                  {feedback(`${c.id}:credential`)}
                  <button disabled={busy || !secretRefs[c.id]}>
                    Rotate credential
                  </button>
                </form>
          {preview && previewConnection === c.id && (
            <div className="source-preview" role="status">
              <h3>
                Source preview · {preview.complete ? "Complete" : "Incomplete"}
              </h3>
              <p>
                Connection {previewConnection} · {preview.records.length}{" "}
                authorized records · {preview.errors.length} mapping errors.
              </p>
              {preview.errors.length > 0 && (
                <pre>{JSON.stringify(preview.errors, null, 2)}</pre>
              )}
              <RecordTable records={preview.records} />
            </div>
          )}
                <CandidateReview desk={desk} path={path} connection={c} profiles={catalog.profiles} busy={busy}
                  onAction={(name, body) => sourceAction(c, name, body, `${c.id}:review:${name}`)}
                  feedback={name => feedback(`${c.id}:review:${name}`)} />
              </article>
            ))}
          </div>

        </section>
      )}
      <section className="sheet platform-section" hidden={view !== "Overview"}>
        <div className="sheet-heading">
          <h2>Current source observations</h2>
          <button disabled={busy} onClick={() => action(load)}>
            Refresh observations
          </button>
        </div>
        {snapshot?.records.length ? (
          <RecordTable records={snapshot.records} />
        ) : (
          <p className="empty">
            No authorized observations are available. Test, synchronize, and
            activate an approved source.
          </p>
        )}
      </section>
      {workspace.mode === "connected" && (
        <section className="sheet platform-section" hidden={view !== "Requests"}>
          <div className="sheet-heading">
            <h2>External request</h2>
            <span>
              Confirmed source effect is separate from local acceptance
            </span>
          </div>
          <div className="platform-form">
            <label>Connected operating flight<select disabled={busy} value={record?.id ?? ""} onChange={(event) => { setSelectedRecordId(event.target.value); setGate(""); }}><option value="" disabled>Select a flight observation</option>{snapshot?.records.filter((record) => record.kind === "flightLeg").map((record) => <option key={record.id} value={record.id}>{display(record.data.displayFlight ?? record.externalId)} · {record.station} · {record.provenance.namespace}</option>)}</select></label>
            <small>Gate action owner: {actionBinding?.connectionId ?? "Unavailable for this operating flight"}</small>
            <label>
              New source gate
              <input disabled={busy} value={gate} onChange={(e) => setGate(e.target.value)} />
            </label>
            {feedback("request-submit")}
            <button
              className="primary"
              disabled={busy || !canWrite || !record || !gate}
              onClick={submit}
            >
              Request gate change
            </button>
            <p className="subtle">
              {canWrite
                ? "Sends setGate to the active source with its current revision and generation."
                : "Gate changes are unavailable until source capability, readiness, current grants, and prior request resolution permit dispatch."}
            </p>
            <button disabled>Passenger check-in unavailable</button>
            <button disabled>Boarding unavailable</button>
          </div>
        </section>
      )}
      {pending && snapshot && (
        <section
          className="sheet platform-section"
          aria-label="Original external request"
          hidden={view !== "Requests"}
        >
          <div className="sheet-heading">
            <h2>{outcome(pending.receipt?.status)}</h2>
            <span>{pending.receipt?.status ?? "unknown"}</span>
          </div>
          <div className="platform-form">
            <p>
              {pending.receipt?.message ??
                "Local reply did not establish an outcome. Keep the original request identity."}
            </p>
            {pending.receipt && <OperationEvidence receipt={pending.receipt} />}
            <code>{pending.envelope.operationId}</code>
            <p>
              Original generation {pending.envelope.generation} · Connection{" "}
              {pending.receipt?.connectionId ??
                "Pinned by server on acceptance"}
            </p>
            {feedback("original-request", pending.receipt?.status)}
            <button
              disabled={busy}
              onClick={() =>
                action(async () => {
                  const receipt = await desk.request<SourceReceipt>(
                    `${path}/operations/${pending.envelope.operationId}`,
                  );
                  if (alive.current) setPending({ ...pending, receipt });
                  await load();
                  setMessage(`Original result recovered: ${receipt.status}.`);
                }, "original-request")
              }
            >
              Resolve original external request
            </button>
            {terminal(pending.receipt) && (
              <button disabled={busy} onClick={() => setPending(null)}>
                Acknowledge request result
              </button>
            )}
          </div>
        </section>
      )}
      {admin && (
        <section
          className="sheet platform-section"
          aria-label="Workspace original request reconciliation"
         hidden={view !== "Requests"}>
          <div className="sheet-heading">
            <h2>Original requests needing reconciliation</h2>
            <button disabled={busy} onClick={() => action(load)}>
              Refresh original requests
            </button>
          </div>
          <div className="platform-form">
            <p className="subtle">
              Inspect original source results for authorized requests in this
              workspace. Recovery keeps the original destination and identity.
            </p>
            {unresolvedRequests.length === 0 ? (
              <p>
                No unresolved requests in your current administration scope.
              </p>
            ) : (
              unresolvedRequests.map((receipt) => (
                <div key={receipt.operationId}>
                  <strong>{outcome(receipt.status)}</strong>
                  <code>{receipt.operationId}</code>
                  <p>
                    {receipt.command} · original generation {receipt.generation}{" "}
                    · connection {receipt.connectionId}
                  </p>
                  <small>
                    {receipt.message ??
                      "The source result needs reconciliation before ownership can transfer."}
                  </small>
                  <OperationEvidence receipt={receipt} />
                  {feedback(`reconcile:${receipt.operationId}`, receipt.status)}
                  <button
                    disabled={busy}
                    onClick={() =>
                      action(async () => {
                        const original = await desk.request<SourceReceipt>(
                          `${path}/operations/${receipt.operationId}`,
                        );
                        if (!alive.current) return;
                        if (
                          pendingRef.current?.envelope.operationId ===
                          original.operationId
                        )
                          setPending((current) =>
                            current
                              ? { ...current, receipt: original }
                              : current,
                          );
                        await load();
                        setMessage(
                          `Original result recovered: ${original.status}.`,
                        );
                      }, `reconcile:${receipt.operationId}`)
                    }
                  >
                    Recover original result
                  </button>
                </div>
              ))
            )}
            {feedbackScope.startsWith("reconcile:") && !unresolvedRequests.some(receipt => feedbackScope === `reconcile:${receipt.operationId}`) && feedback(feedbackScope)}
            {nextRequestCursor !== null && <button disabled={busy} onClick={() => action(async () => {
              const page = await desk.request<{ operations: SourceReceipt[]; nextCursor: string | null }>(`${path}/operations?after=${encodeURIComponent(nextRequestCursor)}&limit=20`);
              if (!alive.current) return;
              setUnresolvedRequests((current) => [...new Map([...current, ...page.operations].map((receipt) => [receipt.operationId, receipt])).values()]);
              setNextRequestCursor(page.nextCursor);
            })}>Load more original requests</button>}
          </div>
        </section>
      )}
      {admin && <div hidden={view !== "Audit"}><SourceAdministrationEvidence desk={desk} path={path} busy={busy} runAction={work => action(work, "audit")} /></div>}
    </>
  );
}

function CandidateReview({ desk, path, connection, profiles, busy, onAction, feedback }: { desk: Desk; path: string; connection: SourceConnection; profiles: SourceCatalog["profiles"]; busy: boolean; onAction: (name: string, body?: unknown) => Promise<void>; feedback: (name: string) => ReactNode }) {
  const [comparison, setComparison] = useState<SourceComparison | null>(null);
  const [profile, setProfile] = useState(connection.profileId);
  const [airlines, setAirlines] = useState(connection.airlines.join(","));
  const [stations, setStations] = useState(connection.stations.join(","));
  const [capabilities, setCapabilities] = useState(connection.capabilities);
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const evidence = JSON.stringify([connection.id, connection.configurationVersion, connection.generation, connection.ready, connection.observationReady, connection.observationCoverage, connection.health.state, connection.health.code, connection.ingestionPaused, connection.localObservationRevision, connection.preparedObservationRevision, connection.checkpoint]);
  const reviewLifetime = useRef(0);
  useEffect(() => {
    // Restored source facts cannot revive a withdrawn local comparison request.
    reviewLifetime.current++;
    setComparison(null); setLoading(false); setError("");
    return () => { reviewLifetime.current++; };
  }, [evidence, path]);
  const review = async () => {
    const requestedLifetime = ++reviewLifetime.current;
    const current = () => alive.current && requestedLifetime === reviewLifetime.current;
    setLoading(true); setError("");
    try { const result = await desk.request<SourceComparison>(`${path}/connections/${connection.id}/comparison`); if (current()) setComparison(result); }
    catch (error) { if (current()) setError((error as Error).message); }
    finally { if (current()) setLoading(false); }
  };
  const declared = profiles.find((item) => item.id === profile)?.capabilities ?? connection.capabilities;
  const split = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
  const choose = (capability: string, checked: boolean) => setCapabilities((current) => checked ? [...current, capability] : current.filter((item) => item !== capability));
  const eligible = capabilities.length > 0 && capabilities.every(capability => comparison?.activation.eligibleCapabilities.includes(capability));
  return <div className="source-comparison">
    <button disabled={busy || loading} onClick={review}>Review source comparison</button>
    {error && <p role="alert">{error}</p>}
    {!connection.active && <details><summary>Edit prepared source</summary><form className="platform-form" onSubmit={(event) => { event.preventDefault(); void onAction("update", { profileId: profile, airlines: split(airlines), stations: split(stations), capabilities }); }}>
      <label>Reviewed provider profile<select value={profile} onChange={(event) => { setProfile(event.target.value); setCapabilities(profiles.find((item) => item.id === event.target.value)?.capabilities ?? []); }}>{profiles.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <label>Source airlines<input value={airlines} onChange={(event) => setAirlines(event.target.value)} required /></label>
      <label>Source stations<input value={stations} onChange={(event) => setStations(event.target.value)} required /></label>
      <fieldset><legend>Prepared source capabilities</legend><div className="source-capability-choice">{declared.map((capability) => <label key={capability}><input type="checkbox" checked={capabilities.includes(capability)} onChange={(event) => choose(capability, event.target.checked)} />{capability}</label>)}</div></fieldset>
      {feedback("update")}
      <button disabled={busy || !capabilities.length}>Save prepared source</button>
    </form></details>}
    {comparison && <div><h4>Candidate versus current authority</h4><div className="table-scroll"><table aria-label="Source candidate comparison"><thead><tr><th>Review</th><th>Current</th><th>Candidate</th></tr></thead><tbody>
      <tr><th scope="row">Source namespace</th><td>{comparison.identity.namespaceChanged ? "Different authoritative namespace" : "Same namespace or first source"}</td><td>{connection.namespace}</td></tr>
      <tr><th scope="row">Record coverage</th><td>{coverage(comparison.coverage.active)}</td><td>{coverage(comparison.coverage.candidate)}</td></tr>
      <tr><th scope="row">Airlines and stations</th><td>{comparison.scope.active ? `${comparison.scope.active.airlines.join(", ")} · ${comparison.scope.active.stations.join(", ")}` : "No current source"}</td><td>{comparison.scope.candidate.airlines.join(", ")} · {comparison.scope.candidate.stations.join(", ")}</td></tr>
      <tr><th scope="row">Mapping version</th><td>{display(comparison.mapping.active)}</td><td>{comparison.mapping.candidate}</td></tr>
      <tr><th scope="row">Policy version</th><td>{display(comparison.policy.active)}</td><td>{comparison.policy.candidate}</td></tr>
      <tr><th scope="row">Identity coverage</th><td>{comparison.identity.missing.length} missing</td><td>{comparison.identity.added.length} added</td></tr>
      <tr><th scope="row">Changed source facts</th><td>Current authoritative facts</td><td>{comparison.differences?.map((difference) => `${difference.identity}: ${difference.fields.join(", ")}`).join(" · ") || "No changed fields"}</td></tr>
    </tbody></table></div><p>Recovery: {comparison.recovery ? `${comparison.recovery.idempotency} · original-result lookup ${comparison.recovery.lookup ? "supported" : "unavailable"}` : "Inspect this provider's recovery contract"}. Candidate {comparison.activation.mode === "operational" ? "ready for declared capabilities" : comparison.activation.mode === "observations" ? `ready for read-only observations · ${comparison.activation.coverage} coverage. Operational readiness remains unavailable` : "requires healthy synchronization and active ingestion"}.</p>
      <fieldset><legend>Capabilities to activate</legend><div className="source-capability-choice">{connection.capabilities.map((capability) => <label key={capability}><input type="checkbox" checked={capabilities.includes(capability)} onChange={(event) => choose(capability, event.target.checked)} />{capability}</label>)}</div></fieldset>
      <label className="source-transfer"><input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} />Transfer selected capabilities from current owners</label>
      <p>Each activation creates a new generation. Original requests retain their destinations. Other capability owners remain active.</p>
      {feedback("activate")}
      <button disabled={busy || !eligible} onClick={() => void onAction("activate", { capabilities, ...(replace ? { replace: true } : {}), ...(comparison.reviewFingerprint ? { reviewFingerprint: comparison.reviewFingerprint } : {}) })}>{connection.generation > 0 && !connection.active ? "Rollback selected capabilities" : "Activate reviewed capabilities"}</button>
      <ul aria-label="Current capability owners">{comparison.currentBindings.map((binding) => <li key={`${binding.capability}:${binding.airline}:${binding.station}`}>{binding.capability} · {binding.airline} · {binding.station} · {binding.connectionId}</li>)}</ul>
    </div>}
    {!comparison && feedback("activate")}
  </div>;
}
const coverage = (counts: Record<string, number>) => Object.entries(counts).map(([kind, count]) => `${kind}: ${count}`).join(" · ") || "No records";

function OperationEvidence({ receipt }: { receipt: SourceReceipt }) {
  return <div className="source-evidence"><p>Dispatch: {receipt.dispatchAdmission === "not-sent" ? "Queued · no command sent" : receipt.dispatchAdmission ?? "Original route retained"} · Attempts: {receipt.attempts ?? "Unavailable"}</p>{receipt.nextAttemptAt && <p>Next attempt: {instant(receipt.nextAttemptAt)}</p>}{receipt.transitions?.length ? <details><summary>Request transition history</summary><div className="table-scroll"><table aria-label="Request transition history"><thead><tr><th>Outcome</th><th>Actor</th><th>Attempt</th><th>Recorded</th></tr></thead><tbody>{receipt.transitions.map((transition, index) => <tr key={index}><td>{transition.status}{transition.code ? ` · ${transition.code}` : ""}</td><td>{transition.actorId}</td><td>{transition.attempt}</td><td>{new Date(transition.created).toLocaleString()}</td></tr>)}</tbody></table></div></details> : null}</div>;
}

function SourceAdministrationEvidence({ desk, path, busy, runAction }: { desk: Desk; path: string; busy: boolean; runAction: (work: () => Promise<void>) => Promise<void> }) {
  const [retention, setRetention] = useState<SourceRetention | null>(null);
  const [audit, setAudit] = useState<{ created: string; code: string; actorId: string; subject?: string }[]>([]);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = async () => {
    const [policy, history] = await Promise.all([desk.request<{ retention: SourceRetention }>(`${path}/retention`), desk.request<{ entries: typeof audit }>(`${path}/audit`)]);
    if (!alive.current) return;
    setRetention(policy.retention); setAudit(history.entries);
  };
  return <section className="sheet platform-section source-evidence"><div className="sheet-heading"><h2>Source audit and retention</h2><button disabled={busy} onClick={() => void runAction(load)}>Inspect source administration</button></div>{retention && <form className="platform-form" onSubmit={(event) => { event.preventDefault(); void runAction(async () => { await desk.request(`${path}/retention`, retention); await load(); }); }}><p>Unresolved requests, operation identities, and current records retain separate protected lifetimes.</p>{(Object.keys(retention) as (keyof SourceRetention)[]).map((field) => <label key={field}>{({ auditEntries: "Audit entries", diagnosticEntries: "Diagnostic entries", viewEntries: "Authorized view entries", completedOperationDetails: "Completed request details", operationTransitions: "Request transitions", callbackEntries: "Authenticated callback entries" })[field]}<input type="number" min="1" max="10000" required value={retention[field]} onChange={(event) => setRetention((current) => current ? { ...current, [field]: Number(event.target.value) } : current)} /></label>)}<button disabled={busy}>Save retention classes</button></form>}{audit.length > 0 && <div className="table-scroll"><table aria-label="Attributable source audit"><thead><tr><th>Change</th><th>Actor</th><th>Subject</th><th>Recorded</th></tr></thead><tbody>{audit.map((entry, index) => <tr key={index}><td>{entry.code}</td><td>{entry.actorId}</td><td>{entry.subject ?? "Source worker"}</td><td>{instant(entry.created)}</td></tr>)}</tbody></table></div>}</section>;
}

function RecordTable({ records }: { records: SourceRecord[] }) {
  return <div className="table-scroll"><table className="source-records"><caption className="sr-only">Authorized source observations</caption><tbody>
    {records.map(record => <tr key={record.id}><td>
      <div className="source-record-heading"><strong>{display(record.data.displayFlight ?? record.data.flightNumber ?? record.externalId)}</strong><span>{record.airline} · {record.station} · {record.kind}</span>{record.data.gate !== undefined && <b>Gate {display(record.data.gate)}</b>}</div>
      <div className="source-record-summary">
        {(record.data.departureStation !== undefined || record.data.arrivalStation !== undefined) && <span>{display(record.data.departureStation)} → {display(record.data.arrivalStation)}</span>}
        <span>{display(record.data.departureLocalDate ?? record.data.originDate ?? record.data.scheduledDeparture)}</span>
        <span>Observed {record.provenance.sourceMetadata?.observedAt === "unavailable" ? "Unavailable from provider" : instant(record.provenance.sourceObservedAt)}</span>
        <span>Source {record.provenance.namespace}</span>
        {(record.data.status !== undefined || record.data.acceptanceStatus !== undefined) && <span>Source state {display(record.data.status ?? record.data.acceptanceStatus)}</span>}
      </div>
      <details><summary>Source facts and provenance · {record.externalId}</summary>
        <div className="source-record-evidence"><dl>{Object.entries(record.data).map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{display(value)}</dd></div>)}</dl>
          <dl>{Object.entries({ "Source namespace": record.provenance.namespace, Connection: record.provenance.connectionId, Revision: record.provenance.sourceMetadata?.revision === "unavailable" ? "Unavailable from provider" : record.provenance.sourceRevision, "Source observed": record.provenance.sourceMetadata?.observedAt === "unavailable" ? "Unavailable from provider" : instant(record.provenance.sourceObservedAt), "Locally ingested": instant(record.provenance.ingestedAt), "Configuration / mapping": `${record.provenance.configurationVersion} / ${record.provenance.mappingVersion}` }).map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{display(value)}</dd></div>)}</dl></div>
      </details>
    </td></tr>)}
  </tbody></table></div>;
}
