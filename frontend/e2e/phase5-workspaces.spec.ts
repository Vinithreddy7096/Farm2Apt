import { expect, test, type Page, type Route } from "@playwright/test";

const day = 24 * 60 * 60 * 1000;
const window = { id: 7, starts_at: new Date(Date.now() + 2 * day).toISOString(), ends_at: new Date(Date.now() + 3 * day).toISOString(), delivery_fee_paise: 600 };
const campaign = {
  id: 11, apartment_id: 9, apartment_name: "Gulmohar Residency", window_id: window.id,
  minimum_orders: 2, capacity_orders: 5, cutoff_at: new Date(Date.now() + day).toISOString(),
  state: "open", active_commitments: 2, captured_orders: 1, closed_at: null,
};
const orderInput = { apartment_id: 9, window_id: window.id, campaign_id: campaign.id, items: [{ pack_id: 3, quantity: 1 }] };
const quote = {
  ...orderInput, apartment_name: campaign.apartment_name, starts_at: window.starts_at, ends_at: window.ends_at,
  quote_version: "campaign-quote", campaign: { id: 11, minimum_orders: 2, capacity_orders: 5, cutoff_at: campaign.cutoff_at },
  items: [{ pack_id: 3, quantity: 1, product_name: "Farm tomatoes", name: "500 g pack", price_paise: 4500, price_version: "1", line_total_paise: 4500 }],
  subtotal_paise: 4500, delivery_fee_paise: window.delivery_fee_paise, total_paise: 5100,
};
const order = {
  ...quote, id: 19, status: "staged", campaign_state: "open",
  created_at: "2027-01-05T09:30:00Z", cancelled_at: null, qualified_at: null,
  cancellation: { self_service_until: campaign.cutoff_at, self_service_available: true, cancelled_by: null },
};
const payment = {
  id: "0203c62c-3c5b-4bea-9370-eef091a14ee0", status: "pending", amount_paise: 5100, currency: "INR",
  provider_payment_id: "", captured_at: null, created_at: order.created_at, expires_at: campaign.cutoff_at,
};

function driverTasks(verified: boolean, orders: Array<{ order_id: number; handover: string; items: number; loaded: boolean; drop_off_at: string | null }>) {
  return {
    driver: { name: "Sample Driver", vehicle_number: "TS 07 UB 4412", vehicle_type: "Van" }, hub: "Sample hub", date: "2026-12-14",
    verified_collection: verified, pickups: [], done_today: { pickups: 0, handovers: 0 },
    communities: [{
      apartment_id: 9, name: campaign.apartment_name, locality: "Gachibowli", city: "Hyderabad", starts_at: window.starts_at, ends_at: window.ends_at,
      orders, bags: orders.length, loaded: orders.filter((entry) => entry.loaded).length, handover: null as unknown,
    }],
  };
}

async function mockApi(page: Page, role: string, handle: (resource: string, route: Route) => Promise<void>) {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.context().addCookies([{ name: "csrftoken", value: "phase5-test-token", url: origin }]);
  await page.route("**/api/v1/**", (route) => {
    const resource = new URL(route.request().url()).pathname.slice("/api/v1/".length);
    if (resource === "me/") return route.fulfill({ json: { id: 42, roles: [role], scopes: { apartment_ids: [9], supplier_ids: [] } } });
    if (resource === "auth/csrf/") return route.fulfill({ status: 204 });
    return handle(resource, route);
  });
}

