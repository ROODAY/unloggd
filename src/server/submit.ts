import type { FieldNotes } from "../shared/types";

/**
 * What the form needs to know about the active submit method. The queue and form
 * only see these notes, never which method is active.
 */
export const csvFieldNotes: FieldNotes = {
  like: "Saved here, but the export can't include Likes.",
  spoilers: "The export can't include this flag. Spoiler reviews are held back so you can add them by hand.",
  undated: "Without a date, the export leaves out tags and “watched before”.",
};
