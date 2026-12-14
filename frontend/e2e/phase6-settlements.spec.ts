import { expect, test } from "@playwright/test";

test("Finance records a payout reference and a farmer sees it in private history", async ({ page }) => {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.context().addCookies([{ name: "csrftoken", value: "phase6-test-token", url: origin }]);
  let role = "finance";
  let status = "draft";
  let reference: string | null = null;
  const settlement = () => ({
    id: 1, order_id: 2, product: "Tomatoes", unit: "kg", status, total_paise: 14400,
    payout_reference: reference, lines: [], adjustments: [],
  });
  await page.route("**/api/v1/**", (route) => {
    const resource = new URL(route.request().url()).pathname;
    switch (resource) {
      case "/api/v1/me/":
        return route.fulfill({ json: { id: 1, roles: [role], scopes: { apartment_ids: [], supplier_ids: [1] } } });
      case "/api/v1/auth/csrf/":
        return route.fulfill({ status: 204 });
      case "/api/v1/staff/settlements/":
        return route.fulfill({ json: { pending_orders: [], settlements: [settlement()] } });
      case "/api/v1/staff/settlements/1/approve/":
        status = "approved";
        return route.fulfill({ json: settlement() });
      case "/api/v1/staff/settlements/1/payout/":
        reference = route.request().postDataJSON().reference;
        status = "paid";
        return route.fulfill({ json: settlement() });
      case "/api/v1/staff/pilot-report/":
        return route.fulfill({ json: { cycles: [] } });
      case "/api/v1/supplier/settlements/":
        return route.fulfill({ json: [settlement()] });
      case "/api/v1/supplier/application/":
        return route.fulfill({ json: {
          supplier_id: 1, status: "approved", editable: false, submitted_at: null, review_reason: "", missing: [],
          hub: { name: "", configured: false, radius_km: 50 }, supplier_type: "individual", full_name: "Sample Grower",
          mobile: "9000000001", village: "Sample Village", district: "Ranga Reddy", pin_code: "501503", fpo_name: "",
          language: "en", notify_new_orders: true, notify_pickup: true, notify_settlements: true, notify_voice_calls: false,
        } });
      case "/api/v1/supplier/purchase-orders/":
      case "/api/v1/supplier/offers/":
      case "/api/v1/supplier/payout-accounts/":
      case "/api/v1/supplier/farms/":
        return route.fulfill({ json: [] });
      default:
        return route.fulfill({ status: 404 });
    }
  });

  await page.goto("/workspaces/finance");
  await page.getByRole("button", { name: "Approve settlement" }).click();
  await page.getByLabel("External payout reference").fill("SIM-REHEARSAL-1");
  await page.getByRole("button", { name: "Record payout reference" }).click();
  await expect(page.getByText("Payout reference SIM-REHEARSAL-1")).toBeVisible();

  role = "farmer";
  await page.goto("/workspaces/farmer/payments/settlements#completed");
  await expect(page.getByRole("heading", { name: "Settlements", level: 1 })).toBeVisible();
  await expect(page.getByText("Payout reference SIM-REHEARSAL-1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve settlement" })).toHaveCount(0);
});
