import { isCalendarDate } from "../../shared/dates";
import { isValidRating } from "../../shared/rating";
import { splitTags } from "../../shared/tags";
import { parseCsv } from "./csv";
import { readZip, UploadError } from "./zip";

export interface LetterboxdEntry {
  title: string;
  year: number | null;
  tmdbId: number | null;
  uri: string | null;
  watchedDate: string | null;
  rating: number | null;
}

export interface LetterboxdExport {
  entries: LetterboxdEntry[];
  /** Tags with how often each is used. */
  tags: Map<string, number>;
}

/** Only these are read. The export also holds profile details, which aren't needed. */
const FILES = ["watched.csv", "diary.csv", "ratings.csv", "reviews.csv"];

const toYear = (value: string | undefined) => (/^\d{4}$/.test(value ?? "") ? Number(value) : null);
const toRating = (value: string | undefined) => (value && isValidRating(Number(value)) ? Number(value) : null);
const toUri = (value: string | undefined) => (value && /^https:\/\/(boxd\.it|letterboxd\.com)\//.test(value) ? value : null);

/**
 * Reads a Letterboxd account export. The result has one entry per diary date, plus one
 * undated entry for each watched film that has no diary entry.
 */
export function readExport(zip: Buffer): LetterboxdExport {
  const files = readZip(zip, (name) => FILES.includes(name));
  if (!files.has("watched.csv") || !files.has("diary.csv")) {
    throw new UploadError("That doesn't look like a Letterboxd export. It should contain watched.csv and diary.csv.");
  }
  const rows = (name: string) => parseCsv(files.get(name) ?? "").filter((r) => r.Name);
  const filmKey = (row: Record<string, string>) => `${row.Name}\n${row.Year}`;
  const toEntry = (row: Record<string, string>, watchedDate: string | null, rating: number | null): LetterboxdEntry => ({
    title: row.Name!,
    year: toYear(row.Year),
    tmdbId: null,
    uri: toUri(row["Letterboxd URI"]),
    watchedDate,
    rating,
  });

  const ratings = new Map(rows("ratings.csv").map((r) => [filmKey(r), toRating(r.Rating)]));
  const entries: LetterboxdEntry[] = [];
  const inDiary = new Set<string>();
  const tags = new Map<string, number>();
  for (const row of rows("diary.csv")) {
    const date = row["Watched Date"] ?? "";
    if (!isCalendarDate(date)) continue;
    inDiary.add(filmKey(row));
    entries.push(toEntry(row, date, toRating(row.Rating)));
    for (const tag of splitTags(row.Tags ?? "")) tags.set(tag, (tags.get(tag) ?? 0) + 1);
  }
  // A review can have tags without being in the diary.
  for (const row of rows("reviews.csv")) {
    if (row["Watched Date"]) continue;
    for (const tag of splitTags(row.Tags ?? "")) tags.set(tag, (tags.get(tag) ?? 0) + 1);
  }
  for (const row of rows("watched.csv")) {
    if (!inDiary.has(filmKey(row))) entries.push(toEntry(row, null, ratings.get(filmKey(row)) ?? null));
  }
  return { entries, tags };
}
