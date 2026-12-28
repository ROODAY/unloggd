import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/server/app";
import { openDb, type Db } from "../../src/server/db";
import { DEMO_USER_ID, seedDemo } from "../../src/server/demo";
import { buildCsvFiles } from "../../src/server/letterboxd/importCsv";
import { rebuildQueue } from "../../src/server/queue";
import * as t from "../../src/server/schema";
import { createStore } from "../../src/server/store";
import type { Draft, ExportStatus, Submission } from "../../src/shared/types";

const draft: Draft = {
  addToDiary: true, watchDate: "2026-12-20", rewatch: false, rewatchTouched: false,
  rating: 4.5, like: false, review: "", spoilers: false, tags: ["unlogged"],
};
const entry = (patch: Partial<Submission> = {}, draftPatch: Partial<Draft> = {}): Submission => ({
  title: "Film", year: 2000, tmdbId: 1, imdbId: "tt1", holdReview: false, ...patch, draft: { ...draft, ...draftPatch },
});

/** Reads files the way Letterboxd's importer does: a backslash is only special before a quote. */
function readBack(csv: string): string[][] {
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const row = rows.at(-1)!;
    const char = csv[i]!;
    if (quoted && char === "\\" && csv[i + 1] === '"') row[row.length - 1] += csv[++i]!;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === ",") row.push("");
    else if (!quoted && char === "\n") rows.push([""]);
    else row[row.length - 1] += char;
  }
  return rows.slice(0, -1);
}

describe("the import file", () => {
  it("writes every column Letterboxd accepts from us", () => {
    const [file] = buildCsvFiles([entry({}, { rewatch: true, tags: ["a", "film club"], review: "Good" })], "x");
    expect(file!.name).toBe("unlogged-letterboxd-x.csv");
    expect(file!.content).toBe(
      'tmdbID,imdbID,Title,Year,Rating,WatchedDate,Rewatch,Tags,Review\n1,tt1,"Film",2000,4.5,2026-12-20,true,"a, film club","Good"\n',
    );
  });

  it("keeps commas, quotes, backslashes, line breaks and other scripts intact", () => {
    const reviews = ['She said "no", then left', "C:\\films\\", 'a \\" b', "one\ntwo\n\nthree", "映画 🎬 été <b>x</b>", "=1+1", "ends in slash \\"];
    const rows = readBack(buildCsvFiles(reviews.map((review) => entry({ title: '千と千尋, "Spirited"' }, { review })), "x")[0]!.content);
    expect(rows).toHaveLength(reviews.length + 1);
    expect(rows.slice(1).map((r) => r[8]!.trimEnd())).toEqual(reviews);
    expect(rows.every((r) => r.length === 9)).toBe(true);
    expect(rows[1]![2]).toBe('千と千尋, "Spirited"');
  });

  it("never lets a trailing backslash touch the closing quote", () => {
    expect(buildCsvFiles([entry({}, { review: "x\\" })], "x")[0]!.content).toContain('"x\\ "\n');
  });

  it("removes carriage returns and control characters", () => {
    expect(readBack(buildCsvFiles([entry({}, { review: "a\r\nb\u0000c" })], "x")[0]!.content)[1]![8]).toBe("a\nbc");
  });

  it("leaves out tags and rewatch without a date, and reviews that are held back", () => {
    const undated = entry({ tmdbId: null, imdbId: null, year: null }, { addToDiary: false, rewatch: true, review: "Hm", rating: null });
    const held = entry({ holdReview: true }, { review: "He was dead", spoilers: true });
    const rows = readBack(buildCsvFiles([undated, held], "x")[0]!.content);
    expect(rows[1]).toEqual(["", "", "Film", "", "", "", "", "", "Hm"]);
    expect(rows[2]![8]).toBe("");
  });

  it("splits by bytes, with a header in each file and no row lost or cut", () => {
    const entries = Array.from({ length: 40 }, (_, i) => entry({ title: `Film ${i}` }, { review: "映".repeat(20_000) }));
    const files = buildCsvFiles(entries, "x");
    expect(files.length).toBeGreaterThan(2);
    expect(files[0]!.name).toBe(`unlogged-letterboxd-x-part-1-of-${files.length}.csv`);
    for (const { content } of files) {
      expect(Buffer.byteLength(content)).toBeLessThanOrEqual(1_000_000);
      expect(content.startsWith("tmdbID,")).toBe(true);
    }
    expect(files.flatMap((f) => readBack(f.content).slice(1).map((r) => r[2]))).toEqual(entries.map((e) => e.title));
  });
});

it("splits after 1,900 films", () => {
  const files = buildCsvFiles(Array.from({ length: 1901 }, () => entry()), "x");
  expect(files.map((f) => readBack(f.content).length - 1)).toEqual([1900, 1]);
});

