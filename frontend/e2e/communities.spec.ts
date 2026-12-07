import { randomUUID } from "node:crypto";
import { devices, expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, username: string) {
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("Set SEED_PASSWORD for the synthetic accounts.");
  await page.goto("/?sign-in");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("apartment operator schedules a handoff visible to its assigned coordinator", async ({ browser, baseURL }) => {
  test.skip(!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname), "Requires local synthetic accounts.");
  const contexts = await Promise.all(Array.from({ length: 3 }, () =>
    browser.newContext({ ...devices["Pixel 7"], baseURL }),
  ));
  const [operator, coordinator, other] = await Promise.all(contexts.map((context) => context.newPage()));
  const apartment = "Gulmohar " + randomUUID().slice(0, 8);
  const pickupDay = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

  try {
    await signIn(operator, "apartment_operator");
    await expect(operator.getByRole("heading", { name: "Apartment operations" })).toBeVisible();
    await expect(operator.getByLabel("Apartment name")).toBeVisible();
    await operator.getByLabel("Apartment name").fill(apartment);
    await operator.getByRole("button", { name: "Add apartment" }).click();
    const workspace = operator.getByRole("region", { name: apartment });
    await expect(workspace.getByText("Pending approval", { exact: true })).toBeVisible();

    await workspace.getByLabel("Coordinator username").fill("coordinator");
    await workspace.getByRole("button", { name: "Assign coordinator" }).click();
    await expect(workspace.getByRole("listitem").filter({ hasText: "coordinator" })).toContainText("Active");

    await workspace.getByLabel("Start (India time)").fill(pickupDay + "T10:00");
    await workspace.getByLabel("End (India time)").fill(pickupDay + "T11:00");
    await workspace.getByLabel("Delivery fee (INR)").fill("25.00");
    await workspace.getByRole("button", { name: "Add window" }).click();
    await expect(workspace.getByText("₹25.00")).toBeVisible();

    await signIn(coordinator, "coordinator");
    await expect(coordinator.getByRole("heading", { name: "Collection handoff" })).toBeVisible();
    await expect(coordinator.getByRole("heading", { name: apartment })).toHaveCount(0);
    await workspace.getByRole("button", { name: "Approve for pilot" }).click();
    await expect(workspace.getByRole("button", { name: "Pause pilot access" })).toBeVisible();
    await coordinator.reload();
    const handoff = coordinator.getByRole("region", { name: apartment });
    await expect(handoff.getByText(/10:00/)).toBeVisible();
    await expect(handoff.getByText("₹25.00")).toHaveCount(0);

    await signIn(other, "coordinator2");
    await expect(other.getByRole("heading", { name: "Collection handoff" })).toBeVisible();
    await expect(other.getByRole("heading", { name: apartment })).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
