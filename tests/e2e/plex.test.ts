import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { buildApp } from "../../src/server/app";
import { openDb } from "../../src/server/db";
import { LetterboxdService } from "../../src/server/letterboxd/service";
import { PlexAccountClient } from "../../src/server/plex/client";
import { PlexService } from "../../src/server/plex/service";
import { createVault } from "../../src/server/secrets";
import { createSessions } from "../../src/server/sessions";
import { createStore } from "../../src/server/store";
import { startFakePlex } from "../support/fakePlex";
import { sampleServers } from "../support/samplePlex";
import { makeExport } from "../support/zip";

test("signs in with Plex, syncs, and signs out", async ({ page }) => {
  const plex = await startFakePlex(sampleServers());
  const db = openDb(":memory:");
  const letterboxd = new LetterboxdService(db);
  const service = new PlexService(db, createVault(randomBytes(32)), new PlexAccountClient(plex.urls), (id) => letterboxd.rebuild(id), { allowHttp: true });
  const app = buildApp({
    storeFor: (id) => createStore(db, id),
    auth: { plex: service, letterboxd, sessions: createSessions(db) },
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

    await page.getByRole("link", { name: "Add your Letterboxd export" }).click();
    await page.getByLabel("Letterboxd export zip").setInputFiles({
      name: "export.zip",
      mimeType: "application/zip",
      buffer: makeExport([
        { name: "Paris, Texas", year: 1984, date: "2026-12-20" },
        { name: "Moonlight", year: 2016, rating: 3.5 },
        { name: "La Haine", year: 1996, date: "2026-11-30" },
      ]),
    });
    await expect(page.getByText(/Letterboxd has 3 of your films/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Not sure about 1 film" })).toBeVisible();
    await page.getByText("Show them").click();
    await expect(page.getByText(/La Haine 1995 on Plex, maybe La Haine 1996/)).toBeVisible();

    await page.getByRole("link", { name: "Queue", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Deleted Film/ })).toBeVisible();
    await page.getByRole("link", { name: "Add dates (1)" }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Moonlight/ })).toBeVisible();
    await expect(page.getByLabel("Watch date", { exact: true })).toHaveValue("2026-10-30");
    await expect(page.getByText(/Already on Letterboxd with no date/)).toBeVisible();
    await page.getByRole("button", { name: /Save/ }).click();
    await expect(page.getByRole("heading", { name: "No dates left to add" })).toBeVisible();

    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByLabel(/Home videos/).check();
    await expect(page.getByLabel(/Home videos/)).toBeChecked();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Sign in with Plex" })).toBeVisible();
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
    await plex.close();
  }
});
