import { test, expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { nativeHomeFixture } from "./support/product-home.js";
import { serveCatalog } from "./support/catalog-server.js";

// Agent view: Developer mode off and no desk chosen. Other platform stories start in Developer mode.
test.use({ trace: "on", storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 800 } });

const developerDetail = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}|Original |revision|lobby-pass-1|lobby-tag-1|gate-reader-1|visitor-agent|Operating context|simulation/i;

async function startVisitorDemo(page: Page) {
  const named = await nativeHomeFixture(page), configuration = JSON.parse(await readFile(named.configurationPath, "utf8"));
  await writeFile(named.configurationPath, JSON.stringify({ ...configuration, home: { enabled: true }, passengerDesk: { enabled: true }, gate: { enabled: true }, lab: { enabled: true }, stationBoard: { enabled: true } }));
  await page.goto("/app/demo");
  await page.getByRole("button", { name: "Start private demo", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Choose your desk", level: 1, exact: true })).toBeVisible();
}
const main = (page: Page) => page.getByRole("main", { name: "Workspace content", exact: true });

test("AV-01 a lobby agent lands on search, checks in a party without a failed attempt and sees no developer detail", async ({ page }) => {
  await startVisitorDemo(page);
  const navigation = page.getByRole("navigation");
  for (const hidden of ["Overview", "Lab", "Home"]) await expect(navigation.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Original operations", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh access", exact: true })).toHaveCount(0);
  await expect(page.getByText("Synthetic demo", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Lobby/ }).click();
  await expect(page.getByRole("heading", { name: "Find a passenger", level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true })).toBeFocused();
  await expect(main(page)).not.toContainText(developerDetail);
  // A screen has one search field. On the landing it is the desk search, and results open in the current desk.
  const header = page.getByRole("search", { name: "Find flight, passenger or PNR", exact: true });
  await expect(header).toHaveCount(0);
  const find = page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true });
  await find.fill("Rios"); await find.press("Enter");
  await expect(page.getByRole("heading", { name: "Reservation results", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Flight results", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Open PNR D8RS5C", exact: true }).click();
  // A reservation opens in Lobby directly with its party selected.
  await expect(page.getByRole("heading", { name: "Lobby", level: 1, exact: true })).toBeAttached();
  await expect(page).toHaveURL(/\/passenger-desk\/reservations\/pnr-001\/overview\?runId=/);
  // On a record the top bar holds the one search field. The band names the record and the station time.
  await expect(header.getByRole("searchbox")).toBeVisible();
  const band = page.getByRole("region", { name: "Flight and reservation context", exact: true });
  await expect(band).toContainText("D8RS5C"); await expect(band).toContainText("0 of 2 checked in");
  await expect(page.getByRole("group", { name: "Desk context", exact: true })).toContainText("Lobby desk"); await expect(page.getByRole("group", { name: "Desk context", exact: true })).toContainText("Paused");
  for (const name of ["Maya Rios", "Noah Rios"]) await expect(page.getByRole("checkbox", { name: `Select ${name}`, exact: true })).toBeChecked();
  // Check-in is not offered before its prerequisite.
  await expect(page.getByRole("button", { name: "Check in", exact: true })).toBeDisabled();
  const blocked = page.getByRole("list", { name: "Not ready for check-in", exact: true });
  await expect(blocked.getByRole("listitem")).toHaveCount(2);
  await expect(blocked).toContainText("Needs seat");
  await blocked.getByRole("listitem").filter({ hasText: "Maya Rios" }).getByRole("button", { name: "Choose seat", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Choose a seat for Maya Rios", exact: true })).toBeVisible();
  const firstFree = page.getByRole("button", { name: /^Seat \d+[A-F], free$/ }).first();
  await expect(firstFree).toBeInViewport();
  await firstFree.click();
  await page.getByRole("button", { name: /^Assign \d+[A-F]$/ }).click();
  await expect(page.getByRole("status", { name: "Seat assignment for Maya Rios", exact: true })).toContainText(/Seat \d+[A-F] assigned\./);
  await page.getByRole("combobox", { name: "Seat passenger", exact: true }).click();
  await page.getByRole("option", { name: "Noah Rios", exact: true }).click();
  await page.getByRole("button", { name: /^Seat \d+[A-F], free$/ }).first().click();
  await page.getByRole("button", { name: /^Assign \d+[A-F]$/ }).click();
  await expect(page.getByRole("status", { name: "Seat assignment for Noah Rios", exact: true })).toContainText(/assigned\./);
  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  await expect(blocked).toHaveCount(0);
  await page.getByRole("button", { name: "Check in 2 passengers", exact: true }).click();
  const results = page.getByRole("status", { name: "Party check-in results", exact: true });
  await expect(results.getByRole("group", { name: "Check-in result for Maya Rios", exact: true })).toContainText("Checked in.");
  await expect(results.getByRole("group", { name: "Check-in result for Noah Rios", exact: true })).toContainText("Checked in.");
  await expect(results).not.toContainText("Review required");
  await expect(page.getByRole("button", { name: /^Check in 0/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Print pass", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reprint pass", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "History", exact: true }).click();
  const history = page.getByRole("table", { name: "Reservation history", exact: true });
  await expect(history).toContainText("Checked in Maya Rios");
  await expect(history).toContainText(/Seat \d+[A-F] assigned to Noah Rios/);
  await expect(history).toContainText("You");
  await expect(main(page)).not.toContainText(developerDetail);
});

test("AV-02 a gate agent opens Gate from the sidebar, reads when boarding opens and gets a next step for a review hold", async ({ page }) => {
  await startVisitorDemo(page);
  await page.getByRole("button", { name: /^Gate/ }).click();
  await expect(page.getByRole("heading", { name: "Departures", level: 1, exact: true })).toBeVisible();
  // The sidebar desks always open a working screen.
  await page.getByRole("link", { name: "Lobby", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Find a passenger", level: 1, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Gate", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Departures", level: 1, exact: true })).toBeVisible();
  await expect(page.getByText(/Selected context unavailable/)).toHaveCount(0);
  await page.goto(page.url().replace(/\/home(\?.*)?$/, "/gate"));
  await expect(page.getByRole("heading", { name: "Departures", level: 1, exact: true })).toBeVisible();
  await page.getByRole("row").filter({ hasText: "LAB102" }).getByRole("button", { name: "Gate", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Gate", level: 1, exact: true })).toBeAttached();
  await expect(page.getByRole("status", { name: "Reader state", exact: true })).toHaveText("Reader standing by");
  // One reader state. The paired-reader line is a sentence, not a second status badge.
  await expect(main(page).getByText(/^Reader (Paused|Armed)/)).toHaveCount(0);
  await expect(main(page).getByText("Open the reader to scan this flight's boarding passes, or type a pass code in the field below.", { exact: true })).toBeVisible();
  // The reader is the desk's own device. It opens without Developer mode.
  await expect(main(page).getByRole("button", { name: "Open reader", exact: true })).toBeVisible();
  // The agent can compare a stated time with the station time.
  await expect(page.getByRole("group", { name: "Desk context", exact: true })).toContainText("13:15"); await expect(page.getByRole("group", { name: "Desk context", exact: true })).toContainText("Paused");
  await expect(page.getByText("Boarded / Checked in", { exact: true })).toBeVisible();
  // A time-gated step states its time. The simulator instruction is developer detail.
  await expect(main(page)).toContainText("Boarding opens at 13:30.");
  await expect(main(page)).not.toContainText("Lab controls");
  await expect(page.getByRole("button", { name: "Start boarding", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: /Load .* pass|Open emulator/ })).toHaveCount(0);
  // Twelve passengers are visible in rows of at least 36 px.
  const rows = await page.getByRole("table", { name: "Gate passengers", exact: true }).locator("tbody tr").evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(), region = node.closest("[role=region]")!.getBoundingClientRect(); return { height: box.height, visible: box.top >= region.top && box.bottom <= region.bottom + 1 }; }));
  expect(Math.min(...rows.map(row => row.height))).toBeGreaterThanOrEqual(36);
  expect(rows.filter(row => row.visible).length).toBeGreaterThanOrEqual(12);
  await page.getByRole("row").filter({ hasText: "F8SS6W" }).getByRole("button", { name: "Lina Patel", exact: true }).click();
  const details = page.getByRole("region", { name: "Selected passenger details", exact: true });
  await expect(details).toContainText("This passenger cannot board until the hold is resolved.");
  await expect(main(page)).not.toContainText(developerDetail);
  await details.getByRole("button", { name: "Open in Lobby", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Lobby", level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Selected passenger", exact: true })).toContainText("Lina Patel");
  await expect(page.getByRole("button", { name: "Resolve review hold", exact: true })).toBeVisible();
});

test("AV-03 Developer mode shows lab detail in place, grants nothing and stays a per-browser choice", async ({ page }) => {
  await startVisitorDemo(page);
  await page.getByRole("button", { name: /^Lobby/ }).click();
  const navigation = page.getByRole("navigation");
  // The Visitor has no AI task access in either mode.
  await expect(navigation.getByRole("link", { name: "AI tasks", exact: true })).toHaveCount(0);
  const admission = new URL(page.url()).pathname.replace(/^\/app\/demo\/workspaces\/([^/]+)\/.*/, "/api/v1/demo/workspaces/$1/modules/agent-work");
  expect(admission).toMatch(/^\/api\/v1\/demo\/workspaces\/[^/]+\/modules\/agent-work$/);
  const deniedBefore = await page.request.get(admission);
  // The service denies this module. A positive control proves the address is real.
  const denied = await deniedBefore.json().catch(() => null);
  expect(deniedBefore.status() === 403 || denied?.module?.status === "denied" || denied?.module?.authorized === false, `agent-work admission ${deniedBefore.status()} ${JSON.stringify(denied)}`).toBe(true);
  expect((await page.request.get(admission.replace("agent-work", "home"))).status()).toBe(200);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const mode = settings.getByRole("switch", { name: "Developer mode", exact: true });
  await expect(mode).not.toBeChecked();
  await expect(settings.getByRole("radiogroup", { name: "Theme", exact: true })).toBeVisible();
  await mode.click();
  await expect(mode).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Developer mode is on. Turn it off", exact: true })).toBeVisible();
  for (const shown of ["Overview", "Lab"]) await expect(navigation.getByRole("link", { name: shown, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Original operations", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Operating context", exact: true })).toContainText("Visitor airport agent");
  await expect(page.getByRole("combobox", { name: "Operating run", exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic demo", { exact: true })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "AI tasks", exact: true })).toHaveCount(0);
  const deniedAfter = await page.request.get(deniedBefore.url());
  expect(deniedAfter.status()).toBe(deniedBefore.status());
  expect(await deniedAfter.text()).toBe(await deniedBefore.text());
  await page.reload();
  await expect(page.getByRole("button", { name: "Developer mode is on. Turn it off", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Developer mode is on. Turn it off", exact: true }).click();
  await expect(navigation.getByRole("link", { name: "Lab", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Operating context", exact: true })).toHaveCount(0);
  await expect(page.getByText("Synthetic demo", { exact: true })).toBeVisible();
});

test("AV-04 an unconfirmed check-in is recovered in place without repeating its effect", async ({ page }) => {
  await startVisitorDemo(page);
  await page.getByRole("button", { name: /^Lobby/ }).click();
  await page.getByRole("button", { name: "Open PNR D8RS5C", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Lobby", level: 1, exact: true })).toBeVisible();
  const runId = new URL(page.url()).searchParams.get("runId")!;
  await page.getByRole("checkbox", { name: "Select Noah Rios", exact: true }).uncheck();
  await page.getByRole("list", { name: "Not ready for check-in", exact: true }).getByRole("button", { name: "Choose seat", exact: true }).click();
  await page.getByRole("button", { name: /^Seat \d+[A-F], free$/ }).first().click();
  await page.getByRole("button", { name: /^Assign \d+[A-F]$/ }).click();
  await expect(page.getByRole("status", { name: "Seat assignment for Maya Rios", exact: true })).toContainText(/assigned\./);
  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  // Count every command for the rest of the story. The service commits the first check-in
  // and the browser never receives its reply.
  const commands: { command: string; operationId: string }[] = []; let dropped = false;
  await page.route("**/commands", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const envelope = route.request().postDataJSON(); commands.push({ command: envelope.command, operationId: envelope.operationId });
    if (envelope.command === "checkIn" && !dropped) { dropped = true; await route.fetch(); await route.abort("connectionreset"); return; }
    await route.continue();
  });
  await page.getByRole("button", { name: "Check in 1 passenger", exact: true }).click();
  const result = page.getByRole("group", { name: "Check-in result for Maya Rios", exact: true });
  await expect(result).toContainText("Not confirmed. Check again before your next action.");
  await expect(result).not.toContainText("Original ");
  await expect(page.getByRole("link", { name: "Original operations", exact: true })).toHaveCount(0);
  // Another action stays blocked until the request is checked.
  await expect(page.getByRole("button", { name: "Print pass", exact: true })).toBeDisabled();
  // One message and one control on this screen.
  await expect(main(page).getByRole("button", { name: /^Check again/ })).toHaveCount(1);
  // The same request is recoverable from another task of the reservation.
  await page.getByRole("tab", { name: "Seats", exact: true }).click();
  await expect(main(page).getByText("Your last request did not confirm", { exact: true })).toHaveCount(1);
  await expect(main(page)).toContainText("Your check-in did not confirm.");
  await page.getByRole("button", { name: "Check again: last request", exact: true }).click();
  await expect(main(page).getByText("Your last request did not confirm", { exact: true })).toHaveCount(0);
  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  await expect(result).toContainText("Checked in.");
  await expect(main(page).getByRole("button", { name: /^Check again/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Print pass", exact: true })).toBeEnabled();
  // Recovery read the original. It sent no second check-in, and the service holds one effect.
  expect(commands.filter(row => row.command === "checkIn")).toHaveLength(1);
  const snapshot = await (await page.request.get(`/api/v1/demo/operations/runs/${runId}/snapshot`)).json();
  expect(snapshot.state.audit.filter((row: { command: string }) => row.command === "checkIn").map((row: { operationId: string }) => row.operationId)).toEqual([commands.find(row => row.command === "checkIn")!.operationId]);
  await expect(page.getByRole("table", { name: "Passenger list", exact: true }).getByRole("row").filter({ hasText: "Maya Rios" })).toContainText("Checked in");
});

test("AV-05 a Gate request that did not confirm is recovered in place without repeating its effect", async ({ page }) => {
  await startVisitorDemo(page);
  await page.getByRole("button", { name: /^Gate/ }).click();
  await page.getByRole("row").filter({ hasText: "LAB102" }).getByRole("button", { name: "Gate", exact: true }).click();
  const commands: string[] = []; let dropped = false;
  await page.route("**/commands", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const envelope = route.request().postDataJSON(); commands.push(envelope.command);
    if (envelope.command === "acknowledgeReadiness" && !dropped) { dropped = true; await route.fetch(); await route.abort("connectionreset"); return; }
    await route.continue();
  });
  await page.getByRole("checkbox", { name: "Gate prepared", exact: true }).click();
  await expect(main(page).getByText("Your last request did not confirm", { exact: true })).toBeVisible();
  await expect(main(page)).not.toContainText("Original ");
  await page.getByRole("button", { name: "Check again: last Gate request", exact: true }).click();
  await expect(main(page).getByText("Your last request did not confirm", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Gate prepared", exact: true })).toBeChecked();
  expect(commands.filter(command => command === "acknowledgeReadiness")).toHaveLength(1);
});

test("AV-06 AI tasks read plainly for agents and show identities only in Developer mode", async ({ page }) => {
  const catalog = await serveCatalog();
  try {
    await page.goto(`${catalog.origin}/iframe.html?viewMode=story&id=app-agent-work-task-workbench--exact-ordered-plan`);
    const workbench = page.getByRole("region", { name: "AI task workbench", exact: true });
    await expect(workbench.getByRole("button", { name: "Approve plan", exact: true })).toBeVisible();
    await expect(workbench.getByRole("button", { name: "Reject plan", exact: true })).toBeVisible();
    await expect(workbench.getByText("Task and authority identities", { exact: true })).toHaveCount(0);
    await expect(workbench).not.toContainText(/exact ordered plan|Mandate ends/i);
    await page.goto(`${catalog.origin}/iframe.html?viewMode=story&id=app-agent-work-task-workbench--exact-ordered-plan-developer-mode`);
    await expect(workbench.getByRole("button", { name: "Approve exact plan", exact: true })).toBeVisible();
    await expect(workbench.getByText("Task and authority identities", { exact: true })).toBeVisible();
    // The Gate's own presenters name the passenger and flight, never the run or leg.
    await page.goto(`${catalog.origin}/iframe.html?viewMode=story&id=app-gate-agent-work--inline-workflow`);
    await page.getByRole("button", { name: "Delegate exception", exact: true }).click();
    await page.getByRole("button", { name: "Start task", exact: true }).click();
    const panel = page.getByRole("region", { name: "AI task workbench", exact: true });
    await expect(panel).toBeVisible();
    await expect(panel).not.toContainText(/Passenger leg|Synthetic flight|Passenger revision|catalog-run/);
  } finally { await catalog.close(); }
});

test("AV-07 a held passenger is blocked up front, a party prints its passes together and Gate names the next task", async ({ page }) => {
  await startVisitorDemo(page);
  await page.getByRole("button", { name: /^Lobby/ }).click();
  const find = page.getByRole("textbox", { name: "Find a flight, PNR, or passenger", exact: true });
  await find.fill("Patel"); await find.press("Enter");
  // Each family name belongs to one party, so a surname search returns one reservation.
  await expect(page.getByRole("button", { name: /^Open PNR / })).toHaveCount(1);
  await page.getByRole("button", { name: "Open PNR F8SS6W", exact: true }).click();
  const band = page.getByRole("region", { name: "Flight and reservation context", exact: true });
  await expect(band).toContainText("F8SS6W"); await expect(band).toContainText("0 of 2 checked in"); await expect(band).toContainText("Check-in closes");
  // The review hold blocks check-in before anything is sent, and names its own way out.
  const blocked = page.getByRole("list", { name: "Not ready for check-in", exact: true });
  await expect(blocked.getByRole("listitem")).toHaveCount(1);
  await expect(blocked).toContainText("Review hold"); await expect(blocked).toContainText("Lina Patel");
  await expect(page.getByRole("button", { name: "Check in 1 passenger", exact: true })).toBeEnabled();
  await blocked.getByRole("button", { name: "Resolve hold", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Resolve review hold for Lina Patel", exact: true });
  await expect(dialog).toContainText("Hold: Demo eligibility review");
  await dialog.getByRole("textbox", { name: "Resolution reason", exact: true }).fill("Documents verified at the desk");
  await dialog.getByRole("button", { name: "Resolve hold", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(blocked).toHaveCount(0);
  await page.getByRole("button", { name: "Check in 2 passengers", exact: true }).click();
  await expect(band).toContainText("2 of 2 checked in");
  // After check-in the party prints its boarding passes in one action, with bags beside it.
  const passes = page.getByRole("group", { name: "Boarding passes for this party", exact: true });
  await passes.getByRole("button", { name: "Print 2 boarding passes", exact: true }).click();
  await expect(passes).toContainText("2 of 2 boarding passes printed.");
  await expect(passes.getByRole("button", { name: "Add bags", exact: true })).toBeVisible();
  // Activity says what happened and who did it.
  await band.getByText("Activity", { exact: true }).click();
  const activity = band.getByRole("list", { name: "Recent activity", exact: true });
  await expect(activity).toContainText("Review hold resolved for Lina Patel"); await expect(activity).toContainText("Checked in Owen Patel"); await expect(activity).toContainText("You");
  // Gate names the next task and its time gate, and lists the whole sequence.
  await page.getByRole("link", { name: "Gate", exact: true }).click();
  await page.getByRole("row").filter({ hasText: "LAB102" }).getByRole("button", { name: "Gate", exact: true }).click();
  const gate = page.getByRole("region", { name: "Gate context", exact: true });
  await expect(gate).toContainText("Prepare gate"); await expect(gate).toContainText("Boarding opens"); await expect(gate).toContainText("in 15 min");
  await expect(gate).toContainText("Acknowledge the gate, aircraft and reader. 0 of 3 done.");
  await gate.getByText(/^All tasks/).click();
  const tasks = gate.getByRole("list", { name: "Gate tasks in order", exact: true });
  await expect(tasks.getByRole("listitem")).toHaveCount(6);
  await expect(tasks.getByRole("listitem").first()).toContainText("Prepare gate"); await expect(tasks.getByRole("listitem").first()).toHaveAttribute("aria-current", "step");
  await expect(tasks.getByRole("listitem").nth(1)).toContainText("Boarding opens at 13:30.");
  await expect(tasks.getByRole("listitem").last()).toContainText("Close out flight");
  await gate.getByText(/^All tasks/).click();
  // Passengers, Not boarded and Holds are views of one list. The scan panel stays beside each.
  await expect(page.getByRole("tab", { name: "Passengers", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Not boarded", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "Not boarded", exact: true })).toBeVisible();
  const list = page.getByRole("table", { name: "Gate passengers", exact: true });
  await expect(list.getByRole("row").filter({ hasText: "Lina Patel" })).toBeVisible(); await expect(list.getByRole("row").filter({ hasText: "Maya Rios" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Scan boarding pass", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Passengers", exact: true }).click();
  await expect(list.getByRole("row").filter({ hasText: "Maya Rios" })).toBeVisible();
  // The desk's own reader opens without Developer mode.
  await expect(main(page).getByRole("button", { name: "Open reader", exact: true })).toBeVisible();
  // A desk link returns to the record last open at that desk.
  await page.getByRole("link", { name: "Lobby", exact: true }).click();
  await expect(page).toHaveURL(/\/passenger-desk\/reservations\/pnr-002\//);
  await expect(band).toContainText("F8SS6W");
  await expect(main(page)).not.toContainText(developerDetail);
});
