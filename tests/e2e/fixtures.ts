import type { AddressInfo } from "node:net";
import path from "node:path";
import { test as base } from "@playwright/test";
import { buildApp } from "../../src/server/app";
import { openDb, type Db } from "../../src/server/db";
import { DEMO_USER_ID, seedDemo } from "../../src/server/demo";
import { createStore } from "../../src/server/store";

/** Each worker runs its own server and in-memory database, so tests can run side by side. */
export const test = base.extend<{ fresh: void }, { server: { db: Db; url: string } }>({
  server: [
    async ({}, use) => {
      const db = openDb(":memory:");
      const app = buildApp({ storeFor: (id) => createStore(db, id), demoUserId: DEMO_USER_ID, staticDir: path.resolve("dist") });
      await app.listen({ port: 0, host: "127.0.0.1" });
      await use({ db, url: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` });
      // Idle browser connections would otherwise hold this up for over a minute.
      app.server.closeAllConnections();
      await app.close();
    },
    { scope: "worker" },
  ],
  baseURL: async ({ server }, use) => use(server.url),
  fresh: [
    async ({ server, page }, use) => {
      seedDemo(server.db);
      await page.goto("/");
      await page.getByRole("heading", { name: /Paris, Texas/ }).waitFor();
      await use();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
