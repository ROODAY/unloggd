import { expect, test } from "./fixtures";

for (const width of [360, 412]) {
  test(`works at ${width}px wide without sideways scrolling`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    const save = page.getByRole("button", { name: "Save and next" });
    for (const title of [/Paris, Texas/, /In the Mood/, /Dr. Strangelove/, /千と千尋/]) {
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await page.getByRole("button", { name: "Like" }).tap();
      // innerWidth grows along with overflowing content on phones, so compare with the real width.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      for (const name of ["Save and next", "Skip for now", "Back"]) {
        await expect(page.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
      }
      await save.tap();
    }
  });
}
