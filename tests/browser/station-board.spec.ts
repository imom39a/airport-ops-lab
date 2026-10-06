import {
  test,
  expect,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";
import { start, snapshot, control, ready, password } from "./helpers";
import type {
  StationBoardEnvelope,
  StationFlightDetail,
} from "@airline/contracts";

async function post(page: Page, path: string, body: unknown, method = "POST") {
  const session = await (await page.request.get("/api/v1/session")).json();
  const response = await page.request.fetch("/api/v1" + path, {
    method,
    headers: {
      "X-CSRF-Token": session.csrfToken,
      Origin: new URL(page.url()).origin,
    },
    data: body,
  });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function signIn(page: Page) {
  await page.goto("/");
  await page.getByRole("tab", { name: "Staff lab", exact: true }).click();
  await page.getByLabel("Staff password").fill(password);
  await page.getByRole("button", { name: "Sign in to staff lab" }).click();
  await expect(
    page.getByRole("button", { name: "Create staff run", exact: true }),
  ).toBeVisible();
}
async function connected(
  page: Page,
  name: string,
  profileId = "browser-station",
  stations = ["JFK"],
  grantStations = stations,
) {
  const session = await (await page.request.get("/api/v1/session")).json();
  const tenant = await post(page, "/platform/tenants", { name });
  const workspace = await post(
    page,
    `/platform/tenants/${tenant.id}/workspaces`,
    { name: name + " desk", mode: "connected", airlines: ["LAB"], stations },
  );
  const root = `/platform/workspaces/${workspace.id}`;
  await post(page, root + "/grants", {
    actorId: session.actorId,
    role: "facilitator",
    airlines: ["LAB"],
    stations: grantStations,
    capabilities: ["flight.read"],
  });
  const connection = await post(page, root + "/connections", { profileId });
  await post(page, `${root}/connections/${connection.id}/sync`, {});
  await post(page, `${root}/connections/${connection.id}/activate`, {});
  return { tenant, workspace, root, connection, actorId: session.actorId };
}
async function selectWorkspace(
  page: Page,
  target: { tenant: { id: string }; workspace: { id: string; name: string } },
) {
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Tenant", exact: true })
    .selectOption(target.tenant.id);
  await page
    .getByRole("combobox", { name: "Workspace", exact: true })
    .selectOption(target.workspace.id);
  await expect(page.locator(".context-detail strong")).toHaveText(
    target.workspace.name,
  );
  await page.getByRole("button", { name: "Open Station", exact: true }).click();
}

async function holdReturnedReply<T = StationBoardEnvelope>(
  page: Page,
  url: string,
) {
  let release!: () => void, reached!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let body: T,
    heldRequest: Request | undefined,
    claimed = false;
  const handler = async (route: Route) => {
    if (claimed) return route.continue();
    claimed = true;
    heldRequest = route.request();
    const response = await route.fetch();
    body = await response.json();
    reached();
    await held;
    await route.fulfill({ response });
  };
  await page.route(url, handler);
  return {
    started,
    body: () => body,
    release: async () => {
      const finished = page.waitForEvent("requestfinished", {
        predicate: (request) => request === heldRequest,
      });
      release();
      await finished;
      await page.unroute(url, handler);
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
    },
  };
}

async function seedStationFlights(page: Page, count: number) {
  const provider = `http://127.0.0.1:${process.env.OPS_E2E_STATION_PROVIDER_PORT ?? 4376}`;
  const headers = {
    Authorization: "Bearer Synthetic-browser-control-only-2026",
  };
  const seed = (
    await (await page.request.get(provider + "/inspection", { headers })).json()
  ).records.find(
    (record: { externalId: string }) =>
      record.externalId === "station-client-811",
  );
  for (let index = 0; index < count; index++) {
    const response = await page.request.post(provider + "/control", {
      headers,
      data: {
        record: {
          ...seed,
          externalId: `paging-flight-${index}`,
          data: {
            ...seed.data,
            flightNumber: String(900 + index),
            displayFlight: `LAB${900 + index}`,
          },
        },
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
}

test("Station shows both gate movement directions and preserves applied results for invalid drafts", async ({
  page,
}) => {
  await start(page, false, "station-operations");
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await expect(
    page.getByRole("heading", {
      name: "Station arrivals and departures",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB102");
  await expect(
    page.getByRole("table", { name: "Arrivals", exact: true }),
  ).toContainText("LAB610");
  const arrivals = page.getByRole("table", { name: "Arrivals", exact: true });
  await expect(
    arrivals.locator('[data-flight-id="leg-610-20261004"]'),
  ).toContainText("14:10");
  await expect(
    arrivals.locator('[data-flight-id="leg-611-20261004"]'),
  ).toContainText("5 min early · Actual");
  await expect(
    page.getByRole("heading", { name: "Date unavailable", exact: true }),
  ).toBeVisible();
  const overnight = page
    .getByRole("table", { name: "Departures", exact: true })
    .locator('[data-flight-id="leg-612-20261004"]');
  await expect(overnight).toContainText("2026-10-05");
  await expect(overnight.locator("time").nth(1)).toContainText("00:20");
  await expect(overnight.locator("time").nth(1)).toContainText("GMT-4");
  await page.getByLabel("Direction", { exact: true }).selectOption("arrivals");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("Same-day range").check();
  await page.getByLabel("From time", { exact: true }).fill("16:00");
  await page.getByLabel("To time", { exact: true }).fill("15:00");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "end time after the start time",
  );
  await expect(arrivals).toContainText("LAB610");
  await expect(page.locator(".station-query")).toContainText(
    "Applied: JFK · arrivals · 2026-10-04",
  );
  await page.getByLabel("Station", { exact: true }).selectOption("BOS");
  await expect(page.locator(".station-main .eyebrow")).toHaveText(
    "JFK · STATION OVERVIEW",
  );
  await page.getByLabel("Station", { exact: true }).selectOption("JFK");
  await page.getByLabel("Same-day range").uncheck();
  await page.getByLabel("Direction", { exact: true }).selectOption("both");
  await page.getByLabel("Time window", { exact: true }).selectOption("4");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(page.getByLabel("Station date", { exact: true })).toBeDisabled();
  await expect(
    page.getByRole("heading", {
      name: "Movement confirmation overdue",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Time unavailable", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("table", { name: "Departures", exact: true })
      .locator('[data-flight-id="leg-614-20261004"]'),
  ).toContainText("Scheduled fallback");
  await expect(
    page
      .getByRole("table", { name: "Departures", exact: true })
      .locator('[data-flight-id="leg-615-20261004"]'),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole("table", { name: "Arrivals", exact: true })
      .locator('[data-flight-id="leg-611-20261004"]'),
  ).toHaveCount(0);
});

test("exact Station details preserve unsaved filters and permitted flight identity across navigation", async ({
  page,
}) => {
  await start(page, false, "station-operations");
  const before = await snapshot(page);
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-05");
  const arrival = page
    .getByRole("table", { name: "Arrivals", exact: true })
    .locator('[data-flight-id="leg-610-20261004"]');
  await arrival
    .getByRole("button", { name: "Flight details", exact: true })
    .click();
  const detail = page.getByRole("region", {
    name: "Station flight details",
    exact: true,
  });
  await expect(detail).toContainText("leg-610-20261004");
  await expect(
    detail.getByRole("button", { name: "Open Gate", exact: true }),
  ).toHaveCount(0);
  await expect(
    detail.getByRole("button", { name: "Open Lobby", exact: true }),
  ).toHaveCount(0);
  expect((await snapshot(page)).state.workstations).toEqual(
    before.state.workstations,
  );
  await page
    .getByRole("button", { name: "Close flight details", exact: true })
    .click();
  await page
    .getByRole("table", { name: "Departures", exact: true })
    .locator('[data-flight-id="leg-102-20261004"]')
    .getByRole("button", { name: "Flight details", exact: true })
    .click();
  await detail.getByRole("button", { name: "Open Gate", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Gate", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Flight and reservation context" }),
  ).toContainText("LAB102");
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue(
    "2026-10-05",
  );
  await expect(page.locator(".station-query")).toContainText(
    "Applied: JFK · both · 2026-10-04",
  );
  await page
    .getByRole("table", { name: "Departures", exact: true })
    .locator('[data-flight-id="leg-102-20261004"]')
    .getByRole("button", { name: "Flight details", exact: true })
    .click();
  await detail.getByRole("button", { name: "Open Lobby", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Lobby", exact: true }),
  ).toBeVisible();
  await control(page, "boarding-open");
  await page.getByRole("button", { name: "Gate", exact: true }).first().click();
  await ready(page);
  const popup = page.waitForEvent("popup");
  await page
    .getByRole("button", { name: "Open emulator", exact: true })
    .click();
  const emulator = await popup;
  await expect(emulator.getByText("Connected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Arm reader", exact: true }).click();
  await expect(page.locator(".reader-indicators")).toContainText("Armed");
  const runId = before.runId,
    pairingId = new URL(emulator.url()).searchParams.get("pairingId");
  const paused = page.waitForResponse(
    (response) =>
      response.url().endsWith("/scanner/pause") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Station", exact: true }).click();
  expect(await (await paused).json()).toMatchObject({
    armed: false,
    canScan: false,
  });
  await expect(
    page.getByRole("heading", { name: "Station arrivals and departures" }),
  ).toBeVisible();
  const pairing = await page.request.get(
    `/api/v1/runs/${runId}/scanner/pairings/${pairingId}/history`,
  );
  expect(pairing.ok()).toBe(true);
  await expect(
    emulator.getByRole("button", { name: "Scan loaded pass", exact: true }),
  ).toBeDisabled();
  await emulator.close();
});

test("historical canceled, diverted and actual movements keep exact Gate history with physical action fences", async ({
  page,
}) => {
  await start(page, true, "station-operations");
  for (const observation of [
    {
      station: "JFK",
      flightId: "leg-615-20261004",
      reason: "Canceled observation. Passenger operations are unavailable.",
    },
    {
      station: "ATL",
      flightId: "leg-611-20261004",
      reason:
        "Aircraft movement recorded. Passenger operations are unavailable; history remains visible.",
    },
    {
      station: "ATL",
      flightId: "leg-616-20261004",
      reason: "Diverted observation. Passenger operations are unavailable.",
    },
  ]) {
    await page.getByRole("button", { name: "Station", exact: true }).click();
    await expect(
      page.getByRole("table", { name: "Departures", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("combobox", { name: "Station", exact: true })
      .selectOption(observation.station);
    await page
      .getByRole("button", { name: "Get flights", exact: true })
      .click();
    await page
      .getByRole("table", { name: "Departures", exact: true })
      .locator(`[data-flight-id="${observation.flightId}"]`)
      .getByRole("button", { name: "Flight details", exact: true })
      .click();
    await page
      .getByRole("region", { name: "Station flight details" })
      .getByRole("button", { name: "Open Gate", exact: true })
      .click();
    await expect(
      page.getByText(observation.reason, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Bind reader to/ }),
    ).toBeDisabled();
    await page.getByRole("tab", { name: "Manifest", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Flight manifest", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Run controls", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Change gate and delay", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Advance and pause", exact: true }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Close run controls" }).click();
  }
});

test("Station controls and dense tables remain reachable by keyboard at desktop and 320 pixels", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await start(page, false, "station-operations");
  const station = page.getByRole("button", { name: "Station", exact: true });
  await station.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("table", { name: "Arrivals", exact: true }),
  ).toContainText("LAB610");
  const unavailable = page
    .getByRole("table", { name: "Departures", exact: true })
    .locator('[data-flight-id="leg-102-20261004"] td')
    .nth(4);
  await expect(unavailable).toHaveText("Unavailable");
  expect(
    await unavailable.evaluate((cell) => {
      const text = document
        .createTreeWalker(cell, NodeFilter.SHOW_TEXT)
        .nextNode()!;
      const range = document.createRange();
      range.selectNodeContents(text);
      return range.getClientRects().length;
    }),
  ).toBe(1);
  await page.screenshot({
    path: info.outputPath("station-desktop.png"),
    fullPage: true,
  });
  for (const height of [700, 560]) {
    await page.setViewportSize({ width: 320, height });
    await expect(page.getByLabel("Station workspace context")).toBeVisible();
    await expect(page.getByLabel("Station workspace context")).toContainText(
      "Public demo",
    );
    await expect(
      page.locator(".topbar").getByText("SIMULATION", { exact: true }),
    ).toBeVisible();
    await expect(
      page.locator(".topbar").getByText("Simulation · paused", { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    const departures = page.getByRole("region", {
      name: "Departures table scroll",
      exact: true,
    });
    const arrivals = page.getByRole("region", {
      name: "Arrivals table scroll",
      exact: true,
    });
    expect((await arrivals.boundingBox())!.y).toBeGreaterThan(
      (await departures.boundingBox())!.y,
    );
    await departures.focus();
    await expect(departures).toBeFocused();
    await departures.press("ArrowRight");
    await expect
      .poll(() => departures.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(0);
    await page.getByLabel("Direction", { exact: true }).focus();
    await page
      .getByLabel("Direction", { exact: true })
      .selectOption("arrivals");
    await page
      .getByRole("button", { name: "Get flights", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("table", { name: "Departures", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("table", { name: "Arrivals", exact: true })
      .locator('[data-flight-id="leg-610-20261004"]')
      .getByRole("button", { name: "Flight details", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("region", { name: "Station flight details", exact: true }),
    ).toContainText("leg-610-20261004");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await page.screenshot({
      path: info.outputPath(`station-320-${height}.png`),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Close flight details" }).click();
    await page.getByLabel("Direction", { exact: true }).selectOption("both");
    await page
      .getByRole("button", { name: "Get flights", exact: true })
      .click();
    await expect(
      page.getByRole("table", { name: "Departures", exact: true }),
    ).toBeVisible();
  }
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 320, height: 700 },
    { width: 320, height: 560 },
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.querySelectorAll(".station-table-scroll").forEach((element) => {
        element.scrollLeft = 0;
      });
    });
    await expect(
      page.getByRole("region", { name: "Station flight details", exact: true }),
    ).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath(
        `station-overview-${viewport.width}-${viewport.height}.png`,
      ),
      fullPage: true,
    });
  }
  expect(errors).toEqual([]);
});

test("returned replies retain newer draft intent and cannot overwrite a newer station query", async ({
  page,
}) => {
  await start(page, false, "station-operations");
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await expect(page.locator(".station-query")).toContainText(
    "Applied: JFK · both · 2026-10-04",
  );
  const draftReply = await holdReturnedReply(page, "**/station-board?*");
  await page.getByRole("button", { name: "Refresh flights" }).click();
  await draftReply.started;
  expect(draftReply.body().query).toMatchObject({
    station: "JFK",
    date: "2026-10-04",
    direction: "both",
  });
  await page.getByLabel("Station date", { exact: true }).fill("2026-11-01");
  await draftReply.release();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue(
    "2026-11-01",
  );
  await expect(page.locator(".station-query")).toContainText(
    "Applied: JFK · both · 2026-10-04",
  );
  const oldStation = await holdReturnedReply(page, "**/station-board?*");
  await page.getByRole("button", { name: "Refresh flights" }).click();
  await oldStation.started;
  await page.getByLabel("Station", { exact: true }).selectOption("BOS");
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  const next = page.waitForResponse(
    (response) =>
      response.url().includes("station-board?") &&
      new URL(response.url()).searchParams.get("station") === "BOS",
  );
  await page.getByRole("button", { name: "Get flights" }).click();
  expect((await next).ok()).toBe(true);
  await expect(page.locator(".station-query")).toContainText(
    "Applied: BOS · both · 2026-10-04",
  );
  await oldStation.release();
  await expect(page.locator(".station-query")).toContainText(
    "Applied: BOS · both · 2026-10-04",
  );
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB610");
});

test("no-run connected Station recovers an authorized airport after denial and reads unknown-zone observations", async ({
  page,
}) => {
  await signIn(page);
  const target = await connected(
    page,
    "Unknown zone movement",
    "browser-station-unknown-zone",
    ["BOS", "JFK"],
    ["JFK"],
  );
  expect(
    await page.evaluate(() => localStorage.getItem("airline-run")),
  ).toBeNull();
  await selectWorkspace(page, target);
  await expect(page.getByRole("alert")).toContainText("authorized station");
  await page.getByLabel("Station", { exact: true }).selectOption("JFK");
  const first = page.waitForResponse(
    (response) =>
      response.url().includes(target.workspace.id + "/station-board?") &&
      new URL(response.url()).searchParams.get("station") === "JFK",
  );
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  const envelope = await (await first).json();
  expect(envelope).toMatchObject({
    sourceMode: "connected",
    station: { code: "JFK", timeZone: null },
    clock: { basis: "service" },
  });
  expect(envelope.runId).toBeUndefined();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB811");
  await expect(page.getByLabel("Station date", { exact: true })).toBeDisabled();
  await page
    .getByLabel("Direction", { exact: true })
    .selectOption("departures");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Arrivals", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".station-query")).toContainText(
    "unknown coverage",
  );
  await page
    .getByRole("table", { name: "Departures", exact: true })
    .getByRole("button", { name: "Flight details", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Station flight details" }),
  ).toContainText("station-client-811");
  await expect(
    page.getByRole("button", { name: "Open Gate", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Open Lobby", exact: true }),
  ).toHaveCount(0);
});

test("workspace and source replacement withdraw returned demo and old source replies; revoked access clears the board", async ({
  page,
}) => {
  await start(page, true, "station-operations");
  const original = await snapshot(page);
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB102");
  const oldDemo = await holdReturnedReply(page, "**/station-board?*");
  await page.getByRole("button", { name: "Refresh flights" }).click();
  await oldDemo.started;
  const oldDetail = await holdReturnedReply(
    page,
    "**/station-board/flights/*?*",
  );
  await page
    .getByRole("table", { name: "Departures", exact: true })
    .locator('[data-flight-id="leg-102-20261004"]')
    .getByRole("button", { name: "Flight details" })
    .click();
  await oldDetail.started;
  const target = await connected(page, "Retained demo replacement");
  const requests: string[] = [],
    writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/station-board")) requests.push(request.url());
    if (
      request.method() === "POST" &&
      (/\/runs$/.test(request.url()) ||
        request.url().endsWith("/commands") ||
        request.url().includes("/scanner/"))
    )
      writes.push(request.url());
  });
  await selectWorkspace(page, target);
  await expect(page.getByLabel("Station date", { exact: true })).toBeEnabled();
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  await page.getByRole("button", { name: "Get flights" }).click();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB811");
  await oldDemo.release();
  await oldDetail.release();
  await expect(page.locator(".station-main")).not.toContainText("LAB102");
  await expect(page.locator(".station-main")).toContainText("C81");
  await expect(page.locator(".sim-label")).toHaveText("CONNECTED");
  await expect(page.locator(".clock")).toContainText("Service clock");
  await expect(
    page.getByRole("button", { name: "Home", exact: true }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("airline-run"))).toBe(
    original.runId,
  );
  expect(
    requests
      .filter((url) => url.includes(target.workspace.id))
      .every((url) => !new URL(url).searchParams.has("runId")),
  ).toBe(true);
  expect(writes).toEqual([]);
  expect((await snapshot(page)).state.flights).toEqual(original.state.flights);
  const oldSource = await holdReturnedReply(page, "**/station-board?*");
  await page.getByRole("button", { name: "Refresh flights" }).click();
  await oldSource.started;
  const oldSourceDetail = await holdReturnedReply(
    page,
    "**/station-board/flights/*?*",
  );
  await page
    .getByRole("table", { name: "Departures", exact: true })
    .getByRole("button", { name: "Flight details" })
    .click();
  await oldSourceDetail.started;
  const replacement = await post(page, target.root + "/connections", {
    profileId: "browser-station-next",
  });
  await post(page, `${target.root}/connections/${replacement.id}/sync`, {});
  const comparison = await (
    await page.request.get(
      `/api/v1${target.root}/connections/${replacement.id}/comparison`,
    )
  ).json();
  await post(page, `${target.root}/connections/${replacement.id}/activate`, {
    capabilities: ["flight.read"],
    replace: true,
    reviewFingerprint: comparison.reviewFingerprint,
  });
  await page.getByRole("button", { name: "Refresh flights" }).click();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("station-next");
  await oldSource.release();
  await oldSourceDetail.release();
  await expect(
    page.getByRole("region", { name: "Station flight details" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).not.toContainText("station-browser");
  const beforeRevoke = await holdReturnedReply(page, "**/station-board?*");
  await page.getByRole("button", { name: "Refresh flights" }).click();
  await beforeRevoke.started;
  await post(page, target.root + "/grants", {
    actorId: target.actorId,
    role: "facilitator",
    airlines: ["LAB"],
    stations: ["JFK"],
    capabilities: [],
  });
  expect(
    (
      await page.request.get(
        `/api/v1${target.root}/station-board?station=JFK&date=2026-10-04`,
      )
    ).status(),
  ).toBe(403);
  await page.getByRole("button", { name: "Refresh flights" }).click();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toHaveCount(0);
  await beforeRevoke.release();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("alert")).toBeVisible();
});

test("withdrawing a connected employee workspace requires an explicit choice instead of the retained public-demo board", async ({
  page,
  browser,
}) => {
  await start(page, false, "station-operations");
  const demo = await snapshot(page);
  const employeeId = (await (await page.request.get("/api/v1/session")).json())
    .actorId;
  const ownerContext = await browser.newContext(),
    owner = await ownerContext.newPage();
  await signIn(owner);
  const target = await connected(owner, "Withdraw connected access");
  await post(owner, `/platform/tenants/${target.tenant.id}/memberships`, {
    actorId: employeeId,
    role: "member",
  });
  await post(owner, target.root + "/grants", {
    actorId: employeeId,
    role: "observer",
    airlines: ["LAB"],
    stations: ["JFK"],
    capabilities: ["flight.read"],
  });
  await selectWorkspace(page, target);
  await expect(page.getByLabel("Station date", { exact: true })).toBeEnabled();
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  await page.getByRole("button", { name: "Get flights" }).click();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB811");
  await post(owner, `${target.root}/grants/${employeeId}`, {}, "DELETE");
  expect(
    (
      await page.request.get(
        `/api/v1${target.root}/station-board?station=JFK&date=2026-10-04`,
      )
    ).status(),
  ).toBe(403);
  expect(
    (
      await (await page.request.get("/api/v1/platform/context")).json()
    ).workspaces.some(
      (workspace: { id: string }) => workspace.id === target.workspace.id,
    ),
  ).toBe(false);
  expect(
    (await page.request.get(`/api/v1/runs/${demo.runId}/snapshot`)).ok(),
  ).toBe(true);
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await page
    .getByRole("button", { name: "Refresh context", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "workspace access was withdrawn",
  );
  await expect(
    page.getByRole("button", { name: "Open Station", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Return to current desk", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "workspace access was withdrawn",
  );
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".station-main")).not.toContainText("LAB102");
  expect(await page.evaluate(() => localStorage.getItem("airline-run"))).toBe(
    demo.runId,
  );
  await ownerContext.close();
});

test("paged Station collections stay incomplete until every page returns and reject an obsolete returned page after source cutover", async ({
  page,
}) => {
  await signIn(page);
  await seedStationFlights(page, 100);
  const target = await connected(page, "Paged station collection");
  await selectWorkspace(page, target);
  await expect(page.getByLabel("Station date", { exact: true })).toBeEnabled();
  const lastPage = await holdReturnedReply(page, "**/station-board?*cursor=*");
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  await page.getByRole("button", { name: "Get flights" }).click();
  await expect(page.locator(".station-query")).toContainText(
    "Collection incomplete: 100 of 101 records",
  );
  await lastPage.started;
  expect(lastPage.body().collection).toMatchObject({
    complete: true,
    total: 101,
  });
  await expect(
    page.getByRole("button", { name: "Flight details", exact: true }),
  ).toHaveCount(100);
  await expect(page.locator(".station-query")).not.toContainText(
    "Collection complete",
  );
  await lastPage.release();
  await expect(page.locator(".station-query")).toContainText(
    "Collection complete: 101 of 101 records",
  );
  await expect(
    page.getByRole("button", { name: "Flight details", exact: true }),
  ).toHaveCount(101);
  const oldPage = await holdReturnedReply(page, "**/station-board?*cursor=*");
  await page.getByRole("button", { name: "Refresh flights" }).click();
  await oldPage.started;
  expect(oldPage.body().rows[0].source.namespace).toBe("station-browser");
  const boardRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(target.root + "/station-board?"))
      boardRequests.push(request.url());
  });
  const replacement = await post(page, target.root + "/connections", {
    profileId: "browser-station-next",
  });
  await post(page, `${target.root}/connections/${replacement.id}/sync`, {});
  const comparison = await (
    await page.request.get(
      `/api/v1${target.root}/connections/${replacement.id}/comparison`,
    )
  ).json();
  await post(page, `${target.root}/connections/${replacement.id}/activate`, {
    capabilities: ["flight.read"],
    replace: true,
    reviewFingerprint: comparison.reviewFingerprint,
  });
  const current = await page.request.get(
    `/api/v1${target.root}/station-board?station=JFK&date=2026-10-04`,
  );
  expect(current.status()).toBe(200);
  const currentBoard: StationBoardEnvelope = await current.json();
  expect(currentBoard.generation).not.toBe(oldPage.body().generation);
  expect(
    currentBoard.rows.every((row) => row.source.namespace === "station-next"),
  ).toBe(true);
  // Release the already returned page without another UI refresh. The collection guard owns its single fresh retry.
  await oldPage.release();
  await expect(page.locator(".station-query")).toContainText(
    "Collection complete: 101 of 101 records",
  );
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("station-next");
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).not.toContainText("station-browser");
  await expect(
    page.getByRole("button", { name: "Flight details", exact: true }),
  ).toHaveCount(101);
  expect(
    boardRequests.filter((url) => !new URL(url).searchParams.has("cursor")),
  ).toHaveLength(1);
  expect(
    boardRequests.filter((url) => new URL(url).searchParams.has("cursor")),
  ).toHaveLength(1);
});

test("a returned workflow revalidation cannot navigate or register an old flight after workspace replacement", async ({
  page,
}) => {
  await start(page, true, "station-operations");
  const original = await snapshot(page);
  const target = await connected(page, "Held workflow replacement");
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await page
    .getByRole("table", { name: "Departures", exact: true })
    .locator('[data-flight-id="leg-102-20261004"]')
    .getByRole("button", { name: "Flight details" })
    .click();
  await expect(
    page.getByRole("region", { name: "Station flight details" }),
  ).toContainText("LAB102");
  const oldWorkflow = await holdReturnedReply<StationFlightDetail>(
    page,
    "**/station-board/flights/*?*",
  );
  await page.getByRole("button", { name: "Open Gate", exact: true }).click();
  await oldWorkflow.started;
  expect(oldWorkflow.body().movement.reference.runId).toBe(original.runId);
  const registrations: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/workstations"))
      registrations.push(request.url());
  });
  await selectWorkspace(page, target);
  await expect(page.getByLabel("Station date", { exact: true })).toBeEnabled();
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  await page.getByRole("button", { name: "Get flights" }).click();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB811");
  await oldWorkflow.release();
  await expect(
    page.getByRole("heading", { name: "Station arrivals and departures" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Gate", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".sim-label")).toHaveText("CONNECTED");
  expect(registrations).toEqual([]);
  expect((await snapshot(page)).state.workstations).toEqual(
    original.state.workstations,
  );
});

test("run reset immediately withdraws held Station facts and joins the replacement only through an explicit action", async ({
  page,
}) => {
  await start(page, true, "station-operations");
  const original = await snapshot(page);
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB102");
  const oldBoard = await holdReturnedReply(page, "**/station-board?*");
  await page.getByRole("button", { name: "Refresh flights" }).click();
  await oldBoard.started;
  const oldDetail = await holdReturnedReply(
    page,
    "**/station-board/flights/*?*",
  );
  await page
    .getByRole("table", { name: "Departures", exact: true })
    .locator('[data-flight-id="leg-102-20261004"]')
    .getByRole("button", { name: "Flight details" })
    .click();
  await oldDetail.started;
  const session = await (await page.request.get("/api/v1/session")).json();
  const workstationId = session.workstations.find(
    (workstation: { runId: string; mode: string }) =>
      workstation.runId === original.runId && workstation.mode === "lobby",
  ).workstationId;
  const receipt = await post(page, `/runs/${original.runId}/commands`, {
    operationId: crypto.randomUUID(),
    command: "reset",
    workstationId,
    expected: {},
    payload: {},
  });
  expect(receipt.outcome.status).toBe("committed");
  const replacement = receipt.outcome.details.replacementRunId;
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Station flight details" }),
  ).toHaveCount(0);
  await oldBoard.release();
  await oldDetail.release();
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("airline-run"))).toBe(
    original.runId,
  );
  await page
    .getByRole("button", { name: "Join replacement run", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("airline-run"))).toBe(
    replacement,
  );
  const fresh = page.waitForResponse(
    (response) =>
      response.url().includes("/station-board?") &&
      new URL(response.url()).searchParams.get("runId") === replacement,
  );
  await page.getByRole("button", { name: "Station", exact: true }).click();
  const view = await (await fresh).json();
  expect(view.runId).toBe(replacement);
  expect(
    view.rows.every(
      (row: { reference: { runId: string } }) =>
        row.reference.runId === replacement,
    ),
  ).toBe(true);
  await expect(
    page.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB102");
});

test("a destination-only emulator member reloads Station without a complete snapshot or an origin-filtered session membership", async ({
  page,
  browser,
}) => {
  await signIn(page);
  const ownerId = (await (await page.request.get("/api/v1/session")).json())
    .actorId;
  const tenant = await post(page, "/platform/tenants", {
    name: "Destination movement employee",
  });
  const workspace = await post(
    page,
    `/platform/tenants/${tenant.id}/workspaces`,
    {
      name: "Scoped emulator station",
      mode: "demo",
      airlines: ["LAB"],
      stations: ["JFK", "BOS"],
    },
  );
  const root = `/platform/workspaces/${workspace.id}`;
  await post(page, root + "/grants", {
    actorId: ownerId,
    role: "facilitator",
    airlines: ["LAB"],
    stations: ["JFK", "BOS"],
  });
  const run = await post(page, "/runs", {
    preset: "empty-lab",
    kind: "staff",
    workspaceId: workspace.id,
  });
  const ownerDesk = await post(page, `/runs/${run.runId}/workstations`, {
    mode: "lobby",
    station: "JFK",
  });
  const preview = await post(page, `/runs/${run.runId}/flights/preview`, {
    flightNumber: "711",
    departureStation: "BOS",
    arrivalStation: "JFK",
    departureLocalDate: "2026-10-04",
    departureLocalTime: "15:00",
    durationMinutes: 70,
    gate: "C4",
    layoutId: "demo-narrowbody-120",
    profile: "small",
  });
  const added = await post(page, `/runs/${run.runId}/commands`, {
    operationId: crypto.randomUUID(),
    command: "addFlight",
    workstationId: ownerDesk.workstationId,
    expected: {},
    payload: { previewId: preview.previewId },
  });
  expect(added.outcome.status).toBe("committed");
  const employeeContext = await browser.newContext(),
    employee = await employeeContext.newPage();
  const initialSession = employee.waitForResponse((response) =>
    response.url().endsWith("/api/v1/session"),
  );
  await employee.goto("/");
  const employeeId = (await (await initialSession).json()).actorId;
  await post(page, `/platform/tenants/${tenant.id}/memberships`, {
    actorId: employeeId,
    role: "member",
  });
  await post(page, root + "/grants", {
    actorId: employeeId,
    role: "airport-agent",
    airlines: ["LAB"],
    stations: ["JFK", "BOS"],
  });
  const invitation = await post(page, `/runs/${run.runId}/invitations`, {
    role: "airport-agent",
  });
  await employee.reload();
  await employee
    .getByRole("tab", { name: "Join invitation", exact: true })
    .click();
  await employee
    .getByLabel("Invitation token", { exact: true })
    .fill(invitation.token);
  const joined = employee.waitForResponse((response) =>
    response.url().endsWith("/invitations/redeem"),
  );
  await employee.getByRole("button", { name: "Join shared run" }).click();
  expect((await joined).ok()).toBe(true);
  await expect(
    employee.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
  await selectWorkspace(employee, { tenant, workspace });
  await expect(
    employee.getByRole("table", { name: "Departures", exact: true }),
  ).toContainText("LAB711");
  await employee
    .getByRole("combobox", { name: "Station", exact: true })
    .selectOption("JFK");
  await employee
    .getByRole("button", { name: "Get flights", exact: true })
    .click();
  await expect(
    employee.getByRole("table", { name: "Arrivals", exact: true }),
  ).toContainText("LAB711");
  const before = await (
    await page.request.get(`/api/v1/runs/${run.runId}/snapshot`)
  ).json();
  await post(page, root + "/grants", {
    actorId: employeeId,
    role: "airport-agent",
    airlines: ["LAB"],
    stations: ["JFK"],
    capabilities: ["flight.read"],
  });
  expect(
    (await employee.request.get(`/api/v1/runs/${run.runId}/snapshot`)).status(),
  ).toBe(403);
  expect(
    (await employee.request.get(`/api/v1/runs/${run.runId}/context`)).status(),
  ).toBe(403);
  await employee.getByRole("button", { name: "Home", exact: true }).click();
  await expect(
    employee.getByRole("heading", {
      name: "Station arrivals and departures",
      exact: true,
    }),
  ).toBeVisible();
  await expect(employee.getByRole("alert")).toContainText(
    "passenger desk access",
  );
  const limitedSession = await (
    await employee.request.get("/api/v1/session")
  ).json();
  expect(
    limitedSession.memberships.some(
      (membership: { runId: string }) => membership.runId === run.runId,
    ),
  ).toBe(false);
  await employee.reload();
  await expect(
    employee.getByRole("heading", {
      name: "A departure, from desk to gate.",
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await employee.evaluate(() => localStorage.getItem("airline-run")),
  ).toBe(run.runId);
  const first = employee.waitForResponse((response) =>
    response.url().includes(`${workspace.id}/station-board?`),
  );
  await selectWorkspace(employee, { tenant, workspace });
  const view = await (await first).json();
  expect(view).toMatchObject({
    sourceMode: "emulator",
    runId: run.runId,
    station: { code: "JFK" },
  });
  expect(
    view.rows.find(
      (row: { flight: { displayFlight: string } }) =>
        row.flight.displayFlight === "LAB711",
    ).flight.departureStation,
  ).toBe("BOS");
  await expect(
    employee.getByRole("combobox", { name: "Station", exact: true }),
  ).not.toContainText("BOS");
  await employee
    .getByRole("table", { name: "Arrivals", exact: true })
    .getByRole("button", { name: "Flight details", exact: true })
    .click();
  await expect(
    employee.getByRole("region", { name: "Station flight details" }),
  ).toContainText("BOS → JFK");
  await expect(
    employee.getByRole("button", { name: "Open Gate", exact: true }),
  ).toHaveCount(0);
  await expect(
    employee.getByRole("button", { name: "Open Lobby", exact: true }),
  ).toHaveCount(0);
  await expect(
    employee.getByRole("button", { name: "Home", exact: true }),
  ).toHaveCount(0);
  const after = await (
    await page.request.get(`/api/v1/runs/${run.runId}/snapshot`)
  ).json();
  expect(after.state.workstations).toEqual(before.state.workstations);
  await employeeContext.close();
});

test("compact movement times preserve repeated-hour offsets, zero variance and adjacent station dates", async ({
  page,
}) => {
  await start(page, false, "station-operations");
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue(
    "2026-10-04",
  );
  await page.getByRole("button", { name: "Next day", exact: true }).click();
  await expect(page.locator(".station-query")).toContainText("2026-10-05");
  await expect(
    page.getByRole("table", { name: "Arrivals", exact: true }),
  ).toContainText("LAB613");
  await page.getByRole("button", { name: "Previous day", exact: true }).click();
  await expect(page.locator(".station-query")).toContainText("2026-10-04");
  await page.getByLabel("Station date", { exact: true }).fill("2026-11-01");
  await page.getByLabel("Same-day range").check();
  await page.getByLabel("From time", { exact: true }).fill("01:00");
  await page.getByLabel("To time", { exact: true }).fill("02:00");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  for (const [id, offset] of [
    ["leg-621-20261101", "GMT-4"],
    ["leg-622-20261101", "GMT-5"],
  ]) {
    const row = page
      .getByRole("table", { name: "Departures", exact: true })
      .locator(`[data-flight-id="${id}"]`);
    await expect(row.locator("time").first()).toContainText("01:30");
    await expect(row.locator("time").first()).toContainText(offset);
    await expect(row.locator("time").first()).toHaveAttribute(
      "title",
      `2026-11-01 · 01:30 ${offset}`,
    );
    await expect(row).toContainText("No variance (0 min) · Estimated");
    await expect(row).not.toContainText("min early");
    await expect(row).not.toContainText("min late");
  }
  await page.getByLabel("Same-day range").uncheck();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByLabel("Station date", { exact: true })).toHaveValue(
    "2026-10-04",
  );
  await expect(page.locator(".station-query")).toContainText(
    "Applied: JFK · both · 2026-10-04",
  );
});

test("an applied station change keeps old result attribution while withdrawing its old flight actions", async ({
  page,
}) => {
  await start(page, false, "station-operations");
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Arrivals", exact: true }),
  ).toContainText("LAB610");
  const nextStation = await holdReturnedReply(
    page,
    "**/station-board?*station=BOS*",
  );
  await page
    .getByRole("combobox", { name: "Station", exact: true })
    .selectOption("BOS");
  await page.getByRole("button", { name: "Get flights", exact: true }).click();
  await nextStation.started;
  expect(nextStation.body().query.station).toBe("BOS");
  await expect(page.locator(".station-main .eyebrow")).toHaveText(
    "JFK · STATION OVERVIEW",
  );
  await expect(
    page
      .getByRole("table", { name: "Arrivals", exact: true })
      .locator('[data-flight-id="leg-610-20261004"]')
      .getByRole("button", { name: "Flight details" }),
  ).toBeDisabled();
  await nextStation.release();
  await expect(page.locator(".station-main .eyebrow")).toHaveText(
    "BOS · STATION OVERVIEW",
  );
  await page
    .getByRole("table", { name: "Departures", exact: true })
    .locator('[data-flight-id="leg-610-20261004"]')
    .getByRole("button", { name: "Flight details" })
    .click();
  await expect(
    page.getByRole("region", { name: "Station flight details" }),
  ).toContainText("BOS → JFK");
  await expect(
    page.getByRole("button", { name: "Open Gate", exact: true }),
  ).toBeVisible();
});

async function changeReturnedContext(
  page: Page,
  target: Awaited<ReturnType<typeof connected>>,
  captured: StationBoardEnvelope,
  change: "access" | "source",
) {
  if (change === "access") {
    await post(page, target.root + "/grants", {
      actorId: target.actorId,
      role: "facilitator",
      airlines: ["LAB"],
      stations: ["JFK"],
      capabilities: [],
    });
  } else {
    const candidate = await post(page, target.root + "/connections", {
      profileId: "browser-station-next",
    });
    await post(page, `${target.root}/connections/${candidate.id}/sync`, {});
    const comparison = await (
      await page.request.get(
        `/api/v1${target.root}/connections/${candidate.id}/comparison`,
      )
    ).json();
    await post(page, `${target.root}/connections/${candidate.id}/activate`, {
      capabilities: ["flight.read"],
      replace: true,
      reviewFingerprint: comparison.reviewFingerprint,
    });
  }
  const current = await page.request.get(
    `/api/v1${target.root}/station-board?station=JFK&date=2026-10-04`,
  );
  expect(current.status()).toBe(change === "access" ? 403 : 200);
  if (change === "source") {
    const body = await current.json();
    expect(body.generation).not.toBe(captured.generation);
    expect(body.rows[0].source.namespace).toBe("station-next");
  }
}

for (const change of ["access", "source"] as const) {
  test(`returned board completion rejects current ${change} changes without another refresh`, async ({
    page,
  }) => {
    await signIn(page);
    const target = await connected(page, `Returned board ${change}`);
    await selectWorkspace(page, target);
    await expect(
      page.getByLabel("Station date", { exact: true }),
    ).toBeEnabled();
    await page.getByLabel("Station date", { exact: true }).fill("2026-10-06");
    await page
      .getByRole("button", { name: "Get flights", exact: true })
      .click();
    await expect(page.locator(".station-query")).toContainText(
      "Applied: JFK · both · 2026-10-06",
    );
    await expect(page.locator(".station-main")).not.toContainText("LAB811");
    const held = await holdReturnedReply(
      page,
      "**/station-board?*date=2026-10-04*",
    );
    await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
    await page
      .getByRole("button", { name: "Get flights", exact: true })
      .click();
    await held.started;
    expect(
      held.body().rows.some((row) => row.flight.displayFlight === "LAB811"),
    ).toBe(true);
    const boardRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(target.root + "/station-board?"))
        boardRequests.push(request.url());
    });
    await changeReturnedContext(page, target, held.body(), change);
    await held.release();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    const visible = await page.locator(".station-main").innerText();
    expect(visible).not.toContain(
      change === "access" ? "LAB811" : "station-browser",
    );
    expect(boardRequests).toEqual([]);
    await expect(page.getByRole("alert")).toContainText(
      change === "access" ? "flight.read" : "authorized view changed",
    );
    await expect(
      page.getByRole("button", { name: "Flight details", exact: true }),
    ).toHaveCount(0);
  });
}

for (const change of ["access", "source"] as const) {
  test(`returned exact detail completion rejects current ${change} changes without another refresh`, async ({
    page,
  }) => {
    await signIn(page);
    const target = await connected(page, `Returned detail ${change}`);
    await selectWorkspace(page, target);
    await expect(
      page.getByLabel("Station date", { exact: true }),
    ).toBeEnabled();
    await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
    await page
      .getByRole("button", { name: "Get flights", exact: true })
      .click();
    await expect(
      page.getByRole("table", { name: "Departures", exact: true }),
    ).toContainText("LAB811");
    const captured: StationBoardEnvelope = await (
      await page.request.get(
        `/api/v1${target.root}/station-board?station=JFK&date=2026-10-04`,
      )
    ).json();
    const held = await holdReturnedReply<StationFlightDetail>(
      page,
      "**/station-board/flights/*?*",
    );
    await page
      .getByRole("table", { name: "Departures", exact: true })
      .getByRole("button", { name: "Flight details", exact: true })
      .click();
    await held.started;
    expect(held.body().contextId).toBe(captured.contextId);
    expect(held.body().movement.reference.externalId).toBe(
      "station-client-811",
    );
    const boardRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(target.root + "/station-board?"))
        boardRequests.push(request.url());
    });
    await changeReturnedContext(page, target, captured, change);
    await held.release();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    expect(await page.locator(".station-main").innerText()).not.toContain(
      "station-client-811",
    );
    expect(boardRequests).toEqual([]);
    await expect(page.getByRole("alert")).toContainText(
      change === "access" ? "flight.read" : "authorized view changed",
    );
    await expect(
      page.getByRole("region", { name: "Station flight details" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Flight details", exact: true }),
    ).toHaveCount(0);
  });
}

test("returned workflow completion rechecks movement purpose before navigation or registration without another refresh", async ({
  page,
  browser,
}) => {
  await signIn(page);
  const ownerId = (await (await page.request.get("/api/v1/session")).json())
    .actorId;
  const tenant = await post(page, "/platform/tenants", {
    name: "Held movement workflow",
  });
  const workspace = await post(
    page,
    `/platform/tenants/${tenant.id}/workspaces`,
    {
      name: "Movement workflow emulator",
      mode: "demo",
      airlines: ["LAB"],
      stations: ["JFK"],
    },
  );
  const root = `/platform/workspaces/${workspace.id}`;
  await post(page, root + "/grants", {
    actorId: ownerId,
    role: "facilitator",
    airlines: ["LAB"],
    stations: ["JFK"],
  });
  const run = await post(page, "/runs", {
    preset: "normal",
    kind: "staff",
    workspaceId: workspace.id,
  });
  const employeeContext = await browser.newContext(),
    employee = await employeeContext.newPage();
  const initialSession = employee.waitForResponse((response) =>
    response.url().endsWith("/api/v1/session"),
  );
  await employee.goto("/");
  const employeeId = (await (await initialSession).json()).actorId;
  await post(page, `/platform/tenants/${tenant.id}/memberships`, {
    actorId: employeeId,
    role: "member",
  });
  await post(page, root + "/grants", {
    actorId: employeeId,
    role: "airport-agent",
    airlines: ["LAB"],
    stations: ["JFK"],
  });
  const invitation = await post(page, `/runs/${run.runId}/invitations`, {
    role: "airport-agent",
  });
  await employee.reload();
  await employee
    .getByRole("tab", { name: "Join invitation", exact: true })
    .click();
  await employee
    .getByLabel("Invitation token", { exact: true })
    .fill(invitation.token);
  const joined = employee.waitForResponse((response) =>
    response.url().endsWith("/invitations/redeem"),
  );
  await employee.getByRole("button", { name: "Join shared run" }).click();
  expect((await joined).ok()).toBe(true);
  await expect(
    employee.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
  await selectWorkspace(employee, { tenant, workspace });
  await employee
    .getByRole("table", { name: "Departures", exact: true })
    .locator('[data-flight-id="leg-102-20261004"]')
    .getByRole("button", { name: "Flight details" })
    .click();
  await expect(
    employee.getByRole("button", { name: "Open Gate", exact: true }),
  ).toBeVisible();
  const before = await (
    await page.request.get(`/api/v1/runs/${run.runId}/snapshot`)
  ).json();
  const held = await holdReturnedReply<StationFlightDetail>(
    employee,
    "**/station-board/flights/*?*",
  );
  await employee
    .getByRole("button", { name: "Open Gate", exact: true })
    .click();
  await held.started;
  expect(held.body().movement.workflows.gate).toBe(true);
  const registrations: string[] = [],
    boardRequests: string[] = [];
  employee.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith(`/runs/${run.runId}/workstations`)
    )
      registrations.push(request.url());
    if (request.url().includes(root + "/station-board?"))
      boardRequests.push(request.url());
  });
  await post(page, root + "/grants", {
    actorId: employeeId,
    role: "airport-agent",
    airlines: ["LAB"],
    stations: ["JFK"],
    capabilities: ["flight.read"],
  });
  const current = await employee.request.get(
    `/api/v1${root}/station-board?runId=${run.runId}&station=JFK&date=2026-10-04`,
  );
  expect(current.status()).toBe(200);
  const currentBoard: StationBoardEnvelope = await current.json();
  expect(currentBoard.contextId).not.toBe(
    held.body().movement.reference.contextId,
  );
  expect(
    currentBoard.rows.every(
      (row) => !row.workflows.gate && !row.workflows.lobby,
    ),
  ).toBe(true);
  expect(
    (
      await employee.request.get(
        `/api/v1${root}/station-board/context?runId=${run.runId}&station=JFK&contextId=${currentBoard.contextId}`,
      )
    ).status(),
  ).toBe(200);
  await held.release();
  await employee.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  expect(registrations).toEqual([]);
  expect(boardRequests).toEqual([]);
  await expect(
    employee.getByRole("heading", {
      name: "Station arrivals and departures",
      exact: true,
    }),
  ).toBeVisible();
  await expect(employee.getByRole("alert")).toContainText(
    "authorized view changed",
  );
  await expect(
    employee.getByRole("region", { name: "Station flight details" }),
  ).toHaveCount(0);
  const after = await (
    await page.request.get(`/api/v1/runs/${run.runId}/snapshot`)
  ).json();
  expect(after.state.workstations).toEqual(before.state.workstations);
  await employeeContext.close();
});

test("returned cursor completion withdraws revoked facts without another refresh or premature completeness", async ({
  page,
}) => {
  await signIn(page);
  await seedStationFlights(page, 100);
  const target = await connected(page, "Returned cursor access");
  await selectWorkspace(page, target);
  await expect(page.getByLabel("Station date", { exact: true })).toBeEnabled();
  const held = await holdReturnedReply(page, "**/station-board?*cursor=*");
  await page.getByLabel("Station date", { exact: true }).fill("2026-10-04");
  await page.getByRole("button", { name: "Get flights" }).click();
  await held.started;
  expect(held.body().collection).toMatchObject({ complete: true, total: 101 });
  await expect(page.locator(".station-query")).toContainText(
    "Collection incomplete: 100 of 101 records",
  );
  const boardRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(target.root + "/station-board?"))
      boardRequests.push(request.url());
  });
  await changeReturnedContext(page, target, held.body(), "access");
  await held.release();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  expect(boardRequests).toEqual([]);
  await expect(page.getByRole("alert")).toContainText("flight.read");
  await expect(
    page.getByRole("button", { name: "Flight details", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".station-main")).not.toContainText("LAB811");
  await expect(page.locator(".station-main")).not.toContainText(
    "Collection complete",
  );
});
