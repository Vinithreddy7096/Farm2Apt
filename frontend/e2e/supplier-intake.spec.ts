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
    await expect(farmer.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
    await farmer.getByRole("link", { name: "Add produce" }).first().click();
    await farmer.getByLabel("Or type a crop").fill(product);
    await farmer.getByLabel("Quantity", { exact: true }).fill("25");
    await farmer.getByLabel("Unit", { exact: true }).selectOption("kg");
    await farmer.getByLabel("Price per kg (₹)").fill("45.50");
    await farmer.getByLabel("Harvest date").fill("2026-12-08");
    await farmer.getByLabel("Last harvest day").fill("2026-12-10");
    await farmer.getByRole("button", { name: "Review submission" }).click();
    await expect(farmer.getByText("₹1,137.50")).toBeVisible();
    await farmer.route("**/api/v1/supplier/offers/", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      await route.abort();
    }, { times: 1 });
    await farmer.getByRole("button", { name: "Submit to Farm2Apartment" }).click();
    await expect(farmer.getByRole("alert")).toContainText("Try again");
    await farmer.getByRole("button", { name: "Submit to Farm2Apartment" }).click();
    await expect(farmer.getByRole("heading", { name: "Supply submitted!" })).toBeVisible();
    await farmer.getByRole("link", { name: "Back to my produce" }).click();
    const offer = farmer.getByRole("region", { name: product, exact: true });
    await expect(offer.getByText("With procurement", { exact: true })).toBeVisible();

    await offer.getByRole("link", { name: "Edit" }).click();
    await farmer.getByLabel("Quantity (kg)").fill("27");
    await farmer.getByRole("button", { name: "Save changes" }).click();
    await expect(farmer.getByText(/Supply updated for/)).toBeVisible();
    await farmer.getByRole("link", { name: "My produce" }).first().click();

    await staff.reload();
    await staff.getByLabel("Offer status").selectOption("submitted");
    const row = staff.getByRole("article", { name: product, exact: true });
    await row.getByRole("button", { name: "View offer" }).click();
    await row.getByLabel("Review reason").fill("Ready for Week 3 review");
    await row.getByRole("button", { name: "Mark reviewed" }).click();
    await expect(staff.getByText("Offer reviewed.")).toBeVisible();
    await farmer.reload();
    await expect(offer.getByText("Reviewed · ready for a PO", { exact: true })).toBeVisible();

    await signIn(other, "farmer2");
    // farmer2 is an unapproved fixture, so it lands on onboarding.
    await expect(other.getByRole("heading", { level: 1, name: /^(Become a Farm2Apartment partner|Verification in progress|Dashboard)$/ })).toBeVisible();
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
    await expect(resident.getByRole("complementary", { name: "Farmer navigation" })).toHaveCount(0);
    await expect(resident.getByRole("heading", { name: "Supplier approvals" })).toHaveCount(0);
    expect(privateRequests).toEqual([]);
    for (const path of ["/api/v1/supplier/profile/", "/api/v1/staff/supply-offers/"]) {
      expect((await resident.request.get(path)).status()).toBe(403);
    }

    await profile.getByRole("button", { name: "Suspend" }).click();
    await profile.getByLabel("Suspension reason").fill("Synthetic pause");
    await profile.getByRole("button", { name: "Confirm suspension" }).click();
    await expect(profile.getByText("Suspended", { exact: true })).toBeVisible();
    await farmer.goto("/workspaces/farmer");
    await expect(farmer.getByText("Your supplier account is paused")).toBeVisible();
    await expect(farmer.getByRole("link", { name: "Add produce" })).toHaveCount(0);
    await farmer.goto("/workspaces/farmer/produce");
    await expect(offer.getByText("Reviewed · ready for a PO", { exact: true })).toBeVisible();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
