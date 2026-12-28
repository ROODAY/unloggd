import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { buildApp } from "../../src/server/app";
import { openDb } from "../../src/server/db";
import { DEMO_USER_ID, seedDemo } from "../../src/server/demo";
import { LetterboxdApiClient } from "../../src/server/letterboxd/apiClient";
import { LetterboxdApiService } from "../../src/server/letterboxd/apiService";
import { LetterboxdService } from "../../src/server/letterboxd/service";
import { PlexAccountClient } from "../../src/server/plex/client";
import { PlexService } from "../../src/server/plex/service";
import * as t from "../../src/server/schema";
import { createVault } from "../../src/server/secrets";
import { createSessions } from "../../src/server/sessions";
import { createStore } from "../../src/server/store";
import { startFakeLetterboxd } from "../support/fakeLetterboxd";

test("connects Letterboxd, sends films, and continues after an unconfirmed one", async ({ page, context }) => {
  const fake = await startFakeLetterboxd([
    { id: "paris", name: "Paris, Texas", releaseYear: 1984, tmdb: "10" },
    { id: "mood", name: "In the Mood for Love", releaseYear: 2000, tmdb: "20" },
  ]);
  const db = openDb(":memory:");
  seedDemo(db);
  for (const id of [1, 2]) db.update(t.movies).set({ tmdbId: id * 10 }).where(eq(t.movies.id, id)).run();
  const vault = createVault(randomBytes(32));
  const letterboxd = new LetterboxdService(db);
  const quick = async () => {};
  const api = new LetterboxdApiService(db, vault, new LetterboxdApiClient(fake.config, quick), letterboxd, quick);
  const plex = new PlexService(db, vault, new PlexAccountClient(), () => {});
  const sessions = createSessions(db);
  const app = buildApp({
    storeFor: (id) => createStore(db, id, Date.now, api.methodFor(id)),
    auth: { plex, letterboxd, sessions, api },
    staticDir: path.resolve("dist"),
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  try {
    await context.addCookies([{ name: "session", value: sessions.create(DEMO_USER_ID), url }]);
    await page.goto(`${url}/#/letterboxd`);
    await expect(page.getByText(/hasn’t been tested with real Letterboxd accounts/)).toBeVisible();
    await page.getByRole("button", { name: "Connect Letterboxd" }).click();
    await page.getByRole("link", { name: "Allow" }).click();
    await expect(page.getByText(/Connected as filmfan/)).toBeVisible();

    await page.getByRole("link", { name: "Queue", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Paris, Texas/ })).toBeVisible();
    await expect(page.getByText(/export can't include/)).toHaveCount(0);
    for (const next of [/In the Mood/, /Strangelove/, /Amélie/]) {
      await page.getByRole("button", { name: "Save and next" }).click();
      await expect(page.getByRole("heading", { level: 1, name: next })).toBeVisible();
    }
    expect(fake.state.entries).toEqual([]);

    fake.state.faults.push({ path: "POST /log-entries", status: 502 });
    await page.getByRole("link", { name: "Saved (3)" }).click();
    await page.getByRole("button", { name: "Send 3 films to Letterboxd" }).click();
    await expect(page.getByRole("heading", { name: "Sending stopped" })).toBeVisible();
    await expect(page.getByText(/didn't confirm “Paris, Texas”/)).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page.getByText(/: 2 films$/)).toBeVisible();
    await expect(page.getByText(/Not sent. Plex has no TMDB or IMDb ID/)).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /Strangelove/ })).not.toBeChecked();
    expect(fake.state.entries.map((e) => e.filmId)).toEqual(["paris", "mood"]);

    await page.getByRole("link", { name: "Letterboxd", exact: true }).click();
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByRole("button", { name: "Connect Letterboxd" })).toBeVisible();
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
    await fake.close();
  }
});
