import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/server/app";
import { openDb, type Db } from "../../src/server/db";
import { DEMO_USER_ID, seedDemo } from "../../src/server/demo";
import { LetterboxdApiClient, readApiConfig } from "../../src/server/letterboxd/apiClient";
import { LetterboxdApiService } from "../../src/server/letterboxd/apiService";
import { LetterboxdService } from "../../src/server/letterboxd/service";
import type { PlexService } from "../../src/server/plex/service";
import * as t from "../../src/server/schema";
import { createVault } from "../../src/server/secrets";
import { createSessions } from "../../src/server/sessions";
import { createStore } from "../../src/server/store";
import type { Draft } from "../../src/shared/types";
import { startFakeLetterboxd, type FakeLetterboxd } from "../support/fakeLetterboxd";

let db: Db;
let fake: FakeLetterboxd;
let letterboxd: LetterboxdService;
let api: LetterboxdApiService;
let waits: number[];
const vault = createVault(randomBytes(32));
const user = DEMO_USER_ID;
const wait = async (ms: number) => void waits.push(ms);

beforeEach(async () => {
  waits = [];
  db = openDb(":memory:");
  seedDemo(db);
  for (const id of [1, 2, 3, 5]) db.update(t.movies).set({ tmdbId: id * 10 }).where(eq(t.movies.id, id)).run();
  db.update(t.settings).set({ timeZone: "America/New_York" }).run();
  fake = await startFakeLetterboxd([
    { id: "paris", name: "Paris, Texas", releaseYear: 1984, tmdb: "10" },
    { id: "mood", name: "In the Mood for Love", releaseYear: 2000, tmdb: "20" },
    { id: "amelie", name: "Le Fabuleux Destin", releaseYear: 2001, tmdb: "50" },
    { id: "extra", name: "Something Else", releaseYear: 1999, tmdb: "990" },
  ]);
  letterboxd = new LetterboxdService(db);
  api = new LetterboxdApiService(db, vault, new LetterboxdApiClient(fake.config, wait), letterboxd, wait);
});
afterEach(() => fake.close());

const connect = () => api.connect(user, "good-code", "http://localhost/return");
const store = (id = user) => createStore(db, id, Date.now, api.methodFor(id));
const connection = () => db.select().from(t.letterboxdConnections).get();
const statusOf = (id: number) => store().getItem(id).status;
const posts = () => fake.state.requests.filter((r) => r === "POST /log-entries").length;

function save(id: number, patch: Partial<Draft> = {}) {
  store().act(id, "save", { ...store().getItem(id).draft, ...patch });
}
/** Saves and sends films, and waits for it to end. */
async function send(...ids: number[]) {
  const { batches } = store();
  const batchId = batches.create(ids, false).batches[0]!.id;
  await api.send(user, batches, batchId);
  return batchId;
}

describe("the switch", () => {
  const on = { LETTERBOXD_API: "1", LETTERBOXD_CLIENT_ID: "id", LETTERBOXD_CLIENT_SECRET: "secret" };

  it("is off unless turned on, and then needs a key", () => {
    expect(readApiConfig({ ...on, LETTERBOXD_API: undefined })).toBeNull();
    expect(readApiConfig(on)).toMatchObject({ clientId: "id", tokenUrl: "https://api.letterboxd.com/api/v0/auth/token" });
    expect(() => readApiConfig({ ...on, LETTERBOXD_CLIENT_ID: "" })).toThrow(/CLIENT_ID/);
    expect(() => readApiConfig({ ...on, LETTERBOXD_CLIENT_SECRET: "" })).toThrow(/CLIENT_SECRET/);
  });

  it("allows a token service that holds the secret, over https only", () => {
    const service = { ...on, LETTERBOXD_CLIENT_SECRET: "", LETTERBOXD_TOKEN_URL: "https://tokens.example.com/token" };
    expect(readApiConfig(service)).toMatchObject({ clientSecret: null, tokenUrl: "https://tokens.example.com/token" });
    expect(() => readApiConfig({ ...on, LETTERBOXD_TOKEN_URL: "http://tokens.example.com/" })).toThrow(/https/);
  });
});

