import type { FieldNotes, Submission } from "../shared/types";
import { buildCsvFiles } from "./letterboxd/importCsv";

export interface CsvFile {
  name: string;
  content: string;
}

/**
 * One way of getting approved entries onto Letterboxd. The queue and form only see
 * `fieldNotes`, never which method is active.
 */
export interface SubmitMethod {
  fieldNotes: FieldNotes;
  /** Files for the user to import. Entries count as logged only once the user confirms. */
  files(entries: Submission[]): CsvFile[];
}

export const csvSubmit: SubmitMethod = {
  fieldNotes: {
    like: "Saved here, but the export can't include Likes.",
    spoilers: "The export can't include this flag. Spoiler reviews are held back so you can add them by hand.",
    undated: "Without a date, the export leaves out tags and “watched before”.",
  },
  files: (entries) => buildCsvFiles(entries),
};
