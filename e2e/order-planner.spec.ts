import fs from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

function dna(n: number, seed: number): string {
  let x = seed;
  let s = "";
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    s += "ACGT"[(x >> 16) & 3];
  }
  return s;
}

/**
 * Minimal pure-Node Stored (method 0) ZIP parser to independently verify downloaded ZIP bundles.
 */
function parseStoredZip(buf: Buffer): Record<string, string> {
  if (buf.length < 22) {
    throw new Error(`ZIP buffer too short: ${buf.length} bytes`);
  }
  const eocdOffset = buf.length - 22;
  if (buf.readUInt32LE(eocdOffset) !== 0x06054b50) {
    throw new Error("Missing ZIP EOCD signature");
  }
  const expectedCount = buf.readUInt16LE(eocdOffset + 8);
  const out: Record<string, string> = {};
  let pos = 0;
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50) {
    const method = buf.readUInt16LE(pos + 8);
    if (method !== 0) {
      throw new Error(`Unexpected ZIP compression method: ${method}`);
    }
    const compSize = buf.readUInt32LE(pos + 18);
    const uncompSize = buf.readUInt32LE(pos + 22);
    if (compSize !== uncompSize) {
      throw new Error(`Stored ZIP size mismatch: ${compSize} != ${uncompSize}`);
    }
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const name = buf.subarray(pos + 30, pos + 30 + nameLen).toString("utf8");
    const dataStart = pos + 30 + nameLen + extraLen;
    out[name] = buf.subarray(dataStart, dataStart + compSize).toString("utf8");
    pos = dataStart + compSize;
  }
  expect(Object.keys(out).length).toBe(expectedCount);
  return out;
}

async function waitForAppReady(page: Page) {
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
    await waitForAppReady(page);
  }
}

