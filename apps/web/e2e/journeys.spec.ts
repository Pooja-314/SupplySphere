import { expect, Page, test } from "@playwright/test";

async function login(page: Page, who: string) {
  await page.goto("/login/");
  await page.getByLabel("Email").fill(`${who}@supplysphere.demo`);
  await page.getByLabel("Password").fill("Demo@12345");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/(dashboard|purchase-orders)\//);
}

test("login validation and wrong password are reported", async ({ page }) => {
  await page.goto("/login/");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Enter a valid email")).toBeVisible();
  await page.getByLabel("Email").fill("admin@supplysphere.demo");
  await page.getByLabel("Password").fill("nope");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid email or password")).toBeVisible();
});

test("executive dashboard shows live KPIs from seeded data", async ({ page }) => {
  await login(page, "admin");
  await expect(page.getByRole("heading", { name: "Executive dashboard" })).toBeVisible();
  for (const kpi of ["Procurement spend", "Inventory value", "Production yield", "Quality rejection", "Dispatch on-time"]) await expect(page.getByText(kpi, { exact: true })).toBeVisible();
  await expect(page.getByText("Low-stock alerts")).toBeVisible();
});

test("supplier portal is restricted to the supplier's own purchase orders", async ({ page }) => {
  await login(page, "supplier");
  await expect(page.getByRole("heading", { name: /Supplier portal/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Executive dashboard" })).toHaveCount(0);
  await expect(page.locator("tbody tr").first()).toBeVisible();
  const suppliers = await page.locator("tbody tr td:nth-child(2)").allTextContents();
  expect(suppliers.length).toBeGreaterThan(0);
  expect(new Set(suppliers)).toEqual(new Set(["Bharat Steel & Alloys"]));
});

test("planner creates a work order and reserves materials through the state machine", async ({ page }) => {
  await login(page, "planner");
  await page.goto("/work-orders/");
  await page.getByRole("button", { name: "New work order" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Product").selectOption({ label: "FG-VALVE-1IN · Brass ball valve 1in" });
  await dialog.getByLabel("Issuing warehouse").selectOption({ label: "WH-MAIN" });
  await dialog.getByLabel("Work center").selectOption({ index: 1 });
  await dialog.getByLabel("Quantity").fill("2");
  await dialog.getByRole("button", { name: "Create work order" }).click();
  await expect(page.getByText(/created as DRAFT/)).toBeVisible();
  await page.locator("tbody tr").filter({ hasText: "FG-VALVE-1IN" }).filter({ hasText: "Draft" }).first().click();
  const wo = page.getByRole("dialog");
  await wo.getByRole("button", { name: "Planned" }).click();
  await expect(page.getByText("Work order → Planned")).toBeVisible();
  await wo.getByRole("button", { name: "Reserve materials" }).click();
  await expect(page.getByText("Work order → Materials reserved")).toBeVisible();
  await expect(wo.getByText("Reserved").first()).toBeVisible();
});

test("incident: reproduce duplicate receipt, correct with reversal, verify resolution", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/incidents/");
  await page.getByRole("button", { name: "Simulate incident" }).click();
  await page.getByRole("dialog").getByLabel("Scenario").selectOption("DUPLICATE_GOODS_RECEIPT");
  await page.getByRole("dialog").getByRole("button", { name: "Reproduce" }).click();
  const d = page.getByRole("dialog", { name: "Incident investigation" });
  await expect(d.getByText("Defect present")).toBeVisible();
  await d.getByRole("button", { name: "Apply correction" }).click();
  await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Authorized correction applied")).toBeVisible();
  await d.getByRole("button", { name: "Verify resolution" }).click();
  await expect(page.getByText("Verified — incident resolved")).toBeVisible();
  await expect(d.getByText("Resolved", { exact: true }).first()).toBeVisible();
});

test("warehouse operator cannot see user management and is scoped to assigned warehouses", async ({ page }) => {
  await login(page, "warehouse");
  await expect(page.getByRole("link", { name: "Users & permissions" })).toHaveCount(0);
  await page.goto("/warehouses/");
  await expect(page.getByText("WH-RAW", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("WH-CHN")).toHaveCount(0);
});

test("MRP page renders explainable recommendations from the Python engine", async ({ page }) => {
  await login(page, "planner");
  await page.goto("/mrp/");
  await expect(page.getByText("Purchase orders", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("tab", { name: "Assumptions" }).click();
  await expect(page.getByText(/Lot-for-lot sizing/)).toBeVisible();
});
