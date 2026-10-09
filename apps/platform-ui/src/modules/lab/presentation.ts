import type { Role } from "@airline/contracts";

export const roleLabels: Record<Role, string> = { facilitator: "Facilitator", observer: "Observer", "airport-agent": "Airport agent", "visitor-agent": "Visitor agent" };

export function presetLabel(preset: string) {
  return preset.split("-").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

export function localDate(instant: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(instant));
  const value = (part: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === part)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function localTime(instant: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, hourCycle: "h23" }).format(new Date(instant));
}
