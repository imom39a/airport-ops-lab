import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BrowserNamingReference, ClientAssociation, ClientProfile, NamingMutationReceipt, NamingRegistry } from "@airline/contracts";
import type { Desk } from "./presentation";
import { RequestError } from "./api";
import { namingReferenceKey, rememberNaming, rememberReference } from "./client-naming";

type OriginalMutation = { path: string; body: { operationId: string; [key: string]: unknown }; message: string };
type MutationContext = { scope: string; generation: number; catalogEpoch: number; authorization: string };
type NamingReadView = { value: NamingRegistry; association: ClientAssociation | null; browserReference: BrowserNamingReference; scope: string; authorization: string };
const changeKey = (workspaceId: string) => `airline-client-naming-change-v1:${workspaceId}`;
const changedEvent = "airline-client-naming-changed";

function publishChange(workspaceId: string) {
  localStorage.setItem(changeKey(workspaceId), crypto.randomUUID());
  window.dispatchEvent(new CustomEvent(changedEvent, { detail: workspaceId }));
}

export function useClientNaming(desk: Desk, workspaceId: string, authorization = "") {
  const path = `/platform/workspaces/${workspaceId}/client-naming`;
  const key = `airline-naming-mutation-v1:${desk.session?.actorId}:${workspaceId}`;
  const [readView, setReadView] = useState<NamingReadView | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [original, setOriginal] = useState<OriginalMutation | null>(null);
  const sequence = useRef(0);
  const mutationGeneration = useRef(0);
  const registryEpoch = useRef(0);
  const currentAuthorization = useRef(authorization);
  currentAuthorization.current = authorization;
  const scope = useRef("");
  scope.current = `${desk.session?.actorId}:${workspaceId}`;
  const currentView = readView?.scope === scope.current && readView.authorization === authorization ? readView : null;
  const registry = currentView?.value ?? null;
  const association = currentView?.association ?? null;
  const browserReference = currentView?.browserReference ?? null;
  const previousAuthorization = useRef({ scope: scope.current, authorization });
  const load = useCallback(async () => {
    if (!workspaceId || !desk.session) return;
    const requested = ++sequence.current, capturedScope = scope.current, capturedGeneration = mutationGeneration.current, capturedAuthorization = currentAuthorization.current;
    try {
    const [next, browser] = await Promise.all([
      desk.request<NamingRegistry>(path),
      desk.request<BrowserNamingReference>(`${path}/browser-reference`),
    ]);
    if (requested !== sequence.current || capturedScope !== scope.current || capturedGeneration !== mutationGeneration.current || capturedAuthorization !== currentAuthorization.current) return;
    const acceptView = (current: ClientAssociation | null) => {
      registryEpoch.current++;
      setReadView({ value: next, browserReference: browser, association: current, scope: capturedScope, authorization: capturedAuthorization });
      rememberReference(workspaceId, browser.associationId); rememberNaming(workspaceId, current);
    };
    const reference = browser.associationId;
    if (!reference) { acceptView(null); setError(""); return; }
    try {
      const current = await desk.request<ClientAssociation>(`${path}/associations/${encodeURIComponent(reference)}`);
      if (requested !== sequence.current || capturedScope !== scope.current || capturedGeneration !== mutationGeneration.current || capturedAuthorization !== currentAuthorization.current) return;
      acceptView(current); setError("");
    } catch (failure) {
      if (requested !== sequence.current || capturedScope !== scope.current || capturedGeneration !== mutationGeneration.current || capturedAuthorization !== currentAuthorization.current) return;
      if (failure instanceof RequestError && failure.status === 401) { setReadView(null); rememberNaming(workspaceId, null); }
      else acceptView(null);
      setError((failure as Error).message);
      return failure as Error;
    }
    } catch (failure) {
      if (requested !== sequence.current || capturedScope !== scope.current || capturedGeneration !== mutationGeneration.current || capturedAuthorization !== currentAuthorization.current) return;
      if (failure instanceof RequestError && [401, 403].includes(failure.status)) {
        setReadView(null); setMessage("");
        rememberNaming(workspaceId, null);
      }
      throw failure;
    }
  }, [desk.request, desk.session?.actorId, workspaceId, path]);
  useEffect(() => {
    sequence.current++; setReadView(null); setBusy(false); setError(""); setMessage("");
    rememberNaming(workspaceId, null); setLoading(true);
    try { setOriginal(JSON.parse(sessionStorage.getItem(key) ?? "null")); } catch { setOriginal(null); }
    let alive = true;
    void load().catch(failure => { if (alive) setError(failure.message); }).finally(() => { if (alive) setLoading(false); });
    const changed = (event: StorageEvent) => { if (event.key === namingReferenceKey(workspaceId) || event.key === changeKey(workspaceId)) void load().catch(failure => setError(failure.message)); };
    const localChange = (event: Event) => { if ((event as CustomEvent<string>).detail === workspaceId) void load().catch(failure => setError(failure.message)); };
    window.addEventListener("storage", changed);
    window.addEventListener(changedEvent, localChange);
    return () => { alive = false; sequence.current++; window.removeEventListener("storage", changed); window.removeEventListener(changedEvent, localChange); };
  }, [workspaceId, desk.session?.actorId, load, key]);
  useLayoutEffect(() => {
    const previous = previousAuthorization.current;
    previousAuthorization.current = { scope: scope.current, authorization };
    if (previous.scope !== scope.current || previous.authorization !== authorization) {
      setReadView(null); rememberNaming(workspaceId, null);
      if (previous.scope === scope.current) void load().catch(failure => setError(failure.message));
    }
  }, [authorization, load, workspaceId]);
  const captureMutation = (): MutationContext => ({ scope: scope.current, generation: ++mutationGeneration.current, catalogEpoch: registryEpoch.current, authorization: currentAuthorization.current });
  const isCurrentMutation = (context: MutationContext) => context.scope === scope.current && context.generation === mutationGeneration.current;
  const complete = (pending: OriginalMutation, receipt: NamingMutationReceipt, context: MutationContext) => {
    if (!isCurrentMutation(context)) return;
    sessionStorage.removeItem(key); setOriginal(null); setMessage(pending.message);
    const value = receipt.value;
    const canMerge = context.catalogEpoch === registryEpoch.current && context.authorization === currentAuthorization.current;
    if (canMerge && "kind" in value) setReadView(current => {
      if (!current || current.scope !== context.scope || current.authorization !== context.authorization) return current;
      const previous = current.value.profiles.find(profile => profile.id === value.id);
      if (previous && previous.revision >= value.revision) return current;
      return { ...current, value: { ...current.value, profiles: [...current.value.profiles.filter(profile => profile.id !== value.id), value] } };
    });
    if (canMerge && "terminalAlias" in value) setReadView(current => {
      if (!current || current.scope !== context.scope || current.authorization !== context.authorization) return current;
      const previous = current.value.positions.find(position => position.id === value.id);
      if (previous && previous.revision >= value.revision) return current;
      return { ...current, value: { ...current.value, positions: [...current.value.positions.filter(position => position.id !== value.id), value] } };
    });
    publishChange(workspaceId);
    void load().then(failure => { if (failure) throw failure; }).catch(failure => {
      if (isCurrentMutation(context)) setError(`Change confirmed. Refresh client context to load the saved result. ${(failure as Error).message}`);
    });
    return receipt;
  };
  const mutate = async (route: string, input: Record<string, unknown>, success: string) => {
    if (busy || original) return;
    const pending: OriginalMutation = { path: path + route, body: { ...input, operationId: crypto.randomUUID() }, message: success };
    const context = captureMutation();
    sessionStorage.setItem(key, JSON.stringify(pending)); setOriginal(pending); setBusy(true); setError(""); setMessage("");
    try {
      const receipt = await desk.request<NamingMutationReceipt>(pending.path, pending.body);
      return complete(pending, receipt, context);
    } catch (failure) {
      if (!isCurrentMutation(context)) return;
      if (failure instanceof RequestError && failure.status < 500) { sessionStorage.removeItem(key); setOriginal(null); setError(failure.message); }
      else setError("Naming result not confirmed. Recover the original naming request before another change.");
    } finally { if (isCurrentMutation(context)) setBusy(false); }
  };
  const recover = async () => {
    if (!original || busy) return;
    setBusy(true); setError("");
    const context = captureMutation();
    try {
      let receipt: NamingMutationReceipt;
      try { receipt = await desk.request<NamingMutationReceipt>(`${path}/operations/${original.body.operationId}`); }
      catch (failure) {
        if (!(failure instanceof RequestError && failure.status === 404)) throw failure;
        receipt = await desk.request<NamingMutationReceipt>(original.path, original.body);
      }
      complete(original, receipt, context);
    } catch (failure) { if (isCurrentMutation(context)) setError((failure as Error).message); }
    finally { if (isCurrentMutation(context)) setBusy(false); }
  };
  const blocked = !!workspaceId && !!localStorage.getItem(namingReferenceKey(workspaceId)) && !association;
  const refresh = async () => { try { await load(); } catch (failure) { setError((failure as Error).message); } };
  return { registry, association, browserReference, busy, loading, blocked, error, message, original, mutate, recover, refresh };
}
export type ClientNaming = ReturnType<typeof useClientNaming>;

