export function connectionFreshness(
  validatedHead: boolean,
  appliedSequence: number,
  headSequence: number,
): "Reconnecting" | "Catching up" | "Current" {
  if (!validatedHead) return "Reconnecting";
  return appliedSequence < headSequence ? "Catching up" : "Current";
}
