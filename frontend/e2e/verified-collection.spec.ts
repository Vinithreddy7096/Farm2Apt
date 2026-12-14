import { expect, test, type Page } from "@playwright/test";

const orderId = Number(process.env.COLLECTION_ORDER_ID);
const password = process.env.SEED_PASSWORD;

async function signIn(page: Page, role: string, username = role) {
  await page.goto("/?sign-in");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.goto(`/workspaces/${role}`);
}

test.use({ trace: "off", viewport: { width: 320, height: 720 } });

test("resident and coordinator complete pickup after the driver's confirmed drop-off", async ({ browser, baseURL }) => {
  test.skip(!orderId || !password || !baseURL || !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname),
    "Requires an isolated local database and a dispatched lobby order.");
  const contexts = await Promise.all([1, 2, 3].map(() => browser.newContext({
    baseURL, viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true,
  })));
  try {
    const [resident, driver, coordinator] = await Promise.all(contexts.map((context) => context.newPage()));
    await Promise.all([
      signIn(resident, "resident"), signIn(driver, "driver", "driver-assigned"),
      signIn(coordinator, "coordinator", "fulfillment-coordinator"),
    ]);
    await expect(coordinator.getByText("Awaiting driver drop-off")).toBeVisible();
    await expect(coordinator.getByRole("button", { name: "Verify collection" })).toHaveCount(0);
    await resident.getByRole("button", { name: `View order ${orderId}` }).click();
    await resident.getByRole("button", { name: "Show collection code" }).click();
    const pin = await resident.getByLabel(/^Pickup PIN /).textContent();
    expect(pin).toMatch(/^\d{6}$/);
    await expect(resident.getByRole("img", { name: `Collection QR code for order ${orderId}` })).toBeVisible();
    // The driver hands the apartment's bags to the coordinator, who shows a one-time handover code.
    await driver.getByRole("link", { name: /Community drop/ }).click();
    await driver.getByRole("button", { name: "Arrived at gate" }).click();
    await coordinator.getByRole("button", { name: "Refresh" }).first().click();
    await coordinator.getByRole("button", { name: "Show handover code" }).click();
    const code = (await coordinator.locator(".handover-code strong").textContent())!.trim();
    for (const [index, digit] of [...code].entries()) await driver.getByLabel(`Digit ${index + 1}`).fill(digit);
    await driver.getByRole("button", { name: "Complete coordinator handover" }).click();
    await expect(driver.getByText(/is now with the coordinator/)).toBeVisible();
    await coordinator.getByRole("button", { name: "Refresh stops" }).click();
    await coordinator.getByLabel("Resident’s six-digit collection PIN").fill(pin!);
    await coordinator.getByRole("button", { name: "Verify collection" }).click();
    await expect(coordinator.getByText("Handoff complete")).toBeVisible();
    await expect(resident.getByRole("region", { name: "Collection code" })).toHaveCount(0, { timeout: 10_000 });
    const response = await resident.request.get(`/api/v1/orders/${orderId}/`);
    expect(response.ok()).toBeTruthy();
    const delivered = await response.json();
    expect(delivered.tracking.state).toBe("delivered");
    expect(delivered.collection_available).toBeUndefined();
    expect(delivered.pickup_pin).toBeUndefined();
    expect(await coordinator.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