export function ClientNamingStrip({ naming, onSetup, workLocation }: { naming: ClientNaming; onSetup: () => void; workLocation?: string }) {
  const current = naming.association;
  return <section className="client-strip" aria-label="Current client">
    <div><div className="client-identity"><strong>{current ? <code>{current.profile.code}</code> : naming.blocked ? "Client association unavailable" : "Unregistered client"}</strong>
      {current?.profile.friendlyLabel && <span>{current.profile.friendlyLabel}</span>}</div>
      <span>{current?.position ? `Assigned position: ${current.station} · Terminal ${current.position.terminalLabel} · ${current.position.locationKind === "gate" ? "Gate" : "Lobby"} ${current.position.locationLabel}` : current ? `Assigned station: ${current.station}` : naming.blocked ? "Open client setup to validate the remembered association" : ""}</span>
      {workLocation && <span>Current work: {workLocation}</span>}
    </div>
    <button onClick={onSetup}>Client setup</button>
  </section>;
}

export function ClientNamingSetup({ naming, onClose, readOnly = false }: { naming: ClientNaming; onClose?: () => void; readOnly?: boolean }) {
  const { registry, association, busy, original } = naming;
  const [portableLabel, setPortableLabel] = useState("");
  const [profileId, setProfileId] = useState("");
  const [station, setStation] = useState("");
  const [profileDraft, setProfileDraft] = useState<{ profileId: string; label: string; positionId: string; revision: number } | null>(null);
  const [positionId, setPositionId] = useState("");
  const [fixedLabel, setFixedLabel] = useState("");
  const [terminalLabel, setTerminalLabel] = useState("4");
  const [terminalAlias, setTerminalAlias] = useState("T04");
  const [locationLabel, setLocationLabel] = useState("B12");
  const [locationAlias, setLocationAlias] = useState("B12XX");
  const [locationKind, setLocationKind] = useState<"gate" | "lobby">("gate");
  const [position, setPosition] = useState("1");
  const activeProfiles = registry?.profiles.filter(profile => profile.lifecycle === "active") ?? [];
  const activePositions = registry?.positions.filter(item => item.lifecycle === "active") ?? [];
  const selectedId = activeProfiles.find(profile => profile.id === profileId)?.id
    ?? activeProfiles.find(profile => profile.id === association?.profile.id)?.id
    ?? activeProfiles[0]?.id ?? "";
  const selectedProfile = activeProfiles.find(profile => profile.id === selectedId);
  const friendlyLabel = profileDraft?.profileId === selectedId ? profileDraft.label : selectedProfile?.friendlyLabel ?? "";
  const reassignPositionId = profileDraft?.profileId === selectedId ? profileDraft.positionId : selectedProfile?.servicePositionId ?? "";
  const draftRevision = profileDraft?.profileId === selectedId ? profileDraft.revision : selectedProfile?.revision ?? 0;
  const selectedPosition = activePositions.find(item => item.id === positionId)?.id ?? activePositions[0]?.id ?? "";
  const selectedStation = station || association?.station || registry?.airports[0]?.code || "";
  const associationStation = selectedProfile?.kind === "fixed" ? activePositions.find(item => item.id === selectedProfile.servicePositionId)?.station ?? selectedStation : selectedStation;
  const disabled = busy || !!original || naming.loading;
  const canRegister = registry?.canRegister && !readOnly;
  const canAdmin = registry?.canAdmin && !readOnly;
  const referencedAssociationRevision = naming.browserReference?.revision;
  const forgetRevision = referencedAssociationRevision != null && association && association.associationId === naming.browserReference?.associationId
    ? Math.max(referencedAssociationRevision, association.revision) : referencedAssociationRevision;
  const chooseProfile = (profile: ClientProfile | undefined) => {
    setProfileId(profile?.id ?? ""); setProfileDraft(null);
  };
  const saveProfile = async () => {
    if (!selectedProfile) return;
    const receipt = await naming.mutate(`/profiles/${selectedProfile.id}/update`, { expectedRevision: draftRevision, friendlyLabel: friendlyLabel || null, ...(selectedProfile.kind === "fixed" && reassignPositionId ? { servicePositionId: reassignPositionId } : {}) }, "Client profile saved.");
    if (receipt && "kind" in receipt.value) {
      const saved = receipt.value;
      setProfileDraft(draft => draft?.profileId === saved.id && draft.revision === draftRevision ? { ...draft, revision: saved.revision } : draft);
    }
  };
  const registerPosition = async () => {
    if (!registry) return;
    const matchingTerminals = registry.terminals.filter(item => item.station === selectedStation && item.label === terminalLabel);
    const terminal = matchingTerminals.find(item => item.alias === terminalAlias) ?? matchingTerminals[0];
    const terminalId = terminal?.id ?? `terminal-${crypto.randomUUID()}`;
    const matchingLocations = registry.locations.filter(item => item.station === selectedStation && item.terminalId === terminalId && item.label === locationLabel && item.kind === locationKind);
    const location = matchingLocations.find(item => item.alias === locationAlias) ?? matchingLocations[0];
    const locationId = location?.id ?? `${locationKind}-${crypto.randomUUID()}`;
    const receipt = await naming.mutate("/positions", { station: selectedStation, terminalId, terminalLabel, terminalAlias, locationId, locationLabel, locationKind, locationAlias, position: Number(position) }, "Service position registered.");
    if (receipt && "terminalAlias" in receipt.value) setPositionId(receipt.value.id);
  };
  return <section className="sheet naming-setup" aria-label="Client setup">
    <div className="sheet-heading"><div><h2>Client setup</h2><p>Associate a logical client profile. Current employee access still controls every action.</p></div>
      {onClose && <button onClick={onClose}>Close client setup</button>}
    </div>
    <div className="naming-actions"><button disabled={busy} onClick={() => void naming.refresh().catch(() => {})}>Refresh client context</button>
      <span>{association ? `${association.profile.code} · ${association.station}` : naming.blocked ? "Client association unavailable" : "Unregistered client"}</span>
    </div>
    {naming.loading && <p role="status">Loading permitted client profiles…</p>}
    {naming.error && <div className="task-feedback warning" role="alert">{naming.error}</div>}
    {naming.message && <div className="task-feedback success" role="status">{naming.message}</div>}
    {readOnly && <p>This observed run permits naming context only. Profile changes require a current operating grant.</p>}
    {original && <div className="task-feedback warning"><p>An original naming request needs resolution.</p><button disabled={busy} onClick={() => void naming.recover()}>Recover original naming request</button></div>}
    {canRegister && <form className="platform-form" onSubmit={event => { event.preventDefault(); void naming.mutate("/profiles", { kind: "portable", ...(portableLabel ? { friendlyLabel: portableLabel } : {}) }, "Portable profile registered.").then(receipt => { if (receipt && "kind" in receipt.value) chooseProfile(receipt.value); }); }}>
      <h3>Portable profile</h3><p>The NOMAD code stays the same when your authorized station or gate changes.</p>
      <label>Portable profile label<input value={portableLabel} onChange={event => setPortableLabel(event.target.value)} maxLength={200} /></label>
      <button disabled={disabled}>Register portable profile</button>
    </form>}
    {canRegister && registry && <form className="platform-form" onSubmit={event => { event.preventDefault(); void naming.mutate("/associations", { profileId: selectedId, station: associationStation, expectedBrowserRevision: naming.browserReference?.bindingRevision, ...(association ? { associationId: association.associationId, expectedRevision: association.revision } : {}) }, "Client profile associated."); }}>
      <h3>Current association</h3>
      <label>Client profile<select required value={selectedId} onChange={event => chooseProfile(activeProfiles.find(profile => profile.id === event.target.value))}><option value="">Select profile</option>{activeProfiles.map(profile => <option key={profile.id} value={profile.id}>{profile.code}{profile.friendlyLabel ? ` · ${profile.friendlyLabel}` : ""}</option>)}</select></label>
      <label>Client work station<select required value={associationStation} disabled={selectedProfile?.kind === "fixed"} onChange={event => setStation(event.target.value)}>{registry.airports.map(airport => <option key={airport.code} value={airport.code}>{airport.code} · {airport.name}</option>)}</select></label>
      <button disabled={disabled || !selectedId || !naming.browserReference}>Associate profile</button>
    </form>}
    {!readOnly && naming.browserReference?.associationId && <div className="naming-actions"><p>Forget this browser's association to continue as an unregistered client. The profile and its code stay reserved.</p><button disabled={disabled} onClick={() => void naming.mutate("/associations/forget", { expectedBrowserRevision: naming.browserReference!.bindingRevision, expectedAssociationId: naming.browserReference!.associationId, ...(forgetRevision != null ? { expectedRevision: forgetRevision } : {}) }, "Browser association forgotten.")}>Forget this browser association</button></div>}
    {selectedProfile && (canAdmin || canRegister && selectedProfile.kind === "portable") && <form className="platform-form" onSubmit={event => { event.preventDefault(); void saveProfile(); }}>
      <h3>Edit selected profile</h3><p><code>{selectedProfile.code}</code> · {selectedProfile.kind}</p>
      <label>Client friendly label<input value={friendlyLabel} onChange={event => setProfileDraft({ profileId: selectedId, label: event.target.value, positionId: reassignPositionId, revision: draftRevision })} maxLength={200} /></label>
      {canAdmin && selectedProfile.kind === "fixed" && <label>Reassign service position<select value={reassignPositionId} onChange={event => setProfileDraft({ profileId: selectedId, label: friendlyLabel, positionId: event.target.value, revision: draftRevision })}>{activePositions.map(item => <option key={item.id} value={item.id}>{item.code} · {item.locationLabel}</option>)}</select></label>}
      {profileDraft?.profileId === selectedId && draftRevision !== selectedProfile.revision && <p role="status">This draft uses an earlier profile revision. Review the current saved profile before replacing it.</p>}
      <button disabled={disabled}>Save client profile</button>
      <button type="button" disabled={disabled} onClick={() => setProfileDraft(null)}>Discard draft and use saved profile</button>
      <button type="button" disabled={disabled} onClick={() => void naming.mutate(`/profiles/${selectedProfile.id}/retire`, { expectedRevision: selectedProfile.revision }, "Client profile retired.")}>Retire selected profile</button>
    </form>}
    {canAdmin && registry && <>
      <form className="platform-form" onSubmit={event => { event.preventDefault(); void registerPosition(); }}>
        <h3>Fixed service position</h3><p>Preserve the airport labels. Aliases are explicit mappings; conflicting candidates need a different alias.</p>
        <label>Position station<select value={selectedStation} onChange={event => setStation(event.target.value)}>{registry.airports.map(airport => <option key={airport.code} value={airport.code}>{airport.code}</option>)}</select></label>
        <label>Terminal label<input required value={terminalLabel} onChange={event => setTerminalLabel(event.target.value)} maxLength={200} /></label>
        <label>Terminal alias<input required value={terminalAlias} onChange={event => setTerminalAlias(event.target.value)} pattern="T[A-Z0-9]{2}" maxLength={3} /></label>
        <label>Location kind<select value={locationKind} onChange={event => setLocationKind(event.target.value as "gate" | "lobby")}><option value="gate">Gate</option><option value="lobby">Lobby</option></select></label>
        <label>Location label<input required value={locationLabel} onChange={event => setLocationLabel(event.target.value)} maxLength={200} /></label>
        <label>Location alias<input required value={locationAlias} onChange={event => setLocationAlias(event.target.value)} pattern="[A-Z0-9]{5}" maxLength={5} /></label>
        <button type="button" disabled={!/^[A-Z0-9]{1,5}$/.test(locationLabel)} onClick={() => setLocationAlias(locationLabel.padEnd(5, "X"))}>Suggest location alias</button>
        <label>Position number<input required type="number" min={1} max={99} value={position} onChange={event => setPosition(event.target.value)} /></label>
        <button disabled={disabled}>Register service position</button>
      </form>
      <form className="platform-form" onSubmit={event => { event.preventDefault(); void naming.mutate("/profiles", { kind: "fixed", servicePositionId: selectedPosition, ...(fixedLabel ? { friendlyLabel: fixedLabel } : {}) }, "Fixed profile registered.").then(receipt => { if (receipt && "kind" in receipt.value) chooseProfile(receipt.value); }); }}>
        <h3>Fixed profile</h3><label>Fixed service position<select required value={selectedPosition} onChange={event => setPositionId(event.target.value)}><option value="">Select service position</option>{activePositions.map(item => <option key={item.id} value={item.id}>{item.code} · {item.locationLabel}</option>)}</select></label>
        <label>Fixed profile label<input value={fixedLabel} onChange={event => setFixedLabel(event.target.value)} maxLength={200} /></label>
        <button disabled={disabled || !selectedPosition}>Register fixed profile</button>
      </form>
    </>}
    {registry && <div className="table-scroll"><table aria-label="Permitted client profiles"><thead><tr><th>Code</th><th>Label</th><th>Kind</th><th>Status</th></tr></thead><tbody>{registry.profiles.map(profile => <tr key={profile.id}><td><code>{profile.code}</code></td><td>{profile.friendlyLabel ?? "—"}</td><td>{profile.kind}</td><td>{profile.lifecycle}</td></tr>)}</tbody></table></div>}
    {canAdmin && registry && <div className="table-scroll"><table aria-label="Service positions"><thead><tr><th>Code</th><th>Terminal / location</th><th>Status</th><th>Action</th></tr></thead><tbody>{registry.positions.map(item => <tr key={item.id}><td><code>{item.code}</code></td><td>{item.terminalLabel} · {item.locationKind} {item.locationLabel}</td><td>{item.lifecycle}</td><td><button disabled={disabled || item.lifecycle === "retired"} onClick={() => void naming.mutate(`/positions/${item.id}/retire`, { expectedRevision: item.revision }, "Service position retired.")}>Retire position {item.code}</button></td></tr>)}</tbody></table></div>}
  </section>;
}
