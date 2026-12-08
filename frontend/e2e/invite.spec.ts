import { expect, test, type Page } from "@playwright/test";

const password = process.env.SEED_PASSWORD;

async function signIn(page: Page, username: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("a lobby poster code takes residents straight to their apartment", async ({ browser, baseURL }) => {
  test.skip(Boolean(process.env.PLAYWRIGHT_BASE_URL) || !password, "Requires the local seeded accounts.");

  const staff = await browser.newPage({ baseURL });
  let code = "";
  try {
    await staff.goto("/workspaces/apartment-operator");
    await signIn(staff, "apartment_operator");
    await staff.getByRole("button", { name: /Synthetic Apartment 1/ }).click();
    const details = staff.getByRole("region", { name: "Synthetic Apartment 1" });
    await expect(details.getByRole("heading", { name: "Pilot approval" })).toBeVisible();
    if (await details.getByRole("button", { name: "Approve for pilot" }).isVisible()) {
      await details.getByRole("button", { name: "Approve for pilot" }).click();
    }
    const invites = details.getByRole("region", { name: "Resident invitations" });
    code = (await invites.locator(".invite-code").innerText()).replace("-", "");
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const poster = invites.getByRole("figure", { name: "Lobby poster preview" });
    await expect(poster.getByRole("img", { name: "Join QR code for Synthetic Apartment 1" })).toBeVisible();
    await expect(poster).toContainText(code.slice(0, 4) + "-" + code.slice(4));
  } finally {
    await staff.close();
  }

  const visitor = await browser.newPage({ baseURL });
  try {
    await visitor.goto("/join-community?code=" + code.toLowerCase());
    await expect(visitor.getByRole("heading", { name: "Enter your flat details" })).toBeVisible();
    await expect(visitor.getByText("Verified with invitation code")).toBeVisible();
    await expect(visitor.getByRole("region", { name: "Selected community hub" }).getByRole("heading", { name: "Synthetic Apartment 1" })).toBeVisible();

    await visitor.getByRole("button", { name: "Back to apartment search" }).click();
    await visitor.getByLabel("Have an invitation code?").fill("ABCD-EFGH");
    await visitor.getByRole("button", { name: "Use code" }).click();
    await expect(visitor.getByRole("alert")).toHaveText("That code doesn't match a participating apartment.");
    await visitor.getByLabel("Have an invitation code?").fill(code.slice(0, 4) + " " + code.slice(4));
    await visitor.getByRole("button", { name: "Use code" }).click();
    await expect(visitor.getByRole("heading", { name: "Enter your flat details" })).toBeVisible();
  } finally {
    await visitor.close();
  }

  // Issuing a new code retires the old one and its posters.
  const reissue = await browser.newPage({ baseURL });
  try {
    await reissue.goto("/workspaces/apartment-operator");
    await signIn(reissue, "apartment_operator");
    await reissue.getByRole("button", { name: /Synthetic Apartment 1/ }).click();
    const invites = reissue.getByRole("region", { name: "Resident invitations" });
    await invites.getByRole("button", { name: "Issue new code" }).click();
    await invites.getByRole("button", { name: "Confirm new code" }).click();
    await expect(reissue.getByText("New invitation code issued. Reprint the lobby poster.")).toBeVisible();
    await expect(invites.locator(".invite-code")).not.toHaveText(code.slice(0, 4) + "-" + code.slice(4));
    const old = await reissue.request.get("/api/v1/communities/join-code/?code=" + code);
    expect(old.status()).toBe(404);
  } finally {
    await reissue.close();
  }
});
