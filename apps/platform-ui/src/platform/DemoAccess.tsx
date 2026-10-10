import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { operatingContextSchema, presetSchema, runJoinSchema, type Preset } from "@airline/contracts";
import { Button, FormField, Input, Notice, Panel, Select, Spinner, Tabs, TabsContent, TabsList, TabsTrigger } from "@airline/ui";
import { platform, usePlatform } from "./context";
import { presetLabel } from "../run-presentation";
import styles from "../PlatformEntry.module.css";

const visitorPresets: Preset[] = ["normal", "core-recovery", "station-operations"];
const demoPresetLabel = (preset: string) => preset === "normal" ? "Normal departure" : presetLabel(preset);

/** Entry selects a developed credential boundary. The shared owner admits every destination again. */
export function DemoAccess() {
  const state = usePlatform(), navigate = useNavigate(), bootstrap = state.bootstrap;
  const demo = bootstrap && "realm" in bootstrap ? bootstrap : undefined;
  const [tab, setTab] = useState(demo?.staff ? "staff" : "visitor"), [preset, setPreset] = useState<Preset>("normal");
  const [password, setPassword] = useState(""), [token, setToken] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string>();
  const active = useRef(true), attempt = useRef(0), inFlight = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; ++attempt.current; }; }, []);
  const workspace = demo?.workspaces.find(value => value.id === "demo-workspace");
  const remembered = workspace ? platform.operatingHost.rememberedRun(workspace) : null;
  const homeReady = workspace?.modules.some(value => value.id === "home" && value.status === "ready");

  async function perform(action: (current: () => boolean, signal: AbortSignal) => Promise<void>) {
    if (inFlight.current || !demo) return;
    inFlight.current = true; const serial = ++attempt.current, lease = platform.identityOperations.capture();
    const current = () => active.current && serial === attempt.current && lease.isCurrent();
    setBusy(true); setProblem(undefined);
    try { await action(current, lease.signal); }
    catch (failure) { if (current()) setProblem(failure instanceof Error ? failure.message : "Demo access could not complete. Check its current state before trying again."); }
    finally { if (active.current && serial === attempt.current) { setBusy(false); inFlight.current = false; } }
  }
  async function homeRuntime(workspaceId: string, signal: AbortSignal) {
    const admitted = await platform.module(workspaceId, "home", signal);
    if (!admitted.admission) throw Error(admitted.problem ?? "Current Home access is required for this demo.");
    return platform.operatingHost.forWorkspace(admitted.admission.workspace);
  }
  function enter(runId: string, workspaceId: string) { navigate(`/workspaces/${encodeURIComponent(workspaceId)}/home?${new URLSearchParams({ runId })}`); }
  async function start(current: () => boolean, signal: AbortSignal) {
    if (!workspace || !homeReady) throw Error("The demo Home application is not enabled. Contact your operator.");
    const runtime = await homeRuntime(workspace.id, signal);
    if (!current()) return;
    const id = await runtime.create(preset, undefined, { lease: platform.identityOperations.capture(), isCurrent: current, kind: tab === "visitor" ? "visitor" : "staff" });
    if (id && current()) enter(id, workspace.id);
  }
  async function returnToRun(current: () => boolean, signal: AbortSignal) {
    if (!workspace || !remembered) return;
    const runtime = await homeRuntime(workspace.id, signal);
    await runtime.refreshRuns();
    if (!current()) return;
    if (!runtime.snapshot().runs.some(value => value.runId === remembered)) throw Error("The saved demo reference is no longer assigned to this credential.");
    await runtime.attach(remembered);
    if (current() && runtime.snapshot().phase === "ready") enter(remembered, workspace.id);
  }
  async function join(current: () => boolean, signal: AbortSignal) {
    const lease = platform.identityOperations.capture();
    const joined = await platform.transport.request({ method: "POST", path: "/invitations/redeem", body: { token: token.trim() }, context: lease, signal, naming: null, decode: runJoinSchema.parse });
    if (!current()) return;
    if (joined.snapshot.runId !== joined.runId) throw Error("The invitation returned an unavailable run context.");
    const context = await platform.transport.request({ method: "GET", path: `/runs/${encodeURIComponent(joined.runId)}/context`, context: lease, signal, decode: operatingContextSchema.parse });
    if (!current()) return;
    if (context.runRole !== joined.role) throw Error("The invitation's exact role could not be confirmed.");
    await platform.refresh();
    if (!current()) return;
    const runtime = await homeRuntime(context.workspaceId, signal);
    if (!current()) return;
    await runtime.attach(joined.runId);
    if (current() && runtime.snapshot().phase === "ready") { setToken(""); enter(joined.runId, context.workspaceId); }
  }

  return <DemoAccessView available={!!demo} staff={!!demo?.staff} ending={state.ending} message={state.message} remembered={!!remembered} homeReady={!!homeReady} busy={busy} problem={problem} tab={tab} preset={preset} password={password} token={token}
    onTab={value => { setTab(value); setProblem(undefined); if (value === "visitor" && preset === "empty-lab") setPreset("normal"); }} onPreset={setPreset} onPassword={setPassword} onToken={setToken}
    onStart={() => void perform(start)} onReturn={() => void perform(returnToRun)} onJoin={() => void perform(join)} onStaff={() => void perform(async () => { try { await platform.signInStaff(password); } finally { setPassword(""); } })} onLogout={() => void platform.logout()} />;
}

