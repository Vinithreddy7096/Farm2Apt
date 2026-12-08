import { expect, test } from "@playwright/test";

test("Procurement can trace a failed handoff and record a support disposition", async ({ page }) => {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.context().addCookies([{ name: "csrftoken", value: "phase7-test-token", url: origin }]);
  const supportEvents: Array<{ id: number; disposition: string; reason: string }> = [];
  await page.route("**/api/v1/**", (route) => {
    switch (new URL(route.request().url()).pathname) {
      case "/api/v1/me/":
        return route.fulfill({ json: { id: 1, roles: ["procurement"], scopes: { apartment_ids: [], supplier_ids: [] } } });
      case "/api/v1/auth/csrf/":
        return route.fulfill({ status: 204 });
      case "/api/v1/staff/resident-orders/":
        return route.fulfill({ json: { orders: [{ id: 17, apartment_name: "Synthetic apartment", status: "staged",
          starts_at: "2026-12-08T11:00:00Z", ends_at: "2026-12-08T12:00:00Z", total_paise: 18500, items: [] }] } });
      case "/api/v1/staff/resident-orders/17/support/":
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON();
          expect(body).toMatchObject({ disposition: "finance", reason: "Check synthetic refund" });
          const entry = { id: 1, ...body };
          supportEvents.push(entry);
          return route.fulfill({ status: 201, json: entry });
        }
        return route.fulfill({ json: {
          order_id: 17, status: "staged", cancellation_reason: "",
          fulfillment: { state: "failed", proof: "Synthetic collection failed", audit: [] },
          lots: [{ order_line_id: 1, lot_id: 3, lot_code: "LOT-00000003", ordered: 2, packed: 1, return_state: "awaiting" }],
          payments: [{ id: 1, status: "captured", events: [], refunds: [{ id: 1, status: "pending", amount_paise: 18500 }] }],
          support_events: supportEvents,
        } });
      case "/api/v1/staff/operations-health/":
        return route.fulfill({ status: 503, json: { broker_reachable: true, alerts: ["pending_refunds"], worker_ages_seconds: {},
          checkout_paused: true, backlogs: { pending_refunds: { count: 1, oldest_age_seconds: 400 } } } });
      default:
        return route.fulfill({ status: 404 });
    }
  });

  await page.goto("/workspaces/procurement");
  await page.getByRole("button", { name: "Resident orders", exact: true }).click();
  await page.getByRole("button", { name: "Trace order #17" }).click();
  await expect(page.getByText("Synthetic collection failed")).toBeVisible();
  await expect(page.getByText("LOT-00000003", { exact: false })).toBeVisible();
  await page.getByLabel("Disposition").selectOption("finance");
  await page.getByLabel("Support reason").fill("Check synthetic refund");
  await page.getByRole("button", { name: "Record disposition" }).click();
  await expect(page.getByText("Check synthetic refund", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Operations health" }).click();
  await expect(page.getByText("Checkout paused", { exact: true })).toBeVisible();
  await expect(page.getByRole("term").filter({ hasText: "Pending refunds" })).toBeVisible();
});
