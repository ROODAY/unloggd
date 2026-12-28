import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/server/app";
import { openDb, type Db } from "../../src/server/db";
import { LetterboxdService } from "../../src/server/letterboxd/service";
import { externalIds, PlexAccountClient } from "../../src/server/plex/client";
import { findMovie, resolveMovie } from "../../src/server/plex/movies";
import { PlexService } from "../../src/server/plex/service";
import * as t from "../../src/server/schema";
import { createVault } from "../../src/server/secrets";
import { createSessions } from "../../src/server/sessions";
import { createStore } from "../../src/server/store";
import { titleKey } from "../../src/shared/titles";
import { startFakePlex, type FakePlex } from "../support/fakePlex";
import { at, sampleServers } from "../support/samplePlex";

let db: Db;
let plex: FakePlex;
let service: PlexService;
let letterboxd: LetterboxdService;
let app: ReturnType<typeof buildApp>;
const vault = createVault(randomBytes(32));

beforeEach(async () => {
  db = openDb(":memory:");
  plex = await startFakePlex(sampleServers());
  letterboxd = new LetterboxdService(db, plex.urls.plexTv);
  service = new PlexService(db, vault, new PlexAccountClient(plex.urls), (id) => letterboxd.rebuild(id), { allowHttp: true, claimRetryMs: 1 });
  app = buildApp({ storeFor: (id) => createStore(db, id), auth: { plex: service, letterboxd, sessions: createSessions(db) } });
});
afterEach(() => plex.close());

async function signIn() {
  const { url, secret } = (await service.startSignIn("http://localhost/return"))!;
  plex.state.approve();
  const userId = (await service.finishSignIn(secret))!;
  await service.sync(userId);
  const store = createStore(db, userId);
  store.updateSettings({ timeZone: "America/New_York" });
  return { url, userId, store };
}
const titles = (store: ReturnType<typeof createStore>) => store.getQueue().pending.map((i) => i.title);
const home = () => plex.state.servers[0]!;

describe("sign-in", () => {
  it("sends the user to Plex with the code and return address", async () => {
    const { url } = await signIn();
    const params = new URLSearchParams(new URL(url).hash.slice(2));
    expect(params.get("code")).toMatch(/^code-/);
    expect(params.get("forwardUrl")).toBe("http://localhost/return");
    expect(params.get("context[device][product]")).toBe("Unlogged");
    expect(params.get("clientID")).toBeTruthy();
  });

  it("doesn't sign in until Plex approves, and works only once", async () => {
    const { secret } = (await service.startSignIn("http://localhost/"))!;
    expect(await service.finishSignIn(secret)).toBeNull();
    plex.state.approve();
    expect(await service.finishSignIn("wrong")).toBeNull();
    expect(await service.finishSignIn(secret)).toBeTypeOf("number");
    expect(await service.finishSignIn(secret)).toBeNull();
  });

  it("keeps the same user on a second sign-in, and gives a different account its own", async () => {
    const first = await signIn();
    expect((await signIn()).userId).toBe(first.userId);
    plex.state.user = { id: 5, username: "someone" };
    plex.state.servers = [];
    const other = await signIn();
    expect(other.userId).not.toBe(first.userId);
    expect(titles(other.store)).toEqual([]);
    expect(titles(first.store)).toHaveLength(4);
  });

  it("stores no readable tokens or keys", async () => {
    await signIn();
    const stored = JSON.stringify([
      db.select().from(t.plexConnections).all(),
      db.select().from(t.plexServers).all(),
      db.select().from(t.loginAttempts).all(),
    ]);
    expect(stored).not.toContain("server-token");
    expect(stored).not.toContain("Ed25519");
    for (const token of plex.state.tokens) expect(stored).not.toContain(token);
  });

  it("renews a token that is about to expire or is refused", async () => {
    plex.state.tokenLifetime = 3600;
    const { userId } = await signIn();
    expect(plex.state.refreshes).toBeGreaterThan(0);
    plex.state.tokenLifetime = 7 * 86400;
    await service.sync(userId);
    const before = plex.state.refreshes;
    plex.state.tokens.clear();
    await service.sync(userId);
    expect(plex.state.refreshes).toBe(before + 1);
    expect(service.status(userId).error).toBeNull();
    plex.state.tokens.clear();
    plex.state.refuseRefresh = true;
    await service.sync(userId);
    expect(service.status(userId).error).toMatch(/Sign out and in again/);
  });
});

