import { useId, type ReactNode } from "react";
import { Dialog, Label, RadioGroup, Switch, setDeveloperMode, useDeveloperMode } from "@airline/ui";
import { useTheme } from "./theme";

/** Per-browser display choices. Nothing here changes what the participant may do. */
export function Settings({ trigger }: { trigger: ReactNode }) {
  const [theme, setTheme] = useTheme(), developer = useDeveloperMode(), id = useId();
  return <Dialog title="Settings" description="These choices apply to this browser." trigger={trigger}>
    <div className="space-y-6">
      <section className="space-y-2"><h3 className="text-sm font-semibold">Theme</h3><RadioGroup label="Theme" value={theme} onValueChange={value => setTheme(value === "dark" ? "dark" : "light")} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></section>
      <section className="space-y-2"><div className="flex items-center justify-between gap-4"><Label htmlFor={id}>Developer mode</Label><Switch id={id} checked={developer} onCheckedChange={setDeveloperMode} aria-describedby={`${id}-hint`} /></div><p id={`${id}-hint`} className="text-sm text-subtle">Show lab controls, simulator tools, emulators and record identifiers. It changes what you see. It does not change what you can do.</p></section>
    </div>
  </Dialog>;
}
