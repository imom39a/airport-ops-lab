import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Button, Input, Label, Notice } from "@airline/ui";
import { platform, usePlatform } from "./context";
import { ThemeButton } from "./ThemeButton";
import styles from "../PlatformEntry.module.css";

export function Login() {
  const state = usePlatform(), navigate = useNavigate();
  return <LoginView message={state.message} ending={state.ending} onLogout={() => void platform.logout()} onLogin={async (username, password) => { await platform.login(username, password); navigate("/", { replace: true }); }} />;
}

export function LoginView({ message, ending = false, onLogin, onLogout }: { message?: string; ending?: boolean; onLogin: (username: string, password: string) => Promise<void>; onLogout: () => void }) {
  const [username, setUsername] = useState(""), [password, setPassword] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(undefined); setBusy(true);
    try { await onLogin(username.trim(), password); setPassword(""); }
    catch (problem) { setPassword(""); setError(problem instanceof Error ? problem.message : "Sign in could not complete. Try again."); }
    finally { setBusy(false); }
  }
  return <main className={styles.canvas}><div className={styles.loginTheme}><ThemeButton /></div><section className={styles.loginCard}>
    <div className="mb-8 flex items-center gap-3"><span className={styles.brandMark} aria-hidden="true">↗</span><span className="text-sm font-semibold tracking-tight">Airline Ops</span></div>
    <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1><p className="mt-2 text-sm text-subtle">Sign in to your operations workspace.</p>
    {message && <div className="mt-5"><Notice tone="danger" title="Sign out needs attention">{message}<div className="mt-3"><Button variant="secondary" loading={ending} onClick={onLogout}>Retry sign out</Button></div></Notice></div>}
    <form className="mt-7 space-y-5" onSubmit={submit}>
      <div><Label htmlFor="username">Username</Label><Input id="username" name="username" autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} required maxLength={30} disabled={busy || ending} aria-invalid={Boolean(error)} aria-describedby={error ? "login-error" : undefined} className="mt-2" /></div>
      <div><Label htmlFor="password">Password</Label><Input id="password" name="password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required maxLength={128} disabled={busy || ending} aria-invalid={Boolean(error)} aria-describedby={error ? "login-error" : undefined} className="mt-2" /></div>
      {error && <div id="login-error"><Notice tone="danger" title="Unable to sign in">{error}</Notice></div>}
      <Button type="submit" className="w-full" loading={busy} disabled={ending}>{busy ? "Signing in" : "Sign in"}</Button>
    </form><p className="mt-6 text-xs leading-5 text-subtle">Need access or a password reset? Contact your local operator.</p><a className={styles.openLink} href="/app/demo">Explicit demo access</a>
  </section></main>;
}
