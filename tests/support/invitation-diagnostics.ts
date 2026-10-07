import { test as base, type Locator, type Route, type TestInfo } from "@playwright/test";
import { createHash } from "node:crypto";

export const invitationFingerprintAttachment = "invitation-token-fingerprint";
/** Register a real issued bearer before it reaches the page or sensitive diagnostics. */
export async function registerIssuedInvitation(info: TestInfo, value: unknown) {
  if (!value || typeof value !== "object" || !("token" in value) || typeof value.token !== "string") return;
  if (!/^[A-Za-z0-9_-]{43}$/.test(value.token)) throw new Error("The invitation diagnostic driver requires the declared opaque token shape.");
  await info.attach(invitationFingerprintAttachment, {
    contentType: "application/json",
    body: JSON.stringify({ length: value.token.length, sha256: createHash("sha256").update(value.token).digest("hex") }),
  });
}

/** A real DOM input event updates the owned React form without a Fill argument in reports. */
export async function fillInvitation(input: Locator, token: string) {
  await input.evaluate((element, value) => {
    if (!(element instanceof HTMLInputElement) || element.type !== "password") throw new Error("Use the owned sensitive invitation input.");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (!setValue) throw new Error("The browser input driver is unavailable.");
    setValue.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  }, token);
}

const invitationRoute = "**/api/v1/app/operations/platform/workspaces/*/invitations";
export const test = base.extend<{ invitationDiagnostics: void }>({
  invitationDiagnostics: [async ({ page }, use, info) => {
    // Forward the genuine server bytes unchanged. The hash attachment arrives
    // before the bearer reaches the DOM and before any later failing assertion.
    const observe = async (route: Route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const response = await route.fetch(), body = await response.body();
      await registerIssuedInvitation(info, JSON.parse(body.toString()));
      await route.fulfill({ response, body });
    };
    await page.route(invitationRoute, observe);
    try { await use(); }
    finally { if (!page.isClosed()) await page.unroute(invitationRoute, observe); }
  }, { auto: true }],
});
