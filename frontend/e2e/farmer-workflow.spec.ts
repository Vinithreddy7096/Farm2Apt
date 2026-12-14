import { expect, test, type Page } from "@playwright/test";

const application = (overrides: Record<string, unknown> = {}) => ({
  supplier_id: 1, status: "approved", editable: false, submitted_at: "2026-12-10T05:00:00Z", review_reason: "", missing: [],
  hub: { name: "Sample hub", configured: true, radius_km: 50 }, supplier_type: "individual", full_name: "Sample Grower",
  mobile: "9000000001", village: "Sample Village", district: "Ranga Reddy", pin_code: "501503", fpo_name: "",
  language: "en", notify_new_orders: true, notify_pickup: true, notify_settlements: true, notify_voice_calls: false,
  ...overrides,
});

const order = (overrides: Record<string, unknown> = {}) => ({
  id: 7, offer_id: 3, product: "Tomatoes", unit: "kg", grade: "A", harvest_start: "2026-12-18", harvest_end: "2026-12-18",
  quantity: "450.000", price_paise: 2000, original_quantity: "450.000", original_price_paise: 2000,
  issued_at: "2026-12-14T04:00:00Z", pickup_at: "2026-12-18T00:00:00Z", supplier_response: "pending", responded_at: null,
  response_reason: "", ready_at: null, crates: null, received_quantity: "0.000", remaining_quantity: "450.000", stage: "new",
  quality: { accepted: "0", rejected: "0", held: "0", receipts: [] }, settlements: [], adjustments: [], events: [],
  ...overrides,
});

async function mockFarmer(page: Page, state: { application: ReturnType<typeof application>; orders?: ReturnType<typeof order>[] }, writes: Array<{ path: string; body: unknown }>) {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.context().addCookies([{ name: "csrftoken", value: "farmer-test-token", url: origin }]);
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/", "");
    if (request.method() !== "GET" && path !== "auth/csrf/") writes.push({ path, body: request.postDataJSON() });
    if (path === "me/") return route.fulfill({ json: { id: 1, roles: ["farmer"], scopes: { apartment_ids: [], supplier_ids: [1] } } });
    if (path === "auth/csrf/") return route.fulfill({ status: 204 });
    if (path === "supplier/application/") {
      if (request.method() === "PATCH") Object.assign(state.application, request.postDataJSON());
      return route.fulfill({ json: state.application });
    }
    if (path === "supplier/purchase-orders/") return route.fulfill({ json: state.orders ?? [] });
    const respond = /^supplier\/purchase-orders\/(\d+)\/(respond|adjustments)\/$/.exec(path);
    if (respond && state.orders) {
      const body = request.postDataJSON();
      const current = state.orders.find((entry) => entry.id === Number(respond[1]))!;
      if (respond[2] === "respond") Object.assign(current, { supplier_response: "accepted", stage: "accepted", responded_at: "2026-12-14T05:00:00Z" });
      else current.adjustments = [{ id: 1, quantity: body.quantity, price_paise: body.price_paise, reason: body.reason, note: body.note, status: "open", response: "", created_at: "2026-12-14T05:00:00Z", resolved_at: null }] as never;
      return route.fulfill({ json: current });
    }
    if (/^supplier\/(offers|settlements|farms|documents|payout-accounts|tickets)\/$/.test(path)) return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { detail: "Not mocked" } });
  });
}

