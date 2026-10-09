import { validateFieldValue, type FieldDefinition, type FieldValue, type StaffTarget, type TypedValue } from "@airline/contracts";

export interface FieldDraft { mode: "keep" | "known" | "null" | "unset"; value: string; zone: string; occurrence: string }
export function initialFieldDraft(value?: FieldValue): FieldDraft {
  const typed = value?.state === "known" ? value.value : undefined;
  return { mode: "keep", value: typed?.type === "reference" ? typed.value.id : typed?.type === "instant" ? typed.value.replace(/Z$/, "") : typed ? String(typed.value) : "", zone: "UTC", occurrence: "" };
}
const wallParts = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match) throw Error("Enter a local calendar date and time.");
  const parts = match.slice(1, 7).map(value => Number(value ?? 0)), [year, month, day, hour, minute, second] = parts;
  const stamp = Date.UTC(year!, month! - 1, day!, hour!, minute!, second!);
  const date = new Date(stamp);
  if (year! < 100 || month! < 1 || month! > 12 || date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day || hour! > 23 || minute! > 59 || second! > 59) throw Error("Enter a valid local calendar date and time.");
  return { parts, stamp, milliseconds: Number((match[7] ?? "").padEnd(3, "0")) };
};
/** Match the stated wall time against its stated zone. An overlap remains an explicit choice. */
export function instantOccurrences(value: string, zone: string): string[] {
  if (!zone.trim()) throw Error("State the time zone for this local time.");
  const { parts, stamp, milliseconds } = wallParts(value);
  let formatter: Intl.DateTimeFormat;
  try { formatter = new Intl.DateTimeFormat("en-CA", { timeZone: zone.trim(), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }); }
  catch { throw Error("Enter a recognized IANA time zone."); }
  const at = (instant: number) => {
    const values = formatter.formatToParts(instant);
    return ["year", "month", "day", "hour", "minute", "second"].map(type => Number(values.find(part => part.type === type)?.value));
  };
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const sample = stamp + hours * 3600000, [year, month, day, hour, minute, second] = at(sample);
    offsets.add(Date.UTC(year!, month! - 1, day!, hour!, minute!, second!) - sample);
  }
  const candidates = [...offsets].map(offset => stamp - offset).filter(candidate => at(candidate).every((part, index) => part === parts[index]));
  return [...new Set(candidates)].sort((a, b) => a - b).map(candidate => new Date(candidate + milliseconds).toISOString());
}
export function draftValue(field: FieldDefinition, draft: FieldDraft, targets: StaffTarget[]): FieldValue {
  if (draft.mode === "null") return validateFieldValue(field, { state: "null" });
  if (draft.mode === "unset") return validateFieldValue(field, { state: "unset" });
  if (draft.mode !== "known") throw Error("Choose a value state to change this field.");
  const type = field.type; let typed: TypedValue;
  switch (type.kind) {
    case "text": typed = { type: "text", value: draft.value }; break;
    case "boolean":
      if (!["true", "false"].includes(draft.value)) throw Error("Choose True or False explicitly.");
      typed = { type: "boolean", value: draft.value === "true" }; break;
    case "integer":
      if (!/^-?\d+$/.test(draft.value.trim())) throw Error("Enter an integer without a fraction or exponent. Blank is not zero.");
      typed = { type: "integer", value: Number(draft.value.trim()) }; break;
    case "decimal": typed = { type: "decimal", value: draft.value.trim() }; break;
    case "measurement": typed = { type: "measurement", value: draft.value.trim(), unit: type.unit }; break;
    case "date": typed = { type: "date", value: draft.value }; break;
    case "instant": {
      const occurrences = instantOccurrences(draft.value, draft.zone);
      if (!occurrences.length) throw Error("This local time does not exist in the stated time zone.");
      if (occurrences.length > 1 && !occurrences.includes(draft.occurrence)) throw Error("Choose a UTC occurrence for the ambiguous local time.");
      typed = { type: "instant", value: occurrences.length > 1 ? draft.occurrence : occurrences[0]! }; break;
    }
    case "enum": typed = { type: "enum", value: draft.value }; break;
    case "reference": {
      const target = targets.find(target => target.id === draft.value && target.tenantId === field.tenantId && target.namespace === type.namespace && target.available);
      if (!target || !type.targetKinds.includes("staffActor")) throw Error("Choose a currently approved staff reference target.");
      typed = { type: "reference", value: { tenantId: target.tenantId, namespace: target.namespace, kind: "staffActor", id: target.id } }; break;
    }
  }
  try { return validateFieldValue(field, { state: "known", value: typed }); }
  catch { throw Error(`Review ${field.label}: the value must satisfy its declared ${type.kind} bounds.`); }
}
