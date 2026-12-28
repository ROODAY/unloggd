import { and, eq, isNull } from "drizzle-orm";
import { titleKey } from "../../shared/titles";
import type { Db } from "../db";
import { movies } from "../schema";

export interface MovieInput {
  title: string;
  year: number | null;
  tmdbId: number | null;
  imdbId: string | null;
  runtime?: number | null;
}

/**
 * The stored film matching this one: by TMDB ID, then IMDb ID, then exact title and year.
 * A title match only counts when the IDs don't disagree and there is a single candidate.
 */
export function findMovie(db: Pick<Db, "select">, input: MovieInput) {
  if (input.tmdbId !== null) {
    const found = db.select().from(movies).where(eq(movies.tmdbId, input.tmdbId)).get();
    if (found) return found;
  }
  if (input.imdbId !== null) {
    const found = db.select().from(movies).where(eq(movies.imdbId, input.imdbId)).get();
    if (found && (found.tmdbId === null || input.tmdbId === null)) return found;
  }
  if (input.year === null) return undefined;
  const hasId = input.tmdbId !== null || input.imdbId !== null;
  const candidates = db
    .select()
    .from(movies)
    .where(
      and(
        eq(movies.titleKey, titleKey(input.title)),
        eq(movies.year, input.year),
        ...(hasId ? [isNull(movies.tmdbId), isNull(movies.imdbId)] : []),
      ),
    )
    .all();
  return candidates.length === 1 ? candidates[0] : undefined;
}

/** Finds or adds a film, filling in any ID the stored one lacks. */
export function resolveMovie(db: Pick<Db, "select" | "insert" | "update">, input: MovieInput): number {
  const found = findMovie(db, input);
  if (!found) {
    return db
      .insert(movies)
      .values({ ...input, titleKey: titleKey(input.title) })
      .returning({ id: movies.id })
      .get().id;
  }
  const tmdbId = found.tmdbId ?? input.tmdbId;
  const imdbId = found.imdbId ?? input.imdbId;
  const runtime = found.runtime ?? input.runtime ?? null;
  if (tmdbId !== found.tmdbId || imdbId !== found.imdbId || runtime !== found.runtime) {
    db.update(movies).set({ tmdbId, imdbId, runtime }).where(eq(movies.id, found.id)).run();
  }
  return found.id;
}
