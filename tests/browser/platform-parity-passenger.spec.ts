import { test, expect } from "@playwright/test";
import { nativeHomeFixture, openHomeRun, chooseOwned, currentNativeRun } from "./support/product-home";

test("P22-07 Native seat keyboard focus stays clear of fixed context and its assignment remains reachable in short mobile viewports", async ({ page }, info) => {
  info.annotations.push({ type: "baseline-story", description: "browser:ux-updates.spec.ts:52:single" });
  await info.attach("prepared-build-receipt", { path: process.env.OPS_E2E_BUILD_RECEIPT!, contentType: "application/json" });
  const fixture = await nativeHomeFixture(page); await openHomeRun(page, fixture);
  await page.getByRole("button", { name: "Open PNR LAB100", exact: true }).click();
  await page.getByRole("button", { name: "Open Passenger Desk", exact: true }).click();
  await page.getByRole("tab", { name: "Seats", exact: true }).click();
  await chooseOwned(page, "Seat traveller", "Noah Rios");
  const map = page.getByRole("region", { name: "Seat map", exact: true });
  const seat = map.getByRole("button", { name: "Seat 20B, free", exact: true });
  const measurements = [];
  for (const [width, height] of [[390, 844], [320, 700], [320, 560]]) {
    await page.setViewportSize({ width: width!, height: height! });
    await map.evaluate(element => { element.scrollTop = 0; });
    await page.getByRole("tab", { name: "Seats", exact: true }).focus(); await seat.focus();
    await expect(seat).toBeFocused();
    const position = await seat.evaluate(element => {
      const bounds = element.getBoundingClientRect(), covering = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
      return { visible: element.contains(covering), top: bounds.top, bottom: bounds.bottom, viewport: { width: innerWidth, height: innerHeight } };
    });
    expect(position.visible).toBe(true); expect(position.top).toBeGreaterThanOrEqual(0); expect(position.bottom).toBeLessThanOrEqual(height!);
    await seat.press("Enter");
    const assign = map.getByRole("button", { name: "Assign 20B", exact: true });
    await expect(assign).toBeInViewport();
    const bounds = await assign.boundingBox(); expect(bounds).not.toBeNull(); expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height!);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    measurements.push({ width, height, position, assignment: bounds });
    await page.screenshot({ path: info.outputPath(`native-seat-focus-${width}x${height}.png`), fullPage: true });
  }
  await page.getByRole("button", { name: "Assign 20B", exact: true }).focus(); await page.keyboard.press("Enter");
  await expect.poll(async () => (await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === "pax-002-leg-102")!.seat).toBe("20B");
  expect((await currentNativeRun(page, fixture.run.runId)).state.passengerLegs.find(row => row.id === "pax-001-leg-102")!.seat).toBeNull();
  await info.attach("native-seat-focus-public-results", { body: JSON.stringify({ measurements, selectedPassengerLegId: "pax-002-leg-102", assignedSeat: "20B", siblingSeat: null }), contentType: "application/json" });
});
