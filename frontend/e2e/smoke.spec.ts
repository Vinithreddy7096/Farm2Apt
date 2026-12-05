import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page) {
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("Set SEED_PASSWORD to match the synthetic database fixture.");
  await page.goto("/");
  await page.getByLabel("Username").fill(process.env.SEED_FARMER_USERNAME ?? "farmer");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("anonymous visitor sees sign-in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("farmer signs in to supplier shell", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Supplier workspace" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Supplier approvals" })).toHaveCount(0);
  const response = await page.request.get("/api/v1/me/");
  expect(response.ok()).toBeTruthy();
  expect(await response.json()).toMatchObject({
    roles: ["farmer"],
    scopes: { apartment_ids: [], supplier_ids: [expect.any(Number)] },
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Supplier workspace" })).toBeVisible();
});

test("wrong credentials leave the visitor signed out", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Username").fill("missing-pilot-account");
  await page.getByLabel("Password").fill("incorrect-pilot-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid username or password.");
  expect((await page.request.get("/api/v1/me/")).status()).toBe(403);
});

test("logout returns to sign-in", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});
