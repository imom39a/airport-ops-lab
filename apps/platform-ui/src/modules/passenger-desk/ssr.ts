/** Show the recorded service request codes. An unrecognized record still shows that a request exists. */
export function ssrCodes(ssrs: readonly unknown[] | undefined): string {
  if (!ssrs?.length) return "—";
  return ssrs.map(value => typeof value === "string" && value ? value : value && typeof value === "object" && "code" in value && typeof value.code === "string" && value.code ? value.code : "SSR").join(", ");
}
