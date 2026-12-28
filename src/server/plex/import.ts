import { and, eq, inArray, isNull, notInArray, or } from "drizzle-orm";
import type { Db } from "../db";
import {
  drafts, libraries, plexItems, plexServers, plexStates, plexWatches, queueItems,
} from "../schema";
import { externalIds, type PlexMovie, type PlexPlay } from "./client";
import { findMovie, resolveMovie, type MovieInput } from "./movies";

export interface ServerSnapshot {
  libraries: { key: string; title: string; agent: string; movies: PlexMovie[] }[];
  plays: PlexPlay[];
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const toInput = (movie: PlexMovie): MovieInput => ({
  title: movie.title,
  year: movie.year ?? null,
  ...externalIds(movie),
});

/** Libraries with no metadata agent hold home videos, so they start switched off. */
const isHomeVideo = (agent: string) => agent.endsWith(".none");

/** Stores what one server returned. All of it is saved, or none of it. */
export function saveSnapshot(db: Db, userId: number, serverId: number, snapshot: ServerSnapshot) {
  db.transaction((tx) => {
    const keys = snapshot.libraries.map((l) => l.key);
    tx.delete(libraries).where(and(eq(libraries.serverId, serverId), notInArray(libraries.key, keys))).run();

    const libraryIds = new Map<string, number>();
    const byRatingKey = new Map<string, PlexMovie>();
    for (const library of snapshot.libraries) {
      const { id } = tx
        .insert(libraries)
        .values({ serverId, key: library.key, title: library.title, included: !isHomeVideo(library.agent) })
        .onConflictDoUpdate({ target: [libraries.serverId, libraries.key], set: { title: library.title } })
        .returning({ id: libraries.id })
        .get();
      libraryIds.set(library.key, id);
      for (const movie of library.movies) byRatingKey.set(movie.ratingKey, movie);
    }

    let newest = 0;
    const imported = new Set(
      tx.select({ key: plexWatches.sourceKey }).from(plexWatches).where(eq(plexWatches.userId, userId)).all().map((w) => w.key),
    );
    for (const play of snapshot.plays) {
      if (play.type !== "movie" || !play.viewedAt) continue;
      newest = Math.max(newest, play.viewedAt);
      const sourceKey = `${serverId}:${play.historyKey}`;
      if (imported.has(sourceKey)) continue;
      const listed = play.ratingKey === undefined ? undefined : byRatingKey.get(play.ratingKey);
      // A film deleted from the library keeps only its title and release date in history.
      const released = Number(play.originallyAvailableAt?.slice(0, 4));
      const movieId = resolveMovie(
        tx,
        listed ? toInput(listed) : { title: play.title, year: released || null, tmdbId: null, imdbId: null },
      );
      tx.insert(plexWatches)
        .values({
          userId,
          movieId,
          viewedAt: play.viewedAt,
          libraryId: libraryIds.get(String(play.librarySectionID)) ?? null,
          sourceKey,
        })
        .onConflictDoNothing()
        .run();
    }

    const played = new Set(
      tx.select({ id: plexWatches.movieId }).from(plexWatches).where(eq(plexWatches.userId, userId)).all().map((w) => w.id),
    );
    for (const library of snapshot.libraries) {
      const libraryId = libraryIds.get(library.key)!;
      tx.delete(plexItems).where(eq(plexItems.libraryId, libraryId)).run();
      for (const movie of library.movies) {
        const watched = (movie.viewCount ?? 0) > 0;
        const movieId = watched ? resolveMovie(tx, toInput(movie)) : findMovie(tx, toInput(movie))?.id;
        if (movieId === undefined || (!watched && !played.has(movieId))) continue;
        tx.insert(plexItems)
          .values({
            libraryId,
            movieId,
            ratingKey: movie.ratingKey,
            thumb: movie.thumb ?? null,
            rating: movie.userRating ?? null,
            lastViewedAt: watched ? (movie.lastViewedAt ?? null) : null,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    if (newest > 0) {
      const current = tx.select().from(plexServers).where(eq(plexServers.id, serverId)).get()?.historyCursor ?? 0;
      tx.update(plexServers).set({ historyCursor: Math.max(newest, current) }).where(eq(plexServers.id, serverId)).run();
    }
  });
}

/** Brings the queue in line with what Plex shows in the included libraries. */
export function rebuildQueue(db: Db, userId: number) {
  db.transaction((tx: Tx) => {
    const items = tx
      .select({ movieId: plexItems.movieId, rating: plexItems.rating, lastViewedAt: plexItems.lastViewedAt })
      .from(plexItems)
      .innerJoin(libraries, eq(libraries.id, plexItems.libraryId))
      .innerJoin(plexServers, eq(plexServers.id, libraries.serverId))
      .where(and(eq(plexServers.userId, userId), eq(libraries.included, true)))
      .all();
    const watches = tx
      .select({ movieId: plexWatches.movieId, viewedAt: plexWatches.viewedAt })
      .from(plexWatches)
      .leftJoin(libraries, eq(libraries.id, plexWatches.libraryId))
      .where(and(eq(plexWatches.userId, userId), or(isNull(plexWatches.libraryId), eq(libraries.included, true))))
      .all();

    // The same film on several servers: keep the latest view, and the rating that goes with it.
    const states = new Map<number, { rating: number | null; ratedAt: number; lastViewedAt: number | null }>();
    const latest = new Map<number, number>();
    const seen = (movieId: number, at: number) => latest.set(movieId, Math.max(latest.get(movieId) ?? 0, at));
    for (const item of items) {
      const at = item.lastViewedAt ?? 0;
      const state = states.get(item.movieId) ?? { rating: null, ratedAt: -1, lastViewedAt: null };
      if (item.rating !== null && at > state.ratedAt) Object.assign(state, { rating: item.rating, ratedAt: at });
      if (at > (state.lastViewedAt ?? 0)) state.lastViewedAt = at;
      states.set(item.movieId, state);
      seen(item.movieId, at);
    }
    for (const watch of watches) seen(watch.movieId, watch.viewedAt);

    tx.delete(plexStates).where(eq(plexStates.userId, userId)).run();
    for (const [movieId, { rating, lastViewedAt }] of states) {
      tx.insert(plexStates).values({ userId, movieId, rating, lastViewedAt }).run();
    }

    for (const [movieId, at] of latest) {
      // Most recently watched first; films with no date go last.
      const position = -at;
      tx.insert(queueItems)
        .values({ userId, movieId, position })
        .onConflictDoUpdate({ target: [queueItems.userId, queueItems.movieId, queueItems.kind], set: { position } })
        .run();
    }

    // Drop films that no longer count as watched, unless the user has started on them.
    const stale = tx
      .select({ id: queueItems.id, movieId: queueItems.movieId })
      .from(queueItems)
      .leftJoin(drafts, eq(drafts.queueItemId, queueItems.id))
      .where(and(eq(queueItems.userId, userId), eq(queueItems.status, "pending"), isNull(drafts.queueItemId)))
      .all()
      .filter((q) => !latest.has(q.movieId))
      .map((q) => q.id);
    for (let i = 0; i < stale.length; i += 500) {
      tx.delete(queueItems).where(inArray(queueItems.id, stale.slice(i, i + 500))).run();
    }
  });
}