export interface DemoAccessViewProps {
  available: boolean; staff: boolean; ending?: boolean; message?: string; remembered: boolean; homeReady: boolean; busy: boolean; problem?: string;
  tab: string; preset: Preset; password: string; token: string;
  onTab: (value: string) => void; onPreset: (value: Preset) => void; onPassword: (value: string) => void; onToken: (value: string) => void;
  onStart: () => void; onReturn: () => void; onJoin: () => void; onStaff: () => void; onLogout: () => void;
}
export function DemoAccessView({ available, staff, ending, message, remembered, homeReady, busy, problem, tab, preset, password, token, onTab, onPreset, onPassword, onToken, onStart, onReturn, onJoin, onStaff, onLogout }: DemoAccessViewProps) {
  if (!available) return <main className={styles.canvas}><section className={styles.loginCard}><h1 className="text-2xl font-semibold">Demo access</h1>{ending ? <Spinner label="Ending your demo session" /> : message ? <><Notice tone="warning" title="Signout not confirmed">{message}</Notice><Button onClick={onLogout}>Retry signing out</Button></> : <><Notice title="Demo session ended">Open demo access explicitly to start a new Visitor session. Retained operations remain bound to their original credential.</Notice><a className={styles.openLink} href="/app/demo">Open demo access</a><a className={styles.navLink} href="/app">Named employee workspace</a></>}</section></main>;
  return <section className="max-w-2xl space-y-6">
    <div><p className="mb-2 text-xs font-medium text-subtle">SYNTHETIC OPERATIONS</p><h1 className="text-2xl font-semibold">Demo access</h1><p className="mt-3 text-sm text-subtle">Use private synthetic records and virtual devices. Each run starts paused. No live airline system is connected.</p></div>
    {remembered && <Button variant="secondary" disabled={busy || !homeReady} onClick={onReturn}>Return to current demo</Button>}
    <Tabs value={tab} onValueChange={onTab}>
      <TabsList aria-label="Demo access options"><TabsTrigger value="visitor" disabled={busy}>Visitor demo</TabsTrigger><TabsTrigger value="staff" disabled={busy}>Staff lab</TabsTrigger><TabsTrigger value="invitation" disabled={busy}>Join invitation</TabsTrigger></TabsList>
      <TabsContent value="visitor"><Panel title="Private Visitor run" description="One active private run is allowed. Choose Normal, Core recovery or Station operations."><FormField id="demo-scenario" label="Demo scenario">{props => <Select {...props} value={preset} options={visitorPresets.map(value => ({ value, label: demoPresetLabel(value) }))} disabled={busy} onValueChange={value => onPreset(presetSchema.parse(value))} />}</FormField><Button disabled={busy || !homeReady} loading={busy} onClick={onStart}>Start private demo</Button></Panel></TabsContent>
      <TabsContent value="staff">{staff ? <Panel title="Staff presets"><FormField id="demo-staff-preset" label="Staff preset">{props => <Select {...props} value={preset} options={[...visitorPresets, "empty-lab"].map(value => ({ value, label: demoPresetLabel(value) }))} disabled={busy} onValueChange={value => onPreset(presetSchema.parse(value))} />}</FormField><Button disabled={busy || !homeReady} loading={busy} onClick={onStart}>Create staff run</Button></Panel> : <Panel title="Staff sign-in"><form className="space-y-4" onSubmit={event => { event.preventDefault(); onStaff(); }}><FormField id="demo-staff-password" label="Staff password">{props => <Input {...props} type="password" autoComplete="current-password" required maxLength={1024} value={password} disabled={busy} onChange={event => onPassword(event.target.value)} />}</FormField><Button type="submit" disabled={busy} loading={busy}>Sign in to staff lab</Button></form></Panel>}</TabsContent>
      <TabsContent value="invitation"><Panel title="Join an invited run" description="A single-use token grants its exact run and role. It does not enable Staff access."><form className="space-y-4" onSubmit={event => { event.preventDefault(); onJoin(); }}><FormField id="demo-invitation-token" label="Run invitation token">{props => <Input {...props} value={token} autoComplete="off" required maxLength={4096} disabled={busy} onChange={event => onToken(event.target.value)} />}</FormField><Button type="submit" disabled={busy} loading={busy}>Join shared run</Button></form></Panel></TabsContent>
    </Tabs>
    {!homeReady && <Notice title="Demo application unavailable">Home is not currently enabled for this credential. Contact your operator.</Notice>}
    {problem && <Notice tone="danger" title="Demo request failed">{problem}</Notice>}
  </section>;
}
