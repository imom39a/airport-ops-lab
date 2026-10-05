import { test, expect } from "@playwright/test";
import { password, start, workspaceTask } from "./helpers";

test("staff manages an authorized workspace while the private departure remains available", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Workspaces and sources", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Workspace", exact: true }),
  ).toHaveValue("demo-workspace");
  await page
    .getByRole("button", { name: "Return to demo entry", exact: true })
    .click();
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page.getByRole("button", { name: "Sign in to staff lab" }).click();
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await workspaceTask(page, "Setup");
  await page.getByLabel("New tenant name").fill("Browser airline");
  await workspaceTask(page, "Setup");
  await page
    .getByRole("button", { name: "Create tenant", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Tenant", exact: true }),
  ).not.toHaveValue("demo-tenant");
  await workspaceTask(page, "Setup");
  await page.getByLabel("New workspace name").fill("JFK training");
  await workspaceTask(page, "Setup");
  await page.getByLabel("Operating mode").selectOption("training");
  await workspaceTask(page, "Setup");
  await page
    .getByRole("button", { name: "Create workspace", exact: true })
    .click();
  await expect(page.locator(".context-detail strong")).toHaveText(
    "JFK training",
  );
  await expect(
    page.getByText("Training · synthetic passenger authority", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Workspace", exact: true }),
  ).not.toHaveValue("demo-workspace");
  await page
    .getByRole("button", { name: "Return to demo entry", exact: true })
    .click();
  await start(page);
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await page
    .getByRole("button", { name: "Return to current desk", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
});

const providerOrigin = `http://127.0.0.1:${process.env.OPS_E2E_PROVIDER_PORT ?? 4372}`;
const controlHeaders = {
  Authorization: "Bearer Synthetic-browser-control-only-2026",
};

test("connected source retains an uncertain original request and fences cutover until confirmation", async ({
  page,
  browser,
}) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page.getByRole("button", { name: "Sign in to staff lab" }).click();
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await workspaceTask(page, "Setup");
  await page.getByLabel("New tenant name").fill("Connected browser airline");
  await workspaceTask(page, "Setup");
  await page
    .getByRole("button", { name: "Create tenant", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Tenant", exact: true }),
  ).not.toHaveValue("demo-tenant");
  await workspaceTask(page, "Setup");
  await page.getByLabel("New workspace name").fill("JFK connected");
  await workspaceTask(page, "Setup");
  await page.getByLabel("Operating mode").selectOption("connected");
  await workspaceTask(page, "Setup");
  await page
    .getByRole("button", { name: "Create workspace", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await expect(
    page.getByRole("heading", { name: "Source administration", exact: true }),
  ).toBeVisible();
  await workspaceTask(page, "Access");
  await page
    .getByRole("button", { name: "Save workspace grant", exact: true })
    .click();
  await expect(
    page.getByText("Workspace grant saved.", { exact: true }),
  ).toBeVisible();
  await workspaceTask(page, "Sources");
  await page
    .getByRole("button", { name: "Create source connection", exact: true })
    .click();
  const original = page.locator(".connection-card").first();
  await workspaceTask(page, "Sources");
  await original
    .getByRole("button", { name: "Test source", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await original
    .getByRole("button", { name: "Preview source", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await expect(
    page.getByRole("heading", {
      name: "Source preview · Complete",
      exact: true,
    }),
  ).toBeVisible();
  await workspaceTask(page, "Sources");
  await original
    .getByRole("button", { name: "Synchronize source", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await original
    .getByRole("button", { name: "Activate source", exact: true })
    .click();
  await workspaceTask(page, "Overview");
  await expect(
    page.getByText("Source view ready", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Authorized source observations", exact: true }).locator(".source-record-summary").first(),
  ).toBeVisible();
  await workspaceTask(page, "Requests");
  await expect(
    page.getByRole("button", {
      name: "Passenger check-in unavailable",
      exact: true,
    }),
  ).toBeDisabled();
  await workspaceTask(page, "Access");
  await page.getByLabel("Invitation workspace role").selectOption("observer");
  await workspaceTask(page, "Access");
  await page
    .getByRole("button", { name: "Create workspace invitation", exact: true })
    .click();
  const invitation = await page
    .getByLabel("Workspace invitation token")
    .inputValue();
  const observerContext = await browser.newContext();
  const observer = await observerContext.newPage();
  await observer.goto("/");
  await observer
    .getByRole("button", { name: "Workspaces", exact: true })
    .click();
  await workspaceTask(observer, "Access");
  await observer.getByLabel("Join workspace token").fill(invitation);
  await workspaceTask(observer, "Access");
  await observer
    .getByRole("button", { name: "Join workspace", exact: true })
    .click();
  await workspaceTask(observer, "Overview");
  await expect(observer.getByRole("tab", { name: "Sources", exact: true })).toHaveCount(0);
  await expect(observer.getByRole("tab", { name: "Audit", exact: true })).toHaveCount(0);
  await expect(
    observer.getByText("Source view ready", { exact: true }),
  ).toBeVisible();
  await expect(
    observer.getByRole("heading", {
      name: "Source administration",
      exact: true,
    }),
  ).toHaveCount(0);
  await workspaceTask(observer, "Requests");
  await expect(
    observer.getByRole("button", { name: "Request gate change", exact: true }),
  ).toBeDisabled();
  await observerContext.close();

  await workspaceTask(page, "Sources");
  await original
    .getByRole("button", { name: "Pause ingestion", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await expect(
    original.getByRole("button", { name: "Resume ingestion", exact: true }),
  ).toBeVisible();
  await workspaceTask(page, "Sources");
  await original
    .getByRole("button", { name: "Resume ingestion", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await page
    .getByRole("button", { name: "Create source connection", exact: true })
    .click();
  const replacement = page.locator(".connection-card").nth(1);
  await workspaceTask(page, "Sources");
  await replacement
    .getByRole("button", { name: "Synchronize source", exact: true })
    .click();
  const inspectionBefore = await (
    await page.request.get(`${providerOrigin}/inspection`, {
      headers: controlHeaders,
    })
  ).json();
  expect(
    (
      await page.request.post(`${providerOrigin}/control`, {
        headers: controlHeaders,
        data: { behavior: "lose-reply" },
      })
    ).ok(),
  ).toBeTruthy();
  await workspaceTask(page, "Requests");
  await page.getByLabel("New source gate").fill("B14");
  await workspaceTask(page, "Requests");
  await page
    .getByRole("button", { name: "Request gate change", exact: true })
    .click();
  // The section's accessible label allows inspecting the same durable request across reload.
  await workspaceTask(page, "Requests");
  await expect(
    page.getByRole("heading", { name: "Result unknown", exact: true }),
  ).toBeVisible();
  const operation = await page
    .locator('[aria-label="Original external request"] code')
    .textContent();
  await workspaceTask(page, "Sources");
  await replacement
    .getByRole("button", { name: "Activate source", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Reconcile original requests",
  );
  await page.reload();
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await workspaceTask(page, "Requests");
  await expect(
    page.locator('[aria-label="Original external request"] code'),
  ).toHaveText(operation!);
  await workspaceTask(page, "Requests");
  await page
    .getByRole("button", {
      name: "Resolve original external request",
      exact: true,
    })
    .click();
  await workspaceTask(page, "Requests");
  await expect(
    page.getByRole("heading", { name: "Confirmed", exact: true }),
  ).toBeVisible();
  const inspectionAfter = await (
    await page.request.get(`${providerOrigin}/inspection`, {
      headers: controlHeaders,
    })
  ).json();
  expect(inspectionAfter.effects.length - inspectionBefore.effects.length).toBe(
    1,
  );
  expect(inspectionAfter.effects.at(-1).gate).toBe("B14");
  await workspaceTask(page, "Requests");
  await page
    .getByRole("button", { name: "Acknowledge request result", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await page
    .locator(".connection-card")
    .nth(1)
    .getByRole("button", { name: "Synchronize source", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await page
    .locator(".connection-card")
    .nth(1)
    .getByRole("button", { name: "Activate source", exact: true })
    .click();
  await workspaceTask(page, "Overview");
  await expect(page.getByText("Generation 2", { exact: true })).toBeVisible();
  expect(
    (
      await page.request.post(`${providerOrigin}/control`, {
        headers: controlHeaders,
        data: { behavior: "normal" },
      })
    ).ok(),
  ).toBeTruthy();
});

test("training pins an imported flight and applies live changes only on an explicit facilitator request", async ({
  page,
}) => {
  expect(
    (
      await page.request.post(`${providerOrigin}/control`, {
        headers: controlHeaders,
        data: { behavior: "normal" },
      })
    ).ok(),
  ).toBeTruthy();
  const before = await (
    await page.request.get(`${providerOrigin}/inspection`, {
      headers: controlHeaders,
    })
  ).json();
  const imported = before.records.find(
    (record: { kind: string }) => record.kind === "flightLeg",
  );
  await page.goto("/");
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page.getByRole("button", { name: "Sign in to staff lab" }).click();
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await workspaceTask(page, "Setup");
  await page.getByLabel("New tenant name").fill("Training browser airline");
  await workspaceTask(page, "Setup");
  await page
    .getByRole("button", { name: "Create tenant", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Tenant", exact: true }),
  ).not.toHaveValue("demo-tenant");
  await workspaceTask(page, "Setup");
  await page.getByLabel("New workspace name").fill("Pinned flight training");
  await workspaceTask(page, "Setup");
  await page
    .getByRole("button", { name: "Create workspace", exact: true })
    .click();
  await expect(page.locator(".context-detail strong")).toHaveText(
    "Pinned flight training",
  );
  await workspaceTask(page, "Access");
  await page
    .getByRole("button", { name: "Save workspace grant", exact: true })
    .click();
  await expect(
    page.getByText("Workspace grant saved.", { exact: true }),
  ).toBeVisible();
  await workspaceTask(page, "Sources");
  await page
    .getByRole("button", { name: "Create source connection", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await page
    .getByRole("button", { name: "Synchronize source", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await page
    .getByRole("button", { name: "Activate source", exact: true })
    .click();
  await workspaceTask(page, "Overview");
  await page
    .getByRole("button", {
      name: "Import snapshot and start training",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Pinned training flight", { exact: true }),
  ).toBeVisible();
  const runId = await page.evaluate(() => localStorage.getItem("airline-run"));
  const getRun = async () =>
    (await page.request.get(`/api/v1/runs/${runId}/snapshot`)).json();
  const initial = await getRun();
  expect(initial.state.flights[0].gate).toBe(imported.data.gate);
  const nextGate = imported.data.gate === "C22" ? "C23" : "C22";
  expect(
    (
      await page.request.post(`${providerOrigin}/control`, {
        headers: controlHeaders,
        data: {
          record: {
            ...imported,
            revision: imported.revision + 1,
            observedAt: "2026-10-04T11:00:00.000Z",
            data: { ...imported.data, gate: nextGate },
          },
        },
      })
    ).ok(),
  ).toBeTruthy();
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await workspaceTask(page, "Sources");
  await page
    .getByRole("button", { name: "Synchronize source", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Return to current desk", exact: true })
    .click();
  await expect(
    page.getByText(
      new RegExp(`Gate ${nextGate} · synthetic gate ${imported.data.gate}`),
    ),
  ).toBeVisible();
  const unchanged = await getRun();
  expect(unchanged.state.flights[0].gate).toBe(imported.data.gate);
  expect(unchanged.clock.simulationTime).toBe(initial.clock.simulationTime);
  await page
    .getByRole("button", {
      name: "Apply supported imported flight change",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Imported change confirmed", { exact: true }),
  ).toBeVisible();
  const applied = await getRun();
  expect(applied.state.flights[0].gate).toBe(nextGate);
  expect(applied.clock.simulationTime).toBe(initial.clock.simulationTime);
  const after = await (
    await page.request.get(`${providerOrigin}/inspection`, {
      headers: controlHeaders,
    })
  ).json();
  expect(after.effects.length).toBe(before.effects.length);
});

test("workspace source panels support keyboard actions and narrow layouts", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page
    .getByRole("button", { name: "Sign in to staff lab", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Create staff run", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const session = await (await fetch("/api/v1/session")).json();
    const post = async (path: string, body: unknown) => {
      const response = await fetch("/api/v1" + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrfToken,
        },
        body: JSON.stringify(body),
      });
      if (!response.ok)
        throw new Error(
          `Public setup failed: ${response.status} ${await response.text()}`,
        );
      return response.json();
    };
    const tenant = await post("/platform/tenants", {
      name: "Keyboard airline",
    });
    const workspace = await post(`/platform/tenants/${tenant.id}/workspaces`, {
      name: "JFK source desk",
      mode: "connected",
      airlines: ["LAB"],
      stations: ["JFK"],
    });
    const connection = await post(
      `/platform/workspaces/${workspace.id}/connections`,
      { profileId: "browser-source" },
    );
    await post(
      `/platform/workspaces/${workspace.id}/connections/${connection.id}/sync`,
      {},
    );
    await post(
      `/platform/workspaces/${workspace.id}/connections/${connection.id}/activate`,
      {},
    );
  });
  const workspaces = page.getByRole("button", {
    name: "Workspaces",
    exact: true,
  });
  await workspaces.focus();
  await workspaces.press("Enter");
  const tenant = page.getByRole("combobox", { name: "Tenant", exact: true });
  await expect(
    tenant.locator("option").filter({ hasText: "Keyboard airline" }),
  ).toHaveCount(1);
  await tenant.focus();
  await expect(tenant).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("combobox", { name: "Workspace", exact: true }),
  ).toBeFocused();
  await tenant.selectOption({ label: "Keyboard airline" });
  await expect(page.locator(".context-detail strong")).toHaveText(
    "JFK source desk",
  );
  await workspaceTask(page, "Sources");
  const testSource = page.getByRole("button", {
    name: "Test source",
    exact: true,
  });
  await testSource.focus();
  await testSource.press("Enter");
  await expect(
    page.getByText("Controlled browser source: test completed.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(testSource).toBeFocused();
  await workspaceTask(page, "Overview");
  const refresh = page.getByRole("button", {
    name: "Refresh observations",
    exact: true,
  });
  await refresh.focus();
  await refresh.press("Enter");
  await expect(refresh).toBeEnabled();
  const { mkdir } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const directory = resolve(".scratch/airline-operations-saas/evidence/ui");
  await mkdir(directory, { recursive: true });
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ]) {
    await page.setViewportSize({ width: width!, height: height! });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      ),
    ).toBe(false);
    await page.screenshot({
      path: resolve(directory, `workspace-sources-${width}.png`),
      fullPage: true,
    });
  }
});

test("an open source desk replaces its authorized view after another administrator narrows its grant", async ({
  page,
  browser,
}) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page
    .getByRole("button", { name: "Sign in to staff lab", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Create staff run", exact: true }),
  ).toBeVisible();
  const setup = await page.evaluate(async () => {
    const session = await (await fetch("/api/v1/session")).json();
    const post = async (path: string, body: unknown) => {
      const response = await fetch("/api/v1" + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrfToken,
        },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    };
    const tenant = await post("/platform/tenants", {
      name: "Visibility airline",
    });
    const workspace = await post(`/platform/tenants/${tenant.id}/workspaces`, {
      name: "Scoped source desk",
      mode: "connected",
      airlines: ["LAB", "ZZ"],
      stations: ["JFK"],
    });
    const connection = await post(
      `/platform/workspaces/${workspace.id}/connections`,
      { profileId: "browser-source" },
    );
    await post(
      `/platform/workspaces/${workspace.id}/connections/${connection.id}/sync`,
      {},
    );
    await post(
      `/platform/workspaces/${workspace.id}/connections/${connection.id}/activate`,
      {},
    );
    const invitation = await post(
      `/platform/workspaces/${workspace.id}/invitations`,
      { role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] },
    );
    return {
      workspaceId: workspace.id,
      connectionId: connection.id,
      token: invitation.token,
    };
  });
  const actorContext = await browser.newContext();
  const actor = await actorContext.newPage();
  await actor.goto("/");
  await actor.getByRole("button", { name: "Workspaces", exact: true }).click();
  await workspaceTask(actor, "Access");
  await actor.getByLabel("Join workspace token").fill(setup.token);
  await workspaceTask(actor, "Access");
  await actor
    .getByRole("button", { name: "Join workspace", exact: true })
    .click();
  await workspaceTask(actor, "Overview");
  await expect(
    actor.getByText("Source view ready", { exact: true }),
  ).toBeVisible();
  await workspaceTask(actor, "Overview");
  await expect(actor.locator(".source-records tbody tr")).toHaveCount(1);
  expect(
    (
      await page.request.post(`${providerOrigin}/control`, {
        headers: controlHeaders,
        data: { behavior: "pending" },
      })
    ).ok(),
  ).toBeTruthy();
  await workspaceTask(actor, "Requests");
  await actor.getByLabel("New source gate").fill("D20");
  await workspaceTask(actor, "Requests");
  await actor
    .getByRole("button", { name: "Request gate change", exact: true })
    .click();
  await expect(
    actor.getByRole("heading", { name: "Pending confirmation", exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => {
      const result = await actor.request.get(
        `/api/v1/platform/workspaces/${setup.workspaceId}/snapshot`,
      );
      return (await result.json()).cursor.sequence;
    })
    .toBeGreaterThan(0);
  const operationId = await actor
    .locator('[aria-label="Original external request"] code')
    .textContent();
  await expect
    .poll(
      async () =>
        (
          await (
            await actor.request.get(
              `/api/v1/platform/workspaces/${setup.workspaceId}/operations/${operationId}`,
            )
          ).json()
        ).status,
    )
    .toBe("externallyaccepted");
  // Observe two real ingestion pause changes so the old view is deterministically ahead of its replacement.
  for (const ingestionPaused of [true, false]) {
    await page.evaluate(
      async ({ workspaceId, connectionId, ingestionPaused }) => {
        const session = await (await fetch("/api/v1/session")).json();
        const response = await fetch(
          `/api/v1/platform/workspaces/${workspaceId}/connections/${connectionId}/pause`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-CSRF-Token": session.csrfToken,
            },
            body: JSON.stringify({ ingestionPaused }),
          },
        );
        if (!response.ok) throw new Error(await response.text());
      },
      {
        workspaceId: setup.workspaceId,
        connectionId: setup.connectionId,
        ingestionPaused,
      },
    );
    expect(
      (
        await actor.request.get(
          `/api/v1/platform/workspaces/${setup.workspaceId}/snapshot`,
        )
      ).ok(),
    ).toBeTruthy();
  }
  const previous = await (
    await actor.request.get(
      `/api/v1/platform/workspaces/${setup.workspaceId}/snapshot`,
    )
  ).json();
  const session = await (await actor.request.get("/api/v1/session")).json();
  // Reissuing the same grant changes the authorized view without remounting the same-role/scope panel.
  await page.evaluate(
    async ({ workspaceId, actorId }) => {
      const session = await (await fetch("/api/v1/session")).json();
      const response = await fetch(
        `/api/v1/platform/workspaces/${workspaceId}/grants`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": session.csrfToken,
          },
          body: JSON.stringify({
            actorId,
            role: "airport-agent",
            airlines: ["LAB"],
            stations: ["JFK"],
          }),
        },
      );
      if (!response.ok) throw new Error(await response.text());
    },
    { workspaceId: setup.workspaceId, actorId: session.actorId },
  );
  const renewed = await (
    await actor.request.get(
      `/api/v1/platform/workspaces/${setup.workspaceId}/snapshot`,
    )
  ).json();
  expect(renewed.cursor.viewId).not.toBe(previous.cursor.viewId);
  expect(renewed.cursor.sequence).toBe(0);
  const provider = await (
    await page.request.get(`${providerOrigin}/inspection`, {
      headers: controlHeaders,
    })
  ).json();
  const flight = provider.records.find(
    (record: { kind: string }) => record.kind === "flightLeg",
  );
  const nextGate = flight.data.gate === "D21" ? "D22" : "D21";
  expect(
    (
      await page.request.post(`${providerOrigin}/control`, {
        headers: controlHeaders,
        data: {
          record: {
            ...flight,
            revision: flight.revision + 1,
            observedAt: "2026-10-04T12:00:00.000Z",
            data: { ...flight.data, gate: nextGate },
          },
        },
      })
    ).ok(),
  ).toBeTruthy();
  await page.evaluate(
    async ({ workspaceId, connectionId }) => {
      const session = await (await fetch("/api/v1/session")).json();
      const response = await fetch(
        `/api/v1/platform/workspaces/${workspaceId}/connections/${connectionId}/sync`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": session.csrfToken,
          },
          body: "{}",
        },
      );
      if (!response.ok) throw new Error(await response.text());
    },
    { workspaceId: setup.workspaceId, connectionId: setup.connectionId },
  );
  const updated = await (
    await actor.request.get(
      `/api/v1/platform/workspaces/${setup.workspaceId}/snapshot`,
    )
  ).json();
  expect(updated.cursor.sequence).toBeLessThan(previous.cursor.sequence);
  await workspaceTask(actor, "Overview");
  await expect(actor.locator(".source-records tbody")).toContainText(nextGate);
  await workspaceTask(actor, "Requests");
  await expect(
    actor.locator('[aria-label="Original external request"] code'),
  ).toHaveText(operationId!);
  await page.evaluate(
    async ({ workspaceId, actorId }) => {
      const session = await (await fetch("/api/v1/session")).json();
      const response = await fetch(
        `/api/v1/platform/workspaces/${workspaceId}/grants`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": session.csrfToken,
          },
          body: JSON.stringify({
            actorId,
            role: "observer",
            airlines: ["ZZ"],
            stations: ["JFK"],
          }),
        },
      );
      if (!response.ok) throw new Error(await response.text());
    },
    { workspaceId: setup.workspaceId, actorId: session.actorId },
  );
  const replacement = await (
    await actor.request.get(
      `/api/v1/platform/workspaces/${setup.workspaceId}/snapshot`,
    )
  ).json();
  expect(replacement.cursor.viewId).not.toBe(previous.cursor.viewId);
  expect(replacement.cursor.sequence).toBe(0);
  expect(replacement.records).toEqual([]);
  await expect(actor.locator(".context-detail")).toContainText("observer");
  await expect(actor.locator(".context-detail")).toContainText("ZZ");
  await workspaceTask(actor, "Overview");
  await expect(actor.locator(".source-records tbody tr")).toHaveCount(0);
  await workspaceTask(actor, "Requests");
  await expect(
    actor.locator('[aria-label="Original external request"]'),
  ).toHaveCount(0);
  await workspaceTask(actor, "Requests");
  await expect(
    actor.getByRole("button", { name: "Request gate change", exact: true }),
  ).toBeDisabled();
  expect(
    await actor.evaluate(
      ({ actorId, workspaceId }) =>
        sessionStorage.getItem(
          `airline-source-request-v1:${actorId}:${workspaceId}`,
        ),
      { actorId: session.actorId, workspaceId: setup.workspaceId },
    ),
  ).toBeNull();
  await actorContext.close();
  expect(
    (
      await page.request.post(`${providerOrigin}/control`, {
        headers: controlHeaders,
        data: { behavior: "normal" },
      })
    ).ok(),
  ).toBeTruthy();
});

test("a source administrator recovers another closed workstation original result before cutover", async ({
  page,
  browser,
}) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page
    .getByRole("button", { name: "Sign in to staff lab", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Create staff run", exact: true }),
  ).toBeVisible();
  const setup = await page.evaluate(async () => {
    const session = await (await fetch("/api/v1/session")).json();
    const post = async (path: string, body: unknown) => {
      const response = await fetch("/api/v1" + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrfToken,
        },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    };
    const tenant = await post("/platform/tenants", {
      name: "Reconciliation airline",
    });
    const workspace = await post(`/platform/tenants/${tenant.id}/workspaces`, {
      name: "Recover original source",
      mode: "connected",
      airlines: ["LAB"],
      stations: ["JFK"],
    });
    const path = `/platform/workspaces/${workspace.id}`;
    const original = await post(`${path}/connections`, {
      profileId: "browser-source",
    });
    await post(`${path}/connections/${original.id}/sync`, {});
    await post(`${path}/connections/${original.id}/activate`, {});
    const replacement = await post(`${path}/connections`, {
      profileId: "browser-source",
    });
    await post(`${path}/connections/${replacement.id}/sync`, {});
    const invitation = await post(`${path}/invitations`, {
      role: "airport-agent",
      airlines: ["LAB"],
      stations: ["JFK"],
    });
    return {
      tenantId: tenant.id,
      workspaceId: workspace.id,
      token: invitation.token,
    };
  });
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Tenant", exact: true })
    .selectOption(setup.tenantId);
  await expect(page.locator(".context-detail strong")).toHaveText(
    "Recover original source",
  );
  const actorContext = await browser.newContext();
  const actor = await actorContext.newPage();
  await actor.goto("/");
  await actor.getByRole("button", { name: "Workspaces", exact: true }).click();
  await workspaceTask(actor, "Access");
  await actor.getByLabel("Join workspace token").fill(setup.token);
  await workspaceTask(actor, "Access");
  await actor
    .getByRole("button", { name: "Join workspace", exact: true })
    .click();
  await workspaceTask(actor, "Requests");
  await expect(
    actor.getByRole("button", { name: "Request gate change", exact: true }),
  ).toBeEnabled();
  const before = await (
    await page.request.get(`${providerOrigin}/inspection`, {
      headers: controlHeaders,
    })
  ).json();
  expect(
    (
      await page.request.post(`${providerOrigin}/control`, {
        headers: controlHeaders,
        data: { behavior: "lose-reply" },
      })
    ).ok(),
  ).toBeTruthy();
  await workspaceTask(actor, "Requests");
  await actor.getByLabel("New source gate").fill("E21");
  await workspaceTask(actor, "Requests");
  await actor
    .getByRole("button", { name: "Request gate change", exact: true })
    .click();
  await workspaceTask(actor, "Requests");
  await expect(
    actor.getByRole("heading", { name: "Result unknown", exact: true }),
  ).toBeVisible();
  const operationId = await actor
    .locator('[aria-label="Original external request"] code')
    .textContent();
  await actorContext.close();
  await workspaceTask(page, "Sources");
  await page
    .locator(".connection-card")
    .nth(1)
    .getByRole("button", { name: "Activate source", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Reconcile original requests",
  );
  await workspaceTask(page, "Requests");
  await expect(
    page.getByRole("heading", {
      name: "Original requests needing reconciliation",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.locator('[aria-label="Workspace original request reconciliation"]'),
  ).toContainText(operationId!);
  await workspaceTask(page, "Requests");
  await page
    .getByRole("button", { name: "Recover original result", exact: true })
    .click();
  await expect(
    page.getByText("Original result recovered: confirmed.", { exact: true }),
  ).toBeVisible();
  await workspaceTask(page, "Sources");
  await page
    .locator(".connection-card")
    .nth(1)
    .getByRole("button", { name: "Synchronize source", exact: true })
    .click();
  await workspaceTask(page, "Sources");
  await page
    .locator(".connection-card")
    .nth(1)
    .getByRole("button", { name: "Activate source", exact: true })
    .click();
  await workspaceTask(page, "Overview");
  await expect(page.getByText("Generation 2", { exact: true })).toBeVisible();
  const after = await (
    await page.request.get(`${providerOrigin}/inspection`, {
      headers: controlHeaders,
    })
  ).json();
  expect(after.effects.length - before.effects.length).toBe(1);
  expect(after.effects.at(-1).gate).toBe("E21");
  expect(
    (
      await page.request.post(`${providerOrigin}/control`, {
        headers: controlHeaders,
        data: { behavior: "normal" },
      })
    ).ok(),
  ).toBeTruthy();
});