async function openOrderPlanner(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Open Scientific Studios" }).click();
  await page.getByRole("menuitem", { name: "Order Planner (IDT / Twist)" }).click();
  const dialog = page.getByRole("dialog", { name: "IDT & Twist Order Planner" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("IDT & Twist Order Planner Modal", () => {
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
    await waitForAppReady(page);
    await dismissQuickStartIfOpen(page);
  });

  test.afterEach(() => {
    expect(pageErrors, `Uncaught page errors:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `Console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
  });

  test("1. Experiment Planner: Load Sample Plan -> Plan Orders -> Download All (.zip) -> Cloning & Workspace import", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const dialog = await openOrderPlanner(page);

    await expect(dialog.getByTestId("order-offline-banner")).toContainText("Offline deterministic planner");

    await dialog.getByRole("button", { name: "Load Sample Plan" }).click();
    await expect(dialog.getByLabel("Construct ID row 1")).toHaveValue("SAMPLE_PCR_1");

    await dialog.getByRole("button", { name: "Plan Orders" }).click();
    const results = dialog.getByTestId("plan-results");
    await expect(results).toBeVisible();
    await expect(results).toContainText("no problems");
    await expect(results).toContainText("idt_oligos.csv");
    await expect(results).toContainText("twist_gene_fragments.csv");
    await expect(results).toContainText("order_summary.md");

    const [zipDownload] = await Promise.all([
      page.waitForEvent("download"),
      results.getByRole("button", { name: "Download All (.zip)" }).click(),
    ]);
    expect(zipDownload.suggestedFilename()).toBe("pstash_order_plan.zip");
    const zipPath = await zipDownload.path();
    expect(zipPath).toBeTruthy();
    const zipEntries = parseStoredZip(fs.readFileSync(zipPath!));
    expect(Object.keys(zipEntries)).toEqual(
      expect.arrayContaining([
        "pstash_order_plan/idt_oligos.csv",
        "pstash_order_plan/twist_gene_fragments.csv",
        "pstash_order_plan/expected_gel.svg",
        "pstash_order_plan/order_summary.md",
      ]),
    );
    expect(zipEntries["pstash_order_plan/twist_gene_fragments.csv"]).toContain("SAMPLE_GIBSON_1_insert1");
    expect(zipEntries["pstash_order_plan/expected_gel.svg"]).toContain("<svg");

    await results.getByRole("button", { name: "Copy" }).first().click();
    await expect(results.getByRole("button", { name: "Copied" }).first()).toBeVisible();

    await results.getByRole("tab", { name: "Reused Stock" }).click();
    await expect(results.getByRole("table", { name: "Reused stock" })).toContainText("REUSE_CANDIDATE");

    await results.getByRole("tab", { name: "PCR Reactions" }).click();
    await expect(results.getByRole("table", { name: "PCR reactions" })).toContainText("SAMPLE_PCR_1");

    await results.getByRole("tab", { name: "Cloning & Gel" }).click();
    await expect(results.getByRole("table", { name: "Cloning summary" })).toContainText("SAMPLE_GIBSON_1");
    await expect(results.getByAltText("Expected diagnostic digest gel")).toBeVisible();

    await results.getByRole("button", { name: "Add Assembled Constructs to Workspace" }).click();
    await results.getByRole("button", { name: "SAMPLE_GIBSON_1" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole("tab", { name: /SAMPLE_GIBSON_1/, selected: true })).toBeVisible();
  });

  test("2. Import Past Orders: blocks formula names and deduplicates imported oligos and fragments", async ({
    page,
  }) => {
    const dialog = await openOrderPlanner(page);
    await dialog.getByRole("tab", { name: "Import Past Orders" }).click();

    const csv = [
      "Name,Sequence",
      "e2e_new_oligo,ACGTACGTACGTACGTACGTACGT",
      `e2e_new_frag,${dna(360, 77)}`,
      "=cmd|calc,GCTAGCTAGCTAGCTAGCTAGCTA",
    ].join("\n");
    await dialog.getByLabel("Order sheet text").fill(csv);

    const preview = dialog.getByRole("table", { name: "Import preview" });
    await expect(preview).toBeVisible();
    await expect(preview.locator("tr", { hasText: "e2e_new_oligo" })).toContainText("New");
    await expect(preview.locator("tr", { hasText: "e2e_new_frag" })).toContainText("New");
    await expect(preview.locator("tr", { hasText: "=cmd|calc" })).toContainText(
      "Name starts with a formula character",
    );

    await dialog.getByRole("button", { name: "Import New Oligos to Freezer" }).click();
    await dialog.getByRole("button", { name: "Import New Fragments to Vault" }).click();

    await expect(preview.locator("tr", { hasText: "e2e_new_oligo" })).toContainText("Already in workspace");
    await expect(preview.locator("tr", { hasText: "e2e_new_frag" })).toContainText("Already in workspace");
    await expect(preview.locator("tr", { hasText: "=cmd|calc" })).toContainText(
      "Name starts with a formula character",
    );
  });

  test("3. Export Vendor Sheet: downloads validated CSV and enforces fail-closed oPools gate", async ({
    page,
  }) => {
    const dialog = await openOrderPlanner(page);
    await dialog.getByRole("tab", { name: "Export Vendor Sheet" }).click();

    const picker = dialog.getByRole("group", { name: "Items to export" });
    await picker.locator('input[type="checkbox"]').first().check();

    await expect(dialog.getByText("idt_oligos.csv")).toBeVisible();

    const [csvDownload] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Download idt_oligos.csv" }).click(),
    ]);
    expect(csvDownload.suggestedFilename()).toBe("idt_oligos.csv");
    const csvPath = await csvDownload.path();
    expect(csvPath).toBeTruthy();
    const csvText = fs.readFileSync(csvPath!, "utf8");
    expect(csvText.startsWith("Name,Sequence,Scale,Purification")).toBe(true);

    await dialog.getByLabel("Vendor format").selectOption("idt_opools_csv");
    await expect(dialog.getByRole("alert")).toContainText("Pool name is required for oPools");
  });

  test("4. Limit Check (Twist & IDT): screens Twist fragments, downloads TSV, and classifies IDT oligos", async ({
    page,
  }) => {
    const dialog = await openOrderPlanner(page);
    await dialog.getByRole("tab", { name: "Limit Check (Twist & IDT)" }).click();

    await expect(dialog.getByTestId("limits-note")).toBeVisible();

    const twistSeqs = [
      ">twist_ok",
      dna(400, 9),
      ">twist_too_short",
      "ACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT",
    ].join("\n");
    await dialog.getByLabel("Sequences to check").fill(twistSeqs);

    const resultsTable = dialog.getByRole("table", { name: "Limit check results" });
    await expect(resultsTable.locator("tr", { hasText: "twist_ok" })).toContainText("PASS");
    await expect(resultsTable.locator("tr", { hasText: "twist_too_short" })).toContainText("FAIL");

    const [tsvDownload] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Download TSV report" }).click(),
    ]);
    expect(tsvDownload.suggestedFilename()).toBe("twist_limits_check.tsv");
    const tsvPath = await tsvDownload.path();
    expect(tsvPath).toBeTruthy();
    const tsvText = fs.readFileSync(tsvPath!, "utf8");
    expect(tsvText).toContain("avg_GC_pct");
    expect(tsvText).toContain("twist_ok");

    await dialog.getByRole("group", { name: "Vendor" }).getByRole("button", { name: "IDT" }).click();
    await dialog.getByLabel("Limit kind").selectOption("oligo");
    await dialog.getByLabel("Sequences to check").fill([
      ">std_24",
      "ACGTACGTACGTACGTACGTACGT",
      ">ultra_65",
      `${"ACGT".repeat(16)}A`,
    ].join("\n"));

    await expect(resultsTable.locator("tr", { hasText: "std_24" })).toContainText("standard");
    await expect(resultsTable.locator("tr", { hasText: "ultra_65" })).toContainText("ultramer");
  });
});
