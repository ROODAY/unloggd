export type QueueStatus = "pending" | "skipped" | "ignored" | "ready" | "exported" | "logged" | "held";

/** `add-dates` is for films already on Letterboxd with no diary date. */
export type QueueKind = "main" | "add-dates";
/** How approved entries reach Letterboxd: a file the user imports, or the API. */
export type SubmitKind = "file" | "api";
export type ItemAction = "save" | "skip" | "ignore" | "restore";

export interface Draft {
  addToDiary: boolean;
  /** Calendar date, YYYY-MM-DD, in the user's time zone. Null until one is picked. */
  watchDate: string | null;
  rewatch: boolean;
  /** True once the user sets `rewatch` by hand; it then stops following the date. */
  rewatchTouched: boolean;
  /** 0.5 to 5 in half steps, or null for no rating. */
  rating: number | null;
  like: boolean;
  review: string;
  spoilers: boolean;
  tags: string[];
}

/** `played` is in Plex's play history; `unsure` is only a last-viewed date. */
export interface WatchOption {
  date: string;
  kind: "played" | "unsure";
}

/** Fields the active submit method can't carry, with the text to show beside each. */
export type FieldNotes = Partial<Record<"like" | "spoilers" | "undated", string>>;

export interface QueueItem {
  id: number;
  kind: QueueKind;
  status: QueueStatus;
  movie: { id: number; title: string; year: number | null; hasPoster: boolean };
  watchOptions: WatchOption[];
  letterboxdDates: string[];
  draft: Draft;
  hasSavedDraft: boolean;
}

export interface ItemSummary {
  id: number;
  title: string;
  year: number | null;
  watchDate: string | null;
  rating: number | null;
}

export interface QueueSummary {
  pending: ItemSummary[];
  addDates: ItemSummary[];
  skipped: ItemSummary[];
  ignored: ItemSummary[];
  ready: ItemSummary[];
}

/** Everything known about an approved entry, kept even where the submit method can't carry it. */
export interface Submission {
  title: string;
  year: number | null;
  tmdbId: number | null;
  imdbId: string | null;
  draft: Draft;
  /** Leave the review out, because it has spoilers and can't be flagged. */
  holdReview: boolean;
}

export interface BatchItem {
  id: number;
  /** Null while the batch is open. */
  result: "logged" | "failed" | null;
  title: string;
  year: number | null;
  watchDate: string | null;
  like: boolean;
  spoilerReview: string | null;
  holdReview: boolean;
  /** Without a TMDB or IMDb ID, Letterboxd guesses the film from its title. */
  hasId: boolean;
  link: string | null;
}

export interface Batch {
  id: number;
  /** Milliseconds. */
  createdAt: number;
  status: "open" | "logged" | "returned";
  method: SubmitKind;
  files: string[];
  items: BatchItem[];
}

export interface ExportStatus {
  /** Saved films already in the diary on the same date. */
  conflicts: number[];
  /** Newest first, without ones that were returned. */
  batches: Batch[];
  method: SubmitKind;
  /** Why Letterboxd refused a film that is back in the ready list. */
  refused: { id: number; error: string }[];
  sending: boolean;
  /** Why sending stopped early. */
  stopped: string | null;
}

export interface Settings {
  /** IANA name. Null until the browser reports one on first use. */
  timeZone: string | null;
  tagEnabled: boolean;
  tagName: string;
  /** Offer films already in the diary again when Plex shows a newer watch. */
  rewatchOffers: boolean;
  letterboxdUser: string | null;
}

/** A Plex film that might already be on Letterboxd. It stays out of the queue. */
export interface UncertainMatch {
  movie: { id: number; title: string; year: number | null };
  candidates: { title: string; year: number | null; uri: string | null }[];
}

export interface LetterboxdStatus {
  /** Unix seconds. Null until an export has been added. */
  exportImportedAt: number | null;
  films: number;
  diaryEntries: number;
  /** Plex films found on Letterboxd. */
  matched: number;
  feedError: string | null;
  uncertain: UncertainMatch[];
  /** Null when API access is turned off, which is the default. */
  api: LetterboxdApiStatus | null;
}

export interface LetterboxdApiStatus {
  /** Null until the user connects their account. */
  username: string | null;
  /** Unix seconds. */
  lastReadAt: number | null;
  error: string | null;
}

export interface LibraryInfo {
  id: number;
  title: string;
  server: string;
  included: boolean;
}

export interface SyncStatus {
  running: boolean;
  /** Unix seconds. */
  lastSyncedAt: number | null;
  error: string | null;
  servers: { name: string; error: string | null }[];
  libraries: LibraryInfo[];
}

export interface Bootstrap {
  userName: string;
  /** True when running on made-up sample data, with no sign-in. */
  demo: boolean;
  settings: Settings;
  knownTags: string[];
  fieldNotes: FieldNotes;
}
