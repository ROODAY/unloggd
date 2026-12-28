import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { titleKey } from "../shared/titles";
import type { Batch, ExportStatus, Submission } from "../shared/types";
import type { Db } from "./db";
import { StoreError } from "./errors";
import { batches, batchItems, drafts, letterboxdEntries, movies, queueItems } from "./schema";
import type { SubmitMethod } from "./submit";

/** Groups of approved entries on their way to Letterboxd, for one user. */
export function createBatches(db: Db, userId: number, method: SubmitMethod, now: () => number) {
  /** Films saved in the queue and not yet in a batch, in queue order. */
  function readyEntries(ids?: number[]) {
    return db
      .select({ id: queueItems.id, movie: movies, draft: drafts.data, savedAt: drafts.updatedAt })
      .from(queueItems)
      .innerJoin(movies, eq(movies.id, queueItems.movieId))
      .innerJoin(drafts, eq(drafts.queueItemId, queueItems.id))
      .where(and(eq(queueItems.userId, userId), eq(queueItems.status, "ready"), ids && inArray(queueItems.id, ids)))
      .orderBy(asc(queueItems.position))
      .all();
  }

  /** Saved films that already have a diary entry on the same date, which importing would change. */
  function conflicts(): number[] {
    const logged = new Set(
      db
        .select({ movieId: letterboxdEntries.movieId, date: letterboxdEntries.watchedDate })
        .from(letterboxdEntries)
        .where(eq(letterboxdEntries.userId, userId))
        .all()
        .map((e) => `${e.movieId}/${e.date}`),
    );
    return readyEntries()
      .filter((e) => e.draft.addToDiary && logged.has(`${e.movie.id}/${e.draft.watchDate}`))
      .map((e) => e.id);
  }

  function findBatch(id: number) {
    const batch = db.select().from(batches).where(and(eq(batches.id, id), eq(batches.userId, userId))).get();
    if (!batch) throw new StoreError(404, "That export doesn't exist.");
    const items = db.select().from(batchItems).where(eq(batchItems.batchId, id)).orderBy(asc(batchItems.id)).all();
    return { batch, items };
  }

  function files(id: number) {
    return method.files(findBatch(id).items.map((i) => i.data));
  }

  function describe(id: number): Batch {
    const { batch, items } = findBatch(id);
    return {
      id,
      createdAt: batch.createdAt,
      status: batch.status,
      files: batch.status === "open" ? files(id).map((f) => f.name) : [],
      items: items.map(({ id, result, data }) => ({
        id,
        result,
        title: data.title,
        year: data.year,
        watchDate: data.draft.addToDiary ? data.draft.watchDate : null,
        like: data.draft.like,
        spoilerReview: data.draft.spoilers && data.draft.review.trim() ? data.draft.review : null,
        holdReview: data.holdReview,
        hasId: data.tmdbId !== null || data.imdbId !== null,
        link: data.tmdbId === null ? null : `https://letterboxd.com/tmdb/${data.tmdbId}`,
      })),
    };
  }

  function status(): ExportStatus {
    const all = db.select().from(batches).where(eq(batches.userId, userId)).orderBy(desc(batches.id)).all();
    return { conflicts: conflicts(), batches: all.filter((b) => b.status !== "returned").map((b) => describe(b.id)) };
  }

  function setStatus(ids: (number | null)[], next: "ready" | "exported" | "logged") {
    const present = ids.filter((id) => id !== null);
    for (const id of present) {
      db.update(queueItems).set({ status: next }).where(and(eq(queueItems.id, id), eq(queueItems.userId, userId))).run();
    }
  }

  /** Takes the chosen saved films out of the ready list and into a new batch. */
  function create(ids: number[], includeSpoilers: boolean): ExportStatus {
    return db.transaction(() => {
      const unique = [...new Set(ids)];
      const chosen = new Set(unique);
      const entries = readyEntries().filter((e) => chosen.has(e.id));
      if (unique.length === 0) throw new StoreError(422, "Choose at least one film.");
      if (entries.length !== unique.length) {
        throw new StoreError(409, "Some of these films have changed since this page loaded. Reload and try again.");
      }
      const { id } = db.insert(batches).values({ userId, createdAt: now() }).returning().get();
      for (const { id: queueItemId, movie, draft, savedAt } of entries) {
        const data: Submission = {
          title: movie.title,
          year: movie.year,
          tmdbId: movie.tmdbId,
          imdbId: movie.imdbId,
          draft,
          holdReview: draft.spoilers && draft.review.trim() !== "" && !includeSpoilers,
        };
        db.insert(batchItems).values({ batchId: id, queueItemId, movieId: movie.id, savedAt, data }).run();
      }
      setStatus(unique, "exported");
      return status();
    });
  }

  function openBatch(id: number) {
    const found = findBatch(id);
    if (found.batch.status !== "open") throw new StoreError(409, "That export is already finished.");
    return found;
  }

  /** The user has checked the import. Films listed in `failed` go back to the ready list. */
  function confirm(id: number, failed: number[]): ExportStatus {
    return db.transaction(() => {
      const { items } = openBatch(id);
      const known = new Set(items.map((i) => i.id));
      if (failed.some((f) => !known.has(f))) throw new StoreError(422, "That film isn't in this export.");
      const imported = items.filter((i) => !failed.includes(i.id));
      if (imported.length === 0) throw new StoreError(422, "If nothing was imported, return the whole export instead.");

      for (const item of items) {
        const result = failed.includes(item.id) ? "failed" : "logged";
        db.update(batchItems).set({ result }).where(eq(batchItems.id, item.id)).run();
      }
      for (const { movieId, savedAt, data } of imported) {
        db.insert(letterboxdEntries)
          .values({
            userId,
            movieId,
            source: "app",
            title: data.title,
            titleKey: titleKey(data.title),
            year: data.year,
            tmdbId: data.tmdbId,
            watchedDate: data.draft.addToDiary ? data.draft.watchDate : null,
            rating: data.draft.rating,
            savedAt: Math.floor(savedAt / 1000),
          })
          .run();
      }
      setStatus(imported.map((i) => i.queueItemId), "logged");
      setStatus(items.filter((i) => failed.includes(i.id)).map((i) => i.queueItemId), "ready");
      db.update(batches).set({ status: "logged" }).where(eq(batches.id, id)).run();
      return status();
    });
  }

  /** The import didn't happen. Everything goes back to the ready list. */
  function giveBack(id: number): ExportStatus {
    return db.transaction(() => {
      const { items } = openBatch(id);
      setStatus(items.map((i) => i.queueItemId), "ready");
      db.update(batches).set({ status: "returned" }).where(eq(batches.id, id)).run();
      return status();
    });
  }

  return { status, create, confirm, giveBack, files };
}
