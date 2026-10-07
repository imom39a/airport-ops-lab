import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { Reporter, TestCase, TestError, TestResult, TestStep } from "@playwright/test/reporter";

const fingerprintAttachment = "invitation-token-fingerprint";
const redacted = "[invitation bearer redacted]";

/** First reporter: registered native invitation values cannot reach list/HTML diagnostics. */
export default class InvitationDiagnosticsReporter implements Reporter {
  private fingerprints = new Set<string>();
  private privacyFailure = false;
  printsToStdio() { return false; }
  private register(result: TestResult) {
    for (const attachment of result.attachments) {
      if (attachment.name !== fingerprintAttachment) continue;
      const text = attachment.body?.toString() ?? (attachment.path ? readFileSync(attachment.path, "utf8") : "");
      const value: unknown = JSON.parse(text);
      if (!value || typeof value !== "object" || !("length" in value) || value.length !== 43 || !("sha256" in value) || typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)) {
        this.privacyFailure = true;
        throw new Error("The invitation diagnostic fingerprint is invalid.");
      }
      this.fingerprints.add(value.sha256);
    }
  }
  private text(value: string) {
    return value.replace(/[A-Za-z0-9_-]{43}/g, candidate => this.fingerprints.has(createHash("sha256").update(candidate).digest("hex")) ? redacted : candidate);
  }
  private error(error: TestError | undefined) {
    if (!error) return;
    for (const key of ["message", "stack", "value", "snippet"] as const) {
      if (typeof error[key] === "string") error[key] = this.text(error[key]);
    }
    this.error(error.cause);
  }
  private step(step: TestStep) {
    step.title = this.text(step.title);
    this.error(step.error);
    for (const child of step.steps) this.step(child);
  }
  onStepBegin(_test: TestCase, result: TestResult, step: TestStep) {
    this.register(result); this.step(step);
  }
  onStepEnd(_test: TestCase, result: TestResult, step: TestStep) {
    this.register(result); this.step(step);
  }
  onTestEnd(_test: TestCase, result: TestResult) {
    this.register(result);
    for (const step of result.steps) this.step(step);
    for (const error of result.errors) this.error(error);
    for (const key of ["stdout", "stderr"] as const) {
      result[key] = result[key].map(value => typeof value === "string" ? this.text(value) : Buffer.from(this.text(value.toString())));
    }
    for (const attachment of result.attachments) {
      if (attachment.name === fingerprintAttachment || !this.fingerprints.size) continue;
      // This family deliberately has no trace. Do not pretend to redact binary
      // traces or screenshots; screenshots retain their original PNG bytes.
      if (attachment.name === "trace") { this.privacyFailure = true; continue; }
      if (!/^(text\/|application\/json)/.test(attachment.contentType)) continue;
      if (attachment.body) attachment.body = Buffer.from(this.text(attachment.body.toString()));
      if (attachment.path) {
        const original = readFileSync(attachment.path, "utf8"), safe = this.text(original);
        if (safe !== original) writeFileSync(attachment.path, safe);
      }
    }
  }
  onError(error: TestError) { this.error(error); }
  async onEnd() {
    if (this.privacyFailure) return { status: "failed" as const };
  }
}
