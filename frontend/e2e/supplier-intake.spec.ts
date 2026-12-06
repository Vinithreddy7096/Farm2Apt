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

test("procurement and farmers complete a private offer lifecycle on mobile", async ({ browser, baseURL }) => {
  test.skip(!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname), "Requires local synthetic accounts.");
  test.setTimeout(60_000);
  const contexts = await Promise.all(Array.from({ length: 4 }, () =>
    browser.newContext({ ...devices["Pixel 7"], baseURL }),
  ));
  const [staff, farmer, other, resident] = await Promise.all(contexts.map((context) => context.newPage()));
  const product = "Tomatoes " + randomUUID().slice(0, 8);
  try {
    await signIn(staff, "procurement");
    await expect(staff.getByRole("heading", { name: "Supplier approvals" })).toBeVisible();
    const profile = staff.getByRole("article", { name: "farmer", exact: true });
    await expect(profile).toBeVisible();
    if (await profile.getByText("Approved", { exact: true }).isVisible()) {
      await profile.getByRole("button", { name: "Suspend" }).click();
      await profile.getByLabel("Suspension reason").fill("Reset synthetic fixture before the test");
      await profile.getByRole("button", { name: "Confirm suspension" }).click();
      await expect(profile.getByText("Suspended", { exact: true })).toBeVisible();
    }
    await profile.getByRole("button", { name: "Approve" }).click();
    await profile.getByLabel("Approval reason").fill("Synthetic supplier readiness verified");
    await profile.getByRole("button", { name: "Confirm approval" }).click();
    await expect(profile.getByText("Approved", { exact: true })).toBeVisible();

    await signIn(farmer, "farmer");
    await expect(farmer.getByRole("heading", { name: "Submit an offer" })).toBeVisible();
    await farmer.getByLabel("Product", { exact: true }).fill(product);
    await farmer.getByLabel("Quantity", { exact: true }).fill("25");
    await farmer.getByLabel("Unit", { exact: true }).selectOption("kg");
    await farmer.getByLabel("Expected price per unit (INR)").fill("45.50");
    await farmer.getByLabel("Harvest start").fill("2026-12-08");
    await farmer.getByLabel("Harvest end").fill("2026-12-10");
    await farmer.route("**/api/v1/supplier/offers/", async (route) => {
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      await route.abort();
    }, { times: 1 });
    await farmer.getByRole("button", { name: "Submit offer" }).click();
    await expect(farmer.getByRole("alert")).toContainText("Try again");
    await expect(farmer.getByLabel("Product", { exact: true })).toHaveValue(product);
    await farmer.getByRole("button", { name: "Submit offer" }).click();
    await expect(farmer.getByText("Offer submitted.")).toBeVisible();
    const offer = farmer.getByRole("article", { name: product, exact: true });
    await expect(offer.getByText("Submitted", { exact: true })).toBeVisible();

    await offer.getByRole("button", { name: "Edit offer" }).click();
    await farmer.getByLabel("Quantity", { exact: true }).fill("27");
    await farmer.getByRole("button", { name: "Save changes" }).click();
    await expect(farmer.getByText("Offer updated.")).toBeVisible();

    await staff.reload();
    await staff.getByLabel("Offer status").selectOption("submitted");
    const row = staff.getByRole("article", { name: product, exact: true });
    await row.getByRole("button", { name: "View offer" }).click();
    await row.getByLabel("Review reason").fill("Ready for Week 3 review");
    await row.getByRole("button", { name: "Mark reviewed" }).click();
    await expect(staff.getByText("Offer reviewed.")).toBeVisible();
    await farmer.reload();
    await expect(offer.getByText("Reviewed", { exact: true })).toBeVisible();

    await signIn(other, "farmer2");
    await expect(other.getByRole("heading", { name: "My offers" })).toBeVisible();
    await expect(other.getByText(product, { exact: true })).toHaveCount(0);
    const own = await farmer.request.get("/api/v1/supplier/offers/");
    const matches = (await own.json()).filter((item: { product: string }) => item.product === product);
    expect(matches).toHaveLength(1);
    const [candidate] = matches;
    expect((await other.request.get(`/api/v1/supplier/offers/${candidate.id}/`)).status()).toBe(404);

    const privateRequests: string[] = [];
    resident.on("request", (request) => {
      if (/\/api\/v1\/(supplier|staff)\//.test(request.url())) privateRequests.push(request.url());
    });
    await signIn(resident, "resident");
    await expect(resident.getByRole("heading", { name: "Resident workspace" })).toBeVisible();
    await expect(resident.getByRole("heading", { name: "Supplier workspace" })).toHaveCount(0);
    await expect(resident.getByRole("heading", { name: "Supplier approvals" })).toHaveCount(0);
    expect(privateRequests).toEqual([]);
    for (const path of ["/api/v1/supplier/profile/", "/api/v1/staff/supply-offers/"]) {
      expect((await resident.request.get(path)).status()).toBe(403);
    }

    await profile.getByRole("button", { name: "Suspend" }).click();
    await profile.getByLabel("Suspension reason").fill("Synthetic pause");
    await profile.getByRole("button", { name: "Confirm suspension" }).click();
    await expect(profile.getByText("Suspended", { exact: true })).toBeVisible();
    await farmer.reload();
    await expect(farmer.getByText("Suspended", { exact: true })).toBeVisible();
    await expect(farmer.getByRole("button", { name: "Submit offer" })).toHaveCount(0);
    await expect(offer.getByText("Reviewed", { exact: true })).toBeVisible();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
