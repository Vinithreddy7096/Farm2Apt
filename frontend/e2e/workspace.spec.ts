import { expect, test, type Page } from "@playwright/test";

async function mockIdentity(page: Page) {
  await page.route("**/api/v1/me/", (route) => route.fulfill({
    json: { id: 21, roles: ["driver", "finance"], scopes: { apartment_ids: [], supplier_ids: [] } },
  }));
}

test("a desktop account switches between only its assigned workspaces", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } });
  try {
    await mockIdentity(page);
    await page.goto("/?sign-in");
    await expect(page).toHaveURL(/\/workspaces\/driver$/);
    const nav = page.getByRole("navigation", { name: "Workspaces" });
    await expect(nav.getByRole("link")).toHaveCount(2);
    await expect(page.getByRole("heading", { name: "Delivery stops", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Finance and analytics" })).toHaveCount(0);
    await nav.getByRole("link", { name: "Finance and analytics" }).click();
    await expect(page).toHaveURL(/\/workspaces\/finance$/);
    await expect(page.getByRole("heading", { name: "Finance and analytics", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Delivery stops" })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Finance and analytics", level: 1 })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Delivery stops", level: 1 })).toBeVisible();
  } finally {
    await page.close();
  }
});

test("a narrow screen can switch workspaces without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await mockIdentity(page);
  await page.goto("/?sign-in");
  await page.getByRole("combobox", { name: "Workspace" }).selectOption("finance");
  await expect(page).toHaveURL(/\/workspaces\/finance$/);
  await expect(page.getByRole("heading", { name: "Finance and analytics", level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("a direct link to an unassigned workspace only shows the available workspaces", async ({ page }) => {
  await mockIdentity(page);
  await page.goto("/workspaces/procurement");
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Supplier approvals" })).toHaveCount(0);
});

test("a resident can sign in from a direct workspace link", async ({ page }) => {
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("Set SEED_PASSWORD to match the synthetic database fixture.");
  await page.goto("/workspaces/resident");
  await expect(page.getByRole("heading", { name: "Sign in to Resident Workspace", exact: true })).toBeVisible();
  await page.getByLabel("Username").fill("resident");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/workspaces\/resident$/);
  await expect(page.getByRole("heading", { name: "Resident workspace", level: 1, exact: true })).toBeVisible();
  expect((await page.request.get("/api/v1/me/")).status()).toBe(200);
  await expect(page.getByRole("navigation", { name: "Workspaces" })).toHaveCount(0);
  await page.goto("/workspaces/apartment-operator");
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Apartment operations", exact: true })).toHaveCount(0);
});

for (const { slug, username, portal, heading } of [
  { slug: "procurement", username: "procurement", portal: "Procurement", heading: "Supplier approvals" },
  { slug: "apartment-operator", username: "apartment_operator", portal: "Apartment Operations", heading: "Apartment operations" },
]) {
  test(`${portal} has a separate sign-in that rejects resident credentials`, async ({ page }) => {
    const password = process.env.SEED_PASSWORD;
    if (!password) throw new Error("Set SEED_PASSWORD to match the synthetic database fixture.");
    await page.goto("/workspaces/" + slug);
    await expect(page.getByRole("heading", { name: "Sign in to " + portal, exact: true })).toBeVisible();
    await page.getByLabel("Username").fill("resident");
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("This account does not have access to this workspace.");
    expect((await page.request.get("/api/v1/me/")).status()).toBe(403);
    await page.getByLabel("Username").fill(username);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Workspaces" })).toHaveCount(0);
  });
}
