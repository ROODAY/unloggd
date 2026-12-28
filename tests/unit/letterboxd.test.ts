import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/server/app";
import { openDb, type Db } from "../../src/server/db";
import { parseCsv } from "../../src/server/letterboxd/csv";
import { readExport } from "../../src/server/letterboxd/export";
import { parseFeed } from "../../src/server/letterboxd/feed";
import { matchFilms, toFilmKey } from "../../src/server/letterboxd/match";
import { LetterboxdService } from "../../src/server/letterboxd/service";
import { PlexAccountClient } from "../../src/server/plex/client";
import { PlexService } from "../../src/server/plex/service";
import * as t from "../../src/server/schema";
import { createVault } from "../../src/server/secrets";
import { createSessions } from "../../src/server/sessions";
import { createStore } from "../../src/server/store";
import { titleKey } from "../../src/shared/titles";
import { startFakePlex, type FakePlex } from "../support/fakePlex";
import { at, sampleServers } from "../support/samplePlex";
import { makeExport, makeZip } from "../support/zip";

describe("reading an export", () => {
  it("parses quotes, commas, line breaks and a byte order mark", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n\r\nz,\r\n')).toEqual([
      { a: 'x, "y"', b: "1\n2" },
      { a: "z", b: "" },
    ]);
  });

  it("gives one entry per diary date, and one undated entry for other films", () => {
    const data = readExport(
      makeExport([
        { name: 'The "Best", Film', year: 2001, date: "2024-01-01", rating: 4.5, tags: "cinema, home" },
        { name: 'The "Best", Film', year: 2001, date: "2025-01-01", tags: "home" },
        { name: "千と千尋の神隠し", year: 2001, rating: 3 },
      ]),
    );
    expect(data.entries.map((e) => [e.title, e.watchedDate, e.rating])).toEqual([
      ['The "Best", Film', "2024-01-01", 4.5],
      ['The "Best", Film', "2025-01-01", null],
      ["千と千尋の神隠し", null, 3],
    ]);
    expect(Object.fromEntries(data.tags)).toEqual({ cinema: 1, home: 2 });
  });

  it("explains files it can't read", () => {
    expect(() => readExport(Buffer.from("hello"))).toThrow(/isn't a zip/);
    expect(() => readExport(makeZip({ "other.csv": "a" }))).toThrow(/doesn't look like/);
    const broken = makeExport([{ name: "A", year: 2000 }]);
    expect(() => readExport(broken.subarray(0, broken.length - 60))).toThrow(/damaged/);
    broken.fill(0xff, 60, 110);
    expect(() => readExport(broken)).toThrow(/damaged/);
  });
});

it("reads diary entries from the public feed, and leaves out lists", () => {
  const xml = `<rss><channel>
    <item><title>x</title><link>https://letterboxd.com/me/film/a/</link><letterboxd:watchedDate>2026-12-25</letterboxd:watchedDate>
      <letterboxd:filmTitle>Fast &amp; Furious &#39;09</letterboxd:filmTitle><letterboxd:filmYear>2009</letterboxd:filmYear>
      <letterboxd:memberRating>4.0</letterboxd:memberRating><tmdb:movieId>13804</tmdb:movieId></item>
    <item><title>A list</title><link>https://letterboxd.com/me/list/b/</link></item></channel></rss>`;
  expect(parseFeed(xml)).toEqual([
    { title: "Fast & Furious '09", year: 2009, tmdbId: 13804, uri: "https://letterboxd.com/me/film/a/", watchedDate: "2026-12-25", rating: 4 },
  ]);
});