test("resident checkout belongs to the chosen campaign and reads payment state from Django", async ({ page }) => {
  let placed = false;
  let currentPayment: object | null = null;
  let confirmationPending = false;
  await mockApi(page, "resident", (resource, route) => {
    const fulfill = (json: object) => route.fulfill({ json });
    switch (resource) {
      case "catalog/": return fulfill({ packs: [{ id: 3, product_name: "Farm tomatoes", name: "500 g pack", description: "", unit: "kg", inventory_quantity: "0.500", price_paise: 4500, price_version: "1", available_packs: 5 }] });
      case "communities/": return fulfill({ communities: [{ id: 9, name: campaign.apartment_name }] });
      case "communities/9/delivery-windows/": return fulfill({ windows: [window] });
      case "campaigns/": return fulfill({ campaigns: [campaign] });
      case "checkout/quote/":
        expect(route.request().postDataJSON()).toEqual(orderInput);
        return fulfill(quote);
      case "checkout/":
        expect(route.request().postDataJSON()).toMatchObject({ ...orderInput, quote_version: quote.quote_version });
        placed = true;
        return fulfill(order);
      case "orders/": return fulfill({ orders: placed ? [order] : [] });
      case "orders/19/": return fulfill(order);
      case "orders/19/payment/":
        if (route.request().method() === "POST") currentPayment = payment;
        if (confirmationPending) {
          currentPayment = { ...payment, status: "captured", captured_at: order.created_at };
          confirmationPending = false;
        }
        return fulfill({ payment: currentPayment, refunds: [], simulation_enabled: true, confirmation_pending: confirmationPending });
      case "orders/19/payment/simulate/":
        expect(route.request().postDataJSON()).toEqual({ scenario: "timeout" });
        confirmationPending = true;
        return fulfill({ payment: currentPayment, refunds: [], simulation_enabled: true, confirmation_pending: true });
      default: return route.fulfill({ status: 404 });
    }
  });
  await page.goto("/workspaces/resident");
  const campaigns = page.getByRole("region", { name: "Group buying campaigns" });
  await expect(campaigns.getByText("1 of 2 paid orders")).toBeVisible();
  await campaigns.getByRole("button", { name: "Choose campaign 11" }).click();
  await page.getByRole("button", { name: "Add 500 g pack of Farm tomatoes" }).click();
  await page.getByRole("button", { name: "View cart" }).click();
  await page.getByRole("button", { name: "Proceed to checkout" }).click();
  await page.getByRole("button", { name: "Review order" }).click();
  await page.getByRole("button", { name: "Place campaign order" }).click();
  await expect(page.getByRole("region", { name: "Payment and refunds" })).toBeVisible();
  await page.getByRole("button", { name: "Start simulated payment" }).click();
  await expect(page.getByText("Awaiting payment confirmation", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Simulate timeout" }).click();
  await expect(page.getByText("Confirmation is pending. Refresh payment status for the latest result.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Simulate capture" })).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh payment status" }).click();
  await expect(page.getByText("Payment captured", { exact: true })).toBeVisible();
});

test("driver sees only assigned handoff information and records a failed stop", async ({ page }) => {
  let delivered = false;
  const stop = {
    order_id: 19, apartment_name: campaign.apartment_name, starts_at: window.starts_at, ends_at: window.ends_at,
    state: "dispatched", items: [{ product_name: "Farm tomatoes", name: "500 g pack", quantity: 1 }], handoff_at: null,
    delivery: { handover: "doorstep", handover_note: "MyGate 4821", if_unavailable: "call", flat: "Tower B, B-1204" },
  };
  await mockApi(page, "driver", (resource, route) => {
    if (resource === "driver/tasks/") return route.fulfill({ json: driverTasks(false, [{ order_id: 19, handover: "doorstep", items: 1, loaded: true, drop_off_at: null }]) });
    if (resource === "driver/stops/") return route.fulfill({ json: { stops: [{ ...stop, state: delivered ? "failed" : stop.state }] } });
    if (resource === "driver/stops/19/handoff/") {
      expect(route.request().postDataJSON()).toEqual({ outcome: "failed", proof: "No coordinator at the collection desk." });
      delivered = true;
      return route.fulfill({ json: { ...stop, state: "failed" } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto("/workspaces/driver");
  await page.getByRole("link", { name: new RegExp("Community drop – " + campaign.apartment_name) }).click();
  await expect(page.getByRole("heading", { name: campaign.apartment_name, level: 1 })).toBeVisible();
  await expect(page.getByText("Doorstep drop, Tower B, B-1204 · “MyGate 4821” · Call before substituting")).toBeVisible();
  await page.getByLabel("Handoff outcome").selectOption("failed");
  await page.getByLabel("Failure reason").fill("No coordinator at the collection desk.");
  await page.getByRole("button", { name: "Record handoff" }).click();
  await expect(page.getByText("Handoff failed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record handoff" })).toHaveCount(0);
});

test("a campaign published during checkout is picked up from its delivery window", async ({ page }) => {
  let published = false;
  await mockApi(page, "resident", (resource, route) => {
    const fulfill = (json: object) => route.fulfill({ json });
    switch (resource) {
      case "catalog/": return fulfill({ packs: [{ id: 3, product_name: "Farm tomatoes", name: "500 g pack", description: "", unit: "kg", available_packs: 5, price_paise: 4500 }] });
      case "communities/": return fulfill({ communities: [{ id: 9, name: campaign.apartment_name }] });
      case "communities/9/delivery-windows/": return fulfill({ windows: [window] });
      case "campaigns/": return fulfill({ campaigns: published ? [campaign] : [] });
      case "orders/": return fulfill({ orders: [] });
      case "checkout/quote/":
        if (!published) {
          published = true;
          return route.fulfill({ status: 409, json: { code: "campaign_required", detail: "Choose the campaign for this collection window." } });
        }
        expect(route.request().postDataJSON()).toEqual(orderInput);
        return fulfill(quote);
      default: return route.fulfill({ status: 404 });
    }
  });
  await page.goto("/workspaces/resident");
  await page.getByRole("button", { name: "Add 500 g pack of Farm tomatoes" }).click();
  await page.getByRole("button", { name: "View cart" }).click();
  await page.getByRole("button", { name: "Proceed to checkout" }).click();
  await page.getByLabel("Delivery window").selectOption(String(window.id));
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByText("1 of 2 paid orders")).toBeVisible();
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByRole("button", { name: "Place campaign order" })).toBeVisible();
});

test("finance can compare simulator balances and record an exception resolution", async ({ page }) => {
  const reason = "Reviewed against the simulator receipt.";
  let resolved = false;
  await mockApi(page, "finance", (resource, route) => {
    if (resource === "staff/reconciliation/") return route.fulfill({
      json: {
        totals: {
          gateway_captured_paise: payment.amount_paise, refunded_paise: 0, outstanding_refund_paise: 0,
          open_exceptions: resolved ? 0 : 1,
        },
        next_before: null,
        payments: [{
          order_id: order.id, apartment_name: order.apartment_name, payment, refunds: [],
          expected_paise: payment.amount_paise, captured_paise: 0, gateway_captured_paise: payment.amount_paise,
          expected_refund_paise: 0, refunded_paise: 0, gateway_refunded_paise: 0,
        }],
        exceptions: [{
          id: 4, event_id: "local-sim-event-4", order_id: order.id, reason: "Capture pending confirmation",
          observed_at: order.created_at, resolved_at: resolved ? order.created_at : null,
          resolution_reason: resolved ? reason : "", resolved_by_id: resolved ? 42 : null,
        }],
      },
    });
    if (resource === "staff/reconciliation/events/4/resolve/") {
      expect(route.request().postDataJSON()).toEqual({ reason });
      resolved = true;
      return route.fulfill({ json: {} });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto("/workspaces/finance");
  await expect(page.getByText("Capture confirmation differs from simulator.")).toBeVisible();
  await page.getByLabel("Resolution reason for exception 4").fill(reason);
  await page.getByRole("button", { name: "Record resolution" }).click();
  await expect(page.getByText(reason, { exact: false })).toBeVisible();
});

test("resident cancels before the cutoff and sees the action closed once it passes", async ({ page }) => {
  let cancelled = false;
  const closed = {
    ...order, id: 20,
    cancellation: { self_service_until: new Date(Date.now() - 60_000).toISOString(), self_service_available: false, cancelled_by: null },
  };
  await mockApi(page, "resident", (resource, route) => {
    const fulfill = (json: object) => route.fulfill({ json });
    const current = cancelled
      ? { ...order, status: "cancelled", cancelled_at: order.created_at,
        cancellation: { ...order.cancellation, self_service_available: false, cancelled_by: "resident" } }
      : order;
    switch (resource) {
      case "catalog/": return fulfill({ packs: [] });
      case "communities/": return fulfill({ communities: [{ id: 9, name: campaign.apartment_name }] });
      case "communities/9/delivery-windows/": return fulfill({ windows: [window] });
      case "campaigns/": return fulfill({ campaigns: [campaign] });
      case "orders/": return fulfill({ orders: [current, closed] });
      case "orders/19/": return fulfill(current);
      case "orders/20/": return fulfill(closed);
      case "orders/19/cancel/":
        expect(route.request().method()).toBe("POST");
        cancelled = true;
        return fulfill({ ...order, status: "cancelled", cancelled_at: order.created_at,
          cancellation: { ...order.cancellation, self_service_available: false, cancelled_by: "resident" } });
      case "orders/19/payment/":
      case "orders/20/payment/":
        return fulfill({ payment: null, refunds: [], simulation_enabled: true, confirmation_pending: false });
      default: return route.fulfill({ status: 404 });
    }
  });
  await page.goto("/workspaces/resident");
  await page.getByRole("button", { name: "View order 20" }).click();
  await expect(page.getByText(/Self-service cancellation closed at the cutoff/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);

  await page.getByRole("button", { name: "Back to shop" }).click();
  await page.getByRole("button", { name: "View order 19" }).click();
  await expect(page.getByText(/You can cancel until .*IST|You can cancel until/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel order" }).click();
  await page.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(page.getByText("You cancelled this order.")).toBeVisible();
  await expect(page.getByText("Order cancelled", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
});

test("warehouse records a quality decision for packs returned from a failed handoff", async ({ page }) => {
  const line = {
    id: 31, product_name: "Farm tomatoes", name: "500 g pack", ordered_quantity: 2, picked_quantity: 2,
    packed_quantity: 2, lot_code: "LOT-00000004",
    return: { state: "awaiting", returned_quantity: null, restocked_quantity: null, reason: "", decided_at: null },
  };
  const failed = {
    order_id: 19, apartment_name: campaign.apartment_name, starts_at: window.starts_at, ends_at: window.ends_at,
    state: "failed", handoff_at: order.created_at, driver: { id: 5, username: "driver" }, proof: "Gate closed",
    refund_paise: 9600, items: [line],
  };
  await mockApi(page, "warehouse", (resource, route) => {
    if (resource === "staff/receiving-orders/") return route.fulfill({ json: [] });
    if (resource === "staff/fulfillment/") return route.fulfill({ json: { orders: [failed], drivers: [] } });
    if (resource === "staff/fulfillment/19/returns/") {
      expect(route.request().postDataJSON()).toEqual({
        order_line_id: 31, returned_quantity: 2, restock_quantity: 1, reason: "One pack bruised",
      });
      return route.fulfill({ json: { ...failed, items: [{ ...line, return: {
        state: "restocked", returned_quantity: 2, restocked_quantity: 1, reason: "One pack bruised", decided_at: order.created_at,
      } }] } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto("/workspaces/warehouse");
  await page.getByRole("button", { name: "Fulfillment", exact: true }).click();
  await expect(page.getByText("Returned packs stay out of stock until you record a quality decision.", { exact: false })).toBeVisible();
  await page.getByLabel("Packs to restock").fill("1");
  await page.getByLabel("Quality decision reason").fill("One pack bruised");
  await page.getByRole("button", { name: "Record return decision" }).click();
  await expect(page.getByText(/2 back, 1 restocked/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Record return decision" })).toHaveCount(0);
});

test("procurement can cancel a qualified campaign with a reason", async ({ page }) => {
  let cancelled = false;
  const qualified = { ...campaign, state: "qualified", closed_at: order.created_at };
  await mockApi(page, "procurement", (resource, route) => {
    if (resource === "staff/campaigns/") return route.fulfill({ json: { campaigns: [cancelled ? { ...qualified, state: "cancelled" } : qualified] } });
    if (resource === "staff/campaigns/windows/") return route.fulfill({ json: { windows: [] } });
    if (resource === "staff/campaigns/11/cancel/") {
      expect(route.request().postDataJSON()).toEqual({ reason: "Supplier crop failure" });
      cancelled = true;
      return route.fulfill({ json: { ...qualified, state: "cancelled" } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/workspaces/procurement");
  await page.getByRole("button", { name: "Campaigns", exact: true }).click();
  await page.getByRole("button", { name: "Cancel campaign" }).click();
  await expect(page.getByText(/refunds every paid order/)).toBeVisible();
  await page.getByLabel("Cancellation reason").fill("Supplier crop failure");
  await page.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(page.getByText("Campaign cancelled.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel campaign" })).toHaveCount(0);
});

test("driver hands lobby bags to the coordinator with the coordinator's code", async ({ page }) => {
  const lobby = [{ order_id: order.id, handover: "lobby", items: 2, loaded: true, drop_off_at: null }];
  let handedOver = false;
  const handover = () => ({
    id: 4, arrived_at: order.created_at, order_ids: [order.id], code_active: true, locked_until: null,
    confirmed_at: handedOver ? order.created_at : null, received_by_name: handedOver ? "Asha (coordinator)" : "",
    proof_at: null, photos: [], signature: null,
  });
  await mockApi(page, "driver", (resource, route) => {
    if (resource === "driver/tasks/") {
      const tasks = driverTasks(true, lobby);
      tasks.communities[0].handover = handover();
      return route.fulfill({ json: tasks });
    }
    if (resource === "driver/communities/9/handover/") {
      expect(route.request().postDataJSON()).toEqual({ code: "0427" });
      handedOver = true;
      return route.fulfill({ json: { ...driverTasks(true, lobby).communities[0], handover: handover() } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto("/workspaces/driver/communities/9");
  for (const [index, digit] of [..."0427"].entries()) await page.getByLabel(`Digit ${index + 1}`).fill(digit);
  await page.getByRole("button", { name: "Complete coordinator handover" }).click();
  await expect(page.getByText("Handed to Asha (coordinator)")).toBeVisible();
  await expect(page.getByText("1 bag is now with the coordinator; residents collect with their codes.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit proof of delivery" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Verify collection" })).toHaveCount(0);
});

test("coordinator can enter a leading-zero PIN when camera access is denied", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "BarcodeDetector", { value: class {} });
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) },
    });
  });
  const stop = {
    order_id: order.id, apartment_name: order.apartment_name, starts_at: window.starts_at, ends_at: window.ends_at,
    state: "dispatched", items: [], handoff_at: null, verified_collection: true, drop_off_at: order.created_at,
    delivery: { handover: "security", handover_note: "", if_unavailable: "refund", flat: "" },
  };
  await mockApi(page, "coordinator", (resource, route) => {
    if (resource === "coordinator/communities/") return route.fulfill({ json: { communities: [] } });
    if (resource === "coordinator/handoffs/") return route.fulfill({ json: { stops: [stop] } });
    if (resource === "coordinator/handoffs/19/handoff/") {
      expect(route.request().postDataJSON()).toMatchObject({ outcome: "delivered", method: "pin", credential: "000472" });
      return route.fulfill({ json: { ...stop, state: "delivered", handoff_at: order.created_at } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto("/workspaces/coordinator");
  await page.getByRole("button", { name: "Scan collection QR" }).click();
  await expect(page.getByText(/Camera access is unavailable/)).toBeVisible();
  await page.getByRole("button", { name: "Close camera" }).click();
  await page.getByLabel(/six-digit collection PIN/).fill("000472");
  await page.getByRole("button", { name: "Verify collection" }).click();
  await expect(page.getByText("Handoff complete")).toBeVisible();
});
