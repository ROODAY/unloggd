import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { addDays, findUncertainPlays, toLocalDate } from "../shared/dates";
import type { MatchQuestion, QueueKind, QueueStatus } from "../shared/types";
import type { Db } from "./db";
import { matchFilms, toFilmKey, type LetterboxdFilm } from "./letterboxd/match";
import {
  drafts, letterboxdEntries, libraries, matchDecisions, movies, plexItems, plexServers, plexStates, plexWatches,
  queueItems, settings,
} from "./schema";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const CHUNK = 500;

function* chunks<T>(list: T[]) {
  for (let i = 0; i < list.length; i += CHUNK) yield list.slice(i, i + CHUNK);
}

/**
 * Brings a user's queue in line with what Plex and Letterboxd show. Safe to run at any
 * time: it never changes films the user has saved, ignored or exported.
 */
export function rebuildQueue(db: Db, userId: number): { questions: MatchQuestion[] } {
  return db.transaction((tx) => {
    const config = tx.select().from(settings).where(eq(settings.userId, userId)).get();
    const timeZone = config?.timeZone ?? "UTC";
    const { latest, plays } = readPlex(tx, userId);
    const { entries, questions } = matchLetterboxd(tx, userId, [...latest.keys()]);
    const asked = new Set(questions.map((q) => q.movie.id));

    const wanted = new Map<string, { movieId: number; kind: QueueKind; status: QueueStatus }>();
    const want = (movieId: number, kind: QueueKind, status: QueueStatus) =>
      wanted.set(`${kind}/${movieId}`, { movieId, kind, status });

    for (const movieId of latest.keys()) {
      const logged = entries.get(movieId);
      const lastPlay = plays.get(movieId);
      if (asked.has(movieId)) want(movieId, "main", "held");
      else if (!logged) want(movieId, "main", "pending");
      else {
        const lastLogged = logged.dates.sort().at(-1);
        // A play the day after a logged date is taken as the same viewing.
        const isNewer =
          lastLogged !== undefined && lastPlay !== undefined && toLocalDate(lastPlay, timeZone) > addDays(lastLogged, 1);
        want(movieId, "main", isNewer && config?.rewatchOffers ? "pending" : "logged");
        if (lastLogged === undefined && lastPlay !== undefined) want(movieId, "add-dates", "pending");
      }
    }
    applyStatuses(tx, userId, wanted, latest);
    return { questions };
  });
}

/** Reads watched films from included libraries, and updates the per-film state and play certainty. */
function readPlex(tx: Tx, userId: number) {
  const items = tx
    .select({ movieId: plexItems.movieId, rating: plexItems.rating, lastViewedAt: plexItems.lastViewedAt })
    .from(plexItems)
    .innerJoin(libraries, eq(libraries.id, plexItems.libraryId))
    .innerJoin(plexServers, eq(plexServers.id, libraries.serverId))
    .where(and(eq(plexServers.userId, userId), eq(libraries.included, true)))
    .all();
  const watches = tx
    .select({
      id: plexWatches.id,
      movieId: plexWatches.movieId,
      viewedAt: plexWatches.viewedAt,
      certain: plexWatches.certain,
      runtime: movies.runtime,
    })
    .from(plexWatches)
    .innerJoin(movies, eq(movies.id, plexWatches.movieId))
    .leftJoin(libraries, eq(libraries.id, plexWatches.libraryId))
    .where(and(eq(plexWatches.userId, userId), or(isNull(plexWatches.libraryId), eq(libraries.included, true))))
    .all();

  const uncertain = findUncertainPlays(watches);
  for (const watch of watches) {
    const certain = !uncertain.has(watch);
    if (certain !== watch.certain) tx.update(plexWatches).set({ certain }).where(eq(plexWatches.id, watch.id)).run();
  }

  /** Latest time each film was seen in any way, used for ordering. */
  const latest = new Map<number, number>();
  /** Latest certain play of each film. */
  const plays = new Map<number, number>();
  const raise = (map: Map<number, number>, id: number, at: number) => map.set(id, Math.max(map.get(id) ?? 0, at));

  // The same film on several servers: keep the latest view, and the rating that goes with it.
  const states = new Map<number, { rating: number | null; ratedAt: number; lastViewedAt: number | null }>();
  for (const item of items) {
    const at = item.lastViewedAt ?? 0;
    const state = states.get(item.movieId) ?? { rating: null, ratedAt: -1, lastViewedAt: null };
    if (item.rating !== null && at > state.ratedAt) Object.assign(state, { rating: item.rating, ratedAt: at });
    if (at > (state.lastViewedAt ?? 0)) state.lastViewedAt = at;
    states.set(item.movieId, state);
    raise(latest, item.movieId, at);
  }
  for (const watch of watches) {
    raise(latest, watch.movieId, watch.viewedAt);
    if (!uncertain.has(watch)) raise(plays, watch.movieId, watch.viewedAt);
  }

  tx.delete(plexStates).where(eq(plexStates.userId, userId)).run();
  for (const [movieId, { rating, lastViewedAt }] of states) {
    tx.insert(plexStates).values({ userId, movieId, rating, lastViewedAt }).run();
  }
  return { latest, plays };
}

