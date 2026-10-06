import { Button, Notice, StatusBadge } from "@airline/ui";
import styles from "./PlatformEntry.module.css";

/** Supporting entry. The authorized shell replaces this readiness view. */
export function PlatformEntry() {
  return <main className={styles.canvas}>
    <section className="w-full max-w-lg rounded-xl border border-border bg-surface p-7 shadow-sm">
      <div className="mb-6 flex items-center justify-between"><span className="text-xs font-semibold tracking-widest text-subtle">AIRLINE OPS</span><StatusBadge>Platform preview</StatusBadge></div>
      <h1 className="text-xl font-semibold tracking-tight">A shared operations workspace</h1>
      <p className="mt-2 text-sm leading-6 text-subtle">A consistent foundation for authorized airline modules.</p>
      <div className="mt-6"><Notice title="UI foundation ready">Named login and workspace access will be connected by the first platform slice.</Notice></div>
      <div className="mt-6 flex gap-2"><Button variant="secondary" onClick={() => { location.href = "/"; }}>Open legacy workstation</Button><Button variant="ghost" onClick={() => { document.documentElement.dataset.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; }}>Change theme</Button></div>
    </section>
  </main>;
}
