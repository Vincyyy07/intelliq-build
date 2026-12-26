import { test, expect, type Page } from "@playwright/test";
import type { DemoState } from "../src/types";

const saved = (page: Page): Promise<DemoState> =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem("intelliq.workspace.v1")!),
  );
const demoLogin = async (p: Page, role: "Customer" | "Staff" | "Admin") => {
  await p.goto("/login");
  await p.getByRole("button", { name: role, exact: true }).click();
  await expect(p).toHaveURL(new RegExp(`/${role.toLowerCase()}/dashboard$`));
};
const confirmAction = (p: Page, name: string) =>
  p
    .getByRole("dialog")
    .last()
    .getByRole("button", { name, exact: true })
    .click();

test("demo authentication, role protection, remember me, simulated Google, and logout", async ({
  page,
  context,
}) => {
  await page.goto("/admin/counters");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByText("Enter a valid demo email address."),
  ).toBeVisible();
  await page
    .getByPlaceholder("customer@intelliq.demo")
    .fill("customer@intelliq.demo");
  await page.getByPlaceholder("Enter demo password").fill("incorrect-demo");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByPlaceholder("Enter demo password")).toHaveAttribute(
    "type",
    "text",
  );
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("do not match");
  for (const role of ["customer", "staff", "admin"]) {
    await page.goto("/login");
    await page
      .getByPlaceholder("customer@intelliq.demo")
      .fill(`${role}@intelliq.demo`);
    await page.getByPlaceholder("Enter demo password").fill("Demo123!");
    await page.getByLabel("Remember me on this device").check();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${role}/dashboard$`));
    await page.reload();
    await expect(page.locator(".profile-name small")).toHaveText(
      role[0].toUpperCase() + role.slice(1),
    );
  }
  const remembered = await context.newPage();
  await remembered.goto("/admin/counters");
  await expect(
    remembered.getByRole("heading", { name: "Counter management" }),
  ).toBeVisible();
  await demoLogin(page, "Customer");
  await page.goto("/admin/analytics");
  await expect(page).toHaveURL(/unauthorized$/);
  await expect(
    page.getByRole("heading", { name: "A different workspace" }),
  ).toBeVisible();
  await page.goto("/staff/queue");
  await expect(page).toHaveURL(/unauthorized$/);
  await page.goto("/customer/token/seed-1-22");
  await expect(page).toHaveURL(/unauthorized$/);
  await page.goto("/login");
  await page.getByRole("button", { name: /Continue with Google/ }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Google OAuth is not configured",
  );
  await confirmAction(page, "Continue in demo");
  await expect(page).toHaveURL(/customer\/dashboard$/);
  await page.getByRole("button", { name: "Open account menu" }).click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await page.goto("/");
  await expect(page).toHaveURL(/login$/);
  await page.goto("/not-a-real-page");
  await expect(
    page.getByRole("heading", { name: "This page is not in the queue." }),
  ).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    "Demo123!",
  );
});

test("complete checkout: QR decode, validated form, unique token, live service, history, analytics, notifications", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  context.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Welcome back, Alex" }),
  ).toBeVisible();
  const initial = await saved(page);
  await page
    .getByRole("link", { name: "Scan Checkout QR", exact: true })
    .click();
  await expect(
    page.getByText("Camera unavailable", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Demo QR", exact: true }).click();
  await page.getByLabel("Demo QR counter").selectOption("c3");
  await page.getByRole("button", { name: "Scan demo QR" }).click();
  await expect(
    page.getByText(
      "This counter is paused. Please choose an active counter to join a queue.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Continue to details" }),
  ).toHaveCount(0);
  await page.getByLabel("Demo QR counter").selectOption("c1");
  await page.getByRole("button", { name: "Scan demo QR" }).click();
  await expect(page.locator(".detected-panel")).toContainText("3 customers");
  expect((await saved(page)).tokens.length).toBe(initial.tokens.length);
  await page.getByRole("link", { name: "Continue to details" }).click();
  await expect(
    page.getByRole("button", { name: "Generate Token", exact: true }),
  ).toBeDisabled();
  await expect(page.getByLabel("Arrival time")).toHaveAttribute("readonly", "");
  await expect(page.getByLabel("Arrival time")).not.toHaveValue("");
  await expect(page.getByLabel("Customer name")).toHaveValue("Alex Morgan");
  await page
    .getByRole("button", { name: "Cancel existing token", exact: true })
    .click();
  await confirmAction(page, "Cancel existing token");
  await expect(page.locator(".queue-preview")).toContainText("3rd in line");
  await page.getByLabel("Customer name").fill("A");
  await page.getByLabel("Product count").fill("0");
  await page
    .getByRole("button", { name: "Generate Token", exact: true })
    .click();
  await expect(page.getByText("Enter at least 2 characters.")).toBeVisible();
  await expect(page.getByText("Add at least one product.")).toBeVisible();
  await page.getByLabel("Customer name").fill("Alex Demo");
  await page.getByLabel("Product count").fill("2.5");
  await page
    .getByRole("button", { name: "Generate Token", exact: true })
    .click();
  await expect(page.getByText("Use a whole number.")).toBeVisible();
  await page.getByLabel("Product count").fill("4");
  await page
    .getByRole("button", { name: "Generate Token", exact: true })
    .click();
  await expect(page).toHaveURL(/\/customer\/token\//);
  await expect(page.locator(".token-detail")).toContainText("Alex Demo");
  await expect(page.locator(".token-detail")).toContainText("4 items");
  await expect(page.locator(".detail-token-top")).toContainText("C1-025");
  const detailsURL = page.url(),
    created = (await saved(page)).tokens.find((t) => t.number === "C1-025")!;
  expect(created.entryWait).toBe(8);
  expect(created.arrivalAt).toBeLessThanOrEqual(created.createdAt);
  expect((await saved(page)).tokens.length).toBe(initial.tokens.length + 1);
  await page.getByRole("link", { name: "Back to dashboard" }).click();
  await page.reload();
  await expect(page.locator(".ticket-stub")).toContainText("C1-025");
  const staff = await context.newPage();
  await demoLogin(staff, "Staff");
  await expect(staff.locator(".queue-table")).toContainText("Alex Demo");
  const admin = await context.newPage();
  await demoLogin(admin, "Admin");
  const completed = Number(
    await admin
      .locator(".metric")
      .filter({ hasText: "Completed tokens" })
      .locator("strong")
      .innerText(),
  );
  await page.goto(detailsURL);
  await staff
    .getByRole("button", { name: "Call next customer", exact: true })
    .click();
  await staff
    .getByRole("button", { name: "Start billing", exact: true })
    .click();
  await staff
    .getByRole("button", { name: "Mark as served", exact: true })
    .click();
  await confirmAction(staff, "Mark as served");
  await expect(page.locator(".detail-metrics")).toContainText("2nd");
  await expect(page.locator(".detail-metrics")).toContainText("5 min");
  await expect(
    admin
      .locator(".metric")
      .filter({ hasText: "Completed tokens" })
      .locator("strong"),
  ).toHaveText(String(completed + 1));
  await staff
    .getByRole("button", { name: "Call next customer", exact: true })
    .click();
  await staff.getByRole("button", { name: "Mark missed", exact: true }).click();
  await confirmAction(staff, "Mark as missed");
  await expect(page.locator(".detail-metrics")).toContainText("1st");
  await expect(page.locator(".detail-metrics")).toContainText("Ready now");
  await staff
    .getByRole("button", { name: "Call next customer", exact: true })
    .click();
  await expect(page.locator(".call-banner")).toContainText("It's your turn!");
  await staff
    .getByRole("button", { name: "Start billing", exact: true })
    .click();
  await expect(page.locator(".detail-token-top .status")).toHaveText("Billing");
  await staff
    .getByRole("button", { name: "Mark as served", exact: true })
    .click();
  await confirmAction(staff, "Mark as served");
  await expect(page.locator(".detail-token-top .status")).toHaveText("Served");
  await expect(staff.getByText("The queue is clear")).toBeVisible();
  await page.goto("/customer/history");
  await expect(
    page.getByRole("row").filter({ hasText: "C1-025" }),
  ).toContainText("8 min");
  await page.goto("/customer/notifications");
  await expect(page.locator(".notification-list")).toContainText(
    "Billing started",
  );
  await expect(page.locator(".notification-list")).toContainText(
    "Your queue is moving",
  );
  await page
    .getByRole("button", { name: "Mark all read", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Unread (0)" })).toBeVisible();
  await admin.goto("/admin/analytics");
  await expect(admin.locator(".chart-box .recharts-wrapper")).toHaveCount(5);
  expect(errors).toEqual([]);
});

test("counter creation, QR download and print, editing, assignments, pause/resume, and safe removal", async ({
  page,
  context,
}) => {
  await demoLogin(page, "Admin");
  await page.getByRole("link", { name: "Counters", exact: true }).click();
  await page.getByRole("button", { name: "Add counter", exact: true }).click();
  await page.getByLabel("Counter name").fill("West Checkout");
  await confirmAction(page, "Create counter");
  await expect(page.locator("table")).toContainText("West Checkout");
  await page.getByRole("button", { name: "QR code for West Checkout" }).click();
  await expect(page.locator("dialog .qr-paper svg")).toBeVisible();
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download QR" }).click();
  expect((await dl).suggestedFilename()).toBe("intelliq-counter-4-qr.svg");
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.printed = "true";
    };
  });
  await page.getByRole("button", { name: "Print QR" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "true");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".qr-print-sheet .print-qr")).toBeVisible();
  await expect(page.locator(".app-header")).not.toBeVisible();
  const pdf = await page.pdf({ format: "A4" });
  expect(pdf.toString("latin1")).toContain("/Font");
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "Manage West Checkout" }).click();
  await page.getByLabel("Counter name").fill("West Express");
  await confirmAction(page, "Save changes");
  await page.getByRole("button", { name: "Manage West Express" }).click();
  await page
    .getByRole("button", { name: "Pause counter", exact: true })
    .click();
  await confirmAction(page, "Pause counter");
  await expect(page.locator(".counter-admin-controls .status")).toHaveText(
    "Paused",
  );
  await page.getByRole("button", { name: "Resume counter" }).click();
  await expect(page.locator(".counter-admin-controls .status")).toHaveText(
    "Active",
  );
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("link", { name: "Staff", exact: true }).click();
  await page.getByLabel("Assign counter for Sam Reed").click();
  await page.getByLabel("Assigned counter").selectOption("c4");
  await confirmAction(page, "Save assignment");
  const staff = await context.newPage();
  await demoLogin(staff, "Staff");
  await expect(staff.locator(".staff-counter-banner")).toContainText(
    "West Express",
  );
  await staff.goto("/staff/token/seed-1-24");
  await expect(staff).toHaveURL(/unauthorized$/);
  await page.getByRole("link", { name: "Customers", exact: true }).click();
  await page.getByLabel("Search customers").fill("Alex");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody")).toContainText("C1-024");
  await page.getByLabel("Customer status").selectOption("BILLING");
  await expect(page.getByText("No matching customers")).toBeVisible();
  await page.getByRole("link", { name: "Monitor", exact: true }).click();
  await page.getByLabel("Monitor counter").selectOption("c2");
  await expect(page.locator(".queue-table")).toHaveCount(1);
  await expect(page.locator(".queue-table")).toContainText("Billing");
  await page.getByRole("link", { name: "Counters", exact: true }).click();
  await page
    .getByRole("button", { name: "Manage Express Checkout", exact: true })
    .click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("active queue");
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "Manage West Express" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await confirmAction(page, "Remove counter");
  await expect(page.locator("table")).not.toContainText("West Express");
});

test("manual fallback, pause notifications, session persistence, and confirmed reset across tabs", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Welcome back, Alex" }),
  ).toBeVisible();
  const start = await saved(page),
    staff = await context.newPage();
  await demoLogin(staff, "Staff");
  await staff
    .getByRole("button", { name: "Pause counter", exact: true })
    .click();
  await confirmAction(staff, "Pause counter");
  await expect(page.locator(".ticket-metrics")).toContainText("Paused");
  await page.getByLabel(/Notifications, .* unread/).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Your counter is paused",
  );
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page
    .getByRole("link", { name: "Scan Checkout QR", exact: true })
    .click();
  await page.getByLabel("Checkout counter", { exact: true }).selectOption("c2");
  await page.getByRole("button", { name: "Use this counter" }).click();
  await expect(page.locator(".detected-panel")).toContainText("Main Checkout");
  await expect(page.locator(".detected-panel")).toContainText("2 customers");
  await page.getByRole("link", { name: "Continue to details" }).click();
  await page.reload();
  await expect(page.getByLabel("Arrival time")).not.toHaveValue("");
  await page.getByRole("button", { name: "Open account menu" }).click();
  await page
    .getByRole("button", { name: "Reset demo data", exact: true })
    .click();
  await confirmAction(page, "Go back");
  expect((await saved(page)).generation).toBe(start.generation);
  await page.getByRole("button", { name: "Open account menu" }).click();
  await page
    .getByRole("button", { name: "Reset demo data", exact: true })
    .click();
  await confirmAction(page, "Reset demo data");
  await expect(staff.locator(".staff-counter-banner .status")).toHaveText(
    "Active",
  );
  await expect(page).toHaveURL(/customer\/dashboard$/);
  const end = await saved(page);
  expect(end.generation).not.toBe(start.generation);
  expect(end.tokens.length).toBe(start.tokens.length);
  await expect(page.locator(".ticket-stub")).toContainText("C1-024");
  await page.goto("/customer/join-queue");
  await expect(page.getByText("Scan a counter first")).toBeVisible();
});

test("mobile and tablet layouts, mobile navigation, usable forms, and analytics", async ({
  page,
}) => {
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.locator(".checkout-hero")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await page.getByRole("link", { name: "Token history", exact: true }).click();
  await expect(page).toHaveURL(/customer\/history$/);
  await page.getByLabel("Search token history").fill("not-a-token");
  await expect(page.locator(".empty-state")).toBeVisible();
  await page.goto("/customer/scan");
  await page.getByRole("button", { name: "Use this counter" }).click();
  await page.getByRole("link", { name: "Continue to details" }).click();
  await expect(page.getByLabel("Customer name")).toBeVisible();
  await demoLogin(page, "Admin");
  for (const route of [
    "dashboard",
    "counters",
    "customers",
    "staff",
    "monitor",
    "analytics",
  ]) {
    await page.goto(`/admin/${route}`);
    await expect(page.locator("h1")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
  }
  await page.getByLabel("Analytics date range").selectOption("7");
  await expect(page.locator(".chart-box .recharts-wrapper")).toHaveCount(5);
  await demoLogin(page, "Staff");
  await page.goto("/staff/queue");
  await expect(page.locator(".queue-table")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});
