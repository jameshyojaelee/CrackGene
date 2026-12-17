import { expect, test, type Locator, type Page } from "@playwright/test";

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

async function getVisibleBpRange(seqCanvas: Locator): Promise<{ start: number; end: number }> {
  return seqCanvas.evaluate((el) => ({
    start: Number((el as HTMLElement).dataset.visibleBpStart ?? "-1"),
    end: Number((el as HTMLElement).dataset.visibleBpEnd ?? "-1"),
  }));
}

/**
 * Computes the unzoomed circular backbone ring radius matching CircularMapCanvas.renderScene()
 * so pointer drags reliably land on the circular plasmid backbone ring regardless of viewport size.
 */
async function dragCircularBackboneBottomArc(page: Page, mapCanvas: Locator) {
  const box = await mapCanvas.boundingBox();
  if (!box) throw new Error("Circular map canvas bounding box missing");
  const { width, height } = box;
  const minDim = Math.min(width, height);
  const isCompact = width < 480;
  const labelColumnW = Math.max(54, Math.min(118, width * (isCompact ? 0.155 : 0.19)));
  const labelRingGap = isCompact ? 8 : 16;
  const elbowLen = isCompact ? 6 : 12;
  let r = Math.max(76, minDim * 0.27);
  for (let i = 0; i < 2; i++) {
    const tt = Math.max(6.5, Math.min(14.5, r * 0.072));
    const tg = Math.max(2, tt * 0.26);
    const outerTracksPx = 6 + (isCompact ? 2 : 3) * (tt + tg);
    const horizAvail = width / 2 - outerTracksPx - labelRingGap - elbowLen - labelColumnW - 4;
    const vertAvail = height / 2 - outerTracksPx - 24 - 14;
    const minR = Math.min(82, width * 0.215);
    r = Math.max(minR, Math.min(minDim * 0.305, horizAvail, vertAvail));
  }

  const cx = box.x + width / 2;
  const cy = box.y + height / 2;
  // Drag across bottom half (~3 o'clock to ~8 o'clock => well past bp 1,000 on 5,369 bp pET28a-eGFP)
  const startAngle = 0.25 * Math.PI;
  const endAngle = 0.72 * Math.PI;
  const sx = cx + r * Math.cos(startAngle);
  const sy = cy + r * Math.sin(startAngle);
  const mx = cx + r * Math.cos((startAngle + endAngle) / 2);
  const my = cy + r * Math.sin((startAngle + endAngle) / 2);
  const ex = cx + r * Math.cos(endAngle);
  const ey = cy + r * Math.sin(endAngle);

  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(mx, my, { steps: 6 });
  await page.mouse.move(ex, ey, { steps: 6 });
  await page.mouse.up();
}

