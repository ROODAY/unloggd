import { APP } from "../../config/app";
import type { Submission } from "../../shared/types";

/**
 * Writes Letterboxd's import format: https://letterboxd.com/about/importing-data/
 * Unlike Letterboxd's own exports, quotes inside text are escaped with a backslash.
 *
 * Text that looks like a spreadsheet formula is left as it is, because changing it
 * would change what lands on Letterboxd. These files aren't meant for spreadsheets.
 */

const HEADER = "tmdbID,imdbID,Title,Year,Rating,WatchedDate,Rewatch,Tags,Review\n";

/** Letterboxd's limits per file. The film count is only stated on https://letterboxd.com/import/ */
const MAX_BYTES = 1_000_000;
const MAX_FILMS = 1_900;

function quote(text: string): string {
  if (text === "") return "";
  const escaped = text
    .replace(/\r\n?/g, "\n")
    // Control characters other than tab and line break.
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .replaceAll('"', '\\"');
  // Backslashes are only special before a quote (checked with Letterboxd's importer on
  // 2026-12-28). The space stops one at the end from escaping the closing quote.
  return `"${escaped}${escaped.endsWith("\\") ? " " : ""}"`;
}

function toRow({ title, year, tmdbId, imdbId, draft, holdReview }: Submission): string {
  const date = draft.addToDiary ? draft.watchDate : null;
  return `${[
    tmdbId ?? "",
    imdbId ?? "",
    quote(title),
    year ?? "",
    draft.rating ?? "",
    date ?? "",
    date && draft.rewatch ? "true" : "",
    date ? quote(draft.tags.join(", ")) : "",
    holdReview ? "" : quote(draft.review.trim()),
  ].join(",")}\n`;
}

/** `label` goes in the file names, to tell one export from another. */
export function buildCsvFiles(entries: Submission[], label: string) {
  const files: string[] = [];
  let size = Infinity;
  let count = 0;
  for (const entry of entries) {
    const row = toRow(entry);
    const bytes = Buffer.byteLength(row);
    if (size + bytes > MAX_BYTES || count === MAX_FILMS) {
      files.push(HEADER);
      size = Buffer.byteLength(HEADER);
      count = 0;
    }
    files[files.length - 1] += row;
    size += bytes;
    count++;
  }
  const base = `${APP.name.toLowerCase()}-letterboxd-${label}`;
  return files.map((content, i) => ({ name: files.length === 1 ? `${base}.csv` : `${base}-part-${i + 1}-of-${files.length}.csv`, content }));
}
