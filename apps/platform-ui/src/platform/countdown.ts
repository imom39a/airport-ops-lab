/** "in 12 min", "in 1 h 05 min" or "now". Minutes round up so a countdown never reads zero early. */
export function countdown(now: number, at: number): string {
  const minutes = Math.ceil((at - now) / 60_000);
  if (minutes <= 0) return "now";
  return minutes < 60 ? `in ${minutes} min` : `in ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}
