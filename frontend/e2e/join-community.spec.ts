import { expect, test, type Page } from "@playwright/test";

const password = process.env.SEED_PASSWORD;

async function signIn(page: Page, username: string) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("a resident asks to join a hub and Apartment Operations approves the membership", async ({ browser, baseURL }) => {
  test.skip(Boolean(process.env.PLAYWRIGHT_BASE_URL) || !password, "Requires the local seeded accounts.");
  const flat = "A-" + (1000 + Math.floor(Math.random() * 8999));

  const staff = await browser.newPage({ baseURL });
  try {
    await staff.goto("/workspaces/apartment-operator");
    await signIn(staff, "apartment_operator");
    await staff.getByRole("button", { name: /Synthetic Apartment 1/ }).click();
    const details = staff.getByRole("region", { name: "Synthetic Apartment 1" });
    await expect(details.getByRole("heading", { name: "Pilot approval" })).toBeVisible();
    if (await details.getByRole("button", { name: "Approve for pilot" }).isVisible()) {
      await details.getByRole("button", { name: "Approve for pilot" }).click();
    }
    await expect(details.getByRole("button", { name: "Pause pilot access" })).toBeVisible();
    await details.getByLabel("Locality").fill("Gachibowli");
    await details.getByLabel("City").fill("Hyderabad");
    await details.getByLabel("PIN code").fill("500032");
    await details.getByLabel("Towers or blocks, one per line").fill("Tower A (Lilac)\nTower B (Orchid)");
    await details.getByRole("button", { name: "Save hub details" }).click();
    await expect(staff.getByText("Hub details saved.")).toBeVisible();
  } finally {
    await staff.close();
  }

  const resident = await browser.newPage({ baseURL });
  try {
    await resident.goto("/");
    await resident.getByRole("link", { name: "Join Your Community" }).first().click();
    await expect(resident).toHaveURL(/\/join-community$/);
    await expect(resident.getByRole("heading", { name: "Join Your Community", level: 1 })).toBeVisible();
    await resident.getByRole("link", { name: "Sign in or create account" }).click();
    await signIn(resident, "resident2");
    await expect(resident).toHaveURL(/\/join-community$/);

    await resident.getByRole("searchbox").fill("500032");
    await resident.getByRole("radio", { name: /Synthetic Apartment 1/ }).click();
    await expect(resident.getByRole("region", { name: "Selected community hub" }).getByText("Gachibowli, Hyderabad • PIN 500032")).toBeVisible();
    await resident.getByLabel("Tower / Block").selectOption("Tower B (Orchid)");
    await resident.getByLabel("Flat Number").fill(flat);
    await resident.getByLabel("Resident Full Name").fill("Ananya Sharma");
    await resident.getByLabel("Mobile Number (+91)").fill("98450 12345");
    await resident.getByRole("button", { name: "Request to Join Community" }).click();
    await expect(resident.getByText("Request sent, Ananya Sharma!")).toBeVisible();
    await expect(resident.getByRole("list", { name: "Your join requests" }).getByText("Waiting for Apartment Operations")).toBeVisible();
  } finally {
    await resident.close();
  }

  const approver = await browser.newPage({ baseURL });
  try {
    await approver.goto("/workspaces/apartment-operator");
    await signIn(approver, "apartment_operator");
    const requests = approver.getByRole("region", { name: "Join requests" });
    const entry = requests.getByRole("listitem", { name: "Ananya Sharma for Synthetic Apartment 1" });
    await expect(entry.getByText(`Tower B (Orchid), ${flat}`)).toBeVisible();
    await entry.getByRole("button", { name: "Approve Ananya Sharma" }).click();
    await entry.getByLabel("Approval note").fill("Flat verified with the RWA");
    await entry.getByRole("button", { name: "Confirm approval" }).click();
    await expect(approver.getByText("Ananya Sharma can now order for Synthetic Apartment 1.")).toBeVisible();
  } finally {
    await approver.close();
  }

  const member = await browser.newPage({ baseURL });
  try {
    await member.goto("/join-community?sign-in");
    await signIn(member, "resident2");
    await expect(member).toHaveURL(/\/join-community$/);
    const mine = member.getByRole("list", { name: "Your join requests" });
    await expect(mine.getByText("Approved")).toBeVisible();
    await expect(mine.getByRole("link", { name: "Open your resident workspace" })).toBeVisible();
  } finally {
    await member.close();
  }
});
