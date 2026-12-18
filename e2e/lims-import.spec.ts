import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { LimsDatabase } from "@pstash/lims-core";

const storageKey = "pstash.lims.v1";
const fileName = "replacement.lims.json";
const success = "Imported LIMS snapshot";

function registry(...names: string[]) {
  const db = new LimsDatabase();
  for (const name of names) db.registerEntity({ schemaIdOrPrefix: "OLG", name });
  return db;
}

const current = registry("Original A", "Original B").toJSON();
const incoming = registry("Replacement A", "Replacement B", "Replacement C");
const notebook = incoming.createNotebook({ title: "Imported notebook" });
incoming.createElnEntry({ notebookId: notebook.id, title: "Imported entry" });
const snapshot = incoming.toJSON();

const workspace = (page: Page) => page.getByRole("dialog", { name: /^pStash LIMS/ });
const preview = (page: Page) => page.getByRole("dialog", { name: "Import LIMS snapshot?" });
const updateCount = (page: Page) =>
  page.evaluate(() => performance.getEntriesByName("lims-update", "mark").length);

async function openWorkspace(page: Page) {
  await page.getByRole("button", { name: "Open LIMS Registry, Inventory and ELN" }).click();
  await expect(workspace(page)).toBeVisible();
}

async function chooseFile(page: Page, contents = snapshot) {
  const chooser = page.waitForEvent("filechooser");
  await workspace(page).getByTitle("Import LIMS JSON snapshot").click();
  await (await chooser).setFiles({
    name: fileName,
    mimeType: "application/json",
    buffer: Buffer.from(contents),
  });
}

async function expectUnchanged(page: Page) {
  expect(await updateCount(page)).toBe(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(current);
  await expect(workspace(page).getByRole("row", { name: /Original A/ })).toBeVisible();
  await expect(workspace(page).getByRole("row", { name: /Replacement A/ })).toHaveCount(0);
  await expect(page.getByText(success, { exact: true })).toHaveCount(0);
}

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
  await page.addInitScript(({ key, initial }) => {
    localStorage.setItem("pstash.prefs.v1", JSON.stringify({ quickStartDismissed: true }));
    if (!localStorage.getItem(key)) localStorage.setItem(key, initial);
  }, { key: storageKey, initial: current });
  await page.goto("/");
  await openWorkspace(page);
  await page.evaluate(() => {
    window.addEventListener("pstash:lims-updated", () => performance.mark("lims-update"));
  });
});

test.afterEach(() => {
  expect(pageErrors, `Uncaught page errors:\n${pageErrors.join("\n")}`).toEqual([]);
  expect(consoleErrors, `Console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
});

test("previews the file and counts, then allows Cancel, Escape and same-file import", async ({ page }) => {
  const dialog = preview(page);
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  const replace = dialog.getByRole("button", { name: "Replace workspace" });
  await chooseFile(page);
  await expect(cancel).toBeFocused();
  await expect(dialog).toContainText(fileName);
  await expect(dialog.getByRole("columnheader", { name: "Current" })).toBeVisible();
  await expect(dialog.getByRole("columnheader", { name: "Incoming" })).toBeVisible();
  await expect(dialog.getByRole("row", { name: "Registry entries 2 3" })).toBeVisible();
  await expect(dialog.getByRole("row", { name: "Containers 0 0" })).toBeVisible();
  await expect(dialog.getByRole("row", { name: "ELN entries 0 1" })).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download current snapshot" }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  const backup = JSON.parse(await readFile(downloadPath!, "utf8"));
  expect(backup.entities).toEqual(JSON.parse(current).entities);
  await expectUnchanged(page);

  await cancel.click();
  await expect(dialog).toBeHidden();
  await expectUnchanged(page);
  await expect(workspace(page).locator('input[type="file"][accept*=".lims.json"]')).toHaveValue("");

  await chooseFile(page);
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(replace).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Close confirmation dialog" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(replace).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(workspace(page).getByTitle("Import LIMS JSON snapshot")).toBeFocused();
  await expectUnchanged(page);

  await chooseFile(page);
  await replace.click();
  await expect(page.getByText(success, { exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(workspace(page).getByRole("row", { name: /Replacement A/ })).toBeVisible();
  expect(await updateCount(page)).toBe(1);
  await page.reload();
  await openWorkspace(page);
  await expect(workspace(page).getByRole("row", { name: /Replacement/ })).toHaveCount(3);
  await expect(workspace(page).getByRole("row", { name: /Original/ })).toHaveCount(0);
});

test("a quota error preserves the active registry and allows retry without reselecting", async ({ page }) => {
  await chooseFile(page);
  const dialog = preview(page);
  await expect(dialog).toBeVisible();
  await page.evaluate((key) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key) {
        Storage.prototype.setItem = setItem;
        throw new DOMException("Storage full", "QuotaExceededError");
      }
      setItem.call(this, name, value);
    };
  }, storageKey);

  const replace = dialog.getByRole("button", { name: "Replace workspace" });
  await replace.click();
  await expect(dialog.getByRole("alert")).toContainText("Could not save LIMS snapshot");
  await expectUnchanged(page);
  await replace.click();
  await expect(page.getByText(success, { exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(workspace(page).getByRole("row", { name: /Replacement A/ })).toBeVisible();
  expect(await updateCount(page)).toBe(1);
});

test("invalid JSON reports an error without offering replacement", async ({ page }) => {
  await chooseFile(page, "{");
  await expect(page.getByText("Invalid LIMS snapshot file", { exact: true })).toBeVisible();
  await expect(preview(page)).toBeHidden();
  await expectUnchanged(page);
});
