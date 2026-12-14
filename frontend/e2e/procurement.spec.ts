import { randomUUID } from "node:crypto";
import { devices, expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, username: string) {
  await page.goto("/?sign-in");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

async function post(page: Page, path: string, data: object) {
  await page.request.get("/api/v1/auth/csrf/");
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === "csrftoken");
  return page.request.post(path, { data, headers: { "X-CSRFToken": csrf!.value } });
}

for (const layout of ["mobile", "desktop"] as const) {
  test(`procurement issues and warehouse splits a receipt on ${layout}`, async ({ browser, baseURL }) => {
    test.skip(!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname), "Requires local pilot fixtures.");
    test.setTimeout(60_000);
    const contextOptions = layout === "mobile" ? devices["Pixel 7"] : { viewport: { width: 1280, height: 900 } };
    const contexts = await Promise.all(["procurement", "warehouse", "farmer-approved", "resident"].map(async (username) => {
      const context = await browser.newContext({ ...contextOptions, baseURL });
      const page = await context.newPage();
      await signIn(page, username);
      return context;
    }));
    const [buyer, warehouse, farmer, resident] = contexts.map((context) => context.pages()[0]);
    try {
      const product = `Tomatoes ${randomUUID().slice(0, 8)}`;
      const offer = await post(farmer, "/api/v1/supplier/offers/", {
        submission_key: randomUUID(), product, quantity: "11", unit: "kg", expected_price_paise: 4500,
        harvest_start: "2026-12-08", harvest_end: "2026-12-10",
      });
      expect(offer.status()).toBe(201);
      const { id } = await offer.json();
      const review = await post(buyer, `/api/v1/staff/supply-offers/${id}/review/`, { state: "reviewed", reason: "Pilot" });
      expect(review.status()).toBe(200);
      await buyer.reload();
      await buyer.getByRole("button", { name: "Purchase orders", exact: true }).click();
      const planning = buyer.getByRole("region", { name: "Purchase orders" });
      await expect(planning.getByRole("heading", { name: "Purchase orders", exact: true })).toBeVisible();
      await planning.getByRole("button", { name: `Draft order for ${product}` }).click();
      await planning.getByLabel("Negotiated quantity").fill("10");
      await planning.getByLabel("Change reason").fill("Confirmed hub capacity");
      await planning.getByRole("button", { name: "Create draft" }).click();
      await expect(planning.getByText("Draft created.")).toBeVisible();
      await planning.getByRole("button", { name: "Issue order", exact: true }).click();
      await planning.getByRole("button", { name: "Confirm issue" }).click();
      await expect(planning.getByText("Order issued.")).toBeVisible();
      await expect(planning.getByText("Confirmed hub capacity", { exact: false })).toBeVisible();

      await warehouse.reload();
      await warehouse.getByRole("button", { name: `Receive ${product}` }).click();
      await warehouse.getByLabel("Accepted quantity").fill("4");
      await warehouse.getByLabel("Rejected quantity").fill("1");
      await warehouse.getByLabel("Quarantined quantity").fill("1");
      await warehouse.getByLabel("Rejection reason").fill("Bruised");
      await warehouse.getByLabel("Quarantine reason").fill("Check again");
      await warehouse.getByRole("button", { name: "Review receipt" }).click();
      await warehouse.getByRole("button", { name: "Confirm receipt" }).click();
      await expect(warehouse.getByText(/Receipt posted\. Lot LOT-/)).toBeVisible();
      await expect(warehouse.getByText("4.000 kg remaining", { exact: true })).toBeVisible();
      await expect(warehouse.getByText("4.000 kg available", { exact: true })).toBeVisible();
      await expect(warehouse.getByText("1.000 kg held", { exact: true })).toBeVisible();
      for (const page of [farmer, resident]) {
        await expect(page.getByRole("heading", { name: "Purchase orders" })).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "Warehouse receipts" })).toHaveCount(0);
        expect((await page.request.get("/api/v1/staff/purchase-orders/")).status()).toBe(403);
      }

      if (layout === "desktop") {
        const financeContext = await browser.newContext({ ...contextOptions, baseURL });
        try {
          const finance = await financeContext.newPage();
          await signIn(finance, "finance");
          await finance.getByRole("button", { name: new RegExp("Import accepted receipts.*" + product) }).click();
          const settlement = finance.getByRole("article").filter({ has: finance.getByRole("heading", { name: new RegExp(product) }) });
          await expect(settlement).toContainText("180.00");
          await settlement.getByRole("button", { name: "Approve settlement" }).click();
          const payout = "SIM-" + randomUUID();
          await settlement.getByLabel("External payout reference").fill(payout);
          await settlement.getByRole("button", { name: "Record payout reference" }).click();
          await expect(settlement.getByText("Payout reference " + payout)).toBeVisible();
          await farmer.goto("/workspaces/farmer/payments/settlements#completed");
          await expect(farmer.getByText("Payout reference " + payout)).toBeVisible();
          expect((await resident.request.get("/api/v1/supplier/settlements/")).status()).toBe(403);
        } finally {
          await financeContext.close();
        }
      }
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  });
}
