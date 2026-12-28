import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/server/app";
import { openDb, type Db } from "../../src/server/db";
import { DEMO_USER_ID, seedDemo } from "../../src/server/demo";
import * as t from "../../src/server/schema";
import { createStore } from "../../src/server/store";
import type { Draft, QueueItem, QueueSummary } from "../../src/shared/types";

let db: Db;
let app: ReturnType<typeof buildApp>;
const now = () => Date.parse("2026-12-28T12:00:00Z");

beforeEach(() => {
  db = openDb(":memory:");
  seedDemo(db);
  const store = createStore(db, DEMO_USER_ID, now);
  store.updateSettings({ timeZone: "America/New_York" });
  app = buildApp({ storeFor: () => store, demoUserId: DEMO_USER_ID });
});

const item = async (id: number) => (await app.inject(`/api/items/${id}`)).json<QueueItem>();
const act = (id: number, action: string, draft?: Draft) =>
  app.inject({ method: "POST", url: `/api/items/${id}/action`, payload: { action, ...(draft && { draft }) } });
const put = (id: number, draft: unknown) =>
  app.inject({ method: "PUT", url: `/api/items/${id}/draft`, payload: draft as object });
const ids = (list: { id: number }[]) => list.map((i) => i.id);

describe("queue", () => {
  it("prefills a late-night watch on the local day", async () => {
    expect((await item(1)).draft).toMatchObject({ addToDiary: true, watchDate: "2026-12-20", rating: 4.5, tags: ["unlogged"] });
  });

  it("offers a rewatch when Letterboxd has an older entry", async () => {
    expect(await item(5)).toMatchObject({ letterboxdDates: ["2024-03-12"], draft: { rewatch: true } });
  });

  it("moves films between lists and back", async () => {
    await act(1, "skip");
    await act(2, "ignore");
    let queue = (await act(3, "save", (await item(3)).draft)).json<QueueSummary>();
    expect([ids(queue.skipped), ids(queue.ignored), ids(queue.ready)]).toEqual([[1], [2], [3]]);
    queue = (await act(2, "restore")).json();
    expect(queue.pending[0]!.id).toBe(2);
    queue = (await app.inject({ method: "POST", url: "/api/queue/restore-skipped" })).json();
    expect(queue.pending[0]!.id).toBe(1);
    expect(ids(queue.ready)).toEqual([3]);
  });

  it("keeps every draft field, including ones CSV can't carry", async () => {
    const draft: Draft = {
      ...(await item(1)).draft,
      like: true,
      spoilers: true,
      review: 'Quotes " and \\ and\nlines, 映画 <script>alert(1)</script>',
      tags: ["été", "film club"],
    };
    expect((await put(1, draft)).statusCode).toBe(200);
    expect((await item(1)).draft).toEqual(draft);
  });

  it("withdraws approval when a saved entry is edited", async () => {
    const { draft } = await item(1);
    await act(1, "save", draft);
    const queue = (await put(1, { ...draft, rating: 2 })).json<QueueSummary>();
    expect(queue.ready).toEqual([]);
    expect(queue.pending[0]!.id).toBe(1);
  });

  it("refuses to save a missing or future date", async () => {
    const { draft } = await item(1);
    expect((await act(1, "save", { ...draft, watchDate: null })).statusCode).toBe(422);
    expect((await act(1, "save", { ...draft, watchDate: "2026-12-29" })).statusCode).toBe(422);
    expect((await act(1, "save")).statusCode).toBe(400);
    expect((await item(1)).status).toBe("pending");
  });

  it("locks entries that have been submitted", async () => {
    const { draft } = await item(1);
    db.update(t.queueItems).set({ status: "exported" }).where(eq(t.queueItems.id, 1)).run();
    expect((await put(1, draft)).statusCode).toBe(409);
    expect((await act(1, "restore")).statusCode).toBe(409);
  });

  it("hides one user's films from another", async () => {
    db.insert(t.users).values({ id: 2, name: "Other" }).run();
    db.insert(t.settings).values({ userId: 2, tagEnabled: true, tagName: "x" }).run();
    const { draft } = await item(1);
    const other = createStore(db, 2, now);
    expect(other.getQueue().pending).toEqual([]);
    expect(() => other.getItem(1)).toThrow();
    expect(() => other.saveDraft(1, draft)).toThrow();
    expect(() => other.act(1, "ignore")).toThrow();
    expect((await item(1)).status).toBe("pending");
  });
});

describe("input checks", () => {
  it("rejects malformed drafts instead of converting them", async () => {
    const { draft } = await item(1);
    for (const bad of [
      { ...draft, rating: 3.3 },
      { ...draft, rating: "4" },
      { ...draft, rating: 0 },
      { ...draft, tags: ["a,b"] },
      { ...draft, extra: 1 },
      { rating: 4 },
    ]) {
      expect((await put(1, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await put(1, { ...draft, rating: null, watchDate: null })).statusCode).toBe(200);
  });

  it("returns 404 or 400 for bad IDs", async () => {
    expect((await app.inject("/api/items/999")).statusCode).toBe(404);
    expect((await app.inject("/api/items/abc")).statusCode).toBe(400);
  });

  it("checks settings and applies a new tag only to unedited films", async () => {
    const patch = (payload: object) => app.inject({ method: "PATCH", url: "/api/settings", payload });
    expect((await patch({ timeZone: "Mars/Base" })).statusCode).toBe(422);
    expect((await patch({ tagName: "a, b" })).statusCode).toBe(422);
    await put(1, (await item(1)).draft);
    expect((await patch({ tagName: " via plex " })).json().tagName).toBe("via plex");
    expect((await item(1)).draft.tags).toEqual(["unlogged"]);
    expect((await item(2)).draft.tags).toEqual(["via plex"]);
  });
});
