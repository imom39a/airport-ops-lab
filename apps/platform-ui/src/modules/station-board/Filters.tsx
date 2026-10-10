import { Button, Checkbox, Input, Label, Select } from "@airline/ui";
import type { StationDraft } from "./use-station-board";
import styles from "./StationBoard.module.css";

export function Filters({ draft, stations, timeZone, edit, apply }: { draft: StationDraft; stations: string[]; timeZone: string | null | undefined; edit: (next: Partial<StationDraft>) => void; apply: (next?: StationDraft, updateDraft?: boolean) => void }) {
  const dateDisabled = draft.mode === "upcoming" || !timeZone;
  const moveDate = (days: number) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) { apply(); return; }
    const next = { ...draft, date: new Date(Date.parse(`${draft.date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10) };
    edit({ date: next.date }); apply(next, true);
  };
  return <form onSubmit={event => { event.preventDefault(); apply(); }} className="rounded-xl border border-border bg-surface p-4">
    <div className={styles.filters}>
      <div><Label htmlFor="station">Station</Label><Select id="station" aria-label="Station" value={draft.station === "*" ? undefined : draft.station} options={stations.map(station => ({ value: station, label: station }))} onValueChange={station => edit({ station })} className="mt-2" disabled={!stations.length} /></div>
      <div><Label htmlFor="direction">Direction</Label><Select id="direction" aria-label="Direction" value={draft.direction} options={[{ value: "both", label: "Both" }, { value: "departures", label: "Departures" }, { value: "arrivals", label: "Arrivals" }]} onValueChange={direction => edit({ direction: direction as StationDraft["direction"] })} className="mt-2" /></div>
      <div><Label htmlFor="window">Window</Label><Select id="window" aria-label="Window" value={draft.mode === "calendar" ? "calendar" : String(draft.hours)} options={[{ value: "calendar", label: "Calendar day" }, { value: "2", label: "Next 2 hours" }, { value: "4", label: "Next 4 hours" }, { value: "8", label: "Next 8 hours" }]} onValueChange={value => edit(value === "calendar" ? { mode: "calendar" } : { mode: "upcoming", hours: Number(value) as 2 | 4 | 8 })} className="mt-2" /></div>
      <div><Label htmlFor="station-date">Station date</Label><Input id="station-date" type="date" value={draft.date} onChange={event => edit({ date: event.target.value })} disabled={dateDisabled} className="mt-2" /></div>
      <div><Label htmlFor="page-size">Page size</Label><Select id="page-size" aria-label="Page size" value={String(draft.limit)} options={[5, 20, 50].map(limit => ({ value: String(limit), label: `${limit} flights` }))} onValueChange={value => edit({ limit: Number(value) })} className="mt-2" /></div>
    </div>
    <div className="mt-4 flex flex-wrap items-end gap-3">
      <div className="mr-auto flex flex-wrap items-end gap-3"><Button variant="ghost" aria-label="Previous day" disabled={dateDisabled} onClick={() => moveDate(-1)}>←</Button><Button variant="ghost" aria-label="Next day" disabled={dateDisabled} onClick={() => moveDate(1)}>→</Button><Button variant="ghost" disabled={dateDisabled} onClick={() => { edit({ date: "" }); apply({ ...draft, date: "" }, true); }}>Today</Button><div className="flex min-h-9 items-center gap-2"><Checkbox id="station-time-range" checked={draft.range} disabled={dateDisabled} onCheckedChange={checked => edit({ range: checked === true })} /><Label htmlFor="station-time-range">Time range</Label></div>{draft.range && draft.mode === "calendar" && <><div><Label htmlFor="range-start">From</Label><Input id="range-start" type="time" value={draft.startTime} disabled={dateDisabled} onChange={event => edit({ startTime: event.target.value })} /></div><div><Label htmlFor="range-end">Until</Label><Input id="range-end" type="time" value={draft.endTime} disabled={dateDisabled} onChange={event => edit({ endTime: event.target.value })} /></div></>}</div>
      <Button type="submit">Get flights</Button>
    </div>
  </form>;
}
