import { expect, test } from "./fixtures";


const heading = (page: import("@playwright/test").Page, name: RegExp) => page.getByRole("heading", { level: 1, name });

test("logs a film using only the keyboard", async ({ page }) => {
  await expect(page.getByLabel("Watch date", { exact: true })).toHaveValue("2026-12-20");
  const rating = page.getByRole("slider", { name: "Rating" });
  await expect(rating).toHaveAttribute("aria-valuenow", "4.5");
  await page.keyboard.press("4");
  await page.keyboard.press("4");
  await expect(rating).toHaveAttribute("aria-valuenow", "3.5");
  await page.keyboard.press("l");
  await page.keyboard.press("r");
  await page.keyboard.type("Lonely, 1 lovely \"road\" film");
  await page.keyboard.press("Escape");
  await page.keyboard.press("t");
  await page.keyboard.type("proj");
  await page.keyboard.press("Tab");
  await page.keyboard.type("half typed");
  await page.keyboard.press("Control+Enter");
  await expect(heading(page, /In the Mood for Love/)).toBeFocused();

  await page.keyboard.press("b");
  await expect(heading(page, /Paris, Texas/)).toBeVisible();
  await expect(page.getByLabel("Review")).toHaveValue("Lonely, 1 lovely \"road\" film");
  for (const tag of ["unlogged", "projector", "half typed"]) {
    await expect(page.getByRole("button", { name: `Remove tag ${tag}` })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Like" })).toHaveAttribute("aria-pressed", "true");
});

test("keeps a draft when the tab closes before autosave runs", async ({ page, context }) => {
  // Stop the first tab reaching the server, so only its browser copy can survive.
  await page.route("**/draft", (route) => route.abort());
  await page.getByLabel("Review").fill("Half a thought");
  await page.close();
  const again = await context.newPage();
  await again.goto("/");
  await expect(again.getByLabel("Review")).toHaveValue("Half a thought");
  const onServer = async () => (await (await again.request.get("/api/items/1")).json()).draft.review;
  await expect.poll(onServer).toBe("Half a thought");
});

test("keeps a draft when the server can't be reached", async ({ page }) => {
  await page.route("**/draft", (route) => route.abort());
  await page.getByLabel("Review").fill("Offline");
  await expect(page.getByText(/Draft not saved to the server/)).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("alert")).toContainText("haven't reached the server");
  await page.unroute("**/draft");
  await page.reload();
  await expect(page.getByLabel("Review")).toHaveValue("Offline");
});

test("watched before follows the date until it is set by hand", async ({ page }) => {
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(heading(page, /In the Mood for Love/)).toBeVisible();
  const before = page.getByLabel("I’ve watched this before");
  const date = page.getByLabel("Watch date", { exact: true });
  await expect(before).toBeChecked();
  await date.selectOption("2023-11-04");
  await expect(before).not.toBeChecked();
  await date.selectOption("2025-02-14");
  await expect(before).toBeChecked();
  await before.uncheck();
  await date.selectOption("2026-12-13");
  await expect(before).not.toBeChecked();
  await date.selectOption("none");
  await expect(before).toHaveCount(0);
  await expect(page.getByLabel("Add to your diary?")).not.toBeChecked();
});

test("rates in half stars with the mouse", async ({ page }) => {
  const rating = page.getByRole("slider", { name: "Rating" });
  const box = (await rating.boundingBox())!;
  await rating.click({ position: { x: box.width * 0.25, y: 10 } });
  await expect(rating).toHaveAttribute("aria-valuenow", "1.5");
  await rating.click({ position: { x: box.width * 0.35, y: 10 } });
  await expect(rating).toHaveAttribute("aria-valuenow", "2");
  await page.getByRole("button", { name: "Clear rating" }).click();
  await expect(rating).toHaveAttribute("aria-valuetext", "No rating");
});

test("asks for a date before saving a custom one", async ({ page }) => {
  await page.getByLabel("Watch date", { exact: true }).selectOption("custom");
  await page.getByRole("button", { name: "Save and next" }).click();
  await expect(page.getByRole("alert")).toContainText("Pick a watch date");
  await page.getByLabel("Custom watch date").fill("2026-12-01");
  await page.getByRole("button", { name: "Save and next" }).click();
  await expect(heading(page, /In the Mood/)).toBeVisible();
});

test("undoes an ignore, and spoilers need review text", async ({ page }) => {
  await expect(page.getByLabel("Contains spoilers")).toHaveCount(0);
  await page.getByLabel("Review").fill("x");
  await page.getByLabel("Contains spoilers").check();
  await page.getByRole("button", { name: "Ignore permanently" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(heading(page, /Paris, Texas/)).toBeVisible();
  await expect(page.getByLabel("Contains spoilers")).toBeChecked();
});

test("reaches the end and goes through skipped films again", async ({ page }) => {
  const queue = await (await page.request.get("/api/queue")).json();
  for (const item of queue.pending) {
    await expect(heading(page, /./)).toContainText(item.title);
    await page.keyboard.press("s");
  }
  await expect(page.getByText("You’re all caught up")).toBeVisible();
  await page.getByRole("button", { name: "Go through skipped films" }).click();
  await expect(heading(page, /Paris, Texas/)).toBeVisible();
});

test("changes the tag and time zone in settings", async ({ page }) => {
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByLabel("Time zone")).toHaveValue("America/New_York");
  await page.getByLabel("Time zone").selectOption("Asia/Tokyo");
  await page.getByLabel("Tag name").fill("via plex");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await page.getByRole("link", { name: "Queue" }).click();
  await expect(page.getByLabel("Watch date", { exact: true })).toHaveValue("2026-12-21");
  await expect(page.getByRole("button", { name: "Remove tag via plex" })).toBeVisible();
});

test("offers the last viewed date when there is no play history", async ({ page }) => {
  await page.goto("/#/item/4");
  await expect(page.getByLabel("Add to your diary?")).not.toBeChecked();
  await page.getByRole("button", { name: "Use that date" }).click();
  await expect(page.getByLabel("Watched on")).toBeChecked();
  await expect(page.getByLabel("Watch date", { exact: true })).toHaveValue("2026-11-30");
});
