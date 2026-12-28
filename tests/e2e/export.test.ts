import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures";

test("exports saved films, and logs them once the import is confirmed", async ({ page }) => {
  await page.getByLabel("Review").fill('A "twist", then <b>dust</b>');
  await page.getByLabel("Contains spoilers").check();
  await page.getByRole("button", { name: "Save and next" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /In the Mood/ })).toBeVisible();
  await page.getByRole("button", { name: "Save and next" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Strangelove/ })).toBeVisible();
  await page.getByRole("button", { name: "Save and next" }).click();

  await page.getByRole("link", { name: "Saved (3)" }).click();
  await page.getByLabel(/Export Dr. Strangelove/).uncheck();
  await page.getByRole("button", { name: "Export 2 films" }).click();
  await expect(page.getByRole("heading", { name: /Waiting for you to import/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add these by hand on Letterboxd" })).toBeVisible();
  await page.getByText("Show review").click();
  await expect(page.getByText('A "twist", then <b>dust</b>')).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /^unlogged-letterboxd-[\d-]+\.csv$/ }).click()]);
  const csv = await readFile(await download.path(), "utf8");
  expect(csv.split("\n")).toHaveLength(4);
  expect(csv).toContain('"Paris, Texas",1984,4.5,2026-12-20');
  expect(csv).not.toContain("twist");

  await page.getByText("Show films").click();
  await page.getByRole("checkbox", { name: /In the Mood/ }).uncheck();
  await page.getByRole("button", { name: "1 film imported" }).click();
  await expect(page.getByRole("heading", { name: /Waiting for you to import/ })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Ready to export 2" })).toBeVisible();
  await expect(page.getByText(/: 1 film$/)).toBeVisible();
});

test("puts an export back, and starts films already in the diary unticked", async ({ page }) => {
  await page.goto("/#/item/5");
  await page.getByLabel("Watch date", { exact: true }).selectOption("custom");
  await page.getByLabel("Custom watch date").fill("2024-03-12");
  await page.getByRole("button", { name: "Save and next" }).click();
  await page.getByRole("link", { name: "Saved (1)" }).click();
  await expect(page.getByText(/Already in your diary on this date/)).toBeVisible();
  await expect(page.getByLabel("Export Amélie")).not.toBeChecked();
  await page.getByLabel("Export Amélie").check();
  await page.getByRole("button", { name: "Export 1 film" }).click();
  await page.getByRole("button", { name: "I didn’t import it" }).click();
  await expect(page.getByRole("heading", { name: "Ready to export 1" })).toBeVisible();
});
