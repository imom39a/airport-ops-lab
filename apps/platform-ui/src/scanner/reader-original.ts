import { scannerRecoverySchema } from "@airline/contracts/scanner";
import type { ClientContext, ScannerLaunch, ScannerPresentation } from "@airline/operational-client";

const pointerSchema = scannerRecoverySchema.omit({ rawPayload: true });
type Pointer = ReturnType<typeof pointerSchema.parse>;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** One exact local intent. It is never an admission grant or a resend queue. */
export class ReaderOriginal {
  private constructor(private readonly storage: Storage, private readonly key: string, private readonly scope: string, private readonly credentialDigest: string) {}
  static async open(storage: Storage, context: Readonly<ClientContext>, launch: ScannerLaunch) {
    const credential = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(context.credentialReference ?? ""));
    const digest = [...new Uint8Array(credential)].map(byte => byte.toString(16).padStart(2, "0")).join("");
    const scope = JSON.stringify([context.realm, context.actorId, context.tenantId, context.workspaceId, context.runId, context.sourceGeneration, context.visibilityVersion]);
    const key = `airline-native-reader-original-v1:${context.realm}:${context.actorId}:${launch.workspaceId}:${launch.runId}:${launch.pairingId}`;
    return new ReaderOriginal(storage, key, scope, digest);
  }
  private read(): Record<string, unknown> | null {
    try {
      const value: unknown = JSON.parse(this.storage.getItem(this.key) ?? "null");
      return object(value) && value.version === 1 ? value : null;
    } catch { return null; }
  }
  restore() {
    const stored = this.read(), pointer = pointerSchema.safeParse(stored?.pointer);
    const parsed = scannerRecoverySchema.safeParse(stored?.presentation);
    const pending = stored?.scope === this.scope && stored.credentialDigest === this.credentialDigest && parsed.success ? parsed.data : null;
    if (stored && !pending) this.redact();
    return { pending, pointer: pointer.success ? pointer.data : null };
  }
  remember(presentation: ScannerPresentation) {
    const exact = scannerRecoverySchema.parse(presentation);
    const pointer: Pointer = { pairingId: exact.pairingId, scanId: exact.scanId, armId: exact.armId };
    // Complete this synchronous write before the first public socket send.
    this.storage.setItem(this.key, JSON.stringify({ version: 1, scope: this.scope, credentialDigest: this.credentialDigest, presentation: exact, pointer }));
  }
  complete(presentation: ScannerPresentation) {
    const pointer = pointerSchema.safeParse(this.read()?.pointer);
    if (!pointer.success || pointer.data.scanId !== presentation.scanId || pointer.data.pairingId !== presentation.pairingId || pointer.data.armId !== presentation.armId) return;
    try { this.storage.removeItem(this.key); } catch { this.redact(); }
  }
  redact() {
    const pointer = pointerSchema.safeParse(this.read()?.pointer);
    try {
      if (pointer.success) this.storage.setItem(this.key, JSON.stringify({ version: 1, pointer: pointer.data }));
      else this.storage.removeItem(this.key);
    } catch { try { this.storage.removeItem(this.key); } catch {} }
  }
}