describe("matching", () => {
  const plex = (id: number, title: string, year: number | null, tmdbId: number | null = null) => ({ id, title, titleKey: titleKey(title), year, tmdbId });
  const logged = (title: string, year: number | null, tmdbId: number | null = null) => ({
    title, titleKey: titleKey(title), year, tmdbId, uri: null, filmKey: toFilmKey(titleKey(title), year),
  });
  const run = (...args: Parameters<typeof matchFilms>) => {
    const { matches, questions } = matchFilms(...args);
    return { matches: [...matches.values()], asked: questions.map((q) => q.movie.id) };
  };

  it("accepts an ID, or an exact title and year", () => {
    expect(run([plex(1, "Amélie", 2001)], [logged("Amelie", 2001)], [])).toEqual({ matches: [1], asked: [] });
    expect(run([plex(1, "Le Fabuleux Destin", 2002, 194)], [logged("Amélie", 2001, 194)], [])).toEqual({ matches: [1], asked: [] });
  });

  it("asks about near misses, and stays quiet about unrelated films", () => {
    expect(run([plex(1, "Moonlight", 2017)], [logged("Moonlight", 2016)], [])).toEqual({ matches: [], asked: [1] });
    expect(run([plex(1, "Birdman", 2014)], [logged("Birdman or (The Unexpected Virtue of Ignorance)", 2014)], []).asked).toEqual([1]);
    expect(run([plex(1, "Pinocchio", 2022)], [logged("Pinocchio", 1940)], [])).toEqual({ matches: [], asked: [] });
    expect(run([plex(1, "Star Wars Clone Wars", null)], [logged("Star Wars", 1977)], [])).toEqual({ matches: [], asked: [] });
    expect(run([plex(1, "Heat", 1995)], [logged("Casino", 1995)], [])).toEqual({ matches: [], asked: [] });
  });

  it("never joins films whose IDs differ, or picks between two exact matches", () => {
    expect(run([plex(1, "Pinocchio", 2022, 1)], [logged("Pinocchio", 2022, 2)], [])).toEqual({ matches: [], asked: [] });
    expect(run([plex(1, "Pinocchio", 2022, 1), plex(2, "Pinocchio", 2022, 2)], [logged("Pinocchio", 2022)], [])).toEqual({ matches: [], asked: [1, 2] });
  });

  it("follows the user's answers", () => {
    const film = logged("Moonlight", 2016);
    const answer = (same: boolean) => [{ movieId: 1, filmKey: film.filmKey, same }];
    expect(run([plex(1, "Moonlight", 2017)], [film], answer(true))).toEqual({ matches: [1], asked: [] });
    expect(run([plex(1, "Moonlight", 2017)], [film], answer(false))).toEqual({ matches: [], asked: [] });
  });
});

