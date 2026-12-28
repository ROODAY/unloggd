import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { buildApp } from "../../src/server/app";
import { openDb } from "../../src/server/db";
import { PlexAccountClient } from "../../src/server/plex/client";
import { PlexService } from "../../src/server/plex/service";
import { createVault } from "../../src/server/secrets";
import { createSessions } from "../../src/server/sessions";
import { createStore } from "../../src/server/store";
import { startFakePlex } from "../support/fakePlex";
import { sampleServers } from "../support/samplePlex";

test("signs in with Plex, syncs, and signs out", async ({ page }) => {
  const plex = await startFakePlex(sampleServers());
  const db = openDb(":memory:");
  const service = new PlexService(db, createVault(randomBytes(32)), new PlexAccountClient(plex.urls), { allowHttp: true });
  const app = buildApp({
    storeFor: (id) => createStore(db, id),
    auth: { plex: service, sessions: createSessions(db) },
    staticDir: path.resolve("dist"),
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  try {
    await page.goto(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}/`);
    await page.getByRole("button", { name: "Sign in with Plex" }).click();
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Paris, Texas/ })).toBeVisible();
    await expect(page.getByLabel("Watch date", { exact: true })).toHaveValue("2026-12-20");
    await expect(page.getByText(/Checked Plex/)).toBeVisible();

    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByLabel(/Home videos/).check();
    await expect(page.getByLabel(/Home videos/)).toBeChecked();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Sign in with Plex" })).toBeVisible();
  } finally {
    await app.close();
    await plex.close();
  }
});
