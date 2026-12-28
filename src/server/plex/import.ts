import { and, eq, notInArray } from "drizzle-orm";
import type { Db } from "../db";
import { libraries, plexItems, plexServers, plexWatches } from "../schema";
import { externalIds, type PlexMovie, type PlexPlay } from "./client";
import { findMovie, resolveMovie, type MovieInput } from "./movies";

export interface ServerSnapshot {
  libraries: { key: string; title: string; agent: string; movies: PlexMovie[] }[];
  plays: PlexPlay[];
}

const toInput = (movie: PlexMovie): MovieInput => ({
  title: movie.title,
  year: movie.year ?? null,
  ...externalIds(movie),
  runtime: movie.duration ? Math.round(movie.duration / 1000) : null,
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
