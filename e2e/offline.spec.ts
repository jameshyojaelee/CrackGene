import { expect, test } from "@playwright/test";

test("strict offline mode survives reload without changing the daily update preference", async ({ page }) => {
  let checks = 0;
  await page.route("https://api.github.com/**", async (route) => {
    checks++;
    await route.fulfill({ json: { tag_name: "v0.0.1", assets: [] } });
  });

  const settings = page.getByRole("button", { name: "Settings and AI Agent Setup" });
  const offline = page.getByRole("switch", { name: "Strict offline mode" });
  const auto = page.getByRole("switch", { name: "Automatically check for updates daily" });
  const check = page.getByRole("button", { name: "Check for Updates", exact: true });
  const openSettings = async () => {
    await expect(settings).toBeVisible();
    const dismiss = page.getByRole("button", { name: "Dismiss Quick-Start Tour" });
    if (await dismiss.isVisible()) await dismiss.click();
    await settings.click();
  };

  await page.goto("/");
  await openSettings();
  await expect(offline).not.toBeChecked();
  await expect(auto).toBeChecked();
  await auto.click();
  await offline.click();
  await expect(check).toBeDisabled();
  await page.reload();
  await openSettings();
  await expect(offline).toBeChecked();
  await expect(auto).toBeDisabled();
  await expect(check).toBeDisabled();
  expect(checks).toBe(0);

  await page.getByRole("button", { name: "Close settings" }).click();
  await page.getByRole("button", { name: "New Construct", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New DNA Construct" })).toBeVisible();
  await page.getByRole("button", { name: "Close New Construct dialog" }).click();
  await openSettings();
  await offline.click();
  await expect(auto).toBeEnabled();
  await expect(auto).not.toBeChecked();
  await check.click();
  await expect.poll(() => checks).toBe(1);
});

test("enabling offline mode in a second tab disconnects a live bridge and prevents reconnects", async ({ page, context }) => {
  let connections = 0;
  let closed = false;
  await page.routeWebSocket("ws://127.0.0.1:47821/**", (socket) => {
    connections++;
    socket.onClose(() => { closed = true; });
  });
  await page.goto("/?live=1");
  await expect.poll(() => connections).toBe(1);

  const other = await context.newPage();
  await other.goto("/");
  const settings = other.getByRole("button", { name: "Settings and AI Agent Setup" });
  await expect(settings).toBeVisible();
  const dismiss = other.getByRole("button", { name: "Dismiss Quick-Start Tour" });
  if (await dismiss.isVisible()) await dismiss.click();
  await settings.click();
  await other.getByRole("switch", { name: "Strict offline mode" }).click();
  await expect.poll(() => closed).toBe(true);
  await expect(page.getByRole("button", { name: "Offline", exact: true })).toBeVisible();

  // Advance beyond the bridge startup and reconnect timers with the policy already saved.
  await page.clock.install();
  await page.reload();
  await expect(page.getByRole("button", { name: "Offline", exact: true })).toBeVisible();
  await page.clock.fastForward(6000);
  expect(connections).toBe(1);
});
