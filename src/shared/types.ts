export type QueueStatus = "pending" | "skipped" | "ignored" | "ready" | "exported" | "logged" | "held";

/** `add-dates` is for films already on Letterboxd with no diary date. */
export type QueueKind = "main" | "add-dates";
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
