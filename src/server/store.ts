import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { buildWatchOptions, toLocalDate } from "../shared/dates";
import { defaultDraft, draftProblem } from "../shared/draft";
import { plexRatingToStars } from "../shared/rating";
import type { Draft, ItemAction, ItemSummary, QueueItem, QueueKind, QueueStatus, QueueSummary, Settings } from "../shared/types";
import { createBatches } from "./batches";
import type { Db } from "./db";
import { StoreError } from "./errors";
import {
  drafts,
  letterboxdEntries,
  libraries,
  movies,
  plexItems,
  plexServers,
  plexStates,
  plexWatches,
  queueItems,
  settings,
  tags,
  users,
} from "./schema";
import { csvSubmit, type SubmitMethod } from "./submit";

/** Entries that have left the app can't be edited from the queue. */
const EDITABLE: QueueStatus[] = ["pending", "skipped", "ignored", "ready"];

const NEXT_STATUS: Record<ItemAction, QueueStatus> = {
  save: "ready",
  skip: "skipped",
  ignore: "ignored",
  restore: "pending",
};

/** All reads and writes for one user. Every query is scoped by that user's ID. */
export function createStore(db: Db, userId: number, now: () => number = () => Date.now(), method: SubmitMethod = csvSubmit) {
  function getSettings(): Settings {
    const row = db.select().from(settings).where(eq(settings.userId, userId)).get();
    if (!row) throw new StoreError(404, "Settings not found.");
    const { timeZone, tagEnabled, tagName, rewatchOffers, letterboxdUser } = row;
    return { timeZone, tagEnabled, tagName, rewatchOffers, letterboxdUser };
  }

  function updateSettings(patch: Partial<Settings>): Settings {
    if (Object.keys(patch).length > 0) {
      db.update(settings).set(patch).where(eq(settings.userId, userId)).run();
    }
    return getSettings();
  }

  function userName(): string {
    return db.select().from(users).where(eq(users.id, userId)).get()?.name ?? "";
  }

  /** Where to fetch a film's poster from, if one of the user's servers has it. */
  function posterSource(id: number) {
    return db
      .select({ thumb: plexItems.thumb, serverId: plexServers.id })
      .from(queueItems)
      .innerJoin(plexItems, eq(plexItems.movieId, queueItems.movieId))
      .innerJoin(libraries, eq(libraries.id, plexItems.libraryId))
      .innerJoin(plexServers, eq(plexServers.id, libraries.serverId))
      .where(
        and(
          eq(queueItems.id, id),
          eq(queueItems.userId, userId),
          eq(plexServers.userId, userId),
          isNotNull(plexItems.thumb),
          isNotNull(plexServers.uri),
        ),
      )
      .orderBy(desc(plexServers.owned))
      .get();
  }

  function knownTags(): string[] {
    return db
      .select({ name: tags.name })
      .from(tags)
      .where(eq(tags.userId, userId))
      .orderBy(desc(tags.uses), asc(tags.name))
      .all()
      .map((t) => t.name);
  }

  function findRow(id: number) {
    const row = db
      .select({ item: queueItems, movie: movies, draft: drafts.data })
      .from(queueItems)
      .innerJoin(movies, eq(movies.id, queueItems.movieId))
      .leftJoin(drafts, eq(drafts.queueItemId, queueItems.id))
      .where(and(eq(queueItems.id, id), eq(queueItems.userId, userId)))
      .get();
    if (!row) throw new StoreError(404, "That film isn't in your queue.");
    return row;
  }

  function getItem(id: number): QueueItem {
    const { item, movie, draft } = findRow(id);
    const mine = <T extends typeof plexWatches | typeof plexStates | typeof letterboxdEntries>(table: T) =>
      and(eq(table.userId, userId), eq(table.movieId, movie.id));
    const current = getSettings();
    const plays = db.select().from(plexWatches).where(mine(plexWatches)).all();
    const state = db.select().from(plexStates).where(mine(plexStates)).get();
    const logged = db.select().from(letterboxdEntries).where(mine(letterboxdEntries)).all();
    const letterboxdDates = logged
      .flatMap((e) => (e.watchedDate ? [e.watchedDate] : []))
      .sort()
      .reverse();
    const watchOptions = buildWatchOptions(
      plays.map((p) => p.viewedAt),
      state?.lastViewedAt ?? null,
      current.timeZone ?? "UTC",
    );
    return {
      id: item.id,
      kind: item.kind,
      status: item.status,
      movie: { id: movie.id, title: movie.title, year: movie.year, hasPoster: posterSource(item.id) !== undefined },
      watchOptions,
      letterboxdDates,
      hasSavedDraft: draft !== null,
      draft:
        draft ??
        defaultDraft({
          watchOptions,
          letterboxdDates,
          // Adding a date to a logged film shouldn't suggest changing the rating it has there.
          rating:
            (item.kind === "add-dates" ? logged.find((e) => e.rating !== null)?.rating : null) ??
            plexRatingToStars(state?.rating),
          settings: current,
        }),
    };
  }

  function getQueue(): QueueSummary {
    const rows = db
      .select({ id: queueItems.id, kind: queueItems.kind, status: queueItems.status, title: movies.title, year: movies.year, draft: drafts.data })
      .from(queueItems)
      .innerJoin(movies, eq(movies.id, queueItems.movieId))
      .leftJoin(drafts, eq(drafts.queueItemId, queueItems.id))
      .where(eq(queueItems.userId, userId))
      .orderBy(asc(queueItems.position))
      .all();
    const pick = (status: QueueStatus, kind?: QueueKind): ItemSummary[] =>
      rows
        .filter((r) => r.status === status && (!kind || r.kind === kind))
        .map((r) => ({
          id: r.id,
          title: r.title,
          year: r.year,
          watchDate: r.draft?.addToDiary ? r.draft.watchDate : null,
          rating: r.draft?.rating ?? null,
        }));
    return {
      pending: pick("pending", "main"),
      addDates: pick("pending", "add-dates"),
      skipped: pick("skipped"), ignored: pick("ignored"), ready: pick("ready"),
    };
  }

  function writeDraft(id: number, data: Draft) {
    const updatedAt = now();
    db.insert(drafts)
      .values({ queueItemId: id, data, updatedAt })
      .onConflictDoUpdate({ target: drafts.queueItemId, set: { data, updatedAt } })
      .run();
  }

  function setStatus(id: number, status: QueueStatus) {
    db.update(queueItems)
      .set({ status })
      .where(and(eq(queueItems.id, id), eq(queueItems.userId, userId)))
      .run();
  }

  function requireEditable(id: number): QueueStatus {
    const { status } = findRow(id).item;
    if (!EDITABLE.includes(status)) throw new StoreError(409, "This entry has already been submitted.");
    return status;
  }

  /** Autosave. Changing an approved entry withdraws the approval until it is saved again. */
  function saveDraft(id: number, draft: Draft): QueueSummary {
    db.transaction(() => {
      const status = requireEditable(id);
      writeDraft(id, draft);
      if (status === "ready") setStatus(id, "pending");
    });
    return getQueue();
  }

  function act(id: number, action: ItemAction, draft?: Draft): QueueSummary {
    db.transaction(() => {
      requireEditable(id);
      if (action === "save") {
        if (!draft) throw new StoreError(400, "Nothing to save.");
        const today = toLocalDate(Math.floor(now() / 1000), getSettings().timeZone ?? "UTC");
        const problem = draftProblem(draft, today);
        if (problem) throw new StoreError(422, problem);
        writeDraft(id, draft);
      }
      setStatus(id, NEXT_STATUS[action]);
    });
    return getQueue();
  }

  function restoreSkipped(): QueueSummary {
    const ids = getQueue().skipped.map((i) => i.id);
    if (ids.length > 0) {
      db.update(queueItems)
        .set({ status: "pending" })
        .where(and(eq(queueItems.userId, userId), inArray(queueItems.id, ids)))
        .run();
    }
    return getQueue();
  }

  return {
    userName, posterSource, getSettings, updateSettings, knownTags, getItem, getQueue, saveDraft, act, restoreSkipped,
    fieldNotes: method.fieldNotes,
    batches: createBatches(db, userId, method, now),
  };
}

export type Store = ReturnType<typeof createStore>;