test("a farmer resumes onboarding, saves details and sees what is still missing", async ({ page }) => {
  const writes: Array<{ path: string; body: unknown }> = [];
  const state = { application: application({
    status: "pending", editable: true, submitted_at: null, full_name: "", mobile: "", village: "", district: "", pin_code: "",
    missing: ["full_name", "mobile", "village", "district", "pin_code", "identity_front", "identity_back", "land_record", "bank_proof", "farm", "farm_photos", "payout_account"],
  }) };
  await mockFarmer(page, state, writes);
  await page.goto("/workspaces/farmer");
  await expect(page.getByRole("heading", { name: "Become a Farm2Apartment partner" })).toBeVisible();
  await page.getByRole("link", { name: /Continue: Personal & business details/ }).click();
  await page.getByLabel("Full name").fill("Ramesh Reddy");
  await page.getByLabel("Mobile number").fill("98490 54321");
  await expect(page.getByLabel("Mobile number")).toHaveValue("9849054321");
  await page.getByLabel("Village / mandal").fill("Kanakamamidi");
  await page.getByLabel("District").fill("Ranga Reddy");
  await page.getByLabel("PIN code").fill("501503");
  await page.getByRole("button", { name: "Save & continue" }).click();
  await expect(page.getByRole("heading", { name: "Identity verification" })).toBeVisible();
  expect(writes.at(-1)).toEqual({ path: "supplier/application/", body: {
    full_name: "Ramesh Reddy", mobile: "9849054321", village: "Kanakamamidi", district: "Ranga Reddy", pin_code: "501503", fpo_name: "",
  } });
  await expect(page).toHaveURL(/\/workspaces\/farmer\/onboarding\/identity$/);
  await expect(page.getByRole("button", { name: "Save & continue" })).toBeDisabled();
});

test("a returned application shows what procurement asked the farmer to fix", async ({ page }) => {
  await mockFarmer(page, { application: application({ status: "returned", editable: true, submitted_at: null, review_reason: "Land record photo is blurry" }) }, []);
  await page.goto("/workspaces/farmer");
  await expect(page.getByRole("heading", { name: "Verification needs attention" })).toBeVisible();
  await expect(page.getByText("Land record photo is blurry")).toBeVisible();
});

test("a farmer requests an adjustment, then accepts the purchase order", async ({ page }) => {
  const writes: Array<{ path: string; body: unknown }> = [];
  const state = { application: application(), orders: [order()] };
  await mockFarmer(page, state, writes);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/workspaces/farmer");
  await expect(page.getByRole("navigation", { name: "Farmer sections" }).last()).toBeVisible();
  await page.getByRole("link", { name: /New purchase order/ }).click();
  await expect(page.getByRole("heading", { name: "PO-0007" })).toBeVisible();
  await expect(page.getByText("₹9,000")).toBeVisible();
  await page.getByRole("link", { name: "Request adjustment" }).click();
  await page.getByRole("button", { name: "−50 kg" }).click();
  await page.getByText("Partial harvest").click();
  await page.getByLabel("Note for procurement").fill("Rain damaged one plot");
  await expect(page.getByText("₹8,000")).toBeVisible();
  await page.getByRole("button", { name: "Send adjustment request" }).click();
  await expect(page.getByText("Adjustment request sent")).toBeVisible();
  expect(writes.at(-1)).toMatchObject({ path: "supplier/purchase-orders/7/adjustments/", body: {
    quantity: "400", price_paise: 2000, reason: "partial_harvest", note: "Rain damaged one plot",
  } });
  await page.getByRole("button", { name: "Accept purchase order" }).click();
  await expect(page.getByText("Purchase order accepted.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Prepare harvest & mark ready" })).toBeVisible();
});

test("desktop uses the sidebar and phones use the bottom tab bar", async ({ page }) => {
  await mockFarmer(page, { application: application(), orders: [] }, []);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workspaces/farmer/payments");
  const side = page.getByRole("complementary", { name: "Farmer navigation" });
  await expect(side).toBeVisible();
  await expect(side.getByRole("link", { name: "Payments" })).toHaveAttribute("aria-current", "page");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(side).toBeHidden();
  const tabs = page.locator(".fm-tabbar");
  await expect(tabs).toBeVisible();
  await tabs.getByRole("link", { name: "Account" }).click();
  await expect(page).toHaveURL(/\/workspaces\/farmer\/account$/);
  await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
