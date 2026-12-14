import { expect, test } from "@playwright/test";

const pickup = (overrides: Record<string, unknown> = {}) => ({
  order_id: 12, product: "Tomatoes", unit: "kg", quantity: "450.000", grade: "A", expected_crates: 18,
  pickup_at: "2026-12-15T00:30:00Z", ready_at: "2026-12-15T00:10:00Z", supplier_response: "accepted", status: "assigned",
  arrived_at: null, picked_up_at: null, hub_drop_off_at: null, lot_code: null, crates: null, net_weight_kg: null,
  temperature_c: null, notes: "", photos: [], received_quantity: "0.000",
  farmer: { name: "Sample Grower", mobile: "9000000001", village: "Sample Village", farm: { name: "Sample Farm", village: "Sample Village", latitude: "17.30650", longitude: "78.13620" } },
  ...overrides,
});

test("a driver collects a farm pickup and drops it at the hub", async ({ page }) => {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.context().addCookies([{ name: "csrftoken", value: "driver-test-token", url: origin }]);
  let current = pickup();
  const posts: Array<{ path: string; body: unknown }> = [];
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1/", "");
    if (path === "me/") return route.fulfill({ json: { id: 5, roles: ["driver"], scopes: { apartment_ids: [], supplier_ids: [] } } });
    if (path === "auth/csrf/") return route.fulfill({ status: 204 });
    if (path === "driver/tasks/") {
      return route.fulfill({ json: {
        driver: { name: "Sample Driver", vehicle_number: "TS 07 UB 4412", vehicle_type: "Van" }, hub: "Sample hub", date: "2026-12-15",
        verified_collection: false, pickups: current.status === "at_hub" ? [] : [current], communities: [],
        done_today: { pickups: current.status === "at_hub" ? 1 : 0, handovers: 0 },
      } });
    }
    const action = /^driver\/pickups\/12\/(arrive|proof|hub-drop)\/$/.exec(path)?.[1];
    if (action) {
      posts.push({ path, body: route.request().postDataJSON() });
      current = pickup(action === "arrive" ? { status: "arrived", arrived_at: "2026-12-15T00:20:00Z" }
        : action === "proof" ? { status: "picked_up", lot_code: "PU-00012", crates: 18, net_weight_kg: "446.80" }
        : { status: "at_hub", lot_code: "PU-00012", crates: 18, net_weight_kg: "446.80" });
      return route.fulfill({ json: current });
    }
    return route.fulfill({ status: 404, json: { detail: "Not mocked" } });
  });

  await page.goto("/workspaces/driver");
  await expect(page.getByRole("heading", { name: "Today's tasks" })).toBeVisible();
  await page.getByRole("link", { name: /Farmer pickup – Sample Grower/ }).click();
  await expect(page.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:+919000000001");
  await expect(page.getByRole("link", { name: "Navigate to farm" })).toHaveAttribute("href", /destination=17\.30650%2C78\.13620/);
  await page.getByRole("button", { name: "Arrived at farm gate" }).click();
  await page.getByRole("link", { name: "Record pickup proof" }).click();
  await expect(page.getByLabel("Actual crate count")).toHaveValue("18");
  await page.getByLabel("Net weight (kg)").fill("446.8");
  await page.getByRole("button", { name: "Submit pickup proof & depart" }).click();
  await expect(page.getByRole("heading", { name: "Hub drop-off" })).toBeVisible();
  await expect(page.getByText("PU-00012", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Confirm hub drop-off" }).click();
  await expect(page.getByText("Lot PU-00012 handed to the hub")).toBeVisible();
  expect(posts.map((entry) => entry.path)).toEqual(["driver/pickups/12/arrive/", "driver/pickups/12/proof/", "driver/pickups/12/hub-drop/"]);
  expect(posts[1].body).toEqual({ crates: 18, net_weight_kg: "446.8", temperature_c: null, notes: "" });
});
