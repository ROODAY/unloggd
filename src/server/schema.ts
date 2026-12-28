import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { Draft, QueueStatus } from "../shared/types";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
});

const userId = () =>
  integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const settings = sqliteTable("settings", {
  userId: userId().primaryKey(),
  timeZone: text("time_zone"),
  tagEnabled: integer("tag_enabled", { mode: "boolean" }).notNull(),
  tagName: text("tag_name").notNull(),
});

export const movies = sqliteTable("movies", {
  id: integer("id").primaryKey(),
  title: text("title").notNull(),
  year: integer("year"),
  tmdbId: integer("tmdb_id"),
  imdbId: text("imdb_id"),
});

const movieId = () =>
  integer("movie_id")
    .notNull()
    .references(() => movies.id, { onDelete: "cascade" });

/** Plays from Plex history. `viewedAt` is raw Unix seconds; convert it only for display. */
export const plexWatches = sqliteTable(
  "plex_watches",
  { id: integer("id").primaryKey(), userId: userId(), movieId: movieId(), viewedAt: integer("viewed_at").notNull() },
  (t) => [uniqueIndex("plex_watches_unique").on(t.userId, t.movieId, t.viewedAt)],
);

/** Watched state and rating, kept apart from history because manual marks create no plays. */
export const plexStates = sqliteTable(
  "plex_states",
  { userId: userId(), movieId: movieId(), rating: real("rating"), lastViewedAt: integer("last_viewed_at") },
  (t) => [primaryKey({ columns: [t.userId, t.movieId] })],
);

export const letterboxdEntries = sqliteTable(
  "letterboxd_entries",
  {
    id: integer("id").primaryKey(),
    userId: userId(),
    movieId: movieId(),
    watchedDate: text("watched_date"),
    rating: real("rating"),
  },
  (t) => [index("letterboxd_entries_movie").on(t.userId, t.movieId)],
);

export const tags = sqliteTable(
  "tags",
  { userId: userId(), name: text("name").notNull(), uses: integer("uses").notNull().default(0) },
  (t) => [primaryKey({ columns: [t.userId, t.name] })],
);

export const queueItems = sqliteTable(
  "queue_items",
  {
    id: integer("id").primaryKey(),
    userId: userId(),
    movieId: movieId(),
    kind: text("kind").$type<"main" | "add-dates">().notNull().default("main"),
    status: text("status").$type<QueueStatus>().notNull().default("pending"),
    position: integer("position").notNull(),
  },
  (t) => [
    uniqueIndex("queue_items_unique").on(t.userId, t.movieId, t.kind),
    index("queue_items_order").on(t.userId, t.status, t.position),
  ],
);

export const drafts = sqliteTable("drafts", {
  queueItemId: integer("queue_item_id")
    .primaryKey()
    .references(() => queueItems.id, { onDelete: "cascade" }),
  data: text("data", { mode: "json" }).$type<Draft>().notNull(),
  updatedAt: integer("updated_at").notNull(),
});
