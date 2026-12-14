import { expect, test, type Page } from "@playwright/test";

const day = 24 * 60 * 60 * 1000;
const window = { id: 7, starts_at: new Date(Date.now() + 2 * day).toISOString(), ends_at: new Date(Date.now() + 3 * day).toISOString(), delivery_fee_paise: 600 };
const order = {
  id: 19, status: "staged", campaign_id: 11, campaign_state: "open", apartment_id: 9, apartment_name: "Gulmohar Residency",
  window_id: 7, starts_at: window.starts_at, ends_at: window.ends_at, created_at: new Date().toISOString(), cancelled_at: null,
  qualified_at: null, quote_version: "q", subtotal_paise: 4500, delivery_fee_paise: 600, total_paise: 5100,
  items: [{ pack_id: 3, quantity: 1, product_name: "Farm tomatoes", name: "500 g pack", price_paise: 4500, price_version: "1", line_total_paise: 4500 }],
  cancellation: { self_service_until: new Date(Date.now() + day).toISOString(), self_service_available: true, cancelled_by: null },
};
const checkout = { key_id: "rzp_test_farm2apt", order_id: "order_0001TEST", amount_paise: 5100, currency: "INR", name: "Farm2Apartment", description: "Order #19" };
const pending = { id: "0203c62c-3c5b-4bea-9370-eef091a14ee0", status: "pending", amount_paise: 5100, currency: "INR", provider: "razorpay",
  provider_payment_id: checkout.order_id, captured_at: null, created_at: order.created_at, expires_at: order.cancellation.self_service_until };

// A stand-in for Razorpay's checkout.js: it records the options and fails once, then succeeds.
const fakeCheckout = `
window.__rzpOptions = [];
window.Razorpay = function (options) {
  window.__rzpOptions.push(options);
  var failedHandlers = [];
  return {
    on: function (event, handler) { if (event === "payment.failed") failedHandlers.push(handler); },
    open: function () {
      if (window.__rzpOptions.length === 1) {
        failedHandlers.forEach(function (handler) { handler({ error: { description: "Your bank declined the payment." } }); });
        options.modal.ondismiss();
      } else {
        options.handler({ razorpay_payment_id: "pay_0001TESTA", razorpay_order_id: options.order_id, razorpay_signature: "signed-by-razorpay" });
      }
    },
  };
};`;

async function mock(page: Page, confirmations: unknown[]) {
  let payment: object | null = null;
  await page.context().addCookies([{ name: "csrftoken", value: "rzp-test-token", url: new URL(test.info().project.use.baseURL!).origin }]);
  await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) => route.fulfill({ contentType: "text/javascript", body: fakeCheckout }));
  await page.route("**/api/v1/**", (route) => {
    const resource = new URL(route.request().url()).pathname.slice("/api/v1/".length);
    const fulfill = (json: object) => route.fulfill({ json });
    const record = () => ({ payment, refunds: [], simulation_enabled: false, confirmation_pending: false, gateway: "razorpay",
      checkout: payment && (payment as { status: string }).status === "pending" ? checkout : null });
    switch (resource) {
      case "me/": return fulfill({ id: 42, roles: ["resident"], scopes: { apartment_ids: [9], supplier_ids: [] } });
      case "auth/csrf/": return route.fulfill({ status: 204 });
      case "catalog/": return fulfill({ packs: [] });
      case "communities/": return fulfill({ communities: [{ id: 9, name: order.apartment_name }] });
      case "communities/9/delivery-windows/": return fulfill({ windows: [window] });
      case "campaigns/": return fulfill({ campaigns: [] });
      case "orders/": return fulfill({ orders: [order] });
      case "orders/19/": return fulfill(order);
      case "orders/19/payment/":
        if (route.request().method() === "POST") payment = pending;
        return fulfill(record());
      case "orders/19/payment/razorpay/":
        confirmations.push(route.request().postDataJSON());
        payment = { ...pending, status: "captured", captured_at: new Date().toISOString() };
        return fulfill(record());
      default: return route.fulfill({ status: 404, json: {} });
    }
  });
}

test("residents pay a campaign order through Razorpay Checkout and can retry after a decline", async ({ page }) => {
  const confirmations: unknown[] = [];
  await mock(page, confirmations);
  await page.goto("/workspaces/resident");
  await page.getByRole("button", { name: "View order 19" }).click();
  const panel = page.getByRole("region", { name: "Payment and refunds" });
  await expect(panel.getByText("Pay securely with UPI, cards or netbanking through Razorpay.", { exact: false })).toBeVisible();

  // First try: the bank declines, the order stays payable.
  await panel.getByRole("button", { name: "Pay ₹51.00 securely" }).click();
  await expect(panel.getByText("Your bank declined the payment. You can try again with another UPI app, card or bank.")).toBeVisible();
  expect(confirmations).toHaveLength(0);

  // Second try succeeds; the browser sends only the ids and signature for the server to verify.
  await panel.getByRole("button", { name: "Pay ₹51.00 securely" }).click();
  await expect(panel.getByText("Payment captured")).toBeVisible();
  expect(confirmations).toEqual([{ razorpay_payment_id: "pay_0001TESTA", razorpay_signature: "signed-by-razorpay" }]);
  const options = await page.evaluate(() => (window as unknown as { __rzpOptions: Array<Record<string, unknown>> }).__rzpOptions);
  expect(options[1]).toMatchObject({ key: "rzp_test_farm2apt", order_id: "order_0001TEST", amount: 5100, currency: "INR", name: "Farm2Apartment" });
  await expect(panel.getByRole("button", { name: /securely/ })).toHaveCount(0);
});