describe("exporting", () => {
  let db: Db;
  let store: ReturnType<typeof createStore>;
  let app: ReturnType<typeof buildApp>;
  const now = () => Date.parse("2026-12-28T12:00:00Z");

  beforeEach(() => {
    db = openDb(":memory:");
    seedDemo(db);
    store = createStore(db, DEMO_USER_ID, now);
    store.updateSettings({ timeZone: "America/New_York" });
    app = buildApp({ storeFor: () => store, demoUserId: DEMO_USER_ID });
  });
  const save = (id: number, patch: Partial<Draft> = {}) => store.act(id, "save", { ...store.getItem(id).draft, ...patch });
  const post = (url: string, payload: object = {}) => app.inject({ method: "POST", url, payload });
  const statusOf = (id: number) => store.getItem(id).status;
  const entries = () => db.select().from(t.letterboxdEntries).where(eq(t.letterboxdEntries.source, "app")).all();

  it("exports only the approved films that were chosen, and logs nothing until confirmed", async () => {
    save(1);
    save(2);
    expect((await post("/api/exports", { ids: [1, 3], includeSpoilers: false })).statusCode).toBe(409);
    const made = await post("/api/exports", { ids: [1], includeSpoilers: false });
    expect(made.json<ExportStatus>().batches[0]).toMatchObject({ status: "open", items: [{ title: "Paris, Texas", watchDate: "2026-12-20" }] });
    expect([statusOf(1), statusOf(2), statusOf(3)]).toEqual(["exported", "ready", "pending"]);
    expect(entries()).toEqual([]);

    const file = await app.inject("/api/exports/1/files/1");
    expect(file.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(file.headers["content-disposition"]).toBe('attachment; filename="unlogged-letterboxd-2026-12-28-1.csv"');
    expect(readBack(file.body)).toHaveLength(2);
    expect((await app.inject("/api/exports/1/files/2")).statusCode).toBe(404);
  });

  it("can't export or confirm the same film twice, or edit it once exported", async () => {
    const saved = store.getItem(1).draft;
    save(1);
    const body = { ids: [1, 1], includeSpoilers: false };
    expect((await post("/api/exports", body)).json<ExportStatus>().batches[0]!.items).toHaveLength(1);
    expect((await post("/api/exports", body)).statusCode).toBe(409);
    expect(() => store.saveDraft(1, saved)).toThrow(/already been submitted/);
    expect((await post("/api/exports/1/confirm", { failed: [] })).statusCode).toBe(200);
    expect((await post("/api/exports/1/confirm", { failed: [] })).statusCode).toBe(409);
    expect((await post("/api/exports/1/return")).statusCode).toBe(409);
    expect(entries()).toHaveLength(1);
    expect(statusOf(1)).toBe("logged");
  });

  it("puts films that didn't import back, with their drafts", async () => {
    save(1, { review: "Keep me" });
    save(2);
    store.batches.create([1, 2], false);
    const failed = store.batches.status().batches[0]!.items.find((i) => i.title === "Paris, Texas")!.id;
    expect((await post("/api/exports/1/confirm", { failed: [999] })).statusCode).toBe(422);
    expect((await post("/api/exports/1/confirm", { failed: [failed] })).statusCode).toBe(200);
    expect([statusOf(1), statusOf(2)]).toEqual(["ready", "logged"]);
    expect(store.getItem(1).draft.review).toBe("Keep me");
    expect(entries().map((e) => e.title)).toEqual(["In the Mood for Love"]);
  });

  it("returns a whole export", async () => {
    save(1);
    store.batches.create([1], false);
    expect((await post("/api/exports/1/return")).json<ExportStatus>().batches).toEqual([]);
    expect(statusOf(1)).toBe("ready");
    expect(entries()).toEqual([]);
  });

  it("holds spoiler reviews back unless asked, and lists them", () => {
    save(1, { review: "He was dead", spoilers: true, like: true });
    store.batches.create([1], false);
    expect(store.batches.status().batches[0]!.items[0]).toMatchObject({ spoilerReview: "He was dead", holdReview: true, like: true });
    expect(store.batches.files(1)[0]!.content).not.toContain("He was dead");
    store.batches.giveBack(1);
    store.batches.create([1], true);
    expect(store.batches.files(2)[0]!.content).toContain("He was dead");
  });

  it("warns about a film already in the diary on that date", () => {
    save(5, { watchDate: "2024-03-12" });
    save(1);
    expect(store.batches.status().conflicts).toEqual([5]);
  });

  it("keeps one user's exports from another", () => {
    save(1);
    store.batches.create([1], false);
    db.insert(t.users).values({ id: 2, name: "Other" }).run();
    const other = createStore(db, 2, now);
    expect(other.batches.status().batches).toEqual([]);
    for (const act of [() => other.batches.files(1), () => other.batches.confirm(1, []), () => other.batches.giveBack(1)]) {
      expect(act).toThrow(/doesn't exist/);
    }
    expect(() => other.batches.create([1], false)).toThrow();
  });

  it("doesn't offer a film again for plays that were visible when it was saved", () => {
    const film = db.insert(t.plexServers).values({ userId: 1, machineId: "m", name: "S", owned: true, token: "x" }).returning().get();
    const library = db.insert(t.libraries).values({ serverId: film.id, key: "1", title: "Movies", included: true }).returning().get();
    for (const id of [1, 3]) {
      db.insert(t.plexItems).values({ libraryId: library.id, ratingKey: String(id), movieId: id, lastViewedAt: 1 }).run();
    }
    save(1, { watchDate: "2020-01-01" });
    save(3, { addToDiary: false, watchDate: null });
    store.batches.create([1, 3], false);
    store.batches.confirm(1, []);
    rebuildQueue(db, 1);
    expect([statusOf(1), statusOf(3)]).toEqual(["logged", "logged"]);
    expect(store.getQueue().addDates).toEqual([]);

    const later = now() / 1000 + 5 * 86400;
    db.insert(t.plexWatches).values([{ userId: 1, movieId: 1, viewedAt: later }, { userId: 1, movieId: 3, viewedAt: later }]).run();
    rebuildQueue(db, 1);
    expect(statusOf(1)).toBe("pending");
    expect(store.getItem(1).draft).toMatchObject({ rewatch: true, watchDate: "2027-01-02" });
    expect(store.getQueue().addDates.map((i) => i.title)).toEqual([store.getItem(3).movie.title]);
  });
});
