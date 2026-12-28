export type QueueStatus = "pending" | "skipped" | "ignored" | "ready" | "exported" | "logged";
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

/** `played` comes from Plex play history; `marked` is when a film was marked watched by hand. */
export interface WatchOption {
  date: string;
  kind: "played" | "marked";
}

/** Fields the active submit method can't carry, with the text to show beside each. */
export type FieldNotes = Partial<Record<"like" | "spoilers" | "undated", string>>;

export interface QueueItem {
  id: number;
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
  skipped: ItemSummary[];
  ignored: ItemSummary[];
  ready: ItemSummary[];
}

export interface Settings {
  /** IANA name. Null until the browser reports one on first use. */
  timeZone: string | null;
  tagEnabled: boolean;
  tagName: string;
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
