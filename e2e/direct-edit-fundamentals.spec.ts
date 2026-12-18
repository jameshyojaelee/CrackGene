import { expect, test, type Page } from "@playwright/test";

async function waitForCanvasReady(page: Page) {
  await page.waitForTimeout(250);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

async function dismissQuickStartIfOpen(page: Page) {
  const dismissBtn = page.getByRole("button", { name: "Dismiss Quick-Start Tour" });
  if (await dismissBtn.isVisible().catch(() => false)) {
    await dismissBtn.click();
    await expect(dismissBtn).toBeHidden();
    await waitForCanvasReady(page);
  }
}

async function readActiveFooterBp(page: Page): Promise<number> {
  const clearBtn = page.getByRole("button", { name: "Clear selection" });
  if (await clearBtn.isVisible().catch(() => false)) {
    await clearBtn.click();
    await expect(clearBtn).toBeHidden();
  }
  const footerText = await page.locator("footer").innerText();
  const match = footerText.match(/([\d,]+)\s+bp\b/);
  if (!match) throw new Error(`Could not find bp count in footer: ${footerText}`);
  return Number(match[1].replace(/,/g, ""));
}

test.describe("Tier-1 ApE Fundamentals — Shortcuts, Find, Nudging & Direct Edit", () => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  test.beforeEach(async ({ page, context }) => {
    consoleErrors.length = 0;
    pageErrors.length = 0;
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.addInitScript(() => {
      window.localStorage.removeItem("pstash.workbench.v1");
      window.localStorage.removeItem("pstash.prefs.v1");
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await waitForCanvasReady(page);
    await dismissQuickStartIfOpen(page);
  });

  test.afterEach(() => {
    expect(pageErrors, `Uncaught page errors:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `Console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("1. Safe lock by default, Cmd+A full select, Shift+Arrow nudging, and Cmd+C copy", async ({
    page,
  }) => {
    const viewGroup = page.getByRole("group", { name: "Workbench layout view" });
    await viewGroup.getByRole("button", { name: "Sequence", exact: true }).click();

    const seqCanvas = page.locator('canvas[aria-label*="Double-stranded DNA sequence viewer"]').first();
    await expect(seqCanvas).toBeVisible();
    await waitForCanvasReady(page);

    const toggleBtn = page.getByTestId("direct-edit-toggle");
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    await expect(toggleBtn).toContainText("Locked");

    const initialBp = await readActiveFooterBp(page);
    expect(initialBp).toBeGreaterThan(1000);

    // Locked by default: pressing 'a' on focused sequence canvas must NOT modify sequence
    await seqCanvas.click({ position: { x: 180, y: 58 } });
    await page.keyboard.press("a");
    await page.waitForTimeout(100);
    await expect(page.getByRole("button", { name: /Undo \(/i })).toBeDisabled();
    expect(await readActiveFooterBp(page)).toBe(initialBp);

    // Cmd+A selects entire plasmid
    await page.keyboard.press("ControlOrMeta+a");
    const hudRangeBtn = page.getByRole("button", { name: "Scroll to selection in Sequence view" });
    await expect(hudRangeBtn).toBeVisible();
    await expect(hudRangeBtn).toContainText(`1..${initialBp.toLocaleString()}`);

    // Select a short range via Cmd+F goto (10..20) then nudge +1 bp with Shift+ArrowRight
    await page.keyboard.press("ControlOrMeta+f");
    const findInput = page.getByRole("textbox", {
      name: "Search sequence, peptide, feature, or enzyme",
    });
    await expect(findInput).toBeVisible();
    await findInput.fill("10..20");
    await expect(hudRangeBtn).toContainText("(10..20)");
    await page.keyboard.press("Escape");
    await expect(findInput).toBeHidden();

    await seqCanvas.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(hudRangeBtn).toContainText("(10..21)");

    // Cmd+C copies selected 12 bp cleanly
    await page.keyboard.press("ControlOrMeta+c");
    await expect(page.getByText(/Copied 12 bp/i)).toBeVisible();
  });

  test("2. Cmd+F supports single-bp goto and 0-3 mismatch search", async ({ page }) => {
    await page.keyboard.press("ControlOrMeta+f");
    const findInput = page.getByRole("textbox", {
      name: "Search sequence, peptide, feature, or enzyme",
    });
    await expect(findInput).toBeVisible();

    // Single coordinate goto
    await findInput.fill("1420");
    const hudRangeBtn = page.getByRole("button", { name: "Scroll to selection in Sequence view" });
    await expect(hudRangeBtn).toBeVisible();
    await expect(hudRangeBtn).toContainText("(1,420..1,420)");

    // 1-bp mismatched eGFP motif (`ATGGTGAGCA` -> `ATGGAGAGCA`, 0 exact matches)
    await findInput.fill("ATGGAGAGCA");
    const searchRegion = page.getByRole("search", { name: "Find in active construct" });
    await expect(searchRegion).toContainText("0/0");

    const mmBtn = searchRegion.getByRole("button", { name: "Allowed mismatches" });
    await expect(mmBtn).toHaveText("0 mm");
    await mmBtn.click();
    await expect(mmBtn).toHaveText("1 mm");
    await expect(searchRegion).toContainText(/1\/\d+/);
  });

  test("3. Opt-in Direct Edit types bases, Backspace deletes, Cmd+Z undoes, and Cmd+C/V preserves features", async ({
    page,
  }) => {
    const viewGroup = page.getByRole("group", { name: "Workbench layout view" });
    await viewGroup.getByRole("button", { name: "Sequence", exact: true }).click();

    const seqCanvas = page.locator('canvas[aria-label*="Double-stranded DNA sequence viewer"]').first();
    await expect(seqCanvas).toBeVisible();
    await waitForCanvasReady(page);

    const initialBp = await readActiveFooterBp(page);

    // Unlock via toolbar toggle pill
    const toggleBtn = page.getByTestId("direct-edit-toggle");
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
    await expect(toggleBtn).toContainText("Editing");
    await expect(page.locator("footer")).toContainText(/Direct Edit · Caret bp/i);

    // Typing GAATTC inserts +6 bp; Backspace deletes 1 bp; Cmd+Z restores
    await page.keyboard.type("GAATTC");
    await expect
      .poll(async () => await readActiveFooterBp(page), { timeout: 3000 })
      .toBe(initialBp + 6);

    await page.keyboard.press("Backspace");
    await expect
      .poll(async () => await readActiveFooterBp(page), { timeout: 3000 })
      .toBe(initialBp + 5);

    await page.keyboard.press("ControlOrMeta+z");
    await expect
      .poll(async () => await readActiveFooterBp(page), { timeout: 3000 })
      .toBe(initialBp + 6);

    // Lock with Cmd+E, copy a feature, unlock, and paste with feature preserved
    await page.keyboard.press("ControlOrMeta+e");
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");

    await page.locator("aside").last().getByText("T7 promoter", { exact: true }).first().click();
    const hudRangeBtn = page.getByRole("button", { name: "Scroll to selection in Sequence view" });
    await expect(hudRangeBtn).toBeVisible();

    const featuresTabBadge = page.getByRole("tab", { name: /Features/i });
    const beforeFeatText = await featuresTabBadge.innerText();
    const beforeFeatCount = Number(beforeFeatText.match(/\d+/)?.[0] ?? "0");
    expect(beforeFeatCount).toBeGreaterThan(0);

    await page.keyboard.press("ControlOrMeta+c");
    await expect(page.getByText(/\+\d+ feature/i)).toBeVisible();

    // Unlock and paste at caret 0
    await page.keyboard.press("ControlOrMeta+e");
    await page.getByRole("button", { name: "Clear selection" }).click();
    await page.keyboard.press("ControlOrMeta+v");

    await expect
      .poll(
        async () => Number((await featuresTabBadge.innerText()).match(/\d+/)?.[0] ?? "0"),
        { timeout: 4000 },
      )
      .toBeGreaterThan(beforeFeatCount);
  });
});
