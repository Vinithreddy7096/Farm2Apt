import { expect, test } from "@playwright/test";

const period = {
  starts_at: "2026-12-08T11:00:00Z", ends_at: "2026-12-08T12:00:00Z", cutoff_at: "2026-12-08T09:00:00Z",
};
const first = { id: 1, label: "Cycle one", kind: "synthetic", apartment: { id: 1, name: "Synthetic Orchard" }, period };
const second = { id: 2, label: "Cycle two", kind: "synthetic", apartment: { id: 2, name: "Synthetic Riverside" }, period };
const rate = { numerator: 0, denominator: 1, value: 0, definition: "Sample rate" };

test("Finance filters by apartment and reads reconciled revenue and allocated costs", async ({ page }) => {
  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/me/") {
      return route.fulfill({ json: { id: 1, roles: ["finance"], scopes: { apartment_ids: [], supplier_ids: [] } } });
    }
    if (url.pathname === "/api/v1/staff/settlements/") {
      return route.fulfill({ json: { pending_orders: [], settlements: [] } });
    }
    if (url.pathname !== "/api/v1/staff/pilot-report/") return route.fulfill({ status: 404 });
    if (!url.searchParams.has("cycle_id")) return route.fulfill({ json: { cycles: [first, second] } });
    const successful = url.searchParams.get("cycle_id") === "1";
    expect(url.searchParams.get("apartment_id")).toBe(successful ? "1" : "2");
    expect(url.searchParams.get("kind")).toBe("synthetic");
    return route.fulfill({ json: {
      ...(successful ? first : second), orders: 1, completed_handoffs: successful ? 1 : 0,
      failed_handoffs: successful ? 0 : 1, shortage_packs: 0,
      complaints: 0, captured_before_cutoff: 1, fill: [], on_time: rate, wastage: [], cancellations: rate,
      contribution: {
        captured_paise: 18500, successful_refunds_paise: successful ? 0 : 18500, net_revenue_paise: successful ? 18500 : 0,
        costs_paise: { procurement: successful ? 18000 : null, packing: 100, payment: 50, delivery: 250 },
        provisional: !successful, missing: successful ? [] : ["procurement"],
        per_completed_order_paise: successful ? 100 : null,
      },
      reconciliation: {
        expected_paise: 18000, booked_paise: 18000, unpaid_paise: 18000, variance_paise: 0,
        unlinked_receipt_ids: [], shared_receipt_ids: successful ? [] : [7], shared_settlements: 0,
        unmatched_captures: 0, unmatched_refunds: 0,
      },
    } });
  });

  await page.goto("/workspaces/finance");
  await page.getByLabel("Pilot cycle").selectOption("1");
  await expect(page.getByText(/Contribution per completed order.*1\.00/)).toBeVisible();
  await page.getByLabel("Filter apartment").selectOption("2");
  await expect(page.getByRole("option", { name: /Cycle one/ })).toHaveCount(0);
  await page.getByLabel("Pilot cycle").selectOption("2");
  await expect(page.getByText("Contribution per completed order unavailable")).toBeVisible();
  await page.getByText("Revenue and cost breakdown", { exact: true }).click();
  await expect(page.getByText("Successful refunds", { exact: true })).toBeVisible();
  await expect(page.getByText("Delivery cost", { exact: true })).toBeVisible();
  await expect(page.getByText("Shared receipts need allocation: 7")).toBeVisible();
});
