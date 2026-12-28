import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { toLocalDate } from "../shared/dates";
import { titleKey } from "../shared/titles";
import type { Batch, ExportStatus, Submission } from "../shared/types";
import type { Db } from "./db";
import { StoreError } from "./errors";
import { buildCsvFiles } from "./letterboxd/importCsv";
import { batches, batchItems, drafts, letterboxdEntries, movies, queueItems, settings } from "./schema";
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
    const { batch, items } = findBatch(id);
    const { timeZone } = db.select().from(settings).where(eq(settings.userId, userId)).get()!;
    const date = toLocalDate(Math.floor(batch.createdAt / 1000), timeZone ?? "UTC");
    return buildCsvFiles(items.map((i) => i.data), `${date}-${id}`);
  }

  function describe(id: number): Batch {
    const { batch, items } = findBatch(id);
    return {
      id,
      createdAt: batch.createdAt,
      status: batch.status,
      method: batch.method,
      files: batch.status === "open" && batch.method === "file" ? files(id).map((f) => f.name) : [],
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
    return {
      conflicts: conflicts(),
      batches: all.filter((b) => b.status !== "returned").map((b) => describe(b.id)),
      method: method.kind,
      refused: refused(),
      sending: false,
      stopped: null,
    };
  }

  /** Why Letterboxd refused each film, until the user changes it. */
  function refused(): ExportStatus["refused"] {
    const reasons = new Map<number, string>();
    const rows = db
      .select({ id: queueItems.id, error: batchItems.error })
      .from(batchItems)
      .innerJoin(queueItems, eq(queueItems.id, batchItems.queueItemId))
      .innerJoin(drafts, and(eq(drafts.queueItemId, queueItems.id), eq(drafts.updatedAt, batchItems.savedAt)))
      .where(and(eq(queueItems.userId, userId), eq(queueItems.status, "ready"), eq(batchItems.result, "failed")))
      .orderBy(asc(batchItems.id))
      .all();
    for (const { id, error } of rows) if (error !== null) reasons.set(id, error);
    return [...reasons].map(([id, error]) => ({ id, error }));
  }

  function addLogged({ movieId, savedAt, data }: typeof batchItems.$inferSelect) {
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
      const unfinished = and(eq(batches.userId, userId), eq(batches.status, "open"), eq(batches.method, "api"));
      if (method.kind === "api" && db.select().from(batches).where(unfinished).get()) {
        throw new StoreError(409, "Finish sending the last films first.");
      }
      const { id } = db.insert(batches).values({ userId, createdAt: now(), method: method.kind }).returning().get();
      for (const { id: queueItemId, movie, draft, savedAt } of entries) {
        const data: Submission = {
          title: movie.title,
          year: movie.year,
          tmdbId: movie.tmdbId,
          imdbId: movie.imdbId,
          draft,
          holdReview: !method.flagsSpoilers && draft.spoilers && draft.review.trim() !== "" && !includeSpoilers,
        };
        db.insert(batchItems).values({ batchId: id, queueItemId, movieId: movie.id, savedAt, data }).run();
      }
      setStatus(unique, "exported");
      return status();
    });
  }

  function openBatch(id: number, kind?: SubmitMethod["kind"]) {
    const found = findBatch(id);
    if (found.batch.status !== "open") throw new StoreError(409, "That export is already finished.");
    if (kind && found.batch.method !== kind) throw new StoreError(409, "That doesn't apply to this export.");
    return found;
  }

  /** The user has checked the import. Films listed in `failed` go back to the ready list. */
  function confirm(id: number, failed: number[]): ExportStatus {
    return db.transaction(() => {
      const { items } = openBatch(id, "file");
      const known = new Set(items.map((i) => i.id));
      if (failed.some((f) => !known.has(f))) throw new StoreError(422, "That film isn't in this export.");
      const imported = items.filter((i) => !failed.includes(i.id));
      if (imported.length === 0) throw new StoreError(422, "If nothing was imported, return the whole export instead.");

      for (const item of items) {
        const result = failed.includes(item.id) ? "failed" : "logged";
        db.update(batchItems).set({ result }).where(eq(batchItems.id, item.id)).run();
      }
      imported.forEach(addLogged);
      setStatus(imported.map((i) => i.queueItemId), "logged");
      setStatus(items.filter((i) => failed.includes(i.id)).map((i) => i.queueItemId), "ready");
      db.update(batches).set({ status: "logged" }).where(eq(batches.id, id)).run();
      return status();
    });
  }

  /** Puts everything that hasn't been logged back in the ready list. */
  function giveBack(id: number): ExportStatus {
    return db.transaction(() => {
      const { items } = openBatch(id);
      const left = items.filter((i) => i.result === null);
      setStatus(left.map((i) => i.queueItemId), "ready");
      const untouched = left.length === items.length;
      if (!untouched) db.delete(batchItems).where(and(eq(batchItems.batchId, id), isNull(batchItems.result))).run();
      db.update(batches).set({ status: untouched ? "returned" : "logged" }).where(eq(batches.id, id)).run();
      return status();
    });
  }

  /** What's left to send in a batch for the API. */
  function unsent(id: number): PendingItem[] {
    return openBatch(id, "api").items.filter((i) => i.result === null);
  }

  function findItem(itemId: number) {
    const item = db.select().from(batchItems).where(eq(batchItems.id, itemId)).get();
    if (!item) throw new StoreError(404, "That film isn't in this export.");
    return { item, items: openBatch(item.batchId, "api").items };
  }

  /** Recorded before sending, so a crash or lost answer can't lead to a second entry. */
  function setAttempted(itemId: number, attempted: boolean) {
    findItem(itemId);
    db.update(batchItems).set({ attemptedAt: attempted ? now() : null }).where(eq(batchItems.id, itemId)).run();
  }

  /** Records what happened to one sent film. A refused one goes back to the ready list. */
  function finish(itemId: number, error: string | null) {
    db.transaction(() => {
      const { item, items } = findItem(itemId);
      db.update(batchItems).set({ result: error === null ? "logged" : "failed", error }).where(eq(batchItems.id, itemId)).run();
      if (error === null) addLogged(item);
      setStatus([item.queueItemId], error === null ? "logged" : "ready");
      if (items.every((i) => i.id === itemId || i.result !== null)) {
        db.update(batches).set({ status: "logged" }).where(eq(batches.id, item.batchId)).run();
      }
    });
  }

  return { status, create, confirm, giveBack, files, unsent, setAttempted, finish };
}

export type PendingItem = typeof batchItems.$inferSelect;
export type Batches = ReturnType<typeof createBatches>;
