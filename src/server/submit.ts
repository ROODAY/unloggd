import type { FieldNotes, SubmitKind } from "../shared/types";

/**
 * One way of getting approved entries onto Letterboxd. The queue and form only see
 * `fieldNotes`, never which method is active.
 */
export interface SubmitMethod {
  kind: SubmitKind;
  fieldNotes: FieldNotes;
  /** Whether a review can be marked as having spoilers. */
  flagsSpoilers: boolean;
}

/** A file the user imports. See `letterboxd/importCsv.ts`. */
export const csvSubmit: SubmitMethod = {
  kind: "file",
  fieldNotes: {
    like: "Saved here, but the export can't include Likes.",
    spoilers: "The export can't include this flag. Spoiler reviews are held back so you can add them by hand.",
    undated: "Without a date, the export leaves out tags and “watched before”.",
  },
  flagsSpoilers: false,
};

/** Letterboxd's API. See `letterboxd/apiService.ts`. */
export const apiSubmit: SubmitMethod = {
  kind: "api",
  fieldNotes: { undated: "Without a date, “watched before” isn't sent, and tags are only sent with a review." },
  flagsSpoilers: true,
};
