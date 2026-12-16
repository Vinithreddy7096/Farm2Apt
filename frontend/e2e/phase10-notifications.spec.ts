import { expect, test } from "@playwright/test";

test("inbox shows a notice and marks it read", async ({ page, baseURL }) => {
  const item = {
    id: 18, workspace: "resident", event: "collection_ready", category: "operational",
    title: "Ready for collection", message: "Order #7 is ready for verified collection.",
    target_kind: "resident_order", target_id: 7, created_at: new Date().toISOString(), read_at: null as null | string,
  };
  await page.context().addCookies([{ name: "csrftoken", value: "test-csrf", url: baseURL! }]);
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/me/")) return route.fulfill({ json: { id: 4, roles: ["resident"], scopes: { apartment_ids: [], supplier_ids: [] } } });
    if (path.endsWith("/auth/csrf/")) return route.fulfill({ status: 204 });
    if (path.endsWith("/inbox/summary/")) return route.fulfill({ json: { unread_count: item.read_at ? 0 : 1 } });
    if (path.endsWith("/inbox/preferences/")) return route.fulfill({ json: { routine_enabled: true } });
    if (path.endsWith("/inbox/18/read/")) {
      item.read_at = new Date().toISOString();
      return route.fulfill({ json: { id: item.id, read_at: item.read_at } });
    }
    if (path.endsWith("/inbox/")) return route.fulfill({ json: {
      items: [item], snapshot_id: 18, next_before_id: null, unread_count: item.read_at ? 0 : 1,
    } });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/workspaces/resident");
  const bell = page.getByRole("button", { name: "Notifications, 1 unread" });
  await bell.click({ timeout: 4000 });
  const dialog = page.getByRole("dialog", { name: "Notifications" });
  await expect(dialog.getByText("Ready for collection")).toBeVisible();
  await dialog.getByRole("button", { name: "Mark as read" }).click();
  await expect(dialog.getByRole("button", { name: "Mark as read" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Notifications, 0 unread" })).toBeFocused();
});