/** Links Letterboxd entries to Plex films, and lists the pairs only the user can judge. */
function matchLetterboxd(tx: Tx, userId: number, movieIds: number[]) {
  const rows = tx.select().from(letterboxdEntries).where(eq(letterboxdEntries.userId, userId)).all();
  const plex = [...chunks(movieIds)].flatMap((ids) => tx.select().from(movies).where(inArray(movies.id, ids)).all());

  const films = new Map<string, LetterboxdFilm>();
  for (const row of rows) {
    const filmKey = toFilmKey(row.titleKey, row.year);
    const film = films.get(filmKey);
    if (!film) films.set(filmKey, { ...row, filmKey });
    // The feed gives TMDB IDs that the export lacks.
    else film.tmdbId ??= row.tmdbId;
  }
  const decisions = tx.select().from(matchDecisions).where(eq(matchDecisions.userId, userId)).all();
  const { matches, questions } = matchFilms(plex, [...films.values()], decisions);

  const entries = new Map<number, { dates: string[] }>();
  for (const row of rows) {
    const movieId = matches.get(toFilmKey(row.titleKey, row.year)) ?? null;
    if (movieId !== row.movieId) {
      tx.update(letterboxdEntries).set({ movieId }).where(eq(letterboxdEntries.id, row.id)).run();
    }
    if (movieId === null) continue;
    const entry = entries.get(movieId) ?? { dates: [] };
    if (row.watchedDate) entry.dates.push(row.watchedDate);
    entries.set(movieId, entry);
  }
  return { entries, questions };
}

function applyStatuses(
  tx: Tx,
  userId: number,
  wanted: Map<string, { movieId: number; kind: QueueKind; status: QueueStatus }>,
  latest: Map<number, number>,
) {
  const existing = tx
    .select({
      id: queueItems.id,
      movieId: queueItems.movieId,
      kind: queueItems.kind,
      status: queueItems.status,
      position: queueItems.position,
      draftFor: drafts.queueItemId,
    })
    .from(queueItems)
    .leftJoin(drafts, eq(drafts.queueItemId, queueItems.id))
    .where(eq(queueItems.userId, userId))
    .all();
  const seen = new Set<string>();

  for (const item of existing) {
    const key = `${item.kind}/${item.movieId}`;
    seen.add(key);
    // Most recently watched first; films with no date go last.
    const position = -(latest.get(item.movieId) ?? -item.position);
    if (position !== item.position) tx.update(queueItems).set({ position }).where(eq(queueItems.id, item.id)).run();

    if (["ready", "exported", "ignored"].includes(item.status)) continue;
    const target = wanted.get(key)?.status ?? null;
    if (target === null) {
      // No longer relevant. Keep it only if the user has started on it.
      if (item.draftFor === null) tx.delete(queueItems).where(eq(queueItems.id, item.id)).run();
      else if (item.kind === "add-dates") tx.update(queueItems).set({ status: "logged" }).where(eq(queueItems.id, item.id)).run();
      continue;
    }
    if (target === item.status || (target === "pending" && item.status === "skipped")) continue;
    // Coming back as a rewatch: the old draft describes the earlier viewing.
    if (item.status === "logged" && target === "pending") tx.delete(drafts).where(eq(drafts.queueItemId, item.id)).run();
    tx.update(queueItems).set({ status: target }).where(eq(queueItems.id, item.id)).run();
  }

  for (const [key, { movieId, kind, status }] of wanted) {
    if (seen.has(key) || status === "logged") continue;
    tx.insert(queueItems).values({ userId, movieId, kind, status, position: -(latest.get(movieId) ?? 0) }).run();
  }
}