describe("connecting", () => {
  it("stores encrypted tokens and only the member's ID and username", async () => {
    await connect();
    expect(connection()).toMatchObject({ memberId: "mem1", username: "filmfan", error: null });
    const stored = JSON.stringify(connection());
    for (const secret of ["access-1", "refresh-1", "private@example.com"]) expect(stored).not.toContain(secret);
    expect(vault.open(connection()!.accessToken)).toBe("access-1");
  });

  it("switches that user, and only them, from the file to the API", async () => {
    db.insert(t.users).values({ id: 2, name: "Other" }).run();
    expect(api.methodFor(user).kind).toBe("file");
    await connect();
    expect([api.methodFor(user).kind, api.methodFor(2).kind]).toEqual(["api", "file"]);
    expect(store().fieldNotes.like).toBeUndefined();
    api.disconnect(user);
    expect([api.methodFor(user).kind, connection()]).toEqual(["file", undefined]);
  });

  it("needs a signed-in user and the browser that started it", async () => {
    const sessions = createSessions(db);
    const app = buildApp({
      storeFor: store,
      auth: { plex: {} as PlexService, letterboxd, sessions, api },
      publicUrl: "https://films.example.com",
    });
    expect((await app.inject({ method: "POST", url: "/api/letterboxd/connect" })).statusCode).toBe(401);
    const session = `session=${sessions.create(user)}`;
    const started = await app.inject({ method: "POST", url: "/api/letterboxd/connect", headers: { cookie: session } });
    const url = new URL(started.json<{ url: string }>().url);
    expect(url.searchParams.get("redirect_uri")).toBe("https://films.example.com/api/letterboxd/connect/return");
    expect(started.body).not.toContain("secret-value");
    expect(started.headers["set-cookie"]).toMatch(/HttpOnly.*Secure/);

    const state = url.searchParams.get("state");
    const back = (query: string, cookie: string) =>
      app.inject({ url: `/api/letterboxd/connect/return?${query}`, headers: { cookie } });
    const asked = `${session}; letterboxd_connect=${state}`;
    expect((await back(`code=good-code&state=${state}`, session)).headers.location).toBe("/#/letterboxd/failed");
    expect((await back("code=good-code&state=other", asked)).headers.location).toBe("/#/letterboxd/failed");
    expect((await back(`error=access_denied&state=${state}`, asked)).headers.location).toBe("/#/letterboxd/failed");
    expect((await back(`code=bad&state=${state}`, asked)).headers.location).toBe("/#/letterboxd/failed");
    expect(connection()).toBeUndefined();
    expect((await back(`code=good-code&state=${state}`, asked)).headers.location).toBe("/#/letterboxd");
    expect((await app.inject({ url: "/api/letterboxd", headers: { cookie: session } })).json()).toMatchObject({ api: { username: "filmfan" } });
  });

  it("has no routes when the API is off", async () => {
    const sessions = createSessions(db);
    const app = buildApp({ storeFor: store, auth: { plex: {} as PlexService, letterboxd, sessions } });
    const headers = { cookie: `session=${sessions.create(user)}` };
    expect((await app.inject({ method: "POST", url: "/api/letterboxd/connect", headers })).statusCode).toBe(404);
    expect((await app.inject({ url: "/api/letterboxd", headers })).json()).toMatchObject({ api: null });
  });
});

describe("tokens", () => {
  it("refreshes before expiry and after a refusal, once for calls made together", async () => {
    fake.state.expiresIn = 30;
    await connect();
    fake.state.expiresIn = 3600;
    const before = fake.state.refreshes;
    await Promise.all([api.read(user), api.read(user)]);
    expect(fake.state.refreshes).toBe(before + 1);
    fake.state.tokens.clear();
    await api.read(user);
    expect(fake.state.refreshes).toBe(before + 2);
    expect(api.status(user).error).toBeNull();
  });

  it("asks the user to connect again once Letterboxd stops accepting it, keeping their entries", async () => {
    await connect();
    fake.state.tokens.clear();
    fake.state.refuseRefresh = true;
    save(1);
    const id = await send(1);
    expect(api.status(user).error).toMatch(/Connect your account again/);
    expect(api.sendStatus(user)).toMatchObject({ sending: false, stopped: expect.stringMatching(/Connect your account again/) });
    expect(statusOf(1)).toBe("exported");
    fake.state.refuseRefresh = false;
    await connect();
    await api.send(user, store().batches, id);
    expect(statusOf(1)).toBe("logged");
    expect(fake.state.entries).toHaveLength(1);
  });
});

