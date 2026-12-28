import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { Draft, QueueStatus, Submission, SubmitKind } from "../shared/types";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  /** plex.tv account ID. Null only for the sample-data user. */
  plexId: integer("plex_id").unique(),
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
  rewatchOffers: integer("rewatch_offers", { mode: "boolean" }).notNull().default(true),
  letterboxdUser: text("letterboxd_user"),
  exportImportedAt: integer("export_imported_at"),
});

export const movies = sqliteTable("movies", {
  id: integer("id").primaryKey(),
  title: text("title").notNull(),
  year: integer("year"),
  tmdbId: integer("tmdb_id"),
  imdbId: text("imdb_id"),
  /** Normalised title, for matching films that have no ID. */
  titleKey: text("title_key").notNull().default(""),
}, (t) => [index("movies_tmdb").on(t.tmdbId), index("movies_imdb").on(t.imdbId), index("movies_title").on(t.titleKey, t.year)]);

const movieId = () =>
  integer("movie_id")
    .notNull()
    .references(() => movies.id, { onDelete: "cascade" });

/** Plays from Plex history. `viewedAt` is raw Unix seconds; convert it only for display. */
export const plexWatches = sqliteTable(
  "plex_watches",
  {
    id: integer("id").primaryKey(),
    userId: userId(),
    movieId: movieId(),
    viewedAt: integer("viewed_at").notNull(),
    libraryId: integer("library_id").references(() => libraries.id, { onDelete: "set null" }),
    /** Server and history ID in Plex, so a play is never imported twice. */
    sourceKey: text("source_key"),
  },
  (t) => [
    uniqueIndex("plex_watches_unique").on(t.userId, t.movieId, t.viewedAt),
    uniqueIndex("plex_watches_source").on(t.userId, t.sourceKey),
  ],
);

/** Watched state and rating, kept apart from history because manual marks create no plays. */
export const plexStates = sqliteTable(
  "plex_states",
  { userId: userId(), movieId: movieId(), rating: real("rating"), lastViewedAt: integer("last_viewed_at") },
  (t) => [primaryKey({ columns: [t.userId, t.movieId] })],
);

/** What the user already has on Letterboxd: one row per diary entry, or one undated row per film. */
export const letterboxdEntries = sqliteTable(
  "letterboxd_entries",
  {
    id: integer("id").primaryKey(),
    userId: userId(),
    /** The Plex film this was matched to, if any. Worked out again on every sync. */
    movieId: integer("movie_id").references(() => movies.id, { onDelete: "set null" }),
    source: text("source").$type<"export" | "feed" | "api" | "app">().notNull().default("export"),
    title: text("title").notNull().default(""),
    titleKey: text("title_key").notNull().default(""),
    year: integer("year"),
    tmdbId: integer("tmdb_id"),
    uri: text("uri"),
    watchedDate: text("watched_date"),
    rating: real("rating"),
    /** For entries this app submitted: when the user saved them, in Unix seconds. */
    savedAt: integer("saved_at"),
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

/** A group of entries exported or sent together. */
export const batches = sqliteTable("batches", {
  id: integer("id").primaryKey(),
  userId: userId(),
  createdAt: integer("created_at").notNull(),
  status: text("status").$type<"open" | "logged" | "returned">().notNull().default("open"),
  method: text("method").$type<SubmitKind>().notNull().default("file"),
});

export const batchItems = sqliteTable(
  "batch_items",
  {
    id: integer("id").primaryKey(),
    batchId: integer("batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    queueItemId: integer("queue_item_id").references(() => queueItems.id, { onDelete: "set null" }),
    movieId: integer("movie_id").references(() => movies.id, { onDelete: "set null" }),
    savedAt: integer("saved_at").notNull(),
    /** The entry exactly as it was exported. */
    data: text("data", { mode: "json" }).$type<Submission>().notNull(),
    result: text("result").$type<"logged" | "failed">(),
    /** Why Letterboxd refused it. */
    error: text("error"),
    /** Set just before sending. Without a result, the entry may or may not have arrived. */
    attemptedAt: integer("attempted_at"),
  },
  (t) => [index("batch_items_batch").on(t.batchId)],
);

/** A user's Letterboxd account, when API access is turned on. Tokens are encrypted. */
export const letterboxdConnections = sqliteTable("letterboxd_connections", {
  userId: userId().primaryKey(),
  memberId: text("member_id").notNull(),
  username: text("username").notNull(),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  /** Unix seconds. Null if Letterboxd didn't say. */
  expiresAt: integer("expires_at"),
  lastReadAt: integer("last_read_at"),
  error: text("error"),
});

/** One browser signed in as one user. Only a hash of the cookie is kept. */
export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: userId(),
  expiresAt: integer("expires_at").notNull(),
});

/** A Plex sign-in that has been started but not finished. */
export const loginAttempts = sqliteTable("login_attempts", {
  tokenHash: text("token_hash").primaryKey(),
  pinId: integer("pin_id").notNull(),
  /** Encrypted device identity, including its private key. */
  identity: text("identity").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const plexConnections = sqliteTable("plex_connections", {
  userId: userId().primaryKey(),
  /** Encrypted. Plex ties token refresh to a device, so every sign-in has its own identity. */
  identity: text("identity").notNull(),
  token: text("token").notNull(),
  lastSyncedAt: integer("last_synced_at"),
  error: text("error"),
});

export const plexServers = sqliteTable(
  "plex_servers",
  {
    id: integer("id").primaryKey(),
    userId: userId(),
    machineId: text("machine_id").notNull(),
    name: text("name").notNull(),
    owned: integer("owned", { mode: "boolean" }).notNull(),
    /** Last address that worked, and the encrypted token for this server. */
    uri: text("uri"),
    token: text("token").notNull(),
    /** Newest play seen, so later syncs only ask for what's new. */
    historyCursor: integer("history_cursor"),
    lastSyncedAt: integer("last_synced_at"),
    error: text("error"),
  },
  (t) => [uniqueIndex("plex_servers_unique").on(t.userId, t.machineId)],
);

export const libraries = sqliteTable(
  "libraries",
  {
    id: integer("id").primaryKey(),
    serverId: integer("server_id")
      .notNull()
      .references(() => plexServers.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    title: text("title").notNull(),
    included: integer("included", { mode: "boolean" }).notNull(),
  },
  (t) => [uniqueIndex("libraries_unique").on(t.serverId, t.key)],
);

/** Watched films as each server lists them. */
export const plexItems = sqliteTable(
  "plex_items",
  {
    id: integer("id").primaryKey(),
    libraryId: integer("library_id")
      .notNull()
      .references(() => libraries.id, { onDelete: "cascade" }),
    ratingKey: text("rating_key").notNull(),
    movieId: movieId(),
    thumb: text("thumb"),
    rating: real("rating"),
    lastViewedAt: integer("last_viewed_at"),
  },
  (t) => [uniqueIndex("plex_items_unique").on(t.libraryId, t.ratingKey), index("plex_items_movie").on(t.movieId)],
);
