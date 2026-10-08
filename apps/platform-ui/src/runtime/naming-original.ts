import type { NamingMutationReceipt, RetainedNamingSummary } from "@airline/contracts";
export type OriginalNamingOperation = RetainedNamingSummary & { receipt?: NamingMutationReceipt; message: string | null };
export type RetainedNamingInput = Omit<RetainedNamingSummary, "state" | "outcome">;
/** A one-way client equality stamp. This value is not a credential or authority. */
export async function namingCredentialDigest(reference: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(reference));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