describe("reading what's logged", () => {
  it("follows every page, and matches by TMDB ID when titles differ", async () => {
    fake.state.watched.set("paris", { rating: 4.5 }).set("extra", {});
    fake.state.entries.push(
      { id: "a", filmId: "amelie", diaryDetails: { diaryDate: "2024-03-12" }, rating: 5 },
      { id: "b", filmId: "amelie", diaryDetails: { diaryDate: "2026-11-21" } },
      { id: "c", filmId: "mood", diaryDetails: { diaryDate: "2026-12-13" } },
    );
    await connect();
    const rows = db.select().from(t.letterboxdEntries).where(eq(t.letterboxdEntries.source, "api")).all();
    expect(rows.map((r) => [r.movieId, r.watchedDate, r.rating])).toEqual([
      [5, "2024-03-12", 5], [5, "2026-11-21", null], [2, "2026-12-13", null], [1, null, 4.5], [null, null, null],
    ]);
    expect([statusOf(1), statusOf(2), statusOf(5)]).toEqual(["logged", "logged", "logged"]);
    expect(store().getQueue().addDates.map((i) => i.title)).toEqual(["Paris, Texas"]);
  });

  it("settles films the export left uncertain", async () => {
    const add = (title: string) =>
      db.insert(t.letterboxdEntries).values({ userId: user, source: "export", title, titleKey: title.toLowerCase().replaceAll(/\W/g, ""), year: 1984 }).run();
    add("Paris, Texass");
    letterboxd.rebuild(user);
    expect(statusOf(1)).toBe("held");
    fake.state.watched.set("paris", {});
    await connect();
    expect(statusOf(1)).toBe("logged");
    expect(letterboxd.status(user).uncertain).toEqual([]);
  });

  it("ignores TMDB series IDs, which can equal another film's", async () => {
    fake.state.films.push({ id: "show", name: "A Series", releaseYear: 1984, tmdb: "10", tmdbUrl: "https://www.themoviedb.org/tv/10/" });
    fake.state.watched.set("show", {});
    await connect();
    expect(statusOf(1)).toBe("pending");
  });

  it("keeps what it had when a read fails", async () => {
    fake.state.watched.set("paris", {});
    await connect();
    fake.state.faults.push(...Array.from({ length: 4 }, () => ({ path: "GET /log-entries", status: 500 })));
    await api.read(user);
    expect(api.status(user).error).toMatch(/had a problem \(500\)/);
    expect(statusOf(1)).toBe("logged");
  });
});

