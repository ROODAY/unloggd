import { APP } from "../config/app";
import { titleKey } from "../shared/titles";
import type { Db } from "./db";
import * as t from "./schema";

/** Sample data for trying the queue without a Plex server. The viewing history is made up. */

interface DemoMovie {
  title: string;
  year: number;
  /** ISO times in UTC. */
  plays?: string[];
  markedAt?: string;
  plexRating?: number;
  loggedOn?: string[];
}

export const DEMO_USER_ID = 1;

const DEMO_MOVIES: DemoMovie[] = [
  // 04:40 UTC is the evening before in the Americas.
  { title: "Paris, Texas", year: 1984, plays: ["2026-12-21T04:40:00Z"], plexRating: 9 },
  { title: "In the Mood for Love", year: 2000, plays: ["2026-12-14T02:10:00Z", "2025-02-15T03:30:00Z", "2023-11-04T22:05:00Z"], plexRating: 10 },
  { title: "Dr. Strangelove or: How I Learned to Stop Worrying and Love the Bomb", year: 1964, plays: ["2026-12-06T21:15:00Z"], plexRating: 7 },
  // Marked watched by hand, so there is no play history.
  { title: "千と千尋の神隠し", year: 2001, markedAt: "2026-11-30T18:20:00Z", plexRating: 8 },
  // Already on Letterboxd, with a newer Plex watch.
  { title: "Amélie", year: 2001, plays: ["2026-11-22T01:45:00Z"], loggedOn: ["2024-03-12"] },
  { title: "“Crocodile” Dundee", year: 1986, plays: ["2026-11-15T20:00:00Z"] },
  // Two plays on one calendar day in the Americas.
  { title: "WALL·E", year: 2008, plays: ["2026-11-08T17:00:00Z", "2026-11-08T23:30:00Z"], plexRating: 8.6 },
  { title: "Moonlight", year: 2016, plays: ["2026-10-31T03:20:00Z", "2026-10-02T00:50:00Z"] },
  { title: "Se7en", year: 1995, plays: ["2026-10-13T02:30:00Z"], plexRating: 1 },
  // Marked watched with no date at all.
  { title: "La Haine", year: 1995 },
  { title: "8½", year: 1963, plays: ["2026-09-19T19:40:00Z"], plexRating: 6 },
  { title: "Portrait of a Lady on Fire", year: 2019, plays: ["2026-09-06T01:05:00Z"], plexRating: 9 },
];

const DEMO_TAGS: [string, number][] = [
  ["plex", 48], ["rewatch", 31], ["with friends", 22], ["criterion", 17], ["subtitled", 12],
  ["projector", 9], ["film club", 7], ["comfort film", 5], ["35mm", 3], ["été", 1],
];

const seconds = (iso: string) => Date.parse(iso) / 1000;

export function seedDemo(db: Db) {
  db.transaction((tx) => {
    tx.delete(t.users).run();
    tx.delete(t.movies).run();
    tx.insert(t.users).values({ id: DEMO_USER_ID, name: "Demo" }).run();
    tx.insert(t.settings).values({ userId: DEMO_USER_ID, tagEnabled: true, tagName: APP.defaultTag }).run();
    tx.insert(t.tags).values(DEMO_TAGS.map(([name, uses]) => ({ userId: DEMO_USER_ID, name, uses }))).run();
    DEMO_MOVIES.forEach((movie, index) => {
      const id = index + 1;
      const owner = { userId: DEMO_USER_ID, movieId: id };
      tx.insert(t.movies).values({ id, title: movie.title, year: movie.year, titleKey: titleKey(movie.title) }).run();
      for (const play of movie.plays ?? []) {
        tx.insert(t.plexWatches).values({ ...owner, viewedAt: seconds(play) }).run();
      }
      tx.insert(t.plexStates)
        .values({ ...owner, rating: movie.plexRating ?? null, lastViewedAt: movie.markedAt ? seconds(movie.markedAt) : null })
        .run();
      for (const watchedDate of movie.loggedOn ?? []) {
        tx.insert(t.letterboxdEntries).values({ ...owner, watchedDate }).run();
      }
      tx.insert(t.queueItems).values({ id, ...owner, position: index }).run();
    });
  });
}

export function seedDemoIfEmpty(db: Db) {
  if (!db.select().from(t.users).get()) seedDemo(db);
}