test.describe("Issue #9 — Map <-> Sequence Selection & Scroll Sync", () => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  test.beforeEach(async ({ page }) => {
    consoleErrors.length = 0;
    pageErrors.length = 0;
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

  test("1. Split view: highlighting a region on Circular Map scrolls Sequence view", async ({
    page,
  }) => {
    const mapCanvas = page.locator('canvas[aria-label*="Circular plasmid map"]').first();
    const seqCanvas = page.locator('canvas[aria-label*="Double-stranded DNA sequence viewer"]').first();
    await expect(mapCanvas).toBeVisible();
    await expect(seqCanvas).toBeVisible();

    const before = await getVisibleBpRange(seqCanvas);
    expect(before.start).toBe(0);

    await dragCircularBackboneBottomArc(page, mapCanvas);

    const hudBtn = page.getByRole("button", { name: "Scroll to selection in Sequence view" });
    await expect(hudBtn).toBeVisible();

    // Wait for smooth scroll glide to settle past bp 1
    await expect
      .poll(async () => (await getVisibleBpRange(seqCanvas)).start, { timeout: 3000 })
      .toBeGreaterThan(200);
  });

  test("2. Map -> Sequence: starts at highlighted region instead of position 1", async ({
    page,
  }) => {
    const viewGroup = page.getByRole("group", { name: "Workbench layout view" });
    await viewGroup.getByRole("button", { name: "Map", exact: true }).click();
    await waitForCanvasReady(page);

    const mapCanvas = page.locator('canvas[aria-label*="Circular plasmid map"]').first();
    await expect(mapCanvas).toBeVisible();

    await dragCircularBackboneBottomArc(page, mapCanvas);

    const hudBtn = page.getByRole("button", { name: "Scroll to selection in Sequence view" });
    await expect(hudBtn).toBeVisible();
    const hudText = (await hudBtn.innerText()).replace(/[(),\s]/g, "");
    const selStart = Number(hudText.split("..")[0]) - 1;
    expect(selStart).toBeGreaterThan(500);

    // Switch Map -> Sequence
    await viewGroup.getByRole("button", { name: "Sequence", exact: true }).click();
    const seqCanvas = page.locator('canvas[aria-label*="Double-stranded DNA sequence viewer"]').first();
    await expect(seqCanvas).toBeVisible();

    await expect
      .poll(
        async () => {
          const range = await getVisibleBpRange(seqCanvas);
          return range.start <= selStart && selStart < range.end;
        },
        { timeout: 3000 },
      )
      .toBe(true);
  });

  test("3. Sequence -> Map -> Sequence: preserves last scroll location when nothing new is selected", async ({
    page,
  }) => {
    const viewGroup = page.getByRole("group", { name: "Workbench layout view" });
    await viewGroup.getByRole("button", { name: "Sequence", exact: true }).click();

    const seqCanvas = page.locator('canvas[aria-label*="Double-stranded DNA sequence viewer"]').first();
    await expect(seqCanvas).toBeVisible();
    await waitForCanvasReady(page);

    const seqBox = await seqCanvas.boundingBox();
    if (!seqBox) throw new Error("Sequence canvas bounding box missing");

    // Scroll down substantially via mouse wheel (well past bp 500)
    await page.mouse.move(seqBox.x + seqBox.width / 2, seqBox.y + seqBox.height / 2);
    for (let i = 0; i < 14; i++) {
      await page.mouse.wheel(0, 320);
      await page.waitForTimeout(35);
    }

    await expect
      .poll(async () => (await getVisibleBpRange(seqCanvas)).start, { timeout: 3000 })
      .toBeGreaterThan(500);
    await waitForCanvasReady(page);

    const scrolledBeforeLeave = await getVisibleBpRange(seqCanvas);
    expect(scrolledBeforeLeave.start).toBeGreaterThan(500);

    // Switch to Map view (no selection changes) and back to Sequence view
    await viewGroup.getByRole("button", { name: "Map", exact: true }).click();
    await waitForCanvasReady(page);
    await viewGroup.getByRole("button", { name: "Sequence", exact: true }).click();

    const seqCanvasAfter = page.locator('canvas[aria-label*="Double-stranded DNA sequence viewer"]').first();
    await expect(seqCanvasAfter).toBeVisible();

    await expect
      .poll(
        async () => {
          const restored = await getVisibleBpRange(seqCanvasAfter);
          return Math.abs(restored.start - scrolledBeforeLeave.start);
        },
        { timeout: 3000 },
      )
      .toBeLessThanOrEqual(140);
  });

  test("4. Split view with Linear Map: highlighting a region scrolls Sequence view", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Linear Map" }).click();
    const linearCanvas = page.locator('canvas[aria-label*="Linear map overview"]').first();
    const seqCanvas = page.locator('canvas[aria-label*="Double-stranded DNA sequence viewer"]').first();
    await expect(linearCanvas).toBeVisible();
    await expect(seqCanvas).toBeVisible();
    await waitForCanvasReady(page);

    const box = await linearCanvas.boundingBox();
    if (!box) throw new Error("Linear canvas bounding box missing");

    // Drag along empty lower brush zone on the right half (beyond bp 2,500)
    const y = box.y + box.height * 0.78;
    const x1 = box.x + box.width * 0.62;
    const x2 = box.x + box.width * 0.78;
    await page.mouse.move(x1, y);
    await page.mouse.down();
    await page.mouse.move((x1 + x2) / 2, y, { steps: 5 });
    await page.mouse.move(x2, y, { steps: 5 });
    await page.mouse.up();

    await expect(page.getByRole("button", { name: "Scroll to selection in Sequence view" })).toBeVisible();
    await expect
      .poll(async () => (await getVisibleBpRange(seqCanvas)).start, { timeout: 3000 })
      .toBeGreaterThan(500);
  });

  test("5. Clicking coordinate range in SelectionHud scrolls Sequence view back to selection", async ({
    page,
  }) => {
    const viewGroup = page.getByRole("group", { name: "Workbench layout view" });
    await viewGroup.getByRole("button", { name: "Sequence", exact: true }).click();
    const seqCanvas = page.locator('canvas[aria-label*="Double-stranded DNA sequence viewer"]').first();
    await expect(seqCanvas).toBeVisible();

    // Select T7 promoter and wait for initial scroll jump to bring it into view
    await page.locator("aside").last().getByText("T7 promoter", { exact: true }).first().click();
    const hudBtn = page.getByRole("button", { name: "Scroll to selection in Sequence view" });
    await expect(hudBtn).toBeVisible();
    const hudText = (await hudBtn.innerText()).replace(/[(),\s]/g, "");
    const selStart = Number(hudText.split("..")[0]) - 1;

    await expect
      .poll(
        async () => {
          const range = await getVisibleBpRange(seqCanvas);
          return range.start <= selStart && selStart < range.end;
        },
        { timeout: 3000 },
      )
      .toBe(true);

    // Scroll far away from the selection (up if feature is in lower half, down otherwise)
    const seqBox = await seqCanvas.boundingBox();
    if (!seqBox) throw new Error("Sequence canvas bounding box missing");
    const wheelDelta = selStart > 2000 ? -420 : 420;
    await page.mouse.move(seqBox.x + seqBox.width / 2, seqBox.y + seqBox.height / 2);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, wheelDelta);
      await page.waitForTimeout(30);
    }

    await expect
      .poll(
        async () => {
          const range = await getVisibleBpRange(seqCanvas);
          return selStart < range.start || selStart >= range.end;
        },
        { timeout: 3000 },
      )
      .toBe(true);

    // Clicking coordinate range in HUD returns viewport to the selection
    await hudBtn.click();
    await expect
      .poll(
        async () => {
          const range = await getVisibleBpRange(seqCanvas);
          return range.start <= selStart && selStart < range.end;
        },
        { timeout: 3000 },
      )
      .toBe(true);
  });
});
