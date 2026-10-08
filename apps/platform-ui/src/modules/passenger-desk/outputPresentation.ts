import type { OutputState } from "@airline/contracts";

type OutputPresentation = { readonly label: string; readonly tone: "neutral" | "warning" | "success" };

export const outputPresentation: Readonly<Record<OutputState, OutputPresentation>> = {
  "fixture-delivered": { label: "Completed", tone: "neutral" },
  issued: { label: "Output required", tone: "neutral" },
  pending: { label: "Recording", tone: "neutral" },
  failed: { label: "Output failed", tone: "warning" },
  succeeded: { label: "Completed", tone: "success" },
};