describe("sync", () => {
  it("queues watched films from every server, newest first", async () => {
    const { store } = await signIn();
    expect(titles(store)).toEqual(["Paris, Texas", "La Haine", "Moonlight", "Deleted Film"]);
  });

  it("merges one film across servers with all its dates", async () => {
    const { store } = await signIn();
    const item = store.getItem(store.getQueue().pending[0]!.id);
    expect(item.watchOptions.map((o) => o.date)).toEqual(["2026-12-20", "2025-02-14", "2023-01-01"]);
    expect(item.draft).toMatchObject({ rating: 4.5, rewatch: true });
  });

  it("offers a film with no play history without filling in its date", async () => {
    const { store } = await signIn();
    const item = store.getItem(store.getQueue().pending[1]!.id);
    expect(item.watchOptions).toEqual([{ date: "2026-11-30", kind: "unsure" }]);
    expect(item.draft).toMatchObject({ addToDiary: false, watchDate: null });
  });

  it("never picks up other people's plays, even if the server returns them", async () => {
    const { store, userId } = await signIn();
    expect(titles(store)).not.toContain("Unwatched");
    expect(db.select().from(t.plexWatches).all().filter((w) => w.viewedAt === at("2026-12-01T00:00:00Z"))).toEqual([]);
    expect(db.select().from(t.plexWatches).all().every((w) => w.userId === userId)).toBe(true);
  });

  it("adds new plays without repeating old ones, and asks only for recent history", async () => {
    const { store, userId } = await signIn();
    const before = db.select().from(t.plexWatches).all().length;
    home().history.push({ id: 9, ratingKey: "12", title: "Unwatched", viewedAt: at("2026-12-27T12:00:00Z"), accountID: 1, librarySectionID: "1" });
    plex.state.serverRequests.length = 0;
    await service.sync(userId);
    expect(db.select().from(t.plexWatches).all()).toHaveLength(before + 1);
    expect(titles(store)[0]).toBe("Unwatched");
    const since = `viewedAt%3E=${at("2026-12-21T04:40:00Z") - 86400}`;
    expect(plex.state.serverRequests.some((r) => r.includes("/home/") && r.includes(since))).toBe(true);
  });

  it("doesn't import a play again after its film is deleted from Plex", async () => {
    const { userId } = await signIn();
    const before = db.select().from(t.plexWatches).all().length;
    home().libraries[0]!.movies.shift();
    await service.sync(userId);
    expect(db.select().from(t.plexWatches).all()).toHaveLength(before);
  });

  it("keeps decisions and drafts, and drops only untouched films that are no longer watched", async () => {
    const { store, userId } = await signIn();
    const [paris, haine] = store.getQueue().pending;
    store.act(paris!.id, "ignore");
    home().libraries[0]!.movies[1]!.viewCount = 0;
    await service.sync(userId);
    expect(store.getQueue().ignored.map((i) => i.title)).toEqual(["Paris, Texas"]);
    expect(titles(store)).not.toContain(haine!.title);
  });

  it("follows library choices, with home videos off to begin with", async () => {
    const { store, userId } = await signIn();
    const libraries = service.status(userId).libraries;
    expect(libraries.map((l) => [l.title, l.included])).toEqual([["Films", true], ["Home videos", false], ["Movies", true]]);
    service.setLibrary(userId, libraries[1]!.id, true);
    expect(titles(store)).toContain("Birthday");
    service.setLibrary(userId, libraries[0]!.id, false);
    expect(titles(store)).not.toContain("Moonlight");
    await service.sync(userId);
    expect(titles(store)).toContain("Birthday");
    expect(service.setLibrary(userId + 1, libraries[1]!.id, false)).toBe(false);
  });

  it("copes with a library being removed", async () => {
    const { store, userId } = await signIn();
    home().libraries.shift();
    await service.sync(userId);
    expect(service.status(userId).servers.every((s) => s.error === null)).toBe(true);
    expect(titles(store)).toContain("Paris, Texas");
  });

  it("carries on when a server is offline, and keeps what it had", async () => {
    const { store, userId } = await signIn();
    plex.state.servers[1]!.offline = true;
    await service.sync(userId);
    const status = service.status(userId);
    expect(status.error).toBeNull();
    expect(status.servers.find((s) => s.name === "Friend")!.error).toMatch(/offline/);
    expect(titles(store)).toContain("Moonlight");
    plex.state.servers.pop();
    await service.sync(userId);
    expect(service.status(userId).servers.find((s) => s.name === "Friend")!.error).toMatch(/no longer have access/);
  });

  it("uses last-viewed dates when a server won't share history", async () => {
    plex.state.servers = [{ ...sampleServers()[1]!, historyForbidden: true }];
    const { store, userId } = await signIn();
    expect(titles(store)).toEqual(["Moonlight", "Paris, Texas"]);
    expect(service.status(userId).servers[0]!.error).toMatch(/doesn't share/);
  });

  it("sends no token to an address that isn't the expected server", async () => {
    home().impostor = true;
    await signIn();
    expect(plex.state.tokensSentTo).not.toContain("home");
  });

  it("uses only GET requests on Plex servers", async () => {
    await signIn();
    expect(plex.state.serverRequests.length).toBeGreaterThan(5);
    expect(plex.state.serverRequests.every((r) => r.startsWith("GET "))).toBe(true);
  });
});

describe("web access", () => {
  const cookieOf = (response: { cookies: { name: string; value: string }[] }, name: string) =>
    `${name}=${response.cookies.find((c) => c.name === name)!.value}`;

  async function signInOverHttp() {
    const start = await app.inject({ method: "POST", url: "/api/auth/plex", headers: { host: "localhost" } });
    plex.state.approve();
    return app.inject({ url: "/api/auth/plex/return", headers: { cookie: cookieOf(start, "plex_sign_in") } });
  }

  it("needs a session for everything, and ends it on sign-out", async () => {
    for (const url of ["/api/bootstrap", "/api/queue", "/api/items/1", "/api/sync", "/api/items/1/poster"]) {
      expect((await app.inject(url)).statusCode, url).toBe(401);
    }
    const done = await signInOverHttp();
    expect(done.headers.location).toBe("/");
    expect(done.cookies.find((c) => c.name === "session")).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    const headers = { cookie: cookieOf(done, "session") };
    expect((await app.inject({ url: "/api/bootstrap", headers })).json()).toMatchObject({ userName: "filmfan", demo: false });
    await app.inject({ method: "POST", url: "/api/auth/sign-out", headers });
    expect((await app.inject({ url: "/api/queue", headers })).statusCode).toBe(401);
  });

  it("sends a browser without the sign-in cookie back to try again", async () => {
    expect((await app.inject("/api/auth/plex/return")).headers.location).toBe("/#/sign-in-failed");
  });

  it("refuses changes requested by other sites", async () => {
    const post = (origin: string) => app.inject({ method: "POST", url: "/api/auth/plex", headers: { host: "localhost", origin } });
    expect((await post("https://evil.example")).statusCode).toBe(403);
    expect((await post("null")).statusCode).toBe(403);
    expect((await post("http://localhost")).statusCode).toBe(200);
  });

  it("serves posters, and never a path from outside library artwork", async () => {
    const headers = { cookie: cookieOf(await signInOverHttp(), "session") };
    const userId = db.select().from(t.users).get()!.id;
    await service.sync(userId);
    const item = createStore(db, userId).getQueue().pending[0]!;
    const poster = () => app.inject({ url: `/api/items/${item.id}/poster`, headers });
    expect((await poster()).headers["content-type"]).toBe("image/png");
    db.update(t.plexItems).set({ thumb: "/../secrets" }).run();
    expect((await poster()).statusCode).toBe(404);
  });
});

describe("matching films", () => {
  const movie = (title: string, year: number | null, tmdbId: number | null = null, imdbId: string | null = null) => ({ title, year, tmdbId, imdbId });

  it("prefers TMDB, then IMDb, then title and year", () => {
    const a = resolveMovie(db, movie("Amélie", 2001, 194));
    expect(resolveMovie(db, movie("Le Fabuleux Destin", 2001, 194, "tt0211915"))).toBe(a);
    expect(findMovie(db, movie("Other title", null, null, "tt0211915"))?.id).toBe(a);
    expect(findMovie(db, movie("AMELIE", 2001))?.id).toBe(a);
  });

  it("doesn't merge different films or guess between several", () => {
    const first = resolveMovie(db, movie("Pinocchio", 2022, 1));
    expect(resolveMovie(db, movie("Pinocchio", 2022, 2))).not.toBe(first);
    expect(findMovie(db, movie("Pinocchio", 2022))).toBeUndefined();
    expect(findMovie(db, movie("Pinocchio", 1940))).toBeUndefined();
    expect(findMovie(db, movie("Pinocchio", null))).toBeUndefined();
  });

  it("normalises titles without losing other scripts", () => {
    expect(titleKey("WALL·E")).toBe("walle");
    expect(titleKey("Fast & Furious")).toBe(titleKey("Fast and Furious"));
    expect(titleKey("千と千尋の神隠し")).not.toBe(titleKey("千年女優"));
    expect(titleKey("…")).toBe("…");
  });

  it("reads IDs from current and older agents", () => {
    expect(externalIds({ guid: "plex://movie/abc", Guid: [{ id: "tmdb://655" }, { id: "imdb://tt0087884" }] })).toEqual({ tmdbId: 655, imdbId: "tt0087884" });
    expect(externalIds({ guid: "com.plexapp.agents.themoviedb://655?lang=en" })).toEqual({ tmdbId: 655, imdbId: null });
    expect(externalIds({ guid: "local://123" })).toEqual({ tmdbId: null, imdbId: null });
  });
});

it("detects tampered secrets", () => {
  const sealed = vault.seal("été");
  expect(vault.open(sealed)).toBe("été");
  const raw = Buffer.from(sealed, "base64url");
  raw[raw.length - 1]! ^= 1;
  expect(() => vault.open(raw.toString("base64url"))).toThrow();
});