describe("sending", () => {
  beforeEach(connect);

  it("sends nothing until asked, then exactly what was approved", async () => {
    const review = 'A "quoted" <b>line</b>\nand C:\\films\\';
    save(1, { review, rating: 4.5, spoilers: true, like: true, rewatch: true, tags: ["unlogged", "été"] });
    save(2);
    expect(posts()).toBe(0);
    await send(1);
    expect(fake.state.entries).toEqual([
      {
        id: expect.any(String), filmId: "paris", diaryDetails: { diaryDate: "2026-12-20", rewatch: true },
        review: { text: review, containsSpoilers: true }, tags: ["unlogged", "été"], rating: 4.5, like: true,
      },
    ]);
    expect([statusOf(1), statusOf(2)]).toEqual(["logged", "ready"]);
    expect(store().batches.status().batches[0]).toMatchObject({ status: "logged", method: "api", files: [], items: [{ result: "logged" }] });
  });

  it("marks films with no date or review as watched, with rating and like", async () => {
    save(1, { addToDiary: false, watchDate: null, rating: 3, like: true });
    await send(1);
    expect(fake.state.entries).toEqual([]);
    expect(fake.state.watched.get("paris")).toEqual({ rating: 3, liked: true });
    expect(statusOf(1)).toBe("logged");
  });

  it("sends an undated review as a review", async () => {
    save(1, { addToDiary: false, watchDate: null, review: "Good" });
    await send(1);
    expect(fake.state.entries[0]).not.toHaveProperty("diaryDetails");
    expect(fake.state.entries[0]).toMatchObject({ review: { text: "Good" } });
  });

  it("never guesses a film, or adds a second entry for one already in the diary", async () => {
    fake.state.entries.push({ id: "old", filmId: "paris", diaryDetails: { diaryDate: "2026-12-20" } });
    save(1);
    save(3);
    save(6);
    await send(1, 3, 6);
    expect(posts()).toBe(0);
    expect(store().batches.status().refused).toEqual([
      { id: 1, error: expect.stringMatching(/already in your diary/) },
      { id: 3, error: expect.stringMatching(/didn't find a film/) },
      { id: 6, error: expect.stringMatching(/no TMDB or IMDb ID/) },
    ]);
    expect([statusOf(1), statusOf(3), statusOf(6)]).toEqual(["ready", "ready", "ready"]);
    save(6, { rating: 2 });
    expect(store().batches.status().refused.map((r) => r.id)).toEqual([1, 3]);
  });

  it("puts a refused film back with Letterboxd's reason, and carries on", async () => {
    fake.state.faults.push({ path: "POST /log-entries", status: 400 });
    save(1);
    save(2);
    await send(1, 2);
    expect(store().batches.status().refused).toEqual([{ id: 1, error: "Letterboxd refused it: Fault 400" }]);
    expect([statusOf(1), statusOf(2)]).toEqual(["ready", "logged"]);
  });

  it("finds an entry whose reply was lost instead of sending it again", async () => {
    fake.state.faults.push({ path: "POST /log-entries", status: "lost" });
    save(1);
    save(2);
    await send(1, 2);
    expect(posts()).toBe(2);
    expect(fake.state.entries.map((e) => e.filmId)).toEqual(["paris", "mood"]);
    expect(statusOf(1)).toBe("logged");
  });

  it("stops when an entry isn't confirmed, and continues without a duplicate", async () => {
    fake.state.faults.push({ path: "POST /log-entries", status: 502 });
    save(1);
    save(2);
    const id = await send(1, 2);
    expect(posts()).toBe(1);
    expect(waits).toEqual([2_000, 5_000, 10_000]);
    expect(api.sendStatus(user).stopped).toMatch(/didn't confirm “Paris, Texas”/);
    expect([statusOf(1), statusOf(2)]).toEqual(["exported", "exported"]);
    save(3);
    expect(() => store().batches.create([3], false)).toThrow(/Finish sending/);

    // It turns out to have arrived late.
    fake.state.entries.push({ id: "late", filmId: "paris", diaryDetails: { diaryDate: "2026-12-20" } });
    await api.send(user, store().batches, id);
    expect(fake.state.entries.map((e) => e.filmId)).toEqual(["paris", "mood"]);
    expect([statusOf(1), statusOf(2)]).toEqual(["logged", "logged"]);
    expect(api.sendStatus(user).stopped).toBeNull();
  });

  it("sends an unconfirmed entry on continuing if it never arrived", async () => {
    fake.state.faults.push({ path: "POST /log-entries", status: "dropped" });
    save(1);
    const id = await send(1);
    expect(fake.state.entries).toEqual([]);
    await api.send(user, store().batches, id);
    expect(fake.state.entries).toHaveLength(1);
  });

  it("picks up safely after the app stopped between sending and recording it", async () => {
    save(1);
    const { batches } = store();
    const id = batches.create([1], false).batches[0]!.id;
    batches.setAttempted(batches.unsent(id)[0]!.id, true);
    fake.state.entries.push({ id: "sent", filmId: "paris", diaryDetails: { diaryDate: "2026-12-20" } });
    await api.send(user, store().batches, id);
    expect(posts()).toBe(0);
    expect(statusOf(1)).toBe("logged");
  });

  it("waits as long as Letterboxd asks, and gives up after a few tries", async () => {
    fake.state.faults.push({ path: "POST /log-entries", status: 429, retryAfter: 7 });
    save(1);
    await send(1);
    expect(waits).toEqual([7_000]);
    expect(fake.state.entries).toHaveLength(1);

    fake.state.faults.push(...Array.from({ length: 4 }, () => ({ path: "GET /films", status: 429 })));
    save(2);
    await send(2);
    expect(api.sendStatus(user).stopped).toMatch(/slow down/);
    expect(statusOf(2)).toBe("exported");
  });

  it("puts the rest back after stopping, keeping what was logged", async () => {
    save(1, { addToDiary: false, watchDate: null });
    save(2);
    fake.state.faults.push({ path: "POST /log-entries", status: 502 });
    const id = await send(1, 2);
    store().batches.giveBack(id);
    expect([statusOf(1), statusOf(2)]).toEqual(["logged", "ready"]);
    expect(store().batches.status().batches).toMatchObject([{ status: "logged", items: [{ title: "Paris, Texas" }] }]);
    await send(2);
    expect(fake.state.entries.map((e) => e.filmId)).toEqual(["mood"]);
  });

  it("can't send another user's batch, or change accounts midway", async () => {
    save(1);
    db.insert(t.users).values({ id: 2, name: "Other" }).run();
    const { batches } = store();
    const id = batches.create([1], false).batches[0]!.id;
    expect(() => store(2).batches.unsent(id)).toThrow(/doesn't exist/);
    expect(() => batches.confirm(id, [])).toThrow(/doesn't apply/);
    const job = api.send(user, batches, id);
    expect(() => api.disconnect(user)).toThrow(/Wait until/);
    expect(() => api.send(user, batches, id)).toThrow(/Wait until/);
    await job;
    expect(fake.state.entries).toHaveLength(1);
  });

  it("still finishes an export made before connecting", async () => {
    api.disconnect(user);
    save(1);
    const id = store().batches.create([1], false).batches[0]!.id;
    await connect();
    expect(store().batches.files(id)).toHaveLength(1);
    store().batches.confirm(id, []);
    expect(statusOf(1)).toBe("logged");
  });
});