describe("the queue", () => {
  let db: Db;
  let plex: FakePlex;
  let service: PlexService;
  let letterboxd: LetterboxdService;
  let userId: number;
  let store: ReturnType<typeof createStore>;

  beforeEach(async () => {
    db = openDb(":memory:");
    plex = await startFakePlex(sampleServers());
    letterboxd = new LetterboxdService(db, "http://feed.test");
    service = new PlexService(db, createVault(randomBytes(32)), new PlexAccountClient(plex.urls), (id) => letterboxd.rebuild(id), { allowHttp: true, claimRetryMs: 1 });
    const { secret } = (await service.startSignIn("http://localhost/"))!;
    plex.state.approve();
    userId = (await service.finishSignIn(secret))!;
    await service.sync(userId);
    store = createStore(db, userId);
    store.updateSettings({ timeZone: "America/New_York" });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await plex.close();
  });

  const add = (rows: Parameters<typeof makeExport>[0]) => letterboxd.importExport(userId, makeExport(rows));
  const pending = () => store.getQueue().pending.map((i) => i.title);
  const addDates = () => store.getQueue().addDates.map((i) => i.title);

  it("drops logged films, including those watched the day before or without a certain date", async () => {
    add([
      { name: "Paris, Texas", year: 1984, date: "2026-12-19", tags: "35mm" },
      { name: "La Haine", year: 1995 },
    ]);
    expect(pending()).toEqual(["Moonlight", "Deleted Film"]);
    expect(addDates()).toEqual([]);
    expect(db.select().from(t.tags).all().map((r) => r.name)).toEqual(["35mm"]);
    await service.sync(userId);
    expect(pending()).toEqual(["Moonlight", "Deleted Film"]);
  });

  it("offers a later watch as a rewatch, unless that's turned off", () => {
    add([{ name: "Paris, Texas", year: 1984, date: "2026-12-18" }]);
    expect(pending()[0]).toBe("Paris, Texas");
    expect(store.getItem(store.getQueue().pending[0]!.id).draft).toMatchObject({ watchDate: "2026-12-20", rewatch: true });
    store.updateSettings({ rewatchOffers: false });
    letterboxd.rebuild(userId);
    expect(pending()).not.toContain("Paris, Texas");
  });

  it("queues undated films separately when Plex has a real date, with the Letterboxd rating", () => {
    add([{ name: "Moonlight", year: 2016, rating: 3.5 }]);
    expect(pending()).not.toContain("Moonlight");
    expect(addDates()).toEqual(["Moonlight"]);
    const item = store.getItem(store.getQueue().addDates[0]!.id);
    expect(item).toMatchObject({ kind: "add-dates", draft: { addToDiary: true, watchDate: "2026-10-30", rating: 3.5 } });
  });

  it("holds back uncertain matches until they're answered", () => {
    add([{ name: "Moonlight", year: 2017, date: "2026-10-30" }]);
    expect(pending()).not.toContain("Moonlight");
    const [question] = letterboxd.status(userId).questions;
    expect(question!.movie.title).toBe("Moonlight");
    const filmKey = question!.candidates[0]!.filmKey;
    expect(letterboxd.answer(userId, question!.movie.id, "made up", true)).toBe(false);
    expect(letterboxd.answer(userId, question!.movie.id, filmKey, false)).toBe(true);
    expect(pending()).toContain("Moonlight");
    expect(letterboxd.status(userId).questions).toEqual([]);
  });

  it("doesn't fill in dates from films marked watched in bulk", async () => {
    const when = at("2026-12-26T12:00:00Z");
    const home = plex.state.servers[0]!;
    for (const [id, ratingKey, title] of [[20, "11", "La Haine"], [21, "12", "Unwatched"]] as const) {
      home.history.push({ id, ratingKey, title, viewedAt: when + id, accountID: 1, librarySectionID: "1" });
    }
    await service.sync(userId);
    const item = store.getItem(store.getQueue().pending.find((i) => i.title === "La Haine")!.id);
    expect(item.watchOptions).toEqual([{ date: "2026-12-26", kind: "unsure" }]);
    expect(item.draft.addToDiary).toBe(false);
    add([{ name: "La Haine", year: 1995, date: "2020-01-01" }]);
    expect(pending()).not.toContain("La Haine");
  });

  it("leaves saved and ignored films alone", () => {
    const [paris, haine] = store.getQueue().pending;
    store.act(paris!.id, "ignore");
    store.act(haine!.id, "save", store.getItem(haine!.id).draft);
    add([{ name: "Paris, Texas", year: 1984, date: "2026-12-20" }, { name: "La Haine", year: 1995, date: "2026-11-30" }]);
    expect(store.getQueue().ignored).toHaveLength(1);
    expect(store.getQueue().ready).toHaveLength(1);
  });

  it("uses the feed, and keeps the last good copy when it fails", async () => {
    const item = "<item><letterboxd:filmTitle>Moonlight</letterboxd:filmTitle><letterboxd:filmYear>2016</letterboxd:filmYear><letterboxd:watchedDate>2026-10-30</letterboxd:watchedDate></item>";
    const fetchMock = vi.fn(async () => new Response(item));
    vi.stubGlobal("fetch", fetchMock);
    store.updateSettings({ letterboxdUser: "FilmFan" });
    await letterboxd.refreshFeed(userId);
    expect(fetchMock).toHaveBeenCalledWith("http://feed.test/filmfan/rss/", expect.anything());
    expect(pending()).not.toContain("Moonlight");
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    await letterboxd.refreshFeed(userId);
    expect(letterboxd.status(userId).feedError).toMatch(/no public feed/);
    expect(pending()).not.toContain("Moonlight");
  });

  it("keeps uploads and usernames within bounds, and each user's data apart", async () => {
    const sessions = createSessions(db);
    const app = buildApp({ storeFor: (id) => createStore(db, id), auth: { plex: service, letterboxd, sessions } });
    const headers = { cookie: `session=${sessions.create(userId)}` };
    const upload = (payload: Buffer, extra = {}) =>
      app.inject({ method: "POST", url: "/api/letterboxd/export", headers: { "content-type": "application/zip", ...extra }, payload });
    const good = makeExport([{ name: "Moonlight", year: 2016 }]);
    expect((await upload(good)).statusCode).toBe(401);
    expect((await upload(Buffer.from("no"), headers)).statusCode).toBe(422);
    const done = await upload(good, headers);
    expect(done.json()).toMatchObject({ films: 1, matched: 1 });
    expect(JSON.stringify(db.select().from(t.letterboxdEntries).all())).not.toContain("private@");
    const other = db.insert(t.users).values({ name: "other" }).returning().get();
    createStore(db, other.id);
    expect(letterboxd.status(other.id).films).toBe(0);
    const patch = await app.inject({ method: "PATCH", url: "/api/settings", headers, payload: { letterboxdUser: "../x" } });
    expect(patch.statusCode).toBe(422);
  });
});
