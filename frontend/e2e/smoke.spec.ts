import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page) {
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("Set SEED_PASSWORD to match the synthetic database fixture.");
  await page.goto("/?sign-in");
  await page.getByLabel("Username").fill(process.env.SEED_FARMER_USERNAME ?? "farmer");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("public landing page works without the session API", async ({ page }) => {
  await page.route("**/api/v1/me/", (route) => route.fulfill({ status: 503 }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Farm fresh. Community powered." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "From nearby farms to your apartment" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
  await page.getByRole("button", { name: "Toggle menu" }).click();
  await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "How It Works" }).click();
  await expect(page).toHaveURL(/\/how-it-works$/);
  await expect(page.getByRole("heading", {
    name: "One unified supply chain from 50 km farms to your apartment gate.",
  })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Scheduled community delivery" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Join your community" }).last()).toHaveAttribute("href", "/join-community");
  // Every public page shares the same navigation and footer.
  await page.getByRole("button", { name: "Toggle menu" }).click();
  await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link")).toHaveText(
    ["How It Works", "For Apartments", "For Farmers", "Pricing", "Contact"],
  );
  for (const group of ["Platform", "Partners", "Support & Legal"]) {
    await expect(page.getByRole("contentinfo").getByRole("navigation", { name: group })).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
});

test("anonymous visitor can reach sign-in from the landing page", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: /Procurement|Apartment Operations/i })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Login" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Resident Workspace", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page.getByRole("heading", { name: "Farm fresh. Community powered." })).toBeVisible();
});

const farmerHome = /^(Dashboard|Become a Farm2Apartment partner|Verification in progress|Verification needs attention)$/;

test("farmer signs in to supplier shell", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: farmerHome })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Supplier approvals" })).toHaveCount(0);
  const response = await page.request.get("/api/v1/me/");
  expect(response.ok()).toBeTruthy();
  expect(await response.json()).toMatchObject({
    roles: ["farmer"],
    scopes: { apartment_ids: [], supplier_ids: [expect.any(Number)] },
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Farm fresh. Community powered." })).toBeVisible();
  await page.goto("/workspaces/farmer");
  await expect(page.getByRole("heading", { level: 1, name: farmerHome })).toBeVisible();
});

test("wrong credentials leave the visitor signed out", async ({ page }) => {
  await page.goto("/?sign-in");
  await page.getByLabel("Username").fill("missing-pilot-account");
  await page.getByLabel("Password").fill("incorrect-pilot-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid username or password.");
  expect((await page.request.get("/api/v1/me/")).status()).toBe(403);
});

test("logout returns to sign-in", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Supplier Workspace", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in to Supplier Workspace", exact: true })).toBeVisible();
});

test("public pages fit a 320px phone without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  for (const path of ["/", "/how-it-works", "/about", "/register-apartment", "/join-community", "/check-availability"]) {
    await page.goto(path);
    await expect(page.getByRole("banner").getByRole("link", { name: "Farm2Apartment" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
  }
});
