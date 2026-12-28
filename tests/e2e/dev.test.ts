import { startWebDevServer } from "../../scripts/web-dev-server";
import { expect, test } from "./fixtures";

// The other tests use the built app. This one covers what `npm run dev` serves.
test("the dev server shows the queue and saves", async ({ page, server }) => {
  const vite = await startWebDevServer(3434, server.url);
  try {
    await page.goto("http://127.0.0.1:3434/");
    await expect(page.getByRole("heading", { level: 1, name: /Paris, Texas/ })).toBeVisible();
    await page.getByRole("button", { name: "Save and next" }).click();
    await expect(page.getByRole("heading", { level: 1, name: /In the Mood/ })).toBeVisible();
  } finally {
    await vite.close();
  }
});
